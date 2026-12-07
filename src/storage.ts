import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { promises as fs } from "node:fs";
import path from "node:path";

import { createManifest, inferArtifactType, normalizeManifest, validateManifest } from "./manifest.js";
import { DEFAULT_PLANNING_RELATIVE_DIR, resolveCanonicalPlanningPath } from "./planning-paths.js";
import { resolveRefsDir } from "./refs-paths.js";
import type { Artifact, CampaignMembership, Manifest } from "./types.js";

function utcNow(): string {
  return new Date().toISOString();
}

export interface PreparedDerivedOutputReconciliation {
  updated: number;
  commit: () => Promise<void>;
}

export class ReferencesStore {
  public readonly repoRoot: string;
  public readonly refsDir: string;
  public readonly artifactsDir: string;
  public readonly manifestPath: string;

  constructor(repoRoot: string) {
    this.repoRoot = repoRoot;
    this.refsDir = resolveRefsDir(repoRoot);
    this.artifactsDir = path.join(this.refsDir, "artifacts");
    this.manifestPath = path.join(this.refsDir, "manifest.json");
    this.ensureStructure();
  }

  private ensureStructure(): void {
    mkdirSync(this.refsDir, { recursive: true });
    mkdirSync(this.artifactsDir, { recursive: true });
    void fs.access(this.manifestPath).catch(async () => {
      await this.writeManifest(this.emptyManifest());
    });
  }

  private emptyManifest(): Manifest {
    return createManifest(this.repoRoot, utcNow());
  }

  private async readManifest(): Promise<Manifest> {
    let raw: unknown;
    try {
      const text = await fs.readFile(this.manifestPath, "utf8");
      raw = JSON.parse(text) as unknown;
    } catch {
      return this.emptyManifest();
    }

    return normalizeManifest(raw, this.repoRoot);
  }

  private async writeManifest(manifest: Manifest): Promise<void> {
    await fs.writeFile(this.manifestPath, JSON.stringify(manifest, null, 2));
  }

  public async listArtifacts(): Promise<Artifact[]> {
    const manifest = await this.readManifest();
    return manifest.artifacts;
  }

  public async getWorkspaceIdentity(): Promise<{ project_id?: string; workspace_ids?: string[] }> {
    const manifest = await this.readManifest();
    return {
      project_id: manifest.project_id,
      workspace_ids: manifest.workspace_ids ? [...manifest.workspace_ids] : undefined,
    };
  }

  public async getCampaignMemberships(): Promise<CampaignMembership[]> {
    const manifest = await this.readManifest();
    return Array.isArray(manifest.campaigns) ? manifest.campaigns.map((entry) => ({ ...entry })) : [];
  }

  /** Record a campaign membership. Fails when the manifest already has an entry with that name. */
  public async addCampaignMembership(entry: CampaignMembership): Promise<void> {
    const manifest = await this.readManifest();
    const campaigns = Array.isArray(manifest.campaigns) ? manifest.campaigns : [];
    if (campaigns.some((existing) => existing.name === entry.name)) {
      throw new Error(`The manifest already records campaign "${entry.name}"`);
    }
    manifest.campaigns = [...campaigns, entry];
    manifest.updated_at = utcNow();
    await this.writeManifest(manifest);
  }

  public async getArtifact(artifactId: string): Promise<Artifact | null> {
    const manifest = await this.readManifest();
    return manifest.artifacts.find((item) => item.id === artifactId) ?? null;
  }

  public getArtifactPath(artifact: Artifact): string {
    return path.join(this.artifactsDir, artifact.filename);
  }

  private slugify(name: string): string {
    const cleaned = name
      .split("")
      .filter((ch) => /[\w\- ]/.test(ch))
      .join("")
      .trim()
      .replace(/\s+/g, "-")
      .toLowerCase();
    return cleaned || "untitled";
  }

