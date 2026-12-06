import { promises as fs } from "node:fs";
import path from "node:path";
import { lookup as mimeLookup } from "mime-types";

import type { Artifact, CampaignMembership, Manifest } from "./types.js";

export const MANIFEST_VERSION = 1;

const KIND_EXTENSIONS: Record<string, string[]> = {
  note: [".md"],
  json: [".json"],
  diagram: [".excalidraw"],
  image: [".png", ".jpg", ".jpeg"],
  html: [".html", ".htm"],
  pdf: [".pdf"],
  doc: [".doc", ".docx"],
  file: [],
};

const PROJECT_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const WORKSPACE_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const FALLBACK_WORKSPACE_ID = "reffy-workspace";

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string") return false;
  return !Number.isNaN(Date.parse(value));
}

function isProjectId(value: unknown): value is string {
  return typeof value === "string" && PROJECT_ID_PATTERN.test(value);
}

function isWorkspaceId(value: unknown): value is string {
  return typeof value === "string" && WORKSPACE_ID_PATTERN.test(value);
}

function isWorkspaceName(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    !/[\\/\r\n\t]/.test(value)
  );
}

function slugifyWorkspaceId(value: string): string | null {
  const slug = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug.length > 0 ? slug : null;
}

function slugifyIdentity(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function relativePathSafe(filename: string): boolean {
  if (path.isAbsolute(filename)) return false;
  const normalized = path.normalize(filename);
  return !normalized.startsWith("..") && !normalized.includes(`${path.sep}..${path.sep}`);
}

export function allowedKindExtensions(): Record<string, string[]> {
  return Object.fromEntries(Object.entries(KIND_EXTENSIONS).map(([kind, extensions]) => [kind, [...extensions]]));
}

export interface ManifestIdentityDefaults {
  project_id: string;
  workspace_ids: string[];
}

export function deriveManifestIdentity(repoRoot: string): ManifestIdentityDefaults {
  const candidate = slugifyIdentity(path.basename(path.resolve(repoRoot)));
  const identity = candidate || FALLBACK_WORKSPACE_ID;
  return {
    project_id: identity,
    workspace_ids: [identity],
  };
}

export function createManifest(repoRoot: string, now = new Date().toISOString()): Manifest {
  const defaults = deriveManifestIdentity(repoRoot);
  return {
    version: MANIFEST_VERSION,
    created_at: now,
    updated_at: now,
    project_id: defaults.project_id,
    workspace_ids: defaults.workspace_ids,
    artifacts: [],
  };
}

function normalizeWorkspaceIds(raw: Record<string, unknown>, fallback: string[]): string[] {
  const explicit = Array.isArray(raw.workspace_ids)
    ? (raw.workspace_ids as unknown[]).filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0)
    : null;
  if (explicit && explicit.length > 0) {
    return Array.from(new Set(explicit.map((entry) => entry.trim())));
  }

  if (typeof raw.workspace_name === "string" && raw.workspace_name.trim().length > 0) {
    const migrated = slugifyWorkspaceId(raw.workspace_name) ?? raw.workspace_name.trim();
    return [migrated];
  }

  return [...fallback];
}

export function normalizeManifest(raw: unknown, repoRoot: string): Manifest {
  const now = new Date().toISOString();
  const defaults = deriveManifestIdentity(repoRoot);

  if (Array.isArray(raw)) {
    return {
      version: 0,
      created_at: now,
      updated_at: now,
      project_id: defaults.project_id,
      workspace_ids: defaults.workspace_ids,
      artifacts: raw as Artifact[],
    };
  }

  if (!isObject(raw)) {
    return createManifest(repoRoot, now);
  }

  const artifacts = Array.isArray(raw.artifacts) ? (raw.artifacts as Artifact[]) : [];
  const workspaceIds = normalizeWorkspaceIds(raw, defaults.workspace_ids);
  return {
    version: typeof raw.version === "number" ? raw.version : MANIFEST_VERSION,
    created_at: typeof raw.created_at === "string" ? raw.created_at : now,
    updated_at: typeof raw.updated_at === "string" ? raw.updated_at : now,
    project_id: typeof raw.project_id === "string" ? raw.project_id : defaults.project_id,
    workspace_ids: workspaceIds,
    // Preserved verbatim so rewrites never drop memberships; validation reports malformed entries.
    ...(Array.isArray(raw.campaigns) ? { campaigns: raw.campaigns as CampaignMembership[] } : {}),
    artifacts,
  };
}

