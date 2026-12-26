export async function collect({ env, fetchImpl = fetch }) {
  const token = env && env.VERCEL_TOKEN;
  if (!token) return null;
  const res = await fetchImpl('https://api.vercel.com/v6/deployments?limit=6&target=production', {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error(`Vercel HTTP ${res.status}`);
  const j = await res.json();
  const list = (j.deployments || []).map((d) => ({
    name: d.name,
    state: d.state || d.readyState,
    url: d.url ? `https://${d.url}` : null,
    created: d.created,
  }));
  return { deployments: list };
}
