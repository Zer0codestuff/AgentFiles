export type PlatformKind = "macos" | "linux" | "other";

export type WorkspaceKind = "global" | "project";

/**
 * Definition of a coding agent harness and where it reads instructions and skills.
 * User-extensible via ~/.config/agent-files/agents.json.
 */
export interface AgentDefinition {
  /** Stable lowercase key used in overrides/<key>.md and rendered/<key>/ (e.g. "claude", "codex", "antigravity"). */
  key: string;
  /** Human-readable display name. */
  title: string;
  /** Accent hex color for the Web UI. */
  accent: string;
  /** Directory relative to $HOME that indicates the agent is installed (e.g. ".claude", ".codex", ".gemini"). */
  homeDir: string;
  /** Relative path from $HOME to the user-wide instruction file, or null if copy-only (e.g. Cursor, Warp). */
  globalInstructionPath: string | null;
  /** Optional symlink paths relative to $HOME that should mirror/point to globalInstructionPath (e.g. ".gemini/GEMINI.md"). */
  globalSymlinkPaths?: string[];
  /** Hint shown for copy-only agents (where rules live in app settings). */
  settingsRulesLocation?: string | null;
  /** Filename read at a project root (e.g. "CLAUDE.md" or "AGENTS.md"). */
  projectInstructionFile: string | null;
  /** Relative path from $HOME to the agent's local skills directory, or null. */
  skillsDir: string | null;
  /** Optional companion skills directories relative to $HOME kept linked when present (e.g. ".gemini/skills"). */
  companionSkillsDirs?: string[];
  /** Compatibility skill location IDs this agent also reads (e.g. "shared" for ~/.agents/skills). */
  readableSkillLocations?: string[];
}

export interface LocalConfig {
  schemaVersion: 2;
  /** Git remote URL or owner/repo for the private sync repository (e.g. "Zer0codestuff/agent-files-sync"). */
  repository: string | null;
  /** Git branch name in the sync repository (default: "main"). */
  branch: string;
  /** Enable automatic background polling and watching. */
  automaticSync: boolean;
  /** Remote poll interval in seconds (default: 60). */
  pollIntervalSeconds: number;
  /** Automatically ingest unambiguous external disk edits back into base.md / overrides/<key>.md. */
  autoIngestExternalEdits: boolean;
  /** Port for the local loopback HTTP/SSE UI server (default: 47821). */
  port: number;
  /** Directories scanned for auto-discovering local project clones matching synced git remotes. */
  scanRoots: string[];
  /** Explicit project slug -> local absolute path bindings on this machine. */
  projectBindings: Record<string, string>;
  /** Local tracked skill baselines for detecting local multi-location divergence. */
  trackedSkills: TrackedSkillConfig[];
  /** Number of backup copies retained per managed file. */
  retainedBackups: number;
}

export interface TrackedSkillConfig {
  name: string;
  locationIds: string[];
  baselineDigest: string;
}

/** Portable manifest stored at the root of the private sync Git repository. */
export interface SyncManifest {
  schemaVersion: 2;
  /** Ordered list of global agent keys known across machines. Unknown keys from newer machines are preserved. */
  globalAgents: string[];
  /** Portable project metadata indexed by project slug (never includes local paths or credentials). */
  projects: ProjectManifestEntry[];
}

export interface ProjectManifestEntry {
  /** Stable filesystem-safe slug (e.g. "github.com--zer0codestuff--agentfiles" or UUID). */
  slug: string;
  /** Display name of the project. */
  name: string;
  /** Normalized git remote canonical key (e.g. "github.com/zer0codestuff/agentfiles") for auto-linking across computers. */
  remoteCanonicalKey: string | null;
  /** Managed target keys inside this project (typically ["agents", "claude"]). */
  targets: ProjectTargetEntry[];
}

export interface ProjectTargetEntry {
  key: string;
  filename: string;
  title: string;
}

/** Source map segment linking rendered output lines back to base.md, a named slot, or an append block. */
export interface RenderSegment {
  kind: "base" | "slot" | "append";
  /** Slot name when kind === "slot". */
  slotName?: string;
  /** Inclusive start line index (0-based) in the rendered file. */
  startLine: number;
  /** Exclusive end line index in the rendered file. */
  endLine: number;
  /** Inclusive start line index in base.md (when kind === "base"). */
  baseStartLine?: number;
  /** Exclusive end line index in base.md (when kind === "base"). */
  baseEndLine?: number;
}

export interface RenderedTarget {
  key: string;
  content: string;
  digest: string;
  segments: RenderSegment[];
}

/** Parsed representation of an overrides/<key>.md file. */
export interface OverrideDocument {
  slots: Record<string, string>;
  append: string;
}

export interface TargetSnapshot {
  key: string;
  digest: string;
  content: string;
  segments: RenderSegment[];
  updatedAt: string;
}

export interface SyncedSkillSnapshot {
  name: string;
  digest: string;
  fileDigests: Record<string, string>;
  updatedAt: string;
}