export function inferArtifactType(filePath: string): { kind: string; mime_type: string } {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".excalidraw") return { kind: "diagram", mime_type: "application/json" };
  if (ext === ".png") return { kind: "image", mime_type: "image/png" };
  if (ext === ".jpg" || ext === ".jpeg") return { kind: "image", mime_type: "image/jpeg" };
  if (ext === ".html" || ext === ".htm") return { kind: "html", mime_type: "text/html" };
  if (ext === ".pdf") return { kind: "pdf", mime_type: "application/pdf" };
  if (ext === ".doc") return { kind: "doc", mime_type: "application/msword" };
  if (ext === ".docx") {
    return {
      kind: "doc",
      mime_type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    };
  }
  if (ext === ".json") return { kind: "json", mime_type: "application/json" };
  if (ext === ".md") return { kind: "note", mime_type: "text/markdown" };
  const guessed = mimeLookup(path.basename(filePath)) || "application/octet-stream";
  return { kind: "file", mime_type: guessed.toString() };
}

export interface ManifestValidationResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
  artifact_count: number;
}

function validateArtifactShape(value: unknown, index: number, errors: string[]): value is Artifact {
  if (!isObject(value)) {
    errors.push(`artifacts[${index}] must be an object`);
    return false;
  }

  const requiredStringFields = ["id", "name", "filename", "kind", "mime_type", "created_at", "updated_at"] as const;
  for (const field of requiredStringFields) {
    if (typeof value[field] !== "string" || value[field].length === 0) {
      errors.push(`artifacts[${index}].${field} must be a non-empty string`);
    }
  }

  if (typeof value.size_bytes !== "number" || Number.isNaN(value.size_bytes) || value.size_bytes < 0) {
    errors.push(`artifacts[${index}].size_bytes must be a non-negative number`);
  }

  if (!Array.isArray(value.tags) || value.tags.some((tag) => typeof tag !== "string")) {
    errors.push(`artifacts[${index}].tags must be an array of strings`);
  }
  if (value.status !== undefined && typeof value.status !== "string") {
    errors.push(`artifacts[${index}].status must be a string when provided`);
  }
  if (value.related_changes !== undefined) {
    if (!Array.isArray(value.related_changes) || value.related_changes.some((entry) => typeof entry !== "string")) {
      errors.push(`artifacts[${index}].related_changes must be an array of strings when provided`);
    }
  }
  if (value.derived_outputs !== undefined) {
    if (!Array.isArray(value.derived_outputs) || value.derived_outputs.some((entry) => typeof entry !== "string")) {
      errors.push(`artifacts[${index}].derived_outputs must be an array of strings when provided`);
    }
  }

  if (!isIsoDate(value.created_at)) {
    errors.push(`artifacts[${index}].created_at must be an ISO timestamp`);
  }
  if (!isIsoDate(value.updated_at)) {
    errors.push(`artifacts[${index}].updated_at must be an ISO timestamp`);
  }

  return true;
}

function validateCampaignMemberships(value: unknown, workspaceIds: unknown, errors: string[]): void {
  if (!Array.isArray(value)) {
    errors.push("campaigns must be an array when provided");
    return;
  }
  const known = Array.isArray(workspaceIds) ? workspaceIds : [];
  const seen = new Set<string>();
  value.forEach((entry, index) => {
    const at = `campaigns[${String(index)}]`;
    if (!isObject(entry)) {
      errors.push(`${at} must be an object with name, workspace_id, and orchestrator`);
      return;
    }
    for (const key of ["name", "workspace_id", "orchestrator"] as const) {
      if (!isWorkspaceId(entry[key])) errors.push(`${at}.${key} must be a non-empty kebab-case string`);
    }
    for (const key of Object.keys(entry)) {
      if (!["name", "workspace_id", "orchestrator"].includes(key)) errors.push(`${at} has unknown field "${key}"`);
    }
    if (typeof entry.name === "string") {
      if (seen.has(entry.name)) errors.push(`${at} duplicates campaign "${entry.name}"`);
      seen.add(entry.name);
    }
    if (typeof entry.workspace_id === "string" && !known.includes(entry.workspace_id)) {
      errors.push(`${at} names workspace "${entry.workspace_id}", which is not one of workspace_ids`);
    }
  });
}

