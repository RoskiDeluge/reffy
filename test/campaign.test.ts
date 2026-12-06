import path from "node:path";
import { mkdir, writeFile } from "node:fs/promises";

import { describe, expect, it } from "vitest";

import {
  buildCampaignDefinition,
  messageFilename,
  nextMessageNumber,
  parseMessageFilename,
  readProposalCampaignSection,
  renderMessage,
  validateCampaignDefinition,
  validateLocalCampaigns,
  validateMessageFrontmatter,
} from "../src/campaign.js";
import { createTempRepo } from "./helpers.js";

const DIGEST = `sha256:${"c".repeat(64)}`;

function definition(overrides: Record<string, unknown> = {}) {
  return {
    ...buildCampaignDefinition({
      name: "launch", workspaceId: "ws-a", orchestrator: "hub", goal: "Ship it", now: "2026-12-06T00:00:00.000Z",
    }),
    participants: [
      { project_id: "hub", role: "orchestrator" },
      { project_id: "api", role: "service", depends_on: ["hub"] },
    ],
    milestones: [{ id: "M1", title: "Contracts", exit_criterion: "Consumers acknowledge" }],
    ...overrides,
  };
}

describe("campaign definitions", () => {
  const expected = { name: "launch", orchestrator: "hub", workspaceIds: ["ws-a"] };

  it("accepts a well-formed definition", () => {
    expect(validateCampaignDefinition(definition(), expected)).toEqual([]);
  });

  it.each([
    ["another orchestrator", { orchestrator: "api" }, /orchestrator is "api" but this project is "hub"/],
    ["an unknown state", { state: "paused" }, /state must be "active" or "closed"/],
    ["a closed campaign without closed_at", { state: "closed" }, /must record closed_at/],
    ["a foreign workspace", { workspace_id: "ws-b" }, /not one of the manifest's workspace_ids/],
    ["the wrong artifact prefix", { prefixes: { artifacts: "other-" } }, /prefixes.artifacts must be "launch-"/],
    ["a bad change prefix", { prefixes: { artifacts: "launch-", changes: "Ship" } }, /prefixes.changes/],
    ["a duplicate participant", { participants: [{ project_id: "api", role: "a" }, { project_id: "api", role: "b" }] }, /duplicates "api"/],
    ["a dependency on a non-participant", { participants: [{ project_id: "api", role: "a", depends_on: ["ghost"] }] }, /names "ghost", which is not a participant/],
    ["a duplicate milestone", { milestones: [{ id: "M1", title: "a", exit_criterion: "b" }, { id: "M1", title: "c", exit_criterion: "d" }] }, /duplicates milestone "M1"/],
    ["an unknown field", { extra: true }, /unknown field "extra"/],
    ["a workplan outside .reffy", { workplan: "docs/plan.md" }, /workplan must be a path rooted at .reffy/],
    ["a non-positive poll interval", { poll_interval_minutes: 0 }, /poll_interval_minutes/],
  ])("rejects %s", (_label, overrides, pattern) => {
    expect(validateCampaignDefinition(definition(overrides), expected).join("\n")).toMatch(pattern);
  });

  it("checks the name against the file name", () => {
    expect(validateCampaignDefinition(definition(), { name: "other" }).join("\n")).toMatch(/name must be "other"/);
  });
});

describe("campaign message names", () => {
  it("round-trips a name and resolves hyphenated senders", () => {
    const name = messageFilename("launch", { from: "in-vitro-patching", to: "paseo-core", seq: 7, slug: "intake-ack" });
    expect(name).toBe("launch-msg-in-vitro-patching-to-paseo-core-007-intake-ack.md");
    expect(parseMessageFilename(name, "launch", "in-vitro-patching")).toEqual({
      from: "in-vitro-patching", to: "paseo-core", seq: 7, slug: "intake-ack",
    });
  });

  it("ignores other campaigns and reports malformed names", () => {
    expect(parseMessageFilename("reconstitution-msg-a-to-b-001-x.md", "launch")).toBeNull();
    expect(parseMessageFilename("launch-msg-oops.md", "launch")).toMatch(/must follow launch-msg-<from>-to-<to>-<NNN>-<slug>.md/);
  });

  it("assigns the next number from the sender's local messages only", async () => {
    const repo = await createTempRepo();
    for (const file of [
      "launch-msg-hub-to-api-001-a.md",
      "launch-msg-hub-to-all-004-b.md",
      "launch-msg-api-to-hub-009-c.md",
      "other-msg-hub-to-api-020-d.md",
    ]) {
      await writeFile(path.join(repo.artifactsDir, file), "x", "utf8");
    }
    expect(await nextMessageNumber(repo.artifactsDir, "launch", "hub")).toBe(5);
    expect(await nextMessageNumber(repo.artifactsDir, "launch", "rastro")).toBe(1);
  });
});

describe("campaign message frontmatter", () => {
  const message = (header: string) => `---\n${header}\n---\n# Title\n`;

  it("accepts each kind with its required references", () => {
    for (const header of [
      "kind: ask",
      "kind: answer\nreplies_to: api/003",
      `kind: ack\ncontract:\n  project: api\n  path: .reffy/reffyspec/changes/x/design.md\n  digest: "${DIGEST}"`,
      "kind: correction\ncorrects: hub/002",
      "kind: notice\nwithdraws: hub/001",
      "kind: notice\nreplies_to: api/004",
    ]) {
      expect(validateMessageFrontmatter(message(header), "hub").errors).toEqual([]);
    }
  });

  it.each([
    ["no frontmatter", "# Title\n", /must begin with a YAML frontmatter block/],
    ["an unknown kind", message("kind: memo"), /kind must be one of/],
    ["an answer without replies_to", message("kind: answer"), /an answer must name the ask/],
    ["a malformed reference", message("kind: answer\nreplies_to: api-3"), /replies_to must be a message reference/],
    ["an ack without a contract", message("kind: ack"), /an ack must carry a contract/],
    ["an ack with a bad digest", message("kind: ack\ncontract:\n  project: api\n  path: .reffy/x.md\n  digest: abc"), /contract.digest/],
    ["a contract on another kind", message(`kind: ask\ncontract:\n  project: api\n  path: .reffy/x.md\n  digest: "${DIGEST}"`), /contract is only allowed on an ack/],
    ["withdrawing someone else's ask", message("kind: notice\nwithdraws: api/001"), /sender's own asks/],
    ["withdraws on an answer", message("kind: answer\nreplies_to: api/001\nwithdraws: hub/001"), /withdraws is only allowed on a notice/],
    ["corrects on a notice", message("kind: notice\ncorrects: hub/001"), /corrects is only allowed on a correction/],
    ["an unknown field", message("kind: ask\nurgent: true"), /unknown frontmatter field "urgent"/],
  ])("rejects %s", (_label, content, pattern) => {
    expect(validateMessageFrontmatter(content, "hub").errors.join("\n")).toMatch(pattern);
  });

  it("renders frontmatter that validates", () => {
    const content = renderMessage({
      campaign: "launch", from: "hub", to: "all", title: "Feed ack", date: "2026-12-06",
      frontmatter: { kind: "ack", contract: { project: "api", path: ".reffy/a b.md", digest: DIGEST } },
    });
    expect(validateMessageFrontmatter(content, "hub").errors).toEqual([]);
    expect(content).toContain("From `hub` to `all` · 2026-12-06");
  });
});

describe("local campaign validation", () => {
  async function repoWith(memberships: unknown[], definitionJson?: unknown) {
    const repo = await createTempRepo();
    if (definitionJson !== undefined) {
      await mkdir(path.join(repo.refsDir, "campaigns"), { recursive: true });
      await writeFile(path.join(repo.refsDir, "campaigns", "launch.json"), JSON.stringify(definitionJson), "utf8");
    }
    return { repo, identity: { project_id: "hub", workspace_ids: ["ws-a"], campaigns: memberships as never } };
  }

  it("passes when the definition and membership agree", async () => {
    const { repo, identity } = await repoWith([{ name: "launch", workspace_id: "ws-a", orchestrator: "hub" }], definition());
    await writeFile(path.join(repo.artifactsDir, "launch-msg-hub-to-api-001-hello.md"), "---\nkind: notice\n---\n# Hi\n", "utf8");
    const result = await validateLocalCampaigns(repo.repoRoot, identity);
    expect(result).toMatchObject({ ok: true, definition_count: 1, message_count: 1 });
  });

  it("reports a definition without membership and an orchestrator membership without a definition", async () => {
    const orphan = await repoWith([], definition());
    expect((await validateLocalCampaigns(orphan.repo.repoRoot, orphan.identity)).errors.join("\n"))
      .toMatch(/has no entry for this definition/);
    const missing = await repoWith([{ name: "launch", workspace_id: "ws-a", orchestrator: "hub" }]);
    expect((await validateLocalCampaigns(missing.repo.repoRoot, missing.identity)).errors.join("\n"))
      .toMatch(/this project is its orchestrator but has no definition/);
  });

  it("leaves messages of campaigns the project does not belong to alone", async () => {
    const { repo, identity } = await repoWith([]);
    await writeFile(path.join(repo.artifactsDir, "reconstitution-msg-nuveris-to-all-001-kickoff.md"), "no frontmatter", "utf8");
    expect(await validateLocalCampaigns(repo.repoRoot, identity)).toMatchObject({ ok: true, message_count: 0 });
  });
});

describe("proposal campaign section", () => {
  it("reads the section until the next heading", () => {
    expect(readProposalCampaignSection("# Change\n\n## Campaign\nlaunch\n\n## Supersedes\nNone\n")).toEqual(["launch"]);
    expect(readProposalCampaignSection("# Change\n\n## Campaigns overview\nx\n")).toBeUndefined();
    expect(readProposalCampaignSection("## Campaign\n\n## Supersedes\n")).toEqual([]);
  });
});
