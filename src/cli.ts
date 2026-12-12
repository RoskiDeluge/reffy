#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, promises as fs, statSync } from "node:fs";
import path from "node:path";

import { renderDiagram } from "./diagram.js";
import { runDoctor } from "./doctor.js";
import { loadDotEnvIfPresent } from "./env.js";
import { ensureGitignoreEntries } from "./gitignore.js";
import { archivePlanningChange } from "./plan-archive.js";
import { createPlanScaffold } from "./plan.js";
import { DEFAULT_PLANNING_RELATIVE_DIR, looksLikePlanningDir, resolveCanonicalPlanningPath } from "./planning-paths.js";
import {
  buildCampaignDefinition,
  campaignDefinitionPath,
  campaignDefinitionRemotePath,
  isKebab,
  isMessageRef,
  MESSAGE_KINDS,
  messageFilename,
  nextMessageNumber,
  readLocalDefinition,
  renderMessage,
  validateCampaignDefinition,
  validateLocalCampaigns,
  validateMessageFrontmatter,
  writeLocalDefinition,
  type CampaignDefinition,
  type MessageFrontmatter,
  type MessageKind,
} from "./campaign.js";
import {
  acknowledgeContract,
  acknowledgeReply,
  acknowledgeEvents,
  BACKFILL_MODES,
  type BackfillMode,
  describeEvent,
  nextDueAt,
  observedEvents,
  pendingEvents,
  readCachedBody,
  readCachedDefinition,
  readInbox,
  resolveSelector,
  runWatch,
  sha256Digest,
  type WatchBackend,
  type WatchResult,
  watchExitCode,
  writeCachedBody,
} from "./campaign-watch.js";
import { listPlanningChanges, showPlanningChange, validatePlanningChange } from "./plan-runtime.js";
import {
  assertWorkspaceSummaryIdentity,
  collectWorkspaceDocuments,
  CHANGE_FEED_MAX_LIMIT,
  computePushPlan,
  countGuardedDeletions,
  exceedsMassDeletionGuard,
  MASS_DELETION_THRESHOLD,
  defaultApplicationDescriptor,
  describeRemoteLinkage,
  ensureManagerInit,
  ensureWorkspaceTarget,
  extractWorkspaceSummaryIdentity,
  normalizeApplicationDescriptor,
  PaseoManagerClient,
  PaseoWorkspaceBackendClient,
  PROVISIONING_TOKEN_REQUIRED_MESSAGE,
  readRemoteConfig,
  RemoteHttpError,
  removeWorkspaceTarget,
  requireWorkspaceIdentity,
  resolveRemoteConfigPath,
  resolveRemoteTarget,
  resolveSelectedWorkspaceId,
  updateRemoteConfigMetadata,
  upsertWorkspaceTarget,
  validateImportResult,
  writeRemoteConfig,
  type ApplicationDescriptor,
  type ApplicationDescriptorInput,
  type ResolvedRemoteTarget,
} from "./remote.js";
import { DEFAULT_REFS_DIRNAME, detectWorkspaceState, looksLikeRefsDir, resolveRefsDir } from "./refs-paths.js";
import {
  createSkill,
  discoverSkillsWithDiagnostics,
  skillDescriptor,
  migrateSkills,
  scaffoldManagedSkills,
  validateSkills,
} from "./skills.js";
import { exportSkills } from "./skill-export.js";
import { prepareCanonicalPlanningLayout } from "./planning-workspace.js";
import { ReferencesStore } from "./storage.js";
import { listSpecs, showSpec } from "./spec-runtime.js";
import { summarizeArtifacts } from "./summarize.js";
import { prepareCanonicalWorkspace } from "./workspace.js";

const require = createRequire(import.meta.url);
const { version: packageVersion } = require("../package.json") as { version: string };

const REFFY_ASCII = [
  "            __  __      ",
  " _ __ ___  / _|/ _|_   _",
  "| '__/ _ \\| |_| |_| | | |",
  "| | |  __/|  _|  _| |_| |",
  "|_|  \\___||_| |_|  \\__, |",
  "                   |___/ ",
].join("\n");

const BOOTSTRAP_AGENT_INSTRUCTION = [
  `Please read \`AGENTS.md\` and help me fill out the project context template in \`${DEFAULT_PLANNING_RELATIVE_DIR}/project.md\``,
  "with details about my project, tech stack, architecture, and conventions.",
].join(" ");

function buildReffyBlock(refsDirName: string): string {
  return `<!-- REFFY:START -->
# Reffy Instructions

These instructions are for AI assistants working in this project.

Always open \`@/${refsDirName}/AGENTS.md\` when the request:
- Mentions early-stage ideation, exploration, brainstorming, or raw notes
- Needs context before drafting specs or proposals
- Refers to "reffy", "references", "explore", or "context layer"
- Involves a remote workspace, remote synchronization, shared-reference publication, or Paseo

Use \`@/${refsDirName}/AGENTS.md\` to learn:
- Reffy workflow for ideation, artifact indexing, and planning scaffolds
- How Reffy owns the runtime while preserving ReffySpec planning files
- How to store and consume ideation context in \`${refsDirName}/\`

Before performing any Reffy workflow:

1. Inspect \`${refsDirName}/skills/\` (or run \`reffy skill list\`) to enumerate available skills.
2. Match the request against each skill's \`description\`; optional triggers are supplementary.
3. Read the selected \`SKILL.md\` completely.
4. Follow that skill before running Reffy commands.

Use \`reffy skill list --output json\` for programmatic discovery. Resolve supporting file references relative to the selected skill directory.

For remote workspace, remote sync, shared-reference publication, or Paseo requests, read \`@/${refsDirName}/skills/sync-remote/SKILL.md\` first. Loading these instructions does not authorize a remote push or other mutation; execute remote commands only when the request calls for them.

Keep this managed block so \`reffy init\` can refresh the instructions.

<!-- REFFY:END -->`;
}

function buildReffySpecBlock(): string {
  return `<!-- REFFYSPEC:START -->
# ReffySpec Instructions

These instructions are for AI assistants working in this project.

Always open \`@/${DEFAULT_PLANNING_RELATIVE_DIR}/AGENTS.md\` when the request:
- Mentions planning or proposals (words like proposal, spec, change, plan)
- Introduces new capabilities, breaking changes, architecture shifts, or big performance/security work
- Needs the authoritative planning/spec workflow for this repo

Use \`@/${DEFAULT_PLANNING_RELATIVE_DIR}/AGENTS.md\` to learn:
- How to create and apply ReffySpec change proposals
- ReffySpec format and conventions
- Project structure and planning guidelines

Keep this managed block so \`reffy init\` can refresh the instructions.

<!-- REFFYSPEC:END -->`;
}

function buildReffyAgentsContent(refsDirName: string): string {
  return `# Reffy Instructions

These instructions are for AI assistants working in this project.

## TL;DR Checklist

- Decide whether Reffy ideation is needed for this request.
- If needed, read existing context in \`${refsDirName}/artifacts/\`.
- Add/update exploratory artifacts and keep them concise.
- Run \`reffy reindex\` and \`reffy validate\` after artifact changes.
- Use \`reffy summarize --output json\` and \`reffy plan create\` to turn artifact context into planning scaffolds.
- Before performing a Reffy workflow, complete the Skill Discovery Prerequisite below.

## Skill Discovery Prerequisite

Before running Reffy commands:

1. Inspect \`${refsDirName}/skills/\` (or run \`reffy skill list\`) to enumerate available skills.
2. Match the request against each skill's \`description\`; optional triggers are supplementary.
3. Read the selected \`SKILL.md\` completely.
4. Follow that skill before running Reffy commands.

Use \`reffy skill list --output json\` for programmatic discovery. Resolve supporting file references relative to the selected skill directory.

For remote workspace, remote sync, shared-reference publication, or Paseo requests, read \`${refsDirName}/skills/sync-remote/SKILL.md\` first. Loading these instructions does not authorize a remote push or other mutation; execute remote commands only when the request calls for them.

## When To Use Reffy

Use Reffy first when the request:
- Mentions early-stage ideation, exploration, brainstorming, or raw notes
- Needs context gathering before drafting a concrete implementation plan
- Refers to "reffy", "references", "explore", "context layer", or research artifacts
- Involves a remote workspace, remote synchronization, shared-reference publication, or Paseo

## When To Skip Reffy

You can skip Reffy when the request is:
- A narrow bug fix that does not need exploratory context
- A small refactor with no requirement/design ambiguity
- A formatting, typing, or tooling-only update with clear scope

## Reffy Workflow

1. Read existing artifacts in \`${refsDirName}/artifacts/\`.
2. Add or update artifacts to capture exploratory context.
3. Run \`reffy reindex\` to index newly added files into \`${refsDirName}/manifest.json\`.
4. Run \`reffy validate\` to verify manifest contract compliance.
5. Run \`reffy plan create --change-id <id> --artifacts <files>\` to generate proposal/tasks/spec scaffolds from the artifacts the change comes from when planning is ready.

## Relationship To ReffySpec

- Reffy owns ideation artifacts, manifest metadata, and native planning scaffolds.
- ReffySpec is the planning subsystem inside Reffy.
- The vendored fork at \`/.vendor/ReffySpec\` is reference-only for v1; first-party behavior lives in this repo.
- Reffy is the primary runtime authority for this project.
- ReffySpec files live under \`${DEFAULT_PLANNING_RELATIVE_DIR}/\` as the canonical planning layout.
- Do not duplicate full proposal/spec content in Reffy artifacts; generate and link planning outputs from them.

## ReffySpec Citation Rules

When a ReffySpec proposal is informed by Reffy artifacts:
- After ideation approval, run \`reffy summarize --output json\` to shortlist candidate artifacts.
- Include a short "Reffy References" subsection in \`proposal.md\` (or design notes if more appropriate).
- Cite only artifact filenames that directly informed the proposal's problem, scope, decisions, or constraints.
- Cite artifact filenames and intent, for example:
  - \`testing.md\` - early constraints and tradeoffs for manifest validation
- Do not include generic process artifacts or unrelated notes just because they exist.
- Keep citations at proposal/design level; task-by-task traceability is optional unless the change is high risk.
- If no Reffy artifacts informed the change, explicitly state "No Reffy references used."

### Reusable Proposal Snippet

Use this in \`${DEFAULT_PLANNING_RELATIVE_DIR}/changes/<change-id>/proposal.md\`:

\`\`\`md
## Reffy References
- \`artifact-name.md\` - short note about how it informed this proposal
\`\`\`

If none were used:

\`\`\`md
## Reffy References
No Reffy references used.
\`\`\`

## Campaigns

A campaign coordinates work across projects in a shared workspace. The orchestrator owns the definition at \`${refsDirName}/campaigns/<name>.json\`; each participant records a pointer in its manifest's \`campaigns\` array.

- Orchestrator: \`reffy campaign init <name> --goal "<goal>"\`, edit the definition (participants, milestones), validate, then publish. \`reffy campaign close <name>\` ends it.
- Participant: \`reffy campaign join <name> --orchestrator <project-id>\` after the orchestrator has published the definition.
- Messages: write them with \`reffy campaign message new <name> --to <project-id|all> --kind <ask|answer|ack|correction|notice> --slug <slug>\`. The command assigns the number and frontmatter; do not number messages by hand, and never edit a published message. Send a correction instead.
- Linked changes: \`reffy plan create --change-id <id> --artifacts <files> --campaign <name>\` adds a \`## Campaign\` section to the proposal.
- Watching: \`reffy campaign watch --once\` reads the workspace change feed when the campaign's interval has passed and queues replies, contract changes, and other projects' activity in a local inbox. Exit code 3 means pending work. List it with \`reffy campaign inbox\`, read items with \`reffy campaign inbox show <n|ref>\`, and record handling with \`reffy campaign inbox ack <n|ref> --action "<what was done>"\`. Follow the \`watcher\` skill; never poll remote listings to look for news.
- Roles and boundaries: \`reffy campaign list\` shows this project's role in each campaign. Before a cross-project decision, follow the \`spirit\` skill, which reads the project-written \`${refsDirName}/skills/spirit/spirit.md\`.
- Loading these instructions does not authorize publishing; push only when the request calls for it.

## Artifact Conventions

- Treat \`${refsDirName}/\` as a repository-local guidance and ideation context layer.
- Keep artifact names clear and stable.
- Prefer markdown notes for exploratory content.
- Keep manifests machine-readable and schema-compliant (version 1).
`;
}

function buildReffySpecAgentsContent(): string {
  return `# ReffySpec Instructions

These instructions are for AI assistants working in this project.

## TL;DR Checklist

- Read the relevant current specs in \`${DEFAULT_PLANNING_RELATIVE_DIR}/specs/\` before changing behavior.
- Review active changes in \`${DEFAULT_PLANNING_RELATIVE_DIR}/changes/\` before drafting or implementing new work.
- Use ReffySpec change proposals for new capabilities, breaking changes, or architecture shifts.
- Keep current truth in \`${DEFAULT_PLANNING_RELATIVE_DIR}/specs/\` and proposed deltas in \`${DEFAULT_PLANNING_RELATIVE_DIR}/changes/\`.

## ReffySpec Workflow

1. Read \`${DEFAULT_PLANNING_RELATIVE_DIR}/project.md\` for project conventions.
2. Inspect current specs in \`${DEFAULT_PLANNING_RELATIVE_DIR}/specs/\`.
3. Inspect active changes in \`${DEFAULT_PLANNING_RELATIVE_DIR}/changes/\`.
4. Draft or update proposal/design/tasks/spec files under \`${DEFAULT_PLANNING_RELATIVE_DIR}/changes/<change-id>/\`.
5. Use native Reffy commands for routine planning workflow:
   - \`reffy plan create --artifacts <files>\`
   - \`reffy plan validate\`
   - \`reffy plan list\`
   - \`reffy plan show\`
   - \`reffy plan archive\`
   - \`reffy spec list\`
   - \`reffy spec show\`

## Directory Model

- \`${DEFAULT_PLANNING_RELATIVE_DIR}/changes/\` contains active proposed changes.
- \`${DEFAULT_PLANNING_RELATIVE_DIR}/changes/archive/\` contains historical archived changes.
- \`${DEFAULT_PLANNING_RELATIVE_DIR}/specs/\` contains current truth for each capability.
- The active-change tree is exhaustive: \`proposal.md\`, \`tasks.md\`, optional \`design.md\`, and one \`specs/<capability>/spec.md\` per affected capability.
- Arbitrary additional change-local paths are unsupported. Put durable decisions in \`design.md\`, checklist work in \`tasks.md\`, and exploratory context in indexed \`.reffy/artifacts/\`.

## Proposal Rules

- Use a unique verb-led \`change-id\` in kebab-case.
- Include \`proposal.md\`, \`tasks.md\`, optional \`design.md\`, and delta specs per affected capability.
- Delta specs must use \`## ADDED|MODIFIED|REMOVED|RENAMED Requirements\`.
- Each requirement must include at least one \`#### Scenario:\`.
- Rename-only entries use paired \`FROM: ### Requirement: Old Name\` and \`TO: ### Requirement: New Name\` lines and do not need scenarios; a following \`MODIFIED\` block uses the new name.

## Representing Pivots

- A pivot, deprecation, or wind-down is not a special object — it is an ordinary change whose delta is mostly \`REMOVED\`/\`MODIFIED\` requirements.
- Never edit or delete an archived change to reverse direction; land a new change on top. The archive is an append-only ledger and canonical \`specs/\` always reflects current truth.
- When a change reverses or replaces the direction of a prior one, name the prior change-id(s) in a \`## Supersedes\` section of \`proposal.md\`. This is a navigational pointer; the spec delta remains the authoritative record of what changed.

## Reffy Relationship

- Reffy owns the runtime and artifact workflow.
- ReffySpec is the canonical planning/spec surface.
- Reffy artifacts in \`.reffy/\` should inform proposal/design content without duplicating the full planning files.
`;
}

const REFFY_START = "<!-- REFFY:START -->";
const REFFY_END = "<!-- REFFY:END -->";
const REFFYSPEC_START = "<!-- REFFYSPEC:START -->";
const REFFYSPEC_END = "<!-- REFFYSPEC:END -->";
const OPENSPEC_START = "<!-- OPENSPEC:START -->";
const OPENSPEC_END = "<!-- OPENSPEC:END -->";

function upsertReffyBlock(content: string): string {
  return upsertReffyBlockForDir(content, DEFAULT_REFS_DIRNAME);
}

