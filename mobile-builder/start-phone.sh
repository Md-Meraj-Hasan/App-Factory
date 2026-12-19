#!/data/data/com.termux/files/usr/bin/bash
set -euo pipefail

# Starts the zero-dependency Nice On-Device Build Agent directly on your Android phone (127.0.0.1:4141).
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

if ! command -v node >/dev/null 2>&1; then
  echo "ERROR: Node.js not found. Run: bash mobile-builder/setup-termux.sh"
  exit 1
fi

export NICE_AGENT_HOST="127.0.0.1"
export NICE_AGENT_PORT="${NICE_AGENT_PORT:-4141}"
export NICE_AGENT_WORKSPACE="${NICE_AGENT_WORKSPACE:-$HOME/NiceAppFactoryWorkspace}"

if command -v termux-wake-lock >/dev/null 2>&1; then
  termux-wake-lock || true
fi

echo "Starting Nice On-Device Build Agent on http://127.0.0.1:${NICE_AGENT_PORT} ..."
echo "Workspace: ${NICE_AGENT_WORKSPACE}"
node "${REPO_ROOT}/local-agent/server.mjs"
