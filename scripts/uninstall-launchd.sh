#!/bin/bash
set -euo pipefail
PLIST="$HOME/Library/LaunchAgents/com.glance.server.plist"
launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null || true
rm -f "$PLIST"
echo "Glance login agent removed."
