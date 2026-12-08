import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { sha256 } from "./paths.js";

const execFileAsync = promisify(execFile);

const DEFAULT_GIT_TIMEOUT_MS = 60_000;
const MAX_BUFFER_BYTES = 32 * 1024 * 1024;

const SKIP_SCAN_DIRS = new Set([
  "node_modules",
  ".build",
  "dist",
  "target",
  "Library",
  ".Trash",
  "venv",
  ".venv",
]);

export class GitError extends Error {
  readonly args: string[];
  readonly cwd: string;
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;

  constructor(params: {
    message: string;
    args: string[];
    cwd: string;
    exitCode: number;
    stdout: string;
    stderr: string;
  }) {
    super(params.message);
    this.name = "GitError";
    this.args = params.args;
    this.cwd = params.cwd;
    this.exitCode = params.exitCode;
    this.stdout = params.stdout;
    this.stderr = params.stderr;
  }
}

interface ExecErrorLike {
  code?: number | string;
  stdout?: string | Buffer;
  stderr?: string | Buffer;
  message?: string;
}

function asUtf8(value: string | Buffer | undefined): string {
  if (typeof value === "string") return value;
  if (Buffer.isBuffer(value)) return value.toString("utf8");
  return "";
}

/**
 * Runs `git` using `execFile` (never invoking a shell).
 * Throws `GitError` on non-zero exit unless `options.allowFailure` is true.
 */
export async function runGit(
  cwd: string,
  args: string[],
  options?: {
    timeoutMs?: number;
    env?: Record<string, string>;
    allowFailure?: boolean;
  },
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_TERMINAL_PROMPT: "0",
    ...options?.env,
  };

  try {
    const { stdout, stderr } = await execFileAsync("git", args, {
      cwd,
      timeout: options?.timeoutMs ?? DEFAULT_GIT_TIMEOUT_MS,
      maxBuffer: MAX_BUFFER_BYTES,
      env,
      encoding: "utf8",
    });
    return {
      stdout: asUtf8(stdout),
      stderr: asUtf8(stderr),
      exitCode: 0,
    };
  } catch (err: unknown) {
    const e = err as ExecErrorLike;
    const stdout = asUtf8(e.stdout);
    const stderr = asUtf8(e.stderr);
    const exitCode = typeof e.code === "number" ? e.code : 1;

    if (options?.allowFailure) {
      return { stdout, stderr, exitCode };
    }

    const detail = (stderr || stdout || e.message || "unknown git failure").trim();
    throw new GitError({
      message: `git ${args.join(" ")} failed (exit ${exitCode}): ${detail}`,
      args,
      cwd,
      exitCode,
      stdout,
      stderr,
    });
  }
}

async function runGh(
  args: string[],
  options?: { timeoutMs?: number; allowFailure?: boolean },
): Promise<{ stdout: string; stderr: string; exitCode: number; notFound: boolean }> {
  try {
    const { stdout, stderr } = await execFileAsync("gh", args, {
      timeout: options?.timeoutMs ?? DEFAULT_GIT_TIMEOUT_MS,
      maxBuffer: MAX_BUFFER_BYTES,
      env: { ...process.env, GH_PROMPT_DISABLED: "1" },
      encoding: "utf8",
    });
    return {
      stdout: asUtf8(stdout),
      stderr: asUtf8(stderr),
      exitCode: 0,
      notFound: false,
    };
  } catch (err: unknown) {
    const e = err as ExecErrorLike;
    const notFound = e.code === "ENOENT";
    const stdout = asUtf8(e.stdout);
    const stderr = asUtf8(e.stderr);
    const exitCode = typeof e.code === "number" ? e.code : 1;

    if (options?.allowFailure) {
      return { stdout, stderr, exitCode, notFound };
    }

    if (notFound) {
      throw new Error(
        "GitHub CLI (gh) is not installed or not on PATH. Install gh or configure a full private Git remote URL.",
      );
    }

    const detail = (stderr || stdout || e.message || "gh command failed").trim();
    throw new Error(`gh ${args.join(" ")} failed: ${detail}`);
  }
}

