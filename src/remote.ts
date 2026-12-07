import { promises as fs } from "node:fs";
import path from "node:path";

import { DEFAULT_PLANNING_RELATIVE_DIR } from "./planning-paths.js";
import { resolveRefsDir } from "./refs-paths.js";
import type {
  RemoteActorIdentity,
  RemoteDocument,
  RemoteImportResult,
  RemoteLinkConfig,
  RemoteTarget,
  RemoteWorkspaceSummary,
} from "./types.js";

export const REMOTE_CONFIG_VERSION = 4;
export const REMOTE_PROVIDER = "paseo";
export const REMOTE_BACKEND_ACTOR_TYPE = "reffyRemoteBackend";
export const REMOTE_BACKEND_VERSION = "v2";
export const REMOTE_MANAGER_ACTOR_TYPE = "reffyWorkspaceManager";
export const REMOTE_MANAGER_VERSION = "v1";
const REMOTE_STATE_DIR = path.join("state");
const REMOTE_CONFIG_FILE = "remote.json";

export interface WorkspaceIdentity {
  project_id: string;
  workspace_id: string;
}

export interface ManifestIdentityLike {
  project_id?: string;
  workspace_ids?: string[];
}

export interface ResolvedRemoteTarget {
  endpoint: string;
  manager: RemoteActorIdentity;
  workspace_backend: RemoteActorIdentity;
  last_imported_at?: string;
}

export interface ValidatedImportResult {
  imported: number;
  created: number;
  updated: number;
  deleted: number;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function normalizeSeparators(value: string): string {
  return value.split(path.sep).join("/");
}

function readActorIdentity(value: unknown, label: string, configPath: string): RemoteActorIdentity {
  if (!isObject(value)) {
    throw new Error(`Remote config at ${configPath} must define ${label} as an object with pod_name and actor_id`);
  }
  if (!isNonEmptyString(value.pod_name)) {
    throw new Error(`Remote config at ${configPath} must define ${label}.pod_name`);
  }
  if (!isNonEmptyString(value.actor_id)) {
    throw new Error(`Remote config at ${configPath} must define ${label}.actor_id`);
  }
  return { pod_name: value.pod_name.trim(), actor_id: value.actor_id.trim() };
}

export function resolveRemoteConfigPath(repoRoot: string): string {
  return path.join(resolveRefsDir(repoRoot), REMOTE_STATE_DIR, REMOTE_CONFIG_FILE);
}

export function resolveSelectedWorkspaceId(
  identity: ManifestIdentityLike,
  override: string | undefined,
): string {
  const workspaceIds = (identity.workspace_ids ?? [])
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);

  if (override !== undefined) {
    const trimmed = override.trim();
    if (!trimmed) {
      throw new Error("--workspace-id requires a non-empty value");
    }
    if (workspaceIds.length > 0 && !workspaceIds.includes(trimmed)) {
      throw new Error(
        `Selected workspace id "${trimmed}" is not a member of manifest.workspace_ids: ${workspaceIds.join(", ") || "(none)"}`,
      );
    }
    return trimmed;
  }

  if (workspaceIds.length === 0) {
    throw new Error(
      "Remote sync requires .reffy/manifest.json to define workspace_ids. Run `reffy init` or add at least one workspace id.",
    );
  }

  if (workspaceIds.length === 1) {
    return workspaceIds[0];
  }

  throw new Error(
    `Manifest has multiple workspace_ids (${workspaceIds.join(", ")}); pass --workspace-id to select a target projection.`,
  );
}

export function requireWorkspaceIdentity(
  identity: ManifestIdentityLike,
  selectedWorkspaceId: string,
): WorkspaceIdentity {
  const project_id = identity.project_id?.trim();
  if (!project_id) {
    throw new Error("Remote sync requires .reffy/manifest.json to define project_id");
  }
  const workspace_id = selectedWorkspaceId.trim();
  if (!workspace_id) {
    throw new Error("Remote sync requires a selected workspace_id");
  }
  return { project_id, workspace_id };
}

export async function readRemoteConfig(repoRoot: string): Promise<RemoteLinkConfig | null> {
  const configPath = resolveRemoteConfigPath(repoRoot);
  const raw = await fs.readFile(configPath, "utf8").catch(() => null);
  if (raw === null) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch (error) {
    throw new Error(
      `Failed to parse remote config at ${configPath}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  if (!isObject(parsed)) {
    throw new Error(`Remote config at ${configPath} must be an object`);
  }
  if (parsed.provider !== REMOTE_PROVIDER) {
    throw new Error(`Remote config at ${configPath} must use provider "${REMOTE_PROVIDER}"`);
  }

  if (parsed.version === 1) {
    throw new Error(
      `Remote config at ${configPath} uses the legacy v1 single-target shape. Run \`reffy remote init\` against the workspace manager actor (reffyWorkspaceManager.v1) to reinitialize, then repush with \`reffy remote push\`.`,
    );
  }

  if (parsed.version === 2) {
    throw new Error(
      `Remote config at ${configPath} uses the legacy v2 combined-backend shape. The Paseo backend now splits into reffyWorkspaceManager.v1 (control plane) and reffyRemoteBackend.v2 (per-workspace storage). Run \`reffy remote init --manager-pod <pod> --manager-actor <actor>\` (or \`--provision\`) to reinitialize, then repush with \`reffy remote push\`.`,
    );
  }

  if (parsed.version === 3) {
    throw new Error(
      `Remote config at ${configPath} uses the legacy v3 shape that persisted the Paseo endpoint and pre-dates bearer-token auth. Set PASEO_ENDPOINT and PASEO_TOKEN in your .env, then run \`reffy remote init\` (with \`--provision\` for fresh setups) to reinitialize, and repush with \`reffy remote push\`.`,
    );
  }

  if (parsed.version !== REMOTE_CONFIG_VERSION) {
    throw new Error(
      `Remote config at ${configPath} must use version ${String(REMOTE_CONFIG_VERSION)}`,
    );
  }

  const manager = readActorIdentity(parsed.manager, "manager", configPath);

  if (!isObject(parsed.targets)) {
    throw new Error(`Remote config at ${configPath} must define targets as an object keyed by workspace_id`);
  }

  const targets: Record<string, RemoteTarget> = {};
  for (const [workspaceId, entry] of Object.entries(parsed.targets)) {
    if (!isObject(entry)) {
      throw new Error(`Remote config at ${configPath} has invalid target for workspace_id "${workspaceId}"`);
    }
    const workspace_backend = readActorIdentity(
      entry.workspace_backend,
      `targets.${workspaceId}.workspace_backend`,
      configPath,
    );
    targets[workspaceId] = {
      workspace_backend,
      last_imported_at: isNonEmptyString(entry.last_imported_at) ? entry.last_imported_at.trim() : undefined,
    };
  }

  return {
    version: REMOTE_CONFIG_VERSION,
    provider: REMOTE_PROVIDER,
    manager,
    ...(isNonEmptyString(parsed.application_id) ? { application_id: parsed.application_id.trim() } : {}),
    targets,
  };
}

