import fs from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { SyncEngine } from "./engine.js";
import { atomicWriteFile, ensureDir } from "./paths.js";
import { readSkillDocument } from "./skills.js";
import type { DaemonStatusPayload, SyncLogEvent } from "./types.js";
import { renderDashboardHtml } from "./ui/dashboard.js";
import { FileWatcher } from "./watcher.js";

const MAX_BODY_BYTES = 2 * 1024 * 1024;

export interface DaemonServerOptions {
  homeDir?: string;
  port?: number;
  enableWatcher?: boolean;
  enablePolling?: boolean;
  engine?: SyncEngine;
}

export class DaemonServer {
  public readonly engine: SyncEngine;
  private readonly portRequested: number;
  private readonly enableWatcher: boolean;
  private readonly enablePolling: boolean;

  private server: http.Server | null = null;
  private actualPort = 0;
  private watcher: FileWatcher | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private syncScheduleTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly sseClients = new Set<ServerResponse>();
  private readonly dashboardHtml: string;

  constructor(options?: DaemonServerOptions) {
    this.dashboardHtml = renderDashboardHtml();
    this.enableWatcher = options?.enableWatcher ?? true;
    this.enablePolling = options?.enablePolling ?? true;

    this.engine =
      options?.engine ??
      new SyncEngine({
        homeDir: options?.homeDir,
        onStatusChange: (status) => this.broadcastSse("status", status),
        onLog: (event) => this.broadcastSse("log", event),
      });

    this.portRequested = options?.port ?? this.engine.getConfig().port;
  }

  public get port(): number {
    return this.actualPort;
  }

  public get url(): string {
    return `http://127.0.0.1:${this.actualPort}`;
  }

