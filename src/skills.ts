import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  isAgentInstalled,
  resolveCompanionSkillsDirectories,
  resolveSkillsDirectory,
} from "./agents.js";
import { ensureDir, isErrnoException, sha256 } from "./paths.js";
import type {
  AgentDefinition,
  ConflictRecord,
  SkillInstallationInfo,
  SkillLocationInfo,
  SkillRecordInfo,
  TrackedSkillConfig,
} from "./types.js";

export const SHARED_SKILL_LOCATION_ID = "shared";
export const MAX_SYNCED_SKILL_FILE_BYTES = 10 * 1024 * 1024;

export const IGNORED_SKILL_NAMES: ReadonlySet<string> = new Set([
  ".DS_Store",
  ".git",
  "node_modules",
  "__pycache__",
  ".venv",
]);

function compareAscii(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

export function isIgnoredSkillEntry(name: string): boolean {
  return IGNORED_SKILL_NAMES.has(name) || name.startsWith(".agent-files-");
}

function isIgnoredEntry(name: string): boolean {
  return isIgnoredSkillEntry(name);
}

export function isSkillNameValid(skillName: string): boolean {
  return !(
    !skillName ||
    skillName === "." ||
    skillName === ".." ||
    skillName.startsWith(".") ||
    skillName.includes("/") ||
    skillName.includes("\\") ||
    skillName.includes("\0")
  );
}

export function validateSkillName(skillName: string): void {
  if (!isSkillNameValid(skillName)) {
    throw new Error(`Invalid skill name: ${skillName}`);
  }
}

export function isPathInsideRoot(rootRealPath: string, candidateRealPath: string): boolean {
  const rel = path.relative(rootRealPath, candidateRealPath);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function resolveInsideSkillRoot(rootRealPath: string, absPath: string): string | null {
  try {
    const resolved = fs.realpathSync(absPath);
    if (!isPathInsideRoot(rootRealPath, resolved)) {
      return null;
    }
    return resolved;
  } catch {
    return null;
  }
}

/**
 * Returns all local skill locations for the agent registry plus the shared ~/.agents/skills folder.
 */
export function getSkillLocations(
  registry: AgentDefinition[],
  homeDir: string,
): SkillLocationInfo[] {
  const locations: SkillLocationInfo[] = [];

  for (const agent of registry) {
    const dir = resolveSkillsDirectory(agent, homeDir);
    if (!dir) continue;
    const companionDirectories = resolveCompanionSkillsDirectories(agent, homeDir);
    locations.push({
      id: agent.key,
      title: agent.title,
      directory: dir,
      companionDirectories,
      agentKey: agent.key,
      available:
        isAgentInstalled(agent, homeDir) ||
        fs.existsSync(dir) ||
        companionDirectories.some((comp) => fs.existsSync(comp)),
    });
  }

  locations.push({
    id: SHARED_SKILL_LOCATION_ID,
    title: "Shared",
    directory: path.join(homeDir, ".agents", "skills"),
    companionDirectories: [],
    agentKey: null,
    available: true,
  });

  return locations;
}

/**
 * Parses the `description` field from a SKILL.md YAML frontmatter block.
 * Supports inline values (plain or quoted) and multiline block scalars (`>`, `|`, `>-`, `|-`, `>+`, `|+`).
 */
export function parseSkillDescription(markdown: string): string {
  const normalized = markdown.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  if (lines.length === 0 || !/^---[ \t]*$/.test(lines[0] ?? "")) {
    return "";
  }

  let endIndex = -1;
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    if (/^(?:---|\.\.\.)[ \t]*$/.test(line)) {
      endIndex = i;
      break;
    }
  }
  if (endIndex === -1) {
    return "";
  }

  const fmLines = lines.slice(1, endIndex);
  for (let i = 0; i < fmLines.length; i += 1) {
    const line = fmLines[i] ?? "";
    const match = /^description[ \t]*:[ \t]*(.*)$/.exec(line);
    if (!match) continue;

    const rawRest = (match[1] ?? "").trim();

    // Check for YAML block scalar header: >, |, >-, |-, >+, |+ (with optional indent digit & comment).
    const blockMatch = /^([>|])([+-]?\d*|\d*[+-]?)(?:[ \t]+#.*)?$/.exec(rawRest);
    if (blockMatch) {
      const style = blockMatch[1] as ">" | "|";
      const modifier = blockMatch[2] ?? "";
      const explicitIndentMatch = /(\d+)/.exec(modifier);
      const explicitIndent = explicitIndentMatch ? Number.parseInt(explicitIndentMatch[1]!, 10) : null;

      const blockLines: string[] = [];
      for (let j = i + 1; j < fmLines.length; j += 1) {
        const nextLine = fmLines[j] ?? "";
        if (nextLine.trim() === "") {
          blockLines.push("");
          continue;
        }
        if (!/^[ \t]/.test(nextLine)) {
          break;
        }
        blockLines.push(nextLine);
      }

      // Trim trailing empty lines for summary output.
      while (blockLines.length > 0 && blockLines[blockLines.length - 1] === "") {
        blockLines.pop();
      }

      let indent = explicitIndent;
      if (indent === null) {
        for (const bl of blockLines) {
          if (bl.trim() !== "") {
            const leadMatch = /^([ \t]+)/.exec(bl);
            indent = leadMatch ? leadMatch[1]!.length : 0;
            break;
          }
        }
      }
      const stripCount = indent ?? 0;
      const dedented = blockLines.map((bl) => {
        if (bl === "") return "";
        let removed = 0;
        while (removed < stripCount && removed < bl.length && (bl[removed] === " " || bl[removed] === "\t")) {
          removed += 1;
        }
        return bl.slice(removed);
      });

      if (style === "|") {
        return dedented.join("\n").trim();
      }
      return foldYamlLines(dedented).trim();
    }

    // Inline scalar (possibly followed by indented continuation lines if unquoted).
    if (rawRest.length > 0) {
      if (rawRest.startsWith('"') && rawRest.endsWith('"') && rawRest.length >= 2) {
        return unescapeDoubleQuotedYaml(rawRest.slice(1, -1)).trim();
      }
      if (rawRest.startsWith("'") && rawRest.endsWith("'") && rawRest.length >= 2) {
        return rawRest.slice(1, -1).replace(/''/g, "'").trim();
      }

      const plainLines = [rawRest];
      for (let j = i + 1; j < fmLines.length; j += 1) {
        const nextLine = fmLines[j] ?? "";
        if (nextLine.trim() === "") {
          plainLines.push("");
          continue;
        }
        if (!/^[ \t]/.test(nextLine)) {
          break;
        }
        plainLines.push(nextLine.trim());
      }
      return foldYamlLines(plainLines).trim();
    }

    // `description:` with value on following indented lines (plain multiline scalar).
    const contLines: string[] = [];
    for (let j = i + 1; j < fmLines.length; j += 1) {
      const nextLine = fmLines[j] ?? "";
      if (nextLine.trim() === "") {
        contLines.push("");
        continue;
      }
      if (!/^[ \t]/.test(nextLine)) {
        break;
      }
      contLines.push(nextLine.trim());
    }
    return foldYamlLines(contLines).trim();
  }

  return "";
}

function unescapeDoubleQuotedYaml(value: string): string {
  return value.replace(/\\(["\\/nrt])/g, (_match, ch: string) => {
    switch (ch) {
      case "n":
        return "\n";
      case "r":
        return "\r";
      case "t":
        return "\t";
      case '"':
        return '"';
      case "\\":
        return "\\";
      case "/":
        return "/";
      default:
        return ch;
    }
  });
}

function foldYamlLines(lines: string[]): string {
  const out: string[] = [];
  let inParagraph = false;
  let pendingBlankLines = 0;

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === "") {
      if (inParagraph) {
        pendingBlankLines += 1;
      }
      continue;
    }
    if (!inParagraph) {
      out.push(trimmed);
      inParagraph = true;
    } else if (pendingBlankLines > 0) {
      out.push("\n".repeat(pendingBlankLines));
      out.push(trimmed);
      pendingBlankLines = 0;
    } else {
      out.push(" ");
      out.push(trimmed);
    }
  }

  return out.join("");
}

export interface ScannedDirectoryDigest {
  digest: string;
  fileDigests: Record<string, string>;
  modifiedAt: string | null;
}

export interface SkillTreeFile {
  relPath: string;
  data: Buffer;
  mode: number;
  digest: string;
}

export function hashSkillDirectory(rootRealPath: string): ScannedDirectoryDigest {
  const canonicalRoot = fs.realpathSync(rootRealPath);
  const fileDigests: Record<string, string> = {};
  const visitedDirs = new Set<string>([canonicalRoot]);
  let latestMtimeMs = 0;

  function walk(currentDir: string, relPrefix: string): void {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => compareAscii(a.name, b.name));

    for (const entry of entries) {
      if (isIgnoredEntry(entry.name)) continue;

      const absPath = path.join(currentDir, entry.name);
      const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;

      const resolvedEntry = resolveInsideSkillRoot(canonicalRoot, absPath);
      if (!resolvedEntry) {
        // Ignore broken symlinks or symlinks escaping outside the skill root.
        continue;
      }

      let stat: fs.Stats;
      try {
        stat = fs.statSync(resolvedEntry);
      } catch {
        continue;
      }

      if (stat.isDirectory()) {
        if (visitedDirs.has(resolvedEntry)) continue;
        visitedDirs.add(resolvedEntry);
        walk(resolvedEntry, relPath);
      } else if (stat.isFile()) {
        const data = fs.readFileSync(resolvedEntry);
        fileDigests[relPath] = sha256(data);
        if (stat.mtimeMs > latestMtimeMs) {
          latestMtimeMs = stat.mtimeMs;
        }
      }
    }
  }

  walk(canonicalRoot, "");

  const sortedKeys = Object.keys(fileDigests).sort(compareAscii);
  const manifest = sortedKeys.map((rel) => `${rel}\0${fileDigests[rel] ?? ""}\n`).join("");
  const digest = sha256(manifest);
  const modifiedAt = latestMtimeMs > 0 ? new Date(latestMtimeMs).toISOString() : null;

  return { digest, fileDigests, modifiedAt };
}

