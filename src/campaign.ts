import { promises as fs } from "node:fs";
import path from "node:path";

import { parseDocument } from "yaml";

import { resolveRefsDir } from "./refs-paths.js";
import type { CampaignMembership } from "./types.js";

export const CAMPAIGN_DEFINITION_VERSION = 1;
export const DEFAULT_POLL_INTERVAL_MINUTES = 10;
export const MESSAGE_KINDS = ["ask", "answer", "ack", "correction", "notice"] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];

const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const CHANGE_PREFIX = /^[a-z0-9]+(?:-[a-z0-9]+)*-$/;
const MESSAGE_REF = /^([a-z0-9]+(?:-[a-z0-9]+)*)\/(\d{3,})$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const DEFINITION_KEYS = new Set([
  "version", "name", "workspace_id", "orchestrator", "state", "created_at", "closed_at",
  "goal", "workplan", "participants", "milestones", "prefixes", "poll_interval_minutes",
]);
const MESSAGE_KEYS = new Set(["kind", "replies_to", "corrects", "withdraws", "contract"]);

export interface CampaignParticipant {
  project_id: string;
  role: string;
  depends_on?: string[];
}

export interface CampaignMilestone {
  id: string;
  title: string;
  exit_criterion: string;
}

export interface CampaignDefinition {
  version: number;
  name: string;
  workspace_id: string;
  orchestrator: string;
  state: "active" | "closed";
  created_at: string;
  closed_at?: string;
  goal: string;
  workplan?: string;
  participants: CampaignParticipant[];
  milestones: CampaignMilestone[];
  prefixes: { artifacts: string; changes?: string };
  poll_interval_minutes: number;
}

export interface MessageContract {
  project: string;
  path: string;
  digest: string;
}

export interface MessageFrontmatter {
  kind: MessageKind;
  replies_to?: string;
  corrects?: string;
  withdraws?: string;
  contract?: MessageContract;
}

export interface ParsedMessageName {
  from: string;
  to: string;
  seq: number;
  slug: string;
}

export function isKebab(value: unknown): value is string {
  return typeof value === "string" && KEBAB.test(value);
}

export function isMessageRef(value: unknown): value is string {
  return typeof value === "string" && MESSAGE_REF.test(value);
}

