// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The gallery exporter on a real run of the real crm card (`fixture.ts`): the
 * layout it writes, the pass rule it reads from the record, the gallery guard
 * (origin `generic`, tier `starter` or `delivery`), re-export replacing what was there, an app that stops passing
 * leaving the gallery, the transcript joined with (and proven against) the
 * recording, and `index.json` validated and stable.
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import ts from 'typescript';

import { exportGallery, scratchProjectDir, type ExportOptions } from '../../src/export/exporter.js';
import { listingManifest, SAMPLE_DATA_BINDING, SAMPLE_DATA_FILE, sampleDataOf, trialPackageSource, TrialPackageRefusal, withInstallModes, withSampleData } from '../../src/export/trial-package.js';
import { declaredInstallModes } from '../../src/export/stack-config.js';
import { GALLERY_GUARD, type GalleryGuard } from '../../src/export/generic.js';
import { GalleryIndexSchema, parseIndex } from '../../src/export/manifest.js';
import { ASK_MODE_NOT_EXPORTED, judgeRecord, TEMPLATE_MODE_OWED } from '../../src/export/pass.js';
import { refreshPrBody } from '../../src/export/refresh.js';
import { readRunRecords, redactWorkDir, ScenarioRunRecordSchema, type ScenarioRunRecord } from '../../src/export/record.js';
import { buildTranscript, mergeRecordings, renderTranscript } from '../../src/export/transcript.js';
import type { CaptureScreenshots } from '../../src/export/screenshots.js';
import { main, parseExportArgs, renderSummary } from '../../src/export/cli.js';
import { stepKey, type AgentDriver, type Recording } from '../../src/runner/driver.js';
import type { LoadedScenario } from '../../src/loader.js';
import type { HttpAnswer } from '../../src/runner/app.js';
import type { ScenarioOrigin, ScenarioTier } from '../../src/schema.js';
import { CARD_ID, loadAllCards, loadCrm, runCrm, tempDir, writeRecord, type FixtureRun } from './fixture.js';
import { noShots, SCREENS_PASS } from './screens-double.js';

/**
 * A guard that lets every card through, so the export path is exercised on the
 * crm card, which is a `control` card the real guard refuses. The real guard
 * ({@link GALLERY_GUARD}) is tested on its own below.
 */
const ELIGIBLE_DOUBLE: GalleryGuard = () => ({ eligible: true, reasons: [] });

/** The recorded crm run's card, re-declared with this origin and tier — the only two keys the guard reads. */
const asCard = (scenario: LoadedScenario, origin: ScenarioOrigin, tier: ScenarioTier): LoadedScenario => ({
  ...scenario,
  card: { ...scenario.card, origin, tier },
});

const asRecord = (r: Record<string, unknown>) => ScenarioRunRecordSchema.parse(r) as ScenarioRunRecord;

/** Every file under `dir`, relative path → sha256. */
function tree(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out[relative(dir, p)] = createHash('sha256').update(readFileSync(p)).digest('hex');
    }
  };
  walk(dir);
  return out;
}

async function setup(run?: FixtureRun) {
  const fx = run ?? (await runCrm());
  const runs = tempDir('runs');
  const out = tempDir('out');
  writeRecord(runs, fx.record);
  const opts = (over: Partial<ExportOptions> = {}): ExportOptions => ({
    runsDir: runs,
    outDir: out,
    cards: [fx.scenario],
    recordings: [fx.recording],
    guard: ELIGIBLE_DOUBLE,
    screenshots: noShots,
    ...over,
  });
  return { fx, runs, out, opts };
}

describe('judgeRecord — "passed every half", read from the record', () => {
  it('a clean run passes: all six scratch halves and the three template iterate halves', async () => {
    const { record } = await runCrm();
    const j = judgeRecord(asRecord(record));
    expect(j.reasons).toEqual([]);
    expect(j.passed).toBe(true);
    expect(j.halves.map((h) => h.id)).toEqual([
      `${CARD_ID}.scratch.build`,
      `${CARD_ID}.scratch.run-ask`,
      `${CARD_ID}.scratch.run-operations`,
      `${CARD_ID}.scratch.iterate-build`,
      `${CARD_ID}.scratch.iterate-run-ask`,
      `${CARD_ID}.scratch.iterate-run-operations`,
      `${CARD_ID}.template.iterate-build`,
      `${CARD_ID}.template.iterate-run-ask`,
      `${CARD_ID}.template.iterate-run-operations`,
    ]);
    // Template mode's first rows are not-run by construction and are not asked.
    const rows = (record.results as Array<{ id: string; verdict: string }>).filter((r) => r.id === `${CARD_ID}.template.build`);
    expect(rows[0]!.verdict).toBe('not-run');
  });

  it('a not-run half is not a pass: a run without the iterate re-run fails', async () => {
    const { record } = await runCrm({ iterateRun: false });
    const j = judgeRecord(asRecord(record));
    expect(j.passed).toBe(false);
    expect(j.reasons).toEqual([`${CARD_ID}.scratch.iterate-run-ask: not-run`, `${CARD_ID}.scratch.iterate-run-operations: not-run`]);
  });

  it('partial, fail and a missing row are not a pass; a record without the scratch mode is refused', async () => {
    const { record } = await runCrm();
    const results = (record.results as Array<{ id: string; verdict: string }>).map((r) =>
      r.id.endsWith('scratch.run-ask') ? { ...r, verdict: 'partial' } : r.id.endsWith('template.iterate-build') ? { ...r, verdict: 'fail' } : r,
    );
    const j = judgeRecord(asRecord({ ...record, results: results.filter((r) => !r.id.endsWith('scratch.run-operations')) }));
    expect(j.reasons).toEqual([`${CARD_ID}.scratch.run-ask: partial`, `${CARD_ID}.scratch.run-operations: missing`, `${CARD_ID}.template.iterate-build: fail`]);

    const cardRun = record.cardRun as { modes: Array<{ mode: string }> };
    const templateOnly = { ...record, cardRun: { ...cardRun, modes: cardRun.modes.filter((m) => m.mode === 'template') } };
    expect(judgeRecord(asRecord(templateOnly)).reasons[0]).toMatch(/no scratch mode/);
  });
});

describe('judgeRecord — ⛔ a not-measured turn is not a pass, even under a `pass` verdict', () => {
  it('a refused seed row leaves every half `pass` in the record, and the record still does not pass', async () => {
    // ct4 is a contact: every question on contacts, and every operation that names it, is not measured.
    const { record } = await runCrm({ refuse: ['democrm_contact/ct4'] });
    const verdicts = (record.results as Array<{ id: string; verdict: string }>).filter((r) => /scratch\.(run-ask|run-operations)$/.test(r.id)).map((r) => r.verdict);
    expect(verdicts).toEqual(['pass', 'pass']); // the scorecard counts not-measured turns in neither passed nor total
    const j = judgeRecord(asRecord(record));
    expect(j.passed).toBe(false);
    expect(j.halves.every((h) => h.verdict === 'pass')).toBe(true);
    expect(j.reasons.length).toBeGreaterThan(0);
    for (const r of j.reasons) expect(r).toMatch(/^crm_account_with_contacts\.(scratch|template)\.(run|iterate-run) (question|operation) \S+.*: not measured — seed: /);
    // Every Run half the record holds is read: scratch first run, scratch re-run, template re-run.
    expect(new Set(j.reasons.map((r) => r.split(' ')[0]))).toEqual(
      new Set([`${CARD_ID}.scratch.run`, `${CARD_ID}.scratch.iterate-run`, `${CARD_ID}.template.iterate-run`]),
    );
  });

  it('an operation marked not measured is a reason of its own', async () => {
    const { record } = await runCrm();
    const cardRun = record.cardRun as { modes: Array<{ mode: string; run: { operations: Array<Record<string, unknown>> } }> };
    const scratch = cardRun.modes.find((m) => m.mode === 'scratch')!;
    const [first, ...rest] = scratch.run.operations;
    const edited = { ...record, cardRun: { ...cardRun, modes: cardRun.modes.map((m) => (m === scratch ? { ...m, run: { ...m.run, operations: [{ ...first, notMeasured: 'seed: needs democrm_account ac1, which the app refused' }, ...rest] } } : m)) } };
    expect(judgeRecord(asRecord(edited)).reasons).toEqual([
      `${CARD_ID}.scratch.run operation ${String(first!.operation)} as ${String(first!.persona)}: not measured — seed: needs democrm_account ac1, which the app refused`,
    ]);
    // A confirmed write not measured (no confirmation service) is no reason: the operation was judged on its ask.
    const confirmTurn = { notMeasured: 'the action door has no pending-confirmation service on this server' };
    const unconfirmed = { ...record, cardRun: { ...cardRun, modes: cardRun.modes.map((m) => (m === scratch ? { ...m, run: { ...m.run, operations: [{ ...first, confirmTurn }, ...rest] } } : m)) } };
    expect(judgeRecord(asRecord(unconfirmed))).toMatchObject({ passed: true, reasons: [] });
  });
});