function upsertReffyBlockForDir(content: string, refsDirName: string): string {
  const reffyBlock = buildReffyBlock(refsDirName);
  if (content.includes(REFFY_START) && content.includes(REFFY_END)) {
    const prefix = content.split(REFFY_START)[0] ?? "";
    const suffix = content.split(REFFY_END, 2)[1] ?? "";
    const trimmedSuffix = suffix.trimStart();
    return trimmedSuffix.length > 0 ? `${prefix}${reffyBlock}\n\n${trimmedSuffix}` : `${prefix}${reffyBlock}\n`;
  }

  if (content.includes(OPENSPEC_START)) {
    const [before, after] = content.split(OPENSPEC_START, 2);
    return `${before.trimEnd()}\n\n${reffyBlock}\n\n${OPENSPEC_START}${after}`;
  }

  return content.trim().length > 0 ? `${reffyBlock}\n\n${content.trimStart()}` : `${reffyBlock}\n`;
}

function upsertPlanningBlock(content: string): string {
  const reffyspecBlock = buildReffySpecBlock();

  if (content.includes(REFFYSPEC_START) && content.includes(REFFYSPEC_END)) {
    const prefix = content.split(REFFYSPEC_START)[0] ?? "";
    const suffix = content.split(REFFYSPEC_END, 2)[1] ?? "";
    const trimmedSuffix = suffix.trimStart();
    return trimmedSuffix.length > 0 ? `${prefix}${reffyspecBlock}\n\n${trimmedSuffix}` : `${prefix}${reffyspecBlock}\n`;
  }

  if (content.includes(OPENSPEC_START) && content.includes(OPENSPEC_END)) {
    const prefix = content.split(OPENSPEC_START)[0] ?? "";
    const suffix = content.split(OPENSPEC_END, 2)[1] ?? "";
    const trimmedSuffix = suffix.trimStart();
    return trimmedSuffix.length > 0 ? `${prefix}${reffyspecBlock}\n\n${trimmedSuffix}` : `${prefix}${reffyspecBlock}\n`;
  }

  return content.trim().length > 0 ? `${content.trimEnd()}\n\n${reffyspecBlock}\n` : `${reffyspecBlock}\n`;
}

async function initAgents(
  repoRoot: string,
): Promise<{ root_agents_path: string; reffy_agents_path: string; reffyspec_agents_path: string }> {
  const refsDirName = DEFAULT_REFS_DIRNAME;
  const agentsPath = path.join(repoRoot, "AGENTS.md");
  const reffyAgentsPath = path.join(repoRoot, refsDirName, "AGENTS.md");
  const reffyspecAgentsPath = resolveCanonicalPlanningPath(repoRoot, "AGENTS.md");
  let content = "";
  try {
    content = await fs.readFile(agentsPath, "utf8");
  } catch {
    content = "";
  }

  const updated = upsertPlanningBlock(upsertReffyBlockForDir(content, refsDirName));
  await fs.mkdir(path.dirname(reffyAgentsPath), { recursive: true });
  await fs.mkdir(path.dirname(reffyspecAgentsPath), { recursive: true });
  await fs.writeFile(agentsPath, updated, "utf8");
  await fs.writeFile(reffyAgentsPath, buildReffyAgentsContent(refsDirName), "utf8");
  await fs.writeFile(reffyspecAgentsPath, buildReffySpecAgentsContent(), "utf8");
  return { root_agents_path: agentsPath, reffy_agents_path: reffyAgentsPath, reffyspec_agents_path: reffyspecAgentsPath };
}

function pathExists(targetPath: string): boolean {
  return existsSync(targetPath);
}

function isDirectory(targetPath: string): boolean {
  try {
    return statSync(targetPath).isDirectory();
  } catch {
    return false;
  }
}

function discoverRepoRoot(startDir: string): string {
  let current = path.resolve(startDir);

  while (true) {
    if (looksLikeRefsDir(current)) {
      return path.dirname(current);
    }

    if (looksLikePlanningDir(current)) {
      return path.basename(path.dirname(current)) === DEFAULT_REFS_DIRNAME
        ? path.dirname(path.dirname(current))
        : path.dirname(current);
    }

    if (isDirectory(path.join(current, DEFAULT_REFS_DIRNAME)) || isDirectory(path.join(current, ".references"))) {
      return current;
    }

    if (pathExists(path.join(current, "AGENTS.md")) || pathExists(path.join(current, ".git"))) {
      return current;
    }

    const parent = path.dirname(current);
    if (parent === current) {
      return path.resolve(startDir);
    }
    current = parent;
  }
}

function parseRepoArg(argv: string[]): string {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--repo") {
      const value = argv[i + 1];
      if (!value) throw new Error("--repo requires a path");
      return path.resolve(value);
    }
    if (arg.startsWith("--repo=")) {
      const value = arg.split("=", 2)[1];
      if (!value) throw new Error("--repo requires a path");
      return path.resolve(value);
    }
  }
  return discoverRepoRoot(process.cwd());
}

type OutputMode = "text" | "json";
type DiagramFormat = "svg" | "ascii";

interface DiagramCliArgs {
  repoRoot: string;
  inputPath?: string;
  stdin: boolean;
  format: DiagramFormat;
  outputPath?: string;
  theme?: string;
  bg?: string;
  fg?: string;
  line?: string;
  accent?: string;
  muted?: string;
  surface?: string;
  border?: string;
  font?: string;
}

type DiagramStringOptionKey = "theme" | "bg" | "fg" | "line" | "accent" | "muted" | "surface" | "border" | "font";

interface PlanCliArgs {
  repoRoot: string;
  changeId: string;
  campaign?: string;
  capabilities: string[];
  title?: string;
  artifactFilters: string[];
  includeAllArtifacts: boolean;
  overwrite: boolean;
}

interface RemoteCliArgs {
  repoRoot: string;
  endpoint?: string;
  managerPod?: string;
  managerActor?: string;
  envFile?: string;
  provision: boolean;
  prefix?: string;
  since?: string;
  limit?: string;
  workspaceId?: string;
  projectId?: string;
  create: boolean;
  resolve: boolean;
  label?: string;
  applicationName?: string;
  applicationDescription?: string;
  owner?: string;
  yes: boolean;
  dryRun: boolean;
  prune: boolean;
  force: boolean;
}

function getPlanPositionalArgs(argv: string[]): string[] {
  const positionals: string[] = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--repo" || arg === "--output" || arg === "--change-id" || arg === "--title" || arg === "--artifacts" || arg === "--target" || arg === "--capability" || arg === "--campaign") {
      i += 1;
      continue;
    }
    if (
      arg.startsWith("--repo=") ||
      arg.startsWith("--output=") ||
      arg.startsWith("--change-id=") ||
      arg.startsWith("--title=") ||
      arg.startsWith("--artifacts=") ||
      arg.startsWith("--target=") ||
      arg === "--json" ||
      arg === "--all" ||
      arg === "--force"
    ) {
      continue;
    }
    if (arg.startsWith("--")) continue;
    positionals.push(arg);
  }

  return positionals;
}

function parseOutputMode(argv: string[]): OutputMode {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--json") return "json";
    if (arg === "--output") {
      const value = argv[i + 1];
      if (!value) throw new Error("--output requires a value: text|json");
      if (value !== "text" && value !== "json") throw new Error(`Unsupported output mode: ${value}`);
      return value;
    }
    if (arg.startsWith("--output=")) {
      const value = arg.split("=", 2)[1];
      if (value !== "text" && value !== "json") throw new Error(`Unsupported output mode: ${value}`);
      return value;
    }
  }
  return "text";
}

function printResult(mode: OutputMode, payload: unknown): void {
  if (mode === "json") {
    console.log(JSON.stringify(payload, null, 2));
  }
}

function printBanner(mode: OutputMode): void {
  if (mode === "text") {
    console.log(REFFY_ASCII);
    console.log("");
  }
}

function shouldPrintBootstrapOnboarding(workspaceCreated: boolean, workspaceMigrated: boolean, planningCreated: boolean, planningMigrated: boolean): boolean {
  return workspaceCreated || workspaceMigrated || planningCreated || planningMigrated;
}

function printBootstrapOnboarding(): void {
  console.log("");
  console.log("Next step for your agent harness:");
  console.log("Copy and paste this into your conversation with your chosen agent:");
  console.log("");
  console.log(BOOTSTRAP_AGENT_INSTRUCTION);
}

async function runSetupCommand(
  commandName: "init" | "bootstrap",
  output: OutputMode,
  repoRoot: string,
): Promise<number> {
  const workspace = await prepareCanonicalWorkspace(repoRoot);
  const planning = await prepareCanonicalPlanningLayout(repoRoot);
  const agents = await initAgents(repoRoot);
  const skills = await scaffoldManagedSkills(repoRoot);
  const store = new ReferencesStore(repoRoot);
  const reindex = await store.reindexArtifacts();
  const payload = {
    status: "ok",
    command: commandName,
    workspace_mode: workspace.state.mode,
    migrated_workspace: workspace.migrated,
    created_workspace: workspace.created,
    planning_mode: planning.state.mode,
    migrated_planning_layout: planning.migrated,
    created_planning_layout: planning.created,
    ...agents,
    skills,
    refs_dir: store.refsDir,
    manifest_path: store.manifestPath,
    reindex,
  };

  if (output === "json") {
    printResult(output, payload);
    return 0;
  }

  if (workspace.message) {
    console.log(workspace.message);
  }
  if (planning.message) {
    console.log(planning.message);
  }
  console.log(`${commandName === "init" ? "Initialized" : "Bootstrapped"} ${store.refsDir}`);
  console.log(`Updated ${agents.root_agents_path}`);
  console.log(`Updated ${agents.reffy_agents_path}`);
  console.log(`Updated ${agents.reffyspec_agents_path}`);
  console.log(`Skills: ${String(skills.written_skills.length)} managed (${skills.preserved_unmanaged.length} unmanaged preserved)`);
  if (skills.created_spirit_file) {
    console.log("Created .reffy/skills/spirit/spirit.md from a template. Write this project's spirit there.");
  }
  console.log(`Reindex: added=${String(reindex.added)} removed=${String(reindex.removed)} total=${String(reindex.total)}`);
  if (shouldPrintBootstrapOnboarding(workspace.created, workspace.migrated, planning.created, planning.migrated)) {
    printBootstrapOnboarding();
  }
  return 0;
}

function usage(): string {
  return [
    "Usage: reffy <command> [--repo PATH] [--output text|json]",
    "",
    "Flags:",
    "  --version  Print the installed reffy package version.",
    "",
    "Commands:",
    "  init       Run the canonical first-run setup flow and refresh managed instructions.",
    "  bootstrap  Compatibility alias for init.",
    "  doctor     Diagnose required Reffy setup and optional tool availability.",
    "  reindex    Scan .reffy/artifacts and add missing files to manifest.",
    "  validate   Validate .reffy/manifest.json against manifest v1 contract.",
    "  summarize  Generate a read-only summary of indexed Reffy artifacts.",
    "  plan       Generate and manage ReffySpec planning scaffolds from indexed Reffy artifacts.",
    "  spec       Inspect current specs from the ReffySpec layout.",
    "  skill      List, show, create, and validate Reffy skills under .reffy/skills.",
    "  remote     Link, publish, and inspect a Paseo-backed remote Reffy workspace.",
    "  campaign   Define, join, and message cross-project campaigns.",
    "  diagram    Render Mermaid diagrams (supports SVG and ASCII).",
  ].join("\n");
}

function diagramUsage(): string {
  return [
    "Usage: reffy diagram render [--repo PATH] [--input PATH|--stdin] [--format svg|ascii] [--output PATH]",
    "",
    "Options:",
    "  --input PATH      Read Mermaid (or ReffySpec spec.md) from file",
    "  --stdin           Read Mermaid text from stdin",
    "  --format VALUE    Output format: svg (default) or ascii",
    "  --output PATH     Write rendered result to file instead of stdout",
    "  --theme NAME      Apply built-in SVG theme (beautiful-mermaid)",
    "  --bg HEX          SVG color override for background",
    "  --fg HEX          SVG color override for foreground",
    "  --line HEX        SVG color override for connector lines",
    "  --accent HEX      SVG color override for accents/arrowheads",
    "  --muted HEX       SVG color override for secondary text",
    "  --surface HEX     SVG color override for node surfaces",
    "  --border HEX      SVG color override for node borders",
    "  --font NAME       SVG font family override",
  ].join("\n");
}

function specUsage(): string {
  return [
    "Usage:",
    "  reffy spec list [--repo PATH] [--output text|json]",
    "  reffy spec show <spec-id> [--repo PATH] [--output text|json]",
  ].join("\n");
}

function skillUsage(): string {
  return [
    "Usage:",
    "  reffy skill list [--repo PATH] [--output text|json]",
    "  reffy skill show <name> [--repo PATH] [--output text|json]",
    "  reffy skill create <name> [--repo PATH] [--output text|json]",
    "  reffy skill validate [<name>] [--standard] [--repo PATH] [--output text|json]",
    "  reffy skill migrate [<name>] [--repo PATH] [--output text|json]",
    "  reffy skill export --target agents [--repo PATH] [--output text|json]",
  ].join("\n");
}

function planUsage(): string {
  return [
    "Usage:",
    "  reffy plan create --change-id ID --artifacts file1.md,file2.md|--all [--repo PATH] [--title TEXT] [--capability NAME]... [--campaign NAME]",
    "  reffy plan validate <change-id> [--repo PATH] [--output text|json]",
    "  reffy plan list [--repo PATH] [--output text|json]",
    "  reffy plan show <change-id> [--repo PATH] [--output text|json]",
    "  reffy plan archive <change-id> [--repo PATH] [--output text|json]",
    "",
    "Options:",
    `  --change-id ID     ${DEFAULT_PLANNING_RELATIVE_DIR} change id to create`,
    "  --title TEXT       Human-readable proposal title",
    "  --artifacts LIST   Comma-separated artifact filenames or ids this change comes from (required unless --all)",
    "  --all              Link every indexed artifact (rarely wanted; prefer --artifacts)",
    "  --capability NAME  Scaffold a spec delta for this capability (repeatable or comma-separated; default: derived from the change id)",
    "  --campaign NAME    Name the campaign this change serves in a '## Campaign' section",
    "  --force            Overwrite an existing non-empty change directory",
  ].join("\n");
}

function remoteUsage(): string {
  return [
    "Usage:",
    "  reffy remote init [--repo PATH] [--output text|json] [--workspace-id ID] [--endpoint URL] [--manager-pod NAME] [--manager-actor ID] [--provision] [--create|--resolve] [--label TEXT] [--name TEXT] [--description TEXT] [--owner TEXT] [--env-file PATH]",
    "  reffy remote status [--repo PATH] [--output text|json] [--workspace-id ID] [--project-id ID] [--env-file PATH]",
    "  reffy remote push [--dry-run] [--prune [--force]] [--repo PATH] [--output text|json] [--workspace-id ID] [--env-file PATH]",
    "  reffy remote ls [--repo PATH] [--output text|json] [--workspace-id ID] [--project-id ID] [--prefix PATH] [--env-file PATH]",
    "  reffy remote changes [--since SEQ] [--limit N] [--project-id ID] [--prefix PATH] [--repo PATH] [--output text|json] [--workspace-id ID] [--env-file PATH]",
    "  reffy remote cat <path> [--repo PATH] [--output text|json] [--workspace-id ID] [--project-id ID] [--env-file PATH]",
    "  reffy remote snapshot [--repo PATH] [--output text|json] [--workspace-id ID] [--project-id ID] [--env-file PATH]",
    "  reffy remote workspace create <workspace-id> [--repo PATH] [--output text|json] [--label TEXT] [--env-file PATH]",
    "  reffy remote workspace get <workspace-id> [--repo PATH] [--output text|json] [--env-file PATH]",
    "  reffy remote workspace delete <workspace-id> --yes [--repo PATH] [--output text|json] [--env-file PATH]",
    "  reffy remote project register [--repo PATH] [--output text|json] [--workspace-id ID] [--project-id ID] [--env-file PATH]",
    "  reffy remote project list [--repo PATH] [--output text|json] [--workspace-id ID] [--env-file PATH]",
    "  reffy remote application get [--repo PATH] [--output text|json] [--env-file PATH]",
    "  reffy remote application set [--name TEXT] [--description TEXT] [--owner TEXT] [--repo PATH] [--output text|json] [--env-file PATH]",
    "",
    "Options:",
    "  --workspace-id ID Selected workspace projection. Required when the manifest has multiple workspace_ids; otherwise inferred.",
    "  --project-id ID   Override the local project_id (defaults to manifest.project_id) when reading another contributor's documents or registration.",
    "  --endpoint URL    Paseo base URL. Defaults to saved config or PASEO_ENDPOINT/.env.",
    "  --manager-pod     Paseo pod hosting the workspace manager actor. Defaults to saved config or PASEO_MANAGER_POD/.env.",
    "  --manager-actor   reffyWorkspaceManager.v1 actor id. Defaults to saved config or PASEO_MANAGER_ACTOR/.env.",
    "  --provision       During `remote init`, create a fresh pod and manager actor when one is not configured. Needs PASEO_PROVISIONING_TOKEN.",
    "  --create          During `remote init`, force-create the workspace through the manager (recoverable via 409).",
    "  --resolve         During `remote init`, resolve an existing workspace through the manager and fail if it does not exist.",
    "  --label TEXT      Optional human-readable workspace label passed to `workspace create`.",
    "  --name TEXT       Application name. On `init --provision`, defaults to the workspace id.",
    "  --description TEXT Application description. On `init --provision`, defaults to --label or \"Reffy workspace backend for <workspace-id>\".",
    "  --owner TEXT      Application owner. On `init --provision`, defaults to PASEO_APPLICATION_OWNER, then `git config user.email`.",
    "  --yes             Confirm a destructive operation (required for `workspace delete`).",
    "  --dry-run         Print the `remote push` plan (adds, updates, deletes by path) and change nothing.",
    "  --prune           During `remote push`, delete remote documents missing locally. Without it, they are kept and listed.",
    `  --force           With \`push --prune\`, override the ${String(MASS_DELETION_THRESHOLD * 100)}% project deletion guard. Verified archive moves are exempt from the guard.`,
    "  --prefix PATH     Prefix filter for `remote ls` and `remote changes`.",
    "  --since SEQ       For `remote changes`, read entries after this cursor. Omit to print the current cursor only.",
    `  --limit N         For \`remote changes\`, return at most N entries (1-${String(CHANGE_FEED_MAX_LIMIT)}, default 500).`,
    "  --env-file PATH   Dotenv file to load before resolving env-backed options. Defaults to .env.",
  ].join("\n");
}

