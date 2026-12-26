export async function collect({ cfg, env, fetchImpl = fetch }) {
  const base = String(env && env.HA_URL || '').replace(/\/+$/, '');
  const token = env && env.HA_TOKEN;
  if (!base || !token) return null;
  const entities = Array.isArray(cfg && cfg.entities) ? cfg.entities.slice(0, 8) : [];
  if (!entities.length) return null;
  const items = await Promise.all(entities.map(async (id) => {
    const res = await fetchImpl(`${base}/api/states/${encodeURIComponent(id)}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return { id, name: id, state: `HTTP ${res.status}` };
    const j = await res.json();
    const unit = j.attributes && j.attributes.unit_of_measurement ? ` ${j.attributes.unit_of_measurement}` : '';
    return { id, name: (j.attributes && j.attributes.friendly_name) || id, state: `${j.state}${unit}` };
  }));
  return { items };
}