function isIsoDate(value: unknown): value is string {
  return typeof value === "string" && !Number.isNaN(Date.parse(value)) && /^\d{4}-\d{2}-\d{2}T/.test(value);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function campaignsDir(repoRoot: string): string {
  return path.join(resolveRefsDir(repoRoot), "campaigns");
}

export function campaignDefinitionPath(repoRoot: string, name: string): string {
  return path.join(campaignsDir(repoRoot), `${name}.json`);
}

/** Canonical `.reffy/`-rooted path of a campaign definition, as published to the remote. */
export function campaignDefinitionRemotePath(name: string): string {
  return `.reffy/campaigns/${name}.json`;
}

export function messagePrefix(campaign: string): string {
  return `${campaign}-msg-`;
}

export function messageFilename(campaign: string, message: ParsedMessageName): string {
  return `${messagePrefix(campaign)}${message.from}-to-${message.to}-${String(message.seq).padStart(3, "0")}-${message.slug}.md`;
}

/**
 * Parse `<campaign>-msg-<from>-to-<to>-<NNN>-<slug>.md`. Returns null when the file does not belong to the
 * campaign, and an error string when it does but is malformed. `knownFrom` resolves hyphenated sender ids.
 */
export function parseMessageFilename(
  filename: string,
  campaign: string,
  knownFrom?: string,
): ParsedMessageName | string | null {
  const prefix = messagePrefix(campaign);
  if (!filename.startsWith(prefix)) return null;
  const rest = filename.slice(prefix.length);
  const pattern = knownFrom && rest.startsWith(`${knownFrom}-to-`)
    ? new RegExp(`^(${knownFrom})-to-(.+?)-(\\d{3,})-(.+)\\.md$`)
    : /^(.+?)-to-(.+?)-(\d{3,})-(.+)\.md$/;
  const match = pattern.exec(rest);
  if (!match) return `${filename}: campaign message names must follow ${prefix}<from>-to-<to>-<NNN>-<slug>.md`;
  const [, from, to, seq, slug] = match;
  if (!isKebab(from)) return `${filename}: sender "${from}" must be a kebab-case project id`;
  if (to !== "all" && !isKebab(to)) return `${filename}: recipient "${to}" must be a kebab-case project id or "all"`;
  if (!isKebab(slug)) return `${filename}: slug "${slug}" must be kebab-case`;
  return { from, to, seq: Number(seq), slug };
}

/** Validate a campaign definition's shape. `expected` supplies the context the definition is checked against. */
export function validateCampaignDefinition(
  raw: unknown,
  expected: { name: string; orchestrator?: string; workspaceIds?: string[] },
): string[] {
  const where = `campaign ${expected.name}`;
  const errors: string[] = [];
  const push = (message: string): void => {
    errors.push(`${where}: ${message}`);
  };
  if (!isObject(raw)) return [`${where}: definition must be a JSON object`];

  for (const key of Object.keys(raw)) {
    if (!DEFINITION_KEYS.has(key)) push(`unknown field "${key}"`);
  }
  if (raw.version !== CAMPAIGN_DEFINITION_VERSION) push(`version must be ${String(CAMPAIGN_DEFINITION_VERSION)}`);
  if (raw.name !== expected.name) push(`name must be "${expected.name}" to match its file name`);
  if (!isKebab(raw.workspace_id)) {
    push("workspace_id must be a kebab-case workspace id");
  } else if (expected.workspaceIds && !expected.workspaceIds.includes(raw.workspace_id)) {
    push(`workspace_id "${raw.workspace_id}" is not one of the manifest's workspace_ids`);
  }
  if (!isKebab(raw.orchestrator)) {
    push("orchestrator must be a kebab-case project id");
  } else if (expected.orchestrator !== undefined && raw.orchestrator !== expected.orchestrator) {
    push(`orchestrator is "${raw.orchestrator}" but this project is "${expected.orchestrator}"; only the orchestrator keeps the definition, and the orchestrator cannot change`);
  }
  if (raw.state !== "active" && raw.state !== "closed") push('state must be "active" or "closed"');
  if (!isIsoDate(raw.created_at)) push("created_at must be an ISO timestamp");
  if (raw.closed_at !== undefined && !isIsoDate(raw.closed_at)) push("closed_at must be an ISO timestamp");
  if (raw.state === "closed" && raw.closed_at === undefined) push("a closed campaign must record closed_at");
  if (raw.state === "active" && raw.closed_at !== undefined) push("an active campaign must not have closed_at");
  if (typeof raw.goal !== "string" || raw.goal.trim().length === 0) push("goal must be a non-empty string");
  if (raw.workplan !== undefined && (typeof raw.workplan !== "string" || !raw.workplan.startsWith(".reffy/"))) {
    push("workplan must be a path rooted at .reffy/");
  }

  const participantIds = new Set<string>();
  if (!Array.isArray(raw.participants)) {
    push("participants must be an array");
  } else {
    raw.participants.forEach((entry, index) => {
      const at = `participants[${String(index)}]`;
      if (!isObject(entry)) return push(`${at} must be an object`);
      if (!isKebab(entry.project_id)) return push(`${at}.project_id must be a kebab-case project id`);
      if (participantIds.has(entry.project_id)) push(`${at} duplicates "${entry.project_id}"`);
      participantIds.add(entry.project_id);
      if (typeof entry.role !== "string" || entry.role.trim().length === 0) push(`${at}.role must be a non-empty string`);
      for (const key of Object.keys(entry)) {
        if (!["project_id", "role", "depends_on"].includes(key)) push(`${at} has unknown field "${key}"`);
      }
    });
    raw.participants.forEach((entry, index) => {
      if (!isObject(entry) || entry.depends_on === undefined) return;
      const at = `participants[${String(index)}].depends_on`;
      if (!Array.isArray(entry.depends_on)) return push(`${at} must be an array of project ids`);
      for (const dependency of entry.depends_on) {
        const known = participantIds.has(dependency as string) || dependency === raw.orchestrator;
        if (!isKebab(dependency) || !known) push(`${at} names "${String(dependency)}", which is not a participant`);
      }
    });
  }

  if (!Array.isArray(raw.milestones)) {
    push("milestones must be an array");
  } else {
    const milestoneIds = new Set<string>();
    raw.milestones.forEach((entry, index) => {
      const at = `milestones[${String(index)}]`;
      if (!isObject(entry)) return push(`${at} must be an object`);
      for (const key of ["id", "title", "exit_criterion"]) {
        if (typeof entry[key] !== "string" || (entry[key] as string).trim().length === 0) push(`${at}.${key} must be a non-empty string`);
      }
      if (typeof entry.id === "string") {
        if (milestoneIds.has(entry.id)) push(`${at} duplicates milestone "${entry.id}"`);
        milestoneIds.add(entry.id);
      }
    });
  }

  if (!isObject(raw.prefixes)) {
    push("prefixes must be an object");
  } else {
    if (raw.prefixes.artifacts !== `${expected.name}-`) push(`prefixes.artifacts must be "${expected.name}-"`);
    if (raw.prefixes.changes !== undefined && (typeof raw.prefixes.changes !== "string" || !CHANGE_PREFIX.test(raw.prefixes.changes))) {
      push('prefixes.changes must be a kebab-case prefix ending in "-"');
    }
  }
  if (typeof raw.poll_interval_minutes !== "number" || !Number.isInteger(raw.poll_interval_minutes) || raw.poll_interval_minutes < 1) {
    push("poll_interval_minutes must be a positive integer");
  }
  return errors;
}

export function splitFrontmatter(content: string): { header: string; body: string } | null {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content);
  if (!match) return null;
  return { header: match[1], body: content.slice(match[0].length) };
}