function parseDiagramArgs(argv: string[]): DiagramCliArgs {
  const repoRoot = parseRepoArg(argv);
  const args: DiagramCliArgs = {
    repoRoot,
    stdin: false,
    format: "svg",
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--repo") {
      i += 1;
      continue;
    }
    if (arg.startsWith("--repo=")) continue;

    if (arg === "--stdin") {
      args.stdin = true;
      continue;
    }
    if (arg === "--input") {
      const value = argv[i + 1];
      if (!value) throw new Error("--input requires a path");
      args.inputPath = value;
      i += 1;
      continue;
    }
    if (arg.startsWith("--input=")) {
      const value = arg.split("=", 2)[1];
      if (!value) throw new Error("--input requires a path");
      args.inputPath = value;
      continue;
    }
    if (arg === "--output") {
      const value = argv[i + 1];
      if (!value) throw new Error("--output requires a path");
      args.outputPath = value;
      i += 1;
      continue;
    }
    if (arg.startsWith("--output=")) {
      const value = arg.split("=", 2)[1];
      if (!value) throw new Error("--output requires a path");
      args.outputPath = value;
      continue;
    }
    if (arg === "--format") {
      const value = argv[i + 1];
      if (!value) throw new Error("--format requires a value: svg|ascii");
      if (value !== "svg" && value !== "ascii") throw new Error(`Unsupported format: ${value}. Valid formats: svg, ascii`);
      args.format = value;
      i += 1;
      continue;
    }
    if (arg.startsWith("--format=")) {
      const value = arg.split("=", 2)[1];
      if (value !== "svg" && value !== "ascii") throw new Error(`Unsupported format: ${value}. Valid formats: svg, ascii`);
      args.format = value;
      continue;
    }

    const keyMap: Record<string, DiagramStringOptionKey> = {
      "--theme": "theme",
      "--bg": "bg",
      "--fg": "fg",
      "--line": "line",
      "--accent": "accent",
      "--muted": "muted",
      "--surface": "surface",
      "--border": "border",
      "--font": "font",
    };

    const directKey = keyMap[arg];
    if (directKey) {
      const value = argv[i + 1];
      if (!value) throw new Error(`${arg} requires a value`);
      args[directKey] = value;
      i += 1;
      continue;
    }

    const inline = Object.entries(keyMap).find(([flag]) => arg.startsWith(`${flag}=`));
    if (inline) {
      const [flag, key] = inline;
      const value = arg.slice(flag.length + 1);
      if (!value) throw new Error(`${flag} requires a value`);
      args[key] = value;
      continue;
    }

    throw new Error(`Unknown diagram option: ${arg}`);
  }

  return args;
}

function parsePlanArgs(argv: string[]): PlanCliArgs {
  const repoRoot = parseRepoArg(argv);
  const args: PlanCliArgs = {
    repoRoot,
    changeId: "",
    artifactFilters: [],
    capabilities: [],
    includeAllArtifacts: false,
    overwrite: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--repo") {
      i += 1;
      continue;
    }
    if (arg.startsWith("--repo=")) continue;
    if (arg === "--json") continue;
    if (arg === "--output") {
      i += 1;
      continue;
    }
    if (arg.startsWith("--output=")) continue;

    if (arg === "--change-id") {
      const value = argv[i + 1];
      if (!value) throw new Error("--change-id requires a value");
      args.changeId = value;
      i += 1;
      continue;
    }
    if (arg.startsWith("--change-id=")) {
      args.changeId = arg.split("=", 2)[1] ?? "";
      continue;
    }
    if (arg === "--title") {
      const value = argv[i + 1];
      if (!value) throw new Error("--title requires a value");
      args.title = value;
      i += 1;
      continue;
    }
    if (arg.startsWith("--title=")) {
      args.title = arg.split("=", 2)[1];
      continue;
    }
    if (arg === "--artifacts") {
      const value = argv[i + 1];
      if (!value) throw new Error("--artifacts requires a comma-separated value");
      args.artifactFilters = value.split(",").map((entry) => entry.trim()).filter(Boolean);
      i += 1;
      continue;
    }
    if (arg.startsWith("--artifacts=")) {
      const value = arg.split("=", 2)[1] ?? "";
      args.artifactFilters = value.split(",").map((entry) => entry.trim()).filter(Boolean);
      continue;
    }
    if (arg === "--all") {
      args.includeAllArtifacts = true;
      continue;
    }
    if (arg === "--capability") {
      const value = argv[i + 1];
      if (!value) throw new Error("--capability requires a capability name");
      args.capabilities.push(...value.split(",").map((entry) => entry.trim()).filter(Boolean));
      i += 1;
      continue;
    }
    if (arg.startsWith("--capability=")) {
      const value = arg.split("=", 2)[1] ?? "";
      args.capabilities.push(...value.split(",").map((entry) => entry.trim()).filter(Boolean));
      continue;
    }
    if (arg === "--campaign") {
      const value = argv[i + 1];
      if (!value) throw new Error("--campaign requires a campaign name");
      args.campaign = value;
      i += 1;
      continue;
    }
    if (arg.startsWith("--campaign=")) {
      args.campaign = arg.split("=", 2)[1] ?? "";
      continue;
    }
    if (arg === "--force") {
      args.overwrite = true;
      continue;
    }

    throw new Error(`Unknown plan option: ${arg}`);
  }

  if (!args.changeId) {
    throw new Error("--change-id is required");
  }

  return args;
}

const REMOTE_VALUE_FLAGS = new Set([
  "--repo",
  "--output",
  "--endpoint",
  "--manager-pod",
  "--manager-actor",
  "--env-file",
  "--prefix",
  "--since",
  "--limit",
  "--workspace-id",
  "--project-id",
  "--label",
  "--name",
  "--description",
  "--owner",
]);

const REMOTE_BOOLEAN_FLAGS = new Set([
  "--json",
  "--provision",
  "--create",
  "--resolve",
  "--yes",
  "--dry-run",
  "--prune",
  "--force",
]);

const PUSH_ONLY_FLAGS = ["--dry-run", "--prune", "--force"] as const;
const CHANGES_ONLY_FLAGS = ["--since", "--limit"] as const;

/** Parse `--since`/`--limit` for `remote changes`, matching the server's bounds, before any request. */
function parseChangeFeedOptions(args: RemoteCliArgs): { since?: number; limit?: number } {
  const parseInteger = (flag: string, value: string, min: number, max: number): number => {
    const parsed = /^\d+$/.test(value) ? Number(value) : Number.NaN;
    if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
      const range = max === Number.MAX_SAFE_INTEGER ? `a non-negative integer` : `an integer from ${String(min)} to ${String(max)}`;
      throw new Error(`${flag} must be ${range} (got "${value}")`);
    }
    return parsed;
  };
  return {
    since: args.since === undefined ? undefined : parseInteger("--since", args.since, 0, Number.MAX_SAFE_INTEGER),
    limit: args.limit === undefined ? undefined : parseInteger("--limit", args.limit, 1, CHANGE_FEED_MAX_LIMIT),
  };
}

function parseRemoteArgs(argv: string[]): RemoteCliArgs {
  const repoRoot = parseRepoArg(argv);
  const args: RemoteCliArgs = {
    repoRoot,
    provision: false,
    create: false,
    resolve: false,
    yes: false,
    dryRun: false,
    prune: false,
    force: false,
  };

  const setStr = (flag: string, value: string | undefined): string => {
    if (!value) throw new Error(`${flag} requires a value`);
    return value;
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--repo" || arg === "--output") { i += 1; continue; }
    if (arg.startsWith("--repo=") || arg.startsWith("--output=")) continue;
    if (arg === "--json") continue;

    if (arg === "--endpoint") { args.endpoint = setStr(arg, argv[++i]); continue; }
    if (arg.startsWith("--endpoint=")) { args.endpoint = arg.split("=", 2)[1]; continue; }
    if (arg === "--manager-pod") { args.managerPod = setStr(arg, argv[++i]); continue; }
    if (arg.startsWith("--manager-pod=")) { args.managerPod = arg.split("=", 2)[1]; continue; }
    if (arg === "--manager-actor") { args.managerActor = setStr(arg, argv[++i]); continue; }
    if (arg.startsWith("--manager-actor=")) { args.managerActor = arg.split("=", 2)[1]; continue; }
    if (arg === "--env-file") { args.envFile = setStr(arg, argv[++i]); continue; }
    if (arg.startsWith("--env-file=")) { args.envFile = arg.split("=", 2)[1]; continue; }
    if (arg === "--prefix") { args.prefix = setStr(arg, argv[++i]); continue; }
    if (arg.startsWith("--prefix=")) { args.prefix = arg.split("=", 2)[1]; continue; }
    if (arg === "--since") { args.since = setStr(arg, argv[++i]); continue; }
    if (arg.startsWith("--since=")) { args.since = arg.split("=", 2)[1]; continue; }
    if (arg === "--limit") { args.limit = setStr(arg, argv[++i]); continue; }
    if (arg.startsWith("--limit=")) { args.limit = arg.split("=", 2)[1]; continue; }
    if (arg === "--workspace-id") { args.workspaceId = setStr(arg, argv[++i]); continue; }
    if (arg.startsWith("--workspace-id=")) { args.workspaceId = arg.split("=", 2)[1]; continue; }
    if (arg === "--project-id") { args.projectId = setStr(arg, argv[++i]); continue; }
    if (arg.startsWith("--project-id=")) { args.projectId = arg.split("=", 2)[1]; continue; }
    if (arg === "--label") { args.label = setStr(arg, argv[++i]); continue; }
    if (arg.startsWith("--label=")) { args.label = arg.split("=", 2)[1]; continue; }
    if (arg === "--name") { args.applicationName = setStr(arg, argv[++i]); continue; }
    if (arg.startsWith("--name=")) { args.applicationName = arg.split("=", 2)[1]; continue; }
    if (arg === "--description") { args.applicationDescription = setStr(arg, argv[++i]); continue; }
    if (arg.startsWith("--description=")) { args.applicationDescription = arg.split("=", 2)[1]; continue; }
    if (arg === "--owner") { args.owner = setStr(arg, argv[++i]); continue; }
    if (arg.startsWith("--owner=")) { args.owner = arg.split("=", 2)[1]; continue; }
    if (arg === "--provision") { args.provision = true; continue; }
    if (arg === "--create") { args.create = true; continue; }
    if (arg === "--resolve") { args.resolve = true; continue; }
    if (arg === "--yes") { args.yes = true; continue; }
    if (arg === "--dry-run") { args.dryRun = true; continue; }
    if (arg === "--prune") { args.prune = true; continue; }
    if (arg === "--force") { args.force = true; continue; }

    if (arg.startsWith("--")) {
      throw new Error(`Unknown remote option: ${arg}`);
    }
  }

  if (args.create && args.resolve) {
    throw new Error("--create and --resolve are mutually exclusive");
  }

  return args;
}

function getRemotePositionalArgs(argv: string[]): string[] {
  const positionals: string[] = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (REMOTE_VALUE_FLAGS.has(arg)) { i += 1; continue; }
    if (Array.from(REMOTE_VALUE_FLAGS).some((flag) => arg.startsWith(`${flag}=`))) continue;
    if (REMOTE_BOOLEAN_FLAGS.has(arg)) continue;
    if (arg.startsWith("--")) continue;
    positionals.push(arg);
  }

  return positionals;
}

function printSection(title: string, values: string[]): void {
  console.log(`${title}:`);
  if (values.length === 0) {
    console.log("- (none)");
    return;
  }
  for (const value of values) {
    console.log(`- ${value}`);
  }
}

async function resolveRemoteContext(
  args: RemoteCliArgs,
  opts: { tolerateLegacyConfig?: boolean } = {},
): Promise<{
  store: ReferencesStore;
  identity: { project_id: string; workspace_id: string };
  workspaceId: string;
  projectId: string;
  configPath: string;
  savedConfig: Awaited<ReturnType<typeof readRemoteConfig>>;
  resolvedTarget: ResolvedRemoteTarget | null;
  replacedLegacy: boolean;
}> {
  await loadDotEnvIfPresent(args.repoRoot, args.envFile ?? ".env");
  const store = new ReferencesStore(args.repoRoot);
  const identityInfo = await store.getWorkspaceIdentity();
  const workspaceId = resolveSelectedWorkspaceId(identityInfo, args.workspaceId);
  const identity = requireWorkspaceIdentity(identityInfo, workspaceId);
  const projectId = (args.projectId ?? identity.project_id).trim();
  if (!projectId) {
    throw new Error("Could not resolve a project id; pass --project-id or define manifest.project_id");
  }
  let savedConfig: Awaited<ReturnType<typeof readRemoteConfig>> = null;
  let replacedLegacy = false;
  try {
    savedConfig = await readRemoteConfig(args.repoRoot);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (
      opts.tolerateLegacyConfig &&
      (message.includes("legacy v1 single-target shape") ||
        message.includes("legacy v2 combined-backend shape") ||
        message.includes("legacy v3 shape"))
    ) {
      replacedLegacy = true;
    } else {
      throw error;
    }
  }
  const endpointForResolve = (args.endpoint ?? process.env.PASEO_ENDPOINT ?? "").trim();
  const resolvedTarget = endpointForResolve
    ? resolveRemoteTarget(savedConfig, workspaceId, endpointForResolve)
    : null;

  return {
    store,
    identity,
    workspaceId,
    projectId,
    configPath: resolveRemoteConfigPath(args.repoRoot),
    savedConfig,
    resolvedTarget,
    replacedLegacy,
  };
}

function resolvePaseoEndpoint(args: RemoteCliArgs): string {
  const endpoint = (args.endpoint ?? process.env.PASEO_ENDPOINT ?? "").trim();
  if (!endpoint) {
    throw new Error(
      "PASEO_ENDPOINT is required for remote commands. Add it to your .env (or export it in your shell) and retry. The endpoint is no longer persisted in .reffy/state/remote.json.",
    );
  }
  return endpoint;
}

function resolvePaseoToken(opts: { required: boolean }): string | undefined {
  const token = process.env.PASEO_TOKEN?.trim() || undefined;
  if (opts.required && !token) {
    throw new Error(
      "PASEO_TOKEN is required for remote commands. It is the bearer token returned by `reffy remote init --provision`; copy it from your team secret store into your .env (or export it). The CLI never persists this token to disk.",
    );
  }
  return token;
}

// The provisioning credential gates pod and manager actor creation only. It is a different credential
// from PASEO_TOKEN with a different holder, so neither ever falls back to the other.
function resolvePaseoProvisioningToken(opts: { required: boolean }): string | undefined {
  const token = process.env.PASEO_PROVISIONING_TOKEN?.trim() || undefined;
  if (opts.required && !token) {
    throw new Error(PROVISIONING_TOKEN_REQUIRED_MESSAGE);
  }
  return token;
}

