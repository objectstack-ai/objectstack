// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A live round over an app card: the setup is a real command of the card's
 * directory and every file is a real file; the server and the client are
 * stand-ins (the real boot is a command of the README's, not of this suite:
 * it installs the platform's packages). Every key here is made up.
 */

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { readAppCard } from '../../src/app-card.js';
import { appRoundRefusal, FilteredDriver, runAppRound, type LiveRound } from '../../src/runner/app-round.js';
import type { AppHarness } from '../../src/runner/app.js';
import { parseArgs } from '../../src/runner/cli.js';
import { SecretFilter } from '../../src/runner/secrets.js';
import { RecordedDriver, type AgentDriver, type AskTask } from '../../src/runner/driver.js';

const LAB = fileURLToPath(new URL('../fixtures/app-lab', import.meta.url));
const CARD = JSON.parse(readFileSync(join(LAB, 'lab_questions.json'), 'utf8'));
const BUILD = join(LAB, 'app', 'objectstack.json');
const ADMIN = { email: 'admin@lab.test', password: 'pass/"word"-of-the-admin' };
const ADMIN_KEY = 'osk_ADMINxxxxxxxxxxxxxxxxxxxxxxxxxx';
/** What the setups below hand out. */
const KEY = { lab_lead: 'osk_LEADxxxxxxxxxxxxxxxxxxxxxxxxxxx', technician: 'osk_TECHxxxxxxxxxxxxxxxxxxxxxxxxxxx' };
const OWNER: Record<string, string> = { [KEY.lab_lead]: 'u1', [KEY.technician]: 'u2', [ADMIN_KEY]: 'u0' };

const loadAppCard = (file: string) => readAppCard(file, 'f'.repeat(64), JSON.parse(readFileSync(file, 'utf8')), undefined, (at, why) => expect.fail(`${at.join('.')}: ${why}`))!;
const tmp = () => mkdtempSync(join(tmpdir(), 'app-live-'));
const GOOD = `write(${JSON.stringify({ people: { lab_lead: { apiKey: KEY.lab_lead }, technician: { apiKey: KEY.technician } } })});`;

/** The client: what it was asked, and a reply that tells its key wherever it can. */
class Teller implements AgentDriver {
  readonly asked: AskTask[] = [];
  constructor(private readonly dies = false) {}
  info() {
    return { driver: 'stand-in' } as ReturnType<AgentDriver['info']>;
  }
  author(): never {
    throw new Error('no');
  }
  async ask(task: AskTask) {
    this.asked.push(task);
    const line = `Authorization: Bearer ${task.mcp.apiKey}`;
    if (this.dies && task.step === 'spend_march') throw new Error(`POST ${task.mcp.url}?key=${task.mcp.apiKey} failed; ${JSON.stringify(ADMIN)}`);
    return {
      replyText: `1,284 samples. ${line}`,
      toolCalls: [{ name: 'query_dataset', rawName: 'mcp__app__query_dataset', input: { [task.mcp.apiKey]: line }, output: JSON.stringify({ echoed: JSON.stringify({ line }) }) }],
      meta: { resultSubtype: 'success', process: { exit: 0, stderrTail: `> ${line}` }, mcpServers: [{ name: 'app', status: 'connected' }] },
    } as unknown as Awaited<ReturnType<AgentDriver['ask']>>;
  }
}

/** One live round whose setup is the script `setup`, with a server that owns the keys as `owner` says. */
async function live(setup: string, o: { owner?: Record<string, string>; client?: Teller; flags?: string[]; app?: Partial<AppHarness>; boot?: () => never; minutes?: number; scaffoldExit?: number } = {}) {
  const dir = tmp();
  mkdirSync(join(dir, 'qa'));
  writeFileSync(join(dir, 'qa', 'setup.mjs'), `import { readFileSync, writeFileSync, statSync } from 'node:fs';\nconst input = JSON.parse(readFileSync(0, 'utf8'));\nconst write = (v) => writeFileSync(input.answerFile, JSON.stringify(v));\n${setup}\n`);
  writeFileSync(join(dir, 'qa', 'lab_questions.json'), JSON.stringify({ ...CARD, app: { ...CARD.app, setup: { command: ['node', 'setup.mjs'], timeoutMinutes: o.minutes ?? 1 } } }));
  const client = o.client ?? new Teller();
  const [out, record, details] = [join(dir, 'out'), join(dir, 'rec.json'), join(dir, 'details.json')];
  const server = { started: 0, stopped: 0, artifact: undefined as string | undefined };
  const said: string[] = [];
  const owner = o.owner ?? OWNER;
  const harness = {
    baseUrl: 'http://app.test', mcpUrl: 'http://app.test/api/v1/mcp',
    signInAdmin: async () => {}, adminUserId: () => 'u0', adminApiKey: async () => ADMIN_KEY,
    keyOwner: async (k: string) => (k in owner ? { opens: true, ...(owner[k] ? { userId: owner[k] } : {}) } : { opens: false }),
    ...o.app,
  } as unknown as AppHarness;
  const round: LiveRound = {
    admin: ADMIN,
    packages: () => ({ source: 'published', versions: ['1.0.0'] }),
    ops: {
      scaffold: async () => ({ dir, result: { exit: o.scaffoldExit ?? 0, tail: 'npm said so' } }) as never,
      boot: async (_dir, options) => {
        server.started++;
        server.artifact = options?.artifact;
        o.boot?.();
        return { url: harness.baseUrl, stop: async () => void server.stopped++ } as never;
      },
      harness: () => harness,
    },
  };
  const args = parseArgs(['--modes', 'ask', '--template', BUILD, '--record', record, '--details', details, ...(o.flags ?? [])]);
  const exit = await runAppRound([loadAppCard(join(dir, 'qa', 'lab_questions.json'))], client, args, { outDir: out, live: round, log: (l) => void said.push(l) });
  const read = (f: string) => (existsSync(f) ? readFileSync(f, 'utf8') : '');
  const result = read(join(out, readdirSync(out)[0]!));
  return { dir, exit, client, server, said: said.join('\n'), result, record, details, everything: [said.join('\n'), result, read(record), read(details)] };
}

describe('the app is set up, and asked as its people', () => {
  it('each question with its own person’s key, on the app’s built file, for the fixed day', async () => {
    const r = await live(`${GOOD}
      writeFileSync('seen.json', JSON.stringify({ input, argv: process.argv, env: Object.values(process.env), mode: statSync(input.answerFile).mode & 0o777 }));`);
    expect(r.client.asked.map((t) => [t.step, t.mcp.apiKey === KEY[t.persona as keyof typeof KEY], t.mcp.url])).toEqual(CARD.run.questions.map((q: { id: string }) => [q.id, true, 'http://app.test/api/v1/mcp']));
    expect(r.server).toEqual({ started: 1, stopped: 1, artifact: BUILD });
    expect(JSON.parse(r.result).scorecard.modes[0].first.app.total).toBe(6);

    // The setup ran in the card's directory and read the keys on stdin alone.
    const seen = JSON.parse(readFileSync(join(r.dir, 'qa', 'seen.json'), 'utf8'));
    expect(seen.input).toEqual({ baseUrl: 'http://app.test', admin: { ...ADMIN, apiKey: ADMIN_KEY }, today: '2026-03-31', people: ['lab_lead', 'technician'], answerFile: seen.input.answerFile });
    expect(JSON.stringify([seen.argv, seen.env])).not.toMatch(/osk_ADMIN|of-the-admin/);
    expect(seen.mode).toBe(0o600);
    expect(existsSync(seen.input.answerFile)).toBe(false);
    expect(existsSync(join(seen.input.answerFile, '..'))).toBe(false);
  });

  it('and the recording it kept is judged alike, with no app', async () => {
    const r = await live(GOOD);
    const out = tmp();
    await runAppRound([loadAppCard(join(r.dir, 'qa', 'lab_questions.json'))], RecordedDriver.fromFile(r.record), parseArgs(['--modes', 'ask', '--cards', r.dir, '--driver', `recorded:${r.record}`]), { outDir: out, log: () => {} });
    const verdicts = (text: string) => JSON.parse(text).results;
    expect(verdicts(readFileSync(join(out, readdirSync(out)[0]!), 'utf8'))).toEqual(verdicts(r.result));
  });
});

describe('no key and no password is kept', () => {
  const told = /osk_(?:LEAD|TECH|ADMIN|MADE)|of-the-admin/;

  it('of a client that writes its key into its reply, its calls, their answers and its log', async () => {
    const r = await live(GOOD);
    for (const text of r.everything) expect(text).not.toMatch(told);
    expect(readFileSync(r.record, 'utf8')).toContain('[key of lab_lead]');
    expect(readFileSync(r.details, 'utf8')).toContain('Bearer [key of technician]');
    for (const f of [r.record, r.details]) expect(statSync(f).mode & 0o777).toBe(0o600);
  });

  it('of a client that dies with its key in the message; the other turns are kept', async () => {
    const r = await live(GOOD, { client: new Teller(true) });
    for (const text of r.everything) expect(text).not.toMatch(told);
    expect(r.result).toContain('the client failed instead of answering');
    expect(readFileSync(r.details, 'utf8')).toContain('failed; ');
    expect(r.client.asked).toHaveLength(6);
  });

  it('and they are out before a turn is recorded or judged, not only when it is written', async () => {
    const filter = new SecretFilter();
    filter.add(KEY.lab_lead, 'lab_lead');
    filter.add(ADMIN.password, 'administrator');
    const ask = (step: string, client: Teller) => new FilteredDriver(client, filter).ask({ step, mcp: { url: 'u', apiKey: KEY.lab_lead } } as AskTask);
    expect(JSON.stringify(await ask('samples_march', new Teller()))).not.toMatch(told);
    await expect(ask('spend_march', new Teller(true))).rejects.toSatisfy((e: Error) => /failed/.test(e.message) && !told.test(`${e.message}${e.stack}`));
  });

  it('of a setup whose output is cut in the middle of a key', async () => {
    // The runner keeps the last 8,000 characters: here they start at the key's second one.
    const r = await live(`${GOOD}\nprocess.stdout.write(${JSON.stringify(KEY.lab_lead)} + 'z'.repeat(8_000 - ${KEY.lab_lead.length - 1}), () => process.exit(7));`);
    expect(r.said).toContain('nothing asked: the setup exited 7\n[key of lab_lead]zzz');
    for (const text of r.everything) expect(text).not.toContain(KEY.lab_lead.slice(4));
  });

  it('of a setup that prints them', async () => {
    const r = await live(`${GOOD}\nconsole.log(JSON.stringify({ input }), ${JSON.stringify(KEY.lab_lead)});\nconsole.error('osk_MADExxxxxxxxxxxxxxxxxxxxxxxx of nobody');\nprocess.exit(7);`);
    expect(r.exit).toBe(3);
    for (const text of r.everything) expect(text).not.toMatch(told);
    expect(r.said).toContain('[key of lab_lead]');
  });
});

describe('nothing is asked, the round says why and exits 3', () => {
  const answer = (people: object) => `write(${JSON.stringify({ people })});`;
  const both = { lab_lead: { apiKey: KEY.lab_lead }, technician: { apiKey: KEY.technician } };
  it.each<[string, string, Parameters<typeof live>[1], RegExp]>([
    ['the setup fails', `${GOOD}\nprocess.exit(7);`, {}, /the setup exited 7/],
    ['the setup does not end', `${GOOD}\nsetInterval(() => {}, 1000);`, { minutes: 0.02 }, /did not end within 0\.02 min/],
    ['the setup writes no answer', '', {}, /wrote no answer/],
    ['the answer is no JSON', "writeFileSync(input.answerFile, 'done');", {}, /wrote no answer/],
    ['the answer holds more than keys', `write({ people: ${JSON.stringify(both)}, note: 1 });`, {}, /wrote no answer/],
    ['a person has no key', answer({ lab_lead: both.lab_lead }), {}, /no key for technician/],
    ['a key is for nobody on the card', answer({ ...both, guest: { apiKey: 'osk_GUESTxxxxxxxxxxxxxxxxx' } }), {}, /does not name/],
    ['a key does not open the door', GOOD, { owner: { [KEY.lab_lead]: 'u1' } }, /key of technician does not open/],
    ['a key has no owner on the server', GOOD, { owner: { ...OWNER, [KEY.technician]: '' } }, /no owner for the key of technician/],
    ['a key is the administrator’s', answer({ ...both, technician: { apiKey: ADMIN_KEY } }), {}, /key of technician is the administrator's/],
    ['two people share one key', answer({ ...both, technician: both.lab_lead }), {}, /lab_lead and technician share one user/],
    ['two keys are of one user', GOOD, { owner: { ...OWNER, [KEY.technician]: 'u1' } }, /share one user/],
    ['the administrator cannot sign in', GOOD, { app: { signInAdmin: async () => { throw new Error('401'); } } }, /answered the administrator with an error/],
    ['the app does not start', GOOD, { boot: () => { throw new Error('port taken'); } }, /did not start from its built file/],
    ['the host is not there', GOOD, { scaffoldExit: 1 }, /blank host project could not be created/],
  ])('when %s', async (_when, setup, o, why) => {
    const r = await live(setup, o);
    expect(r.exit).toBe(3);
    expect(r.client.asked).toEqual([]);
    expect(r.said).toMatch(why);
    const { results } = JSON.parse(r.result);
    expect(results).toHaveLength(6);
    for (const x of results) expect(x).toMatchObject({ verdict: 'not_measured', notMeasured: expect.stringMatching(why) });
    expect(r.server.stopped).toBe(o?.boot || o?.scaffoldExit ? 0 : 1);
  }, 30_000);
});

describe('a live round is refused', () => {
  const card = loadAppCard(join(LAB, 'lab_questions.json'));
  const why = (flags: string[], apps = [card]) => appRoundRefusal(parseArgs(['--modes', 'ask', ...flags]), apps);
  it('without a setup, or to keep a recording in a repository', () => {
    expect(why(['--template', BUILD])).toBeUndefined();
    expect(why(['--template', BUILD], [{ ...card, card: { ...card.card, app: { namespace: 'lab' } } }])).toMatch(/app\.setup/);
    expect(why(['--template', BUILD, '--record', join(LAB, 'rec.json')])).toMatch(/--record .*inside the git checkout/);
  });
});