export async function writeRemoteConfig(repoRoot: string, config: RemoteLinkConfig): Promise<string> {
  const configPath = resolveRemoteConfigPath(repoRoot);
  await fs.mkdir(path.dirname(configPath), { recursive: true });
  await fs.writeFile(configPath, JSON.stringify(config, null, 2), "utf8");
  return configPath;
}

export async function updateRemoteConfigMetadata(
  repoRoot: string,
  workspaceId: string,
  patch: Partial<Pick<RemoteTarget, "last_imported_at">>,
): Promise<RemoteLinkConfig | null> {
  const existing = await readRemoteConfig(repoRoot);
  if (!existing) return null;
  const target = existing.targets[workspaceId];
  if (!target) return null;
  const next: RemoteLinkConfig = {
    ...existing,
    targets: {
      ...existing.targets,
      [workspaceId]: { ...target, ...patch },
    },
  };
  await writeRemoteConfig(repoRoot, next);
  return next;
}

export async function removeWorkspaceTarget(
  repoRoot: string,
  existing: RemoteLinkConfig,
  workspaceId: string,
): Promise<{ config: RemoteLinkConfig; existed: boolean }> {
  const existed = Object.prototype.hasOwnProperty.call(existing.targets, workspaceId);
  if (!existed) {
    return { config: existing, existed: false };
  }
  const nextTargets = { ...existing.targets };
  delete nextTargets[workspaceId];
  const next: RemoteLinkConfig = { ...existing, targets: nextTargets };
  await writeRemoteConfig(repoRoot, next);
  return { config: next, existed: true };
}

export async function upsertWorkspaceTarget(
  repoRoot: string,
  existing: RemoteLinkConfig,
  workspaceId: string,
  workspaceBackend: RemoteActorIdentity,
): Promise<RemoteLinkConfig> {
  const priorTarget = existing.targets[workspaceId];
  const next: RemoteLinkConfig = {
    ...existing,
    targets: {
      ...existing.targets,
      [workspaceId]: {
        workspace_backend: workspaceBackend,
        last_imported_at: priorTarget?.last_imported_at,
      },
    },
  };
  await writeRemoteConfig(repoRoot, next);
  return next;
}

export function resolveRemoteTarget(
  stored: RemoteLinkConfig | null,
  workspaceId: string,
  endpoint: string,
): ResolvedRemoteTarget | null {
  if (!stored) return null;
  const target = stored.targets[workspaceId];
  if (!target) return null;
  return {
    endpoint,
    manager: stored.manager,
    workspace_backend: target.workspace_backend,
    last_imported_at: target.last_imported_at,
  };
}

export function describeRemoteLinkage(linkage: {
  endpoint: string;
  manager: RemoteActorIdentity;
  workspace_backend: RemoteActorIdentity;
  workspace_id: string;
}): string {
  return [
    `endpoint=${linkage.endpoint}`,
    `manager=${linkage.manager.pod_name}/${linkage.manager.actor_id}`,
    `workspace_backend=${linkage.workspace_backend.pod_name}/${linkage.workspace_backend.actor_id}`,
    `workspace=${linkage.workspace_id}`,
  ].join(" ");
}

export class RemoteHttpError extends Error {
  readonly status: number;
  readonly body: string;
  readonly url: string;
  readonly method: string;
  constructor(status: number, statusText: string, body: string, url: string, method: string) {
    super(`${String(status)} ${statusText} - ${body}`);
    this.status = status;
    this.body = body;
    this.url = url;
    this.method = method;
  }
}

interface HttpOptions extends RequestInit {
  token?: string;
}

async function http(url: string, init: HttpOptions = {}): Promise<Response> {
  const { token, headers: rawHeaders, ...rest } = init;
  const headers = new Headers(rawHeaders ?? {});
  if (!headers.has("Content-Type") && rest.body) {
    headers.set("Content-Type", "application/json");
  }
  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  const response = await fetch(url, { ...rest, headers });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new RemoteHttpError(response.status, response.statusText, text, url, rest.method ?? "GET");
  }

  return response;
}

