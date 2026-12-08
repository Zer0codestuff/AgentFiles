import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { SyncEngine } from "../src/engine.js";
import { listFilesAtRef, runGit } from "../src/git.js";
import { atomicWriteFile, ensureDir } from "../src/paths.js";

const tmpDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

async function makeBareRemote(): Promise<string> {
  const dir = makeTempDir("af-bare-");
  await runGit(dir, ["init", "--bare", "--initial-branch=main"]);
  return dir;
}

async function seedComputerA(homeDir: string): Promise<void> {
  const base = [
    "# Personal Agent Defaults",
    "",
    "## Language",
    "- Reply in user language.",
    "- Keep code in English.",
    "",
    "## UI",
    "- Keep interfaces minimal.",
  ];
  const tail = [
    "",
    "## Git",
    "- Never force push.",
    "- Keep commits concise.",
    "",
  ];

  atomicWriteFile(
    path.join(homeDir, ".claude", "CLAUDE.md"),
    [...base, "- Use codex-imagegen skill for raster assets.", ...tail].join("\n"),
  );
  atomicWriteFile(
    path.join(homeDir, ".codex", "AGENTS.md"),
    [...base, "- Use built-in imagegen skill (image_gen) for raster assets.", ...tail].join("\n"),
  );
  const agyTarget = path.join(homeDir, ".gemini", "config", "AGENTS.md");
  atomicWriteFile(
    agyTarget,
    [...base, "- Use native image-generator subagent for raster assets.", ...tail].join("\n"),
  );
  fs.symlinkSync(agyTarget, path.join(homeDir, ".gemini", "GEMINI.md"));
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors.
    }
  }
});

