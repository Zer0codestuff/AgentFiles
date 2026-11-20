import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { LocalConfig, PlatformKind } from "./types.js";

export interface AppPaths {
  homeDir: string;
  configDir: string;
  dataDir: string;
  stateDir: string;
  configFile: string;
  customAgentsFile: string;
  stateFile: string;
  repoDir: string;
  backupsDir: string;
  skillBackupsDir: string;
  logFile: string;
  pidFile: string;
}

export function detectPlatform(): PlatformKind {
  if (process.platform === "darwin") return "macos";
  if (process.platform === "linux") return "linux";
  return "other";
}

export function resolveAppPaths(customHomeDir?: string): AppPaths {
  const envHome = customHomeDir ?? process.env["AGENT_FILES_HOME"];
  const homeDir = envHome ? path.resolve(envHome) : os.homedir();

  // When AGENT_FILES_HOME is explicitly set, isolate all XDG paths under it.
  const useXdgEnv = !envHome;
  const configBase =
    useXdgEnv && process.env["XDG_CONFIG_HOME"]
      ? path.resolve(process.env["XDG_CONFIG_HOME"])
      : path.join(homeDir, ".config");
  const dataBase =
    useXdgEnv && process.env["XDG_DATA_HOME"]
      ? path.resolve(process.env["XDG_DATA_HOME"])
      : path.join(homeDir, ".local", "share");
  const stateBase =
    useXdgEnv && process.env["XDG_STATE_HOME"]
      ? path.resolve(process.env["XDG_STATE_HOME"])
      : path.join(homeDir, ".local", "state");

  const configDir = path.join(configBase, "agent-files");
  const dataDir = path.join(dataBase, "agent-files");
  const stateDir = path.join(stateBase, "agent-files");
  const backupsDir = path.join(dataDir, "backups");

  return {
    homeDir,
    configDir,
    dataDir,
    stateDir,
    configFile: path.join(configDir, "config.json"),
    customAgentsFile: path.join(configDir, "agents.json"),
    stateFile: path.join(stateDir, "state.json"),
    repoDir: path.join(dataDir, "repo"),
    backupsDir,
    skillBackupsDir: path.join(backupsDir, "skills"),
    logFile: path.join(stateDir, "daemon.log"),
    pidFile: path.join(stateDir, "daemon.pid"),
  };
}

export function defaultConfig(homeDir: string): LocalConfig {
  const candidates = [
    homeDir,
    path.join(homeDir, "Documents"),
    path.join(homeDir, "Projects"),
    path.join(homeDir, "Developer"),
    path.join(homeDir, "Desktop"),
    path.join(homeDir, "Code"),
  ];
  return {
    schemaVersion: 2,
    repository: null,
    branch: "main",
    automaticSync: true,
    pollIntervalSeconds: 60,
    autoIngestExternalEdits: true,
    port: 47821,
    scanRoots: candidates.filter((dir, idx) => candidates.indexOf(dir) === idx),
    projectBindings: {},
    trackedSkills: [],
    retainedBackups: 20,
  };
}

export function sha256(content: string | Buffer): string {
  return crypto.createHash("sha256").update(content).digest("hex");
}

export function ensureDir(dirPath: string): void {
  fs.mkdirSync(dirPath, { recursive: true });
}

export function readTextIfExists(filePath: string): string | null {
  try {
    return fs.readFileSync(filePath, "utf8");
  } catch (err: unknown) {
    if (isErrnoException(err) && err.code === "ENOENT") {
      return null;
    }
    throw err;
  }
}

/**
 * Resolves the real destination path if `targetPath` is a symlink (including chained or
 * dangling symlinks) so atomic replacement never destroys the symlink itself.
 */
export function resolveSymlinkTarget(targetPath: string): { realPath: string; isSymlink: boolean } {
  let current = targetPath;
  let isSymlink = false;
  const seen = new Set<string>();

  for (let depth = 0; depth < 32; depth += 1) {
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(current);
    } catch (err: unknown) {
      if (isErrnoException(err) && err.code === "ENOENT") {
        return { realPath: current, isSymlink };
      }
      throw err;
    }
    if (!stat.isSymbolicLink()) {
      return { realPath: current, isSymlink };
    }
    isSymlink = true;
    const key = path.resolve(current);
    if (seen.has(key)) {
      throw new Error(`Circular symlink detected at ${targetPath}`);
    }
    seen.add(key);
    const linkDest = fs.readlinkSync(current);
    current = path.isAbsolute(linkDest)
      ? linkDest
      : path.resolve(path.dirname(current), linkDest);
  }
  throw new Error(`Too many levels of symbolic links at ${targetPath}`);
}

