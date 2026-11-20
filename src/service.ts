import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { atomicWriteFile, detectPlatform, ensureDir } from "./paths.js";
import type { PlatformKind } from "./types.js";

export const LAUNCHD_LABEL = "com.zer0codestuff.agent-files";
export const SYSTEMD_SERVICE_NAME = "agent-files.service";
export const DESKTOP_ENTRY_NAME = "agent-files.desktop";

export interface ServiceOptions {
  nodePath: string;
  cliPath: string;
  homeDir: string;
  port: number;
  logFile: string;
  pathEnv?: string;
}

export interface DesktopEntryOptions {
  port: number;
  iconPath?: string;
  browserExec?: string;
}

export interface InstallServiceResult {
  platform: PlatformKind;
  serviceFile: string;
  desktopFile?: string;
  started: boolean;
  message: string;
}

export interface UninstallServiceResult {
  platform: PlatformKind;
  removed: string[];
  message: string;
}

export interface ServiceStatusResult {
  platform: PlatformKind;
  installed: boolean;
  running: boolean;
  serviceFile: string;
  detail: string;
}

export function launchdPlistPath(homeDir: string): string {
  return path.join(homeDir, "Library", "LaunchAgents", `${LAUNCHD_LABEL}.plist`);
}

export function systemdUnitPath(homeDir: string): string {
  return path.join(homeDir, ".config", "systemd", "user", SYSTEMD_SERVICE_NAME);
}

export function desktopEntryPath(homeDir: string): string {
  return path.join(homeDir, ".local", "share", "applications", DESKTOP_ENTRY_NAME);
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function stripNewlines(value: string): string {
  return value.replace(/[\r\n]+/g, " ");
}

function buildServicePathEnv(opts: ServiceOptions): string {
  const nodeDir = path.dirname(opts.nodePath);
  const candidates: string[] = [];

  if (nodeDir && nodeDir !== ".") {
    candidates.push(nodeDir);
  }
  candidates.push(
    "/opt/homebrew/bin",
    "/usr/local/bin",
    path.join(opts.homeDir, ".local", "bin"),
    "/usr/bin",
    "/bin",
  );

  if (opts.pathEnv) {
    for (const part of opts.pathEnv.split(":")) {
      const trimmed = part.trim();
      if (trimmed) {
        candidates.push(trimmed);
      }
    }
  }

  const seen = new Set<string>();
  const deduped: string[] = [];
  for (const entry of candidates) {
    if (!entry || seen.has(entry)) continue;
    seen.add(entry);
    deduped.push(entry);
  }
  return deduped.join(":");
}

function quoteSystemdArg(arg: string): string {
  const cleaned = stripNewlines(arg).replace(/%/g, "%%");
  if (/[\s"'\\;$`]/.test(cleaned) || cleaned.length === 0) {
    const escaped = cleaned.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    return `"${escaped}"`;
  }
  return cleaned;
}

function escapeSystemdEnvValue(value: string): string {
  return stripNewlines(value)
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/%/g, "%%");
}

/**
 * Generates a macOS launchd LaunchAgent XML plist for running the Agent Files daemon.
 */
export function generateLaunchdPlist(opts: ServiceOptions): string {
  const pathValue = buildServicePathEnv(opts);
  const args = [opts.nodePath, opts.cliPath, "daemon"];

  const argsXml = args
    .map((arg) => `      <string>${escapeXml(arg)}</string>`)
    .join("\n");

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    "  <dict>",
    "    <key>Label</key>",
    `    <string>${escapeXml(LAUNCHD_LABEL)}</string>`,
    "    <key>ProgramArguments</key>",
    "    <array>",
    argsXml,
    "    </array>",
    "    <key>RunAtLoad</key>",
    "    <true/>",
    "    <key>KeepAlive</key>",
    "    <true/>",
    "    <key>StandardOutPath</key>",
    `    <string>${escapeXml(opts.logFile)}</string>`,
    "    <key>StandardErrorPath</key>",
    `    <string>${escapeXml(opts.logFile)}</string>`,
    "    <key>EnvironmentVariables</key>",
    "    <dict>",
    "      <key>HOME</key>",
    `      <string>${escapeXml(opts.homeDir)}</string>`,
    "      <key>PATH</key>",
    `      <string>${escapeXml(pathValue)}</string>`,
    "    </dict>",
    "  </dict>",
    "</plist>",
    "",
  ].join("\n");
}

