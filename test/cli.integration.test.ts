import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { access, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { deriveManifestIdentity } from "../src/manifest.js";
import { addArtifact, createTempRepo, createTempRepoWithRefsDir } from "./helpers.js";

const execFileAsync = promisify(execFile);
const CLI_PATH = path.join(process.cwd(), "dist/cli.js");
const PLANNING_ROOT = path.join(".reffy", "reffyspec");

function isolatedEnv(): NodeJS.ProcessEnv {
  // Strip any Paseo-related vars from the parent shell so tests that exercise
  // env preflight do not get a shell-exported PASEO_TOKEN leaking into the child.
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (key.startsWith("PASEO_")) continue;
    env[key] = value;
  }
  return env;
}

async function runCli(
  args: string[],
  cwd = process.cwd(),
  extraEnv: NodeJS.ProcessEnv = {},
): Promise<{ stdout: string; stderr: string; code: number }> {
  try {
    const { stdout, stderr } = await execFileAsync("node", [CLI_PATH, ...args], {
      cwd,
      env: { ...isolatedEnv(), ...extraEnv },
    });
    return { stdout, stderr, code: 0 };
  } catch (error) {
    const e = error as { stdout?: string; stderr?: string; code?: number };
    return { stdout: e.stdout ?? "", stderr: e.stderr ?? "", code: e.code ?? 1 };
  }
}

async function runCliWithStdin(
  args: string[],
  input: string,
  cwd = process.cwd(),
): Promise<{ stdout: string; stderr: string; code: number }> {
  return await new Promise((resolve) => {
    const child = spawn("node", [CLI_PATH, ...args], {
      cwd,
      env: isolatedEnv(),
      stdio: ["pipe", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk: Buffer | string) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer | string) => {
      stderr += chunk.toString();
    });

    child.on("close", (code) => {
      resolve({ stdout, stderr, code: code ?? 1 });
    });

    child.stdin.write(input);
    child.stdin.end();
  });
}

async function createPlanningChange(
  repoRoot: string,
  changeId: string,
  options?: { invalidSpec?: boolean; checkedTasks?: boolean },
): Promise<void> {
  const changeDir = path.join(repoRoot, PLANNING_ROOT, "changes", changeId);
  const specDir = path.join(changeDir, "specs", "demo");
  await mkdir(specDir, { recursive: true });

  await writeFile(
    path.join(changeDir, "proposal.md"),
    [
      `# Change: ${changeId}`,
      "",
      "## Why",
      "Need native planning runtime support.",
      "",
      "## What Changes",
      "- Add native planning validation",
      "",
      "## Impact",
      "- Affected specs: `demo`",
      "- Affected code: planning runtime",
    ].join("\n"),
    "utf8",
  );

  await writeFile(
    path.join(changeDir, "tasks.md"),
    [
      "## 1. Implementation",
      `- [${options?.checkedTasks ? "x" : " "}] 1.1 Add parser`,
      "- [ ] 1.2 Add validation",
    ].join("\n"),
    "utf8",
  );

  await writeFile(path.join(changeDir, "design.md"), "## Context\nRuntime replacement.\n", "utf8");

  await writeFile(
    path.join(specDir, "spec.md"),
    options?.invalidSpec
      ? [
          "## ADDED Requirements",
          "### Requirement: Demo",
          "The system SHALL validate planning changes.",
          "",
          "### Scenario: Wrong heading",
          "- **WHEN** a user runs validation",
          "- **THEN** it fails formatting checks",
        ].join("\n")
      : [
          "## ADDED Requirements",
          "### Requirement: Demo",
          "The system SHALL validate planning changes.",
          "",
          "#### Scenario: Validation succeeds",
          "- **WHEN** a user runs validation",
          "- **THEN** the change passes structural checks",
        ].join("\n"),
    "utf8",
  );
}

async function createCurrentSpec(
  repoRoot: string,
  specId: string,
  options?: { withDesign?: boolean },
): Promise<void> {
  const specDir = path.join(repoRoot, PLANNING_ROOT, "specs", specId);
  await mkdir(specDir, { recursive: true });
  await writeFile(
    path.join(specDir, "spec.md"),
    [
      `# ${specId} Specification`,
      "",
      "## Purpose",
      `Purpose for ${specId}.`,
      "",
      "## Requirements",
      "### Requirement: Demo Requirement",
      "The system SHALL expose the current spec for inspection.",
      "",
      "#### Scenario: Show the spec",
      "- **WHEN** a user runs spec show",
      "- **THEN** the command returns the current spec content",
    ].join("\n"),
    "utf8",
  );

  if (options?.withDesign) {
    await writeFile(path.join(specDir, "design.md"), "## Design\nSpec design notes.\n", "utf8");
  }
}

async function overwriteFile(targetPath: string, content: string): Promise<void> {
  await mkdir(path.dirname(targetPath), { recursive: true });
  await writeFile(targetPath, content, "utf8");
}

describe("cli summarize", () => {
  it("prints structured text output", async () => {
    const repo = await createTempRepo();
    await addArtifact(repo, {
      filename: "idea.md",
      content: "# Feature Idea: Summary\n\n## Open Questions\n- Should this print?",
    });

    const result = await runCli(["summarize", "--repo", repo.repoRoot, "--output", "text"]);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("Themes:");
    expect(result.stdout).toContain("Open Questions:");
    expect(result.stdout).toContain("Suggested Reffy References:");
    expect(result.stdout).not.toContain("__  __");
  });

  it("returns machine-readable json output", async () => {
    const repo = await createTempRepo();
    await addArtifact(repo, {
      filename: "idea.md",
      content: "# Feature Idea: Summary\n\n## Proposed Feature\n- `reffy summarize`",
    });

    const result = await runCli(["summarize", "--repo", repo.repoRoot, "--output", "json"]);
    expect(result.code).toBe(0);
    const parsed = JSON.parse(result.stdout) as {
      status: string;
      command: string;
      themes: string[];
      suggested_reffy_references: Array<{ filename: string }>;
    };
    expect(parsed.status).toBe("ok");
    expect(parsed.command).toBe("summarize");
    expect(parsed.themes.length).toBeGreaterThan(0);
    expect(parsed.suggested_reffy_references[0]?.filename).toBe("idea.md");
  });

  it("fails summarize when manifest is invalid", async () => {
    const repo = await createTempRepo();
    await writeFile(path.join(repo.manifestPath), "not-json", "utf8");

    const textResult = await runCli(["summarize", "--repo", repo.repoRoot, "--output", "text"]);
    expect(textResult.code).toBe(1);
    expect(textResult.stderr).toContain("Cannot summarize: manifest invalid");

    const jsonResult = await runCli(["summarize", "--repo", repo.repoRoot, "--output", "json"]);
    expect(jsonResult.code).toBe(1);
    const parsed = JSON.parse(jsonResult.stdout) as { status: string; command: string; ok: boolean };
    expect(parsed.status).toBe("error");
    expect(parsed.command).toBe("summarize");
    expect(parsed.ok).toBe(false);
  });
});

describe("cli remote", () => {
  async function writeRemoteEnv(repoRoot: string): Promise<void> {
    await writeFile(
      path.join(repoRoot, ".env"),
      ['PASEO_ENDPOINT="https://example.invalid"', 'PASEO_TOKEN="test-token"'].join("\n"),
      "utf8",
    );
  }

  it("fails remote push without configured linkage", async () => {
    const repo = await createTempRepo();
    await writeRemoteEnv(repo.repoRoot);
    const result = await runCli(["remote", "push", "--repo", repo.repoRoot, "--output", "json"]);
    expect(result.code).toBe(1);
    const parsed = JSON.parse(result.stdout) as { status: string; command: string; error: string };
    expect(parsed.status).toBe("error");
    expect(parsed.command).toBe("remote");
    expect(parsed.error).toContain("Remote linkage is not configured");
  });

  it("fails remote push when PASEO_TOKEN is missing", async () => {
    const repo = await createTempRepo();
    await writeFile(path.join(repo.repoRoot, ".env"), 'PASEO_ENDPOINT="https://example.invalid"\n', "utf8");
    const result = await runCli(["remote", "push", "--repo", repo.repoRoot, "--output", "json"]);
    expect(result.code).toBe(1);
    const parsed = JSON.parse(result.stdout) as { status: string; error: string };
    expect(parsed.error).toContain("PASEO_TOKEN is required");
  });

  it("fails remote push when PASEO_ENDPOINT is missing", async () => {
    const repo = await createTempRepo();
    await writeFile(path.join(repo.repoRoot, ".env"), 'PASEO_TOKEN="test-token"\n', "utf8");
    const result = await runCli(["remote", "push", "--repo", repo.repoRoot, "--output", "json"]);
    expect(result.code).toBe(1);
    const parsed = JSON.parse(result.stdout) as { status: string; error: string };
    expect(parsed.error).toContain("PASEO_ENDPOINT is required");
  });

  it("rejects non-canonical paths for remote cat before making a network call", async () => {
    const repo = await createTempRepo();
    await writeRemoteEnv(repo.repoRoot);
    const identity = (await new (await import("../src/storage.js")).ReferencesStore(repo.repoRoot).getWorkspaceIdentity());
    const selectedWorkspaceId = identity.workspace_ids?.[0] ?? "default";
    await overwriteFile(
      path.join(repo.repoRoot, ".reffy", "state", "remote.json"),
      JSON.stringify(
        {
          version: 4,
          provider: "paseo",
          manager: { pod_name: "pod-mgr", actor_id: "actor-mgr" },
          targets: {
            [selectedWorkspaceId]: {
              workspace_backend: { pod_name: "pod-123", actor_id: "actor-456" },
            },
          },
        },
        null,
        2,
      ),
    );

    const result = await runCli(["remote", "cat", "manifest.json", "--repo", repo.repoRoot, "--output", "json"]);
    expect(result.code).toBe(1);
    const parsed = JSON.parse(result.stdout) as { status: string; error: string };
    expect(parsed.status).toBe("error");
    expect(parsed.error).toContain("canonical path rooted at .reffy/");
  });

  it("rejects legacy v2 remote.json with manager-aware reinitialization guidance", async () => {
    const repo = await createTempRepo();
    await writeRemoteEnv(repo.repoRoot);
    await overwriteFile(
      path.join(repo.repoRoot, ".reffy", "state", "remote.json"),
      JSON.stringify(
        {
          version: 2,
          provider: "paseo",
          endpoint: "https://example.invalid",
          targets: { whatever: { pod_name: "pod", actor_id: "actor" } },
        },
        null,
        2,
      ),
    );

    const result = await runCli(["remote", "push", "--repo", repo.repoRoot, "--output", "json"]);
    expect(result.code).toBe(1);
    const parsed = JSON.parse(result.stdout) as { status: string; error: string };
    expect(parsed.error).toContain("legacy v2 combined-backend shape");
  });

  it("rejects legacy v3 remote.json with bearer-token reinitialization guidance", async () => {
    const repo = await createTempRepo();
    await writeRemoteEnv(repo.repoRoot);
    await overwriteFile(
      path.join(repo.repoRoot, ".reffy", "state", "remote.json"),
      JSON.stringify(
        {
          version: 3,
          provider: "paseo",
          endpoint: "https://example.invalid",
          manager: { pod_name: "pod-mgr", actor_id: "actor-mgr" },
          targets: { whatever: { workspace_backend: { pod_name: "pod", actor_id: "actor" } } },
        },
        null,
        2,
      ),
    );

    const result = await runCli(["remote", "push", "--repo", repo.repoRoot, "--output", "json"]);
    expect(result.code).toBe(1);
    const parsed = JSON.parse(result.stdout) as { status: string; error: string };
    expect(parsed.error).toContain("legacy v3 shape");
  });
});

describe("cli init", () => {
  it("prints ASCII banner and full setup output in text mode", async () => {
    const repo = await createTempRepo();
    const result = await runCli(["init", "--repo", repo.repoRoot, "--output", "text"]);

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("__  __");
    expect(result.stdout).toContain("Initialized");
    expect(result.stdout).toContain("Updated");
    expect(result.stdout).toContain("Reindex: added=0 removed=0 total=0");
  });

  it("writes AGENTS content that describes Reffy as ideation plus planning", async () => {
    const repo = await createTempRepo();
    const result = await runCli(["init", "--repo", repo.repoRoot, "--output", "json"]);
    expect(result.code).toBe(0);

    const rootAgents = await readFile(path.join(repo.repoRoot, "AGENTS.md"), "utf8");
    const reffyAgents = await readFile(path.join(repo.repoRoot, ".reffy", "AGENTS.md"), "utf8");
    const reffyspecAgents = await readFile(path.join(repo.repoRoot, PLANNING_ROOT, "AGENTS.md"), "utf8");

    expect(rootAgents).toContain("owns the runtime");
    expect(rootAgents).toContain("`@/.reffy/reffyspec/AGENTS.md`");
    expect(rootAgents).toContain("remote workspace, remote synchronization, shared-reference publication, or Paseo");
    expect(rootAgents).toContain("Match the request against each skill's `description`; optional triggers are supplementary.");
    expect(rootAgents).toContain("`@/.reffy/skills/sync-remote/SKILL.md`");
    expect(rootAgents).toContain("does not authorize a remote push or other mutation");
    expect(reffyAgents).toContain("Reffy owns ideation artifacts, manifest metadata, and native planning scaffolds.");
    expect(reffyAgents).toContain("Reffy is the primary runtime authority for this project.");
    expect(reffyAgents).toContain("ReffySpec files live under `.reffy/reffyspec/` as the canonical planning layout.");
    expect(reffyAgents).toContain("## Skill Discovery Prerequisite");
    expect(reffyAgents).toContain("Match the request against each skill's `description`; optional triggers are supplementary.");
    expect(reffyAgents).toContain("`.reffy/skills/sync-remote/SKILL.md`");
    expect(reffyspecAgents).toContain("`.reffy/reffyspec/specs/`");
  });

  it("prints a copy/paste agent instruction on first-run text output", async () => {
    const repo = await createTempRepo();
    await overwriteFile(path.join(repo.repoRoot, "AGENTS.md"), "# Test AGENTS\n");

    const result = await runCli(["init", "--repo", repo.repoRoot, "--output", "text"]);

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("Initialized");
    expect(result.stdout).toContain("Next step for your agent harness:");
    expect(result.stdout).toContain("Copy and paste this into your conversation with your chosen agent:");
    expect(result.stdout).toContain(
      "Please read `AGENTS.md` and help me fill out the project context template in `.reffy/reffyspec/project.md`",
    );
    expect(result.stdout).toContain("with details about my project, tech stack, architecture, and conventions.");
  });

  it("creates a default reffyspec project context template", async () => {
    const repo = await createTempRepo();

    const result = await runCli(["init", "--repo", repo.repoRoot, "--output", "json"]);
    expect(result.code).toBe(0);

    const projectContext = await readFile(path.join(repo.repoRoot, PLANNING_ROOT, "project.md"), "utf8");
    expect(projectContext).toContain("# Project Context");
    expect(projectContext).toContain("## Purpose");
    expect(projectContext).toContain("[Describe your project's purpose and goals]");
    expect(projectContext).toContain("## Tech Stack");
    expect(projectContext).toContain("## External Dependencies");
  });

  it("writes manifest identity fields for initialized workspaces", async () => {
    const repo = await createTempRepo();

    const result = await runCli(["init", "--repo", repo.repoRoot, "--output", "json"]);
    expect(result.code).toBe(0);

    const manifest = JSON.parse(await readFile(repo.manifestPath, "utf8")) as {
      version: number;
      created_at: string;
      updated_at: string;
      project_id?: string;
      workspace_ids?: string[];
      artifacts: unknown[];
    };

    expect(manifest.version).toBe(1);
    expect(typeof manifest.created_at).toBe("string");
    expect(typeof manifest.updated_at).toBe("string");
    expect(manifest.project_id).toBe(deriveManifestIdentity(repo.repoRoot).project_id);
    expect(manifest.workspace_ids).toEqual(deriveManifestIdentity(repo.repoRoot).workspace_ids);
    expect(Array.isArray(manifest.artifacts)).toBe(true);
  });

  it("migrates existing manifests that are missing identity fields during init", async () => {
    const repo = await createTempRepo();
    const original = JSON.parse(await readFile(repo.manifestPath, "utf8")) as {
      version: number;
      created_at: string;
      updated_at: string;
      artifacts: unknown[];
    };
    await writeFile(
      repo.manifestPath,
      JSON.stringify(
        {
          version: original.version,
          created_at: original.created_at,
          updated_at: original.updated_at,
          artifacts: original.artifacts,
        },
        null,
        2,
      ),
      "utf8",
    );

    const result = await runCli(["init", "--repo", repo.repoRoot, "--output", "json"]);
    expect(result.code).toBe(0);

    const migrated = JSON.parse(await readFile(repo.manifestPath, "utf8")) as {
      created_at: string;
      updated_at: string;
      project_id?: string;
      workspace_ids?: string[];
      workspace_name?: string;
    };
    expect(migrated.created_at).toBe(original.created_at);
    expect(Date.parse(migrated.updated_at)).toBeGreaterThanOrEqual(Date.parse(original.updated_at));
    expect(migrated.project_id).toBe(deriveManifestIdentity(repo.repoRoot).project_id);
    expect(migrated.workspace_ids).toEqual(deriveManifestIdentity(repo.repoRoot).workspace_ids);
    expect(migrated.workspace_name).toBeUndefined();
  });

  it("does not repeat the agent instruction on idempotent reruns", async () => {
    const repo = await createTempRepo();

    const firstRun = await runCli(["init", "--repo", repo.repoRoot, "--output", "text"]);
    expect(firstRun.code).toBe(0);
    expect(firstRun.stdout).toContain("Next step for your agent harness:");

    const secondRun = await runCli(["init", "--repo", repo.repoRoot, "--output", "text"]);
    expect(secondRun.code).toBe(0);
    expect(secondRun.stdout).not.toContain("Next step for your agent harness:");
    expect(secondRun.stdout).not.toContain("Copy and paste this into your conversation with your chosen agent:");
  });
});