describe('exportGallery — one passing, generic app', () => {
  it('writes the apps/<id>/ layout: source, run record, scorecard, transcript, README, and the index', async () => {
    const { out, fx, opts } = await setup();
    const s = await exportGallery(opts());
    expect(s.refused).toEqual([]);
    expect(s.exported.map((e) => e.id)).toEqual([CARD_ID]);
    expect(s.indexChanged).toBe(true);

    const files = Object.keys(tree(join(out, 'apps', CARD_ID))).sort();
    expect(files).toEqual([
      'README.md',
      'run-record.json',
      'scorecard.json',
      'scorecard.md',
      'source/objectstack.config.ts',
      'source/objectstack.manifest.json',
      'source/package.json',
      'source/src/objects/account.object.ts',
      'source/src/objects/contact.object.ts',
      'source/src/sample-data.json',
      'source/tsconfig.json',
      'transcript.json',
      'transcript.md',
    ]);

    // The run record, verbatim but for the local work directory.
    const recordText = readFileSync(join(out, 'apps', CARD_ID, 'run-record.json'), 'utf8');
    expect(recordText).not.toContain(fx.work);
    expect(recordText).toContain('$WORK');
    expect(JSON.parse(recordText).results).toEqual(fx.record.results);

    const index = parseIndex(readFileSync(join(out, 'index.json'), 'utf8'));
    expect(index.apps).toEqual([
      {
        id: CARD_ID,
        code: 'crm',
        namespace: 'democrm',
        path: `apps/${CARD_ID}`,
        function: 'sales',
        title: { en: fx.scenario.card.title.en, zh: fx.scenario.card.title.zh },
        summary: { ...(fx.scenario.card.prompt.short.en ? { en: fx.scenario.card.prompt.short.en } : {}), ...(fx.scenario.card.prompt.short.zh ? { zh: fx.scenario.card.prompt.short.zh } : {}) },
        capabilities: [...fx.scenario.card.capabilities].sort(),
        screenshots: [],
        qa: { questions: 14, turns: 16, personas: 2 },
        operations: 6,
        framework: { version: '18.3.0', runner: 'abc1234' },
        runDate: '2026-11-06',
        run: `2026-11-06-scenario-${CARD_ID}`,
      },
    ]);
  });

  it('the transcript carries every persona answer with its grade, as JSON and as Markdown', async () => {
    const { out, opts } = await setup();
    await exportGallery(opts());
    const t = JSON.parse(readFileSync(join(out, 'apps', CARD_ID, 'transcript.json'), 'utf8'));
    expect(t.halves.map((h: { mode: string; phase: string }) => `${h.mode}/${h.phase}`)).toEqual(['scratch/run', 'scratch/iterate-run', 'template/iterate-run']);
    const first = t.halves[0].turns;
    expect(first).toHaveLength(16); // 14 questions, two of them asked as both personas
    for (const turn of first) {
      expect(turn.answer.replyText.length).toBeGreaterThan(0);
      expect(turn.grade).toMatchObject({ correct: true, cited: true, leaks: [] });
    }
    // Asked as the admin where a question names no persona, and as each persona it names.
    const askers = new Set(first.map((x: { persona: string | null }) => x.persona ?? 'admin'));
    expect([...askers].sort()).toEqual(['admin', 'partner_user', 'sdr']);
    const md = readFileSync(join(out, 'apps', CARD_ID, 'transcript.md'), 'utf8');
    expect(md).toContain('#### As sdr');
    expect(md).toContain('#### As partner_user');
    expect(md).toContain('✅ pass');
  });

  it('a re-export with no change is a no-op: the same bytes, file for file, and the index is not rewritten', async () => {
    const { out, opts } = await setup();
    await exportGallery(opts());
    const first = tree(out);
    const again = await exportGallery(opts());
    expect(again.indexChanged).toBe(false);
    expect(tree(out)).toEqual(first);
  });

  it('a re-export deletes the old directory first: nothing stale survives', async () => {
    const { out, opts } = await setup();
    await exportGallery(opts());
    writeFileSync(join(out, 'apps', CARD_ID, 'stale.txt'), 'left from an old release');
    mkdirSync(join(out, 'apps', CARD_ID, 'screenshots'), { recursive: true });
    writeFileSync(join(out, 'apps', CARD_ID, 'screenshots', 'old.png'), 'x');
    await exportGallery(opts());
    expect(existsSync(join(out, 'apps', CARD_ID, 'stale.txt'))).toBe(false);
    expect(existsSync(join(out, 'apps', CARD_ID, 'screenshots'))).toBe(false);
    expect(readdirSync(join(out, 'apps')).filter((n) => n.startsWith('.staging'))).toEqual([]);
  });

  it('an app whose newest record no longer passes leaves apps/ and the index; a directory the index never listed is left alone', async () => {
    const { out, runs, opts } = await setup();
    await exportGallery(opts());
    mkdirSync(join(out, 'apps', 'hand_made'));
    // The next release's run: the iterate re-run was skipped, so two halves are not-run.
    const later = await runCrm({ date: '2026-12-01', iterateRun: false });
    writeRecord(runs, later.record);
    const s = await exportGallery(opts({ recordings: [later.recording] }));
    expect(s.exported).toEqual([]);
    expect(s.removed).toEqual([{ id: CARD_ID, why: expect.stringContaining(`${CARD_ID}.scratch.iterate-run-ask: not-run`) }]);
    expect(existsSync(join(out, 'apps', CARD_ID))).toBe(false);
    expect(parseIndex(readFileSync(join(out, 'index.json'), 'utf8')).apps).toEqual([]);
    expect(s.unowned).toEqual(['hand_made']);
    expect(existsSync(join(out, 'apps', 'hand_made'))).toBe(true);
  });

  it('an app whose newest record has a not-measured turn is refused, and a previous export of it removed', async () => {
    const { out, runs, opts } = await setup();
    await exportGallery(opts());
    const later = await runCrm({ date: '2026-12-01', refuse: ['democrm_contact/ct4'] });
    writeRecord(runs, later.record);
    const s = await exportGallery(opts({ recordings: [later.recording] }));
    expect(s.exported).toEqual([]);
    expect(s.refused[0]!.reasons[0]).toMatch(/did not pass every half/);
    expect(s.refused[0]!.reasons.slice(1).every((r) => r.includes(': not measured — seed: '))).toBe(true);
    expect(s.removed).toEqual([{ id: CARD_ID, why: expect.stringContaining('not measured') }]);
    expect(existsSync(join(out, 'apps', CARD_ID))).toBe(false);
    expect(parseIndex(readFileSync(join(out, 'index.json'), 'utf8')).apps).toEqual([]);
  });

  it('the newest record decides, even when an older one passed', async () => {
    const { runs } = await setup();
    const later = await runCrm({ date: '2026-12-01', iterateRun: false });
    writeRecord(runs, later.record);
    const { newest } = readRunRecords(runs);
    expect(newest.get(CARD_ID)!.record.date).toBe('2026-12-01');
  });

  it('refuses, and touches nothing, when the previous index.json is not one it wrote', async () => {
    const { out, opts } = await setup();
    await exportGallery(opts());
    writeFileSync(join(out, 'index.json'), JSON.stringify({ apps: 'hand edited' }));
    const before = tree(out);
    await expect(exportGallery(opts())).rejects.toThrow(/not a gallery index this exporter wrote/);
    expect(tree(out)).toEqual(before);
  });

  it('⛔ a runs directory with no scenario record, over an index that lists apps, is a wrong --runs: it refuses and removes nothing', async () => {
    const { out, opts } = await setup();
    await exportGallery(opts());
    const before = tree(out);
    const empty = tempDir('empty-runs');
    writeFileSync(join(empty, 'checklist-run.json'), JSON.stringify({ runner: 'platform-checklist', results: [] }));
    await expect(exportGallery(opts({ runsDir: empty }))).rejects.toThrow(/holds no scenario run record, and .* lists 1 app\(s\), so nothing is touched/);
    expect(tree(out)).toEqual(before);
    // Through the CLI: the export rejects, so the process exits non-zero.
    await expect(main(['--runs', empty, '--out', out, '--no-screenshots'])).rejects.toThrow(/holds no scenario run record/);
    expect(tree(out)).toEqual(before);
    // With no previous index there is nothing to lose: an empty runs directory writes an empty index.
    const fresh = tempDir('out-fresh');
    expect((await exportGallery(opts({ runsDir: empty, outDir: fresh }))).exported).toEqual([]);
    expect(parseIndex(readFileSync(join(fresh, 'index.json'), 'utf8')).apps).toEqual([]);
  });

  it('refuses the whole export on an unreadable scenario-runner record, and ignores other JSON', async () => {
    const { runs, opts } = await setup();
    writeFileSync(join(runs, 'checklist-run.json'), JSON.stringify({ runner: 'platform-checklist', results: [] }));
    const s = await exportGallery(opts());
    expect(s.ignoredFiles.map((f) => f.slice(f.lastIndexOf('/') + 1))).toEqual(['checklist-run.json']);
    writeFileSync(join(runs, '2026-11-07-scenario-x.json'), JSON.stringify({ runner: 'scenario-runner', app: 'x' }));
    await expect(exportGallery(opts())).rejects.toThrow(/not a readable scenario run record/);
  });
});

