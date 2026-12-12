import path from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";

import { describe, expect, it } from "vitest";

import {
  acknowledgeContract,
  acknowledgeEvents,
  acknowledgeReply,
  acquireWatchLock,
  appendEvents,
  isDue,
  observedEvents,
  pendingEvents,
  pollWaitMinutes,
  readCachedBody,
  readInbox,
  readWatchState,
  resolveSelector,
  runWatch,
  sha256Digest,
  type WatchBackend,
  watchExitCode,
  watchStatePath,
  watchedProjects,
  workspaceIntervalMinutes,
  writeCachedBody,
} from "../src/campaign-watch.js";
import type { CampaignDefinition } from "../src/campaign.js";
import type { ChangeFeedEntry, ChangeFeedQuery } from "../src/remote.js";
import { ChangeFeedUnavailableError } from "../src/remote.js";
import { createTempRepo } from "./helpers.js";

const WS = "ws-a";

function definition(overrides: Partial<CampaignDefinition> = {}): CampaignDefinition {
  return {
    version: 1,
    name: "launch",
    workspace_id: WS,
    orchestrator: "hub",
    state: "active",
    created_at: "2026-12-07T00:00:00.000Z",
    goal: "Ship it",
    participants: [
      { project_id: "hub", role: "orchestrator" },
      { project_id: "api", role: "service", depends_on: ["hub"] },
      { project_id: "web", role: "client", depends_on: ["api"] },
      { project_id: "docs", role: "writer" },
    ],
    milestones: [],
    prefixes: { artifacts: "launch-" },
    poll_interval_minutes: 10,
    ...overrides,
  };
}

/** In-memory change feed and document store with request counting. */
class FakeFeed implements WatchBackend {
  entries: ChangeFeedEntry[] = [];
  documents = new Map<string, string>();
  requests: string[] = [];
  failNext = false;
  unavailable = false;
  pageSize = 1000;

  publish(project: string, docPath: string, content: string): string {
    const digest = sha256Digest(content);
    this.documents.set(`${project}:${docPath}`, content);
    this.entries.push({ seq: this.entries.length + 1, scope: "source", project_id: project, path: docPath, change: "upsert", digest, content_type: "text/markdown", changed_at: 1 });
    return digest;
  }

  remove(project: string, docPath: string): void {
    this.documents.delete(`${project}:${docPath}`);
    this.entries.push({ seq: this.entries.length + 1, scope: "source", project_id: project, path: docPath, change: "delete", digest: null, content_type: "text/markdown", changed_at: 1 });
  }

  async listChanges(query: ChangeFeedQuery) {
    this.requests.push(`changes since=${String(query.since)} prefix=${String(query.prefix)} project=${String(query.projectId)}`);
    if (this.unavailable) throw new ChangeFeedUnavailableError("The workspace backend does not offer a change feed yet (404).");
    if (this.failNext) {
      this.failNext = false;
      throw new Error("HTTP 503");
    }
    const latest = this.entries.length;
    if (query.since === undefined) return { changes: [], latest_seq: latest, has_more: false, next_since: latest };
    const matching = this.entries.filter((entry) =>
      entry.seq > (query.since as number)
      && (query.prefix === undefined || entry.path.startsWith(query.prefix))
      && (query.projectId === undefined || entry.project_id === query.projectId));
    const limit = Math.min(query.limit ?? 500, this.pageSize);
    const changes = matching.slice(0, limit);
    const hasMore = matching.length > limit;
    return { changes, latest_seq: latest, has_more: hasMore, next_since: hasMore ? changes[changes.length - 1].seq : latest };
  }

  async getDocument(project: string, docPath: string) {
    this.requests.push(`doc ${project}:${docPath}`);
    return this.documents.get(`${project}:${docPath}`);
  }
}

const msgPath = (from: string, to: string, seq: number, slug = "note") =>
  `.reffy/artifacts/launch-msg-${from}-to-${to}-${String(seq).padStart(3, "0")}-${slug}.md`;