/** Validate a message's frontmatter. `sender` is the message's `<from>`, used to check withdrawals. */
export function validateMessageFrontmatter(content: string, sender: string): { frontmatter?: MessageFrontmatter; errors: string[] } {
  const errors: string[] = [];
  const split = splitFrontmatter(content);
  if (!split) return { errors: ["must begin with a YAML frontmatter block holding its kind"] };
  let header: unknown;
  try {
    const document = parseDocument(split.header);
    if (document.errors.length > 0) throw new Error(document.errors[0].message);
    header = document.toJS() as unknown;
  } catch (error) {
    return { errors: [`invalid YAML frontmatter: ${error instanceof Error ? error.message : String(error)}`] };
  }
  if (!isObject(header)) return { errors: ["frontmatter must be a YAML mapping"] };

  for (const key of Object.keys(header)) {
    if (!MESSAGE_KEYS.has(key)) errors.push(`unknown frontmatter field "${key}"`);
  }
  const kind = header.kind;
  if (typeof kind !== "string" || !(MESSAGE_KINDS as readonly string[]).includes(kind)) {
    errors.push(`kind must be one of: ${MESSAGE_KINDS.join(", ")}`);
    return { errors };
  }
  for (const key of ["replies_to", "corrects", "withdraws"]) {
    if (header[key] !== undefined && !isMessageRef(header[key])) errors.push(`${key} must be a message reference like project-id/001`);
  }
  if (kind === "answer" && header.replies_to === undefined) errors.push("an answer must name the ask it settles in replies_to");
  if (kind === "correction" && header.corrects === undefined) errors.push("a correction must name the message it corrects in corrects");
  if (header.corrects !== undefined && kind !== "correction") errors.push("corrects is only allowed on a correction");
  if (header.withdraws !== undefined) {
    if (kind !== "notice") errors.push("withdraws is only allowed on a notice");
    else if (isMessageRef(header.withdraws) && !header.withdraws.startsWith(`${sender}/`)) {
      errors.push("withdraws must name one of the sender's own asks");
    }
  }
  if (kind === "ack") {
    const contract = header.contract;
    if (!isObject(contract)) {
      errors.push("an ack must carry a contract with project, path, and digest");
    } else {
      if (!isKebab(contract.project)) errors.push("contract.project must be a kebab-case project id");
      if (typeof contract.path !== "string" || !contract.path.startsWith(".reffy/")) errors.push("contract.path must be a path rooted at .reffy/");
      if (typeof contract.digest !== "string" || !DIGEST.test(contract.digest)) errors.push("contract.digest must be sha256:<64 lowercase hex>");
      for (const key of Object.keys(contract)) {
        if (!["project", "path", "digest"].includes(key)) errors.push(`contract has unknown field "${key}"`);
      }
    }
  } else if (header.contract !== undefined) {
    errors.push("contract is only allowed on an ack");
  }
  return errors.length > 0 ? { errors } : { frontmatter: header as unknown as MessageFrontmatter, errors };
}

/** Next message number for `sender` in `campaign`, from the local artifacts directory. No network request. */
export async function nextMessageNumber(artifactsDir: string, campaign: string, sender: string): Promise<number> {
  const entries = await fs.readdir(artifactsDir).catch(() => [] as string[]);
  let highest = 0;
  for (const entry of entries) {
    const parsed = parseMessageFilename(entry, campaign, sender);
    if (parsed && typeof parsed === "object" && parsed.from === sender) highest = Math.max(highest, parsed.seq);
  }
  return highest + 1;
}

export function renderMessage(input: {
  campaign: string;
  from: string;
  to: string;
  title: string;
  frontmatter: MessageFrontmatter;
  date: string;
}): string {
  const lines = [`kind: ${input.frontmatter.kind}`];
  for (const key of ["replies_to", "corrects", "withdraws"] as const) {
    const value = input.frontmatter[key];
    if (value) lines.push(`${key}: ${value}`);
  }
  if (input.frontmatter.contract) {
    const { project, path: contractPath, digest } = input.frontmatter.contract;
    lines.push("contract:", `  project: ${project}`, `  path: ${JSON.stringify(contractPath)}`, `  digest: ${JSON.stringify(digest)}`);
  }
  return [
    "---",
    ...lines,
    "---",
    `# ${input.title}`,
    "",
    `From \`${input.from}\` to \`${input.to}\` · ${input.date}`,
    "",
    "",
  ].join("\n");
}

