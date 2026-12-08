import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  isAgentInstalled,
  isValidAgentKey,
  loadAgentRegistry,
  renderedFileNameForAgent,
  resolveCompanionSkillsDirectories,
  resolveGlobalInstructionPath,
  resolveGlobalSymlinkPaths,
  resolveSkillsDirectory,
} from "./agents.js";
import {
  discoverGitRepos,
  ensureGitHubPrivateRepo,
  ensureRepoCloned,
  fetchOrigin,
  getFileModeAtRef,
  getLocalHeadSha,
  getMergeBase,
  getOriginRemote,
  getRemoteHeadSha,
  isBinaryBuffer,
  listFilesAtRef,
  normalizeRemoteUrl,
  pushOrigin,
  readBufferAtRef,
  readFileAtRef,
  resetHardToRef,
  runGit,
  slugifyProjectKey,
  stageAllAndCommit,
} from "./git.js";
import {
  type AppPaths,
  atomicWriteFile,
  backupFile,
  defaultConfig,
  detectPlatform,
  ensureDir,
  ensureSafeSymlink,
  readJsonFile,
  readTextIfExists,
  resolveAppPaths,
  sha256,
  writeJsonFile,
} from "./paths.js";
import {
  MAX_SYNCED_SKILL_FILE_BYTES,
  SHARED_SKILL_LOCATION_ID,
  atomicWriteBuffer,
  backupSkillDirectory,
  ensureSkillSymlink,
  getSkillLocations,
  hashSkillDirectory,
  isIgnoredSkillEntry,
  isSkillNameValid,
  listSkillSubdirectories,
  mirrorSkillDirectory,
  parseSkillDescription,
  readSkillDocument,
  readSkillTreeFiles,
  scanSkills,
  syncSkill,
  validateSkillName,
} from "./skills.js";
import {
  applyConflictResolutions,
  buildLineDiff,
  decompileExternalEdit,
  extractTemplateFromFiles,
  mergeThreeWay,
  parseOverrideDocument,
  renderTemplate,
  serializeOverrideDocument,
} from "./template.js";
import type {
  AgentDefinition,
  ConflictRecord,
  DaemonStatusPayload,
  FileDiffSummary,
  LocalConfig,
  LocalSyncState,
  ProjectManifestEntry,
  ProjectTargetEntry,
  RenderedTarget,
  SkillLocationInfo,
  SkillRecordInfo,
  SyncLogEvent,
  SyncManifest,
  SyncResult,
  TargetRuntimeStatus,
  TargetSnapshot,
  WorkspaceRuntimeSnapshot,
} from "./types.js";

const PACKAGE_VERSION = "2.0.0";
const MAX_RECENT_EVENTS = 80;

export interface EngineOptions {
  homeDir?: string;
  onStatusChange?: (status: DaemonStatusPayload) => void;
  onLog?: (event: SyncLogEvent) => void;
  withSuppressedWrites?: <T>(fn: () => Promise<T> | T) => Promise<T>;
}

const DEFAULT_PROJECT_TARGETS: ProjectTargetEntry[] = [
  { key: "agents", filename: "AGENTS.md", title: "AGENTS.md" },
  { key: "claude", filename: "CLAUDE.md", title: "CLAUDE.md" },
];

function emptyState(): LocalSyncState {
  return {
    schemaVersion: 2,
    lastSyncedAt: null,
    lastRemoteSha: null,
    lastError: null,
    lastRendered: {},
    lastSyncedSkills: {},
    conflicts: [],
    recentEvents: [],
  };
}

function emptyManifest(agentKeys: string[]): SyncManifest {
  return {
    schemaVersion: 2,
    globalAgents: [...agentKeys],
    projects: [],
  };
}