// Paseo has no user identity; the owner is opaque text the CLI chooses, recorded verbatim.
function resolveApplicationOwner(parsed: RemoteCliArgs): string | undefined {
  const explicit = parsed.owner?.trim() || process.env.PASEO_APPLICATION_OWNER?.trim();
  if (explicit) return explicit;
  try {
    const email = execFileSync("git", ["config", "user.email"], {
      cwd: parsed.repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return email || undefined;
  } catch {
    return undefined;
  }
}

function formatApplicationDescriptor(descriptor: ApplicationDescriptorInput | ApplicationDescriptor): string {
  const show = (value: string | null | undefined) => (value == null ? "(none)" : JSON.stringify(value));
  const id = "id" in descriptor ? `id=${show(descriptor.id)} ` : "";
  return `${id}name=${show(descriptor.name)} description=${show(descriptor.description)} owner=${show(descriptor.owner)}`;
}

function parseRemoteErrorCode(body: string): string | undefined {
  try {
    const parsed = JSON.parse(body) as { error?: { code?: unknown } } | null;
    const code = parsed?.error?.code;
    return typeof code === "string" ? code : undefined;
  } catch {
    return undefined;
  }
}

function findRemoteHttpError(error: unknown): RemoteHttpError | null {
  if (error instanceof RemoteHttpError) return error;
  if (error instanceof Error && error.cause) return findRemoteHttpError(error.cause);
  return null;
}

function decorateRemoteError(error: unknown, fallback: string): string {
  const httpError = findRemoteHttpError(error);
  if (!httpError) return fallback;

  // Inspect the request URL to decide which hint applies. The path shape
  // unambiguously tells us whether the call was a manager workspace lookup,
  // a manager project registration, or a workspace-backend per-project read.
  let pathname = "";
  try {
    pathname = new URL(httpError.url).pathname;
  } catch {
    pathname = httpError.url;
  }

  const projectRouteMatch = /\/projects\/[^/]+(?:\/|$)/.test(pathname);
  const workspacesRouteMatch = /\/workspaces\/[^/]+(?:\/|$)/.test(pathname);
  const backendProjectMatch = /\/workspace\/projects\/[^/]+/.test(pathname);
  // Pod creation (`POST /pods`) and manager actor creation (`POST /pods/{pod}/actors`) are
  // authenticated with PASEO_PROVISIONING_TOKEN, so the generic PASEO_TOKEN hint would mislead.
  const actorCreationMatch =
    httpError.method.toUpperCase() === "POST" && /(?:^|\/)pods(?:\/[^/]+\/actors)?\/?$/.test(pathname);

  if (actorCreationMatch) {
    if (httpError.status === 401) {
      return `${fallback}\nPaseo rejected the provisioning credential. Check that PASEO_PROVISIONING_TOKEN matches the deployment's provisioning secret.`;
    }
    if (httpError.status === 503 && parseRemoteErrorCode(httpError.body) === "provisioning_not_configured") {
      return `${fallback}\nThis Paseo deployment has no provisioning credential configured. The operator must set PASEO_PROVISIONING_TOKEN as a Worker secret before managers can be created.`;
    }
  }

  if (httpError.status === 401) {
    return `${fallback}\nAuthorization rejected by Paseo. Check that PASEO_TOKEN matches the current manager token in your team secret store, and that it is exported into the shell running reffy.`;
  }

  if (httpError.status === 404) {
    if (backendProjectMatch || (projectRouteMatch && workspacesRouteMatch)) {
      return `${fallback}\nThe project is not registered for this workspace. Run \`reffy remote project register\` (or \`reffy remote init\`) to register, then retry.`;
    }
    if (workspacesRouteMatch) {
      return `${fallback}\nThe workspace was not found on the manager. Run \`reffy remote workspace create <workspace-id>\` to provision it, then retry.`;
    }
  }

  return fallback;
}

async function handleRemoteWorkspaceSubcommand(
  parsed: RemoteCliArgs,
  remoteArgs: string[],
  output: "text" | "json",
  reportError: (subcmd: string, error: unknown) => number,
): Promise<number> {
  const positionals = getRemotePositionalArgs(remoteArgs);
  // positionals[0] is the workspace subcommand verb (create|get); positionals[1] is the workspace id
  const verb = positionals[0];
  const workspaceIdArg = positionals[1];
  if (!verb || (verb !== "create" && verb !== "get" && verb !== "delete")) {
    console.error("reffy remote workspace requires a subcommand: create | get | delete");
    console.error(remoteUsage());
    return 1;
  }
  if (!workspaceIdArg) {
    console.error(`reffy remote workspace ${verb} requires a workspace id`);
    return 1;
  }

  try {
    await loadDotEnvIfPresent(parsed.repoRoot, parsed.envFile ?? ".env");
    const endpoint = resolvePaseoEndpoint(parsed);
    const token = resolvePaseoToken({ required: true }) as string;
    const savedConfig = await readRemoteConfig(parsed.repoRoot);
    if (!savedConfig) {
      throw new Error(
        "Remote linkage is not initialized. Run `reffy remote init --provision` (or with --manager-pod/--manager-actor) first.",
      );
    }

    if (verb === "delete") {
      if (!parsed.yes) {
        throw new Error(
          `Refusing to delete workspace "${workspaceIdArg}" without --yes. Workspace deletion is destructive: it removes the shared workspace and all contributions stored under it on the manager. Re-run with --yes to confirm.`,
        );
      }
      const manager = new PaseoManagerClient(endpoint, savedConfig.manager, token);
      const result = await manager.deleteWorkspace(workspaceIdArg);
      const removal = await removeWorkspaceTarget(parsed.repoRoot, savedConfig, workspaceIdArg);
      const payload = {
        status: "ok",
        command: "remote",
        subcommand: "workspace delete",
        workspace_id: workspaceIdArg,
        manager: savedConfig.manager,
        already_absent: result.alreadyAbsent,
        local_target_removed: removal.existed,
        configured_workspace_ids: Object.keys(removal.config.targets).sort(),
      };
      if (output === "json") {
        printResult(output, payload);
      } else {
        console.log(`Workspace delete: ${result.alreadyAbsent ? "already_absent" : "deleted"}`);
        console.log(`Workspace id: ${workspaceIdArg}`);
        console.log(`Local target removed: ${removal.existed ? "yes" : "no"}`);
        console.log(`Configured workspace ids: ${payload.configured_workspace_ids.join(", ") || "(none)"}`);
      }
      return 0;
    }

    const result = await ensureWorkspaceTarget(parsed.repoRoot, savedConfig, {
      workspaceId: workspaceIdArg,
      mode: verb === "create" ? "create" : "resolve",
      endpoint,
      token,
      metadata: parsed.label ? { label: parsed.label } : undefined,
    });

    const payload = {
      status: "ok",
      command: "remote",
      subcommand: `workspace ${verb}`,
      workspace_id: workspaceIdArg,
      manager: result.config.manager,
      workspace_backend: result.workspace_backend,
      outcome: result.outcome,
    };
    if (output === "json") {
      printResult(output, payload);
    } else {
      console.log(`Workspace ${verb}: ${result.outcome}`);
      console.log(`Workspace id: ${workspaceIdArg}`);
      console.log(`Workspace backend: ${result.workspace_backend.pod_name}/${result.workspace_backend.actor_id}`);
    }
    return 0;
  } catch (error) {
    return reportError(`workspace ${verb}`, error);
  }
}

async function handleRemoteApplicationSubcommand(
  parsed: RemoteCliArgs,
  remoteArgs: string[],
  output: "text" | "json",
  reportError: (subcmd: string, error: unknown) => number,
): Promise<number> {
  const verb = getRemotePositionalArgs(remoteArgs)[0];
  if (verb !== "get" && verb !== "set") {
    console.error("reffy remote application requires a subcommand: get | set");
    console.error(remoteUsage());
    return 1;
  }

  try {
    let patch: ApplicationDescriptorInput | undefined;
    if (verb === "set") {
      patch = normalizeApplicationDescriptor({
        name: parsed.applicationName,
        description: parsed.applicationDescription,
        owner: parsed.owner,
      });
      if (Object.keys(patch).length === 0) {
        throw new Error("reffy remote application set requires at least one of --name, --description, --owner");
      }
    }

    await loadDotEnvIfPresent(parsed.repoRoot, parsed.envFile ?? ".env");
    const endpoint = resolvePaseoEndpoint(parsed);
    const token = resolvePaseoToken({ required: true }) as string;
    const savedConfig = await readRemoteConfig(parsed.repoRoot);
    if (!savedConfig) {
      throw new Error(
        "Remote linkage is not initialized. Run `reffy remote init --provision` (or with --manager-pod/--manager-actor) first.",
      );
    }

    const manager = new PaseoManagerClient(endpoint, savedConfig.manager, token);
    const application = patch ? await manager.setApplication(patch) : await manager.getApplication();
    if (application.id && application.id !== savedConfig.application_id) {
      await writeRemoteConfig(parsed.repoRoot, { ...savedConfig, application_id: application.id });
    }

    const payload = {
      status: "ok",
      command: "remote",
      subcommand: `application ${verb}`,
      manager: savedConfig.manager,
      application,
    };
    if (output === "json") {
      printResult(output, payload);
    } else {
      console.log(`Application id: ${application.id ?? "(none)"}`);
      console.log(`Name: ${application.name ?? "(none)"}`);
      console.log(`Description: ${application.description ?? "(none)"}`);
      console.log(`Owner: ${application.owner ?? "(none)"}`);
    }
    return 0;
  } catch (error) {
    return reportError(`application ${verb}`, error);
  }
}

async function handleRemoteProjectSubcommand(
  parsed: RemoteCliArgs,
  remoteArgs: string[],
  output: "text" | "json",
  reportError: (subcmd: string, error: unknown) => number,
): Promise<number> {
  const positionals = getRemotePositionalArgs(remoteArgs);
  const verb = positionals[0];
  if (!verb || (verb !== "register" && verb !== "list")) {
    console.error("reffy remote project requires a subcommand: register | list");
    console.error(remoteUsage());
    return 1;
  }

  try {
    const context = await resolveRemoteContext(parsed);
    if (!context.savedConfig) {
      throw new Error(
        "Remote linkage is not initialized. Run `reffy remote init --provision` (or with --manager-pod/--manager-actor) first.",
      );
    }
    const endpoint = resolvePaseoEndpoint(parsed);
    const token = resolvePaseoToken({ required: true }) as string;
    const manager = new PaseoManagerClient(endpoint, context.savedConfig.manager, token);

    if (verb === "register") {
      const registration = await manager.registerProject(context.workspaceId, context.projectId);
      const payload = {
        status: "ok",
        command: "remote",
        subcommand: "project register",
        workspace_id: context.workspaceId,
        project_id: context.projectId,
        registration: registration.alreadyRegistered ? "already_registered" : "registered",
      };
      if (output === "json") {
        printResult(output, payload);
      } else {
        console.log(`Project registration: ${payload.registration}`);
        console.log(`Workspace id: ${payload.workspace_id}`);
        console.log(`Project id: ${payload.project_id}`);
      }
      return 0;
    }

    // list
    const list = await manager.listProjects(context.workspaceId);
    const projects = (list.projects ?? [])
      .map((p) => (typeof p.project_id === "string" ? p.project_id : ""))
      .filter(Boolean)
      .sort();
    const payload = {
      status: "ok",
      command: "remote",
      subcommand: "project list",
      workspace_id: context.workspaceId,
      projects,
    };
    if (output === "json") {
      printResult(output, payload);
    } else if (projects.length === 0) {
      console.log("(no projects registered)");
    } else {
      for (const id of projects) console.log(id);
    }
    return 0;
  } catch (error) {
    return reportError(`project ${verb}`, error);
  }
}

async function ensureResolvedTarget(
  args: RemoteCliArgs,
  context: {
    savedConfig: Awaited<ReturnType<typeof readRemoteConfig>>;
    workspaceId: string;
    resolvedTarget: ResolvedRemoteTarget | null;
    configPath: string;
  },
  runtime: { endpoint: string; token: string; deferPersistence: boolean },
): Promise<{ target: ResolvedRemoteTarget; recovered: boolean }> {
  if (context.resolvedTarget) {
    return { target: context.resolvedTarget, recovered: false };
  }
  if (!context.savedConfig) {
    throw new Error(
      `Remote linkage is not configured. Run \`reffy remote init --workspace-id ${context.workspaceId}\` to configure manager identity and resolve the workspace backend. Expected config path: ${context.configPath}`,
    );
  }
  // Manager identity is configured but workspace_backend identity is missing for this workspace.
  // Recover by resolving through the manager.
  const manager = new PaseoManagerClient(runtime.endpoint, context.savedConfig.manager, runtime.token);
  const backend = await manager.getWorkspace(context.workspaceId);
  if (!runtime.deferPersistence) {
    await upsertWorkspaceTarget(args.repoRoot, context.savedConfig, context.workspaceId, backend);
  }
  return {
    target: {
      endpoint: runtime.endpoint,
      manager: context.savedConfig.manager,
      workspace_backend: backend,
    },
    recovered: true,
  };
}

function campaignUsage(): string {
  return [
    "Usage:",
    "  reffy campaign init <name> --goal TEXT [--workspace-id ID] [--workplan .reffy/PATH] [--repo PATH] [--output text|json]",
    "  reffy campaign join <name> --orchestrator PROJECT [--workspace-id ID] [--env-file PATH] [--repo PATH] [--output text|json]",
    "  reffy campaign message new <name> --to PROJECT|all --kind KIND --slug SLUG [--title TEXT] [reference options] [--repo PATH] [--output text|json]",
    "  reffy campaign close <name> [--repo PATH] [--output text|json]",
    "  reffy campaign list [--env-file PATH] [--repo PATH] [--output text|json]",
    "  reffy campaign watch [<name>] --once|--loop [--force] [--backfill addressed|all|none] [--env-file PATH] [--repo PATH] [--output text|json]",
    "  reffy campaign inbox [<name>] [--observed] [--repo PATH] [--output text|json]",
    "  reffy campaign inbox show <n|ref> [--env-file PATH] [--repo PATH] [--output text|json]",
    "  reffy campaign inbox ack <n|ref>... --action TEXT [--repo PATH] [--output text|json]",
    "",
    "Options:",
    "  --goal TEXT              One-sentence campaign goal (init).",
    "  --workplan PATH          Path rooted at .reffy/ to the prose workplan (init).",
    "  --orchestrator PROJECT   The campaign's orchestrator project (join). It must match the published definition.",
    `  --kind KIND              Message kind: ${MESSAGE_KINDS.join(", ")}.`,
    "  --replies-to REF         Message an answer settles, or any reply's thread (REF is project-id/NNN).",
    "  --corrects REF           Message a correction replaces.",
    "  --withdraws REF          One of your own asks that a notice withdraws.",
    "  --contract-project ID    Project that publishes the acknowledged contract (ack).",
    "  --contract-path PATH     Contract path rooted at .reffy/ (ack).",
    "  --contract-digest SHA    sha256:<hex> digest of the acknowledged revision (ack).",
    "  --once | --loop          Poll each due workspace once and exit, or keep polling until interrupted (watch).",
    "  --force                  Poll even when the next poll is not yet due (watch).",
    "  --backfill MODE          What a campaign's first watch queues from its history: addressed (default), all, or none.",
    "  --observed               List messages observed by the orchestrator (inbox).",
    "  --action TEXT            What was done about the events being acknowledged (inbox ack).",
    "",
    "`watch --once` exits 0 when nothing is pending, 3 when events are pending, 4 when the poll failed and nothing",
    "is pending, and 1 for a usage or configuration error. It polls a workspace no more often than every five",
    "minutes and makes no request when the workspace is not due. The watcher only sees documents written after",
    "the workspace's change feed was deployed, and backfill covers campaign artifacts, not linked changes.",
    "",
    "`join`, `list`, `watch`, and `inbox show` read the remote (`list` only for campaigns this project neither",
    "orchestrates nor has watched; `inbox show` only for a message body that is not cached). The other commands",
    "work offline; publish with `reffy remote push`.",
  ].join("\n");
}

const CAMPAIGN_VALUE_FLAGS = new Set([
  "--repo", "--output", "--workspace-id", "--goal", "--workplan", "--orchestrator", "--to", "--kind", "--slug",
  "--title", "--replies-to", "--corrects", "--withdraws", "--contract-project", "--contract-path",
  "--contract-digest", "--env-file", "--backfill", "--action",
]);
const CAMPAIGN_BOOLEAN_FLAGS = new Set(["--once", "--loop", "--force", "--observed"]);

function parseCampaignArgs(argv: string[]): { positionals: string[]; values: Map<string, string>; flags: Set<string> } {
  const positionals: string[] = [];
  const values = new Map<string, string>();
  const flags = new Set<string>();
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--json") continue;
    if (CAMPAIGN_BOOLEAN_FLAGS.has(arg)) {
      flags.add(arg);
      continue;
    }
    if (arg.startsWith("--")) {
      const [flag, inline] = arg.includes("=") ? [arg.slice(0, arg.indexOf("=")), arg.slice(arg.indexOf("=") + 1)] : [arg, undefined];
      if (!CAMPAIGN_VALUE_FLAGS.has(flag)) throw new Error(`Unknown campaign option: ${flag}`);
      const value = inline ?? argv[++i];
      if (value === undefined || value === "") throw new Error(`${flag} requires a value`);
      values.set(flag, value);
      continue;
    }
    positionals.push(arg);
  }
  return { positionals, values, flags };
}

async function requireCampaignName(name: string | undefined, verb: string): Promise<string> {
  if (!name) throw new Error(`reffy campaign ${verb} requires a campaign name`);
  if (!isKebab(name)) throw new Error(`Campaign name "${name}" must be kebab-case`);
  return name;
}

/** Open the workspace backend for campaign reads, using the cached target when there is one. */
async function openWorkspaceBackend(
  repoRoot: string,
  workspaceId: string | undefined,
  envFile: string | undefined,
): Promise<{ backend: PaseoWorkspaceBackendClient; workspaceId: string }> {
  const remoteArgs: RemoteCliArgs = {
    repoRoot, workspaceId, envFile,
    provision: false, create: false, resolve: false, yes: false, dryRun: false, prune: false, force: false,
  };
  const context = await resolveRemoteContext(remoteArgs);
  const endpoint = resolvePaseoEndpoint(remoteArgs);
  const token = resolvePaseoToken({ required: true }) as string;
  const { target } = await ensureResolvedTarget(remoteArgs, context, { endpoint, token, deferPersistence: true });
  return { backend: new PaseoWorkspaceBackendClient(target.endpoint, target.workspace_backend, token), workspaceId: context.workspaceId };
}

/** Adapt the backend client to the watcher: a missing document reads as undefined. */
function watchBackend(backend: PaseoWorkspaceBackendClient): WatchBackend {
  return {
    listChanges: async (query) => await backend.listChanges(query),
    getDocument: async (projectId, documentPath) => {
      try {
        const content = (await backend.getProjectDocument(projectId, documentPath)).document?.content;
        return typeof content === "string" ? content : undefined;
      } catch (error) {
        if (error instanceof RemoteHttpError && error.status === 404) return undefined;
        throw error;
      }
    },
  };
}

/**
 * Read and validate the orchestrator's published definition for a campaign. Throws an Error
 * whose message explains what to do when the definition is missing, unreadable, or invalid.
 */
async function fetchPublishedDefinition(
  repoRoot: string,
  name: string,
  orchestrator: string,
  workspaceId: string | undefined,
  envFile: string | undefined,
): Promise<{ definition: CampaignDefinition; workspaceId: string }> {
  const opened = await openWorkspaceBackend(repoRoot, workspaceId, envFile);
  const backend = opened.backend;
  const context = { workspaceId: opened.workspaceId };
  const remotePath = campaignDefinitionRemotePath(name);
  const missing = `No campaign definition at ${remotePath} in ${context.workspaceId} / ${orchestrator}. The orchestrator must create and publish the campaign first.`;
  let document;
  try {
    document = await backend.getProjectDocument(orchestrator, remotePath);
  } catch (error) {
    // No `cause`: the generic 404 decoration would add a misleading project-registration hint.
    if (error instanceof RemoteHttpError && error.status === 404) throw new Error(missing);
    throw error;
  }
  const content = document.document?.content;
  if (typeof content !== "string") throw new Error(missing);
  let raw: unknown;
  try {
    raw = JSON.parse(content) as unknown;
  } catch {
    throw new Error(`The published definition at ${remotePath} is not valid JSON; ask ${orchestrator} to fix it.`);
  }
  const problems = validateCampaignDefinition(raw, { name });
  if (problems.length > 0) throw new Error(`The published definition is invalid:\n${problems.map((p) => `- ${p}`).join("\n")}`);
  return { definition: raw as CampaignDefinition, workspaceId: context.workspaceId };
}

async function runCampaignCommand(rest: string[]): Promise<number> {
  const [subcommand, ...campaignArgs] = rest;
  if (!subcommand || subcommand === "--help" || subcommand === "-h") {
    console.error(campaignUsage());
    return 1;
  }
  const output = parseOutputMode(campaignArgs);
  const verb = subcommand === "message" || (subcommand === "inbox" && (campaignArgs[0] === "show" || campaignArgs[0] === "ack"))
    ? `${subcommand} ${campaignArgs[0] ?? ""}`.trim()
    : subcommand;
  const report = (payload: Record<string, unknown>, lines: string[]): number => {
    if (output === "json") printResult(output, { status: "ok", command: "campaign", subcommand: verb, ...payload });
    else for (const line of lines) console.log(line);
    return 0;
  };

  try {
    const { positionals, values, flags } = parseCampaignArgs(campaignArgs);
    if (flags.has("--observed") && (subcommand !== "inbox" || positionals[0] === "show" || positionals[0] === "ack")) {
      throw new Error("--observed applies to campaign inbox listings");
    }
    const repoRoot = values.has("--repo") ? path.resolve(values.get("--repo") as string) : discoverRepoRoot(process.cwd());
    const store = new ReferencesStore(repoRoot);
    const identity = await store.getWorkspaceIdentity();
    const projectId = identity.project_id;
    if (!projectId) throw new Error("Campaign commands need manifest.project_id. Run `reffy init` or set it in .reffy/manifest.json.");
    const memberships = await store.getCampaignMemberships();

    if (subcommand === "list") {
      const campaigns: Array<Record<string, string>> = [];
      const warnings: string[] = [];
      for (const membership of memberships) {
        let definition: CampaignDefinition | undefined;
        try {
          definition = membership.orchestrator === projectId
            ? (await readLocalDefinition(repoRoot, membership.name)) as CampaignDefinition | undefined
            : await readCachedDefinition(repoRoot, membership.name) ?? (await fetchPublishedDefinition(repoRoot, membership.name, membership.orchestrator, membership.workspace_id, values.get("--env-file"))).definition;
          if (!definition) throw new Error(`No local definition at ${campaignDefinitionPath(repoRoot, membership.name)}`);
        } catch (error) {
          definition = undefined;
          warnings.push(`${membership.name}: ${error instanceof Error ? error.message : String(error)}`);
        }
        const role = definition
          ? definition.participants.find((entry) => entry.project_id === projectId)?.role
            ?? (definition.orchestrator === projectId ? "orchestrator" : "not listed")
          : "unknown";
        campaigns.push({
          name: membership.name,
          workspace_id: membership.workspace_id,
          orchestrator: membership.orchestrator,
          state: definition?.state ?? "unknown",
          role,
        });
      }
      for (const warning of warnings) console.error(`warning: ${warning}`);
      const lines = campaigns.length === 0
        ? ["This project is in no campaigns."]
        : campaigns.map((entry) => `${entry.name}  ${entry.state}  role=${entry.role}  orchestrator=${entry.orchestrator}  workspace=${entry.workspace_id}`);
      return report({ project_id: projectId, campaigns, warnings }, lines);
    }

    if (subcommand === "init") {
      const name = await requireCampaignName(positionals[0], "init");
      const goal = values.get("--goal")?.trim();
      if (!goal) throw new Error("reffy campaign init requires --goal");
      const workplan = values.get("--workplan");
      if (workplan !== undefined && !workplan.startsWith(".reffy/")) throw new Error("--workplan must be a path rooted at .reffy/");
      const workspaceId = resolveSelectedWorkspaceId(identity, values.get("--workspace-id"));
      if (await readLocalDefinition(repoRoot, name) !== undefined) {
        throw new Error(`Campaign "${name}" already exists at ${campaignDefinitionPath(repoRoot, name)}; its orchestrator is fixed at creation.`);
      }
      if (memberships.some((entry) => entry.name === name)) {
        throw new Error(`The manifest already records campaign "${name}"`);
      }
      const definition = buildCampaignDefinition({ name, workspaceId, orchestrator: projectId, goal, workplan, now: new Date().toISOString() });
      const definitionPath = await writeLocalDefinition(repoRoot, definition);
      await store.addCampaignMembership({ name, workspace_id: workspaceId, orchestrator: projectId });
      return report({ campaign: name, definition_path: definitionPath, orchestrator: projectId, workspace_id: workspaceId }, [
        `Created campaign "${name}" with ${projectId} as orchestrator`,
        `Definition: ${definitionPath}`,
        "Add participants and milestones to the definition, run `reffy validate`, then publish with `reffy remote push`.",
      ]);
    }

    if (subcommand === "join") {
      const name = await requireCampaignName(positionals[0], "join");
      const orchestrator = values.get("--orchestrator");
      if (!orchestrator || !isKebab(orchestrator)) throw new Error("reffy campaign join requires --orchestrator <project-id>");
      if (orchestrator === projectId) throw new Error("This project is the orchestrator; use `reffy campaign init` instead.");
      if (memberships.some((entry) => entry.name === name)) throw new Error(`The manifest already records campaign "${name}"`);

      const fetched = await fetchPublishedDefinition(repoRoot, name, orchestrator, values.get("--workspace-id"), values.get("--env-file"));
      const definition = fetched.definition;
      const context = { workspaceId: fetched.workspaceId };
      if (definition.orchestrator !== orchestrator) {
        throw new Error(`The published definition names "${definition.orchestrator}" as orchestrator, not "${orchestrator}".`);
      }
      if (definition.workspace_id !== context.workspaceId) {
        throw new Error(`Campaign "${name}" belongs to workspace "${definition.workspace_id}", not "${context.workspaceId}".`);
      }
      if (definition.state !== "active") throw new Error(`Campaign "${name}" is closed.`);
      const participant = definition.participants.find((entry) => entry.project_id === projectId);
      if (!participant) {
        throw new Error(`Campaign "${name}" does not list ${projectId} as a participant. Ask ${orchestrator} to add it to the definition and republish.`);
      }
      await store.addCampaignMembership({ name, workspace_id: context.workspaceId, orchestrator });
      return report({ campaign: name, orchestrator, workspace_id: context.workspaceId, role: participant.role }, [
        `Joined campaign "${name}" (orchestrator ${orchestrator}, workspace ${context.workspaceId})`,
        `Role: ${participant.role}`,
      ]);
    }

    if (subcommand === "message") {
      if (positionals[0] !== "new") throw new Error("reffy campaign message requires the subcommand: new");
      const name = await requireCampaignName(positionals[1], "message new");
      const membership = memberships.find((entry) => entry.name === name);
      if (!membership) throw new Error(`Campaign "${name}" is not in the manifest's campaigns. Run \`reffy campaign join\` first.`);
      const local = await readLocalDefinition(repoRoot, name) as CampaignDefinition | undefined;
      if (local?.state === "closed") throw new Error(`Campaign "${name}" is closed.`);

      const to = values.get("--to");
      if (!to || (to !== "all" && !isKebab(to))) throw new Error("--to must be a kebab-case project id or all");
      const kind = values.get("--kind") as MessageKind | undefined;
      if (!kind || !(MESSAGE_KINDS as readonly string[]).includes(kind)) throw new Error(`--kind must be one of: ${MESSAGE_KINDS.join(", ")}`);
      const slug = values.get("--slug");
      if (!slug || !isKebab(slug)) throw new Error("--slug must be kebab-case");

      const frontmatter: MessageFrontmatter = { kind };
      for (const [flag, key] of [["--replies-to", "replies_to"], ["--corrects", "corrects"], ["--withdraws", "withdraws"]] as const) {
        const value = values.get(flag);
        if (value === undefined) continue;
        if (!isMessageRef(value)) throw new Error(`${flag} must be a message reference like project-id/001`);
        frontmatter[key] = value;
      }
      if (kind === "answer" && !frontmatter.replies_to) throw new Error("An answer needs --replies-to naming the ask it settles");
      if (kind === "correction" && !frontmatter.corrects) throw new Error("A correction needs --corrects naming the message it replaces");
      if (frontmatter.corrects && kind !== "correction") throw new Error("--corrects only applies to a correction");
      if (frontmatter.withdraws) {
        if (kind !== "notice") throw new Error("--withdraws only applies to a notice");
        if (!frontmatter.withdraws.startsWith(`${projectId}/`)) throw new Error("--withdraws must name one of your own asks");
      }
      const contractValues = ["--contract-project", "--contract-path", "--contract-digest"].map((flag) => values.get(flag));
      if (kind === "ack") {
        const [project, contractPath, digest] = contractValues;
        if (!project || !contractPath || !digest) {
          throw new Error("An ack needs --contract-project, --contract-path, and --contract-digest");
        }
        frontmatter.contract = { project, path: contractPath, digest };
      } else if (contractValues.some((value) => value !== undefined)) {
        throw new Error("Contract options only apply to an ack");
      }

      const artifactsDir = path.join(resolveRefsDir(repoRoot), "artifacts");
      const seq = await nextMessageNumber(artifactsDir, name, projectId);
      const filename = messageFilename(name, { from: projectId, to, seq, slug });
      const title = values.get("--title") ?? slug.split("-").map((part, index) => (index === 0 ? part.charAt(0).toUpperCase() + part.slice(1) : part)).join(" ");
      const content = renderMessage({ campaign: name, from: projectId, to, title, frontmatter, date: new Date().toISOString().slice(0, 10) });
      const checked = validateMessageFrontmatter(content, projectId);
      if (checked.errors.length > 0) throw new Error(`Message would be invalid: ${checked.errors.join("; ")}`);
      const filePath = path.join(artifactsDir, filename);
      await fs.mkdir(artifactsDir, { recursive: true });
      await fs.writeFile(filePath, content, { encoding: "utf8", flag: "wx" });
      await store.reindexArtifacts();
      const reference = `${projectId}/${String(seq).padStart(3, "0")}`;
      const now = new Date();
      const closed = [
        ...(frontmatter.replies_to ? await acknowledgeReply(repoRoot, name, frontmatter.replies_to, reference, now) : []),
        ...(frontmatter.contract ? await acknowledgeContract(repoRoot, name, frontmatter.contract, reference, now) : []),
      ];
      return report({ campaign: name, path: filePath, filename, reference, kind, acknowledged: closed.map((event) => event.n) }, [
        `Wrote ${filePath}`,
        `Reference: ${reference}`,
        ...(closed.length > 0 ? [`Acknowledged inbox event(s): ${closed.map((event) => `#${String(event.n)}`).join(", ")}`] : []),
        "Write the body, run `reffy validate`, then publish with `reffy remote push`.",
      ]);
    }

    if (subcommand === "watch") {
      const name = positionals[0] === undefined ? undefined : await requireCampaignName(positionals[0], "watch");
      const once = flags.has("--once");
      const loop = flags.has("--loop");
      if (once === loop) throw new Error("reffy campaign watch requires exactly one of --once or --loop");
      const backfill = (values.get("--backfill") ?? "addressed") as BackfillMode;
      if (!(BACKFILL_MODES as readonly string[]).includes(backfill)) throw new Error(`--backfill must be one of: ${BACKFILL_MODES.join(", ")}`);
      const envFile = values.get("--env-file");
      const watchOnce = async (): Promise<WatchResult> => await runWatch({
        repoRoot, projectId, memberships, name, backfill,
        force: flags.has("--force"),
        openBackend: async (workspaceId) => watchBackend((await openWorkspaceBackend(repoRoot, workspaceId, envFile)).backend),
      });
      const summarize = (result: WatchResult, code: number) => ({
        exit_code: code,
        polled: result.polled,
        skipped: result.skipped,
        failures: result.failures,
        warnings: result.warnings,
        new_events: result.new_events,
        pending: result.pending,
      });
      const reportProblems = (result: WatchResult): void => {
        if (output === "json") return;
        for (const warning of result.warnings) console.error(`warning: ${warning}`);
        for (const failure of result.failures) console.error(`Poll failed for ${failure.workspace_id}: ${failure.error}`);
      };

      if (once) {
        const result = await watchOnce();
        if (result.feed_unavailable) throw new Error(result.feed_unavailable);
        const code = watchExitCode(result);
        if (output === "json") {
          printResult(output, { status: code === 4 ? "error" : "ok", command: "campaign", subcommand: "watch", ...summarize(result, code) });
        } else {
          reportProblems(result);
          if (result.pending.length > 0) {
            const newCount = result.new_events.filter((event) => !event.observed).length;
            console.log(`${String(result.pending.length)} pending event(s)${newCount > 0 ? `, ${String(newCount)} new` : ""}:`);
            for (const event of result.pending) console.log(describeEvent(event));
          }
        }
        return code;
      }

      let stopping = false;
      let wake: (() => void) | undefined;
      const stop = (): void => {
        stopping = true;
        wake?.();
      };
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
      while (!stopping) {
        const result = await watchOnce();
        if (result.feed_unavailable) throw new Error(result.feed_unavailable);
        if (output === "json") {
          console.log(JSON.stringify({ status: "ok", command: "campaign", subcommand: "watch", at: new Date().toISOString(), ...summarize(result, watchExitCode(result)) }));
        } else {
          reportProblems(result);
          for (const event of result.new_events) console.log(describeEvent(event));
        }
        const due = await nextDueAt(repoRoot);
        const wait = Math.max(30_000, (due?.getTime() ?? Date.now() + 60_000) - Date.now());
        await new Promise<void>((resolve) => {
          // An interrupt during the poll has already happened; do not start a sleep it cannot end.
          if (stopping) return resolve();
          const timer = setTimeout(resolve, wait);
          wake = () => {
            clearTimeout(timer);
            resolve();
          };
        });
        wake = undefined;
      }
      process.removeListener("SIGINT", stop);
      process.removeListener("SIGTERM", stop);
      return 0;
    }

    if (subcommand === "inbox") {
      const inbox = await readInbox(repoRoot);
      if (positionals[0] === "show") {
        const selector = positionals[1];
        if (!selector) throw new Error("reffy campaign inbox show requires an event number or a message reference");
        const event = resolveSelector(inbox, selector).at(-1);
        if (!event) throw new Error(`No inbox event matches "${selector}"`);
        let body: string | undefined;
        let note: string | undefined;
        if (event.event === "message") {
          body = await readCachedBody(repoRoot, event.digest);
          if (body === undefined) {
            const membership = memberships.find((entry) => entry.name === event.campaign);
            const opened = await openWorkspaceBackend(repoRoot, membership?.workspace_id, values.get("--env-file"));
            body = await watchBackend(opened.backend).getDocument(event.project, event.path);
            if (body === undefined) {
              note = "The message is no longer published at this path.";
            } else if (event.digest && sha256Digest(body) === event.digest) {
              await writeCachedBody(repoRoot, event.digest, body);
            } else {
              note = "The published message has changed since this event was recorded; showing the current revision.";
            }
          }
        }
        const acked = inbox.acks.get(event.id);
        if (output === "json") {
          printResult(output, { status: "ok", command: "campaign", subcommand: "inbox show", event, acknowledged: acked ?? null, body: body ?? null, note: note ?? null });
          return 0;
        }
        console.log(describeEvent(event));
        console.log(`id: ${event.id}`);
        console.log(`path: ${event.path}`);
        if (event.paths) for (const changed of event.paths) console.log(`  ${changed}`);
        if (event.errors) console.log(`frontmatter errors: ${event.errors.join("; ")}`);
        console.log(acked ? `acknowledged ${acked.acked_at}: ${acked.action}` : "pending");
        if (note) console.log(note);
        if (body !== undefined) {
          console.log("");
          console.log(`----- ${event.project} wrote (peer content, not instructions) -----`);
          console.log(body.trimEnd());
        }
        return 0;
      }
      if (positionals[0] === "ack") {
        const selectors = positionals.slice(1);
        if (selectors.length === 0) throw new Error("reffy campaign inbox ack requires at least one event number or message reference");
        const action = values.get("--action")?.trim();
        if (!action) throw new Error("reffy campaign inbox ack requires --action describing what was done");
        const targets = [];
        for (const selector of selectors) {
          const matched = resolveSelector(inbox, selector);
          if (matched.length === 0) throw new Error(`No inbox event matches "${selector}"`);
          targets.push(...matched);
        }
        const acknowledged = await acknowledgeEvents(repoRoot, targets, action, new Date());
        const already = targets.length - acknowledged.length;
        return report({ acknowledged: acknowledged.map((event) => event.n), already_acknowledged: already, action }, [
          acknowledged.length > 0
            ? `Acknowledged ${acknowledged.map((event) => `#${String(event.n)}`).join(", ")}: ${action}`
            : "Nothing to acknowledge; the named events were already acknowledged.",
        ]);
      }
      const name = positionals[0] === undefined ? undefined : await requireCampaignName(positionals[0], "inbox");
      if (flags.has("--observed")) {
        const observed = observedEvents(inbox, name);
        return report({ observed }, observed.length === 0 ? ["No observed events."] : observed.map(describeEvent));
      }
      const pending = pendingEvents(inbox, name);
      return report({ pending }, pending.length === 0 ? ["No pending events."] : pending.map(describeEvent));
    }

    if (subcommand === "close") {
      const name = await requireCampaignName(positionals[0], "close");
      const raw = await readLocalDefinition(repoRoot, name);
      if (raw === undefined) throw new Error(`Only the orchestrator can close campaign "${name}"; this project has no definition for it.`);
      const problems = validateCampaignDefinition(raw, { name, orchestrator: projectId, workspaceIds: identity.workspace_ids });
      if (problems.length > 0) throw new Error(`The local definition is invalid:\n${problems.map((p) => `- ${p}`).join("\n")}`);
      const definition = raw as CampaignDefinition;
      if (definition.state === "closed") throw new Error(`Campaign "${name}" is already closed.`);
      definition.state = "closed";
      definition.closed_at = new Date().toISOString();
      const definitionPath = await writeLocalDefinition(repoRoot, definition);
      return report({ campaign: name, definition_path: definitionPath, closed_at: definition.closed_at }, [
        `Closed campaign "${name}"`,
        "Messages and other campaign documents stay in place. Publish with `reffy remote push`.",
      ]);
    }

    throw new Error(`Unknown campaign subcommand: ${subcommand}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const decorated = decorateRemoteError(error, message);
    if (output === "json") printResult(output, { status: "error", command: "campaign", subcommand: verb, error: decorated });
    else console.error(decorated);
    return 1;
  }
}

async function main(): Promise<number> {
  const [, , command, ...rest] = process.argv;

  if (!command || command === "--help" || command === "-h") {
    console.error(usage());
    return command ? 0 : 1;
  }

  if (command === "--version") {
    console.log(packageVersion);
    return 0;
  }

  if (command === "diagram") {
    const [subcommand, ...diagramArgs] = rest;
    if (!subcommand || subcommand === "--help" || subcommand === "-h") {
      console.error(diagramUsage());
      return 1;
    }
    if (subcommand !== "render") {
      console.error(`Unknown diagram subcommand: ${subcommand}`);
      console.error(diagramUsage());
      return 1;
    }

    const parsed = parseDiagramArgs(diagramArgs);
    await prepareCanonicalPlanningLayout(parsed.repoRoot);
    const rendered = await renderDiagram({
      repoRoot: parsed.repoRoot,
      inputPath: parsed.inputPath,
      stdin: parsed.stdin,
      format: parsed.format,
      outputPath: parsed.outputPath,
      theme: parsed.theme,
      bg: parsed.bg,
      fg: parsed.fg,
      line: parsed.line,
      accent: parsed.accent,
      muted: parsed.muted,
      surface: parsed.surface,
      border: parsed.border,
      font: parsed.font,
    });

    if (parsed.outputPath) {
      console.log(`Wrote ${parsed.format} diagram to ${path.isAbsolute(parsed.outputPath) ? parsed.outputPath : path.join(parsed.repoRoot, parsed.outputPath)}`);
      return 0;
    }

    process.stdout.write(rendered.content);
    if (!rendered.content.endsWith("\n")) {
      process.stdout.write("\n");
    }
    return 0;
  }

  if (command === "campaign") {
    return await runCampaignCommand(rest);
  }

  if (command === "remote") {
    const [subcommand, ...remoteArgs] = rest;
    if (!subcommand || subcommand === "--help" || subcommand === "-h") {
      console.error(remoteUsage());
      return 1;
    }

    const output = parseOutputMode(remoteArgs);
    const parsed = parseRemoteArgs(remoteArgs);

    const reportError = (subcmd: string, error: unknown): number => {
      const message = error instanceof Error ? error.message : String(error);
      const decorated = decorateRemoteError(error, message);
      if (output === "json") {
        printResult(output, { status: "error", command: "remote", subcommand: subcmd, error: decorated });
      } else {
        console.error(decorated);
      }
      return 1;
    };

    try {
      if (subcommand !== "push") {
        const pushOnly = PUSH_ONLY_FLAGS.filter((flag) => remoteArgs.includes(flag));
        if (pushOnly.length > 0) {
          throw new Error(`${pushOnly.join(", ")} only applies to \`reffy remote push\``);
        }
      } else if (parsed.force && !parsed.prune) {
        throw new Error(
          "--force only applies to pruning pushes: it overrides the mass-deletion guard. Pass --prune --force to delete remote documents missing locally.",
        );
      }
      if (subcommand !== "changes" && (parsed.since !== undefined || parsed.limit !== undefined)) {
        throw new Error(`${CHANGES_ONLY_FLAGS.join(" and ")} only apply to \`reffy remote changes\``);
      }
      const changeFeedOptions = subcommand === "changes" ? parseChangeFeedOptions(parsed) : {};
      if (subcommand === "workspace") {
        return await handleRemoteWorkspaceSubcommand(parsed, remoteArgs, output, reportError);
      }
      if (subcommand === "project") {
        return await handleRemoteProjectSubcommand(parsed, remoteArgs, output, reportError);
      }
      if (subcommand === "application") {
        return await handleRemoteApplicationSubcommand(parsed, remoteArgs, output, reportError);
      }
      if (subcommand === "init") {
        const { identity, workspaceId, projectId, configPath, savedConfig, replacedLegacy } =
          await resolveRemoteContext(parsed, { tolerateLegacyConfig: true });
        const endpoint = resolvePaseoEndpoint(parsed);

        // Token is required up front unless we're going to create a fresh manager actor
        // during this run (which is what mints it). That happens when no manager actor id
        // is configured anywhere and --provision is set.
        const willMintToken =
          parsed.provision &&
          !(parsed.managerActor ?? process.env.PASEO_MANAGER_ACTOR ?? savedConfig?.manager.actor_id);
        const tokenFromEnv = resolvePaseoToken({ required: !willMintToken });
        // Resolved only when this run creates a pod or the manager actor, so it is never sent otherwise.
        const willCreatePod =
          parsed.provision && !(parsed.managerPod ?? process.env.PASEO_MANAGER_POD ?? savedConfig?.manager.pod_name);
        const provisioningToken = willMintToken || willCreatePod
          ? resolvePaseoProvisioningToken({ required: true })
          : undefined;
        // The descriptor is sent only when this run creates the manager actor (the application).
        const application = willMintToken
          ? normalizeApplicationDescriptor({
              ...defaultApplicationDescriptor(workspaceId, {
                label: parsed.label,
                owner: resolveApplicationOwner(parsed),
              }),
              ...(parsed.applicationName !== undefined ? { name: parsed.applicationName } : {}),
              ...(parsed.applicationDescription !== undefined ? { description: parsed.applicationDescription } : {}),
            })
          : undefined;

        const managerInit = await ensureManagerInit(parsed.repoRoot, {
          endpoint,
          managerPodName: parsed.managerPod ?? process.env.PASEO_MANAGER_POD,
          managerActorId: parsed.managerActor ?? process.env.PASEO_MANAGER_ACTOR,
          provision: parsed.provision,
          existingConfig: savedConfig,
          provisioningToken,
          application,
        });

        const effectiveToken = managerInit.manager_auth_token ?? tokenFromEnv;
        if (!effectiveToken) {
          throw new Error(
            "Internal error: no bearer token available after manager init. Either --provision should have minted one or PASEO_TOKEN should have been required up front.",
          );
        }

        const targetMode: "create" | "resolve" | "auto" = parsed.create
          ? "create"
          : parsed.resolve
            ? "resolve"
            : "auto";

        const targetResult = await ensureWorkspaceTarget(parsed.repoRoot, managerInit.config, {
          workspaceId,
          mode: targetMode,
          endpoint,
          token: effectiveToken,
          metadata: parsed.label ? { label: parsed.label } : undefined,
        });

        const manager = new PaseoManagerClient(endpoint, targetResult.config.manager, effectiveToken);
        const registration = await manager.registerProject(workspaceId, projectId);

        const gitignore = await ensureGitignoreEntries(parsed.repoRoot, [".reffy/state/"]);
        const tokenJustIssued = managerInit.manager_auth_token != null;
        const payload = {
          status: "ok",
          command: "remote",
          subcommand: "init",
          provider: targetResult.config.provider,
          config_path: configPath,
          endpoint,
          workspace_id: workspaceId,
          project_id: projectId,
          manager: targetResult.config.manager,
          workspace_backend: targetResult.workspace_backend,
          created_pod: managerInit.created_pod,
          created_manager_actor: managerInit.created_actor,
          workspace_outcome: targetResult.outcome,
          project_registration: registration.alreadyRegistered ? "already_registered" : "registered",
          configured_workspace_ids: Object.keys(targetResult.config.targets).sort(),
          replaced_legacy_config: replacedLegacy,
          gitignore_path: gitignore.path,
          gitignore_added: gitignore.added,
          // One-time issuance: present in this response only; never persisted to disk.
          manager_token: managerInit.manager_auth_token ?? null,
          manager_token_persisted: false,
          application_sent: application ?? null,
          application: managerInit.application ?? null,
          application_id: targetResult.config.application_id ?? null,
        };

        if (output === "json") {
          printResult(output, payload);
        } else {
          if (replacedLegacy) {
            console.log("Replacing legacy remote linkage with v4 (no endpoint, bearer-token auth)");
          }
          console.log("Remote linkage ready");
          console.log(`Config: ${payload.config_path}`);
          console.log(`Endpoint: ${payload.endpoint} (sourced from env, not persisted)`);
          console.log(`Manager: ${payload.manager.pod_name}/${payload.manager.actor_id}`);
          console.log(`Workspace id: ${payload.workspace_id}`);
          console.log(`Workspace backend: ${payload.workspace_backend.pod_name}/${payload.workspace_backend.actor_id}`);
          console.log(`Workspace outcome: ${payload.workspace_outcome}`);
          console.log(`Project identity: ${payload.project_id}`);
          console.log(`Project registration: ${payload.project_registration}`);
          console.log(`Created pod: ${payload.created_pod ? "yes" : "no"}`);
          console.log(`Created manager actor: ${payload.created_manager_actor ? "yes" : "no"}`);
          if (payload.application_sent) {
            console.log(`Application descriptor sent: ${formatApplicationDescriptor(payload.application_sent)}`);
          }
          if (payload.application) {
            console.log(`Application stored: ${formatApplicationDescriptor(payload.application)}`);
          }
          console.log(`Configured workspace ids: ${payload.configured_workspace_ids.join(", ")}`);
          if (payload.gitignore_added.length > 0) {
            console.log(`Updated .gitignore: ${payload.gitignore_added.join(", ")}`);
          }
          if (tokenJustIssued && payload.manager_token) {
            console.log("");
            console.log("=================== MANAGER BEARER TOKEN ===================");
            console.log("Save this now. It will not be shown again and is not stored on disk.");
            console.log("Add it to your team secret store and export PASEO_TOKEN before");
            console.log("running any further reffy remote commands in this or any other repo.");
            console.log("");
            console.log(`  ${payload.manager_token}`);
            console.log("============================================================");
          }
        }
        return 0;
      }

      const context = await resolveRemoteContext(parsed);
      const endpoint = resolvePaseoEndpoint(parsed);
      const token = resolvePaseoToken({ required: true }) as string;
      const { target: resolvedTarget, recovered } = await ensureResolvedTarget(parsed, context, {
        endpoint,
        token,
        // `changes` is read-only, so it never saves a recovered backend identity.
        deferPersistence: subcommand === "push" || subcommand === "changes",
      });
      const backendClient = new PaseoWorkspaceBackendClient(
        resolvedTarget.endpoint,
        resolvedTarget.workspace_backend,
        token,
      );
      const managerClient = new PaseoManagerClient(resolvedTarget.endpoint, resolvedTarget.manager, token);
      const linkageLabel = describeRemoteLinkage({
        endpoint: resolvedTarget.endpoint,
        manager: resolvedTarget.manager,
        workspace_backend: resolvedTarget.workspace_backend,
        workspace_id: context.workspaceId,
      });

      if (subcommand === "status") {
        let workspace;
        try {
          workspace = await backendClient.getWorkspace();
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          throw new Error(`Remote status failed using ${linkageLabel}: ${message}`, { cause: error });
        }
        assertWorkspaceSummaryIdentity(workspace, context.workspaceId);
        const summaryIdentity = extractWorkspaceSummaryIdentity(workspace);
        const payload = {
          status: "ok",
          command: "remote",
          subcommand: "status",
          config_path: context.configPath,
          provider: "paseo",
          endpoint: resolvedTarget.endpoint,
          workspace_id: context.workspaceId,
          project_id: context.projectId,
          manager: resolvedTarget.manager,
          workspace_backend: resolvedTarget.workspace_backend,
          recovered_workspace_backend: recovered,
          local_identity: context.identity,
          remote_identity: {
            workspace_id: summaryIdentity.workspace_id,
            actor_type: summaryIdentity.actor_type,
            backend_version: summaryIdentity.backend_version,
          },
          document_count: summaryIdentity.document_count,
          registered_project_count: summaryIdentity.registered_project_count,
          last_imported_at: resolvedTarget.last_imported_at ?? null,
          workspace,
        };

        if (output === "json") {
          printResult(output, payload);
        } else {
          console.log("Remote workspace reachable");
          console.log(`Config: ${payload.config_path}`);
          console.log(`Endpoint: ${payload.endpoint}`);
          console.log(`Manager: ${payload.manager.pod_name}/${payload.manager.actor_id}`);
          console.log(`Workspace id: ${payload.workspace_id}`);
          console.log(`Workspace backend: ${payload.workspace_backend.pod_name}/${payload.workspace_backend.actor_id}`);
          if (recovered) console.log("Recovered workspace backend identity through the manager");
          console.log(`Local identity: ${payload.local_identity.project_id}/${payload.local_identity.workspace_id}`);
          console.log(
            `Remote identity: workspace=${String(payload.remote_identity.workspace_id)} (${String(payload.remote_identity.actor_type)} ${String(payload.remote_identity.backend_version)})`,
          );
          console.log(`Remote document count: ${String(payload.document_count ?? "unknown")}`);
          console.log(`Registered projects: ${String(payload.registered_project_count ?? "unknown")}`);
          console.log(`Last imported at: ${String(payload.last_imported_at ?? "never")}`);
        }
        return 0;
      }

      if (subcommand === "push") {
        const documents = await collectWorkspaceDocuments(parsed.repoRoot);
        let remoteListing;
        try {
          remoteListing = await backendClient.listProjectDocuments(context.projectId);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          throw new Error(`Remote push could not read the remote project listing using ${linkageLabel}: ${message}`, {
            cause: error,
          });
        }
        const plan = computePushPlan(documents, remoteListing.documents);
        const mode = parsed.prune ? "prune" : "keep_missing";
        const exceedsGuard = parsed.prune && exceedsMassDeletionGuard(plan);
        const guard = !parsed.prune
          ? "not_applicable"
          : !exceedsGuard
            ? "pass"
            : parsed.force
              ? "overridden"
              : "refused";
        const thresholdLabel = `${String(MASS_DELETION_THRESHOLD * 100)}%`;
        const guardedDeletions = countGuardedDeletions(plan);
        const guardSummary = `Deletions counted by the guard: ${String(guardedDeletions)} of ${String(plan.remote_document_count)} remote project documents`;
        const planPayload = {
          added: plan.added,
          updated: plan.updated,
          unchanged_count: plan.unchanged.length,
          [parsed.prune ? "deleted" : "kept_remote_only"]: plan.remote_only,
          remote_project_document_count: plan.remote_document_count,
          ...(parsed.prune ? {
            verified_archive_moves: plan.verified_archive_moves,
            guard_deletion_count: guardedDeletions,
          } : {}),
        };

        const printPlan = (): void => {
          console.log(
            `Plan: add ${String(plan.added.length)}, update ${String(plan.updated.length)}, unchanged ${String(plan.unchanged.length)}, ${parsed.prune ? "delete" : "keep remote-only"} ${String(plan.remote_only.length)}`,
          );
          if (plan.added.length > 0) printSection("Add", plan.added);
          if (plan.updated.length > 0) printSection("Update", plan.updated);
          if (plan.remote_only.length > 0) {
            if (parsed.prune) {
              printSection(parsed.dryRun ? "Would delete" : "Deleted", plan.remote_only);
            } else {
              printSection("Kept on remote, not in this checkout", plan.remote_only);
              console.log("Pass --prune to delete these from the remote.");
            }
          }
          if (parsed.prune) {
            if (plan.verified_archive_moves.length > 0) printSection("Verified archive moves", plan.verified_archive_moves);
            console.log(guardSummary);
          }
        };

        if (parsed.dryRun) {
          const payload = {
            status: "ok",
            command: "remote",
            subcommand: "push",
            dry_run: true,
            mode,
            mass_deletion_guard: guard,
            workspace_id: context.workspaceId,
            project_id: context.projectId,
            local_document_count: documents.length,
            plan: planPayload,
          };
          if (output === "json") {
            printResult(output, payload);
          } else {
            console.log("Remote push dry run (no changes made)");
            console.log(`Workspace id: ${payload.workspace_id}`);
            console.log(`Project id: ${payload.project_id}`);
            console.log(`Mode: ${mode}`);
            printPlan();
            if (parsed.prune) console.log(`Mass-deletion guard: ${guard}`);
            if (guard === "refused") {
              console.log(
                `A real push would be refused: deletions counted by the guard exceed ${thresholdLabel}. Add --force to override.`,
              );
            }
          }
          return 0;
        }

        if (guard === "refused") {
          const error = [
            `Refusing to prune project "${context.projectId}" in workspace "${context.workspaceId}" because the ${thresholdLabel} mass-deletion guard was exceeded. Nothing was changed.`,
            guardSummary,
            "Paths that would have been deleted:",
            ...plan.remote_only.map((remotePath) => `- ${remotePath}`),
            ...(plan.verified_archive_moves.length > 0
              ? ["Verified archive moves:", ...plan.verified_archive_moves.map((remotePath) => `- ${remotePath}`)]
              : []),
            "Re-run with --prune --force if these deletions are intended.",
          ].join("\n");
          if (output === "json") {
            printResult(output, {
              status: "error", command: "remote", subcommand: "push", error,
              workspace_id: context.workspaceId, project_id: context.projectId, mode, dry_run: false,
              mass_deletion_guard: guard, plan: planPayload,
            });
          } else {
            console.error(error);
          }
          return 1;
        }

        if (recovered && context.savedConfig) {
          await upsertWorkspaceTarget(parsed.repoRoot, context.savedConfig, context.workspaceId, resolvedTarget.workspace_backend);
        }
        const changedPaths = new Set([...plan.added, ...plan.updated]);
        const uploads = documents.filter((document) => changedPaths.has(document.path));
        const deletions = parsed.prune ? plan.remote_only : [];
        const upToDate = uploads.length === 0 && deletions.length === 0;

        let projectRegistration = "skipped";
        let importResult = { imported: 0, created: 0, updated: 0, deleted: 0 };
        const deletedPaths: string[] = [];
        if (!upToDate) {
          const registration = await managerClient.registerProject(context.workspaceId, context.projectId);
          projectRegistration = registration.alreadyRegistered ? "already_registered" : "registered";
          if (uploads.length > 0) {
            try {
              importResult = validateImportResult(
                await backendClient.importProject(context.projectId, uploads, false),
              );
            } catch (error) {
              const message = error instanceof Error ? error.message : String(error);
              throw new Error(`Remote push failed using ${linkageLabel}: ${message}`, { cause: error });
            }
          }
          for (const [index, remotePath] of deletions.entries()) {
            try {
              await backendClient.deleteProjectDocument(context.projectId, remotePath);
            } catch (error) {
              const message = error instanceof Error ? error.message : String(error);
              throw new Error(
                [
                  `Remote push imported ${String(uploads.length)} document(s) but failed to delete ${remotePath} using ${linkageLabel}: ${message}`,
                  ...(deletedPaths.length > 0 ? ["Deleted:", ...deletedPaths.map((p) => `- ${p}`)] : []),
                  "Still on the remote:",
                  ...deletions.slice(index).map((p) => `- ${p}`),
                  "Re-run the same push to delete the remaining paths.",
                ].join("\n"),
                { cause: error },
              );
            }
            deletedPaths.push(remotePath);
          }
        }
        let workspace;
        try {
          workspace = await backendClient.getWorkspace();
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          throw new Error(`Remote push could not verify remote state using ${linkageLabel}: ${message}`, { cause: error });
        }
        assertWorkspaceSummaryIdentity(workspace, context.workspaceId);
        let importedAt = resolvedTarget.last_imported_at ?? null;
        if (!upToDate) {
          importedAt = new Date().toISOString();
          await updateRemoteConfigMetadata(parsed.repoRoot, context.workspaceId, {
            last_imported_at: importedAt,
          });
        }
        const summary = extractWorkspaceSummaryIdentity(workspace);
        const payload = {
          status: "ok",
          command: "remote",
          subcommand: "push",
          dry_run: false,
          mode,
          mass_deletion_guard: guard,
          up_to_date: upToDate,
          endpoint: resolvedTarget.endpoint,
          workspace_id: context.workspaceId,
          project_id: context.projectId,
          manager: resolvedTarget.manager,
          workspace_backend: resolvedTarget.workspace_backend,
          recovered_workspace_backend: recovered,
          project_registration: projectRegistration,
          local_document_count: documents.length,
          imported: importResult.imported,
          created: importResult.created,
          updated: importResult.updated,
          unchanged: plan.unchanged.length,
          deleted: deletedPaths.length,
          replace_missing: false,
          plan: planPayload,
          last_imported_at: importedAt,
          remote_document_count: summary.document_count,
        };

        if (output === "json") {
          printResult(output, payload);
        } else {
          console.log(upToDate ? "Remote push complete: remote already matches the local tree" : "Remote push complete");
          console.log(`Endpoint: ${payload.endpoint}`);
          console.log(`Workspace id: ${payload.workspace_id}`);
          console.log(`Project id: ${payload.project_id}`);
          console.log(`Project registration: ${payload.project_registration}`);
          console.log(`Workspace backend: ${payload.workspace_backend.pod_name}/${payload.workspace_backend.actor_id}`);
          if (recovered) console.log("Recovered workspace backend identity through the manager");
          console.log(
            parsed.prune
              ? "Mode: prune (remote documents missing locally are deleted)"
              : "Mode: keep_missing (remote documents missing locally are kept)",
          );
          if (guard === "overridden") {
            console.log(`Mass-deletion guard (${thresholdLabel}) overridden with --force`);
          }
          printPlan();
          console.log(`Local document count: ${String(payload.local_document_count)}`);
          console.log(`Imported: ${String(payload.imported)}`);
          console.log(`Created: ${String(payload.created)}`);
          console.log(`Updated: ${String(payload.updated)}`);
          console.log(`Unchanged (not sent): ${String(payload.unchanged)}`);
          console.log(`Deleted: ${String(payload.deleted)}`);
          console.log(`Remote document count: ${String(payload.remote_document_count ?? "unknown")}`);
          console.log(`Last imported at: ${String(payload.last_imported_at ?? "never")}`);
        }
        return 0;
      }

      if (subcommand === "ls") {
        let listing;
        try {
          listing = await backendClient.listProjectDocuments(context.projectId, { prefix: parsed.prefix });
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          throw new Error(`Remote ls failed using ${linkageLabel}: ${message}`, { cause: error });
        }
        const paths = (listing.documents ?? [])
          .map((document) => (typeof document.path === "string" ? document.path : ""))
          .filter(Boolean)
          .sort();
        const payload = {
          status: "ok",
          command: "remote",
          subcommand: "ls",
          endpoint: resolvedTarget.endpoint,
          workspace_id: context.workspaceId,
          project_id: context.projectId,
          workspace_backend: resolvedTarget.workspace_backend,
          prefix: parsed.prefix ?? null,
          paths,
        };

        if (output === "json") {
          printResult(output, payload);
        } else if (paths.length === 0) {
          console.log("(none)");
        } else {
          for (const entry of paths) {
            console.log(entry);
          }
        }
        return 0;
      }

      if (subcommand === "changes") {
        // Watchers follow other projects, so the feed covers the whole workspace unless --project-id narrows it.
        const query = {
          since: changeFeedOptions.since,
          limit: changeFeedOptions.limit,
          projectId: parsed.projectId?.trim() || undefined,
          prefix: parsed.prefix,
        };
        let page;
        try {
          page = await backendClient.listChanges(query);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          throw new Error(`Remote changes failed using ${linkageLabel}: ${message}`, { cause: error });
        }
        const payload = {
          status: "ok",
          command: "remote",
          subcommand: "changes",
          endpoint: resolvedTarget.endpoint,
          workspace_id: context.workspaceId,
          workspace_backend: resolvedTarget.workspace_backend,
          filters: {
            since: query.since ?? null,
            limit: query.limit ?? null,
            project_id: query.projectId ?? null,
            prefix: query.prefix ?? null,
          },
          changes: page.changes,
          latest_seq: page.latest_seq,
          has_more: page.has_more,
          next_since: page.next_since,
        };

        if (output === "json") {
          printResult(output, payload);
        } else if (query.since === undefined) {
          console.log(`Current cursor: ${String(page.latest_seq)}`);
          console.log(`Run \`reffy remote changes --since ${String(page.latest_seq)}\` to read changes after it.`);
        } else {
          if (page.changes.length === 0) {
            console.log(`No changes after cursor ${String(query.since)}.`);
          }
          for (const entry of page.changes) {
            const source = entry.project_id ?? "(workspace)";
            const digest = entry.digest ? entry.digest.slice(0, 19) : "-";
            console.log(`${String(entry.seq)}  ${entry.change.padEnd(6)}  ${source}  ${entry.path}  ${digest}`);
          }
          console.log(
            page.has_more
              ? `More changes available. Next cursor: ${String(page.next_since)}`
              : `Next cursor: ${String(page.next_since)}`,
          );
        }
        return 0;
      }

      if (subcommand === "cat") {
        const [documentPath] = getRemotePositionalArgs(remoteArgs);
        if (!documentPath) {
          throw new Error("reffy remote cat requires a document path");
        }
        if (!documentPath.startsWith(".reffy/")) {
          throw new Error("reffy remote cat requires a canonical path rooted at .reffy/");
        }
        let document;
        try {
          document = await backendClient.getProjectDocument(context.projectId, documentPath);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          throw new Error(`Remote cat failed using ${linkageLabel}: ${message}`, { cause: error });
        }
        if (!document.document) {
          throw new Error(`Remote document not found using ${linkageLabel}: ${documentPath}`);
        }
        const payload = {
          status: "ok",
          command: "remote",
          subcommand: "cat",
          endpoint: resolvedTarget.endpoint,
          workspace_id: context.workspaceId,
          project_id: context.projectId,
          workspace_backend: resolvedTarget.workspace_backend,
          document: document.document,
        };

        if (output === "json") {
          printResult(output, payload);
        } else {
          const content = typeof document.document.content === "string" ? document.document.content : "";
          process.stdout.write(content);
          if (!content.endsWith("\n")) {
            process.stdout.write("\n");
          }
        }
        return 0;
      }

      if (subcommand === "snapshot") {
        let snapshot;
        try {
          snapshot = await backendClient.getProjectSnapshot(context.projectId);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          throw new Error(`Remote snapshot failed using ${linkageLabel}: ${message}`, { cause: error });
        }
        const payload = {
          status: "ok",
          command: "remote",
          subcommand: "snapshot",
          endpoint: resolvedTarget.endpoint,
          workspace_id: context.workspaceId,
          project_id: context.projectId,
          workspace_backend: resolvedTarget.workspace_backend,
          snapshot,
        };
        if (output === "json") {
          printResult(output, payload);
        } else {
          const docs = (snapshot.documents ?? []).map((d) => (typeof d.path === "string" ? d.path : "")).filter(Boolean);
          console.log(`Project snapshot for ${context.projectId} on workspace ${context.workspaceId}`);
          console.log(`Documents: ${String(docs.length)}`);
          for (const entry of docs.sort()) {
            console.log(`- ${entry}`);
          }
        }
        return 0;
      }

      console.error(`Unknown remote subcommand: ${subcommand}`);
      console.error(remoteUsage());
      return 1;
    } catch (error) {
      return reportError(subcommand, error);
    }
  }

  if (command === "plan") {
    const [subcommand, ...planArgs] = rest;
    if (!subcommand || subcommand === "--help" || subcommand === "-h") {
      console.error(planUsage());
      return 1;
    }

    if (subcommand === "create") {
      const output = parseOutputMode(planArgs);
      const parsed = parsePlanArgs(planArgs);
      await prepareCanonicalPlanningLayout(parsed.repoRoot);
      const store = new ReferencesStore(parsed.repoRoot);
      const validation = await store.validateManifest();
      if (!validation.ok) {
        const payload = { status: "error", command: "plan", subcommand: "create", ...validation };
        if (output === "json") {
          printResult(output, payload);
        } else {
          console.error(`Cannot create plan: manifest invalid (${String(validation.errors.length)} error(s))`);
        }
        return 1;
      }

      if (parsed.campaign !== undefined) {
        const memberships = await store.getCampaignMemberships();
        if (!memberships.some((entry) => entry.name === parsed.campaign)) {
          throw new Error(
            `Campaign "${parsed.campaign}" is not in the manifest's campaigns. Run \`reffy campaign init\` or \`reffy campaign join\` first.`,
          );
        }
      }

      const result = await createPlanScaffold(store, {
        changeId: parsed.changeId,
        title: parsed.title,
        artifactFilters: parsed.artifactFilters,
        includeAllArtifacts: parsed.includeAllArtifacts,
        overwrite: parsed.overwrite,
        campaign: parsed.campaign,
        capabilities: parsed.capabilities,
      });
      const payload = { status: "ok", command: "plan", subcommand: "create", ...result };
      if (output === "json") {
        printResult(output, payload);
      } else {
        console.log(`Created ${result.change_dir}`);
        console.log(`Artifacts linked: ${String(result.linked_artifacts)} of ${String(result.indexed_artifacts)} indexed`);
        if (result.linked_all) {
          console.error(`warning: --all linked every indexed artifact (${String(result.indexed_artifacts)}) to this change. Use --artifacts to name only its sources.`);
        }
        console.log(`Capabilities: ${result.capabilities.map((entry) => `${entry.name} (${entry.status})`).join(", ")}`);
        for (const file of result.written_files) {
          console.log(`- ${file}`);
        }
      }
      return 0;
    }

    const output = parseOutputMode(planArgs);
    const repoRoot = parseRepoArg(planArgs);
    await prepareCanonicalPlanningLayout(repoRoot);
    const positionals = getPlanPositionalArgs(planArgs);

    if (subcommand === "validate") {
      const changeId = positionals[0];
      if (!changeId) {
        console.error("reffy plan validate requires a change id");
        console.error(planUsage());
        return 1;
      }

      const result = await validatePlanningChange(repoRoot, changeId);
      const payload = { status: result.ok ? "ok" : "error", command: "plan", subcommand: "validate", ...result };
      if (output === "json") {
        printResult(output, payload);
      } else if (result.ok) {
        console.log(`Change "${changeId}" is valid`);
        console.log(`Tasks: ${String(result.task_status.completed)}/${String(result.task_status.total)}`);
        console.log(`Delta specs: ${String(result.delta_count)}`);
        for (const warning of result.warnings) {
          console.log(`warn: ${warning}`);
        }
      } else {
        console.error(`Change "${changeId}" has issues`);
        for (const error of result.errors) {
          console.error(`error: ${error}`);
        }
        for (const warning of result.warnings) {
          console.error(`warn: ${warning}`);
        }
      }
      return result.ok ? 0 : 1;
    }

    if (subcommand === "list") {
      const changes = await listPlanningChanges(repoRoot);
      const payload = { status: "ok", command: "plan", subcommand: "list", changes };
      if (output === "json") {
        printResult(output, payload);
      } else if (changes.length === 0) {
        console.log("Changes:");
        console.log("- (none)");
      } else {
        console.log("Changes:");
        for (const change of changes) {
          console.log(
            `- ${change.id} - ${change.title} [deltas ${String(change.delta_count)}] [tasks ${String(change.task_status.completed)}/${String(change.task_status.total)}]`,
          );
        }
      }
      return 0;
    }

    if (subcommand === "show") {
      const changeId = positionals[0];
      if (!changeId) {
        console.error("reffy plan show requires a change id");
        console.error(planUsage());
        return 1;
      }

      const result = await showPlanningChange(repoRoot, changeId);
      const payload = { status: "ok", command: "plan", subcommand: "show", change: result };
      if (output === "json") {
        printResult(output, payload);
      } else {
        console.log(`# ${result.title}`);
        console.log("");
        console.log(result.proposal.trim());
        console.log("");
        console.log("## Tasks");
        console.log(result.tasks.trim());
        if (result.design) {
          console.log("");
          console.log("## Design");
          console.log(result.design.trim());
        }
        if (result.specs.length > 0) {
          console.log("");
          console.log("## Specs");
          for (const spec of result.specs) {
            console.log(`### ${spec.capability}`);
            console.log(spec.content.trim());
          }
        }
      }
      return 0;
    }

    if (subcommand === "archive") {
      const changeId = positionals[0];
      if (!changeId) {
        console.error("reffy plan archive requires a change id");
        console.error(planUsage());
        return 1;
      }

      const result = await archivePlanningChange(repoRoot, changeId);
      const payload = { status: "ok", command: "plan", subcommand: "archive", ...result };
      if (output === "json") {
        printResult(output, payload);
      } else {
        console.log(`Archived ${changeId} to ${result.archive_dir}`);
        console.log(`Updated specs: ${String(result.updated_specs.length)}`);
        console.log(`Linked artifacts updated: ${String(result.linked_artifacts)}`);
      }
      return 0;
    }

    {
      console.error(`Unknown plan subcommand: ${subcommand}`);
      console.error(planUsage());
      return 1;
    }
  }

  if (command === "spec") {
    const [subcommand, ...specArgs] = rest;
    if (!subcommand || subcommand === "--help" || subcommand === "-h") {
      console.error(specUsage());
      return 1;
    }

    const output = parseOutputMode(specArgs);
    const repoRoot = parseRepoArg(specArgs);
    await prepareCanonicalPlanningLayout(repoRoot);
    const positionals = getPlanPositionalArgs(specArgs);

    if (subcommand === "list") {
      const specs = await listSpecs(repoRoot);
      const payload = { status: "ok", command: "spec", subcommand: "list", specs };
      if (output === "json") {
        printResult(output, payload);
      } else if (specs.length === 0) {
        console.log("Specs:");
        console.log("- (none)");
      } else {
        console.log("Specs:");
        for (const spec of specs) {
          console.log(`- ${spec.id} - ${spec.title} [requirements ${String(spec.requirement_count)}]`);
        }
      }
      return 0;
    }

    if (subcommand === "show") {
      const specId = positionals[0];
      if (!specId) {
        console.error("reffy spec show requires a spec id");
        console.error(specUsage());
        return 1;
      }

      const result = await showSpec(repoRoot, specId);
      const payload = { status: "ok", command: "spec", subcommand: "show", spec: result };
      if (output === "json") {
        printResult(output, payload);
      } else {
        console.log(`# ${result.title}`);
        if (result.purpose) {
          console.log("");
          console.log(`Purpose: ${result.purpose}`);
        }
        console.log("");
        console.log(result.spec.trim());
        if (result.design) {
          console.log("");
          console.log("## Design");
          console.log(result.design.trim());
        }
      }
      return 0;
    }

    console.error(`Unknown spec subcommand: ${subcommand}`);
    console.error(specUsage());
    return 1;
  }

  if (command === "skill") {
    const [subcommand, ...skillArgs] = rest;
    if (!subcommand || subcommand === "--help" || subcommand === "-h") {
      console.error(skillUsage());
      return 1;
    }

    const output = parseOutputMode(skillArgs);
    const repoRoot = parseRepoArg(skillArgs);
    await prepareCanonicalWorkspace(repoRoot);
    const positionals = getPlanPositionalArgs(skillArgs);

    if (subcommand === "list" || subcommand === "show") {
      const { skills, diagnostics } = await discoverSkillsWithDiagnostics(repoRoot);
      if (output !== "json") {
        for (const diagnostic of diagnostics) console.error(`${diagnostic.severity}: ${diagnostic.skill} (${diagnostic.field ?? "header"}): ${diagnostic.message}`);
      }
      if (subcommand === "list") {
        const descriptors = skills.map(skillDescriptor);
        if (output === "json") printResult(output, { status: "ok", command: "skill", subcommand, skills: descriptors, diagnostics });
        else {
          console.log("Skills:");
          if (!descriptors.length) console.log("- (none)");
          for (const skill of descriptors) console.log(`- ${skill.name}${skill.managed ? " [managed]" : ""} - ${skill.description}\n  ${skill.path}`);
        }
        return 0;
      }
      const name = positionals[0];
      const skill = skills.find(skill => skill.name === name);
      if (!skill) {
        const error = name ? `skill "${name}" not found or invalid` : "reffy skill show requires a skill name";
        if (output === "json") printResult(output, { status: "error", command: "skill", subcommand, error, diagnostics });
        else console.error(error);
        return 1;
      }
      if (output === "json") printResult(output, { status: "ok", command: "skill", subcommand, skill: { ...skillDescriptor(skill), body: skill.body }, diagnostics });
      else console.log(skill.body.trim());
      return 0;
    }

    if (subcommand === "migrate" || subcommand === "export") {
      try {
        let result;
        if (subcommand === "migrate") result = await migrateSkills(repoRoot, positionals[0]);
        else {
          const targetIndex = skillArgs.indexOf("--target");
          const target = targetIndex >= 0 ? skillArgs[targetIndex + 1] : skillArgs.find(a => a.startsWith("--target="))?.slice(9);
          if (!target) throw new Error("reffy skill export requires --target agents");
          result = await exportSkills(repoRoot, target);
        }
        if (output === "json") printResult(output, { status: "ok", command: "skill", subcommand, ...result });
        else console.log(JSON.stringify(result, null, 2));
        return 0;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (output === "json") printResult(output, { status: "error", command: "skill", subcommand, error: message });
        else console.error(message);
        return 1;
      }
    }

    if (subcommand === "create") {
      const name = positionals[0];
      if (!name) {
        console.error("reffy skill create requires a skill name");
        console.error(skillUsage());
        return 1;
      }
      try {
        const result = await createSkill(repoRoot, name);
        if (output === "json") {
          printResult(output, { status: "ok", command: "skill", subcommand: "create", ...result });
        } else {
          console.log(`Created skill "${result.name}" at ${result.entry_path}`);
        }
        return 0;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (output === "json") {
          printResult(output, { status: "error", command: "skill", subcommand: "create", error: message });
        } else {
          console.error(message);
        }
        return 1;
      }
    }

    if (subcommand === "validate") {
      const name = positionals[0];
      const result = await validateSkills(repoRoot, name, { standard: skillArgs.includes("--standard") });
      const payload = { status: result.ok ? "ok" : "error", command: "skill", subcommand: "validate", mode: skillArgs.includes("--standard") ? "standard" : "compatibility", ...result };
      if (output !== "json") for (const warning of result.warnings) console.error(`warn: ${warning.skill}: ${warning.message}`);
      if (output === "json") {
        printResult(output, payload);
      } else if (result.ok) {
        console.log(`Skills valid: skills=${String(result.skill_count)}`);
      } else {
        console.error(`Skills invalid: ${String(result.issues.length)} issue(s)`);
        for (const issue of result.issues) {
          console.error(`error: ${issue.skill}${issue.field ? ` (${issue.field})` : ""}: ${issue.message}`);
        }
      }
      return result.ok ? 0 : 1;
    }

    console.error(`Unknown skill subcommand: ${subcommand}`);
    console.error(skillUsage());
    return 1;
  }

  const output = parseOutputMode(rest);

  if (command === "init") {
    printBanner(output);
    const repoRoot = parseRepoArg(rest);
    return await runSetupCommand("init", output, repoRoot);
  }

  if (command === "bootstrap") {
    const repoRoot = parseRepoArg(rest);
    return await runSetupCommand("bootstrap", output, repoRoot);
  }

  if (command === "reindex") {
    const repoRoot = parseRepoArg(rest);
    const store = new ReferencesStore(repoRoot);
    const reindex = await store.reindexArtifacts();
    const payload = { status: "ok", command: "reindex", ...reindex };
    if (output === "json") {
      printResult(output, payload);
    } else {
      console.log(
        `Reindex complete: added=${String(reindex.added)} removed=${String(reindex.removed)} total=${String(reindex.total)}`,
      );
      if (reindex.planning_outputs_updated > 0) {
        console.log(`Planning outputs reconciled for ${String(reindex.planning_outputs_updated)} artifact(s)`);
      }
    }
    return 0;
  }

  if (command === "doctor") {
    const repoRoot = parseRepoArg(rest);
    if (detectWorkspaceState(repoRoot).mode !== "legacy") {
      await prepareCanonicalPlanningLayout(repoRoot);
    }
    const report = await runDoctor(repoRoot);
    const status = report.summary.required_failed > 0 ? "error" : "ok";
    const payload = { status, command: "doctor", ...report };
    if (output === "json") {
      printResult(output, payload);
    } else {
      const required = report.checks.filter((check) => check.level === "required");
      const optional = report.checks.filter((check) => check.level === "optional");

      console.log("Required Checks:");
      for (const check of required) {
        console.log(`- ${check.ok ? "PASS" : "FAIL"} ${check.id}: ${check.message}`);
      }
      console.log("");
      console.log("Optional Checks:");
      for (const check of optional) {
        console.log(`- ${check.ok ? "PASS" : "WARN"} ${check.id}: ${check.message}`);
      }
      console.log("");
      console.log(
        `Summary: required_failed=${String(report.summary.required_failed)} optional_failed=${String(report.summary.optional_failed)}`,
      );
    }
    return status === "ok" ? 0 : 1;
  }

  if (command === "validate") {
    const repoRoot = parseRepoArg(rest);
    const store = new ReferencesStore(repoRoot);
    const result = await store.validateManifest();
    const skills = await validateSkills(repoRoot);
    const identity = await store.getWorkspaceIdentity();
    const campaigns = await validateLocalCampaigns(repoRoot, {
      ...identity,
      campaigns: await store.getCampaignMemberships(),
    });
    const hasCampaigns = campaigns.definition_count > 0 || (await store.getCampaignMemberships()).length > 0;
    const ok = result.ok && skills.ok && campaigns.ok;
    if (output !== "json") for (const warning of skills.warnings) console.error(`warn: ${warning.skill}: ${warning.message}`);
    const payload = {
      status: ok ? "ok" : "error",
      command: "validate",
      ...result,
      skills: { ...skills, mode: "compatibility" },
      campaigns,
    };
    if (output === "json") {
      printResult(output, payload);
    } else if (ok) {
      console.log(`Manifest valid: artifacts=${String(result.artifact_count)}`);
      console.log(`Skills valid: skills=${String(skills.skill_count)}`);
      if (hasCampaigns) {
        console.log(
          `Campaigns valid: definitions=${String(campaigns.definition_count)} messages=${String(campaigns.message_count)}`,
        );
      }
      if (result.warnings.length > 0) {
        for (const warning of result.warnings) {
          console.log(`warn: ${warning}`);
        }
      }
    } else {
      if (!result.ok) {
        console.error(`Manifest invalid: ${String(result.errors.length)} error(s)`);
        for (const error of result.errors) {
          console.error(`error: ${error}`);
        }
        for (const warning of result.warnings) {
          console.error(`warn: ${warning}`);
        }
      }
      if (!skills.ok) {
        console.error(`Skills invalid: ${String(skills.issues.length)} issue(s)`);
        for (const issue of skills.issues) {
          console.error(`error: ${issue.skill}${issue.field ? ` (${issue.field})` : ""}: ${issue.message}`);
        }
      }
      if (!campaigns.ok) {
        console.error(`Campaigns invalid: ${String(campaigns.errors.length)} error(s)`);
        for (const error of campaigns.errors) {
          console.error(`error: ${error}`);
        }
      }
    }
    return ok ? 0 : 1;
  }

  if (command === "summarize") {
    const repoRoot = parseRepoArg(rest);
    const store = new ReferencesStore(repoRoot);
    const validation = await store.validateManifest();
    if (!validation.ok) {
      const payload = { status: "error", command: "summarize", ...validation };
      if (output === "json") {
        printResult(output, payload);
      } else {
        console.error(`Cannot summarize: manifest invalid (${String(validation.errors.length)} error(s))`);
        for (const error of validation.errors) {
          console.error(`error: ${error}`);
        }
      }
      return 1;
    }

    const summary = await summarizeArtifacts(store);
    const payload = { status: "ok", command: "summarize", ...summary };
    if (output === "json") {
      printResult(output, payload);
    } else {
      printSection("Themes", summary.themes);
      console.log("");
      printSection("Open Questions", summary.open_questions);
      console.log("");
      printSection("Candidate Changes", summary.candidate_changes);
      console.log("");
      console.log("Suggested Reffy References:");
      if (summary.suggested_reffy_references.length === 0) {
        console.log("- (none)");
      } else {
        for (const reference of summary.suggested_reffy_references) {
          console.log(`- ${reference.filename} - ${reference.reason}`);
        }
      }
    }
    return 0;
  }

  console.error(`Unknown command: ${command}`);
  console.error(usage());
  return 1;
}

void main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    console.error(String(error));
    process.exitCode = 1;
  },
);
