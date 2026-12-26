// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Regression cover for the ledger's numbers/prose split (#5107).
 *
 * The split exists because the ledger's NUMBERS merged clean and wrong seven
 * times in one day while its PROSE merged fine. The gate computes the numbers now,
 * and no file commits one. That leaves one way to be quietly wrong: the per-class
 * subtotals are arithmetic over a hand-written `Class` cell, so a tolerant parser
 * would print a wrong number and stay green.
 *
 * So the parser's REFUSALS are the load-bearing cases here, not its acceptances.
 * Each one is a shape that would otherwise be published as a confident subtotal.
 *
 * One case runs the gate itself on the tree, so its row rules hold here too.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import url from 'node:url';
import { describe, expect, it } from 'vitest';

import { RETIRED_STRICTNESS_COUNTS } from './lib/retired-count-files';
import { analyzeTree } from './lib/strictness-ledger';
import {
  BUCKETS,
  LEDGER_PATH,
  VERDICTS,
  bucketize,
  formatGlobalCounts,
  loadLedger,
  parseClassCell,
} from './lib/strictness-ledger-doc';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const SPEC = path.resolve(HERE, '..');
const REPO = path.resolve(SPEC, '../..');
const SRC = path.join(SPEC, 'src');
const TSX = createRequire(import.meta.url).resolve('tsx/cli');

/**
 * The tree's ledger, loaded ONCE for the file. `loadLedger` parses every
 * `*.zod.ts` under `src/` into an AST, which is most of the cost of this file,
 * and it is a pure read: the same checkout yields the same `LoadedLedger`, and
 * no case below writes to the one it is handed. So the eleven cases that read
 * it share one load instead of re-parsing the tree each time. The independent
 * AST walk in "measures the same tree the AST counter does" stays its own walk,
 * and the case that runs the gate reads the tree in a child process.
 */
let ledgerOnce: ReturnType<typeof loadLedger> | undefined;
const treeLedger = (): ReturnType<typeof loadLedger> => (ledgerOnce ??= loadLedger(REPO, SRC));

describe('Class cell grammar', () => {
  it('reads a bare verdict through the markdown the ledger writes it in', () => {
    // Every one of these spellings exists in the file today.
    expect(parseClassCell('wire')).toMatchObject({ verdict: 'wire', provisional: false, breakdown: null });
    expect(parseClassCell('**no door**')).toMatchObject({ verdict: 'no door', provisional: false });
    expect(parseClassCell('wire (p)')).toMatchObject({ verdict: 'wire', provisional: true });
    expect(parseClassCell('**split** · 5 no door')).toMatchObject({
      verdict: 'split',
      breakdown: [{ n: 5, verdict: 'no door' }],
    });
  });

  it('refuses a verdict outside the vocabulary rather than bucketing it as "other"', () => {
    // `no door` and `no gate` imply OPPOSITE follow-ups — retiring a `no gate`
    // shape deletes something authors use. A parser that shrugged at an unknown
    // word would silently drop a row out of every subtotal.
    expect(parseClassCell('probably fine')).toBeNull();
    expect(parseClassCell('')).toBeNull();
    expect(parseClassCell('mixed · six authorable')).toBeNull();
  });

  it('maps `verify` to authorable, because that is what the ledger has always counted', () => {
    // A readiness flag, not a class — counted in the published `view` 6 +
    // `app` 1 = 7 from the start. #5249 moved its one instance to `covered` and
    // deliberately left this mapping alone: the word still means "held pending a
    // check" and the next site that needs holding must count the same way.
    const parsed = parseClassCell('verify');
    expect(parsed).not.toBeNull();
    expect(bucketize(parsed!, 1)).toEqual({ buckets: { ...zero(), authorable: 1 } });
  });
});