  private async uniqueFilename(base: string, ext = ".md"): Promise<string> {
    let candidate = `${base}${ext}`;
    let counter = 2;
    while (true) {
      try {
        await fs.access(path.join(this.artifactsDir, candidate));
        candidate = `${base}-${counter}${ext}`;
        counter += 1;
      } catch {
        return candidate;
      }
    }
  }

  public async createArtifact(input: {
    name: string;
    content?: string | null;
    kind?: string | null;
    mime_type?: string | null;
    tags?: string[] | null;
  }): Promise<Artifact> {
    const id = randomUUID();
    const safe = this.slugify(input.name);
    const filename = await this.uniqueFilename(safe, ".md");
    const now = utcNow();
    const artifactPath = path.join(this.artifactsDir, filename);

    if (input.content !== undefined && input.content !== null) {
      await fs.writeFile(artifactPath, input.content, "utf8");
    }

    let sizeBytes = 0;
    try {
      const stat = await fs.stat(artifactPath);
      sizeBytes = stat.size;
    } catch {
      sizeBytes = 0;
    }

    const artifact: Artifact = {
      id,
      name: input.name,
      filename,
      kind: input.kind ?? "note",
      mime_type: input.mime_type ?? "text/markdown",
      size_bytes: sizeBytes,
      tags: input.tags ?? [],
      created_at: now,
      updated_at: now,
    };

    const manifest = await this.readManifest();
    manifest.updated_at = utcNow();
    manifest.artifacts.push(artifact);
    await this.writeManifest(manifest);
    return artifact;
  }

  public async reindexArtifacts(): Promise<{ added: number; removed: number; total: number; planning_outputs_updated: number }> {
    const manifest = await this.readManifest();
    const entries = await fs.readdir(this.artifactsDir, { withFileTypes: true });
    const filesOnDisk = new Set(entries.filter((entry) => entry.isFile()).map((entry) => entry.name));
    const beforeCount = manifest.artifacts.length;
    manifest.artifacts = manifest.artifacts.filter((artifact) => filesOnDisk.has(artifact.filename));
    const removed = beforeCount - manifest.artifacts.length;
    const artifactsByFilename = new Map(manifest.artifacts.map((artifact) => [artifact.filename, artifact]));
    const known = new Set(manifest.artifacts.map((a) => a.filename));
    let added = 0;
    let updated = 0;

    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const filePath = path.join(this.artifactsDir, entry.name);
      const stats = await fs.stat(filePath);
      const inferred = inferArtifactType(filePath);

      if (known.has(entry.name)) {
        const artifact = artifactsByFilename.get(entry.name);
        if (!artifact) continue;
        const previousUpdated = Date.parse(artifact.updated_at);
        const changedOnDisk =
          artifact.size_bytes !== stats.size ||
          artifact.kind !== inferred.kind ||
          artifact.mime_type !== inferred.mime_type ||
          Number.isNaN(previousUpdated) ||
          previousUpdated < stats.mtimeMs;

        if (changedOnDisk) {
          artifact.size_bytes = stats.size;
          artifact.kind = inferred.kind;
          artifact.mime_type = inferred.mime_type;
          artifact.updated_at = stats.mtime.toISOString();
          updated += 1;
        }
        continue;
      }

      const now = utcNow();
      const artifact: Artifact = {
        id: randomUUID(),
        name: path.basename(entry.name, path.extname(entry.name)).replace(/-/g, " ").trim() || "untitled",
        filename: entry.name,
        kind: inferred.kind,
        mime_type: inferred.mime_type,
        size_bytes: stats.size,
        tags: [],
        created_at: now,
        updated_at: now,
      };
      manifest.artifacts.push(artifact);
      added += 1;
    }

    const planningOutputsUpdated = await this.reconcileActiveChangeOutputs(manifest);

    if (added > 0 || removed > 0 || updated > 0 || planningOutputsUpdated > 0) {
      manifest.updated_at = utcNow();
      await this.writeManifest(manifest);
    }

