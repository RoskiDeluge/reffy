import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

import {
  DEFAULT_POLL_INTERVAL_MINUTES,
  type CampaignDefinition,
  type MessageContract,
  type MessageKind,
  parseMessageFilename,
  readLocalDefinition,
  readProposalCampaignSection,
  validateCampaignDefinition,
  validateMessageFrontmatter,
} from "./campaign.js";
import { resolveRefsDir } from "./refs-paths.js";
import {
  activePathForArchive,
  CHANGE_FEED_MAX_LIMIT,
  ChangeFeedUnavailableError,
  type ChangeFeedEntry,
  type ChangeFeedPage,
  type ChangeFeedQuery,
} from "./remote.js";
import type { CampaignMembership } from "./types.js";

export const WATCH_STATE_VERSION = 1;
export const MIN_POLL_INTERVAL_MINUTES = 5;
export const MAX_BACKOFF_MINUTES = 240;
/** A lock older than this is stale: a poll that reads a few pages and messages takes seconds. */
export const STALE_LOCK_MS = 30 * 60 * 1000;
export const BACKFILL_MODES = ["addressed", "all", "none"] as const;
export type BackfillMode = (typeof BACKFILL_MODES)[number];

const ARTIFACTS_PREFIX = ".reffy/artifacts/";
const CHANGES_PREFIX = ".reffy/reffyspec/changes/";
const ARCHIVE_PREFIX = `${CHANGES_PREFIX}archive/`;

// ---------------------------------------------------------------------------
// State

export interface WorkspaceWatchState {
  cursor?: number;
  last_poll_at?: string;
  next_poll_at?: string;
  failures: number;
  last_error?: string;
}

export interface CampaignWatchState {
  workspace_id: string;
  definition?: CampaignDefinition;
  definition_digest?: string;
  closed?: boolean;
  backfill?: { mode: BackfillMode; completed_at: string };
  /** Projects added to the watched set whose history still needs a limited backfill. */
  backfill_projects?: string[];
  /** `<project>:<change-id>` to whether that change's proposal names the campaign. */
  changes: Record<string, boolean>;
  /** `<project>:<acknowledged path>` to the archive path the contract moved to. */
  moved: Record<string, string>;
}

export interface WatchState {
  version: number;
  workspaces: Record<string, WorkspaceWatchState>;
  campaigns: Record<string, CampaignWatchState>;
}

function stateDir(repoRoot: string): string {
  return path.join(resolveRefsDir(repoRoot), "state");
}

export function watchStatePath(repoRoot: string): string {
  return path.join(stateDir(repoRoot), "watch.json");
}

export function inboxPath(repoRoot: string): string {
  return path.join(stateDir(repoRoot), "inbox.jsonl");
}

export function inboxCacheDir(repoRoot: string): string {
  return path.join(stateDir(repoRoot), "inbox-cache");
}

function lockPath(repoRoot: string): string {
  return path.join(stateDir(repoRoot), "watch.lock");
}

export async function readWatchState(repoRoot: string): Promise<WatchState> {
  const text = await fs.readFile(watchStatePath(repoRoot), "utf8").catch(() => undefined);
  const empty: WatchState = { version: WATCH_STATE_VERSION, workspaces: {}, campaigns: {} };
  if (text === undefined) return empty;
  try {
    const parsed = JSON.parse(text) as Partial<WatchState>;
    return {
      version: WATCH_STATE_VERSION,
      workspaces: parsed.workspaces ?? {},
      campaigns: parsed.campaigns ?? {},
    };
  } catch {
    throw new Error(`${watchStatePath(repoRoot)} is not valid JSON. Delete it to start over; the inbox is kept separately.`);
  }
}