/**
 * Generates a Linux systemd --user service unit for running the Agent Files daemon.
 */
export function generateSystemdUnit(opts: ServiceOptions): string {
  const pathValue = buildServicePathEnv(opts);
  const execStart = [opts.nodePath, opts.cliPath, "daemon"]
    .map(quoteSystemdArg)
    .join(" ");
  const escapedLog = stripNewlines(opts.logFile).replace(/%/g, "%%");

  return [
    "[Unit]",
    "Description=Agent Files instruction sync daemon",
    "After=network-online.target",
    "Wants=network-online.target",
    "",
    "[Service]",
    "Type=simple",
    `ExecStart=${execStart}`,
    "Restart=on-failure",
    "RestartSec=5",
    `Environment="PATH=${escapeSystemdEnvValue(pathValue)}"`,
    `Environment="HOME=${escapeSystemdEnvValue(opts.homeDir)}"`,
    `StandardOutput=append:${escapedLog}`,
    `StandardError=append:${escapedLog}`,
    "",
    "[Install]",
    "WantedBy=default.target",
    "",
  ].join("\n");
}

/**
 * Generates a FreeDesktop .desktop entry for opening the local Agent Files Web UI
 * from Linux desktop launchers (Omarchy, Hyprland, GNOME, KDE, rofi, walker).
 */
export function generateDesktopEntry(opts: DesktopEntryOptions): string {
  const url = `http://127.0.0.1:${opts.port}`;
  let execLine: string;

  if (opts.browserExec && opts.browserExec.trim().length > 0) {
    const cleanExec = stripNewlines(opts.browserExec.trim());
    if (cleanExec.includes("{url}")) {
      execLine = cleanExec.replaceAll("{url}", url);
    } else if (cleanExec.includes("%u") || cleanExec.includes("%U")) {
      execLine = cleanExec.replace(/%[uU]/g, url);
    } else if (cleanExec.endsWith("=")) {
      execLine = `${cleanExec}${url}`;
    } else {
      execLine = `${cleanExec} ${url}`;
    }
  } else {
    execLine = `xdg-open ${url}`;
  }

  const lines = [
    "[Desktop Entry]",
    "Version=1.0",
    "Type=Application",
    "Name=Agent Files",
    "Comment=Sync agent instruction files across agents and computers",
    `Exec=${execLine}`,
    "Terminal=false",
    "Categories=Development;Utility;",
    "StartupNotify=true",
  ];

  if (opts.iconPath && opts.iconPath.trim().length > 0) {
    lines.push(`Icon=${stripNewlines(opts.iconPath.trim())}`);
  }

  return `${lines.join("\n")}\n`;
}

interface CommandResult {
  ok: boolean;
  code: number | null;
  stdout: string;
  stderr: string;
}

function runCommand(cmd: string, args: string[], timeoutMs = 10_000): Promise<CommandResult> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs }, (err, stdout, stderr) => {
      if (!err) {
        resolve({ ok: true, code: 0, stdout: String(stdout), stderr: String(stderr) });
        return;
      }
      const code =
        typeof (err as NodeJS.ErrnoException & { code?: number | string }).code === "number"
          ? ((err as unknown as { code: number }).code)
          : null;
      resolve({
        ok: false,
        code,
        stdout: String(stdout ?? ""),
        stderr: String(stderr ?? err.message),
      });
    });
  });
}

function currentUid(): number | null {
  return typeof process.getuid === "function" ? process.getuid() : null;
}