/**
 * Reads all non-ignored files inside a skill directory (skipping symlinks that escape the skill root).
 */
export function readSkillTreeFiles(
  rootRealPath: string,
  options?: { maxFileBytes?: number },
): Map<string, SkillTreeFile> {
  const canonicalRoot = fs.realpathSync(rootRealPath);
  const files = new Map<string, SkillTreeFile>();
  const visitedDirs = new Set<string>([canonicalRoot]);

  function walk(currentDir: string, relPrefix: string): void {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => compareAscii(a.name, b.name));

    for (const entry of entries) {
      if (isIgnoredEntry(entry.name)) continue;

      const absPath = path.join(currentDir, entry.name);
      const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;

      const resolvedEntry = resolveInsideSkillRoot(canonicalRoot, absPath);
      if (!resolvedEntry) continue;

      let stat: fs.Stats;
      try {
        stat = fs.statSync(resolvedEntry);
      } catch {
        continue;
      }

      if (stat.isDirectory()) {
        if (visitedDirs.has(resolvedEntry)) continue;
        visitedDirs.add(resolvedEntry);
        walk(resolvedEntry, relPath);
      } else if (stat.isFile()) {
        if (options?.maxFileBytes !== undefined && stat.size > options.maxFileBytes) {
          throw new Error(
            `Skill file "${relPath}" exceeds the maximum sync size limit (${Math.round(options.maxFileBytes / (1024 * 1024))} MB).`,
          );
        }
        const data = fs.readFileSync(resolvedEntry);
        files.set(relPath, {
          relPath,
          data,
          mode: stat.mode & 0o777,
          digest: sha256(data),
        });
      }
    }
  }

  walk(canonicalRoot, "");
  return files;
}

