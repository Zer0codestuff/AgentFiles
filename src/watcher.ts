import fs from "node:fs";
import path from "node:path";
import { resolveSymlinkTarget } from "./paths.js";
import { isIgnoredSkillEntry } from "./skills.js";

export interface FileWatcherOptions {
  debounceMs?: number;
  suppressGraceMs?: number;
  persistent?: boolean;
  onChange: (changedPaths: string[]) => void;
  onError?: (error: Error, directory: string) => void;
}

interface DirWatchEntry {
  watcher: fs.FSWatcher;
  /** Map from watched entry basename in this directory to the canonical target file paths it affects. */
  targetsByBasename: Map<string, Set<string>>;
  /** Child directory names being monitored so missing parent dirs attach automatically once created. */
  pendingChildDirs: Set<string>;
  /** When true, any non-ignored file event inside this directory triggers onChange. */
  watchAllFiles: boolean;
}

/**
 * Cross-platform file watcher backed by parent-directory `fs.watch` handles.
 * Never uses `recursive: true` so it runs reliably on both macOS FSEvents and Linux inotify,
 * catches atomic temp+rename replacements and newly created files, debounces bursts,
 * and suppresses self-initiated writes to prevent feedback loops.
 */
export class FileWatcher {
  private readonly debounceMs: number;
  private readonly suppressGraceMs: number;
  private readonly persistent: boolean;
  private readonly onChange: (changedPaths: string[]) => void;
  private readonly onError?: (error: Error, directory: string) => void;

  private watchedFiles: string[] = [];
  private watchedDirectories: string[] = [];
  private readonly dirWatches = new Map<string, DirWatchEntry>();
  private readonly pendingChanges = new Set<string>();
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private activeSuppressions = 0;
  private suppressedUntilMs = 0;
  private closed = false;

  constructor(options: FileWatcherOptions) {
    this.debounceMs = options.debounceMs ?? 350;
    this.suppressGraceMs = options.suppressGraceMs ?? Math.max(this.debounceMs, 350);
    this.persistent = options.persistent ?? true;
    this.onChange = options.onChange;
    this.onError = options.onError;
  }

  /**
   * Suppresses watcher notifications for `durationMs` milliseconds from now.
   */
  public suppress(durationMs = 500): void {
    const until = Date.now() + Math.max(0, durationMs);
    if (until > this.suppressedUntilMs) {
      this.suppressedUntilMs = until;
    }
  }

  /**
   * Returns true while inside `withSuppressedWrites` or within an active `suppress()` window.
   */
  public isSuppressed(): boolean {
    return this.activeSuppressions > 0 || Date.now() < this.suppressedUntilMs;
  }

  /**
   * Executes `fn` while suppressing filesystem events, extending suppression for a short grace
   * window afterward so delayed OS events (such as macOS FSEvents) never trigger feedback loops.
   */
  public async withSuppressedWrites<T>(
    fn: () => Promise<T> | T,
    graceMs = this.suppressGraceMs,
  ): Promise<T> {
    this.activeSuppressions += 1;
    try {
      return await fn();
    } finally {
      this.activeSuppressions = Math.max(0, this.activeSuppressions - 1);
      this.suppress(graceMs);
    }
  }

  /**
   * Updates the exact set of file paths being watched.
   * Reuses existing directory handles for unchanged parent directories and closes removed ones.
   */
  public updatePaths(filePaths: string[]): void {
    if (this.closed) return;

    const deduped = Array.from(new Set(filePaths.map((p) => path.resolve(p)))).sort();
    this.watchedFiles = deduped;
    this.reconcileWatchers();
  }

  /**
   * Updates the set of directories monitored for any non-ignored file changes (e.g. synced skill dirs).
   * Non-recursive: callers pass explicit subdirectories so macOS FSEvents and Linux inotify behave identically.
   */
  public updateWatchedDirectories(dirPaths: string[]): void {
    if (this.closed) return;

    const deduped = Array.from(new Set(dirPaths.map((p) => path.resolve(p)))).sort();
    this.watchedDirectories = deduped;
    this.reconcileWatchers();
  }

  public getWatchedFiles(): string[] {
    return [...this.watchedFiles];
  }

  public getWatchedDirectories(): string[] {
    return Array.from(this.dirWatches.keys()).sort();
  }

  /**
   * Closes all active directory watchers and clears any pending debounce timer.
   */
  public close(): void {
    if (this.closed) return;
    this.closed = true;

    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.pendingChanges.clear();

    for (const entry of this.dirWatches.values()) {
      try {
        entry.watcher.close();
      } catch {
        // Ignore best-effort close errors.
      }
    }
    this.dirWatches.clear();
  }

