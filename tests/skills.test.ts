import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { BUILTIN_AGENTS } from "../src/agents.js";
import { atomicWriteFile, ensureDir } from "../src/paths.js";
import {
  LAUNCHD_LABEL,
  generateDesktopEntry,
  generateLaunchdPlist,
  generateSystemdUnit,
} from "../src/service.js";
import {
  getSkillLocations,
  parseSkillDescription,
  readSkillDocument,
  scanSkills,
  syncSkill,
} from "../src/skills.js";
import type { AgentDefinition, TrackedSkillConfig } from "../src/types.js";
import { FileWatcher } from "../src/watcher.js";

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeSkill(
  baseDir: string,
  skillName: string,
  files: Record<string, string>,
): string {
  const skillDir = path.join(baseDir, skillName);
  ensureDir(skillDir);
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(skillDir, ...rel.split("/"));
    ensureDir(path.dirname(abs));
    fs.writeFileSync(abs, content, "utf8");
  }
  return skillDir;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("parseSkillDescription", () => {
  it("parses inline plain and quoted descriptions", () => {
    const plain = [
      "---",
      "name: review",
      "description: Review pull requests with strict checks",
      "---",
      "# Review",
    ].join("\n");
    assert.equal(parseSkillDescription(plain), "Review pull requests with strict checks");

    const doubleQuoted = [
      "---",
      'description: "Handles: colons, \\"quotes\\", and paths"',
      "---",
      "",
    ].join("\n");
    assert.equal(parseSkillDescription(doubleQuoted), 'Handles: colons, "quotes", and paths');

    const singleQuoted = [
      "---",
      "description: 'Agent''s local helper skill'",
      "---",
    ].join("\n");
    assert.equal(parseSkillDescription(singleQuoted), "Agent's local helper skill");
  });

  it("parses multiline folded (> and >-) and literal (| and |-) YAML blocks", () => {
    const folded = [
      "---",
      "name: folded-skill",
      "description: >-",
      "  First line of description",
      "  continues smoothly on line two.",
      "other: ignored",
      "---",
      "# Body",
    ].join("\n");
    assert.equal(
      parseSkillDescription(folded),
      "First line of description continues smoothly on line two.",
    );

    const foldedPlain = [
      "---",
      "description: >",
      "  Paragraph one line one",
      "  paragraph one line two.",
      "",
      "  Paragraph two.",
      "---",
    ].join("\n");
    assert.equal(
      parseSkillDescription(foldedPlain),
      "Paragraph one line one paragraph one line two.\nParagraph two.",
    );

    const literal = [
      "---",
      "description: |-",
      "  Step one",
      "  Step two",
      "tags: [a, b]",
      "---",
    ].join("\n");
    assert.equal(parseSkillDescription(literal), "Step one\nStep two");

    const literalPlain = [
      "---",
      "description: |",
      "  Alpha line",
      "  Beta line",
      "---",
    ].join("\n");
    assert.equal(parseSkillDescription(literalPlain), "Alpha line\nBeta line");
  });

  it("returns empty string when frontmatter or description is missing", () => {
    assert.equal(parseSkillDescription("# Just markdown\nNo frontmatter here."), "");
    assert.equal(parseSkillDescription("---\nname: no-desc\n---\nBody"), "");
  });
});