async function writeWatchState(repoRoot: string, state: WatchState): Promise<void> {
  const target = watchStatePath(repoRoot);
  await fs.mkdir(path.dirname(target), { recursive: true });
  const temporary = `${target}.${String(process.pid)}.tmp`;
  await fs.writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`, "utf8");
  await fs.rename(temporary, target);
}

/** The watcher's cached copy of a campaign's definition, if it has one. No network request. */
export async function readCachedDefinition(repoRoot: string, name: string): Promise<CampaignDefinition | undefined> {
  const state = await readWatchState(repoRoot).catch(() => undefined);
  return state?.campaigns[name]?.definition;
}

// ---------------------------------------------------------------------------
// Scheduling

/** A workspace's interval: the shortest of its campaigns' intervals, floored at five minutes. */
export function workspaceIntervalMinutes(intervals: number[]): number {
  const valid = intervals.filter((value) => Number.isFinite(value) && value > 0);
  const shortest = valid.length > 0 ? Math.min(...valid) : DEFAULT_POLL_INTERVAL_MINUTES;
  return Math.max(MIN_POLL_INTERVAL_MINUTES, shortest);
}

/** Minutes to wait after a poll: the interval, doubled per consecutive failure, at most four hours. */
export function pollWaitMinutes(intervalMinutes: number, failures: number): number {
  if (failures <= 0) return intervalMinutes;
  return Math.min(intervalMinutes * 2 ** failures, Math.max(MAX_BACKOFF_MINUTES, intervalMinutes));
}

export function isDue(workspace: WorkspaceWatchState | undefined, now: Date): boolean {
  if (!workspace?.next_poll_at) return true;
  const next = Date.parse(workspace.next_poll_at);
  return Number.isNaN(next) || now.getTime() >= next;
}

// ---------------------------------------------------------------------------
// Lock

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Take `.reffy/state/watch.lock`. Returns a release function, or null when another live watcher holds it. */
export async function acquireWatchLock(repoRoot: string, now: Date): Promise<(() => Promise<void>) | null> {
  const target = lockPath(repoRoot);
  await fs.mkdir(path.dirname(target), { recursive: true });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await fs.writeFile(target, JSON.stringify({ pid: process.pid, started_at: now.toISOString() }), { encoding: "utf8", flag: "wx" });
      return async () => {
        await fs.rm(target, { force: true });
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    let holder: { pid?: unknown; started_at?: unknown } = {};
    try {
      holder = JSON.parse(await fs.readFile(target, "utf8")) as typeof holder;
    } catch {
      // unreadable lock: treat as stale
    }
    const started = typeof holder.started_at === "string" ? Date.parse(holder.started_at) : Number.NaN;
    const alive = typeof holder.pid === "number" && processAlive(holder.pid);
    const fresh = !Number.isNaN(started) && now.getTime() - started < STALE_LOCK_MS;
    if (alive && fresh) return null;
    await fs.rm(target, { force: true });
  }
  return null;
}

// ---------------------------------------------------------------------------
// Inbox

export type InboxEventKind = "message" | "definition" | "change" | "contract" | "document";

export interface InboxEvent {
  type: "event";
  n: number;
  id: string;
  campaign: string;
  event: InboxEventKind;
  project: string;
  path: string;
  digest: string | null;
  seq: number;
  seen_at: string;
  backfill?: true;
  // message
  ref?: string;
  to?: string;
  observed?: true;
  kind?: MessageKind;
  replies_to?: string;
  corrects?: string;
  withdraws?: string;
  contract?: MessageContract;
  revised?: true;
  invalid?: true;
  errors?: string[];
  // definition
  state?: "active" | "closed";
  deleted?: true;
  // change
  change_id?: string;
  paths?: string[];
  archived?: true;
  // contract
  status?: "revised" | "moved" | "removed";
  acknowledged_digest?: string;
  moved_to?: string;
}

export type InboxEventDraft = Omit<InboxEvent, "type" | "n" | "seen_at">;

export interface InboxAck {
  type: "ack";
  id: string;
  action: string;
  acked_at: string;
}

export interface Inbox {
  events: InboxEvent[];
  acks: Map<string, InboxAck>;
}

export async function readInbox(repoRoot: string): Promise<Inbox> {
  const text = await fs.readFile(inboxPath(repoRoot), "utf8").catch(() => "");
  const events: InboxEvent[] = [];
  const seen = new Set<string>();
  const acks = new Map<string, InboxAck>();
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let record: unknown;
    try {
      record = JSON.parse(line) as unknown;
    } catch {
      continue; // a torn final line from an interrupted write
    }
    if (!record || typeof record !== "object") continue;
    const typed = record as { type?: unknown; id?: unknown };
    if (typeof typed.id !== "string") continue;
    if (typed.type === "event" && !seen.has(typed.id)) {
      seen.add(typed.id);
      events.push(record as InboxEvent);
    } else if (typed.type === "ack" && !acks.has(typed.id)) {
      acks.set(typed.id, record as InboxAck);
    }
  }
  return { events, acks };
}

function unacknowledgedEvents(inbox: Inbox, campaign: string | undefined, observed: boolean): InboxEvent[] {
  return inbox.events
    .filter((event) => Boolean(event.observed) === observed
      && !inbox.acks.has(event.id) && (campaign === undefined || event.campaign === campaign))
    .sort((a, b) => a.n - b.n);
}

export function pendingEvents(inbox: Inbox, campaign?: string): InboxEvent[] {
  return unacknowledgedEvents(inbox, campaign, false);
}

export function observedEvents(inbox: Inbox, campaign?: string): InboxEvent[] {
  return unacknowledgedEvents(inbox, campaign, true);
}

async function appendLines(repoRoot: string, records: unknown[]): Promise<void> {
  if (records.length === 0) return;
  const target = inboxPath(repoRoot);
  await fs.mkdir(path.dirname(target), { recursive: true });
  // A line torn by a crash would merge with the next record, so start on a fresh line.
  const existing = await fs.readFile(target, "utf8").catch(() => "");
  const prefix = existing.length > 0 && !existing.endsWith("\n") ? "\n" : "";
  await fs.appendFile(target, prefix + records.map((record) => JSON.stringify(record)).join("\n") + "\n", "utf8");
}

/** Append events whose ids are not yet in the inbox, numbering them. Returns the appended events. */
export async function appendEvents(repoRoot: string, drafts: InboxEventDraft[], now: Date): Promise<InboxEvent[]> {
  const inbox = await readInbox(repoRoot);
  const known = new Set(inbox.events.map((event) => event.id));
  let n = inbox.events.reduce((highest, event) => Math.max(highest, event.n), 0);
  const appended: InboxEvent[] = [];
  for (const draft of drafts) {
    if (known.has(draft.id)) continue;
    known.add(draft.id);
    n += 1;
    appended.push({ type: "event", n, ...draft, seen_at: now.toISOString() });
  }
  await appendLines(repoRoot, appended);
  return appended;
}

/** Acknowledge events that have not yet been acknowledged. Returns the events acknowledged. */
export async function acknowledgeEvents(
  repoRoot: string,
  events: InboxEvent[],
  action: string,
  now: Date,
): Promise<InboxEvent[]> {
  const inbox = await readInbox(repoRoot);
  const fresh = events.filter((event, index) => !inbox.acks.has(event.id) && events.findIndex((other) => other.id === event.id) === index);
  await appendLines(repoRoot, fresh.map((event): InboxAck => ({ type: "ack", id: event.id, action, acked_at: now.toISOString() })));
  return fresh;
}

/**
 * Resolve `<n>` or a message reference such as `pppr/001`. A reference names every event for that message:
 * the pending ones when any are pending, otherwise the latest.
 */
export function resolveSelector(inbox: Inbox, selector: string, campaign?: string): InboxEvent[] {
  const scoped = inbox.events.filter((event) => campaign === undefined || event.campaign === campaign);
  if (/^\d+$/.test(selector)) {
    const match = scoped.find((event) => event.n === Number(selector));
    return match ? [match] : [];
  }
  const matches = scoped.filter((event) => event.event === "message" && event.ref === selector);
  const pending = matches.filter((event) => !inbox.acks.has(event.id));
  if (pending.length > 0) return pending;
  return matches.length > 0 ? [matches[matches.length - 1]] : [];
}

/** Acknowledge the pending message events for a reference this project just answered. */
export async function acknowledgeReply(repoRoot: string, campaign: string, ref: string, ownRef: string, now: Date): Promise<InboxEvent[]> {
  const inbox = await readInbox(repoRoot);
  const targets = pendingEvents(inbox, campaign).filter((event) => event.event === "message" && event.ref === ref);
  return await acknowledgeEvents(repoRoot, targets, `answered ${ownRef}`, now);
}

/** Acknowledge the pending contract events for a project and path this project just re-acknowledged. */
export async function acknowledgeContract(
  repoRoot: string,
  campaign: string,
  contract: MessageContract,
  ownRef: string,
  now: Date,
): Promise<InboxEvent[]> {
  const inbox = await readInbox(repoRoot);
  const targets = pendingEvents(inbox, campaign).filter((event) =>
    event.event === "contract"
    && event.project === contract.project
    && (event.path === contract.path || event.moved_to === contract.path));
  return await acknowledgeEvents(repoRoot, targets, `acknowledged by ${ownRef}`, now);
}

export function cachedBodyPath(repoRoot: string, digest: string): string {
  return path.join(inboxCacheDir(repoRoot), `${digest.replace(/^sha256:/, "")}.md`);
}

export async function readCachedBody(repoRoot: string, digest: string | null): Promise<string | undefined> {
  if (!digest) return undefined;
  const body = await fs.readFile(cachedBodyPath(repoRoot, digest), "utf8").catch(() => undefined);
  return body !== undefined && sha256Digest(body) === digest ? body : undefined;
}

export async function writeCachedBody(repoRoot: string, digest: string, body: string): Promise<void> {
  const target = cachedBodyPath(repoRoot, digest);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, body, "utf8");
}

export function sha256Digest(content: string): string {
  return `sha256:${createHash("sha256").update(content, "utf8").digest("hex")}`;
}

export function messageRef(project: string, seq: number): string {
  return `${project}/${String(seq).padStart(3, "0")}`;
}

/** One line describing an event, for inbox listings. */
export function describeEvent(event: InboxEvent): string {
  const head = `#${String(event.n)}  ${event.campaign}  ${event.event}`;
  const flags = [event.observed ? "observed" : "", event.revised ? "revised" : "", event.invalid ? "invalid" : "", event.backfill ? "backfill" : ""].filter(Boolean);
  const tail = flags.length > 0 ? `  [${flags.join(", ")}]` : "";
  switch (event.event) {
    case "message": {
      const refs = (["replies_to", "corrects", "withdraws"] as const)
        .filter((key) => event[key])
        .map((key) => `${key}=${String(event[key])}`);
      if (event.contract) {
        refs.push(`contract=${event.contract.project}:${event.contract.path}`);
        if (event.observed) refs.push(`digest=${event.contract.digest}`);
      }
      return [head, event.ref ?? event.path, `to=${event.to ?? "?"}`, event.kind ?? "(kind unknown)", ...refs].join("  ") + tail;
    }
    case "definition":
      return `${head}  ${event.project}  ${event.deleted ? "deleted" : `state=${event.state ?? "?"}`}${tail}`;
    case "change":
      return `${head}  ${event.project}  ${event.change_id ?? "?"}  ${String(event.paths?.length ?? 0)} path(s)${event.archived ? "  archived" : ""}${tail}`;
    case "contract":
      return `${head}  ${event.status ?? "?"}  ${event.project}  ${event.path}${event.moved_to ? ` -> ${event.moved_to}` : ""}${tail}`;
    default:
      return `${head}  ${event.project}  ${event.path}${tail}`;
  }
}

