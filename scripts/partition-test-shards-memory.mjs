// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// partition-test-shards-memory -- what the Test Core partitioner knows about
// MEMORY (#39940): a measured peak per suite, the cap on what one shard may
// hold at once, and the repair that brings a finished split within it. Split
// out of scripts/partition-test-shards.mjs (over 1,000 lines, os-dev.md's
// large-file rule), which imports it and carries its self-test cases. Nothing
// here reads the file system or the network.

// ── A SHARD'S SUITES SHARE ONE RUNNER'S MEMORY (#39940) ──────────────────────
//
// A shard runs its whole packages four at a time on a 16 GB runner, and the
// partitioner weighed seconds only. So `verify`, `example-showcase` and
// `plugin-audit` could meet on one shard, and the runner ended the step with
// exit 143, no failing test, again on every re-run of the same pull request,
// because the affected list decides who meets. The hook in
// scripts/vitest-workspace-dist-maps.mjs cut what the heaviest suites hold;
// this keeps the rest from adding up again.
//
// SUITE_PEAK_GB is the peak resident memory of each suite's whole process tree.
// Read 2026-12-22 on 4 cores / 15 GB at VITEST_MAX_WORKERS=3 with that hook in
// place, one run each, at most two suites on the box at a time. A suite still running at 75 s was stopped
// there, so the long ones are lower bounds. A suite with no row reads as
// DEFAULT_SUITE_PEAK_GB, the figure the unlisted measured ones stay at or under.
// Refresh a row when a suite changes how much of the platform it boots.
export const DEFAULT_SUITE_PEAK_GB = 1.5;
export const SUITE_PEAK_GB = Object.freeze({
  '@objectstack/plugin-auth': 5.74,
  '@objectstack/cli': 5.09,
  '@objectstack/service-automation': 4.87,
  '@objectstack/runtime': 4.77,
  '@objectstack/cloud-connection': 4.61,
  '@objectstack/example-starter': 4.33,
  '@objectstack/plugin-approvals': 4.32,
  '@objectstack/verify': 4.3,
  '@objectstack/plugin-security': 4.24,
  '@objectstack/client': 3.86,
  '@objectstack/scenarios': 3.81,
  '@objectstack/service-knowledge': 3.8,
  '@objectstack/rest': 3.79,
  '@objectstack/service-messaging': 3.76,
  '@objectstack/service-print': 3.75,
  '@objectstack/plugin-webhooks': 3.67,
  '@objectstack/plugin-dev': 3.64,
  '@objectstack/service-mailbox': 3.64,
  '@objectstack/service-storage': 3.61,
  '@objectstack/organizations': 3.55,
  '@objectstack/trigger-record-change': 3.47,
  '@objectstack/plugin-pinyin-search': 3.46,
  '@objectstack/objectql': 3.32,
  '@objectstack/service-package': 3.26,
  '@objectstack/example-showcase': 3.22,
  '@objectstack/connector-mcp': 3.19,
  '@objectstack/plugin-email': 3.16,
  '@objectstack/connector-openapi': 3.15,
  '@objectstack/trigger-schedule': 3.12,
  '@objectstack/connector-rest': 3.03,
  '@objectstack/plugin-audit': 3.01,
  '@objectstack/http-conformance': 2.96,
  '@objectstack/service-settings': 2.93,
  '@objectstack/metadata-protocol': 2.79,
  '@objectstack/knowledge-pgvector': 2.76,
  '@objectstack/service-analytics': 2.76,
  '@objectstack/connector-app-docusign': 2.74,
  '@objectstack/connector-app-github': 2.73,
  '@objectstack/service-queue': 2.68,
  '@objectstack/spec': 2.63,
  '@objectstack/driver-odata': 2.54,
  '@objectstack/service-datasource': 2.51,
  '@objectstack/connector-slack': 2.49,
  '@objectstack/driver-mongodb': 2.45,
  '@objectstack/mcp': 2.42,
  '@objectstack/example-todo': 2.28,
  '@objectstack/driver-turso': 2.24,
  '@objectstack/service-sms': 2.18,
  '@objectstack/example-crm': 2.14,
  '@objectstack/knowledge-turso': 2.07,
  '@objectstack/metadata': 2.07,
  '@objectstack/connector-app-stripe': 2.05,
  '@objectstack/plugin-sharing': 2,
  '@objectstack/plugin-hono-server': 1.94,
  '@objectstack/service-segmenter': 1.92,
  '@objectstack/driver-sql': 1.9,
  '@objectstack/trigger-api': 1.85,
  '@objectstack/driver-sqlite-wasm': 1.84,
  '@objectstack/platform-objects': 1.79,
  '@objectstack/service-push': 1.76,
  '@objectstack/driver-memory': 1.68,
  '@objectstack/hono': 1.67,
  '@objectstack/core': 1.62,
  'create-objectstack': 1.58,
  '@objectstack/service-i18n': 1.51,
});

// The suites a shard runs at once: ci.yml's `--concurrency=4` on the whole leg.
export const WHOLE_LEG_CONCURRENCY = 4;

