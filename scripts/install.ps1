# One-command Spareglass installer for Windows (PowerShell).
# Usage: irm https://raw.githubusercontent.com/RobertoHanas/spareglass/main/scripts/install.ps1 | iex
$ErrorActionPreference = "Stop"

$Repo = if ($env:SPAREGLASS_REPO) { $env:SPAREGLASS_REPO } else { "https://github.com/RobertoHanas/spareglass.git" }
$Dir = if ($env:SPAREGLASS_DIR) { $env:SPAREGLASS_DIR } else { Join-Path $HOME "spareglass" }

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Error "Node.js 18+ is required. Install from https://nodejs.org"
  exit 1
}

if (Test-Path (Join-Path $Dir ".git")) {
  Write-Host "Updating existing Spareglass checkout in $Dir..."
  git -C $Dir pull --ff-only
} else {
  Write-Host "Cloning Spareglass into $Dir..."
  git clone --depth 1 $Repo $Dir
}

Set-Location $Dir
if (-not (Test-Path ".env")) { Copy-Item ".env.example" ".env" }
if (-not (Test-Path "config.json")) { Copy-Item "config.example.json" "config.json" }

Write-Host "Running verification tests..."
npm test

Write-Host ""
Write-Host "Spareglass is ready in $Dir!"
Write-Host "  Start now:        cd $Dir; npm start"
Write-Host "  Install at logon: cd $Dir; npm run install-agent"
Write-Host "  Show pairing QR:  cd $Dir; node server.js --urls --qr"