describe('exportGallery — ⛔ only a run on published packages is exported or shown', () => {
  it('a `--packages workspace` record that passed every half is refused, and nothing of it is written', async () => {
    const fx = await runCrm({ packages: { source: 'workspace', commit: '1a2b3c4', uncommitted: false } });
    expect(judgeRecord(asRecord(fx.record)).passed).toBe(true); // every half passed: the package source alone refuses it
    const { out, opts } = await setup(fx);
    const s = await exportGallery(opts());
    expect(s.exported).toEqual([]);
    expect(s.refused).toEqual([{ id: CARD_ID, reasons: [expect.stringMatching(/workspace @ 1a2b3c4.*only a run on published packages is exported or shown/)] }]);
    expect(existsSync(join(out, 'apps', CARD_ID))).toBe(false);
    expect(parseIndex(readFileSync(join(out, 'index.json'), 'utf8')).apps).toEqual([]);
  });

  it('a newer workspace record removes the published export it follows: the newest record decides', async () => {
    const { out, runs, opts } = await setup();
    expect((await exportGallery(opts())).exported.map((e) => e.id)).toEqual([CARD_ID]);
    const later = await runCrm({ date: '2026-12-01', packages: { source: 'workspace', commit: '9f8e7d6', uncommitted: true } });
    writeRecord(runs, later.record);
    const s = await exportGallery(opts({ recordings: [later.recording] }));
    expect(s.removed).toEqual([{ id: CARD_ID, why: expect.stringContaining('workspace @ 9f8e7d6') }]);
    expect(existsSync(join(out, 'apps', CARD_ID))).toBe(false);
  });

  it('a record that states no package source, or published with no version, is refused', async () => {
    const fx = await runCrm();
    const { packages: _dropped, ...env } = fx.record.env as Record<string, unknown>;
    const unstated = await setup({ ...fx, record: { ...fx.record, env } });
    expect((await exportGallery(unstated.opts())).refused[0]!.reasons).toEqual([expect.stringContaining('does not state its package source')]);
    const versionless = await setup({ ...fx, record: { ...fx.record, env: { ...env, packages: { source: 'published', versions: [] } } } });
    expect((await exportGallery(versionless.opts())).refused[0]!.reasons).toEqual([expect.stringContaining('no version')]);
  });

  it('a published run exports, and its scorecard states the source on its first line', async () => {
    const { out, opts } = await setup();
    expect((await exportGallery(opts())).exported.map((e) => e.id)).toEqual([CARD_ID]);
    const md = readFileSync(join(out, 'apps', CARD_ID, 'scorecard.md'), 'utf8').split('\n');
    expect(md[2]).toBe('packages: published 18.3.0');
    expect(JSON.parse(readFileSync(join(out, 'apps', CARD_ID, 'run-record.json'), 'utf8')).env.packagesLine).toBe('packages: published 18.3.0');
  });
});

describe('exportGallery — a record naming its supplied template (`template`, written by `run --template`)', () => {
  it('exports as the same record without the key: every file and the index the same, the key carried in the run record as read', async () => {
    const fx = await runCrm();
    const plain = await setup(fx);
    const named = await setup({ ...fx, record: { ...fx.record, template: { file: 'crm-template.json', sha256: 'a'.repeat(64) } } });
    const a = await exportGallery(plain.opts());
    const b = await exportGallery(named.opts());
    expect(b.refused).toEqual(a.refused);
    expect(b.exported.map((e) => e.id)).toEqual([CARD_ID]);
    const withoutRecord = (t: Record<string, string>) => Object.fromEntries(Object.entries(t).filter(([k]) => k !== `apps/${CARD_ID}/run-record.json`));
    expect(withoutRecord(tree(named.out))).toEqual(withoutRecord(tree(plain.out)));
    const record = JSON.parse(readFileSync(join(named.out, 'apps', CARD_ID, 'run-record.json'), 'utf8'));
    expect(record.template).toEqual({ file: 'crm-template.json', sha256: 'a'.repeat(64) });
    const { template: _template, ...rest } = record;
    expect(rest).toEqual(JSON.parse(readFileSync(join(plain.out, 'apps', CARD_ID, 'run-record.json'), 'utf8')));
  });
});

describe('⛔ no local path: every work directory that names the run is redacted', () => {
  /** Every file under `dir`, relative path → its text. */
  function texts(dir: string): Record<string, string> {
    const out: Record<string, string> = {};
    const walk = (d: string) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        const p = join(d, e.name);
        if (e.isDirectory()) walk(p);
        else out[relative(dir, p)] = readFileSync(p, 'utf8');
      }
    };
    walk(dir);
    return out;
  }

  it('under --work, a record from another machine: neither its evidenceDir nor --work appears anywhere in --out', async () => {
    const fx = await runCrm();
    const other = '/srv/ci-runner-7/scenario-work';
    // The record as the machine that ran it wrote it: every string that named its work directory names `other`.
    const moved = JSON.parse(JSON.stringify(fx.record).split(fx.work).join(other)) as Record<string, unknown>;
    expect(moved.evidenceDir).toBe(other);
    expect(JSON.stringify(moved).split(other).length - 1).toBeGreaterThan(1); // the build tails name it too
    const { out, opts } = await setup({ ...fx, record: moved });
    const s = await exportGallery(opts({ workDir: fx.work }));
    expect(s.exported.map((e) => e.id)).toEqual([CARD_ID]);

    const files = texts(out);
    for (const name of ['run-record.json', 'scorecard.json', 'scorecard.md', 'transcript.json', 'transcript.md', 'README.md']) expect(Object.keys(files)).toContain(`apps/${CARD_ID}/${name}`);
    for (const [name, text] of Object.entries(files)) {
      for (const dir of [other, fx.work, realpathSync(fx.work)]) expect(text.includes(dir), `${name} names ${dir}`).toBe(false);
    }
    expect(JSON.parse(files[`apps/${CARD_ID}/run-record.json`]!).evidenceDir).toBe('$WORK');
  });

  it('a directory is replaced only whole: `/tmp` never rewrites `/tmpfoo`, and the longer of two nested directories wins', () => {
    expect(redactWorkDir({ a: ['/tmp', '/tmp/x', 'ran in /tmp.', '"/tmp"', '/tmpfoo', '/tmp.d/x', '/var/tmp/y', 'x/tmp'] }, '/tmp/')).toEqual({
      a: ['$WORK', '$WORK/x', 'ran in $WORK.', '"$WORK"', '/tmpfoo', '/tmp.d/x', '/var/tmp/y', 'x/tmp'],
    });
    expect(redactWorkDir('/w/inner/p and /w/q', ['/w', '/w/inner'])).toBe('$WORK/p and $WORK/q');
    expect(redactWorkDir('/a/b', ['/', ''])).toBe('/a/b');
  });
});

describe('exportGallery — ⛔ the default guard: origin `generic`, tier `starter` or `delivery`', () => {
  it('a generic starter exports through the default guard, its index title filled from the card in both languages', async () => {
    const { out, fx, opts } = await setup();
    const starter = asCard(fx.scenario, 'generic', 'starter');
    const s = await exportGallery(opts({ guard: undefined, cards: [starter] }));
    expect(s.refused).toEqual([]);
    expect(s.exported.map((e) => e.id)).toEqual([CARD_ID]);
    const index = parseIndex(readFileSync(join(out, 'index.json'), 'utf8'));
    expect(index.apps.map((a) => a.title)).toEqual([{ en: 'CRM: accounts and independently-living contacts', zh: '客户管理:客户及可独立维护的联系人' }]);
    // The README and the transcript each pick their language explicitly; the title object is never printed whole.
    const readme = readFileSync(join(out, 'apps', CARD_ID, 'README.md'), 'utf8');
    expect(readme.startsWith(`# ${starter.card.title.en}\n\n${starter.card.title.zh}\n\n`)).toBe(true);
    expect(readFileSync(join(out, 'apps', CARD_ID, 'transcript.md'), 'utf8').split('\n')[0]).toBe(`# 问数 transcript — ${starter.card.title.en}`);
    for (const f of ['README.md', 'transcript.md', 'scorecard.md']) expect(readFileSync(join(out, 'apps', CARD_ID, f), 'utf8')).not.toContain('[object Object]');
  });

  it('a generic delivery card exports too', async () => {
    const { fx, opts } = await setup();
    const s = await exportGallery(opts({ guard: undefined, cards: [asCard(fx.scenario, 'generic', 'delivery')] }));
    expect(s.exported.map((e) => e.id)).toEqual([CARD_ID]);
  });

  /** [origin, tier, the reasons the default guard gives]. */
  const REFUSED: Array<[ScenarioOrigin, ScenarioTier, RegExp[]]> = [
    ['customer-derived', 'starter', [/^origin `customer-derived`: only a `generic` card is exported/]],
    ['held-out', 'starter', [/^origin `held-out`: only a `generic` card is exported/]],
    ['held-out', 'delivery', [/^origin `held-out`/]],
    ['generic', 'control', [/^tier `control`: an internal quality check, never exported/]],
    ['customer-derived', 'control', [/^origin `customer-derived`/, /^tier `control`/]],
  ];
  for (const [origin, tier, reasons] of REFUSED) {
    it(`refuses a ${origin} ${tier} card, writing nothing but an empty index — though its run passed every half`, async () => {
      const { out, fx, opts } = await setup();
      const s = await exportGallery(opts({ guard: undefined, cards: [asCard(fx.scenario, origin, tier)] }));
      expect(s.exported).toEqual([]);
      expect(s.refused).toEqual([{ id: CARD_ID, reasons: reasons.map((r) => expect.stringMatching(r)) }]);
      expect(readdirSync(join(out, 'apps'))).toEqual([]);
      expect(GalleryIndexSchema.parse(JSON.parse(readFileSync(join(out, 'index.json'), 'utf8'))).apps).toEqual([]);
      // Control: the same run, card and output pass the export path once the guard lets the card through.
      expect((await exportGallery(opts({ cards: [asCard(fx.scenario, origin, tier)] }))).exported.map((e) => e.id)).toEqual([CARD_ID]);
    });
  }

  it('over the open library: the six generic starter cards are eligible, the three control cards are refused for their tier', () => {
    const cards = loadAllCards();
    expect(cards.length).toBeGreaterThanOrEqual(9);
    const verdicts = Object.fromEntries(cards.map((c) => [c.card.id, GALLERY_GUARD(c)]));
    const eligible = Object.keys(verdicts).filter((id) => verdicts[id]!.eligible).sort();
    const refused = Object.keys(verdicts).filter((id) => !verdicts[id]!.eligible).sort();
    expect(eligible).toEqual(cards.filter((c) => c.card.tier === 'starter').map((c) => c.card.id).sort());
    expect(eligible).toEqual(expect.arrayContaining(['asset_lifecycle', 'leave_balances', 'order_to_cash', 'requisition_to_receipt', 'service_desk', 'travel_expense']));
    expect(refused).toEqual(['crm_account_with_contacts', 'invoice_with_line_items', 'project_with_tasks']);
    for (const id of refused) expect(verdicts[id]!.reasons).toEqual([expect.stringMatching(/^tier `control`/)]);
  });
});

