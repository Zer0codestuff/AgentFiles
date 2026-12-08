#!/usr/bin/env node
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isAgentInstalled, resolveGlobalInstructionPath } from "./agents.js";
import { SyncEngine } from "./engine.js";
import { compactHomePath } from "./paths.js";
import { DaemonServer } from "./server.js";
import {
  getServiceStatus,
  installService,
  openUrlInBrowser,
  uninstallService,
} from "./service.js";

const USAGE = `Agent Files v2 (cross-platform macOS + Linux)

Usage:
  agent-files status [--json]
  agent-files sync
  agent-files connect [owner/repo] [--branch main]
  agent-files migrate-v1 [--repo owner/repo] [--from claude,codex,antigravity] [--no-apply]
  agent-files diff [workspaceId] [--ref <key>]
  agent-files render <workspaceId> <key>
  agent-files conflicts
  agent-files resolve <conflictId> --mode local|remote|both
  agent-files projects [list | add <dir> | link <slug> <dir> | remove <slug> [--remote] | scan [--auto-link]]
  agent-files agents
  agent-files skills [list | sync <name> --from <loc> --to <loc1,loc2> | cloud <list|enable|disable> [name] [--from <loc>]]
  agent-files daemon [--port <port>] [--no-watch]
  agent-files service [install | uninstall | status | logs]
  agent-files ui
`;

function parseFlags(argv: string[]): { positional: string[]; flags: Record<string, string | boolean> } {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]!;
    if (token.startsWith("--")) {
      const eq = token.indexOf("=");
      if (eq > 0) {
        flags[token.slice(2, eq)] = token.slice(eq + 1);
      } else {
        const key = token.slice(2);
        const next = argv[i + 1];
        if (next && !next.startsWith("--")) {
          flags[key] = next;
          i += 1;
        } else {
          flags[key] = true;
        }
      }
    } else {
      positional.push(token);
    }
  }
  return { positional, flags };
}

function stringFlag(flags: Record<string, string | boolean>, name: string): string | undefined {
  const val = flags[name];
  return typeof val === "string" ? val : undefined;
}

function isDaemonReachable(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get(
      { hostname: "127.0.0.1", port, path: "/api/status?discover=0", timeout: 800 },
      (res) => {
        res.resume();
        resolve(res.statusCode === 200);
      },
    );
    req.on("error", () => resolve(false));
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
  });
}

function postDaemonJson<T>(port: number, pathname: string, payload: unknown): Promise<T> {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(payload);
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        method: "POST",
        path: pathname,
        timeout: 60_000,
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
          Origin: `http://127.0.0.1:${port}`,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let parsed: unknown = {};
          try {
            parsed = text ? JSON.parse(text) : {};
          } catch {
            parsed = { error: text };
          }
          if ((res.statusCode ?? 500) >= 400) {
            const msg =
              typeof parsed === "object" && parsed !== null && "error" in parsed
                ? String((parsed as { error: unknown }).error)
                : `HTTP ${res.statusCode}`;
            reject(new Error(msg));
            return;
          }
          resolve(parsed as T);
        });
      },
    );
    req.on("error", reject);
    req.on("timeout", () => {
      req.destroy(new Error("Daemon request timed out."));
    });
    req.write(body);
    req.end();
  });
}

function formatLineDiff(hunks: Array<{ oldStart: number; oldCount: number; newStart: number; newCount: number; lines: Array<{ kind: string; text: string }> }>): string {
  const out: string[] = [];
  for (const hunk of hunks) {
    out.push(`@@ -${hunk.oldStart},${hunk.oldCount} +${hunk.newStart},${hunk.newCount} @@`);
    for (const line of hunk.lines) {
      const prefix = line.kind === "added" ? "+" : line.kind === "removed" ? "-" : " ";
      out.push(`${prefix}${line.text}`);
    }
  }
  return out.join("\n");
}