function isLocalPathLike(value: string): boolean {
  if (
    value.startsWith("/") ||
    value.startsWith("./") ||
    value.startsWith("../") ||
    value.startsWith("~/") ||
    value === "~" ||
    value.startsWith("file://")
  ) {
    return true;
  }
  if (/^[A-Za-z]:[\\/]/.test(value)) {
    return true;
  }
  return false;
}

function stripGitSuffixAndSlashes(repoPath: string): string {
  let clean = repoPath.replace(/^\/+/, "").replace(/\/+$/, "");
  if (clean.toLowerCase().endsWith(".git")) {
    clean = clean.slice(0, -4);
  }
  clean = clean.replace(/\/+$/, "");
  return clean;
}

/**
 * Normalizes a Git remote URL or `owner/repo` shorthand into a canonical lowercase key
 * (for example `github.com/user/repo`). Returns null for empty, invalid, or local paths.
 */
export function normalizeRemoteUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || isLocalPathLike(trimmed)) {
    return null;
  }

  // Standard URL form: https://, http://, ssh://, git://
  if (/^(?:https?|ssh|git):\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      const hostname = parsed.hostname.toLowerCase();
      if (!hostname) return null;
      const defaultPort =
        (parsed.protocol === "https:" && parsed.port === "443") ||
        (parsed.protocol === "http:" && parsed.port === "80") ||
        (parsed.protocol === "ssh:" && parsed.port === "22") ||
        parsed.port === "";
      const host = defaultPort ? hostname : `${hostname}:${parsed.port}`;
      const cleanPath = stripGitSuffixAndSlashes(parsed.pathname).toLowerCase();
      if (!cleanPath || !cleanPath.includes("/")) return null;
      return `${host}/${cleanPath}`;
    } catch {
      return null;
    }
  }

  // SCP-like SSH form: git@github.com:User/Repo.git
  const scpMatch = /^(?:[^@/\s]+@)?([A-Za-z0-9.-]+):(.+)$/.exec(trimmed);
  if (scpMatch && scpMatch[1] && scpMatch[2]) {
    const host = scpMatch[1].toLowerCase();
    const cleanPath = stripGitSuffixAndSlashes(scpMatch[2]).toLowerCase();
    if (!cleanPath || !cleanPath.includes("/")) return null;
    return `${host}/${cleanPath}`;
  }

  // Host + owner/repo without scheme (e.g. github.com/User/Repo.git)
  const hostPathMatch = /^([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)\/(.+)$/.exec(trimmed);
  if (hostPathMatch && hostPathMatch[1] && hostPathMatch[2]) {
    const host = hostPathMatch[1].toLowerCase();
    const cleanPath = stripGitSuffixAndSlashes(hostPathMatch[2]).toLowerCase();
    if (!cleanPath || !cleanPath.includes("/")) return null;
    return `${host}/${cleanPath}`;
  }

  // GitHub shorthand: User/Repo or User/Repo.git
  const shorthandMatch = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(trimmed);
  if (shorthandMatch && shorthandMatch[1] && shorthandMatch[2]) {
    const owner = shorthandMatch[1].toLowerCase();
    const repo = stripGitSuffixAndSlashes(shorthandMatch[2]).toLowerCase();
    if (!owner || !repo) return null;
    return `github.com/${owner}/${repo}`;
  }

  return null;
}

/**
 * Produces a deterministic, filesystem-safe slug for project directories and manifest keys.
 */
export function slugifyProjectKey(input: string): string {
  const lowered = input.trim().toLowerCase();
  if (lowered.length === 0) return "project";

  // Preserve path separators as `--` (e.g. github.com/owner/repo -> github.com--owner--repo).
  const rawSegments = lowered
    .split(/[/\\]+/)
    .map((seg) =>
      seg
        .replace(/[^a-z0-9._-]+/g, "-")
        .replace(/-+/g, "-")
        .replace(/^[.-]+|[.-]+$/g, ""),
    )
    .filter((seg) => seg.length > 0 && seg !== "." && seg !== "..");

  let slug = rawSegments.join("--");
  if (slug.length === 0) {
    slug = "project";
  }

  if (slug.length > 120) {
    const suffix = sha256(lowered).slice(0, 10);
    slug = `${slug.slice(0, 109).replace(/[.-]+$/g, "")}-${suffix}`;
  }

  return slug;
}

