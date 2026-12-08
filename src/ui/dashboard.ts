/**
 * Self-contained offline Web UI dashboard for Agent Files v2.
 * Zero runtime dependencies and zero external network requests.
 */

const DASHBOARD_CSS = `
:root {
  color-scheme: light dark;
  --font-sans: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  --font-mono: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Monaco, Consolas, "Liberation Mono", monospace;
  --sidebar-w: 230px;
  --radius-sm: 5px;
  --radius-md: 7px;
  --radius-lg: 10px;

  --bg: #ffffff;
  --bg-sidebar: #f6f8fa;
  --bg-elevated: #ffffff;
  --bg-subtle: #f2f4f8;
  --bg-input: #ffffff;
  --bg-hover: rgba(15, 23, 42, 0.045);
  --bg-active: rgba(15, 23, 42, 0.08);
  --border: #e3e8ef;
  --border-strong: #cdd5df;
  --text: #181d26;
  --text-secondary: #525d6e;
  --text-muted: #7a8599;

  --accent: #3b66f5;
  --accent-hover: #2952dc;
  --accent-soft: rgba(59, 102, 245, 0.11);
  --accent-text: #274fd4;

  --green: #1a7f37;
  --green-soft: rgba(26, 127, 55, 0.11);
  --amber: #9a6700;
  --amber-soft: rgba(191, 135, 0, 0.13);
  --red: #cf222e;
  --red-soft: rgba(207, 34, 46, 0.11);
  --blue: #0969da;
  --blue-soft: rgba(9, 105, 218, 0.11);

  --diff-add-bg: #e6ffec;
  --diff-add-num: #ccffd8;
  --diff-add-word: #abf2bc;
  --diff-del-bg: #ffebe9;
  --diff-del-num: #ffd7d5;
  --diff-del-word: #ffcecb;
  --diff-hunk-bg: #eef6ff;
  --diff-hunk-text: #4b5563;

  --local-bg: rgba(9, 105, 218, 0.05);
  --local-border: rgba(9, 105, 218, 0.28);
  --remote-bg: rgba(130, 80, 223, 0.05);
  --remote-border: rgba(130, 80, 223, 0.28);
  --base-bg: rgba(100, 116, 139, 0.06);
  --base-border: rgba(100, 116, 139, 0.25);

  --shadow-sm: 0 1px 2px rgba(15, 23, 42, 0.06);
  --shadow-lg: 0 18px 48px rgba(15, 23, 42, 0.16);
}

@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    --bg: #0c0e12;
    --bg-sidebar: #101318;
    --bg-elevated: #141820;
    --bg-subtle: #181d27;
    --bg-input: #0e1117;
    --bg-hover: rgba(255, 255, 255, 0.045);
    --bg-active: rgba(255, 255, 255, 0.085);
    --border: #222834;
    --border-strong: #323b4c;
    --text: #e6edf3;
    --text-secondary: #9aa5b5;
    --text-muted: #6c7789;

    --accent: #5e81f4;
    --accent-hover: #7393f7;
    --accent-soft: rgba(94, 129, 244, 0.16);
    --accent-text: #93b0ff;

    --green: #3fb950;
    --green-soft: rgba(63, 185, 80, 0.15);
    --amber: #e3a731;
    --amber-soft: rgba(227, 167, 49, 0.16);
    --red: #f85149;
    --red-soft: rgba(248, 81, 73, 0.16);
    --blue: #58a6ff;
    --blue-soft: rgba(88, 166, 255, 0.15);

    --diff-add-bg: rgba(46, 160, 67, 0.14);
    --diff-add-num: rgba(46, 160, 67, 0.22);
    --diff-add-word: rgba(46, 160, 67, 0.42);
    --diff-del-bg: rgba(248, 81, 73, 0.14);
    --diff-del-num: rgba(248, 81, 73, 0.22);
    --diff-del-word: rgba(248, 81, 73, 0.42);
    --diff-hunk-bg: rgba(56, 139, 253, 0.1);
    --diff-hunk-text: #8b949e;

    --local-bg: rgba(56, 139, 253, 0.07);
    --local-border: rgba(56, 139, 253, 0.32);
    --remote-bg: rgba(163, 113, 247, 0.07);
    --remote-border: rgba(163, 113, 247, 0.34);
    --base-bg: rgba(148, 163, 184, 0.06);
    --base-border: rgba(148, 163, 184, 0.22);

    --shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.35);
    --shadow-lg: 0 22px 60px rgba(0, 0, 0, 0.55);
  }
}

:root[data-theme="dark"] {
  --bg: #0c0e12;
  --bg-sidebar: #101318;
  --bg-elevated: #141820;
  --bg-subtle: #181d27;
  --bg-input: #0e1117;
  --bg-hover: rgba(255, 255, 255, 0.045);
  --bg-active: rgba(255, 255, 255, 0.085);
  --border: #222834;
  --border-strong: #323b4c;
  --text: #e6edf3;
  --text-secondary: #9aa5b5;
  --text-muted: #6c7789;

  --accent: #5e81f4;
  --accent-hover: #7393f7;
  --accent-soft: rgba(94, 129, 244, 0.16);
  --accent-text: #93b0ff;

  --green: #3fb950;
  --green-soft: rgba(63, 185, 80, 0.15);
  --amber: #e3a731;
  --amber-soft: rgba(227, 167, 49, 0.16);
  --red: #f85149;
  --red-soft: rgba(248, 81, 73, 0.16);
  --blue: #58a6ff;
  --blue-soft: rgba(88, 166, 255, 0.15);

  --diff-add-bg: rgba(46, 160, 67, 0.14);
  --diff-add-num: rgba(46, 160, 67, 0.22);
  --diff-add-word: rgba(46, 160, 67, 0.42);
  --diff-del-bg: rgba(248, 81, 73, 0.14);
  --diff-del-num: rgba(248, 81, 73, 0.22);
  --diff-del-word: rgba(248, 81, 73, 0.42);
  --diff-hunk-bg: rgba(56, 139, 253, 0.1);
  --diff-hunk-text: #8b949e;

  --local-bg: rgba(56, 139, 253, 0.07);
  --local-border: rgba(56, 139, 253, 0.32);
  --remote-bg: rgba(163, 113, 247, 0.07);
  --remote-border: rgba(163, 113, 247, 0.34);
  --base-bg: rgba(148, 163, 184, 0.06);
  --base-border: rgba(148, 163, 184, 0.22);

  --shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.35);
  --shadow-lg: 0 22px 60px rgba(0, 0, 0, 0.55);
}

*, *::before, *::after {
  box-sizing: border-box;
}

html, body {
  margin: 0;
  padding: 0;
  height: 100%;
  overflow: hidden;
  background: var(--bg);
  color: var(--text);
  font-family: var(--font-sans);
  font-size: 13px;
  line-height: 1.45;
  -webkit-font-smoothing: antialiased;
}

button, input, select, textarea {
  font-family: inherit;
  font-size: inherit;
  color: inherit;
}

button {
  cursor: pointer;
}

button:disabled {
  opacity: 0.48;
  cursor: not-allowed;
}

/* App shell */
.app {
  display: flex;
  height: 100dvh;
  width: 100vw;
  overflow: hidden;
}

/* Sidebar */
.sidebar {
  width: var(--sidebar-w);
  flex: 0 0 var(--sidebar-w);
  background: var(--bg-sidebar);
  border-right: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  min-height: 0;
  z-index: 30;
}

.sidebar-header {
  padding: 12px 12px 10px;
  border-bottom: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.brand-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.brand {
  display: flex;
  align-items: center;
  gap: 8px;
  font-weight: 600;
  font-size: 13px;
  letter-spacing: -0.01em;
  color: var(--text);
  min-width: 0;
}

.brand-mark {
  width: 20px;
  height: 20px;
  border-radius: 5px;
  background: var(--accent);
  color: #ffffff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
}

.sync-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.status-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  font-weight: 500;
  padding: 2px 8px;
  border-radius: 999px;
  max-width: 165px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  border: 1px solid transparent;
}

.status-pill .dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex: 0 0 auto;
  background: currentColor;
}

.status-pill.ok {
  color: var(--green);
  background: var(--green-soft);
}

.status-pill.syncing {
  color: var(--blue);
  background: var(--blue-soft);
}

.status-pill.syncing .dot {
  animation: pulse 1.1s ease-in-out infinite;
}

.status-pill.warn {
  color: var(--amber);
  background: var(--amber-soft);
}

.status-pill.error {
  color: var(--red);
  background: var(--red-soft);
}

.status-pill.muted {
  color: var(--text-secondary);
  background: var(--bg-subtle);
  border-color: var(--border);
}

@keyframes pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.25; }
}

@keyframes spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}

.spinning svg {
  animation: spin 0.9s linear infinite;
}

.icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border);
  background: var(--bg-elevated);
  color: var(--text-secondary);
  transition: background 120ms, color 120ms, border-color 120ms;
}

.icon-btn:hover:not(:disabled) {
  background: var(--bg-hover);
  color: var(--text);
  border-color: var(--border-strong);
}

.sidebar-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.nav-section {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.nav-section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 4px 8px 3px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.03em;
  text-transform: uppercase;
  color: var(--text-muted);
}

.nav-add-btn {
  border: none;
  background: transparent;
  color: var(--text-muted);
  font-size: 11px;
  font-weight: 500;
  padding: 2px 5px;
  border-radius: 4px;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  text-transform: none;
  letter-spacing: 0;
}

.nav-add-btn:hover {
  background: var(--bg-hover);
  color: var(--text);
}

.nav-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  text-align: left;
  transition: background 100ms, color 100ms;
  min-height: 30px;
}

.nav-item:hover {
  background: var(--bg-hover);
  color: var(--text);
}

.nav-item.active {
  background: var(--bg-active);
  color: var(--text);
  font-weight: 500;
}

.nav-item svg {
  flex: 0 0 auto;
  opacity: 0.78;
}

.nav-item.active svg {
  opacity: 1;
}

.nav-label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nav-badge {
  font-size: 10.5px;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: 999px;
  flex: 0 0 auto;
}

.nav-badge.warn {
  background: var(--amber-soft);
  color: var(--amber);
}

.nav-badge.error {
  background: var(--red-soft);
  color: var(--red);
}

.nav-badge.muted {
  background: var(--bg-subtle);
  color: var(--text-muted);
  border: 1px solid var(--border);
  font-weight: 500;
}

.pending-card {
  padding: 6px 8px;
  border-radius: var(--radius-sm);
  border: 1px dashed var(--border-strong);
  background: var(--bg-elevated);
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin: 2px 0;
}

.pending-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.pending-name {
  font-size: 12px;
  font-weight: 500;
  color: var(--text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pending-path {
  font-family: var(--font-mono);
  font-size: 10.5px;
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sidebar-footer {
  padding: 8px;
  border-top: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.sidebar-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 8px 2px;
  font-size: 11px;
  color: var(--text-muted);
}

.theme-toggle {
  border: 1px solid var(--border);
  background: var(--bg-elevated);
  color: var(--text-secondary);
  font-size: 11px;
  padding: 2px 7px;
  border-radius: var(--radius-sm);
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.theme-toggle:hover {
  color: var(--text);
  border-color: var(--border-strong);
}

/* Main Content */
.main {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--bg);
}

.mobile-bar {
  display: none;
  align-items: center;
  justify-content: space-between;
  padding: 8px 12px;
  border-bottom: 1px solid var(--border);
  background: var(--bg-sidebar);
  flex: 0 0 auto;
}

.sidebar-backdrop {
  display: none;
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.45);
  z-index: 25;
}

/* Workspace Header */
.view-header {
  padding: 12px 18px;
  border-bottom: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  flex: 0 0 auto;
  background: var(--bg);
}

.view-title-group {
  display: flex;
  align-items: baseline;
  gap: 10px;
  min-width: 0;
  flex: 1;
}

.view-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  letter-spacing: -0.015em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.view-subtitle {
  font-family: var(--font-mono);
  font-size: 11.5px;
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
}

.header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

/* Segmented control */
.segmented {
  display: inline-flex;
  padding: 2px;
  border-radius: var(--radius-md);
  background: var(--bg-subtle);
  border: 1px solid var(--border);
  gap: 2px;
}

.seg-btn {
  border: none;
  background: transparent;
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 500;
  padding: 4px 10px;
  border-radius: 5px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  transition: background 110ms, color 110ms;
  white-space: nowrap;
}

.seg-btn:hover {
  color: var(--text);
}

.seg-btn.active {
  background: var(--bg-elevated);
  color: var(--text);
  box-shadow: var(--shadow-sm);
}

.seg-btn.has-conflicts {
  color: var(--amber);
}

.seg-btn.has-conflicts.active {
  background: var(--amber-soft);
  color: var(--amber);
}

.seg-count {
  font-size: 10.5px;
  font-weight: 600;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--red-soft);
  color: var(--red);
}

/* Buttons */
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 5px 10px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border);
  background: var(--bg-elevated);
  color: var(--text);
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
  transition: background 110ms, border-color 110ms, color 110ms;
}

.btn:hover:not(:disabled) {
  background: var(--bg-hover);
  border-color: var(--border-strong);
}

.btn-primary {
  background: var(--accent);
  border-color: var(--accent);
  color: #ffffff;
}

.btn-primary:hover:not(:disabled) {
  background: var(--accent-hover);
  border-color: var(--accent-hover);
}

.btn-danger {
  color: var(--red);
  border-color: var(--border);
}

.btn-danger:hover:not(:disabled) {
  background: var(--red-soft);
  border-color: var(--red);
}

.btn-sm {
  padding: 3px 8px;
  font-size: 11.5px;
}

.btn-ghost {
  border-color: transparent;
  background: transparent;
  color: var(--text-secondary);
}

.btn-ghost:hover:not(:disabled) {
  background: var(--bg-hover);
  color: var(--text);
  border-color: transparent;
}

/* Agent Target Tabs */
.target-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 18px;
  border-bottom: 1px solid var(--border);
  overflow-x: auto;
  flex: 0 0 auto;
  background: var(--bg);
}

.target-pill {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 5px 10px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: transparent;
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
  transition: background 110ms, border-color 110ms, color 110ms;
}

.target-pill:hover {
  background: var(--bg-hover);
  color: var(--text);
}

.target-pill.active {
  background: var(--bg-subtle);
  border-color: var(--border-strong);
  color: var(--text);
}

.agent-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex: 0 0 auto;
}

.target-state {
  font-size: 10px;
  font-weight: 600;
  padding: 1px 5px;
  border-radius: 4px;
  letter-spacing: 0.01em;
}

.target-state.synced {
  color: var(--green);
  background: var(--green-soft);
}

.target-state.changed-outside {
  color: var(--amber);
  background: var(--amber-soft);
}

.target-state.copy-only {
  color: var(--blue);
  background: var(--blue-soft);
}

.target-state.missing {
  color: var(--text-muted);
  background: var(--bg-subtle);
}

.target-state.unreadable {
  color: var(--red);
  background: var(--red-soft);
}

.dirty-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--amber);
  display: inline-block;
}

/* Info Banners */
.banner {
  margin: 10px 18px 0;
  padding: 8px 12px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border);
  background: var(--bg-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  flex: 0 0 auto;
  font-size: 12px;
}

.banner.info {
  border-color: var(--local-border);
  background: var(--local-bg);
}

.banner.warn {
  border-color: var(--amber);
  background: var(--amber-soft);
}

.banner.error {
  border-color: var(--red);
  background: var(--red-soft);
}

.banner-text {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1;
}

.banner-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

/* Editor Pane */
.editor-shell {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.editor-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 18px;
  border-bottom: 1px solid var(--border);
  flex-wrap: wrap;
  flex: 0 0 auto;
}

.editor-toolbar-left,
.editor-toolbar-right {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex-wrap: wrap;
}

.file-path {
  font-family: var(--font-mono);
  font-size: 11.5px;
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 420px;
}

.select {
  padding: 4px 8px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border);
  background: var(--bg-input);
  color: var(--text);
  font-size: 12px;
}

.select:focus,
.input:focus {
  outline: 2px solid var(--accent-soft);
  border-color: var(--accent);
}

.slot-strip {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 18px;
  border-bottom: 1px solid var(--border);
  background: var(--bg-subtle);
  flex-wrap: wrap;
  flex: 0 0 auto;
  font-size: 11.5px;
  color: var(--text-secondary);
}

.slot-chip {
  font-family: var(--font-mono);
  font-size: 11px;
  padding: 2px 7px;
  border-radius: 4px;
  border: 1px solid var(--border-strong);
  background: var(--bg-elevated);
  color: var(--accent-text);
}

.editor-area {
  flex: 1;
  min-height: 0;
  width: 100%;
  border: none;
  outline: none;
  resize: none;
  padding: 16px 20px;
  background: var(--bg);
  color: var(--text);
  font-family: var(--font-mono);
  font-size: 12.5px;
  line-height: 1.6;
  tab-size: 2;
}

.editor-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 18px;
  border-top: 1px solid var(--border);
  background: var(--bg-sidebar);
  font-size: 11.5px;
  color: var(--text-muted);
  flex: 0 0 auto;
  gap: 12px;
}

.kbd {
  font-family: var(--font-mono);
  font-size: 10.5px;
  padding: 1px 5px;
  border-radius: 4px;
  border: 1px solid var(--border-strong);
  background: var(--bg-elevated);
  color: var(--text-secondary);
}

/* Scrollable body panes (Diff, Conflicts, Settings) */
.pane-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 16px 18px 28px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

/* Diff View */
.diff-summary-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.identical-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--bg-subtle);
  font-size: 12px;
  color: var(--text-secondary);
}

.identical-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--bg-elevated);
  border: 1px solid var(--border);
  color: var(--text);
  font-size: 11.5px;
}

.diff-card {
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  overflow: hidden;
  background: var(--bg-elevated);
}

.diff-card-header {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 12px;
  border: none;
  border-bottom: 1px solid var(--border);
  background: var(--bg-subtle);
  color: var(--text);
  text-align: left;
  font-weight: 500;
}

.diff-card.collapsed .diff-card-header {
  border-bottom: none;
}

.diff-card-title {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.diff-stats {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-family: var(--font-mono);
  font-size: 11.5px;
}

.stat-add {
  color: var(--green);
  font-weight: 600;
}

.stat-del {
  color: var(--red);
  font-weight: 600;
}

.diff-table-wrap {
  overflow-x: auto;
}

.diff-table {
  width: 100%;
  border-collapse: collapse;
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.5;
}

.diff-table tr.hunk-row td {
  background: var(--diff-hunk-bg);
  color: var(--diff-hunk-text);
  padding: 4px 10px;
  font-size: 11px;
  border-top: 1px solid var(--border);
  border-bottom: 1px solid var(--border);
}

.diff-table tr:first-child.hunk-row td {
  border-top: none;
}

.diff-num {
  width: 44px;
  min-width: 44px;
  padding: 0 8px;
  text-align: right;
  user-select: none;
  color: var(--text-muted);
  font-size: 11px;
  vertical-align: top;
}

.diff-sign {
  width: 20px;
  min-width: 20px;
  padding: 0 4px;
  text-align: center;
  user-select: none;
  vertical-align: top;
}

.diff-code {
  padding: 0 10px 0 4px;
  white-space: pre-wrap;
  word-break: break-word;
}

.diff-line-added .diff-num { background: var(--diff-add-num); color: var(--green); }
.diff-line-added .diff-sign,
.diff-line-added .diff-code { background: var(--diff-add-bg); }
.diff-line-added .diff-sign { color: var(--green); }

.diff-line-removed .diff-num { background: var(--diff-del-num); color: var(--red); }
.diff-line-removed .diff-sign,
.diff-line-removed .diff-code { background: var(--diff-del-bg); }
.diff-line-removed .diff-sign { color: var(--red); }

.diff-word-added {
  background: var(--diff-add-word);
  border-radius: 2px;
}

.diff-word-removed {
  background: var(--diff-del-word);
  border-radius: 2px;
}

/* Conflicts View */
.conflict-selector {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.conflict-header-card {
  padding: 12px 14px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border);
  background: var(--bg-elevated);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.hunk-card {
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--bg-elevated);
  overflow: hidden;
}

.hunk-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 12px;
  background: var(--bg-subtle);
  border-bottom: 1px solid var(--border);
  flex-wrap: wrap;
}

.hunk-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  font-weight: 600;
}

.hunk-choice-group {
  display: inline-flex;
  gap: 4px;
  flex-wrap: wrap;
}

.choice-btn {
  padding: 3px 9px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border);
  background: var(--bg-elevated);
  color: var(--text-secondary);
  font-size: 11.5px;
  font-weight: 500;
}

.choice-btn:hover {
  color: var(--text);
  border-color: var(--border-strong);
}

.choice-btn.selected-local {
  background: var(--blue-soft);
  border-color: var(--blue);
  color: var(--blue);
}

.choice-btn.selected-remote {
  background: var(--remote-bg);
  border-color: var(--remote-border);
  color: var(--text);
}

.choice-btn.selected-both {
  background: var(--green-soft);
  border-color: var(--green);
  color: var(--green);
}

.hunk-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.hunk-grid.with-base {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}

.hunk-col {
  min-width: 0;
  border-right: 1px solid var(--border);
  display: flex;
  flex-direction: column;
}

.hunk-col:last-child {
  border-right: none;
}

.hunk-col-label {
  padding: 5px 10px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.02em;
  text-transform: uppercase;
  border-bottom: 1px solid var(--border);
}

.hunk-col.local .hunk-col-label {
  background: var(--local-bg);
  color: var(--blue);
}

.hunk-col.remote .hunk-col-label {
  background: var(--remote-bg);
  color: var(--accent-text);
}

.hunk-col.base .hunk-col-label {
  background: var(--base-bg);
  color: var(--text-secondary);
}

.hunk-pre {
  margin: 0;
  padding: 10px 12px;
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.55;
  white-space: pre-wrap;
  word-break: break-word;
  overflow-x: auto;
  flex: 1;
}

.hunk-empty {
  color: var(--text-muted);
  font-style: italic;
}

.conflict-custom-editor {
  width: 100%;
  min-height: 360px;
  padding: 14px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--bg-input);
  color: var(--text);
  font-family: var(--font-mono);
  font-size: 12.5px;
  line-height: 1.58;
  resize: vertical;
}

.conflict-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 14px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border);
  background: var(--bg-subtle);
  flex-wrap: wrap;
}

/* Skills View */
.skills-layout {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 280px minmax(0, 1fr);
}

.skills-list-pane {
  border-right: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: var(--bg-sidebar);
}

.skills-search-wrap {
  padding: 10px 12px;
  border-bottom: 1px solid var(--border);
}

.input {
  width: 100%;
  padding: 6px 9px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border);
  background: var(--bg-input);
  color: var(--text);
  font-size: 12.5px;
}

.skills-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 6px;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.skill-row {
  width: 100%;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  padding: 8px 10px;
  text-align: left;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.skill-row:hover {
  background: var(--bg-hover);
}

.skill-row.active {
  background: var(--bg-elevated);
  border-color: var(--border);
  box-shadow: var(--shadow-sm);
}

.skill-row-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.skill-name {
  font-weight: 600;
  font-size: 12.5px;
  color: var(--text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.skill-summary {
  font-size: 11.5px;
  color: var(--text-muted);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.skills-detail-pane {
  min-height: 0;
  overflow-y: auto;
  padding: 16px 20px 28px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.card {
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--bg-elevated);
  overflow: hidden;
}

.card-header {
  padding: 10px 14px;
  border-bottom: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.card-title {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
}

.card-body {
  padding: 14px;
}

.loc-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}

.loc-table th,
.loc-table td {
  text-align: left;
  padding: 8px 12px;
  border-bottom: 1px solid var(--border);
}

.loc-table tr:last-child td {
  border-bottom: none;
}

.loc-table th {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.03em;
  background: var(--bg-subtle);
}

.loc-table tr.selected-preview {
  background: var(--accent-soft);
}

.mono {
  font-family: var(--font-mono);
}

.skill-sync-box {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.target-checks {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.check-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 9px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border);
  background: var(--bg-subtle);
  font-size: 12px;
  cursor: pointer;
}

.doc-preview {
  margin: 0;
  padding: 14px;
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 460px;
  overflow: auto;
  background: var(--bg-input);
}

/* Settings View */
.settings-grid {
  max-width: 860px;
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.form-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 150px auto;
  gap: 10px;
  align-items: end;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.field label {
  font-size: 11.5px;
  font-weight: 500;
  color: var(--text-secondary);
}

.toggle-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 10px 0;
  border-bottom: 1px solid var(--border);
}

.toggle-row:first-child {
  padding-top: 0;
}

.toggle-row:last-child {
  padding-bottom: 0;
  border-bottom: none;
}

.toggle-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.toggle-title {
  font-weight: 500;
  color: var(--text);
}

.toggle-desc {
  font-size: 11.5px;
  color: var(--text-muted);
}

.switch {
  position: relative;
  width: 36px;
  height: 20px;
  flex: 0 0 auto;
}

.switch input {
  opacity: 0;
  width: 0;
  height: 0;
}

.switch-track {
  position: absolute;
  inset: 0;
  border-radius: 999px;
  background: var(--border-strong);
  cursor: pointer;
  transition: background 140ms;
}

.switch-track::after {
  content: "";
  position: absolute;
  top: 2px;
  left: 2px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: #ffffff;
  transition: transform 140ms;
  box-shadow: var(--shadow-sm);
}

.switch input:checked + .switch-track {
  background: var(--accent);
}

.switch input:checked + .switch-track::after {
  transform: translateX(16px);
}

.meta-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(175px, 1fr));
  gap: 10px;
}

.meta-item {
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  background: var(--bg-subtle);
  border: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.meta-key {
  font-size: 10.5px;
  text-transform: uppercase;
  letter-spacing: 0.03em;
  color: var(--text-muted);
}

.meta-val {
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.log-list {
  max-height: 280px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  font-family: var(--font-mono);
  font-size: 11.5px;
}

.log-row {
  display: grid;
  grid-template-columns: 74px 48px minmax(0, 1fr);
  gap: 8px;
  padding: 6px 12px;
  border-bottom: 1px solid var(--border);
  align-items: baseline;
}

.log-row:last-child {
  border-bottom: none;
}

.log-time {
  color: var(--text-muted);
}

.log-lvl {
  font-size: 10.5px;
  font-weight: 600;
  text-transform: uppercase;
}

.log-lvl.info { color: var(--blue); }
.log-lvl.warn { color: var(--amber); }
.log-lvl.error { color: var(--red); }

.log-msg {
  color: var(--text);
  word-break: break-word;
}

/* Empty state */
.empty-state {
  padding: 40px 20px;
  text-align: center;
  color: var(--text-muted);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}

.empty-title {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--text-secondary);
}

/* Modal */
.modal-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.5);
  display: none;
  align-items: center;
  justify-content: center;
  padding: 16px;
  z-index: 60;
}

.modal-backdrop.open {
  display: flex;
}

.modal {
  width: 100%;
  max-width: 440px;
  background: var(--bg-elevated);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-lg);
  overflow: hidden;
}

.modal-header {
  padding: 13px 16px;
  border-bottom: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.modal-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}

.modal-body {
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.modal-footer {
  padding: 11px 16px;
  border-top: 1px solid var(--border);
  background: var(--bg-subtle);
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

/* Toast */
.toast-stack {
  position: fixed;
  right: 16px;
  bottom: 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  z-index: 80;
  pointer-events: none;
}

.toast {
  pointer-events: auto;
  padding: 8px 13px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-strong);
  background: var(--bg-elevated);
  color: var(--text);
  font-size: 12px;
  font-weight: 500;
  box-shadow: var(--shadow-lg);
  max-width: 340px;
  display: flex;
  align-items: center;
  gap: 8px;
}

.toast.ok { border-left: 3px solid var(--green); }
.toast.warn { border-left: 3px solid var(--amber); }
.toast.error { border-left: 3px solid var(--red); }

/* Responsive */
@media (max-width: 820px) {
  .mobile-bar {
    display: flex;
  }

  .sidebar {
    position: fixed;
    top: 0;
    left: 0;
    bottom: 0;
    transform: translateX(-100%);
    transition: transform 160ms ease;
    box-shadow: var(--shadow-lg);
  }

  .sidebar.open {
    transform: translateX(0);
  }

  .sidebar-backdrop.open {
    display: block;
  }

  .skills-layout {
    grid-template-columns: 1fr;
    grid-template-rows: 220px minmax(0, 1fr);
  }

  .skills-list-pane {
    border-right: none;
    border-bottom: 1px solid var(--border);
  }

  .hunk-grid,
  .hunk-grid.with-base {
    grid-template-columns: 1fr;
  }

  .hunk-col {
    border-right: none;
    border-bottom: 1px solid var(--border);
  }

  .hunk-col:last-child {
    border-bottom: none;
  }

  .form-row {
    grid-template-columns: 1fr;
  }
}
`;