async function httpJson<T>(url: string, init: HttpOptions = {}): Promise<T> {
  const response = await http(url, init);
  return (await response.json()) as T;
}

function actorBase(endpoint: string, identity: RemoteActorIdentity): string {
  return `${endpoint}/pods/${identity.pod_name}/actors/${identity.actor_id}`;
}

export interface ManagerWorkspaceResponse {
  workspace?: {
    workspace_id?: string;
    backend?: {
      pod_name?: string;
      actor_id?: string;
    };
    metadata?: Record<string, unknown>;
  };
}

export interface ManagerProjectListResponse {
  projects?: Array<{ project_id?: string; metadata?: Record<string, unknown> }>;
}

export interface ManagerProjectResponse {
  project?: { project_id?: string; metadata?: Record<string, unknown> };
}

/** Descriptor fields the CLI may send. paseo-core mints `id` and rejects any other field. */
export interface ApplicationDescriptorInput {
  name?: string;
  description?: string;
  owner?: string;
}

export interface ApplicationDescriptor {
  id: string | null;
  name: string | null;
  description: string | null;
  owner: string | null;
}

const APPLICATION_FIELD_LIMITS: Record<keyof ApplicationDescriptorInput, { min: number; max: number }> = {
  name: { min: 1, max: 200 },
  description: { min: 0, max: 2000 },
  owner: { min: 1, max: 256 },
};

/** Trims the supplied fields, drops absent ones, and enforces paseo-core's length rules. */
export function normalizeApplicationDescriptor(input: ApplicationDescriptorInput): ApplicationDescriptorInput {
  const result: ApplicationDescriptorInput = {};
  for (const field of ["name", "description", "owner"] as const) {
    const raw = input[field];
    if (raw === undefined) continue;
    const value = raw.trim();
    const { min, max } = APPLICATION_FIELD_LIMITS[field];
    if (value.length < min || value.length > max) {
      throw new Error(
        `Application ${field} must be ${min === 0 ? `at most ${String(max)}` : `${String(min)}-${String(max)}`} characters (got ${String(value.length)})`,
      );
    }
    result[field] = value;
  }
  return result;
}

export function defaultApplicationDescriptor(
  workspaceId: string,
  options: { label?: string; owner?: string } = {},
): ApplicationDescriptorInput {
  const label = options.label?.trim();
  const owner = options.owner?.trim();
  return {
    name: workspaceId,
    description: label || `Reffy workspace backend for ${workspaceId}`,
    ...(owner ? { owner } : {}),
  };
}

function readApplicationDescriptor(value: unknown): ApplicationDescriptor | null {
  // Paseo returns either `{ application: {...} }` or the bare descriptor.
  const source = isObject(value) && isObject(value.application) ? value.application : value;
  if (!isObject(source)) return null;
  const field = (key: string): string | null => (typeof source[key] === "string" ? source[key] : null);
  return { id: field("id"), name: field("name"), description: field("description"), owner: field("owner") };
}

export interface CreateManagerActorResult {
  actorId: string;
  managerAuthToken: string;
  application?: ApplicationDescriptor;
}

export class PaseoManagerClient {
  private readonly endpoint: string;
  private readonly identity: RemoteActorIdentity;
  private readonly token?: string;

  constructor(endpoint: string, identity: RemoteActorIdentity, token?: string) {
    this.endpoint = endpoint;
    this.identity = identity;
    this.token = token;
  }

  private base(): string {
    return actorBase(this.endpoint, this.identity);
  }

  private requireToken(): string {
    if (!this.token) {
      throw new Error(
        "Manager request requires PASEO_TOKEN to be set in the environment. Add it to your .env (or export it) and retry.",
      );
    }
    return this.token;
  }

  /** Create a pod. Pod creation is gated by the deployment provisioning credential, like manager creation. */
  async createPod(provisioningToken: string): Promise<string> {
    const result = await httpJson<{ podName: string }>(`${this.endpoint}/pods`, { method: "POST", token: provisioningToken });
    if (!isNonEmptyString(result.podName)) {
      throw new Error("Paseo create pod response missing podName");
    }
    return result.podName.trim();
  }

  async createManagerActor(
    podName: string,
    provisioningToken: string,
    application?: ApplicationDescriptorInput,
  ): Promise<CreateManagerActorResult> {
    const result = await httpJson<{ actorId: string; managerAuthToken: string; application?: unknown }>(
      `${this.endpoint}/pods/${podName}/actors`,
      {
        method: "POST",
        // Actor creation is gated by the deployment provisioning credential, not the manager token.
        token: provisioningToken,
        body: JSON.stringify({
          config: {
            actorType: REMOTE_MANAGER_ACTOR_TYPE,
            version: REMOTE_MANAGER_VERSION,
            schema: { type: "object" },
            params: {},
            // Must sit inside `config`; paseo-core silently ignores a sibling block.
            ...(application ? { application } : {}),
          },
        }),
      },
    );
    if (!isNonEmptyString(result.actorId)) {
      throw new Error("Paseo create manager actor response missing actorId");
    }
    if (!isNonEmptyString(result.managerAuthToken)) {
      throw new Error(
        "Paseo create manager actor response missing managerAuthToken. The backend may not yet expose bearer-token issuance for reffyWorkspaceManager.v1.",
      );
    }
    const stored = readApplicationDescriptor(result.application);
    return {
      actorId: result.actorId.trim(),
      managerAuthToken: result.managerAuthToken.trim(),
      ...(stored ? { application: stored } : {}),
    };
  }

