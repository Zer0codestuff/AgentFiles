import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  isAgentInstalled,
  isValidAgentKey,
  loadAgentRegistry,
  renderedFileNameForAgent,
  resolveGlobalInstructionPath,
} from "../src/agents.js";
import {
  GitError,
  discoverGitRepos,
  ensureGitHubPrivateRepo,
  ensureRepoCloned,
  fetchOrigin,
  getLocalHeadSha,
  getMergeBase,
  getOriginRemote,
  getRemoteHeadSha,
  listFilesAtRef,
  normalizeRemoteUrl,
  pushOrigin,
  readFileAtRef,
  resetHardToRef,
  resolveRemoteCloneUrl,
  runGit,
  slugifyProjectKey,
  stageAllAndCommit,
} from "../src/git.js";
import {
  atomicWriteFile,
  backupFile,
  compactHomePath,
  defaultConfig,
  ensureSafeSymlink,
  readJsonFile,
  resolveAppPaths,
  resolveSymlinkTarget,
  sha256,
  writeJsonFile,
} from "../src/paths.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("paths utilities", () => {
  it("resolves isolated paths when custom homeDir is provided", () => {
    const fakeHome = makeTempDir("af-home-");
    const paths = resolveAppPaths(fakeHome);
    assert.equal(paths.homeDir, path.resolve(fakeHome));
    assert.equal(paths.configDir, path.join(path.resolve(fakeHome), ".config", "agent-files"));
    assert.equal(paths.dataDir, path.join(path.resolve(fakeHome), ".local", "share", "agent-files"));
    assert.equal(paths.stateDir, path.join(path.resolve(fakeHome), ".local", "state", "agent-files"));
    assert.equal(compactHomePath(paths.configFile, fakeHome), "~/.config/agent-files/config.json");
    assert.equal(compactHomePath(fakeHome, fakeHome), "~");

    const cfg = defaultConfig(fakeHome);
    assert.equal(cfg.schemaVersion, 2);
    assert.equal(cfg.branch, "main");
    assert.equal(cfg.port, 47821);
  });

  it("writes files atomically while preserving symlinks and POSIX permissions", () => {
    const root = makeTempDir("af-atomic-");
    const realFile = path.join(root, "real", "AGENTS.md");
    const linkFile = path.join(root, "link", "GEMINI.md");

    atomicWriteFile(realFile, "initial\n", { mode: 0o600 });
    fs.mkdirSync(path.dirname(linkFile), { recursive: true });
    fs.symlinkSync(realFile, linkFile);

    atomicWriteFile(linkFile, "updated via symlink\n");

    assert.equal(fs.lstatSync(linkFile).isSymbolicLink(), true);
    assert.equal(fs.readFileSync(realFile, "utf8"), "updated via symlink\n");
    assert.equal(fs.readFileSync(linkFile, "utf8"), "updated via symlink\n");
    assert.equal(fs.statSync(realFile).mode & 0o777, 0o600);
  });

  it("detects circular symlinks in resolveSymlinkTarget", () => {
    const root = makeTempDir("af-circ-");
    const a = path.join(root, "a");
    const b = path.join(root, "b");
    fs.symlinkSync(b, a);
    fs.symlinkSync(a, b);

    assert.throws(() => resolveSymlinkTarget(a), /Circular symlink/);
  });

  it("ensures safe symlinks without clobbering non-empty real files", () => {
    const root = makeTempDir("af-symlink-");
    const target = path.join(root, "target.md");
    const missingLink = path.join(root, "missing.md");
    const emptyFile = path.join(root, "empty.md");
    const realNonEmpty = path.join(root, "real.md");

    fs.writeFileSync(target, "content\n", "utf8");
    fs.writeFileSync(emptyFile, "", "utf8");
    fs.writeFileSync(realNonEmpty, "precious user content\n", "utf8");

    assert.equal(ensureSafeSymlink(missingLink, target), true);
    assert.equal(fs.lstatSync(missingLink).isSymbolicLink(), true);
    assert.equal(ensureSafeSymlink(missingLink, target), false);

    assert.equal(ensureSafeSymlink(emptyFile, target), true);
    assert.equal(fs.lstatSync(emptyFile).isSymbolicLink(), true);

    assert.equal(ensureSafeSymlink(realNonEmpty, target), false);
    assert.equal(fs.lstatSync(realNonEmpty).isSymbolicLink(), false);
    assert.equal(fs.readFileSync(realNonEmpty, "utf8"), "precious user content\n");
  });

  it("creates backups and enforces retention count", () => {
    const root = makeTempDir("af-backup-");
    const target = path.join(root, "CLAUDE.md");
    const backupDir = path.join(root, "backups");

    assert.equal(backupFile(target, backupDir, 2), null);

    fs.writeFileSync(target, "v1\n", "utf8");
    assert.ok(backupFile(target, backupDir, 2));
    fs.writeFileSync(target, "v2\n", "utf8");
    assert.ok(backupFile(target, backupDir, 2));
    fs.writeFileSync(target, "v3\n", "utf8");
    assert.ok(backupFile(target, backupDir, 2));

    const remaining = fs.readdirSync(backupDir);
    assert.equal(remaining.length, 2);
  });

  it("reads and writes JSON files cleanly", () => {
    const root = makeTempDir("af-json-");
    const jsonPath = path.join(root, "nested", "data.json");
    assert.deepEqual(readJsonFile(jsonPath, { ok: false }), { ok: false });
    writeJsonFile(jsonPath, { ok: true, count: 3 });
    assert.deepEqual(readJsonFile(jsonPath, { ok: false, count: 0 }), { ok: true, count: 3 });
    assert.equal(sha256("abc").length, 64);
  });
});

