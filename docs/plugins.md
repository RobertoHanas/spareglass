# Spareglass Zero-Build Plugin SDK

Spareglass supports drop-in local modules with **zero npm dependencies and zero build steps**.

## Where modules live
- **Built-in modules:** `modules/<id>/`
- **Custom user modules:** `data/modules/<id>/` *(git-ignored, so `git pull` updates never overwrite your plugins)*

## Quick start
Scaffold a custom module in 1 second:
```bash
node scripts/module.mjs init my-widget
```

## Module structure
Every module folder contains up to three plain files:

1. **`manifest.json`** (required)
```json
{
  "id": "my-widget",
  "name": "My Widget",
  "section": "now",
  "description": "Short description shown in Options",
  "env": ["MY_OPTIONAL_API_KEY"],
  "refreshSeconds": 300,
  "version": "1.0.0"
}
```
Valid `section` values: `now`, `agents`, `growth`, `ship`, `control`.

2. **`server.js`** (optional, Node ESM)
```js
export async function collect({ cfg, env, fetchImpl, now }) {
  // Return null to stay hidden until configured, or return any JSON-serializable object.
  return { count: 42, note: 'All systems nominal' };
}
```

3. **`card.js`** (optional, ES2017 browser JS)
```js
Spareglass.registerCard('my-widget', function (st, helpers) {
  var d = st && st.data;
  if (!d) return '';
  return '<div class="card"><div class="label">My Widget</div>' +
    '<div class="hero"><span class="big">' + helpers.fmt(d.count) + '</span></div>' +
    '<div class="muted">' + helpers.esc(d.note) + '</div></div>';
});
```

### Available `helpers` in `card.js`
`esc(s)`, `fmt(n)`, `money(n, cur)`, `stat(val, label)`, `spark(values, color, caption, cls)`, `ago(ts)`, `hm(ts)`.

### Configuring a module
Add an entry under `"modules"` in `config.json`:
```json
{
  "modules": {
    "my-widget": { "enabled": true, "city": "Helsinki" }
  }
}
```
Set `"enabled": false` to hide any built-in module.
