// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Commit ab23c67ab — `os validate --strict` reaches the SAME exit status with `--json` as
 * without it, over the real CLI process.
 *
 * ## The defect this pins shut
 *
 * `commands/validate.ts` emitted the `--json` payload and `return`ed *above* the
 * only `flags.strict` reader, which lived inside the text-rendering block. So on
 * a config raising four non-blocking advisories:
 *
 *     os validate --strict          → exit 1   ("Strict mode: warnings treated as errors")
 *     os validate --json --strict   → exit 0   (same config, same flag)
 *
 * `--strict` was accepted, documented — `content/docs/deployment/cli.mdx` spells
 * `os validate --json --strict` twice in its CI/CD section, once as a GitHub
 * Actions step — and inert. A pipeline gating on the exit status of the exact
 * documented invocation read 0 and concluded the stack was clean.
 *
 * This is the second half of a pair. The first (commit be7262e72) made the four structural
 * advisories *reachable* in the payload, so a pipeline could at least gate on
 * `warnings.length` itself; it did not touch the exit code, and a pipeline
 * trusting the exit status still could not.
 *
 * ## Why the assertions are a PARITY matrix and not `expect(code).toBe(1)`
 *
 * A hardcoded `1` pins one cell and says nothing about the property the card is
 * about: that the two faces of one command agree. Both sides here are read from
 * their own production source — the real exit status of two real CLI runs of the
 * same config — and compared to each other. Nothing states an expected code.
 *
 * That comparison alone is satisfiable two dishonest ways, and both are closed:
 *
 *  - **vacuously**, by a config that exits 0 on both faces. The `warns` fixture
 *    carries a FLOOR — its text run must exit non-zero — so equality is only
 *    ever asserted over a run that genuinely had something to fail on. Without
 *    it this file stays green with the fix reverted.
 *  - **by breaking the other face** — making `--json --strict` and text agree at
 *    0. The `clean` fixture pins the zero end, so both faces are held to 1 on
 *    warnings and to 0 without them; neither can move to meet the other.
 *
 * And one further run, without `--strict`, separates "gates on `--strict`" from
 * "fails whenever `--json` sees a warning" — two fixes that pass the matrix
 * above identically, only one of which is the one asked for.
 *
 * ## The conversions-only cell (#11301)
 *
 * `--strict` gates on the TEXT face's warning list, and that list folds in the
 * ADR-0087 D2 load-time conversion notices. The payload carries those notices
 * separately, under `conversions`; its own `warnings` field is the five-way
 * spread WITHOUT them. So a config whose only advisories are conversion notices
 * exits 1 carrying `{ valid: true, warnings: [], conversions: [...] }` — the one
 * cell where the exit code is decided by a collection absent from the payload
 * field a reader reaches for first. Every fixture above raises zero conversions,
 * so a regression narrowing the gate back to `payload.warnings` would restore
 * the original divergence for exactly these configs with all of them green.
 *
 * The two fixtures below are a MINIMAL PAIR from one template, differing in a
 * single value on one flow node: `type: 'probe_old_callout'`, which a TEST-ONLY
 * live conversion rewrites at load, against `type: 'http'`, the canonical
 * spelling that converts nothing. (The pair used to differ in the header's
 * `description` against `subtitle`, then in a page component's `visibility`
 * against `visibleWhen`, then in `type: 'http_request'` against `http`; each of
 * those conversions retired from the load path at protocol 18 —
 * `page-header-subtitle-alias`, `page-component-visibility-to-visibleWhen` with
 * its key (#23543 F4), and `flow-node-http-callout-rename` with the reservation
 * of its old names (#23543 F5-http), the last real entry left live. So the
 * converting member is now a probe the child loads with `--import`,
 * `test/fixtures/live-conversion-probe.mjs`, which appends one live entry to
 * the table the producer reads and changes nothing else.) So the pin
 * discriminates on the CONVERSION and not on "a flow is present". The cells
 * below are the same as they were measured on the earlier pairs: the
 * converting member → text `--strict` 1, `--json --strict` 1, `--json` 0,
 * `warnings: []`, one notice; the canonical member → 0 on every face, no notices.
 *
 * Under the one-authoring-shape ruling (#20367) every accepted config is
 * `defineStack` output, and `defineStack` applies the conversion itself at
 * load — so the door's own pass converts nothing, and for one release this
 * cell was unreachable: both faces exited 0 with `conversions: []`. It is
 * reachable again (#20476) because the producer RECORDS the conversions it
 * applied on the stack it returns (`stackConversionsOf`) and the door folds
 * that record into the list `--strict` gates on and into `conversions`. The
 * cell below is back to the measurement above: the converting member → both
 * `--strict` faces 1, `--json` alone 0, `warnings: []`, the one notice.
 *
 * The live-notice assertion (the payload entry, and the producer's one
 * stderr line) is the anti-vacuity guard, and it is load-bearing rather than
 * decorative: were the probe not loaded, this fixture would raise nothing and,
 * without that assertion, the file would keep passing while pinning an empty
 * cell — precisely the failure this test exists to remove. It goes red instead.
 * (A real retired entry cannot stand in: its old spelling is refused by the
 * schema, so it raises a validation ERROR, not a notice.)
 *
 * ## Why a real child process
 *
 * `process.exitCode` set inside a vitest worker is not an exit status: the
 * number only exists once Node has exited and the kernel has masked it to
 * `& 0xFF`. `test/migrate-exit-code.e2e.test.ts` is the precedent and states
 * this in the same words — the audience `--json` exists for reads the SHELL, so
 * that is what gets asserted. Spawned through `bin/run-dev.js` + `node`, so the
 * suite does not depend on `packages/cli/dist` having been built.
 *
 * ## Why this file is not beside its siblings in `packages/cli/test/`
 *
 * That directory was held by another in-flight card while this one was written,
 * so it was read-only to this change. `src/` is still the home, for the reason
 * `utils/format.exit-code.test.ts` gives: `packages/cli/tsconfig.json` includes
 * `src` and excludes nothing, so `pnpm typecheck`'s first leg (`tsc --noEmit`)
 * compiles this file. `tsconfig.build.json` excludes `src/**\/*.test.ts`, so
 * nothing here ships.
 *
 * ⚠ The second half of that sentence — that no tsc program reads
 * `packages/cli/test/` — is FALSE on this tree, and is corrected here rather
 * than dropped because it is the half that would be copied. `typecheck` is
 * `tsc --noEmit && pnpm check:test-typecheck`, and the second half runs
 * `--project tsconfig.test.json`, whose `include` names `test/**\/*`: 181
 * files under that directory are in that program, measured with
 * `tsc --listFiles`. Neither home is a phantom; they differ only in which leg
 * of `typecheck` reads them.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * The fixture projects are `defineStack` configs (`os validate` refuses any
 * other default export — #20367 ruling B), so each OS-tmpdir project gets a
 * `node_modules/@objectstack/spec` link to the package this one depends on —
 * the `test/helpers/define-stack-fixture.ts` spelling, local here because this
 * file lives under `src/`, outside the test helpers' tsconfig root.
 */
const SPEC_PACKAGE_ROOT = dirname(createRequire(import.meta.url).resolve('@objectstack/spec/package.json'));
function linkSpec(dir: string): void {
  mkdirSync(join(dir, 'node_modules', '@objectstack'), { recursive: true });
  symlinkSync(SPEC_PACKAGE_ROOT, join(dir, 'node_modules', '@objectstack', 'spec'), 'dir');
}

const HERE = resolve(fileURLToPath(import.meta.url), '..');
const CLI = resolve(HERE, '../../bin/run-dev.js');

/**
 * The test-only live conversion the child loads with `--import` (its header
 * says why): flow node `type: 'probe_old_callout'` → `'http'`. Spelled here
 * rather than imported from `test/helpers/live-conversion-probe.ts` for the
 * reason {@link linkSpec} is: this file lives under `src/`.
 */
const PROBE_HOOK = pathToFileURL(resolve(HERE, '../../test/fixtures/live-conversion-probe.mjs')).href;
const PROBE_ID = 'cli-live-conversion-probe';
const PROBE_FROM = 'probe_old_callout';

/**
 * Raises all four structural advisories at once and nothing else: no
 * `manifest`, no objects, no apps. The card's own measurement used this shape,
 * and it still parses — `manifest.id` is schema-REQUIRED once a `manifest` is
 * present, so a config that merely omits the id fails the parse and exits long
 * before any advisory is computed.
 */
const WARNS_SOURCE = `
import { defineStack } from '@objectstack/spec';

export default defineStack({
  objects: [],
  apps: [],
}, { strict: false });
`;

/**
 * The zero-warning control — pins the other end of the matrix.
 *
 * The app opens its object from navigation and the object declares a list
 * view: without the entry the app-shell rules raise `app-navigation-empty` and
 * `object-unreachable-from-navigation`, and with the entry but no view they
 * raise `object-without-view`, each a warning `--strict` promotes. The fixtures
 * below copy this object and app, for the same reason.
 */
const CLEAN_SOURCE = `
import { defineStack } from '@objectstack/spec';

export default defineStack({
  manifest: { id: 'com.example.strictexit', name: 'strictexit', version: '1.0.0', type: 'app', namespace: 'strictexit' },
  objects: [{
    name: 'strictexit_ticket',
    label: 'Ticket',
    sharingModel: 'private',
    fields: { title: { type: 'text', label: 'Title' } },
    listViews: { all: { type: 'grid', columns: ['title'] } },
  }],
  apps: [{
    name: 'strictexit_app',
    label: 'Strict Exit App',
    navigation: [{ id: 'nav_ticket', type: 'object', label: 'Tickets', objectName: 'strictexit_ticket' }],
  }],
}, { strict: false });
`;

/**
 * The conversions-only minimal pair (#11301) — `CLEAN_SOURCE`'s shape plus one
 * flow whose callout node is authored under the node type named.
 *
 * Nothing else here raises an advisory: the lints run on the POST-conversion
 * `normalized`, so what they see is the canonical `http` either way, and both
 * members are pinned to `warnings: []` below rather than assumed to be. That is
 * why the callout node sets `config.timeoutMs`: an `http` node with no positive
 * timeout raises the `flow-http-timeout-missing` warning, which `--strict`
 * promotes like any other, so without it the canonical member exits 1 and the
 * converting member's `warnings` is no longer empty — the pair would stop
 * discriminating on the conversion. The probe rewrites only `type`, so the
 * `config` reaches the lint unchanged in both members.
 */
const calloutFlowSource = (calloutNodeType: typeof PROBE_FROM | 'http'): string => `
import { defineStack } from '@objectstack/spec';

export default defineStack({
  manifest: { id: 'com.example.strictexit', name: 'strictexit', version: '1.0.0', type: 'app', namespace: 'strictexit' },
  objects: [{
    name: 'strictexit_ticket',
    label: 'Ticket',
    sharingModel: 'private',
    fields: { title: { type: 'text', label: 'Title' } },
    listViews: { all: { type: 'grid', columns: ['title'] } },
  }],
  apps: [{
    name: 'strictexit_app',
    label: 'Strict Exit App',
    navigation: [{ id: 'nav_ticket', type: 'object', label: 'Tickets', objectName: 'strictexit_ticket' }],
  }],
  flows: [{
    name: 'strictexit_notify',
    label: 'Notify',
    type: 'autolaunched',
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      { id: 'call', type: '${calloutNodeType}', label: 'Call', config: { url: 'https://example.com/hook', timeoutMs: 10000 } },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'call' }, { id: 'e2', source: 'call', target: 'end' }],
  }],
}, { strict: false });
`;

/**
 * The severity minimal pair — `CLEAN_SOURCE`'s shape plus ONE registry finding,
 * graded `info` in one member and `warning` in the other:
 *
 *  - `info`: a permission set granting `allowRead` on the private object with no
 *    `readScope` (`security-private-no-readscope`, an `info` finding);
 *  - `warning`: a tool declaring the `experimental` `outputSchema` key (a
 *    `warning` finding).
 *
 * Both are registry findings that ride the payload's `warnings`, so the pair
 * discriminates on the SEVERITY and not on which list a finding sits in; each
 * member's payload is pinned to exactly one entry of its severity below.
 */
const severityPairSource = (finding: 'info' | 'warning'): string => `
import { defineStack } from '@objectstack/spec';

export default defineStack({
  manifest: { id: 'com.example.strictexit', name: 'strictexit', version: '1.0.0', type: 'app', namespace: 'strictexit' },
  objects: [{
    name: 'strictexit_ticket',
    label: 'Ticket',
    sharingModel: 'private',
    fields: { title: { type: 'text', label: 'Title' } },
    listViews: { all: { type: 'grid', columns: ['title'] } },
  }],
  apps: [{
    name: 'strictexit_app',
    label: 'Strict Exit App',
    navigation: [{ id: 'nav_ticket', type: 'object', label: 'Tickets', objectName: 'strictexit_ticket' }],
  }],
${finding === 'info'
    ? `  permissions: [{ name: 'strictexit_reader', label: 'Reader', objects: { strictexit_ticket: { allowRead: true } } }],`
    : `  flows: [{
    name: 'strictexit_flow',
    label: 'Lookup flow',
    type: 'autolaunched',
    nodes: [{ id: 'start', type: 'start', label: 'Start' }, { id: 'end', type: 'end', label: 'End' }],
    edges: [{ id: 'e1', source: 'start', target: 'end', type: 'default' }],
  }],
  tools: [{
    name: 'strictexit_lookup',
    label: 'Lookup',
    description: 'Look up a ticket',
    parameters: { type: 'object', properties: {} },
    outputSchema: { type: 'object' },
    binding: { type: 'flow', name: 'strictexit_flow' },
    effect: 'read',
  }],`}
}, { strict: false });
`;

interface Run {
  code: number;
  stdout: string;
  stderr: string;
}

function runCli(args: string[], cwd: string): Promise<Run> {
  return new Promise((resolvePromise) => {
    execFile(
      process.execPath,
      [CLI, ...args],
      {
        cwd,
        maxBuffer: 16 * 1024 * 1024,
        env: { ...process.env, NO_COLOR: '1', NODE_OPTIONS: [process.env.NODE_OPTIONS, `--import ${PROBE_HOOK}`].filter(Boolean).join(' ') },
      },
      (err, stdout, stderr) => {
        resolvePromise({
          code: err ? (typeof (err as { code?: unknown }).code === 'number' ? (err as unknown as { code: number }).code : 1) : 0,
          stdout: String(stdout),
          stderr: String(stderr),
        });
      },
    );
  });
}

let warnsDir: string;
let cleanDir: string;
let conversionsDir: string;
let conversionsCanonDir: string;
let infoOnlyDir: string;
let warningOnlyDir: string;

beforeAll(() => {
  warnsDir = mkdtempSync(join(tmpdir(), 'os-validate-strict-exit-warns-'));
  writeFileSync(join(warnsDir, 'objectstack.config.ts'), WARNS_SOURCE);
  linkSpec(warnsDir);
  cleanDir = mkdtempSync(join(tmpdir(), 'os-validate-strict-exit-clean-'));
  writeFileSync(join(cleanDir, 'objectstack.config.ts'), CLEAN_SOURCE);
  linkSpec(cleanDir);
  conversionsDir = mkdtempSync(join(tmpdir(), 'os-validate-strict-exit-conversions-'));
  writeFileSync(join(conversionsDir, 'objectstack.config.ts'), calloutFlowSource(PROBE_FROM));
  linkSpec(conversionsDir);
  conversionsCanonDir = mkdtempSync(join(tmpdir(), 'os-validate-strict-exit-conversions-canon-'));
  writeFileSync(join(conversionsCanonDir, 'objectstack.config.ts'), calloutFlowSource('http'));
  linkSpec(conversionsCanonDir);
  infoOnlyDir = mkdtempSync(join(tmpdir(), 'os-validate-strict-exit-info-only-'));
  writeFileSync(join(infoOnlyDir, 'objectstack.config.ts'), severityPairSource('info'));
  linkSpec(infoOnlyDir);
  warningOnlyDir = mkdtempSync(join(tmpdir(), 'os-validate-strict-exit-warning-only-'));
  writeFileSync(join(warningOnlyDir, 'objectstack.config.ts'), severityPairSource('warning'));
  linkSpec(warningOnlyDir);
});

afterAll(() => {
  rmSync(warnsDir, { recursive: true, force: true });
  rmSync(cleanDir, { recursive: true, force: true });
  rmSync(conversionsDir, { recursive: true, force: true });
  rmSync(conversionsCanonDir, { recursive: true, force: true });
  rmSync(infoOnlyDir, { recursive: true, force: true });
  rmSync(warningOnlyDir, { recursive: true, force: true });
});

describe('#11174 — --strict reaches the same exit status on both faces', () => {
  it('a config with advisories: --json --strict exits exactly as --strict does', async () => {
    const text = await runCli(['validate', '--strict'], warnsDir);
    const json = await runCli(['validate', '--json', '--strict'], warnsDir);

    // Anti-vacuity floor: equality below is only meaningful over a run that had
    // something to fail on. This is the reference face, so it is also the
    // statement that the text side has not moved to meet the JSON one.
    expect(
      text.code,
      `text --strict must fail on this config for the parity below to mean anything:\n${text.stdout}\n${text.stderr}`,
    ).not.toBe(0);

    expect(
      json.code,
      `--json --strict exited ${json.code} where --strict exited ${text.code}, same config.\n` +
        `json stdout:\n${json.stdout}\njson stderr:\n${json.stderr}`,
    ).toBe(text.code);
  }, 120_000);

  it('the failing --json run still emits exactly one parseable document, carrying the cause', async () => {
    // The exit code must not cost the payload. This file's sibling defect
    // (`isExitSignal` in `utils/format.ts`) was a `--json` failure path that
    // emitted TWO documents back to back, parseable as neither one document nor
    // as JSONL — so a non-zero `--json` run is pinned on the document too.
    const json = await runCli(['validate', '--json', '--strict'], warnsDir);

    const payload = JSON.parse(json.stdout) as { valid?: unknown; warnings?: unknown };

    // `valid: true` beside exit 1 is the text face's contract verbatim: it
    // prints "Validation passed" and THEN fails for strict. The config is
    // schema-valid; `--strict` is what turns its advisories into a failure.
    // Pinned because the pairing is new here and reads like a bug otherwise.
    expect(payload.valid).toBe(true);
    expect(Array.isArray(payload.warnings) && (payload.warnings as unknown[]).length).toBeGreaterThan(0);
  }, 120_000);

  it('control: a config with nothing to warn about exits 0 on BOTH faces under --strict', async () => {
    const text = await runCli(['validate', '--strict'], cleanDir);
    expect(text.code, `text --strict:\n${text.stdout}\n${text.stderr}`).toBe(0);

    const json = await runCli(['validate', '--json', '--strict'], cleanDir);
    expect(json.code, `json --strict:\n${json.stdout}\n${json.stderr}`).toBe(0);
  }, 120_000);

  it('conversions-only: a retiring conversion the PRODUCER applied fails --strict on BOTH faces', async () => {
    // [#20476] `defineStack` converts at load and records what it applied on
    // the stack it returns; the door folds that record into the list `--strict`
    // gates on and into `conversions`. So the #11301 cell holds for the one
    // authoring shape the door accepts: `{ valid: true, warnings: [],
    // conversions: [the notice] }` at exit 1.
    const text = await runCli(['validate', '--strict'], conversionsDir);
    const json = await runCli(['validate', '--json', '--strict'], conversionsDir);

    // Floor, then parity — the contract commit ab23c67ab set, which this file exists for.
    expect(text.code, `text --strict must fail on a retiring conversion:\n${text.stdout}\n${text.stderr}`).toBe(1);
    expect(json.code, `json --strict:\n${json.stdout}\n${json.stderr}`).toBe(text.code);
    expect(text.stdout).toContain('Strict mode: warnings treated as errors');

    const payload = JSON.parse(json.stdout) as {
      valid?: unknown;
      warnings?: unknown;
      conversions?: Array<Record<string, unknown>>;
    };
    // `valid: true` beside exit 1: the stack is schema-valid; `--strict` is what
    // promotes the conversion to a failure.
    expect(payload.valid).toBe(true);
    // The cell's defining property: the exit is decided by `conversions`, a
    // collection absent from `warnings`.
    expect(payload.warnings).toEqual([]);
    expect(
      (payload.conversions ?? []).map((n) => ({ conversionId: n.conversionId, path: n.path, from: n.from, to: n.to })),
      'the producer-applied conversion reaches the payload, once',
    ).toEqual([
      {
        conversionId: PROBE_ID,
        path: 'flows[0].nodes[1].type',
        from: PROBE_FROM,
        to: 'http',
      },
    ]);
    expect(typeof payload.conversions?.[0]?.retiresIn, 'the expiry rides the entry').toBe('number');

    // The text face names what failed it, in its `⚠` block.
    expect(text.stdout).toContain(`conversion '${PROBE_ID}'`);

    // Anti-vacuity AND the one-stderr-line property: the conversion is LIVE —
    // it fired, in the producer, once per run — and no door-side line repeats it
    // on stderr. Were the probe not loaded this goes red.
    for (const run of [text, json]) {
      expect(
        run.stderr.split(`conversion '${PROBE_ID}'`).length - 1,
        'defineStack reported the conversion at load, on exactly one stderr line',
      ).toBe(1);
    }
  }, 120_000);

  it('conversions-only, without --strict: the same config exits 0 and still lists the conversion', async () => {
    // Separates "gates on --strict" from "fails whenever a conversion is
    // listed": the notice is advisory until `--strict` promotes it.
    const json = await runCli(['validate', '--json'], conversionsDir);
    expect(json.code, `--json without --strict must stay 0:\n${json.stdout}\n${json.stderr}`).toBe(0);
    const payload = JSON.parse(json.stdout) as { conversions?: Array<{ conversionId?: unknown }> };
    expect((payload.conversions ?? []).map((n) => n.conversionId)).toEqual([PROBE_ID]);
  }, 120_000);

  it('control: the same flow under the CANONICAL node type converts nothing and exits 0 on both faces', async () => {
    // The discriminator. Byte-identical to the fixture above but for one key,
    // so a pin that passed here too would be pinning the presence of a flow.
    const text = await runCli(['validate', '--strict'], conversionsCanonDir);
    expect(text.code, `text --strict:\n${text.stdout}\n${text.stderr}`).toBe(0);

    const json = await runCli(['validate', '--json', '--strict'], conversionsCanonDir);
    expect(json.code, `json --strict:\n${json.stdout}\n${json.stderr}`).toBe(0);

    const payload = JSON.parse(json.stdout) as { warnings?: unknown; conversions?: unknown };
    expect(payload.warnings).toEqual([]);
    expect(payload.conversions).toEqual([]);
    // The discriminator's other half: the canonical type raises no notice anywhere.
    expect(json.stderr).not.toContain(`conversion '${PROBE_ID}'`);
  }, 120_000);

  it('control: without --strict, the same advisory-raising config still exits 0 under --json', async () => {
    // Separates "gates on --strict" from "fails whenever --json sees a warning".
    // Both satisfy the parity matrix above; only the first is the flag's meaning.
    const json = await runCli(['validate', '--json'], warnsDir);
    expect(json.code, `--json without --strict must stay 0:\n${json.stdout}\n${json.stderr}`).toBe(0);
  }, 120_000);
});

describe('--strict promotes warnings; an info finding stays advisory on both faces', () => {
  const STRICT_VERDICT = 'Strict mode: warnings treated as errors';
  type Payload = { valid?: unknown; warnings?: Array<{ severity?: unknown; rule?: unknown }> };

  it('an info-only stack exits 0 under --strict on both faces, still reports the finding, and claims no strict verdict', async () => {
    const text = await runCli(['validate', '--strict'], infoOnlyDir);
    const json = await runCli(['validate', '--json', '--strict'], infoOnlyDir);

    // Anti-vacuity: the member raises exactly one finding, and it is `info`.
    const payload = JSON.parse(json.stdout) as Payload;
    expect(
      (payload.warnings ?? []).map((w) => ({ severity: w.severity, rule: w.rule })),
      'the info member raises one info finding and nothing else',
    ).toEqual([{ severity: 'info', rule: 'security-private-no-readscope' }]);

    expect(text.code, `text --strict:\n${text.stdout}\n${text.stderr}`).toBe(0);
    expect(json.code, `json --strict:\n${json.stdout}\n${json.stderr}`).toBe(0);
    expect(payload.valid).toBe(true);

    // Printed, under the advisory glyph, and no verdict is claimed.
    expect(text.stdout).toMatch(/ℹ .*readScope/);
    expect(text.stdout, 'an info finding never wears the warning glyph').not.toMatch(/⚠ .*readScope/);
    expect(text.stdout, 'no strict verdict was made, so none may be claimed').not.toContain(STRICT_VERDICT);
  }, 120_000);

  it('a warning-only stack exits 1 under --strict on both faces, naming the verdict', async () => {
    const text = await runCli(['validate', '--strict'], warningOnlyDir);
    const json = await runCli(['validate', '--json', '--strict'], warningOnlyDir);

    // Anti-vacuity: the member raises exactly one finding, and it is a `warning`.
    const payload = JSON.parse(json.stdout) as Payload;
    const findings = payload.warnings ?? [];
    expect(findings.map((w) => w.severity), 'the warning member raises one warning and nothing else').toEqual(['warning']);

    expect(text.code, `text --strict:\n${text.stdout}\n${text.stderr}`).toBe(1);
    expect(json.code, `json --strict:\n${json.stdout}\n${json.stderr}`).toBe(1);
    expect(payload.valid).toBe(true);
    expect(text.stdout).toMatch(/⚠ .*outputSchema/);
    expect(text.stdout).toContain(STRICT_VERDICT);
  }, 120_000);

  it('without --strict, both members exit 0 on both faces', async () => {
    for (const dir of [infoOnlyDir, warningOnlyDir]) {
      const text = await runCli(['validate'], dir);
      expect(text.code, `text:\n${text.stdout}\n${text.stderr}`).toBe(0);
      const json = await runCli(['validate', '--json'], dir);
      expect(json.code, `json:\n${json.stdout}\n${json.stderr}`).toBe(0);
    }
  }, 240_000);
});
