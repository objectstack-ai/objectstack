// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Regression cover for the #4001 strictness-ledger gate's coverage walk.
 *
 * The gate protects the ledger from going stale. Nothing protected the gate,
 * and it shipped with a one-level-deep directory listing that hid
 * `data/driver/` — nine authorable sites — while reporting "no undeclared
 * schema files". The failure was invisible for the same reason the silent key
 * strip this whole campaign is about is invisible: a success signal covering an
 * omission.
 *
 * So these tests assert the gate can see the thing it once could not, rather
 * than only that it passes today. A green check that has never been shown to go
 * red proves nothing.
 *
 * MEASURED, and the reason this file is not redundant with the gate: with the
 * `data/driver/` rows now present in the ledger, reverting the walk to
 * non-recursive leaves `check:strictness-ledger` **passing** — a one-level walk
 * finds nothing missing once nothing nested is missing. The gate cannot detect
 * its own regression. These tests can, and did (`descends into subdirectories`
 * is the one that fails). Deleting them silently restores the blind spot.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import url from 'node:url';
import { describe, expect, it } from 'vitest';

import {
  analyzeSites,
  analyzeTree,
  countSites,
  countStripSites,
  listSchemaFiles,
} from './lib/strictness-ledger';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const SPEC = path.resolve(HERE, '..');
const SRC = path.join(SPEC, 'src');
const LEDGER = path.resolve(SPEC, '../../docs/audits/2026-07-unknown-key-strictness-ledger.md');

/** Absolute path of a source file, relative to `packages/spec/src`. */
const at = (rel: string) => path.join(SRC, rel);

/** The directories the ledger triages file-by-file. */
const TRIAGED = ['ui', 'data', 'automation', 'security', 'studio'] as const;

describe('strictness-ledger coverage walk', () => {
  it('descends into subdirectories', () => {
    const files = listSchemaFiles(path.join(SRC, 'data'));

    // The exact surface the non-recursive walk hid. If this ever fails because
    // the files moved, re-point it at whatever nested schema exists — do not
    // delete it, or the blind spot comes back unobserved.
    expect(files).toContain('driver/postgres.zod.ts');
    expect(files).toContain('driver/mongo.zod.ts');
    expect(files).toContain('driver/memory.zod.ts');
  });

  it('returns paths relative to the directory, as the ledger declares them', () => {
    for (const file of listSchemaFiles(path.join(SRC, 'data'))) {
      expect(file.startsWith('/')).toBe(false);
      expect(file).not.toContain('\\');
    }
  });

  it.each(TRIAGED)('declares every sited schema file under %s/', (dir) => {
    const ledger = fs.readFileSync(LEDGER, 'utf-8');
    const dirPath = path.join(SRC, dir);

    const undeclared = listSchemaFiles(dirPath)
      .filter((f) => countSites(path.join(dirPath, f)) > 0)
      // Backticked exactly as the triage tables write it.
      .filter((f) => !ledger.includes(`\`${f}\``));

    // A second, independent statement of the gate's coverage rule — deliberately
    // not sharing the gate's table parser, so a bug in that parser cannot make
    // both agree on a wrong answer.
    expect(undeclared).toEqual([]);
  });
});

/**
 * The site counter's own regression cover.
 *
 * Written after the #4001 re-measurement found the previous, textual counter
 * wrong in both directions at once — counting `z.object({…})` that appeared in
 * JSDoc prose, and missing both the prettier-wrapped `z\n  .object({` form and
 * `z.looseObject(`. On `ui/` the two errors happened to cancel, so the section
 * header was correct over two wrong rows.
 *
 * Every case below names a REAL site that the old counter got wrong, so the test
 * is a red-on-known-input check rather than a restatement of current output.
 */