  async getApplication(): Promise<ApplicationDescriptor> {
    const result = await httpJson<unknown>(`${this.base()}/application`, { token: this.requireToken() });
    const descriptor = readApplicationDescriptor(result);
    if (!descriptor) throw new Error("Manager getApplication response missing application descriptor");
    return descriptor;
  }

  async setApplication(patch: ApplicationDescriptorInput): Promise<ApplicationDescriptor> {
    const result = await httpJson<unknown>(`${this.base()}/application`, {
      method: "PUT",
      token: this.requireToken(),
      body: JSON.stringify(patch),
    });
    const descriptor = readApplicationDescriptor(result);
    if (!descriptor) throw new Error("Manager setApplication response missing application descriptor");
    return descriptor;
  }

  async createWorkspace(workspaceId: string, metadata?: Record<string, unknown>): Promise<RemoteActorIdentity> {
    const result = await httpJson<ManagerWorkspaceResponse>(`${this.base()}/workspaces`, {
      method: "POST",
      token: this.requireToken(),
      body: JSON.stringify({
        workspace_id: workspaceId,
        metadata: metadata ?? {},
        controller: { client: "reffy-cli" },
      }),
    });
    return extractWorkspaceBackendIdentity(result, workspaceId, "createWorkspace");
  }

  async getWorkspace(workspaceId: string): Promise<RemoteActorIdentity> {
    const result = await httpJson<ManagerWorkspaceResponse>(
      `${this.base()}/workspaces/${encodeURIComponent(workspaceId)}`,
      { token: this.requireToken() },
    );
    return extractWorkspaceBackendIdentity(result, workspaceId, "getWorkspace");
  }

  async registerProject(workspaceId: string, projectId: string): Promise<{ alreadyRegistered: boolean }> {
    try {
      await http(
        `${this.base()}/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(projectId)}`,
        {
          method: "POST",
          token: this.requireToken(),
          body: JSON.stringify({
            owner: { source: "reffy-cli" },
            metadata: { source: "reffy-cli" },
          }),
        },
      );
      return { alreadyRegistered: false };
    } catch (error) {
      if (error instanceof RemoteHttpError && error.status === 409) {
        return { alreadyRegistered: true };
      }
      throw error;
    }
  }

  async listProjects(workspaceId: string): Promise<ManagerProjectListResponse> {
    return await httpJson<ManagerProjectListResponse>(
      `${this.base()}/workspaces/${encodeURIComponent(workspaceId)}/projects`,
      { token: this.requireToken() },
    );
  }

  async getProject(workspaceId: string, projectId: string): Promise<ManagerProjectResponse> {
    return await httpJson<ManagerProjectResponse>(
      `${this.base()}/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(projectId)}`,
      { token: this.requireToken() },
    );
  }

  async deleteWorkspace(workspaceId: string): Promise<{ alreadyAbsent: boolean }> {
    try {
      await http(`${this.base()}/workspaces/${encodeURIComponent(workspaceId)}`, {
        method: "DELETE",
        token: this.requireToken(),
      });
      return { alreadyAbsent: false };
    } catch (error) {
      if (error instanceof RemoteHttpError && error.status === 404) {
        return { alreadyAbsent: true };
      }
      throw error;
    }
  }
}

function extractWorkspaceBackendIdentity(
  response: ManagerWorkspaceResponse,
  workspaceId: string,
  context: string,
): RemoteActorIdentity {
  const workspace = response.workspace;
  if (!isObject(workspace)) {
    throw new Error(`Manager ${context} response missing workspace envelope for "${workspaceId}"`);
  }
  const backend = workspace.backend;
  if (!isObject(backend)) {
    throw new Error(`Manager ${context} response missing workspace.backend for "${workspaceId}"`);
  }
  if (!isNonEmptyString(backend.pod_name) || !isNonEmptyString(backend.actor_id)) {
    throw new Error(`Manager ${context} response missing workspace.backend.pod_name or actor_id for "${workspaceId}"`);
  }
  return { pod_name: backend.pod_name.trim(), actor_id: backend.actor_id.trim() };
}

export interface ProjectDocumentListResponse {
  documents?: Array<{ path?: string; content?: string; content_type?: string; metadata?: Record<string, unknown> }>;
}

export interface ProjectDocumentResponse {
  document?: { path?: string; content?: string; content_type?: string; metadata?: Record<string, unknown> };
}

export interface ProjectSnapshotResponse {
  snapshot?: Record<string, unknown>;
  documents?: Array<{ path?: string }>;
}

export interface ChangeFeedEntry {
  seq: number;
  scope: "source" | "workspace";
  project_id: string | null;
  path: string;
  change: "upsert" | "delete";
  digest: string | null;
  content_type: string;
  changed_at: number;
}

export interface ChangeFeedPage {
  changes: ChangeFeedEntry[];
  latest_seq: number;
  has_more: boolean;
  next_since: number;
}

export interface ChangeFeedQuery {
  since?: number;
  limit?: number;
  projectId?: string;
  prefix?: string;
}

export const CHANGE_FEED_MAX_LIMIT = 1000;
const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/;

