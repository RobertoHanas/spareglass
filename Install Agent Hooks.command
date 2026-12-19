#!/bin/bash
# Adds Spareglass's Agent Watcher hooks to Claude Code (~/.claude/settings.json)
# and Codex (~/.codex/config.toml). Backs both up first and keeps your own hooks.
cd "$(dirname "$0")"
node scripts/install-hooks.mjs
echo
read -n 1 -s -r -p "Press any key to close this window"
