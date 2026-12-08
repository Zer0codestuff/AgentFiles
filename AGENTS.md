# Agent Files

## Purpose and architecture

Agent Files v2 is a cross-platform (macOS + Linux) background daemon, CLI, and local Web UI for keeping coding-agent instruction files (`CLAUDE.md`, `AGENTS.md`, `GEMINI.md`) and opt-in skills synchronized across agents and computers through a private Git repository.

Core design:
- **Zero production npm dependencies**: pure TypeScript compiled to Node.js (>= 20) ESM (`dist/src/`).
- **Declarative base + overrides (no `<!-- except -->` markers)**: each workspace stores `base.md` with named `{{slot:name}}` placeholders plus per-agent `overrides/<agent>.md` and `overrides/_default.md`. Rendered files on disk are always plain Markdown.
- **External-edit friendly**: `template.ts` reverse-projects external edits made to rendered files back into `base.md` or `overrides/<agent>.md` using source maps, auto-ingesting clean changes and isolating genuine overlapping edits as per-hunk conflicts.
- **Real Git transport (`git.ts`)**: uses a local clone of the private sync repository (`~/.local/share/agent-files/repo`), fast `git ls-remote` SHA checks, real 3-way line merge (`mergeThreeWay`), atomic non-force pushes, and true file deletion (`git add -A`).
- **Symlink-safe writes & backups (`paths.ts`)**: resolves symlinks before atomic writes (preserving links such as `~/.gemini/GEMINI.md -> ~/.gemini/config/AGENTS.md`) and backs up every file before overwriting.
- **Cross-platform background service (`service.ts`)**: `launchd` user agent on macOS, `systemd --user` service + `.desktop` launcher on Linux (including Omarchy/Hyprland).
- **Local Web UI (`server.ts`, `ui/dashboard.ts`)**: loopback-only (`127.0.0.1:47821`) HTTP + SSE dashboard with Host/Origin validation, live diffs, and a per-hunk 3-way conflict resolver.
- **Opt-in cross-machine skills (`skills.ts`, `engine.ts`)**: compares and mirrors local skill folders across agents, and optionally syncs selected skills via `skills/<name>/` in the private Git repository into `~/.agents/skills/<name>` with safe symlinks into installed agent skill folders (including Antigravity `~/.gemini/config/skills` and companion / T3 Code provider directories). Skips ignored vendor/cache files and symlinks escaping the skill root, and keeps OS-bundled system skills opt-in.

## Run, build, and test

- Build: `npm run build`
- Typecheck: `npm run typecheck`
- Tests: `npm test`
- Sandboxed run: `AGENT_FILES_HOME=/tmp/af-sandbox node dist/src/cli.js status`
- Install CLI + background daemon: `./install.sh`
- Uninstall CLI + background daemon: `./uninstall.sh`

## Constraints and conventions

- Keep all code, docs, UI copy, and commits in English.
- Keep `Zer0codestuff` as sole Git commit author; never add `Co-authored-by` or agent trailers.
- Keep runtime dependencies at zero (Node.js built-ins only).
- Support both macOS and Linux cleanly in every module (no macOS-only native bindings).
- Respect `AGENT_FILES_HOME` in all path resolution so tests and demos stay isolated from real user files.

## Do not

- Do not use `<!-- except: ... -->` markers or `<!-- end -->` delimiters in templates.
- Do not upload non-opted-in skills, escaping symlinks, local filesystem paths, credentials, or local config to the sync Git repository.
- Do not force-push the sync repository or leave it stuck in an active rebase/merge state.
- Do not overwrite managed files without creating a backup first.
- Do not destroy symlinks during atomic writes.
- Do not bind the local HTTP server to `0.0.0.0` or skip Host/Origin checks on mutating endpoints.