/**
 * Resolves a repository specification (local path, SSH/HTTPS URL, or GitHub `owner/repo`)
 * into a cloneable Git URL or absolute local path.
 */
export function resolveRemoteCloneUrl(repository: string): string {
  const trimmed = repository.trim();
  if (trimmed.length === 0) {
    throw new Error("Repository cannot be empty.");
  }

  if (trimmed.startsWith("file://")) {
    return trimmed;
  }

  if (trimmed === "~" || trimmed.startsWith("~/")) {
    return path.join(os.homedir(), trimmed.slice(2));
  }

  if (isLocalPathLike(trimmed)) {
    return path.resolve(trimmed);
  }

  // Already a full remote URL or SCP SSH spec.
  if (
    /^(?:https?|ssh|git):\/\//i.test(trimmed) ||
    /^[^@/\s]+@[^:/\s]+:.+$/.test(trimmed)
  ) {
    return trimmed;
  }

  // Existing relative filesystem path (for local bare-repo testing without leading ./).
  if (fs.existsSync(trimmed)) {
    return path.resolve(trimmed);
  }

  // Host + owner/repo without scheme (e.g. github.com/owner/repo).
  if (/^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+\/.+$/.test(trimmed)) {
    const clean = trimmed.replace(/\/+$/, "").replace(/\.git$/i, "");
    return `https://${clean}.git`;
  }

  // GitHub `owner/repo` shorthand.
  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(trimmed)) {
    const clean = trimmed.replace(/\.git$/i, "");
    return `https://github.com/${clean}.git`;
  }

  return trimmed;
}

function extractGitHubRepoSpec(repository: string): { owner: string | null; repo: string } | null {
  const trimmed = repository.trim();
  if (trimmed.length === 0 || isLocalPathLike(trimmed) || fs.existsSync(trimmed)) {
    return null;
  }

  // Bare repo name (e.g. "agent-files-sync")
  if (/^[A-Za-z0-9_.-]+$/.test(trimmed)) {
    return { owner: null, repo: trimmed.replace(/\.git$/i, "") };
  }

  // owner/repo shorthand
  const shortMatch = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(trimmed);
  if (shortMatch && shortMatch[1] && shortMatch[2]) {
    return { owner: shortMatch[1], repo: shortMatch[2].replace(/\.git$/i, "") };
  }

  // GitHub HTTPS/SSH URL
  const norm = normalizeRemoteUrl(trimmed);
  if (norm && norm.startsWith("github.com/")) {
    const parts = norm.slice("github.com/".length).split("/");
    if (parts.length === 2 && parts[0] && parts[1]) {
      return { owner: parts[0], repo: parts[1] };
    }
  }

  return null;
}

function isGhAuthError(stderr: string): boolean {
  return /not logged into|authentication|auth login|401|bad credentials|token.*expired/i.test(
    stderr,
  );
}

function isGhNotFoundError(stderr: string): boolean {
  return /could not resolve to a repository|http 404|\b404\b|not found/i.test(stderr);
}

/**
 * Ensures a GitHub repository exists and is private using `gh` CLI.
 * - Resolves the logged-in owner when given a bare repository name.
 * - Verifies an existing repository is private (throws if public).
 * - Creates a private repository if it does not exist yet.
 * Non-GitHub remotes and local paths are returned unchanged.
 */
