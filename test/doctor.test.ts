import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { runDoctor } from "../src/doctor.js";
import { SPIRIT_TEMPLATE } from "../src/skills.js";
import { createTempRepo } from "./helpers.js";

describe("runDoctor", () => {
  it("passes required checks and reports canonical workspace state", async () => {
    const repo = await createTempRepo();
    await mkdir(path.join(repo.refsDir, "skills", "spirit"), { recursive: true });
    await writeFile(path.join(repo.refsDir, "skills", "spirit", "spirit.md"), "# Spirit\n\n## Essence\nA test project.\n", "utf8");
    const report = await runDoctor(repo.repoRoot);

    expect(report.summary.required_failed).toBe(0);
    expect(report.summary.optional_failed).toBe(0);
    expect(report.checks.find((check) => check.id === "workspace_canonical")?.ok).toBe(true);
  });

  it("fails required checks when expected files are missing", async () => {
    const repoRoot = await mkdtemp(path.join(os.tmpdir(), "reffy-doctor-missing-"));
    await mkdir(path.join(repoRoot, ".reffy", "artifacts"), { recursive: true });
    await writeFile(path.join(repoRoot, ".reffy", "manifest.json"), "{}", "utf8");

    const report = await runDoctor(repoRoot);
    expect(report.summary.required_failed).toBeGreaterThan(0);
    expect(report.checks.find((check) => check.id === "root_agents_exists")?.ok).toBe(false);
    expect(report.checks.find((check) => check.id === "refs_agents_exists")?.ok).toBe(false);
    expect(report.checks.find((check) => check.id === "manifest_valid")?.ok).toBe(false);
  });

  it("warns, without failing, when the spirit file is missing or still the template", async () => {
    const repo = await createTempRepo();
    const spiritCheck = async () => (await runDoctor(repo.repoRoot)).checks.find((check) => check.id === "spirit_written");

    const missing = await spiritCheck();
    expect(missing).toMatchObject({ level: "optional", ok: false });
    expect(missing?.message).toMatch(/missing; run `reffy init`/);

    const spiritPath = path.join(repo.refsDir, "skills", "spirit", "spirit.md");
    await mkdir(path.dirname(spiritPath), { recursive: true });
    await writeFile(spiritPath, `${SPIRIT_TEMPLATE}  \n\n`, "utf8");
    const template = await spiritCheck();
    expect(template?.ok).toBe(false);
    expect(template?.message).toMatch(/still the template/);
    expect((await runDoctor(repo.repoRoot)).summary.required_failed).toBe(0);

    await writeFile(spiritPath, SPIRIT_TEMPLATE.replace("_The shape this project keeps whatever its implementation, in one or two sentences._", "Durable forms."), "utf8");
    expect((await spiritCheck())?.ok).toBe(true);
  });
});
