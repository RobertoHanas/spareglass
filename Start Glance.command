#!/bin/bash
# Double-click on a Mac. Installs Glance as a login agent the first time, and
# restarts it after that so it picks up changes to .env and config.json.
cd "$(dirname "$0")"
LABEL="com.glance.server"
if [ -f "$HOME/Library/LaunchAgents/$LABEL.plist" ]; then
  launchctl kickstart -k "gui/$(id -u)/$LABEL" && echo "Glance restarted with your latest settings."
  sleep 1
  node server.js --urls
else
  echo "Installing Glance as a login agent..."
  npm run install-agent
fi
echo
read -n 1 -s -r -p "Press any key to close this window"