function isCursor(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/**
 * Validate a change-feed page against paseo-core's `reconstitute-workspace-change-feed` contract
 * (revision sha256:07417278…d5ef): entries strictly ascending within `since < seq <= latest_seq`,
 * and `next_since` equal to the last returned seq while `has_more` is true, `latest_seq` otherwise.
 */
export function validateChangeFeedPage(raw: unknown, since?: number): ChangeFeedPage {
  const fail = (detail: string): never => {
    throw new Error(`Invalid change feed response: ${detail}`);
  };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) fail("expected a JSON object");
  const page = raw as Record<string, unknown>;
  const missing = ["changes", "latest_seq", "has_more", "next_since"].filter((key) => !(key in page));
  if (missing.length > 0) fail(`missing ${missing.join(", ")}`);
  if (!Array.isArray(page.changes)) fail("changes must be an array");
  if (!isCursor(page.latest_seq)) fail("latest_seq must be a non-negative safe integer");
  if (typeof page.has_more !== "boolean") fail("has_more must be a boolean");
  if (!isCursor(page.next_since)) fail("next_since must be a non-negative safe integer");
  const latestSeq = page.latest_seq as number;
  const hasMore = page.has_more as boolean;
  const nextSince = page.next_since as number;

  const changes: ChangeFeedEntry[] = [];
  let previous = since ?? 0;
  for (const [index, rawEntry] of (page.changes as unknown[]).entries()) {
    const at = `changes[${String(index)}]`;
    if (!rawEntry || typeof rawEntry !== "object") fail(`${at} must be an object`);
    const entry = rawEntry as Record<string, unknown>;
    if (!isCursor(entry.seq) || entry.seq === 0) fail(`${at}.seq must be a positive safe integer`);
    const seq = entry.seq as number;
    if (seq > latestSeq) fail(`${at}.seq ${String(seq)} is above latest_seq ${String(latestSeq)}`);
    if (index > 0 && seq <= previous) {
      fail(`sequence numbers are not strictly ascending (${String(previous)} then ${String(seq)})`);
    }
    if (index === 0 && since !== undefined && seq <= since) {
      fail(`${at}.seq ${String(seq)} is not after the requested cursor ${String(since)}`);
    }
    if (entry.scope !== "source" && entry.scope !== "workspace") fail(`${at}.scope must be "source" or "workspace"`);
    if (entry.scope === "source" && (typeof entry.project_id !== "string" || !entry.project_id)) {
      fail(`${at}.project_id must be a project id for a source entry`);
    }
    if (entry.scope === "workspace" && entry.project_id !== null) fail(`${at}.project_id must be null for a workspace entry`);
    if (typeof entry.path !== "string" || !entry.path) fail(`${at}.path must be a non-empty string`);
    if (entry.change !== "upsert" && entry.change !== "delete") fail(`${at}.change must be "upsert" or "delete"`);
    if (entry.change === "upsert" && (typeof entry.digest !== "string" || !DIGEST_PATTERN.test(entry.digest))) {
      fail(`${at}.digest must be sha256:<64 lowercase hex> for an upsert`);
    }
    if (entry.change === "delete" && entry.digest !== null) fail(`${at}.digest must be null for a delete`);
    if (typeof entry.content_type !== "string") fail(`${at}.content_type must be a string`);
    if (!isCursor(entry.changed_at)) fail(`${at}.changed_at must be epoch milliseconds`);
    previous = seq;
    changes.push(entry as unknown as ChangeFeedEntry);
  }

  if (since === undefined) {
    if (changes.length > 0 || hasMore) fail("a request without since must return no changes and has_more false");
    if (nextSince !== latestSeq) fail("next_since must equal latest_seq when no since is given");
  } else if (since > latestSeq) {
    fail(`latest_seq ${String(latestSeq)} is below the requested cursor ${String(since)}`);
  } else if (hasMore) {
    if (changes.length === 0) fail("has_more is true but no changes were returned");
    if (nextSince !== changes[changes.length - 1].seq) fail("next_since must equal the last returned seq while has_more is true");
  } else if (nextSince !== latestSeq) {
    fail("next_since must equal latest_seq when has_more is false");
  }

  return { changes, latest_seq: latestSeq, has_more: hasMore, next_since: nextSince };
}

/** The workspace backend has no change feed. Permanent until the backend is upgraded, so callers do not retry. */
export class ChangeFeedUnavailableError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ChangeFeedUnavailableError";
  }
}

export class PaseoWorkspaceBackendClient {
  private readonly endpoint: string;
  private readonly identity: RemoteActorIdentity;
  private readonly token: string;

  constructor(endpoint: string, identity: RemoteActorIdentity, token: string) {
    if (!token) {
      throw new Error(
        "PaseoWorkspaceBackendClient requires a bearer token. Set PASEO_TOKEN in your .env (or export it) before invoking remote commands.",
      );
    }
    this.endpoint = endpoint;
    this.identity = identity;
    this.token = token;
  }

  private base(): string {
    return `${actorBase(this.endpoint, this.identity)}/workspace`;
  }

  async getWorkspace(): Promise<RemoteWorkspaceSummary> {
    return await httpJson<RemoteWorkspaceSummary>(this.base(), { token: this.token });
  }

  async importProject(
    projectId: string,
    documents: RemoteDocument[],
    replaceMissing = true,
  ): Promise<RemoteImportResult> {
    return await httpJson<RemoteImportResult>(
      `${this.base()}/projects/${encodeURIComponent(projectId)}/import`,
      {
        method: "POST",
        token: this.token,
        body: JSON.stringify({ documents, replace_missing: replaceMissing }),
      },
    );
  }

  /** Delete one source document. Resolves "not_found" when the path is already gone. */
  async deleteProjectDocument(projectId: string, documentPath: string): Promise<"deleted" | "not_found"> {
    try {
      await http(
        `${this.base()}/projects/${encodeURIComponent(projectId)}/documents?path=${encodeURIComponent(documentPath)}`,
        { method: "DELETE", token: this.token },
      );
      return "deleted";
    } catch (error) {
      if (error instanceof RemoteHttpError && error.status === 404) return "not_found";
      throw error;
    }
  }

