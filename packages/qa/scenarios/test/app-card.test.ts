// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** An app card read from the directory of its app: what loads, and what is refused and where. */

import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { loadScenarioFile, loadScenarios } from '../src/loader.js';

const LAB = fileURLToPath(new URL('./fixtures/app-lab', import.meta.url));
const AREAS = { areas: new Set<string>(), library: 'overlay' } as const;

const question = (over: object = {}) => ({ id: 'q1', ask: { zh: '多少', en: 'How many' }, askAs: 'lead', expect: { numbers: [{ label: 'n', value: 7 }] }, ...over });
const card = (over: object = {}, questions: unknown[] = [question()]) => ({
  id: 'mine',
  title: { zh: '我的', en: 'Mine' },
  app: { namespace: 'hothr' },
  run: { people: [{ id: 'lead', role: 'the lead' }], questions },
  ...over,
});
const load = (raw: unknown, library: 'open' | 'overlay' = 'overlay') => {
  const file = join(mkdtempSync(join(tmpdir(), 'app-card-')), 'mine.json');
  writeFileSync(file, JSON.stringify(raw));
  return loadScenarioFile(file, { ...AREAS, library });
};

describe('an app card', () => {
  it('loads from its own directory beside no scenario card, with the sha256 of its bytes', () => {
    const { cards, apps, refusals } = loadScenarios(LAB, AREAS);
    expect({ cards, refusals }).toEqual({ cards: [], refusals: [] });
    expect(apps!.map((a) => [a.card.id, a.card.app.namespace, a.card.run.questions.length])).toEqual([['lab_questions', 'lab', 6]]);
    expect(apps![0]!.fileSha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('takes the setup of its app, which this half does not run', () => {
    expect(load(card({ app: { namespace: 'hothr', setup: { command: ['node', 'setup.mjs'], timeoutMinutes: 15 } } })).refusals).toEqual([]);
  });

  it('loads as the README shows it', () => {
    const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
    const example = JSON.parse(/^```json\n(.*?)^```$/ms.exec(readme.slice(readme.indexOf('### The questions of a real app')))![1]!);
    expect(load({ ...example, id: 'mine' }).refusals).toEqual([]);
  });

  it.each<[string, unknown, string, RegExp]>([
    ['an unknown key', card({ code: 'hr' }), 'code', /unknown key/],
    ['an unknown key of an expectation', card({}, [question({ expect: { declines: true, number: 7 } })]), 'run.questions[0].expect.number', /unknown key/],
    ['a question that states nothing to judge', card({}, [question({ expect: {} })]), 'run.questions[0].expect', /at least one thing/],
    ['another id than the file has', card({ id: 'other' }), 'id', /not the file's name/],
    ['a person nobody declared', card({}, [question({ askAs: 'boss' })]), 'run.questions[0].askAs', /none of run.people/],
    ['a question twice', card({}, [question(), question()]), 'run.questions[1].id', /duplicate question/],
    ['a figure both asked for and ruled out', card({}, [question({ expect: { numbers: [{ label: 'n', value: 7 }], withheld: [{ label: 'm', value: 7 }] } })]), 'run.questions[0].expect.withheld[0].value', /also in `numbers`/],
    ['a namespace no app can have', card({ app: { namespace: 'Hot-HR' } }), 'app.namespace', /namespace the app declares/],
    ['a day that is none', card({ asOf: '2026-02-30' }), 'asOf', /./],
  ])('is refused for %s, at its place', (_what, raw, path, message) => {
    const { app, refusals } = load(raw);
    expect(app).toBeUndefined();
    expect(refusals.map((r) => r.path)).toEqual([path]);
    expect(refusals[0]!.message).toMatch(message);
  });

  it('is refused in the open library, whose cards belong to the platform', () => {
    expect(load(card(), 'open').refusals.map((r) => r.path)).toEqual(['app']);
    expect(load(card(), 'overlay').refusals).toEqual([]);
  });
});
