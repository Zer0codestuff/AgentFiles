import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { atomicWriteFile } from "../src/paths.js";
import { DaemonServer } from "../src/server.js";

const tmpDirs: string[] = [];
const activeServers: DaemonServer[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

function httpRequest(options: {
  port: number;
  method?: string;
  path: string;
  headers?: Record<string, string>;
  body?: string;
}): Promise<{ statusCode: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port: options.port,
        method: options.method ?? "GET",
        path: options.path,
        headers: options.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        res.on("end", () => {
          resolve({
            statusCode: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      },
    );
    req.on("error", reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}

afterEach(async () => {
  while (activeServers.length > 0) {
    const srv = activeServers.pop()!;
    await srv.stop();
  }
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors.
    }
  }
});

describe("DaemonServer HTTP + SSE + Security", () => {
  it("serves offline dashboard HTML, status API, diff API, save endpoints, and SSE", async () => {
    const home = makeTempDir("af-srv-");
    atomicWriteFile(path.join(home, ".codex", "AGENTS.md"), "# Defaults\n- Rule A\n");
    atomicWriteFile(path.join(home, ".claude", "CLAUDE.md"), "# Defaults\n- Rule A\n- Claude only\n");

    const server = new DaemonServer({
      homeDir: home,
      port: 0,
      enableWatcher: false,
      enablePolling: false,
    });
    activeServers.push(server);
    const { port } = await server.start();
    server.engine.initializeLocalFromDisk();

    // Dashboard HTML is offline and free of em dashes.
    const htmlRes = await httpRequest({ port, path: "/" });
    assert.equal(htmlRes.statusCode, 200);
    assert.match(htmlRes.body, /<!doctype html>/i);
    assert.equal(/<(?:script|link)\b[^>]+(?:src|href)\s*=\s*["']https?:\/\//i.test(htmlRes.body), false);
    assert.equal(htmlRes.body.includes("\u2014"), false);

    // Status API
    const statusRes = await httpRequest({ port, path: "/api/status?discover=0" });
    assert.equal(statusRes.statusCode, 200);
    const statusJson = JSON.parse(statusRes.body) as { workspaces: Array<{ id: string }> };
    assert.equal(statusJson.workspaces[0]?.id, "global");

    // Diff API
    const diffRes = await httpRequest({ port, path: "/api/diff?workspaceId=global&reference=codex" });
    assert.equal(diffRes.statusCode, 200);
    const diffJson = JSON.parse(diffRes.body) as {
      reference: string;
      comparisons: Array<{ key: string; additions: number }>;
    };
    assert.equal(diffJson.reference, "codex");
    assert.ok(diffJson.comparisons.some((c) => c.key === "claude" && c.additions >= 1));

    // Save rendered API
    const saveRes = await httpRequest({
      port,
      method: "POST",
      path: "/api/workspace/save-rendered",
      headers: {
        "Content-Type": "application/json",
        Origin: `http://127.0.0.1:${port}`,
      },
      body: JSON.stringify({
        workspaceId: "global",
        key: "codex",
        content: "# Defaults\n- Rule A\n- Rule B\n",
        scope: "auto",
      }),
    });
    assert.equal(saveRes.statusCode, 200);
    assert.ok(
      fs.readFileSync(path.join(home, ".claude", "CLAUDE.md"), "utf8").includes("- Rule B"),
    );

    // SSE stream emits initial status event.
    const sseChunk = await new Promise<string>((resolve, reject) => {
      const req = http.get(
        { hostname: "127.0.0.1", port, path: "/api/events" },
        (res) => {
          assert.equal(res.statusCode, 200);
          let buf = "";
          res.on("data", (chunk) => {
            buf += chunk.toString("utf8");
            if (buf.includes("event: status") && buf.includes("\n\n")) {
              req.destroy();
              resolve(buf);
            }
          });
        },
      );
      req.on("error", (err) => {
        if ((err as NodeJS.ErrnoException).code === "ECONNRESET") return;
        reject(err);
      });
    });
    assert.ok(sseChunk.includes("event: status"));
  });

  it("blocks invalid Host headers and cross-origin POST requests (DNS rebinding / CSRF)", async () => {
    const home = makeTempDir("af-sec-");
    const server = new DaemonServer({
      homeDir: home,
      port: 0,
      enableWatcher: false,
      enablePolling: false,
    });
    activeServers.push(server);
    const { port } = await server.start();

    const badHost = await httpRequest({
      port,
      path: "/api/status",
      headers: { Host: "evil.example.com:47821" },
    });
    assert.equal(badHost.statusCode, 403);

    const badOrigin = await httpRequest({
      port,
      method: "POST",
      path: "/api/settings",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://attacker.example",
      },
      body: JSON.stringify({ automaticSync: false }),
    });
    assert.equal(badOrigin.statusCode, 403);
  });

  it("exposes /api/skills/cloud and /api/skills/doc?locationId=cloud cleanly", async () => {
    const home = makeTempDir("af-srv-skills-");
    atomicWriteFile(path.join(home, ".codex", "AGENTS.md"), "# Defaults\n");
    atomicWriteFile(
      path.join(home, ".agents", "skills", "mysquad", "SKILL.md"),
      "---\nname: mysquad\ndescription: Squad orchestrator\n---\n# MySquad\n",
    );

    const server = new DaemonServer({
      homeDir: home,
      port: 0,
      enableWatcher: false,
      enablePolling: false,
    });
    activeServers.push(server);
    const { port } = await server.start();
    server.engine.initializeLocalFromDisk();

    const enableRes = await httpRequest({
      port,
      method: "POST",
      path: "/api/skills/cloud",
      headers: {
        "Content-Type": "application/json",
        Origin: `http://127.0.0.1:${port}`,
      },
      body: JSON.stringify({ skillName: "mysquad", enabled: true }),
    });
    assert.equal(enableRes.statusCode, 200);
    const enableJson = JSON.parse(enableRes.body) as {
      ok: boolean;
      status: { syncedSkills: string[] };
      overview: { skills: Array<{ name: string; cloudSynced: boolean }> };
    };
    assert.equal(enableJson.ok, true);
    assert.deepEqual(enableJson.status.syncedSkills, ["mysquad"]);
    assert.equal(enableJson.overview.skills.find((s) => s.name === "mysquad")?.cloudSynced, true);

    const cloudDocRes = await httpRequest({
      port,
      path: "/api/skills/doc?locationId=cloud&name=mysquad",
    });
    assert.equal(cloudDocRes.statusCode, 200);
    assert.match(JSON.parse(cloudDocRes.body).content, /# MySquad/);

    const disableRes = await httpRequest({
      port,
      method: "POST",
      path: "/api/skills/cloud",
      headers: {
        "Content-Type": "application/json",
        Origin: `http://127.0.0.1:${port}`,
      },
      body: JSON.stringify({ skillName: "mysquad", enabled: false }),
    });
    assert.equal(disableRes.statusCode, 200);
    const disableJson = JSON.parse(disableRes.body) as { status: { syncedSkills: string[] } };
    assert.deepEqual(disableJson.status.syncedSkills, []);
    // Local skill file preserved after disabling cloud sync.
    assert.equal(fs.existsSync(path.join(home, ".agents", "skills", "mysquad", "SKILL.md")), true);
  });
});