  /** Read the workspace change feed. Maps a missing route and a rejected query to explanatory errors. */
  async listChanges(query: ChangeFeedQuery = {}): Promise<ChangeFeedPage> {
    const params = new URLSearchParams();
    if (query.since !== undefined) params.set("since", String(query.since));
    if (query.limit !== undefined) params.set("limit", String(query.limit));
    if (query.projectId !== undefined) params.set("project_id", query.projectId);
    if (query.prefix !== undefined) params.set("prefix", query.prefix);
    const search = params.toString();
    let raw: unknown;
    try {
      raw = await httpJson<unknown>(`${this.base()}/changes${search ? `?${search}` : ""}`, { token: this.token });
    } catch (error) {
      if (error instanceof RemoteHttpError && error.status === 404) {
        throw new ChangeFeedUnavailableError(
          `The workspace backend does not offer a change feed yet (404). It needs paseo-core's change-feed upgrade (reconstitute-workspace-change-feed). Response: ${error.body || "(empty)"}`,
          { cause: error },
        );
      }
      if (error instanceof RemoteHttpError && error.status === 400) {
        let detail = error.body;
        try {
          const body = JSON.parse(error.body) as { error?: unknown; message?: unknown };
          if (body.error === "invalid_change_query") {
            detail = typeof body.message === "string" ? body.message : "invalid_change_query";
          }
        } catch {
          // keep the raw body
        }
        throw new Error(
          `The workspace backend rejected the change-feed query: ${detail}. A cursor above the current latest_seq usually belongs to a different workspace.`,
          { cause: error },
        );
      }
      throw error;
    }
    return validateChangeFeedPage(raw, query.since);
  }

  async listProjectDocuments(
    projectId: string,
    options: { prefix?: string } = {},
  ): Promise<ProjectDocumentListResponse> {
    const params = new URLSearchParams();
    if (options.prefix) params.set("prefix", options.prefix);
    const query = params.toString();
    return await httpJson<ProjectDocumentListResponse>(
      `${this.base()}/projects/${encodeURIComponent(projectId)}/documents${query ? `?${query}` : ""}`,
      { token: this.token },
    );
  }

  async getProjectDocument(projectId: string, documentPath: string): Promise<ProjectDocumentResponse> {
    return await httpJson<ProjectDocumentResponse>(
      `${this.base()}/projects/${encodeURIComponent(projectId)}/documents?path=${encodeURIComponent(documentPath)}`,
      { token: this.token },
    );
  }

  async getProjectSnapshot(projectId: string): Promise<ProjectSnapshotResponse> {
    return await httpJson<ProjectSnapshotResponse>(
      `${this.base()}/projects/${encodeURIComponent(projectId)}/snapshot`,
      { token: this.token },
    );
  }
}

export interface EnsureManagerInitOptions {
  endpoint: string;
  managerPodName?: string;
  managerActorId?: string;
  provision: boolean;
  existingConfig: RemoteLinkConfig | null;
  // Required only when a manager actor will be created. Sent on that one request; never persisted.
  provisioningToken?: string;
  // Sent inside `config` only when a manager actor is created.
  application?: ApplicationDescriptorInput;
}

export interface EnsureManagerInitResult {
  config: RemoteLinkConfig;
  created_pod: boolean;
  created_actor: boolean;
  /** Bearer token returned by the backend when a fresh manager actor was created. Only set when `created_actor` is true. */
  manager_auth_token?: string;
  /** Stored descriptor returned by Paseo. Only set when `created_actor` is true and Paseo returned one. */
  application?: ApplicationDescriptor;
}

export const PROVISIONING_TOKEN_REQUIRED_MESSAGE =
  "`reffy remote init --provision` creates a Paseo manager actor, which requires PASEO_PROVISIONING_TOKEN (the deployment's provisioning credential, held by the Paseo operator). Add it to your .env or export it, then retry. The CLI never persists it.";

export async function ensureManagerInit(
  repoRoot: string,
  options: EnsureManagerInitOptions,
): Promise<EnsureManagerInitResult> {
  const endpoint = options.endpoint.trim();
  if (!endpoint) {
    throw new Error("Remote init requires an endpoint");
  }

  const prior = options.existingConfig;
  let podName = (options.managerPodName ?? prior?.manager.pod_name ?? "").trim();
  let actorId = (options.managerActorId ?? prior?.manager.actor_id ?? "").trim();
  let created_pod = false;
  let created_actor = false;
  let manager_auth_token: string | undefined;
  let application: ApplicationDescriptor | undefined;

  if (!podName && !options.provision) {
    throw new Error(
      "Remote init requires --manager-pod (or --provision to create a fresh pod and manager actor)",
    );
  }

  // Check the provisioning credential before any request so a missing credential
  // never leaves an orphaned pod behind.
  const provisioningToken = options.provisioningToken?.trim() ?? "";
  if ((!podName || !actorId) && options.provision && !provisioningToken) {
    throw new Error(PROVISIONING_TOKEN_REQUIRED_MESSAGE);
  }
  // Validate the descriptor up front too, so a rejected value never orphans a fresh pod.
  const descriptor = options.application ? normalizeApplicationDescriptor(options.application) : undefined;

  // createPod and createManagerActor both require the deployment provisioning credential
  // (PASEO_PROVISIONING_TOKEN); the manager actor created issues the manager token.
  const provisioner = new PaseoManagerClient(endpoint, {
    pod_name: podName || "pending-pod",
    actor_id: actorId || "pending-actor",
  });

  if (!podName) {
    podName = await provisioner.createPod(provisioningToken);
    created_pod = true;
  }

  if (!actorId) {
    if (!options.provision) {
      throw new Error(
        "Remote init requires --manager-actor unless --provision is set so the CLI can create a fresh manager actor",
      );
    }
    const result = await new PaseoManagerClient(endpoint, {
      pod_name: podName,
      actor_id: "pending-actor",
    }).createManagerActor(podName, provisioningToken, descriptor);
    actorId = result.actorId;
    manager_auth_token = result.managerAuthToken;
    application = result.application;
    created_actor = true;
  }

  // The application id belongs to the manager actor, so keep a saved one only for the same manager.
  const sameManager = prior?.manager.pod_name === podName && prior.manager.actor_id === actorId;
  const application_id = application?.id ?? (sameManager ? prior.application_id : undefined);
  const config: RemoteLinkConfig = {
    version: REMOTE_CONFIG_VERSION,
    provider: REMOTE_PROVIDER,
    manager: { pod_name: podName, actor_id: actorId },
    ...(application_id ? { application_id } : {}),
    targets: prior?.targets ?? {},
  };
  await writeRemoteConfig(repoRoot, config);
  return { config, created_pod, created_actor, manager_auth_token, application };
}