const DASHBOARD_SCRIPT = `
(function () {
  "use strict";

  var THEME_KEY = "agent-files-theme";
  var THEMES = ["system", "light", "dark"];

  var state = {
    status: null,
    sseConnected: false,
    sseRetryMs: 1500,
    sseSource: null,

    // Navigation: { kind: "workspace", workspaceId: "global" } | { kind: "skills" } | { kind: "settings" }
    nav: { kind: "workspace", workspaceId: "global" },
    workspaceMode: "rendered", // "rendered" | "source" | "diff" | "conflicts"
    selectedTargetByWorkspace: {},
    selectedSourceByWorkspace: {}, // "base" | "default-override" | "override:<key>"
    saveScopeByWorkspace: {}, // "auto" | "shared" | "override-only"

    // Unsaved editor buffers keyed by string so SSE updates never wipe active typing
    drafts: {},
    saving: false,
    syncingAction: false,

    // Diff view
    diffData: null,
    diffLoading: false,
    diffError: null,
    diffReqId: 0,
    collapsedDiffKeys: {},

    // Conflicts view
    selectedConflictByWorkspace: {},
    conflictState: {}, // conflictId -> { choices: {}, customMode: false, customContent: "", showBase: false }

    // Skills view
    skillsLocations: [],
    skillsList: [],
    skillsLoaded: false,
    skillsLoading: false,
    skillsFilter: "",
    selectedSkillName: null,
    selectedSkillLocationId: null,
    skillSyncSourceId: null,
    skillSyncTargets: {},
    skillCloudBusy: false,
    skillDocContent: "",
    skillDocLoading: false,
    skillDocReqId: 0,

    // Settings
    pollIntervalDraft: 60,
    settingsSaving: false,

    // Mobile drawer
    sidebarOpen: false,

    // Active modal
    modal: null
  };

  /* -------------------- Utilities -------------------- */

  function esc(val) {
    if (val === null || val === undefined) return "";
    return String(val)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function safeHex(color) {
    if (typeof color === "string" && /^#[0-9a-fA-F]{3,8}$/.test(color.trim())) {
      return color.trim();
    }
    return "#94a3b8";
  }

  function countLines(text) {
    if (!text) return 0;
    return text.split("\\n").length;
  }

  function formatTime(iso) {
    if (!iso) return "Never";
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    var hh = String(d.getHours()).padStart(2, "0");
    var mm = String(d.getMinutes()).padStart(2, "0");
    var ss = String(d.getSeconds()).padStart(2, "0");
    return hh + ":" + mm + ":" + ss;
  }

  function formatRelative(iso) {
    if (!iso) return "Never";
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    var diffSec = Math.floor((Date.now() - d.getTime()) / 1000);
    if (diffSec < 5) return "Just now";
    if (diffSec < 60) return diffSec + "s ago";
    var diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return diffMin + "m ago";
    var diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return diffHr + "h ago";
    return d.toLocaleDateString();
  }

  function extractSlotNames(baseContent) {
    var found = [];
    var seen = {};
    if (!baseContent) return found;
    var re = /\\{\\{\\s*slot:([a-zA-Z0-9_-]+)\\s*\\}\\}/g;
    var m;
    while ((m = re.exec(baseContent)) !== null) {
      var name = m[1];
      if (!seen[name]) {
        seen[name] = true;
        found.push(name);
      }
    }
    return found;
  }

  function showToast(message, kind) {
    var stack = document.getElementById("toast-stack");
    if (!stack) return;
    var el = document.createElement("div");
    el.className = "toast " + (kind || "ok");
    el.textContent = message;
    stack.appendChild(el);
    window.setTimeout(function () {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 3400);
  }

  function copyText(text, label) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        showToast(label || "Copied to clipboard", "ok");
      }, function () {
        fallbackCopy(text, label);
      });
    } else {
      fallbackCopy(text, label);
    }
  }

  function fallbackCopy(text, label) {
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    try {
      document.execCommand("copy");
      showToast(label || "Copied to clipboard", "ok");
    } catch (_e) {
      showToast("Copy failed", "error");
    }
    document.body.removeChild(ta);
  }

  /* -------------------- Theme -------------------- */

  function getSavedTheme() {
    try {
      var t = window.localStorage.getItem(THEME_KEY);
      if (THEMES.indexOf(t) !== -1) return t;
    } catch (_e) {}
    return "system";
  }

  function applyTheme(theme) {
    if (theme === "light" || theme === "dark") {
      document.documentElement.setAttribute("data-theme", theme);
    } else {
      document.documentElement.removeAttribute("data-theme");
    }
    try {
      window.localStorage.setItem(THEME_KEY, theme);
    } catch (_e) {}
  }

  function cycleTheme() {
    var current = getSavedTheme();
    var next = THEMES[(THEMES.indexOf(current) + 1) % THEMES.length];
    applyTheme(next);
    renderSidebar();
  }

  /* -------------------- API Helpers -------------------- */

  function apiFetch(url, options) {
    var opts = options || {};
    var headers = Object.assign({ "Accept": "application/json" }, opts.headers || {});
    if (opts.body && !headers["Content-Type"]) {
      headers["Content-Type"] = "application/json";
    }
    return fetch(url, {
      method: opts.method || "GET",
      headers: headers,
      body: opts.body
    }).then(function (res) {
      return res.text().then(function (txt) {
        var data = null;
        if (txt) {
          try {
            data = JSON.parse(txt);
          } catch (_e) {
            data = { error: txt };
          }
        }
        if (!res.ok) {
          var msg = (data && (data.error || data.message)) || ("HTTP " + res.status);
          throw new Error(msg);
        }
        return data;
      });
    });
  }

  function loadStatus() {
    return apiFetch("/api/status").then(function (payload) {
      applyStatusPayload(payload);
    }).catch(function (err) {
      showToast("Failed to load status: " + err.message, "error");
    });
  }

  function applyStatusPayload(payload) {
    if (!payload) return;
    var prevWsId = state.nav.kind === "workspace" ? state.nav.workspaceId : null;
    var prevSyncedAt = state.status ? state.status.lastSyncedAt : null;
    state.status = payload;
    if (typeof payload.pollIntervalSeconds === "number" && !state.settingsSaving) {
      state.pollIntervalDraft = payload.pollIntervalSeconds;
    }

    // Ensure selected workspace still exists
    if (state.nav.kind === "workspace") {
      var exists = findWorkspace(state.nav.workspaceId);
      if (!exists && payload.workspaces && payload.workspaces.length > 0) {
        state.nav.workspaceId = payload.workspaces[0].id;
      }
    }

    // Keep editor selection intact if user is actively typing in a textarea
    var activeEl = document.activeElement;
    var typingInEditor = activeEl && (activeEl.id === "rendered-editor" || activeEl.id === "source-editor" || activeEl.id === "conflict-custom-editor");
    var typingInSettings = activeEl && (activeEl.id === "repo-input" || activeEl.id === "branch-input" || activeEl.id === "poll-input");

    renderSidebar();
    if (!typingInEditor && !typingInSettings) {
      renderMain();
      if (state.nav.kind === "workspace" && state.workspaceMode === "diff" && prevWsId === state.nav.workspaceId) {
        loadDiffForCurrentWorkspace();
      } else if (
        state.nav.kind === "skills" &&
        state.skillsLoaded &&
        !state.skillsLoading &&
        !state.skillCloudBusy &&
        !payload.syncing &&
        prevSyncedAt !== payload.lastSyncedAt
      ) {
        loadSkills();
      }
    } else if (typingInEditor) {
      updateEditorToolbarState();
    }
  }

  function connectSse() {
    if (state.sseSource) {
      try { state.sseSource.close(); } catch (_e) {}
      state.sseSource = null;
    }
    var es;
    try {
      es = new EventSource("/api/events");
    } catch (_e) {
      scheduleSseReconnect();
      return;
    }
    state.sseSource = es;

    es.onopen = function () {
      state.sseConnected = true;
      state.sseRetryMs = 1500;
      renderSidebar();
      if (state.nav.kind === "settings") {
        var el = document.getElementById("sse-state-val");
        if (el) el.textContent = "Connected";
      }
    };

    es.addEventListener("status", function (ev) {
      try {
        var payload = JSON.parse(ev.data);
        applyStatusPayload(payload);
      } catch (_e) {}
    });

    es.addEventListener("log", function (ev) {
      try {
        var logEvent = JSON.parse(ev.data);
        if (state.status) {
          if (!Array.isArray(state.status.recentEvents)) {
            state.status.recentEvents = [];
          }
          state.status.recentEvents.push(logEvent);
          if (state.status.recentEvents.length > 200) {
            state.status.recentEvents.shift();
          }
          if (state.nav.kind === "settings") {
            renderSettingsLogList();
          }
        }
      } catch (_e) {}
    });

    es.onerror = function () {
      state.sseConnected = false;
      try { es.close(); } catch (_e) {}
      state.sseSource = null;
      renderSidebar();
      if (state.nav.kind === "settings") {
        var el = document.getElementById("sse-state-val");
        if (el) el.textContent = "Reconnecting";
      }
      scheduleSseReconnect();
    };
  }

  function scheduleSseReconnect() {
    var wait = state.sseRetryMs;
    state.sseRetryMs = Math.min(state.sseRetryMs * 1.5, 8000);
    window.setTimeout(function () {
      connectSse();
    }, wait);
  }

  /* -------------------- State Lookups -------------------- */

  function findWorkspace(wsId) {
    if (!state.status || !Array.isArray(state.status.workspaces)) return null;
    for (var i = 0; i < state.status.workspaces.length; i++) {
      if (state.status.workspaces[i].id === wsId) return state.status.workspaces[i];
    }
    return null;
  }

  function getSelectedTarget(ws) {
    if (!ws || !ws.targets || ws.targets.length === 0) return null;
    var key = state.selectedTargetByWorkspace[ws.id];
    for (var i = 0; i < ws.targets.length; i++) {
      if (ws.targets[i].key === key) return ws.targets[i];
    }
    // Prefer first installed target, else first target
    for (var j = 0; j < ws.targets.length; j++) {
      if (ws.targets[j].installed) {
        state.selectedTargetByWorkspace[ws.id] = ws.targets[j].key;
        return ws.targets[j];
      }
    }
    state.selectedTargetByWorkspace[ws.id] = ws.targets[0].key;
    return ws.targets[0];
  }

  function getSelectedSourceKey(ws) {
    if (!ws) return "base";
    var sel = state.selectedSourceByWorkspace[ws.id];
    if (!sel) {
      sel = "base";
      state.selectedSourceByWorkspace[ws.id] = sel;
    }
    return sel;
  }

  function getServerSourceContent(ws, sourceKey) {
    if (!ws) return "";
    if (sourceKey === "base") return ws.baseContent || "";
    if (sourceKey === "default-override") return ws.defaultOverride || "";
    if (sourceKey.indexOf("override:") === 0) {
      var agentKey = sourceKey.slice("override:".length);
      return (ws.overrides && ws.overrides[agentKey]) || "";
    }
    return "";
  }

  function getRenderedDraftKey(wsId, targetKey) {
    return "rendered:" + wsId + ":" + targetKey;
  }

  function getSourceDraftKey(wsId, sourceKey) {
    return "source:" + wsId + ":" + sourceKey;
  }

  function isRenderedDirty(ws, target) {
    if (!ws || !target) return false;
    var dk = getRenderedDraftKey(ws.id, target.key);
    return Object.prototype.hasOwnProperty.call(state.drafts, dk) && state.drafts[dk] !== (target.renderedContent || "");
  }

  function isSourceDirty(ws, sourceKey) {
    if (!ws) return false;
    var dk = getSourceDraftKey(ws.id, sourceKey);
    return Object.prototype.hasOwnProperty.call(state.drafts, dk) && state.drafts[dk] !== getServerSourceContent(ws, sourceKey);
  }

  function workspaceHasOutsideEdits(ws) {
    if (!ws || !ws.targets) return false;
    for (var i = 0; i < ws.targets.length; i++) {
      if (ws.targets[i].status === "changed-outside") return true;
    }
    return false;
  }

  /* -------------------- Icons (inline SVG) -------------------- */

  var ICONS = {
    logo: '<svg width="12" height="12" viewBox="0 0 16 16" fill="none"><path d="M3 3.5h10M3 8h6.5M3 12.5h10" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    sync: '<svg width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M13.5 8a5.5 5.5 0 0 1-9.45 3.82M2.5 8a5.5 5.5 0 0 1 9.45-3.82M12.5 2.5v2.7H9.8M3.5 13.5v-2.7h2.7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    globe: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="5.75" stroke="currentColor" stroke-width="1.4"/><path d="M2.5 8h11M8 2.25c1.6 1.6 2.3 3.6 2.3 5.75S9.6 12.15 8 13.75C6.4 12.15 5.7 10.15 5.7 8S6.4 3.85 8 2.25Z" stroke="currentColor" stroke-width="1.3"/></svg>',
    folder: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M2.25 4.25c0-.69.56-1.25 1.25-1.25h2.9l1.35 1.5h4.75c.69 0 1.25.56 1.25 1.25v6c0 .69-.56 1.25-1.25 1.25h-9c-.69 0-1.25-.56-1.25-1.25v-7.5Z" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/></svg>',
    spark: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M8 2.2l1.45 3.85L13.3 7.5l-3.85 1.45L8 12.8l-1.45-3.85L2.7 7.5l3.85-1.45L8 2.2Z" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/></svg>',
    sliders: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/><circle cx="5.5" cy="4.5" r="1.4" fill="var(--bg-sidebar)" stroke="currentColor" stroke-width="1.35"/><circle cx="10.5" cy="8" r="1.4" fill="var(--bg-sidebar)" stroke="currentColor" stroke-width="1.35"/><circle cx="6.5" cy="11.5" r="1.4" fill="var(--bg-sidebar)" stroke="currentColor" stroke-width="1.35"/></svg>',
    copy: '<svg width="13" height="13" viewBox="0 0 16 16" fill="none"><rect x="5.5" y="5.5" width="7.5" height="7.5" rx="1.4" stroke="currentColor" stroke-width="1.35"/><path d="M10.5 5.5V4.2c0-.66-.54-1.2-1.2-1.2H4.2C3.54 3 3 3.54 3 4.2v5.1c0 .66.54 1.2 1.2 1.2h1.3" stroke="currentColor" stroke-width="1.35"/></svg>',
    menu: '<svg width="15" height="15" viewBox="0 0 16 16" fill="none"><path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
    chevronDown: '<svg width="12" height="12" viewBox="0 0 16 16" fill="none"><path d="M4.5 6.5L8 10l3.5-3.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    chevronRight: '<svg width="12" height="12" viewBox="0 0 16 16" fill="none"><path d="M6.5 4.5L10 8l-3.5 3.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    plus: '<svg width="12" height="12" viewBox="0 0 16 16" fill="none"><path d="M8 3.2v9.6M3.2 8h9.6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>'
  };

  /* -------------------- Sidebar Rendering -------------------- */

  function computeSyncBadge() {
    var st = state.status;
    if (!st) return { cls: "muted", text: "Loading" };
    if (st.syncing || state.syncingAction) return { cls: "syncing", text: "Syncing" };
    if (st.conflictCount > 0) {
      return {
        cls: "warn",
        text: st.conflictCount + (st.conflictCount === 1 ? " conflict" : " conflicts")
      };
    }
    if (!state.sseConnected && st.lastError) return { cls: "error", text: "Offline / Error" };
    if (st.lastError) return { cls: "error", text: "Sync error" };
    if (!state.sseConnected) return { cls: "error", text: "Offline" };
    if (!st.repoConnected) return { cls: "muted", text: "Not connected" };
    return { cls: "ok", text: "Synced" };
  }

  function renderSidebar() {
    var el = document.getElementById("sidebar");
    if (!el) return;
    el.classList.toggle("open", state.sidebarOpen);
    var backdrop = document.getElementById("sidebar-backdrop");
    if (backdrop) backdrop.classList.toggle("open", state.sidebarOpen);

    var st = state.status;
    var badge = computeSyncBadge();
    var isSyncing = Boolean((st && st.syncing) || state.syncingAction);
    var globalWs = findWorkspace("global");
    var projectWorkspaces = st && st.workspaces ? st.workspaces.filter(function (w) { return w.kind === "project"; }) : [];

    var linkedSlugs = {};
    for (var i = 0; i < projectWorkspaces.length; i++) {
      linkedSlugs[projectWorkspaces[i].slug] = true;
    }

    var discovered = (st && st.discoveredProjects ? st.discoveredProjects : []).filter(function (p) {
      return !linkedSlugs[p.slug];
    });
    var discoveredSlugs = {};
    for (var d = 0; d < discovered.length; d++) {
      discoveredSlugs[discovered[d].slug] = true;
    }
    var pending = (st && st.pendingProjects ? st.pendingProjects : []).filter(function (p) {
      return !linkedSlugs[p.slug] && !discoveredSlugs[p.slug];
    });

    var html = [];
    html.push('<div class="sidebar-header">');
    html.push('  <div class="brand-row">');
    html.push('    <div class="brand"><span class="brand-mark">' + ICONS.logo + '</span><span>Agent Files</span></div>');
    html.push('    <button class="icon-btn' + (isSyncing ? ' spinning' : '') + '" data-action="sync-now" title="Sync now"' + (isSyncing ? ' disabled' : '') + '>' + ICONS.sync + '</button>');
    html.push('  </div>');
    html.push('  <div class="sync-row">');
    html.push('    <span class="status-pill ' + badge.cls + '" title="' + esc(st && st.lastError ? st.lastError : badge.text) + '"><span class="dot"></span>' + esc(badge.text) + '</span>');
    if (st && st.lastSyncedAt) {
      html.push('  <span style="font-size:11px;color:var(--text-muted);" title="' + esc(st.lastSyncedAt) + '">' + esc(formatRelative(st.lastSyncedAt)) + '</span>');
    }
    html.push('  </div>');
    html.push('</div>');

    html.push('<div class="sidebar-scroll">');

    // Global section
    html.push('<div class="nav-section">');
    var globalActive = state.nav.kind === "workspace" && state.nav.workspaceId === "global";
    var globalConflicts = globalWs && globalWs.conflicts ? globalWs.conflicts.length : 0;
    var globalOutside = globalWs && workspaceHasOutsideEdits(globalWs);
    html.push('<button class="nav-item' + (globalActive ? ' active' : '') + '" data-action="nav-workspace" data-ws-id="global">');
    html.push(ICONS.globe);
    html.push('<span class="nav-label">Global</span>');
    if (globalConflicts > 0) {
      html.push('<span class="nav-badge warn" title="Unresolved conflicts">' + globalConflicts + '</span>');
    } else if (globalOutside) {
      html.push('<span class="nav-badge warn" title="Changed outside">Edited</span>');
    }
    html.push('</button>');
    html.push('</div>');

    // Projects section
    html.push('<div class="nav-section">');
    html.push('  <div class="nav-section-header">');
    html.push('    <span>Projects</span>');
    html.push('    <button class="nav-add-btn" data-action="open-add-project" title="Add local project">' + ICONS.plus + ' Add</button>');
    html.push('  </div>');

    if (projectWorkspaces.length === 0 && discovered.length === 0 && pending.length === 0) {
      html.push('<div style="padding:4px 8px;font-size:11.5px;color:var(--text-muted);">No projects linked</div>');
    }

    for (var p = 0; p < projectWorkspaces.length; p++) {
      var pw = projectWorkspaces[p];
      var pActive = state.nav.kind === "workspace" && state.nav.workspaceId === pw.id;
      var pConf = pw.conflicts ? pw.conflicts.length : 0;
      var pOut = workspaceHasOutsideEdits(pw);
      html.push('<button class="nav-item' + (pActive ? ' active' : '') + '" data-action="nav-workspace" data-ws-id="' + esc(pw.id) + '" title="' + esc(pw.localRootPath || pw.name) + '">');
      html.push(ICONS.folder);
      html.push('<span class="nav-label">' + esc(pw.name) + '</span>');
      if (pConf > 0) {
        html.push('<span class="nav-badge warn">' + pConf + '</span>');
      } else if (pOut) {
        html.push('<span class="nav-badge warn">Edited</span>');
      }
      html.push('</button>');
    }

    // Pending / Discovered
    if (discovered.length > 0 || pending.length > 0) {
      html.push('<div class="nav-section-header" style="margin-top:8px;"><span>Pending / Discovered</span></div>');

      for (var k = 0; k < discovered.length; k++) {
        var dp = discovered[k];
        html.push('<div class="pending-card">');
        html.push('  <div class="pending-top">');
        html.push('    <span class="pending-name" title="' + esc(dp.name) + '">' + esc(dp.name) + '</span>');
        html.push('    <button class="btn btn-sm btn-primary" data-action="quick-link-project" data-slug="' + esc(dp.slug) + '" data-path="' + esc(dp.localPath) + '">Link</button>');
        html.push('  </div>');
        html.push('  <div class="pending-path" title="' + esc(dp.localPath) + '">' + esc(dp.localPath) + '</div>');
        html.push('</div>');
      }

      for (var j = 0; j < pending.length; j++) {
        var pp = pending[j];
        html.push('<div class="pending-card">');
        html.push('  <div class="pending-top">');
        html.push('    <span class="pending-name" title="' + esc(pp.name) + '">' + esc(pp.name) + '</span>');
        html.push('    <button class="btn btn-sm" data-action="open-link-project" data-slug="' + esc(pp.slug) + '" data-name="' + esc(pp.name) + '">Link</button>');
        html.push('  </div>');
        if (pp.remoteCanonicalKey) {
          html.push('  <div class="pending-path" title="' + esc(pp.remoteCanonicalKey) + '">' + esc(pp.remoteCanonicalKey) + '</div>');
        }
        html.push('</div>');
      }
    }

    html.push('</div>'); // end Projects section
    html.push('</div>'); // end sidebar-scroll

    // Sidebar footer
    var skillsActive = state.nav.kind === "skills";
    var settingsActive = state.nav.kind === "settings";
    var savedTheme = getSavedTheme();
    var themeLabel = savedTheme === "system" ? "Auto" : (savedTheme === "dark" ? "Dark" : "Light");

    var syncedSkillCount = st && Array.isArray(st.syncedSkills) ? st.syncedSkills.length : 0;
    var skillConflictCount = st && Array.isArray(st.skillConflicts) ? st.skillConflicts.length : 0;

    html.push('<div class="sidebar-footer">');
    html.push('  <button class="nav-item' + (skillsActive ? ' active' : '') + '" data-action="nav-skills">');
    html.push(ICONS.spark);
    html.push('    <span class="nav-label">Skills</span>');
    if (skillConflictCount > 0) {
      html.push('  <span class="nav-badge warn">' + skillConflictCount + '</span>');
    } else if (syncedSkillCount > 0) {
      html.push('  <span class="nav-badge muted">' + syncedSkillCount + ' synced</span>');
    } else {
      html.push('  <span class="nav-badge muted">Local</span>');
    }
    html.push('  </button>');
    html.push('  <button class="nav-item' + (settingsActive ? ' active' : '') + '" data-action="nav-settings">');
    html.push(ICONS.sliders);
    html.push('    <span class="nav-label">Sync &amp; Settings</span>');
    if (st && !st.repoConnected) {
      html.push('  <span class="nav-badge warn">Setup</span>');
    } else if (st && st.lastError) {
      html.push('  <span class="nav-badge error">!</span>');
    }
    html.push('  </button>');
    html.push('  <div class="sidebar-meta">');
    html.push('    <span>' + esc(st && st.version ? ("v" + st.version) : "v2") + '</span>');
    html.push('    <button class="theme-toggle" data-action="cycle-theme" title="Switch color theme">Theme: ' + esc(themeLabel) + '</button>');
    html.push('  </div>');
    html.push('</div>');

    el.innerHTML = html.join("");

    // Update mobile header badge too
    var mobileTitle = document.getElementById("mobile-title");
    if (mobileTitle) {
      if (state.nav.kind === "skills") mobileTitle.textContent = "Skills";
      else if (state.nav.kind === "settings") mobileTitle.textContent = "Sync & Settings";
      else {
        var curWs = findWorkspace(state.nav.workspaceId);
        mobileTitle.textContent = curWs ? curWs.name : "Agent Files";
      }
    }
  }

  /* -------------------- Main View Router -------------------- */

  function renderMain() {
    var container = document.getElementById("main-content");
    if (!container) return;

    if (!state.status) {
      container.innerHTML = '<div class="empty-state"><div class="empty-title">Connecting to local daemon...</div></div>';
      return;
    }

    if (state.nav.kind === "skills") {
      renderSkillsView(container);
      return;
    }
    if (state.nav.kind === "settings") {
      renderSettingsView(container);
      return;
    }

    var ws = findWorkspace(state.nav.workspaceId);
    if (!ws) {
      container.innerHTML = '<div class="empty-state"><div class="empty-title">Workspace not found</div></div>';
      return;
    }
    renderWorkspaceView(container, ws);
  }

  /* -------------------- Workspace View -------------------- */

  function renderWorkspaceView(container, ws) {
    var target = getSelectedTarget(ws);
    var conflictCount = ws.conflicts ? ws.conflicts.length : 0;
    var mode = state.workspaceMode;

    var html = [];
    html.push('<div class="view-header">');
    html.push('  <div class="view-title-group">');
    html.push('    <h1 class="view-title">' + esc(ws.name) + '</h1>');
    if (ws.kind === "project" && ws.localRootPath) {
      html.push('  <span class="view-subtitle" title="' + esc(ws.localRootPath) + '">' + esc(ws.localRootPath) + '</span>');
    } else if (ws.kind === "global") {
      html.push('  <span class="view-subtitle">User-wide agent instructions</span>');
    }
    html.push('  </div>');
    html.push('  <div class="header-actions">');
    html.push('    <div class="segmented" role="tablist">');
    html.push('      <button class="seg-btn' + (mode === "rendered" ? ' active' : '') + '" data-action="set-ws-mode" data-mode="rendered">Rendered</button>');
    html.push('      <button class="seg-btn' + (mode === "source" ? ' active' : '') + '" data-action="set-ws-mode" data-mode="source">Source</button>');
    html.push('      <button class="seg-btn' + (mode === "diff" ? ' active' : '') + '" data-action="set-ws-mode" data-mode="diff">Differences</button>');
    html.push('      <button class="seg-btn' + (mode === "conflicts" ? ' active' : '') + (conflictCount > 0 ? ' has-conflicts' : '') + '" data-action="set-ws-mode" data-mode="conflicts">Conflicts' + (conflictCount > 0 ? ' <span class="seg-count">' + conflictCount + '</span>' : '') + '</button>');
    html.push('    </div>');
    if (ws.kind === "project") {
      html.push('  <button class="btn btn-sm btn-danger" data-action="confirm-remove-project" data-slug="' + esc(ws.slug) + '" data-name="' + esc(ws.name) + '">Disconnect</button>');
    }
    html.push('  </div>');
    html.push('</div>');

    // Target pill tabs shown for Rendered and Differences
    if ((mode === "rendered" || mode === "diff") && ws.targets && ws.targets.length > 0) {
      html.push('<div class="target-bar">');
      for (var i = 0; i < ws.targets.length; i++) {
        var t = ws.targets[i];
        var active = target && target.key === t.key;
        var dirty = isRenderedDirty(ws, t);
        var stateLabel = formatTargetState(t.status);
        html.push('<button class="target-pill' + (active ? ' active' : '') + '" data-action="select-target" data-key="' + esc(t.key) + '">');
        html.push('  <span class="agent-dot" style="background:' + safeHex(t.accent) + '"></span>');
        html.push('  <span>' + esc(t.title) + '</span>');
        if (dirty) {
          html.push('  <span class="dirty-dot" title="Unsaved changes"></span>');
        }
        html.push('  <span class="target-state ' + esc(t.status) + '">' + esc(stateLabel) + '</span>');
        html.push('</button>');
      }
      html.push('</div>');
    }

    if (mode === "rendered") {
      html.push(buildRenderedModeHtml(ws, target));
    } else if (mode === "source") {
      html.push(buildSourceModeHtml(ws));
    } else if (mode === "diff") {
      html.push(buildDiffModeHtml(ws, target));
    } else if (mode === "conflicts") {
      html.push(buildConflictsModeHtml(ws));
    }

    container.innerHTML = html.join("");

    // Bind textarea values programmatically for Rendered / Source / Custom Conflict editors
    if (mode === "rendered" && target) {
      var ta = document.getElementById("rendered-editor");
      if (ta) {
        var dk = getRenderedDraftKey(ws.id, target.key);
        ta.value = Object.prototype.hasOwnProperty.call(state.drafts, dk) ? state.drafts[dk] : (target.renderedContent || "");
        wireEditorElement(ta, dk, function () { saveRendered(); });
      }
    } else if (mode === "source") {
      var srcKey = getSelectedSourceKey(ws);
      var sta = document.getElementById("source-editor");
      if (sta) {
        var sdk = getSourceDraftKey(ws.id, srcKey);
        sta.value = Object.prototype.hasOwnProperty.call(state.drafts, sdk) ? state.drafts[sdk] : getServerSourceContent(ws, srcKey);
        wireEditorElement(sta, sdk, function () { saveSource(); });
      }
    } else if (mode === "conflicts") {
      var activeConflict = getSelectedConflict(ws);
      if (activeConflict) {
        var cState = ensureConflictState(activeConflict);
        if (cState.customMode) {
          var cta = document.getElementById("conflict-custom-editor");
          if (cta) {
            cta.value = cState.customContent;
            cta.addEventListener("input", function () {
              cState.customContent = cta.value;
            });
          }
        }
      }
    }
  }

  function formatTargetState(status) {
    if (status === "synced") return "synced";
    if (status === "changed-outside") return "changed";
    if (status === "copy-only") return "copy";
    if (status === "missing") return "missing";
    if (status === "unreadable") return "error";
    return status || "";
  }

  function buildRenderedModeHtml(ws, target) {
    if (!target) {
      return '<div class="empty-state"><div class="empty-title">No targets configured in this workspace</div></div>';
    }
    var dk = getRenderedDraftKey(ws.id, target.key);
    var content = Object.prototype.hasOwnProperty.call(state.drafts, dk) ? state.drafts[dk] : (target.renderedContent || "");
    var dirty = isRenderedDirty(ws, target);
    var scope = state.saveScopeByWorkspace[ws.id] || "auto";
    var lines = countLines(content);

    var html = [];
    html.push('<div class="editor-shell">');

    // Copy-only banner (Cursor, Warp, etc.)
    if (target.status === "copy-only" || !target.writesFile) {
      html.push('<div class="banner info">');
      html.push('  <div class="banner-text">');
      html.push('    <span><strong>' + esc(target.title) + '</strong> uses copy-only rules' + (target.settingsRulesLocation ? (' in <code>' + esc(target.settingsRulesLocation) + '</code>') : '') + '.</span>');
      html.push('  </div>');
      html.push('  <div class="banner-actions">');
      html.push('    <button class="btn btn-sm btn-primary" data-action="copy-rendered">' + ICONS.copy + ' Copy rules</button>');
      html.push('  </div>');
      html.push('</div>');
    }

    // Changed-outside banner
    if (target.status === "changed-outside") {
      html.push('<div class="banner warn">');
      html.push('  <div class="banner-text">');
      html.push('    <span>This file was modified outside Agent Files on disk.</span>');
      html.push('  </div>');
      html.push('  <div class="banner-actions">');
      if (target.diskContent !== null && target.diskContent !== undefined) {
        html.push('  <button class="btn btn-sm" data-action="load-disk-content">Load disk version</button>');
      }
      html.push('    <button class="btn btn-sm btn-primary" data-action="sync-now">Sync now</button>');
      html.push('  </div>');
      html.push('</div>');
    }

    // Error banner
    if (target.status === "unreadable" || target.error) {
      html.push('<div class="banner error">');
      html.push('  <div class="banner-text"><span>' + esc(target.error || "Unable to read target file on disk.") + '</span></div>');
      html.push('</div>');
    }

    // Editor toolbar
    html.push('<div class="editor-toolbar">');
    html.push('  <div class="editor-toolbar-left">');
    if (target.path) {
      html.push('  <span class="file-path" title="' + esc(target.path) + '">' + esc(target.path) + '</span>');
    } else {
      html.push('  <span class="file-path">' + esc(target.settingsRulesLocation || (target.title + " rendered output")) + '</span>');
    }
    if (target.writesFile) {
      html.push('  <button class="btn btn-sm btn-ghost" data-action="copy-rendered" title="Copy rendered markdown">' + ICONS.copy + ' Copy</button>');
    }
    html.push('  </div>');
    html.push('  <div class="editor-toolbar-right">');
    html.push('    <span id="editor-dirty-badge" style="font-size:11.5px;color:var(--amber);display:' + (dirty ? 'inline-flex' : 'none') + ';align-items:center;gap:5px;"><span class="dirty-dot"></span>Unsaved</span>');
    html.push('    <select id="save-scope-select" class="select" data-action="change-save-scope" title="How edits map back to source files">');
    html.push('      <option value="auto"' + (scope === "auto" ? ' selected' : '') + '>Smart (Auto base/slot)</option>');
    html.push('      <option value="shared"' + (scope === "shared" ? ' selected' : '') + '>Shared (base.md)</option>');
    html.push('      <option value="override-only"' + (scope === "override-only" ? ' selected' : '') + '>Override only</option>');
    html.push('    </select>');
    html.push('    <button id="editor-revert-btn" class="btn btn-sm" data-action="revert-rendered"' + (dirty ? '' : ' disabled') + '>Revert</button>');
    html.push('    <button id="editor-save-btn" class="btn btn-sm btn-primary" data-action="save-rendered"' + (state.saving || !dirty ? ' disabled' : '') + '>' + (state.saving ? 'Saving...' : 'Save') + '</button>');
    html.push('  </div>');
    html.push('</div>');

    html.push('<textarea id="rendered-editor" class="editor-area" spellcheck="false" placeholder="Write instructions for ' + esc(target.title) + '..."></textarea>');

    html.push('<div class="editor-footer">');
    html.push('  <span id="editor-stats">' + lines + (lines === 1 ? ' line' : ' lines') + ' | ' + content.length + ' chars</span>');
    html.push('  <span>Press <span class="kbd">Cmd/Ctrl+S</span> to save</span>');
    html.push('</div>');
    html.push('</div>');

    return html.join("");
  }

  function buildSourceModeHtml(ws) {
    var srcKey = getSelectedSourceKey(ws);
    var sdk = getSourceDraftKey(ws.id, srcKey);
    var serverContent = getServerSourceContent(ws, srcKey);
    var content = Object.prototype.hasOwnProperty.call(state.drafts, sdk) ? state.drafts[sdk] : serverContent;
    var dirty = isSourceDirty(ws, srcKey);
    var lines = countLines(content);
    var slots = extractSlotNames(ws.baseContent || "");

    var html = [];
    html.push('<div class="target-bar">');
    html.push('<button class="target-pill' + (srcKey === "base" ? ' active' : '') + '" data-action="select-source" data-source-key="base">');
    html.push('  <span class="mono">base.md</span>');
    if (isSourceDirty(ws, "base")) html.push('<span class="dirty-dot"></span>');
    html.push('</button>');

    var hasDefault = Boolean(ws.defaultOverride && ws.defaultOverride.trim().length > 0);
    html.push('<button class="target-pill' + (srcKey === "default-override" ? ' active' : '') + '" data-action="select-source" data-source-key="default-override">');
    html.push('  <span class="mono">overrides/_default.md</span>');
    if (isSourceDirty(ws, "default-override")) html.push('<span class="dirty-dot"></span>');
    else if (hasDefault) html.push('<span class="target-state synced">set</span>');
    html.push('</button>');

    var targets = ws.targets || [];
    for (var i = 0; i < targets.length; i++) {
      var t = targets[i];
      var key = "override:" + t.key;
      var hasOvr = Boolean(ws.overrides && ws.overrides[t.key] && ws.overrides[t.key].trim().length > 0);
      html.push('<button class="target-pill' + (srcKey === key ? ' active' : '') + '" data-action="select-source" data-source-key="' + esc(key) + '">');
      html.push('  <span class="agent-dot" style="background:' + safeHex(t.accent) + '"></span>');
      html.push('  <span class="mono">' + esc(t.key) + '.md</span>');
      if (isSourceDirty(ws, key)) html.push('<span class="dirty-dot"></span>');
      else if (hasOvr) html.push('<span class="target-state synced">set</span>');
      html.push('</button>');
    }
    html.push('</div>');

    html.push('<div class="editor-shell">');

    // Slot visibility strip
    html.push('<div class="slot-strip">');
    if (srcKey === "base") {
      if (slots.length > 0) {
        html.push('<span>Declared slots in base.md:</span>');
        for (var s = 0; s < slots.length; s++) {
          html.push('<span class="slot-chip">{{slot:' + esc(slots[s]) + '}}</span>');
        }
      } else {
        html.push('<span>Tip: insert <span class="slot-chip">{{slot:name}}</span> placeholders in base.md to inject per-agent sections from overrides.</span>');
      }
    } else {
      if (slots.length > 0) {
        html.push('<span>Available base.md slots:</span>');
        for (var s2 = 0; s2 < slots.length; s2++) {
          html.push('<span class="slot-chip">{{slot:' + esc(slots[s2]) + '}}</span>');
        }
      } else {
        html.push('<span>Content here applies as agent-specific override or append text for this target.</span>');
      }
    }
    html.push('</div>');

    var label = srcKey === "base" ? "base.md" : (srcKey === "default-override" ? "overrides/_default.md" : ("overrides/" + srcKey.slice("override:".length) + ".md"));

    html.push('<div class="editor-toolbar">');
    html.push('  <div class="editor-toolbar-left">');
    html.push('    <span class="file-path">' + esc(ws.id + "/" + label) + '</span>');
    html.push('  </div>');
    html.push('  <div class="editor-toolbar-right">');
    html.push('    <span id="editor-dirty-badge" style="font-size:11.5px;color:var(--amber);display:' + (dirty ? 'inline-flex' : 'none') + ';align-items:center;gap:5px;"><span class="dirty-dot"></span>Unsaved</span>');
    html.push('    <button id="editor-revert-btn" class="btn btn-sm" data-action="revert-source"' + (dirty ? '' : ' disabled') + '>Revert</button>');
    html.push('    <button id="editor-save-btn" class="btn btn-sm btn-primary" data-action="save-source"' + (state.saving || !dirty ? ' disabled' : '') + '>' + (state.saving ? 'Saving...' : 'Save') + '</button>');
    html.push('  </div>');
    html.push('</div>');

    html.push('<textarea id="source-editor" class="editor-area" spellcheck="false" placeholder="Edit ' + esc(label) + '..."></textarea>');

    html.push('<div class="editor-footer">');
    html.push('  <span id="editor-stats">' + lines + (lines === 1 ? ' line' : ' lines') + ' | ' + content.length + ' chars</span>');
    html.push('  <span>Press <span class="kbd">Cmd/Ctrl+S</span> to save</span>');
    html.push('</div>');
    html.push('</div>');

    return html.join("");
  }

  function wireEditorElement(ta, draftKey, onSave) {
    ta.addEventListener("input", function () {
      state.drafts[draftKey] = ta.value;
      updateEditorToolbarState();
    });
    ta.addEventListener("keydown", function (ev) {
      if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === "s") {
        ev.preventDefault();
        onSave();
        return;
      }
      if (ev.key === "Tab") {
        ev.preventDefault();
        var start = ta.selectionStart;
        var end = ta.selectionEnd;
        ta.value = ta.value.substring(0, start) + "  " + ta.value.substring(end);
        ta.selectionStart = ta.selectionEnd = start + 2;
        state.drafts[draftKey] = ta.value;
        updateEditorToolbarState();
      }
    });
  }

  function updateEditorToolbarState() {
    var ws = state.nav.kind === "workspace" ? findWorkspace(state.nav.workspaceId) : null;
    if (!ws) return;
    var dirty = false;
    var content = "";
    if (state.workspaceMode === "rendered") {
      var target = getSelectedTarget(ws);
      if (!target) return;
      var dk = getRenderedDraftKey(ws.id, target.key);
      content = Object.prototype.hasOwnProperty.call(state.drafts, dk) ? state.drafts[dk] : (target.renderedContent || "");
      dirty = isRenderedDirty(ws, target);
    } else if (state.workspaceMode === "source") {
      var srcKey = getSelectedSourceKey(ws);
      var sdk = getSourceDraftKey(ws.id, srcKey);
      content = Object.prototype.hasOwnProperty.call(state.drafts, sdk) ? state.drafts[sdk] : getServerSourceContent(ws, srcKey);
      dirty = isSourceDirty(ws, srcKey);
    } else {
      return;
    }

    var badge = document.getElementById("editor-dirty-badge");
    if (badge) badge.style.display = dirty ? "inline-flex" : "none";
    var rev = document.getElementById("editor-revert-btn");
    if (rev) rev.disabled = !dirty;
    var sav = document.getElementById("editor-save-btn");
    if (sav) sav.disabled = state.saving || !dirty;
    var stats = document.getElementById("editor-stats");
    if (stats) {
      var lines = countLines(content);
      stats.textContent = lines + (lines === 1 ? " line" : " lines") + " | " + content.length + " chars";
    }
  }

  /* -------------------- Differences Mode -------------------- */

  function loadDiffForCurrentWorkspace() {
    if (state.nav.kind !== "workspace") return;
    var ws = findWorkspace(state.nav.workspaceId);
    if (!ws) return;
    var target = getSelectedTarget(ws);
    if (!target) return;

    var reqId = ++state.diffReqId;
    state.diffLoading = true;
    state.diffError = null;
    if (state.workspaceMode === "diff") renderMain();

    var url = "/api/diff?workspaceId=" + encodeURIComponent(ws.id) + "&reference=" + encodeURIComponent(target.key);
    apiFetch(url).then(function (data) {
      if (reqId !== state.diffReqId) return;
      state.diffLoading = false;
      state.diffData = data;
      state.diffError = null;
      if (state.nav.kind === "workspace" && state.workspaceMode === "diff") {
        renderMain();
      }
    }).catch(function (err) {
      if (reqId !== state.diffReqId) return;
      state.diffLoading = false;
      state.diffError = err.message;
      if (state.nav.kind === "workspace" && state.workspaceMode === "diff") {
        renderMain();
      }
    });
  }

  function buildDiffModeHtml(ws, target) {
    var html = [];
    html.push('<div class="pane-scroll">');
    html.push('  <div class="diff-summary-row">');
    html.push('    <span style="font-size:12.5px;color:var(--text-secondary);">Comparing all targets against reference: <strong style="color:var(--text);">' + esc(target ? target.title : "-") + '</strong></span>');
    html.push('    <button class="btn btn-sm" data-action="refresh-diff">' + ICONS.sync + ' Refresh</button>');
    html.push('  </div>');

    if (state.diffLoading && !state.diffData) {
      html.push('<div class="empty-state"><div class="empty-title">Computing differences...</div></div>');
      html.push('</div>');
      return html.join("");
    }
    if (state.diffError) {
      html.push('<div class="banner error" style="margin:0;"><div class="banner-text">' + esc(state.diffError) + '</div></div>');
      html.push('</div>');
      return html.join("");
    }
    if (!state.diffData || !Array.isArray(state.diffData.comparisons)) {
      html.push('<div class="empty-state"><div class="empty-title">No comparison data available</div></div>');
      html.push('</div>');
      return html.join("");
    }

    var accentByKey = {};
    for (var i = 0; i < (ws.targets || []).length; i++) {
      accentByKey[ws.targets[i].key] = ws.targets[i].accent;
    }

    var identicalList = [];
    var diffList = [];
    for (var c = 0; c < state.diffData.comparisons.length; c++) {
      var cmp = state.diffData.comparisons[c];
      if (cmp.identical) identicalList.push(cmp);
      else diffList.push(cmp);
    }

    if (identicalList.length > 0) {
      html.push('<div class="identical-bar">');
      html.push('  <span>Identical to ' + esc(target ? target.title : "reference") + ':</span>');
      for (var id = 0; id < identicalList.length; id++) {
        var it = identicalList[id];
        html.push('  <span class="identical-pill"><span class="agent-dot" style="background:' + safeHex(accentByKey[it.key]) + '"></span>' + esc(it.title) + '</span>');
      }
      html.push('</div>');
    }

    if (diffList.length === 0) {
      html.push('<div class="empty-state"><div class="empty-title">All targets are identical</div><div>No line differences detected against ' + esc(target ? target.title : "reference") + '.</div></div>');
    } else {
      for (var d = 0; d < diffList.length; d++) {
        var item = diffList[d];
        var collapsed = Boolean(state.collapsedDiffKeys[ws.id + ":" + item.key]);
        html.push('<div class="diff-card' + (collapsed ? ' collapsed' : '') + '">');
        html.push('  <button class="diff-card-header" data-action="toggle-diff-card" data-diff-key="' + esc(ws.id + ":" + item.key) + '">');
        html.push('    <span class="diff-card-title">' + (collapsed ? ICONS.chevronRight : ICONS.chevronDown) + '<span class="agent-dot" style="background:' + safeHex(accentByKey[item.key]) + '"></span>' + esc(item.title) + '</span>');
        html.push('    <span class="diff-stats"><span class="stat-add">+' + item.additions + '</span><span class="stat-del">-' + item.deletions + '</span></span>');
        html.push('  </button>');
        if (!collapsed) {
          html.push('  <div class="diff-table-wrap"><table class="diff-table"><tbody>');
          var hunks = item.hunks || [];
          for (var h = 0; h < hunks.length; h++) {
            var hk = hunks[h];
            html.push('<tr class="hunk-row"><td colspan="4">@@ -' + hk.oldStart + ',' + hk.oldCount + ' +' + hk.newStart + ',' + hk.newCount + ' @@</td></tr>');
            var lines = hk.lines || [];
            for (var l = 0; l < lines.length; l++) {
              var ln = lines[l];
              var rowCls = ln.kind === "added" ? "diff-line-added" : (ln.kind === "removed" ? "diff-line-removed" : "");
              var sign = ln.kind === "added" ? "+" : (ln.kind === "removed" ? "-" : " ");
              html.push('<tr class="' + rowCls + '">');
              html.push('  <td class="diff-num">' + (ln.oldNumber !== null && ln.oldNumber !== undefined ? ln.oldNumber : "") + '</td>');
              html.push('  <td class="diff-num">' + (ln.newNumber !== null && ln.newNumber !== undefined ? ln.newNumber : "") + '</td>');
              html.push('  <td class="diff-sign">' + sign + '</td>');
              html.push('  <td class="diff-code">' + renderDiffLineContent(ln) + '</td>');
              html.push('</tr>');
            }
          }
          html.push('  </tbody></table></div>');
        }
        html.push('</div>');
      }
    }

    html.push('</div>');
    return html.join("");
  }

  function renderDiffLineContent(line) {
    if (Array.isArray(line.words) && line.words.length > 0) {
      var out = [];
      for (var i = 0; i < line.words.length; i++) {
        var tok = line.words[i];
        if (tok.kind === "added") {
          out.push('<span class="diff-word-added">' + esc(tok.text) + '</span>');
        } else if (tok.kind === "removed") {
          out.push('<span class="diff-word-removed">' + esc(tok.text) + '</span>');
        } else {
          out.push(esc(tok.text));
        }
      }
      return out.join("");
    }
    return esc(line.text);
  }

  /* -------------------- Conflicts Mode -------------------- */

  function getSelectedConflict(ws) {
    if (!ws || !ws.conflicts || ws.conflicts.length === 0) return null;
    var cid = state.selectedConflictByWorkspace[ws.id];
    for (var i = 0; i < ws.conflicts.length; i++) {
      if (ws.conflicts[i].id === cid) return ws.conflicts[i];
    }
    state.selectedConflictByWorkspace[ws.id] = ws.conflicts[0].id;
    return ws.conflicts[0];
  }

  function ensureConflictState(conflict) {
    if (!state.conflictState[conflict.id]) {
      state.conflictState[conflict.id] = {
        choices: {},
        customMode: false,
        customContent: conflict.localContent || "",
        showBase: false
      };
    }
    return state.conflictState[conflict.id];
  }

  function buildConflictsModeHtml(ws) {
    var html = [];
    html.push('<div class="pane-scroll">');

    if (!ws.conflicts || ws.conflicts.length === 0) {
      html.push('<div class="empty-state"><div class="empty-title">No active conflicts</div><div>All files in ' + esc(ws.name) + ' are clean and resolved.</div></div>');
      html.push('</div>');
      return html.join("");
    }

    var conflict = getSelectedConflict(ws);
    var cState = ensureConflictState(conflict);

    if (ws.conflicts.length > 1) {
      html.push('<div class="conflict-selector">');
      for (var i = 0; i < ws.conflicts.length; i++) {
        var c = ws.conflicts[i];
        html.push('<button class="target-pill' + (c.id === conflict.id ? ' active' : '') + '" data-action="select-conflict" data-conflict-id="' + esc(c.id) + '">');
        html.push('  <span class="mono">' + esc(c.repoPath) + '</span>');
        html.push('  <span class="target-state changed-outside">' + (c.hunks ? c.hunks.length : 0) + ' hunks</span>');
        html.push('</button>');
      }
      html.push('</div>');
    }

    var sourceBadge = conflict.source === "external-disk-divergence" ? "External disk divergence" : "Local vs Remote";
    html.push('<div class="conflict-header-card">');
    html.push('  <div style="display:flex;flex-direction:column;gap:3px;">');
    html.push('    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">');
    html.push('      <strong class="mono">' + esc(conflict.repoPath) + '</strong>');
    html.push('      <span class="target-state changed-outside">' + esc(sourceBadge) + '</span>');
    html.push('    </div>');
    html.push('    <span style="font-size:11.5px;color:var(--text-muted);">Detected ' + esc(formatRelative(conflict.detectedAt)) + ' (' + esc(formatTime(conflict.detectedAt)) + ')</span>');
    html.push('  </div>');
    html.push('  <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">');
    if (!cState.customMode && conflict.hunks && conflict.hunks.length > 0) {
      html.push('  <button class="btn btn-sm" data-action="toggle-conflict-base">' + (cState.showBase ? 'Hide Base' : 'Show Base') + '</button>');
      html.push('  <button class="btn btn-sm" data-action="choose-all-hunks" data-choice="local">All Local</button>');
      html.push('  <button class="btn btn-sm" data-action="choose-all-hunks" data-choice="remote">All Remote</button>');
    }
    html.push('    <button class="btn btn-sm' + (cState.customMode ? ' btn-primary' : '') + '" data-action="toggle-conflict-custom">' + (cState.customMode ? 'Back to Hunks' : 'Custom Edit') + '</button>');
    html.push('  </div>');
    html.push('</div>');

    if (cState.customMode) {
      html.push('<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">');
      html.push('  <span style="font-size:12px;color:var(--text-secondary);">Load into custom editor:</span>');
      html.push('  <button class="btn btn-sm" data-action="seed-custom" data-seed="local">Local</button>');
      html.push('  <button class="btn btn-sm" data-action="seed-custom" data-seed="remote">Remote</button>');
      html.push('  <button class="btn btn-sm" data-action="seed-custom" data-seed="base">Base</button>');
      html.push('</div>');
      html.push('<textarea id="conflict-custom-editor" class="conflict-custom-editor" spellcheck="false"></textarea>');
      html.push('<div class="conflict-footer">');
      html.push('  <span style="font-size:12px;color:var(--text-secondary);">Saving custom text will resolve this conflict and trigger sync.</span>');
      html.push('  <button class="btn btn-primary" data-action="resolve-conflict" data-mode="custom"' + (state.saving ? ' disabled' : '') + '>Resolve &amp; Sync</button>');
      html.push('</div>');
    } else if (!conflict.hunks || conflict.hunks.length === 0) {
      // Whole-file fallback when no individual hunks are present
      html.push('<div class="hunk-card">');
      html.push('  <div class="hunk-grid' + (cState.showBase ? ' with-base' : '') + '">');
      if (cState.showBase) {
        html.push('  <div class="hunk-col base"><div class="hunk-col-label">Base</div><pre class="hunk-pre">' + esc(conflict.baseContent || "") + '</pre></div>');
      }
      html.push('    <div class="hunk-col local"><div class="hunk-col-label">Local</div><pre class="hunk-pre">' + esc(conflict.localContent || "") + '</pre></div>');
      html.push('    <div class="hunk-col remote"><div class="hunk-col-label">Remote</div><pre class="hunk-pre">' + esc(conflict.remoteContent || "") + '</pre></div>');
      html.push('  </div>');
      html.push('</div>');
      html.push('<div class="conflict-footer">');
      html.push('  <span style="font-size:12px;color:var(--text-secondary);">Choose which full version to keep or switch to Custom Edit.</span>');
      html.push('  <div style="display:flex;gap:8px;">');
      html.push('    <button class="btn" data-action="resolve-conflict" data-mode="local"' + (state.saving ? ' disabled' : '') + '>Keep Local &amp; Sync</button>');
      html.push('    <button class="btn btn-primary" data-action="resolve-conflict" data-mode="remote"' + (state.saving ? ' disabled' : '') + '>Use Remote &amp; Sync</button>');
      html.push('  </div>');
      html.push('</div>');
    } else {
      var decidedCount = 0;
      for (var h = 0; h < conflict.hunks.length; h++) {
        var hunk = conflict.hunks[h];
        var ch = cState.choices[hunk.id] || null;
        if (ch) decidedCount++;
        html.push('<div class="hunk-card">');
        html.push('  <div class="hunk-header">');
        html.push('    <div class="hunk-title">');
        html.push('      <span>Hunk #' + (h + 1) + '</span>');
        html.push('      <span style="font-size:11px;font-weight:400;color:var(--text-muted);">Line ' + (hunk.startLine + 1) + '</span>');
        html.push('    </div>');
        html.push('    <div class="hunk-choice-group">');
        html.push('      <button class="choice-btn' + (ch === "local" ? ' selected-local' : '') + '" data-action="choose-hunk" data-hunk-id="' + esc(hunk.id) + '" data-choice="local">Keep Local</button>');
        html.push('      <button class="choice-btn' + (ch === "remote" ? ' selected-remote' : '') + '" data-action="choose-hunk" data-hunk-id="' + esc(hunk.id) + '" data-choice="remote">Use Remote</button>');
        html.push('      <button class="choice-btn' + (ch === "both" ? ' selected-both' : '') + '" data-action="choose-hunk" data-hunk-id="' + esc(hunk.id) + '" data-choice="both">Keep Both</button>');
        html.push('    </div>');
        html.push('  </div>');
        html.push('  <div class="hunk-grid' + (cState.showBase ? ' with-base' : '') + '">');
        if (cState.showBase) {
          html.push('  <div class="hunk-col base">');
          html.push('    <div class="hunk-col-label">Base</div>');
          html.push('    <pre class="hunk-pre">' + formatHunkLines(hunk.baseLines) + '</pre>');
          html.push('  </div>');
        }
        html.push('    <div class="hunk-col local">');
        html.push('      <div class="hunk-col-label">Local</div>');
        html.push('      <pre class="hunk-pre">' + formatHunkLines(hunk.localLines) + '</pre>');
        html.push('    </div>');
        html.push('    <div class="hunk-col remote">');
        html.push('      <div class="hunk-col-label">Remote</div>');
        html.push('      <pre class="hunk-pre">' + formatHunkLines(hunk.remoteLines) + '</pre>');
        html.push('    </div>');
        html.push('  </div>');
        html.push('</div>');
      }

      var allDecided = decidedCount === conflict.hunks.length;
      html.push('<div class="conflict-footer">');
      html.push('  <span style="font-size:12px;color:var(--text-secondary);">' + decidedCount + ' of ' + conflict.hunks.length + ' hunks decided</span>');
      html.push('  <button class="btn btn-primary" data-action="resolve-conflict" data-mode="hunks"' + (state.saving || !allDecided ? ' disabled' : '') + '>' + (state.saving ? 'Resolving...' : 'Resolve &amp; Sync') + '</button>');
      html.push('</div>');
    }

    html.push('</div>');
    return html.join("");
  }

  function formatHunkLines(lines) {
    if (!lines || lines.length === 0) {
      return '<span class="hunk-empty">(empty)</span>';
    }
    return esc(lines.join("\\n"));
  }

  /* -------------------- Skills View -------------------- */

  function loadSkills() {
    state.skillsLoading = true;
    if (state.nav.kind === "skills") renderMain();

    apiFetch("/api/skills").then(function (data) {
      state.skillsLoading = false;
      state.skillsLoaded = true;
      state.skillsLocations = (data && data.locations) || [];
      state.skillsList = (data && data.skills) || [];
      ensureSelectedSkill();
      if (state.nav.kind === "skills") renderMain();
    }).catch(function (err) {
      state.skillsLoading = false;
      showToast("Failed to load skills: " + err.message, "error");
      if (state.nav.kind === "skills") renderMain();
    });
  }

  function ensureSelectedSkill() {
    if (!state.skillsList || state.skillsList.length === 0) {
      state.selectedSkillName = null;
      state.selectedSkillLocationId = null;
      return;
    }
    var found = null;
    for (var i = 0; i < state.skillsList.length; i++) {
      if (state.skillsList[i].name === state.selectedSkillName) {
        found = state.skillsList[i];
        break;
      }
    }
    if (!found) {
      found = state.skillsList[0];
      state.selectedSkillName = found.name;
    }

    var instKeys = Object.keys(found.installations || {});
    if (
      !state.selectedSkillLocationId ||
      (state.selectedSkillLocationId !== "cloud" && !found.installations[state.selectedSkillLocationId])
    ) {
      state.selectedSkillLocationId = instKeys.length > 0 ? instKeys[0] : (found.cloudSynced ? "cloud" : null);
    }
    if (!state.skillSyncSourceId || !found.installations[state.skillSyncSourceId]) {
      state.skillSyncSourceId = instKeys.length > 0 ? instKeys[0] : null;
      initDefaultSkillTargets(state.skillSyncSourceId);
    }

    if (state.selectedSkillLocationId) {
      loadSkillDoc(state.selectedSkillLocationId, found.name);
    } else {
      state.skillDocContent = "";
    }
  }

  function initDefaultSkillTargets(sourceLocId) {
    var map = {};
    for (var i = 0; i < state.skillsLocations.length; i++) {
      var loc = state.skillsLocations[i];
      if (loc.available && loc.id !== sourceLocId) {
        map[loc.id] = true;
      }
    }
    state.skillSyncTargets = map;
  }

  function loadSkillDoc(locationId, skillName) {
    var reqId = ++state.skillDocReqId;
    state.skillDocLoading = true;
    var url = "/api/skills/doc?locationId=" + encodeURIComponent(locationId) + "&name=" + encodeURIComponent(skillName);
    apiFetch(url).then(function (res) {
      if (reqId !== state.skillDocReqId) return;
      state.skillDocLoading = false;
      state.skillDocContent = (res && res.content) || "";
      var pre = document.getElementById("skill-doc-preview");
      if (pre) pre.textContent = state.skillDocContent || "(empty SKILL.md)";
    }).catch(function (err) {
      if (reqId !== state.skillDocReqId) return;
      state.skillDocLoading = false;
      state.skillDocContent = "Failed to load SKILL.md: " + err.message;
      var pre = document.getElementById("skill-doc-preview");
      if (pre) pre.textContent = state.skillDocContent;
    });
  }

  function formatSkillState(st) {
    if (st === "synchronized") return { cls: "synced", label: "Synced" };
    if (st === "differs") return { cls: "changed-outside", label: "Differs" };
    if (st === "conflict") return { cls: "unreadable", label: "Conflict" };
    return { cls: "missing", label: "Missing" };
  }

  function renderSkillsView(container) {
    var st = state.status;
    var repoConnected = Boolean(st && st.repoConnected);
    var cloudCount = 0;
    for (var ci = 0; ci < state.skillsList.length; ci++) {
      if (state.skillsList[ci].cloudSynced) cloudCount++;
    }
    var headerBadgeText = cloudCount > 0
      ? (cloudCount + (cloudCount === 1 ? " synced across machines" : " synced across machines"))
      : (repoConnected ? "Cloud sync available" : "Local only");

    var html = [];
    html.push('<div class="view-header">');
    html.push('  <div class="view-title-group">');
    html.push('    <h1 class="view-title">Skills</h1>');
    html.push('    <span class="nav-badge muted">' + esc(headerBadgeText) + '</span>');
    html.push('    <span class="view-subtitle">Compare across installed agents and sync selected skills via your private repository</span>');
    html.push('  </div>');
    html.push('  <div class="header-actions">');
    html.push('    <button class="btn btn-sm" data-action="refresh-skills"' + (state.skillsLoading ? ' disabled' : '') + '>' + ICONS.sync + ' Refresh</button>');
    html.push('  </div>');
    html.push('</div>');

    if (state.skillsLoading && !state.skillsLoaded) {
      html.push('<div class="empty-state"><div class="empty-title">Scanning local skill directories...</div></div>');
      container.innerHTML = html.join("");
      return;
    }

    var filter = (state.skillsFilter || "").toLowerCase().trim();
    var filtered = state.skillsList.filter(function (sk) {
      if (!filter) return true;
      return sk.name.toLowerCase().indexOf(filter) !== -1 || (sk.summary || "").toLowerCase().indexOf(filter) !== -1;
    });

    var selected = null;
    for (var i = 0; i < state.skillsList.length; i++) {
      if (state.skillsList[i].name === state.selectedSkillName) {
        selected = state.skillsList[i];
        break;
      }
    }

    html.push('<div class="skills-layout">');
    // Left pane
    html.push('<div class="skills-list-pane">');
    html.push('  <div class="skills-search-wrap">');
    html.push('    <input id="skills-filter-input" class="input" type="search" placeholder="Filter skills..." value="' + esc(state.skillsFilter) + '">');
    html.push('  </div>');
    html.push('  <div class="skills-list">');
    if (filtered.length === 0) {
      html.push('<div style="padding:16px 10px;font-size:12px;color:var(--text-muted);text-align:center;">No local skills found</div>');
    } else {
      for (var s = 0; s < filtered.length; s++) {
        var sk = filtered[s];
        var badge = formatSkillState(sk.state);
        var active = selected && selected.name === sk.name;
        html.push('<button class="skill-row' + (active ? ' active' : '') + '" data-action="select-skill" data-skill-name="' + esc(sk.name) + '">');
        html.push('  <div class="skill-row-top">');
        html.push('    <span class="skill-name">' + esc(sk.name) + '</span>');
        html.push('    <span style="display:inline-flex;align-items:center;gap:4px;">');
        if (sk.cloudSynced) {
          html.push('    <span class="nav-badge muted">Cloud</span>');
        } else if (sk.systemLinked) {
          html.push('    <span class="nav-badge muted">System</span>');
        }
        html.push('      <span class="target-state ' + badge.cls + '">' + badge.label + '</span>');
        html.push('    </span>');
        html.push('  </div>');
        if (sk.summary) {
          html.push('  <div class="skill-summary">' + esc(sk.summary) + '</div>');
        }
        html.push('</button>');
      }
    }
    html.push('  </div>');
    html.push('</div>');

    // Right pane
    html.push('<div class="skills-detail-pane">');
    if (!selected) {
      html.push('<div class="empty-state"><div class="empty-title">Select a skill</div><div>Inspect installed agent locations, view SKILL.md, and copy between agents locally.</div></div>');
    } else {
      var sBadge = formatSkillState(selected.state);
      var installedLocIds = Object.keys(selected.installations || {});
      var availableLocs = state.skillsLocations.filter(function (l) { return l.available; });

      html.push('<div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap;">');
      html.push('  <div>');
      html.push('    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">');
      html.push('      <h2 style="margin:0;font-size:15px;font-weight:600;">' + esc(selected.name) + '</h2>');
      html.push('      <span class="target-state ' + sBadge.cls + '">' + sBadge.label + '</span>');
      if (selected.cloudSynced) {
        html.push('    <span class="nav-badge muted">Cloud synced</span>');
      }
      if (selected.systemLinked) {
        html.push('    <span class="nav-badge muted">System</span>');
      }
      if (selected.tracked) {
        html.push('    <span class="nav-badge muted">Tracked</span>');
      }
      html.push('    </div>');
      if (selected.summary) {
        html.push('  <div style="margin-top:4px;font-size:12.5px;color:var(--text-secondary);">' + esc(selected.summary) + '</div>');
      }
      html.push('  </div>');
      html.push('</div>');

      // Cross-machine sync card
      var repoLabel = (st && st.repository) ? st.repository : "your private Git repository";
      var cloudHint = selected.cloudSynced
        ? ("Synced via " + repoLabel + " to ~/.agents/skills/" + selected.name + " and linked into installed agents.")
        : repoConnected
          ? ("Sync this skill across computers via " + repoLabel + "." + (selected.systemLinked ? " Linked to a system path outside your home folder (OS-specific)." : ""))
          : "Connect a private Git repository in Sync & Settings to sync skills across computers.";
      var cloudDisabled = state.skillCloudBusy || (!selected.cloudSynced && (!repoConnected || installedLocIds.length === 0));

      html.push('<div class="card">');
      html.push('  <div class="card-body">');
      html.push('    <div class="setting-row">');
      html.push('      <div class="setting-info">');
      html.push('        <div class="setting-title">Sync across machines</div>');
      html.push('        <div class="setting-desc">' + esc(cloudHint) + '</div>');
      html.push('      </div>');
      html.push('      <label class="switch">');
      html.push('        <input type="checkbox" data-action="toggle-skill-cloud" data-skill-name="' + esc(selected.name) + '"' + (selected.cloudSynced ? ' checked' : '') + (cloudDisabled ? ' disabled' : '') + '>');
      html.push('        <span class="switch-track"></span>');
      html.push('      </label>');
      html.push('    </div>');
      html.push('  </div>');
      html.push('</div>');

      // Active skill conflicts card
      if (selected.conflicts && selected.conflicts.length > 0) {
        html.push('<div class="card">');
        html.push('  <div class="card-header"><h3 class="card-title">Sync Conflicts</h3><span class="target-state unreadable">' + selected.conflicts.length + (selected.conflicts.length === 1 ? ' file' : ' files') + '</span></div>');
        html.push('  <div class="card-body" style="display:flex;flex-direction:column;gap:10px;">');
        for (var sc = 0; sc < selected.conflicts.length; sc++) {
          var sconf = selected.conflicts[sc];
          html.push('    <div class="setting-row">');
          html.push('      <div class="setting-info">');
          html.push('        <div class="setting-title mono">' + esc(sconf.repoPath) + '</div>');
          html.push('        <div class="setting-desc">' + esc(sconf.binary ? "Binary file diverged between local and remote." : (sconf.hunks.length + " conflicting hunk(s) between local and remote.")) + '</div>');
          html.push('      </div>');
          html.push('      <div style="display:flex;gap:6px;flex-wrap:wrap;">');
          html.push('        <button class="btn btn-sm" data-action="resolve-skill-conflict" data-conflict-id="' + esc(sconf.id) + '" data-mode="local">Keep Local</button>');
          html.push('        <button class="btn btn-sm btn-primary" data-action="resolve-skill-conflict" data-conflict-id="' + esc(sconf.id) + '" data-mode="remote">Use Remote</button>');
          html.push('      </div>');
          html.push('    </div>');
        }
        html.push('  </div>');
        html.push('</div>');
      }

      // Installed locations card
      html.push('<div class="card">');
      html.push('  <div class="card-header"><h3 class="card-title">Installed Locations</h3><span style="font-size:11.5px;color:var(--text-muted);">' + installedLocIds.length + ' of ' + availableLocs.length + ' available</span></div>');
      html.push('  <div style="overflow-x:auto;"><table class="loc-table"><thead><tr><th>Agent / Location</th><th>Status</th><th>Digest</th><th>Preview</th></tr></thead><tbody>');
      for (var l = 0; l < state.skillsLocations.length; l++) {
        var loc = state.skillsLocations[l];
        var inst = selected.installations ? selected.installations[loc.id] : null;
        if (!loc.available && !inst) continue;
        var isPreviewing = state.selectedSkillLocationId === loc.id;
        html.push('<tr class="' + (isPreviewing ? 'selected-preview' : '') + '">');
        html.push('  <td><div style="font-weight:500;">' + esc(loc.title) + '</div><div class="mono" style="font-size:11px;color:var(--text-muted);">' + esc(loc.directory) + '</div></td>');
        html.push('  <td>');
        if (inst) {
          html.push('<span class="target-state synced">Installed</span>');
          if (inst.isSymlink) {
            html.push(' <span class="target-state copy-only" title="Resolves to ' + esc(inst.resolvedPath) + '">Symlink</span>');
          }
        } else {
          html.push('<span class="target-state missing">Not installed</span>');
        }
        html.push('  </td>');
        html.push('  <td class="mono" style="font-size:11.5px;color:var(--text-secondary);">' + (inst ? esc((inst.digest || "").slice(0, 8)) : "-") + '</td>');
        html.push('  <td>');
        if (inst) {
          html.push('<button class="btn btn-sm' + (isPreviewing ? ' btn-primary' : '') + '" data-action="preview-skill-loc" data-loc-id="' + esc(loc.id) + '">' + (isPreviewing ? 'Viewing' : 'View') + '</button>');
        } else {
          html.push('<span style="color:var(--text-muted);font-size:11.5px;">-</span>');
        }
        html.push('  </td>');
        html.push('</tr>');
      }
      html.push('  </tbody></table></div>');
      html.push('</div>');

      // Copy / Sync action card
      if (installedLocIds.length > 0 && availableLocs.length > 1) {
        var srcLoc = findSkillLocation(state.skillSyncSourceId) || findSkillLocation(installedLocIds[0]);
        var srcId = srcLoc ? srcLoc.id : installedLocIds[0];
        var otherTargets = availableLocs.filter(function (loc) { return loc.id !== srcId; });
        var chosenCount = 0;
        for (var ot = 0; ot < otherTargets.length; ot++) {
          if (state.skillSyncTargets[otherTargets[ot].id]) chosenCount++;
        }

        html.push('<div class="card">');
        html.push('  <div class="card-header"><h3 class="card-title">Copy Across Agents</h3></div>');
        html.push('  <div class="card-body skill-sync-box">');
        html.push('    <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">');
        html.push('      <label for="skill-source-select" style="font-size:12px;color:var(--text-secondary);">Source:</label>');
        html.push('      <select id="skill-source-select" class="select" data-action="change-skill-source">');
        for (var si = 0; si < installedLocIds.length; si++) {
          var sLoc = findSkillLocation(installedLocIds[si]);
          var sTitle = sLoc ? sLoc.title : installedLocIds[si];
          html.push('      <option value="' + esc(installedLocIds[si]) + '"' + (installedLocIds[si] === srcId ? ' selected' : '') + '>' + esc(sTitle) + '</option>');
        }
        html.push('      </select>');
        html.push('    </div>');
        html.push('    <div style="display:flex;flex-direction:column;gap:6px;">');
        html.push('      <span style="font-size:12px;color:var(--text-secondary);">Target agents:</span>');
        html.push('      <div class="target-checks">');
        for (var ti = 0; ti < otherTargets.length; ti++) {
          var tLoc = otherTargets[ti];
          var checked = Boolean(state.skillSyncTargets[tLoc.id]);
          html.push('      <label class="check-pill"><input type="checkbox" data-action="toggle-skill-target" data-loc-id="' + esc(tLoc.id) + '"' + (checked ? ' checked' : '') + '><span>' + esc(tLoc.title) + '</span></label>');
        }
        html.push('      </div>');
        html.push('    </div>');
        html.push('    <div>');
        html.push('      <button class="btn btn-primary" data-action="confirm-skill-sync"' + (chosenCount === 0 ? ' disabled' : '') + '>Copy from ' + esc(srcLoc ? srcLoc.title : srcId) + ' to ' + chosenCount + (chosenCount === 1 ? ' agent' : ' agents') + '</button>');
        html.push('    </div>');
        html.push('  </div>');
        html.push('</div>');
      }

      // SKILL.md preview card
      var previewLoc = findSkillLocation(state.selectedSkillLocationId);
      var previewTitle = state.selectedSkillLocationId === "cloud" ? "Cloud repository" : (previewLoc ? previewLoc.title : "");
      html.push('<div class="card">');
      html.push('  <div class="card-header"><h3 class="card-title">SKILL.md Preview</h3><span style="font-size:11.5px;color:var(--text-muted);">' + esc(previewTitle) + '</span></div>');
      html.push('  <pre id="skill-doc-preview" class="doc-preview">' + esc(state.skillDocLoading ? "Loading SKILL.md..." : (state.skillDocContent || "(empty SKILL.md)")) + '</pre>');
      html.push('</div>');
    }

    html.push('</div>'); // detail pane
    html.push('</div>'); // skills-layout

    container.innerHTML = html.join("");

    var filterInput = document.getElementById("skills-filter-input");
    if (filterInput) {
      filterInput.addEventListener("input", function () {
        state.skillsFilter = filterInput.value;
        var pos = filterInput.selectionStart;
        renderMain();
        var nextInput = document.getElementById("skills-filter-input");
        if (nextInput) {
          nextInput.focus();
          if (typeof pos === "number") nextInput.setSelectionRange(pos, pos);
        }
      });
    }
  }

  function findSkillLocation(id) {
    for (var i = 0; i < state.skillsLocations.length; i++) {
      if (state.skillsLocations[i].id === id) return state.skillsLocations[i];
    }
    return null;
  }

  /* -------------------- Sync & Settings View -------------------- */

  function renderSettingsView(container) {
    var st = state.status;
    var html = [];

    html.push('<div class="view-header">');
    html.push('  <div class="view-title-group">');
    html.push('    <h1 class="view-title">Sync &amp; Settings</h1>');
    html.push('    <span class="view-subtitle">Private Git repository sync and local daemon controls</span>');
    html.push('  </div>');
    html.push('  <div class="header-actions">');
    html.push('    <button class="btn btn-sm btn-primary" data-action="sync-now"' + (st.syncing || state.syncingAction ? ' disabled' : '') + '>' + ICONS.sync + ' Sync Now</button>');
    html.push('  </div>');
    html.push('</div>');

    html.push('<div class="pane-scroll"><div class="settings-grid">');

    if (st.lastError) {
      html.push('<div class="banner error" style="margin:0;"><div class="banner-text"><span><strong>Last sync error:</strong> ' + esc(st.lastError) + '</span></div></div>');
    }

    // Repository connection card
    html.push('<div class="card">');
    html.push('  <div class="card-header">');
    html.push('    <h3 class="card-title">Sync Repository</h3>');
    html.push('    <span class="status-pill ' + (st.repoConnected ? 'ok' : 'muted') + '"><span class="dot"></span>' + (st.repoConnected ? 'Connected' : 'Not connected') + '</span>');
    html.push('  </div>');
    html.push('  <div class="card-body">');
    html.push('    <form id="connect-repo-form" class="form-row">');
    html.push('      <div class="field">');
    html.push('        <label for="repo-input">Private GitHub repository (owner/repo, name, or Git URL)</label>');
    html.push('        <input id="repo-input" class="input mono" type="text" placeholder="agent-files-sync" value="' + esc(st.repository || "agent-files-sync") + '" required>');
    html.push('      </div>');
    html.push('      <div class="field">');
    html.push('        <label for="branch-input">Branch</label>');
    html.push('        <input id="branch-input" class="input mono" type="text" placeholder="main" value="' + esc(st.branch || "main") + '">');
    html.push('      </div>');
    html.push('      <button class="btn btn-primary" type="submit"' + (state.settingsSaving ? ' disabled' : '') + '>' + (st.repoConnected ? 'Update' : 'Connect') + '</button>');
    html.push('    </form>');
    html.push('  </div>');
    html.push('</div>');

    // Sync behavior card
    html.push('<div class="card">');
    html.push('  <div class="card-header"><h3 class="card-title">Automation</h3></div>');
    html.push('  <div class="card-body">');
    html.push('    <div class="toggle-row">');
    html.push('      <div class="toggle-info">');
    html.push('        <span class="toggle-title">Automatic Sync</span>');
    html.push('        <span class="toggle-desc">Poll remote repository and watch managed files in the background.</span>');
    html.push('      </div>');
    html.push('      <label class="switch"><input type="checkbox" data-action="toggle-setting" data-setting="automaticSync"' + (st.automaticSync ? ' checked' : '') + '><span class="switch-track"></span></label>');
    html.push('    </div>');

    html.push('    <div class="toggle-row">');
    html.push('      <div class="toggle-info">');
    html.push('        <span class="toggle-title">Auto-ingest External Edits</span>');
    html.push('        <span class="toggle-desc">Automatically fold unambiguous edits made outside this UI back into base.md or overrides.</span>');
    html.push('      </div>');
    html.push('      <label class="switch"><input type="checkbox" data-action="toggle-setting" data-setting="autoIngestExternalEdits"' + (st.autoIngestExternalEdits ? ' checked' : '') + '><span class="switch-track"></span></label>');
    html.push('    </div>');

    html.push('    <div class="toggle-row">');
    html.push('      <div class="toggle-info">');
    html.push('        <span class="toggle-title">Remote Poll Interval</span>');
    html.push('        <span class="toggle-desc">Seconds between background remote checks.</span>');
    html.push('      </div>');
    html.push('      <div style="display:flex;align-items:center;gap:6px;">');
    html.push('        <input id="poll-input" class="input mono" type="number" min="10" max="86400" step="5" style="width:90px;" value="' + esc(state.pollIntervalDraft) + '">');
    html.push('        <button class="btn btn-sm" data-action="save-poll-interval">Save</button>');
    html.push('      </div>');
    html.push('    </div>');
    html.push('  </div>');
    html.push('</div>');

    // Daemon info card
    html.push('<div class="card">');
    html.push('  <div class="card-header"><h3 class="card-title">Daemon Status</h3></div>');
    html.push('  <div class="card-body">');
    html.push('    <div class="meta-grid">');
    html.push('      <div class="meta-item"><span class="meta-key">Platform</span><span class="meta-val">' + esc(st.platform) + '</span></div>');
    html.push('      <div class="meta-item"><span class="meta-key">PID / Port</span><span class="meta-val">' + esc(st.pid) + ' / ' + esc(st.port) + '</span></div>');
    html.push('      <div class="meta-item"><span class="meta-key">Last Sync</span><span class="meta-val" title="' + esc(st.lastSyncedAt || "Never") + '">' + esc(st.lastSyncedAt ? formatRelative(st.lastSyncedAt) : "Never") + '</span></div>');
    html.push('      <div class="meta-item"><span class="meta-key">Remote SHA</span><span class="meta-val" title="' + esc(st.lastRemoteSha || "-") + '">' + esc(st.lastRemoteSha ? st.lastRemoteSha.slice(0, 10) : "-") + '</span></div>');
    html.push('      <div class="meta-item"><span class="meta-key">Live Stream</span><span id="sse-state-val" class="meta-val">' + (state.sseConnected ? "Connected" : "Reconnecting") + '</span></div>');
    html.push('      <div class="meta-item"><span class="meta-key">Version</span><span class="meta-val">' + esc(st.version) + '</span></div>');
    html.push('    </div>');
    html.push('  </div>');
    html.push('</div>');

    // Recent Activity Log card
    html.push('<div class="card">');
    html.push('  <div class="card-header"><h3 class="card-title">Recent Activity</h3><span style="font-size:11.5px;color:var(--text-muted);">Live stream</span></div>');
    html.push('  <div id="settings-log-list" class="log-list"></div>');
    html.push('</div>');

    html.push('</div></div>');
    container.innerHTML = html.join("");

    renderSettingsLogList();

    var connectForm = document.getElementById("connect-repo-form");
    if (connectForm) {
      connectForm.addEventListener("submit", function (ev) {
        ev.preventDefault();
        submitConnectRepo();
      });
    }
  }

  function renderSettingsLogList() {
    var box = document.getElementById("settings-log-list");
    if (!box || !state.status) return;
    var events = state.status.recentEvents || [];
    if (events.length === 0) {
      box.innerHTML = '<div style="padding:18px;text-align:center;color:var(--text-muted);font-family:var(--font-sans);">No recent activity logged yet.</div>';
      return;
    }
    var html = [];
    for (var i = events.length - 1; i >= 0; i--) {
      var ev = events[i];
      var lvl = ev.level === "error" ? "error" : (ev.level === "warn" ? "warn" : "info");
      html.push('<div class="log-row">');
      html.push('  <span class="log-time">' + esc(formatTime(ev.timestamp)) + '</span>');
      html.push('  <span class="log-lvl ' + lvl + '">' + esc(lvl) + '</span>');
      html.push('  <span class="log-msg">' + esc(ev.message) + '</span>');
      html.push('</div>');
    }
    box.innerHTML = html.join("");
  }

  /* -------------------- Actions -------------------- */

  function triggerSyncNow() {
    if (state.syncingAction) return;
    state.syncingAction = true;
    renderSidebar();
    apiFetch("/api/sync", { method: "POST" }).then(function (res) {
      state.syncingAction = false;
      if (res && res.error) {
        showToast("Sync error: " + res.error, "error");
      } else if (res && res.conflicts && res.conflicts.length > 0) {
        showToast("Sync found " + res.conflicts.length + " conflict(s)", "warn");
      } else {
        showToast(res && res.changed ? "Synced changes" : "Up to date", "ok");
      }
      loadStatus();
    }).catch(function (err) {
      state.syncingAction = false;
      showToast("Sync failed: " + err.message, "error");
      renderSidebar();
    });
  }

  function saveRendered() {
    var ws = findWorkspace(state.nav.workspaceId);
    if (!ws) return;
    var target = getSelectedTarget(ws);
    if (!target) return;
    var dk = getRenderedDraftKey(ws.id, target.key);
    if (!Object.prototype.hasOwnProperty.call(state.drafts, dk)) return;
    var content = state.drafts[dk];
    var scope = state.saveScopeByWorkspace[ws.id] || "auto";

    state.saving = true;
    updateEditorToolbarState();

    apiFetch("/api/workspace/save-rendered", {
      method: "POST",
      body: JSON.stringify({
        workspaceId: ws.id,
        key: target.key,
        content: content,
        scope: scope
      })
    }).then(function (res) {
      state.saving = false;
      delete state.drafts[dk];
      if (res && res.status) {
        state.status = res.status;
      }
      showToast("Saved " + target.title, "ok");
      renderSidebar();
      renderMain();
    }).catch(function (err) {
      state.saving = false;
      showToast("Save failed: " + err.message, "error");
      updateEditorToolbarState();
    });
  }

  function saveSource() {
    var ws = findWorkspace(state.nav.workspaceId);
    if (!ws) return;
    var srcKey = getSelectedSourceKey(ws);
    var sdk = getSourceDraftKey(ws.id, srcKey);
    if (!Object.prototype.hasOwnProperty.call(state.drafts, sdk)) return;
    var content = state.drafts[sdk];

    var payload = { workspaceId: ws.id, content: content };
    if (srcKey === "base") {
      payload.kind = "base";
    } else if (srcKey === "default-override") {
      payload.kind = "default-override";
    } else {
      payload.kind = "override";
      payload.key = srcKey.slice("override:".length);
    }

    state.saving = true;
    updateEditorToolbarState();

    apiFetch("/api/workspace/save-source", {
      method: "POST",
      body: JSON.stringify(payload)
    }).then(function (res) {
      state.saving = false;
      delete state.drafts[sdk];
      if (res && res.status) {
        state.status = res.status;
      }
      showToast("Saved source file", "ok");
      renderSidebar();
      renderMain();
    }).catch(function (err) {
      state.saving = false;
      showToast("Save failed: " + err.message, "error");
      updateEditorToolbarState();
    });
  }

  function resolveConflictAction(mode) {
    var ws = findWorkspace(state.nav.workspaceId);
    if (!ws) return;
    var conflict = getSelectedConflict(ws);
    if (!conflict) return;
    var cState = ensureConflictState(conflict);

    var body = { conflictId: conflict.id, mode: mode };
    if (mode === "custom") {
      body.content = cState.customContent;
    } else if (mode === "hunks") {
      body.hunkChoices = cState.choices;
    }

    state.saving = true;
    renderMain();

    apiFetch("/api/conflicts/resolve", {
      method: "POST",
      body: JSON.stringify(body)
    }).then(function (res) {
      state.saving = false;
      delete state.conflictState[conflict.id];
      if (res && res.status) {
        state.status = res.status;
      }
      showToast("Conflict resolved", "ok");
      renderSidebar();
      renderMain();
    }).catch(function (err) {
      state.saving = false;
      showToast("Resolution failed: " + err.message, "error");
      renderMain();
    });
  }

  function submitConnectRepo() {
    var repoEl = document.getElementById("repo-input");
    var branchEl = document.getElementById("branch-input");
    if (!repoEl) return;
    var repository = repoEl.value.trim();
    var branch = branchEl ? branchEl.value.trim() : "main";
    if (!repository) {
      showToast("Enter a repository name or URL", "warn");
      return;
    }
    state.settingsSaving = true;
    renderMain();
    apiFetch("/api/connect", {
      method: "POST",
      body: JSON.stringify({ repository: repository, branch: branch || "main" })
    }).then(function (payload) {
      state.settingsSaving = false;
      state.status = payload;
      showToast("Repository connected", "ok");
      renderSidebar();
      renderMain();
    }).catch(function (err) {
      state.settingsSaving = false;
      showToast("Connection failed: " + err.message, "error");
      renderMain();
    });
  }

  function updateSettings(patch, toastMsg) {
    state.settingsSaving = true;
    apiFetch("/api/settings", {
      method: "POST",
      body: JSON.stringify(patch)
    }).then(function (payload) {
      state.settingsSaving = false;
      state.status = payload;
      showToast(toastMsg || "Settings updated", "ok");
      renderSidebar();
      if (state.nav.kind === "settings") renderMain();
    }).catch(function (err) {
      state.settingsSaving = false;
      showToast("Settings update failed: " + err.message, "error");
      if (state.nav.kind === "settings") renderMain();
    });
  }

  function linkProject(slug, localPath) {
    apiFetch("/api/projects/link", {
      method: "POST",
      body: JSON.stringify({ slug: slug, localPath: localPath })
    }).then(function (res) {
      closeModal();
      if (res && res.status) state.status = res.status;
      state.nav = { kind: "workspace", workspaceId: "project:" + slug };
      state.workspaceMode = "rendered";
      showToast("Project linked", "ok");
      renderSidebar();
      renderMain();
    }).catch(function (err) {
      showToast("Failed to link project: " + err.message, "error");
    });
  }

  function addProject(localPath) {
    apiFetch("/api/projects/add", {
      method: "POST",
      body: JSON.stringify({ localPath: localPath })
    }).then(function (res) {
      closeModal();
      var prevIds = {};
      if (state.status && state.status.workspaces) {
        for (var i = 0; i < state.status.workspaces.length; i++) {
          prevIds[state.status.workspaces[i].id] = true;
        }
      }
      if (res && res.status) {
        state.status = res.status;
        for (var j = 0; j < res.status.workspaces.length; j++) {
          var w = res.status.workspaces[j];
          if (w.kind === "project" && (!prevIds[w.id] || w.localRootPath === localPath)) {
            state.nav = { kind: "workspace", workspaceId: w.id };
            state.workspaceMode = "rendered";
            break;
          }
        }
      }
      showToast("Project added", "ok");
      renderSidebar();
      renderMain();
    }).catch(function (err) {
      showToast("Failed to add project: " + err.message, "error");
    });
  }

  function removeProject(slug) {
    apiFetch("/api/projects/remove", {
      method: "POST",
      body: JSON.stringify({ slug: slug })
    }).then(function (res) {
      closeModal();
      if (res && res.status) state.status = res.status;
      state.nav = { kind: "workspace", workspaceId: "global" };
      state.workspaceMode = "rendered";
      showToast("Project disconnected locally", "ok");
      renderSidebar();
      renderMain();
    }).catch(function (err) {
      showToast("Failed to disconnect project: " + err.message, "error");
    });
  }

  function executeSkillSync(skillName, sourceLocationId, targetLocationIds) {
    apiFetch("/api/skills/sync", {
      method: "POST",
      body: JSON.stringify({
        skillName: skillName,
        sourceLocationId: sourceLocationId,
        targetLocationIds: targetLocationIds
      })
    }).then(function (res) {
      closeModal();
      if (res && Array.isArray(res.skills)) {
        state.skillsList = res.skills;
      }
      ensureSelectedSkill();
      var count = res && res.updatedLocations ? res.updatedLocations.length : targetLocationIds.length;
      showToast("Copied skill to " + count + (count === 1 ? " location" : " locations"), "ok");
      renderMain();
    }).catch(function (err) {
      showToast("Skill copy failed: " + err.message, "error");
    });
  }

  function toggleSkillCloudSync(skillName, enabled) {
    state.skillCloudBusy = true;
    renderMain();
    var payload = { skillName: skillName, enabled: enabled };
    if (enabled && state.skillSyncSourceId) {
      payload.sourceLocationId = state.skillSyncSourceId;
    }
    apiFetch("/api/skills/cloud", {
      method: "POST",
      body: JSON.stringify(payload)
    }).then(function (res) {
      state.skillCloudBusy = false;
      if (res && res.overview) {
        state.skillsLocations = res.overview.locations || state.skillsLocations;
        state.skillsList = res.overview.skills || state.skillsList;
      }
      if (res && res.status) {
        state.status = res.status;
      }
      ensureSelectedSkill();
      showToast(
        enabled
          ? ("Enabled cross-machine sync for " + skillName)
          : ("Disabled cross-machine sync for " + skillName + " (local files kept)"),
        "ok"
      );
      renderSidebar();
      renderMain();
    }).catch(function (err) {
      state.skillCloudBusy = false;
      showToast("Failed to update skill sync: " + err.message, "error");
      renderMain();
    });
  }

  function resolveSkillConflictAction(conflictId, mode) {
    apiFetch("/api/conflicts/resolve", {
      method: "POST",
      body: JSON.stringify({ conflictId: conflictId, mode: mode })
    }).then(function (res) {
      if (res && res.status) {
        state.status = res.status;
      }
      showToast("Resolved skill conflict (" + mode + ")", "ok");
      renderSidebar();
      loadSkills();
    }).catch(function (err) {
      showToast("Failed to resolve conflict: " + err.message, "error");
    });
  }

  /* -------------------- Modals -------------------- */

  function openModal(config) {
    state.modal = config;
    var backdrop = document.getElementById("modal-backdrop");
    var box = document.getElementById("modal-box");
    if (!backdrop || !box) return;

    var html = [];
    html.push('<div class="modal-header">');
    html.push('  <h3 class="modal-title">' + esc(config.title) + '</h3>');
    html.push('  <button class="icon-btn" data-action="close-modal" aria-label="Close">&times;</button>');
    html.push('</div>');
    html.push('<div class="modal-body">' + config.bodyHtml + '</div>');
    html.push('<div class="modal-footer">' + config.footerHtml + '</div>');
    box.innerHTML = html.join("");
    backdrop.classList.add("open");

    var firstInput = box.querySelector("input");
    if (firstInput) {
      window.setTimeout(function () { firstInput.focus(); }, 20);
    }
  }

  function closeModal() {
    state.modal = null;
    var backdrop = document.getElementById("modal-backdrop");
    if (backdrop) backdrop.classList.remove("open");
  }

  function openAddProjectModal() {
    openModal({
      kind: "add-project",
      title: "Add Local Project",
      bodyHtml:
        '<div class="field">' +
        '  <label for="modal-path-input">Absolute path to project directory</label>' +
        '  <input id="modal-path-input" class="input mono" type="text" placeholder="/Users/you/code/my-project">' +
        '</div>' +
        '<div style="font-size:11.5px;color:var(--text-muted);">Registers the project locally and syncs its AGENTS.md / CLAUDE.md instructions via your sync repository.</div>',
      footerHtml:
        '<button class="btn" data-action="close-modal">Cancel</button>' +
        '<button class="btn btn-primary" data-action="submit-add-project">Add Project</button>'
    });
  }

  function openLinkProjectModal(slug, name) {
    openModal({
      kind: "link-project",
      slug: slug,
      title: "Link Project: " + name,
      bodyHtml:
        '<div class="field">' +
        '  <label for="modal-path-input">Local clone directory</label>' +
        '  <input id="modal-path-input" class="input mono" type="text" placeholder="/Users/you/code/' + esc(name) + '">' +
        '</div>' +
        '<div style="font-size:11.5px;color:var(--text-muted);">Binds synced project <code>' + esc(slug) + '</code> to this local folder.</div>',
      footerHtml:
        '<button class="btn" data-action="close-modal">Cancel</button>' +
        '<button class="btn btn-primary" data-action="submit-link-project">Link Folder</button>'
    });
  }

  function openRemoveProjectModal(slug, name) {
    openModal({
      kind: "remove-project",
      slug: slug,
      title: "Disconnect Project",
      bodyHtml:
        '<div>Disconnect <strong>' + esc(name) + '</strong> from this machine?</div>' +
        '<div style="font-size:12px;color:var(--text-secondary);">Your local files and the cloud sync repository copy are preserved.</div>',
      footerHtml:
        '<button class="btn" data-action="close-modal">Cancel</button>' +
        '<button class="btn btn-danger" data-action="submit-remove-project">Disconnect</button>'
    });
  }

  function openSkillSyncConfirmModal() {
    var skillName = state.selectedSkillName;
    var sourceId = state.skillSyncSourceId;
    if (!skillName || !sourceId) return;
    var targetIds = [];
    for (var i = 0; i < state.skillsLocations.length; i++) {
      var loc = state.skillsLocations[i];
      if (loc.available && loc.id !== sourceId && state.skillSyncTargets[loc.id]) {
        targetIds.push(loc.id);
      }
    }
    if (targetIds.length === 0) return;

    var srcLoc = findSkillLocation(sourceId);
    var targetNames = targetIds.map(function (id) {
      var l = findSkillLocation(id);
      return l ? l.title : id;
    });

    openModal({
      kind: "skill-sync",
      skillName: skillName,
      sourceId: sourceId,
      targetIds: targetIds,
      title: "Copy Skill Locally",
      bodyHtml:
        '<div>Copy <strong>' + esc(skillName) + '</strong> from <strong>' + esc(srcLoc ? srcLoc.title : sourceId) + '</strong> to:</div>' +
        '<div style="display:flex;flex-wrap:wrap;gap:6px;">' +
        targetNames.map(function (n) { return '<span class="identical-pill">' + esc(n) + '</span>'; }).join("") +
        '</div>' +
        '<div style="font-size:11.5px;color:var(--text-muted);">Existing target skill copies are backed up before overwriting.</div>',
      footerHtml:
        '<button class="btn" data-action="close-modal">Cancel</button>' +
        '<button class="btn btn-primary" data-action="submit-skill-sync">Copy Skill</button>'
    });
  }

  /* -------------------- Global Event Delegation -------------------- */

  document.addEventListener("click", function (ev) {
    var target = ev.target.closest("[data-action]");
    if (!target) {
      if (ev.target.id === "modal-backdrop") closeModal();
      if (ev.target.id === "sidebar-backdrop") {
        state.sidebarOpen = false;
        renderSidebar();
      }
      return;
    }

    var action = target.getAttribute("data-action");
    if (!action) return;

    if (action === "toggle-mobile-sidebar") {
      state.sidebarOpen = !state.sidebarOpen;
      renderSidebar();
      return;
    }

    if (action === "sync-now") {
      triggerSyncNow();
      return;
    }

    if (action === "cycle-theme") {
      cycleTheme();
      return;
    }

    if (action === "nav-workspace") {
      var wsId = target.getAttribute("data-ws-id");
      if (wsId) {
        state.nav = { kind: "workspace", workspaceId: wsId };
        state.sidebarOpen = false;
        state.diffData = null;
        var ws = findWorkspace(wsId);
        if (ws && state.workspaceMode === "conflicts" && (!ws.conflicts || ws.conflicts.length === 0)) {
          state.workspaceMode = "rendered";
        }
        renderSidebar();
        renderMain();
        if (state.workspaceMode === "diff") loadDiffForCurrentWorkspace();
      }
      return;
    }

    if (action === "nav-skills") {
      state.nav = { kind: "skills" };
      state.sidebarOpen = false;
      renderSidebar();
      renderMain();
      if (!state.skillsLoaded) loadSkills();
      return;
    }

    if (action === "nav-settings") {
      state.nav = { kind: "settings" };
      state.sidebarOpen = false;
      renderSidebar();
      renderMain();
      return;
    }

    if (action === "set-ws-mode") {
      var mode = target.getAttribute("data-mode");
      if (mode) {
        state.workspaceMode = mode;
        renderMain();
        if (mode === "diff") loadDiffForCurrentWorkspace();
      }
      return;
    }

    if (action === "select-target") {
      var key = target.getAttribute("data-key");
      if (key && state.nav.kind === "workspace") {
        state.selectedTargetByWorkspace[state.nav.workspaceId] = key;
        if (state.workspaceMode === "diff") {
          state.diffData = null;
          loadDiffForCurrentWorkspace();
        } else {
          renderMain();
        }
      }
      return;
    }

    if (action === "select-source") {
      var skey = target.getAttribute("data-source-key");
      if (skey && state.nav.kind === "workspace") {
        state.selectedSourceByWorkspace[state.nav.workspaceId] = skey;
        renderMain();
      }
      return;
    }

    if (action === "copy-rendered") {
      var wsCopy = findWorkspace(state.nav.workspaceId);
      var tCopy = getSelectedTarget(wsCopy);
      if (wsCopy && tCopy) {
        var dk = getRenderedDraftKey(wsCopy.id, tCopy.key);
        var txt = Object.prototype.hasOwnProperty.call(state.drafts, dk) ? state.drafts[dk] : (tCopy.renderedContent || "");
        copyText(txt, "Copied " + tCopy.title + " instructions");
      }
      return;
    }

    if (action === "load-disk-content") {
      var wsDisk = findWorkspace(state.nav.workspaceId);
      var tDisk = getSelectedTarget(wsDisk);
      if (wsDisk && tDisk && tDisk.diskContent !== null && tDisk.diskContent !== undefined) {
        var dkey = getRenderedDraftKey(wsDisk.id, tDisk.key);
        state.drafts[dkey] = tDisk.diskContent;
        renderMain();
        showToast("Loaded disk version into editor", "ok");
      }
      return;
    }

    if (action === "revert-rendered") {
      var wsRev = findWorkspace(state.nav.workspaceId);
      var tRev = getSelectedTarget(wsRev);
      if (wsRev && tRev) {
        delete state.drafts[getRenderedDraftKey(wsRev.id, tRev.key)];
        renderMain();
      }
      return;
    }

    if (action === "save-rendered") {
      saveRendered();
      return;
    }

    if (action === "revert-source") {
      var wsSRev = findWorkspace(state.nav.workspaceId);
      if (wsSRev) {
        delete state.drafts[getSourceDraftKey(wsSRev.id, getSelectedSourceKey(wsSRev))];
        renderMain();
      }
      return;
    }

    if (action === "save-source") {
      saveSource();
      return;
    }

    if (action === "refresh-diff") {
      loadDiffForCurrentWorkspace();
      return;
    }

    if (action === "toggle-diff-card") {
      var diffKey = target.getAttribute("data-diff-key");
      if (diffKey) {
        state.collapsedDiffKeys[diffKey] = !state.collapsedDiffKeys[diffKey];
        renderMain();
      }
      return;
    }

    if (action === "select-conflict") {
      var cid = target.getAttribute("data-conflict-id");
      if (cid && state.nav.kind === "workspace") {
        state.selectedConflictByWorkspace[state.nav.workspaceId] = cid;
        renderMain();
      }
      return;
    }

    if (action === "toggle-conflict-base") {
      var wsB = findWorkspace(state.nav.workspaceId);
      var cB = getSelectedConflict(wsB);
      if (cB) {
        var csB = ensureConflictState(cB);
        csB.showBase = !csB.showBase;
        renderMain();
      }
      return;
    }

    if (action === "toggle-conflict-custom") {
      var wsC = findWorkspace(state.nav.workspaceId);
      var cC = getSelectedConflict(wsC);
      if (cC) {
        var csC = ensureConflictState(cC);
        csC.customMode = !csC.customMode;
        renderMain();
      }
      return;
    }

    if (action === "seed-custom") {
      var seed = target.getAttribute("data-seed");
      var wsSeed = findWorkspace(state.nav.workspaceId);
      var cSeed = getSelectedConflict(wsSeed);
      if (cSeed) {
        var csSeed = ensureConflictState(cSeed);
        if (seed === "local") csSeed.customContent = cSeed.localContent || "";
        else if (seed === "remote") csSeed.customContent = cSeed.remoteContent || "";
        else if (seed === "base") csSeed.customContent = cSeed.baseContent || "";
        renderMain();
      }
      return;
    }

    if (action === "choose-hunk") {
      var hunkId = target.getAttribute("data-hunk-id");
      var choice = target.getAttribute("data-choice");
      var wsH = findWorkspace(state.nav.workspaceId);
      var cH = getSelectedConflict(wsH);
      if (cH && hunkId && choice) {
        var csH = ensureConflictState(cH);
        csH.choices[hunkId] = choice;
        renderMain();
      }
      return;
    }

    if (action === "choose-all-hunks") {
      var allChoice = target.getAttribute("data-choice");
      var wsA = findWorkspace(state.nav.workspaceId);
      var cA = getSelectedConflict(wsA);
      if (cA && allChoice && cA.hunks) {
        var csA = ensureConflictState(cA);
        for (var i = 0; i < cA.hunks.length; i++) {
          csA.choices[cA.hunks[i].id] = allChoice;
        }
        renderMain();
      }
      return;
    }

    if (action === "resolve-conflict") {
      var rMode = target.getAttribute("data-mode");
      if (rMode) resolveConflictAction(rMode);
      return;
    }

    if (action === "open-add-project") {
      openAddProjectModal();
      return;
    }

    if (action === "open-link-project") {
      openLinkProjectModal(target.getAttribute("data-slug"), target.getAttribute("data-name") || "");
      return;
    }

    if (action === "quick-link-project") {
      var qSlug = target.getAttribute("data-slug");
      var qPath = target.getAttribute("data-path");
      if (qSlug && qPath) linkProject(qSlug, qPath);
      return;
    }

    if (action === "confirm-remove-project") {
      openRemoveProjectModal(target.getAttribute("data-slug"), target.getAttribute("data-name") || "");
      return;
    }

    if (action === "close-modal") {
      closeModal();
      return;
    }

    if (action === "submit-add-project") {
      var pIn = document.getElementById("modal-path-input");
      if (pIn && pIn.value.trim()) addProject(pIn.value.trim());
      else showToast("Enter a local directory path", "warn");
      return;
    }

    if (action === "submit-link-project") {
      var lIn = document.getElementById("modal-path-input");
      if (state.modal && state.modal.slug && lIn && lIn.value.trim()) {
        linkProject(state.modal.slug, lIn.value.trim());
      } else {
        showToast("Enter a local directory path", "warn");
      }
      return;
    }

    if (action === "submit-remove-project") {
      if (state.modal && state.modal.slug) removeProject(state.modal.slug);
      return;
    }

    if (action === "refresh-skills") {
      loadSkills();
      return;
    }

    if (action === "select-skill") {
      var sName = target.getAttribute("data-skill-name");
      if (sName) {
        state.selectedSkillName = sName;
        state.selectedSkillLocationId = null;
        state.skillSyncSourceId = null;
        ensureSelectedSkill();
        renderMain();
      }
      return;
    }

    if (action === "preview-skill-loc") {
      var locId = target.getAttribute("data-loc-id");
      if (locId && state.selectedSkillName) {
        state.selectedSkillLocationId = locId;
        renderMain();
        loadSkillDoc(locId, state.selectedSkillName);
      }
      return;
    }

    if (action === "confirm-skill-sync") {
      openSkillSyncConfirmModal();
      return;
    }

    if (action === "submit-skill-sync") {
      if (state.modal && state.modal.kind === "skill-sync") {
        executeSkillSync(state.modal.skillName, state.modal.sourceId, state.modal.targetIds);
      }
      return;
    }

    if (action === "resolve-skill-conflict") {
      var scId = target.getAttribute("data-conflict-id");
      var scMode = target.getAttribute("data-mode");
      if (scId && scMode) {
        resolveSkillConflictAction(scId, scMode);
      }
      return;
    }

    if (action === "save-poll-interval") {
      var pollEl = document.getElementById("poll-input");
      if (pollEl) {
        var secs = parseInt(pollEl.value, 10);
        if (isNaN(secs) || secs < 10) {
          showToast("Poll interval must be at least 10 seconds", "warn");
          return;
        }
        state.pollIntervalDraft = secs;
        updateSettings({ pollIntervalSeconds: secs }, "Poll interval updated");
      }
      return;
    }
  });

  document.addEventListener("change", function (ev) {
    var target = ev.target;
    if (!target) return;
    var action = target.getAttribute("data-action");
    if (!action) return;

    if (action === "change-save-scope") {
      if (state.nav.kind === "workspace") {
        state.saveScopeByWorkspace[state.nav.workspaceId] = target.value;
      }
      return;
    }

    if (action === "toggle-setting") {
      var setting = target.getAttribute("data-setting");
      if (setting) {
        var patch = {};
        patch[setting] = Boolean(target.checked);
        updateSettings(patch, "Setting saved");
      }
      return;
    }

    if (action === "change-skill-source") {
      state.skillSyncSourceId = target.value;
      initDefaultSkillTargets(target.value);
      renderMain();
      return;
    }

    if (action === "toggle-skill-target") {
      var lid = target.getAttribute("data-loc-id");
      if (lid) {
        state.skillSyncTargets[lid] = Boolean(target.checked);
        renderMain();
      }
      return;
    }

    if (action === "toggle-skill-cloud") {
      var skillName = target.getAttribute("data-skill-name");
      if (skillName) {
        toggleSkillCloudSync(skillName, Boolean(target.checked));
      }
      return;
    }
  });

  document.addEventListener("keydown", function (ev) {
    if (ev.key === "Escape" && state.modal) {
      closeModal();
      return;
    }
    if (ev.key === "Enter" && state.modal && document.activeElement && document.activeElement.id === "modal-path-input") {
      ev.preventDefault();
      if (state.modal.kind === "add-project") {
        var val = document.activeElement.value.trim();
        if (val) addProject(val);
      } else if (state.modal.kind === "link-project") {
        var lval = document.activeElement.value.trim();
        if (lval) linkProject(state.modal.slug, lval);
      }
    }
  });

  /* -------------------- Init -------------------- */

  applyTheme(getSavedTheme());
  renderSidebar();
  renderMain();
  loadStatus();
  connectSse();
})();
`;