describe("cli bootstrap", () => {
  it("remains available as a compatibility alias", async () => {
    const repo = await createTempRepo();

    const result = await runCli(["bootstrap", "--repo", repo.repoRoot, "--output", "json"]);

    expect(result.code).toBe(0);
    const parsed = JSON.parse(result.stdout) as { command: string; refs_dir: string; manifest_path: string };
    expect(parsed.command).toBe("bootstrap");
    expect(await realpath(parsed.refs_dir)).toBe(await realpath(path.join(repo.repoRoot, ".reffy")));
    expect(await realpath(parsed.manifest_path)).toBe(await realpath(path.join(repo.repoRoot, ".reffy", "manifest.json")));
  });
});

describe("cli version", () => {
  it("prints the installed package version", async () => {
    const packageJson = JSON.parse(await readFile(path.join(process.cwd(), "package.json"), "utf8")) as { version: string };

    const result = await runCli(["--version"]);

    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout.trim()).toBe(packageJson.version);
  });
});

describe("cli repo-root discovery", () => {
  it("uses the repository root when commands run from .reffy/artifacts", async () => {
    const repo = await createTempRepo();
    const cwd = repo.artifactsDir;
    const nestedRefsPath = path.join(repo.artifactsDir, ".reffy");

    const reindex = await runCli(["reindex", "--output", "json"], cwd);
    expect(reindex.code).toBe(0);

    const validate = await runCli(["validate", "--output", "json"], cwd);
    expect(validate.code).toBe(0);

    const summarize = await runCli(["summarize", "--output", "json"], cwd);
    expect(summarize.code).toBe(0);

    const doctor = await runCli(["doctor", "--output", "json"], cwd);
    expect(doctor.code).toBe(0);

    const init = await runCli(["init", "--output", "json"], cwd);
    expect(init.code).toBe(0);

    const bootstrap = await runCli(["bootstrap", "--output", "json"], repo.repoRoot);
    expect(bootstrap.code).toBe(0);

    const initPayload = JSON.parse(init.stdout) as { root_agents_path: string; reffy_agents_path: string; reffyspec_agents_path: string };
    expect(await realpath(initPayload.root_agents_path)).toBe(await realpath(path.join(repo.repoRoot, "AGENTS.md")));
    expect(await realpath(initPayload.reffy_agents_path)).toBe(
      await realpath(path.join(repo.repoRoot, ".reffy", "AGENTS.md")),
    );
    expect(await realpath(initPayload.reffyspec_agents_path)).toBe(
      await realpath(path.join(repo.repoRoot, PLANNING_ROOT, "AGENTS.md")),
    );

    const bootstrapPayload = JSON.parse(bootstrap.stdout) as { refs_dir: string; manifest_path: string };
    expect(await realpath(bootstrapPayload.refs_dir)).toBe(await realpath(path.join(repo.repoRoot, ".reffy")));
    expect(await realpath(bootstrapPayload.manifest_path)).toBe(
      await realpath(path.join(repo.repoRoot, ".reffy", "manifest.json")),
    );

    await expect(access(nestedRefsPath)).rejects.toThrow();
  });

  it("uses the repository root when commands run from .references/artifacts", async () => {
    const repo = await createTempRepoWithRefsDir(".references");
    const cwd = repo.artifactsDir;
    const nestedRefsPath = path.join(repo.artifactsDir, ".reffy");

    const reindex = await runCli(["reindex", "--output", "json"], cwd);
    expect(reindex.code).toBe(0);

    const validate = await runCli(["validate", "--output", "json"], cwd);
    expect(validate.code).toBe(0);

    const summarize = await runCli(["summarize", "--output", "json"], cwd);
    expect(summarize.code).toBe(0);

    const doctor = await runCli(["doctor", "--output", "json"], cwd);
    expect(doctor.code).toBe(0);

    const init = await runCli(["init", "--output", "json"], cwd);
    expect(init.code).toBe(0);

    const bootstrap = await runCli(["bootstrap", "--output", "json"], repo.repoRoot);
    expect(bootstrap.code).toBe(0);

    const initPayload = JSON.parse(init.stdout) as { root_agents_path: string; reffy_agents_path: string; reffyspec_agents_path: string };
    expect(await realpath(initPayload.root_agents_path)).toBe(await realpath(path.join(repo.repoRoot, "AGENTS.md")));
    expect(await realpath(initPayload.reffy_agents_path)).toBe(
      await realpath(path.join(repo.repoRoot, ".reffy", "AGENTS.md")),
    );
    expect(await realpath(initPayload.reffyspec_agents_path)).toBe(
      await realpath(path.join(repo.repoRoot, PLANNING_ROOT, "AGENTS.md")),
    );

    const bootstrapPayload = JSON.parse(bootstrap.stdout) as { refs_dir: string; manifest_path: string };
    expect(await realpath(bootstrapPayload.refs_dir)).toBe(await realpath(path.join(repo.repoRoot, ".reffy")));
    expect(await realpath(bootstrapPayload.manifest_path)).toBe(
      await realpath(path.join(repo.repoRoot, ".reffy", "manifest.json")),
    );

    await expect(access(nestedRefsPath)).rejects.toThrow();
    await expect(access(path.join(repo.repoRoot, ".references"))).rejects.toThrow();
  });
});

describe("cli legacy .references compatibility", () => {
  it("migrates a legacy .references repo to .reffy during init", async () => {
    const repo = await createTempRepoWithRefsDir(".references");

    const init = await runCli(["init", "--repo", repo.repoRoot, "--output", "json"]);
    expect(init.code).toBe(0);

    const rootAgents = await readFile(path.join(repo.repoRoot, "AGENTS.md"), "utf8");
    const refsAgents = await readFile(path.join(repo.repoRoot, ".reffy", "AGENTS.md"), "utf8");

    expect(rootAgents).toContain("`@/.reffy/AGENTS.md`");
    expect(rootAgents).toContain("`@/.reffy/reffyspec/AGENTS.md`");
    expect(refsAgents).toContain("`.reffy/artifacts/`");
    await expect(access(path.join(repo.repoRoot, ".references"))).rejects.toThrow();
  });

  it("migrates a legacy openspec planning layout to .reffy/reffyspec during init", async () => {
    const repo = await createTempRepo();
    await mkdir(path.join(repo.repoRoot, "openspec", "changes", "archive"), { recursive: true });
    await mkdir(path.join(repo.repoRoot, "openspec", "specs", "demo"), { recursive: true });
    await writeFile(path.join(repo.repoRoot, "openspec", "specs", "demo", "spec.md"), "# demo Specification\n", "utf8");

    const init = await runCli(["init", "--repo", repo.repoRoot, "--output", "json"]);
    expect(init.code).toBe(0);

    await expect(access(path.join(repo.repoRoot, "openspec"))).rejects.toThrow();
    expect(await readFile(path.join(repo.repoRoot, PLANNING_ROOT, "specs", "demo", "spec.md"), "utf8")).toContain("# demo Specification");
  });

  it("rejects the removed migrate command", async () => {
    const repo = await createTempRepoWithRefsDir(".references");

    const result = await runCli(["migrate", "--repo", repo.repoRoot, "--output", "json"]);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("Unknown command: migrate");
  });
});

describe("cli doctor", () => {
  it("prints required/optional sections in text mode", async () => {
    const repo = await createTempRepo();
    const result = await runCli(["doctor", "--repo", repo.repoRoot, "--output", "text"]);

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("Required Checks:");
    expect(result.stdout).toContain("Optional Checks:");
    expect(result.stdout).toContain("Summary:");
  });

  it("returns structured json payload", async () => {
    const repo = await createTempRepo();
    const result = await runCli(["doctor", "--repo", repo.repoRoot, "--output", "json"]);

    expect(result.code).toBe(0);
    const parsed = JSON.parse(result.stdout) as {
      status: string;
      command: string;
      checks: Array<{ id: string; level: string; ok: boolean; message: string }>;
      summary: { required_failed: number };
    };
    expect(parsed.status).toBe("ok");
    expect(parsed.command).toBe("doctor");
    expect(parsed.summary.required_failed).toBe(0);
    expect(parsed.checks.some((check) => check.id === "manifest_valid")).toBe(true);
  });

  it("returns non-zero when required checks fail", async () => {
    const repo = await createTempRepo();
    await writeFile(repo.manifestPath, "not-json", "utf8");

    const result = await runCli(["doctor", "--repo", repo.repoRoot, "--output", "json"]);
    expect(result.code).toBe(1);
    const parsed = JSON.parse(result.stdout) as { status: string; summary: { required_failed: number } };
    expect(parsed.status).toBe("error");
    expect(parsed.summary.required_failed).toBeGreaterThan(0);
  });
});

describe("cli diagram render", () => {
  it("renders svg from stdin", async () => {
    const result = await runCliWithStdin(
      ["diagram", "render", "--format", "svg", "--stdin"],
      "graph TD\n  A[Start] --> B[End]\n",
    );

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("<svg");
  });

  it("renders ascii from stdin", async () => {
    const result = await runCliWithStdin(
      ["diagram", "render", "--format", "ascii", "--stdin"],
      "graph LR\n  A --> B\n",
    );

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("A");
    expect(result.stdout).toContain("B");
  });

  it("derives diagram relationships from generated spec.md input", async () => {
    const repo = await createTempRepo();
    const specDir = path.join(repo.repoRoot, PLANNING_ROOT, "specs", "demo");
    const specPath = path.join(specDir, "spec.md");
    await mkdir(specDir, { recursive: true });
    await writeFile(
      specPath,
      [
        "# demo Specification",
        "",
        "## Requirements",
        "### Requirement: User Login",
        "The system SHALL support login.",
        "",
        "#### Scenario: Valid credentials",
        "- **WHEN** the user submits correct credentials",
        "- **THEN** authentication succeeds",
      ].join("\n"),
      "utf8",
    );

    const result = await runCli(["diagram", "render", "--repo", repo.repoRoot, "--input", ".reffy/reffyspec/specs/demo/spec.md", "--format", "ascii"]);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("Requirement: User Login");
    expect(result.stdout).toContain("Scenario: Valid credentials");
  });

  it("writes output to file when --output is provided", async () => {
    const repo = await createTempRepo();
    const result = await runCliWithStdin(
      ["diagram", "render", "--repo", repo.repoRoot, "--stdin", "--format", "svg", "--output", "out/diagram.svg"],
      "graph TD\n  A --> B\n",
    );

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("Wrote svg diagram to");
    const written = await readFile(path.join(repo.repoRoot, "out", "diagram.svg"), "utf8");
    expect(written).toContain("<svg");
  });

  it("fails for invalid mermaid input", async () => {
    const result = await runCliWithStdin(["diagram", "render", "--format", "svg", "--stdin"], "not-a-mermaid-diagram");
    expect(result.code).toBe(1);
    expect(result.stderr.length).toBeGreaterThan(0);
  });

  it("fails for malformed spec.md input", async () => {
    const repo = await createTempRepo();
    const specDir = path.join(repo.repoRoot, PLANNING_ROOT, "specs", "broken");
    await mkdir(specDir, { recursive: true });
    await writeFile(path.join(specDir, "spec.md"), "# broken spec\n\nNo requirement headings here.\n", "utf8");

    const result = await runCli(["diagram", "render", "--repo", repo.repoRoot, "--input", ".reffy/reffyspec/specs/broken/spec.md", "--format", "ascii"]);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("Unable to derive diagram from spec.md");
  });
});

describe("cli plan create", () => {
  it("creates ReffySpec scaffolds from indexed artifacts and records traceability", async () => {
    const repo = await createTempRepo();
    await addArtifact(repo, {
      filename: "idea.md",
      content: [
        "# Feature Idea",
        "",
        "## Problem",
        "Users need a more direct path from ideation to planning.",
        "",
        "## Proposed Feature",
        "- Generate proposal scaffolds directly from artifacts",
        "- Link generated outputs back to the manifest",
        "",
        "## Open Questions",
        "- Should the generated design file include artifact-derived goals?",
        "",
        "## Acceptance Criteria",
        "- the generated proposal includes Reffy References",
      ].join("\n"),
    });

    const result = await runCli(
      ["plan", "create", "--repo", repo.repoRoot, "--change-id", "add-planning-subsystem", "--artifacts", "idea.md", "--output", "json"],
    );
    expect(result.code).toBe(0);
    const parsed = JSON.parse(result.stdout) as {
      command: string;
      subcommand: string;
      selected_artifacts: string[];
      written_files: string[];
    };
    expect(parsed.command).toBe("plan");
    expect(parsed.subcommand).toBe("create");
    expect(parsed.selected_artifacts).toEqual(["idea.md"]);
    expect(parsed.written_files).toContain(".reffy/reffyspec/changes/add-planning-subsystem/proposal.md");

    const proposal = await readFile(path.join(repo.repoRoot, PLANNING_ROOT, "changes", "add-planning-subsystem", "proposal.md"), "utf8");
    expect(proposal).toContain("## Reffy References");
    expect(proposal).toContain("## Supersedes");
    expect(proposal).toContain("idea.md");
    expect(proposal).toContain("Users need a more direct path from ideation to planning.");
    expect(proposal).toContain("Generate proposal scaffolds directly from artifacts");

    const tasks = await readFile(path.join(repo.repoRoot, PLANNING_ROOT, "changes", "add-planning-subsystem", "tasks.md"), "utf8");
    expect(tasks).toContain("Generate proposal scaffolds directly from artifacts");
    expect(tasks).toContain("Link generated outputs back to the manifest");

    const design = await readFile(path.join(repo.repoRoot, PLANNING_ROOT, "changes", "add-planning-subsystem", "design.md"), "utf8");
    expect(design).toContain("Should the generated design file include artifact-derived goals?");

    const spec = await readFile(
      path.join(repo.repoRoot, PLANNING_ROOT, "changes", "add-planning-subsystem", "specs", "planning-subsystem", "spec.md"),
      "utf8",
    );
    expect(spec).toContain("The system SHALL generate proposal scaffolds directly from artifacts.");
    expect(spec).toContain("- **WHEN** the generated proposal includes Reffy References");

    const manifestText = await readFile(repo.manifestPath, "utf8");
    expect(manifestText).toContain("\"related_changes\"");
    expect(manifestText).toContain("\"derived_outputs\"");
    expect(manifestText).toContain("add-planning-subsystem");
  });

  it("synthesizes multiple artifacts into a single proposal and design context", async () => {
    const repo = await createTempRepo();
    await addArtifact(repo, {
      filename: "problem.md",
      content: [
        "# Problem",
        "",
        "## Problem",
        "Planning notes and generated changes drift apart too easily.",
        "",
        "## Open Questions",
        "- Should we surface linked outputs in list/show views later?",
      ].join("\n"),
    });
    await addArtifact(repo, {
      filename: "solution.md",
      content: [
        "# Solution",
        "",
        "## Proposed Feature",
        "- Generate stronger proposal and design summaries from artifact text",
        "- Reduce boilerplate in generated planning files",
        "",
        "## Acceptance Criteria",
        "- the generated proposal summarizes the source problem clearly",
      ].join("\n"),
    });

    const result = await runCli(
      [
        "plan",
        "create",
        "--repo",
        repo.repoRoot,
        "--change-id",
        "update-planning-synthesis",
        "--artifacts",
        "problem.md,solution.md",
        "--output",
        "json",
      ],
    );
    expect(result.code).toBe(0);

    const proposal = await readFile(
      path.join(repo.repoRoot, PLANNING_ROOT, "changes", "update-planning-synthesis", "proposal.md"),
      "utf8",
    );
    expect(proposal).toContain("Planning notes and generated changes drift apart too easily.");
    expect(proposal).toContain("Generate stronger proposal and design summaries from artifact text");
    expect(proposal).toContain("Reduce boilerplate in generated planning files");
    expect(proposal).toContain("problem.md");
    expect(proposal).toContain("solution.md");

    const design = await readFile(
      path.join(repo.repoRoot, PLANNING_ROOT, "changes", "update-planning-synthesis", "design.md"),
      "utf8",
    );
    expect(design).toContain("### Problem Summary");
    expect(design).toContain("Planning notes and generated changes drift apart too easily.");
    expect(design).toContain("Should we surface linked outputs in list/show views later?");
  });

  it("handles artifacts whose headings normalize to Object prototype keys", async () => {
    const repo = await createTempRepo();
    await addArtifact(repo, {
      filename: "offender.md",
      content: [
        "# Offender",
        "",
        "## Problem",
        "Planning generation should survive artifact headings like constructor.",
        "",
        "## Constructor",
        "- This heading used to crash section collection.",
        "- It should now behave like ordinary artifact content.",
      ].join("\n"),
    });
    await addArtifact(repo, {
      filename: "solution.md",
      content: [
        "# Solution",
        "",
        "## Proposed Feature",
        "- Keep plan creation stable across all indexed artifacts",
        "",
        "## Acceptance Criteria",
        "- plan create succeeds with constructor headings present",
      ].join("\n"),
    });

    const result = await runCli(
      ["plan", "create", "--repo", repo.repoRoot, "--change-id", "fix-prototype-collision", "--all", "--output", "json"],
    );
    expect(result.code).toBe(0);

    const parsed = JSON.parse(result.stdout) as {
      selected_artifacts: string[];
      written_files: string[];
    };
    expect(parsed.selected_artifacts).toEqual(["offender.md", "solution.md"]);
    expect(parsed.written_files).toContain(".reffy/reffyspec/changes/fix-prototype-collision/proposal.md");

    const proposal = await readFile(
      path.join(repo.repoRoot, PLANNING_ROOT, "changes", "fix-prototype-collision", "proposal.md"),
      "utf8",
    );
    expect(proposal).toContain("Planning generation should survive artifact headings like constructor.");
    expect(proposal).toContain("Keep plan creation stable across all indexed artifacts");
    expect(proposal).toContain("offender.md");
    expect(proposal).toContain("solution.md");
  });
});

