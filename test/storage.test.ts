import { mkdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { deriveManifestIdentity } from "../src/manifest.js";
import { ReferencesStore } from "../src/storage.js";
import { createTempRepo } from "./helpers.js";

describe("ReferencesStore", () => {
  it("exposes manifest-backed workspace identity", async () => {
    const repo = await createTempRepo();
    const store = new ReferencesStore(repo.repoRoot);

    await expect(store.getWorkspaceIdentity()).resolves.toEqual({
      project_id: deriveManifestIdentity(repo.repoRoot).project_id,
      workspace_ids: deriveManifestIdentity(repo.repoRoot).workspace_ids,
    });
  });

  it("creates, updates, and deletes artifacts", async () => {
    const repo = await createTempRepo();
    const store = new ReferencesStore(repo.repoRoot);

    const created = await store.createArtifact({
      name: "Test Artifact",
      content: "hello",
    });

    expect(created.filename).toMatch(/test-artifact/);
    expect((await store.listArtifacts()).length).toBeGreaterThanOrEqual(1);
    expect(await store.getArtifact(created.id)).not.toBeNull();

    const updated = await store.updateArtifact(created.id, {
      name: "Renamed",
      content: "updated content",
      tags: ["x"],
    });

    expect(updated?.name).toBe("Renamed");
    expect(updated?.tags).toEqual(["x"]);

    const deleted = await store.deleteArtifact(created.id);
    expect(deleted).toBe(true);
    expect(await store.getArtifact(created.id)).toBeNull();
  });

  it("reindexes artifacts that exist on disk but not in manifest", async () => {
    const repo = await createTempRepo();
    const store = new ReferencesStore(repo.repoRoot);

    await writeFile(path.join(store.artifactsDir, "new-note.md"), "note", "utf8");
    const result = await store.reindexArtifacts();

    expect(result.added).toBe(1);
    const artifacts = await store.listArtifacts();
    expect(artifacts.some((a) => a.filename === "new-note.md")).toBe(true);
  });

  it("removes manifest entries for files deleted from artifacts directory", async () => {
    const repo = await createTempRepo();
    const store = new ReferencesStore(repo.repoRoot);

    const created = await store.createArtifact({
      name: "to delete",
      content: "remove me",
    });
    await rm(path.join(store.artifactsDir, created.filename), { force: true });

    const result = await store.reindexArtifacts();
    expect(result.removed).toBe(1);
    expect(result.total).toBe(0);
    expect(await store.getArtifact(created.id)).toBeNull();
  });

  it("updates artifact updated_at during reindex when file content changes on disk", async () => {
    const repo = await createTempRepo();
    const store = new ReferencesStore(repo.repoRoot);

    await writeFile(path.join(store.artifactsDir, "tracked-note.md"), "first", "utf8");
    await store.reindexArtifacts();
    const before = (await store.listArtifacts()).find((artifact) => artifact.filename === "tracked-note.md");
    expect(before).toBeDefined();

    const filePath = path.join(store.artifactsDir, "tracked-note.md");
    await writeFile(filePath, "second update with different size", "utf8");
    const future = new Date(Date.now() + 5_000);
    await utimes(filePath, future, future);

    await store.reindexArtifacts();
    const after = (await store.listArtifacts()).find((artifact) => artifact.filename === "tracked-note.md");
    expect(after).toBeDefined();
    expect(after?.created_at).toBe(before?.created_at);
    expect(Date.parse(after?.updated_at ?? "")).toBeGreaterThan(Date.parse(before?.updated_at ?? ""));
    expect(after?.updated_at).not.toBe(before?.updated_at);
  });

  it("validates manifest through store facade", async () => {
    const repo = await createTempRepo();
    const store = new ReferencesStore(repo.repoRoot);
    const result = await store.validateManifest();
    expect(result.ok).toBe(true);
  });

  it("records planning outputs against selected artifacts", async () => {
    const repo = await createTempRepo();
    const store = new ReferencesStore(repo.repoRoot);
    const created = await store.createArtifact({
      name: "Planning Input",
      content: "context",
    });

    const result = await store.linkPlanningOutputs(
      [created.filename],
      [".reffy/reffyspec/changes/add-demo/proposal.md", ".reffy/reffyspec/changes/add-demo/tasks.md"],
      "add-demo",
    );

    expect(result.linked).toBe(1);
    const updated = await store.getArtifact(created.id);
    expect(updated?.related_changes).toContain("add-demo");
    expect(updated?.derived_outputs).toContain(".reffy/reffyspec/changes/add-demo/proposal.md");
  });

  it("prepares and commits scoped derived-output reconciliation", async () => {
    const repo = await createTempRepo();
    const store = new ReferencesStore(repo.repoRoot);
    const created = await store.createArtifact({ name: "Planning Input", content: "context" });
    const activeProposal = ".reffy/reffyspec/changes/add-demo/proposal.md";
    const missingDesign = ".reffy/reffyspec/changes/add-demo/design.md";
    const unrelated = ".reffy/reffyspec/changes/keep-demo/proposal.md";
    await mkdir(path.dirname(path.join(repo.repoRoot, activeProposal)), { recursive: true });
    await mkdir(path.dirname(path.join(repo.repoRoot, unrelated)), { recursive: true });
    await writeFile(path.join(repo.repoRoot, activeProposal), "proposal", "utf8");
    await writeFile(path.join(repo.repoRoot, unrelated), "unrelated", "utf8");
    await store.linkPlanningOutputs([created.filename], [activeProposal, missingDesign, unrelated], "add-demo");

    const archivedProposal = ".reffy/reffyspec/changes/archive/2026-01-01-add-demo/proposal.md";
    const prepared = await store.prepareDerivedOutputReconciliation(
      { [activeProposal]: archivedProposal },
      ".reffy/reffyspec/changes/add-demo",
    );
    expect(prepared.updated).toBe(1);
    expect((await store.getArtifact(created.id))?.derived_outputs).toEqual([
      activeProposal,
      missingDesign,
      unrelated,
    ]);

    await prepared.commit();
    expect((await store.getArtifact(created.id))?.derived_outputs).toEqual([archivedProposal, unrelated]);
  });
});

describe("ReferencesStore campaigns and planning reconciliation", () => {
  it("adds campaign memberships and refuses a duplicate", async () => {
    const repo = await createTempRepo();
    const store = new ReferencesStore(repo.repoRoot);
    expect(await store.getCampaignMemberships()).toEqual([]);
    await store.addCampaignMembership({ name: "launch", workspace_id: "ws-a", orchestrator: "hub" });
    const memberships = await store.getCampaignMemberships();
    expect(memberships).toEqual([{ name: "launch", workspace_id: "ws-a", orchestrator: "hub" }]);
    memberships[0].name = "mutated";
    expect((await store.getCampaignMemberships())[0].name).toBe("launch");
    await expect(store.addCampaignMembership({ name: "launch", workspace_id: "ws-a", orchestrator: "api" })).rejects.toThrow(/already records campaign "launch"/);
  });

  it("reconciles an active change's outputs on reindex and leaves archived and absent changes alone", async () => {
    const repo = await createTempRepo();
    const changes = path.join(repo.refsDir, "reffyspec", "changes");
    const prefix = ".reffy/reffyspec/changes";
    await mkdir(path.join(changes, "add-x", "specs", "real"), { recursive: true });
    await writeFile(path.join(changes, "add-x", "proposal.md"), "# x\n", "utf8");
    await writeFile(path.join(changes, "add-x", "tasks.md"), "- [ ] 1\n", "utf8");
    await writeFile(path.join(changes, "add-x", "specs", "real", "spec.md"), "## ADDED Requirements\n", "utf8");
    await mkdir(path.join(changes, "add-x", "specs", "empty"), { recursive: true });
    await writeFile(path.join(repo.artifactsDir, "idea.md"), "# Idea\n", "utf8");
    await writeFile(path.join(repo.artifactsDir, "other.md"), "# Other\n", "utf8");

    const store = new ReferencesStore(repo.repoRoot);
    await store.reindexArtifacts();
    const raw = JSON.parse(await readFile(repo.manifestPath, "utf8")) as { artifacts: Array<Record<string, unknown>> };
    const idea = raw.artifacts.find((artifact) => artifact.filename === "idea.md") as Record<string, unknown>;
    idea.related_changes = ["add-x", "archive", "nested/id"];
    idea.derived_outputs = [`${prefix}/add-x/proposal.md`, `${prefix}/add-x/specs/renamed/spec.md`, `${prefix}/gone/proposal.md`, "docs/elsewhere.md"];
    const other = raw.artifacts.find((artifact) => artifact.filename === "other.md") as Record<string, unknown>;
    other.derived_outputs = [`${prefix}/archive/2026-12-01-add-old/proposal.md`];
    await writeFile(repo.manifestPath, JSON.stringify(raw), "utf8");

    const first = await store.reindexArtifacts();
    expect(first.planning_outputs_updated).toBe(1);
    const after = JSON.parse(await readFile(repo.manifestPath, "utf8")) as { artifacts: Array<{ filename: string; derived_outputs?: string[] }> };
    expect(after.artifacts.find((artifact) => artifact.filename === "idea.md")?.derived_outputs).toEqual([
      `${prefix}/add-x/proposal.md`,
      `${prefix}/gone/proposal.md`,
      "docs/elsewhere.md",
      `${prefix}/add-x/tasks.md`,
      `${prefix}/add-x/specs/real/spec.md`,
    ]);
    expect(after.artifacts.find((artifact) => artifact.filename === "other.md")?.derived_outputs).toEqual([`${prefix}/archive/2026-12-01-add-old/proposal.md`]);
    expect((await store.reindexArtifacts()).planning_outputs_updated).toBe(0);
  });
});
