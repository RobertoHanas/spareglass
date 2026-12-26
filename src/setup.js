// Interactive first-run Setup & Integrations Wizard helpers.
// Safely reads env configuration status (NEVER returns raw secret values),
// writes .env atomically with mode 0600, and tests live integration connections.
import fs from 'node:fs/promises';
import path from 'node:path';
import { parseEnv } from './config.js';
import { signJwt } from './integrations.js';

export const ENV_KEYS = [
  { key: 'POSTHOG_PERSONAL_API_KEY', group: 'posthog', label: 'PostHog Personal API Key', secret: true, placeholder: 'phx_...' },
  { key: 'POSTHOG_HOST', group: 'posthog', label: 'PostHog Host', secret: false, placeholder: 'https://eu.posthog.com' },
  { key: 'GITHUB_TOKEN', group: 'github', label: 'GitHub Token (repo scope)', secret: true, placeholder: 'ghp_...' },
  { key: 'GSC_SERVICE_ACCOUNT_FILE', group: 'searchConsole', label: 'Google Search Console SA JSON path', secret: false, placeholder: '~/keys/search-console-sa.json' },
  { key: 'ASC_ISSUER_ID', group: 'appStore', label: 'App Store Connect Issuer ID', secret: false, placeholder: 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx' },
  { key: 'ASC_KEY_ID', group: 'appStore', label: 'App Store Connect Key ID', secret: false, placeholder: 'JTR338KXVX' },
  { key: 'ASC_KEY_FILE', group: 'appStore', label: 'App Store Connect .p8 Key Path', secret: false, placeholder: '~/keys/AuthKey_XXXX.p8' },
  { key: 'ASC_VENDOR_NUMBER', group: 'appStore', label: 'App Store Vendor Number (optional)', secret: false, placeholder: '8xxxxxxx' },
  { key: 'STRIPE_API_KEY', group: 'business', label: 'Stripe Restricted API Key', secret: true, placeholder: 'rk_live_...' },
  { key: 'PADDLE_API_KEY', group: 'business', label: 'Paddle API Key', secret: true, placeholder: 'pdl_live_...' },
];

export const SETUP_PRESETS = [
  { id: 'indie-founder', name: 'Indie Founder', desc: 'Agents, Websites, Business, PostHog, GitHub, App Store & Control', pages: null },
  { id: 'ai-coder', name: 'AI Coder', desc: 'Focused on Agent deck, Usage limits, Costs, Tokens & GitHub', pages: 'needs,limits,costs,tokens,github,macro,mac' },
  { id: 'desk-deck', name: 'Desk Control Deck', desc: 'Macro pad, App Launcher, Mac vitals & Focus timer', pages: 'macro,mac,focus,needs' },
  { id: 'minimal', name: 'Minimal Glance', desc: 'Clean Agents + This Machine overview', pages: 'needs,costs,mac' },
];

function maskHint(val, isSecret) {
  const s = String(val || '').trim();
  if (!s) return '';
  if (!isSecret) return s;
  if (s.length <= 8) return '••••';
  return s.slice(0, 4) + '••••' + s.slice(-3);
}

export async function readEnvStatus(root, liveEnv = process.env) {
  let fileEnv = {};
  try {
    fileEnv = parseEnv(await fs.readFile(path.join(root, '.env'), 'utf8'));
  } catch { /* no .env yet */ }
  return ENV_KEYS.map((spec) => {
    const val = fileEnv[spec.key] || liveEnv[spec.key] || '';
    return {
      ...spec,
      configured: !!val,
      hint: maskHint(val, spec.secret),
    };
  });
}

export async function writeEnvPatch(root, patch, liveEnv = process.env) {
  const allowed = new Set(ENV_KEYS.map((k) => k.key));
  const clean = {};
  for (const [k, v] of Object.entries(patch || {})) {
    if (!allowed.has(k)) continue;
    const val = String(v == null ? '' : v).replace(/[\r\n]/g, '').trim();
    clean[k] = val;
  }
  const envPath = path.join(root, '.env');
  let existing = '';
  try { existing = await fs.readFile(envPath, 'utf8'); } catch { /* create new */ }
  const lines = existing ? existing.split(/\r?\n/) : [];
  const remaining = new Map(Object.entries(clean));
  const nextLines = lines.map((line) => {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/);
    if (!m || !remaining.has(m[1])) return line;
    const val = remaining.get(m[1]);
    remaining.delete(m[1]);
    return val ? `${m[1]}=${val}` : `# ${m[1]}=`;
  });
  for (const [k, val] of remaining.entries()) {
    if (val) nextLines.push(`${k}=${val}`);
  }
  const out = nextLines.join('\n').replace(/\n*$/, '\n');
  const tmp = `${envPath}.tmp.${process.pid}`;
  await fs.writeFile(tmp, out, { mode: 0o600 });
  await fs.rename(tmp, envPath);
  for (const [k, val] of Object.entries(clean)) {
    if (val) liveEnv[k] = val;
    else delete liveEnv[k];
  }
  return Object.keys(clean);
}