const body = (header: string) => `---\n${header}\n---\n# Title\n`;
const DEF_PATH = ".reffy/campaigns/launch.json";
const CHANGE = ".reffy/reffyspec/changes";

async function setup(local: string, options: { definition?: CampaignDefinition } = {}) {
  const repo = await createTempRepo();
  const feed = new FakeFeed();
  const def = options.definition ?? definition();
  if (local === def.orchestrator) {
    await mkdir(path.join(repo.refsDir, "campaigns"), { recursive: true });
    await writeFile(path.join(repo.refsDir, "campaigns", "launch.json"), JSON.stringify(def), "utf8");
  } else {
    feed.publish(def.orchestrator, DEF_PATH, JSON.stringify(def));
  }
  let clock = new Date("2026-12-07T10:00:00.000Z");
  const watch = (extra: { force?: boolean; backfill?: "addressed" | "all" | "none"; name?: string } = {}) => runWatch({
    repoRoot: repo.repoRoot,
    projectId: local,
    memberships: [{ name: "launch", workspace_id: WS, orchestrator: def.orchestrator }],
    force: true,
    now: () => clock,
    openBackend: async () => feed,
    ...extra,
  });
  const advance = (minutes: number) => {
    clock = new Date(clock.getTime() + minutes * 60_000);
  };
  const writeLocal = async (filename: string, content: string) => {
    await writeFile(path.join(repo.artifactsDir, filename), content, "utf8");
  };
  return { repo, feed, watch, advance, writeLocal };
}

describe("scheduling", () => {
  it("floors the interval at five minutes and takes the shortest", () => {
    expect(workspaceIntervalMinutes([1])).toBe(5);
    expect(workspaceIntervalMinutes([30, 15])).toBe(15);
    expect(workspaceIntervalMinutes([])).toBe(10);
  });

  it("doubles the wait per failure up to four hours", () => {
    expect(pollWaitMinutes(10, 0)).toBe(10);
    expect(pollWaitMinutes(10, 1)).toBe(20);
    expect(pollWaitMinutes(10, 3)).toBe(80);
    expect(pollWaitMinutes(10, 10)).toBe(240);
  });

  it("is due without a next poll time or once it has passed", () => {
    const now = new Date("2026-12-07T10:00:00.000Z");
    expect(isDue(undefined, now)).toBe(true);
    expect(isDue({ failures: 0, next_poll_at: "2026-12-07T10:05:00.000Z" }, now)).toBe(false);
    expect(isDue({ failures: 0, next_poll_at: "2026-12-07T09:55:00.000Z" }, now)).toBe(true);
  });

  it("makes no request when the workspace is not due", async () => {
    const { feed, watch, advance } = await setup("api");
    await watch();
    feed.requests = [];
    advance(4);
    const result = await watch({ force: false });
    expect(feed.requests).toEqual([]);
    expect(result.skipped).toEqual([expect.objectContaining({ workspace_id: WS, reason: "not_due" })]);
    advance(7);
    await watch({ force: false });
    expect(feed.requests).toHaveLength(1);
  });

  it("polls a one-minute campaign no more often than every five minutes", async () => {
    const { feed, watch, advance } = await setup("hub", { definition: definition({ poll_interval_minutes: 1 }) });
    await watch({ force: false });
    feed.requests = [];
    advance(2);
    await watch({ force: false });
    expect(feed.requests).toEqual([]);
    advance(3);
    await watch({ force: false });
    expect(feed.requests).toHaveLength(1);
  });

  it("backs off after a failure and reports exit code 4 with nothing pending", async () => {
    const { repo, feed, watch } = await setup("hub");
    await watch();
    feed.failNext = true;
    const failed = await watch();
    expect(failed.failures).toHaveLength(1);
    expect(watchExitCode(failed)).toBe(4);
    const state = await readWatchState(repo.repoRoot);
    expect(state.workspaces[WS]).toMatchObject({ failures: 1, last_error: "HTTP 503" });
    expect(Date.parse(state.workspaces[WS].next_poll_at as string) - Date.parse(state.workspaces[WS].last_poll_at as string)).toBe(20 * 60_000);
    await watch();
    expect((await readWatchState(repo.repoRoot)).workspaces[WS].failures).toBe(0);
  });

  it("reports a backend without the feed as a configuration error, without other reads", async () => {
    const { feed, watch } = await setup("api");
    feed.unavailable = true;
    const result = await watch();
    expect(result.feed_unavailable).toMatch(/change feed/);
    expect(watchExitCode(result)).toBe(1);
    expect(feed.requests.every((request) => request.startsWith("changes"))).toBe(true);
  });
});