describe('`covered` — the ninth verdict (#5249)', () => {
  it('parses, and lands in a bucket of its own', () => {
    const parsed = parseClassCell('covered');
    expect(parsed).toMatchObject({ verdict: 'covered', provisional: false, breakdown: null });
    expect(bucketize(parsed!, 1)).toEqual({ buckets: { ...zero(), covered: 1 } });
  });

  it('does NOT merge into `no door`, which is the whole reason it exists', () => {
    // Both are carrier-absent + parse-absent, so an arithmetic merge would look
    // harmless. It is not: the subtotal is a worklist readout and the two rows
    // prescribe OPPOSITE work — `no door` sends the next agent to ADR-0049
    // retirement, `covered` sends them nowhere because every consumer already
    // gates the keys. Retiring `ui/app.zod.ts`'s `BaseNavItemSchema` on a
    // `no door` reading would delete nine live nav branches' shared keys.
    const covered = bucketize(parseClassCell('covered')!, 3);
    const noDoor = bucketize(parseClassCell('no door')!, 3);
    expect(covered).not.toEqual(noDoor);
    expect('buckets' in covered && covered.buckets['no door']).toBe(0);
    expect('buckets' in noDoor && noDoor.buckets.covered).toBe(0);
  });

  it('is a single class, so a split may be declared in terms of it', () => {
    // The ledger's `ui/i18n.zod.ts` row is `split · 5 no door`; a file that ever
    // mixes a covered fragment with live sites must be able to say so, and
    // `bucketize` rejects breakdown parts that name no single class.
    const parsed = parseClassCell('split · 2 covered, 1 authorable')!;
    expect(bucketize(parsed, 3)).toEqual({ buckets: { ...zero(), covered: 2, authorable: 1 } });
  });

  it('has exactly one instance in the tree, and it is `ui/app.zod.ts`', () => {
    // The re-review #5249's ruling required, pinned rather than narrated: the
    // verdict was created for one measured site, and a second row appearing
    // without a measurement is the drift this asserts against. `covered`
    // requires the keys to reach consumers by `...X.shape` SPREAD — `.extend()`
    // INHERITS posture, which makes the base a real door (`FormFieldBaseSchema`,
    // `BaseQuerySchema`) rather than an inert fragment.
    const { parsed, model } = treeLedger();
    const rows = parsed.strip.filter((r) => parseClassCell(r.classCell)?.verdict === 'covered');
    expect(rows.map((r) => `${r.dir}/${r.file}`)).toEqual(['ui/app.zod.ts']);
    expect(model.global.buckets.covered).toBe(1);
  });
});

describe('bucketize refuses to guess', () => {
  it('rejects a resolved mixed/split row that states no split', () => {
    const parsed = parseClassCell('mixed')!;
    const res = bucketize(parsed, 6);
    expect('error' in res).toBe(true);
    expect('error' in res && res.error).toMatch(/state the split/);
  });

  it('accepts the same row once it carries `(p)`, and calls it unresolved', () => {
    // This is the honest answer, and it is what `data/`'s "needs a per-schema
    // verdict" bucket is made of. Not the same as zero authorable.
    const parsed = parseClassCell('mixed (p)')!;
    expect(bucketize(parsed, 12)).toEqual({ buckets: { ...zero(), unresolved: 12 } });
  });

  it('rejects a declared split that does not add up to the row', () => {
    // The failure this prevents is arithmetic that looks deliberate: a batch
    // closes two sites, updates the prose, and leaves the split naming a total
    // that no longer exists.
    const parsed = parseClassCell('mixed · 6 authorable')!;
    const res = bucketize(parsed, 8);
    expect('error' in res).toBe(true);
    expect('error' in res && res.error).toMatch(/sums to 6 but the file has 8/);
  });

  it('rejects a split whose parts are themselves not single classes', () => {
    const parsed = parseClassCell('mixed · 3 mixed, 3 authorable')!;
    expect('error' in bucketize(parsed, 6)).toBe(true);
  });
});

