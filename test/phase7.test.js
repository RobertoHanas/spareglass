import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RoutineEngine } from '../src/routines.js';
import { parseIcs } from '../modules/calendar/server.js';
import { collect as collectWeather } from '../modules/weather/server.js';

test('RoutineEngine runs Call Mode and emits ambient alert', async () => {
  const ran = [];
  const alerts = [];
  const re = new RoutineEngine({
    platform: 'darwin',
    run: async (cmd, args) => { ran.push([cmd, args]); return { stdout: '' }; },
    ikuna: { cancel: async () => { ran.push(['ikuna.cancel']); } },
    events: { alert: (a) => alerts.push(a) },
  });
  const res = await re.runCallMode();
  assert.equal(res.ok, true);
  assert.equal(ran.length, 2);
  assert.equal(alerts[0].title, 'Call Mode active');
});

test('Calendar ICS parser extracts upcoming events and Zoom/Meet join URLs', () => {
  const now = Date.UTC(2026, 11, 26, 10, 0, 0);
  const ics = [
    'BEGIN:VCALENDAR',
    'BEGIN:VEVENT',
    'DTSTART:20261226T101500Z',
    'DTEND:20261226T104500Z',
    'SUMMARY:Founder Sync',
    'DESCRIPTION:Join at https://meet.google.com/abc-defg-hij',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  const events = parseIcs(ics, now);
  assert.equal(events.length, 1);
  assert.equal(events[0].summary, 'Founder Sync');
  assert.equal(events[0].joinUrl, 'https://meet.google.com/abc-defg-hij');
});

test('Weather module fetches Open-Meteo with zero API key and stays hidden when unconfigured', async () => {
  assert.equal(await collectWeather({ cfg: {} }), null);
  const w = await collectWeather({
    cfg: { city: 'Helsinki', lat: 60.17, lon: 24.94 },
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({
        current: { temperature_2m: -2.4, apparent_temperature: -6.1, weather_code: 71, wind_speed_10m: 14.2 },
        daily: { temperature_2m_max: [0.3], temperature_2m_min: [-5.2] },
      }),
    }),
  });
  assert.deepEqual(w, { city: 'Helsinki', temp: -2, feels: -6, wind: 14, condition: 'Light snow', high: 0, low: -5 });
});