describe("watched projects", () => {
  it("watches every participant as orchestrator, and the orchestrator and dependencies otherwise", () => {
    expect([...watchedProjects(definition(), "hub")].sort()).toEqual(["api", "docs", "web"]);
    expect([...watchedProjects(definition(), "web")].sort()).toEqual(["api", "hub"]);
    expect([...watchedProjects(definition(), "docs")]).toEqual(["hub"]);
  });
});

describe("polling", () => {
  it("makes one feed request per steady poll for a project in two campaigns of one workspace", async () => {
    const { repo, feed } = await setup("hub");
    const second = definition({ name: "beta", prefixes: { artifacts: "beta-" } });
    await writeFile(path.join(repo.refsDir, "campaigns", "beta.json"), JSON.stringify(second), "utf8");
    const watch = () => runWatch({
      repoRoot: repo.repoRoot, projectId: "hub", force: true, backfill: "none",
      memberships: [{ name: "launch", workspace_id: WS, orchestrator: "hub" }, { name: "beta", workspace_id: WS, orchestrator: "hub" }],
      openBackend: async () => feed,
    });
    await watch();
    feed.requests = [];
    await watch();
    expect(feed.requests).toEqual(["changes since=0 prefix=undefined project=undefined"]);
  });

  it("follows pages and saves the cursor at the end", async () => {
    const { repo, feed, watch } = await setup("hub");
    await watch();
    feed.pageSize = 2;
    for (let seq = 1; seq <= 5; seq += 1) feed.publish("api", msgPath("api", "hub", seq), body("kind: notice"));
    const result = await watch();
    expect(result.new_events).toHaveLength(5);
    expect(feed.requests.filter((request) => request.startsWith("changes since=")).slice(-3)).toEqual([
      "changes since=0 prefix=undefined project=undefined",
      "changes since=2 prefix=undefined project=undefined",
      "changes since=4 prefix=undefined project=undefined",
    ]);
    expect((await readWatchState(repo.repoRoot)).workspaces[WS].cursor).toBe(5);
  });

  it("re-reads entries after a crash before the cursor is saved and appends nothing new", async () => {
    const { repo, feed, watch } = await setup("hub");
    await watch();
    const saved = await readFile(watchStatePath(repo.repoRoot), "utf8");
    feed.publish("api", msgPath("api", "hub", 1), body("kind: ask"));
    expect((await watch()).new_events).toHaveLength(1);
    await writeFile(watchStatePath(repo.repoRoot), saved, "utf8");
    const again = await watch();
    expect(again.new_events).toEqual([]);
    expect((await readInbox(repo.repoRoot)).events).toHaveLength(1);
  });

  it("skips the poll while another live watcher holds the lock", async () => {
    const { repo, feed, watch } = await setup("hub");
    const release = await acquireWatchLock(repo.repoRoot, new Date());
    expect(release).not.toBeNull();
    const result = await watch();
    expect(result.skipped).toEqual([{ workspace_id: WS, reason: "locked" }]);
    expect(feed.requests).toEqual([]);
    await release?.();
    expect((await watch()).polled).toEqual([WS]);
  });

  it("takes over a stale lock", async () => {
    const { repo, watch } = await setup("hub");
    await mkdir(path.join(repo.refsDir, "state"), { recursive: true });
    await writeFile(path.join(repo.refsDir, "state", "watch.lock"), JSON.stringify({ pid: 999_999_999, started_at: "2026-12-07T09:00:00.000Z" }), "utf8");
    expect((await watch()).polled).toEqual([WS]);
  });
});