  private reconcileWatchers(): void {
    if (this.closed) return;

    const desiredDirs = new Map<
      string,
      {
        targetsByBasename: Map<string, Set<string>>;
        pendingChildDirs: Set<string>;
        watchAllFiles: boolean;
      }
    >();

    const getOrCreateBucket = (dir: string) => {
      let bucket = desiredDirs.get(dir);
      if (!bucket) {
        bucket = { targetsByBasename: new Map(), pendingChildDirs: new Set(), watchAllFiles: false };
        desiredDirs.set(dir, bucket);
      }
      return bucket;
    };

    const registerMissingDirAncestor = (dir: string): void => {
      let child = dir;
      let ancestor = path.dirname(child);
      while (ancestor !== child && !fs.existsSync(ancestor)) {
        child = ancestor;
        ancestor = path.dirname(child);
      }
      if (ancestor !== child && fs.existsSync(ancestor)) {
        const bucket = getOrCreateBucket(ancestor);
        bucket.pendingChildDirs.add(path.basename(child));
      }
    };

    const registerDirTarget = (dir: string, basename: string, canonicalFile: string): void => {
      if (fs.existsSync(dir)) {
        const bucket = getOrCreateBucket(dir);
        let set = bucket.targetsByBasename.get(basename);
        if (!set) {
          set = new Set();
          bucket.targetsByBasename.set(basename, set);
        }
        set.add(canonicalFile);
        return;
      }

      // Parent directory does not exist yet: watch the nearest existing ancestor for its creation.
      registerMissingDirAncestor(dir);
    };

    for (const filePath of this.watchedFiles) {
      registerDirTarget(path.dirname(filePath), path.basename(filePath), filePath);

      // If the target path is a symlink to another directory, watch the real target's parent too.
      try {
        const resolved = resolveSymlinkTarget(filePath);
        if (resolved.isSymlink) {
          const realDir = path.dirname(resolved.realPath);
          const realBase = path.basename(resolved.realPath);
          if (realDir !== path.dirname(filePath) || realBase !== path.basename(filePath)) {
            registerDirTarget(realDir, realBase, filePath);
          }
        }
      } catch {
        // Ignore broken/circular symlinks while scheduling watches.
      }
    }

    for (const dirPath of this.watchedDirectories) {
      if (fs.existsSync(dirPath)) {
        const bucket = getOrCreateBucket(dirPath);
        bucket.watchAllFiles = true;
      } else {
        registerMissingDirAncestor(dirPath);
      }
    }

    // Close watchers for directories no longer needed.
    for (const [dir, existing] of this.dirWatches) {
      if (!desiredDirs.has(dir)) {
        try {
          existing.watcher.close();
        } catch {
          // Ignore close errors.
        }
        this.dirWatches.delete(dir);
      }
    }

    // Update kept watchers and open new ones.
    for (const [dir, spec] of desiredDirs) {
      const existing = this.dirWatches.get(dir);
      if (existing) {
        existing.targetsByBasename = spec.targetsByBasename;
        existing.pendingChildDirs = spec.pendingChildDirs;
        existing.watchAllFiles = spec.watchAllFiles;
        continue;
      }

      try {
        const watcher = fs.watch(dir, { persistent: this.persistent }, (_eventType, rawFilename) => {
          this.handleWatchEvent(dir, rawFilename);
        });
        watcher.on("error", (err) => {
          this.handleWatchError(dir, err);
        });
        this.dirWatches.set(dir, {
          watcher,
          targetsByBasename: spec.targetsByBasename,
          pendingChildDirs: spec.pendingChildDirs,
          watchAllFiles: spec.watchAllFiles,
        });
      } catch (err) {
        this.handleWatchError(dir, err instanceof Error ? err : new Error(String(err)));
      }
    }
  }

  private handleWatchEvent(dir: string, rawFilename: string | Buffer | null): void {
    if (this.closed) return;

    const entry = this.dirWatches.get(dir);
    if (!entry) return;

    const filename =
      rawFilename === null
        ? null
        : typeof rawFilename === "string"
          ? rawFilename
          : rawFilename.toString("utf8");

    // Check if a previously missing child directory just appeared.
    if (
      entry.pendingChildDirs.size > 0 &&
      (filename === null || entry.pendingChildDirs.has(filename))
    ) {
      const prevFilesExisting = new Set<string>(
        this.watchedFiles.filter((filePath) => fs.existsSync(filePath)),
      );
      this.reconcileWatchers();
      if (!this.isSuppressed()) {
        for (const filePath of prevFilesExisting) {
          if (filePath.startsWith(`${dir}${path.sep}`)) {
            this.queueChange(filePath);
          }
        }
      }
    }

    if (this.isSuppressed()) {
      return;
    }

    if (entry.watchAllFiles) {
      if (filename === null) {
        this.queueChange(dir);
      } else if (isWatchedDirSelfEvent(dir, filename)) {
        // macOS FSEvents reports metadata changes of the watched directory itself under its own
        // basename; the real child event arrives separately, so this one carries no information.
      } else if (!isIgnoredSkillEntry(filename)) {
        this.queueChange(path.join(dir, filename));
      }
    }

    if (filename === null) {
      for (const targets of entry.targetsByBasename.values()) {
        for (const target of targets) {
          this.queueChange(target);
        }
      }
      return;
    }

    const matchedTargets = entry.targetsByBasename.get(filename);
    if (!matchedTargets) return;

    for (const target of matchedTargets) {
      this.queueChange(target);
    }
  }

  private handleWatchError(dir: string, error: Error): void {
    const existing = this.dirWatches.get(dir);
    if (existing) {
      try {
        existing.watcher.close();
      } catch {
        // Ignore close errors.
      }
      this.dirWatches.delete(dir);
    }
    this.onError?.(error, dir);
  }

  private queueChange(filePath: string): void {
    this.pendingChanges.add(filePath);
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      if (this.closed) {
        this.pendingChanges.clear();
        return;
      }
      if (this.isSuppressed()) {
        this.pendingChanges.clear();
        return;
      }
      const changed = Array.from(this.pendingChanges).sort();
      this.pendingChanges.clear();
      if (changed.length > 0) {
        this.onChange(changed);
      }
    }, this.debounceMs);
  }
}

/**
 * True when an `fs.watch` event names the watched directory itself rather than a child entry
 * (FSEvents emits these on macOS when the directory's mtime changes).
 */
function isWatchedDirSelfEvent(dir: string, filename: string): boolean {
  return filename === path.basename(dir) && !fs.existsSync(path.join(dir, filename));
}