/**
 * Installs and starts the OS background service for Agent Files on macOS (launchd)
 * or Linux (systemd --user + FreeDesktop .desktop entry).
 */
export async function installService(
  opts: ServiceOptions & { iconPath?: string },
): Promise<InstallServiceResult> {
  const platform = detectPlatform();

  if (platform === "macos") {
    const serviceFile = launchdPlistPath(opts.homeDir);
    ensureDir(path.dirname(opts.logFile));
    ensureDir(path.dirname(serviceFile));
    atomicWriteFile(serviceFile, generateLaunchdPlist(opts), { preserveSymlink: false });

    const uid = currentUid();
    let started = false;
    let message = `Installed launchd agent at ${serviceFile}`;

    if (uid !== null) {
      const domain = `gui/${uid}`;
      await runCommand("launchctl", ["bootout", domain, serviceFile]);
      const bootstrap = await runCommand("launchctl", ["bootstrap", domain, serviceFile]);
      if (bootstrap.ok) {
        started = true;
        message = `Installed and started launchd agent (${LAUNCHD_LABEL})`;
      } else {
        await runCommand("launchctl", ["unload", serviceFile]);
        const load = await runCommand("launchctl", ["load", "-w", serviceFile]);
        started = load.ok;
        message = load.ok
          ? `Installed and loaded launchd agent (${LAUNCHD_LABEL})`
          : `Installed plist at ${serviceFile}, but launchctl failed: ${(load.stderr || bootstrap.stderr).trim()}`;
      }
    } else {
      await runCommand("launchctl", ["unload", serviceFile]);
      const load = await runCommand("launchctl", ["load", "-w", serviceFile]);
      started = load.ok;
      message = load.ok
        ? `Installed and loaded launchd agent (${LAUNCHD_LABEL})`
        : `Installed plist at ${serviceFile}, but launchctl failed: ${load.stderr.trim()}`;
    }

    return { platform, serviceFile, started, message };
  }

  if (platform === "linux") {
    const serviceFile = systemdUnitPath(opts.homeDir);
    const desktopFile = desktopEntryPath(opts.homeDir);

    ensureDir(path.dirname(opts.logFile));
    ensureDir(path.dirname(serviceFile));
    ensureDir(path.dirname(desktopFile));

    atomicWriteFile(serviceFile, generateSystemdUnit(opts), { preserveSymlink: false });
    atomicWriteFile(
      desktopFile,
      generateDesktopEntry({ port: opts.port, iconPath: opts.iconPath }),
      { preserveSymlink: false },
    );

    const reload = await runCommand("systemctl", ["--user", "daemon-reload"]);
    const enable = reload.ok
      ? await runCommand("systemctl", ["--user", "enable", "--now", SYSTEMD_SERVICE_NAME])
      : reload;

    await runCommand("update-desktop-database", [path.dirname(desktopFile)]);

    const started = enable.ok;
    const message = started
      ? `Installed and started systemd user service (${SYSTEMD_SERVICE_NAME}) and desktop launcher`
      : `Installed unit and desktop entry, but systemctl failed: ${enable.stderr.trim()}`;

    return { platform, serviceFile, desktopFile, started, message };
  }

  return {
    platform,
    serviceFile: "",
    started: false,
    message: "Background service installation is only supported on macOS and Linux.",
  };
}

/**
 * Stops and removes the OS background service (and Linux .desktop launcher if present).
 */
