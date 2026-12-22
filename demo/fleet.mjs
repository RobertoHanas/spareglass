// Scripted demo fleet fixture: drives every Phase 1 agent state (asking,
// working/editing with >85% context + subagents, finished-unseen, running,
// error) with deterministic made-up data and zero API keys.
export function seedDemoFleet(agents, { focusMode = false } = {}) {
  // Slot 0: asking for permission (Away mode)
  agents.handleClaude({
    session_id: 's-api',
    cwd: '/Users/demo/code/api-server',
    hook_event_name: 'UserPromptSubmit',
    prompt: 'Add index for session_slots migration and run db:migrate',
  });
  Object.assign(agents.get('claude:s-api'), {
    model: 'claude-sonnet-4-5', contextPct: 72, tokens: 144200, cost: 1.42, turns: 14,
  });
  if (!focusMode) {
    agents.permission({
      session_id: 's-api',
      cwd: '/Users/demo/code/api-server',
      hook_event_name: 'PermissionRequest',
      tool_name: 'Bash',
      tool_input: { command: 'npm run db:migrate' },
    }).catch(() => {});
  }

  // Slot 1: working / editing with >85% context warning + 2 active subagents
  agents.handleClaude({
    session_id: 's-web',
    cwd: '/Users/demo/code/marketing-site',
    hook_event_name: 'UserPromptSubmit',
    prompt: 'Rewrite blog layout for mobile landscape and audit Lighthouse scores',
  });
  agents.handleClaude({
    session_id: 's-web',
    cwd: '/Users/demo/code/marketing-site',
    hook_event_name: 'SubagentStart',
    agent_id: 'a-css',
    agent_type: 'Explore',
  });
  agents.handleClaude({
    session_id: 's-web',
    cwd: '/Users/demo/code/marketing-site',
    hook_event_name: 'SubagentStart',
    agent_id: 'a-links',
    agent_type: 'general-purpose',
  });
  agents.handleClaude({
    session_id: 's-web',
    cwd: '/Users/demo/code/marketing-site',
    hook_event_name: 'PostToolUse',
    tool_name: 'Edit',
    tool_input: { file_path: 'src/pages/blog/[slug].astro' },
  });
  Object.assign(agents.get('claude:s-web'), {
    model: 'claude-opus-4-5-20251101', contextPct: 88, tokens: 176400, cost: 3.18, turns: 23,
  });

  // Slot 2: finished-unseen (striped tile until checked)
  agents.handleCodex({
    type: 'agent-turn-complete',
    'thread-id': 'c-desk',
    cwd: '/Users/demo/code/desktop-app',
    'last-assistant-message': 'Refactored the window restore tests; all 212 pass.',
  });
  Object.assign(agents.get('codex:c-desk'), {
    model: 'gpt-5-codex', contextPct: 54, tokens: 108500, cost: 0.86, turns: 11,
    lastPrompt: 'Fix flaky window restore tests on wake from sleep',
  });

  // Slot 3: working / running tests
  agents.handleClaude({
    session_id: 's-cli',
    cwd: '/Users/demo/code/cli',
    hook_event_name: 'UserPromptSubmit',
    prompt: 'Add --json output flag to status command and verify tests',
  });
  agents.handleClaude({
    session_id: 's-cli',
    cwd: '/Users/demo/code/cli',
    hook_event_name: 'PreToolUse',
    tool_name: 'Bash',
    tool_input: { command: 'npm test -- test/platform.test.js' },
  });
  Object.assign(agents.get('claude:s-cli'), {
    model: 'claude-haiku-4-5', contextPct: 39, tokens: 78100, cost: 0.44, turns: 6,
  });

  // Slot 4: error state
  agents.handleClaude({
    session_id: 's-docs',
    cwd: '/Users/demo/code/docs-site',
    hook_event_name: 'UserPromptSubmit',
    prompt: 'Build static search index for v2 docs',
  });
  agents.handleClaude({
    session_id: 's-docs',
    cwd: '/Users/demo/code/docs-site',
    hook_event_name: 'PostToolUseFailure',
    tool_name: 'Bash',
    tool_input: { command: 'npm run build:search' },
    error: 'build:search exited with code 1 (missing pagefind binary)',
  });
  Object.assign(agents.get('claude:s-docs'), {
    model: 'claude-sonnet-4-5', contextPct: 61, tokens: 122000, cost: 0.71, turns: 9,
  });

  agents.broadcast();
}
