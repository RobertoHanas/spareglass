#!/usr/bin/env bash
# Starts Spareglass in the background on Linux and prints the links for your
# screens. For "start it at login instead", run: npm run install-agent
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p data
if ! command -v node >/dev/null 2>&1; then
  echo "node not found in PATH. Install Node 18 or newer first." >&2
  exit 1
fi
nohup node server.js >> data/spareglass.log 2>&1 &
echo "Spareglass started (pid $!). Logs: data/spareglass.log"
sleep 1
node server.js --urls