export async function validateManifest(manifestPath: string, artifactsDir: string): Promise<ManifestValidationResult> {
  const errors: string[] = [];
  const warnings: string[] = [];
  const repoRoot = path.dirname(path.dirname(manifestPath));

  let raw: unknown;
  try {
    raw = JSON.parse(await fs.readFile(manifestPath, "utf8")) as unknown;
  } catch (error) {
    return {
      ok: false,
      errors: [`manifest read/parse failed: ${String(error)}`],
      warnings,
      artifact_count: 0,
    };
  }

  if (!isObject(raw)) {
    return { ok: false, errors: ["manifest root must be an object"], warnings, artifact_count: 0 };
  }

  if (raw.version !== MANIFEST_VERSION) {
    errors.push(`version must be ${String(MANIFEST_VERSION)}`);
  }
  if (!isIsoDate(raw.created_at)) {
    errors.push("created_at must be an ISO timestamp");
  }
  if (!isIsoDate(raw.updated_at)) {
    errors.push("updated_at must be an ISO timestamp");
  }
  if (raw.project_id !== undefined && !isProjectId(raw.project_id)) {
    errors.push("project_id must be a non-empty kebab-case string");
  }
  if (raw.workspace_ids !== undefined) {
    if (!Array.isArray(raw.workspace_ids) || raw.workspace_ids.length === 0) {
      errors.push("workspace_ids must be a non-empty array of kebab-case strings when provided");
    } else {
      const seen = new Set<string>();
      raw.workspace_ids.forEach((entry, index) => {
        if (!isWorkspaceId(entry)) {
          errors.push(`workspace_ids[${index}] must be a non-empty kebab-case string`);
          return;
        }
        if (seen.has(entry)) {
          errors.push(`workspace_ids[${index}] duplicates "${entry}"`);
          return;
        }
        seen.add(entry);
      });
    }
  }
  if (raw.workspace_name !== undefined) {
    if (!isWorkspaceName(raw.workspace_name)) {
      errors.push("workspace_name must be a non-empty string without path separators or control characters");
    } else if (raw.workspace_ids === undefined) {
      warnings.push("workspace_name is deprecated; migrate to workspace_ids");
    }
  }
  if (raw.campaigns !== undefined) {
    validateCampaignMemberships(raw.campaigns, raw.workspace_ids, errors);
  }
  if (!Array.isArray(raw.artifacts)) {
    errors.push("artifacts must be an array");
  }

  const artifacts = Array.isArray(raw.artifacts) ? (raw.artifacts as unknown[]) : [];
  const seenIds = new Set<string>();
  const seenFiles = new Set<string>();
  const kinds = new Set(Object.keys(KIND_EXTENSIONS));

  for (let index = 0; index < artifacts.length; index += 1) {
    const item = artifacts[index];
    if (!validateArtifactShape(item, index, errors)) continue;

    if (seenIds.has(item.id)) errors.push(`duplicate artifact id: ${item.id}`);
    seenIds.add(item.id);

    if (seenFiles.has(item.filename)) errors.push(`duplicate artifact filename: ${item.filename}`);
    seenFiles.add(item.filename);

    for (const outputPath of item.derived_outputs ?? []) {
      const isRepositoryRelative =
        !path.isAbsolute(outputPath) &&
        relativePathSafe(outputPath) &&
        !/^[a-z][a-z0-9+.-]*:/i.test(outputPath);
      if (!isRepositoryRelative) continue;

      const outputStat = await fs.stat(path.resolve(repoRoot, outputPath)).catch(() => null);
      if (!outputStat?.isFile()) {
        errors.push(`artifacts[${index}] derived_outputs file is missing or not a file: ${outputPath}`);
      }
    }

    if (!relativePathSafe(item.filename)) {
      errors.push(`artifacts[${index}].filename must be a safe relative path`);
      continue;
    }

    if (!kinds.has(item.kind)) {
      errors.push(`artifacts[${index}].kind must be one of: ${Array.from(kinds).join(", ")}`);
    } else {
      const ext = path.extname(item.filename).toLowerCase();
      const allowed = KIND_EXTENSIONS[item.kind];
      if (allowed.length > 0 && !allowed.includes(ext)) {
        errors.push(`artifacts[${index}] kind "${item.kind}" requires one of: ${allowed.join(", ")}`);
      }
    }

    const artifactPath = path.join(artifactsDir, item.filename);
    const stat = await fs.stat(artifactPath).catch(() => null);
    if (!stat || !stat.isFile()) {
      errors.push(`artifacts[${index}] file is missing: ${item.filename}`);
      continue;
    }

    if (stat.size !== item.size_bytes) {
      warnings.push(
        `artifacts[${index}] size_bytes (${String(item.size_bytes)}) differs from disk size (${String(stat.size)})`,
      );
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    artifact_count: artifacts.length,
  };
}

export function isManifest(value: unknown): value is Manifest {
  return isObject(value) && Array.isArray(value.artifacts) && value.version === MANIFEST_VERSION;
}
