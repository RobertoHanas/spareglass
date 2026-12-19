#!/bin/bash
set -euo pipefail
PLIST="$HOME/Library/LaunchAgents/com.spareglass.server.plist"
launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null || true
rm -f "$PLIST"
echo "Spareglass login agent removed."