/** Persistent per-machine state stored in ~/.local/state/agent-files/state.json. */
export interface LocalSyncState {
  schemaVersion: 2;
  lastSyncedAt: string | null;
  lastRemoteSha: string | null;
  lastError: string | null;
  /** workspaceId ("global" or "project:<slug>") -> targetKey -> last rendered snapshot. */
  lastRendered: Record<string, Record<string, TargetSnapshot>>;
  /** skillName -> last synced snapshot across machines. */
  lastSyncedSkills: Record<string, SyncedSkillSnapshot>;
  /** Active unresolved conflicts (isolated per file/workspace; never freezes unrelated workspaces). */
  conflicts: ConflictRecord[];
  /** Ring buffer of recent sync events for CLI / Web UI logs. */
  recentEvents: SyncLogEvent[];
}

export interface ConflictHunk {
  id: string;
  baseLines: string[];
  localLines: string[];
  remoteLines: string[];
  startLine: number;
}

export interface ConflictRecord {
  id: string;
  /** Workspace ID ("global", "project:<slug>", or "skill:<name>"). */
  workspaceId: string;
  /** Repo-relative file path (e.g. "global/base.md", "projects/<slug>/base.md", "skills/<name>/SKILL.md"). */
  repoPath: string;
  /** Whether conflict came from two local external edits or a local-vs-remote Git divergence. */
  source: "local-vs-remote" | "external-disk-divergence";
  /** True when the conflicting file is binary (base/local/remote strings store base64 payloads). */
  binary?: boolean;
  /** Optional POSIX file permission mode to preserve on resolution (e.g. 0o755 for scripts). */
  fileMode?: number;
  baseContent: string;
  localContent: string;
  remoteContent: string;
  hunks: ConflictHunk[];
  detectedAt: string;
}

export interface SyncLogEvent {
  timestamp: string;
  level: "info" | "warn" | "error";
  message: string;
}

export interface DiffWordToken {
  kind: "same" | "removed" | "added";
  text: string;
}

export interface DiffLine {
  kind: "context" | "removed" | "added";
  text: string;
  oldNumber: number | null;
  newNumber: number | null;
  words?: DiffWordToken[];
}

export interface DiffHunk {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  lines: DiffLine[];
}

export interface FileDiffSummary {
  key: string;
  title: string;
  additions: number;
  deletions: number;
  identical: boolean;
  hunks: DiffHunk[];
}

export interface TargetRuntimeStatus {
  key: string;
  title: string;
  accent: string;
  installed: boolean;
  writesFile: boolean;
  path: string | null;
  settingsRulesLocation: string | null;
  status: "synced" | "changed-outside" | "missing" | "copy-only" | "unreadable";
  renderedContent: string;
  diskContent: string | null;
  error?: string;
}

export interface WorkspaceRuntimeSnapshot {
  id: string;
  kind: WorkspaceKind;
  slug: string;
  name: string;
  localRootPath: string | null;
  remoteCanonicalKey: string | null;
  baseContent: string;
  overrides: Record<string, string>;
  defaultOverride: string;
  targets: TargetRuntimeStatus[];
  conflicts: ConflictRecord[];
}

export interface SyncResult {
  changed: boolean;
  ingestedTargets: string[];
  updatedTargets: string[];
  pushed: boolean;
  pulled: boolean;
  conflicts: ConflictRecord[];
  error: string | null;
  timestamp: string;
}

export interface SkillLocationInfo {
  id: string;
  title: string;
  directory: string;
  companionDirectories?: string[];
  agentKey: string | null;
  available: boolean;
}

export interface SkillInstallationInfo {
  locationId: string;
  path: string;
  resolvedPath: string;
  isSymlink: boolean;
  digest: string;
  fileDigests: Record<string, string>;
  modifiedAt: string | null;
}

export interface SkillRecordInfo {
  name: string;
  summary: string;
  installations: Record<string, SkillInstallationInfo>;
  variantCount: number;
  tracked: boolean;
  cloudSynced: boolean;
  cloudDigest: string | null;
  systemLinked: boolean;
  conflicts: ConflictRecord[];
  state: "synchronized" | "differs" | "missing" | "conflict";
}

export interface DaemonStatusPayload {
  version: string;
  platform: PlatformKind;
  pid: number;
  port: number;
  repoConnected: boolean;
  repository: string | null;
  branch: string;
  automaticSync: boolean;
  autoIngestExternalEdits: boolean;
  syncing: boolean;
  lastSyncedAt: string | null;
  lastRemoteSha: string | null;
  lastError: string | null;
  conflictCount: number;
  syncedSkills: string[];
  skillConflicts: ConflictRecord[];
  workspaces: WorkspaceRuntimeSnapshot[];
  pendingProjects: ProjectManifestEntry[];
  discoveredProjects: Array<{ slug: string; name: string; localPath: string; remoteCanonicalKey: string }>;
  recentEvents: SyncLogEvent[];
}