  public async start(): Promise<{ port: number; url: string }> {
    if (this.server) {
      return { port: this.actualPort, url: this.url };
    }

    const server = http.createServer((req, res) => {
      void this.handleRequest(req, res).catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        if (!res.headersSent) {
          this.sendJson(res, 500, { error: msg });
        }
      });
    });

    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(this.portRequested, "127.0.0.1", () => {
        server.off("error", reject);
        resolve();
      });
    });

    const address = server.address() as AddressInfo;
    this.actualPort = address.port;
    this.server = server;

    // Write PID file for status/diagnostics.
    try {
      ensureDir(this.engine.paths.stateDir);
      atomicWriteFile(this.engine.paths.pidFile, `${process.pid}\n`, { preserveSymlink: false });
    } catch {
      // Best-effort PID file write.
    }

    // Start cross-platform file watcher.
    if (this.enableWatcher) {
      this.watcher = new FileWatcher({
        debounceMs: 400,
        suppressGraceMs: 600,
        onChange: () => {
          this.scheduleSync(500);
        },
      });
      this.engine.setWriteSuppressor((fn) =>
        this.watcher ? this.watcher.withSuppressedWrites(fn) : Promise.resolve(fn()),
      );
      this.refreshWatchedPaths();
    }

    // Start SSE heartbeat.
    this.heartbeatTimer = setInterval(() => {
      for (const client of this.sseClients) {
        try {
          client.write(": ping\n\n");
        } catch {
          this.sseClients.delete(client);
        }
      }
    }, 25_000);
    this.heartbeatTimer.unref?.();

    // Start periodic remote poll timer + initial background sync.
    if (this.enablePolling) {
      this.resetPollTimer();
      if (this.engine.getConfig().automaticSync) {
        this.scheduleSync(800);
      }
    }

    return { port: this.actualPort, url: this.url };
  }

  public async stop(): Promise<void> {
    if (this.syncScheduleTimer) {
      clearTimeout(this.syncScheduleTimer);
      this.syncScheduleTimer = null;
    }
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.watcher) {
      this.watcher.close();
      this.watcher = null;
    }
    for (const client of this.sseClients) {
      try {
        client.end();
      } catch {
        // Ignore.
      }
    }
    this.sseClients.clear();

    if (this.server) {
      const s = this.server;
      this.server = null;
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }

    try {
      if (fs.existsSync(this.engine.paths.pidFile)) {
        const pidText = fs.readFileSync(this.engine.paths.pidFile, "utf8").trim();
        if (pidText === String(process.pid)) {
          fs.unlinkSync(this.engine.paths.pidFile);
        }
      }
    } catch {
      // Ignore PID cleanup failure.
    }
  }

  private refreshWatchedPaths(): void {
    if (!this.watcher) return;
    this.watcher.updatePaths(this.engine.getWatchedTargetPaths());
    this.watcher.updateWatchedDirectories(this.engine.getWatchedSkillDirectories());
  }

  private resetPollTimer(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (!this.enablePolling) return;
    const intervalMs = Math.max(10, this.engine.getConfig().pollIntervalSeconds) * 1000;
    this.pollTimer = setInterval(() => {
      if (this.engine.getConfig().automaticSync) {
        void this.engine.sync().then(() => this.refreshWatchedPaths());
      }
    }, intervalMs);
    this.pollTimer.unref?.();
  }

  private scheduleSync(delayMs: number): void {
    if (this.syncScheduleTimer) {
      clearTimeout(this.syncScheduleTimer);
    }
    this.syncScheduleTimer = setTimeout(() => {
      this.syncScheduleTimer = null;
      if (!this.engine.getConfig().automaticSync && this.engine.getConfig().repository) {
        return;
      }
      void this.engine.sync().then(() => this.refreshWatchedPaths());
    }, delayMs);
    this.syncScheduleTimer.unref?.();
  }

  private broadcastSse(eventName: "status" | "log", payload: DaemonStatusPayload | SyncLogEvent): void {
    if (this.sseClients.size === 0) return;
    const frame = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const client of this.sseClients) {
      try {
        client.write(frame);
      } catch {
        this.sseClients.delete(client);
      }
    }
  }

  // MARK: Security (Loopback Host & Same-Origin Check)

  private isAllowedHost(hostHeader: string | undefined): boolean {
    if (!hostHeader) return false;
    const lower = hostHeader.toLowerCase();
    const expected = [
      `127.0.0.1:${this.actualPort}`,
      `localhost:${this.actualPort}`,
      `[::1]:${this.actualPort}`,
      "127.0.0.1",
      "localhost",
    ];
    return expected.includes(lower);
  }

  private isAllowedOrigin(originHeader: string | undefined): boolean {
    if (!originHeader) {
      // Non-browser CLI / curl requests omit Origin; Host check still applies.
      return true;
    }
    try {
      const parsed = new URL(originHeader);
      const isLocalHost =
        parsed.hostname === "127.0.0.1" ||
        parsed.hostname === "localhost" ||
        parsed.hostname === "[::1]";
      const portMatches =
        parsed.port === String(this.actualPort) ||
        (parsed.port === "" && (this.actualPort === 80 || this.actualPort === 443));
      return (parsed.protocol === "http:" || parsed.protocol === "https:") && isLocalHost && portMatches;
    } catch {
      return false;
    }
  }

  // MARK: HTTP Routing

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!this.isAllowedHost(req.headers.host)) {
      this.sendJson(res, 403, { error: "Forbidden host header." });
      return;
    }

    const method = (req.method ?? "GET").toUpperCase();
    if (method !== "GET" && method !== "HEAD" && !this.isAllowedOrigin(req.headers.origin)) {
      this.sendJson(res, 403, { error: "Cross-origin mutating requests are forbidden." });
      return;
    }

    const parsedUrl = new URL(req.url ?? "/", `http://127.0.0.1:${this.actualPort}`);
    const pathname = parsedUrl.pathname;

    // Dashboard HTML
    if (method === "GET" && (pathname === "/" || pathname === "/index.html")) {
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
      });
      res.end(this.dashboardHtml);
      return;
    }

    // SSE stream
    if (method === "GET" && pathname === "/api/events") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      });
      this.sseClients.add(res);
      req.on("close", () => {
        this.sseClients.delete(res);
      });
      const initial = await this.engine.getStatusPayload({ includeDiscovery: false });
      res.write(`event: status\ndata: ${JSON.stringify(initial)}\n\n`);
      return;
    }

    // GET /api/status
    if (method === "GET" && pathname === "/api/status") {
      const includeDiscovery = parsedUrl.searchParams.get("discover") !== "0";
      const status = await this.engine.getStatusPayload({ includeDiscovery });
      this.sendJson(res, 200, status);
      return;
    }

    // GET /api/diff?workspaceId=...&reference=...
    if (method === "GET" && pathname === "/api/diff") {
      const workspaceId = parsedUrl.searchParams.get("workspaceId") ?? "global";
      const reference = parsedUrl.searchParams.get("reference") ?? undefined;
      const diff = this.engine.computeDiffs(workspaceId, reference);
      this.sendJson(res, 200, diff);
      return;
    }

    // GET /api/skills
    if (method === "GET" && pathname === "/api/skills") {
      const overview = this.engine.getSkillsOverview();
      this.sendJson(res, 200, overview);
      return;
    }

    // GET /api/skills/doc?locationId=...&name=...
    if (method === "GET" && pathname === "/api/skills/doc") {
      const locationId = parsedUrl.searchParams.get("locationId") ?? "";
      const name = parsedUrl.searchParams.get("name") ?? "";
      if (locationId === "cloud") {
        const content = this.engine.readCloudSkillDocument(name);
        if (content === null) {
          this.sendJson(res, 404, { error: "Cloud skill document not found." });
          return;
        }
        this.sendJson(res, 200, { content });
        return;
      }
      const overview = this.engine.getSkillsOverview();
      const skill = overview.skills.find((s) => s.name === name);
      const install = skill?.installations[locationId];
      if (!install) {
        this.sendJson(res, 404, { error: "Skill installation not found." });
        return;
      }
      const content = readSkillDocument(install.resolvedPath);
      this.sendJson(res, 200, { content });
      return;
    }

    // POST /api/sync
    if (method === "POST" && pathname === "/api/sync") {
      const result = await this.engine.sync();
      this.refreshWatchedPaths();
      this.sendJson(res, 200, result);
      return;
    }

    // POST /api/connect
    if (method === "POST" && pathname === "/api/connect") {
      const body = await this.readJsonBody<{ repository?: string; branch?: string }>(req);
      if (!body.repository || typeof body.repository !== "string") {
        this.sendJson(res, 400, { error: "Missing 'repository'." });
        return;
      }
      await this.engine.connect(body.repository, body.branch ?? "main");
      this.refreshWatchedPaths();
      const status = await this.engine.getStatusPayload();
      this.sendJson(res, 200, status);
      return;
    }

    // POST /api/settings
    if (method === "POST" && pathname === "/api/settings") {
      const body = await this.readJsonBody<{
        automaticSync?: boolean;
        autoIngestExternalEdits?: boolean;
        pollIntervalSeconds?: number;
      }>(req);
      this.engine.updateSettings(body);
      this.resetPollTimer();
      const status = await this.engine.getStatusPayload({ includeDiscovery: false });
      this.sendJson(res, 200, status);
      return;
    }

    // POST /api/workspace/save-rendered
    if (method === "POST" && pathname === "/api/workspace/save-rendered") {
      const body = await this.readJsonBody<{
        workspaceId?: string;
        key?: string;
        content?: string;
        scope?: "auto" | "shared" | "override-only";
      }>(req);
      if (!body.workspaceId || !body.key || typeof body.content !== "string") {
        this.sendJson(res, 400, { error: "Missing workspaceId, key, or content." });
        return;
      }
      await this.engine.saveRendered({
        workspaceId: body.workspaceId,
        key: body.key,
        content: body.content,
        scope: body.scope ?? "auto",
      });
      if (this.engine.getConfig().repository && this.engine.getConfig().automaticSync) {
        this.scheduleSync(300);
      }
      const status = await this.engine.getStatusPayload({ includeDiscovery: false });
      this.sendJson(res, 200, { ok: true, status });
      return;
    }

    // POST /api/workspace/save-source
    if (method === "POST" && pathname === "/api/workspace/save-source") {
      const body = await this.readJsonBody<{
        workspaceId?: string;
        kind?: "base" | "override" | "default-override";
        key?: string;
        content?: string;
      }>(req);
      if (!body.workspaceId || !body.kind || typeof body.content !== "string") {
        this.sendJson(res, 400, { error: "Missing workspaceId, kind, or content." });
        return;
      }
      await this.engine.saveSource({
        workspaceId: body.workspaceId,
        kind: body.kind,
        key: body.key,
        content: body.content,
      });
      if (this.engine.getConfig().repository && this.engine.getConfig().automaticSync) {
        this.scheduleSync(300);
      }
      const status = await this.engine.getStatusPayload({ includeDiscovery: false });
      this.sendJson(res, 200, { ok: true, status });
      return;
    }

    // POST /api/projects/add
    if (method === "POST" && pathname === "/api/projects/add") {
      const body = await this.readJsonBody<{ localPath?: string }>(req);
      if (!body.localPath || typeof body.localPath !== "string") {
        this.sendJson(res, 400, { error: "Missing 'localPath'." });
        return;
      }
      await this.engine.addProject(body.localPath);
      this.refreshWatchedPaths();
      if (this.engine.getConfig().repository && this.engine.getConfig().automaticSync) {
        this.scheduleSync(300);
      }
      const status = await this.engine.getStatusPayload();
      this.sendJson(res, 200, { ok: true, status });
      return;
    }

    // POST /api/projects/link
    if (method === "POST" && pathname === "/api/projects/link") {
      const body = await this.readJsonBody<{ slug?: string; localPath?: string }>(req);
      if (!body.slug || !body.localPath) {
        this.sendJson(res, 400, { error: "Missing 'slug' or 'localPath'." });
        return;
      }
      await this.engine.linkProject(body.slug, body.localPath);
      this.refreshWatchedPaths();
      const status = await this.engine.getStatusPayload();
      this.sendJson(res, 200, { ok: true, status });
      return;
    }

    // POST /api/projects/remove
    if (method === "POST" && pathname === "/api/projects/remove") {
      const body = await this.readJsonBody<{ slug?: string; deleteFromRemote?: boolean }>(req);
      if (!body.slug) {
        this.sendJson(res, 400, { error: "Missing 'slug'." });
        return;
      }
      this.engine.removeProject(body.slug, { deleteFromRemote: body.deleteFromRemote });
      this.refreshWatchedPaths();
      const status = await this.engine.getStatusPayload();
      this.sendJson(res, 200, { ok: true, status });
      return;
    }

    // POST /api/conflicts/resolve
    if (method === "POST" && pathname === "/api/conflicts/resolve") {
      const body = await this.readJsonBody<{
        conflictId?: string;
        mode?: "local" | "remote" | "custom" | "hunks";
        content?: string;
        hunkChoices?: Record<string, "local" | "remote" | "both" | string>;
      }>(req);
      if (!body.conflictId || !body.mode) {
        this.sendJson(res, 400, { error: "Missing 'conflictId' or 'mode'." });
        return;
      }
      await this.engine.resolveConflict({
        conflictId: body.conflictId,
        mode: body.mode,
        content: body.content,
        hunkChoices: body.hunkChoices,
      });
      this.refreshWatchedPaths();
      const status = await this.engine.getStatusPayload({ includeDiscovery: false });
      this.sendJson(res, 200, { ok: true, status });
      return;
    }

    // POST /api/skills/sync
    if (method === "POST" && pathname === "/api/skills/sync") {
      const body = await this.readJsonBody<{
        skillName?: string;
        sourceLocationId?: string;
        targetLocationIds?: string[];
      }>(req);
      if (
        !body.skillName ||
        !body.sourceLocationId ||
        !Array.isArray(body.targetLocationIds)
      ) {
        this.sendJson(res, 400, {
          error: "Missing skillName, sourceLocationId, or targetLocationIds.",
        });
        return;
      }
      const synced = this.engine.syncLocalSkill({
        skillName: body.skillName,
        sourceLocationId: body.sourceLocationId,
        targetLocationIds: body.targetLocationIds,
      });
      this.sendJson(res, 200, { ok: true, ...synced });
      return;
    }

    // POST /api/skills/cloud
    if (method === "POST" && pathname === "/api/skills/cloud") {
      const body = await this.readJsonBody<{
        skillName?: string;
        enabled?: boolean;
        sourceLocationId?: string;
        syncNow?: boolean;
      }>(req);
      if (!body.skillName || typeof body.enabled !== "boolean") {
        this.sendJson(res, 400, { error: "Missing 'skillName' or boolean 'enabled'." });
        return;
      }
      if (body.enabled) {
        await this.engine.enableSkillCloudSync({
          skillName: body.skillName,
          sourceLocationId: body.sourceLocationId,
        });
      } else {
        this.engine.disableSkillCloudSync(body.skillName);
      }
      this.refreshWatchedPaths();
      let syncResult = null;
      if (this.engine.getConfig().repository) {
        if (body.syncNow) {
          syncResult = await this.engine.sync();
          this.refreshWatchedPaths();
        } else if (this.engine.getConfig().automaticSync) {
          this.scheduleSync(300);
        }
      }
      const overview = this.engine.getSkillsOverview();
      const status = await this.engine.getStatusPayload({ includeDiscovery: false });
      this.sendJson(res, 200, { ok: true, overview, status, syncResult });
      return;
    }

    this.sendJson(res, 404, { error: `Unknown route: ${method} ${pathname}` });
  }

  private async readJsonBody<T>(req: IncomingMessage): Promise<T> {
    const chunks: Buffer[] = [];
    let total = 0;

    for await (const chunk of req) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
      total += buf.length;
      if (total > MAX_BODY_BYTES) {
        throw new Error("Request body exceeds 2 MB limit.");
      }
      chunks.push(buf);
    }

    if (chunks.length === 0) return {} as T;
    const raw = Buffer.concat(chunks).toString("utf8").trim();
    if (!raw) return {} as T;
    return JSON.parse(raw) as T;
  }

  private sendJson(res: ServerResponse, statusCode: number, data: unknown): void {
    const body = `${JSON.stringify(data)}\n`;
    res.writeHead(statusCode, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(body);
  }
}