/**
 * Returns the skill root directory plus all non-ignored nested subdirectories for non-recursive watching.
 */
export function listSkillSubdirectories(rootDir: string): string[] {
  let canonicalRoot: string;
  try {
    canonicalRoot = fs.realpathSync(rootDir);
  } catch {
    return [];
  }
  const visited = new Set<string>([canonicalRoot]);
  const out: string[] = [canonicalRoot];

  function walk(currentDir: string): void {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => compareAscii(a.name, b.name));
    for (const entry of entries) {
      if (isIgnoredEntry(entry.name)) continue;
      const absPath = path.join(currentDir, entry.name);
      const resolved = resolveInsideSkillRoot(canonicalRoot, absPath);
      if (!resolved) continue;
      try {
        if (!fs.statSync(resolved).isDirectory()) continue;
      } catch {
        continue;
      }
      if (visited.has(resolved)) continue;
      visited.add(resolved);
      out.push(resolved);
      walk(resolved);
    }
  }

  walk(canonicalRoot);
  return out;
}

/**
 * Reads the SKILL.md document from a resolved skill directory.
 */
export function readSkillDocument(resolvedDir: string): string {
  return fs.readFileSync(path.join(resolvedDir, "SKILL.md"), "utf8");
}

export interface ScanSkillsOptions {
  syncedSkills?: Map<string, { digest: string; summary: string }>;
  skillConflicts?: ConflictRecord[];
}

