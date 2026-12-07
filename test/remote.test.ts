import path from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";

import { describe, expect, it } from "vitest";

import {
  assertWorkspaceSummaryIdentity,
  collectWorkspaceDocuments,
  computePushPlan,
  countGuardedDeletions,
  exceedsMassDeletionGuard,
  ensureManagerInit,
  ensureWorkspaceTarget,
  extractWorkspaceSummaryIdentity,
  PaseoManagerClient,
  PaseoWorkspaceBackendClient,
  readRemoteConfig,
  resolveSelectedWorkspaceId,
  toCanonicalRemotePath,
  updateRemoteConfigMetadata,
  validateChangeFeedPage,
  validateImportResult,
  writeRemoteConfig,
} from "../src/remote.js";
import type { RemoteLinkConfig } from "../src/types.js";
import { createTempRepo } from "./helpers.js";

describe("remote runtime", () => {
  it("converts workspace files to canonical .reffy paths", () => {
    const refsDir = path.join("/tmp", "repo", ".reffy");
    const filePath = path.join(refsDir, "artifacts", "idea.md");
    expect(toCanonicalRemotePath(refsDir, filePath)).toBe(".reffy/artifacts/idea.md");
  });

  it("collects workspace documents and excludes local state files", async () => {
    const repo = await createTempRepo();
    await writeFile(path.join(repo.refsDir, "AGENTS.md"), "# Reffy\n", "utf8");
    await writeFile(path.join(repo.artifactsDir, "idea.md"), "# Idea\n", "utf8");
    await mkdir(path.join(repo.refsDir, "state"), { recursive: true });
    await writeFile(
      path.join(repo.refsDir, "state", "remote.json"),
      JSON.stringify({ ignored: true }, null, 2),
      "utf8",
    );

    const documents = await collectWorkspaceDocuments(repo.repoRoot);
    const paths = documents.map((document) => document.path).sort();

    expect(paths).toContain(".reffy/manifest.json");
    expect(paths).toContain(".reffy/AGENTS.md");
    expect(paths).toContain(".reffy/artifacts/idea.md");
    expect(paths).not.toContain(".reffy/state/remote.json");
  });

  it("classifies a push plan into added, updated, unchanged, and remote-only paths", () => {
    const doc = (p: string, content: string) => ({ path: p, content, content_type: "text/markdown" });
    const plan = computePushPlan(
      [doc(".reffy/b.md", "same"), doc(".reffy/a.md", "new"), doc(".reffy/c.md", "changed")],
      [
        { path: ".reffy/b.md", content: "same" },
        { path: ".reffy/c.md", content: "original" },
        { path: ".reffy/z.md", content: "only remote" },
        { path: ".reffy/y.md", content: "only remote" },
      ],
    );
    expect(plan).toEqual({
      added: [".reffy/a.md"],
      updated: [".reffy/c.md"],
      unchanged: [".reffy/b.md"],
      remote_only: [".reffy/y.md", ".reffy/z.md"],
      verified_archive_moves: [],
      remote_document_count: 4,
    });
  });

  it("treats a remote document without content as updated", () => {
    const plan = computePushPlan([{ path: ".reffy/a.md", content: "x", content_type: "text/markdown" }], [
      { path: ".reffy/a.md" },
    ]);
    expect(plan.updated).toEqual([".reffy/a.md"]);
    expect(plan.unchanged).toEqual([]);
  });

  it("treats a reported content-type mismatch as updated and a matching or unreported type as unchanged", () => {
    const local = (p: string) => ({ path: p, content: "same", content_type: "text/markdown" });
    const plan = computePushPlan([local(".reffy/a.md"), local(".reffy/b.md"), local(".reffy/c.md")], [
      { path: ".reffy/a.md", content: "same", content_type: "text/plain" },
      { path: ".reffy/b.md", content: "same", content_type: "text/markdown" },
      { path: ".reffy/c.md", content: "same" },
    ]);
    expect(plan.updated).toEqual([".reffy/a.md"]);
    expect(plan.unchanged).toEqual([".reffy/b.md", ".reffy/c.md"]);
  });

  describe("change feed page validation", () => {
    const digest = `sha256:${"a".repeat(64)}`;
    const entry = (seq: number, overrides: Record<string, unknown> = {}) => ({
      seq,
      scope: "source",
      project_id: "nuveris",
      path: `.reffy/artifacts/m-${String(seq)}.md`,
      change: "upsert",
      digest,
      content_type: "text/markdown",
      changed_at: 1_765_000_000_000 + seq,
      ...overrides,
    });
    const page = (changes: unknown[], latest: number, hasMore: boolean, next: number) => ({
      changes, latest_seq: latest, has_more: hasMore, next_since: next,
    });

    it("accepts pages that follow the paging rule, including workspace entries and deletes", () => {
      const changes = [
        entry(42),
        entry(43, { scope: "workspace", project_id: null }),
        entry(45, { change: "delete", digest: null }),
      ];
      expect(validateChangeFeedPage(page(changes, 45, false, 45), 41).changes).toHaveLength(3);
      expect(validateChangeFeedPage(page(changes.slice(0, 2), 45, true, 43), 41).next_since).toBe(43);
      expect(validateChangeFeedPage(page([], 47, false, 47), 41).next_since).toBe(47);
      expect(validateChangeFeedPage(page([], 12, false, 12)).latest_seq).toBe(12);
    });

    it.each([
      ["missing fields", { changes: [], latest_seq: 5, has_more: false }, 0, /missing next_since/],
      ["out of order", page([entry(44), entry(43)], 45, false, 45), 41, /not strictly ascending \(44 then 43\)/],
      ["at or below the cursor", page([entry(41)], 45, false, 45), 41, /not after the requested cursor 41/],
      ["above latest_seq", page([entry(46)], 45, false, 45), 41, /above latest_seq 45/],
      ["next_since off when caught up", page([entry(42)], 47, false, 45), 41, /next_since must equal latest_seq when has_more is false/],
      ["next_since off while paging", page([entry(42), entry(43)], 47, true, 47), 41, /next_since must equal the last returned seq/],
      ["has_more with no entries", page([], 47, true, 47), 41, /has_more is true but no changes/],
      ["bad digest", page([entry(42, { digest: "sha256:XYZ" })], 42, false, 42), 41, /digest must be sha256/],
      ["delete with digest", page([entry(42, { change: "delete" })], 42, false, 42), 41, /digest must be null for a delete/],
      ["workspace entry with project", page([entry(42, { scope: "workspace" })], 42, false, 42), 41, /project_id must be null/],
      ["cursor ahead of latest", page([], 5, false, 5), 9, /below the requested cursor 9/],
    ])("rejects %s", (_label, raw, since, pattern) => {
      expect(() => validateChangeFeedPage(raw, since)).toThrow(pattern);
    });

    it("rejects entries or a moved cursor when no since was given", () => {
      expect(() => validateChangeFeedPage(page([entry(1)], 1, false, 1))).toThrow(/without since must return no changes/);
      expect(() => validateChangeFeedPage(page([], 5, false, 4))).toThrow(/next_since must equal latest_seq when no since/);
    });
  });

  it("trips the mass-deletion guard only above the threshold share of remote documents", () => {
    const base = { added: [], updated: [], unchanged: [], verified_archive_moves: [] };
    const remoteOnly = (n: number) => Array.from({ length: n }, (_, i) => `.reffy/${String(i)}.md`);
    expect(exceedsMassDeletionGuard({ ...base, remote_only: remoteOnly(5), remote_document_count: 100 })).toBe(false);
    expect(exceedsMassDeletionGuard({ ...base, remote_only: remoteOnly(6), remote_document_count: 100 })).toBe(true);
    expect(exceedsMassDeletionGuard({ ...base, remote_only: [], remote_document_count: 0 })).toBe(false);
  });

  it("only exempts stale active files with an exact counterpart in the outgoing archive", () => {
    const changes = ".reffy/reffyspec/changes";
    const active = `${changes}/add-feature`;
    const archive = `${changes}/archive/2026-11-25-add-feature`;
    const nested = "specs/some-capability/spec.md";
    const plan = computePushPlan(
      [
        `${archive}/${nested}`,
        `${archive}/tasks.md`,
        `${archive}/missing-content.md`,
        `${archive}/still-active.md`,
        `${active}/still-active.md`,
        `${archive}/other/design.md`,
        `${changes}/archive/2026-11-25-retire-add-feature/proposal.md`,
        `${changes}/archive/2026-02-30-add-feature/invalid-date.md`,
        `${changes}/archive/2026-11-25-archive/2026-10-01-add-feature/old.md`,
      ].map((p) => ({ path: p, content: "same", content_type: "text/markdown" })),
      [
        { path: `${active}/${nested}`, content: "same" },
        { path: `${active}/tasks.md`, content: "older" },
        { path: `${active}/missing-content.md` },
        { path: `${active}/still-active.md`, content: "same" },
        { path: `${active}/design.md`, content: "same" },
        { path: `${active}/proposal.md`, content: "same" },
        { path: `${active}/invalid-date.md`, content: "same" },
        { path: `${active}/remote-only-copy.md`, content: "same" },
        { path: `${archive}/remote-only-copy.md`, content: "same" },
        { path: `${changes}/archive/2026-10-01-add-feature/old.md`, content: "same" },
      ],
    );
    expect(plan.verified_archive_moves).toEqual([`${active}/${nested}`]);
    expect(countGuardedDeletions(plan)).toBe(8);
    expect(exceedsMassDeletionGuard({ ...plan, remote_document_count: 160 })).toBe(false);
    expect(exceedsMassDeletionGuard({ ...plan, remote_document_count: 159 })).toBe(true);
  });

  it("validates import responses contain all required counts", () => {
    expect(validateImportResult({ imported: 3, created: 2, updated: 1, deleted: 0 })).toEqual({
      imported: 3,
      created: 2,
      updated: 1,
      deleted: 0,
    });
    expect(() => validateImportResult({ imported: 3, created: 2 })).toThrow(
      "Remote import response missing numeric field(s): updated, deleted",
    );
  });

  it("updates local remote state metadata after import for the selected workspace target", async () => {
    const repo = await createTempRepo();
    await mkdir(path.join(repo.refsDir, "state"), { recursive: true });
    await writeFile(
      path.join(repo.refsDir, "state", "remote.json"),
      JSON.stringify(
        {
          version: 4,
          provider: "paseo",
          manager: { pod_name: "pod-mgr", actor_id: "actor-mgr" },
          targets: {
            "portfolio-alpha": {
              workspace_backend: { pod_name: "pod-123", actor_id: "actor-456" },
            },
          },
        },
        null,
        2,
      ),
      "utf8",
    );

    const updated = await updateRemoteConfigMetadata(repo.repoRoot, "portfolio-alpha", {
      last_imported_at: "2026-04-20T00:00:00.000Z",
    });
    expect(updated?.targets["portfolio-alpha"].last_imported_at).toBe("2026-04-20T00:00:00.000Z");
    expect(updated?.targets["portfolio-alpha"].workspace_backend).toEqual({
      pod_name: "pod-123",
      actor_id: "actor-456",
    });
    expect(updated?.manager).toEqual({ pod_name: "pod-mgr", actor_id: "actor-mgr" });
  });

  it("resolves a workspace id when the manifest has exactly one", () => {
    expect(resolveSelectedWorkspaceId({ workspace_ids: ["solo"] }, undefined)).toBe("solo");
  });

  it("requires --workspace-id when multiple memberships are configured", () => {
    expect(() =>
      resolveSelectedWorkspaceId({ workspace_ids: ["a", "b"] }, undefined),
    ).toThrow(/pass --workspace-id/);
  });

  it("rejects a workspace-id override that is not in the manifest membership", () => {
    expect(() => resolveSelectedWorkspaceId({ workspace_ids: ["a"] }, "b")).toThrow(
      /not a member of manifest.workspace_ids/,
    );
  });

  it("publishes newly introduced planning directories through collectWorkspaceDocuments", async () => {
    const repo = await createTempRepo();
    const planningDir = path.join(repo.refsDir, "reffyspec", "changes", "refactor", "specs", "membership");
    await mkdir(planningDir, { recursive: true });
    await writeFile(path.join(planningDir, "spec.md"), "# spec\n", "utf8");
    await writeFile(path.join(repo.refsDir, "reffyspec", "changes", "refactor", "proposal.md"), "# prop\n", "utf8");

    const documents = await collectWorkspaceDocuments(repo.repoRoot);
    const paths = documents.map((document) => document.path);
    expect(paths).toContain(".reffy/reffyspec/changes/refactor/proposal.md");
    expect(paths).toContain(".reffy/reffyspec/changes/refactor/specs/membership/spec.md");
  });

  it("extracts workspace identity and stats from v2 backend summary envelopes", () => {
    const summary = {
      source: { actor_type: "reffyRemoteBackend", version: "v2" },
      workspace: { workspace_id: "portfolio-alpha" },
      stats: { document_count: 42, registered_project_count: 3 },
    };
    expect(extractWorkspaceSummaryIdentity(summary)).toEqual({
      workspace_id: "portfolio-alpha",
      actor_type: "reffyRemoteBackend",
      backend_version: "v2",
      document_count: 42,
      registered_project_count: 3,
    });
  });

  it("surfaces reinitialization guidance when the backend response lacks workspace identity", () => {
    const legacyLikeSummary = { workspace: { workspace_name: "some-ws" } };
    expect(() =>
      assertWorkspaceSummaryIdentity(legacyLikeSummary, "w"),
    ).toThrow(/Reinitialize against reffyWorkspaceManager\.v1 \+ reffyRemoteBackend\.v2/);
  });

  it("fails on workspace identity mismatch between expected and remote envelopes", () => {
    const summary = { workspace: { workspace_id: "other" } };
    expect(() => assertWorkspaceSummaryIdentity(summary, "expected")).toThrow(
      /Remote identity mismatch: expected workspace_id=expected/,
    );
  });

  it("rejects legacy v1 single-target remote.json with reinitialization guidance", async () => {
    const repo = await createTempRepo();
    await mkdir(path.join(repo.refsDir, "state"), { recursive: true });
    await writeFile(
      path.join(repo.refsDir, "state", "remote.json"),
      JSON.stringify(
        {
          version: 1,
          provider: "paseo",
          endpoint: "https://example.invalid",
          pod_name: "pod-123",
          actor_id: "actor-456",
        },
        null,
        2,
      ),
      "utf8",
    );

    const { readRemoteConfig } = await import("../src/remote.js");
    await expect(readRemoteConfig(repo.repoRoot)).rejects.toThrow(/legacy v1 single-target shape/);
  });

  it("rejects legacy v2 combined-backend remote.json with manager-aware reinitialization guidance", async () => {
    const repo = await createTempRepo();
    await mkdir(path.join(repo.refsDir, "state"), { recursive: true });
    await writeFile(
      path.join(repo.refsDir, "state", "remote.json"),
      JSON.stringify(
        {
          version: 2,
          provider: "paseo",
          endpoint: "https://example.invalid",
          targets: { "portfolio-alpha": { pod_name: "pod-123", actor_id: "actor-456" } },
        },
        null,
        2,
      ),
      "utf8",
    );

    const { readRemoteConfig: read } = await import("../src/remote.js");
    await expect(read(repo.repoRoot)).rejects.toThrow(/legacy v2 combined-backend shape/);
  });

  it("rejects legacy v3 endpoint-bearing remote.json with bearer-token reinitialization guidance", async () => {
    const repo = await createTempRepo();
    await mkdir(path.join(repo.refsDir, "state"), { recursive: true });
    await writeFile(
      path.join(repo.refsDir, "state", "remote.json"),
      JSON.stringify(
        {
          version: 3,
          provider: "paseo",
          endpoint: "https://example.invalid",
          manager: { pod_name: "pod-mgr", actor_id: "actor-mgr" },
          targets: {
            "portfolio-alpha": {
              workspace_backend: { pod_name: "pod-ws", actor_id: "actor-ws" },
            },
          },
        },
        null,
        2,
      ),
      "utf8",
    );

    const { readRemoteConfig: read } = await import("../src/remote.js");
    await expect(read(repo.repoRoot)).rejects.toThrow(/legacy v3 shape/);
  });
});

