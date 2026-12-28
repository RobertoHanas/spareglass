import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMediaOutput, collectSystem } from '../src/system.js';
import { DEFAULT_ACTIONS } from '../src/config.js';
import { actionScopeFor } from '../src/evolution.js';

test('parseMediaOutput parses Spotify playing state with ms duration and artwork', () => {
  const raw = 'Spotify\tplaying\tMidnight City\tM83\tHurry Up, We\'re Dreaming\thttps://i.scdn.co/image/abc\t243000\t61.4\t75\n';
  const m = parseMediaOutput(raw, 1700000000000);
  assert.equal(m.app, 'Spotify');
  assert.equal(m.playing, true);
  assert.equal(m.state, 'playing');
  assert.equal(m.track, 'Midnight City');
  assert.equal(m.artist, 'M83');
  assert.equal(m.album, "Hurry Up, We're Dreaming");
  assert.equal(m.artworkUrl, 'https://i.scdn.co/image/abc');
  assert.equal(m.durationSec, 243);
  assert.equal(m.positionSec, 61);
  assert.equal(m.volume, 75);
});

test('parseMediaOutput parses Apple Music paused state and strips non-http artwork', () => {
  const raw = 'Music\tpaused\tTime\tHans Zimmer\tInception\tjavascript:alert(1)\t275\t120\t50\n';
  const m = parseMediaOutput(raw, 1700000000000);
  assert.equal(m.app, 'Music');
  assert.equal(m.playing, false);
  assert.equal(m.artworkUrl, '');
  assert.equal(m.durationSec, 275);
  assert.equal(m.positionSec, 120);
  assert.equal(parseMediaOutput(''), null);
});

test('collectSystem includes media on darwin and returns null on linux', async () => {
  const fakeRun = async (cmd, args) => {
    if (cmd === 'osascript' && String(args[1]).includes('Spotify')) {
      return { stdout: 'Spotify\tplaying\tStarlight\tMuse\tBlack Holes\thttps://i.scdn.co/x\t240000\t30\t80\n' };
    }
    if (cmd === 'osascript') return { stdout: 'output volume:55, input volume:80, output muted:false' };
    throw new Error('not running');
  };
  const mac = await collectSystem({ platform: 'darwin', run: fakeRun });
  assert.equal(mac.media.app, 'Spotify');
  assert.equal(mac.media.track, 'Starlight');
  const lin = await collectSystem({ platform: 'linux', run: fakeRun });
  assert.equal(lin.media, null);
});

test('DEFAULT_ACTIONS exposes prev-track and next-track as act-scoped macroOnly actions', () => {
  const prev = DEFAULT_ACTIONS.find((a) => a.id === 'prev-track');
  const next = DEFAULT_ACTIONS.find((a) => a.id === 'next-track');
  assert.ok(prev && prev.macroOnly);
  assert.ok(next && next.macroOnly);
  assert.equal(actionScopeFor(prev, {}), 'act');
  assert.equal(actionScopeFor(next, {}), 'act');
});
