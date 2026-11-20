import fs from "node:fs";
import path from "node:path";
import { readJsonFile } from "./paths.js";
import type { AgentDefinition } from "./types.js";

/**
 * Built-in coding agent definitions (macOS + Linux).
 * Additional or customized agents can be declared in ~/.config/agent-files/agents.json.
 */
export const BUILTIN_AGENTS: readonly AgentDefinition[] = [
  {
    key: "claude",
    title: "Claude Code",
    accent: "#d97857",
    homeDir: ".claude",
    globalInstructionPath: ".claude/CLAUDE.md",
    projectInstructionFile: "CLAUDE.md",
    skillsDir: ".claude/skills",
    readableSkillLocations: ["claude"],
  },
  {
    key: "codex",
    title: "Codex",
    accent: "#5485f5",
    homeDir: ".codex",
    globalInstructionPath: ".codex/AGENTS.md",
    projectInstructionFile: "AGENTS.md",
    skillsDir: ".codex/skills",
    readableSkillLocations: ["codex", "shared"],
  },
  {
    key: "antigravity",
    title: "Antigravity",
    accent: "#38bdf8",
    homeDir: ".gemini",
    globalInstructionPath: ".gemini/config/AGENTS.md",
    globalSymlinkPaths: [".gemini/GEMINI.md"],
    projectInstructionFile: "AGENTS.md",
    skillsDir: ".gemini/skills",
    readableSkillLocations: ["antigravity", "shared"],
  },
  {
    key: "factory",
    title: "Factory",
    accent: "#f29e38",
    homeDir: ".factory",
    globalInstructionPath: ".factory/AGENTS.md",
    projectInstructionFile: "AGENTS.md",
    skillsDir: ".factory/skills",
    readableSkillLocations: ["factory"],
  },
  {
    key: "cursor",
    title: "Cursor",
    accent: "#40b3ad",
    homeDir: ".cursor",
    globalInstructionPath: null,
    settingsRulesLocation: "Cursor Settings > Rules",
    projectInstructionFile: "AGENTS.md",
    skillsDir: ".cursor/skills",
    readableSkillLocations: ["cursor", "shared", "claude", "codex"],
  },
  {
    key: "warp",
    title: "Warp",
    accent: "#e65c9e",
    homeDir: ".warp",
    globalInstructionPath: null,
    settingsRulesLocation: "Warp Settings > AI > Rules",
    projectInstructionFile: "AGENTS.md",
    skillsDir: ".warp/skills",
    readableSkillLocations: ["warp", "shared", "claude", "codex", "cursor", "factory"],
  },
  {
    key: "grok",
    title: "Grok Build",
    accent: "#8f75f2",
    homeDir: ".grok",
    globalInstructionPath: ".grok/AGENTS.md",
    projectInstructionFile: "AGENTS.md",
    skillsDir: ".grok/skills",
    readableSkillLocations: ["grok", "claude"],
  },
  {
    key: "opencode",
    title: "OpenCode",
    accent: "#a3e635",
    homeDir: ".config/opencode",
    globalInstructionPath: ".config/opencode/AGENTS.md",
    projectInstructionFile: "AGENTS.md",
    skillsDir: ".config/opencode/skills",
    readableSkillLocations: ["opencode", "shared"],
  },
];

const AGENT_KEY_PATTERN = /^[a-z0-9][a-z0-9_-]{0,48}$/;

export function isValidAgentKey(key: string): boolean {
  return AGENT_KEY_PATTERN.test(key);
}

/**
 * Loads built-in agents merged with any user-defined overrides/additions from customAgentsFile.
 */
export function loadAgentRegistry(customAgentsFile?: string): AgentDefinition[] {
  const byKey = new Map<string, AgentDefinition>();
  for (const agent of BUILTIN_AGENTS) {
    byKey.set(agent.key, { ...agent });
  }

  if (customAgentsFile && fs.existsSync(customAgentsFile)) {
    const custom = readJsonFile<unknown>(customAgentsFile, []);
    if (Array.isArray(custom)) {
      for (const entry of custom) {
        if (!entry || typeof entry !== "object") continue;
        const raw = entry as Partial<AgentDefinition>;
        if (!raw.key || !isValidAgentKey(raw.key)) continue;
        const existing = byKey.get(raw.key);
        byKey.set(raw.key, {
          key: raw.key,
          title: raw.title ?? existing?.title ?? raw.key,
          accent: raw.accent ?? existing?.accent ?? "#94a3b8",
          homeDir: raw.homeDir ?? existing?.homeDir ?? `.${raw.key}`,
          globalInstructionPath:
            raw.globalInstructionPath !== undefined
              ? raw.globalInstructionPath
              : (existing?.globalInstructionPath ?? null),
          globalSymlinkPaths: raw.globalSymlinkPaths ?? existing?.globalSymlinkPaths,
          settingsRulesLocation:
            raw.settingsRulesLocation !== undefined
              ? raw.settingsRulesLocation
              : (existing?.settingsRulesLocation ?? null),
          projectInstructionFile:
            raw.projectInstructionFile !== undefined
              ? raw.projectInstructionFile
              : (existing?.projectInstructionFile ?? "AGENTS.md"),
          skillsDir: raw.skillsDir !== undefined ? raw.skillsDir : (existing?.skillsDir ?? null),
          readableSkillLocations: raw.readableSkillLocations ?? existing?.readableSkillLocations,
        });
      }
    }
  }

  return Array.from(byKey.values());
}

export function isAgentInstalled(agent: AgentDefinition, homeDir: string): boolean {
  const homePath = path.join(homeDir, agent.homeDir);
  if (fs.existsSync(homePath)) return true;
  if (agent.globalInstructionPath) {
    const filePath = path.join(homeDir, agent.globalInstructionPath);
    if (fs.existsSync(filePath)) return true;
  }
  return false;
}

export function resolveGlobalInstructionPath(
  agent: AgentDefinition,
  homeDir: string,
): string | null {
  if (!agent.globalInstructionPath) return null;
  return path.join(homeDir, agent.globalInstructionPath);
}

export function resolveGlobalSymlinkPaths(agent: AgentDefinition, homeDir: string): string[] {
  return (agent.globalSymlinkPaths ?? []).map((rel) => path.join(homeDir, rel));
}

export function resolveSkillsDirectory(agent: AgentDefinition, homeDir: string): string | null {
  if (!agent.skillsDir) return null;
  return path.join(homeDir, agent.skillsDir);
}

export function renderedFileNameForAgent(agentKey: string, registry: AgentDefinition[]): string {
  const def = registry.find((a) => a.key === agentKey);
  if (def?.globalInstructionPath) {
    return path.basename(def.globalInstructionPath);
  }
  return agentKey === "claude" ? "CLAUDE.md" : "AGENTS.md";
}
