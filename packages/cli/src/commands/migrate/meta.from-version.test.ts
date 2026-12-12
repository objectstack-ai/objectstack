// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os migrate meta --from` takes a minor (maintainer ruling 7622193602:
 * 「做,只写大版本时加提示」).
 *
 * ## What is pinned
 *
 *  1. `--from 18.2` replays step 18 filtered to the entries first shipped
 *     after 18.2: an entry first shipped in 18.3 is listed, one first shipped
 *     in 18.1 or 18.2 is not, and step 19 follows in full.
 *  2. A bare `--from 18` keeps its meaning (step 18 is not replayed, and its
 *     JSON payload has no new member), and the human run adds one line counting
 *     what an earlier 18.x app may have missed and naming the rerun: the
 *     `18.MINOR` placeholder, or the minor the manifest's `engines.protocol`
 *     floor names.
 *  3. A `--from` that is none of `N`, `N.m`, `N.m.p` is refused, exit 1, and
 *     never read as its leading number.
 *
 * The two ids in (1) are read off the first-shipped census (immutable release
 * history); the counts are the chain's own (`countMinorReplay`), so nothing
 * here moves when a later entry lands.
 *
 * In-process over `MigrateMeta.run` against a temp config: no process is
 * spawned and no kernel is booted, so this file sits in the `unit` tier.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import { countMinorReplay, MIGRATION_MAJORS, MIGRATIONS_BY_MAJOR } from '@objectstack/spec/migrations';
import { PROTOCOL_MAJOR } from '@objectstack/spec/kernel';
import MigrateMeta from './meta.js';
import { bareMajorHint, parseFromFlag } from '../../utils/migrate-meta-from-version.js';
// The packages the command reaches through dynamic imports, loaded at module top so the
// first load is paid during collection, never inside a clocked case (`check:test-source-alias`).
import '@objectstack/cloud-connection';
import '@objectstack/driver-sql';
import '@objectstack/driver-turso';
import '@objectstack/metadata';
import '@objectstack/metadata-protocol';
import '@objectstack/platform-objects/plugin';
import '@objectstack/plugin-hono-server';
import '@objectstack/plugin-security';
import '@objectstack/rest';
import '@objectstack/service-automation';
import '@objectstack/service-datasource';
import '@objectstack/service-settings';
import '@objectstack/service-storage';

const CLI_ROOT = resolve(fileURLToPath(import.meta.url), '..', '..', '..', '..');

/** Where the chain ends when `--to` is not given, computed as the command computes it. */
const TERMINUS = Math.max(PROTOCOL_MAJOR, ...MIGRATION_MAJORS);

/** First shipped in 18.3.0 (census): owed to an app on 18.2. */
const AFTER_18_2 = 'action-dialog-outcome-copy-template-holes';
/** First shipped in 18.2.0 and in 18.1.0 (census): an app on 18.2 has met both. */
const AT_18_2 = 'approval-escalation-dead-target-refused';
const AT_18_1 = 'add-record-enabled-required';

const config = (engines: string) => `
export default {
  manifest: {
    id: 'com.example.from-version', name: 'From Version', version: '1.0.0', type: 'app'${engines},
  },
  objects: [{ name: 'fv_ticket', label: 'Ticket', fields: { title: { type: 'text', label: 'Title' } } }],
};
`;

interface Run {
  stdout: string;
  stderr: string;
  exitCode: number | undefined;
}

/**
 * A step-18 conversion retired after 18.2.0 (`retiredAfter`), so `--from 18.2`
 * replays it and a bare `--from 18` does not: a `dynamic` currency config's
 * `defaultCurrency` is stripped.
 */
const RETIRED_AFTER_18_2 = 'currency-config-dynamic-default-currency-removed';

/** A config holding that shape as literals (`fv_order`), and, with `helper`, once more built by a helper call (`fv_quote`). */
const writeConfig = (helper: boolean) => `
${helper ? "const money = (code: string) => ({ type: 'currency', label: 'Price', currencyConfig: { currencyMode: 'dynamic', defaultCurrency: code } });\n" : ''}
export default {
  manifest: { id: 'com.example.from-version-write', name: 'From Version Write', version: '1.0.0', type: 'app' },
  objects: [
    {
      name: 'fv_order',
      label: 'Order',
      fields: {
        total: { type: 'currency', label: 'Total', currencyConfig: { currencyMode: 'dynamic', defaultCurrency: 'USD' } },
      },
    },${helper ? "\n    { name: 'fv_quote', label: 'Quote', fields: { price: money('EUR') } }," : ''}
  ],
};
`;

let root: string;
const projects: Record<'plain' | 'floor' | 'bareFloor' | 'write' | 'writeLeft', string> = {
  plain: '', floor: '', bareFloor: '', write: '', writeLeft: '',
};
const runs = new Map<string, Promise<Run>>();