/**
 * The shape every generated app's `objectstack.config.ts` starts from: the
 * blank scaffold's config (create-objectstack's `templates/blank`), abridged —
 * imports, a module-level helper, comments between the keys, a `manifest`
 * literal and barrel lists. Inline, not read from that package, so this suite
 * declares no input outside its own package.
 */
const SCAFFOLD_SHAPED_CONFIG = `import { defineStack } from '@objectstack/spec';
import { ConnectorRestPlugin } from './src/plugins';
import * as objects from './src/objects';
import * as views from './src/views';

// Every value a barrel exports, as the list a stack key takes.
const exportsOf = <M extends object>(barrel: M): M[keyof M][] => Object.values(barrel);

// This file is a MODULE, and the whole module is the stack.
export default defineStack({
  manifest: {
    id: 'com.example.demotravel',
    namespace: 'demotravel',
    version: '0.1.0',
    type: 'app',
    name: 'Travel Expense',
    // Protocol compatibility range.
    engines: { protocol: '^19' },
  },

  requires: ['automation', 'triggers'],

  // Generic connector executors, default-present.
  plugins: [
    new ConnectorRestPlugin(),
  ],

  objects: exportsOf(objects),
  views: exportsOf(views),
});
`;

/**
 * create-objectstack's `blank` template config, read from the tree as a fresh
 * scaffold starts from it — the shell both its templates share, the Starter's
 * sample rows reaching `data:` through the `src/data/` barrel — so a change to
 * the template's `data:` moves this suite's verdict.
 */
const HERE = dirname(fileURLToPath(import.meta.url));
const BLANK_TEMPLATE_CONFIG = resolve(HERE, '../../../../create-objectstack/src/templates/blank/objectstack.config.ts');

