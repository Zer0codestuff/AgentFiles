# Agent Files

Cross-platform (**macOS + Linux**) background daemon, CLI, and local Web UI to synchronize AI coding-agent instruction files and opt-in skills across agents and computers via a private Git repository.

Manages **Claude Code**, **Codex**, **Antigravity**, **Factory**, **Cursor**, **Warp**, **Grok Build**, **OpenCode**, and custom user-defined agents (`~/.config/agent-files/agents.json`).

## How it works

Instead of fragile comment markers, each workspace uses a clean declarative layout inside your private sync repository:

```text
agent-files-sync/
├── manifest.json
├── global/
│   ├── base.md                 # Shared rules with optional {{slot:name}} placeholders
│   └── overrides/
│       ├── _default.md         # Fallback for any newly added agent
│       ├── claude.md           # Claude-specific slot/append overrides
│       ├── codex.md            # Codex-specific slot/append overrides
│       └── antigravity.md      # Antigravity-specific slot/append overrides
├── projects/
│   └── <project-slug>/
│       ├── meta.json           # Normalized git remote key for auto-linking across machines
│       ├── base.md
│       └── overrides/
├── skills/                     # Opt-in cross-machine synced skills
│   └── <skill-name>/
│       └── SKILL.md
└── rendered/                   # Plain Markdown exports for browsing on GitHub
```

- **Rendered files stay plain Markdown**: `~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, `~/.gemini/config/AGENTS.md` (preserving `~/.gemini/GEMINI.md` symlinks), `~/.factory/AGENTS.md`, and project `AGENTS.md` / `CLAUDE.md`.
- **Always-on background sync**: runs via `launchd` on macOS and `systemd --user` on Linux (including Omarchy). Syncs even when no browser tab or window is open.
- **External edits work naturally**: editing a file in VS Code, Neovim, or via an AI agent is detected automatically, reverse-projected into `base.md` or `overrides/<agent>.md`, propagated to other agents, and synced to Git.
- **Opt-in cross-machine skills**: enable cloud sync per skill (`agent-files skills cloud enable <name>` or the Web UI toggle) to sync it to `~/.agents/skills/<name>` and link it into installed agents (including Antigravity `~/.gemini/config/skills` and T3 Code provider paths) while keeping OS-specific system skills local.
- **3-way line merge & isolated conflicts**: concurrent edits to different agents, skills, or non-overlapping lines merge cleanly. True overlapping edits create an isolated per-hunk conflict without freezing unrelated workspaces.
- **Private & minimal**: only instruction templates, rendered exports, portable project remote keys, and explicitly opted-in skills are pushed. Local paths, credentials, and ignored cache/vendor files stay strictly local.

## Install (macOS & Linux / Omarchy)

Requires Node.js >= 20 and `git` (plus `gh` if you want automatic private repo creation).

```sh
git clone https://github.com/Zer0codestuff/AgentFiles.git
cd AgentFiles
./install.sh
```

On **macOS**, `./install.sh` installs `~/.local/bin/agent-files` and loads `~/Library/LaunchAgents/com.zer0codestuff.agent-files.plist`.

On **Linux (Omarchy / Arch / Ubuntu / Fedora)**, `./install.sh` installs `~/.local/bin/agent-files`, enables `~/.config/systemd/user/agent-files.service`, and creates `~/.local/share/applications/agent-files.desktop` so Agent Files appears in your app launcher.

## Quick start

```sh
# Connect to your private GitHub sync repository (creates it if needed)
agent-files connect Zer0codestuff/agent-files-sync

# Or migrate existing local files / v1 archive cleanly
agent-files migrate-v1

# Check status, run an immediate sync, or inspect diffs
agent-files status
agent-files sync
agent-files diff global --ref codex

# Open the local Web UI (http://127.0.0.1:47821)
agent-files ui

# Auto-discover local project clones matching synced repos
agent-files projects scan

# Enable cross-machine sync for a skill (syncs via private repo to all computers)
agent-files skills cloud enable mysquad
agent-files skills cloud list
agent-files skills cloud disable mysquad
```

## Development

```sh
npm install
npm run typecheck
npm test
```

Use `AGENT_FILES_HOME=/tmp/agent-files-sandbox` to run any command against an isolated home directory.