/** Run the real command in-process once per distinct invocation, capturing both streams and any exit. */
function runMeta(project: keyof typeof projects, flags: string[]): Promise<Run> {
  const key = `${project} ${flags.join(' ')}`;
  const hit = runs.get(key);
  if (hit) return hit;
  const started = (async (): Promise<Run> => {
    const out: string[] = [];
    const err: string[] = [];
    const priorExitCode = process.exitCode;
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown, ...rest: unknown[]) => {
      out.push(String(chunk));
      const done = rest.find((r) => typeof r === 'function') as (() => void) | undefined;
      done?.();
      return true;
    }) as never);
    const log = vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => { out.push(a.join(' ')); });
    const warn = vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => { err.push(a.join(' ')); });
    const error = vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => { err.push(a.join(' ')); });
    let exitCode: number | undefined;
    try {
      await MigrateMeta.run([join(projects[project], 'objectstack.config.ts'), ...flags], { root: CLI_ROOT });
    } catch (e: any) {
      if (typeof e?.oclif?.exit !== 'number') throw e;
      exitCode = e.oclif.exit;
    } finally {
      write.mockRestore();
      log.mockRestore();
      warn.mockRestore();
      error.mockRestore();
      if (exitCode === undefined && typeof process.exitCode === 'number' && process.exitCode !== 0) {
        exitCode = process.exitCode;
      }
      process.exitCode = priorExitCode;
    }
    return { stdout: stripVTControlCharacters(out.join('\n')), stderr: stripVTControlCharacters(err.join('\n')), exitCode };
  })();
  runs.set(key, started);
  return started;
}

const json = async (project: keyof typeof projects, flags: string[]) => {
  const run = await runMeta(project, [...flags, '--json']);
  return { exitCode: run.exitCode, payload: JSON.parse(run.stdout) };
};

const idsAt = (todos: Array<{ id: string; toMajor: number }>, major: number) =>
  todos.filter((t) => t.toMajor === major).map((t) => t.id);

/** The hint line's opening, for a bare `--from 18`. */
const HINT_RE = /--from 18 reads as the latest 18\.x release, so step 18 was not replayed: (\d+) entr(?:y|ies) \((\d+) manual, (\d+) mechanical\) first shipped after 18\.0 may have been missed\./;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'os-meta-from-version-'));
  const write = (name: keyof typeof projects, text: string) => {
    projects[name] = join(root, name);
    mkdirSync(projects[name]);
    writeFileSync(join(projects[name], 'objectstack.config.ts'), text);
  };
  write('plain', config(''));
  write('floor', config(", engines: { protocol: '^18.2.0' }"));
  write('bareFloor', config(", engines: { protocol: '^18.0.0' }"));
  write('write', writeConfig(false));
  write('writeLeft', writeConfig(true));
});

afterAll(() => {
  try { rmSync(root, { recursive: true, force: true }); } catch { /* ignore */ }
});

describe('parseFromFlag: the three spellings, and nothing else', () => {
  it('reads a bare major as a major, with no from-version', () => {
    expect(parseFromFlag('18')).toEqual({ ok: true, major: 18, spelling: '18' });
  });

  it('reads N.m and N.m.p as a from-version', () => {
    expect(parseFromFlag('18.2')).toEqual({ ok: true, major: 18, version: { major: 18, minor: 2, patch: 0 }, spelling: '18.2' });
    expect(parseFromFlag('18.2.1')).toEqual({ ok: true, major: 18, version: { major: 18, minor: 2, patch: 1 }, spelling: '18.2.1' });
    expect(parseFromFlag('18.0')).toMatchObject({ ok: true, version: { major: 18, minor: 0, patch: 0 } });
  });

  it.each(['', '18.', '18.x', 'v18', '^18', '18.2.0-next.1', '18.2.3.4', '-1', ' 18', '1e1', '18,2', '99999999999999999999'])(
    'refuses %j rather than reading its leading number',
    (raw) => {
      const parsed = parseFromFlag(raw);
      expect(parsed.ok).toBe(false);
    },
  );
});

