// Safe self-update checker & fast-forward updater.
// Never touches git-ignored .env, config.json, or data/.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';

const execFileP = promisify(execFile);

export async function checkUpdate({ root, repo = 'RobertoHanas/spareglass', fetchImpl = fetch, run = execFileP } = {}) {
  let pkg = {};
  try { pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8')); } catch { /* ignore */ }
  let localSha = null;
  let dirty = false;
  try {
    const { stdout: sha } = await run('git', ['-C', root, 'rev-parse', '--short', 'HEAD'], { timeout: 5000 });
    localSha = sha.trim();
    const { stdout: st } = await run('git', ['-C', root, 'status', '--porcelain'], { timeout: 5000 });
    dirty = st.trim().length > 0;
  } catch { /* not a git checkout */ }

  let remoteSha = null;
  let remoteDate = null;
  let error = null;
  try {
    const res = await fetchImpl(`https://api.github.com/repos/${repo}/commits/main`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'spareglass-updater' },
      signal: AbortSignal.timeout(10000),
    });
    if (res.ok) {
      const j = await res.json();
      remoteSha = j.sha ? String(j.sha).slice(0, 7) : null;
      remoteDate = j.commit && j.commit.committer ? j.commit.committer.date : null;
    } else {
      error = `GitHub HTTP ${res.status}`;
    }
  } catch (e) {
    error = e.message;
  }

  return {
    version: pkg.version || null,
    localSha,
    remoteSha,
    remoteDate,
    dirty,
    updateAvailable: !!(localSha && remoteSha && localSha !== remoteSha),
    error,
  };
}

export async function applyUpdate({ root, run = execFileP } = {}) {
  const { stdout: st } = await run('git', ['-C', root, 'status', '--porcelain'], { timeout: 5000 });
  if (st.trim()) throw Object.assign(new Error('Working tree has uncommitted changes; commit or stash first'), { status: 409 });
  const { stdout } = await run('git', ['-C', root, 'pull', '--ff-only', 'origin', 'main'], { timeout: 30000 });
  return { ok: true, output: stdout.trim() };
}