// ---------------------------------------------------------------------------
// Watching

export interface WatchBackend {
  listChanges(query: ChangeFeedQuery): Promise<ChangeFeedPage>;
  /** A document's content, or undefined when the path does not exist. */
  getDocument(projectId: string, documentPath: string): Promise<string | undefined>;
}

export interface WatchOptions {
  repoRoot: string;
  projectId: string;
  memberships: CampaignMembership[];
  name?: string;
  force?: boolean;
  backfill?: BackfillMode;
  now?: () => Date;
  openBackend: (workspaceId: string) => Promise<WatchBackend>;
}

export interface WatchResult {
  polled: string[];
  skipped: Array<{ workspace_id: string; reason: "not_due" | "locked"; next_poll_at?: string }>;
  failures: Array<{ workspace_id: string; error: string }>;
  warnings: string[];
  new_events: InboxEvent[];
  pending: InboxEvent[];
  /** Set when a backend has no change feed: a configuration problem, not a failed poll. */
  feed_unavailable?: string;
}

/** Projects whose campaign documents and changes the local project watches. */
export function watchedProjects(definition: CampaignDefinition, local: string): Set<string> {
  const watched = new Set<string>();
  if (definition.orchestrator === local) {
    for (const participant of definition.participants) watched.add(participant.project_id);
  } else {
    watched.add(definition.orchestrator);
    const self = definition.participants.find((participant) => participant.project_id === local);
    for (const dependency of self?.depends_on ?? []) watched.add(dependency);
  }
  watched.delete(local);
  return watched;
}