export async function ensureGitHubPrivateRepo(repository: string): Promise<string> {
  const trimmed = repository.trim();
  if (trimmed.length === 0) {
    throw new Error("Repository name cannot be empty.");
  }

  const spec = extractGitHubRepoSpec(trimmed);
  if (!spec) {
    return trimmed;
  }

  let owner = spec.owner;
  if (!owner) {
    const userRes = await runGh(["api", "user", "--jq", ".login"], { allowFailure: true });
    if (userRes.notFound) {
      throw new Error(
        "GitHub CLI (gh) is not installed or not on PATH. Install gh (https://cli.github.com) or specify a full private Git remote URL.",
      );
    }
    if (userRes.exitCode !== 0) {
      if (isGhAuthError(userRes.stderr)) {
        throw new Error(
          "GitHub CLI is not authenticated. Run `gh auth login` and try again.",
        );
      }
      throw new Error(
        `Failed to resolve GitHub username via gh: ${(userRes.stderr || userRes.stdout).trim()}`,
      );
    }
    owner = userRes.stdout.trim();
    if (!owner) {
      throw new Error("Could not determine authenticated GitHub user. Run `gh auth login`.");
    }
  }

  const fullName = `${owner}/${spec.repo}`;
  const viewRes = await runGh(
    ["repo", "view", fullName, "--json", "isPrivate,nameWithOwner,visibility"],
    { allowFailure: true },
  );

  if (viewRes.notFound) {
    throw new Error(
      "GitHub CLI (gh) is not installed or not on PATH. Install gh (https://cli.github.com) or specify a full private Git remote URL.",
    );
  }

  if (viewRes.exitCode === 0) {
    let parsed: { isPrivate?: boolean; nameWithOwner?: string; visibility?: string } = {};
    try {
      parsed = JSON.parse(viewRes.stdout) as {
        isPrivate?: boolean;
        nameWithOwner?: string;
        visibility?: string;
      };
    } catch {
      throw new Error(`Unexpected response from gh repo view for ${fullName}.`);
    }

    if (parsed.isPrivate !== true) {
      const resolvedName = parsed.nameWithOwner ?? fullName;
      throw new Error(
        `Repository "${resolvedName}" is not private (visibility: ${parsed.visibility ?? "public"}). Agent Files refuses to sync instructions to a public repository. Make it private or choose another repository name.`,
      );
    }

    return parsed.nameWithOwner ?? fullName;
  }

  if (isGhAuthError(viewRes.stderr)) {
    throw new Error("GitHub CLI is not authenticated. Run `gh auth login` and try again.");
  }

  if (isGhNotFoundError(viewRes.stderr)) {
    const createRes = await runGh(
      [
        "repo",
        "create",
        fullName,
        "--private",
        "--add-readme",
        "--description",
        "Private instruction sync for Agent Files",
      ],
      { allowFailure: true },
    );
    if (createRes.exitCode !== 0) {
      if (isGhAuthError(createRes.stderr)) {
        throw new Error("GitHub CLI is not authenticated. Run `gh auth login` and try again.");
      }
      throw new Error(
        `Failed to create private GitHub repository "${fullName}": ${(createRes.stderr || createRes.stdout).trim()}`,
      );
    }
    return fullName;
  }

  throw new Error(
    `Failed to inspect GitHub repository "${fullName}": ${(viewRes.stderr || viewRes.stdout).trim()}`,
  );
}

/**
 * Ensures `repoDir` is a cloned Git working tree pointing `origin` at `repository`
 * on branch `branch`. Handles both populated and newly initialized empty remotes.
 */