describe("skills scanning, state computation, and syncing", () => {
  it("lists agent skill locations plus shared ~/.agents/skills", () => {
    const tmpHome = makeTempDir("af-skill-locs-");
    try {
      ensureDir(path.join(tmpHome, ".claude"));
      const registry: AgentDefinition[] = [...BUILTIN_AGENTS];
      const locations = getSkillLocations(registry, tmpHome);

      const shared = locations.find((l) => l.id === "shared");
      assert.ok(shared);
      assert.equal(shared.title, "Shared");
      assert.equal(shared.agentKey, null);
      assert.equal(shared.available, true);
      assert.equal(shared.directory, path.join(tmpHome, ".agents", "skills"));

      const claude = locations.find((l) => l.id === "claude");
      assert.ok(claude);
      assert.equal(claude.available, true);
      assert.equal(claude.directory, path.join(tmpHome, ".claude", "skills"));

      const codex = locations.find((l) => l.id === "codex");
      assert.ok(codex);
      assert.equal(codex.available, false);
    } finally {
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });

  it("scans skills, follows symlinks, ignores junk files, and computes states", () => {
    const tmpHome = makeTempDir("af-skill-scan-");
    try {
      // Install codex and antigravity (both read shared) and claude (reads only claude).
      ensureDir(path.join(tmpHome, ".codex", "skills"));
      ensureDir(path.join(tmpHome, ".gemini", "skills"));
      ensureDir(path.join(tmpHome, ".agents", "skills"));

      const registry: AgentDefinition[] = [...BUILTIN_AGENTS];
      const locations = getSkillLocations(registry, tmpHome);

      // Write a shared skill with ignored files inside it.
      const sharedSkillDir = writeSkill(path.join(tmpHome, ".agents", "skills"), "lint-fix", {
        "SKILL.md": "---\nname: lint-fix\ndescription: Auto-fix lint issues\n---\n# Lint Fix\n",
        "scripts/run.sh": "#!/bin/sh\necho ok\n",
        ".DS_Store": "mac-junk",
        "node_modules/pkg/index.js": "ignored",
        "__pycache__/mod.pyc": "ignored",
        ".venv/bin/python": "ignored",
        ".git/HEAD": "ref: refs/heads/main\n",
      });

      // Also create a non-skill directory (no SKILL.md) that should be skipped.
      ensureDir(path.join(tmpHome, ".agents", "skills", "not-a-skill"));
      fs.writeFileSync(
        path.join(tmpHome, ".agents", "skills", "not-a-skill", "README.md"),
        "ignore me",
      );

      // Symlink codex/skills/lint-fix -> shared/lint-fix.
      fs.symlinkSync(sharedSkillDir, path.join(tmpHome, ".codex", "skills", "lint-fix"));

      // With only codex + antigravity installed, both can reach "shared" -> synchronized!
      const scanned1 = scanSkills(locations, registry, tmpHome, []);
      assert.equal(scanned1.length, 1);
      const rec1 = scanned1[0]!;
      assert.equal(rec1.name, "lint-fix");
      assert.equal(rec1.summary, "Auto-fix lint issues");
      assert.equal(rec1.variantCount, 1);
      assert.equal(rec1.state, "synchronized");
      assert.equal(rec1.installations["shared"]?.isSymlink, false);
      assert.equal(rec1.installations["codex"]?.isSymlink, true);
      assert.equal(
        rec1.installations["codex"]?.resolvedPath,
        rec1.installations["shared"]?.resolvedPath,
      );
      assert.deepEqual(
        Object.keys(rec1.installations["shared"]?.fileDigests ?? {}).sort(),
        ["SKILL.md", "scripts/run.sh"],
      );
      assert.match(readSkillDocument(rec1.installations["shared"]!.resolvedPath), /# Lint Fix/);

      // Now install Claude (which only reads ["claude"]), so lint-fix becomes "missing".
      ensureDir(path.join(tmpHome, ".claude", "skills"));
      const locationsWithClaude = getSkillLocations(registry, tmpHome);
      const scanned2 = scanSkills(locationsWithClaude, registry, tmpHome, []);
      assert.equal(scanned2[0]?.state, "missing");

      // Add a different copy in claude -> "differs" (untracked).
      writeSkill(path.join(tmpHome, ".claude", "skills"), "lint-fix", {
        "SKILL.md": "---\nname: lint-fix\ndescription: Auto-fix lint issues\n---\n# Modified\n",
        "scripts/run.sh": "#!/bin/sh\necho ok\n",
      });
      const scanned3 = scanSkills(locationsWithClaude, registry, tmpHome, []);
      assert.equal(scanned3[0]?.variantCount, 2);
      assert.equal(scanned3[0]?.state, "differs");

      // If tracked with baseline matching shared, only claude diverged -> still "differs".
      const baselineDigest = rec1.installations["shared"]!.digest;
      const tracked: TrackedSkillConfig[] = [
        {
          name: "lint-fix",
          locationIds: ["shared", "claude"],
          baselineDigest,
        },
      ];
      const scanned4 = scanSkills(locationsWithClaude, registry, tmpHome, tracked);
      assert.equal(scanned4[0]?.tracked, true);
      assert.equal(scanned4[0]?.state, "differs");

      // Now edit shared too so BOTH shared and claude diverged from baselineDigest -> "conflict"!
      fs.writeFileSync(
        path.join(sharedSkillDir, "SKILL.md"),
        "---\nname: lint-fix\ndescription: Auto-fix lint issues\n---\n# Shared Edit\n",
      );
      const scanned5 = scanSkills(locationsWithClaude, registry, tmpHome, tracked);
      assert.equal(scanned5[0]?.state, "conflict");
    } finally {
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });

  it("syncs skills with symlink deduplication, backup-before-mirror, permission preservation, and pruning", () => {
    const tmpHome = makeTempDir("af-skill-sync-");
    try {
      const backupRoot = path.join(tmpHome, "backups");
      ensureDir(path.join(tmpHome, ".claude", "skills"));
      ensureDir(path.join(tmpHome, ".codex", "skills"));
      ensureDir(path.join(tmpHome, ".factory", "skills"));
      ensureDir(path.join(tmpHome, ".agents", "skills"));

      const registry: AgentDefinition[] = [...BUILTIN_AGENTS];
      const locations = getSkillLocations(registry, tmpHome);

      // Source skill in claude with executable script.
      const srcDir = writeSkill(path.join(tmpHome, ".claude", "skills"), "deploy", {
        "SKILL.md": "---\nname: deploy\ndescription: Deploy safely\n---\n# Deploy v2\n",
        "bin/check.sh": "#!/bin/sh\nexit 0\n",
      });
      fs.chmodSync(path.join(srcDir, "bin", "check.sh"), 0o755);

      // Existing target in shared with stale file and old content (should be backed up and cleaned).
      writeSkill(path.join(tmpHome, ".agents", "skills"), "deploy", {
        "SKILL.md": "---\nname: deploy\ndescription: Old\n---\n# Deploy v1\n",
        "obsolete/old.txt": "should be deleted",
      });

      // Symlink codex/skills/deploy -> claude/skills/deploy (same as source -> skipped).
      fs.symlinkSync(srcDir, path.join(tmpHome, ".codex", "skills", "deploy"));

      // Symlink factory/skills/deploy -> shared/deploy (same as another target -> skipped).
      fs.symlinkSync(
        path.join(tmpHome, ".agents", "skills", "deploy"),
        path.join(tmpHome, ".factory", "skills", "deploy"),
      );

      const res = syncSkill({
        skillName: "deploy",
        sourceLocationId: "claude",
        targetLocationIds: ["codex", "shared", "factory"],
        locations,
        backupRootDir: backupRoot,
        retainedBackups: 2,
      });

      assert.deepEqual(res.updatedLocations, ["shared"]);
      assert.deepEqual(res.skippedSharedSymlinks.sort(), ["codex", "factory"]);
      assert.equal(res.backups.length, 1);

      // Verify backup preserved the old SKILL.md and obsolete file.
      const backupDir = res.backups[0]!;
      assert.match(fs.readFileSync(path.join(backupDir, "SKILL.md"), "utf8"), /# Deploy v1/);
      assert.equal(
        fs.readFileSync(path.join(backupDir, "obsolete", "old.txt"), "utf8"),
        "should be deleted",
      );

      // Verify target was mirrored, permissions preserved, and stale file + dir removed.
      const targetDir = path.join(tmpHome, ".agents", "skills", "deploy");
      assert.match(fs.readFileSync(path.join(targetDir, "SKILL.md"), "utf8"), /# Deploy v2/);
      assert.equal(fs.existsSync(path.join(targetDir, "obsolete", "old.txt")), false);
      assert.equal(fs.existsSync(path.join(targetDir, "obsolete")), false);
      const scriptMode = fs.statSync(path.join(targetDir, "bin", "check.sh")).mode & 0o777;
      assert.equal(scriptMode & 0o111, 0o111);

      // Verify backup pruning keeps only retainedBackups (2).
      for (let i = 0; i < 3; i += 1) {
        syncSkill({
          skillName: "deploy",
          sourceLocationId: "claude",
          targetLocationIds: ["shared"],
          locations,
          backupRootDir: backupRoot,
          retainedBackups: 2,
        });
      }
      const backupEntries = fs.readdirSync(path.join(backupRoot, "deploy", "shared"));
      assert.equal(backupEntries.length, 2);
    } finally {
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });

  it("uses ~/.gemini/config/skills for Antigravity, deduplicates symlinked T3 providers, and skips escaping symlinks", () => {
    const tmpHome = makeTempDir("af-agy-skills-");
    const outsideDir = makeTempDir("af-outside-");
    try {
      const secretFile = path.join(outsideDir, "secret.txt");
      fs.writeFileSync(secretFile, "do-not-leak\n", "utf8");

      const agyConfigSkills = path.join(tmpHome, ".gemini", "config", "skills");
      const agyLegacySkills = path.join(tmpHome, ".gemini", "skills");
      ensureDir(agyConfigSkills);
      ensureDir(agyLegacySkills);

      // Provider 1 symlinks config/skills -> ~/.gemini/config/skills (standard T3 Code setup: deduplicated).
      const t3Prov1Config = path.join(tmpHome, ".t3", "userdata", "providers", "antigravity", "p1", "config");
      ensureDir(t3Prov1Config);
      fs.symlinkSync(agyConfigSkills, path.join(t3Prov1Config, "skills"));

      // Provider 2 has a separate config/skills folder (must be included as a companion dir).
      const t3Prov2Config = path.join(tmpHome, ".t3", "userdata", "providers", "antigravity", "p2", "config");
      ensureDir(path.join(t3Prov2Config, "skills"));

      const registry: AgentDefinition[] = [...BUILTIN_AGENTS];
      const locations = getSkillLocations(registry, tmpHome);
      const agyLoc = locations.find((l) => l.id === "antigravity");
      assert.ok(agyLoc);
      assert.equal(agyLoc.directory, agyConfigSkills);
      assert.ok(agyLoc.companionDirectories?.includes(agyLegacySkills));
      assert.ok(agyLoc.companionDirectories?.includes(path.join(t3Prov2Config, "skills")));
      assert.equal(agyLoc.companionDirectories?.includes(path.join(t3Prov1Config, "skills")), false);

      // Skill with an internal symlink escaping outside the skill root must ignore the escaped file.
      const skillDir = writeSkill(agyConfigSkills, "safe-skill", {
        "SKILL.md": "---\nname: safe-skill\ndescription: Safe\n---\n# Safe\n",
      });
      fs.symlinkSync(secretFile, path.join(skillDir, "escaped.txt"));

      const scanned = scanSkills(locations, registry, tmpHome, []);
      const rec = scanned.find((s) => s.name === "safe-skill");
      assert.ok(rec);
      assert.deepEqual(Object.keys(rec.installations["antigravity"]?.fileDigests ?? {}), ["SKILL.md"]);
    } finally {
      fs.rmSync(tmpHome, { recursive: true, force: true });
      fs.rmSync(outsideDir, { recursive: true, force: true });
    }
  });
});

describe("FileWatcher", () => {
  it("detects atomic replacements, debounces bursts, suppresses self-writes, and manages watched dirs cleanly", async () => {
    const tmpDir = makeTempDir("af-watcher-");
    const dirA = path.join(tmpDir, "dir-a");
    const dirB = path.join(tmpDir, "dir-b");
    ensureDir(dirA);
    ensureDir(dirB);

    const fileA = path.join(dirA, "AGENTS.md");
    const fileB = path.join(dirB, "CLAUDE.md");
    fs.writeFileSync(fileA, "initial\n", "utf8");

    const events: string[][] = [];
    const watcher = new FileWatcher({
      debounceMs: 80,
      suppressGraceMs: 180,
      persistent: false,
      onChange: (changed) => {
        events.push(changed);
      },
    });

    try {
      watcher.updatePaths([fileA, fileB]);
      assert.deepEqual(watcher.getWatchedDirectories(), [dirA, dirB].sort());

      // Give OS watcher a brief moment to settle before writing.
      await sleep(80);

      // Self-initiated write via withSuppressedWrites should NOT trigger onChange.
      await watcher.withSuppressedWrites(() => {
        atomicWriteFile(fileA, "self-written-1\n");
      }, 220);

      await sleep(320);
      assert.equal(events.length, 0, `Expected suppressed write to emit 0 events, got ${JSON.stringify(events)}`);

      // External atomic write (new inode via temp + rename) and rapid burst should debounce into 1 event.
      atomicWriteFile(fileA, "external-1\n");
      atomicWriteFile(fileA, "external-2\n");
      fs.writeFileSync(fileB, "created-now\n", "utf8");

      const deadline = Date.now() + 2500;
      while (events.length === 0 && Date.now() < deadline) {
        await sleep(40);
      }

      assert.ok(events.length >= 1, "Expected external edits to trigger onChange");
      const allDetected = new Set(events.flat());
      assert.ok(allDetected.has(path.resolve(fileA)), "Expected atomic rename on fileA to be detected");
      assert.ok(allDetected.has(path.resolve(fileB)), "Expected newly created fileB to be detected");

      // updatePaths removes dirB without closing dirA.
      watcher.updatePaths([fileA]);
      assert.deepEqual(watcher.getWatchedDirectories(), [dirA]);

      // Direct suppress() also prevents notifications.
      const beforeSuppressCount = events.length;
      watcher.suppress(250);
      fs.writeFileSync(fileA, "suppressed-direct\n", "utf8");
      await sleep(350);
      assert.equal(events.length, beforeSuppressCount);

      // close() clears all directory handles.
      watcher.close();
      assert.deepEqual(watcher.getWatchedDirectories(), []);
    } finally {
      watcher.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("watches skill directories for arbitrary file changes while ignoring temp/junk files", async () => {
    const tmpDir = makeTempDir("af-skill-watch-");
    const skillDir = path.join(tmpDir, "mysquad");
    ensureDir(skillDir);

    const events: string[][] = [];
    const watcher = new FileWatcher({
      debounceMs: 60,
      suppressGraceMs: 150,
      persistent: false,
      onChange: (changed) => {
        events.push(changed);
      },
    });

    try {
      watcher.updateWatchedDirectories([skillDir]);
      await sleep(80);

      // Temp files starting with .agent-files- must be ignored.
      fs.writeFileSync(path.join(skillDir, ".agent-files-123.tmp"), "temp\n", "utf8");
      await sleep(160);
      assert.equal(events.length, 0);

      // Real skill file edit must trigger onChange.
      fs.writeFileSync(path.join(skillDir, "SKILL.md"), "# Updated\n", "utf8");
      const deadline = Date.now() + 2000;
      while (events.length === 0 && Date.now() < deadline) {
        await sleep(30);
      }
      assert.ok(events.length >= 1);
      assert.ok(events.flat().some((p) => p.endsWith("SKILL.md") || p === skillDir));
    } finally {
      watcher.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("service unit and launcher generators", () => {
  it("generates valid XML launchd plist with proper escaping and PATH entries", () => {
    const plist = generateLaunchdPlist({
      nodePath: "/opt/node & tools/bin/node",
      cliPath: "/Users/test/Agent <Files>/dist/src/cli.js",
      homeDir: "/Users/test",
      port: 47821,
      logFile: "/Users/test/.local/state/agent-files/daemon's \"log\".log",
      pathEnv: "/custom/bin:/usr/bin",
    });

    assert.ok(plist.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
    assert.ok(plist.includes(`<string>${LAUNCHD_LABEL}</string>`));
    assert.ok(plist.includes("<key>RunAtLoad</key>\n    <true/>"));
    assert.ok(plist.includes("<key>KeepAlive</key>\n    <true/>"));
    assert.ok(plist.includes("<string>/opt/node &amp; tools/bin/node</string>"));
    assert.ok(plist.includes("<string>/Users/test/Agent &lt;Files&gt;/dist/src/cli.js</string>"));
    assert.ok(plist.includes("<string>daemon</string>"));
    assert.ok(
      plist.includes(
        "<string>/Users/test/.local/state/agent-files/daemon&apos;s &quot;log&quot;.log</string>",
      ),
    );

    const pathMatch = /<key>PATH<\/key>\s*<string>([^<]+)<\/string>/.exec(plist);
    assert.ok(pathMatch, "PATH entry must exist in EnvironmentVariables");
    const pathParts = pathMatch[1]!.split(":");
    assert.ok(pathParts.includes("/opt/node &amp; tools/bin"));
    assert.ok(pathParts.includes("/opt/homebrew/bin"));
    assert.ok(pathParts.includes("/usr/local/bin"));
    assert.ok(pathParts.includes("/Users/test/.local/bin"));
    assert.ok(pathParts.includes("/usr/bin"));
    assert.ok(pathParts.includes("/bin"));
    assert.ok(pathParts.includes("/custom/bin"));
    // Verify /usr/bin was not duplicated.
    assert.equal(pathParts.filter((p) => p === "/usr/bin").length, 1);
  });

  it("generates valid Linux systemd --user unit with proper quoting", () => {
    const unit = generateSystemdUnit({
      nodePath: "/usr/local/bin/node",
      cliPath: "/home/alice/My Apps/agent-files/dist/src/cli.js",
      homeDir: "/home/alice",
      port: 47821,
      logFile: "/home/alice/.local/state/agent-files/daemon.log",
    });

    assert.ok(unit.includes("[Unit]\n"));
    assert.ok(unit.includes("[Service]\n"));
    assert.ok(unit.includes("[Install]\n"));
    assert.ok(
      unit.includes(
        'ExecStart=/usr/local/bin/node "/home/alice/My Apps/agent-files/dist/src/cli.js" daemon',
      ),
    );
    assert.ok(unit.includes("Restart=on-failure\n"));
    assert.ok(unit.includes("RestartSec=5\n"));
    assert.ok(unit.includes('Environment="PATH='));
    assert.ok(unit.includes("/home/alice/.local/bin"));
    assert.ok(unit.includes("WantedBy=default.target\n"));
  });

  it("generates valid FreeDesktop .desktop entry with default and custom browserExec", () => {
    const defaultEntry = generateDesktopEntry({
      port: 47821,
      iconPath: "/home/alice/.local/share/icons/agent-files.png",
    });

    assert.ok(defaultEntry.includes("[Desktop Entry]\n"));
    assert.ok(defaultEntry.includes("Type=Application\n"));
    assert.ok(defaultEntry.includes("Name=Agent Files\n"));
    assert.ok(
      defaultEntry.includes("Comment=Sync agent instruction files across agents and computers\n"),
    );
    assert.ok(defaultEntry.includes("Exec=xdg-open http://127.0.0.1:47821\n"));
    assert.ok(defaultEntry.includes("Terminal=false\n"));
    assert.ok(defaultEntry.includes("Categories=Development;Utility;\n"));
    assert.ok(defaultEntry.includes("Icon=/home/alice/.local/share/icons/agent-files.png\n"));

    const appModeEntry = generateDesktopEntry({
      port: 50000,
      browserExec: "chromium --app=",
    });
    assert.ok(appModeEntry.includes("Exec=chromium --app=http://127.0.0.1:50000\n"));
    assert.equal(appModeEntry.includes("Icon="), false);
  });
});
