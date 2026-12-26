import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AgentHub, classifyPermissionRisk } from '../src/agents.js';

test('classifyPermissionRisk distinguishes read, edit, exec, and destructive commands', () => {
  assert.equal(classifyPermissionRisk('Read', 'src/app.js'), 'read');
  assert.equal(classifyPermissionRisk('Edit', 'src/app.js'), 'edit');
  assert.equal(classifyPermissionRisk('Bash', 'npm test'), 'exec');
  assert.equal(classifyPermissionRisk('Bash', 'rm -rf /tmp/foo'), 'destructive');
  assert.equal(classifyPermissionRisk('Bash', 'git push --force origin main'), 'destructive');
});

test('AgentHub emits a single context warning when a session crosses 85%', () => {
  const alerts = [];
  const hub = new AgentHub({
    settings: () => ({ away: false }),
    events: { send() {}, alert: (a) => alerts.push(a) },
  });
  const usage = { sessions: [{ id: 'claude:s1', source: 'claude', project: 'spareglass', contextPct: 88 }] };
  hub.checkContextAlerts(usage);
  hub.checkContextAlerts(usage);
  assert.equal(alerts.length, 1);
  assert.match(alerts[0].title, /88% context/);
});