describe("agents registry", () => {
  it("validates agent keys and merges custom agents", () => {
    assert.equal(isValidAgentKey("claude"), true);
    assert.equal(isValidAgentKey("my-agent_2"), true);
    assert.equal(isValidAgentKey("../bad"), false);
    assert.equal(isValidAgentKey("UPPER"), false);

    const root = makeTempDir("af-agents-");
    const customFile = path.join(root, "agents.json");
    writeJsonFile(customFile, [
      {
        key: "custom-bot",
        title: "Custom Bot",
        homeDir: ".custom-bot",
        globalInstructionPath: ".custom-bot/RULES.md",
      },
    ]);

    const registry = loadAgentRegistry(customFile);
    const bot = registry.find((a) => a.key === "custom-bot");
    assert.ok(bot);
    assert.equal(renderedFileNameForAgent("custom-bot", registry), "RULES.md");
    assert.equal(renderedFileNameForAgent("claude", registry), "CLAUDE.md");
    assert.equal(isAgentInstalled(bot, root), false);

    fs.mkdirSync(path.join(root, ".custom-bot"), { recursive: true });
    assert.equal(isAgentInstalled(bot, root), true);
    assert.equal(
      resolveGlobalInstructionPath(bot, root),
      path.join(root, ".custom-bot/RULES.md"),
    );
  });
});

