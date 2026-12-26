#!/usr/bin/env sh
# One-command Spareglass installer for macOS and Linux.
# Usage: curl -fsSL https://raw.githubusercontent.com/RobertoHanas/spareglass/main/scripts/install.sh | sh
set -eu

REPO="${SPAREGLASS_REPO:-https://github.com/RobertoHanas/spareglass.git}"
DIR="${SPAREGLASS_DIR:-$HOME/spareglass}"

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js 18+ is required. Install from https://nodejs.org or via Homebrew (brew install node)." >&2
  exit 1
fi

NODE_MAJOR=$(node -p "process.versions.node.split('.')[0]")
if [ "$NODE_MAJOR" -lt 18 ]; then
  echo "Error: Node.js 18+ is required (found v$(node -v))." >&2
  exit 1
fi

if [ -d "$DIR/.git" ]; then
  echo "Updating existing Spareglass checkout in $DIR..."
  git -C "$DIR" pull --ff-only
else
  echo "Cloning Spareglass into $DIR..."
  git clone --depth 1 "$REPO" "$DIR"
fi

cd "$DIR"
[ -f .env ] || cp .env.example .env
[ -f config.json ] || cp config.example.json config.json

echo "Running verification tests..."
npm test

echo ""
echo "Spareglass is ready in $DIR!"
echo "  Start now:          cd $DIR && npm start"
echo "  Install at login:   cd $DIR && npm run install-agent"
echo "  Show pairing QR:    cd $DIR && node server.js --urls --qr"