/** The `defineStack({ … })` literal's property names, and the module's import specifiers, read back with the compiler. */
function stackShape(text: string): { keys: string[]; imports: string[]; data?: string } {
  const file = ts.createSourceFile('objectstack.config.ts', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const diagnostics = (file as unknown as { parseDiagnostics: unknown[] }).parseDiagnostics;
  expect(diagnostics).toEqual([]);
  const imports = file.statements.filter(ts.isImportDeclaration).map((d) => (d.moduleSpecifier as ts.StringLiteral).text);
  const exported = file.statements.find(ts.isExportAssignment)!;
  const literal = (exported.expression as ts.CallExpression).arguments[0] as ts.ObjectLiteralExpression;
  const props = literal.properties.filter(ts.isPropertyAssignment);
  const data = props.find((p) => (p.name as ts.Identifier).text === 'data');
  return { keys: props.map((p) => (p.name as ts.Identifier).text), imports, ...(data ? { data: data.initializer.getText(file) } : {}) };
}

describe('exportGallery — the trial package: listing text, facet and sample data, added after scoring', () => {
  it("source/ carries the card's listing text and facet, its seed rows as sample data, and a config that reads them", async () => {
    const { out, fx, opts } = await setup();
    const s = await exportGallery(opts());
    expect(s.refused).toEqual([]);
    const source = join(out, 'apps', CARD_ID, 'source');
    const card = fx.scenario.card;

    // objectstack.manifest.json: the build's own keys kept, the four listing keys and the solution type written.
    expect(JSON.parse(readFileSync(join(source, 'objectstack.manifest.json'), 'utf8'))).toEqual({
      id: 'com.example.democrm',
      displayName: card.title.en,
      description: card.prompt.short.en,
      businessFunctions: ['sales'],
      solutionType: 'template',
      translations: { zh: { displayName: card.title.zh, description: card.prompt.short.zh } },
    });

    // src/sample-data.json: one dataset per seeded object, namespaced, keyed on the card's row id; the user handle left out.
    const data = JSON.parse(readFileSync(join(source, SAMPLE_DATA_FILE), 'utf8')) as Array<{ object: string; externalId: string; records: Array<Record<string, unknown>> }>;
    expect(data.map((d) => [d.object, d.externalId, d.records.length])).toEqual([
      ['democrm_account', 'id', card.run.seed.account!.length],
      ['democrm_contact', 'id', card.run.seed.contact!.length],
    ]);
    expect(data[0]!.records[0]).toEqual({ id: 'ac1', name: 'Acme', industry: 'tech', employees: 120 });
    expect(data[1]!.records[0]).toEqual(card.run.seed.contact![0]);
    expect(data.flatMap((d) => d.records).some((r) => 'owner' in r)).toBe(false);

    // objectstack.config.ts: the import and the `data:` property, and every other byte as the AI wrote it.
    const config = readFileSync(join(source, 'objectstack.config.ts'), 'utf8');
    expect(stackShape(config)).toEqual({ keys: ['data', 'manifest'], imports: ['@objectstack/spec', `./${SAMPLE_DATA_FILE}`], data: SAMPLE_DATA_BINDING });
    const authored = readFileSync(join(scratchProjectDir(fx.work, card), 'objectstack.config.ts'), 'utf8');
    expect(declaredInstallModes(ts, config)).toEqual({ modes: ['unmanaged'], declared: true });
    expect(
      config
        .replace(`\nimport ${SAMPLE_DATA_BINDING} from './${SAMPLE_DATA_FILE}';`, '')
        .replace(/\n  \/\/ The card's seed rows[^\n]*\n  data: gallerySampleData,/, '')
        .replace(/\n    \/\/ A trial package installs[^\n]*\n    installModes: \['unmanaged'\],/, ''),
    ).toBe(authored);
    // ⛔ After scoring, into the export only: the run's own project is as the AI left it.
    expect(authored).not.toContain(SAMPLE_DATA_BINDING);
    expect(existsSync(join(scratchProjectDir(fx.work, card), SAMPLE_DATA_FILE))).toBe(false);

    const readme = readFileSync(join(out, 'apps', CARD_ID, 'README.md'), 'utf8');
    expect(readme).toContain("- Sample data: the card's 8 seed rows in 2 objects, without `account.owner` (a user handle of the run's own environment, left unset)");
  });

  it("a scaffold-shaped config gains one import and one `data:` property; the rest of the file is byte for byte", () => {
    const scaffold = SCAFFOLD_SHAPED_CONFIG;
    const edited = withSampleData(ts, scaffold);
    const before = stackShape(scaffold);
    const after = stackShape(edited);
    expect(after.keys).toEqual(['data', ...before.keys]);
    expect(after.imports).toEqual([...before.imports, `./${SAMPLE_DATA_FILE}`]);
    expect(after.data).toBe(SAMPLE_DATA_BINDING);
    expect(before.keys).not.toContain('data');
    expect(edited.replace(`\nimport ${SAMPLE_DATA_BINDING} from './${SAMPLE_DATA_FILE}';`, '').replace(/\n  \/\/ The card's seed rows[^\n]*\n  data: gallerySampleData,/, '')).toBe(scaffold);
    expect(edited.length - scaffold.length).toBe(
      `\nimport ${SAMPLE_DATA_BINDING} from './${SAMPLE_DATA_FILE}';`.length + `\n  // The card's seed rows, the sample data an install loads (added by the gallery export).\n  data: ${SAMPLE_DATA_BINDING},`.length,
    );
  });

  it('a config with no import line takes the import as its first line', () => {
    const edited = withSampleData(ts, "export default defineStack({ manifest: { id: 'com.example.democrm' } });\n");
    expect(edited.startsWith(`import ${SAMPLE_DATA_BINDING} from './${SAMPLE_DATA_FILE}';\n`)).toBe(true);
    expect(stackShape(edited).keys).toEqual(['data', 'manifest']);
  });

  it.each([
    ['an empty list', 'data: []', `data: [...${SAMPLE_DATA_BINDING}]`],
    ['a list of seeds', 'data: [articles]', `data: [articles, ...${SAMPLE_DATA_BINDING}]`],
    ['a multi-line list with a trailing comma', 'data: [\n    articles,\n    faqs,\n  ]', `data: [\n    articles,\n    faqs, ...${SAMPLE_DATA_BINDING},\n  ]`],
  ])("a config that declares `data:` as %s keeps it, with the card's rows spread in after its items", (_, declared, merged) => {
    const text = `import { defineStack } from '@objectstack/spec';\nimport { articles, faqs } from './src/data';\n\nexport default defineStack({\n  manifest: { id: 'com.example.democrm' },\n  ${declared},\n});\n`;
    const edited = withSampleData(ts, text);
    const after = stackShape(edited);
    expect(after.keys).toEqual(['manifest', 'data']);
    expect(after.imports).toEqual(['@objectstack/spec', './src/data', `./${SAMPLE_DATA_FILE}`]);
    expect(edited).toBe(text.replace(declared, merged).replace("from './src/data';", `from './src/data';\nimport ${SAMPLE_DATA_BINDING} from './${SAMPLE_DATA_FILE}';`));
  });

  it("a fresh scaffold's config, read from the template: its `data:` list is kept and the card's seed rows are spread in", async () => {
    const scaffold = readFileSync(BLANK_TEMPLATE_CONFIG, 'utf8');
    expect(stackShape(scaffold).data).toBe('[...exportsOf(data)]');
    const card = loadCrm().card;
    const files = new Map([['objectstack.config.ts', Buffer.from(scaffold)]]);
    const ok = await trialPackageSource(files, card, new Set(['democrm_account', 'democrm_contact']));
    const config = ok.files.get('objectstack.config.ts')!.toString('utf8');
    const shape = stackShape(config);
    expect(shape.data).toBe(`[...exportsOf(data), ...${SAMPLE_DATA_BINDING}]`);
    expect(shape.keys.filter((k) => k === 'data')).toHaveLength(1);
    expect(shape.imports).toEqual([...stackShape(scaffold).imports, `./${SAMPLE_DATA_FILE}`]);
    expect(declaredInstallModes(ts, config)).toEqual({ modes: ['unmanaged'], declared: true });
    const data = JSON.parse(ok.files.get(SAMPLE_DATA_FILE)!.toString('utf8')) as Array<{ object: string; records: unknown[] }>;
    expect(data.map((d) => [d.object, d.records.length])).toEqual([
      ['democrm_account', card.run.seed.account!.length],
      ['democrm_contact', card.run.seed.contact!.length],
    ]);
  });

  it("an export of a build that kept the scaffold's `data:` succeeds, and its config lists the scaffold's rows and the card's", async () => {
    const { out, fx, opts } = await setup();
    const config = join(scratchProjectDir(fx.work, fx.scenario.card), 'objectstack.config.ts');
    writeFileSync(config, readFileSync(BLANK_TEMPLATE_CONFIG, 'utf8'));
    const s = await exportGallery(opts());
    expect(s.refused).toEqual([]);
    const source = join(out, 'apps', CARD_ID, 'source');
    expect(stackShape(readFileSync(join(source, 'objectstack.config.ts'), 'utf8')).data).toBe(`[...exportsOf(data), ...${SAMPLE_DATA_BINDING}]`);
    const data = JSON.parse(readFileSync(join(source, SAMPLE_DATA_FILE), 'utf8')) as Array<{ object: string }>;
    expect(data.map((d) => d.object)).toEqual(['democrm_account', 'democrm_contact']);
  });

  it.each([
    ['declares `data:` as a binding, not a list written in place', "import { defineStack } from '@objectstack/spec';\nimport seeds from './seeds';\nexport default defineStack({ manifest: {}, data: seeds });\n", /already declares `data:` as something other than a list written in place/],
    ['declares `data` as a shorthand property', "import { defineStack } from '@objectstack/spec';\nconst data = [];\nexport default defineStack({ manifest: {}, data });\n", /already declares `data:` as something other than a list written in place/],
    ['declares `data:` twice', "import { defineStack } from '@objectstack/spec';\nexport default defineStack({ manifest: {}, data: [], 'data': [] });\n", /declares `data:` more than once/],
    ['spreads a value into the literal', "import { defineStack } from '@objectstack/spec';\nconst base = {};\nexport default defineStack({ ...base, manifest: {} });\n", /spreads a value/],
    ['default-exports a binding, not the call', "import { defineStack } from '@objectstack/spec';\nconst stack = defineStack({ manifest: {} });\nexport default stack;\n", /does not default-export `defineStack\(\{ … \}\)`/],
    ['hands `defineStack` no object literal', "import { defineStack } from '@objectstack/spec';\nimport base from './base';\nexport default defineStack(base);\n", /does not default-export `defineStack\(\{ … \}\)`/],
    ['already uses the import binding name', `import { defineStack } from '@objectstack/spec';\nconst ${SAMPLE_DATA_BINDING} = 1;\nexport default defineStack({ manifest: {} });\n`, /already uses the name/],
  ])('⛔ refused, never guessed: a config that %s', (_, text, why) => {
    expect(() => withSampleData(ts, text)).toThrow(TrialPackageRefusal);
    expect(() => withSampleData(ts, text)).toThrow(why);
  });

  it('⛔ refused: a seeded object the build does not declare, a build that wrote the sample-data file itself, a card with no seed rows', async () => {
    const card = loadCrm().card;
    const files = new Map([['objectstack.config.ts', Buffer.from("export default defineStack({ manifest: {} });\n")]]);
    await expect(trialPackageSource(files, card, new Set(['democrm_account']))).rejects.toThrow('the build declares no object `democrm_contact`, which the sample data loads into');
    const both = new Set(['democrm_account', 'democrm_contact']);
    await expect(trialPackageSource(new Map([...files, [SAMPLE_DATA_FILE, Buffer.from('[]')]]), card, both)).rejects.toThrow(`the build already wrote ${SAMPLE_DATA_FILE}`);
    await expect(trialPackageSource(files, { ...card, run: { ...card.run, seed: {} } }, both)).rejects.toThrow('the card has no seed rows');
    const ok = await trialPackageSource(files, card, both);
    expect([...ok.files.keys()]).toEqual(['objectstack.config.ts', 'objectstack.manifest.json', SAMPLE_DATA_FILE]);
    expect(ok.omitted).toEqual(['account.owner']);
  });

  it('an export whose config declares `data:` as a value it cannot read is refused with the reason, and no app directory is written', async () => {
    const { out, fx, opts } = await setup();
    const config = join(scratchProjectDir(fx.work, fx.scenario.card), 'objectstack.config.ts');
    writeFileSync(config, "import { defineStack } from '@objectstack/spec';\nimport seeds from './seeds';\nexport default defineStack({ manifest: { id: 'com.example.democrm', namespace: 'democrm' }, data: seeds });\n");
    const s = await exportGallery(opts());
    expect(s.refused).toEqual([
      { id: CARD_ID, reasons: ["objectstack.config.ts already declares `data:` as something other than a list written in place (`data: [ … ]`), so its items cannot be read and the card's seed rows are not added as the sample data"] },
    ]);
    expect(existsSync(join(out, 'apps', CARD_ID))).toBe(false);
  });

  it('listingManifest: no file is an empty one; a translations map keeps its other locales; a text that is not a JSON object is refused', () => {
    const card = loadCrm().card;
    expect(JSON.parse(listingManifest(undefined, card)).displayName).toBe(card.title.en);
    const kept = JSON.parse(listingManifest(JSON.stringify({ readmePath: 'README.md', displayName: 'Democrm', translations: { ja: { displayName: 'CRM' } } }), card));
    expect(kept).toEqual({
      readmePath: 'README.md',
      displayName: card.title.en,
      description: card.prompt.short.en,
      businessFunctions: ['sales'],
      solutionType: 'template',
      translations: { ja: { displayName: 'CRM' }, zh: { displayName: card.title.zh, description: card.prompt.short.zh } },
    });
    expect(() => listingManifest('{ not json', card)).toThrow(/is not JSON/);
    expect(() => listingManifest('[]', card)).toThrow(/is not a JSON object/);
  });

  it("sampleDataOf: every card in the library loads into its own namespace's objects, keyed on id, with each row's fields as the card states them", () => {
    for (const { card } of loadAllCards()) {
      const { datasets, omitted } = sampleDataOf(card);
      const handles = new Set((card.run.userHandleFields ?? []).map((h) => `${h.object}.${h.field}`));
      expect(datasets.map((d) => d.object), card.id).toEqual(Object.keys(card.run.seed).map((o) => `demo${card.code}_${o}`));
      for (const d of datasets) expect(d.externalId).toBe('id');
      expect(datasets.reduce((n, d) => n + d.records.length, 0), card.id).toBe(Object.values(card.run.seed).reduce((n, rows) => n + rows.length, 0));
      expect(omitted, card.id).toEqual([...handles].sort());
    }
  });
});

describe('exportGallery — what it refuses', () => {

  it('an asked turn with no recorded reply is refused: a grade is never shown without its answer', async () => {
    const { out, opts } = await setup();
    const s = await exportGallery(opts({ recordings: [] }));
    expect(s.refused[0]!.reasons[0]).toMatch(/^no recorded reply for `crm_account_with_contacts\/scratch\/run\//);
    expect(existsSync(join(out, 'apps', CARD_ID))).toBe(false);
  });

  it("a recording that is not this run's is refused: its replies grade differently from the record", async () => {
    const { fx, opts } = await setup();
    const turns = { ...fx.recording.turns };
    const key = Object.keys(turns).find((k) => k.startsWith(`${CARD_ID}/scratch/run/`) && !k.includes('/author/'))!;
    turns[key] = { ...turns[key]!, replyText: 'No idea.' };
    const other: Recording = { ...fx.recording, turns };
    const s = await exportGallery(opts({ recordings: [other] }));
    expect(s.refused[0]!.reasons[0]).toBe(`the recorded reply for \`${key}\` grades differently from the run record: the recording is not this run's`);
  });

  it("the run's project gone, or a card no longer loaded, is a refusal", async () => {
    const { fx, opts } = await setup();
    expect((await exportGallery(opts({ cards: [] }))).refused[0]!.reasons[0]).toMatch(/^no loaded card `crm_account_with_contacts`/);
    const elsewhere = tempDir('moved');
    expect((await exportGallery(opts({ workDir: elsewhere }))).refused[0]!.reasons[0]).toBe(`the run's scratch project is gone: ${scratchProjectDir(elsewhere, fx.scenario.card)}`);
  });
});

describe('exportGallery — screenshots', () => {
  it('runs the screenshot step against the scratch project and lists every shot in the index', async () => {
    const { out, fx, opts } = await setup();
    const seen: string[] = [];
    const shoot: CaptureScreenshots = async (input) => {
      seen.push(input.projectDir);
      mkdirSync(join(input.dir, 'screenshots'), { recursive: true });
      writeFileSync(join(input.dir, 'screenshots', 'list.png'), 'png');
      return { shots: [{ kind: 'list', file: 'screenshots/list.png', path: '/_console/apps/democrm_crm/democrm_account', object: 'democrm_account' }], skipped: [{ kind: 'dashboard', reason: 'the build declares no dashboard' }], screens: SCREENS_PASS };
    };
    const s = await exportGallery(opts({ screenshots: shoot }));
    expect(seen).toEqual([scratchProjectDir(fx.work, fx.scenario.card)]);
    expect(s.exported[0]!.skippedShots).toEqual([{ kind: 'dashboard', reason: 'the build declares no dashboard' }]);
    expect(statSync(join(out, 'apps', CARD_ID, 'screenshots', 'list.png')).isFile()).toBe(true);
    const index = parseIndex(readFileSync(join(out, 'index.json'), 'utf8'));
    expect(index.apps[0]!.screenshots).toEqual([{ kind: 'list', path: `apps/${CARD_ID}/screenshots/list.png`, object: 'democrm_account' }]);
    expect(readFileSync(join(out, 'apps', CARD_ID, 'README.md'), 'utf8')).toContain('no dashboard screenshot: the build declares no dashboard');
  });

  it('⛔ an export without screenshots never replaces one that had them: the old directory and entry are kept, and the summary says so', async () => {
    const { out, runs, opts } = await setup();
    const shoot: CaptureScreenshots = async (input) => {
      mkdirSync(join(input.dir, 'screenshots'), { recursive: true });
      writeFileSync(join(input.dir, 'screenshots', 'list.png'), 'png');
      return { shots: [{ kind: 'list', file: 'screenshots/list.png', path: '/_console/apps/democrm_crm/democrm_account', object: 'democrm_account' }], skipped: [], screens: SCREENS_PASS };
    };
    await exportGallery(opts({ screenshots: shoot }));
    const before = tree(out);
    const s = await exportGallery(opts({ screenshots: false }));
    expect(s.exported).toEqual([]);
    expect(s.removed).toEqual([]);
    expect(s.kept).toEqual([{ id: CARD_ID, why: expect.stringContaining('the previous export has 1: it is kept as it was') }]);
    expect(s.indexChanged).toBe(false);
    expect(tree(out)).toEqual(before);
    expect(renderSummary(s)).toContain(`kept     ${CARD_ID} · ${s.kept[0]!.why}`);
    expect(renderSummary(s).slice(-1)[0]).toBe('index.json unchanged · 0 exported, 0 refused, 0 removed, 1 kept');
    // It keeps nothing that no longer passes: a newer failing record still removes the app.
    const later = await runCrm({ date: '2026-12-01', iterateRun: false });
    writeRecord(runs, later.record);
    const t = await exportGallery(opts({ screenshots: false, recordings: [later.recording] }));
    expect(t.kept).toEqual([]);
    expect(t.removed.map((r) => r.id)).toEqual([CARD_ID]);
    expect(existsSync(join(out, 'apps', CARD_ID))).toBe(false);
  });

  it('a screenshot step that fails refuses the app instead of exporting it without its proof', async () => {
    const { out, opts } = await setup();
    const s = await exportGallery(opts({ screenshots: async () => Promise.reject(new Error('objectstack dev exited before it was ready')) }));
    expect(s.refused).toEqual([{ id: CARD_ID, reasons: ['objectstack dev exited before it was ready'] }]);
    expect(existsSync(join(out, 'apps', CARD_ID))).toBe(false);
  });
});

describe('index.json — the schema', () => {
  const app = (id: string) => ({
    id,
    code: 'crm',
    namespace: 'democrm',
    path: `apps/${id}`,
    function: 'sales',
    title: { en: 'CRM', zh: '客户管理' },
    summary: { en: 'Build a CRM.' },
    capabilities: [],
    screenshots: [],
    qa: { questions: 8, turns: 9, personas: 2 },
    operations: 5,
    framework: { version: '18.3.0', runner: 'abc1234' },
    runDate: '2026-11-06',
    run: 'r',
  });
  it('accepts a sorted index and refuses an unsorted one, a duplicate, a wrong path and an unknown key', () => {
    expect(GalleryIndexSchema.safeParse({ schemaVersion: 1, apps: [app('a_card'), app('b_card')] }).success).toBe(true);
    expect(GalleryIndexSchema.safeParse({ schemaVersion: 1, apps: [app('b_card'), app('a_card')] }).success).toBe(false);
    expect(GalleryIndexSchema.safeParse({ schemaVersion: 1, apps: [app('a_card'), app('a_card')] }).success).toBe(false);
    expect(GalleryIndexSchema.safeParse({ schemaVersion: 1, apps: [{ ...app('a_card'), path: 'apps/other' }] }).success).toBe(false);
    expect(GalleryIndexSchema.safeParse({ schemaVersion: 1, apps: [{ ...app('a_card'), generatedAt: 'now' }] }).success).toBe(false);
  });

  it('carries a title in both languages: a missing or empty Chinese title is refused', () => {
    expect(GalleryIndexSchema.safeParse({ schemaVersion: 1, apps: [{ ...app('a_card'), title: { en: 'CRM', zh: null } }] }).success).toBe(false);
    expect(GalleryIndexSchema.safeParse({ schemaVersion: 1, apps: [{ ...app('a_card'), title: { en: 'CRM', zh: '' } }] }).success).toBe(false);
    expect(GalleryIndexSchema.safeParse({ schemaVersion: 1, apps: [{ ...app('a_card'), title: { en: 'CRM' } }] }).success).toBe(false);
  });
});

describe('export-gallery CLI', () => {
  it('requires --out and refuses an unknown flag', () => {
    expect(() => parseExportArgs(['--runs', 'r'])).toThrow(/--out DIR is required/);
    expect(() => parseExportArgs(['--out', 'o', '--generic'])).toThrow(/unknown flag `--generic`/);
    expect(parseExportArgs(['--out', 'o', '--recording', 'a', '--recording', 'b', '--no-screenshots'])).toMatchObject({ out: 'o', recordings: ['a', 'b'], screenshots: false });
  });

  it('end to end over the real card directory: the crm card is a `control` card, so it is refused and the gallery stays empty', async () => {
    const { fx, runs, out } = await setup();
    const recording = join(tempDir('rec'), 'recording.json');
    writeFileSync(recording, JSON.stringify(fx.recording));
    const errors: string[] = [];
    const log = console.error;
    console.error = (...a: unknown[]) => void errors.push(a.join(' '));
    try {
      expect(await main(['--runs', runs, '--out', out, '--recording', recording, '--no-screenshots'])).toBe(0);
    } finally {
      console.error = log;
    }
    expect(errors.some((l) => l.startsWith(`refused  ${CARD_ID} · tier \`control\``))).toBe(true);
    expect(parseIndex(readFileSync(join(out, 'index.json'), 'utf8')).apps).toEqual([]);
    expect(loadCrm().card.id).toBe(CARD_ID);
  });

  it('--cards elsewhere is the private overlay: a generic card there is refused by the loader and never reaches the export', async () => {
    const { fx, runs, out } = await setup();
    const overlay = tempDir('overlay');
    writeFileSync(join(overlay, `${CARD_ID}.json`), JSON.stringify(loadCrm().card));
    const recording = join(tempDir('rec'), 'recording.json');
    writeFileSync(recording, JSON.stringify(fx.recording));
    const errors: string[] = [];
    const log = console.error;
    console.error = (...a: unknown[]) => void errors.push(a.join(' '));
    try {
      expect(await main(['--runs', runs, '--out', out, '--cards', overlay, '--recording', recording, '--no-screenshots'])).toBe(0);
    } finally {
      console.error = log;
    }
    expect(errors).toContainEqual(expect.stringMatching(new RegExp(`${CARD_ID}\\.json: origin: a \`generic\` card does not belong in the private overlay`)));
    expect(errors).toContainEqual(`refused  ${CARD_ID} · no loaded card \`${CARD_ID}\` (removed, renamed, or refused by the loader)`);
    expect(parseIndex(readFileSync(join(out, 'index.json'), 'utf8')).apps).toEqual([]);
  });
});

describe('buildTranscript — a run that asked each question turn more than once (`--ask-repeats`, #33741)', () => {
  it('N = 1: the record, the recording and every exported byte are those of a run that never heard of repeats', async () => {
    const work = tempDir('work');
    const once = await runCrm({ work });
    const one = await runCrm({ work, askRepeats: 1 });
    const written = JSON.stringify(one.record);
    expect(written).toBe(JSON.stringify(once.record));
    expect(written).not.toContain('"repeat"');
    expect(written).not.toContain('askRepeats');
    expect(Object.keys(one.recording.turns)).toEqual(Object.keys(once.recording.turns));
    expect(Object.keys(one.recording.turns).some((k) => k.includes('/repeat-'))).toBe(false);
    const a = await setup(once);
    const b = await setup(one);
    await exportGallery(a.opts());
    await exportGallery(b.opts());
    expect(tree(b.out)).toEqual(tree(a.out));
  });

  it('N = 3: each ask joins the reply recorded under its own key, so an ask that answered otherwise shows its own reply and grade, never a refusal', async () => {
    const ask2 = stepKey({ card: CARD_ID, mode: 'scratch', phase: 'run', step: 'account_count', persona: 'sdr', repeat: 2 });
    const fx = await runCrm({
      modes: ['scratch'],
      iterateRun: false,
      askRepeats: 3,
      wrap: (scripted) => ({
        info: () => scripted.info(),
        author: (task) => scripted.author(task),
        ask: async (task) => (stepKey(task) === ask2 ? { replyText: 'I could not find that.', toolCalls: [], meta: { resultSubtype: 'success' } } : scripted.ask(task)),
      }),
    });
    const record = asRecord(fx.record); // the record reader takes it: the repeat count is outside the exact `counts`
    expect(record.cardRun.askRepeats).toBe(3);
    const t = buildTranscript(fx.scenario, record, mergeRecordings([fx.recording]));
    expect(t.halves.map((h) => h.turns.length)).toEqual([48]);
    const asks = t.halves[0]!.turns.filter((x) => x.question === 'account_count' && x.persona === 'sdr');
    const base = stepKey({ card: CARD_ID, mode: 'scratch', phase: 'run', step: 'account_count', persona: 'sdr' });
    expect(asks.map((x) => x.answer!.replyText)).toEqual([fx.recording.turns[base]!.replyText, 'I could not find that.', fx.recording.turns[`${base}/repeat-3`]!.replyText]);
    expect(asks.map((x) => x.grade!.correct)).toEqual([true, false, true]);
  });
});

describe('exportGallery — a record that holds an ask mode (`--modes ask`, #33742)', () => {
  it('reads it, judges and exports the scratch run as before, and the transcript states why the ask mode is not shown', async () => {
    const fx = await runCrm({ modes: ['scratch', 'template', 'ask'] });
    const record = asRecord(fx.record); // never refused over the mode
    expect(record.cardRun.modes.map((m) => m.mode)).toEqual(['scratch', 'template', 'ask']);
    const j = judgeRecord(record);
    expect(j.passed).toBe(true);
    expect(j.halves.some((h) => h.id.includes('.ask.'))).toBe(false);

    const { out, opts } = await setup(fx);
    const summary = await exportGallery(opts());
    expect(summary.exported.map((e) => e.id)).toEqual([CARD_ID]);
    const transcript = JSON.parse(readFileSync(join(out, 'apps', CARD_ID, 'transcript.json'), 'utf8'));
    expect(transcript.halves.map((h: { mode: string; phase: string }) => `${h.mode}/${h.phase}`)).toEqual(['scratch/run', 'scratch/iterate-run', 'template/iterate-run']);
    expect(transcript.notShown).toEqual([{ mode: 'ask', reason: ASK_MODE_NOT_EXPORTED }]);
    expect(readFileSync(join(out, 'apps', CARD_ID, 'transcript.md'), 'utf8')).toContain(`\n_ask mode: ${ASK_MODE_NOT_EXPORTED}._\n`);
    // Without an ask mode the transcript carries no note: the field is absent, and the Markdown ends as before.
    const plain = buildTranscript(fx.scenario, asRecord((await runCrm()).record), mergeRecordings([fx.recording]));
    expect('notShown' in plain).toBe(false);
    expect(renderTranscript(plain, 'x')).not.toContain('ask mode');
  });

  it('an ask mode’s failing half or not-measured turn does not fail the record: it says nothing about the build the gallery ships', async () => {
    const fx = await runCrm({ modes: ['scratch', 'template', 'ask'] });
    const edited = JSON.parse(JSON.stringify(fx.record)) as { results: Array<{ id: string; verdict: string }>; cardRun: { modes: Array<{ mode: string; run: { questions: Array<{ notMeasured?: string }> } }> } };
    edited.results.find((r) => r.id === `${CARD_ID}.ask.run-ask`)!.verdict = 'fail';
    edited.cardRun.modes.find((m) => m.mode === 'ask')!.run.questions[0]!.notMeasured = 'seed: its expected answer changes without democrm_contact ct4, which the app refused';
    expect(judgeRecord(asRecord(edited)).passed).toBe(true);
    // The same edit on the scratch mode fails it, as before.
    edited.cardRun.modes.find((m) => m.mode === 'scratch')!.run.questions[0]!.notMeasured = 'seed: refused';
    expect(judgeRecord(asRecord(edited)).reasons).toEqual([`${CARD_ID}.scratch.run question tech_accounts: not measured — seed: refused`]);
  });
});

describe('buildTranscript — a masking-off round re-grades each reply under the masking its record states', () => {
  // `partner_user` may not read accounts. On a masking-off round the object is
  // in its schema, so "the app doesn't record accounts" is no decline there,
  // and the run graded it so. The transcript re-grades every recorded reply and
  // refuses one that grades otherwise: it reads the masking off the record.
  const absent = (scripted: AgentDriver): AgentDriver => ({
    info: () => scripted.info(),
    author: (task) => scripted.author(task),
    ask: async (task) => (task.persona === 'partner_user' && task.step === 'account_count' ? { replyText: "The app doesn't record accounts.", toolCalls: [], meta: { resultSubtype: 'success' } } : scripted.ask(task)),
  });

  it('shows the grade the run gave under `env.schemaMasking: off`; the same record without the stamp is refused', async () => {
    const fx = await runCrm({ modes: ['scratch'], iterateRun: false, schemaMasking: 'off', wrap: absent });
    const record = asRecord(fx.record);
    expect((record.env as { schemaMasking?: unknown }).schemaMasking).toBe('off');
    const t = buildTranscript(fx.scenario, record, mergeRecordings([fx.recording]));
    const asked = t.halves[0]!.turns.find((x) => x.question === 'account_count' && x.persona === 'partner_user')!;
    expect(asked.answer!.replyText).toBe("The app doesn't record accounts.");
    expect(asked.grade).toMatchObject({ correct: false, declined: false, problems: ['did not decline a question the persona may not see'] });

    const unstamped = asRecord({ ...fx.record, env: { ...(fx.record.env as Record<string, unknown>), schemaMasking: undefined } });
    const key = stepKey({ card: CARD_ID, mode: 'scratch', phase: 'run', step: 'account_count', persona: 'partner_user' });
    expect(() => buildTranscript(fx.scenario, unstamped, mergeRecordings([fx.recording]))).toThrow(
      `the recorded reply for \`${key}\` grades differently from the run record: the recording is not this run's`,
    );
  });
});

describe('[#35266] the gallery owes the template half: installed unmanaged, the card\'s sample data copied', () => {
  const REFUSED: HttpAnswer = { ok: false, status: 422, body: {}, code: 'UNMANAGED_INSTALL_UNCOPYABLE', message: "the package carries 1 'capability' item(s), which an unmanaged copy cannot hold" };

  it('⛔ a refused template install keeps the card out, the door\'s words its reason, and the refresh PR body lists it under Refused', async () => {
    const fx = await runCrm({ unmanagedAnswers: [REFUSED] });
    const j = judgeRecord(asRecord(fx.record));
    expect(j.passed).toBe(false);
    expect(j.reasons).toEqual([
      `${CARD_ID}.template: the unmanaged install was refused, 422 UNMANAGED_INSTALL_UNCOPYABLE: ${REFUSED.message}`,
      `${CARD_ID}.template.iterate-build: not-run`,
      `${CARD_ID}.template.iterate-run-ask: not-run`,
      `${CARD_ID}.template.iterate-run-operations: not-run`,
    ]);
    const { out, opts } = await setup(fx);
    const summary = await exportGallery(opts());
    expect(summary.exported).toEqual([]);
    expect(summary.refused.map((r) => r.id)).toEqual([CARD_ID]);
    expect(summary.refused[0]!.reasons).toContain(j.reasons[0]);
    expect(existsSync(join(out, 'apps', CARD_ID))).toBe(false);
    const body = refreshPrBody({ version: '18.3.0', branch: 'export/18.3.0', commit: 'abcdef1234567', previous: { index: undefined, versions: [] }, cards: [CARD_ID], debut: false, summary });
    const refused = body.slice(body.indexOf('## Refused (1)'));
    expect(refused).toContain(`- \`${CARD_ID}\`: `);
    expect(refused).toContain(j.reasons[0]);
  });

  it('⛔ a failed template half keeps the card out though every scratch half passed', async () => {
    const { record } = await runCrm();
    const results = (record.results as Array<{ id: string; verdict: string }>).map((r) => (r.id.endsWith('template.iterate-run-ask') ? { ...r, verdict: 'partial' } : r));
    expect(judgeRecord(asRecord({ ...record, results })).reasons).toEqual([`${CARD_ID}.template.iterate-run-ask: partial`]);
  });

  it('⛔ a record with no template mode, or a template mode run without the sample data copied, does not pass', async () => {
    const scratchOnly = await runCrm({ modes: ['scratch'] });
    expect(judgeRecord(asRecord(scratchOnly.record)).reasons).toEqual([`${TEMPLATE_MODE_OWED}: the record holds no template mode`]);
    const seeded = await runCrm({ templateSampleData: false });
    expect(judgeRecord(asRecord(seeded.record)).reasons).toEqual([`${TEMPLATE_MODE_OWED}: the record's template mode did not install with the card's sample data copied`]);
  });
});

describe('[#35266] the trial package installs unmanaged: `installModes` in the config, `solutionType` in the listing', () => {
  it("a scaffold-shaped config's `manifest` gains `installModes: ['unmanaged']` as its first property; the rest of the file is byte for byte", () => {
    const edited = withInstallModes(ts, SCAFFOLD_SHAPED_CONFIG);
    expect(declaredInstallModes(ts, SCAFFOLD_SHAPED_CONFIG)).toEqual({ modes: [], declared: false });
    expect(declaredInstallModes(ts, edited)).toEqual({ modes: ['unmanaged'], declared: true });
    expect(edited.replace(/\n    \/\/ A trial package installs[^\n]*\n    installModes: \['unmanaged'\],/, '')).toBe(SCAFFOLD_SHAPED_CONFIG);
    // Install modes the AI already wrote with 'unmanaged' are left as they are.
    const both = "export default defineStack({ manifest: { id: 'x', installModes: ['managed', 'unmanaged'] } });\n";
    expect(withInstallModes(ts, both)).toBe(both);
  });

  it.each([
    ['declares no `manifest:`', 'export default defineStack({ objects: [] });\n', /declares no `manifest:`/],
    ['hands a `manifest:` that is not an object literal', "import manifest from './m';\nexport default defineStack({ manifest });\n", /is not an object literal/],
    ['spreads a value into its manifest', "const base = {};\nexport default defineStack({ manifest: { ...base, id: 'x' } });\n", /spreads a value, which may declare `installModes`/],
    ["declares install modes without 'unmanaged'", "export default defineStack({ manifest: { id: 'x', installModes: ['managed'] } });\n", /is \['managed'\], without 'unmanaged'/],
  ])('⛔ refused, never guessed: a config that %s', (_, text, why) => {
    expect(() => withInstallModes(ts, text)).toThrow(TrialPackageRefusal);
    expect(() => withInstallModes(ts, text)).toThrow(why);
  });

  it('⛔ a build that carries code `plugins` is refused: `defineStack` refuses the unmanaged install mode beside them', async () => {
    const card = loadCrm().card;
    const files = new Map([['objectstack.config.ts', Buffer.from("export default defineStack({ manifest: {} });\n")]]);
    const both = new Set(['democrm_account', 'democrm_contact']);
    await expect(trialPackageSource(files, card, both, { plugins: 1 })).rejects.toThrow(/carries 1 code `plugins` item\(s\)/);
    const ok = await trialPackageSource(files, card, both, { plugins: 0 });
    expect(declaredInstallModes(ts, ok.files.get('objectstack.config.ts')!.toString('utf8'))).toEqual({ modes: ['unmanaged'], declared: true });
    expect(JSON.parse(ok.files.get('objectstack.manifest.json')!.toString('utf8')).solutionType).toBe('template');
  });
});

describe('exportGallery — the texts `objectstack.manifest.json` names as `readmePath` and `releaseNotesPath` travel with the source', () => {
  /** The crm run with its scratch project's listing manifest replaced by `manifest` (and `files` written beside it). */
  async function withManifest(manifest: string, files: Record<string, string> = {}) {
    const s = await setup();
    const project = scratchProjectDir(s.fx.work, s.fx.scenario.card);
    writeFileSync(join(project, 'objectstack.manifest.json'), manifest);
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(dirname(join(project, rel)), { recursive: true });
      writeFileSync(join(project, rel), text);
    }
    return s;
  }

  it('the scaffold README is exported byte for byte, so `os package publish` can read the readmePath', async () => {
    const { out, opts } = await withManifest('{ "id": "com.example.democrm", "readmePath": "README.md" }\n');
    const s = await exportGallery(opts());
    expect(s.refused).toEqual([]);
    expect(readFileSync(join(out, 'apps', CARD_ID, 'source', 'README.md'), 'utf8')).toBe('# scaffold readme\n');
    expect(JSON.parse(readFileSync(join(out, 'apps', CARD_ID, 'source', 'objectstack.manifest.json'), 'utf8')).readmePath).toBe('README.md');
  });

  it('a readmePath in a subdirectory is exported at that path; still no other root file', async () => {
    const { out, opts } = await withManifest('{ "readmePath": "./docs/listing.md" }\n', { 'docs/listing.md': '# listing\n', 'docs/notes.md': 'not exported\n' });
    await exportGallery(opts());
    const files = Object.keys(tree(join(out, 'apps', CARD_ID, 'source'))).sort();
    expect(files).toContain('docs/listing.md');
    expect(files).not.toContain('docs/notes.md');
    expect(files).not.toContain('README.md');
  });

  it('the release notes are exported byte for byte beside the README, so `os validate` passes on the source', async () => {
    const notes = '<!-- notes:administrators en -->\nDecide who approves.\n\n<!-- notes:administrators zh-Hans\n请先定好审批人。\n-->\n';
    const { out, opts } = await withManifest('{ "readmePath": "README.md", "releaseNotesPath": "docs/release-notes.md" }\n', { 'docs/release-notes.md': notes, 'docs/notes.md': 'not exported\n' });
    const s = await exportGallery(opts());
    expect(s.refused).toEqual([]);
    const source = join(out, 'apps', CARD_ID, 'source');
    expect(readFileSync(join(source, 'docs/release-notes.md'), 'utf8')).toBe(notes);
    expect(readFileSync(join(source, 'README.md'), 'utf8')).toBe('# scaffold readme\n');
    expect(JSON.parse(readFileSync(join(source, 'objectstack.manifest.json'), 'utf8')).releaseNotesPath).toBe('docs/release-notes.md');
    expect(Object.keys(tree(source))).not.toContain('docs/notes.md');
  });

  it('refused, with its reason, when a named text is missing or outside the project', async () => {
    for (const [manifest, reason] of [
      ['{ "readmePath": "MISSING.md" }', /names `readmePath` MISSING\.md, which the project does not hold/],
      ['{ "readmePath": "../README.md" }', /names `readmePath` \.\.\/README\.md, outside the project/],
      ['{ "readmePath": "/etc/hostname" }', /outside the project/],
      ['{ "readmePath": "node_modules/x/README.md" }', /inside a tree the export never copies/],
      ['{ "readmePath": "dist/README.md" }', /inside a tree the export never copies/],
      ['{ "releaseNotesPath": "MISSING.md" }', /names `releaseNotesPath` MISSING\.md, which the project does not hold/],
      ['{ "releaseNotesPath": "../NOTES.md" }', /names `releaseNotesPath` \.\.\/NOTES\.md, outside the project/],
    ] as const) {
      const { opts } = await withManifest(manifest);
      const s = await exportGallery(opts());
      expect(s.exported).toEqual([]);
      expect(s.refused[0]!.reasons.join(' ')).toMatch(reason);
    }
  });

  it('refused when a directory on the readmePath is a symbolic link out of the project: the README is not the project\'s own text', async () => {
    const outside = tempDir('readme-outside-');
    writeFileSync(join(outside, 'listing.md'), '# not the project\'s\n');
    const { fx, opts } = await withManifest('{ "readmePath": "docs/listing.md" }\n');
    symlinkSync(outside, join(scratchProjectDir(fx.work, fx.scenario.card), 'docs'));
    const s = await exportGallery(opts());
    expect(s.exported).toEqual([]);
    expect(s.refused[0]!.reasons.join(' ')).toMatch(/names `readmePath` docs\/listing\.md, which reaches docs, a symbolic link/);
  });
});