describe("cli plan validate/list/show", () => {
  it("validates a well-formed planning change", async () => {
    const repo = await createTempRepo();
    await createPlanningChange(repo.repoRoot, "add-native-validate", { checkedTasks: true });

    const result = await runCli(["plan", "validate", "add-native-validate", "--repo", repo.repoRoot, "--output", "json"]);
    expect(result.code).toBe(0);
    const parsed = JSON.parse(result.stdout) as {
      status: string;
      subcommand: string;
      ok: boolean;
      delta_count: number;
      task_status: { total: number; completed: number };
    };
    expect(parsed.status).toBe("ok");
    expect(parsed.subcommand).toBe("validate");
    expect(parsed.ok).toBe(true);
    expect(parsed.delta_count).toBe(1);
    expect(parsed.task_status.completed).toBe(1);
  });

  it("reports invalid planning spec formatting", async () => {
    const repo = await createTempRepo();
    await createPlanningChange(repo.repoRoot, "add-bad-format", { invalidSpec: true });

    const result = await runCli(["plan", "validate", "add-bad-format", "--repo", repo.repoRoot, "--output", "json"]);
    expect(result.code).toBe(1);
    const parsed = JSON.parse(result.stdout) as { status: string; ok: boolean; errors: string[] };
    expect(parsed.status).toBe("error");
    expect(parsed.ok).toBe(false);
    expect(parsed.errors.join("\n")).toContain('scenarios must use "#### Scenario:" headings');
  });

  it("accepts an omitted design and reports every unexpected change path", async () => {
    const repo = await createTempRepo();
    await createPlanningChange(repo.repoRoot, "harden-layout");
    const changeDir = path.join(repo.repoRoot, PLANNING_ROOT, "changes", "harden-layout");
    await rm(path.join(changeDir, "design.md"));

    const valid = await runCli(["plan", "validate", "harden-layout", "--repo", repo.repoRoot, "--output", "json"]);
    expect(valid.code).toBe(0);

    await writeFile(path.join(changeDir, "rollout.md"), "unsupported", "utf8");
    await mkdir(path.join(changeDir, "notes"), { recursive: true });
    await writeFile(path.join(changeDir, "notes", "one.md"), "unsupported", "utf8");
    await writeFile(path.join(changeDir, "specs", "readme.md"), "unsupported", "utf8");
    await writeFile(path.join(changeDir, "specs", "demo", "checklist.md"), "unsupported", "utf8");

    const invalid = await runCli(["plan", "validate", "harden-layout", "--repo", repo.repoRoot, "--output", "json"]);
    expect(invalid.code).toBe(1);
    const parsed = JSON.parse(invalid.stdout) as { errors: string[] };
    const errors = parsed.errors.join("\n");
    expect(errors).toContain("unexpected change path: rollout.md");
    expect(errors).toContain("unexpected change path: notes");
    expect(errors).toContain("unexpected change path: notes/one.md");
    expect(errors).toContain("unexpected change path: specs/readme.md");
    expect(errors).toContain("unexpected change path: specs/demo/checklist.md");
    expect(errors).toContain("Move durable decisions to design.md");

    const text = await runCli(["plan", "validate", "harden-layout", "--repo", repo.repoRoot]);
    expect(text.code).toBe(1);
    expect(text.stderr).toContain("unexpected change path: rollout.md");
  });

  it("rejects malformed rename pairs during validation", async () => {
    const repo = await createTempRepo();
    await createPlanningChange(repo.repoRoot, "rename-malformed");
    await createCurrentSpec(repo.repoRoot, "demo");
    await overwriteFile(
      path.join(repo.repoRoot, PLANNING_ROOT, "changes", "rename-malformed", "specs", "demo", "spec.md"),
      ["## RENAMED Requirements", "- FROM: `### Requirement: Demo Requirement`"].join("\n"),
    );

    const result = await runCli(["plan", "validate", "rename-malformed", "--repo", repo.repoRoot, "--output", "json"]);
    expect(result.code).toBe(1);
    const parsed = JSON.parse(result.stdout) as { errors: string[] };
    expect(parsed.errors.join("\n")).toContain("missing a paired TO line");
  });

  it("rejects conflicting delta operations during validation", async () => {
    const repo = await createTempRepo();
    await createPlanningChange(repo.repoRoot, "conflicting-delta");
    await createCurrentSpec(repo.repoRoot, "demo");
    await overwriteFile(
      path.join(repo.repoRoot, PLANNING_ROOT, "changes", "conflicting-delta", "specs", "demo", "spec.md"),
      [
        "## MODIFIED Requirements",
        "### Requirement: Demo Requirement",
        "The system SHALL modify this requirement.",
        "",
        "#### Scenario: Modify",
        "- **WHEN** validation runs",
        "- **THEN** modification is parsed",
        "",
        "## REMOVED Requirements",
        "### Requirement: Demo Requirement",
        "The system SHALL remove this requirement.",
        "",
        "#### Scenario: Remove",
        "- **WHEN** validation runs",
        "- **THEN** removal is parsed",
      ].join("\n"),
    );

    const result = await runCli(["plan", "validate", "conflicting-delta", "--repo", repo.repoRoot, "--output", "json"]);
    expect(result.code).toBe(1);
    const parsed = JSON.parse(result.stdout) as { errors: string[] };
    expect(parsed.errors.join("\n")).toContain("incompatible MODIFIED and REMOVED operations");
  });

  it("lists active planning changes with task and delta summaries", async () => {
    const repo = await createTempRepo();
    await createPlanningChange(repo.repoRoot, "add-alpha", { checkedTasks: true });
    await createPlanningChange(repo.repoRoot, "add-beta");

    const result = await runCli(["plan", "list", "--repo", repo.repoRoot, "--output", "json"]);
    expect(result.code).toBe(0);
    const parsed = JSON.parse(result.stdout) as {
      status: string;
      subcommand: string;
      changes: Array<{ id: string; delta_count: number; task_status: { total: number; completed: number } }>;
    };
    expect(parsed.status).toBe("ok");
    expect(parsed.subcommand).toBe("list");
    expect(parsed.changes.map((change) => change.id)).toEqual(["add-alpha", "add-beta"]);
    expect(parsed.changes[0]?.delta_count).toBe(1);
    expect(parsed.changes[0]?.task_status.completed).toBe(1);
  });

  it("shows active planning change contents", async () => {
    const repo = await createTempRepo();
    await createPlanningChange(repo.repoRoot, "add-show-demo");

    const result = await runCli(["plan", "show", "add-show-demo", "--repo", repo.repoRoot, "--output", "json"]);
    expect(result.code).toBe(0);
    const parsed = JSON.parse(result.stdout) as {
      status: string;
      subcommand: string;
      change: { id: string; proposal: string; tasks: string; specs: Array<{ capability: string; content: string }> };
    };
    expect(parsed.status).toBe("ok");
    expect(parsed.subcommand).toBe("show");
    expect(parsed.change.id).toBe("add-show-demo");
    expect(parsed.change.proposal).toContain("## Why");
    expect(parsed.change.tasks).toContain("## 1. Implementation");
    expect(parsed.change.specs[0]?.capability).toBe("demo");
    expect(parsed.change.specs[0]?.content).toContain("#### Scenario: Validation succeeds");
  });
});

describe("cli spec list/show", () => {
  it("lists current specs with requirement counts", async () => {
    const repo = await createTempRepo();
    await createCurrentSpec(repo.repoRoot, "alpha-spec");
    await createCurrentSpec(repo.repoRoot, "beta-spec");

    const result = await runCli(["spec", "list", "--repo", repo.repoRoot, "--output", "json"]);
    expect(result.code).toBe(0);
    const parsed = JSON.parse(result.stdout) as {
      status: string;
      subcommand: string;
      specs: Array<{ id: string; requirement_count: number; purpose?: string }>;
    };
    expect(parsed.status).toBe("ok");
    expect(parsed.subcommand).toBe("list");
    expect(parsed.specs.map((spec) => spec.id)).toEqual(["alpha-spec", "beta-spec"]);
    expect(parsed.specs[0]?.requirement_count).toBe(1);
    expect(parsed.specs[0]?.purpose).toBe("Purpose for alpha-spec.");
  });

  it("shows current spec content and optional design", async () => {
    const repo = await createTempRepo();
    await createCurrentSpec(repo.repoRoot, "show-spec", { withDesign: true });

    const result = await runCli(["spec", "show", "show-spec", "--repo", repo.repoRoot, "--output", "json"]);
    expect(result.code).toBe(0);
    const parsed = JSON.parse(result.stdout) as {
      status: string;
      subcommand: string;
      spec: { id: string; title: string; purpose?: string; spec: string; design?: string };
    };
    expect(parsed.status).toBe("ok");
    expect(parsed.subcommand).toBe("show");
    expect(parsed.spec.id).toBe("show-spec");
    expect(parsed.spec.title).toBe("show-spec");
    expect(parsed.spec.purpose).toBe("Purpose for show-spec.");
    expect(parsed.spec.spec).toContain("### Requirement: Demo Requirement");
    expect(parsed.spec.design).toContain("## Design");
  });
});

describe("cli plan archive", () => {
  it("archives an active change, updates current spec state, and preserves manifest traceability", async () => {
    const repo = await createTempRepo();
    await addArtifact(repo, {
      filename: "archive-input.md",
      content: [
        "# Archive Input",
        "",
        "## Problem",
        "Users need a native archive command inside Reffy.",
        "",
        "## Proposed Feature",
        "- Generate native archive behavior for completed planning changes",
        "",
        "## Acceptance Criteria",
        "- the archived outputs remain linked in the manifest",
      ].join("\n"),
    });

    const createResult = await runCli(
      ["plan", "create", "--repo", repo.repoRoot, "--change-id", "add-archive-demo", "--artifacts", "archive-input.md", "--output", "json"],
    );
    expect(createResult.code).toBe(0);
    await rm(path.join(repo.repoRoot, PLANNING_ROOT, "changes", "add-archive-demo", "design.md"));

    const archiveResult = await runCli(["plan", "archive", "add-archive-demo", "--repo", repo.repoRoot, "--output", "json"]);
    expect(archiveResult.code).toBe(0);
    const parsed = JSON.parse(archiveResult.stdout) as {
      status: string;
      subcommand: string;
      archive_dir: string;
      updated_specs: string[];
      linked_artifacts: number;
    };
    expect(parsed.status).toBe("ok");
    expect(parsed.subcommand).toBe("archive");
    expect(parsed.archive_dir).toMatch(/[\\/]?\.reffy[\\/]reffyspec[\\/]changes[\\/]archive[\\/]\d{4}-\d{2}-\d{2}-add-archive-demo$/);
    expect(parsed.updated_specs.some((entry) => entry.endsWith(path.join(".reffy", "reffyspec", "specs", "archive-demo", "spec.md")))).toBe(true);
    expect(parsed.linked_artifacts).toBe(1);

    await expect(access(path.join(repo.repoRoot, PLANNING_ROOT, "changes", "add-archive-demo"))).rejects.toThrow();

    const archivedProposalPath = path.join(parsed.archive_dir, "proposal.md");
    const currentSpecPath = path.join(repo.repoRoot, PLANNING_ROOT, "specs", "archive-demo", "spec.md");
    expect(await readFile(archivedProposalPath, "utf8")).toContain("# Change: Add Archive Demo");
    expect(await readFile(currentSpecPath, "utf8")).toContain("### Requirement: Archive Demo");

    const manifestText = await readFile(repo.manifestPath, "utf8");
    expect(manifestText).toContain(".reffy/reffyspec/changes/archive/");
    expect(manifestText).not.toContain(".reffy/reffyspec/changes/add-archive-demo/proposal.md");
    expect(manifestText).not.toContain("add-archive-demo/design.md");
  });

  it("appends supported archived requirements to an existing current spec", async () => {
    const repo = await createTempRepo();
    await createPlanningChange(repo.repoRoot, "add-demo");
    await createCurrentSpec(repo.repoRoot, "demo");

    const archiveResult = await runCli(["plan", "archive", "add-demo", "--repo", repo.repoRoot, "--output", "json"]);
    expect(archiveResult.code).toBe(0);

    const currentSpec = await readFile(path.join(repo.repoRoot, PLANNING_ROOT, "specs", "demo", "spec.md"), "utf8");
    expect(currentSpec).toContain("### Requirement: Demo Requirement");
    expect(currentSpec).toContain("### Requirement: Demo");
  });

  it("archives MODIFIED requirements into an existing current spec", async () => {
    const repo = await createTempRepo();
    await createPlanningChange(repo.repoRoot, "modify-demo");
    await createCurrentSpec(repo.repoRoot, "demo");
    await overwriteFile(
      path.join(repo.repoRoot, PLANNING_ROOT, "changes", "modify-demo", "specs", "demo", "spec.md"),
      [
        "## MODIFIED Requirements",
        "### Requirement: Demo Requirement",
        "The system SHALL expose the current spec for inspection with updated archive behavior.",
        "",
        "#### Scenario: Show the updated spec",
        "- **WHEN** a user archives this change",
        "- **THEN** the current requirement is replaced in the archived spec state",
      ].join("\n"),
    );

    const archiveResult = await runCli(["plan", "archive", "modify-demo", "--repo", repo.repoRoot, "--output", "json"]);
    expect(archiveResult.code).toBe(0);

    const currentSpec = await readFile(path.join(repo.repoRoot, PLANNING_ROOT, "specs", "demo", "spec.md"), "utf8");
    expect(currentSpec).toContain("updated archive behavior");
    expect(currentSpec).not.toContain("The system SHALL expose the current spec for inspection.");
  });

  it("archives REMOVED requirements into an existing current spec", async () => {
    const repo = await createTempRepo();
    await createPlanningChange(repo.repoRoot, "remove-demo");
    await createCurrentSpec(repo.repoRoot, "demo");
    await overwriteFile(
      path.join(repo.repoRoot, PLANNING_ROOT, "changes", "remove-demo", "specs", "demo", "spec.md"),
      [
        "## REMOVED Requirements",
        "### Requirement: Demo Requirement",
        "The system SHALL expose the current spec for inspection.",
        "",
        "#### Scenario: Remove the requirement",
        "- **WHEN** a user archives this change",
        "- **THEN** the requirement is absent from canonical truth",
      ].join("\n"),
    );

    const archiveResult = await runCli(["plan", "archive", "remove-demo", "--repo", repo.repoRoot, "--output", "json"]);
    expect(archiveResult.code).toBe(0);
    const currentSpec = await readFile(path.join(repo.repoRoot, PLANNING_ROOT, "specs", "demo", "spec.md"), "utf8");
    expect(currentSpec).not.toContain("### Requirement: Demo Requirement");
  });

  it("archives RENAMED requirements before modifications", async () => {
    const repo = await createTempRepo();
    await createPlanningChange(repo.repoRoot, "rename-demo");
    await createCurrentSpec(repo.repoRoot, "demo");
    await overwriteFile(
      path.join(repo.repoRoot, PLANNING_ROOT, "changes", "rename-demo", "specs", "demo", "spec.md"),
      [
        "## RENAMED Requirements",
        "- FROM: `### Requirement: Demo Requirement`",
        "- TO: `### Requirement: Renamed Requirement`",
        "",
        "## MODIFIED Requirements",
        "### Requirement: Renamed Requirement",
        "The system SHALL expose renamed and updated behavior.",
        "",
        "#### Scenario: Show the renamed spec",
        "- **WHEN** a user archives this change",
        "- **THEN** canonical truth uses the new behavior and heading",
      ].join("\n"),
    );

    const archiveResult = await runCli(["plan", "archive", "rename-demo", "--repo", repo.repoRoot, "--output", "json"]);
    expect(archiveResult.code).toBe(0);
    const currentSpec = await readFile(path.join(repo.repoRoot, PLANNING_ROOT, "specs", "demo", "spec.md"), "utf8");
    expect(currentSpec).toContain("### Requirement: Renamed Requirement");
    expect(currentSpec).toContain("renamed and updated behavior");
    expect(currentSpec).not.toContain("### Requirement: Demo Requirement");
  });

  it("preserves requirement content for a rename-only delta", async () => {
    const repo = await createTempRepo();
    await createPlanningChange(repo.repoRoot, "rename-only-demo");
    await createCurrentSpec(repo.repoRoot, "demo");
    await overwriteFile(
      path.join(repo.repoRoot, PLANNING_ROOT, "changes", "rename-only-demo", "specs", "demo", "spec.md"),
      [
        "## RENAMED Requirements",
        "- FROM: `### Requirement: Demo Requirement`",
        "- TO: `### Requirement: Preserved Requirement`",
      ].join("\n"),
    );

    const archiveResult = await runCli(["plan", "archive", "rename-only-demo", "--repo", repo.repoRoot, "--output", "json"]);
    expect(archiveResult.code).toBe(0);
    const currentSpec = await readFile(path.join(repo.repoRoot, PLANNING_ROOT, "specs", "demo", "spec.md"), "utf8");
    expect(currentSpec).toContain("### Requirement: Preserved Requirement");
    expect(currentSpec).toContain("The system SHALL expose the current spec for inspection.");
    expect(currentSpec).toContain("#### Scenario: Show the spec");
    expect(currentSpec).not.toContain("### Requirement: Demo Requirement");
  });

  it("fails archive preflight without mutating files, specs, or manifest", async () => {
    const repo = await createTempRepo();
    await createPlanningChange(repo.repoRoot, "reject-invalid-archive");
    const changeDir = path.join(repo.repoRoot, PLANNING_ROOT, "changes", "reject-invalid-archive");
    await writeFile(path.join(changeDir, "rollout.md"), "unsupported", "utf8");
    const manifestBefore = await readFile(repo.manifestPath, "utf8");

    const archiveResult = await runCli([
      "plan",
      "archive",
      "reject-invalid-archive",
      "--repo",
      repo.repoRoot,
      "--output",
      "json",
    ]);
    expect(archiveResult.code).toBe(1);
    expect(archiveResult.stdout || archiveResult.stderr).toContain("unexpected change path: rollout.md");
    await expect(access(changeDir)).resolves.toBeUndefined();
    await expect(access(path.join(repo.repoRoot, PLANNING_ROOT, "specs", "demo", "spec.md"))).rejects.toThrow();
    expect(await readFile(repo.manifestPath, "utf8")).toBe(manifestBefore);
  });

  it("fails semantic archive preflight without mutating canonical state", async () => {
    const repo = await createTempRepo();
    await createPlanningChange(repo.repoRoot, "reject-semantic-archive");
    await createCurrentSpec(repo.repoRoot, "demo");
    const changeDir = path.join(repo.repoRoot, PLANNING_ROOT, "changes", "reject-semantic-archive");
    const currentSpecPath = path.join(repo.repoRoot, PLANNING_ROOT, "specs", "demo", "spec.md");
    await overwriteFile(
      path.join(changeDir, "specs", "demo", "spec.md"),
      [
        "## REMOVED Requirements",
        "### Requirement: Missing Requirement",
        "The system SHALL not find this requirement.",
        "",
        "#### Scenario: Missing removal target",
        "- **WHEN** archive preflight checks canonical truth",
        "- **THEN** it rejects the missing target",
      ].join("\n"),
    );
    const currentBefore = await readFile(currentSpecPath, "utf8");
    const manifestBefore = await readFile(repo.manifestPath, "utf8");

    const archiveResult = await runCli([
      "plan",
      "archive",
      "reject-semantic-archive",
      "--repo",
      repo.repoRoot,
      "--output",
      "json",
    ]);
    expect(archiveResult.code).toBe(1);
    expect(archiveResult.stdout || archiveResult.stderr).toContain(
      'removed requirement "Missing Requirement" was not found',
    );
    await expect(access(changeDir)).resolves.toBeUndefined();
    expect(await readFile(currentSpecPath, "utf8")).toBe(currentBefore);
    expect(await readFile(repo.manifestPath, "utf8")).toBe(manifestBefore);
  });
});