export async function testIntegrationConnection(name, { env = process.env, cfg = {}, fetchImpl = fetch } = {}) {
  if (name === 'github') {
    const tok = env.GITHUB_TOKEN;
    if (!tok) return { ok: false, error: 'GITHUB_TOKEN not set' };
    const r = await fetchImpl('https://api.github.com/user', {
      headers: { Authorization: `Bearer ${tok}`, Accept: 'application/vnd.github+json', 'User-Agent': 'spareglass' },
      signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) return { ok: false, error: `GitHub HTTP ${r.status}` };
    const j = await r.json();
    return { ok: true, detail: `Signed in as ${j.login || 'GitHub user'}` };
  }
  if (name === 'posthog') {
    const key = env.POSTHOG_PERSONAL_API_KEY || (cfg.posthog && cfg.posthog.apiKey);
    const host = (env.POSTHOG_HOST || (cfg.posthog && cfg.posthog.host) || 'https://eu.posthog.com').replace(/\/+$/, '');
    if (!key) return { ok: false, error: 'POSTHOG_PERSONAL_API_KEY not set' };
    const r = await fetchImpl(`${host}/api/projects/?limit=1`, {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) return { ok: false, error: `PostHog HTTP ${r.status}` };
    const j = await r.json();
    return { ok: true, detail: `Connected (${j.count != null ? j.count + ' projects' : 'OK'})` };
  }
  if (name === 'appStore') {
    const { ASC_ISSUER_ID: iss, ASC_KEY_ID: kid, ASC_KEY_FILE: keyFile } = env;
    if (!iss || !kid || !keyFile) return { ok: false, error: 'Set ASC_ISSUER_ID, ASC_KEY_ID, and ASC_KEY_FILE' };
    const expanded = keyFile.replace(/^~(?=\/|$)/, process.env.HOME || '');
    const pem = await fs.readFile(expanded, 'utf8');
    const now = Math.floor(Date.now() / 1000);
    const jwt = signJwt({ alg: 'ES256', kid, typ: 'JWT' }, { iss, iat: now, exp: now + 300, aud: 'appstoreconnect-v1' }, pem, 'ES256');
    const r = await fetchImpl('https://api.appstoreconnect.apple.com/v1/apps?limit=1', {
      headers: { Authorization: `Bearer ${jwt}` },
      signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) return { ok: false, error: `App Store Connect HTTP ${r.status}` };
    return { ok: true, detail: 'App Store Connect API verified' };
  }
  if (name === 'stripe') {
    const key = env.STRIPE_API_KEY;
    if (!key) return { ok: false, error: 'STRIPE_API_KEY not set' };
    const r = await fetchImpl('https://api.stripe.com/v1/balance', {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(10000),
    });
    return r.ok ? { ok: true, detail: 'Stripe API verified' } : { ok: false, error: `Stripe HTTP ${r.status}` };
  }
  return { ok: false, error: `Unknown integration: ${name}` };
}