async function main(): Promise<void> {
  const { positional, flags } = parseFlags(process.argv.slice(2));
  const command = positional[0] ?? "help";

  if (command === "help" || command === "-h" || flags["help"]) {
    process.stdout.write(USAGE);
    return;
  }

  const engine = new SyncEngine();

  switch (command) {
    case "status": {
      const status = await engine.getStatusPayload({ includeDiscovery: true });
      if (flags["json"]) {
        process.stdout.write(`${JSON.stringify(status, null, 2)}\n`);
        return;
      }
      process.stdout.write(`Agent Files v${status.version} (${status.platform})\n`);
      process.stdout.write(
        `Repository : ${status.repository ?? "not connected"} (${status.branch})\n`,
      );
      process.stdout.write(
        `Auto sync  : ${status.automaticSync ? "on" : "paused"} | Auto ingest external edits: ${status.autoIngestExternalEdits ? "on" : "off"}\n`,
      );
      process.stdout.write(`Last sync  : ${status.lastSyncedAt ?? "never"}\n`);
      if (status.lastError) {
        process.stdout.write(`Last error : ${status.lastError}\n`);
      }
      process.stdout.write(`Conflicts  : ${status.conflictCount}\n\n`);

      for (const ws of status.workspaces) {
        process.stdout.write(`[${ws.name}] (${ws.id})\n`);
        for (const t of ws.targets) {
          if (ws.kind === "global" && !t.installed) continue;
          const loc = t.path
            ? compactHomePath(t.path, engine.paths.homeDir)
            : (t.settingsRulesLocation ?? "copy-only");
          process.stdout.write(`  - ${t.title.padEnd(13)} ${t.status.padEnd(16)} ${loc}\n`);
        }
      }
      if (status.syncedSkills.length > 0) {
        process.stdout.write("\n[Synced Skills]\n");
        for (const skillName of status.syncedSkills) {
          const hasConflict = status.skillConflicts.some(
            (c) => c.workspaceId === `skill:${skillName}`,
          );
          const stateLabel = hasConflict ? "conflict" : "synced";
          process.stdout.write(`  - ${skillName.padEnd(20)} ${stateLabel.padEnd(10)} ~/.agents/skills/${skillName}\n`);
        }
      }
      if (status.discoveredProjects.length > 0) {
        process.stdout.write("\nAuto-discovered local clones ready to link:\n");
        for (const d of status.discoveredProjects) {
          process.stdout.write(`  - ${d.name} (${d.slug}) -> ${d.localPath}\n`);
        }
      }
      return;
    }

    case "sync": {
      const port = engine.getConfig().port;
      const useDaemon = !process.env["AGENT_FILES_HOME"] && (await isDaemonReachable(port));
      const res = useDaemon
        ? await postDaemonJson<Awaited<ReturnType<typeof engine.sync>>>(port, "/api/sync", {})
        : await engine.sync();
      if (flags["json"]) {
        process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
        if (res.error) process.exitCode = 1;
        return;
      }
      if (res.error) {
        process.stderr.write(`Sync failed: ${res.error}\n`);
        process.exitCode = 1;
        return;
      }
      process.stdout.write(
        `Sync complete (pulled=${res.pulled}, pushed=${res.pushed}, ingested=${res.ingestedTargets.length}, updated=${res.updatedTargets.length}, conflicts=${res.conflicts.length})\n`,
      );
      return;
    }

    case "connect": {
      const repo = positional[1] ?? "agent-files-sync";
      const branch = stringFlag(flags, "branch") ?? "main";
      const res = await engine.connect(repo, branch);
      if (res.error) {
        process.stderr.write(`${res.error}\n`);
        process.exitCode = 1;
        return;
      }
      process.stdout.write(
        `Connected and synced with ${engine.getConfig().repository} (${branch}).\n`,
      );
      return;
    }

    case "migrate-v1": {
      const repo = stringFlag(flags, "repo");
      const branch = stringFlag(flags, "branch");
      const fromRaw = stringFlag(flags, "from");
      const fromKeys = fromRaw
        ? fromRaw
            .split(",")
            .map((k) => k.trim())
            .filter(Boolean)
        : undefined;
      const applyToInstalled = !Boolean(flags["no-apply"]);
      const res = await engine.migrateFromV1({
        repository: repo,
        branch,
        fromKeys,
        applyToInstalled,
      });
      if (res.error) {
        process.stderr.write(`Migration failed: ${res.error}\n`);
        process.exitCode = 1;
        return;
      }
      process.stdout.write(
        `Migrated to Agent Files v2 cleanly (pushed=${res.pushed}, updated=${res.updatedTargets.join(", ") || "none"}).\n`,
      );
      return;
    }

    case "diff": {
      const workspaceId = positional[1] ?? "global";
      const ref = stringFlag(flags, "ref");
      const diff = engine.computeDiffs(workspaceId, ref);
      process.stdout.write(`Reference: ${diff.reference}\n`);
      for (const comp of diff.comparisons) {
        if (comp.identical) {
          process.stdout.write(`  = ${comp.title} (identical)\n`);
        } else {
          process.stdout.write(
            `\n--- ${diff.reference}\n+++ ${comp.title} (+${comp.additions} -${comp.deletions})\n`,
          );
          process.stdout.write(`${formatLineDiff(comp.hunks)}\n`);
        }
      }
      return;
    }

    case "render": {
      const workspaceId = positional[1] ?? "global";
      const key = positional[2];
      if (!key) {
        process.stderr.write("Usage: agent-files render <workspaceId> <key>\n");
        process.exitCode = 2;
        return;
      }
      const status = await engine.getStatusPayload({ includeDiscovery: false });
      const ws = status.workspaces.find((w) => w.id === workspaceId || w.slug === workspaceId);
      const target = ws?.targets.find((t) => t.key === key);
      if (!target) {
        process.stderr.write(`Target '${key}' not found in '${workspaceId}'.\n`);
        process.exitCode = 1;
        return;
      }
      process.stdout.write(target.renderedContent);
      return;
    }

    case "conflicts": {
      const conflicts = engine.getState().conflicts;
      if (conflicts.length === 0) {
        process.stdout.write("No active conflicts.\n");
        return;
      }
      for (const c of conflicts) {
        process.stdout.write(
          `- ${c.id} (${c.source}, ${c.hunks.length} hunk(s)) detected ${c.detectedAt}\n`,
        );
      }
      return;
    }

    case "resolve": {
      const conflictId = positional[1];
      const modeRaw = stringFlag(flags, "mode");
      if (!conflictId || !modeRaw) {
        process.stderr.write("Usage: agent-files resolve <conflictId> --mode local|remote|both\n");
        process.exitCode = 2;
        return;
      }
      if (modeRaw === "local" || modeRaw === "remote") {
        await engine.resolveConflict({ conflictId, mode: modeRaw });
      } else if (modeRaw === "both") {
        const conflict = engine.getState().conflicts.find((c) => c.id === conflictId);
        if (!conflict) {
          process.stderr.write(`Conflict not found: ${conflictId}\n`);
          process.exitCode = 1;
          return;
        }
        const hunkChoices: Record<string, "both"> = {};
        for (const h of conflict.hunks) hunkChoices[h.id] = "both";
        await engine.resolveConflict({ conflictId, mode: "hunks", hunkChoices });
      } else {
        process.stderr.write("Invalid --mode. Use local, remote, or both.\n");
        process.exitCode = 2;
        return;
      }
      process.stdout.write(`Resolved conflict ${conflictId}.\n`);
      return;
    }

    case "projects": {
      const sub = positional[1] ?? "list";
      if (sub === "list") {
        const status = await engine.getStatusPayload({ includeDiscovery: true });
        const linked = status.workspaces.filter((w) => w.kind === "project");
        process.stdout.write("Linked projects:\n");
        if (linked.length === 0) process.stdout.write("  (none)\n");
        for (const p of linked) {
          process.stdout.write(`  - ${p.name} (${p.slug}) -> ${p.localRootPath ?? ""}\n`);
        }
        if (status.pendingProjects.length > 0) {
          process.stdout.write("\nPending synced projects:\n");
          for (const p of status.pendingProjects) {
            process.stdout.write(`  - ${p.name} (${p.slug}) [${p.remoteCanonicalKey ?? "no remote"}]\n`);
          }
        }
        return;
      }
      if (sub === "add") {
        const dir = positional[2] ?? process.cwd();
        const entry = await engine.addProject(dir);
        process.stdout.write(`Added project '${entry.name}' (${entry.slug}).\n`);
        return;
      }
      if (sub === "link") {
        const slug = positional[2];
        const dir = positional[3];
        if (!slug || !dir) {
          process.stderr.write("Usage: agent-files projects link <slug> <dir>\n");
          process.exitCode = 2;
          return;
        }
        await engine.linkProject(slug, dir);
        process.stdout.write(`Linked ${slug} -> ${path.resolve(dir)}.\n`);
        return;
      }
      if (sub === "remove") {
        const slug = positional[2];
        if (!slug) {
          process.stderr.write("Usage: agent-files projects remove <slug> [--remote]\n");
          process.exitCode = 2;
          return;
        }
        engine.removeProject(slug, { deleteFromRemote: Boolean(flags["remote"]) });
        process.stdout.write(`Removed project ${slug}.\n`);
        return;
      }
      if (sub === "scan") {
        const found = await engine.discoverUnlinkedProjects();
        if (found.length === 0) {
          process.stdout.write("No unlinked matching repositories found.\n");
          return;
        }
        for (const match of found) {
          process.stdout.write(`Found ${match.name} (${match.slug}) at ${match.localPath}\n`);
          if (flags["auto-link"]) {
            await engine.linkProject(match.slug, match.localPath);
            process.stdout.write(`  -> linked\n`);
          }
        }
        return;
      }
      process.stderr.write(`Unknown projects subcommand: ${sub}\n`);
      process.exitCode = 2;
      return;
    }

    case "agents": {
      for (const agent of engine.getRegistry()) {
        const installed = isAgentInstalled(agent, engine.paths.homeDir);
        const filePath = resolveGlobalInstructionPath(agent, engine.paths.homeDir);
        const loc = filePath
          ? compactHomePath(filePath, engine.paths.homeDir)
          : (agent.settingsRulesLocation ?? "copy-only");
        process.stdout.write(
          `${installed ? "*" : " "} ${agent.key.padEnd(13)} ${agent.title.padEnd(14)} ${loc}\n`,
        );
      }
      return;
    }

    case "skills": {
      const sub = positional[1] ?? "list";
      if (sub === "list") {
        const { skills } = engine.getSkillsOverview();
        if (skills.length === 0) {
          process.stdout.write("No local or synced skills discovered.\n");
          return;
        }
        for (const skill of skills) {
          const locs = Object.keys(skill.installations).join(", ") || "cloud-only";
          const tags: string[] = [skill.state];
          if (skill.cloudSynced) tags.push("cloud");
          if (skill.systemLinked) tags.push("system");
          process.stdout.write(`- ${skill.name.padEnd(24)} [${tags.join(", ")}] (${locs})\n`);
        }
        return;
      }
      if (sub === "sync") {
        const name = positional[2];
        const fromLoc = stringFlag(flags, "from");
        const toRaw = stringFlag(flags, "to");
        if (!name || !fromLoc || !toRaw) {
          process.stderr.write("Usage: agent-files skills sync <name> --from <loc> --to <loc1,loc2>\n");
          process.exitCode = 2;
          return;
        }
        const targetLocationIds = toRaw
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        const res = engine.syncLocalSkill({
          skillName: name,
          sourceLocationId: fromLoc,
          targetLocationIds,
        });
        process.stdout.write(
          `Synced local skill '${name}' -> ${res.updatedLocations.join(", ") || "already up to date"}.\n`,
        );
        return;
      }
      if (sub === "cloud") {
        const action = positional[2] ?? "list";
        if (action === "list") {
          const synced = engine.listRepoSyncedSkills();
          if (synced.length === 0) {
            process.stdout.write("No skills enabled for cross-machine sync.\n");
            return;
          }
          for (const skillName of synced) {
            process.stdout.write(`- ${skillName}\n`);
          }
          return;
        }
        if (action === "enable") {
          const name = positional[3];
          if (!name) {
            process.stderr.write("Usage: agent-files skills cloud enable <name> [--from <loc>]\n");
            process.exitCode = 2;
            return;
          }
          const fromLoc = stringFlag(flags, "from");
          const port = engine.getConfig().port;
          const useDaemon = !process.env["AGENT_FILES_HOME"] && (await isDaemonReachable(port));
          if (useDaemon) {
            const resp = await postDaemonJson<{
              syncResult?: { pushed?: boolean; error?: string | null } | null;
            }>(port, "/api/skills/cloud", {
              skillName: name,
              enabled: true,
              sourceLocationId: fromLoc,
              syncNow: true,
            });
            if (resp.syncResult?.error) {
              process.stderr.write(
                `Enabled cloud sync for '${name}', but push failed: ${resp.syncResult.error}\n`,
              );
              process.exitCode = 1;
              return;
            }
            process.stdout.write(
              `Enabled cross-machine sync for '${name}' (pushed=${Boolean(resp.syncResult?.pushed)}).\n`,
            );
            return;
          }
          const enabled = await engine.enableSkillCloudSync({
            skillName: name,
            sourceLocationId: fromLoc,
          });
          if (engine.getConfig().repository) {
            const syncRes = await engine.sync();
            if (syncRes.error) {
              process.stderr.write(`Enabled cloud sync for '${name}', but push failed: ${syncRes.error}\n`);
              process.exitCode = 1;
              return;
            }
            process.stdout.write(
              `Enabled cross-machine sync for '${name}' from ${enabled.sourceLocationId} (pushed=${syncRes.pushed}).\n`,
            );
          } else {
            process.stdout.write(
              `Enabled cross-machine sync for '${name}' from ${enabled.sourceLocationId} (connect a sync repo to push).\n`,
            );
          }
          return;
        }
        if (action === "disable") {
          const name = positional[3];
          if (!name) {
            process.stderr.write("Usage: agent-files skills cloud disable <name>\n");
            process.exitCode = 2;
            return;
          }
          const port = engine.getConfig().port;
          const useDaemon = !process.env["AGENT_FILES_HOME"] && (await isDaemonReachable(port));
          if (useDaemon) {
            const resp = await postDaemonJson<{
              syncResult?: { pushed?: boolean; error?: string | null } | null;
            }>(port, "/api/skills/cloud", {
              skillName: name,
              enabled: false,
              syncNow: true,
            });
            if (resp.syncResult?.error) {
              process.stderr.write(
                `Disabled cloud sync for '${name}', but push failed: ${resp.syncResult.error}\n`,
              );
              process.exitCode = 1;
              return;
            }
            process.stdout.write(
              `Disabled cross-machine sync for '${name}' (local files preserved, pushed=${Boolean(resp.syncResult?.pushed)}).\n`,
            );
            return;
          }
          engine.disableSkillCloudSync(name);
          if (engine.getConfig().repository) {
            const syncRes = await engine.sync();
            if (syncRes.error) {
              process.stderr.write(`Disabled cloud sync for '${name}', but push failed: ${syncRes.error}\n`);
              process.exitCode = 1;
              return;
            }
            process.stdout.write(
              `Disabled cross-machine sync for '${name}' (local files preserved, pushed=${syncRes.pushed}).\n`,
            );
          } else {
            process.stdout.write(
              `Disabled cross-machine sync for '${name}' (local files preserved).\n`,
            );
          }
          return;
        }
        process.stderr.write(
          `Unknown skills cloud subcommand: ${action}\nUsage: agent-files skills cloud <list|enable|disable> [name] [--from <loc>]\n`,
        );
        process.exitCode = 2;
        return;
      }
      process.stderr.write(`Unknown skills subcommand: ${sub}\n`);
      process.exitCode = 2;
      return;
    }

    case "daemon": {
      const portRaw = stringFlag(flags, "port");
      const port = portRaw ? Number.parseInt(portRaw, 10) : undefined;
      const server = new DaemonServer({
        port,
        enableWatcher: !Boolean(flags["no-watch"]),
        enablePolling: true,
      });
      const started = await server.start();
      process.stdout.write(`Agent Files daemon listening on ${started.url} (pid ${process.pid})\n`);

      const shutdown = async (): Promise<void> => {
        await server.stop();
        process.exit(0);
      };
      process.on("SIGINT", () => {
        void shutdown();
      });
      process.on("SIGTERM", () => {
        void shutdown();
      });
      return;
    }

    case "service": {
      const sub = positional[1] ?? "status";
      const cliPath = fileURLToPath(import.meta.url);
      if (sub === "install") {
        const res = await installService({
          nodePath: process.execPath,
          cliPath,
          homeDir: engine.paths.homeDir,
          port: engine.getConfig().port,
          logFile: engine.paths.logFile,
          pathEnv: process.env["PATH"],
        });
        process.stdout.write(`${res.message}\n`);
        process.stdout.write(`Service file: ${res.serviceFile}\n`);
        if (res.desktopFile) {
          process.stdout.write(`Desktop file: ${res.desktopFile}\n`);
        }
        return;
      }
      if (sub === "uninstall") {
        const res = await uninstallService(engine.paths.homeDir);
        process.stdout.write(`${res.message}\n`);
        return;
      }
      if (sub === "status") {
        const res = await getServiceStatus(engine.paths.homeDir);
        const reachable = await isDaemonReachable(engine.getConfig().port);
        process.stdout.write(`Platform : ${res.platform}\n`);
        process.stdout.write(`Installed: ${res.installed}\n`);
        process.stdout.write(`Running  : ${res.running || reachable}\n`);
        process.stdout.write(`File     : ${res.serviceFile}\n`);
        process.stdout.write(`Detail   : ${res.detail}\n`);
        return;
      }
      if (sub === "logs") {
        if (fs.existsSync(engine.paths.logFile)) {
          const content = fs.readFileSync(engine.paths.logFile, "utf8");
          const tail = content.split("\n").slice(-60).join("\n");
          process.stdout.write(`${tail}\n`);
        } else {
          process.stdout.write(`No daemon log yet at ${engine.paths.logFile}\n`);
        }
        return;
      }
      process.stderr.write(`Unknown service subcommand: ${sub}\n`);
      process.exitCode = 2;
      return;
    }

    case "ui": {
      const port = engine.getConfig().port;
      const url = `http://127.0.0.1:${port}`;
      if (await isDaemonReachable(port)) {
        await openUrlInBrowser(url);
        process.stdout.write(`Opened ${url}\n`);
        return;
      }
      // Daemon not running yet: start in-process and open browser.
      const server = new DaemonServer({ port, enableWatcher: true, enablePolling: true });
      const started = await server.start();
      process.stdout.write(`Started Agent Files UI on ${started.url} (Ctrl+C to stop)\n`);
      await openUrlInBrowser(started.url);
      const shutdown = async (): Promise<void> => {
        await server.stop();
        process.exit(0);
      };
      process.on("SIGINT", () => {
        void shutdown();
      });
      process.on("SIGTERM", () => {
        void shutdown();
      });
      return;
    }

    default:
      process.stderr.write(`Unknown command: ${command}\n\n${USAGE}`);
      process.exitCode = 2;
  }
}

void main().catch((err: unknown) => {
  const msg = err instanceof Error ? err.message : String(err);
  process.stderr.write(`Error: ${msg}\n`);
  process.exit(1);
});