export async function uninstallService(homeDir: string): Promise<UninstallServiceResult> {
  const platform = detectPlatform();
  const removed: string[] = [];

  if (platform === "macos") {
    const serviceFile = launchdPlistPath(homeDir);
    const uid = currentUid();
    if (uid !== null) {
      await runCommand("launchctl", ["bootout", `gui/${uid}`, serviceFile]);
    }
    await runCommand("launchctl", ["unload", serviceFile]);

    if (fs.existsSync(serviceFile)) {
      fs.unlinkSync(serviceFile);
      removed.push(serviceFile);
    }

    return {
      platform,
      removed,
      message:
        removed.length > 0
          ? `Unloaded and removed launchd agent (${LAUNCHD_LABEL})`
          : `Launchd agent was not installed (${LAUNCHD_LABEL})`,
    };
  }

  if (platform === "linux") {
    const serviceFile = systemdUnitPath(homeDir);
    const desktopFile = desktopEntryPath(homeDir);

    await runCommand("systemctl", ["--user", "disable", "--now", SYSTEMD_SERVICE_NAME]);

    for (const filePath of [serviceFile, desktopFile]) {
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
        removed.push(filePath);
      }
    }

    await runCommand("systemctl", ["--user", "daemon-reload"]);

    return {
      platform,
      removed,
      message:
        removed.length > 0
          ? `Disabled and removed systemd user service (${SYSTEMD_SERVICE_NAME})`
          : `Systemd user service was not installed (${SYSTEMD_SERVICE_NAME})`,
    };
  }

  return {
    platform,
    removed,
    message: "Background service management is only supported on macOS and Linux.",
  };
}

/**
 * Checks whether the OS background service is installed and currently running.
 */
export async function getServiceStatus(homeDir: string): Promise<ServiceStatusResult> {
  const platform = detectPlatform();

  if (platform === "macos") {
    const serviceFile = launchdPlistPath(homeDir);
    const installed = fs.existsSync(serviceFile);
    const uid = currentUid();

    if (uid !== null) {
      const printRes = await runCommand("launchctl", ["print", `gui/${uid}/${LAUNCHD_LABEL}`]);
      if (printRes.ok) {
        const running = /state\s*=\s*running/i.test(printRes.stdout) || /\bpid\s*=\s*\d+/i.test(printRes.stdout);
        return {
          platform,
          installed,
          running,
          serviceFile,
          detail: running ? "running" : "loaded (not running)",
        };
      }
    }

    const listRes = await runCommand("launchctl", ["list", LAUNCHD_LABEL]);
    if (listRes.ok) {
      const running = /"PID"\s*=\s*\d+/.test(listRes.stdout);
      return {
        platform,
        installed,
        running,
        serviceFile,
        detail: running ? "running" : "loaded (not running)",
      };
    }

    return {
      platform,
      installed,
      running: false,
      serviceFile,
      detail: installed ? "installed (not loaded)" : "not installed",
    };
  }

  if (platform === "linux") {
    const serviceFile = systemdUnitPath(homeDir);
    const installed = fs.existsSync(serviceFile);
    const activeRes = await runCommand("systemctl", ["--user", "is-active", SYSTEMD_SERVICE_NAME]);
    const stateText = (activeRes.stdout || activeRes.stderr).trim();
    const running = activeRes.ok && stateText === "active";

    return {
      platform,
      installed,
      running,
      serviceFile,
      detail: stateText || (installed ? "inactive" : "not installed"),
    };
  }

  return {
    platform,
    installed: false,
    running: false,
    serviceFile: "",
    detail: "unsupported platform",
  };
}

/**
 * Opens a URL in the user's default browser using a detached process (`open` on macOS, `xdg-open` on Linux).
 */
export function openUrlInBrowser(url: string): Promise<void> {
  const platform = detectPlatform();
  let cmd: string;
  if (platform === "macos") {
    cmd = "open";
  } else if (platform === "linux") {
    cmd = "xdg-open";
  } else {
    return Promise.reject(new Error(`Opening browser URLs is not supported on platform: ${process.platform}`));
  }

  return new Promise((resolve, reject) => {
    const child = spawn(cmd, [url], {
      detached: true,
      stdio: "ignore",
    });

    let settled = false;
    child.once("error", (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
    child.once("spawn", () => {
      child.unref();
      if (!settled) {
        settled = true;
        resolve();
      }
    });
  });
}