/**
 * Scans all provided skill locations (1-level subdirectories containing SKILL.md)
 * and computes digests, descriptions, cloud sync status, and sync state across installed agents.
 */
export function scanSkills(
  locations: SkillLocationInfo[],
  registry: AgentDefinition[],
  homeDir: string,
  trackedSkills: TrackedSkillConfig[],
  options?: ScanSkillsOptions,
): SkillRecordInfo[] {
  const bySkill = new Map<
    string,
    {
      installations: Record<string, SkillInstallationInfo>;
      summary: string;
    }
  >();

  const homeRealPath = (() => {
    try {
      return fs.realpathSync(homeDir);
    } catch {
      return path.resolve(homeDir);
    }
  })();

  const scanDirectoryForLocation = (locationId: string, directory: string): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(directory, { withFileTypes: true });
    } catch (err: unknown) {
      if (isErrnoException(err) && (err.code === "ENOENT" || err.code === "ENOTDIR")) {
        return;
      }
      throw err;
    }

    entries.sort((a, b) => compareAscii(a.name, b.name));

    for (const entry of entries) {
      if (isIgnoredEntry(entry.name) || !isSkillNameValid(entry.name)) continue;

      const existingRecord = bySkill.get(entry.name);
      if (existingRecord?.installations[locationId]) {
        // Primary directory already registered this skill for this location.
        continue;
      }

      const entryPath = path.join(directory, entry.name);
      let lstat: fs.Stats;
      try {
        lstat = fs.lstatSync(entryPath);
      } catch {
        continue;
      }

      const isSymlink = lstat.isSymbolicLink();
      let resolvedPath: string;
      let stat: fs.Stats;
      try {
        resolvedPath = fs.realpathSync(entryPath);
        stat = fs.statSync(resolvedPath);
      } catch {
        // Broken symlink or vanished directory.
        continue;
      }

      if (!stat.isDirectory()) continue;

      const skillDocPath = path.join(resolvedPath, "SKILL.md");
      let docStat: fs.Stats;
      try {
        docStat = fs.statSync(skillDocPath);
      } catch {
        continue;
      }
      if (!docStat.isFile()) continue;

      const { digest, fileDigests, modifiedAt } = hashSkillDirectory(resolvedPath);
      let record = bySkill.get(entry.name);
      if (!record) {
        record = { installations: {}, summary: "" };
        bySkill.set(entry.name, record);
      }

      if (!record.summary) {
        try {
          const doc = readSkillDocument(resolvedPath);
          record.summary = parseSkillDescription(doc);
        } catch {
          // Leave summary empty if unreadable.
        }
      }

      record.installations[locationId] = {
        locationId,
        path: entryPath,
        resolvedPath,
        isSymlink,
        digest,
        fileDigests,
        modifiedAt,
      };
    }
  };

  for (const location of locations) {
    scanDirectoryForLocation(location.id, location.directory);
    for (const compDir of location.companionDirectories ?? []) {
      scanDirectoryForLocation(location.id, compDir);
    }
  }

  // Include cloud-synced skills that exist in the sync repository even if not installed locally yet.
  if (options?.syncedSkills) {
    for (const [name, meta] of options.syncedSkills.entries()) {
      if (!bySkill.has(name)) {
        bySkill.set(name, { installations: {}, summary: meta.summary });
      } else if (!bySkill.get(name)!.summary && meta.summary) {
        bySkill.get(name)!.summary = meta.summary;
      }
    }
  }

  const trackedMap = new Map<string, TrackedSkillConfig>();
  for (const item of trackedSkills) {
    trackedMap.set(item.name, item);
  }

  const installedSkillAgents = registry.filter(
    (agent) =>
      (agent.skillsDir !== null || (agent.readableSkillLocations?.length ?? 0) > 0) &&
      isAgentInstalled(agent, homeDir),
  );

  const skillNames = Array.from(bySkill.keys()).sort(compareAscii);
  const results: SkillRecordInfo[] = [];

  for (const name of skillNames) {
    const entry = bySkill.get(name)!;
    const installations = entry.installations;
    const allInstallations = Object.values(installations);
    const distinctDigests = new Set(allInstallations.map((inst) => inst.digest));
    const variantCount = distinctDigests.size;

    const trackedConfig = trackedMap.get(name);
    const tracked = trackedConfig !== undefined;
    const cloudMeta = options?.syncedSkills?.get(name);
    const cloudSynced = cloudMeta !== undefined;
    const cloudDigest = cloudMeta?.digest ?? null;
    const systemLinked =
      allInstallations.length > 0 &&
      allInstallations.every((inst) => !isPathInsideRoot(homeRealPath, inst.resolvedPath));
    const conflicts = (options?.skillConflicts ?? []).filter(
      (c) => c.workspaceId === `skill:${name}`,
    );

    let state: SkillRecordInfo["state"] = "synchronized";

    if (conflicts.length > 0) {
      state = "conflict";
    } else if (trackedConfig && variantCount > 1) {
      const relevant =
        trackedConfig.locationIds.length > 0
          ? trackedConfig.locationIds
              .map((id) => installations[id])
              .filter((inst): inst is SkillInstallationInfo => inst !== undefined)
          : allInstallations;
      const divergedDigests = new Set(
        relevant
          .map((inst) => inst.digest)
          .filter((d) => d !== trackedConfig.baselineDigest),
      );
      if (divergedDigests.size > 1) {
        state = "conflict";
      } else {
        state = "differs";
      }
    } else if (variantCount > 1) {
      state = "differs";
    } else if (allInstallations.length === 0) {
      state = "missing";
    } else if (cloudSynced && cloudDigest && !distinctDigests.has(cloudDigest)) {
      state = "differs";
    } else {
      const installedLocationIds = new Set(Object.keys(installations));
      const anyAgentMissing = installedSkillAgents.some((agent) => {
        const readable =
          agent.readableSkillLocations && agent.readableSkillLocations.length > 0
            ? agent.readableSkillLocations
            : agent.skillsDir
              ? [agent.key]
              : [];
        if (readable.length === 0) return false;
        return !readable.some((locId) => installedLocationIds.has(locId));
      });
      if (anyAgentMissing) {
        state = "missing";
      }
    }

    results.push({
      name,
      summary: entry.summary,
      installations,
      variantCount,
      tracked,
      cloudSynced,
      cloudDigest,
      systemLinked,
      conflicts,
      state,
    });
  }

  return results;
}