export function buildCampaignDefinition(input: {
  name: string;
  workspaceId: string;
  orchestrator: string;
  goal: string;
  workplan?: string;
  now: string;
}): CampaignDefinition {
  return {
    version: CAMPAIGN_DEFINITION_VERSION,
    name: input.name,
    workspace_id: input.workspaceId,
    orchestrator: input.orchestrator,
    state: "active",
    created_at: input.now,
    goal: input.goal,
    ...(input.workplan ? { workplan: input.workplan } : {}),
    participants: [],
    milestones: [],
    prefixes: { artifacts: `${input.name}-` },
    poll_interval_minutes: DEFAULT_POLL_INTERVAL_MINUTES,
  };
}

export async function readLocalDefinition(repoRoot: string, name: string): Promise<unknown | undefined> {
  const text = await fs.readFile(campaignDefinitionPath(repoRoot, name), "utf8").catch(() => undefined);
  if (text === undefined) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new Error(`campaign ${name}: definition is not valid JSON: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
}

export async function writeLocalDefinition(repoRoot: string, definition: CampaignDefinition): Promise<string> {
  const target = campaignDefinitionPath(repoRoot, definition.name);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, `${JSON.stringify(definition, null, 2)}\n`, "utf8");
  return target;
}

export interface CampaignValidationResult {
  ok: boolean;
  errors: string[];
  definition_count: number;
  message_count: number;
}

/**
 * Validate local campaign data offline: definitions under `.reffy/campaigns/`, the manifest's memberships
 * against them, and this project's messages for every campaign it belongs to.
 */
export async function validateLocalCampaigns(
  repoRoot: string,
  identity: { project_id?: string; workspace_ids?: string[]; campaigns?: CampaignMembership[] },
): Promise<CampaignValidationResult> {
  const errors: string[] = [];
  const memberships = Array.isArray(identity.campaigns) ? identity.campaigns : [];
  const projectId = identity.project_id;

  const definitionFiles = (await fs.readdir(campaignsDir(repoRoot)).catch(() => [] as string[]))
    .filter((entry) => entry.endsWith(".json"))
    .sort();
  for (const file of definitionFiles) {
    const name = file.slice(0, -".json".length);
    let raw: unknown;
    try {
      raw = await readLocalDefinition(repoRoot, name);
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
      continue;
    }
    errors.push(...validateCampaignDefinition(raw, { name, orchestrator: projectId, workspaceIds: identity.workspace_ids }));
    const membership = memberships.find((entry) => entry?.name === name);
    if (!membership) {
      errors.push(`campaign ${name}: the manifest's campaigns has no entry for this definition`);
    } else if (isObject(raw) && (membership.orchestrator !== raw.orchestrator || membership.workspace_id !== raw.workspace_id)) {
      errors.push(`campaign ${name}: the manifest's entry does not match the definition's orchestrator and workspace`);
    }
  }
  for (const membership of memberships) {
    if (!isObject(membership) || !isKebab(membership.name)) continue;
    if (membership.orchestrator === projectId && !definitionFiles.includes(`${membership.name}.json`)) {
      errors.push(`campaign ${membership.name}: this project is its orchestrator but has no definition at .reffy/campaigns/${membership.name}.json`);
    }
  }

  let messageCount = 0;
  const artifactsDir = path.join(resolveRefsDir(repoRoot), "artifacts");
  const artifactFiles = (await fs.readdir(artifactsDir).catch(() => [] as string[])).sort();
  for (const membership of memberships) {
    if (!isObject(membership) || !isKebab(membership.name)) continue;
    for (const file of artifactFiles) {
      const parsed = parseMessageFilename(file, membership.name, projectId);
      if (parsed === null) continue;
      messageCount += 1;
      if (typeof parsed === "string") {
        errors.push(`campaign ${membership.name}: ${parsed}`);
        continue;
      }
      if (projectId && parsed.from !== projectId) {
        errors.push(`campaign ${membership.name}: ${file} is from "${parsed.from}", but a project publishes only its own messages`);
        continue;
      }
      const content = await fs.readFile(path.join(artifactsDir, file), "utf8");
      const result = validateMessageFrontmatter(content, parsed.from);
      for (const message of result.errors) errors.push(`campaign ${membership.name}: ${file}: ${message}`);
    }
  }

  return { ok: errors.length === 0, errors, definition_count: definitionFiles.length, message_count: messageCount };
}

/** Extract the `## Campaign` section of a proposal: undefined when absent, else its non-empty lines. */
export function readProposalCampaignSection(proposal: string): string[] | undefined {
  const lines = proposal.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === "## Campaign");
  if (start === -1) return undefined;
  const section: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,2}\s/.test(line)) break;
    if (line.trim().length > 0) section.push(line.trim());
  }
  return section;
}