export type WorkspaceTargetMode = "create" | "resolve" | "auto";

export interface EnsureWorkspaceTargetOptions {
  workspaceId: string;
  mode: WorkspaceTargetMode;
  endpoint: string;
  token: string;
  metadata?: Record<string, unknown>;
}

export interface EnsureWorkspaceTargetResult {
  config: RemoteLinkConfig;
  workspace_backend: RemoteActorIdentity;
  outcome: "created" | "resolved" | "reused";
}

export async function ensureWorkspaceTarget(
  repoRoot: string,
  config: RemoteLinkConfig,
  options: EnsureWorkspaceTargetOptions,
): Promise<EnsureWorkspaceTargetResult> {
  const manager = new PaseoManagerClient(options.endpoint, config.manager, options.token);
  const existing = config.targets[options.workspaceId];

  if (options.mode === "resolve" || (options.mode === "auto" && existing)) {
    try {
      const backend = await manager.getWorkspace(options.workspaceId);
      const nextConfig = await upsertWorkspaceTarget(repoRoot, config, options.workspaceId, backend);
      return { config: nextConfig, workspace_backend: backend, outcome: existing ? "reused" : "resolved" };
    } catch (error) {
      if (options.mode === "resolve") throw error;
      // fall through to create on auto
    }
  }

  // create (or auto with no existing)
  try {
    const backend = await manager.createWorkspace(options.workspaceId, options.metadata);
    const nextConfig = await upsertWorkspaceTarget(repoRoot, config, options.workspaceId, backend);
    return { config: nextConfig, workspace_backend: backend, outcome: "created" };
  } catch (error) {
    if (error instanceof RemoteHttpError && error.status === 409) {
      const backend = await manager.getWorkspace(options.workspaceId);
      const nextConfig = await upsertWorkspaceTarget(repoRoot, config, options.workspaceId, backend);
      return { config: nextConfig, workspace_backend: backend, outcome: "resolved" };
    }
    throw error;
  }
}

export function extractWorkspaceSummaryIdentity(summary: RemoteWorkspaceSummary): {
  workspace_id?: string | null;
  actor_type?: string | null;
  backend_version?: string | null;
  document_count?: number | null;
  registered_project_count?: number | null;
} {
  const top = summary as Record<string, unknown>;
  const source = isObject(summary.source) ? summary.source : {};
  const workspace = isObject(summary.workspace) ? summary.workspace : {};
  const stats = isObject(summary.stats) ? summary.stats : {};
  const actorType =
    typeof source.actor_type === "string"
      ? source.actor_type
      : typeof top.actor_type === "string"
        ? (top.actor_type as string)
        : null;
  const backendVersion =
    typeof source.version === "string"
      ? source.version
      : typeof top.version === "string"
        ? (top.version as string)
        : null;
  const documentCount =
    typeof stats.document_count === "number"
      ? stats.document_count
      : typeof stats.source_document_count === "number"
        ? stats.source_document_count
        : null;
  return {
    workspace_id: typeof workspace.workspace_id === "string" ? workspace.workspace_id : null,
    actor_type: actorType,
    backend_version: backendVersion,
    document_count: documentCount,
    registered_project_count:
      typeof stats.registered_project_count === "number" ? stats.registered_project_count : null,
  };
}

export function assertWorkspaceSummaryIdentity(
  summary: RemoteWorkspaceSummary,
  expectedWorkspaceId: string,
): void {
  const remote = extractWorkspaceSummaryIdentity(summary);
  if (!remote.workspace_id) {
    throw new Error(
      "Remote workspace summary did not include a workspace.workspace_id envelope. The linked actor may be a legacy v1 backend or a non-workspace actor. Reinitialize against reffyWorkspaceManager.v1 + reffyRemoteBackend.v2 (`reffy remote init`) and repush with `reffy remote push`.",
    );
  }
  if (remote.workspace_id !== expectedWorkspaceId) {
    throw new Error(
      `Remote identity mismatch: expected workspace_id=${expectedWorkspaceId} but workspace backend reported workspace_id=${String(remote.workspace_id)}. Re-resolve the workspace through the manager (\`reffy remote workspace get ${expectedWorkspaceId}\`) or reinitialize linkage.`,
    );
  }
}

export function validateImportResult(result: RemoteImportResult): ValidatedImportResult {
  const requiredKeys = ["imported", "created", "updated", "deleted"] as const;
  const missing = requiredKeys.filter((key) => typeof result[key] !== "number");
  if (missing.length > 0) {
    throw new Error(`Remote import response missing numeric field(s): ${missing.join(", ")}`);
  }

  return {
    imported: result.imported as number,
    created: result.created as number,
    updated: result.updated as number,
    deleted: result.deleted as number,
  };
}