export function atomicWriteBuffer(targetPath: string, data: Buffer, mode: number): void {
  const dir = path.dirname(targetPath);
  ensureDir(dir);
  const tmpName = `.agent-files-${process.pid}-${crypto.randomBytes(6).toString("hex")}.tmp`;
  const tmpPath = path.join(dir, tmpName);

  try {
    fs.writeFileSync(tmpPath, data, { mode });
    fs.renameSync(tmpPath, targetPath);
    try {
      fs.chmodSync(targetPath, mode);
    } catch {
      // Best-effort permission restoration.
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

function copyDirectoryRecursive(srcDir: string, destDir: string): void {
  ensureDir(destDir);
  const visited = new Set<string>([fs.realpathSync(srcDir)]);

  function walk(currentSrc: string, currentDest: string): void {
    ensureDir(currentDest);
    const entries = fs.readdirSync(currentSrc, { withFileTypes: true });
    for (const entry of entries) {
      if (isIgnoredEntry(entry.name)) continue;
      const srcPath = path.join(currentSrc, entry.name);
      const destPath = path.join(currentDest, entry.name);
      let stat: fs.Stats;
      try {
        stat = fs.statSync(srcPath);
      } catch {
        continue;
      }
      if (stat.isDirectory()) {
        let realSub: string;
        try {
          realSub = fs.realpathSync(srcPath);
        } catch {
          continue;
        }
        if (visited.has(realSub)) continue;
        visited.add(realSub);
        walk(srcPath, destPath);
      } else if (stat.isFile()) {
        const data = fs.readFileSync(srcPath);
        const mode = stat.mode & 0o777;
        fs.writeFileSync(destPath, data, { mode });
        try {
          fs.chmodSync(destPath, mode);
        } catch {
          // Best-effort chmod.
        }
      }
    }
  }

  walk(srcDir, destDir);
}

export function backupSkillDirectory(
  sourceDir: string,
  backupSubdir: string,
  retainedBackups: number,
): string {
  ensureDir(backupSubdir);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const nonce = crypto.randomBytes(3).toString("hex");
  const backupPath = path.join(backupSubdir, `${stamp}-${nonce}`);
  copyDirectoryRecursive(sourceDir, backupPath);

  if (retainedBackups > 0) {
    const entries = fs
      .readdirSync(backupSubdir)
      .filter((name) => !name.startsWith("."))
      .sort(compareAscii);
    const overflow = entries.slice(0, Math.max(0, entries.length - retainedBackups));
    for (const oldName of overflow) {
      try {
        fs.rmSync(path.join(backupSubdir, oldName), { recursive: true, force: true });
      } catch {
        // Ignore best-effort cleanup failure.
      }
    }
  }

  return backupPath;
}

export function mirrorSkillDirectory(
  sourceRealDir: string,
  targetRealDir: string,
  options?: { maxFileBytes?: number },
): void {
  const canonicalSource = fs.realpathSync(sourceRealDir);
  ensureDir(targetRealDir);

  const sourceFiles = new Map<string, { absPath: string; mode: number }>();
  const sourceDirs = new Set<string>([""]);
  const visitedSrc = new Set<string>([canonicalSource]);

  function collectSource(currentDir: string, relPrefix: string): void {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      if (isIgnoredEntry(entry.name)) continue;
      const absPath = path.join(currentDir, entry.name);
      const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      const resolvedEntry = resolveInsideSkillRoot(canonicalSource, absPath);
      if (!resolvedEntry) continue;
      let stat: fs.Stats;
      try {
        stat = fs.statSync(resolvedEntry);
      } catch {
        continue;
      }
      if (stat.isDirectory()) {
        if (visitedSrc.has(resolvedEntry)) continue;
        visitedSrc.add(resolvedEntry);
        sourceDirs.add(relPath);
        collectSource(resolvedEntry, relPath);
      } else if (stat.isFile()) {
        if (options?.maxFileBytes !== undefined && stat.size > options.maxFileBytes) {
          throw new Error(
            `Skill file "${relPath}" exceeds the maximum sync size limit (${Math.round(options.maxFileBytes / (1024 * 1024))} MB).`,
          );
        }
        sourceFiles.set(relPath, { absPath: resolvedEntry, mode: stat.mode & 0o777 });
      }
    }
  }

  collectSource(canonicalSource, "");

  // Write/update all files from source atomically, preserving POSIX permissions.
  for (const [relPath, meta] of sourceFiles) {
    const destPath = path.join(targetRealDir, ...relPath.split("/"));
    const data = fs.readFileSync(meta.absPath);
    atomicWriteBuffer(destPath, data, meta.mode);
  }

  // Ensure empty directories present in source also exist in target.
  for (const relDir of sourceDirs) {
    if (!relDir) continue;
    ensureDir(path.join(targetRealDir, ...relDir.split("/")));
  }

  // Delete files and directories in target that no longer exist in source.
  function pruneTarget(currentDir: string, relPrefix: string): void {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      if (isIgnoredEntry(entry.name)) continue;
      const absPath = path.join(currentDir, entry.name);
      const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;

      let lstat: fs.Stats;
      try {
        lstat = fs.lstatSync(absPath);
      } catch {
        continue;
      }

      if (lstat.isDirectory() && !lstat.isSymbolicLink()) {
        pruneTarget(absPath, relPath);
        if (!sourceDirs.has(relPath)) {
          try {
            const remaining = fs.readdirSync(absPath);
            if (remaining.length === 0) {
              fs.rmdirSync(absPath);
            }
          } catch {
            // Ignore if directory holds preserved ignored entries.
          }
        }
      } else if (!sourceFiles.has(relPath)) {
        fs.unlinkSync(absPath);
      }
    }
  }

  pruneTarget(targetRealDir, "");
}

/**
 * Ensures `linkPath` is a symlink pointing to `targetDir` when `linkPath` is absent or dangling.
 * Never overwrites an existing real directory/file or an active symlink pointing elsewhere.
 */
export function ensureSkillSymlink(
  linkPath: string,
  targetDir: string,
): "created" | "already-linked" | "exists-real" {
  const canonicalTarget = (() => {
    try {
      return fs.realpathSync(targetDir);
    } catch {
      return path.resolve(targetDir);
    }
  })();

  try {
    const lstat = fs.lstatSync(linkPath);
    if (lstat.isSymbolicLink()) {
      try {
        const resolved = fs.realpathSync(linkPath);
        if (resolved === canonicalTarget) {
          return "already-linked";
        }
        return "exists-real";
      } catch {
        // Dangling symlink: safely replace with a symlink pointing to targetDir.
        fs.unlinkSync(linkPath);
      }
    } else {
      return "exists-real";
    }
  } catch (err: unknown) {
    if (!isErrnoException(err) || err.code !== "ENOENT") {
      throw err;
    }
  }

  ensureDir(path.dirname(linkPath));
  fs.symlinkSync(targetDir, linkPath);
  return "created";
}

export interface SyncSkillArgs {
  skillName: string;
  sourceLocationId: string;
  targetLocationIds: string[];
  locations: SkillLocationInfo[];
  backupRootDir: string;
  retainedBackups?: number;
}

export interface SyncSkillResult {
  updatedLocations: string[];
  skippedSharedSymlinks: string[];
  backups: string[];
}

/**
 * Mirrors a local skill folder from `sourceLocationId` to each requested target location.
 * - Deduplicates targets that resolve via symlink to the same directory as source or another target.
 * - Backs up existing target directories before mirroring and prunes old backups.
 * - Atomically mirrors files preserving POSIX permissions and removes deleted files.
 */
export function syncSkill(args: SyncSkillArgs): SyncSkillResult {
  validateSkillName(args.skillName);

  const locationMap = new Map<string, SkillLocationInfo>();
  for (const loc of args.locations) {
    locationMap.set(loc.id, loc);
  }

  const sourceLoc = locationMap.get(args.sourceLocationId);
  if (!sourceLoc) {
    throw new Error(`Unknown source skill location: ${args.sourceLocationId}`);
  }

  const sourceSkillCandidates = [
    path.join(sourceLoc.directory, args.skillName),
    ...(sourceLoc.companionDirectories ?? []).map((dir) => path.join(dir, args.skillName)),
  ];
  const sourceSkillPath =
    sourceSkillCandidates.find((candidate) => fs.existsSync(candidate)) ??
    sourceSkillCandidates[0]!;
  let sourceRealPath: string;
  try {
    sourceRealPath = fs.realpathSync(sourceSkillPath);
    const stat = fs.statSync(sourceRealPath);
    if (!stat.isDirectory()) {
      throw new Error(`Source skill path is not a directory: ${sourceSkillPath}`);
    }
  } catch (err) {
    throw new Error(
      `Source skill "${args.skillName}" not found in location "${args.sourceLocationId}": ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (!fs.existsSync(path.join(sourceRealPath, "SKILL.md"))) {
    throw new Error(`Source skill "${args.skillName}" is missing SKILL.md`);
  }

  const retainedBackups = args.retainedBackups ?? 20;
  const seenRealPaths = new Set<string>([sourceRealPath]);
  const updatedLocations: string[] = [];
  const skippedSharedSymlinks: string[] = [];
  const backups: string[] = [];

  for (const targetId of args.targetLocationIds) {
    if (targetId === args.sourceLocationId) continue;

    const targetLoc = locationMap.get(targetId);
    if (!targetLoc) {
      throw new Error(`Unknown target skill location: ${targetId}`);
    }

    const targetSkillPath = path.join(targetLoc.directory, args.skillName);
    let targetDestDir: string;
    let targetExists = false;

    let targetLstat: fs.Stats | null = null;
    try {
      targetLstat = fs.lstatSync(targetSkillPath);
    } catch (err: unknown) {
      if (!isErrnoException(err) || err.code !== "ENOENT") {
        throw err;
      }
    }

    if (targetLstat !== null) {
      if (targetLstat.isSymbolicLink()) {
        try {
          const resolvedTarget = fs.realpathSync(targetSkillPath);
          if (seenRealPaths.has(resolvedTarget)) {
            skippedSharedSymlinks.push(targetId);
            continue;
          }
          targetDestDir = resolvedTarget;
          targetExists = fs.statSync(resolvedTarget).isDirectory();
        } catch {
          // Dangling symlink: resolve link destination without destroying the symlink.
          const linkDest = fs.readlinkSync(targetSkillPath);
          const resolvedDest = path.isAbsolute(linkDest)
            ? path.resolve(linkDest)
            : path.resolve(path.dirname(targetSkillPath), linkDest);
          if (seenRealPaths.has(resolvedDest)) {
            skippedSharedSymlinks.push(targetId);
            continue;
          }
          targetDestDir = resolvedDest;
          targetExists = false;
        }
      } else {
        const resolvedTarget = fs.realpathSync(targetSkillPath);
        if (seenRealPaths.has(resolvedTarget)) {
          skippedSharedSymlinks.push(targetId);
          continue;
        }
        targetDestDir = resolvedTarget;
        targetExists = targetLstat.isDirectory();
      }
    } else {
      ensureDir(targetLoc.directory);
      const parentRealPath = fs.realpathSync(targetLoc.directory);
      const projectedRealPath = path.join(parentRealPath, args.skillName);
      if (seenRealPaths.has(projectedRealPath)) {
        skippedSharedSymlinks.push(targetId);
        continue;
      }
      targetDestDir = targetSkillPath;
      targetExists = false;
    }

    if (targetExists) {
      const backupSubdir = path.join(args.backupRootDir, args.skillName, targetId);
      const backupPath = backupSkillDirectory(targetDestDir, backupSubdir, retainedBackups);
      backups.push(backupPath);
    }

    mirrorSkillDirectory(sourceRealPath, targetDestDir);
    const syncedRealDest = fs.realpathSync(targetDestDir);
    seenRealPaths.add(syncedRealDest);
    for (const compDir of targetLoc.companionDirectories ?? []) {
      ensureSkillSymlink(path.join(compDir, args.skillName), syncedRealDest);
    }
    updatedLocations.push(targetId);
  }

  return {
    updatedLocations,
    skippedSharedSymlinks,
    backups,
  };
}
