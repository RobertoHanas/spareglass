#!/usr/bin/env node
// Starts Spareglass at login on whatever OS you run it on.
//   npm run install-agent
//   npm run uninstall-agent
//
// macOS keeps the LaunchAgent it always used (scripts/install-launchd.sh).
// Linux gets a systemd user unit. Windows gets a Task Scheduler entry that runs
// "Start Spareglass.cmd" at logon. No dependencies: each one writes a plain
// config file and asks the OS's own tool to load it, and says what to do by
// hand when that tool is missing.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { platformFamily, platformName } from '../src/platform.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER = path.join(ROOT, 'server.js');
export const LABEL = 'com.spareglass.server';
export const UNIT = 'spareglass.service';
export const TASK = 'Spareglass';

// ---------------------------------------------------------------- builders

// A systemd user unit: starts with your session, restarts on crash, and keeps
// running after logout once you run `loginctl enable-linger`.
export function systemdUnit({ node, dir = ROOT, unit = UNIT } = {}) {
  return `[Unit]
Description=Spareglass dashboard
After=network-online.target

[Service]
Type=simple
WorkingDirectory=${dir}
ExecStart="${node}" "${path.join(dir, 'server.js')}"
Restart=always
RestartSec=5

[Install]
WantedBy=default.target
`;
}

// Task Scheduler: one entry at logon that runs the .cmd launcher.
export function schtasksCreate({ task = TASK, cmdPath } = {}) {
  return ['/Create', '/F', '/SC', 'ONLOGON', '/TN', task, '/TR', `"${cmdPath}"`, '/RL', 'LIMITED'];
}

export function schtasksDelete({ task = TASK } = {}) {
  return ['/Delete', '/F', '/TN', task];
}

// What install/uninstall does on this platform, without doing it: the tests and
// anyone who would rather do it by hand both read this.
export function servicePlan({ platform = process.platform, node = process.execPath, dir = ROOT, home = os.homedir() } = {}) {
  const family = platformFamily(platform);
  if (family === 'darwin') {
    return { family, kind: 'launchd', path: path.join(home, 'Library', 'LaunchAgents', `${LABEL}.plist`) };
  }
  if (family === 'win32') {
    return { family, kind: 'schtasks', task: TASK, cmdPath: path.join(dir, 'Start Spareglass.cmd') };
  }
  return {
    family,
    kind: 'systemd',
    path: path.join(home, '.config', 'systemd', 'user', UNIT),
    content: systemdUnit({ node, dir }),
  };
}

// ---------------------------------------------------------------- runners

function sh(cmd, args) {
  const r = spawnSync(cmd, args, { stdio: 'inherit' });
  return r.status === 0;
}

function printUrls() {
  spawnSync(process.execPath, [SERVER, '--urls'], { stdio: 'inherit', cwd: ROOT });
}

function installLinux(plan) {
  fs.mkdirSync(path.dirname(plan.path), { recursive: true });
  fs.writeFileSync(plan.path, plan.content);
  console.log(`Wrote ${plan.path}`);
  const ok = sh('systemctl', ['--user', 'daemon-reload']) && sh('systemctl', ['--user', 'enable', '--now', UNIT]);
  if (!ok) {
    console.log('\nsystemctl could not load the unit. Start it yourself with:');
    console.log('  systemctl --user daemon-reload');
    console.log(`  systemctl --user enable --now ${UNIT}`);
    console.log('No systemd user session here? Run ./start-spareglass.sh instead.');
    return;
  }
  console.log(`Spareglass starts at login (${UNIT}).`);
  console.log(`Logs: journalctl --user -u ${UNIT} -f`);
  console.log(`To keep it running after you log out: sudo loginctl enable-linger ${os.userInfo().username}`);
  printUrls();
}

function uninstallLinux(plan) {
  sh('systemctl', ['--user', 'disable', '--now', UNIT]);
  try { fs.unlinkSync(plan.path); console.log(`Removed ${plan.path}`); } catch { console.log(`Nothing at ${plan.path}`); }
  sh('systemctl', ['--user', 'daemon-reload']);
}

function installWindows(plan) {
  if (!fs.existsSync(plan.cmdPath)) {
    console.log(`Cannot find ${plan.cmdPath}. Run this from a full copy of the repo.`);
    return;
  }
  if (!sh('schtasks.exe', schtasksCreate({ cmdPath: plan.cmdPath }))) {
    console.log('Task Scheduler refused the task. Add it by hand: Task Scheduler > Create Task >');
    console.log(`At log on > Start a program: "${plan.cmdPath}"`);
    return;
  }
  console.log(`Spareglass starts at login (Task Scheduler task "${TASK}").`);
  console.log(`Logs: ${path.join(ROOT, 'data', 'spareglass.log')}`);
  printUrls();
}

function main() {
  const uninstall = process.argv.includes('--uninstall');
  const plan = servicePlan();
  if (plan.kind === 'launchd') {
    // The Mac path is unchanged: the LaunchAgent script that shipped before.
    const script = path.join(ROOT, 'scripts', uninstall ? 'uninstall-launchd.sh' : 'install-launchd.sh');
    if (!sh('bash', [script])) console.log(`Could not run ${script}. Run it by hand: bash ${script}`);
    return;
  }
  if (plan.kind === 'systemd') {
    if (uninstall) uninstallLinux(plan); else installLinux(plan);
    return;
  }
  if (plan.kind === 'schtasks') {
    if (uninstall) {
      if (sh('schtasks.exe', schtasksDelete())) console.log(`Removed the "${TASK}" task.`);
    } else installWindows(plan);
    return;
  }
  console.log(`${platformName()} has no login service here. Start it with: node server.js`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