describe('bareMajorHint', () => {
  const missed = countMinorReplay({ major: 18, minor: 0 }, TERMINUS);

  it('counts what step 18 holds first shipped after 18.0, and names the placeholder', () => {
    expect(missed.semantic + missed.conversions).toBeGreaterThan(0);
    const hint = bareMajorHint({ manifest: {} }, 18, 19);
    expect(hint?.missed).toEqual(missed);
    expect(hint?.rerun).toBe('--from 18.MINOR');
  });

  it('names the release the engines.protocol floor names, only in the same major and above N.0.0', () => {
    expect(bareMajorHint({ manifest: { engines: { protocol: '^18.2.0' } } }, 18, 19)?.rerun).toBe('--from 18.2');
    expect(bareMajorHint({ engines: { protocol: '>=18.4 <20' } }, 18, 19)?.rerun).toBe('--from 18.4');
    // `N.m` reads as `N.m.0`: a floor that names a patch is passed whole.
    expect(bareMajorHint({ manifest: { engines: { protocol: '^18.2.1' } } }, 18, 19)?.rerun).toBe('--from 18.2.1');
    for (const range of ['^18', '^18.0.0', '^17.3.0', 'not a range']) {
      expect(bareMajorHint({ manifest: { engines: { protocol: range } } }, 18, 19)?.rerun).toBe('--from 18.MINOR');
    }
  });

  it('is absent when the skipped step lies beyond --to, so nothing of it was owed', () => {
    expect(bareMajorHint({ manifest: {} }, 18, 17)).toBeUndefined();
  });
});

describe('os migrate meta --from N.m', () => {
  it('pins ids that are in step 18 (anti-vacuity)', () => {
    const step18 = new Set(MIGRATIONS_BY_MAJOR[18]!.semantic.map((s) => s.id));
    for (const id of [AFTER_18_2, AT_18_2, AT_18_1]) expect(step18.has(id), id).toBe(true);
  });

  it('--from 18.2 replays only the step-18 entries first shipped after 18.2, then step 19 in full', async () => {
    const { exitCode, payload } = await json('plain', ['--from', '18.2']);
    expect(exitCode).toBeUndefined();
    expect(payload.from).toBe(18);
    expect(payload.fromVersion).toBe('18.2.0');
    const step18 = idsAt(payload.todos, 18);
    expect(step18).toContain(AFTER_18_2);
    expect(step18).not.toContain(AT_18_2);
    expect(step18).not.toContain(AT_18_1);
    expect(step18).toHaveLength(countMinorReplay({ major: 18, minor: 2 }, TERMINUS).semantic);
    expect(step18.length).toBeLessThan(countMinorReplay({ major: 18, minor: 0 }, TERMINUS).semantic);
    expect(idsAt(payload.todos, 19)).toEqual(MIGRATIONS_BY_MAJOR[19]!.semantic.map((s) => s.id));
  }, 120_000);

  it('--from 18.0 also lists what 18.1 and 18.2 first shipped', async () => {
    const { payload } = await json('plain', ['--from', '18.0']);
    const step18 = idsAt(payload.todos, 18);
    expect(step18).toContain(AT_18_1);
    expect(step18).toContain(AT_18_2);
    expect(step18).toHaveLength(countMinorReplay({ major: 18, minor: 0 }, TERMINUS).semantic);
  }, 120_000);

  it('--step labels the from-major\'s hop with the release it was filtered by, and no later hop', async () => {
    const { stdout, exitCode } = await runMeta('plain', ['--from', '18.2', '--step']);
    expect(exitCode).toBeUndefined();
    expect(stdout).toContain('── protocol 18 (first shipped after 18.2.0) ──');
    expect(stdout).toContain('── protocol 19 ──');
    expect(stdout).not.toContain('── protocol 19 (first shipped after');
  }, 120_000);

  it('an inverted range still offers the wider range from the release, step 18\'s later entries included', async () => {
    const { payload } = await json('plain', ['--from', '18.2', '--to', '17']);
    expect(payload.replayedNothing?.reason).toBe('inverted-range');
    // The wider range is the run `--from 18.2` makes to the end of the chain.
    const replay = (await json('plain', ['--from', '18.2'])).payload;
    const listed = replay.todos.length - replay.absentTodos.length;
    expect(payload.replayedNothing.widestRange).toMatchObject({ from: 18, applied: replay.applied.length, manual: listed });
    // Control: the bare major's wider range skips step 18, so it lists fewer.
    const bare = (await json('plain', ['--from', '18', '--to', '17'])).payload;
    expect(bare.replayedNothing.widestRange.manual).toBeLessThan(listed);
  }, 120_000);

  it('the human run of a from-version prints no hint', async () => {
    const { stdout, exitCode } = await runMeta('plain', ['--from', '18.2']);
    expect(exitCode).toBeUndefined();
    expect(stdout).toContain('Chain:  protocol 18.2 → ');
    expect(stdout).not.toMatch(HINT_RE);
  }, 120_000);
});