describe("manager + workspace backend clients", () => {
  function makeFakeFetch(
    handler: (url: string, init: RequestInit | undefined) => { status?: number; body: unknown },
  ): typeof fetch {
    return (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const { status = 200, body } = handler(url, init);
      const text = typeof body === "string" ? body : JSON.stringify(body);
      return new Response(text, {
        status,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;
  }

  it("manager createWorkspace sends Authorization: Bearer and returns workspace_backend identity", async () => {
    const seenAuth: string[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = makeFakeFetch((url, init) => {
      expect(url).toMatch(/\/pods\/pod-mgr\/actors\/actor-mgr\/workspaces$/);
      const headers = new Headers(init?.headers ?? {});
      const auth = headers.get("Authorization") ?? "";
      seenAuth.push(auth);
      return {
        body: { workspace: { workspace_id: "ws-a", backend: { pod_name: "pod-ws", actor_id: "actor-ws" } } },
      };
    });
    try {
      const manager = new PaseoManagerClient(
        "https://paseo.example",
        { pod_name: "pod-mgr", actor_id: "actor-mgr" },
        "test-token",
      );
      const backend = await manager.createWorkspace("ws-a", { label: "WS A" });
      expect(backend).toEqual({ pod_name: "pod-ws", actor_id: "actor-ws" });
    } finally {
      globalThis.fetch = originalFetch;
    }
    expect(seenAuth).toEqual(["Bearer test-token"]);
  });

  it("manager methods refuse to call without a token", async () => {
    const manager = new PaseoManagerClient(
      "https://paseo.example",
      { pod_name: "pod-mgr", actor_id: "actor-mgr" },
    );
    await expect(manager.getWorkspace("ws-a")).rejects.toThrow(/PASEO_TOKEN/);
  });

  it("401 from any Paseo route surfaces as a RemoteHttpError with status 401", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = makeFakeFetch(() => ({ status: 401, body: "unauthorized" }));
    try {
      const manager = new PaseoManagerClient(
        "https://paseo.example",
        { pod_name: "pod-mgr", actor_id: "actor-mgr" },
        "stale-token",
      );
      await expect(manager.getWorkspace("ws-a")).rejects.toMatchObject({ status: 401 });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("manager registerProject treats 409 as already_registered", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = makeFakeFetch(() => ({ status: 409, body: "project already registered" }));
    try {
      const manager = new PaseoManagerClient(
        "https://paseo.example",
        { pod_name: "pod-mgr", actor_id: "actor-mgr" },
        "test-token",
      );
      const result = await manager.registerProject("ws-a", "proj-1");
      expect(result).toEqual({ alreadyRegistered: true });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("ensureWorkspaceTarget recovers from 409 on create by resolving through the manager", async () => {
    const repo = await createTempRepo();
    const initial: RemoteLinkConfig = {
      version: 4,
      provider: "paseo",
      manager: { pod_name: "pod-mgr", actor_id: "actor-mgr" },
      targets: {},
    };
    await mkdir(path.join(repo.refsDir, "state"), { recursive: true });
    await writeRemoteConfig(repo.repoRoot, initial);

    const calls: string[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = makeFakeFetch((url, init) => {
      const method = init?.method ?? "GET";
      calls.push(`${method} ${url}`);
      if (method === "POST" && url.endsWith("/workspaces")) {
        return { status: 409, body: "workspace exists" };
      }
      if (method === "GET" && url.endsWith("/workspaces/ws-a")) {
        return {
          body: { workspace: { workspace_id: "ws-a", backend: { pod_name: "pod-ws", actor_id: "actor-ws" } } },
        };
      }
      return { status: 500, body: "unexpected" };
    });
    try {
      const result = await ensureWorkspaceTarget(repo.repoRoot, initial, {
        workspaceId: "ws-a",
        mode: "create",
        endpoint: "https://paseo.example",
        token: "test-token",
      });
      expect(result.outcome).toBe("resolved");
      expect(result.workspace_backend).toEqual({ pod_name: "pod-ws", actor_id: "actor-ws" });
      const persisted = await readRemoteConfig(repo.repoRoot);
      expect(persisted?.targets["ws-a"].workspace_backend).toEqual({
        pod_name: "pod-ws",
        actor_id: "actor-ws",
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
    expect(calls.some((c) => c.startsWith("POST"))).toBe(true);
    expect(calls.some((c) => c.startsWith("GET"))).toBe(true);
  });

  it("manager deleteWorkspace returns alreadyAbsent on 404 and propagates other errors", async () => {
    const originalFetch = globalThis.fetch;
    let mode: "ok" | "missing" | "error" = "ok";
    globalThis.fetch = makeFakeFetch(() => {
      if (mode === "ok") return { status: 200, body: { ok: true } };
      if (mode === "missing") return { status: 404, body: "workspace not found" };
      return { status: 500, body: "boom" };
    });
    try {
      const manager = new PaseoManagerClient(
        "https://paseo.example",
        { pod_name: "pod-mgr", actor_id: "actor-mgr" },
        "test-token",
      );

      mode = "ok";
      await expect(manager.deleteWorkspace("ws-a")).resolves.toEqual({ alreadyAbsent: false });

      mode = "missing";
      await expect(manager.deleteWorkspace("ws-a")).resolves.toEqual({ alreadyAbsent: true });

      mode = "error";
      await expect(manager.deleteWorkspace("ws-a")).rejects.toThrow(/500/);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("removeWorkspaceTarget drops the entry from local linkage and reports prior presence", async () => {
    const repo = await createTempRepo();
    const initial: RemoteLinkConfig = {
      version: 4,
      provider: "paseo",
      manager: { pod_name: "pod-mgr", actor_id: "actor-mgr" },
      targets: {
        keep: { workspace_backend: { pod_name: "pod-1", actor_id: "actor-1" } },
        drop: { workspace_backend: { pod_name: "pod-2", actor_id: "actor-2" } },
      },
    };
    await mkdir(path.join(repo.refsDir, "state"), { recursive: true });
    await writeRemoteConfig(repo.repoRoot, initial);

    const { removeWorkspaceTarget } = await import("../src/remote.js");
    const result = await removeWorkspaceTarget(repo.repoRoot, initial, "drop");
    expect(result.existed).toBe(true);
    expect(Object.keys(result.config.targets)).toEqual(["keep"]);

    const reread = await readRemoteConfig(repo.repoRoot);
    expect(reread?.targets).not.toHaveProperty("drop");

    const noop = await removeWorkspaceTarget(repo.repoRoot, result.config, "missing");
    expect(noop.existed).toBe(false);
  });

  it("workspace backend importProject sends Authorization header and hits /workspace/projects/{project_id}/import", async () => {
    const seenUrls: string[] = [];
    const seenAuth: string[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = makeFakeFetch((url, init) => {
      seenUrls.push(url);
      const headers = new Headers(init?.headers ?? {});
      seenAuth.push(headers.get("Authorization") ?? "");
      return { body: { imported: 1, created: 1, updated: 0, deleted: 0 } };
    });
    try {
      const client = new PaseoWorkspaceBackendClient(
        "https://paseo.example",
        { pod_name: "pod-ws", actor_id: "actor-ws" },
        "test-token",
      );
      await client.importProject("proj-1", [
        { path: ".reffy/manifest.json", content: "{}", content_type: "application/json" },
      ]);
    } finally {
      globalThis.fetch = originalFetch;
    }
    expect(seenUrls[0]).toBe(
      "https://paseo.example/pods/pod-ws/actors/actor-ws/workspace/projects/proj-1/import",
    );
    expect(seenAuth).toEqual(["Bearer test-token"]);
  });

  it("workspace backend deleteProjectDocument deletes one path, treats 404 as already gone, and surfaces other errors", async () => {
    const seen: Array<{ method: string; url: string }> = [];
    const statuses: Record<string, number> = { "gone.md": 404, "locked.md": 409 };
    const originalFetch = globalThis.fetch;
    globalThis.fetch = makeFakeFetch((url, init) => {
      seen.push({ method: init?.method ?? "GET", url });
      const name = new URL(url).searchParams.get("path")?.split("/").pop() ?? "";
      const status = statuses[name] ?? 200;
      return { status, body: status === 409 ? { error: "lock_required" } : "" };
    });
    const client = new PaseoWorkspaceBackendClient(
      "https://paseo.example",
      { pod_name: "pod-ws", actor_id: "actor-ws" },
      "test-token",
    );
    try {
      await expect(client.deleteProjectDocument("proj-1", ".reffy/artifacts/stale.md")).resolves.toBe("deleted");
      await expect(client.deleteProjectDocument("proj-1", ".reffy/artifacts/gone.md")).resolves.toBe("not_found");
      await expect(client.deleteProjectDocument("proj-1", ".reffy/artifacts/locked.md")).rejects.toThrow(/409.*lock_required/);
    } finally {
      globalThis.fetch = originalFetch;
    }
    expect(seen[0]).toEqual({
      method: "DELETE",
      url: "https://paseo.example/pods/pod-ws/actors/actor-ws/workspace/projects/proj-1/documents?path=.reffy%2Fartifacts%2Fstale.md",
    });
  });

  it("workspace backend listChanges sends the query, validates the page, and explains 404 and 400", async () => {
    const seen: string[] = [];
    let reply: { status?: number; body: unknown } = { body: {} };
    const originalFetch = globalThis.fetch;
    globalThis.fetch = makeFakeFetch((url) => {
      seen.push(url);
      return reply;
    });
    const client = new PaseoWorkspaceBackendClient(
      "https://paseo.example",
      { pod_name: "pod-ws", actor_id: "actor-ws" },
      "test-token",
    );
    try {
      reply = { body: { changes: [], latest_seq: 9, has_more: false, next_since: 9 } };
      await expect(client.listChanges({ since: 3, limit: 50, projectId: "nuveris", prefix: ".reffy/artifacts/" }))
        .resolves.toEqual({ changes: [], latest_seq: 9, has_more: false, next_since: 9 });
      expect(seen[0]).toBe(
        "https://paseo.example/pods/pod-ws/actors/actor-ws/workspace/changes?since=3&limit=50&project_id=nuveris&prefix=.reffy%2Fartifacts%2F",
      );
      await client.listChanges();
      expect(seen[1]).toBe("https://paseo.example/pods/pod-ws/actors/actor-ws/workspace/changes");

      reply = { status: 404, body: "Not Found" };
      await expect(client.listChanges({ since: 0 })).rejects.toThrow(/does not offer a change feed yet.*paseo-core/);
      reply = { status: 400, body: { error: "invalid_change_query", message: "since is greater than latest_seq" } };
      await expect(client.listChanges({ since: 99 })).rejects.toThrow(
        /rejected the change-feed query: since is greater than latest_seq\. A cursor above the current latest_seq usually belongs to a different workspace/,
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("workspace backend client constructor refuses an empty token", () => {
    expect(
      () =>
        new PaseoWorkspaceBackendClient(
          "https://paseo.example",
          { pod_name: "pod-ws", actor_id: "actor-ws" },
          "",
        ),
    ).toThrow(/PASEO_TOKEN/);
  });
});

describe("manager provisioning credential", () => {
  type SeenRequest = { method: string; url: string; auth: string | null };

  function installFakeFetch(
    handler: (req: SeenRequest) => { status?: number; body: unknown },
  ): { seen: SeenRequest[]; restore: () => void } {
    const seen: SeenRequest[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const req: SeenRequest = {
        method: init?.method ?? "GET",
        url: typeof input === "string" ? input : input.toString(),
        auth: new Headers(init?.headers ?? {}).get("Authorization"),
      };
      seen.push(req);
      const { status = 200, body } = handler(req);
      return new Response(typeof body === "string" ? body : JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;
    return { seen, restore: () => (globalThis.fetch = originalFetch) };
  }

  function provisioningHandler(req: SeenRequest): { status?: number; body: unknown } {
    if (req.url.endsWith("/pods")) return { body: { podName: "pod-new" } };
    if (/\/pods\/[^/]+\/actors$/.test(req.url)) {
      return { body: { actorId: "actor-new", managerAuthToken: "minted-manager-token" } };
    }
    return { status: 500, body: "unexpected request" };
  }

  it("createManagerActor sends the provisioning credential as a bearer token", async () => {
    const fake = installFakeFetch(provisioningHandler);
    try {
      const client = new PaseoManagerClient("https://paseo.example", { pod_name: "pod-new", actor_id: "pending-actor" });
      const result = await client.createManagerActor("pod-new", "prov-secret");
      expect(result).toEqual({ actorId: "actor-new", managerAuthToken: "minted-manager-token" });
    } finally {
      fake.restore();
    }
    expect(fake.seen).toEqual([
      { method: "POST", url: "https://paseo.example/pods/pod-new/actors", auth: "Bearer prov-secret" },
    ]);
  });

  it("createManagerActor nests the application descriptor inside config and returns the stored one", async () => {
    let body: unknown;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      body = JSON.parse(String(init?.body));
      return new Response(
        JSON.stringify({
          actorId: "actor-new",
          managerAuthToken: "minted-manager-token",
          application: { id: "app-1", name: "ws", description: "d", owner: null },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;
    try {
      const client = new PaseoManagerClient("https://paseo.example", { pod_name: "pod-new", actor_id: "pending-actor" });
      const result = await client.createManagerActor("pod-new", "prov-secret", { name: "ws", description: "d" });
      expect(result.application).toEqual({ id: "app-1", name: "ws", description: "d", owner: null });
    } finally {
      globalThis.fetch = originalFetch;
    }
    expect(body).toEqual({
      config: {
        actorType: "reffyWorkspaceManager",
        version: "v1",
        schema: { type: "object" },
        params: {},
        application: { name: "ws", description: "d" },
      },
    });
  });

  it("createPod sends the provisioning credential", async () => {
    const fake = installFakeFetch(provisioningHandler);
    try {
      const client = new PaseoManagerClient("https://paseo.example", { pod_name: "pending-pod", actor_id: "pending-actor" });
      expect(await client.createPod("prov-secret")).toBe("pod-new");
    } finally {
      fake.restore();
    }
    expect(fake.seen).toEqual([{ method: "POST", url: "https://paseo.example/pods", auth: "Bearer prov-secret" }]);
  });

  it("ensureManagerInit refuses to create a pod without the provisioning credential, before any request", async () => {
    const repo = await createTempRepo();
    const fake = installFakeFetch(provisioningHandler);
    try {
      await expect(ensureManagerInit(repo.repoRoot, {
        endpoint: "https://paseo.example",
        managerActorId: "actor-existing",
        provision: true,
        existingConfig: null,
      })).rejects.toThrow(/PASEO_PROVISIONING_TOKEN/);
    } finally {
      fake.restore();
    }
    expect(fake.seen).toEqual([]);
  });

  it("ensureManagerInit --provision sends the credential only on pod and actor creation and never persists it", async () => {
    const repo = await createTempRepo();
    const fake = installFakeFetch(provisioningHandler);
    let result;
    try {
      result = await ensureManagerInit(repo.repoRoot, {
        endpoint: "https://paseo.example",
        provision: true,
        existingConfig: null,
        provisioningToken: "  prov-secret  ",
      });
    } finally {
      fake.restore();
    }
    expect(result.manager_auth_token).toBe("minted-manager-token");
    expect(fake.seen).toEqual([
      { method: "POST", url: "https://paseo.example/pods", auth: "Bearer prov-secret" },
      { method: "POST", url: "https://paseo.example/pods/pod-new/actors", auth: "Bearer prov-secret" },
    ]);
    const persisted = await readFile(path.join(repo.refsDir, "state", "remote.json"), "utf8");
    expect(persisted).not.toContain("prov-secret");
    expect(persisted).not.toContain("minted-manager-token");
  });

  it("ensureManagerInit --provision without a credential fails before any request", async () => {
    const repo = await createTempRepo();
    const fake = installFakeFetch(provisioningHandler);
    try {
      await expect(
        ensureManagerInit(repo.repoRoot, {
          endpoint: "https://paseo.example",
          provision: true,
          existingConfig: null,
          provisioningToken: "   ",
        }),
      ).rejects.toThrow(/requires PASEO_PROVISIONING_TOKEN/);
    } finally {
      fake.restore();
    }
    expect(fake.seen).toEqual([]);
  });

  it("ensureManagerInit with an existing manager needs no credential and makes no provisioning calls", async () => {
    const repo = await createTempRepo();
    const fake = installFakeFetch(provisioningHandler);
    try {
      const result = await ensureManagerInit(repo.repoRoot, {
        endpoint: "https://paseo.example",
        managerPodName: "pod-mgr",
        managerActorId: "actor-mgr",
        provision: true,
        existingConfig: null,
      });
      expect(result.created_actor).toBe(false);
      expect(result.config.manager).toEqual({ pod_name: "pod-mgr", actor_id: "actor-mgr" });
    } finally {
      fake.restore();
    }
    expect(fake.seen).toEqual([]);
  });
});
