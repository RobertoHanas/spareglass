export const requiresConfig = true;

function unfold(ics) {
  return String(ics || '').replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '');
}

function parseIcsDate(raw) {
  const s = String(raw || '').trim();
  const m = s.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/);
  if (!m) return null;
  const [, y, mo, d, h = '00', mi = '00', se = '00', z] = m;
  return z
    ? Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(se))
    : new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(se)).getTime();
}

function findJoinUrl(text) {
  const m = String(text || '').match(/https?:\/\/(?:[\w-]+\.)?(?:zoom\.us\/j\/[\w?=&%-]+|meet\.google\.com\/[\w-]+|teams\.microsoft\.com\/l\/meetup-join\/[^\s\\"]+)/i);
  return m ? m[0] : null;
}

export function parseIcs(icsText, now = Date.now()) {
  const text = unfold(icsText);
  const blocks = text.split(/BEGIN:VEVENT\r?\n/).slice(1);
  const events = [];
  const endOfTomorrow = now + 36 * 3600000;
  for (const blk of blocks) {
    const body = blk.split(/END:VEVENT/)[0] || '';
    const get = (k) => {
      const m = body.match(new RegExp(`^${k}(?:;[^:]*)?:(.*)$`, 'm'));
      return m ? m[1].trim().replace(/\\n/g, ' ').replace(/\\,/g, ',') : '';
    };
    const start = parseIcsDate(get('DTSTART'));
    if (!start) continue;
    const end = parseIcsDate(get('DTEND')) || (start + 30 * 60000);
    if (end < now - 5 * 60000 || start > endOfTomorrow) continue;
    const summary = get('SUMMARY') || 'Untitled event';
    const joinUrl = findJoinUrl(get('LOCATION') + ' ' + get('DESCRIPTION') + ' ' + get('URL'));
    events.push({ summary, start, end, joinUrl });
  }
  events.sort((a, b) => a.start - b.start);
  return events.slice(0, 6);
}

export async function collect({ cfg, env, fetchImpl = fetch, now = Date.now() }) {
  const urls = [];
  if (env && env.CALENDAR_ICS_URL) urls.push(env.CALENDAR_ICS_URL);
  if (cfg && cfg.url) urls.push(cfg.url);
  if (cfg && Array.isArray(cfg.urls)) urls.push(...cfg.urls);
  if (!urls.length) return null;
  const all = [];
  for (const u of urls.slice(0, 3)) {
    const res = await fetchImpl(u, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`Calendar HTTP ${res.status}`);
    all.push(...parseIcs(await res.text(), now));
  }
  all.sort((a, b) => a.start - b.start);
  return { events: all.slice(0, 6), next: all[0] || null };
}