function normalizeNewlines(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

function isRepoSkillPath(repoPath: string): boolean {
  if (!repoPath.startsWith("skills/")) return false;
  const parts = repoPath.split("/");
  if (parts.length < 3) return false;
  const skillName = parts[1] ?? "";
  if (!isSkillNameValid(skillName)) return false;
  return parts
    .slice(2)
    .every((seg) => seg.length > 0 && seg !== "." && seg !== ".." && !isIgnoredSkillEntry(seg));
}

function isRepoSourcePath(repoPath: string): boolean {
  if (repoPath === "manifest.json") return true;
  if (repoPath === "global/base.md") return true;
  if (repoPath.startsWith("global/overrides/") && repoPath.endsWith(".md")) return true;
  if (repoPath.startsWith("projects/")) {
    const parts = repoPath.split("/");
    if (parts.length === 3 && (parts[2] === "meta.json" || parts[2] === "base.md")) return true;
    if (parts.length === 4 && parts[2] === "overrides" && parts[3]?.endsWith(".md")) return true;
  }
  if (isRepoSkillPath(repoPath)) return true;
  return false;
}

function workspaceIdForRepoPath(repoPath: string): string {
  if (repoPath.startsWith("projects/")) {
    const slug = repoPath.split("/")[1] ?? "";
    return `project:${slug}`;
  }
  if (repoPath.startsWith("skills/")) {
    const skillName = repoPath.split("/")[1] ?? "";
    return `skill:${skillName}`;
  }
  return "global";
}

function buffersEqual(a: Buffer | null, b: Buffer | null): boolean {
  if (a === null && b === null) return true;
  if (a === null || b === null) return false;
  return a.equals(b);
}

function isExecutableMode(mode: number | null | undefined): boolean {
  return Boolean(mode !== null && mode !== undefined && (mode & 0o111) !== 0);
}

function isSafeRelativeRepoPath(repoPath: string): boolean {
  if (!repoPath || path.isAbsolute(repoPath)) return false;
  const parts = repoPath.split("/");
  return parts.every((p) => p.length > 0 && p !== "." && p !== "..");
}

export class SyncEngine {
  public readonly paths: AppPaths;
  private config: LocalConfig;
  private state: LocalSyncState;
  private registry: AgentDefinition[];
  private syncing = false;
  private readonly onStatusChange?: (status: DaemonStatusPayload) => void;
  private readonly onLog?: (event: SyncLogEvent) => void;
  private withSuppressedWritesFn: <T>(fn: () => Promise<T> | T) => Promise<T>;

  constructor(options?: EngineOptions) {
    this.paths = resolveAppPaths(options?.homeDir);
    this.onStatusChange = options?.onStatusChange;
    this.onLog = options?.onLog;
    this.withSuppressedWritesFn = options?.withSuppressedWrites ?? (async (fn) => await fn());
    this.registry = loadAgentRegistry(this.paths.customAgentsFile);
    this.config = this.loadConfig();
    this.state = this.loadState();
  }

  public setWriteSuppressor(fn: <T>(work: () => Promise<T> | T) => Promise<T>): void {
    this.withSuppressedWritesFn = fn;
  }

  public reloadRegistry(): void {
    this.registry = loadAgentRegistry(this.paths.customAgentsFile);
  }

  public getRegistry(): AgentDefinition[] {
    return this.registry;
  }

  public getConfig(): LocalConfig {
    return { ...this.config, projectBindings: { ...this.config.projectBindings } };
  }

  public getState(): LocalSyncState {
    return this.state;
  }

  public isSyncing(): boolean {
    return this.syncing;
  }

  private loadConfig(): LocalConfig {
    const defaults = defaultConfig(this.paths.homeDir);
    const loaded = readJsonFile<Partial<LocalConfig>>(this.paths.configFile, {});
    return {
      ...defaults,
      ...loaded,
      schemaVersion: 2,
      projectBindings: { ...(loaded.projectBindings ?? {}) },
      trackedSkills: Array.isArray(loaded.trackedSkills) ? loaded.trackedSkills : [],
      scanRoots:
        Array.isArray(loaded.scanRoots) && loaded.scanRoots.length > 0
          ? loaded.scanRoots
          : defaults.scanRoots,
    };
  }

  private saveConfig(): void {
    writeJsonFile(this.paths.configFile, this.config);
  }

  private loadState(): LocalSyncState {
    const defaults = emptyState();
    const loaded = readJsonFile<Partial<LocalSyncState>>(this.paths.stateFile, {});
    return {
      ...defaults,
      ...loaded,
      schemaVersion: 2,
      lastRendered: loaded.lastRendered ?? {},
      lastSyncedSkills: loaded.lastSyncedSkills ?? {},
      conflicts: Array.isArray(loaded.conflicts) ? loaded.conflicts : [],
      recentEvents: Array.isArray(loaded.recentEvents) ? loaded.recentEvents : [],
    };
  }

  private saveState(): void {
    writeJsonFile(this.paths.stateFile, this.state);
  }

  private log(level: SyncLogEvent["level"], message: string): void {
    const event: SyncLogEvent = {
      timestamp: new Date().toISOString(),
      level,
      message,
    };
    this.state.recentEvents.push(event);
    if (this.state.recentEvents.length > MAX_RECENT_EVENTS) {
      this.state.recentEvents = this.state.recentEvents.slice(-MAX_RECENT_EVENTS);
    }
    this.onLog?.(event);
  }

  private emitStatus(): void {
    if (!this.onStatusChange) return;
    void this.getStatusPayload()
      .then((payload) => this.onStatusChange?.(payload))
      .catch(() => {
        // Ignore status broadcast errors.
      });
  }

  // MARK: Repo Access Helpers

  private repoFilePath(relPath: string): string {
    if (!isSafeRelativeRepoPath(relPath)) {
      throw new Error(`Invalid repository relative path: ${relPath}`);
    }
    return path.join(this.paths.repoDir, relPath);
  }

  private hasLocalRepo(): boolean {
    return fs.existsSync(path.join(this.paths.repoDir, ".git"));
  }

  private readRepoFile(relPath: string): string | null {
    return readTextIfExists(this.repoFilePath(relPath));
  }

  private writeRepoFile(relPath: string, content: string): void {
    atomicWriteFile(this.repoFilePath(relPath), content, { preserveSymlink: false });
  }

  private deleteRepoFile(relPath: string): void {
    const full = this.repoFilePath(relPath);
    if (fs.existsSync(full)) {
      fs.unlinkSync(full);
    }
  }

  private writeRepoBuffer(relPath: string, data: Buffer, mode = 0o644): void {
    atomicWriteBuffer(this.repoFilePath(relPath), data, mode);
  }

  private deleteRepoFileAndPrune(relPath: string): void {
    const full = this.repoFilePath(relPath);
    if (fs.existsSync(full)) {
      fs.unlinkSync(full);
    }
    const repoRoot = path.resolve(this.paths.repoDir);
    let parent = path.dirname(full);
    while (path.resolve(parent) !== repoRoot && path.resolve(parent).startsWith(`${repoRoot}${path.sep}`)) {
      try {
        if (fs.readdirSync(parent).length === 0) {
          fs.rmdirSync(parent);
          parent = path.dirname(parent);
        } else {
          break;
        }
      } catch {
        break;
      }
    }
  }

  private repoSkillDir(skillName: string): string {
    validateSkillName(skillName);
    return path.join(this.paths.repoDir, "skills", skillName);
  }

  public listRepoSyncedSkills(): string[] {
    const skillsRoot = path.join(this.paths.repoDir, "skills");
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(skillsRoot, { withFileTypes: true });
    } catch {
      return [];
    }
    const names: string[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || !isSkillNameValid(entry.name)) continue;
      const docPath = path.join(skillsRoot, entry.name, "SKILL.md");
      if (fs.existsSync(docPath) && fs.statSync(docPath).isFile()) {
        names.push(entry.name);
      }
    }
    return names.sort();
  }

  private getRepoSyncedSkillsMap(): Map<string, { digest: string; summary: string }> {
    const map = new Map<string, { digest: string; summary: string }>();
    for (const name of this.listRepoSyncedSkills()) {
      const dir = this.repoSkillDir(name);
      try {
        const { digest } = hashSkillDirectory(dir);
        const summary = parseSkillDescription(readSkillDocument(dir));
        map.set(name, { digest, summary });
      } catch {
        // Ignore unreadable repo skill entry.
      }
    }
    return map;
  }

  public readCloudSkillDocument(skillName: string): string | null {
    validateSkillName(skillName);
    const dir = this.repoSkillDir(skillName);
    const docPath = path.join(dir, "SKILL.md");
    return readTextIfExists(docPath);
  }

  private loadManifest(): SyncManifest {
    const raw = this.readRepoFile("manifest.json");
    if (!raw) {
      return emptyManifest(this.registry.map((a) => a.key));
    }
    const parsed = JSON.parse(raw) as Partial<SyncManifest>;
    const known = new Set<string>(Array.isArray(parsed.globalAgents) ? parsed.globalAgents : []);
    for (const agent of this.registry) {
      known.add(agent.key);
    }
    return {
      schemaVersion: 2,
      globalAgents: Array.from(known),
      projects: Array.isArray(parsed.projects) ? parsed.projects : [],
    };
  }

  private saveManifest(manifest: SyncManifest): void {
    const dedupedAgents = Array.from(new Set(manifest.globalAgents.filter(isValidAgentKey)));
    const sortedProjects = [...manifest.projects].sort((a, b) => a.slug.localeCompare(b.slug));
    const normalized: SyncManifest = {
      schemaVersion: 2,
      globalAgents: dedupedAgents,
      projects: sortedProjects,
    };
    this.writeRepoFile("manifest.json", `${JSON.stringify(normalized, null, 2)}\n`);
  }

  private ensureLocalStorageReady(): void {
    ensureDir(this.paths.configDir);
    ensureDir(this.paths.dataDir);
    ensureDir(this.paths.stateDir);
    ensureDir(this.paths.repoDir);
  }

  // MARK: Bootstrap & Connect

  /**
   * Initializes local workspace templates from existing files on disk when no global base exists yet.
   * Does not overwrite existing user files.
   */
  public initializeLocalFromDisk(options?: { fromKeys?: string[] }): void {
    this.ensureLocalStorageReady();
    this.reloadRegistry();

    const existingBase = this.readRepoFile("global/base.md");
    if (existingBase !== null) {
      return;
    }

    const filterSet =
      options?.fromKeys && options.fromKeys.length > 0 ? new Set(options.fromKeys) : null;

    const filesByKey: Record<string, string> = {};
    for (const agent of this.registry) {
      if (filterSet && !filterSet.has(agent.key)) continue;
      const filePath = resolveGlobalInstructionPath(agent, this.paths.homeDir);
      if (!filePath) continue;
      const text = readTextIfExists(filePath);
      if (text !== null && text.trim().length > 0) {
        filesByKey[agent.key] = normalizeNewlines(text);
      }
    }

    const extracted =
      Object.keys(filesByKey).length > 0
        ? extractTemplateFromFiles(filesByKey)
        : { baseContent: "", overrides: {}, defaultOverride: "" };

    const manifest = emptyManifest(this.registry.map((a) => a.key));
    this.saveManifest(manifest);
    this.writeRepoFile("global/base.md", extracted.baseContent);
    this.writeRepoFile("global/overrides/_default.md", extracted.defaultOverride);

    for (const [key, overrideText] of Object.entries(extracted.overrides)) {
      if (overrideText.trim().length > 0) {
        this.writeRepoFile(`global/overrides/${key}.md`, overrideText);
      }
    }

    this.rebuildRenderedExports(manifest);
    this.captureRenderedBaselineForExistingDisk("global", manifest);
    this.saveState();
    this.log("info", "Initialized local instruction templates from existing files.");
  }

  /**
   * Connects to an existing or newly created private Git repository and performs initial sync.
   */
  public async connect(repository: string, branch = "main"): Promise<SyncResult> {
    this.ensureLocalStorageReady();
    const resolvedRepo = await ensureGitHubPrivateRepo(repository.trim());

    this.config.repository = resolvedRepo;
    this.config.branch = branch;
    this.saveConfig();

    await ensureRepoCloned(this.paths.repoDir, resolvedRepo, branch);
    this.log("info", `Connected sync repository: ${resolvedRepo} (${branch})`);

    // Check if the cloned repo is empty / uninitialized for v2.
    const hasV2Manifest = this.readRepoFile("manifest.json") !== null;
    const hasV1Archive = this.readRepoFile("agent-files.json") !== null;

    if (!hasV2Manifest && hasV1Archive) {
      this.log(
        "warn",
        "Remote repository still uses v1 layout (agent-files.json). Run 'agent-files migrate-v1' to archive v1 and initialize v2 cleanly.",
      );
      this.state.lastError =
        "Remote repository uses v1 format (agent-files.json). Run 'agent-files migrate-v1' to migrate cleanly while preserving a v1-archive branch.";
      this.saveState();
      this.emitStatus();
      return {
        changed: false,
        ingestedTargets: [],
        updatedTargets: [],
        pushed: false,
        pulled: false,
        conflicts: this.state.conflicts,
        error: this.state.lastError,
        timestamp: new Date().toISOString(),
      };
    }

    if (!hasV2Manifest) {
      this.initializeLocalFromDisk();
    } else {
      // Remote already has v2 templates! Check whether local disk files differ from remote
      // without silently overwriting existing files on this machine.
      await this.reconcileFirstConnectGlobal();
    }

    return await this.sync();
  }

  /**
   * Safely migrates a v1 repo (`agent-files.json` + `instructions/`) or fresh local files to v2.
   * Archives v1 on a dedicated `v1-archive` branch before updating `main`.
   */
  public async migrateFromV1(options?: {
    repository?: string;
    branch?: string;
    fromKeys?: string[];
    applyToInstalled?: boolean;
  }): Promise<SyncResult> {
    this.ensureLocalStorageReady();
    this.reloadRegistry();

    const repoSpec = options?.repository ?? this.config.repository ?? "agent-files-sync";
    const branch = options?.branch ?? this.config.branch ?? "main";
    const resolvedRepo = await ensureGitHubPrivateRepo(repoSpec);

    this.config.repository = resolvedRepo;
    this.config.branch = branch;
    this.saveConfig();

    await ensureRepoCloned(this.paths.repoDir, resolvedRepo, branch);

    // If the repo currently contains v1 files, archive current HEAD on branch `v1-archive`.
    const hasV1 = this.readRepoFile("agent-files.json") !== null;
    if (hasV1) {
      const localHead = await getLocalHeadSha(this.paths.repoDir);
      if (localHead) {
        await runGit(this.paths.repoDir, ["branch", "-f", "v1-archive", localHead]);
        const archivePush = await runGit(
          this.paths.repoDir,
          ["push", "origin", "refs/heads/v1-archive:refs/heads/v1-archive"],
          { allowFailure: true },
        );
        if (archivePush.exitCode === 0) {
          this.log("info", "Archived v1 repository snapshot on branch 'v1-archive'.");
        } else {
          this.log("warn", `Could not push v1-archive branch: ${archivePush.stderr.trim()}`);
        }
      }
      this.deleteRepoFile("agent-files.json");
      const oldInstructionsDir = path.join(this.paths.repoDir, "instructions");
      if (fs.existsSync(oldInstructionsDir)) {
        fs.rmSync(oldInstructionsDir, { recursive: true, force: true });
      }
    }

    // Remove existing v2 global files so initializeLocalFromDisk rebuilds cleanly from requested keys.
    const globalDir = path.join(this.paths.repoDir, "global");
    if (fs.existsSync(globalDir)) {
      fs.rmSync(globalDir, { recursive: true, force: true });
    }
    this.deleteRepoFile("manifest.json");

    this.initializeLocalFromDisk({ fromKeys: options?.fromKeys });

    // Optionally propagate the clean extracted template to all installed global agents (with backup).
    if (options?.applyToInstalled !== false) {
      const manifest = this.loadManifest();
      await this.applyWorkspaceToDisk("global", manifest, { forceOverwriteDifferentDisk: true });
    }

    return await this.sync();
  }

  private async reconcileFirstConnectGlobal(): Promise<void> {
    const manifest = this.loadManifest();
    const remoteBase = this.readRepoFile("global/base.md") ?? "";
    const defaultOverride = this.readRepoFile("global/overrides/_default.md");
    const existingSnapshots = this.state.lastRendered["global"] ?? {};

    if (Object.keys(existingSnapshots).length > 0) {
      return;
    }

    const differingDiskFiles: Record<string, string> = {};
    let allEmptyOrEqual = true;

    for (const agent of this.registry) {
      if (!isAgentInstalled(agent, this.paths.homeDir)) continue;
      const targetPath = resolveGlobalInstructionPath(agent, this.paths.homeDir);
      if (!targetPath) continue;
      const disk = readTextIfExists(targetPath);
      if (disk === null || disk.trim().length === 0) continue;

      const overrideText = this.readRepoFile(`global/overrides/${agent.key}.md`);
      const rendered = renderTemplate(remoteBase, overrideText, defaultOverride, agent.key);
      if (normalizeNewlines(disk) !== normalizeNewlines(rendered.content)) {
        allEmptyOrEqual = false;
        differingDiskFiles[agent.key] = normalizeNewlines(disk);
      }
    }

    if (allEmptyOrEqual) {
      await this.applyWorkspaceToDisk("global", manifest);
      return;
    }

    // Local machine has pre-existing files different from remote: never silently overwrite them.
    const extractedLocal = extractTemplateFromFiles(differingDiskFiles);
    const merge = mergeThreeWay("", extractedLocal.baseContent, remoteBase);
    this.upsertConflict({
      id: `global:global/base.md`,
      workspaceId: "global",
      repoPath: "global/base.md",
      source: "local-vs-remote",
      baseContent: "",
      localContent: extractedLocal.baseContent,
      remoteContent: remoteBase,
      hunks:
        merge.hunks.length > 0
          ? merge.hunks
          : [
              {
                id: "conflict-1",
                baseLines: [],
                localLines: extractedLocal.baseContent.split("\n"),
                remoteLines: remoteBase.split("\n"),
                startLine: 0,
              },
            ],
      detectedAt: new Date().toISOString(),
    });
    this.saveState();
    this.log(
      "warn",
      "Existing local global instructions differ from remote archive. Review the conflict before applying.",
    );
  }

  private captureRenderedBaselineForExistingDisk(workspaceId: string, manifest: SyncManifest): void {
    const renderedTargets = this.renderWorkspaceTargets(workspaceId, manifest);
    const bucket: Record<string, TargetSnapshot> = this.state.lastRendered[workspaceId] ?? {};
    const now = new Date().toISOString();

    for (const [key, rendered] of Object.entries(renderedTargets)) {
      const targetPath = this.resolveTargetDiskPath(workspaceId, key, manifest);
      if (!targetPath) {
        bucket[key] = {
          key,
          digest: rendered.digest,
          content: rendered.content,
          segments: rendered.segments,
          updatedAt: now,
        };
        continue;
      }
      const disk = readTextIfExists(targetPath);
      if (disk !== null && normalizeNewlines(disk) === normalizeNewlines(rendered.content)) {
        bucket[key] = {
          key,
          digest: rendered.digest,
          content: rendered.content,
          segments: rendered.segments,
          updatedAt: now,
        };
      }
    }
    this.state.lastRendered[workspaceId] = bucket;
  }

  // MARK: Rendering & Disk Application

  private getWorkspaceSourcePaths(workspaceId: string): {
    basePath: string;
    overridesDir: string;
    defaultOverridePath: string;
    renderedDir: string;
  } {
    if (workspaceId === "global") {
      return {
        basePath: "global/base.md",
        overridesDir: "global/overrides",
        defaultOverridePath: "global/overrides/_default.md",
        renderedDir: "rendered/global",
      };
    }
    const slug = workspaceId.replace(/^project:/, "");
    return {
      basePath: `projects/${slug}/base.md`,
      overridesDir: `projects/${slug}/overrides`,
      defaultOverridePath: `projects/${slug}/overrides/_default.md`,
      renderedDir: `rendered/projects/${slug}`,
    };
  }

  private getWorkspaceKeys(workspaceId: string, manifest: SyncManifest): string[] {
    if (workspaceId === "global") {
      const keys = new Set<string>(manifest.globalAgents);
      for (const agent of this.registry) {
        keys.add(agent.key);
      }
      return Array.from(keys);
    }
    const slug = workspaceId.replace(/^project:/, "");
    const project = manifest.projects.find((p) => p.slug === slug);
    return (project?.targets ?? DEFAULT_PROJECT_TARGETS).map((t) => t.key);
  }

  private renderWorkspaceTargets(
    workspaceId: string,
    manifest: SyncManifest,
  ): Record<string, RenderedTarget> {
    const src = this.getWorkspaceSourcePaths(workspaceId);
    const baseContent = this.readRepoFile(src.basePath) ?? "";
    const defaultOverride = this.readRepoFile(src.defaultOverridePath);
    const keys = this.getWorkspaceKeys(workspaceId, manifest);
    const out: Record<string, RenderedTarget> = {};

    for (const key of keys) {
      const overrideText = this.readRepoFile(`${src.overridesDir}/${key}.md`);
      out[key] = renderTemplate(baseContent, overrideText, defaultOverride, key);
    }
    return out;
  }

  private resolveTargetDiskPath(
    workspaceId: string,
    key: string,
    manifest: SyncManifest,
  ): string | null {
    if (workspaceId === "global") {
      const def = this.registry.find((a) => a.key === key);
      if (!def) return null;
      return resolveGlobalInstructionPath(def, this.paths.homeDir);
    }
    const slug = workspaceId.replace(/^project:/, "");
    const localRoot = this.config.projectBindings[slug];
    if (!localRoot) return null;
    const project = manifest.projects.find((p) => p.slug === slug);
    const target = (project?.targets ?? DEFAULT_PROJECT_TARGETS).find((t) => t.key === key);
    if (!target) return null;
    return path.join(localRoot, target.filename);
  }

  private hasActiveConflictForWorkspace(workspaceId: string): boolean {
    return this.state.conflicts.some((c) => c.workspaceId === workspaceId);
  }

  private hasActiveConflictForPath(repoPath: string): boolean {
    return this.state.conflicts.some((c) => c.repoPath === repoPath);
  }

  private upsertConflict(conflict: ConflictRecord): void {
    const idx = this.state.conflicts.findIndex(
      (c) => c.repoPath === conflict.repoPath && c.workspaceId === conflict.workspaceId,
    );
    if (idx >= 0) {
      this.state.conflicts[idx] = conflict;
    } else {
      this.state.conflicts.push(conflict);
    }
  }

  /**
   * Rebuilds `rendered/` plain-Markdown exports inside the sync repository and removes stale exports.
   */
  private rebuildRenderedExports(manifest: SyncManifest): void {
    const renderedRoot = path.join(this.paths.repoDir, "rendered");
    const desiredFiles = new Map<string, string>();

    const globalRendered = this.renderWorkspaceTargets("global", manifest);
    for (const [key, rendered] of Object.entries(globalRendered)) {
      const filename = renderedFileNameForAgent(key, this.registry);
      desiredFiles.set(`rendered/global/${key}/${filename}`, rendered.content);
    }

    for (const project of manifest.projects) {
      const wsId = `project:${project.slug}`;
      const projectRendered = this.renderWorkspaceTargets(wsId, manifest);
      for (const target of project.targets) {
        const rendered = projectRendered[target.key];
        if (!rendered) continue;
        desiredFiles.set(
          `rendered/projects/${project.slug}/${target.key}/${target.filename}`,
          rendered.content,
        );
      }
    }

    // Write all desired rendered files.
    for (const [relPath, content] of desiredFiles.entries()) {
      const existing = this.readRepoFile(relPath);
      if (existing !== content) {
        this.writeRepoFile(relPath, content);
      }
    }

    // Remove any stale files under rendered/ so ghost files never linger in Git.
    if (fs.existsSync(renderedRoot)) {
      const prune = (dir: string): void => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            prune(full);
            if (fs.readdirSync(full).length === 0) {
              fs.rmdirSync(full);
            }
          } else {
            const rel = path.relative(this.paths.repoDir, full).split(path.sep).join("/");
            if (!desiredFiles.has(rel)) {
              fs.unlinkSync(full);
            }
          }
        }
      };
      prune(renderedRoot);
    }
  }

  /**
   * Writes rendered targets for a workspace to disk (backing up before overwriting and preserving symlinks).
   * Skips files that have un-ingested external changes unless `forceOverwriteDifferentDisk` is true.
   */
  private async applyWorkspaceToDisk(
    workspaceId: string,
    manifest: SyncManifest,
    options?: { forceOverwriteDifferentDisk?: boolean; onlyKeys?: string[] },
  ): Promise<string[]> {
    if (this.hasActiveConflictForWorkspace(workspaceId) && !options?.forceOverwriteDifferentDisk) {
      return [];
    }

    const renderedTargets = this.renderWorkspaceTargets(workspaceId, manifest);
    const prevBucket = this.state.lastRendered[workspaceId] ?? {};
    const nextBucket: Record<string, TargetSnapshot> = { ...prevBucket };
    const updated: string[] = [];
    const now = new Date().toISOString();

    await this.withSuppressedWritesFn(async () => {
      for (const [key, rendered] of Object.entries(renderedTargets)) {
        if (options?.onlyKeys && !options.onlyKeys.includes(key)) continue;

        if (workspaceId === "global") {
          const def = this.registry.find((a) => a.key === key);
          if (!def) continue;
          if (!isAgentInstalled(def, this.paths.homeDir)) continue;

          const targetPath = resolveGlobalInstructionPath(def, this.paths.homeDir);
          if (!targetPath) {
            // Copy-only target (Cursor, Warp): record latest snapshot only.
            nextBucket[key] = {
              key,
              digest: rendered.digest,
              content: rendered.content,
              segments: rendered.segments,
              updatedAt: now,
            };
            continue;
          }

          const currentDisk = readTextIfExists(targetPath);
          const normDisk = currentDisk !== null ? normalizeNewlines(currentDisk) : null;
          const prev = prevBucket[key];

          if (normDisk === normalizeNewlines(rendered.content)) {
            nextBucket[key] = {
              key,
              digest: rendered.digest,
              content: rendered.content,
              segments: rendered.segments,
              updatedAt: now,
            };
            // Ensure companion symlinks (e.g. ~/.gemini/GEMINI.md -> ~/.gemini/config/AGENTS.md)
            for (const linkPath of resolveGlobalSymlinkPaths(def, this.paths.homeDir)) {
              ensureSafeSymlink(linkPath, targetPath);
            }
            continue;
          }

          // Never silently overwrite a modified disk file unless it matched our previous snapshot or forced.
          if (
            normDisk !== null &&
            normDisk.trim().length > 0 &&
            prev &&
            normDisk !== normalizeNewlines(prev.content) &&
            !options?.forceOverwriteDifferentDisk
          ) {
            continue;
          }

          if (currentDisk !== null) {
            const backupSubdir = path.join(this.paths.backupsDir, "global", key);
            backupFile(targetPath, backupSubdir, this.config.retainedBackups);
          }

          atomicWriteFile(targetPath, rendered.content, { preserveSymlink: true });
          for (const linkPath of resolveGlobalSymlinkPaths(def, this.paths.homeDir)) {
            ensureSafeSymlink(linkPath, targetPath);
          }

          nextBucket[key] = {
            key,
            digest: rendered.digest,
            content: rendered.content,
            segments: rendered.segments,
            updatedAt: now,
          };
          updated.push(`${workspaceId}:${key}`);
        } else {
          // Project workspace
          const slug = workspaceId.replace(/^project:/, "");
          const localRoot = this.config.projectBindings[slug];
          if (!localRoot || !fs.existsSync(localRoot)) continue;

          const targetPath = this.resolveTargetDiskPath(workspaceId, key, manifest);
          if (!targetPath) continue;

          const currentDisk = readTextIfExists(targetPath);
          const normDisk = currentDisk !== null ? normalizeNewlines(currentDisk) : null;
          const prev = prevBucket[key];

          if (normDisk === normalizeNewlines(rendered.content)) {
            nextBucket[key] = {
              key,
              digest: rendered.digest,
              content: rendered.content,
              segments: rendered.segments,
              updatedAt: now,
            };
            continue;
          }

          if (
            normDisk !== null &&
            normDisk.trim().length > 0 &&
            prev &&
            normDisk !== normalizeNewlines(prev.content) &&
            !options?.forceOverwriteDifferentDisk
          ) {
            continue;
          }

          if (currentDisk !== null) {
            const backupSubdir = path.join(this.paths.backupsDir, "projects", slug, key);
            backupFile(targetPath, backupSubdir, this.config.retainedBackups);
          }

          atomicWriteFile(targetPath, rendered.content, { preserveSymlink: true });
          nextBucket[key] = {
            key,
            digest: rendered.digest,
            content: rendered.content,
            segments: rendered.segments,
            updatedAt: now,
          };
          updated.push(`${workspaceId}:${key}`);
        }
      }
    });

    this.state.lastRendered[workspaceId] = nextBucket;
    return updated;
  }

  // MARK: External Disk Edit Auto-Ingestion

  /**
   * Detects external edits made directly to managed files on disk and reverse-projects them
   * into `base.md` and/or `overrides/<key>.md`. Clean changes propagate to sibling targets;
   * contradictory edits on the same shared line create an isolated per-hunk conflict.
   */
  public async ingestExternalEdits(): Promise<{ ingested: string[]; updated: string[] }> {
    const ingested: string[] = [];
    const updated: string[] = [];

    if (!this.config.autoIngestExternalEdits) {
      return { ingested, updated };
    }
    if (this.readRepoFile("manifest.json") === null) {
      return { ingested, updated };
    }

    const manifest = this.loadManifest();
    const workspaceIds = [
      "global",
      ...manifest.projects
        .filter((p) => Boolean(this.config.projectBindings[p.slug]))
        .map((p) => `project:${p.slug}`),
    ];

    for (const workspaceId of workspaceIds) {
      const src = this.getWorkspaceSourcePaths(workspaceId);
      const currentBase = this.readRepoFile(src.basePath);
      if (currentBase === null) continue;
      if (this.hasActiveConflictForPath(src.basePath)) continue;

      const defaultOverride = this.readRepoFile(src.defaultOverridePath);
      const prevBucket = this.state.lastRendered[workspaceId] ?? {};
      const keys = this.getWorkspaceKeys(workspaceId, manifest);

      const baseCandidates: Array<{ key: string; nextBase: string }> = [];
      const overrideUpdates: Array<{ key: string; nextOverrideText: string | null }> = [];
      const touchedKeys: string[] = [];

      for (const key of keys) {
        const targetPath = this.resolveTargetDiskPath(workspaceId, key, manifest);
        if (!targetPath) continue;
        if (workspaceId === "global") {
          const def = this.registry.find((a) => a.key === key);
          if (!def || !isAgentInstalled(def, this.paths.homeDir)) continue;
        }

        const diskRaw = readTextIfExists(targetPath);
        if (diskRaw === null) continue;
        const diskNorm = normalizeNewlines(diskRaw);
        const prevSnap = prevBucket[key];
        if (!prevSnap) continue;

        if (diskNorm === normalizeNewlines(prevSnap.content)) continue;

        const overridePath = `${src.overridesDir}/${key}.md`;
        if (this.hasActiveConflictForPath(overridePath)) continue;

        const overrideText = this.readRepoFile(overridePath);
        const previousRendered: RenderedTarget = {
          key,
          content: prevSnap.content,
          digest: prevSnap.digest,
          segments: prevSnap.segments,
        };

        const decompiled = decompileExternalEdit({
          baseContent: currentBase,
          overrideText,
          defaultOverrideText: defaultOverride,
          previous: previousRendered,
          editedContent: diskNorm,
        });

        if (decompiled.baseChanged) {
          baseCandidates.push({ key, nextBase: decompiled.nextBase });
        }
        if (decompiled.overrideChanged) {
          overrideUpdates.push({ key, nextOverrideText: decompiled.nextOverrideText });
        }
        if (decompiled.baseChanged || decompiled.overrideChanged) {
          touchedKeys.push(key);
        }
      }

      if (touchedKeys.length === 0) continue;

      // Apply per-agent override updates immediately (they live in distinct files).
      for (const upd of overrideUpdates) {
        const overridePath = `${src.overridesDir}/${upd.key}.md`;
        if (upd.nextOverrideText === null || upd.nextOverrideText.trim().length === 0) {
          this.deleteRepoFile(overridePath);
        } else {
          this.writeRepoFile(overridePath, upd.nextOverrideText);
        }
      }

      // Reconcile shared base edits across 1 or more modified targets.
      let baseConflict = false;
      if (baseCandidates.length === 1 && baseCandidates[0]) {
        this.writeRepoFile(src.basePath, baseCandidates[0].nextBase);
      } else if (baseCandidates.length > 1 && baseCandidates[0]) {
        let mergedBase = baseCandidates[0].nextBase;
        for (let i = 1; i < baseCandidates.length; i += 1) {
          const candidate = baseCandidates[i]!;
          const result = mergeThreeWay(currentBase, mergedBase, candidate.nextBase);
          if (result.hasConflict) {
            baseConflict = true;
            this.upsertConflict({
              id: `${workspaceId}:${src.basePath}`,
              workspaceId,
              repoPath: src.basePath,
              source: "external-disk-divergence",
              baseContent: currentBase,
              localContent: mergedBase,
              remoteContent: candidate.nextBase,
              hunks: result.hunks,
              detectedAt: new Date().toISOString(),
            });
            this.log(
              "warn",
              `Conflicting external disk edits on ${src.basePath} (${baseCandidates[0].key} vs ${candidate.key}).`,
            );
            break;
          }
          mergedBase = result.merged;
        }
        if (!baseConflict) {
          this.writeRepoFile(src.basePath, mergedBase);
        }
      }

      if (!baseConflict) {
        for (const key of touchedKeys) {
          ingested.push(`${workspaceId}:${key}`);
        }
        // Refresh snapshots for the targets we just ingested, then propagate to siblings!
        const reRendered = this.renderWorkspaceTargets(workspaceId, manifest);
        const now = new Date().toISOString();
        const bucket = this.state.lastRendered[workspaceId] ?? {};
        for (const key of touchedKeys) {
          const r = reRendered[key];
          const targetPath = this.resolveTargetDiskPath(workspaceId, key, manifest);
          const diskNow = targetPath ? readTextIfExists(targetPath) : null;
          if (r && diskNow !== null && normalizeNewlines(diskNow) === normalizeNewlines(r.content)) {
            bucket[key] = {
              key,
              digest: r.digest,
              content: r.content,
              segments: r.segments,
              updatedAt: now,
            };
          }
        }
        this.state.lastRendered[workspaceId] = bucket;

        const propagated = await this.applyWorkspaceToDisk(workspaceId, manifest);
        updated.push(...propagated);
        this.log(
          "info",
          `Auto-ingested external edit from ${touchedKeys.join(", ")} in ${workspaceId}.`,
        );
      }
    }

    if (ingested.length > 0 || updated.length > 0) {
      this.rebuildRenderedExports(manifest);
      this.saveState();
    }

    return { ingested, updated };
  }

  // MARK: Cross-Machine Skill Sync

  private collectLocalSkillCopies(skillName: string): Array<{
    realPath: string;
    locationIds: string[];
    digest: string;
    fileDigests: Record<string, string>;
  }> {
    const locations = getSkillLocations(this.registry, this.paths.homeDir);
    const byRealPath = new Map<string, string[]>();

    for (const loc of locations) {
      if (loc.id !== SHARED_SKILL_LOCATION_ID && !loc.available) continue;
      const dirs = [loc.directory, ...(loc.companionDirectories ?? [])];
      for (const dir of dirs) {
        const candidate = path.join(dir, skillName);
        let realPath: string;
        try {
          realPath = fs.realpathSync(candidate);
          if (!fs.statSync(realPath).isDirectory()) continue;
          const docStat = fs.statSync(path.join(realPath, "SKILL.md"));
          if (!docStat.isFile()) continue;
        } catch {
          continue;
        }
        const ids = byRealPath.get(realPath) ?? [];
        if (!ids.includes(loc.id)) {
          ids.push(loc.id);
        }
        byRealPath.set(realPath, ids);
      }
    }

    const copies: Array<{
      realPath: string;
      locationIds: string[];
      digest: string;
      fileDigests: Record<string, string>;
    }> = [];
    for (const [realPath, locationIds] of byRealPath.entries()) {
      const { digest, fileDigests } = hashSkillDirectory(realPath);
      copies.push({ realPath, locationIds, digest, fileDigests });
    }
    return copies;
  }

  private raiseSkillTreeConflicts(args: {
    skillName: string;
    source: ConflictRecord["source"];
    baseDir: string | null;
    localDir: string;
    remoteDir: string;
  }): boolean {
    const wsId = `skill:${args.skillName}`;
    const baseFiles = args.baseDir ? readSkillTreeFiles(args.baseDir) : new Map();
    const localFiles = readSkillTreeFiles(args.localDir);
    const remoteFiles = readSkillTreeFiles(args.remoteDir);

    const allRelPaths = Array.from(
      new Set([...baseFiles.keys(), ...localFiles.keys(), ...remoteFiles.keys()]),
    ).sort();

    let createdConflict = false;
    const now = new Date().toISOString();

    for (const relPath of allRelPaths) {
      const repoPath = `skills/${args.skillName}/${relPath}`;
      const baseEntry = baseFiles.get(relPath);
      const localEntry = localFiles.get(relPath);
      const remoteEntry = remoteFiles.get(relPath);

      const baseBuf: Buffer | null = baseEntry?.data ?? null;
      const localBuf: Buffer | null = localEntry?.data ?? null;
      const remoteBuf: Buffer | null = remoteEntry?.data ?? null;

      if (buffersEqual(localBuf, remoteBuf)) {
        continue;
      }

      const anyBinary =
        (baseBuf !== null && isBinaryBuffer(baseBuf)) ||
        (localBuf !== null && isBinaryBuffer(localBuf)) ||
        (remoteBuf !== null && isBinaryBuffer(remoteBuf));

      const fileMode = localEntry?.mode ?? remoteEntry?.mode ?? baseEntry?.mode ?? 0o644;

      if (anyBinary) {
        this.upsertConflict({
          id: `${wsId}:${repoPath}`,
          workspaceId: wsId,
          repoPath,
          source: args.source,
          binary: true,
          fileMode,
          baseContent: baseBuf ? baseBuf.toString("base64") : "",
          localContent: localBuf ? localBuf.toString("base64") : "",
          remoteContent: remoteBuf ? remoteBuf.toString("base64") : "",
          hunks: [
            {
              id: "conflict-1",
              baseLines: [baseBuf ? `(binary ${baseBuf.length} bytes)` : "(absent)"],
              localLines: [localBuf ? `(binary ${localBuf.length} bytes)` : "(absent)"],
              remoteLines: [remoteBuf ? `(binary ${remoteBuf.length} bytes)` : "(absent)"],
              startLine: 0,
            },
          ],
          detectedAt: now,
        });
        createdConflict = true;
        continue;
      }

      const baseText = baseBuf ? normalizeNewlines(baseBuf.toString("utf8")) : "";
      const localText = localBuf ? normalizeNewlines(localBuf.toString("utf8")) : "";
      const remoteText = remoteBuf ? normalizeNewlines(remoteBuf.toString("utf8")) : "";
      const merge = mergeThreeWay(baseText, localText, remoteText);

      if (args.baseDir !== null && !merge.hasConflict && localBuf !== null && remoteBuf !== null) {
        this.writeRepoBuffer(repoPath, Buffer.from(merge.merged, "utf8"), fileMode);
        continue;
      }

      this.upsertConflict({
        id: `${wsId}:${repoPath}`,
        workspaceId: wsId,
        repoPath,
        source: args.source,
        fileMode,
        baseContent: baseText,
        localContent: localText,
        remoteContent: remoteText,
        hunks:
          merge.hunks.length > 0
            ? merge.hunks
            : [
                {
                  id: "conflict-1",
                  baseLines: baseText ? baseText.split("\n") : [],
                  localLines: localText ? localText.split("\n") : [],
                  remoteLines: remoteText ? remoteText.split("\n") : [],
                  startLine: 0,
                },
              ],
        detectedAt: now,
      });
      createdConflict = true;
    }

    return createdConflict;
  }

  /**
   * Detects external disk edits to cloud-synced skills, mirrors clean edits back into
   * `repo/skills/<name>/`, and propagates them to any sibling copies on this machine.
   */
  public async ingestExternalSkillEdits(): Promise<{ ingested: string[]; updated: string[] }> {
    const ingested: string[] = [];
    const updated: string[] = [];

    if (!this.config.autoIngestExternalEdits) {
      return { ingested, updated };
    }

    const syncedNames = this.listRepoSyncedSkills();
    if (syncedNames.length === 0) {
      return { ingested, updated };
    }

    for (const skillName of syncedNames) {
      const wsId = `skill:${skillName}`;
      if (this.hasActiveConflictForWorkspace(wsId)) continue;

      const prevSnap = this.state.lastSyncedSkills[skillName];
      if (!prevSnap) {
        // Not baselined on this machine yet; applySyncedSkillsToDisk will reconcile safely.
        continue;
      }

      const repoDir = this.repoSkillDir(skillName);
      const repoHash = hashSkillDirectory(repoDir);
      if (repoHash.digest !== prevSnap.digest) {
        // Repo already has un-applied changes; let remote/apply handle it first.
        continue;
      }

      const copies = this.collectLocalSkillCopies(skillName);
      const modified = copies.filter((copy) => copy.digest !== prevSnap.digest);
      if (modified.length === 0) continue;

      // Deduplicate modified copies by digest in case two separate folders received the exact same edit.
      const distinctModifiedDigests = new Set(modified.map((m) => m.digest));

      if (distinctModifiedDigests.size === 1) {
        const winner = modified[0]!;
        mirrorSkillDirectory(winner.realPath, repoDir, {
          maxFileBytes: MAX_SYNCED_SKILL_FILE_BYTES,
        });
        const newHash = hashSkillDirectory(repoDir);
        const now = new Date().toISOString();
        this.state.lastSyncedSkills[skillName] = {
          name: skillName,
          digest: newHash.digest,
          fileDigests: newHash.fileDigests,
          updatedAt: now,
        };
        ingested.push(wsId);

        const propagated = await this.applySyncedSkillsToDisk({
          onlySkillNames: [skillName],
          forceOverwriteDifferentDisk: true,
        });
        updated.push(...propagated);
        this.log("info", `Auto-ingested local edits to synced skill '${skillName}'.`);
      } else {
        // Multiple distinct real copies on disk diverged independently: attempt 3-way merge against repo base.
        const first = modified[0]!;
        const second = modified[1]!;
        const hasConflict = this.raiseSkillTreeConflicts({
          skillName,
          source: "external-disk-divergence",
          baseDir: repoDir,
          localDir: first.realPath,
          remoteDir: second.realPath,
        });
        if (hasConflict) {
          this.log(
            "warn",
            `Conflicting external disk edits in skill '${skillName}' (${first.locationIds.join(",")} vs ${second.locationIds.join(",")}).`,
          );
        } else {
          const newHash = hashSkillDirectory(repoDir);
          this.state.lastSyncedSkills[skillName] = {
            name: skillName,
            digest: newHash.digest,
            fileDigests: newHash.fileDigests,
            updatedAt: new Date().toISOString(),
          };
          ingested.push(wsId);
          const propagated = await this.applySyncedSkillsToDisk({
            onlySkillNames: [skillName],
            forceOverwriteDifferentDisk: true,
          });
          updated.push(...propagated);
          this.log("info", `Auto-merged concurrent local edits in synced skill '${skillName}'.`);
        }
      }
    }

    if (ingested.length > 0 || updated.length > 0) {
      this.saveState();
    }

    return { ingested, updated };
  }

  /**
   * Installs and updates cloud-synced skills into `~/.agents/skills/<name>` and links them into
   * all installed agents (including Antigravity `~/.gemini/config/skills` and companion dirs).
   * Never silently overwrites differing pre-existing local skills without creating a conflict.
   */
  public async applySyncedSkillsToDisk(options?: {
    onlySkillNames?: string[];
    forceOverwriteDifferentDisk?: boolean;
  }): Promise<string[]> {
    const repoSkillNames = this.listRepoSyncedSkills();
    const repoSkillSet = new Set(repoSkillNames);
    const updated: string[] = [];

    // Handle skills that were removed from cloud sync on another machine without deleting local copies.
    if (!options?.onlySkillNames) {
      for (const prevName of Object.keys(this.state.lastSyncedSkills)) {
        if (!repoSkillSet.has(prevName)) {
          delete this.state.lastSyncedSkills[prevName];
          const wsId = `skill:${prevName}`;
          this.state.conflicts = this.state.conflicts.filter((c) => c.workspaceId !== wsId);
          this.log(
            "info",
            `Skill '${prevName}' was removed from cloud sync; local files preserved.`,
          );
        }
      }
    }

    const targets = options?.onlySkillNames
      ? repoSkillNames.filter((name) => options.onlySkillNames!.includes(name))
      : repoSkillNames;

    if (targets.length === 0) {
      return updated;
    }

    const now = new Date().toISOString();

    await this.withSuppressedWritesFn(async () => {
      for (const skillName of targets) {
        const wsId = `skill:${skillName}`;
        if (this.hasActiveConflictForWorkspace(wsId) && !options?.forceOverwriteDifferentDisk) {
          continue;
        }

        const repoDir = this.repoSkillDir(skillName);
        const repoHash = hashSkillDirectory(repoDir);
        const prevSnap = this.state.lastSyncedSkills[skillName];
        const sharedSkillDir = path.join(this.paths.homeDir, ".agents", "skills", skillName);
        let skillChangedOnDisk = false;
        let raisedConflict = false;

        // Step 1: Reconcile canonical ~/.agents/skills/<name> directory.
        let sharedRealPath: string | null = null;
        try {
          const resolved = fs.realpathSync(sharedSkillDir);
          if (fs.statSync(resolved).isDirectory()) {
            sharedRealPath = resolved;
          }
        } catch {
          sharedRealPath = null;
        }

        if (sharedRealPath === null) {
          // Before installing fresh into shared, check if an installed agent already has a differing local copy.
          if (!prevSnap && !options?.forceOverwriteDifferentDisk) {
            const existingCopies = this.collectLocalSkillCopies(skillName);
            const differing = existingCopies.find((c) => c.digest !== repoHash.digest);
            if (differing) {
              this.raiseSkillTreeConflicts({
                skillName,
                source: "local-vs-remote",
                baseDir: null,
                localDir: differing.realPath,
                remoteDir: repoDir,
              });
              this.log(
                "warn",
                `Existing local skill '${skillName}' differs from cloud copy. Review the conflict before applying.`,
              );
              continue;
            }
          }

          // Remove any dangling symlink at sharedSkillDir before creating the canonical folder.
          try {
            if (fs.lstatSync(sharedSkillDir).isSymbolicLink()) {
              fs.unlinkSync(sharedSkillDir);
            }
          } catch {
            // Absent.
          }

          mirrorSkillDirectory(repoDir, sharedSkillDir);
          sharedRealPath = fs.realpathSync(sharedSkillDir);
          skillChangedOnDisk = true;
        } else {
          const sharedHash = hashSkillDirectory(sharedRealPath);
          if (sharedHash.digest !== repoHash.digest) {
            const safeToOverwrite =
              Boolean(options?.forceOverwriteDifferentDisk) ||
              (prevSnap !== undefined && sharedHash.digest === prevSnap.digest);

            if (!safeToOverwrite) {
              if (!prevSnap) {
                this.raiseSkillTreeConflicts({
                  skillName,
                  source: "local-vs-remote",
                  baseDir: null,
                  localDir: sharedRealPath,
                  remoteDir: repoDir,
                });
                this.log(
                  "warn",
                  `Existing local skill '${skillName}' differs from cloud copy. Review the conflict before applying.`,
                );
              }
              continue;
            }

            const backupSubdir = path.join(this.paths.skillBackupsDir, skillName, "shared");
            backupSkillDirectory(sharedRealPath, backupSubdir, this.config.retainedBackups);
            mirrorSkillDirectory(repoDir, sharedRealPath);
            skillChangedOnDisk = true;
          }
        }

        // Step 2: Ensure every installed agent links to (or mirrors) the synced skill.
        for (const agent of this.registry) {
          if (!isAgentInstalled(agent, this.paths.homeDir)) continue;
          const primaryDir = resolveSkillsDirectory(agent, this.paths.homeDir);
          if (!primaryDir) continue;

          const allAgentDirs = [
            primaryDir,
            ...resolveCompanionSkillsDirectories(agent, this.paths.homeDir),
          ];

          for (const dir of allAgentDirs) {
            const entryPath = path.join(dir, skillName);
            const linkOutcome = ensureSkillSymlink(entryPath, sharedSkillDir);
            if (linkOutcome === "created") {
              skillChangedOnDisk = true;
              continue;
            }
            if (linkOutcome === "already-linked") {
              continue;
            }

            // Existing real directory or active symlink pointing elsewhere.
            let entryReal: string;
            try {
              entryReal = fs.realpathSync(entryPath);
              if (!fs.statSync(entryReal).isDirectory()) continue;
            } catch {
              continue;
            }
            if (entryReal === sharedRealPath) continue;

            const entryHash = hashSkillDirectory(entryReal);
            if (entryHash.digest === repoHash.digest) continue;

            const safeToOverwrite =
              Boolean(options?.forceOverwriteDifferentDisk) ||
              (prevSnap !== undefined && entryHash.digest === prevSnap.digest);

            if (!safeToOverwrite) {
              if (!prevSnap) {
                this.raiseSkillTreeConflicts({
                  skillName,
                  source: "local-vs-remote",
                  baseDir: null,
                  localDir: entryReal,
                  remoteDir: repoDir,
                });
                this.log(
                  "warn",
                  `Existing ${agent.title} copy of skill '${skillName}' differs from cloud copy. Review the conflict before applying.`,
                );
                raisedConflict = true;
              }
              continue;
            }

            const backupSubdir = path.join(this.paths.skillBackupsDir, skillName, agent.key);
            backupSkillDirectory(entryReal, backupSubdir, this.config.retainedBackups);
            mirrorSkillDirectory(repoDir, entryReal);
            skillChangedOnDisk = true;
          }
        }

        if (!raisedConflict) {
          this.state.lastSyncedSkills[skillName] = {
            name: skillName,
            digest: repoHash.digest,
            fileDigests: repoHash.fileDigests,
            updatedAt: now,
          };
        }

        if (skillChangedOnDisk) {
          updated.push(wsId);
        }
      }
    });

    return updated;
  }

  /**
   * Enables cross-machine Git sync for a local skill, mirrors it into `repo/skills/<name>/`,
   * ensures canonical `~/.agents/skills/<name>` exists, and links it across all installed agents.
   */
  public async enableSkillCloudSync(args: {
    skillName: string;
    sourceLocationId?: string;
  }): Promise<{ skillName: string; sourceLocationId: string; updatedTargets: string[] }> {
    validateSkillName(args.skillName);
    this.ensureLocalStorageReady();
    this.reloadRegistry();

    if (this.readRepoFile("manifest.json") === null) {
      this.initializeLocalFromDisk();
    }

    const overview = this.getSkillsOverview();
    const record = overview.skills.find((s) => s.name === args.skillName);
    if (!record || Object.keys(record.installations).length === 0) {
      throw new Error(`Local skill "${args.skillName}" not found.`);
    }

    let chosenSourceId = args.sourceLocationId;
    if (!chosenSourceId) {
      if (record.installations[SHARED_SKILL_LOCATION_ID]) {
        chosenSourceId = SHARED_SKILL_LOCATION_ID;
      } else if (record.variantCount === 1) {
        chosenSourceId = Object.keys(record.installations)[0];
      } else {
        throw new Error(
          `Skill "${args.skillName}" has ${record.variantCount} differing local copies (${Object.keys(record.installations).join(", ")}). Specify --from <location> to choose which copy to sync.`,
        );
      }
    }

    const sourceInstall = chosenSourceId ? record.installations[chosenSourceId] : undefined;
    if (!sourceInstall || !chosenSourceId) {
      throw new Error(
        `Skill "${args.skillName}" is not installed in location "${args.sourceLocationId ?? ""}".`,
      );
    }

    const destRepoDir = this.repoSkillDir(args.skillName);
    mirrorSkillDirectory(sourceInstall.resolvedPath, destRepoDir, {
      maxFileBytes: MAX_SYNCED_SKILL_FILE_BYTES,
    });

    const updatedTargets = await this.applySyncedSkillsToDisk({
      onlySkillNames: [args.skillName],
      forceOverwriteDifferentDisk: true,
    });

    this.saveState();
    this.log(
      "info",
      `Enabled cross-machine sync for skill '${args.skillName}' from ${chosenSourceId}.`,
    );
    this.emitStatus();

    return { skillName: args.skillName, sourceLocationId: chosenSourceId, updatedTargets };
  }

  /**
   * Disables cross-machine Git sync for a skill (removes `repo/skills/<name>/` while keeping
   * all local disk copies and symlinks untouched).
   */
  public disableSkillCloudSync(skillName: string): void {
    validateSkillName(skillName);
    const repoDir = this.repoSkillDir(skillName);
    if (fs.existsSync(repoDir)) {
      fs.rmSync(repoDir, { recursive: true, force: true });
      const skillsRoot = path.join(this.paths.repoDir, "skills");
      try {
        if (fs.existsSync(skillsRoot) && fs.readdirSync(skillsRoot).length === 0) {
          fs.rmdirSync(skillsRoot);
        }
      } catch {
        // Ignore cleanup failure.
      }
    }

    delete this.state.lastSyncedSkills[skillName];
    const wsId = `skill:${skillName}`;
    this.state.conflicts = this.state.conflicts.filter((c) => c.workspaceId !== wsId);

    this.saveState();
    this.log(
      "info",
      `Disabled cross-machine sync for skill '${skillName}' (local files preserved).`,
    );
    this.emitStatus();
  }

  private async commitRepoChanges(): Promise<boolean> {
    const statusRes = await runGit(this.paths.repoDir, ["status", "--porcelain", "-uall"]);
    const lines = statusRes.stdout
      .split("\n")
      .map((l) => l.trimEnd())
      .filter((l) => l.length > 0);
    if (lines.length === 0) return false;

    let touchesSkills = false;
    let touchesInstructions = false;
    for (const line of lines) {
      const filePath = line.slice(3).replace(/^"/, "").replace(/"$/, "");
      if (filePath.startsWith("skills/")) {
        touchesSkills = true;
      } else {
        touchesInstructions = true;
      }
    }

    const message =
      touchesSkills && touchesInstructions
        ? "Sync instruction files and skills"
        : touchesSkills
          ? "Sync skills"
          : "Sync instruction files";

    return await stageAllAndCommit(this.paths.repoDir, message);
  }

  // MARK: Full Bidirectional Git Sync

  public async sync(): Promise<SyncResult> {
    if (this.syncing) {
      return {
        changed: false,
        ingestedTargets: [],
        updatedTargets: [],
        pushed: false,
        pulled: false,
        conflicts: this.state.conflicts,
        error: null,
        timestamp: new Date().toISOString(),
      };
    }

    this.syncing = true;
    this.emitStatus();

    const result: SyncResult = {
      changed: false,
      ingestedTargets: [],
      updatedTargets: [],
      pushed: false,
      pulled: false,
      conflicts: [],
      error: null,
      timestamp: new Date().toISOString(),
    };

    try {
      this.reloadRegistry();
      this.ensureLocalStorageReady();

      // If no repository is connected yet, still allow local-only ingest & propagation!
      if (!this.config.repository) {
        if (this.readRepoFile("manifest.json") === null) {
          this.initializeLocalFromDisk();
        }
        const localIngest = await this.ingestExternalEdits();
        const skillIngest = await this.ingestExternalSkillEdits();
        result.ingestedTargets = [...localIngest.ingested, ...skillIngest.ingested];
        result.updatedTargets = [...localIngest.updated, ...skillIngest.updated];
        result.changed =
          result.ingestedTargets.length > 0 || result.updatedTargets.length > 0;
        result.conflicts = this.state.conflicts;
        this.saveState();
        return result;
      }

      if (!this.hasLocalRepo()) {
        await ensureRepoCloned(this.paths.repoDir, this.config.repository, this.config.branch);
      }

      // Check for unmigrated v1 archive.
      if (
        this.readRepoFile("manifest.json") === null &&
        this.readRepoFile("agent-files.json") !== null
      ) {
        throw new Error(
          "Remote repository uses v1 format (agent-files.json). Run 'agent-files migrate-v1' to migrate cleanly.",
        );
      }

      if (this.readRepoFile("manifest.json") === null) {
        this.initializeLocalFromDisk();
      }

      // Step 1: Ingest unambiguous external disk edits (instructions + synced skills).
      const ingested = await this.ingestExternalEdits();
      result.ingestedTargets.push(...ingested.ingested);
      result.updatedTargets.push(...ingested.updated);

      const skillIngest = await this.ingestExternalSkillEdits();
      result.ingestedTargets.push(...skillIngest.ingested);
      result.updatedTargets.push(...skillIngest.updated);

      // Step 2: Rebuild rendered exports and commit any local source changes.
      const manifestBeforePush = this.loadManifest();
      this.rebuildRenderedExports(manifestBeforePush);
      const committedLocal = await this.commitRepoChanges();

      // Step 3: Fast remote HEAD check via git ls-remote.
      const branch = this.config.branch;
      const remoteSha = await getRemoteHeadSha(this.paths.repoDir, branch);
      const localSha = await getLocalHeadSha(this.paths.repoDir);

      if (remoteSha === null) {
        // Brand-new remote with no commits on this branch yet.
        if (localSha) {
          const pushed = await pushOrigin(this.paths.repoDir, branch);
          if (!pushed.ok) throw new Error(pushed.error);
          result.pushed = true;
          result.changed = true;
          this.state.lastRemoteSha = localSha;
        }
      } else if (localSha === remoteSha) {
        // Already completely in sync with remote HEAD; still ensure newly installed agents get files & skills!
        this.state.lastRemoteSha = remoteSha;
        const manifest = this.loadManifest();
        for (const wsId of this.allActiveWorkspaceIds(manifest)) {
          const applied = await this.applyWorkspaceToDisk(wsId, manifest);
          result.updatedTargets.push(...applied);
        }
        const appliedSkills = await this.applySyncedSkillsToDisk();
        result.updatedTargets.push(...appliedSkills);
      } else {
        // Remote and local differ -> fetch and run clean file-level 3-way merge.
        const remoteOutcome = await this.reconcileWithRemote(branch, 0);
        result.pulled = remoteOutcome.pulled;
        result.pushed = remoteOutcome.pushed;
        result.updatedTargets.push(...remoteOutcome.updatedTargets);
        result.changed =
          result.changed ||
          committedLocal ||
          remoteOutcome.pulled ||
          remoteOutcome.pushed ||
          remoteOutcome.updatedTargets.length > 0;
      }

      result.changed =
        result.changed || result.ingestedTargets.length > 0 || result.updatedTargets.length > 0;
      result.conflicts = this.state.conflicts;
      this.state.lastSyncedAt = new Date().toISOString();
      this.state.lastError = null;
      this.saveState();
      return result;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.state.lastError = msg;
      this.log("error", `Sync failed: ${msg}`);
      this.saveState();
      result.error = msg;
      result.conflicts = this.state.conflicts;
      return result;
    } finally {
      this.syncing = false;
      this.emitStatus();
    }
  }

  private async reconcileWithRemote(
    branch: string,
    attempt: number,
  ): Promise<{ pulled: boolean; pushed: boolean; updatedTargets: string[] }> {
    await fetchOrigin(this.paths.repoDir, branch);
    const localHead = await getLocalHeadSha(this.paths.repoDir);
    const remoteRef = `origin/${branch}`;
    const remoteHead = await runGit(this.paths.repoDir, ["rev-parse", remoteRef]).then((r) =>
      r.stdout.trim(),
    );

    if (!localHead || localHead === remoteHead) {
      this.state.lastRemoteSha = remoteHead;
      return { pulled: false, pushed: false, updatedTargets: [] };
    }

    const mergeBase = await getMergeBase(this.paths.repoDir, localHead, remoteHead);
    let pulled = false;
    let pushed = false;
    const updatedTargets: string[] = [];

    if (mergeBase === localHead) {
      // Strictly behind remote: clean fast-forward!
      await resetHardToRef(this.paths.repoDir, remoteRef);
      pulled = true;
      this.state.lastRemoteSha = remoteHead;
      const manifest = this.loadManifest();
      for (const wsId of this.allActiveWorkspaceIds(manifest)) {
        const applied = await this.applyWorkspaceToDisk(wsId, manifest);
        updatedTargets.push(...applied);
      }
      const appliedSkills = await this.applySyncedSkillsToDisk();
      updatedTargets.push(...appliedSkills);
      this.log("info", `Pulled updates from remote (${remoteHead.slice(0, 7)}).`);
      return { pulled, pushed, updatedTargets };
    }

    if (mergeBase === remoteHead) {
      // Strictly ahead of remote: non-force push!
      const pushRes = await pushOrigin(this.paths.repoDir, branch);
      if (pushRes.ok) {
        pushed = true;
        this.state.lastRemoteSha = localHead;
        const appliedSkills = await this.applySyncedSkillsToDisk();
        updatedTargets.push(...appliedSkills);
        this.log("info", `Pushed local updates (${localHead.slice(0, 7)}).`);
        return { pulled, pushed, updatedTargets };
      }
      if (pushRes.nonFastForward && attempt < 2) {
        return await this.reconcileWithRemote(branch, attempt + 1);
      }
      throw new Error(pushRes.error);
    }

    // Diverged history: perform clean per-file 3-way merge without ever leaving Git in a broken state!
    const baseFiles = mergeBase ? await listFilesAtRef(this.paths.repoDir, mergeBase) : [];
    const localFiles = await listFilesAtRef(this.paths.repoDir, localHead);
    const remoteFiles = await listFilesAtRef(this.paths.repoDir, remoteHead);

    const allSourcePaths = Array.from(
      new Set([...baseFiles, ...localFiles, ...remoteFiles].filter(isRepoSourcePath)),
    ).sort();

    // Read contents across all three commits BEFORE resetting to remoteHead.
    const textSnapshots = new Map<
      string,
      { base: string | null; local: string | null; remote: string | null }
    >();
    const skillSnapshots = new Map<
      string,
      {
        base: Buffer | null;
        local: Buffer | null;
        remote: Buffer | null;
        baseMode: number | null;
        localMode: number | null;
        remoteMode: number | null;
      }
    >();

    for (const relPath of allSourcePaths) {
      if (isRepoSkillPath(relPath)) {
        const [base, local, remote, baseMode, localMode, remoteMode] = await Promise.all([
          mergeBase ? readBufferAtRef(this.paths.repoDir, mergeBase, relPath) : Promise.resolve(null),
          readBufferAtRef(this.paths.repoDir, localHead, relPath),
          readBufferAtRef(this.paths.repoDir, remoteHead, relPath),
          mergeBase ? getFileModeAtRef(this.paths.repoDir, mergeBase, relPath) : Promise.resolve(null),
          getFileModeAtRef(this.paths.repoDir, localHead, relPath),
          getFileModeAtRef(this.paths.repoDir, remoteHead, relPath),
        ]);
        skillSnapshots.set(relPath, { base, local, remote, baseMode, localMode, remoteMode });
      } else {
        const [base, local, remote] = await Promise.all([
          mergeBase ? readFileAtRef(this.paths.repoDir, mergeBase, relPath) : Promise.resolve(null),
          readFileAtRef(this.paths.repoDir, localHead, relPath),
          readFileAtRef(this.paths.repoDir, remoteHead, relPath),
        ]);
        textSnapshots.set(relPath, { base, local, remote });
      }
    }

    // Rebase working tree cleanly onto remoteHead.
    await resetHardToRef(this.paths.repoDir, remoteRef);
    pulled = true;

    const newConflicts: ConflictRecord[] = [];
    let hasMergedChangesToPush = false;

    for (const relPath of allSourcePaths) {
      if (isRepoSkillPath(relPath)) {
        const snap = skillSnapshots.get(relPath);
        if (!snap) continue;
        const { base, local, remote, baseMode, localMode, remoteMode } = snap;
        const localExec = isExecutableMode(localMode);
        const remoteExec = isExecutableMode(remoteMode);
        const baseExec = isExecutableMode(baseMode);

        if (buffersEqual(local, remote) && localExec === remoteExec) {
          continue;
        }
        if (buffersEqual(local, base) && localExec === baseExec) {
          // Only remote changed -> remote is already checked out.
          continue;
        }
        if (buffersEqual(remote, base) && remoteExec === baseExec) {
          // Only local changed -> apply local addition/modification/deletion.
          if (local === null) {
            this.deleteRepoFileAndPrune(relPath);
          } else {
            this.writeRepoBuffer(relPath, local, localMode ?? 0o644);
          }
          hasMergedChangesToPush = true;
          continue;
        }

        // Both sides changed this skill file differently!
        const wsId = workspaceIdForRepoPath(relPath);
        const mergedMode = localExec || remoteExec ? 0o755 : 0o644;
        const anyBinary =
          (base !== null && isBinaryBuffer(base)) ||
          (local !== null && isBinaryBuffer(local)) ||
          (remote !== null && isBinaryBuffer(remote));

        if (!anyBinary && local !== null && remote !== null) {
          const baseText = base ? normalizeNewlines(base.toString("utf8")) : "";
          const localText = normalizeNewlines(local.toString("utf8"));
          const remoteText = normalizeNewlines(remote.toString("utf8"));
          const merge = mergeThreeWay(baseText, localText, remoteText);
          if (!merge.hasConflict) {
            this.writeRepoBuffer(relPath, Buffer.from(merge.merged, "utf8"), mergedMode);
            hasMergedChangesToPush = true;
            this.log("info", `Auto-merged non-overlapping edits in ${relPath}.`);
          } else {
            newConflicts.push({
              id: `${wsId}:${relPath}`,
              workspaceId: wsId,
              repoPath: relPath,
              source: "local-vs-remote",
              fileMode: mergedMode,
              baseContent: baseText,
              localContent: localText,
              remoteContent: remoteText,
              hunks: merge.hunks,
              detectedAt: new Date().toISOString(),
            });
            this.log("warn", `Conflict detected in ${relPath} (${merge.hunks.length} hunk(s)).`);
          }
        } else if (anyBinary) {
          if (remote !== null) {
            this.writeRepoBuffer(relPath, remote, remoteMode ?? 0o644);
          } else if (local !== null) {
            this.writeRepoBuffer(relPath, local, localMode ?? 0o644);
          }
          newConflicts.push({
            id: `${wsId}:${relPath}`,
            workspaceId: wsId,
            repoPath: relPath,
            source: "local-vs-remote",
            binary: true,
            fileMode: mergedMode,
            baseContent: base ? base.toString("base64") : "",
            localContent: local ? local.toString("base64") : "",
            remoteContent: remote ? remote.toString("base64") : "",
            hunks: [
              {
                id: "conflict-1",
                baseLines: [base ? `(binary ${base.length} bytes)` : "(absent)"],
                localLines: [local ? `(binary ${local.length} bytes)` : "(absent)"],
                remoteLines: [remote ? `(binary ${remote.length} bytes)` : "(absent)"],
                startLine: 0,
              },
            ],
            detectedAt: new Date().toISOString(),
          });
          this.log("warn", `Binary conflict detected in ${relPath}.`);
        } else {
          // One side deleted, other side modified a text skill file: preserve modified copy and raise conflict.
          const baseText = base ? normalizeNewlines(base.toString("utf8")) : "";
          const localText = local ? normalizeNewlines(local.toString("utf8")) : "";
          const remoteText = remote ? normalizeNewlines(remote.toString("utf8")) : "";
          const kept = local ?? remote ?? Buffer.alloc(0);
          this.writeRepoBuffer(relPath, kept, mergedMode);
          newConflicts.push({
            id: `${wsId}:${relPath}`,
            workspaceId: wsId,
            repoPath: relPath,
            source: "local-vs-remote",
            fileMode: mergedMode,
            baseContent: baseText,
            localContent: localText,
            remoteContent: remoteText,
            hunks: [
              {
                id: "conflict-1",
                baseLines: baseText ? baseText.split("\n") : [],
                localLines: localText ? localText.split("\n") : [],
                remoteLines: remoteText ? remoteText.split("\n") : [],
                startLine: 0,
              },
            ],
            detectedAt: new Date().toISOString(),
          });
        }
        continue;
      }

      const snap = textSnapshots.get(relPath);
      if (!snap) continue;
      const { base, local, remote } = snap;

      if (local === remote) {
        continue;
      }

      // Special structural merge for manifest.json (never conflicts on agent or project additions).
      if (relPath === "manifest.json" && local !== null && remote !== null) {
        const mergedManifest = this.mergeManifests(local, remote);
        const serialized = `${JSON.stringify(mergedManifest, null, 2)}\n`;
        if (serialized !== remote) {
          this.writeRepoFile(relPath, serialized);
          hasMergedChangesToPush = true;
        }
        continue;
      }

      if (local === base) {
        // Only remote changed -> remote is already checked out.
        continue;
      }

      if (remote === base) {
        // Only local changed -> apply local addition/modification/deletion.
        if (local === null) {
          this.deleteRepoFile(relPath);
        } else {
          this.writeRepoFile(relPath, local);
        }
        hasMergedChangesToPush = true;
        continue;
      }

      // Both sides changed this exact file differently!
      const wsId = workspaceIdForRepoPath(relPath);
      if (local !== null && remote !== null) {
        const merge = mergeThreeWay(base ?? "", local, remote);
        if (!merge.hasConflict) {
          this.writeRepoFile(relPath, merge.merged);
          hasMergedChangesToPush = true;
          this.log("info", `Auto-merged non-overlapping edits in ${relPath}.`);
        } else {
          // Isolate conflict to this specific file; keep remote in repo so unrelated files still sync!
          newConflicts.push({
            id: `${wsId}:${relPath}`,
            workspaceId: wsId,
            repoPath: relPath,
            source: "local-vs-remote",
            baseContent: base ?? "",
            localContent: local,
            remoteContent: remote,
            hunks: merge.hunks,
            detectedAt: new Date().toISOString(),
          });
          this.log("warn", `Conflict detected in ${relPath} (${merge.hunks.length} hunk(s)).`);
        }
      } else {
        // One side deleted, other side modified: preserve the modified version and raise conflict.
        const kept = local ?? remote ?? "";
        this.writeRepoFile(relPath, kept);
        newConflicts.push({
          id: `${wsId}:${relPath}`,
          workspaceId: wsId,
          repoPath: relPath,
          source: "local-vs-remote",
          baseContent: base ?? "",
          localContent: local ?? "",
          remoteContent: remote ?? "",
          hunks: [
            {
              id: "conflict-1",
              baseLines: (base ?? "").split("\n"),
              localLines: (local ?? "").split("\n"),
              remoteLines: (remote ?? "").split("\n"),
              startLine: 0,
            },
          ],
          detectedAt: new Date().toISOString(),
        });
      }
    }

    for (const conflict of newConflicts) {
      this.upsertConflict(conflict);
    }

    const mergedManifest = this.loadManifest();
    this.rebuildRenderedExports(mergedManifest);

    if (hasMergedChangesToPush) {
      const committed = await this.commitRepoChanges();
      if (committed) {
        const pushRes = await pushOrigin(this.paths.repoDir, branch);
        if (pushRes.ok) {
          pushed = true;
          this.state.lastRemoteSha = await getLocalHeadSha(this.paths.repoDir);
          this.log("info", "Merged and pushed updates to remote.");
        } else if (pushRes.nonFastForward && attempt < 2) {
          return await this.reconcileWithRemote(branch, attempt + 1);
        } else {
          throw new Error(pushRes.error);
        }
      }
    } else {
      this.state.lastRemoteSha = remoteHead;
    }

    // Apply all non-conflicting workspaces and synced skills to local disk!
    for (const wsId of this.allActiveWorkspaceIds(mergedManifest)) {
      if (this.hasActiveConflictForWorkspace(wsId)) continue;
      const applied = await this.applyWorkspaceToDisk(wsId, mergedManifest);
      updatedTargets.push(...applied);
    }
    const appliedSkills = await this.applySyncedSkillsToDisk();
    updatedTargets.push(...appliedSkills);

    return { pulled, pushed, updatedTargets };
  }

  private mergeManifests(localJson: string, remoteJson: string): SyncManifest {
    const local = JSON.parse(localJson) as SyncManifest;
    const remote = JSON.parse(remoteJson) as SyncManifest;

    const agents = Array.from(
      new Set([...(remote.globalAgents ?? []), ...(local.globalAgents ?? [])]),
    );
    const projectsBySlug = new Map<string, ProjectManifestEntry>();
    for (const p of remote.projects ?? []) {
      projectsBySlug.set(p.slug, p);
    }
    for (const p of local.projects ?? []) {
      if (!projectsBySlug.has(p.slug)) {
        projectsBySlug.set(p.slug, p);
      } else {
        const existing = projectsBySlug.get(p.slug)!;
        projectsBySlug.set(p.slug, {
          ...existing,
          remoteCanonicalKey: existing.remoteCanonicalKey ?? p.remoteCanonicalKey,
        });
      }
    }

    return {
      schemaVersion: 2,
      globalAgents: agents,
      projects: Array.from(projectsBySlug.values()).sort((a, b) => a.slug.localeCompare(b.slug)),
    };
  }

  private allActiveWorkspaceIds(manifest: SyncManifest): string[] {
    const ids = ["global"];
    for (const project of manifest.projects) {
      if (this.config.projectBindings[project.slug]) {
        ids.push(`project:${project.slug}`);
      }
    }
    return ids;
  }

  // MARK: Editing APIs (CLI & Web UI)

  /**
   * Saves an edited rendered file back into `base.md` and/or `overrides/<key>.md`.
   */
  public async saveRendered(args: {
    workspaceId: string;
    key: string;
    content: string;
    scope: "auto" | "shared" | "override-only";
  }): Promise<void> {
    this.ensureLocalStorageReady();
    if (this.readRepoFile("manifest.json") === null) {
      this.initializeLocalFromDisk();
    }

    const manifest = this.loadManifest();
    const src = this.getWorkspaceSourcePaths(args.workspaceId);
    const baseContent = this.readRepoFile(src.basePath) ?? "";
    const defaultOverride = this.readRepoFile(src.defaultOverridePath);
    const overridePath = `${src.overridesDir}/${args.key}.md`;
    const overrideText = this.readRepoFile(overridePath);
    const currentRendered = renderTemplate(baseContent, overrideText, defaultOverride, args.key);
    const normEdited = normalizeNewlines(args.content);

    if (args.scope === "override-only") {
      // If user explicitly requests override-only, compute diff vs base-only rendering or store as append/slot.
      const decompiled = decompileExternalEdit({
        baseContent,
        overrideText,
        defaultOverrideText: defaultOverride,
        previous: currentRendered,
        editedContent: normEdited,
      });
      if (decompiled.overrideChanged && !decompiled.baseChanged) {
        if (decompiled.nextOverrideText && decompiled.nextOverrideText.trim().length > 0) {
          this.writeRepoFile(overridePath, decompiled.nextOverrideText);
        } else {
          this.deleteRepoFile(overridePath);
        }
      } else {
        // Explicit override-only on shared text: promote differing lines into a dedicated slot!
        const allRendered = this.renderWorkspaceTargets(args.workspaceId, manifest);
        const fileMap: Record<string, string> = {};
        for (const [k, r] of Object.entries(allRendered)) {
          fileMap[k] = k === args.key ? normEdited : r.content;
        }
        const extracted = extractTemplateFromFiles(fileMap);
        this.writeRepoFile(src.basePath, extracted.baseContent);
        this.writeRepoFile(src.defaultOverridePath, extracted.defaultOverride);
        for (const [k, ov] of Object.entries(extracted.overrides)) {
          if (ov.trim().length > 0) {
            this.writeRepoFile(`${src.overridesDir}/${k}.md`, ov);
          } else {
            this.deleteRepoFile(`${src.overridesDir}/${k}.md`);
          }
        }
      }
    } else {
      // "auto" or "shared": reverse-project cleanly using source maps.
      const decompiled = decompileExternalEdit({
        baseContent,
        overrideText,
        defaultOverrideText: defaultOverride,
        previous: currentRendered,
        editedContent: normEdited,
      });
      if (decompiled.baseChanged) {
        this.writeRepoFile(src.basePath, decompiled.nextBase);
      }
      if (decompiled.overrideChanged) {
        if (decompiled.nextOverrideText && decompiled.nextOverrideText.trim().length > 0) {
          this.writeRepoFile(overridePath, decompiled.nextOverrideText);
        } else {
          this.deleteRepoFile(overridePath);
        }
      }
    }

    this.rebuildRenderedExports(manifest);
    await this.applyWorkspaceToDisk(args.workspaceId, manifest, {
      forceOverwriteDifferentDisk: true,
    });
    this.saveState();
    this.emitStatus();
  }

  /**
   * Directly saves `base.md`, `overrides/<key>.md`, or `overrides/_default.md`.
   */
  public async saveSource(args: {
    workspaceId: string;
    kind: "base" | "override" | "default-override";
    key?: string;
    content: string;
  }): Promise<void> {
    this.ensureLocalStorageReady();
    if (this.readRepoFile("manifest.json") === null) {
      this.initializeLocalFromDisk();
    }

    const manifest = this.loadManifest();
    const src = this.getWorkspaceSourcePaths(args.workspaceId);
    const norm = normalizeNewlines(args.content);

    if (args.kind === "base") {
      this.writeRepoFile(src.basePath, norm);
    } else if (args.kind === "default-override") {
      this.writeRepoFile(src.defaultOverridePath, norm);
    } else if (args.kind === "override") {
      if (!args.key || !isValidAgentKey(args.key)) {
        throw new Error(`Invalid override target key: ${args.key ?? ""}`);
      }
      const overridePath = `${src.overridesDir}/${args.key}.md`;
      if (norm.trim().length === 0) {
        this.deleteRepoFile(overridePath);
      } else {
        // Round-trip validation via parse/serialize keeps files valid.
        const parsed = parseOverrideDocument(norm);
        this.writeRepoFile(overridePath, serializeOverrideDocument(parsed));
      }
    }

    this.rebuildRenderedExports(manifest);
    await this.applyWorkspaceToDisk(args.workspaceId, manifest, {
      forceOverwriteDifferentDisk: true,
    });
    this.saveState();
    this.emitStatus();
  }

  // MARK: Conflict Resolution

  public async resolveConflict(args: {
    conflictId: string;
    mode: "local" | "remote" | "custom" | "hunks";
    content?: string;
    hunkChoices?: Record<string, "local" | "remote" | "both" | string>;
  }): Promise<SyncResult> {
    const idx = this.state.conflicts.findIndex((c) => c.id === args.conflictId);
    if (idx < 0) {
      throw new Error(`Conflict not found: ${args.conflictId}`);
    }
    const conflict = this.state.conflicts[idx]!;
    const isSkillConflict = conflict.workspaceId.startsWith("skill:");

    if (conflict.binary) {
      if (args.mode !== "local" && args.mode !== "remote") {
        throw new Error("Binary conflicts must be resolved with mode 'local' or 'remote'.");
      }
      const chosenB64 = args.mode === "local" ? conflict.localContent : conflict.remoteContent;
      if (chosenB64.length === 0) {
        this.deleteRepoFileAndPrune(conflict.repoPath);
      } else {
        this.writeRepoBuffer(
          conflict.repoPath,
          Buffer.from(chosenB64, "base64"),
          conflict.fileMode ?? 0o644,
        );
      }
    } else {
      let resolved: string;
      if (args.mode === "local") {
        resolved = conflict.localContent;
      } else if (args.mode === "remote") {
        resolved = conflict.remoteContent;
      } else if (args.mode === "custom") {
        if (typeof args.content !== "string") {
          throw new Error("Custom resolution requires 'content'.");
        }
        resolved = normalizeNewlines(args.content);
      } else {
        resolved = applyConflictResolutions(
          conflict.baseContent,
          conflict.localContent,
          conflict.remoteContent,
          conflict.hunks,
          args.hunkChoices ?? {},
        );
      }

      if (
        isSkillConflict &&
        resolved === "" &&
        !conflict.repoPath.endsWith("/SKILL.md") &&
        ((args.mode === "local" && conflict.localContent === "") ||
          (args.mode === "remote" && conflict.remoteContent === ""))
      ) {
        this.deleteRepoFileAndPrune(conflict.repoPath);
      } else if (isSkillConflict) {
        this.writeRepoBuffer(
          conflict.repoPath,
          Buffer.from(resolved, "utf8"),
          conflict.fileMode ?? 0o644,
        );
      } else {
        this.writeRepoFile(conflict.repoPath, resolved);
      }
    }

    this.state.conflicts.splice(idx, 1);

    if (isSkillConflict) {
      const skillName = conflict.workspaceId.slice("skill:".length);
      if (!this.hasActiveConflictForWorkspace(conflict.workspaceId)) {
        await this.applySyncedSkillsToDisk({
          onlySkillNames: [skillName],
          forceOverwriteDifferentDisk: true,
        });
      }
    } else {
      const manifest = this.loadManifest();
      this.rebuildRenderedExports(manifest);
      await this.applyWorkspaceToDisk(conflict.workspaceId, manifest, {
        forceOverwriteDifferentDisk: true,
      });
    }

    this.saveState();
    this.log("info", `Resolved conflict in ${conflict.repoPath} using '${args.mode}'.`);

    return await this.sync();
  }

  // MARK: Projects (Auto-discovery, Linking, Removal)

  public async addProject(localPath: string): Promise<ProjectManifestEntry> {
    const resolvedDir = path.resolve(localPath);
    if (!fs.existsSync(resolvedDir) || !fs.statSync(resolvedDir).isDirectory()) {
      throw new Error(`Project directory does not exist: ${resolvedDir}`);
    }

    this.ensureLocalStorageReady();
    if (this.readRepoFile("manifest.json") === null) {
      this.initializeLocalFromDisk();
    }

    const manifest = this.loadManifest();
    const rawOrigin = await getOriginRemote(resolvedDir);
    const canonicalKey = rawOrigin ? normalizeRemoteUrl(rawOrigin) : null;
    const name = path.basename(resolvedDir);

    // Reuse an existing synced project if its canonical remote key matches!
    let entry =
      (canonicalKey
        ? manifest.projects.find((p) => p.remoteCanonicalKey === canonicalKey)
        : undefined) ??
      manifest.projects.find((p) => this.config.projectBindings[p.slug] === resolvedDir);

    if (!entry) {
      const baseSlug = canonicalKey
        ? slugifyProjectKey(canonicalKey)
        : `${slugifyProjectKey(name)}-${crypto.randomUUID().slice(0, 8)}`;
      let slug = baseSlug;
      let suffix = 2;
      while (manifest.projects.some((p) => p.slug === slug)) {
        slug = `${baseSlug}-${suffix}`;
        suffix += 1;
      }

      entry = {
        slug,
        name,
        remoteCanonicalKey: canonicalKey,
        targets: [...DEFAULT_PROJECT_TARGETS],
      };
      manifest.projects.push(entry);
      this.saveManifest(manifest);

      // Import existing AGENTS.md / CLAUDE.md from the project without altering them.
      const filesByKey: Record<string, string> = {};
      for (const target of entry.targets) {
        const text = readTextIfExists(path.join(resolvedDir, target.filename));
        if (text !== null && text.trim().length > 0) {
          filesByKey[target.key] = normalizeNewlines(text);
        }
      }

      const extracted =
        Object.keys(filesByKey).length > 0
          ? extractTemplateFromFiles(filesByKey)
          : { baseContent: "", overrides: {}, defaultOverride: "" };

      const wsId = `project:${entry.slug}`;
      const src = this.getWorkspaceSourcePaths(wsId);
      this.writeRepoFile(`projects/${entry.slug}/meta.json`, `${JSON.stringify(entry, null, 2)}\n`);
      this.writeRepoFile(src.basePath, extracted.baseContent);
      this.writeRepoFile(src.defaultOverridePath, extracted.defaultOverride);
      for (const [k, ov] of Object.entries(extracted.overrides)) {
        if (ov.trim().length > 0) {
          this.writeRepoFile(`${src.overridesDir}/${k}.md`, ov);
        }
      }
      this.config.projectBindings[entry.slug] = resolvedDir;
      this.saveConfig();
      this.rebuildRenderedExports(manifest);
      this.captureRenderedBaselineForExistingDisk(wsId, manifest);
      this.saveState();
      this.log("info", `Added project '${entry.name}' (${entry.slug}).`);
    } else {
      await this.linkProject(entry.slug, resolvedDir);
    }

    this.emitStatus();
    return entry;
  }

  public async linkProject(slug: string, localPath: string): Promise<void> {
    const resolvedDir = path.resolve(localPath);
    if (!fs.existsSync(resolvedDir) || !fs.statSync(resolvedDir).isDirectory()) {
      throw new Error(`Project directory does not exist: ${resolvedDir}`);
    }

    const manifest = this.loadManifest();
    const project = manifest.projects.find((p) => p.slug === slug);
    if (!project) {
      throw new Error(`Unknown synced project: ${slug}`);
    }

    for (const [existingSlug, boundPath] of Object.entries(this.config.projectBindings)) {
      if (boundPath === resolvedDir && existingSlug !== slug) {
        throw new Error(`Directory ${resolvedDir} is already linked to project '${existingSlug}'.`);
      }
    }

    this.config.projectBindings[slug] = resolvedDir;
    this.saveConfig();

    const wsId = `project:${slug}`;
    const src = this.getWorkspaceSourcePaths(wsId);
    const remoteBase = this.readRepoFile(src.basePath) ?? "";
    const defaultOverride = this.readRepoFile(src.defaultOverridePath);

    // Check if local project already has differing files; if so, create conflict rather than overwriting!
    const differingDisk: Record<string, string> = {};
    for (const target of project.targets) {
      const disk = readTextIfExists(path.join(resolvedDir, target.filename));
      if (disk === null || disk.trim().length === 0) continue;
      const ov = this.readRepoFile(`${src.overridesDir}/${target.key}.md`);
      const rendered = renderTemplate(remoteBase, ov, defaultOverride, target.key);
      if (normalizeNewlines(disk) !== normalizeNewlines(rendered.content)) {
        differingDisk[target.key] = normalizeNewlines(disk);
      }
    }

    if (Object.keys(differingDisk).length > 0) {
      const extractedLocal = extractTemplateFromFiles(differingDisk);
      const merge = mergeThreeWay("", extractedLocal.baseContent, remoteBase);
      this.upsertConflict({
        id: `${wsId}:${src.basePath}`,
        workspaceId: wsId,
        repoPath: src.basePath,
        source: "local-vs-remote",
        baseContent: "",
        localContent: extractedLocal.baseContent,
        remoteContent: remoteBase,
        hunks:
          merge.hunks.length > 0
            ? merge.hunks
            : [
                {
                  id: "conflict-1",
                  baseLines: [],
                  localLines: extractedLocal.baseContent.split("\n"),
                  remoteLines: remoteBase.split("\n"),
                  startLine: 0,
                },
              ],
        detectedAt: new Date().toISOString(),
      });
      this.log("warn", `Linked '${project.name}' with local differences; review conflict to apply.`);
    } else {
      await this.applyWorkspaceToDisk(wsId, manifest);
      this.log("info", `Linked project '${project.name}' -> ${resolvedDir}`);
    }

    this.saveState();
    this.emitStatus();
  }

  /**
   * Disconnects a project on THIS computer only (cleans projectBindings + local snapshots,
   * never deletes user files or cloud archive unless `deleteFromRemote` is explicitly true).
   */
  public removeProject(slug: string, options?: { deleteFromRemote?: boolean }): void {
    delete this.config.projectBindings[slug];
    this.saveConfig();

    const wsId = `project:${slug}`;
    delete this.state.lastRendered[wsId];
    this.state.conflicts = this.state.conflicts.filter((c) => c.workspaceId !== wsId);

    if (options?.deleteFromRemote) {
      const manifest = this.loadManifest();
      manifest.projects = manifest.projects.filter((p) => p.slug !== slug);
      this.saveManifest(manifest);
      const projectDir = path.join(this.paths.repoDir, "projects", slug);
      if (fs.existsSync(projectDir)) {
        fs.rmSync(projectDir, { recursive: true, force: true });
      }
      this.rebuildRenderedExports(manifest);
    }

    this.saveState();
    this.log("info", `Disconnected project '${slug}' on this machine.`);
    this.emitStatus();
  }

  /**
   * Scans configured scanRoots to discover local Git clones matching unlinked synced projects.
   */
  public async discoverUnlinkedProjects(): Promise<
    Array<{ slug: string; name: string; localPath: string; remoteCanonicalKey: string }>
  > {
    if (this.readRepoFile("manifest.json") === null) return [];
    const manifest = this.loadManifest();
    const unlinked = manifest.projects.filter(
      (p) => !this.config.projectBindings[p.slug] && p.remoteCanonicalKey,
    );
    if (unlinked.length === 0) return [];

    const repos = await discoverGitRepos(this.config.scanRoots, 3);
    const byCanonical = new Map(repos.map((r) => [r.remoteCanonicalKey, r]));
    const matches: Array<{
      slug: string;
      name: string;
      localPath: string;
      remoteCanonicalKey: string;
    }> = [];

    for (const proj of unlinked) {
      if (!proj.remoteCanonicalKey) continue;
      const found = byCanonical.get(proj.remoteCanonicalKey);
      if (found) {
        matches.push({
          slug: proj.slug,
          name: proj.name,
          localPath: found.localPath,
          remoteCanonicalKey: proj.remoteCanonicalKey,
        });
      }
    }
    return matches;
  }

  // MARK: Diff, Settings, Skills & Status Payloads

  public computeDiffs(workspaceId: string, referenceKey?: string): {
    reference: string;
    comparisons: FileDiffSummary[];
  } {
    const manifest = this.loadManifest();
    const rendered = this.renderWorkspaceTargets(workspaceId, manifest);
    const keys = Object.keys(rendered);
    const refKey =
      referenceKey && rendered[referenceKey]
        ? referenceKey
        : keys.includes("codex")
          ? "codex"
          : (keys[0] ?? "agents");

    const refContent = rendered[refKey]?.content ?? "";
    const comparisons: FileDiffSummary[] = [];

    for (const key of keys) {
      if (key === refKey) continue;
      const targetContent = rendered[key]?.content ?? "";
      const diff = buildLineDiff(refContent, targetContent, 3);
      const title =
        workspaceId === "global"
          ? (this.registry.find((a) => a.key === key)?.title ?? key)
          : key === "claude"
            ? "CLAUDE.md"
            : "AGENTS.md";
      comparisons.push({
        key,
        title,
        additions: diff.additions,
        deletions: diff.deletions,
        identical: diff.identical,
        hunks: diff.hunks,
      });
    }

    return { reference: refKey, comparisons };
  }

  public updateSettings(patch: {
    automaticSync?: boolean;
    autoIngestExternalEdits?: boolean;
    pollIntervalSeconds?: number;
  }): LocalConfig {
    if (typeof patch.automaticSync === "boolean") {
      this.config.automaticSync = patch.automaticSync;
    }
    if (typeof patch.autoIngestExternalEdits === "boolean") {
      this.config.autoIngestExternalEdits = patch.autoIngestExternalEdits;
    }
    if (
      typeof patch.pollIntervalSeconds === "number" &&
      Number.isFinite(patch.pollIntervalSeconds) &&
      patch.pollIntervalSeconds >= 10
    ) {
      this.config.pollIntervalSeconds = Math.round(patch.pollIntervalSeconds);
    }
    this.saveConfig();
    this.emitStatus();
    return this.getConfig();
  }

  public getWatchedTargetPaths(): string[] {
    const out: string[] = [];
    for (const agent of this.registry) {
      if (!isAgentInstalled(agent, this.paths.homeDir)) continue;
      const p = resolveGlobalInstructionPath(agent, this.paths.homeDir);
      if (p) out.push(p);
    }

    if (this.readRepoFile("manifest.json") !== null) {
      const manifest = this.loadManifest();
      for (const project of manifest.projects) {
        const localRoot = this.config.projectBindings[project.slug];
        if (!localRoot) continue;
        for (const target of project.targets) {
          out.push(path.join(localRoot, target.filename));
        }
      }
    }

    return out;
  }

  public getWatchedSkillDirectories(): string[] {
    const out = new Set<string>();
    const syncedNames = this.listRepoSyncedSkills();
    for (const skillName of syncedNames) {
      const sharedDir = path.join(this.paths.homeDir, ".agents", "skills", skillName);
      if (fs.existsSync(sharedDir)) {
        for (const sub of listSkillSubdirectories(sharedDir)) {
          out.add(sub);
        }
      } else {
        out.add(sharedDir);
      }

      for (const copy of this.collectLocalSkillCopies(skillName)) {
        for (const sub of listSkillSubdirectories(copy.realPath)) {
          out.add(sub);
        }
      }
    }
    return Array.from(out).sort();
  }

  public getSkillsOverview(): {
    locations: SkillLocationInfo[];
    skills: SkillRecordInfo[];
    repoConnected: boolean;
    conflicts: ConflictRecord[];
  } {
    this.reloadRegistry();
    const locations = getSkillLocations(this.registry, this.paths.homeDir);
    const syncedSkills = this.getRepoSyncedSkillsMap();
    const skillConflicts = this.state.conflicts.filter((c) => c.workspaceId.startsWith("skill:"));
    const skills = scanSkills(
      locations,
      this.registry,
      this.paths.homeDir,
      this.config.trackedSkills,
      { syncedSkills, skillConflicts },
    );
    return {
      locations,
      skills,
      repoConnected: Boolean(this.config.repository),
      conflicts: skillConflicts,
    };
  }

  public syncLocalSkill(args: {
    skillName: string;
    sourceLocationId: string;
    targetLocationIds: string[];
  }): { updatedLocations: string[]; skills: SkillRecordInfo[] } {
    const locations = getSkillLocations(this.registry, this.paths.homeDir);
    const res = syncSkill({
      skillName: args.skillName,
      sourceLocationId: args.sourceLocationId,
      targetLocationIds: args.targetLocationIds,
      locations,
      backupRootDir: this.paths.skillBackupsDir,
      retainedBackups: this.config.retainedBackups,
    });
    this.log(
      "info",
      `Synced local skill '${args.skillName}' from ${args.sourceLocationId} -> ${res.updatedLocations.join(", ") || "none"}.`,
    );
    const syncedSkills = this.getRepoSyncedSkillsMap();
    const skillConflicts = this.state.conflicts.filter((c) => c.workspaceId.startsWith("skill:"));
    const updated = scanSkills(
      locations,
      this.registry,
      this.paths.homeDir,
      this.config.trackedSkills,
      { syncedSkills, skillConflicts },
    );
    return { updatedLocations: res.updatedLocations, skills: updated };
  }

  public buildWorkspaceSnapshot(
    workspaceId: string,
    manifest: SyncManifest,
  ): WorkspaceRuntimeSnapshot {
    const src = this.getWorkspaceSourcePaths(workspaceId);
    const baseContent = this.readRepoFile(src.basePath) ?? "";
    const defaultOverride = this.readRepoFile(src.defaultOverridePath) ?? "";
    const renderedTargets = this.renderWorkspaceTargets(workspaceId, manifest);
    const overrides: Record<string, string> = {};
    const targets: TargetRuntimeStatus[] = [];

    const keys = this.getWorkspaceKeys(workspaceId, manifest);
    for (const key of keys) {
      const ov = this.readRepoFile(`${src.overridesDir}/${key}.md`);
      if (ov !== null) overrides[key] = ov;

      const rendered = renderedTargets[key]?.content ?? "";
      if (workspaceId === "global") {
        const def = this.registry.find((a) => a.key === key);
        const installed = def ? isAgentInstalled(def, this.paths.homeDir) : false;
        const targetPath = def ? resolveGlobalInstructionPath(def, this.paths.homeDir) : null;
        const writesFile = targetPath !== null;
        let diskContent: string | null = null;
        let status: TargetRuntimeStatus["status"] = "copy-only";
        let error: string | undefined;

        if (writesFile && targetPath) {
          try {
            diskContent = readTextIfExists(targetPath);
            if (diskContent === null) {
              status = "missing";
            } else if (normalizeNewlines(diskContent) === normalizeNewlines(rendered)) {
              status = "synced";
            } else {
              status = "changed-outside";
            }
          } catch (err: unknown) {
            status = "unreadable";
            error = err instanceof Error ? err.message : String(err);
          }
        }

        targets.push({
          key,
          title: def?.title ?? key,
          accent: def?.accent ?? "#94a3b8",
          installed,
          writesFile,
          path: targetPath,
          settingsRulesLocation: def?.settingsRulesLocation ?? null,
          status,
          renderedContent: rendered,
          diskContent,
          error,
        });
      } else {
        const slug = workspaceId.replace(/^project:/, "");
        const project = manifest.projects.find((p) => p.slug === slug);
        const metaTarget = (project?.targets ?? DEFAULT_PROJECT_TARGETS).find((t) => t.key === key);
        const targetPath = this.resolveTargetDiskPath(workspaceId, key, manifest);
        let diskContent: string | null = null;
        let status: TargetRuntimeStatus["status"] = "missing";
        let error: string | undefined;

        if (targetPath) {
          try {
            diskContent = readTextIfExists(targetPath);
            if (diskContent === null) {
              status = "missing";
            } else if (normalizeNewlines(diskContent) === normalizeNewlines(rendered)) {
              status = "synced";
            } else {
              status = "changed-outside";
            }
          } catch (err: unknown) {
            status = "unreadable";
            error = err instanceof Error ? err.message : String(err);
          }
        }

        targets.push({
          key,
          title: metaTarget?.title ?? key,
          accent: key === "claude" ? "#d97857" : "#5485f5",
          installed: Boolean(targetPath),
          writesFile: true,
          path: targetPath,
          settingsRulesLocation: null,
          status,
          renderedContent: rendered,
          diskContent,
          error,
        });
      }
    }

    if (workspaceId === "global") {
      return {
        id: "global",
        kind: "global",
        slug: "global",
        name: "Global",
        localRootPath: null,
        remoteCanonicalKey: null,
        baseContent,
        overrides,
        defaultOverride,
        targets,
        conflicts: this.state.conflicts.filter((c) => c.workspaceId === "global"),
      };
    }

    const slug = workspaceId.replace(/^project:/, "");
    const project = manifest.projects.find((p) => p.slug === slug);
    return {
      id: workspaceId,
      kind: "project",
      slug,
      name: project?.name ?? slug,
      localRootPath: this.config.projectBindings[slug] ?? null,
      remoteCanonicalKey: project?.remoteCanonicalKey ?? null,
      baseContent,
      overrides,
      defaultOverride,
      targets,
      conflicts: this.state.conflicts.filter((c) => c.workspaceId === workspaceId),
    };
  }

  public async getStatusPayload(options?: {
    includeDiscovery?: boolean;
  }): Promise<DaemonStatusPayload> {
    this.reloadRegistry();
    const hasManifest = this.readRepoFile("manifest.json") !== null;
    const manifest = hasManifest
      ? this.loadManifest()
      : emptyManifest(this.registry.map((a) => a.key));

    const workspaces: WorkspaceRuntimeSnapshot[] = [this.buildWorkspaceSnapshot("global", manifest)];
    const pendingProjects: ProjectManifestEntry[] = [];

    for (const project of manifest.projects) {
      if (this.config.projectBindings[project.slug]) {
        workspaces.push(this.buildWorkspaceSnapshot(`project:${project.slug}`, manifest));
      } else {
        pendingProjects.push(project);
      }
    }

    const discoveredProjects =
      options?.includeDiscovery !== false && pendingProjects.length > 0
        ? await this.discoverUnlinkedProjects()
        : [];

    return {
      version: PACKAGE_VERSION,
      platform: detectPlatform(),
      pid: process.pid,
      port: this.config.port,
      repoConnected: Boolean(this.config.repository),
      repository: this.config.repository,
      branch: this.config.branch,
      automaticSync: this.config.automaticSync,
      autoIngestExternalEdits: this.config.autoIngestExternalEdits,
      syncing: this.syncing,
      lastSyncedAt: this.state.lastSyncedAt,
      lastRemoteSha: this.state.lastRemoteSha,
      lastError: this.state.lastError,
      conflictCount: this.state.conflicts.length,
      syncedSkills: this.listRepoSyncedSkills(),
      skillConflicts: this.state.conflicts.filter((c) => c.workspaceId.startsWith("skill:")),
      workspaces,
      pendingProjects,
      discoveredProjects,
      recentEvents: [...this.state.recentEvents],
    };
  }
}

export function sha256OfText(text: string): string {
  return sha256(text);
}