describe('the ledger and the counted tree agree', () => {
  const loaded = treeLedger;

  // Here because a merge waits for this suite, and not for the job that runs the gate:
  // a schema file with no row, or a row whose file is gone, must not land.
  it('the gate passes on the tree', { timeout: 300_000 }, () => {
    const r = spawnSync(process.execPath, [TSX, 'scripts/check-strictness-ledger.mts'], {
      cwd: SPEC,
      encoding: 'utf8',
      timeout: 240_000,
    });
    if (r.error) throw r.error;
    expect(r.status, `${r.stdout}${r.stderr}`).toBe(0);
  });

  it('has no unresolved Class cells — every row buckets', () => {
    const { problems, model } = loaded();
    expect(problems).toEqual([]);
    expect(model.global.buckets.unclassified).toBe(0);
  });

  it('buckets partition the strip sites exactly, per directory and globally', () => {
    // Internal consistency rather than golden numbers: the totals move with every
    // batch, but a bucket split that does not partition its own total is a defect
    // in any tree. This is the property the hand-written subtotals could not have
    // — they were sums nobody re-derived.
    const { model } = loaded();
    for (const t of model.triaged) {
      const sum = BUCKETS.reduce((a, b) => a + t.buckets[b], 0);
      expect(sum, `${t.dir}/ buckets must sum to its strip count`).toBe(t.strip);
      expect(t.strip).toBe(t.openFiles.reduce((a, f) => a + f.strip, 0));
    }
    expect(BUCKETS.reduce((a, b) => a + model.global.buckets[b], 0)).toBe(model.global.strip);
  });

  it('measures the same tree the AST counter does', () => {
    const { model } = loaded();
    for (const t of model.triaged) {
      const sites = analyzeTree(path.join(SRC, t.dir));
      expect(t.sites, `${t.dir}/ site total`).toBe(sites.length);
      expect(t.strip, `${t.dir}/ strip total`).toBe(sites.filter((s) => s.posture === 'strip').length);
    }
  });

  // A branch cut before the counts were deleted meets the deletion as a
  // modify/delete, and keeping a file would publish numbers nothing computes.
  it('the retired count files are gone', () => {
    for (const p of RETIRED_STRICTNESS_COUNTS) expect(fs.existsSync(path.join(REPO, p)), p).toBe(false);
  });

  it('the printed totals are the sums of the per-directory counts', () => {
    const { model } = loaded();
    const g = model.global;
    const strict = model.triaged.reduce((a, t) => a + t.posture.strict, 0);
    const untriaged = model.other.reduce((a, o) => a + o.sites, 0);
    const [first, , third] = formatGlobalCounts(model);
    expect(first).toContain(`${g.sites} object site(s): strict ${strict} ·`);
    expect(third).toBe(`untriaged: ${untriaged} object site(s) across ${model.other.length} director(ies)`);
  });
});

describe('the ledger documents the grammar the parser enforces', () => {
  it('names every verdict the parser accepts, and no others', () => {
    // Two copies of a vocabulary drift, and the direction they drift in is the
    // one where an author writes what the doc says and the gate rejects it.
    //
    // The alternation is built FROM `VERDICTS` rather than transcribed. It used
    // to be a third hand-written copy of the list, which meant adding a verdict
    // (#5249's `covered`) failed here for the one reason this test is not about:
    // a word missing from the regex is reported as a word missing from the doc.
    const md = fs.readFileSync(path.join(REPO, LEDGER_PATH), 'utf-8');
    const block = md.split('## Classification rule')[0];
    const alternation = VERDICTS.map((v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
    const documented = new Set([...block.matchAll(new RegExp(`\`(${alternation})\``, 'g'))].map((m) => m[1]));
    expect([...documented].sort()).toEqual([...VERDICTS].sort());
  });

  it('tells the reader which command prints the counts, and links to no deleted file', () => {
    const md = fs.readFileSync(path.join(REPO, LEDGER_PATH), 'utf-8');
    expect(md).toContain('check:strictness-ledger --list');
    for (const p of RETIRED_STRICTNESS_COUNTS) expect(md.includes(path.basename(p)), `links into the deleted ${p}`).toBe(false);
  });
});

function zero(): Record<string, number> {
  return {
    authorable: 0,
    unresolved: 0,
    'wire/open': 0,
    'no door': 0,
    'no gate': 0,
    covered: 0,
    unclassified: 0,
  };
}