describe("git URL normalization and slugs", () => {
  it("normalizes SSH, HTTPS, and owner/repo remotes consistently", () => {
    assert.equal(
      normalizeRemoteUrl("git@github.com:Zer0codestuff/AgentFiles.git"),
      "github.com/zer0codestuff/agentfiles",
    );
    assert.equal(
      normalizeRemoteUrl("ssh://git@github.com/Zer0codestuff/AgentFiles.git"),
      "github.com/zer0codestuff/agentfiles",
    );
    assert.equal(
      normalizeRemoteUrl("ssh://git@github.com:22/Zer0codestuff/AgentFiles.git"),
      "github.com/zer0codestuff/agentfiles",
    );
    assert.equal(
      normalizeRemoteUrl("https://github.com/Zer0codestuff/AgentFiles.git"),
      "github.com/zer0codestuff/agentfiles",
    );
    assert.equal(
      normalizeRemoteUrl("https://token@github.com/Zer0codestuff/AgentFiles/"),
      "github.com/zer0codestuff/agentfiles",
    );
    assert.equal(
      normalizeRemoteUrl("Zer0codestuff/AgentFiles"),
      "github.com/zer0codestuff/agentfiles",
    );
    assert.equal(
      normalizeRemoteUrl("https://gitlab.example.com:8443/Team/Sub/Repo.git"),
      "gitlab.example.com:8443/team/sub/repo",
    );
    assert.equal(normalizeRemoteUrl("/tmp/local-bare.git"), null);
    assert.equal(normalizeRemoteUrl("./relative/repo"), null);
    assert.equal(normalizeRemoteUrl(""), null);
  });

  it("slugifies project keys deterministically and safely", () => {
    assert.equal(
      slugifyProjectKey("github.com/zer0codestuff/agentfiles"),
      "github.com--zer0codestuff--agentfiles",
    );
    assert.equal(slugifyProjectKey("My Cool Project!"), "my-cool-project");
    assert.equal(slugifyProjectKey("../escape/../../path"), "escape--path");
    const longInput = `github.com/org/${"a".repeat(160)}`;
    const slugA = slugifyProjectKey(longInput);
    const slugB = slugifyProjectKey(longInput);
    assert.equal(slugA, slugB);
    assert.ok(slugA.length <= 120);
  });

  it("resolves clone URLs for shorthand, remote URLs, and local paths", () => {
    assert.equal(
      resolveRemoteCloneUrl("Zer0codestuff/agent-files-sync"),
      "https://github.com/Zer0codestuff/agent-files-sync.git",
    );
    assert.equal(
      resolveRemoteCloneUrl("git@github.com:Zer0codestuff/agent-files-sync.git"),
      "git@github.com:Zer0codestuff/agent-files-sync.git",
    );
    assert.equal(
      resolveRemoteCloneUrl("/tmp/my-bare.git"),
      path.resolve("/tmp/my-bare.git"),
    );
  });
});