export function renderDashboardHtml(): string {
  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '  <meta charset="utf-8">',
    '  <meta name="viewport" content="width=device-width, initial-scale=1">',
    "  <title>Agent Files</title>",
    "  <script>(function(){try{var t=localStorage.getItem('agent-files-theme');if(t==='light'||t==='dark'){document.documentElement.setAttribute('data-theme',t);}}catch(e){}})();</script>",
    "  <style>",
    DASHBOARD_CSS,
    "  </style>",
    "</head>",
    "<body>",
    '  <div class="app">',
    '    <div id="sidebar-backdrop" class="sidebar-backdrop"></div>',
    '    <aside id="sidebar" class="sidebar" aria-label="Sidebar navigation"></aside>',
    '    <div class="main">',
    '      <div class="mobile-bar">',
    '        <button class="icon-btn" data-action="toggle-mobile-sidebar" aria-label="Open menu"><svg width="15" height="15" viewBox="0 0 16 16" fill="none"><path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg></button>',
    '        <span id="mobile-title" style="font-weight:600;font-size:13px;">Agent Files</span>',
    '        <button class="icon-btn" data-action="sync-now" aria-label="Sync now"><svg width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M13.5 8a5.5 5.5 0 0 1-9.45 3.82M2.5 8a5.5 5.5 0 0 1 9.45-3.82M12.5 2.5v2.7H9.8M3.5 13.5v-2.7h2.7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg></button>',
    "      </div>",
    '      <main id="main-content" class="main" style="flex:1;min-height:0;"></main>',
    "    </div>",
    "  </div>",
    '  <div id="modal-backdrop" class="modal-backdrop" role="dialog" aria-modal="true">',
    '    <div id="modal-box" class="modal"></div>',
    "  </div>",
    '  <div id="toast-stack" class="toast-stack" aria-live="polite"></div>',
    "  <script>",
    DASHBOARD_SCRIPT,
    "  </script>",
    "</body>",
    "</html>",
  ].join("\n");
}
