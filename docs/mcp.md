# Spareglass Local MCP Server

Spareglass ships a zero-dependency local **Model Context Protocol (MCP)** stdio server (`scripts/mcp-server.mjs`) so AI agents (Claude Code, Antigravity, Codex) can read live agent status, inspect Mac vitals, push ambient alerts to your phone/TV, or run allowlisted actions.

## Setup (Claude Code / Antigravity / Cursor)

Add to your MCP config JSON:

```json
{
  "mcpServers": {
    "spareglass": {
      "command": "node",
      "args": ["/path/to/spareglass/scripts/mcp-server.mjs"],
      "env": {
        "SPAREGLASS_URL": "http://127.0.0.1:8787"
      }
    }
  }
}
```

By default it reads `data/token` locally, or you can pass a scoped `act` token via `SPAREGLASS_TOKEN` in `env`.

## Available Tools
- `spareglass_list_agents` — List active/recent AI agent sessions and attention counts.
- `spareglass_notify` — Push an ambient notification toast to connected phones & TVs (`title`, `body`, `level`).
- `spareglass_system` — Read live host CPU, memory, battery, audio/mic mute state, and caffeine status.
- `spareglass_run_action` — Run an allowlisted control/macro action by ID (e.g. `mic-mute`, `call-mode`, `caffeine`).