// The cap, in the unit legPeakGb() counts: the four largest peaks added up, as
// if they fell in the same second. They do not, so the sum overstates what the
// runner sees. The seven packages of a killed job (157399342714) add up to
// 13.3 GB and were measured at 10.0 GB together; before the hook the same seven
// added up to 22 GB and passed 14.6 GB. A shard at the cap, `verify` on it, was
// measured at 11.9 GB for the whole box. That leaves about a quarter of the
// runner free, and the repair below reached 15 GB on every package list tried:
// the full one, each package changed alone, and 400 random subsets.
export const LEG_PEAK_CAP_GB = 15;

// The most a shard's whole leg can hold at once: its WHOLE_LEG_CONCURRENCY
// largest suites side by side. `names` are whole packages; a slice runs alone
// after the leg and is not counted.
export function legPeakGb(names, { peaks = SUITE_PEAK_GB, concurrency = WHOLE_LEG_CONCURRENCY } = {}) {
  return names
    .map((n) => (Object.hasOwn(peaks, n) ? peaks[n] : DEFAULT_SUITE_PEAK_GB))
    .sort((a, b) => b - a)
    .slice(0, concurrency)
    .reduce((sum, gb) => sum + gb, 0);
}

// Brings a finished split within the memory cap by moving or swapping whole
// packages, and changes nothing in a split that is already within it.
//
// It works on the shards that carry no slice: a whole package beside a slice
// delays that slice, which is what sets the Test Core wall (#36646). A step is
// taken only when it lowers the total excess over the cap and keeps every
// bound the placement holds: no shard's packed total passes `densest`, no whole
// leg passes `legCap`, no two members of `apart` share a shard, and no shard's
// whole leg grows past the heaviest shard's modelled wall (`slowest`, given in
// whole-package seconds). A split that already breaks one of these is held to
// where it stands, never pushed further.
//
// Deterministic (shards and packages in order, the largest gain first, then the
// lighter pair, then the first found), and it terminates: every step lowers the
// total excess. A split it cannot bring within the cap comes back as close as
// the steps get; overCapLegs() names what is left.
export function refineToMemory(
  bins,
  items,
  { cap = LEG_PEAK_CAP_GB, peaks = SUITE_PEAK_GB, densest = Infinity, slowest = Infinity, legCap = Infinity, apart = [] } = {}
) {
  const EPSILON = 1e-6;
  const byName = new Map(items.map((i) => [i.name, i]));
  const out = bins.map((b) => ({ total: b.total, names: [...b.names] }));
  const open = out.filter((b) => b.names.every((n) => !byName.get(n).slice));
  const read = (names) => ({
    names,
    seconds: names.reduce((sum, n) => sum + byName.get(n).weight, 0),
    excess: Math.max(0, legPeakGb(names, { peaks }) - cap),
    together: names.filter((n) => apart.includes(n)).length,
  });
  const legs = open.map((b) => read(b.names));
  const secondsCap = Math.max(Math.min(densest, slowest, legCap), ...legs.map((l) => l.seconds));
  const allowed = (leg) => leg.seconds <= secondsCap + EPSILON && leg.together < 2;
  for (;;) {
    let best = null;
    legs.forEach((from, h) => {
      if (from.excess <= EPSILON) return;
      legs.forEach((to, t) => {
        if (t === h) return;
        for (const give of from.names) {
          for (const take of [null, ...to.names]) {
            const a = read([...from.names.filter((n) => n !== give), ...(take === null ? [] : [take])]);
            const b = read([...to.names.filter((n) => n !== take), give]);
            const gain = from.excess + to.excess - a.excess - b.excess;
            if (gain <= EPSILON || !allowed(a) || !allowed(b)) continue;
            const heavier = Math.max(a.seconds, b.seconds);
            const ties = best !== null && Math.abs(gain - best.gain) <= EPSILON;
            if (best === null || (ties ? heavier < best.heavier - EPSILON : gain > best.gain)) {
              best = { gain, heavier, h, t, a, b };
            }
          }
        }
      });
    });
    if (best === null) break;
    legs[best.h] = best.a;
    legs[best.t] = best.b;
  }
  open.forEach((bin, i) => {
    if (legs[i].names === bin.names) return;
    bin.names = legs[i].names;
    bin.total = legs[i].seconds;
  });
  return out;
}

// The whole legs of a split that pass the cap, one line each. `isSlice` tells a
// slice item from a whole package by name.
export function overCapLegs(bins, isSlice, { cap = LEG_PEAK_CAP_GB, peaks = SUITE_PEAK_GB } = {}) {
  return bins.flatMap((b, i) => {
    const whole = b.names.filter((n) => !isSlice(n));
    const gb = legPeakGb(whole, { peaks });
    if (gb <= cap + 1e-6) return [];
    return [`shard ${i + 1}/${bins.length} may hold ${gb.toFixed(1)} GB at once, past the ${cap} GB cap (${whole.join(', ')})`];
  });
}