function participantIds(definition: CampaignDefinition): Set<string> {
  return new Set([definition.orchestrator, ...definition.participants.map((participant) => participant.project_id)]);
}

interface LocalMessage {
  seq: number;
  ref: string;
  replies_to?: string;
  contract?: MessageContract;
}

/** This project's own messages for a campaign, read offline. */
async function readLocalMessages(repoRoot: string, campaign: string, local: string): Promise<LocalMessage[]> {
  const artifactsDir = path.join(resolveRefsDir(repoRoot), "artifacts");
  const files = await fs.readdir(artifactsDir).catch(() => [] as string[]);
  const messages: LocalMessage[] = [];
  for (const file of files) {
    const parsed = parseMessageFilename(file, campaign, local);
    if (!parsed || typeof parsed === "string" || parsed.from !== local) continue;
    const content = await fs.readFile(path.join(artifactsDir, file), "utf8").catch(() => "");
    const { frontmatter } = validateMessageFrontmatter(content, local);
    messages.push({
      seq: parsed.seq,
      ref: messageRef(local, parsed.seq),
      replies_to: frontmatter?.replies_to,
      contract: frontmatter?.kind === "ack" ? frontmatter.contract : undefined,
    });
  }
  return messages.sort((a, b) => a.seq - b.seq);
}

interface AcknowledgedContract {
  key: string;
  project: string;
  path: string;
  digest: string;
}