describe('site counting reads the AST, not the source text', () => {
  it('does not count a z.object( that appears inside a comment', () => {
    // Both "sites" the old regex found here are inside one JSDoc example.
    expect(countSites(at('kernel/metadata-protection.zod.ts'))).toBe(0);
    expect(countSites(at('shared/suggestions.zod.ts'))).toBe(0);
    // And the case that mattered, because this file IS triaged: 9 → 8.
    // (8 → 9 at #9566, which ADDED the `onSuccess` strictObject site — the
    // count is incidental; what this case pins is that JSDoc examples are
    // not counted.)
    // (9 → 12 at #31840, which ADDED the `preflight`, `preflight.read` and
    // `preflight.seed` strictObject sites.)
    // (12 → 13 at #34391, which ADDED the `table` column row's strictObject
    // site, `ActionAnswerTableColumnSchema`.)
    // (13 → 14 at #46181, which ADDED `ActionAnswerRecordLinkSchema`.)
    expect(countSites(at('ui/action.zod.ts'))).toBe(14);
  });

  it('counts a call the source wraps across lines (`z\\n  .object({`)', () => {
    // ChartAggregateSchema is written wrapped; the old `z\.object\(` missed it.
    // 7 → 8 at #5022, which ADDED `ChartDrillDownSchema` (a strictObject site).
    // The count is incidental to what this case actually pins — that a wrapped
    // call is seen at all — so the assertion that carries the meaning is the
    // one below it, not this number.
    const chart = analyzeSites(at('ui/chart.zod.ts'));
    expect(chart).toHaveLength(8);
    expect(chart.map((s) => s.name)).toContain('ChartAggregateSchema');

    // The one that was hidden ENTIRELY: a wrapped call was this file's only
    // site, so it counted zero — and a zero-site file is skipped by the coverage
    // walk, which is how an authorable schema stayed out of the ledger while the
    // gate reported "no undeclared schema files".
    const trigger = analyzeSites(at('automation/time-relative-trigger.zod.ts'));
    expect(trigger).toHaveLength(1);
    expect(trigger[0].name).toBe('TimeRelativeTriggerSchema');
  });

  it('knows every object idiom, including z.looseObject(', () => {
    // 2 → 3 at #7127, which MOVED `AddressSchema` (a plain z.object site) in
    // from `field.zod.ts`. As with the chart count above, the number is
    // incidental — the assertion that carries the meaning is the idiom read.
    // 3 → 4 at #22593, which ADDED `FileRefusedValueSchema` (a strictObject
    // site) — the count is still incidental. 4 → 5 at #29579, which ADDED
    // `ReferenceNameOnlyValueSchema` (a strictObject site).
    const fv = analyzeSites(at('data/field-value.zod.ts'));
    expect(fv).toHaveLength(5);
    expect(fv.find((s) => s.name === 'FileValueSchema')?.idiom).toBe('z.looseObject');
  });
});

/**
 * Posture reading — the property that makes a remaining-work map possible at
 * all. The gate could previously only ask "does this FILE contain any
 * `.strict()`", which is why the campaign was still planning off counts of
 * `strictObject(` occurrences: that idiom misses every schema closed with the
 * OLDER `z.object(…).strict()` spelling, and reads `automation/` as 0 strict
 * when it has 8.
 *
 * Each case pairs a real reading with a MUTATED copy of the same file, so the
 * reading is shown to flip. A posture check that has only ever been seen green
 * is the exact instrument this campaign keeps getting burned by.
 */
