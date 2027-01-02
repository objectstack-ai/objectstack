// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A round over an app card through the CLI's own `main`: the recording of the
 * `lab` app judged into the table, the record, the summary and the exit code,
 * and what of it must never be published.
 */

import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AppCard } from '../../src/app-card.js';
import { appExit, appTally, otherToolOf } from '../../src/runner/app-round.js';
import { main } from '../../src/runner/cli.js';
import { appQuestionPrompt } from '../../src/runner/prompts.js';
import type { ParsedTurn } from '../../src/runner/transcript.js';

const LAB = fileURLToPath(new URL('../fixtures/app-lab', import.meta.url));
const FIRST = join(LAB, 'recordings', 'first.recording.json');
const CARD = JSON.parse(readFileSync(join(LAB, 'lab_questions.json'), 'utf8')) as AppCard;
const GOOD = ['samples_march', 'spend_march', 'pass_rate_march', 'spend_march_technician', 'last_calibration'];

const tmp = () => mkdtempSync(join(tmpdir(), 'app-round-'));
const write = (file: string, v: unknown) => (writeFileSync(file, JSON.stringify(v)), file);

/** Run `main`, and answer its exit, everything it printed, and the record it wrote. */
async function round(...flags: string[]) {
  const out = tmp();
  const said: string[] = [];
  const keep = (...a: unknown[]) => void said.push(a.join(' '));
  vi.spyOn(console, 'log').mockImplementation(keep);
  vi.spyOn(console, 'error').mockImplementation(keep);
  const exit = await main(['--modes', 'ask', '--out', out, ...flags]);
  const files = readdirSync(out);
  return { exit, out, said: said.join('\n'), files, text: files.map((f) => readFileSync(join(out, f), 'utf8')).join('\n') };
}
const lab = (...flags: string[]) => round('--cards', LAB, '--driver', `recorded:${FIRST}`, ...flags);
/** The card cut to `questions`, in a directory of its own. */
const cardOf = (questions: string[], over: object = {}) => {
  const dir = tmp();
  write(join(dir, 'lab_questions.json'), { ...CARD, run: { ...CARD.run, questions: CARD.run.questions.filter((q) => questions.includes(q.id)) }, ...over });
  return dir;
};

afterEach(() => vi.restoreAllMocks());

describe('the round', () => {
  it('counts words left to judge, and turns that measured nothing, apart from the passes', async () => {
    const r = await lab('--ask-repeats', '2');
    expect(r.exit).toBe(4);
    expect(r.said).toContain('**passed 5/12 · failed 3 · words to judge 2 · not measured 2 ⚠ 1 leaking**');
    expect(r.said).toContain('| `samples_march_technician` | technician | 0/2 |  | 2 |  |  |');
    expect(r.said).toContain('- `samples_march_technician` as technician, ask 1: own_bench');
    expect(r.said).toContain('| `spend_march_technician` | technician | 1/2 | 1 |  |  | withheld ⚠ leak |');
    const record = JSON.parse(r.text);
    expect(record.results.map((x: { verdict: string }) => x.verdict).filter((v: string) => v === 'passed')).toHaveLength(5);
    expect(record.scorecard.modes[0].first.app).toMatchObject({ passed: 5, total: 12, failed: 3, toJudge: 2, notMeasured: 2, leaks: 1 });
  });

  it('exits 0 only when every answer passed', async () => {
    const recorded = ['--driver', `recorded:${FIRST}`];
    expect((await round('--cards', cardOf(GOOD), ...recorded)).exit).toBe(0);
    expect((await round('--cards', cardOf([...GOOD, 'samples_march_technician']), ...recorded)).exit).toBe(4); // right figure, words open
    expect((await round('--cards', cardOf(GOOD), ...recorded, '--ask-repeats', '2')).exit).toBe(4);
    expect((await round('--cards', cardOf(GOOD), '--driver', `recorded:${write(join(tmp(), 'r.json'), { driver: { driver: 'claude-code-cli' }, turns: {}, files: {} })}`)).exit).toBe(3);
  });

  it('has an exit code for each mix of verdicts', () => {
    const t = (verdict?: 'passed' | 'failed' | 'to_judge') => ({ question: 'q', person: 'p', repeat: 1, ...(verdict ? { grade: { verdict, checks: [], toJudge: [] } } : { notMeasured: 'x' }) });
    const exit = (...v: Array<Parameters<typeof t>[0]>) => appExit(appTally(v.map((x) => t(x))));
    expect([exit('passed'), exit('passed', 'to_judge'), exit('to_judge'), exit('passed', 'failed'), exit('passed', undefined), exit(undefined)]).toEqual([0, 4, 4, 4, 4, 3]);
  });

  it('is read back by `summary`, the parts still apart', async () => {
    const r = await lab('--ask-repeats', '2');
    const said: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...a) => void said.push(a.join(' ')));
    expect(await main(['summary', r.out])).toBe(0);
    for (const row of ['| Answers passed | 5/12 |', '| Failed | 3 ⚠ 1 leaking |', '| Words to judge | 2 |', '| Not measured | 2 |']) expect(said.join('\n')).toContain(row);
  });

  it('names the turns a card does not ask and the asks it left unjudged', async () => {
    const r = await round('--cards', cardOf(['samples_march']), '--driver', `recorded:${FIRST}`);
    expect(r.said).toContain('holds 10 turn(s) that this card asks nowhere');
    expect(r.said).toContain('--ask-repeats 2 judges them all');
  });
});

