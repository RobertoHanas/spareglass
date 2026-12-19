#!/bin/bash
# Gives Spareglass an https:// address through Tailscale Serve. Only devices signed
# in to your own Tailscale account can open it (this is not Funnel, nothing is
# public). With HTTPS, Android installs Spareglass as a real app and every browser
# can keep the screen awake. Undo with: tailscale serve reset
cd "$(dirname "$0")"
TS="/Applications/Tailscale.app/Contents/MacOS/Tailscale"
[ -x "$TS" ] || TS="$(command -v tailscale || true)"
if [ -z "$TS" ]; then
  echo "Tailscale is not installed. Get it from https://tailscale.com/download/mac"
else
  PORT="$(grep -E '^SPAREGLASS_PORT=' .env 2>/dev/null | cut -d= -f2)"; PORT="${PORT:-8787}"
  echo "Turning on HTTPS for Spareglass (port $PORT)..."
  if "$TS" serve --bg "$PORT" 2>/tmp/spareglass-serve.err || "$TS" serve https / "http://127.0.0.1:$PORT" 2>>/tmp/spareglass-serve.err; then
    echo
    echo "Done. Use the https:// link below on your phones (they need the Tailscale app, signed in):"
    sleep 1
    node server.js --urls
  else
    cat /tmp/spareglass-serve.err
    echo
    echo "If it says HTTPS certificates are off: open https://login.tailscale.com/admin/dns,"
    echo "turn on MagicDNS and HTTPS Certificates, then double-click this again."
  fi
fi
echo
read -n 1 -s -r -p "Press any key to close this window"