describe('posture reading, with a red control for each', () => {
  /**
   * Analyze source the tree does not have to contain, from a temp file the test
   * owns for the duration of the case.
   *
   * `rel` is what the reading reports as the site's `file`; the temp file itself
   * is written flat under one mkdtemp dir, so a nested `rel` needs no mkdir.
   */
  const analyzeSource = (source: string, rel: string) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'strictness-'));
    const tmp = path.join(dir, path.basename(rel));
    fs.writeFileSync(tmp, source);
    try {
      return analyzeSites(tmp, rel);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };

  /** Analyze a mutated copy of a real source file. */
  const mutate = (rel: string, from: string, to: string) => {
    const src = fs.readFileSync(path.join(SRC, rel), 'utf-8');
    expect(src, `mutation anchor missing in ${rel}`).toContain(from);
    return analyzeSource(src.replace(from, to), rel);
  };

  /** Every site under the triaged directories, `file` relative to `src/`. */
  const triagedSites = () =>
    TRIAGED.flatMap((dir) =>
      analyzeTree(path.join(SRC, dir)).map((s) => ({ ...s, file: `${dir}/${s.file}` })),
    );

  it('reads the strictObject( helper as strict — and as strip once un-converted', () => {
    const rel = 'ui/action.zod.ts';
    const live = analyzeSites(at(rel)).find((s) => s.name === 'ActionAiSchema');
    expect(live?.posture).toBe('strict');
    expect(live?.idiom).toBe('strictObject');

    const red = mutate(rel, 'export const ActionAiSchema = strictObject({',
      'export const ActionAiSchema = z.object({').find((s) => s.name === 'ActionAiSchema');
    expect(red?.posture).toBe('strip');
  });

  it('reads the OLDER z.object(…).strict() spelling as strict too', () => {
    // The reading the `strictObject(`-only count could not make, carried by an
    // OWNED fixture (#6940).
    //
    // ## Why this is synthetic and not a real site
    //
    // It used to be a real one, and it moved three times in three PRs:
    // `security/permission.zod.ts`'s four sites (#5593 migrated all four), then
    // `TenancyConfigSchema` (#6619 folded its hand-written map into the shared
    // template), then `ObjectCapabilities` (#6805 folded that one too), then
    // `PerOperationRequiredPermissionsSchema`. Every author obeyed the "move
    // this fixture rather than deleting the assertion" instruction — the
    // instruction was the problem, not its readers. The #4001 campaign's whole
    // direction is to convert every remaining `z.object(shape, { error }).strict()`
    // carrier to `strictObject`, so each wave evicts whatever site is standing
    // here, and the TERMINAL state — zero carriers in the tree — leaves that
    // instruction with nowhere to point.
    //
    // The reading under test is a property of the READER
    // (`lib/strictness-ledger.ts`), not of any file in this tree, and
    // `packages/spec` is not the only tree that reader reads. So the load-bearing
    // material is written by the test, is outside the campaign's conversion
    // surface, and survives the terminal state unchanged. The live tree is still
    // read below — as a control, not as the carrier.
    const owned = analyzeSource(
      [
        "import { z } from 'zod';",
        '',
        '/** The campaign-era spelling: shape, error map, then the closing call. */',
        'export const OwnedClosedSchema = z.object(',
        '  { a: z.string() },',
        "  { error: () => 'unknown key' },",
        ').strict();',
        '',
        '/** The same spelling as prettier wraps it once the chain gets long. */',
        'export const OwnedWrappedClosedSchema = z',
        '  .object({ b: z.string() })',
        '  .strict();',
        '',
        '/** Control: same idiom, left open — a reader that calls every site strict fails here. */',
        'export const OwnedOpenSchema = z.object({ c: z.string() });',
        '',
        '/** Control: the helper the campaign converts TO — the idioms must stay distinct. */',
        'export const OwnedHelperSchema = strictObject({ d: z.string() });',
      ].join('\n'),
      'owned-older-spelling.zod.ts',
    );

    // Pinned as whole maps rather than per-site lookups, so an extra or missing
    // site is a failure too — the counting defects in this campaign have all
    // been omissions that a `find()` would have walked past.
    expect(Object.fromEntries(owned.map((s) => [s.name, s.posture]))).toEqual({
      OwnedClosedSchema: 'strict',
      OwnedWrappedClosedSchema: 'strict',
      OwnedOpenSchema: 'strip',
      OwnedHelperSchema: 'strict',
    });
    expect(Object.fromEntries(owned.map((s) => [s.name, s.idiom]))).toEqual({
      OwnedClosedSchema: 'z.object',
      OwnedWrappedClosedSchema: 'z.object',
      OwnedOpenSchema: 'z.object',
      OwnedHelperSchema: 'strictObject',
    });

    // ## The live control, stated so the campaign cannot evict it
    //
    // What the borrowed site really bought was evidence that this spelling is
    // not a museum piece the reader keeps supporting for nobody. That is a
    // statement about the POPULATION, so it is read as one — no site is named,
    // and an empty population is a legitimate reading (it is the campaign's
    // declared goal), which is why there is no `toBeGreaterThan(0)` here.
    const live = triagedSites();
    const carriers = live.filter((s) => s.idiom === 'z.object' && s.posture === 'strict');

    // Corroboration that does NOT share the AST reader — the same tactic as the
    // coverage-walk case above, for the same reason: a bug in the reader must
    // not be able to confirm itself. Coarse by construction (file-level text,
    // not the site's own chain), so it cannot prove the reading is right; it can
    // only catch the reader claiming a file closes keys that never says so.
    for (const site of carriers) {
      const text = fs.readFileSync(path.join(SRC, site.file), 'utf-8');
      expect(text, `${site.file} is read as closing ${site.name}, but never spells it`).toContain(
        '.strict()',
      );
    }

    // And the anti-collapse control, on real material and with nothing named: a
    // reader that stopped distinguishing idioms — or postures — would satisfy
    // every assertion above about the owned fixture only by accident, and fails
    // here outright. True in the terminal state too, where the surviving idioms
    // are `strictObject` and friends rather than `z.object`.
    expect(new Set(live.map((s) => s.idiom)).size).toBeGreaterThan(1);
    expect(new Set(live.map((s) => s.posture)).size).toBeGreaterThan(1);
  });

  it('reads a default site as strip — and as strict once closed', () => {
    const rel = 'automation/execution.zod.ts';
    const live = analyzeSites(at(rel)).find((s) => s.name === 'ExecutionStepLogSchema');
    expect(live?.posture).toBe('strip');

    const red = mutate(rel, 'export const ExecutionStepLogSchema = lazySchema(() => z.object({',
      'export const ExecutionStepLogSchema = lazySchema(() => z.object({}).strict().extend({')
      .find((s) => s.name === 'ExecutionStepLogSchema');
    expect(red?.posture).toBe('strict');
  });

  it('reads .passthrough() as passthrough, not as closed', () => {
    // The deliberate renderer escape hatch. If this ever read as `strict` the
    // remaining-work map would under-report, which is the failure direction that
    // retires a reader's suspicion.
    const dash = analyzeSites(at('ui/dashboard.zod.ts'));
    expect(dash.filter((s) => s.posture === 'passthrough')).toHaveLength(1);
  });

  /**
   * #5072. `postureOf` short-circuited on the campaign's OWN helper: it returned
   * `strict` for `strictObject(` before looking at the chain, so
   * `strictObject(…).passthrough()` — open at runtime, deliberately — was drawn on
   * the map as closed. Only `z.object(` ever walked the chain.
   *
   * The two real sites are the anchors here, because the point is not "the parser
   * handles a chain" but "the map stopped lying about these two". Each is paired
   * with the plain-helper control in the same file, so the two readings must
   * differ — a test that only asserted `passthrough` would still pass if the
   * reader started calling everything passthrough.
   */
  it('does not stop at the strictObject( idiom — .passthrough() on it wins (#5072); both real sites closed at #15469', () => {
    const view = analyzeSites(at('ui/view.zod.ts'));

    // The two sites #5072 was written for are CLOSED as of #15469 (maintainer
    // ruling A: both `.passthrough()` calls removed, the gantt window's ten
    // renderer-read keys declared, the tree window's read set measured empty).
    // Still pinned BY NAME: a reopen has to come through here and say so.
    for (const name of ['GanttConfigSchema', 'TreeConfigSchema']) {
      const site = view.find((s) => s.name === name);
      expect(site, `${name} is not a site any more — re-point this test, do not delete it`).toBeDefined();
      expect(site?.idiom).toBe('strictObject');
      expect(site?.posture, `${name} must read as strict — closed at #15469`).toBe('strict');
    }

    // The #5072 reading itself, on a MUTATED copy of the live file: chain
    // `.passthrough()` back onto the gantt site and its reading flips. Without
    // this red control the `strict` assertions above are satisfied by a reader
    // that has gone back to short-circuiting on the idiom — the exact defect.
    const red = mutate(
      'ui/view.zod.ts',
      'configs give, and a renderer knob is declared HERE before it is read.\n}));',
      'configs give, and a renderer knob is declared HERE before it is read.\n}).passthrough());',
    ).find((s) => s.name === 'GanttConfigSchema');
    expect(red?.idiom).toBe('strictObject');
    expect(red?.posture, 'the walk past the idiom must still run').toBe('passthrough');

    // The control, in the same file and the same idiom: a bare `strictObject(`
    // with nothing chained on is strict. Without this the assertion above
    // is satisfied by a reader that has simply stopped distinguishing.
    const plain = view.find((s) => s.name === 'GanttQuickFilterSchema');
    expect(plain?.idiom).toBe('strictObject');
    expect(plain?.posture).toBe('strict');

    // The file's passthrough set is EMPTY as of #15469. Pinned as a SET rather
    // than a count so a future batch adding a deliberate `.passthrough()` has
    // to come through here and say so, instead of quietly widening a number.
    expect(view.filter((s) => s.posture === 'passthrough').map((s) => s.name)).toEqual([]);

    // And the claim the ledger rests on: no STRIP site moved. Both postures
    // involved are non-strip, so the remaining-strip map — the thing every batch
    // is planned against — is untouched by this fix.
    //
    // The number itself tracks real batches: 6 when #5072 was written, 5 since
    // #5073 closed `UserFiltersSchema`, 3 since #5074. It is the file's live
    // strip count, not a #5072 invariant — what #5072 pins is that ITS OWN
    // change moved no strip site, and that still reads correctly against
    // whatever the current count is.
    //
    // 5 → 3 at #5074, and the arithmetic is worth spelling out because it is
    // not "two more closed": FOUR closed (both `ViewItemSchema` arms, the
    // `ListView.sort` entry, `ViewFilterRuleSchema`) and TWO were ADDED — the
    // two arms of `ViewItemWireSchema`, which are strip BY DESIGN and are the
    // declared home the wire contract moved into. A strip site that exists on
    // purpose still counts here; this map measures posture, not intent, which
    // is exactly why the ledger row carries the intent in prose.
    //
    // 3 → 4 at #9933: `ViewColumnStateSchema` — the inner shape of the
    // runtime-only `columnState` personalization overlay key, strip BY DESIGN
    // (the console owns the internals of this per-user state, so a future
    // console-written inner key must not 422 against an older server). Wire,
    // not debt; the ledger row carries the intent, and the authoring doors
    // reject the carrier key by name (`view-metadata-schema.test.ts` §#9933).
    //
    // 4 → 2 at #26711: the two `ViewItemWireSchema` arms closed with the rest
    // of the `view` write door (the save stores the parsed body, so a strip
    // there lost a key silently). The two sites left are `ViewColumnStateSchema`
    // (above) and the form field's `base` shape, both unchanged by #26711.
    //
    // 2 → 1 at #36403: `columnState` retired from both wire doors (a
    // `retiredKey()` tombstone now), and `ViewColumnStateSchema` went with it.
    // The one site left is the form field's `base` shape.
    expect(countStripSites(at('ui/view.zod.ts'))).toBe(1);
  });

  it('lets a chained posture override the idiom in either direction (#5072)', () => {
    // Synthetic, because the repo has no `.strict()` on a loose object and no
    // `z.looseObject(` under a triaged directory — the early return for
    // `z.looseObject` was the same defect waiting for its first instance, so it
    // is covered before that instance exists rather than after.
    const sites = analyzeSource(
      [
        'export const A = strictObject({ a: 1 }).passthrough();',
        'export const B = strictObject({ b: 1 });',
        'export const C = z.looseObject({ c: 1 }).strict();',
        'export const D = z.looseObject({ d: 1 });',
        'export const E = z.strictObject({ e: 1 }).catchall(z.unknown());',
        // Last explicit call wins, not the first.
        'export const F = strictObject({ f: 1 }).passthrough().strict();',
      ].join('\n'),
      'synthetic.zod.ts',
    );
    expect(Object.fromEntries(sites.map((s) => [s.name, s.posture]))).toEqual({
      A: 'passthrough',
      B: 'strict',
      C: 'strict',
      D: 'passthrough',
      E: 'catchall',
      F: 'strict',
    });
  });
});