describe("SyncEngine end-to-end two-computer sync", () => {
  it("syncs global instructions across two computers, preserves symlinks, and never leaks Claude lines to new agents", async () => {
    const bare = await makeBareRemote();
    const homeA = makeTempDir("af-homeA-");
    const homeB = makeTempDir("af-homeB-");

    await seedComputerA(homeA);
    // Computer B has Codex, Antigravity, and Factory installed with no files yet.
    ensureDir(path.join(homeB, ".codex"));
    ensureDir(path.join(homeB, ".gemini"));
    ensureDir(path.join(homeB, ".factory"));

    const engineA = new SyncEngine({ homeDir: homeA });
    const resA = await engineA.connect(bare, "main");
    assert.equal(resA.error, null);
    assert.equal(resA.pushed, true);

    // Verify commit has zero Co-authored-by trailers.
    const commitMsg = (
      await runGit(engineA.paths.repoDir, ["log", "-1", "--format=%B"])
    ).stdout;
    assert.equal(/co-authored-by/i.test(commitMsg), false);

    // Computer B connects and pulls cleanly.
    const engineB = new SyncEngine({ homeDir: homeB });
    const resB = await engineB.connect(bare, "main");
    assert.equal(resB.error, null);
    assert.equal(resB.conflicts.length, 0);

    const bCodex = fs.readFileSync(path.join(homeB, ".codex", "AGENTS.md"), "utf8");
    const bAgy = fs.readFileSync(path.join(homeB, ".gemini", "config", "AGENTS.md"), "utf8");
    const bFactory = fs.readFileSync(path.join(homeB, ".factory", "AGENTS.md"), "utf8");

    assert.ok(bCodex.includes("built-in imagegen skill"));
    assert.ok(bAgy.includes("native image-generator subagent"));
    // Factory (not present on A) must NEVER inherit Claude's private line!
    assert.equal(bFactory.includes("codex-imagegen"), false);
    assert.ok(bFactory.includes("# Personal Agent Defaults"));
    assert.ok(bFactory.includes("- Never force push."));

    // Companion symlink on Computer B was created safely.
    const gemStat = fs.lstatSync(path.join(homeB, ".gemini", "GEMINI.md"));
    assert.equal(gemStat.isSymbolicLink(), true);
  });

  it("auto-ingests external disk edits, propagates to sibling agents, and keeps per-agent slots isolated", async () => {
    const bare = await makeBareRemote();
    const homeA = makeTempDir("af-homeA-");
    const homeB = makeTempDir("af-homeB-");
    await seedComputerA(homeA);
    ensureDir(path.join(homeB, ".claude"));
    ensureDir(path.join(homeB, ".codex"));

    const engineA = new SyncEngine({ homeDir: homeA });
    await engineA.connect(bare, "main");
    const engineB = new SyncEngine({ homeDir: homeB });
    await engineB.connect(bare, "main");

    // Simulate an external agent editing ~/.codex/AGENTS.md directly on disk (shared line).
    const codexPathA = path.join(homeA, ".codex", "AGENTS.md");
    const editedCodex = fs
      .readFileSync(codexPathA, "utf8")
      .replace("- Never force push.", "- Never force push.\n- Be unreasonably ambitious.");
    fs.writeFileSync(codexPathA, editedCodex, "utf8");

    const syncA = await engineA.sync();
    assert.equal(syncA.error, null);
    assert.ok(syncA.ingestedTargets.includes("global:codex"));
    assert.equal(syncA.pushed, true);

    // Sibling agents on A immediately received the new shared line while keeping their own slot!
    const claudeA = fs.readFileSync(path.join(homeA, ".claude", "CLAUDE.md"), "utf8");
    const agyA = fs.readFileSync(path.join(homeA, ".gemini", "config", "AGENTS.md"), "utf8");
    assert.ok(claudeA.includes("- Be unreasonably ambitious."));
    assert.ok(claudeA.includes("codex-imagegen"));
    assert.ok(agyA.includes("- Be unreasonably ambitious."));
    assert.ok(agyA.includes("native image-generator"));
    // Symlink at ~/.gemini/GEMINI.md must still be a symlink!
    assert.equal(fs.lstatSync(path.join(homeA, ".gemini", "GEMINI.md")).isSymbolicLink(), true);

    // Computer B pulls the update cleanly.
    const syncB = await engineB.sync();
    assert.equal(syncB.error, null);
    assert.equal(syncB.pulled, true);
    assert.ok(
      fs.readFileSync(path.join(homeB, ".claude", "CLAUDE.md"), "utf8").includes("unreasonably ambitious"),
    );

    // Now edit ONLY the slot line in Claude on A externally -> must NOT alter Codex!
    const claudePathA = path.join(homeA, ".claude", "CLAUDE.md");
    fs.writeFileSync(
      claudePathA,
      fs
        .readFileSync(claudePathA, "utf8")
        .replace(
          "- Use codex-imagegen skill for raster assets.",
          "- Use codex-imagegen v2 skill for raster assets.",
        ),
      "utf8",
    );
    const syncSlot = await engineA.sync();
    assert.equal(syncSlot.error, null);
    const codexAfterSlot = fs.readFileSync(codexPathA, "utf8");
    assert.ok(codexAfterSlot.includes("built-in imagegen skill"));
    assert.equal(codexAfterSlot.includes("codex-imagegen v2"), false);
  });

  it("auto-merges non-overlapping concurrent edits across two computers via 3-way merge", async () => {
    const bare = await makeBareRemote();
    const homeA = makeTempDir("af-homeA-");
    const homeB = makeTempDir("af-homeB-");
    await seedComputerA(homeA);
    ensureDir(path.join(homeB, ".claude"));
    ensureDir(path.join(homeB, ".codex"));

    const engineA = new SyncEngine({ homeDir: homeA });
    await engineA.connect(bare, "main");
    const engineB = new SyncEngine({ homeDir: homeB });
    await engineB.connect(bare, "main");

    // Computer A edits near top of base; Computer B edits near bottom of base offline.
    const aPath = path.join(homeA, ".codex", "AGENTS.md");
    fs.writeFileSync(
      aPath,
      fs.readFileSync(aPath, "utf8").replace("- Reply in user language.", "- Reply in user language (concisely)."),
      "utf8",
    );
    const bPath = path.join(homeB, ".codex", "AGENTS.md");
    fs.writeFileSync(
      bPath,
      fs.readFileSync(bPath, "utf8").replace("- Keep commits concise.", "- Keep commits concise and atomic."),
      "utf8",
    );

    // A pushes first, then B syncs -> must cleanly 3-way merge with zero conflict!
    const resA = await engineA.sync();
    assert.equal(resA.pushed, true);
    const resB = await engineB.sync();
    assert.equal(resB.error, null);
    assert.equal(resB.conflicts.length, 0);
    assert.equal(resB.pushed, true);

    const bMerged = fs.readFileSync(bPath, "utf8");
    assert.ok(bMerged.includes("- Reply in user language (concisely)."));
    assert.ok(bMerged.includes("- Keep commits concise and atomic."));

    // A pulls merged result.
    await engineA.sync();
    const aMerged = fs.readFileSync(aPath, "utf8");
    assert.equal(aMerged, bMerged);
  });

  it("isolates a project conflict without freezing global sync and resolves per-hunk", async () => {
    const bare = await makeBareRemote();
    const homeA = makeTempDir("af-homeA-");
    const homeB = makeTempDir("af-homeB-");
    await seedComputerA(homeA);
    ensureDir(path.join(homeB, ".codex"));

    // Create a shared project git repo on A and a clone on B at a different folder path.
    const projA = path.join(homeA, "Documents", "demo-app");
    ensureDir(projA);
    await runGit(projA, ["init", "--initial-branch=main"]);
    await runGit(projA, ["remote", "add", "origin", "https://github.com/Zer0codestuff/DemoApp.git"]);
    fs.writeFileSync(path.join(projA, "AGENTS.md"), "# DemoApp\n\n- Port: 3000\n", "utf8");

    const projB = path.join(homeB, "Projects", "demo-clone");
    ensureDir(projB);
    await runGit(projB, ["init", "--initial-branch=main"]);
    await runGit(projB, ["remote", "add", "origin", "git@github.com:zer0codestuff/demoapp.git"]);

    const engineA = new SyncEngine({ homeDir: homeA });
    await engineA.connect(bare, "main");
    const projEntry = await engineA.addProject(projA);
    await engineA.sync();

    const engineB = new SyncEngine({ homeDir: homeB });
    await engineB.connect(bare, "main");

    // Auto-discovery on B finds projB by canonical remote key!
    const discovered = await engineB.discoverUnlinkedProjects();
    assert.equal(discovered.length, 1);
    assert.equal(discovered[0]?.slug, projEntry.slug);
    assert.equal(discovered[0]?.localPath, projB);

    await engineB.linkProject(projEntry.slug, projB);
    assert.equal(fs.readFileSync(path.join(projB, "AGENTS.md"), "utf8"), "# DemoApp\n\n- Port: 3000\n");

    // Now create an overlapping conflict on DemoApp AND an independent edit on Global!
    fs.writeFileSync(path.join(projA, "AGENTS.md"), "# DemoApp\n\n- Port: 4000\n", "utf8");
    fs.writeFileSync(
      path.join(homeA, ".codex", "AGENTS.md"),
      fs
        .readFileSync(path.join(homeA, ".codex", "AGENTS.md"), "utf8")
        .replace("- Never force push.", "- Never force push or rebase main."),
      "utf8",
    );
    await engineA.sync();

    fs.writeFileSync(path.join(projB, "AGENTS.md"), "# DemoApp\n\n- Port: 5000\n", "utf8");
    const resB = await engineB.sync();
    assert.equal(resB.error, null);
    assert.equal(resB.conflicts.length, 1);
    assert.equal(resB.conflicts[0]?.workspaceId, `project:${projEntry.slug}`);

    // CRITICAL: Global on B STILL updated despite the project conflict!
    assert.ok(
      fs
        .readFileSync(path.join(homeB, ".codex", "AGENTS.md"), "utf8")
        .includes("Never force push or rebase main."),
    );
    // Project file on B was NOT silently overwritten while conflict is open!
    assert.equal(fs.readFileSync(path.join(projB, "AGENTS.md"), "utf8"), "# DemoApp\n\n- Port: 5000\n");

    // Resolve the conflict via hunk choice -> remote ("Port: 4000") or custom -> syncs cleanly!
    const conflict = resB.conflicts[0]!;
    const resolved = await engineB.resolveConflict({
      conflictId: conflict.id,
      mode: "hunks",
      hunkChoices: { [conflict.hunks[0]!.id]: "local" },
    });
    assert.equal(resolved.error, null);
    assert.equal(resolved.conflicts.length, 0);
    assert.equal(fs.readFileSync(path.join(projB, "AGENTS.md"), "utf8"), "# DemoApp\n\n- Port: 5000\n");

    // Computer A pulls B's resolution cleanly.
    await engineA.sync();
    assert.equal(fs.readFileSync(path.join(projA, "AGENTS.md"), "utf8"), "# DemoApp\n\n- Port: 5000\n");

    // Deleting project remotely truly removes stale rendered/project files from Git!
    engineA.removeProject(projEntry.slug, { deleteFromRemote: true });
    await engineA.sync();
    const headFiles = await listFilesAtRef(engineA.paths.repoDir, "HEAD");
    assert.equal(
      headFiles.some((f) => f.includes(projEntry.slug)),
      false,
    );
  });

  it("migrates a v1 archive cleanly while preserving a v1-archive branch and backing up stale files", async () => {
    const bare = await makeBareRemote();
    // Seed bare repo with a v1 commit (`agent-files.json` + `instructions/...`).
    const seeder = makeTempDir("af-v1-seed-");
    await runGit(seeder, ["clone", bare, "."]);
    await runGit(seeder, ["checkout", "-b", "main"]);
    fs.writeFileSync(path.join(seeder, "agent-files.json"), '{"schemaVersion":1,"workspaces":[]}\n');
    atomicWriteFile(path.join(seeder, "instructions", "global", "codex", "AGENTS.md"), "old v1\n");
    await runGit(seeder, ["add", "-A"]);
    await runGit(seeder, [
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@localhost",
      "commit",
      "-m",
      "v1 snapshot",
    ]);
    await runGit(seeder, ["push", "-u", "origin", "main"]);

    const homeA = makeTempDir("af-migrate-");
    await seedComputerA(homeA);
    // Add a stale Factory file to verify it gets backed up and updated.
    atomicWriteFile(path.join(homeA, ".factory", "AGENTS.md"), "stale oct 5 factory file\n");

    const engine = new SyncEngine({ homeDir: homeA });
    const res = await engine.migrateFromV1({
      repository: bare,
      branch: "main",
      fromKeys: ["claude", "codex", "antigravity"],
      applyToInstalled: true,
    });
    assert.equal(res.error, null);
    assert.equal(res.pushed, true);

    // v1-archive branch exists on remote with original agent-files.json.
    const branches = (await runGit(bare, ["branch", "--list"])).stdout;
    assert.ok(branches.includes("v1-archive"));

    // main now has manifest.json and global/base.md, and NO agent-files.json or instructions/.
    const mainFiles = await listFilesAtRef(engine.paths.repoDir, "HEAD");
    assert.ok(mainFiles.includes("manifest.json"));
    assert.ok(mainFiles.includes("global/base.md"));
    assert.equal(mainFiles.includes("agent-files.json"), false);
    assert.equal(mainFiles.some((f) => f.startsWith("instructions/")), false);

    // Stale Factory file was updated AND backed up before overwriting.
    const newFactory = fs.readFileSync(path.join(homeA, ".factory", "AGENTS.md"), "utf8");
    assert.ok(newFactory.includes("# Personal Agent Defaults"));
    const factoryBackups = fs.readdirSync(path.join(engine.paths.backupsDir, "global", "factory"));
    assert.ok(factoryBackups.length >= 1);
  });

  it("syncs opt-in skills across computers with executable scripts, binary assets, and Antigravity/T3 links", async () => {
    const bare = await makeBareRemote();
    const homeA = makeTempDir("af-skillA-");
    const homeB = makeTempDir("af-skillB-");
    const systemDir = makeTempDir("af-sys-");

    await seedComputerA(homeA);

    // Create a user skill in shared ~/.agents/skills/mysquad with an executable script and a binary PNG header.
    const skillDirA = path.join(homeA, ".agents", "skills", "mysquad");
    ensureDir(path.join(skillDirA, "scripts"));
    ensureDir(path.join(skillDirA, "assets"));
    fs.writeFileSync(
      path.join(skillDirA, "SKILL.md"),
      "---\nname: mysquad\ndescription: Orchestrate squad models\n---\n\n# MySquad\n\n- Line A\n- Line B\n",
      "utf8",
    );
    const scriptA = path.join(skillDirA, "scripts", "check.sh");
    fs.writeFileSync(scriptA, "#!/bin/sh\necho ok\n", "utf8");
    fs.chmodSync(scriptA, 0o755);
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02]);
    fs.writeFileSync(path.join(skillDirA, "assets", "icon.png"), pngBytes);

    // Also add an OS-external symlink skill (like /usr/share/omarchy/...) that must stay local unless opted in.
    const sysSkill = path.join(systemDir, "os-only");
    ensureDir(sysSkill);
    fs.writeFileSync(path.join(sysSkill, "SKILL.md"), "---\nname: os-only\ndescription: OS skill\n---\n", "utf8");
    fs.symlinkSync(sysSkill, path.join(homeA, ".agents", "skills", "os-only"));

    // Computer B has Claude, Codex, Antigravity (+ legacy .gemini/skills + a T3 Code Antigravity provider dir).
    ensureDir(path.join(homeB, ".claude"));
    ensureDir(path.join(homeB, ".codex"));
    ensureDir(path.join(homeB, ".gemini", "skills"));
    const t3ProviderConfigB = path.join(
      homeB,
      ".t3",
      "userdata",
      "providers",
      "antigravity",
      "prov-1",
      "config",
    );
    ensureDir(t3ProviderConfigB);

    const engineA = new SyncEngine({ homeDir: homeA });
    await engineA.connect(bare, "main");

    // Verify os-only is flagged as systemLinked and not synced automatically.
    const overviewBefore = engineA.getSkillsOverview();
    const osSkillRec = overviewBefore.skills.find((s) => s.name === "os-only");
    assert.equal(osSkillRec?.systemLinked, true);
    assert.equal(osSkillRec?.cloudSynced, false);

    // Enable cross-machine sync ONLY for mysquad and push.
    await engineA.enableSkillCloudSync({ skillName: "mysquad" });
    const pushRes = await engineA.sync();
    assert.equal(pushRes.error, null);
    assert.equal(pushRes.pushed, true);

    const headFiles = await listFilesAtRef(engineA.paths.repoDir, "HEAD");
    assert.ok(headFiles.includes("skills/mysquad/SKILL.md"));
    assert.ok(headFiles.includes("skills/mysquad/scripts/check.sh"));
    assert.ok(headFiles.includes("skills/mysquad/assets/icon.png"));
    assert.equal(headFiles.some((f) => f.includes("os-only")), false);

    // Computer B connects and receives mysquad across ~/.agents/skills and all installed agents.
    const engineB = new SyncEngine({ homeDir: homeB });
    const connectB = await engineB.connect(bare, "main");
    assert.equal(connectB.error, null);
    assert.equal(connectB.conflicts.length, 0);

    const sharedB = path.join(homeB, ".agents", "skills", "mysquad");
    assert.ok(fs.readFileSync(path.join(sharedB, "SKILL.md"), "utf8").includes("# MySquad"));
    assert.deepEqual(fs.readFileSync(path.join(sharedB, "assets", "icon.png")), pngBytes);
    assert.equal(fs.statSync(path.join(sharedB, "scripts", "check.sh")).mode & 0o111, 0o111);

    // Verify symlinks created for Claude, Codex, Antigravity (~/.gemini/config/skills), legacy .gemini/skills, and T3 provider.
    for (const linkPath of [
      path.join(homeB, ".claude", "skills", "mysquad"),
      path.join(homeB, ".codex", "skills", "mysquad"),
      path.join(homeB, ".gemini", "config", "skills", "mysquad"),
      path.join(homeB, ".gemini", "skills", "mysquad"),
      path.join(t3ProviderConfigB, "skills", "mysquad"),
    ]) {
      assert.equal(fs.lstatSync(linkPath).isSymbolicLink(), true, `Expected symlink at ${linkPath}`);
      assert.equal(fs.realpathSync(linkPath), fs.realpathSync(sharedB));
    }
  });

  it("auto-ingests skill edits, 3-way merges non-overlapping edits, isolates conflicts, and preserves local files on disable", async () => {
    const bare = await makeBareRemote();
    const homeA = makeTempDir("af-skmergeA-");
    const homeB = makeTempDir("af-skmergeB-");
    await seedComputerA(homeA);
    ensureDir(path.join(homeB, ".codex"));
    ensureDir(path.join(homeB, ".claude"));

    const skillDirA = path.join(homeA, ".agents", "skills", "mysquad");
    ensureDir(skillDirA);
    fs.writeFileSync(
      path.join(skillDirA, "SKILL.md"),
      "---\nname: mysquad\ndescription: Squad\n---\n\n# MySquad\n\n- Top rule\n- Middle rule\n- Bottom rule\n",
      "utf8",
    );

    const engineA = new SyncEngine({ homeDir: homeA });
    await engineA.connect(bare, "main");
    await engineA.enableSkillCloudSync({ skillName: "mysquad" });
    await engineA.sync();

    const engineB = new SyncEngine({ homeDir: homeB });
    await engineB.connect(bare, "main");

    // Non-overlapping concurrent edits to mysquad/SKILL.md on A (via Claude symlink) and B (via Codex symlink).
    const claudeDocA = path.join(homeA, ".claude", "skills", "mysquad", "SKILL.md");
    fs.writeFileSync(
      claudeDocA,
      fs.readFileSync(claudeDocA, "utf8").replace("- Top rule", "- Top rule (edited A)"),
      "utf8",
    );
    const codexDocB = path.join(homeB, ".codex", "skills", "mysquad", "SKILL.md");
    fs.writeFileSync(
      codexDocB,
      fs.readFileSync(codexDocB, "utf8").replace("- Bottom rule", "- Bottom rule (edited B)"),
      "utf8",
    );

    const syncA1 = await engineA.sync();
    assert.equal(syncA1.pushed, true);
    assert.ok(syncA1.ingestedTargets.includes("skill:mysquad"));

    const syncB1 = await engineB.sync();
    assert.equal(syncB1.error, null);
    assert.equal(syncB1.conflicts.length, 0);
    assert.equal(syncB1.pushed, true);

    const mergedB = fs.readFileSync(codexDocB, "utf8");
    assert.ok(mergedB.includes("- Top rule (edited A)"));
    assert.ok(mergedB.includes("- Bottom rule (edited B)"));

    await engineA.sync();
    assert.equal(fs.readFileSync(claudeDocA, "utf8"), mergedB);

    // Overlapping conflict on Middle rule + independent global AGENTS.md edit on A.
    fs.writeFileSync(
      claudeDocA,
      fs.readFileSync(claudeDocA, "utf8").replace("- Middle rule", "- Middle rule from A"),
      "utf8",
    );
    const codexInstrA = path.join(homeA, ".codex", "AGENTS.md");
    fs.writeFileSync(
      codexInstrA,
      fs.readFileSync(codexInstrA, "utf8").replace("- Never force push.", "- Never force push anywhere."),
      "utf8",
    );
    await engineA.sync();

    fs.writeFileSync(
      codexDocB,
      fs.readFileSync(codexDocB, "utf8").replace("- Middle rule", "- Middle rule from B"),
      "utf8",
    );
    const conflictRes = await engineB.sync();
    assert.equal(conflictRes.error, null);
    assert.equal(conflictRes.conflicts.length, 1);
    assert.equal(conflictRes.conflicts[0]?.workspaceId, "skill:mysquad");
    assert.equal(conflictRes.conflicts[0]?.repoPath, "skills/mysquad/SKILL.md");

    // Global instructions on B still updated despite the skill conflict!
    assert.ok(
      fs
        .readFileSync(path.join(homeB, ".codex", "AGENTS.md"), "utf8")
        .includes("- Never force push anywhere."),
    );
    // B's local skill was NOT silently overwritten while conflict is open.
    assert.ok(fs.readFileSync(codexDocB, "utf8").includes("- Middle rule from B"));

    // Resolve conflict choosing local (B), then sync back to A.
    const resolved = await engineB.resolveConflict({
      conflictId: conflictRes.conflicts[0]!.id,
      mode: "local",
    });
    assert.equal(resolved.error, null);
    assert.equal(resolved.conflicts.length, 0);

    await engineA.sync();
    assert.ok(fs.readFileSync(claudeDocA, "utf8").includes("- Middle rule from B"));

    // Disabling cloud sync removes skills/mysquad from Git while preserving local files on both A and B.
    engineA.disableSkillCloudSync("mysquad");
    await engineA.sync();
    const filesAfterDisable = await listFilesAtRef(engineA.paths.repoDir, "HEAD");
    assert.equal(filesAfterDisable.some((f) => f.startsWith("skills/mysquad/")), false);
    assert.equal(fs.existsSync(claudeDocA), true);

    await engineB.sync();
    assert.equal(fs.existsSync(codexDocB), true);
    assert.equal(engineB.listRepoSyncedSkills().length, 0);
  });

  it("raises a conflict instead of overwriting a differing pre-existing local skill on first connect", async () => {
    const bare = await makeBareRemote();
    const homeA = makeTempDir("af-firstskillA-");
    const homeB = makeTempDir("af-firstskillB-");
    await seedComputerA(homeA);
    ensureDir(path.join(homeB, ".claude"));

    const skillDirA = path.join(homeA, ".agents", "skills", "mysquad");
    ensureDir(skillDirA);
    fs.writeFileSync(path.join(skillDirA, "SKILL.md"), "---\nname: mysquad\n---\n# Version A\n", "utf8");

    const engineA = new SyncEngine({ homeDir: homeA });
    await engineA.connect(bare, "main");
    await engineA.enableSkillCloudSync({ skillName: "mysquad" });
    await engineA.sync();

    // Machine B already has a different mysquad before connecting!
    const skillDirB = path.join(homeB, ".agents", "skills", "mysquad");
    ensureDir(skillDirB);
    fs.writeFileSync(path.join(skillDirB, "SKILL.md"), "---\nname: mysquad\n---\n# Version B\n", "utf8");

    const engineB = new SyncEngine({ homeDir: homeB });
    const resB = await engineB.connect(bare, "main");
    assert.equal(resB.error, null);
    assert.equal(resB.conflicts.length, 1);
    assert.equal(resB.conflicts[0]?.workspaceId, "skill:mysquad");
    // B's pre-existing copy was NOT clobbered!
    assert.ok(fs.readFileSync(path.join(skillDirB, "SKILL.md"), "utf8").includes("# Version B"));

    // Resolve choosing remote -> backs up Version B and applies Version A cleanly.
    const resolved = await engineB.resolveConflict({
      conflictId: resB.conflicts[0]!.id,
      mode: "remote",
    });
    assert.equal(resolved.error, null);
    assert.equal(resolved.conflicts.length, 0);
    assert.ok(fs.readFileSync(path.join(skillDirB, "SKILL.md"), "utf8").includes("# Version A"));
    assert.ok(fs.readdirSync(path.join(engineB.paths.skillBackupsDir, "mysquad", "shared")).length >= 1);
  });
});
