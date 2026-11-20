#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BIN_DIR="${HOME}/.local/bin"
BIN_LINK="${BIN_DIR}/agent-files"

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js (>= 20) is required." >&2
  exit 1
fi

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [[ "${NODE_MAJOR}" -lt 20 ]]; then
  echo "Error: Node.js >= 20 is required (found $(node -v))." >&2
  exit 1
fi

if ! command -v git >/dev/null 2>&1; then
  echo "Error: git is required." >&2
  exit 1
fi

cd "${ROOT_DIR}"

echo "Installing dev dependencies and building Agent Files..."
npm install --no-audit --no-fund
npm run build

mkdir -p "${BIN_DIR}"
ln -sf "${ROOT_DIR}/dist/src/cli.js" "${BIN_LINK}"
chmod +x "${ROOT_DIR}/dist/src/cli.js"

echo "Installed CLI at ${BIN_LINK}"

if [[ "${1:-}" != "--no-service" ]]; then
  echo "Installing background daemon service..."
  "${BIN_LINK}" service install
fi

if [[ ":${PATH}:" != *":${BIN_DIR}:"* ]]; then
  echo "Note: add ${BIN_DIR} to your PATH to run 'agent-files' directly."
fi

echo ""
echo "Agent Files v2 is ready:"
echo "  agent-files status     # inspect sync status and targets"
echo "  agent-files ui         # open local web dashboard (http://127.0.0.1:47821)"
echo "  agent-files connect    # connect to your private GitHub sync repo"