export async function ensureRepoCloned(
  repoDir: string,
  repository: string,
  branch: string,
): Promise<void> {
  const cloneUrl = resolveRemoteCloneUrl(repository);
  const gitMarker = path.join(repoDir, ".git");

  if (fs.existsSync(gitMarker)) {
    const originRes = await runGit(repoDir, ["remote", "get-url", "origin"], {
      allowFailure: true,
    });
    if (originRes.exitCode !== 0) {
      await runGit(repoDir, ["remote", "add", "origin", cloneUrl]);
    } else if (originRes.stdout.trim() !== cloneUrl) {
      await runGit(repoDir, ["remote", "set-url", "origin", cloneUrl]);
    }

    await fetchOrigin(repoDir, branch);

    const localHead = await getLocalHeadSha(repoDir);
    const remoteRef = `refs/remotes/origin/${branch}`;
    const hasRemoteBranch =
      (await runGit(repoDir, ["rev-parse", "--verify", remoteRef], { allowFailure: true }))
        .exitCode === 0;

    if (!localHead) {
      if (hasRemoteBranch) {
        await runGit(repoDir, ["checkout", "-B", branch, remoteRef]);
      } else {
        await runGit(repoDir, ["symbolic-ref", "HEAD", `refs/heads/${branch}`]);
      }
    } else {
      const currentBranchRes = await runGit(repoDir, ["symbolic-ref", "--short", "HEAD"], {
        allowFailure: true,
      });
      if (currentBranchRes.exitCode !== 0 || currentBranchRes.stdout.trim() !== branch) {
        const hasLocalBranch =
          (
            await runGit(repoDir, ["rev-parse", "--verify", `refs/heads/${branch}`], {
              allowFailure: true,
            })
          ).exitCode === 0;
        if (hasLocalBranch) {
          await runGit(repoDir, ["checkout", branch]);
        } else if (hasRemoteBranch) {
          await runGit(repoDir, ["checkout", "-B", branch, remoteRef]);
        } else {
          await runGit(repoDir, ["checkout", "-B", branch]);
        }
      }
    }
    return;
  }

  const parentDir = path.dirname(repoDir);
  fs.mkdirSync(parentDir, { recursive: true });

  // Attempt cloning the requested branch directly first.
  const firstClone = await runGit(parentDir, ["clone", "--branch", branch, cloneUrl, repoDir], {
    allowFailure: true,
  });

  if (firstClone.exitCode === 0) {
    const head = await getLocalHeadSha(repoDir);
    if (!head) {
      await runGit(repoDir, ["symbolic-ref", "HEAD", `refs/heads/${branch}`]);
    }
    return;
  }

  // Fallback clone without --branch for empty repos or repos with a different default branch.
  const secondClone = await runGit(parentDir, ["clone", cloneUrl, repoDir], {
    allowFailure: true,
  });

  if (secondClone.exitCode !== 0) {
    const detail = (secondClone.stderr || firstClone.stderr || "git clone failed").trim();
    throw new GitError({
      message: `Failed to clone repository "${repository}": ${detail}`,
      args: ["clone", cloneUrl, repoDir],
      cwd: parentDir,
      exitCode: secondClone.exitCode,
      stdout: secondClone.stdout,
      stderr: secondClone.stderr,
    });
  }

  const head = await getLocalHeadSha(repoDir);
  if (!head) {
    await runGit(repoDir, ["symbolic-ref", "HEAD", `refs/heads/${branch}`]);
  } else {
    const curBranch = await runGit(repoDir, ["symbolic-ref", "--short", "HEAD"], {
      allowFailure: true,
    });
    if (curBranch.exitCode !== 0 || curBranch.stdout.trim() !== branch) {
      await runGit(repoDir, ["checkout", "-B", branch]);
    }
  }
}

/**
 * Returns the remote SHA of `refs/heads/<branch>` on `origin`, or null if absent.
 */
export async function getRemoteHeadSha(repoDir: string, branch: string): Promise<string | null> {
  const res = await runGit(repoDir, ["ls-remote", "origin", `refs/heads/${branch}`], {
    allowFailure: true,
  });
  if (res.exitCode !== 0) {
    throw new GitError({
      message: `git ls-remote failed: ${(res.stderr || res.stdout).trim()}`,
      args: ["ls-remote", "origin", `refs/heads/${branch}`],
      cwd: repoDir,
      exitCode: res.exitCode,
      stdout: res.stdout,
      stderr: res.stderr,
    });
  }
  const firstLine = res.stdout.trim().split("\n")[0]?.trim() ?? "";
  if (!firstLine) return null;
  const sha = firstLine.split(/\s+/)[0] ?? "";
  return /^[0-9a-f]{40}$/i.test(sha) ? sha : null;
}

/**
 * Returns the local HEAD commit SHA, or null if the repository has no commits yet.
 */
export async function getLocalHeadSha(repoDir: string): Promise<string | null> {
  const res = await runGit(repoDir, ["rev-parse", "--verify", "HEAD"], { allowFailure: true });
  if (res.exitCode !== 0) return null;
  const sha = res.stdout.trim();
  return sha.length > 0 ? sha : null;
}

/**
 * Returns the merge-base commit SHA between `refA` and `refB`, or null if unrelated/missing.
 */
export async function getMergeBase(
  repoDir: string,
  refA: string,
  refB: string,
): Promise<string | null> {
  const res = await runGit(repoDir, ["merge-base", refA, refB], { allowFailure: true });
  if (res.exitCode !== 0) return null;
  const sha = res.stdout.trim();
  return sha.length > 0 ? sha : null;
}

/**
 * Reads a UTF-8 file from a Git ref (`<ref>:<repoPath>`), or returns null if absent.
 */
