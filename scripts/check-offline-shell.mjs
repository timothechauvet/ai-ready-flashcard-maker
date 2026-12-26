// Guard: the service worker serves the cached /app-shell document for ANY route
// (e.g. /play/german-a1-1-nouns). Relative asset URLs ("./_app/...") would then
// resolve against that deeper route and 404, leaving a blank/500 page offline.
// Run after `pnpm run build` with the node server up (default PORT=3000).
import assert from 'node:assert';

const origin = process.env.CHECK_ORIGIN || 'http://127.0.0.1:3000';

const res = await fetch(`${origin}/app-shell`);
assert.equal(res.status, 200, 'app-shell must be reachable');
const html = await res.text();

const relative = [...html.matchAll(/(?:href|src)="(\.\/[^"]+)"|import\("(\.\/[^"]+)"\)/g)];
assert.equal(
	relative.length,
	0,
	`app-shell must use absolute asset paths (paths.relative:false), found: ${relative
		.map((m) => m[1] ?? m[2])
		.join(', ')}`
);

// Every referenced bundle/stylesheet must actually exist, otherwise offline boot dies.
const assets = [...html.matchAll(/["(](\/_app\/[^"')]+)/g)].map((m) => m[1]);
assert.ok(assets.length > 0, 'expected at least one /_app/ asset reference');
for (const asset of assets) {
	const r = await fetch(origin + asset);
	assert.equal(r.status, 200, `missing asset ${asset}`);
}

console.log(`ok: app-shell boots from any route (${assets.length} assets absolute + reachable)`);