describe("events", () => {
  it("observes participant acknowledgements with one document read and the existing feed request", async () => {
    const { repo, feed, watch } = await setup("hub");
    await watch();
    const saved = await readFile(watchStatePath(repo.repoRoot), "utf8");
    const oldBackfill = (await readWatchState(repo.repoRoot)).campaigns.launch.backfill;
    const path = msgPath("api", "web", 1);
    const contract = { project: "web", path: ".reffy/artifacts/surface.md", digest: sha256Digest("contract") };
    feed.publish("api", path, body(`kind: ack\nreplies_to: web/001\ncontract: ${JSON.stringify(contract)}`));
    feed.requests = [];

    const result = await watch({ backfill: "all" });
    expect(result.new_events).toEqual([expect.objectContaining({
      ref: "api/001", to: "web", kind: "ack", replies_to: "web/001", observed: true, contract,
    })]);
    expect(result.pending).toEqual([]);
    expect(watchExitCode(result)).toBe(0);
    expect(feed.requests).toEqual([
      "changes since=0 prefix=undefined project=undefined",
      `doc api:${path}`,
    ]);
    const state = await readWatchState(repo.repoRoot);
    expect(state.campaigns.launch.backfill).toEqual(oldBackfill);
    expect(state.workspaces[WS].cursor).toBe(1);

    await writeFile(watchStatePath(repo.repoRoot), saved, "utf8");
    feed.requests = [];
    expect((await watch()).new_events).toEqual([]);
    expect(feed.requests).toEqual(["changes since=0 prefix=undefined project=undefined"]);
  });

  it("keeps direct and broadcast work separate and ignores withdrawals and replies for observations", async () => {
    const { repo, feed, watch } = await setup("hub");
    await watch();
    feed.publish("api", msgPath("api", "hub", 1), body("kind: ask"));
    feed.publish("api", msgPath("api", "web", 2), body("kind: notice\nwithdraws: api/001"));
    feed.publish("docs", msgPath("docs", "all", 1), body("kind: notice"));
    feed.publish("docs", msgPath("docs", "outside", 2), body("kind: ask"));
    const result = await watch();
    expect(result.new_events.map((event) => event.ref)).toEqual(["api/001", "api/002", "docs/001"]);
    expect(result.pending.map((event) => event.ref)).toEqual(["api/001", "docs/001"]);
    expect(watchExitCode(result)).toBe(3);
    expect(await acknowledgeReply(repo.repoRoot, "launch", "api/002", "hub/001", new Date())).toEqual([]);
    expect(observedEvents(await readInbox(repo.repoRoot)).map((event) => event.ref)).toEqual(["api/002"]);
  });

  it("reads observations from the body cache and preserves metadata for the matching revision", async () => {
    const { repo, feed, watch } = await setup("hub");
    await watch();
    const path = msgPath("api", "web", 1);
    const first = body("kind: ask");
    const digest = feed.publish("api", path, first);
    await writeCachedBody(repo.repoRoot, digest, first);
    feed.publish("api", path, body("kind: notice\nreplies_to: web/003"));
    feed.requests = [];
    const result = await watch();
    expect(result.new_events).toEqual([
      expect.objectContaining({ observed: true, kind: "ask" }),
      expect.objectContaining({ observed: true, revised: true, kind: "notice", replies_to: "web/003" }),
    ]);
    expect(feed.requests).toEqual(["changes since=0 prefix=undefined project=undefined", `doc api:${path}`]);
  });

  it("records messages addressed to this project or to all, with kind, references, and a cached body", async () => {
    const { repo, feed, watch } = await setup("web");
    await watch();
    feed.requests = [];
    const askBody = body("kind: ask");
    const digest = feed.publish("api", msgPath("api", "web", 1, "grant"), askBody);
    feed.publish("docs", msgPath("docs", "all", 1, "style"), body("kind: notice"));
    feed.publish("api", msgPath("api", "hub", 2, "other"), body("kind: ask"));
    feed.publish("hub", msgPath("hub", "web", 1, "reply"), body("kind: answer\nreplies_to: web/001"));
    const result = await watch();
    expect(result.new_events.map((event) => [event.ref, event.kind, event.to])).toEqual([
      ["api/001", "ask", "web"],
      ["docs/001", "notice", "all"],
      ["hub/001", "answer", "web"],
    ]);
    expect(result.new_events[2].replies_to).toBe("web/001");
    expect(observedEvents(await readInbox(repo.repoRoot))).toEqual([]);
    expect(feed.requests).not.toContain(`doc api:${msgPath("api", "hub", 2, "other")}`);
    expect(result.new_events[0].id).toBe(`launch:api:${msgPath("api", "web", 1, "grant")}@${digest}`);
    expect(await readCachedBody(repo.repoRoot, digest)).toBe(askBody);
    expect(watchExitCode(result)).toBe(3);
  });

  it("marks an edited message revised and an invalid one invalid, and still records a message it cannot read", async () => {
    const { feed, watch } = await setup("hub");
    await watch();
    feed.publish("api", msgPath("api", "hub", 1), body("kind: ask"));
    await watch();
    feed.publish("api", msgPath("api", "hub", 1), body("kind: ask\nreplies_to: hub/001"));
    feed.publish("api", msgPath("api", "hub", 2), "no frontmatter");
    feed.publish("api", msgPath("api", "hub", 3), body("kind: notice"));
    feed.documents.delete(`api:${msgPath("api", "hub", 3)}`);
    const result = await watch();
    expect(result.new_events[0]).toMatchObject({ ref: "api/001", revised: true, replies_to: "hub/001" });
    expect(result.new_events[1]).toMatchObject({ ref: "api/002", invalid: true });
    expect(result.new_events[2].ref).toBe("api/003");
    expect(result.new_events[2].kind).toBeUndefined();
  });

  it("records definition updates, adds watched projects with a limited backfill, and stops after close", async () => {
    const { repo, feed, watch } = await setup("docs");
    await watch();
    feed.publish("web", ".reffy/artifacts/launch-status.md", "web status");
    feed.publish("web", msgPath("web", "docs", 1), body("kind: ask"));
    let result = await watch();
    expect(result.new_events.map((event) => event.event)).toEqual(["message"]);

    const grown = definition({ participants: [...definition().participants.slice(0, 3), { project_id: "docs", role: "writer", depends_on: ["web"] }] });
    feed.publish("hub", DEF_PATH, JSON.stringify(grown));
    result = await watch();
    expect(result.new_events.map((event) => event.event)).toEqual(["definition"]);
    expect(feed.requests.at(-1)).toBe("changes since=0 prefix=.reffy/artifacts/launch- project=web");

    feed.publish("web", ".reffy/artifacts/launch-status.md", "web status 2");
    result = await watch();
    expect(result.new_events.map((event) => [event.event, event.project])).toEqual([["document", "web"]]);

    feed.publish("hub", DEF_PATH, JSON.stringify({ ...grown, state: "closed", closed_at: "2026-12-08T00:00:00.000Z" }));
    result = await watch();
    expect(result.new_events).toEqual([expect.objectContaining({ event: "definition", state: "closed" })]);
    expect((await readWatchState(repo.repoRoot)).campaigns.launch.closed).toBe(true);
    feed.requests = [];
    feed.publish("hub", msgPath("hub", "docs", 1), body("kind: ask"));
    result = await watch();
    expect(result.new_events).toEqual([]);
    expect(feed.requests).toEqual([]);
  });

  it("reports a deleted definition", async () => {
    const { feed, watch } = await setup("api");
    await watch();
    feed.remove("hub", DEF_PATH);
    const result = await watch();
    expect(result.warnings.join("\n")).toMatch(/deleted the campaign definition/);
    expect(result.new_events).toEqual([expect.objectContaining({ event: "definition", deleted: true })]);
  });

  it("groups a linked change's entries per poll, notices a section added later, and reports an archive", async () => {
    const { feed, watch } = await setup("hub");
    await watch();
    feed.publish("api", `${CHANGE}/add-x/proposal.md`, "# Change\n\n## Campaign\nlaunch\n");
    for (const file of ["tasks.md", "design.md", "specs/a/spec.md", "specs/b/spec.md", "specs/c/spec.md"]) {
      feed.publish("api", `${CHANGE}/add-x/${file}`, file);
    }
    feed.publish("api", `${CHANGE}/add-y/tasks.md`, "tasks");
    feed.publish("api", `${CHANGE}/add-y/proposal.md`, "# Change\n");
    let result = await watch();
    expect(result.new_events).toHaveLength(1);
    expect(result.new_events[0]).toMatchObject({ event: "change", change_id: "add-x", seq: 6 });
    expect(result.new_events[0].paths).toHaveLength(6);
    expect(result.new_events[0].id).toBe("launch:api:add-x@6");

    feed.requests = [];
    feed.publish("api", `${CHANGE}/add-y/tasks.md`, "tasks 2");
    result = await watch();
    expect(result.new_events).toEqual([]);
    expect(feed.requests.filter((request) => request.startsWith("doc"))).toEqual([]);

    feed.publish("api", `${CHANGE}/add-y/proposal.md`, "# Change\n\n## Campaign\n`launch`\n");
    result = await watch();
    expect(result.new_events).toEqual([expect.objectContaining({ event: "change", change_id: "add-y" })]);

    feed.publish("api", `${CHANGE}/archive/2026-12-08-add-x/proposal.md`, "archived");
    feed.publish("api", `${CHANGE}/archive/2026-12-08-add-x/tasks.md`, "archived");
    result = await watch();
    expect(result.new_events).toEqual([expect.objectContaining({ event: "change", change_id: "add-x", archived: true, path: `${CHANGE}/archive/2026-12-08-add-x` })]);
  });

  it("reads the archived proposal once for a change archived before the watcher saw it", async () => {
    const { feed, watch } = await setup("hub");
    await watch();
    const linked = `${CHANGE}/archive/2026-12-08-add-old`;
    const unlinked = `${CHANGE}/archive/2026-12-08-add-other`;
    feed.publish("api", `${linked}/proposal.md`, "# Change\n\n## Campaign\nlaunch\n");
    feed.publish("api", `${linked}/tasks.md`, "tasks");
    feed.publish("api", `${unlinked}/proposal.md`, "# Change\n");
    feed.publish("api", `${unlinked}/tasks.md`, "tasks");
    feed.requests = [];
    const result = await watch();
    expect(result.new_events).toEqual([expect.objectContaining({ event: "change", change_id: "add-old", archived: true, paths: [`${linked}/proposal.md`, `${linked}/tasks.md`] })]);
    expect(feed.requests.filter((request) => request.startsWith("doc"))).toEqual([
      `doc api:${linked}/proposal.md`,
      `doc api:${unlinked}/proposal.md`,
    ]);
  });

  it("ignores changes and documents from projects it does not watch", async () => {
    const { feed, watch } = await setup("api");
    await watch();
    feed.publish("web", `${CHANGE}/add-z/proposal.md`, "## Campaign\nlaunch\n");
    feed.publish("web", ".reffy/artifacts/launch-status.md", "status");
    feed.publish("hub", ".reffy/artifacts/launch-log.md", "log");
    const result = await watch();
    expect(result.new_events.map((event) => [event.event, event.project])).toEqual([["document", "hub"]]);
  });

  it("follows acknowledged contracts through revision, archive, and removal", async () => {
    const { repo, feed, watch, writeLocal } = await setup("web");
    const design = `${CHANGE}/add-api/design.md`;
    const digest = feed.publish("api", design, "v1");
    feed.publish("api", `${CHANGE}/add-api/proposal.md`, "## Campaign\nlaunch\n");
    await watch();
    await writeLocal("launch-msg-web-to-api-001-ack.md", body(`kind: ack\ncontract:\n  project: api\n  path: ${design}\n  digest: "${digest}"`));

    const revisedDigest = feed.publish("api", design, "v2");
    feed.publish("api", `${CHANGE}/add-api/tasks.md`, "tasks");
    let result = await watch();
    expect(result.new_events.map((event) => [event.event, event.status ?? null])).toEqual([["contract", "revised"], ["change", null]]);
    expect(result.new_events[0].digest).toBe(revisedDigest);
    expect(result.new_events[1].paths).toEqual([`${CHANGE}/add-api/tasks.md`]);

    await acknowledgeContract(repo.repoRoot, "launch", { project: "api", path: design, digest: revisedDigest }, "web/002", new Date());
    expect(pendingEvents(await readInbox(repo.repoRoot)).filter((event) => event.event === "contract")).toEqual([]);

    feed.publish("api", design, "v1");
    const archived = `${CHANGE}/archive/2026-12-08-add-api/design.md`;
    feed.remove("api", design);
    feed.publish("api", archived, "v1");
    result = await watch();
    const contract = result.new_events.find((event) => event.event === "contract" && event.status === "moved");
    expect(contract).toMatchObject({ moved_to: archived });
    expect(result.new_events.filter((event) => event.event === "change").flatMap((event) => event.paths ?? [])).not.toContain(archived);

    feed.publish("api", archived, "v3");
    result = await watch();
    expect(result.new_events).toEqual([expect.objectContaining({ event: "contract", status: "revised", path: archived })]);

    feed.remove("api", archived);
    result = await watch();
    expect(result.new_events).toEqual([expect.objectContaining({ event: "contract", status: "removed" })]);
  });

  it("closes a withdrawn ask and still records the notice", async () => {
    const { repo, feed, watch } = await setup("hub");
    await watch();
    feed.publish("api", msgPath("api", "hub", 1, "ask"), body("kind: ask"));
    await watch();
    feed.publish("api", msgPath("api", "hub", 2, "withdraw"), body("kind: notice\nwithdraws: api/001"));
    await watch();
    const inbox = await readInbox(repo.repoRoot);
    expect(pendingEvents(inbox).map((event) => event.ref)).toEqual(["api/002"]);
    expect([...inbox.acks.values()][0].action).toBe("withdrawn by api/002");
  });
});