    return { added, removed, total: manifest.artifacts.length, planning_outputs_updated: planningOutputsUpdated };
  }

  /**
   * For each artifact linked to an active change (by `related_changes` or by a recorded output under
   * the change directory), drop recorded outputs under that directory that are no longer files and
   * record the change's planning files that are not yet recorded. Archived changes, absent change
   * directories, and outputs outside the change directory are left alone. Returns the number of
   * artifacts updated; mutates `manifest` in place.
   */
  private async reconcileActiveChangeOutputs(manifest: Manifest): Promise<number> {
    const changesPrefix = `${DEFAULT_PLANNING_RELATIVE_DIR}/changes/`;
    const planningFilesByChange = new Map<string, string[] | null>();
    const planningFiles = async (changeId: string): Promise<string[] | null> => {
      if (planningFilesByChange.has(changeId)) return planningFilesByChange.get(changeId) ?? null;
      const changeDir = resolveCanonicalPlanningPath(this.repoRoot, "changes", changeId);
      const dirStat = await fs.stat(changeDir).catch(() => null);
      let files: string[] | null = null;
      if (dirStat?.isDirectory()) {
        files = [];
        for (const name of ["proposal.md", "tasks.md", "design.md"]) {
          const fileStat = await fs.stat(path.join(changeDir, name)).catch(() => null);
          if (fileStat?.isFile()) files.push(`${changesPrefix}${changeId}/${name}`);
        }
        const specEntries = await fs.readdir(path.join(changeDir, "specs"), { withFileTypes: true }).catch(() => []);
        for (const entry of specEntries.filter((item) => item.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
          const specStat = await fs.stat(path.join(changeDir, "specs", entry.name, "spec.md")).catch(() => null);
          if (specStat?.isFile()) files.push(`${changesPrefix}${changeId}/specs/${entry.name}/spec.md`);
        }
      }
      planningFilesByChange.set(changeId, files);
      return files;
    };

    let updatedArtifacts = 0;
    for (const artifact of manifest.artifacts) {
      const outputs = artifact.derived_outputs ?? [];
      const changeIds = new Set((artifact.related_changes ?? []).filter((id) => id && !id.includes("/") && id !== "archive"));
      for (const output of outputs) {
        const normalized = output.replace(/\\/g, "/");
        if (!normalized.startsWith(changesPrefix)) continue;
        const changeId = normalized.slice(changesPrefix.length).split("/")[0];
        if (changeId && changeId !== "archive") changeIds.add(changeId);
      }
      if (changeIds.size === 0) continue;

      let nextOutputs = [...outputs];
      for (const changeId of changeIds) {
        const files = await planningFiles(changeId);
        if (files === null) continue;
        const changeDirPrefix = `${changesPrefix}${changeId}/`;
        const present = new Set(files);
        nextOutputs = nextOutputs.filter((output) => {
          const normalized = output.replace(/\\/g, "/");
          return !normalized.startsWith(changeDirPrefix) || present.has(normalized);
        });
        const recorded = new Set(nextOutputs.map((output) => output.replace(/\\/g, "/")));
        nextOutputs.push(...files.filter((file) => !recorded.has(file)));
      }

      const changed = nextOutputs.length !== outputs.length || nextOutputs.some((output, index) => output !== outputs[index]);
      if (!changed) continue;
      artifact.derived_outputs = nextOutputs;
      artifact.updated_at = utcNow();
      updatedArtifacts += 1;
    }
    return updatedArtifacts;
  }

  public async validateManifest() {
    return validateManifest(this.manifestPath, this.artifactsDir);
  }

  public async linkPlanningOutputs(
    artifactFilenames: string[],
    outputPaths: string[],
    changeId: string,
  ): Promise<{ linked: number }> {
    const manifest = await this.readManifest();
    const targets = new Set(artifactFilenames);
    let linked = 0;

    for (const artifact of manifest.artifacts) {
      if (!targets.has(artifact.filename)) continue;

      artifact.related_changes = Array.from(new Set([...(artifact.related_changes ?? []), changeId]));
      artifact.derived_outputs = Array.from(new Set([...(artifact.derived_outputs ?? []), ...outputPaths]));
      artifact.updated_at = utcNow();
      linked += 1;
    }

    if (linked > 0) {
      manifest.updated_at = utcNow();
      await this.writeManifest(manifest);
    }

    return { linked };
  }

  public async rewriteDerivedOutputPaths(pathMap: Record<string, string>): Promise<{ updated: number }> {
    const prepared = await this.prepareDerivedOutputReconciliation(pathMap);
    await prepared.commit();
    return { updated: prepared.updated };
  }

  public async prepareDerivedOutputReconciliation(
    pathMap: Record<string, string>,
    staleChangePrefix?: string,
  ): Promise<PreparedDerivedOutputReconciliation> {
    const manifest = await this.readManifest();
    const normalizedPrefix = staleChangePrefix?.replace(/\\/g, "/").replace(/\/$/, "");
    let updated = 0;

    for (const artifact of manifest.artifacts) {
      const outputs = artifact.derived_outputs ?? [];
      if (outputs.length === 0) continue;

      let changed = false;
      const nextOutputs: string[] = [];
      for (const outputPath of outputs) {
        const replacement = pathMap[outputPath];
        if (replacement && replacement !== outputPath) {
          nextOutputs.push(replacement);
          changed = true;
          continue;
        }

        const normalizedOutput = outputPath.replace(/\\/g, "/");
        const isScopedToChange =
          normalizedPrefix !== undefined &&
          (normalizedOutput === normalizedPrefix || normalizedOutput.startsWith(`${normalizedPrefix}/`));
        if (isScopedToChange) {
          const outputStat = await fs.stat(path.resolve(this.repoRoot, outputPath)).catch(() => null);
          if (!outputStat?.isFile()) {
            changed = true;
            continue;
          }
        }

        nextOutputs.push(outputPath);
      }

      if (!changed) continue;

      artifact.derived_outputs = Array.from(new Set(nextOutputs));
      artifact.updated_at = utcNow();
      updated += 1;
    }

    if (updated > 0) {
      manifest.updated_at = utcNow();
    }

    return {
      updated,
      commit: async () => {
        if (updated > 0) await this.writeManifest(manifest);
      },
    };
  }

  public async updateArtifact(
    artifactId: string,
    input: {
      name?: string | null;
      content?: string | null;
      kind?: string | null;
      mime_type?: string | null;
      tags?: string[] | null;
    },
  ): Promise<Artifact | null> {
    const manifest = await this.readManifest();
    const index = manifest.artifacts.findIndex((item) => item.id === artifactId);
    if (index === -1) return null;

    const item = manifest.artifacts[index];
    if (input.name !== undefined && input.name !== null) item.name = input.name;
    if (input.kind !== undefined && input.kind !== null) item.kind = input.kind;
    if (input.mime_type !== undefined && input.mime_type !== null) item.mime_type = input.mime_type;
    if (input.tags !== undefined && input.tags !== null) item.tags = input.tags;

    if (input.content !== undefined && input.content !== null) {
      const artifactPath = this.getArtifactPath(item);
      await fs.writeFile(artifactPath, input.content, "utf8");
      const stat = await fs.stat(artifactPath);
      item.size_bytes = stat.size;
    }

    item.updated_at = utcNow();
    manifest.updated_at = utcNow();
    manifest.artifacts[index] = item;
    await this.writeManifest(manifest);
    return item;
  }

  public async deleteArtifact(artifactId: string): Promise<boolean> {
    const manifest = await this.readManifest();
    const index = manifest.artifacts.findIndex((item) => item.id === artifactId);
    if (index === -1) return false;

    const [removed] = manifest.artifacts.splice(index, 1);
    const artifactPath = this.getArtifactPath(removed);
    await fs.rm(artifactPath, { force: true });

    manifest.updated_at = utcNow();
    await this.writeManifest(manifest);
    return true;
  }

}
