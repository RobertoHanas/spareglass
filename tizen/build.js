#!/usr/bin/env node
// Builds tizen/build/: a tiny Samsung TV app that waits for your Mac's Spareglass
// server and then opens the TV layout. Package it with Tizen Studio (see README).
//
//   npm run tizen                      -> uses this Mac's first LAN IP
//   npm run tizen -- http://10.0.0.5:8787
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../src/config.js';

const here = path.dirname(fileURLToPath(import.meta.url));

export function firstLanIp() {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) return a.address;
  }
  return '127.0.0.1';
}

export function launcherHtml(server, token) {
  const target = `${server.replace(/\/+$/, '')}/?mode=tv&t=${encodeURIComponent(token)}`;
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Spareglass</title>
<style>
html,body{margin:0;height:100%;background:#000;color:#7d8794;font-family:"Samsung One",sans-serif}
div{position:absolute;top:50%;left:0;right:0;text-align:center;transform:translateY(-50%);font-size:32px}
b{display:block;color:#e9edf2;font-weight:300;font-size:72px;margin-bottom:24px}
</style></head>
<body><div><b>Spareglass</b><span id="msg">Connecting to your Mac…</span></div>
<script>
var SERVER = ${JSON.stringify(server.replace(/\/+$/, ''))};
var TARGET = ${JSON.stringify(target)};
try { tizen.tvinputdevice.registerKey('MediaPlayPause'); } catch (e) {}
function attempt() {
  var x = new XMLHttpRequest();
  x.timeout = 4000;
  x.onload = function () { if (x.status === 200) location.replace(TARGET); else retry(); };
  x.onerror = x.ontimeout = retry;
  x.open('GET', SERVER + '/api/health');
  x.send();
}
function retry() {
  document.getElementById('msg').textContent = 'Mac not reachable at ' + SERVER + '. Retrying…';
  setTimeout(attempt, 10000);
}
document.addEventListener('keydown', function (e) {
  if (e.keyCode === 10009) { try { tizen.application.getCurrentApplication().exit(); } catch (err) {} }
});
attempt();
</script></body></html>
`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const config = loadConfig();
  const server = process.argv[2] || `http://${firstLanIp()}:${config.port}`;
  const out = path.join(here, 'build');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'index.html'), launcherHtml(server, config.token));
  fs.copyFileSync(path.join(here, 'config.xml'), path.join(out, 'config.xml'));
  fs.copyFileSync(path.join(here, 'icon.png'), path.join(out, 'icon.png'));
  console.log(`Tizen app written to ${out}`);
  console.log(`It will open ${server}/?mode=tv`);
  console.log('Tip: give the Mac a fixed IP (DHCP reservation in your router) so this keeps working.');
}