describe("backfill", () => {
  it.each(["addressed", "all", "none"] as const)("handles observations in initial %s backfill", async (backfill) => {
    const { feed, watch } = await setup("hub");
    feed.publish("api", msgPath("api", "web", 1), body("kind: ask"));
    const result = await watch({ backfill });
    expect(result.pending).toEqual([]);
    expect(result.new_events).toEqual(backfill === "all"
      ? [expect.objectContaining({ ref: "api/001", observed: true, backfill: true })]
      : []);
  });

  it("backfills observations from a newly added participant using that project's history only", async () => {
    const initial = definition();
    const { repo, feed, watch } = await setup("hub", { definition: initial });
    const message = msgPath("new-project", "web", 1);
    feed.publish("new-project", message, body("kind: ask"));
    expect((await watch({ backfill: "all" })).new_events).toEqual([]);
    await writeFile(path.join(repo.repoRoot, DEF_PATH), JSON.stringify({
      ...initial, participants: [...initial.participants, { project_id: "new-project", role: "tester" }],
    }));
    feed.requests = [];
    expect((await watch()).new_events).toEqual([
      expect.objectContaining({ ref: "new-project/001", observed: true, backfill: true }),
    ]);
    expect(feed.requests).toEqual([
      "changes since=1 prefix=undefined project=undefined",
      "changes since=0 prefix=.reffy/artifacts/launch- project=new-project",
      `doc new-project:${message}`,
    ]);
    feed.requests = [];
    expect((await watch()).new_events).toEqual([]);
    expect(feed.requests).toEqual(["changes since=1 prefix=undefined project=undefined"]);
  });

  async function history() {
    const ctx = await setup("web");
    ctx.feed.publish("api", msgPath("api", "web", 1, "answered"), body("kind: ask"));
    ctx.feed.publish("api", msgPath("api", "web", 2, "open"), body("kind: ask"));
    ctx.feed.publish("hub", msgPath("hub", "all", 1, "kickoff"), body("kind: notice"));
    ctx.feed.publish("hub", ".reffy/artifacts/launch-status.md", "status");
    ctx.feed.publish("docs", ".reffy/artifacts/launch-style.md", "unwatched");
    await ctx.writeLocal("launch-msg-web-to-api-001-reply.md", body("kind: answer\nreplies_to: api/001"));
    return ctx;
  }

  it("queues unanswered messages addressed to this project by default", async () => {
    const { feed, watch } = await history();
    const result = await watch();
    expect(result.new_events.map((event) => event.ref)).toEqual(["api/002"]);
    expect(result.new_events[0].backfill).toBe(true);
    expect(feed.requests.filter((request) => request.startsWith("doc"))).toEqual([
      `doc hub:${DEF_PATH}`,
      `doc api:${msgPath("api", "web", 2, "open")}`,
    ]);
  });

  it("also queues broadcasts and watched documents with all, and nothing with none", async () => {
    const all = await history();
    expect((await all.watch({ backfill: "all" })).new_events.map((event) => event.ref ?? event.path)).toEqual([
      "api/002", "hub/001", ".reffy/artifacts/launch-status.md",
    ]);
    const none = await history();
    expect((await none.watch({ backfill: "none" })).new_events).toEqual([]);
  });

  it("backfills a second campaign in a workspace that already has a cursor, and records an entry seen twice once", async () => {
    const { repo, feed, watch } = await setup("hub");
    await watch();
    const beta = definition({ name: "beta", prefixes: { artifacts: "beta-" } });
    await writeFile(path.join(repo.refsDir, "campaigns", "beta.json"), JSON.stringify(beta), "utf8");
    feed.publish("api", ".reffy/artifacts/beta-msg-api-to-hub-001-hello.md", body("kind: ask"));
    const result = await runWatch({
      repoRoot: repo.repoRoot, projectId: "hub", force: true,
      memberships: [{ name: "launch", workspace_id: WS, orchestrator: "hub" }, { name: "beta", workspace_id: WS, orchestrator: "hub" }],
      openBackend: async () => feed,
    });
    expect(result.new_events.map((event) => [event.campaign, event.ref])).toEqual([["beta", "api/001"]]);
  });
});