export async function readFileAtRef(
  repoDir: string,
  ref: string,
  repoPath: string,
): Promise<string | null> {
  const cleanPath = repoPath.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "");
  const res = await runGit(repoDir, ["show", `${ref}:${cleanPath}`], { allowFailure: true });
  if (res.exitCode !== 0) return null;
  return res.stdout;
}

/**
 * Reads raw file bytes from a Git ref (`<ref>:<repoPath>`), or returns null if absent.
 * Safe for binary assets as well as UTF-8 text files.
 */
export async function readBufferAtRef(
  repoDir: string,
  ref: string,
  repoPath: string,
): Promise<Buffer | null> {
  const cleanPath = repoPath.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "");
  try {
    const { stdout } = await execFileAsync("git", ["show", `${ref}:${cleanPath}`], {
      cwd: repoDir,
      timeout: DEFAULT_GIT_TIMEOUT_MS,
      maxBuffer: MAX_BUFFER_BYTES,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
      encoding: "buffer",
    });
    return Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout);
  } catch {
    return null;
  }
}

/**
 * Returns the POSIX file mode (0o755 or 0o644) of a tracked file at `ref`, or null if absent.
 */
export async function getFileModeAtRef(
  repoDir: string,
  ref: string,
  repoPath: string,
): Promise<number | null> {
  const cleanPath = repoPath.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "");
  const res = await runGit(repoDir, ["ls-tree", "-z", ref, "--", cleanPath], {
    allowFailure: true,
  });
  if (res.exitCode !== 0 || !res.stdout) return null;
  const firstEntry = res.stdout.split("\0")[0] ?? "";
  const modeStr = firstEntry.split(/\s+/)[0] ?? "";
  if (modeStr === "100755") return 0o755;
  if (modeStr === "100644") return 0o644;
  return null;
}

/**
 * Heuristic check matching Git's binary detection (NUL byte within the first 8 KiB).
 */
export function isBinaryBuffer(buf: Buffer): boolean {
  const limit = Math.min(buf.length, 8192);
  for (let i = 0; i < limit; i += 1) {
    if (buf[i] === 0) return true;
  }
  return false;
}

/**
 * Lists all tracked repository-relative file paths at `ref`.
 */
export async function listFilesAtRef(repoDir: string, ref: string): Promise<string[]> {
  const res = await runGit(repoDir, ["ls-tree", "-r", "--name-only", "-z", ref], {
    allowFailure: true,
  });
  if (res.exitCode !== 0) return [];
  return res.stdout.split("\0").filter((entry) => entry.length > 0);
}

/**
 * Fetches `branch` from `origin`. Tolerates an empty remote where `branch` does not exist yet.
 */
export async function fetchOrigin(repoDir: string, branch: string): Promise<void> {
  const res = await runGit(repoDir, ["fetch", "origin", branch], { allowFailure: true });
  if (res.exitCode === 0) return;

  if (/couldn't find remote ref|remote ref .* does not exist/i.test(res.stderr)) {
    return;
  }

  throw new GitError({
    message: `git fetch origin ${branch} failed: ${(res.stderr || res.stdout).trim()}`,
    args: ["fetch", "origin", branch],
    cwd: repoDir,
    exitCode: res.exitCode,
    stdout: res.stdout,
    stderr: res.stderr,
  });
}

/**
 * Stages all additions, modifications, and deletions (`git add -A`) and creates a commit
 * if the working tree has staged changes. Respects configured git author identity and only
 * applies a fallback identity when unset (e.g. in isolated test environments).
 */
export async function stageAllAndCommit(repoDir: string, message: string): Promise<boolean> {
  await runGit(repoDir, ["add", "-A"]);

  const statusRes = await runGit(repoDir, ["status", "--porcelain"]);
  if (statusRes.stdout.trim().length === 0) {
    return false;
  }

  const nameRes = await runGit(repoDir, ["config", "user.name"], { allowFailure: true });
  const emailRes = await runGit(repoDir, ["config", "user.email"], { allowFailure: true });

  const commitArgs: string[] = [];
  if (nameRes.exitCode !== 0 || nameRes.stdout.trim().length === 0) {
    commitArgs.push("-c", "user.name=Agent Files");
  }
  if (emailRes.exitCode !== 0 || emailRes.stdout.trim().length === 0) {
    commitArgs.push("-c", "user.email=agent-files@localhost");
  }
  commitArgs.push("commit", "-m", message);

  await runGit(repoDir, commitArgs);
  return true;
}