describe('os migrate meta --from N (bare): unchanged, plus one hint line', () => {
  it('replays no step-18 entry, and its JSON payload carries no new member', async () => {
    const { exitCode, payload } = await json('plain', ['--from', '18']);
    expect(exitCode).toBeUndefined();
    expect(payload.from).toBe(18);
    expect(idsAt(payload.todos, 18)).toEqual([]);
    expect(payload).not.toHaveProperty('fromVersion');
    expect(Object.keys(payload).some((k) => /hint/i.test(k))).toBe(false);
  }, 120_000);

  it('prints one line with the count and the N.MINOR rerun', async () => {
    const { stdout } = await runMeta('plain', ['--from', '18']);
    const lines = stdout.split('\n').filter((l) => HINT_RE.test(l));
    expect(lines).toHaveLength(1);
    const [, total, manual, mechanical] = HINT_RE.exec(lines[0]!)!;
    const missed = countMinorReplay({ major: 18, minor: 0 }, TERMINUS);
    expect(Number(manual)).toBe(missed.semantic);
    expect(Number(mechanical)).toBe(missed.conversions);
    expect(Number(total)).toBe(missed.semantic + missed.conversions);
    expect(lines[0]).toContain('rerun with --from 18.MINOR');
  }, 120_000);

  it('names the minor an engines.protocol floor of ^18.2.0 declares', async () => {
    const { stdout } = await runMeta('floor', ['--from', '18']);
    expect(stdout).toMatch(HINT_RE);
    expect(stdout).toContain('rerun with --from 18.2, the floor engines.protocol declares');
  }, 120_000);

  it('keeps the placeholder for a floor of ^18.0.0, which says nothing about the release', async () => {
    const { stdout } = await runMeta('bareFloor', ['--from', '18']);
    expect(stdout).toContain('rerun with --from 18.MINOR');
  }, 120_000);
});

describe('os migrate meta --from: a malformed value is refused loudly', () => {
  it.each(['18.x', 'v18'])('refuses --from %s, exit 1, naming the spellings', async (raw) => {
    const { stdout, stderr, exitCode } = await runMeta('plain', ['--from', raw]);
    expect(exitCode).toBe(1);
    expect(`${stdout}\n${stderr}`).toContain(`--from ${JSON.stringify(raw)} is not a protocol version this command reads`);
    expect(stdout).not.toContain('Replaying chain');
  }, 120_000);

  it('--json answers invalid_from', async () => {
    const run = await runMeta('plain', ['--from', '18.x', '--json']);
    expect(run.exitCode).toBe(1);
    expect(JSON.parse(run.stdout)).toMatchObject({ error: 'invalid_from', from: '18.x' });
  }, 120_000);
});

describe('os migrate meta --from N.m --write: the re-runs ask what the first run asked', () => {
  const configOf = (project: keyof typeof projects) => readFileSync(join(projects[project], 'objectstack.config.ts'), 'utf8');
  const ids = (list: Array<{ conversionId: string }>) => list.map((a) => a.conversionId);

  it('writes a step-18 shape retired after 18.2.0, verifies it, and a second run applies nothing', async () => {
    // Control: a bare major does not replay step 18, so it owes this source nothing.
    const bare = await json('write', ['--from', '18']);
    expect(ids(bare.payload.applied)).not.toContain(RETIRED_AFTER_18_2);
    expect(configOf('write')).toContain("defaultCurrency: 'USD'");

    const first = await json('write', ['--from', '18.2', '--write']);
    expect(first.exitCode).toBeUndefined();
    expect(ids(first.payload.applied)).toEqual([RETIRED_AFTER_18_2]);
    expect(first.payload.write.status).toBe('written');
    expect(ids(first.payload.write.written)).toEqual([RETIRED_AFTER_18_2]);
    expect(first.payload.write.manual).toEqual([]);
    expect(first.payload.write.verification).toMatchObject({ ok: true, stillApplied: [], vanished: [] });
    expect(configOf('write')).not.toContain('defaultCurrency');

    // Flags reordered: a distinct invocation, run again over the written source.
    const second = await json('write', ['--write', '--from', '18.2']);
    expect(second.exitCode).toBeUndefined();
    expect(second.payload.applied).toEqual([]);
  }, 120_000);

  it('keeps the literal written when a helper-built site of the same shape is left by hand', async () => {
    const { exitCode, payload } = await json('writeLeft', ['--from', '18.2', '--write']);
    // The verification over the written sources still finds the left site: written, not restored.
    expect(payload.write.status).toBe('written');
    expect(payload.write.verification).toMatchObject({ ok: true });
    // `objects[0]` is the literal `fv_order`, `objects[1]` the helper-built `fv_quote`.
    expect(payload.write.written.map((w: { path: string }) => w.path))
      .toEqual(['objects[0].fields.total.currencyConfig.defaultCurrency']);
    expect(payload.write.manual.map((m: { path: string; conversionId: string; kind: string }) => [m.conversionId, m.path, m.kind]))
      .toEqual([[RETIRED_AFTER_18_2, 'objects[1].fields.price.currencyConfig.defaultCurrency', 'helper']]);
    expect(exitCode).toBe(1);
    const text = configOf('writeLeft');
    expect(text).not.toContain("defaultCurrency: 'USD'");
    expect(text).toContain('defaultCurrency: code');
  }, 120_000);
});