describe("inbox", () => {
  it("numbers events, drops duplicate ids, and resolves numbers and references", async () => {
    const { repo } = await setup("hub");
    const now = new Date();
    const draft = { id: "launch:api:x@1", campaign: "launch", event: "message" as const, project: "api", path: "x", digest: "sha256:1", seq: 1, ref: "api/001" };
    expect((await appendEvents(repo.repoRoot, [draft, draft], now)).map((event) => event.n)).toEqual([1]);
    await appendEvents(repo.repoRoot, [draft, { ...draft, id: "launch:api:x@2", digest: "sha256:2", seq: 2, revised: true }], now);
    const inbox = await readInbox(repo.repoRoot);
    expect(inbox.events.map((event) => event.n)).toEqual([1, 2]);
    expect(resolveSelector(inbox, "2").map((event) => event.n)).toEqual([2]);
    expect(resolveSelector(inbox, "api/001").map((event) => event.n)).toEqual([1, 2]);

    await acknowledgeReply(repo.repoRoot, "launch", "api/001", "hub/004", now);
    const after = await readInbox(repo.repoRoot);
    expect(pendingEvents(after)).toEqual([]);
    expect(after.acks.get("launch:api:x@1")?.action).toBe("answered hub/004");
    expect(resolveSelector(after, "api/001").map((event) => event.n)).toEqual([2]);
    expect(await acknowledgeEvents(repo.repoRoot, after.events, "again", now)).toEqual([]);
  });
});