describe("cli skill", () => {
  it("init scaffolds managed skills and wires AGENTS.md discovery", async () => {
    const repo = await createTempRepo();
    const init = await runCli(["init", "--repo", repo.repoRoot]);
    expect(init.code).toBe(0);

    const list = await runCli(["skill", "list", "--repo", repo.repoRoot, "--output", "json"]);
    const payload = JSON.parse(list.stdout) as { skills: { name: string; managed: boolean; triggers: string[] }[] };
    expect(payload.skills.map((s) => s.name)).toContain("create-change");
    expect(payload.skills.every((s) => s.managed)).toBe(true);
    expect(payload.skills.find((skill) => skill.name === "sync-remote")?.triggers).toEqual(
      expect.arrayContaining(["remote sync", "remote workspace", "paseo", "shared references", "publish references"]),
    );

    const rootAgents = await readFile(path.join(repo.repoRoot, "AGENTS.md"), "utf8");
    expect(rootAgents).toContain("reffy skill list");
    expect(rootAgents).toContain("`@/.reffy/skills/sync-remote/SKILL.md`");
  });

  it("re-init refreshes managed remote routing while preserving user-owned content", async () => {
    const repo = await createTempRepo();
    await runCli(["init", "--repo", repo.repoRoot]);
    await runCli(["skill", "create", "my-flow", "--repo", repo.repoRoot]);

    const rootAgentsPath = path.join(repo.repoRoot, "AGENTS.md");
    const rootAgents = await readFile(rootAgentsPath, "utf8");
    await overwriteFile(rootAgentsPath, `${rootAgents.trimEnd()}\n\n# User-owned instructions\nKeep this section.\n`);

    const remoteSkillPath = path.join(repo.repoRoot, ".reffy", "skills", "sync-remote", "SKILL.md");
    await overwriteFile(
      remoteSkillPath,
      `---\nname: sync-remote\ndescription: Legacy remote guidance.\ntriggers: ["legacy remote"]\nmanaged: true\n---\n\nLegacy body.\n`,
    );

    const reinit = await runCli(["init", "--repo", repo.repoRoot]);
    expect(reinit.code).toBe(0);

    const refreshedRootAgents = await readFile(rootAgentsPath, "utf8");
    expect(refreshedRootAgents).toContain("# User-owned instructions\nKeep this section.");
    expect(refreshedRootAgents).toContain("`@/.reffy/skills/sync-remote/SKILL.md`");

    const refreshedRemoteSkill = await readFile(remoteSkillPath, "utf8");
    expect(refreshedRemoteSkill).toContain('"remote workspace"');
    expect(refreshedRemoteSkill).toContain('"shared references"');
    expect(refreshedRemoteSkill).not.toContain("Legacy body.");
    await expect(access(path.join(repo.repoRoot, ".reffy", "skills", "my-flow", "SKILL.md"))).resolves.toBeUndefined();
  });

  it("show prints a managed skill body and json descriptor", async () => {
    const repo = await createTempRepo();
    await runCli(["init", "--repo", repo.repoRoot]);

    const text = await runCli(["skill", "show", "create-change", "--repo", repo.repoRoot]);
    expect(text.code).toBe(0);
    expect(text.stdout).toContain("When to use this skill");

    const json = await runCli(["skill", "show", "create-change", "--repo", repo.repoRoot, "--output", "json"]);
    const payload = JSON.parse(json.stdout) as { skill: { triggers: string[]; body: string } };
    expect(payload.skill.triggers.length).toBeGreaterThan(0);
    expect(payload.skill.body).toContain("reffy plan create");
  });

  it("create scaffolds an unmanaged skill and validate passes", async () => {
    const repo = await createTempRepo();
    await runCli(["init", "--repo", repo.repoRoot]);

    const created = await runCli(["skill", "create", "my-flow", "--repo", repo.repoRoot]);
    expect(created.code).toBe(0);

    const validate = await runCli(["skill", "validate", "--repo", repo.repoRoot]);
    expect(validate.code).toBe(0);

    // re-init preserves the unmanaged skill
    await runCli(["init", "--repo", repo.repoRoot]);
    await expect(access(path.join(repo.repoRoot, ".reffy", "skills", "my-flow", "SKILL.md"))).resolves.toBeUndefined();
  });

  it("reffy validate fails on a broken skill and doctor warns on command drift", async () => {
    const repo = await createTempRepo();
    await runCli(["init", "--repo", repo.repoRoot]);

    const dir = path.join(repo.repoRoot, ".reffy", "skills", "broken");
    await mkdir(dir, { recursive: true });
    await writeFile(
      path.join(dir, "SKILL.md"),
      ['---', 'name: broken', 'description: ', 'triggers: []', 'commands: ["reffy frobnicate"]', 'managed: false', '---', 'body'].join("\n"),
      "utf8",
    );

    const validate = await runCli(["validate", "--repo", repo.repoRoot]);
    expect(validate.code).toBe(1);
    expect(validate.stderr).toContain("Skills invalid");

    await writeFile(path.join(dir, "SKILL.md"), '---\nname: broken\ndescription: Valid instruction header.\ncommands: ["reffy frobnicate"]\n---\nbody');
    const doctor = await runCli(["doctor", "--repo", repo.repoRoot]);
    expect(doctor.stdout).toContain("stale skill command references");
  });
});

