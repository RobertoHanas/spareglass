export async function collect({ env, fetchImpl = fetch }) {
  const key = env && env.LINEAR_API_KEY;
  if (!key) return null;
  const query = '{ viewer { name assignedIssues(first: 8, filter: { state: { type: { nin: ["completed", "canceled"] } } }) { nodes { identifier title url state { name type } priorityLabel } } } }';
  const res = await fetchImpl('https://api.linear.app/graphql', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: key },
    body: JSON.stringify({ query }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Linear HTTP ${res.status}`);
  const j = await res.json();
  const viewer = j && j.data && j.data.viewer;
  const issues = (viewer && viewer.assignedIssues && viewer.assignedIssues.nodes) || [];
  return { user: viewer && viewer.name, issues };
}