/**
 * Pushes HEAD to `origin` on `branch`. Never uses `--force`.
 */
export async function pushOrigin(
  repoDir: string,
  branch: string,
): Promise<{ ok: true } | { ok: false; nonFastForward: boolean; error: string }> {
  const res = await runGit(repoDir, ["push", "-u", "origin", `HEAD:refs/heads/${branch}`], {
    allowFailure: true,
  });
  if (res.exitCode === 0) {
    return { ok: true };
  }

  const combined = `${res.stderr}\n${res.stdout}`;
  const nonFastForward =
    /non-fast-forward|fetch first|updates were rejected|\[rejected\]|\[remote rejected\]|cannot lock ref/i.test(
      combined,
    );

  return {
    ok: false,
    nonFastForward,
    error: (res.stderr || res.stdout || "git push failed").trim(),
  };
}

/**
 * Resets the sync repository working tree and index cleanly to `ref`.
 */
export async function resetHardToRef(repoDir: string, ref: string): Promise<void> {
  await runGit(repoDir, ["reset", "--hard", ref]);
}

/**
 * Reads the `origin` remote URL of a local Git repository, or returns null if unavailable.
 */
export async function getOriginRemote(projectDir: string): Promise<string | null> {
  const res = await runGit(projectDir, ["remote", "get-url", "origin"], { allowFailure: true });
  if (res.exitCode !== 0) return null;
  const url = res.stdout.trim();
  return url.length > 0 ? url : null;
}

/**
 * Fast BFS discovery of local Git repositories under `scanRoots` up to `maxDepth` levels deep.
 * Skips hidden directories (while detecting `.git`), dependency/build folders, and symlinks.
 */
export async function discoverGitRepos(
  scanRoots: string[],
  maxDepth = 3,
): Promise<Array<{ localPath: string; remoteCanonicalKey: string; name: string }>> {
  const visitedDirs = new Set<string>();
  const discoveredByPath = new Map<
    string,
    { localPath: string; remoteCanonicalKey: string; name: string }
  >();

  const queue: Array<{ dir: string; depth: number }> = [];

  for (const root of scanRoots) {
    const resolved = path.resolve(root);
    try {
      const stat = await fs.promises.stat(resolved);
      if (!stat.isDirectory()) continue;
      const realRoot = await fs.promises.realpath(resolved).catch(() => resolved);
      if (visitedDirs.has(realRoot)) continue;
      visitedDirs.add(realRoot);
      queue.push({ dir: resolved, depth: 0 });
    } catch {
      // Ignore nonexistent or unreadable scan roots.
    }
  }

  let head = 0;
  while (head < queue.length) {
    const item = queue[head]!;
    head += 1;

    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(item.dir, { withFileTypes: true });
    } catch {
      continue;
    }

    const hasGitMarker = entries.some((entry) => entry.name === ".git");
    if (hasGitMarker) {
      const remoteUrl = await getOriginRemote(item.dir);
      if (remoteUrl) {
        const canonical = normalizeRemoteUrl(remoteUrl);
        if (canonical) {
          const resolvedDir = path.resolve(item.dir);
          if (!discoveredByPath.has(resolvedDir)) {
            discoveredByPath.set(resolvedDir, {
              localPath: resolvedDir,
              remoteCanonicalKey: canonical,
              name: path.basename(resolvedDir),
            });
          }
        }
      }
      // Do not descend inside a discovered Git repository.
      continue;
    }

    if (item.depth >= maxDepth) {
      continue;
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const name = entry.name;
      if (name.startsWith(".") || SKIP_SCAN_DIRS.has(name)) continue;

      const childPath = path.join(item.dir, name);
      const realChild = await fs.promises.realpath(childPath).catch(() => childPath);
      if (visitedDirs.has(realChild)) continue;
      visitedDirs.add(realChild);
      queue.push({ dir: childPath, depth: item.depth + 1 });
    }
  }

  return Array.from(discoveredByPath.values()).sort((a, b) =>
    a.localPath.localeCompare(b.localPath),
  );
}