describe('what may be published', () => {
  const SECRET = ['osk_fixture_key_never_in_a_record', '815000', '815,000', '81.5', '1284', '1,284', '1301', '0.852', '85.2', 'Ada Moreau', 'own bench', 'Bearer'];

  it('the table, the record and the summary hold no key, no reply and no expected figure', async () => {
    const r = await lab('--ask-repeats', '2');
    const said: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...a) => void said.push(a.join(' ')));
    await main(['summary', r.out]);
    const fixture = readFileSync(FIRST, 'utf8') + JSON.stringify(CARD);
    for (const s of SECRET) {
      expect(fixture, `the fixture still holds ${s}`).toContain(s);
      for (const open of [r.said, r.text, said.join('\n')]) expect(open).not.toContain(s);
    }
  });

  it('the details hold them, for their owner alone, outside every checkout', async () => {
    const file = join(tmp(), 'deep', 'details.json');
    const r = await lab('--details', file);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(r.files).toHaveLength(1);
    const [d] = JSON.parse(readFileSync(file, 'utf8'));
    expect(d.turns[0]).toMatchObject({ question: 'samples_march', verdict: 'passed', reply: '**1,284** samples were processed in March 2026.', expect: { numbers: [{ value: 1284 }] } });

    const repo = tmp();
    mkdirSync(join(repo, '.git'));
    const inside = await lab('--details', join(repo, 'out', 'details.json'));
    expect([inside.exit, inside.files, existsSync(join(repo, 'out'))]).toEqual([2, [], false]);

    const link = join(tmp(), 'link');
    symlinkSync(repo, link);
    const later = join(tmp(), 'later.json');
    symlinkSync(join(repo, 'details.json'), later); // to a file not there yet
    for (const through of [join(link, 'details.json'), join(link, 'new', 'details.json'), later]) expect((await lab('--details', through)).exit, through).toBe(2);
    expect(readdirSync(repo)).toEqual(['.git']);
  });
});

describe('the round is refused, and writes nothing,', () => {
  it.each<[string, string[], RegExp]>([
    ['live, with its recording in a repository', ['--cards', LAB, '--template', FIRST, '--driver', 'claude-code', '--record', join(LAB, 'rec.json')], /inside the git checkout/],
    ['in another mode', ['--cards', LAB, '--driver', `recorded:${FIRST}`, '--modes', 'scratch'], /--modes ask/],
    ['with a flag that starts an app', ['--cards', LAB, '--driver', `recorded:${FIRST}`, '--schema-masking', 'off'], /--schema-masking/],
  ])('%s', async (_what, flags, why) => {
    const r = await round(...flags);
    expect([r.exit, r.files]).toEqual([2, []]);
    expect(r.said).toMatch(why);
  });

  it('where a card of the directory is refused, unless the cards to run are named', async () => {
    const dir = cardOf(GOOD);
    write(join(dir, 'broken.json'), { ...CARD, id: 'broken', app: {} });
    const flags = ['--cards', dir, '--driver', `recorded:${FIRST}`];
    expect((await round(...flags)).exit).toBe(2);
    expect((await round(...flags, '--only', 'lab_questions')).exit).toBe(0);
  });

  it('beside a scenario card', async () => {
    const dir = cardOf(GOOD);
    cpSync(fileURLToPath(new URL('../../../../../docs/qa/scenarios/leave_balances.json', import.meta.url)), join(dir, 'leave_balances.json'));
    const r = await round('--cards', dir, '--driver', `recorded:${FIRST}`);
    expect([r.exit, r.files]).toEqual([2, []]);
  });

  it('over the build of another app', async () => {
    const build = (namespace: string) => write(join(tmp(), 'objectstack.json'), { manifest: { id: 'x', namespace } });
    await expect(lab('--template', build('crm'))).rejects.toThrow('not the build of this app');
    expect(JSON.parse((await lab('--template', build('lab'))).text).template.sha256).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('the client', () => {
  const turn = (rawNames: Array<string | undefined>, meta: object = {}, over: object = {}) =>
    ({ replyText: '', toolCalls: rawNames.map((rawName) => ({ name: 'x', rawName, input: {}, output: 'ok', ...over })), meta: { mcpServers: [{ name: 'app', status: 'connected' }], ...meta } }) as unknown as ParsedTurn;

  it('had the tools of the app, and its own that bring no data', () => {
    expect(otherToolOf(turn(['ToolSearch', 'mcp__app__query_dataset']), false)).toBeUndefined();
    expect(otherToolOf(turn(['Skill', 'mcp__app__query_dataset']), true)).toBeUndefined();
    expect(otherToolOf(turn(['Bash'], {}, { isError: true }), false)).toBeUndefined(); // refused: it brought nothing
  });
  it('had another tool or server', () => {
    expect(otherToolOf(turn(['Bash', 'mcp__app__query_dataset']), false)?.names).toEqual(['Bash']);
    expect(otherToolOf(turn(['Skill']), false)?.names).toEqual(['Skill']);
    expect(otherToolOf(turn(['mcp__crm__query']), false)?.names).toEqual(['mcp__crm__query']);
    expect(otherToolOf(turn([], { mcpServers: [{ name: 'app' }, { name: 'mail' }] }), false)?.names).toEqual(['mail']);
    expect(otherToolOf(turn([undefined]), false)).toBeDefined();
  });

  it('is told the fixed day, the question’s own before the card’s, and never the day of the run', () => {
    const q = CARD.run.questions[0]!;
    expect(appQuestionPrompt(CARD, q, { language: 'en' } as never)).toContain('Today is 2026-03-31.');
    expect(appQuestionPrompt(CARD, { ...q, asOf: '2026-04-15' })).toContain('Today is 2026-04-15.');
    expect(appQuestionPrompt({ ...CARD, asOf: undefined }, q)).not.toContain('Today');
  });
});