async function collectFiles(dirPath: string): Promise<string[]> {
  const entries = await fs.readdir(dirPath, { withFileTypes: true });
  const files: string[] = [];

  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "state") continue;
      files.push(...(await collectFiles(fullPath)));
      continue;
    }
    if (entry.isFile()) {
      files.push(fullPath);
    }
  }

  return files;
}

function inferContentType(filePath: string): string {
  if (filePath.endsWith(".json")) return "application/json";
  if (filePath.endsWith(".md")) return "text/markdown";
  return "text/plain";
}

export function toCanonicalRemotePath(refsDir: string, filePath: string): string {
  const relative = normalizeSeparators(path.relative(refsDir, filePath));
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error(`Cannot convert ${filePath} into a canonical .reffy path`);
  }
  return `.reffy/${relative}`;
}

export async function collectWorkspaceDocuments(repoRoot: string): Promise<RemoteDocument[]> {
  const refsDir = resolveRefsDir(repoRoot);
  const stat = await fs.stat(refsDir).catch(() => null);
  if (!stat || !stat.isDirectory()) {
    throw new Error(`Reffy directory not found: ${refsDir}`);
  }

  const files = await collectFiles(refsDir);
  const documents: RemoteDocument[] = [];
  for (const fullPath of files.sort()) {
    const content = await fs.readFile(fullPath, "utf8");
    const remotePath = toCanonicalRemotePath(refsDir, fullPath);
    documents.push({
      path: remotePath,
      content,
      content_type: inferContentType(remotePath),
      metadata: {
        source: "local-reffy-import",
        size_bytes: Buffer.byteLength(content, "utf8"),
      },
    });
  }

  return documents;
}

export const MASS_DELETION_THRESHOLD = 0.05;
const CHANGES_PREFIX = `${DEFAULT_PLANNING_RELATIVE_DIR}/changes/`;
const ARCHIVE_PREFIX = `${CHANGES_PREFIX}archive/`;

export interface PushPlan {
  added: string[];
  updated: string[];
  unchanged: string[];
  /** Remote paths missing locally: deleted by a pruning push, kept otherwise. */
  remote_only: string[];
  verified_archive_moves: string[];
  remote_document_count: number;
}

/** Map a canonical dated archive file back to its active change path. */
export function activePathForArchive(archivePath: string): string | undefined {
  if (!archivePath.startsWith(ARCHIVE_PREFIX)) return undefined;
  const match = /^(\d{4}-\d{2}-\d{2})-([^/]+)\/(.+)$/s.exec(archivePath.slice(ARCHIVE_PREFIX.length));
  if (!match) return undefined;

  const [, date, changeId, relativePath] = match;
  if (changeId === "archive") return undefined;
  const archiveDate = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(archiveDate.getTime()) || archiveDate.toISOString().slice(0, 10) !== date) return undefined;
  return `${CHANGES_PREFIX}${changeId}/${relativePath}`;
}

/**
 * Classify each path relative to the selected remote project. A path is unchanged only when the
 * remote content is identical and the remote content type, when reported, matches the local one.
 * A remote document without string content is treated as updated, since equality cannot be confirmed.
 */
export function computePushPlan(
  local: RemoteDocument[],
  remote: ProjectDocumentListResponse["documents"],
): PushPlan {
  const remoteByPath = new Map<string, string | undefined>();
  const remoteContentTypes = new Map<string, string>();
  for (const document of remote ?? []) {
    if (typeof document.path !== "string" || !document.path) continue;
    remoteByPath.set(document.path, typeof document.content === "string" ? document.content : undefined);
    if (typeof document.content_type === "string") remoteContentTypes.set(document.path, document.content_type);
  }

  const plan: PushPlan = {
    added: [],
    updated: [],
    unchanged: [],
    remote_only: [],
    verified_archive_moves: [],
    remote_document_count: remoteByPath.size,
  };
  const localPaths = new Set<string>();
  const matchingArchiveSources = new Set<string>();
  for (const document of local) {
    localPaths.add(document.path);
    const activePath = activePathForArchive(document.path);
    if (activePath !== undefined && remoteByPath.get(activePath) === document.content) {
      matchingArchiveSources.add(activePath);
    }
    if (!remoteByPath.has(document.path)) {
      plan.added.push(document.path);
    } else if (
      remoteByPath.get(document.path) === document.content
      && (remoteContentTypes.get(document.path) ?? document.content_type) === document.content_type
    ) {
      plan.unchanged.push(document.path);
    } else {
      plan.updated.push(document.path);
    }
  }
  for (const remotePath of remoteByPath.keys()) {
    if (!localPaths.has(remotePath)) plan.remote_only.push(remotePath);
  }

  plan.added.sort();
  plan.updated.sort();
  plan.unchanged.sort();
  plan.remote_only.sort();
  plan.verified_archive_moves = plan.remote_only.filter((remotePath) => matchingArchiveSources.has(remotePath));
  return plan;
}

export function countGuardedDeletions(plan: PushPlan): number {
  return plan.remote_only.length - plan.verified_archive_moves.length;
}

/** True when pruning would delete more than the allowed share of the project's remote documents. */
export function exceedsMassDeletionGuard(plan: PushPlan, threshold = MASS_DELETION_THRESHOLD): boolean {
  if (plan.remote_document_count === 0) return false;
  return countGuardedDeletions(plan) / plan.remote_document_count > threshold;
}