describe("remote init provisioning credential", () => {
  type SeenRequest = { method: string; path: string; auth: string | null };
  type ActorCreationReply = { status: number; body: string };

  // A minimal fake Paseo deployment. Actor creation replies with `onCreateActor`; the
  // manager routes used by `remote init` succeed so a full run can complete.
  async function startFakePaseo(
    onCreateActor: (auth: string | null) => ActorCreationReply,
    onCreatePod: (auth: string | null) => ActorCreationReply = () => ({ status: 200, body: JSON.stringify({ podName: "pod-new" }) }),
  ): Promise<{
    endpoint: string;
    seen: SeenRequest[];
    close: () => Promise<void>;
  }> {
    const seen: SeenRequest[] = [];
    const server = createServer((req, res) => {
      const pathname = new URL(req.url ?? "/", "http://fake").pathname;
      const auth = req.headers.authorization ?? null;
      seen.push({ method: req.method ?? "GET", path: pathname, auth });
      req.resume();
      req.on("end", () => {
        const send = (status: number, body: unknown) => {
          res.writeHead(status, { "Content-Type": "application/json" });
          res.end(typeof body === "string" ? body : JSON.stringify(body));
        };
        if (req.method === "POST" && pathname === "/pods") {
          const reply = onCreatePod(auth);
          return send(reply.status, reply.body);
        }
        if (req.method === "POST" && /^\/pods\/[^/]+\/actors$/.test(pathname)) {
          const reply = onCreateActor(auth);
          return send(reply.status, reply.body);
        }
        if (req.method === "POST" && /\/workspaces$/.test(pathname)) {
          return send(200, { workspace: { workspace_id: "ws", backend: { pod_name: "pod-ws", actor_id: "actor-ws" } } });
        }
        if (req.method === "POST" && /\/workspaces\/[^/]+\/projects\/[^/]+$/.test(pathname)) {
          return send(200, { ok: true });
        }
        return send(404, "not found");
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    return {
      endpoint: `http://127.0.0.1:${String(port)}`,
      seen,
      close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    };
  }

  const acceptCredential = (auth: string | null): ActorCreationReply =>
    auth === "Bearer prov-secret"
      ? { status: 200, body: JSON.stringify({ actorId: "actor-new", managerAuthToken: "minted-manager-token" }) }
      : { status: 401, body: "Unauthorized" };

  async function writeEnv(repoRoot: string, lines: string[]): Promise<void> {
    await writeFile(path.join(repoRoot, ".env"), `${lines.join("\n")}\n`, "utf8");
  }

  it("provisions with PASEO_PROVISIONING_TOKEN and never persists it", async () => {
    const repo = await createTempRepo();
    const paseo = await startFakePaseo(acceptCredential);
    try {
      await writeEnv(repo.repoRoot, [`PASEO_ENDPOINT="${paseo.endpoint}"`, 'PASEO_PROVISIONING_TOKEN="prov-secret"']);
      const result = await runCli(["remote", "init", "--provision", "--repo", repo.repoRoot, "--output", "json"]);
      expect(result.code).toBe(0);
      const parsed = JSON.parse(result.stdout) as { created_manager_actor: boolean; manager_token: string };
      expect(parsed.created_manager_actor).toBe(true);
      expect(parsed.manager_token).toBe("minted-manager-token");
      expect(result.stdout).not.toContain("prov-secret");

      // The provisioning credential appears on pod and actor creation and nowhere else.
      const withProvisioning = paseo.seen.filter((req) => req.auth === "Bearer prov-secret");
      expect(withProvisioning).toEqual([
        { method: "POST", path: "/pods", auth: "Bearer prov-secret" },
        { method: "POST", path: "/pods/pod-new/actors", auth: "Bearer prov-secret" },
      ]);
      const managerCalls = paseo.seen.filter((req) => req.path.startsWith("/pods/pod-new/actors/actor-new/"));
      expect(managerCalls.length).toBeGreaterThan(0);
      for (const call of managerCalls) expect(call.auth).toBe("Bearer minted-manager-token");

      const persisted = await readFile(path.join(repo.refsDir, "state", "remote.json"), "utf8");
      expect(persisted).not.toContain("prov-secret");
    } finally {
      await paseo.close();
    }
  });

  it("fails init --provision without PASEO_PROVISIONING_TOKEN before any request", async () => {
    const repo = await createTempRepo();
    const paseo = await startFakePaseo(acceptCredential);
    try {
      // PASEO_TOKEN must not stand in for the provisioning credential.
      await writeEnv(repo.repoRoot, [`PASEO_ENDPOINT="${paseo.endpoint}"`, 'PASEO_TOKEN="manager-token"']);
      const result = await runCli(["remote", "init", "--provision", "--repo", repo.repoRoot, "--output", "json"]);
      expect(result.code).toBe(1);
      const parsed = JSON.parse(result.stdout) as { error: string };
      expect(parsed.error).toContain("requires PASEO_PROVISIONING_TOKEN");
      expect(parsed.error).toContain("held by the Paseo operator");
      expect(paseo.seen).toEqual([]);
    } finally {
      await paseo.close();
    }
  });

  it("joins an existing manager without PASEO_PROVISIONING_TOKEN and never sends it", async () => {
    const repo = await createTempRepo();
    const paseo = await startFakePaseo(acceptCredential);
    try {
      await writeEnv(repo.repoRoot, [
        `PASEO_ENDPOINT="${paseo.endpoint}"`,
        'PASEO_TOKEN="manager-token"',
        'PASEO_PROVISIONING_TOKEN="prov-secret"',
      ]);
      const result = await runCli([
        "remote", "init", "--manager-pod", "pod-mgr", "--manager-actor", "actor-mgr",
        "--repo", repo.repoRoot, "--output", "json",
      ]);
      expect(result.code).toBe(0);
      expect(paseo.seen.length).toBeGreaterThan(0);
      expect(paseo.seen.some((req) => /^\/pods(\/[^/]+\/actors)?$/.test(req.path))).toBe(false);
      for (const req of paseo.seen) expect(req.auth).toBe("Bearer manager-token");
    } finally {
      await paseo.close();
    }
  });

  it("maps a 401 on actor creation to the provisioning hint, not the PASEO_TOKEN hint", async () => {
    const repo = await createTempRepo();
    const paseo = await startFakePaseo(acceptCredential);
    try {
      await writeEnv(repo.repoRoot, [`PASEO_ENDPOINT="${paseo.endpoint}"`, 'PASEO_PROVISIONING_TOKEN="wrong-secret"']);
      const result = await runCli(["remote", "init", "--provision", "--repo", repo.repoRoot, "--output", "json"]);
      expect(result.code).toBe(1);
      const parsed = JSON.parse(result.stdout) as { error: string };
      expect(parsed.error).toContain("Paseo rejected the provisioning credential");
      expect(parsed.error).toContain("PASEO_PROVISIONING_TOKEN");
      expect(parsed.error).not.toContain("Check that PASEO_TOKEN");
    } finally {
      await paseo.close();
    }
  });

  it.each([
    ["a 401", { status: 401, body: JSON.stringify({ error: "unauthorized" }) }, "Paseo rejected the provisioning credential"],
    ["a 503 provisioning_not_configured", { status: 503, body: JSON.stringify({ ok: false, error: { code: "provisioning_not_configured" } }) }, "no provisioning credential configured"],
  ])("maps %s on pod creation to the provisioning hint and creates no actor", async (_label, reply, hint) => {
    const repo = await createTempRepo();
    const paseo = await startFakePaseo(acceptCredential, () => reply);
    try {
      await writeEnv(repo.repoRoot, [`PASEO_ENDPOINT="${paseo.endpoint}"`, 'PASEO_PROVISIONING_TOKEN="prov-secret"']);
      const result = await runCli(["remote", "init", "--provision", "--repo", repo.repoRoot, "--output", "json"]);
      expect(result.code).toBe(1);
      const parsed = JSON.parse(result.stdout) as { error: string };
      expect(parsed.error).toContain(hint);
      expect(parsed.error).not.toContain("Check that PASEO_TOKEN");
      expect(paseo.seen).toEqual([{ method: "POST", path: "/pods", auth: "Bearer prov-secret" }]);
    } finally {
      await paseo.close();
    }
  });

  it("maps a 503 provisioning_not_configured on actor creation to the operator hint", async () => {
    const repo = await createTempRepo();
    const paseo = await startFakePaseo(() => ({
      status: 503,
      body: JSON.stringify({ ok: false, error: { code: "provisioning_not_configured", message: "not configured" } }),
    }));
    try {
      await writeEnv(repo.repoRoot, [`PASEO_ENDPOINT="${paseo.endpoint}"`, 'PASEO_PROVISIONING_TOKEN="prov-secret"']);
      const result = await runCli(["remote", "init", "--provision", "--repo", repo.repoRoot, "--output", "json"]);
      expect(result.code).toBe(1);
      const parsed = JSON.parse(result.stdout) as { error: string };
      expect(parsed.error).toContain("no provisioning credential configured");
      expect(parsed.error).toContain("Worker secret");
    } finally {
      await paseo.close();
    }
  });

  it("tolerates a non-JSON 503 on actor creation", async () => {
    const repo = await createTempRepo();
    const paseo = await startFakePaseo(() => ({ status: 503, body: "Service Unavailable" }));
    try {
      await writeEnv(repo.repoRoot, [`PASEO_ENDPOINT="${paseo.endpoint}"`, 'PASEO_PROVISIONING_TOKEN="prov-secret"']);
      const result = await runCli(["remote", "init", "--provision", "--repo", repo.repoRoot, "--output", "json"]);
      expect(result.code).toBe(1);
      const parsed = JSON.parse(result.stdout) as { error: string };
      expect(parsed.error).toContain("503");
      expect(parsed.error).not.toContain("no provisioning credential configured");
    } finally {
      await paseo.close();
    }
  });
});

describe("remote application descriptor", () => {
  type SeenRequest = { method: string; path: string; auth: string | null; body: unknown };
  // Hide global/system git config so `git config user.email` resolves only what a test sets.
  const NO_GIT_IDENTITY: NodeJS.ProcessEnv = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };

  async function startFakePaseo(): Promise<{ endpoint: string; seen: SeenRequest[]; close: () => Promise<void> }> {
    const seen: SeenRequest[] = [];
    let stored: Record<string, unknown> = { id: "app-123", name: null, description: null, owner: null };
    const server = createServer((req, res) => {
      const pathname = new URL(req.url ?? "/", "http://fake").pathname;
      let raw = "";
      req.on("data", (chunk: Buffer) => (raw += chunk.toString()));
      req.on("end", () => {
        const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : undefined;
        seen.push({ method: req.method ?? "GET", path: pathname, auth: req.headers.authorization ?? null, body });
        const send = (status: number, payload: unknown) => {
          res.writeHead(status, { "Content-Type": "application/json" });
          res.end(JSON.stringify(payload));
        };
        if (req.method === "POST" && pathname === "/pods") return send(200, { podName: "pod-new" });
        if (req.method === "POST" && /^\/pods\/[^/]+\/actors$/.test(pathname)) {
          const config = (body?.config ?? {}) as { application?: Record<string, unknown> };
          stored = { id: "app-123", name: null, description: null, owner: null, ...config.application };
          return send(200, { actorId: "actor-new", managerAuthToken: "minted-manager-token", application: stored });
        }
        if (/\/application$/.test(pathname)) {
          if (req.method === "PUT") stored = { ...stored, ...body };
          return send(200, { application: stored });
        }
        if (req.method === "POST" && /\/workspaces$/.test(pathname)) {
          return send(200, { workspace: { workspace_id: "ws", backend: { pod_name: "pod-ws", actor_id: "actor-ws" } } });
        }
        if (req.method === "POST" && /\/workspaces\/[^/]+\/projects\/[^/]+$/.test(pathname)) {
          return send(200, { ok: true });
        }
        return send(404, "not found");
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    return {
      endpoint: `http://127.0.0.1:${String(port)}`,
      seen,
      close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    };
  }

  async function setupRepo(paseoEndpoint: string, extraEnvLines: string[] = []) {
    const repo = await createTempRepo();
    await writeFile(
      path.join(repo.repoRoot, ".env"),
      [`PASEO_ENDPOINT="${paseoEndpoint}"`, 'PASEO_PROVISIONING_TOKEN="prov-secret"', ...extraEnvLines].join("\n") + "\n",
      "utf8",
    );
    const manifest = JSON.parse(await readFile(repo.manifestPath, "utf8")) as { workspace_ids: string[] };
    return { ...repo, ws: manifest.workspace_ids[0] };
  }

  function actorCreation(seen: SeenRequest[]) {
    return seen.find((req) => req.method === "POST" && /^\/pods\/[^/]+\/actors$/.test(req.path));
  }

  it("sends default name/description and git email owner inside config, and records the application id", async () => {
    const paseo = await startFakePaseo();
    try {
      const repo = await setupRepo(paseo.endpoint);
      await execFileAsync("git", ["init", "-q"], { cwd: repo.repoRoot });
      await execFileAsync("git", ["config", "user.email", "dev@example.com"], { cwd: repo.repoRoot });
      const result = await runCli(
        ["remote", "init", "--provision", "--repo", repo.repoRoot, "--output", "json"],
        process.cwd(),
        NO_GIT_IDENTITY,
      );
      expect(result.code).toBe(0);
      const body = actorCreation(paseo.seen)?.body as Record<string, unknown>;
      expect(body).not.toHaveProperty("application");
      expect((body.config as Record<string, unknown>).application).toEqual({
        name: repo.ws,
        description: `Reffy workspace backend for ${repo.ws}`,
        owner: "dev@example.com",
      });
      const parsed = JSON.parse(result.stdout) as { application: { id: string }; application_id: string };
      expect(parsed.application.id).toBe("app-123");
      expect(parsed.application_id).toBe("app-123");
      const persisted = JSON.parse(await readFile(path.join(repo.refsDir, "state", "remote.json"), "utf8")) as {
        application_id?: string;
      };
      expect(persisted.application_id).toBe("app-123");
    } finally {
      await paseo.close();
    }
  });

  it("uses --label for the description and PASEO_APPLICATION_OWNER, with --owner taking precedence", async () => {
    const paseo = await startFakePaseo();
    try {
      const repo = await setupRepo(paseo.endpoint, ['PASEO_APPLICATION_OWNER="env-owner"']);
      let result = await runCli([
        "remote", "init", "--provision", "--label", "Team A space",
        "--repo", repo.repoRoot, "--output", "json",
      ]);
      expect(result.code).toBe(0);
      expect((actorCreation(paseo.seen)?.body as { config: { application: unknown } }).config.application).toEqual({
        name: repo.ws,
        description: "Team A space",
        owner: "env-owner",
      });

      const repo2 = await setupRepo(paseo.endpoint, ['PASEO_APPLICATION_OWNER="env-owner"']);
      paseo.seen.length = 0;
      result = await runCli([
        "remote", "init", "--provision", "--owner", "flag-owner", "--name", "Custom",
        "--repo", repo2.repoRoot, "--output", "json",
      ]);
      expect(result.code).toBe(0);
      expect((actorCreation(paseo.seen)?.body as { config: { application: unknown } }).config.application).toEqual({
        name: "Custom",
        description: `Reffy workspace backend for ${repo2.ws}`,
        owner: "flag-owner",
      });
    } finally {
      await paseo.close();
    }
  });

  it("omits owner when no source yields one", async () => {
    const paseo = await startFakePaseo();
    try {
      const repo = await setupRepo(paseo.endpoint);
      const result = await runCli(
        ["remote", "init", "--provision", "--repo", repo.repoRoot, "--output", "json"],
        process.cwd(),
        NO_GIT_IDENTITY,
      );
      expect(result.code).toBe(0);
      expect((actorCreation(paseo.seen)?.body as { config: { application: unknown } }).config.application).toEqual({
        name: repo.ws,
        description: `Reffy workspace backend for ${repo.ws}`,
      });
    } finally {
      await paseo.close();
    }
  });

  it("rejects an invalid descriptor before any request", async () => {
    const paseo = await startFakePaseo();
    try {
      const repo = await setupRepo(paseo.endpoint);
      const result = await runCli([
        "remote", "init", "--provision", "--owner", "x".repeat(257),
        "--repo", repo.repoRoot, "--output", "json",
      ]);
      expect(result.code).toBe(1);
      expect((JSON.parse(result.stdout) as { error: string }).error).toContain("Application owner");
      expect(paseo.seen).toEqual([]);
    } finally {
      await paseo.close();
    }
  });

  it("sends no descriptor when joining an existing manager", async () => {
    const paseo = await startFakePaseo();
    try {
      const repo = await setupRepo(paseo.endpoint, ['PASEO_TOKEN="manager-token"']);
      const result = await runCli([
        "remote", "init", "--manager-pod", "pod-mgr", "--manager-actor", "actor-mgr",
        "--repo", repo.repoRoot, "--output", "json",
      ]);
      expect(result.code).toBe(0);
      expect(actorCreation(paseo.seen)).toBeUndefined();
      expect((JSON.parse(result.stdout) as { application_sent: unknown }).application_sent).toBeNull();
    } finally {
      await paseo.close();
    }
  });

  it("application get and set use the manager token and record the id", async () => {
    const paseo = await startFakePaseo();
    try {
      const repo = await setupRepo(paseo.endpoint, ['PASEO_TOKEN="manager-token"']);
      await runCli([
        "remote", "init", "--manager-pod", "pod-mgr", "--manager-actor", "actor-mgr", "--repo", repo.repoRoot, "--output", "json",
      ]);
      paseo.seen.length = 0;

      const set = await runCli([
        "remote", "application", "set", "--name", "servco-fde", "--owner", "ops@example.com",
        "--repo", repo.repoRoot, "--output", "json",
      ]);
      expect(set.code).toBe(0);
      expect(paseo.seen).toEqual([
        {
          method: "PUT",
          path: "/pods/pod-mgr/actors/actor-mgr/application",
          auth: "Bearer manager-token",
          body: { name: "servco-fde", owner: "ops@example.com" },
        },
      ]);
      expect((JSON.parse(set.stdout) as { application: unknown }).application).toEqual({
        id: "app-123",
        name: "servco-fde",
        description: null,
        owner: "ops@example.com",
      });

      const get = await runCli(["remote", "application", "get", "--repo", repo.repoRoot]);
      expect(get.code).toBe(0);
      expect(get.stdout).toContain("Application id: app-123");
      expect(get.stdout).toContain("Name: servco-fde");
      const persisted = JSON.parse(await readFile(path.join(repo.refsDir, "state", "remote.json"), "utf8")) as {
        application_id?: string;
      };
      expect(persisted.application_id).toBe("app-123");
    } finally {
      await paseo.close();
    }
  });

  it("application set without fields fails before any request", async () => {
    const paseo = await startFakePaseo();
    try {
      const repo = await setupRepo(paseo.endpoint, ['PASEO_TOKEN="manager-token"']);
      const result = await runCli(["remote", "application", "set", "--repo", repo.repoRoot, "--output", "json"]);
      expect(result.code).toBe(1);
      expect((JSON.parse(result.stdout) as { error: string }).error).toContain("--name, --description, --owner");
      expect(paseo.seen).toEqual([]);
    } finally {
      await paseo.close();
    }
  });
});

describe("remote push safety", () => {
  type SeenRequest = { method: string; path: string; body: Record<string, unknown> | undefined };
  const MANAGER = "/pods/pod-mgr/actors/actor-mgr";
  const BACKEND = "/pods/pod-ws/actors/actor-ws/workspace";

  /**
   * Stateful fake: imports add or overwrite remote documents and deletes remove them.
   * `deleteStatus` maps a remote path to the status its DELETE returns instead of 204.
   */
  async function startFakeBackend(
    remotePaths: string[],
    remoteContent = new Map<string, string>(),
    deleteStatus = new Map<string, number>(),
    changesReply: (query: URLSearchParams) => { status: number; body: unknown } = () => ({ status: 404, body: "Not Found" }),
  ): Promise<{ endpoint: string; seen: SeenRequest[]; close: () => Promise<void> }> {
    const seen: SeenRequest[] = [];
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://fake");
      let raw = "";
      req.on("data", (chunk: Buffer) => (raw += chunk.toString()));
      req.on("end", () => {
        const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : undefined;
        seen.push({ method: req.method ?? "GET", path: url.pathname + url.search, body });
        const send = (status: number, payload: unknown) => {
          res.writeHead(status, { "Content-Type": "application/json" });
          res.end(JSON.stringify(payload));
        };
        if (req.method === "GET" && url.pathname === `${BACKEND}/changes`) {
          const reply = changesReply(url.searchParams);
          return send(reply.status, reply.body);
        }
        if (req.method === "GET" && /\/projects\/[^/]+\/documents$/.test(url.pathname)) {
          return send(200, { documents: remotePaths.map((p) => ({ path: p, content: remoteContent.get(p) ?? `remote ${p}` })) });
        }
        if (req.method === "POST" && /\/projects\/[^/]+\/import$/.test(url.pathname)) {
          const documents = (body?.documents ?? []) as Array<{ path: string; content: string }>;
          let created = 0;
          for (const document of documents) {
            if (!remotePaths.includes(document.path)) {
              remotePaths.push(document.path);
              created += 1;
            }
            remoteContent.set(document.path, document.content);
          }
          return send(200, { imported: documents.length, created, updated: documents.length - created, deleted: 0 });
        }
        if (req.method === "DELETE" && /\/projects\/[^/]+\/documents$/.test(url.pathname)) {
          const target = url.searchParams.get("path") ?? "";
          const status = deleteStatus.get(target);
          if (status !== undefined) return send(status, { error: status === 409 ? "lock_required" : "failed" });
          const index = remotePaths.indexOf(target);
          if (index === -1) return send(404, { error: "not found" });
          remotePaths.splice(index, 1);
          remoteContent.delete(target);
          res.writeHead(204);
          return res.end();
        }
        if (req.method === "POST" && url.pathname.startsWith(`${MANAGER}/workspaces/`)) return send(200, { ok: true });
        if (req.method === "GET" && url.pathname === `${MANAGER}/workspaces/ws-test`) {
          return send(200, { workspace: { workspace_id: "ws-test", backend: { pod_name: "pod-ws", actor_id: "actor-ws" } } });
        }
        if (req.method === "GET" && url.pathname === BACKEND) {
          return send(200, {
            source: { actor_type: "reffyRemoteBackend", version: "v2" },
            workspace: { workspace_id: "ws-test" },
            stats: { document_count: remotePaths.length },
          });
        }
        return send(404, { error: "not found" });
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    return {
      endpoint: `http://127.0.0.1:${String(port)}`,
      seen,
      close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    };
  }

  /** Temp repo linked to workspace "ws-test" with `artifactCount` local artifact files. */
  async function setupLinkedRepo(endpoint: string, artifactCount: number) {
    const repo = await createTempRepo();
    const manifest = JSON.parse(await readFile(repo.manifestPath, "utf8")) as Record<string, unknown>;
    manifest.workspace_ids = ["ws-test"];
    await writeFile(repo.manifestPath, JSON.stringify(manifest, null, 2), "utf8");
    for (let i = 0; i < artifactCount; i += 1) {
      await writeFile(path.join(repo.artifactsDir, `local-${String(i)}.md`), `local ${String(i)}`, "utf8");
    }
    await writeFile(
      path.join(repo.repoRoot, ".env"),
      [`PASEO_ENDPOINT="${endpoint}"`, 'PASEO_TOKEN="test-token"'].join("\n"),
      "utf8",
    );
    await overwriteFile(
      path.join(repo.refsDir, "state", "remote.json"),
      JSON.stringify({
        version: 4,
        provider: "paseo",
        manager: { pod_name: "pod-mgr", actor_id: "actor-mgr" },
        targets: { "ws-test": { workspace_backend: { pod_name: "pod-ws", actor_id: "actor-ws" } } },
      }),
    );
    const localPaths = Array.from({ length: artifactCount }, (_, i) => `.reffy/artifacts/local-${String(i)}.md`);
    return { ...repo, localPaths };
  }

  const mutating = (seen: SeenRequest[]) => seen.filter((req) => req.method !== "GET");
  const importRequest = (seen: SeenRequest[]) => seen.find((req) => req.path.endsWith("/import"));
  const importedPaths = (seen: SeenRequest[]) =>
    ((importRequest(seen)?.body?.documents ?? []) as Array<{ path: string }>).map((d) => d.path);
  const deletedRequests = (seen: SeenRequest[]) =>
    seen.filter((req) => req.method === "DELETE").map((req) => new URL(req.path, "http://fake").searchParams.get("path"));

  it("keeps remote-only documents by default and lists them", async () => {
    const remote = ["/placeholder"];
    const paseo = await startFakeBackend(remote);
    try {
      const repo = await setupLinkedRepo(paseo.endpoint, 3);
      remote.splice(0, 1, ...repo.localPaths, ".reffy/artifacts/other-branch-plan.md");
      const result = await runCli(["remote", "push", "--repo", repo.repoRoot, "--output", "text"]);
      expect(result.code).toBe(0);
      expect(importRequest(paseo.seen)?.body?.replace_missing).toBe(false);
      expect(result.stdout).toContain("Mode: keep_missing");
      expect(result.stdout).toContain("Kept on remote, not in this checkout:");
      expect(result.stdout).toContain("- .reffy/artifacts/other-branch-plan.md");
      expect(result.stdout).toContain("Pass --prune to delete these");
      expect(result.stdout).toContain("Deleted: 0");
    } finally {
      await paseo.close();
    }
  });

  it("dry run reports the plan without any mutating request or local state update", async () => {
    const remote: string[] = [];
    const paseo = await startFakeBackend(remote);
    try {
      const repo = await setupLinkedRepo(paseo.endpoint, 2);
      remote.push(repo.localPaths[0], ".reffy/artifacts/gone.md");
      const configPath = path.join(repo.refsDir, "state", "remote.json");
      const config = JSON.parse(await readFile(configPath, "utf8")) as { targets: Record<string, unknown> };
      config.targets = {};
      const configBefore = JSON.stringify(config);
      await writeFile(configPath, configBefore);
      const result = await runCli(["remote", "push", "--dry-run", "--prune", "--repo", repo.repoRoot, "--output", "json"]);
      expect(result.code).toBe(0);
      const parsed = JSON.parse(result.stdout) as {
        dry_run: boolean;
        mode: string;
        mass_deletion_guard: string;
        plan: { added: string[]; updated: string[]; deleted: string[] };
      };
      expect(parsed.dry_run).toBe(true);
      expect(parsed.mode).toBe("prune");
      expect(parsed.mass_deletion_guard).toBe("refused");
      expect(parsed.plan.added).toContain(repo.localPaths[1]);
      expect(parsed.plan.updated).toEqual([repo.localPaths[0]]);
      expect(parsed.plan.deleted).toEqual([".reffy/artifacts/gone.md"]);
      expect(mutating(paseo.seen)).toEqual([]);
      expect(await readFile(configPath, "utf8")).toBe(configBefore);
    } finally {
      await paseo.close();
    }
  });

  it.each([false, true])("prunes seven verified archive moves out of 59 documents (archive already published: %s)", async (published) => {
    const remote: string[] = [];
    const remoteContent = new Map<string, string>();
    const paseo = await startFakeBackend(remote, remoteContent);
    try {
      const repo = await setupLinkedRepo(paseo.endpoint, published ? 45 : 52);
      const changes = ".reffy/reffyspec/changes";
      const files = ["design.md", "proposal.md", "specs/a/spec.md", "specs/b/spec.md", "specs/c/spec.md", "specs/d/spec.md", "tasks.md"];
      const activePaths = files.map((file) => `${changes}/add-monad-thread/${file}`);
      const archivedPaths = files.map((file) => `${changes}/archive/2026-11-25-add-monad-thread/${file}`);
      for (const [index, archivePath] of archivedPaths.entries()) {
        const content = `remote ${activePaths[index]}`;
        await overwriteFile(path.join(repo.repoRoot, archivePath), content);
        remoteContent.set(archivePath, content);
      }
      remote.push(...repo.localPaths, ...activePaths);
      if (published) remote.push(...archivedPaths);

      const args = ["remote", "push", "--prune", "--repo", repo.repoRoot];
      const preview = await runCli([...args, "--dry-run", "--output", "text"]);
      expect(preview.code).toBe(0);
      expect(preview.stdout).toContain(`Would delete:\n${activePaths.map((p) => `- ${p}`).join("\n")}`);
      expect(preview.stdout).toContain("Verified archive moves:");
      expect(preview.stdout).toContain("Deletions counted by the guard: 0 of 59 remote project documents");
      expect(preview.stdout).toContain("Mass-deletion guard: pass");
      expect(mutating(paseo.seen)).toEqual([]);

      const result = await runCli([...args, "--output", "json"]);
      expect(result.code).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({
        mass_deletion_guard: "pass",
        deleted: 7,
        plan: { deleted: activePaths, verified_archive_moves: activePaths, guard_deletion_count: 0 },
      });
      expect(importRequest(paseo.seen)?.body?.replace_missing).toBe(false);
      for (const archivePath of archivedPaths) {
        expect(importedPaths(paseo.seen).includes(archivePath)).toBe(!published);
      }
      expect(deletedRequests(paseo.seen)).toEqual(activePaths);
      expect(remote).toEqual(expect.arrayContaining(archivedPaths));
    } finally {
      await paseo.close();
    }
  });

  it("refuses a pruning push above the mass-deletion threshold before any mutation", async () => {
    const remote: string[] = [];
    const paseo = await startFakeBackend(remote);
    try {
      const repo = await setupLinkedRepo(paseo.endpoint, 1);
      remote.push(...repo.localPaths, ".reffy/artifacts/a.md", ".reffy/artifacts/b.md");
      const result = await runCli(["remote", "push", "--prune", "--repo", repo.repoRoot, "--output", "json"]);
      expect(result.code).toBe(1);
      const parsed = JSON.parse(result.stdout) as { error: string; plan: unknown };
      expect(parsed.error).toContain("mass-deletion guard");
      expect(parsed.error).toContain("- .reffy/artifacts/a.md");
      expect(parsed.error).toContain("--prune --force");
      expect(parsed.plan).toMatchObject({
        deleted: [".reffy/artifacts/a.md", ".reffy/artifacts/b.md"],
        verified_archive_moves: [],
        guard_deletion_count: 2,
      });
      expect(mutating(paseo.seen)).toEqual([]);
    } finally {
      await paseo.close();
    }
  });

  it("prunes when forced past the guard and reports deleted paths", async () => {
    const remote: string[] = [];
    const paseo = await startFakeBackend(remote);
    try {
      const repo = await setupLinkedRepo(paseo.endpoint, 1);
      remote.push(...repo.localPaths, ".reffy/artifacts/a.md");
      const result = await runCli(["remote", "push", "--prune", "--force", "--repo", repo.repoRoot, "--output", "text"]);
      expect(result.code).toBe(0);
      expect(importRequest(paseo.seen)?.body?.replace_missing).toBe(false);
      expect(deletedRequests(paseo.seen)).toEqual([".reffy/artifacts/a.md"]);
      expect(result.stdout).toContain("overridden with --force");
      expect(result.stdout).toContain("Deleted:\n- .reffy/artifacts/a.md");
    } finally {
      await paseo.close();
    }
  });

  it("prunes without --force when deletions stay under the threshold", async () => {
    const remote: string[] = [];
    const paseo = await startFakeBackend(remote);
    try {
      const repo = await setupLinkedRepo(paseo.endpoint, 25);
      remote.push(...repo.localPaths, ".reffy/artifacts/stale.md");
      const result = await runCli(["remote", "push", "--prune", "--repo", repo.repoRoot, "--output", "json"]);
      expect(result.code).toBe(0);
      const parsed = JSON.parse(result.stdout) as { mass_deletion_guard: string; deleted: number; plan: { deleted: string[] } };
      expect(parsed.mass_deletion_guard).toBe("pass");
      expect(parsed.deleted).toBe(1);
      expect(parsed.plan.deleted).toEqual([".reffy/artifacts/stale.md"]);
    } finally {
      await paseo.close();
    }
  });

  it("sends only added and updated documents and reports the unchanged count", async () => {
    const remote: string[] = [];
    const remoteContent = new Map<string, string>();
    const paseo = await startFakeBackend(remote, remoteContent);
    try {
      const repo = await setupLinkedRepo(paseo.endpoint, 3);
      remote.push(repo.localPaths[0], repo.localPaths[1]);
      remoteContent.set(repo.localPaths[0], "local 0");
      const result = await runCli(["remote", "push", "--repo", repo.repoRoot, "--output", "json"]);
      expect(result.code).toBe(0);
      const parsed = JSON.parse(result.stdout) as { unchanged: number; imported: number; up_to_date: boolean };
      const sent = importedPaths(paseo.seen);
      expect(sent).not.toContain(repo.localPaths[0]);
      expect(sent).toEqual(expect.arrayContaining([repo.localPaths[1], repo.localPaths[2]]));
      expect(parsed.unchanged).toBe(1);
      expect(parsed.imported).toBe(sent.length);
      expect(parsed.up_to_date).toBe(false);
    } finally {
      await paseo.close();
    }
  });

  it("makes no mutating request and keeps last_imported_at when the remote already matches", async () => {
    const paseo = await startFakeBackend([]);
    try {
      const repo = await setupLinkedRepo(paseo.endpoint, 2);
      const first = await runCli(["remote", "push", "--repo", repo.repoRoot, "--output", "json"]);
      expect(first.code).toBe(0);
      const configPath = path.join(repo.refsDir, "state", "remote.json");
      const configAfterFirst = await readFile(configPath, "utf8");
      paseo.seen.length = 0;

      const second = await runCli(["remote", "push", "--prune", "--repo", repo.repoRoot, "--output", "text"]);
      expect(second.code).toBe(0);
      expect(second.stdout).toContain("remote already matches the local tree");
      expect(second.stdout).toContain("Project registration: skipped");
      expect(mutating(paseo.seen)).toEqual([]);
      expect(await readFile(configPath, "utf8")).toBe(configAfterFirst);
    } finally {
      await paseo.close();
    }
  });

  it("reports deleted and remaining paths when a prune delete fails, and a rerun finishes without resending", async () => {
    const remote: string[] = [];
    const deleteStatus = new Map<string, number>([[".reffy/artifacts/b.md", 500]]);
    const paseo = await startFakeBackend(remote, new Map(), deleteStatus);
    try {
      const repo = await setupLinkedRepo(paseo.endpoint, 1);
      remote.push(...repo.localPaths, ".reffy/artifacts/a.md", ".reffy/artifacts/b.md", ".reffy/artifacts/c.md");
      const configPath = path.join(repo.refsDir, "state", "remote.json");
      const configBefore = await readFile(configPath, "utf8");
      const args = ["remote", "push", "--prune", "--force", "--repo", repo.repoRoot, "--output", "json"];

      const failed = await runCli(args);
      expect(failed.code).toBe(1);
      const error = (JSON.parse(failed.stdout) as { error: string }).error;
      expect(error).toContain("failed to delete .reffy/artifacts/b.md");
      expect(error).toContain("Deleted:\n- .reffy/artifacts/a.md");
      expect(error).toContain("Still on the remote:\n- .reffy/artifacts/b.md\n- .reffy/artifacts/c.md");
      expect(await readFile(configPath, "utf8")).toBe(configBefore);

      deleteStatus.clear();
      paseo.seen.length = 0;
      const rerun = await runCli(args);
      expect(rerun.code).toBe(0);
      expect(importRequest(paseo.seen)).toBeUndefined();
      expect(deletedRequests(paseo.seen)).toEqual([".reffy/artifacts/b.md", ".reffy/artifacts/c.md"]);
      expect((JSON.parse(rerun.stdout) as { deleted: number }).deleted).toBe(2);
    } finally {
      await paseo.close();
    }
  });

  it("fails a prune on a locked remote-only path and counts an already-gone path as deleted", async () => {
    const remote: string[] = [];
    const deleteStatus = new Map<string, number>([
      [".reffy/artifacts/gone.md", 404],
      [".reffy/artifacts/locked.md", 409],
    ]);
    const paseo = await startFakeBackend(remote, new Map(), deleteStatus);
    try {
      const repo = await setupLinkedRepo(paseo.endpoint, 1);
      remote.push(...repo.localPaths, ".reffy/artifacts/gone.md", ".reffy/artifacts/locked.md");
      const result = await runCli(["remote", "push", "--prune", "--force", "--repo", repo.repoRoot, "--output", "json"]);
      expect(result.code).toBe(1);
      const error = (JSON.parse(result.stdout) as { error: string }).error;
      expect(error).toContain("Deleted:\n- .reffy/artifacts/gone.md");
      expect(error).toContain("lock_required");
      expect(error).toContain("Still on the remote:\n- .reffy/artifacts/locked.md");
    } finally {
      await paseo.close();
    }
  });

  describe("remote changes", () => {
    const digest = `sha256:${"b".repeat(64)}`;
    const entry = (seq: number, projectId: string | null = "nuveris") => ({
      seq,
      scope: projectId === null ? "workspace" : "source",
      project_id: projectId,
      path: `.reffy/artifacts/reconstitution-msg-${String(seq)}.md`,
      change: "upsert",
      digest,
      content_type: "text/markdown",
      changed_at: 1_765_000_000_000,
    });
    const feedPage = (changes: unknown[], latest: number, hasMore: boolean, next: number) => ({
      status: 200, body: { changes, latest_seq: latest, has_more: hasMore, next_since: next },
    });
    const changeQueries = (seen: SeenRequest[]) =>
      seen.filter((req) => req.path.startsWith(`${BACKEND}/changes`)).map((req) => new URL(req.path, "http://fake").searchParams);

    it("reads entries after a cursor across the whole workspace and writes nothing", async () => {
      const paseo = await startFakeBackend([], new Map(), new Map(), () =>
        feedPage([entry(42), entry(43, null), entry(44), entry(45, "rastro")], 45, false, 45));
      try {
        const repo = await setupLinkedRepo(paseo.endpoint, 1);
        const configPath = path.join(repo.refsDir, "state", "remote.json");
        const configBefore = await readFile(configPath, "utf8");
        const result = await runCli(["remote", "changes", "--since", "41", "--repo", repo.repoRoot, "--output", "text"]);
        expect(result.code).toBe(0);
        const lines = result.stdout.trim().split("\n");
        expect(lines[0]).toBe(`42  upsert  nuveris  .reffy/artifacts/reconstitution-msg-42.md  ${digest.slice(0, 19)}`);
        expect(lines[1]).toContain("43  upsert  (workspace)  ");
        expect(lines[3]).toContain("  rastro  ");
        expect(lines[4]).toBe("Next cursor: 45");
        const [query] = changeQueries(paseo.seen);
        expect(query.get("since")).toBe("41");
        expect(query.has("project_id")).toBe(false);
        expect(mutating(paseo.seen)).toEqual([]);
        expect(await readFile(configPath, "utf8")).toBe(configBefore);
      } finally {
        await paseo.close();
      }
    });

    it("prints the current cursor when no --since is given", async () => {
      const paseo = await startFakeBackend([], new Map(), new Map(), () => feedPage([], 45, false, 45));
      try {
        const repo = await setupLinkedRepo(paseo.endpoint, 1);
        const result = await runCli(["remote", "changes", "--repo", repo.repoRoot, "--output", "text"]);
        expect(result.code).toBe(0);
        expect(result.stdout).toContain("Current cursor: 45");
        expect(result.stdout).toContain("reffy remote changes --since 45");
        expect(changeQueries(paseo.seen)[0].has("since")).toBe(false);
      } finally {
        await paseo.close();
      }
    });

    it("sends project and prefix filters and advances past an empty filtered page", async () => {
      const paseo = await startFakeBackend([], new Map(), new Map(), () => feedPage([], 47, false, 47));
      try {
        const repo = await setupLinkedRepo(paseo.endpoint, 1);
        const result = await runCli([
          "remote", "changes", "--since", "41", "--project-id", "nuveris", "--prefix", ".reffy/artifacts/reconstitution-",
          "--limit", "100", "--repo", repo.repoRoot, "--output", "text",
        ]);
        expect(result.code).toBe(0);
        expect(result.stdout).toContain("No changes after cursor 41.");
        expect(result.stdout).toContain("Next cursor: 47");
        const [query] = changeQueries(paseo.seen);
        expect(query.get("project_id")).toBe("nuveris");
        expect(query.get("prefix")).toBe(".reffy/artifacts/reconstitution-");
        expect(query.get("limit")).toBe("100");
      } finally {
        await paseo.close();
      }
    });

    it("reports more pages and returns a machine-readable payload", async () => {
      const paseo = await startFakeBackend([], new Map(), new Map(), () => feedPage([entry(1), entry(2)], 9, true, 2));
      try {
        const repo = await setupLinkedRepo(paseo.endpoint, 1);
        const text = await runCli(["remote", "changes", "--since", "0", "--limit", "2", "--repo", repo.repoRoot, "--output", "text"]);
        expect(text.stdout).toContain("More changes available. Next cursor: 2");
        const json = await runCli(["remote", "changes", "--since", "0", "--limit", "2", "--repo", repo.repoRoot, "--output", "json"]);
        expect(json.code).toBe(0);
        expect(JSON.parse(json.stdout)).toMatchObject({
          status: "ok",
          subcommand: "changes",
          workspace_id: "ws-test",
          filters: { since: 0, limit: 2, project_id: null, prefix: null },
          changes: [{ seq: 1 }, { seq: 2 }],
          latest_seq: 9,
          has_more: true,
          next_since: 2,
        });
      } finally {
        await paseo.close();
      }
    });

    it.each([
      [["--since", "-1"], "--since must be a non-negative integer"],
      [["--since", "abc"], "--since must be a non-negative integer"],
      [["--limit", "0"], "--limit must be an integer from 1 to 1000"],
      [["--limit", "1001"], "--limit must be an integer from 1 to 1000"],
    ])("rejects %j before any request", async (flags, message) => {
      const paseo = await startFakeBackend([]);
      try {
        const repo = await setupLinkedRepo(paseo.endpoint, 1);
        const result = await runCli(["remote", "changes", ...flags, "--repo", repo.repoRoot, "--output", "json"]);
        expect(result.code).toBe(1);
        expect((JSON.parse(result.stdout) as { error: string }).error).toContain(message);
        expect(paseo.seen).toEqual([]);
      } finally {
        await paseo.close();
      }
    });

    it("rejects --since and --limit on other subcommands", async () => {
      const paseo = await startFakeBackend([]);
      try {
        const repo = await setupLinkedRepo(paseo.endpoint, 1);
        const result = await runCli(["remote", "ls", "--since", "3", "--repo", repo.repoRoot, "--output", "json"]);
        expect(result.code).toBe(1);
        expect((JSON.parse(result.stdout) as { error: string }).error).toContain("only apply to `reffy remote changes`");
        expect(paseo.seen).toEqual([]);
      } finally {
        await paseo.close();
      }
    });

    it("explains a backend without the feed, a rejected query, and a response that breaks the paging rule", async () => {
      let reply: { status: number; body: unknown } = { status: 404, body: "Not Found" };
      const paseo = await startFakeBackend([], new Map(), new Map(), () => reply);
      try {
        const repo = await setupLinkedRepo(paseo.endpoint, 1);
        const run = async () => {
          const result = await runCli(["remote", "changes", "--since", "41", "--repo", repo.repoRoot, "--output", "json"]);
          expect(result.code).toBe(1);
          return (JSON.parse(result.stdout) as { error: string }).error;
        };
        expect(await run()).toContain("does not offer a change feed yet");
        reply = { status: 400, body: { error: "invalid_change_query", message: "since is greater than latest_seq" } };
        expect(await run()).toContain("rejected the change-feed query: since is greater than latest_seq");
        reply = feedPage([entry(42)], 47, false, 45);
        expect(await run()).toContain("next_since must equal latest_seq when has_more is false");
      } finally {
        await paseo.close();
      }
    });
  });

  it("rejects --force without --prune before any network request", async () => {
    const paseo = await startFakeBackend([]);
    try {
      const repo = await setupLinkedRepo(paseo.endpoint, 1);
      const result = await runCli(["remote", "push", "--force", "--repo", repo.repoRoot, "--output", "json"]);
      expect(result.code).toBe(1);
      expect((JSON.parse(result.stdout) as { error: string }).error).toContain("--force only applies to pruning pushes");
      expect(paseo.seen).toEqual([]);
    } finally {
      await paseo.close();
    }
  });

  it("rejects push-only flags on other remote subcommands", async () => {
    const paseo = await startFakeBackend([]);
    try {
      const repo = await setupLinkedRepo(paseo.endpoint, 1);
      const result = await runCli([
        "remote", "workspace", "delete", "ws-test", "--yes", "--dry-run", "--repo", repo.repoRoot, "--output", "json",
      ]);
      expect(result.code).toBe(1);
      expect((JSON.parse(result.stdout) as { error: string }).error).toContain("only applies to `reffy remote push`");
      expect(paseo.seen).toEqual([]);
    } finally {
      await paseo.close();
    }
  });
});

describe("cli campaign", () => {
  const MANAGER = "/pods/pod-mgr/actors/actor-mgr";
  const BACKEND = "/pods/pod-ws/actors/actor-ws/workspace";

  /** Temp repo with a fixed project id, linked to workspace "ws-test". */
  async function campaignRepo(projectId: string, endpoint = "http://127.0.0.1:9") {
    const repo = await createTempRepo();
    const manifest = JSON.parse(await readFile(repo.manifestPath, "utf8")) as Record<string, unknown>;
    manifest.project_id = projectId;
    manifest.workspace_ids = ["ws-test"];
    await writeFile(repo.manifestPath, JSON.stringify(manifest, null, 2), "utf8");
    await writeFile(
      path.join(repo.repoRoot, ".env"),
      [`PASEO_ENDPOINT="${endpoint}"`, 'PASEO_TOKEN="test-token"'].join("\n"),
      "utf8",
    );
    await overwriteFile(
      path.join(repo.refsDir, "state", "remote.json"),
      JSON.stringify({
        version: 4,
        provider: "paseo",
        manager: { pod_name: "pod-mgr", actor_id: "actor-mgr" },
        targets: { "ws-test": { workspace_backend: { pod_name: "pod-ws", actor_id: "actor-ws" } } },
      }),
    );
    return repo;
  }

  const readManifest = async (manifestPath: string) =>
    JSON.parse(await readFile(manifestPath, "utf8")) as { campaigns?: Array<Record<string, string>> };

  /** Fake backend that serves published documents by `<project>:<path>`. */
  async function startDocumentBackend(documents: Map<string, string>) {
    const seen: string[] = [];
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://fake");
      seen.push(`${req.method ?? "GET"} ${url.pathname}${url.search}`);
      const send = (status: number, payload: unknown) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(payload));
      };
      const documentMatch = /\/projects\/([^/]+)\/documents$/.exec(url.pathname);
      if (req.method === "GET" && documentMatch && url.pathname.startsWith(BACKEND)) {
        const key = `${decodeURIComponent(documentMatch[1] ?? "")}:${url.searchParams.get("path") ?? ""}`;
        const content = documents.get(key);
        if (content === undefined) return send(404, { error: "not_found" });
        return send(200, { document: { path: url.searchParams.get("path"), content } });
      }
      if (req.method === "GET" && url.pathname === `${MANAGER}/workspaces/ws-test`) {
        return send(200, { workspace: { workspace_id: "ws-test", backend: { pod_name: "pod-ws", actor_id: "actor-ws" } } });
      }
      if (req.method === "GET" && url.pathname === BACKEND) {
        return send(200, {
          source: { actor_type: "reffyRemoteBackend", version: "v2" },
          workspace: { workspace_id: "ws-test" },
          stats: { document_count: documents.size },
        });
      }
      if (req.method === "POST" && url.pathname.startsWith(`${MANAGER}/workspaces/`)) return send(200, { ok: true });
      return send(404, { error: "not_found" });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    return {
      endpoint: `http://127.0.0.1:${String(port)}`,
      seen,
      close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    };
  }

  function publishedDefinition(overrides: Record<string, unknown> = {}) {
    return JSON.stringify({
      version: 1,
      name: "launch",
      workspace_id: "ws-test",
      orchestrator: "hub",
      state: "active",
      created_at: "2026-12-06T00:00:00.000Z",
      goal: "Ship it",
      participants: [
        { project_id: "hub", role: "orchestrator" },
        { project_id: "api", role: "service", depends_on: ["hub"] },
      ],
      milestones: [],
      prefixes: { artifacts: "launch-" },
      poll_interval_minutes: 10,
      ...overrides,
    });
  }

  it("init writes the definition and membership without a network request, and refuses a second init", async () => {
    const repo = await campaignRepo("hub");
    const first = await runCli(["campaign", "init", "launch", "--goal", "Ship it", "--workspace-id", "ws-test", "--output", "json"], repo.repoRoot);
    expect(first.code).toBe(0);
    const definition = JSON.parse(await readFile(path.join(repo.refsDir, "campaigns", "launch.json"), "utf8")) as Record<string, unknown>;
    expect(definition).toMatchObject({ name: "launch", orchestrator: "hub", workspace_id: "ws-test", state: "active", goal: "Ship it" });
    expect((await readManifest(repo.manifestPath)).campaigns).toEqual([{ name: "launch", workspace_id: "ws-test", orchestrator: "hub" }]);

    const validate = await runCli(["validate"], repo.repoRoot);
    expect(validate.code).toBe(0);
    expect(validate.stdout).toContain("Campaigns valid: definitions=1 messages=0");

    const second = await runCli(["campaign", "init", "launch", "--goal", "Again", "--workspace-id", "ws-test"], repo.repoRoot);
    expect(second.code).not.toBe(0);
    expect(second.stderr).toMatch(/already/);
  });

  it("join records the pointer when the published definition lists this project", async () => {
    const paseo = await startDocumentBackend(new Map([["hub:.reffy/campaigns/launch.json", publishedDefinition()]]));
    try {
      const repo = await campaignRepo("api", paseo.endpoint);
      const result = await runCli(["campaign", "join", "launch", "--orchestrator", "hub", "--workspace-id", "ws-test", "--output", "json"], repo.repoRoot);
      expect(result.code).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({ status: "ok", subcommand: "join", role: "service" });
      expect((await readManifest(repo.manifestPath)).campaigns).toEqual([{ name: "launch", workspace_id: "ws-test", orchestrator: "hub" }]);
      expect(paseo.seen.every((line) => line.startsWith("GET "))).toBe(true);
      expect((await runCli(["validate"], repo.repoRoot)).code).toBe(0);
    } finally {
      await paseo.close();
    }
  });

  it.each([
    ["the definition is missing", new Map<string, string>(), /must create and publish the campaign first/],
    ["this project is not listed", new Map([["hub:.reffy/campaigns/launch.json", publishedDefinition({ participants: [{ project_id: "hub", role: "orchestrator" }] })]]), /does not list api as a participant/],
    ["another project is the orchestrator", new Map([["hub:.reffy/campaigns/launch.json", publishedDefinition({ orchestrator: "other" })]]), /names "other" as orchestrator/],
    ["the campaign is closed", new Map([["hub:.reffy/campaigns/launch.json", publishedDefinition({ state: "closed", closed_at: "2026-12-06T01:00:00.000Z" })]]), /is closed/],
  ])("join refuses when %s", async (_label, documents, pattern) => {
    const paseo = await startDocumentBackend(documents);
    try {
      const repo = await campaignRepo("api", paseo.endpoint);
      const result = await runCli(["campaign", "join", "launch", "--orchestrator", "hub", "--workspace-id", "ws-test"], repo.repoRoot);
      expect(result.code).not.toBe(0);
      expect(result.stderr).toMatch(pattern);
      expect(result.stderr).not.toMatch(/not registered/);
      expect((await readManifest(repo.manifestPath)).campaigns).toBeUndefined();
    } finally {
      await paseo.close();
    }
  });

  it("message new numbers messages per sender and checks the kind's references", async () => {
    const repo = await campaignRepo("hub");
    expect((await runCli(["campaign", "init", "launch", "--goal", "Ship it", "--workspace-id", "ws-test"], repo.repoRoot)).code).toBe(0);
    await writeFile(path.join(repo.artifactsDir, "launch-msg-hub-to-api-004-earlier.md"), "---\nkind: notice\n---\n# Earlier\n", "utf8");

    const ask = await runCli(["campaign", "message", "new", "launch", "--to", "api", "--kind", "ask", "--slug", "grant-model", "--output", "json"], repo.repoRoot);
    expect(ask.code).toBe(0);
    const askFile = path.join(repo.artifactsDir, "launch-msg-hub-to-api-005-grant-model.md");
    expect(await readFile(askFile, "utf8")).toMatch(/^---\nkind: ask\n---\n/);

    const ack = await runCli([
      "campaign", "message", "new", "launch", "--to", "all", "--kind", "ack", "--slug", "feed-ack",
      "--contract-project", "api", "--contract-path", ".reffy/reffyspec/changes/x/design.md", "--contract-digest", `sha256:${"a".repeat(64)}`,
    ], repo.repoRoot);
    expect(ack.code).toBe(0);
    expect(await readFile(path.join(repo.artifactsDir, "launch-msg-hub-to-all-006-feed-ack.md"), "utf8")).toContain("contract:");

    const answer = await runCli(["campaign", "message", "new", "launch", "--to", "api", "--kind", "answer", "--slug", "no-ref"], repo.repoRoot);
    expect(answer.code).not.toBe(0);
    expect(answer.stderr).toMatch(/--replies-to/);

    const badRef = await runCli(["campaign", "message", "new", "launch", "--to", "api", "--kind", "answer", "--slug", "bad", "--replies-to", "api-3"], repo.repoRoot);
    expect(badRef.code).not.toBe(0);
    expect(badRef.stderr).toMatch(/message reference/);

    const unknown = await runCli(["campaign", "message", "new", "elsewhere", "--to", "api", "--kind", "ask", "--slug", "x"], repo.repoRoot);
    expect(unknown.code).not.toBe(0);
    expect(unknown.stderr).toMatch(/not in the manifest's campaigns/);

    const validate = await runCli(["validate"], repo.repoRoot);
    expect(validate.code).toBe(0);
    expect(validate.stdout).toContain("Campaigns valid: definitions=1 messages=3");
  });

  it("close is reserved to the orchestrator and stops new messages", async () => {
    const participant = await campaignRepo("api");
    const manifest = JSON.parse(await readFile(participant.manifestPath, "utf8")) as Record<string, unknown>;
    manifest.campaigns = [{ name: "launch", workspace_id: "ws-test", orchestrator: "hub" }];
    await writeFile(participant.manifestPath, JSON.stringify(manifest, null, 2), "utf8");
    const refused = await runCli(["campaign", "close", "launch"], participant.repoRoot);
    expect(refused.code).not.toBe(0);
    expect(refused.stderr).toMatch(/orchestrator/);

    const repo = await campaignRepo("hub");
    expect((await runCli(["campaign", "init", "launch", "--goal", "Ship it", "--workspace-id", "ws-test"], repo.repoRoot)).code).toBe(0);
    expect((await runCli(["campaign", "close", "launch"], repo.repoRoot)).code).toBe(0);
    const definition = JSON.parse(await readFile(path.join(repo.refsDir, "campaigns", "launch.json"), "utf8")) as Record<string, unknown>;
    expect(definition.state).toBe("closed");
    expect(typeof definition.closed_at).toBe("string");
    const after = await runCli(["campaign", "message", "new", "launch", "--to", "api", "--kind", "notice", "--slug", "late"], repo.repoRoot);
    expect(after.code).not.toBe(0);
    expect(after.stderr).toMatch(/closed/);
    expect((await runCli(["validate"], repo.repoRoot)).code).toBe(0);
  });

  it("plan create --campaign writes the section and plan validate checks it", async () => {
    const repo = await campaignRepo("hub");
    const refused = await runCli(["plan", "create", "--change-id", "add-thing", "--title", "Add thing", "--campaign", "launch"], repo.repoRoot);
    expect(refused.code).not.toBe(0);
    expect(refused.stderr).toMatch(/not in the manifest's campaigns/);
    await expect(access(path.join(repo.repoRoot, PLANNING_ROOT, "changes", "add-thing"))).rejects.toThrow();

    expect((await runCli(["campaign", "init", "launch", "--goal", "Ship it", "--workspace-id", "ws-test"], repo.repoRoot)).code).toBe(0);
    const created = await runCli(["plan", "create", "--change-id", "add-thing", "--title", "Add thing", "--campaign", "launch"], repo.repoRoot);
    expect(created.code).toBe(0);
    const proposalPath = path.join(repo.repoRoot, PLANNING_ROOT, "changes", "add-thing", "proposal.md");
    expect(await readFile(proposalPath, "utf8")).toContain("\n## Campaign\nlaunch\n");
    expect((await runCli(["plan", "validate", "add-thing"], repo.repoRoot)).code).toBe(0);

    const proposal = await readFile(proposalPath, "utf8");
    await writeFile(proposalPath, proposal.replace("\n## Campaign\nlaunch\n", "\n## Campaign\nlaunch\nother\n"), "utf8");
    const twoNames = await runCli(["plan", "validate", "add-thing"], repo.repoRoot);
    expect(twoNames.code).not.toBe(0);
    expect(`${twoNames.stdout}${twoNames.stderr}`).toMatch(/Campaign/);

    await writeFile(proposalPath, proposal.replace("\n## Campaign\nlaunch\n", "\n## Campaign\nelsewhere\n"), "utf8");
    const unknown = await runCli(["plan", "validate", "add-thing"], repo.repoRoot);
    expect(unknown.code).not.toBe(0);
    expect(`${unknown.stdout}${unknown.stderr}`).toMatch(/elsewhere/);
  });

  it("leaves repositories without campaigns and reconstitution-style messages unchanged", async () => {
    const repo = await campaignRepo("hub");
    await writeFile(path.join(repo.artifactsDir, "reconstitution-msg-hub-to-all-001-kickoff.md"), "# Kickoff\n\nNo frontmatter.\n", "utf8");
    expect((await runCli(["reindex"], repo.repoRoot)).code).toBe(0);
    const validate = await runCli(["validate"], repo.repoRoot);
    expect(validate.code).toBe(0);
    expect(validate.stdout).not.toContain("Campaigns");
    expect((await readManifest(repo.manifestPath)).campaigns).toBeUndefined();
  });

  it("campaign list reports roles from local and published definitions without failing on unreadable ones", async () => {
    const paseo = await startDocumentBackend(new Map([["hub:.reffy/campaigns/launch.json", publishedDefinition()]]));
    try {
      const orchestrator = await campaignRepo("hub", paseo.endpoint);
      expect((await runCli(["campaign", "init", "solo", "--goal", "Ship it", "--workspace-id", "ws-test"], orchestrator.repoRoot)).code).toBe(0);
      const own = await runCli(["campaign", "list", "--output", "json"], orchestrator.repoRoot);
      expect(own.code).toBe(0);
      expect((JSON.parse(own.stdout) as { campaigns: unknown }).campaigns).toEqual([
        { name: "solo", workspace_id: "ws-test", orchestrator: "hub", state: "active", role: "orchestrator" },
      ]);
      expect(paseo.seen).toEqual([]);

      const participant = await campaignRepo("api", paseo.endpoint);
      const manifest = JSON.parse(await readFile(participant.manifestPath, "utf8")) as Record<string, unknown>;
      manifest.campaigns = [
        { name: "launch", workspace_id: "ws-test", orchestrator: "hub" },
        { name: "ghost", workspace_id: "ws-test", orchestrator: "hub" },
      ];
      await writeFile(participant.manifestPath, JSON.stringify(manifest, null, 2), "utf8");
      const listed = await runCli(["campaign", "list"], participant.repoRoot);
      expect(listed.code).toBe(0);
      expect(listed.stdout).toContain("launch  active  role=service  orchestrator=hub  workspace=ws-test");
      expect(listed.stdout).toContain("ghost  unknown  role=unknown");
      expect(listed.stderr).toMatch(/warning: ghost: No campaign definition/);
    } finally {
      await paseo.close();
    }
  });

  it("campaign list reports a project with no campaigns", async () => {
    const repo = await campaignRepo("hub");
    const result = await runCli(["campaign", "list"], repo.repoRoot);
    expect(result.code).toBe(0);
    expect(result.stdout.trim()).toBe("This project is in no campaigns.");
  });

  /** Fake backend with a change feed over `<project>:<path>` documents. */
  async function startFeedBackend(options: { feed?: "ok" | "missing" | "failing" } = {}) {
    const seen: string[] = [];
    const documents = new Map<string, string>();
    const entries: Array<Record<string, unknown>> = [];
    let mode = options.feed ?? "ok";
    const publish = (project: string, docPath: string, content: string) => {
      documents.set(`${project}:${docPath}`, content);
      const digest = `sha256:${createHash("sha256").update(content, "utf8").digest("hex")}`;
      entries.push({ seq: entries.length + 1, scope: "source", project_id: project, path: docPath, change: "upsert", digest, content_type: "text/markdown", changed_at: 1 });
    };
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://fake");
      seen.push(`${req.method ?? "GET"} ${url.pathname}${url.search}`);
      const send = (status: number, payload: unknown) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(payload));
      };
      if (req.method === "GET" && url.pathname === `${BACKEND}/changes`) {
        if (mode === "missing") return send(404, { error: "not_found" });
        if (mode === "failing") return send(503, { error: "unavailable" });
        const latest = entries.length;
        const sinceParam = url.searchParams.get("since");
        if (sinceParam === null) return send(200, { changes: [], latest_seq: latest, has_more: false, next_since: latest });
        const prefix = url.searchParams.get("prefix");
        const project = url.searchParams.get("project_id");
        const changes = entries.filter((entry) => (entry.seq as number) > Number(sinceParam)
          && (prefix === null || (entry.path as string).startsWith(prefix))
          && (project === null || entry.project_id === project));
        return send(200, { changes, latest_seq: latest, has_more: false, next_since: latest });
      }
      const documentMatch = /\/projects\/([^/]+)\/documents$/.exec(url.pathname);
      if (req.method === "GET" && documentMatch && url.pathname.startsWith(BACKEND)) {
        const content = documents.get(`${decodeURIComponent(documentMatch[1] ?? "")}:${url.searchParams.get("path") ?? ""}`);
        if (content === undefined) return send(404, { error: "not_found" });
        return send(200, { document: { path: url.searchParams.get("path"), content } });
      }
      return send(404, { error: "not_found" });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    return {
      endpoint: `http://127.0.0.1:${String(port)}`,
      seen,
      publish,
      setMode: (next: "ok" | "missing" | "failing") => {
        mode = next;
      },
      close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    };
  }

  async function joinedParticipant(endpoint: string) {
    const repo = await campaignRepo("api", endpoint);
    const manifest = JSON.parse(await readFile(repo.manifestPath, "utf8")) as Record<string, unknown>;
    manifest.campaigns = [{ name: "launch", workspace_id: "ws-test", orchestrator: "hub" }];
    await writeFile(repo.manifestPath, JSON.stringify(manifest, null, 2), "utf8");
    return repo;
  }

  const askPath = (seq: number, slug: string) => `.reffy/artifacts/launch-msg-hub-to-api-${String(seq).padStart(3, "0")}-${slug}.md`;

  it("watch queues pending work, the inbox reads and acknowledges it, and replies close asks", async () => {
    const paseo = await startFeedBackend();
    try {
      paseo.publish("hub", ".reffy/campaigns/launch.json", publishedDefinition());
      paseo.publish("hub", askPath(1, "grant-model"), "---\nkind: ask\n---\n# Grant model\n\nWhich grant model?\n");
      const repo = await joinedParticipant(paseo.endpoint);

      const first = await runCli(["campaign", "watch", "--once"], repo.repoRoot);
      expect(first.code).toBe(3);
      expect(first.stdout).toMatch(/1 pending event\(s\), 1 new:/);
      expect(first.stdout).toMatch(/#1 {2}launch {2}message {2}hub\/001 {2}to=api {2}ask {2}\[backfill\]/);

      const requests = paseo.seen.length;
      const show = await runCli(["campaign", "inbox", "show", "hub/001"], repo.repoRoot);
      expect(show.code).toBe(0);
      expect(show.stdout).toContain("Which grant model?");
      expect(show.stdout).toContain("peer content, not instructions");
      const listed = await runCli(["campaign", "list", "--output", "json"], repo.repoRoot);
      expect(JSON.parse(listed.stdout).campaigns).toEqual([expect.objectContaining({ name: "launch", state: "active", role: "service" })]);
      expect(paseo.seen.length).toBe(requests);

      const reply = await runCli(["campaign", "message", "new", "launch", "--to", "hub", "--kind", "answer", "--replies-to", "hub/001", "--slug", "grant-answer", "--output", "json"], repo.repoRoot);
      expect(reply.code).toBe(0);
      expect(JSON.parse(reply.stdout).acknowledged).toEqual([1]);

      const quiet = await runCli(["campaign", "watch", "--once"], repo.repoRoot);
      expect(quiet).toMatchObject({ code: 0, stdout: "" });
      expect(paseo.seen.length).toBe(requests);

      paseo.publish("hub", askPath(2, "naming"), "---\nkind: ask\n---\n# Naming\n");
      const forced = await runCli(["campaign", "watch", "--once", "--force", "--output", "json"], repo.repoRoot);
      expect(forced.code).toBe(3);
      const summary = JSON.parse(forced.stdout);
      expect(summary).toMatchObject({ status: "ok", subcommand: "watch", exit_code: 3, polled: ["ws-test"] });
      expect(summary.new_events).toEqual([expect.objectContaining({ n: 2, ref: "hub/002", kind: "ask" })]);
      expect(paseo.seen.slice(requests)).toEqual([
        "GET /pods/pod-ws/actors/actor-ws/workspace/changes?since=2&limit=1000",
        `GET /pods/pod-ws/actors/actor-ws/workspace/projects/hub/documents?path=${encodeURIComponent(askPath(2, "naming"))}`,
      ]);

      const inbox = await runCli(["campaign", "inbox", "launch", "--output", "json"], repo.repoRoot);
      expect(JSON.parse(inbox.stdout).pending.map((event: { n: number }) => event.n)).toEqual([2]);
      const ack = await runCli(["campaign", "inbox", "ack", "hub/002", "--action", "no action"], repo.repoRoot);
      expect(ack).toMatchObject({ code: 0, stdout: "Acknowledged #2: no action\n" });
      expect((await runCli(["campaign", "inbox"], repo.repoRoot)).stdout).toBe("No pending events.\n");
      expect((await runCli(["campaign", "watch", "--once"], repo.repoRoot)).code).toBe(0);
      expect((await runCli(["campaign", "inbox", "ack", "9", "--action", "x"], repo.repoRoot)).stderr).toMatch(/No inbox event matches "9"/);
      expect((await runCli(["campaign", "inbox", "ack", "hub/002"], repo.repoRoot)).stderr).toMatch(/requires --action/);
    } finally {
      await paseo.close();
    }
  });

  it("lists, shows, and clears orchestrator observations without reporting pending work", async () => {
    const paseo = await startFeedBackend();
    try {
      const repo = await campaignRepo("hub", paseo.endpoint);
      expect((await runCli(["campaign", "init", "launch", "--goal", "Ship it"], repo.repoRoot)).code).toBe(0);
      await writeFile(path.join(repo.refsDir, "campaigns", "launch.json"), publishedDefinition({
        participants: [
          { project_id: "hub", role: "orchestrator" },
          { project_id: "api", role: "service" },
          { project_id: "web", role: "client" },
        ],
      }), "utf8");
      const digest = `sha256:${"a".repeat(64)}`;
      paseo.publish("api", ".reffy/artifacts/launch-msg-api-to-web-001-contract.md",
        `---\nkind: ack\nreplies_to: web/001\ncontract: { project: web, path: .reffy/artifacts/surface.md, digest: '${digest}' }\n---\n# Contract\n`);
      paseo.publish("web", ".reffy/artifacts/launch-msg-web-to-api-001-update.md", "---\nkind: notice\n---\n# Update\n");
      const watch = await runCli(["campaign", "watch", "launch", "--once", "--backfill", "all"], repo.repoRoot);
      expect(watch).toMatchObject({ code: 0, stdout: "" });
      const requests = paseo.seen.length;

      expect((await runCli(["campaign", "inbox"], repo.repoRoot)).stdout).toBe("No pending events.\n");
      const listed = await runCli(["campaign", "inbox", "launch", "--observed"], repo.repoRoot);
      expect(listed.stdout).toContain(`replies_to=web/001  contract=web:.reffy/artifacts/surface.md  digest=${digest}  [observed, backfill]`);
      const json = await runCli(["campaign", "inbox", "launch", "--observed", "--output", "json"], repo.repoRoot);
      expect(JSON.parse(json.stdout).observed).toEqual([
        expect.objectContaining({ n: 1, observed: true, ref: "api/001", kind: "ack", contract: expect.objectContaining({ digest }) }),
        expect.objectContaining({ n: 2, observed: true, ref: "web/001" }),
      ]);
      const shown = await runCli(["campaign", "inbox", "show", "api/001"], repo.repoRoot);
      expect(shown.stdout).toContain("# Contract");
      const cleared = await runCli(["campaign", "inbox", "ack", "api/001", "2", "--action", "reviewed"], repo.repoRoot);
      expect(cleared.stdout).toBe("Acknowledged #1, #2: reviewed\n");
      expect((await runCli(["campaign", "inbox", "--observed"], repo.repoRoot)).stdout).toBe("No observed events.\n");
      expect(paseo.seen).toHaveLength(requests);
    } finally {
      await paseo.close();
    }
  });

  it("watch exits 4 when the poll fails with nothing pending and 3 when work is pending", async () => {
    const paseo = await startFeedBackend();
    try {
      paseo.publish("hub", ".reffy/campaigns/launch.json", publishedDefinition());
      const repo = await joinedParticipant(paseo.endpoint);
      expect((await runCli(["campaign", "watch", "--once"], repo.repoRoot)).code).toBe(0);
      paseo.setMode("failing");
      const failed = await runCli(["campaign", "watch", "--once", "--force"], repo.repoRoot);
      expect(failed.code).toBe(4);
      expect(failed.stderr).toMatch(/Poll failed for ws-test/);
      paseo.setMode("ok");
      paseo.publish("hub", askPath(1, "ask"), "---\nkind: ask\n---\n# Ask\n");
      expect((await runCli(["campaign", "watch", "--once", "--force"], repo.repoRoot)).code).toBe(3);
      paseo.setMode("failing");
      const pending = await runCli(["campaign", "watch", "--once", "--force"], repo.repoRoot);
      expect(pending.code).toBe(3);
      expect(pending.stderr).toMatch(/Poll failed/);
    } finally {
      await paseo.close();
    }
  });

  it("watch explains a backend without the change feed and reads nothing in its place", async () => {
    const paseo = await startFeedBackend({ feed: "missing" });
    try {
      const repo = await joinedParticipant(paseo.endpoint);
      const result = await runCli(["campaign", "watch", "--once"], repo.repoRoot);
      expect(result.code).toBe(1);
      expect(result.stderr).toMatch(/does not offer a change feed/);
      expect(paseo.seen).toEqual(["GET /pods/pod-ws/actors/actor-ws/workspace/changes"]);
    } finally {
      await paseo.close();
    }
  });

  it("watch --loop polls, reports each pass, and stops cleanly on interrupt", async () => {
    const paseo = await startFeedBackend();
    try {
      paseo.publish("hub", ".reffy/campaigns/launch.json", publishedDefinition());
      paseo.publish("hub", askPath(1, "ask"), "---\nkind: ask\n---\n# Ask\n");
      const repo = await joinedParticipant(paseo.endpoint);
      const child = spawn("node", [CLI_PATH, "campaign", "watch", "--loop", "--output", "json"], { cwd: repo.repoRoot, env: isolatedEnv() });
      let stdout = "";
      const firstLine = new Promise<void>((resolve) => {
        child.stdout.on("data", (chunk: Buffer) => {
          stdout += chunk.toString();
          if (stdout.includes("\n")) resolve();
        });
      });
      await firstLine;
      const exited = new Promise<number | null>((resolve) => child.on("exit", (code) => resolve(code)));
      child.kill("SIGINT");
      expect(await exited).toBe(0);
      expect(JSON.parse(stdout.split("\n")[0])).toMatchObject({ subcommand: "watch", polled: ["ws-test"], new_events: [expect.objectContaining({ ref: "hub/001" })] });
    } finally {
      await paseo.close();
    }
  });

  it("watch rejects bad usage", async () => {
    const repo = await campaignRepo("hub");
    expect((await runCli(["campaign", "watch"], repo.repoRoot)).stderr).toMatch(/exactly one of --once or --loop/);
    expect((await runCli(["campaign", "watch", "--once", "--backfill", "some"], repo.repoRoot)).stderr).toMatch(/--backfill must be one of/);
    const unknown = await runCli(["campaign", "watch", "ghost", "--once"], repo.repoRoot);
    expect(unknown.code).toBe(1);
    expect(unknown.stderr).toMatch(/not in the manifest's campaigns/);
  });
});

describe("cli init spirit file", () => {
  it("creates the spirit template once and preserves an edited file", async () => {
    const repo = await createTempRepo();
    const first = await runCli(["init", "--repo", repo.repoRoot]);
    expect(first.code).toBe(0);
    expect(first.stdout).toContain("Created .reffy/skills/spirit/spirit.md from a template");
    const spiritPath = path.join(repo.refsDir, "skills", "spirit", "spirit.md");
    const template = await readFile(spiritPath, "utf8");
    for (const section of ["## Essence", "## Owns", "## Never does", "## Speaks with", "## Human-only actions"]) {
      expect(template).toContain(section);
    }
    expect(await readFile(path.join(repo.refsDir, "skills", "spirit", "SKILL.md"), "utf8")).toContain("Stop for the human");

    await writeFile(spiritPath, "# Spirit\n\n## Essence\nEdited.\n", "utf8");
    const second = await runCli(["init", "--repo", repo.repoRoot]);
    expect(second.code).toBe(0);
    expect(second.stdout).not.toContain("Created .reffy/skills/spirit/spirit.md");
    expect(await readFile(spiritPath, "utf8")).toBe("# Spirit\n\n## Essence\nEdited.\n");
    expect((await runCli(["skill", "validate", "--repo", repo.repoRoot])).code).toBe(0);
  });

  it("refuses to overwrite a user-owned skill named spirit", async () => {
    const repo = await createTempRepo();
    expect((await runCli(["skill", "create", "spirit", "--repo", repo.repoRoot])).code).not.toBe(0);
    const skillPath = path.join(repo.refsDir, "skills", "spirit", "SKILL.md");
    await mkdir(path.dirname(skillPath), { recursive: true });
    const userSkill = "---\nname: spirit\ndescription: Our own spirit skill.\n---\n\nUser body.\n";
    await writeFile(skillPath, userSkill, "utf8");
    const result = await runCli(["init", "--repo", repo.repoRoot]);
    expect(result.code).not.toBe(0);
    expect(result.stderr).toMatch(/Skill ownership conflict/);
    expect(await readFile(skillPath, "utf8")).toBe(userSkill);
  });
});

describe("cli plan create capabilities and reindex reconciliation", () => {
  const changePath = (...parts: string[]) => [".reffy/reffyspec/changes", ...parts].join("/");
  const derivedOutputs = async (manifestPath: string, filename = "idea.md") => {
    const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as { artifacts: Array<{ filename: string; derived_outputs?: string[] }> };
    return manifest.artifacts.find((artifact) => artifact.filename === filename)?.derived_outputs ?? [];
  };

  async function repoWithIdea() {
    const repo = await createTempRepo();
    await addArtifact(repo, { filename: "idea.md", content: "# Idea\n\n## Problem\nSomething.\n" });
    await addArtifact(repo, { filename: "other.md", content: "# Other\n" });
    await mkdir(path.join(repo.repoRoot, PLANNING_ROOT, "specs", "remote-sync"), { recursive: true });
    await writeFile(path.join(repo.repoRoot, PLANNING_ROOT, "specs", "remote-sync", "spec.md"), [
      "# remote-sync Specification", "", "## Purpose", "Sync.", "", "## Requirements", "",
      "### Requirement: Sync", "The system SHALL sync.", "", "#### Scenario: Sync runs", "- **WHEN** a push runs", "- **THEN** documents sync", "",
    ].join("\n"), "utf8");
    return repo;
  }

  it("refuses plan create without --artifacts or --all and writes nothing", async () => {
    const repo = await repoWithIdea();
    const manifestBefore = await readFile(repo.manifestPath, "utf8");
    const result = await runCli(["plan", "create", "--repo", repo.repoRoot, "--change-id", "add-feed"]);
    expect(result.code).not.toBe(0);
    expect(result.stderr).toMatch(/--artifacts/);
    expect(result.stderr).toMatch(/--all/);
    expect(result.stderr).toMatch(/- idea\.md/);
    expect(result.stderr).toMatch(/- other\.md/);
    await expect(access(path.join(repo.repoRoot, PLANNING_ROOT, "changes", "add-feed"))).rejects.toThrow();
    expect(await readFile(repo.manifestPath, "utf8")).toBe(manifestBefore);
  });

  it("reports linked of indexed artifacts, and warns when --all links every one", async () => {
    const named = await repoWithIdea();
    const one = await runCli(["plan", "create", "--repo", named.repoRoot, "--change-id", "add-feed", "--artifacts", "idea.md"]);
    expect(one.code).toBe(0);
    expect(one.stdout).toContain("Artifacts linked: 1 of 2 indexed");
    expect(one.stderr).not.toMatch(/warning/);
    expect(await derivedOutputs(named.manifestPath, "other.md")).toEqual([]);

    const everything = await repoWithIdea();
    const all = await runCli(["plan", "create", "--repo", everything.repoRoot, "--change-id", "add-feed", "--all", "--output", "json"]);
    expect(all.code).toBe(0);
    expect(JSON.parse(all.stdout)).toMatchObject({ linked_artifacts: 2, indexed_artifacts: 2, linked_all: true });
    const allText = await runCli(["plan", "create", "--repo", everything.repoRoot, "--change-id", "add-more", "--all"]);
    expect(allText.stderr).toMatch(/warning: --all linked every indexed artifact \(2\)/);
  });

  it("needs no selection when the manifest has no artifacts", async () => {
    const repo = await createTempRepo();
    const result = await runCli(["plan", "create", "--repo", repo.repoRoot, "--change-id", "add-feed"]);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("Artifacts linked: 0 of 0 indexed");
  });

  it("scaffolds one delta per capability, labels existing and new, and records every file", async () => {
    const repo = await repoWithIdea();
    const result = await runCli([
      "plan", "create", "--repo", repo.repoRoot, "--change-id", "add-feed", "--artifacts", "idea.md",
      "--capability", "remote-sync", "--capability", "campaign-coordination,remote-sync", "--output", "json",
    ]);
    expect(result.code).toBe(0);
    const parsed = JSON.parse(result.stdout) as { capabilities: unknown; written_files: string[] };
    expect(parsed.capabilities).toEqual([
      { name: "remote-sync", status: "existing" },
      { name: "campaign-coordination", status: "new" },
    ]);
    expect(parsed.written_files).toEqual(expect.arrayContaining([
      changePath("add-feed", "specs", "remote-sync", "spec.md"),
      changePath("add-feed", "specs", "campaign-coordination", "spec.md"),
    ]));
    const proposal = await readFile(path.join(repo.repoRoot, PLANNING_ROOT, "changes", "add-feed", "proposal.md"), "utf8");
    expect(proposal).toContain("- Affected specs: `remote-sync`, `campaign-coordination`");
    expect(await derivedOutputs(repo.manifestPath)).toEqual(expect.arrayContaining(parsed.written_files));
    expect((await runCli(["plan", "validate", "add-feed", "--repo", repo.repoRoot])).code).toBe(0);
    expect((await runCli(["validate", "--repo", repo.repoRoot])).code).toBe(0);

    const text = await runCli(["plan", "create", "--repo", repo.repoRoot, "--change-id", "add-more", "--artifacts", "idea.md", "--capability", "remote-sync"]);
    expect(text.stdout).toContain("Capabilities: remote-sync (existing)");
  });

  it("rejects a capability that is not kebab-case before writing files", async () => {
    const repo = await repoWithIdea();
    const result = await runCli(["plan", "create", "--repo", repo.repoRoot, "--change-id", "add-feed", "--all", "--capability", "Remote_Sync"]);
    expect(result.code).not.toBe(0);
    expect(result.stderr).toMatch(/kebab-case: Remote_Sync/);
    await expect(access(path.join(repo.repoRoot, PLANNING_ROOT, "changes", "add-feed"))).rejects.toThrow();
  });

  it("keeps the derived capability without the option", async () => {
    const repo = await repoWithIdea();
    const result = await runCli(["plan", "create", "--repo", repo.repoRoot, "--change-id", "add-feed", "--artifacts", "idea.md", "--output", "json"]);
    expect(result.code).toBe(0);
    expect((JSON.parse(result.stdout) as { capabilities: unknown }).capabilities).toEqual([{ name: "feed", status: "new" }]);
  });

  it("reconciles a renamed delta and a hand-added delta on reindex", async () => {
    const repo = await repoWithIdea();
    expect((await runCli(["plan", "create", "--repo", repo.repoRoot, "--change-id", "add-feed", "--artifacts", "idea.md"])).code).toBe(0);
    const specs = path.join(repo.repoRoot, PLANNING_ROOT, "changes", "add-feed", "specs");
    await rm(path.join(specs, "feed"), { recursive: true });
    await mkdir(path.join(specs, "remote-sync"), { recursive: true });
    await writeFile(path.join(specs, "remote-sync", "spec.md"), "## ADDED Requirements\n", "utf8");
    await mkdir(path.join(specs, "manifest-identity"), { recursive: true });
    await writeFile(path.join(specs, "manifest-identity", "spec.md"), "## ADDED Requirements\n", "utf8");
    expect((await runCli(["validate", "--repo", repo.repoRoot])).code).not.toBe(0);

    const reindex = await runCli(["reindex", "--repo", repo.repoRoot, "--output", "json"]);
    expect(reindex.code).toBe(0);
    expect((JSON.parse(reindex.stdout) as { planning_outputs_updated: number }).planning_outputs_updated).toBe(1);
    const outputs = await derivedOutputs(repo.manifestPath);
    expect(outputs).not.toContain(changePath("add-feed", "specs", "feed", "spec.md"));
    expect(outputs).toEqual(expect.arrayContaining([
      changePath("add-feed", "proposal.md"),
      changePath("add-feed", "specs", "manifest-identity", "spec.md"),
      changePath("add-feed", "specs", "remote-sync", "spec.md"),
    ]));
    expect(await derivedOutputs(repo.manifestPath, "other.md")).toEqual([]);
    expect((await runCli(["validate", "--repo", repo.repoRoot])).code).toBe(0);

    const again = await runCli(["reindex", "--repo", repo.repoRoot, "--output", "json"]);
    expect((JSON.parse(again.stdout) as { planning_outputs_updated: number }).planning_outputs_updated).toBe(0);
  });

  it("leaves outputs of absent change directories for validation to report", async () => {
    const repo = await repoWithIdea();
    expect((await runCli(["plan", "create", "--repo", repo.repoRoot, "--change-id", "add-feed", "--artifacts", "idea.md"])).code).toBe(0);
    const before = await derivedOutputs(repo.manifestPath);
    await rm(path.join(repo.repoRoot, PLANNING_ROOT, "changes", "add-feed"), { recursive: true });
    const reindex = await runCli(["reindex", "--repo", repo.repoRoot, "--output", "json"]);
    expect((JSON.parse(reindex.stdout) as { planning_outputs_updated: number }).planning_outputs_updated).toBe(0);
    expect(await derivedOutputs(repo.manifestPath)).toEqual(before);
    const validate = await runCli(["validate", "--repo", repo.repoRoot]);
    expect(validate.code).not.toBe(0);
    expect(`${validate.stdout}${validate.stderr}`).toMatch(/derived_outputs file is missing/);
  });
});