describe("git transport layer against local bare repositories", () => {
  it("clones, commits, pushes, detects non-fast-forward, fetches, and reads refs", async () => {
    const sandbox = makeTempDir("af-git-");
    const bareDir = path.join(sandbox, "remote.git");
    const cloneA = path.join(sandbox, "clone-a");
    const cloneB = path.join(sandbox, "clone-b");

    fs.mkdirSync(bareDir, { recursive: true });
    await runGit(bareDir, ["init", "--bare", "-b", "main"]);

    // Clone A from empty bare repo, commit, and push.
    await ensureRepoCloned(cloneA, bareDir, "main");
    assert.equal(await getLocalHeadSha(cloneA), null);
    assert.equal(await getRemoteHeadSha(cloneA, "main"), null);

    fs.mkdirSync(path.join(cloneA, "global"), { recursive: true });
    fs.writeFileSync(path.join(cloneA, "global", "base.md"), "# Base v1\n", "utf8");
    const committed1 = await stageAllAndCommit(cloneA, "Initial sync commit");
    assert.equal(committed1, true);

    // Clean working tree returns false.
    const committedAgain = await stageAllAndCommit(cloneA, "No-op commit");
    assert.equal(committedAgain, false);

    // Verify no Co-authored-by trailer was added.
    const logRes = await runGit(cloneA, ["log", "-1", "--pretty=%B"]);
    assert.equal(logRes.stdout.trim(), "Initial sync commit");
    assert.ok(!/co-authored-by/i.test(logRes.stdout));

    const push1 = await pushOrigin(cloneA, "main");
    assert.deepEqual(push1, { ok: true });

    const headA1 = await getLocalHeadSha(cloneA);
    const remoteSha1 = await getRemoteHeadSha(cloneA, "main");
    assert.ok(headA1);
    assert.equal(remoteSha1, headA1);

    // Verify listFilesAtRef and readFileAtRef.
    assert.deepEqual(await listFilesAtRef(cloneA, "HEAD"), ["global/base.md"]);
    assert.equal(await readFileAtRef(cloneA, "HEAD", "global/base.md"), "# Base v1\n");
    assert.equal(await readFileAtRef(cloneA, "HEAD", "global/missing.md"), null);

    // Clone B gets the initial commit.
    await ensureRepoCloned(cloneB, bareDir, "main");
    assert.equal(await getLocalHeadSha(cloneB), headA1);

    // Clone A commits and pushes v2.
    fs.writeFileSync(path.join(cloneA, "global", "base.md"), "# Base v2 from A\n", "utf8");
    await stageAllAndCommit(cloneA, "Update from A");
    assert.deepEqual(await pushOrigin(cloneA, "main"), { ok: true });
    const headA2 = await getLocalHeadSha(cloneA);
    assert.ok(headA2 && headA2 !== headA1);

    // Clone B commits divergent v2 and attempts non-forced push -> must fail with nonFastForward.
    fs.writeFileSync(path.join(cloneB, "global", "base.md"), "# Base v2 from B\n", "utf8");
    await stageAllAndCommit(cloneB, "Update from B");
    const pushB = await pushOrigin(cloneB, "main");
    assert.equal(pushB.ok, false);
    if (!pushB.ok) {
      assert.equal(pushB.nonFastForward, true);
    }

    // Fetch origin on clone B and inspect merge-base + remote content.
    await fetchOrigin(cloneB, "main");
    const mergeBase = await getMergeBase(cloneB, "HEAD", "origin/main");
    assert.equal(mergeBase, headA1);
    assert.equal(
      await readFileAtRef(cloneB, "origin/main", "global/base.md"),
      "# Base v2 from A\n",
    );

    // Reset clone B to origin/main cleanly.
    await resetHardToRef(cloneB, "origin/main");
    assert.equal(await getLocalHeadSha(cloneB), headA2);
    assert.equal(fs.readFileSync(path.join(cloneB, "global", "base.md"), "utf8"), "# Base v2 from A\n");

    // Calling ensureRepoCloned on an existing clone is idempotent.
    await ensureRepoCloned(cloneB, bareDir, "main");
    assert.equal(await getLocalHeadSha(cloneB), headA2);

    // ensureGitHubPrivateRepo returns local paths and non-GitHub URLs unchanged.
    assert.equal(await ensureGitHubPrivateRepo(bareDir), bareDir);
    assert.equal(
      await ensureGitHubPrivateRepo("https://gitlab.com/team/private-sync.git"),
      "https://gitlab.com/team/private-sync.git",
    );

    // Files with spaces work in listFilesAtRef and readFileAtRef.
    fs.writeFileSync(path.join(cloneA, "global", "my notes.md"), "space content\n", "utf8");
    await stageAllAndCommit(cloneA, "Add spaced filename");
    assert.equal(await readFileAtRef(cloneA, "HEAD", "global/my notes.md"), "space content\n");
    const filesAtHead = await listFilesAtRef(cloneA, "HEAD");
    assert.ok(filesAtHead.includes("global/my notes.md"));
  });

  it("throws GitError on failing git command when allowFailure is false", async () => {
    const dir = makeTempDir("af-not-git-");
    await assert.rejects(
      () => runGit(dir, ["rev-parse", "--git-dir"]),
      (err: unknown) => err instanceof GitError && err.exitCode !== 0,
    );
  });

  it("discovers local git repos via BFS while skipping hidden and vendor dirs", async () => {
    const root = makeTempDir("af-discover-");
    const repo1 = path.join(root, "alpha");
    const repo2 = path.join(root, "group", "beta");
    const skippedVendor = path.join(root, "node_modules", "ignored-repo");
    const skippedHidden = path.join(root, ".hidden", "secret-repo");
    const noRemoteRepo = path.join(root, "local-only");

    for (const dir of [repo1, repo2, skippedVendor, skippedHidden, noRemoteRepo]) {
      fs.mkdirSync(dir, { recursive: true });
      await runGit(dir, ["init"]);
    }

    await runGit(repo1, ["remote", "add", "origin", "git@github.com:Acme/Alpha.git"]);
    await runGit(repo2, ["remote", "add", "origin", "https://github.com/Acme/Beta.git"]);
    await runGit(skippedVendor, ["remote", "add", "origin", "https://github.com/Acme/Vendor.git"]);
    await runGit(skippedHidden, ["remote", "add", "origin", "https://github.com/Acme/Hidden.git"]);

    assert.equal(await getOriginRemote(repo1), "git@github.com:Acme/Alpha.git");
    assert.equal(await getOriginRemote(noRemoteRepo), null);

    const found = await discoverGitRepos([root], 3);
    assert.deepEqual(found, [
      {
        localPath: path.resolve(repo1),
        remoteCanonicalKey: "github.com/acme/alpha",
        name: "alpha",
      },
      {
        localPath: path.resolve(repo2),
        remoteCanonicalKey: "github.com/acme/beta",
        name: "beta",
      },
    ]);
  });
});