/** The latest local `ack` per project and path, keyed by the path the contract is followed at now. */
function acknowledgedContracts(messages: LocalMessage[], moved: Record<string, string>): Map<string, AcknowledgedContract> {
  const latest = new Map<string, AcknowledgedContract>();
  for (const message of messages) {
    if (!message.contract) continue;
    const key = `${message.contract.project}:${message.contract.path}`;
    latest.set(key, { key, project: message.contract.project, path: message.contract.path, digest: message.contract.digest });
  }
  const byCurrentPath = new Map<string, AcknowledgedContract>();
  for (const contract of latest.values()) {
    byCurrentPath.set(`${contract.project}:${moved[contract.key] ?? contract.path}`, contract);
  }
  return byCurrentPath;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function readAllPages(backend: WatchBackend, query: ChangeFeedQuery): Promise<{ entries: ChangeFeedEntry[]; cursor: number }> {
  const entries: ChangeFeedEntry[] = [];
  let since = query.since ?? 0;
  for (;;) {
    const page = await backend.listChanges({ ...query, since, limit: CHANGE_FEED_MAX_LIMIT });
    entries.push(...page.changes);
    since = page.next_since;
    if (!page.has_more) return { entries, cursor: page.latest_seq };
  }
}

/** Mutable context for one campaign during one poll. */
interface CampaignPoll {
  name: string;
  state: CampaignWatchState;
  definition: CampaignDefinition;
  isOrchestrator: boolean;
}

function observesMessage(poll: CampaignPoll, participants: Set<string>, local: string, to: string): boolean {
  return poll.isOrchestrator && to !== local && to !== "all" && participants.has(to);
}

class WorkspacePoll {
  readonly drafts: InboxEventDraft[] = [];
  readonly withdrawals: Array<{ campaign: string; ref: string; by: string }> = [];
  private readonly knownIds: Set<string>;

  constructor(
    private readonly repoRoot: string,
    private readonly local: string,
    private readonly backend: WatchBackend,
    private readonly inbox: Inbox,
    private readonly warnings: string[],
  ) {
    this.knownIds = new Set(inbox.events.map((event) => event.id));
  }

  private add(draft: InboxEventDraft): void {
    if (this.knownIds.has(draft.id)) return;
    this.knownIds.add(draft.id);
    this.drafts.push(draft);
  }

  private known(id: string): boolean {
    return this.knownIds.has(id);
  }

  private async messageEvent(campaign: string, entry: ChangeFeedEntry, to: string, seq: number, options: { observed: boolean; backfill?: true }): Promise<void> {
    const project = entry.project_id as string;
    const digest = entry.digest as string;
    const id = `${campaign}:${project}:${entry.path}@${digest}`;
    if (this.known(id)) return;
    const ref = messageRef(project, seq);
    const earlier = [...this.inbox.events, ...this.drafts].some((event) =>
      event.event === "message" && event.campaign === campaign && event.project === project
      && event.path === entry.path && event.digest !== digest);
    const draft: InboxEventDraft = {
      id, campaign, event: "message", project, path: entry.path, digest, seq: entry.seq, ref, to,
      ...(earlier ? { revised: true as const } : {}),
      ...(options.observed ? { observed: true as const } : {}),
      ...(options.backfill ? { backfill: true as const } : {}),
    };
    let body = options.observed ? await readCachedBody(this.repoRoot, digest) : undefined;
    if (body === undefined) {
      try {
        body = await this.backend.getDocument(project, entry.path);
      } catch (error) {
        this.warnings.push(`${campaign}: could not read ${ref} (${errorMessage(error)}); it is queued without its kind and is read on demand`);
      }
      if (body !== undefined && sha256Digest(body) === digest) {
        await writeCachedBody(this.repoRoot, digest, body);
      } else if (body !== undefined && options.observed) {
        this.warnings.push(`${campaign}: ${ref} changed before its observed revision could be read`);
        body = undefined;
      }
    }
    if (body !== undefined) {
      const checked = validateMessageFrontmatter(body, project);
      if (checked.frontmatter) {
        const { kind, replies_to, corrects, withdraws, contract } = checked.frontmatter;
        Object.assign(draft, { kind }, replies_to ? { replies_to } : {}, corrects ? { corrects } : {}, withdraws ? { withdraws } : {}, contract ? { contract } : {});
        if (!options.observed && kind === "notice" && withdraws) this.withdrawals.push({ campaign, ref: withdraws, by: ref });
      } else {
        draft.invalid = true;
        draft.errors = checked.errors;
      }
    }
    this.add(draft);
  }

  /**
   * Read a change's proposal and record whether it names the campaign. `proposalPath` defaults to the
   * active location; an archive of a change never seen before passes its archived proposal.
   */
  private async linkedChange(poll: CampaignPoll, project: string, changeId: string, proposalPath = `${CHANGES_PREFIX}${changeId}/proposal.md`): Promise<boolean> {
    let proposal: string | undefined;
    try {
      proposal = await this.backend.getDocument(project, proposalPath);
    } catch (error) {
      this.warnings.push(`${poll.name}: could not read ${project}'s proposal for ${changeId} (${errorMessage(error)})`);
      return poll.state.changes[`${project}:${changeId}`] ?? false;
    }
    const section = proposal === undefined ? undefined : readProposalCampaignSection(proposal);
    const linked = (section ?? []).some((line) => line.replace(/^[-*]\s*/, "").replace(/`/g, "").trim() === poll.name);
    poll.state.changes[`${project}:${changeId}`] = linked;
    return linked;
  }

  private async definitionEvent(poll: CampaignPoll, entry: ChangeFeedEntry): Promise<void> {
    const project = entry.project_id as string;
    if (entry.change === "delete") {
      this.warnings.push(`${poll.name}: ${project} deleted the campaign definition at ${entry.path}`);
      this.add({ id: `${poll.name}:${project}:${entry.path}@delete:${String(entry.seq)}`, campaign: poll.name, event: "definition", project, path: entry.path, digest: null, seq: entry.seq, deleted: true });
      return;
    }
    if (entry.digest === poll.state.definition_digest) return;
    const content = await this.backend.getDocument(project, entry.path);
    if (content === undefined) return; // replaced again since; a later entry carries it
    let raw: unknown;
    try {
      raw = JSON.parse(content) as unknown;
    } catch {
      raw = undefined;
    }
    const problems = raw === undefined ? ["definition is not valid JSON"] : validateCampaignDefinition(raw, { name: poll.name });
    const draft: InboxEventDraft = { id: `${poll.name}:${project}:${entry.path}@${String(entry.digest)}`, campaign: poll.name, event: "definition", project, path: entry.path, digest: entry.digest, seq: entry.seq };
    if (problems.length > 0) {
      this.warnings.push(`${poll.name}: the published definition is invalid; keeping the cached copy (${problems.join("; ")})`);
      this.add({ ...draft, invalid: true, errors: problems });
      return;
    }
    const definition = raw as CampaignDefinition;
    const before = watchedProjects(poll.definition, this.local);
    poll.definition = definition;
    poll.state.definition = definition;
    poll.state.definition_digest = entry.digest ?? undefined;
    const added = [...watchedProjects(definition, this.local)].filter((project) => !before.has(project));
    if (added.length > 0 && poll.state.backfill) {
      poll.state.backfill_projects = [...new Set([...(poll.state.backfill_projects ?? []), ...added])];
    }
    if (definition.state === "closed") poll.state.closed = true;
    this.add({ ...draft, state: definition.state });
  }

  /** Turn a page of feed entries into events for one campaign. */
  async processEntries(poll: CampaignPoll, entries: ChangeFeedEntry[]): Promise<void> {
    const sourceEntries = entries.filter((entry) => entry.scope === "source" && entry.project_id && entry.project_id !== this.local);
    const localMessages = await readLocalMessages(this.repoRoot, poll.name, this.local);
    const contracts = acknowledgedContracts(localMessages, poll.state.moved);
    const excluded = new Set<string>();

    for (const entry of sourceEntries) {
      const project = entry.project_id as string;
      const contract = contracts.get(`${project}:${entry.path}`);
      if (!contract) continue;
      excluded.add(`${project}:${entry.path}`);
      const base = { campaign: poll.name, event: "contract" as const, project, path: entry.path, seq: entry.seq, acknowledged_digest: contract.digest };
      if (entry.change === "upsert") {
        if (entry.digest === contract.digest) continue;
        this.add({ ...base, id: `${poll.name}:${project}:${entry.path}@${String(entry.digest)}`, digest: entry.digest, status: "revised" });
        continue;
      }
      const copy = sourceEntries.find((other) =>
        other.project_id === project && other.change === "upsert" && other.digest === contract.digest
        && activePathForArchive(other.path) === entry.path);
      const id = `${poll.name}:${project}:${entry.path}@delete:${String(entry.seq)}`;
      if (copy) {
        poll.state.moved[contract.key] = copy.path;
        excluded.add(`${project}:${copy.path}`);
        this.add({ ...base, id, digest: null, status: "moved", moved_to: copy.path });
      } else {
        this.add({ ...base, id, digest: null, status: "removed" });
      }
    }

    const participants = participantIds(poll.definition);
    const watched = watchedProjects(poll.definition, this.local);
    const definitionPath = `.reffy/campaigns/${poll.name}.json`;
    const groups = new Map<string, { project: string; changeId: string; archived: boolean; paths: string[]; lastSeq: number; firstPath: string }>();
    const checked = new Set<string>();

    for (const entry of sourceEntries) {
      if (poll.state.closed) break;
      const project = entry.project_id as string;
      if (excluded.has(`${project}:${entry.path}`) || !participants.has(project)) continue;

      if (entry.path === definitionPath) {
        if (project === poll.definition.orchestrator && !poll.isOrchestrator) await this.definitionEvent(poll, entry);
        continue;
      }
      if (entry.change !== "upsert") continue;

      if (entry.path.startsWith(ARTIFACTS_PREFIX)) {
        const filename = entry.path.slice(ARTIFACTS_PREFIX.length);
        if (filename.includes("/")) continue;
        const parsed = parseMessageFilename(filename, poll.name, project);
        if (parsed && typeof parsed === "object") {
          const observed = observesMessage(poll, participants, this.local, parsed.to);
          if (parsed.from === project && (parsed.to === this.local || parsed.to === "all" || observed)) {
            await this.messageEvent(poll.name, entry, parsed.to, parsed.seq, { observed });
          }
          continue;
        }
        if (filename.startsWith(`${poll.name}-`) && watched.has(project)) {
          this.add({ id: `${poll.name}:${project}:${entry.path}@${String(entry.digest)}`, campaign: poll.name, event: "document", project, path: entry.path, digest: entry.digest, seq: entry.seq });
        }
        continue;
      }

      if (!entry.path.startsWith(CHANGES_PREFIX) || !watched.has(project)) continue;
      let changeId: string;
      let archived = false;
      if (entry.path.startsWith(ARCHIVE_PREFIX)) {
        const active = activePathForArchive(entry.path);
        if (!active) continue;
        changeId = active.slice(CHANGES_PREFIX.length).split("/")[0];
        archived = true;
        const key = `${project}:${changeId}`;
        // A change archived before the watcher ever saw it: one read of the archived proposal decides.
        if (poll.state.changes[key] === undefined && !checked.has(key)) {
          checked.add(key);
          const archiveDir = entry.path.split("/").slice(0, 5).join("/");
          await this.linkedChange(poll, project, changeId, `${archiveDir}/proposal.md`);
        }
        if (poll.state.changes[key] !== true) continue;
      } else {
        changeId = entry.path.slice(CHANGES_PREFIX.length).split("/")[0];
        const key = `${project}:${changeId}`;
        const isProposal = entry.path === `${CHANGES_PREFIX}${changeId}/proposal.md`;
        if (!checked.has(key) && (poll.state.changes[key] === undefined || isProposal)) {
          checked.add(key);
          await this.linkedChange(poll, project, changeId);
        }
        if (poll.state.changes[key] !== true) continue;
      }
      const groupKey = `${project}:${changeId}:${archived ? "archive" : "active"}`;
      const group = groups.get(groupKey) ?? { project, changeId, archived, paths: [], lastSeq: entry.seq, firstPath: entry.path };
      if (!group.paths.includes(entry.path)) group.paths.push(entry.path);
      group.lastSeq = entry.seq;
      groups.set(groupKey, group);
    }

    for (const group of groups.values()) {
      this.add({
        id: `${poll.name}:${group.project}:${group.changeId}@${String(group.lastSeq)}`,
        campaign: poll.name,
        event: "change",
        project: group.project,
        path: group.archived ? group.firstPath.split("/").slice(0, 5).join("/") : `${CHANGES_PREFIX}${group.changeId}`,
        digest: null,
        seq: group.lastSeq,
        change_id: group.changeId,
        paths: group.paths,
        ...(group.archived ? { archived: true as const } : {}),
      });
    }
  }

  /** Queue a campaign's history from the feed: unanswered messages, and with `all`, broadcasts and documents. */
  async backfill(poll: CampaignPoll, mode: BackfillMode, onlyProject?: string): Promise<void> {
    if (mode === "none") return;
    const { entries } = await readAllPages(this.backend, {
      since: 0,
      prefix: `${ARTIFACTS_PREFIX}${poll.name}-`,
      ...(onlyProject ? { projectId: onlyProject } : {}),
    });
    const latest = new Map<string, ChangeFeedEntry>();
    for (const entry of entries) {
      if (entry.scope !== "source" || !entry.project_id || entry.project_id === this.local) continue;
      latest.set(`${entry.project_id}:${entry.path}`, entry);
    }
    const answered = new Set(
      (await readLocalMessages(this.repoRoot, poll.name, this.local)).map((message) => message.replies_to).filter(Boolean),
    );
    const participants = participantIds(poll.definition);
    const watched = watchedProjects(poll.definition, this.local);
    const current = [...latest.values()].filter((entry) => entry.change === "upsert").sort((a, b) => a.seq - b.seq);
    for (const entry of current) {
      const project = entry.project_id as string;
      if (!participants.has(project)) continue;
      const filename = entry.path.slice(ARTIFACTS_PREFIX.length);
      const parsed = parseMessageFilename(filename, poll.name, project);
      if (parsed && typeof parsed === "object") {
        if (parsed.from !== project) continue;
        const ref = messageRef(project, parsed.seq);
        const addressed = parsed.to === this.local && !answered.has(ref);
        const broadcast = parsed.to === "all" && mode === "all";
        const observed = mode === "all" && observesMessage(poll, participants, this.local, parsed.to);
        if (addressed || broadcast || observed) {
          await this.messageEvent(poll.name, entry, parsed.to, parsed.seq, { observed, backfill: true });
        }
      } else if (mode === "all" && watched.has(project) && !filename.includes("/")) {
        this.add({ id: `${poll.name}:${project}:${entry.path}@${String(entry.digest)}`, campaign: poll.name, event: "document", project, path: entry.path, digest: entry.digest, seq: entry.seq, backfill: true });
      }
    }
  }
}

async function ensureDefinition(
  repoRoot: string,
  membership: CampaignMembership,
  local: string,
  campaignState: CampaignWatchState,
  backend: WatchBackend,
): Promise<CampaignDefinition> {
  if (membership.orchestrator === local) {
    const raw = await readLocalDefinition(repoRoot, membership.name);
    if (raw === undefined) throw new Error(`campaign ${membership.name}: this project is its orchestrator but has no local definition`);
    const problems = validateCampaignDefinition(raw, { name: membership.name });
    if (problems.length > 0) throw new Error(problems.join("; "));
    const definition = raw as CampaignDefinition;
    if (campaignState.definition && campaignState.backfill?.mode === "all") {
      const before = watchedProjects(campaignState.definition, local);
      const added = [...watchedProjects(definition, local)].filter((project) => !before.has(project));
      if (added.length > 0) campaignState.backfill_projects = added;
    }
    campaignState.definition = definition;
    return definition;
  }
  if (campaignState.definition) return campaignState.definition;
  const remotePath = `.reffy/campaigns/${membership.name}.json`;
  const content = await backend.getDocument(membership.orchestrator, remotePath);
  if (content === undefined) throw new Error(`campaign ${membership.name}: no published definition at ${remotePath} in ${membership.orchestrator}`);
  const raw = JSON.parse(content) as unknown;
  const problems = validateCampaignDefinition(raw, { name: membership.name });
  if (problems.length > 0) throw new Error(problems.join("; "));
  campaignState.definition = raw as CampaignDefinition;
  campaignState.definition_digest = sha256Digest(content);
  return campaignState.definition;
}

function emptyCampaignState(workspaceId: string): CampaignWatchState {
  return { workspace_id: workspaceId, changes: {}, moved: {} };
}

/** Campaigns to watch, grouped by workspace. Closed campaigns are left out. */
async function campaignsByWorkspace(options: WatchOptions, state: WatchState): Promise<Map<string, CampaignMembership[]>> {
  let memberships = options.memberships;
  if (options.name !== undefined) {
    memberships = memberships.filter((membership) => membership.name === options.name);
    if (memberships.length === 0) {
      throw new Error(`Campaign "${options.name}" is not in the manifest's campaigns. Run \`reffy campaign join\` first.`);
    }
  }
  const grouped = new Map<string, CampaignMembership[]>();
  for (const membership of memberships) {
    if (membership.orchestrator === options.projectId) {
      const local = await readLocalDefinition(options.repoRoot, membership.name).catch(() => undefined) as CampaignDefinition | undefined;
      if (local?.state === "closed") continue;
    } else if (state.campaigns[membership.name]?.closed) {
      continue;
    }
    const list = grouped.get(membership.workspace_id) ?? [];
    list.push(membership);
    grouped.set(membership.workspace_id, list);
  }
  return grouped;
}

async function intervalFor(options: WatchOptions, state: WatchState, campaigns: CampaignMembership[]): Promise<number> {
  const intervals: number[] = [];
  for (const membership of campaigns) {
    const definition = membership.orchestrator === options.projectId
      ? await readLocalDefinition(options.repoRoot, membership.name).catch(() => undefined) as CampaignDefinition | undefined
      : state.campaigns[membership.name]?.definition;
    if (definition && typeof definition.poll_interval_minutes === "number") intervals.push(definition.poll_interval_minutes);
  }
  return workspaceIntervalMinutes(intervals);
}

/**
 * One pass of the watcher: poll each due workspace once, append new events, then save the cursor.
 * A workspace that is not due, or a pass that finds another watcher's lock, makes no request.
 */
export async function runWatch(options: WatchOptions): Promise<WatchResult> {
  const now = options.now ?? (() => new Date());
  const result: WatchResult = { polled: [], skipped: [], failures: [], warnings: [], new_events: [], pending: [] };
  const state = await readWatchState(options.repoRoot);
  const grouped = await campaignsByWorkspace(options, state);

  const due: string[] = [];
  for (const workspaceId of [...grouped.keys()].sort()) {
    const workspace = state.workspaces[workspaceId];
    if (options.force || isDue(workspace, now())) due.push(workspaceId);
    else result.skipped.push({ workspace_id: workspaceId, reason: "not_due", next_poll_at: workspace?.next_poll_at });
  }

  if (due.length > 0) {
    const release = await acquireWatchLock(options.repoRoot, now());
    if (!release) {
      for (const workspaceId of due) result.skipped.push({ workspace_id: workspaceId, reason: "locked" });
    } else {
      try {
        for (const workspaceId of due) {
          await pollWorkspace(options, state, workspaceId, grouped.get(workspaceId) ?? [], result, now);
        }
        await writeWatchState(options.repoRoot, state);
      } finally {
        await release();
      }
    }
  }

  result.pending = pendingEvents(await readInbox(options.repoRoot));
  return result;
}

async function pollWorkspace(
  options: WatchOptions,
  state: WatchState,
  workspaceId: string,
  campaigns: CampaignMembership[],
  result: WatchResult,
  now: () => Date,
): Promise<void> {
  const workspace = state.workspaces[workspaceId] ?? { failures: 0 };
  state.workspaces[workspaceId] = workspace;
  // Work on copies so that a failed poll leaves the saved caches untouched and the entries are re-read.
  const working = new Map(campaigns.map((membership) => [
    membership.name,
    structuredClone(state.campaigns[membership.name] ?? emptyCampaignState(workspaceId)),
  ]));
  try {
    const backend = await options.openBackend(workspaceId);
    // The first request is always the feed, so a backend without it is reported before any other read.
    let cursor: number;
    let entries: ChangeFeedEntry[] = [];
    if (workspace.cursor === undefined) {
      cursor = (await backend.listChanges({})).latest_seq;
    } else {
      const read = await readAllPages(backend, { since: workspace.cursor });
      entries = read.entries;
      cursor = read.cursor;
    }

    const inbox = await readInbox(options.repoRoot);
    const poll = new WorkspacePoll(options.repoRoot, options.projectId, backend, inbox, result.warnings);
    for (const membership of campaigns) {
      const campaignState = working.get(membership.name) as CampaignWatchState;
      let definition: CampaignDefinition;
      try {
        definition = await ensureDefinition(options.repoRoot, membership, options.projectId, campaignState, backend);
      } catch (error) {
        result.warnings.push(`${membership.name}: ${errorMessage(error)}; skipped`);
        continue;
      }
      if (definition.state === "closed" && membership.orchestrator !== options.projectId) campaignState.closed = true;
      if (campaignState.closed) continue;
      const campaignPoll: CampaignPoll = { name: membership.name, state: campaignState, definition, isOrchestrator: membership.orchestrator === options.projectId };

      if (!campaignState.backfill) {
        const mode = options.backfill ?? "addressed";
        await poll.backfill(campaignPoll, mode);
        campaignState.backfill = { mode, completed_at: now().toISOString() };
      }
      await poll.processEntries(campaignPoll, entries);
      for (const project of campaignState.backfill_projects ?? []) {
        await poll.backfill(campaignPoll, campaignState.backfill.mode, project);
      }
      delete campaignState.backfill_projects;
    }

    // Events first, cursor second: a crash in between re-reads the entries, and their ids are dropped.
    const appended = await appendEvents(options.repoRoot, poll.drafts, now());
    result.new_events.push(...appended);
    for (const withdrawal of poll.withdrawals) {
      const latest = await readInbox(options.repoRoot);
      const targets = pendingEvents(latest, withdrawal.campaign).filter((event) => event.event === "message" && event.ref === withdrawal.ref);
      await acknowledgeEvents(options.repoRoot, targets, `withdrawn by ${withdrawal.by}`, now());
    }
    for (const [name, campaignState] of working) state.campaigns[name] = campaignState;

    const interval = await intervalFor(options, state, campaigns);
    workspace.cursor = cursor;
    workspace.failures = 0;
    delete workspace.last_error;
    workspace.last_poll_at = now().toISOString();
    workspace.next_poll_at = new Date(now().getTime() + pollWaitMinutes(interval, 0) * 60_000).toISOString();
    result.polled.push(workspaceId);
  } catch (error) {
    if (error instanceof ChangeFeedUnavailableError) {
      result.feed_unavailable = error.message;
      return;
    }
    const interval = await intervalFor(options, state, campaigns);
    workspace.failures += 1;
    workspace.last_error = errorMessage(error);
    workspace.last_poll_at = now().toISOString();
    workspace.next_poll_at = new Date(now().getTime() + pollWaitMinutes(interval, workspace.failures) * 60_000).toISOString();
    result.failures.push({ workspace_id: workspaceId, error: errorMessage(error) });
  }
}

/** The exit code for `reffy campaign watch --once`. Pending work wins over a failed poll. */
export function watchExitCode(result: WatchResult): number {
  if (result.feed_unavailable) return 1;
  if (result.pending.length > 0) return 3;
  if (result.failures.length > 0) return 4;
  return 0;
}

/** The earliest time any watched workspace is due, for `--loop`. */
export async function nextDueAt(repoRoot: string): Promise<Date | undefined> {
  const state = await readWatchState(repoRoot);
  const times = Object.values(state.workspaces)
    .map((workspace) => (workspace.next_poll_at ? Date.parse(workspace.next_poll_at) : Number.NaN))
    .filter((time) => !Number.isNaN(time));
  return times.length > 0 ? new Date(Math.min(...times)) : undefined;
}
