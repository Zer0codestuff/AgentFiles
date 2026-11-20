#!/usr/bin/env bash
set -euo pipefail

BIN_LINK="${HOME}/.local/bin/agent-files"

if [[ -x "${BIN_LINK}" ]]; then
  "${BIN_LINK}" service uninstall || true
  rm -f "${BIN_LINK}"
  echo "Removed ${BIN_LINK} and background service."
else
  echo "agent-files CLI not found at ${BIN_LINK}; nothing to uninstall."
fi

echo "Your instruction files, backups, and GitHub sync repository were kept untouched."