/**
 * Atomically writes UTF-8 text to `targetPath`.
 * - Preserves symlinks by writing to the resolved real destination.
 * - Preserves existing POSIX file permissions.
 * - Creates parent directories if needed.
 */
export function atomicWriteFile(
  targetPath: string,
  content: string,
  options?: { preserveSymlink?: boolean; mode?: number },
): void {
  const preserveSymlink = options?.preserveSymlink ?? true;
  const destPath = preserveSymlink ? resolveSymlinkTarget(targetPath).realPath : targetPath;
  const dir = path.dirname(destPath);
  ensureDir(dir);

  let mode = options?.mode;
  if (mode === undefined) {
    try {
      const stat = fs.statSync(destPath);
      mode = stat.mode & 0o777;
    } catch {
      mode = 0o644;
    }
  }

  const tmpName = `.agent-files-${process.pid}-${crypto.randomBytes(6).toString("hex")}.tmp`;
  const tmpPath = path.join(dir, tmpName);
  try {
    fs.writeFileSync(tmpPath, content, { encoding: "utf8", mode });
    fs.renameSync(tmpPath, destPath);
    try {
      fs.chmodSync(destPath, mode);
    } catch {
      // Best-effort permission restoration on filesystems that ignore chmod.
    }
  } catch (err) {
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup error.
    }
    throw err;
  }
}

/**
 * Ensures `linkPath` is a symlink pointing to `realTarget` only when `linkPath` does not exist
 * or is already a symlink or an empty 0-byte placeholder file. Never clobbers non-empty real files.
 */
export function ensureSafeSymlink(linkPath: string, realTarget: string): boolean {
  try {
    const stat = fs.lstatSync(linkPath);
    if (stat.isSymbolicLink()) {
      const current = fs.readlinkSync(linkPath);
      const resolvedCurrent = path.isAbsolute(current)
        ? current
        : path.resolve(path.dirname(linkPath), current);
      if (resolvedCurrent === path.resolve(realTarget)) {
        return false;
      }
      fs.unlinkSync(linkPath);
    } else if (stat.isFile() && stat.size === 0) {
      fs.unlinkSync(linkPath);
    } else {
      return false;
    }
  } catch (err: unknown) {
    if (!isErrnoException(err) || err.code !== "ENOENT") {
      throw err;
    }
  }
  ensureDir(path.dirname(linkPath));
  fs.symlinkSync(realTarget, linkPath);
  return true;
}

/**
 * Copies the existing file at `filePath` into `backupSubdir` before an app-initiated overwrite,
 * keeping at most `retainedBackups` snapshots.
 */
export function backupFile(
  filePath: string,
  backupSubdir: string,
  retainedBackups = 20,
): string | null {
  const { realPath } = resolveSymlinkTarget(filePath);
  if (!fs.existsSync(realPath)) {
    return null;
  }
  const data = fs.readFileSync(realPath);
  ensureDir(backupSubdir);

  const now = new Date();
  const stamp = now.toISOString().replace(/[:.]/g, "-");
  const nonce = crypto.randomBytes(2).toString("hex");
  const baseName = path.basename(filePath);
  const backupPath = path.join(backupSubdir, `${stamp}-${nonce}-${baseName}`);
  fs.writeFileSync(backupPath, data);

  if (retainedBackups > 0) {
    const entries = fs
      .readdirSync(backupSubdir)
      .filter((name) => !name.startsWith("."))
      .sort();
    const overflow = entries.slice(0, Math.max(0, entries.length - retainedBackups));
    for (const old of overflow) {
      try {
        fs.unlinkSync(path.join(backupSubdir, old));
      } catch {
        // Ignore best-effort cleanup failure.
      }
    }
  }

  return backupPath;
}

export function readJsonFile<T>(filePath: string, fallback: T): T {
  const raw = readTextIfExists(filePath);
  if (raw === null) return fallback;
  return JSON.parse(raw) as T;
}

export function writeJsonFile(filePath: string, value: unknown): void {
  const serialized = `${JSON.stringify(value, null, 2)}\n`;
  atomicWriteFile(filePath, serialized, { preserveSymlink: false });
}

export function compactHomePath(filePath: string, homeDir: string): string {
  const normalizedHome = path.resolve(homeDir);
  const normalizedPath = path.resolve(filePath);
  if (normalizedPath === normalizedHome) return "~";
  if (normalizedPath.startsWith(`${normalizedHome}${path.sep}`)) {
    return `~${normalizedPath.slice(normalizedHome.length)}`;
  }
  return normalizedPath;
}

export function isErrnoException(err: unknown): err is NodeJS.ErrnoException {
  return typeof err === "object" && err !== null && "code" in err;
}
