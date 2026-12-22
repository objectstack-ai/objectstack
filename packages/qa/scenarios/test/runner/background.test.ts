// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `run-scenarios background` (`src/runner/background.ts`, `background-card.ts`)
 * against a stand-in target: a `fetch` that answers the published wire
 * (`AiAgentRunsResponseSchema`, the data and meta doors) from a script, so no
 * round reaches a real environment, no model is called and no AI allowance is
 * spent. The replay half reads back what the recording half saved.
 */

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { AiAgentRunsResponseSchema } from '@objectstack/spec/api';

import {
  backgroundMain,
  loadBackgroundCards,
  renderBackgroundTable,
  cardTotals,
  listBackgroundRuns,
  LiveWire,
  parseBackgroundArgs,
  RecordingWire,
  ReplayWire,
  runBackgroundCard,
  targetFromEnv,
  CREDITS_NOT_MEASURED,
  TOKENS_NOT_MEASURED,
  type RoundOptions,
  type Target,
  type Wire,
} from '../../src/runner/background.js';
import { gradeBackgroundValue, normaliseLabel, parseBackgroundCard, type BackgroundCard } from '../../src/runner/background-card.js';
import { NOTHING_MEASURED_EXIT } from '../../src/runner/orchestrate.js';

const LABEL_CARD = {
  id: 'ticket_classify_fixture',
  title: { zh: '工单分类（测试）', en: 'Ticket classify (fixture)' },
  origin: 'generic',
  provenance: 'Test fixture.',
  agent: { name: 'ticket_classifier', object: 'support_ticket', field: 'ai_category', on: 'create' },
  grader: 'label',
  labels: ['billing', 'technical', 'account'],
  cases: [
    { id: 'invoice', record: { subject: 'Charged twice', description: 'My card was charged twice this month.' }, label: 'billing' },
    { id: 'sync', record: { subject: 'Sync times out', description: 'The nightly sync fails with a timeout.' }, label: 'technical' },
  ],
};

const SUMMARY_CARD = {
  id: 'ticket_summary_fixture',
  title: { zh: '工单摘要（测试）', en: 'Ticket summary (fixture)' },
  origin: 'generic',
  provenance: 'Test fixture.',
  agent: { name: 'ticket_summarizer', object: 'support_ticket', field: 'ai_summary', on: 'create' },
  grader: 'summary',
  cases: [
    {
      id: 'refund',
      record: { subject: 'Refund not received', description: 'I returned the order two weeks ago and have no refund.' },
      mustMention: [['refund', '退款'], ['return', 'returned']],
      mustNotMention: ['password'],
      maxChars: 120,
    },
  ],
};

function cardOf(raw: unknown, id: string): BackgroundCard {
  const parsed = parseBackgroundCard(`${id}.json`, JSON.stringify(raw));
  expect(parsed.refusals).toEqual([]);
  return parsed.card!;
}

// ── A stand-in target ──────────────────────────────────────────────────────

/** How the stand-in answers the run of the n-th record created (in creation order). */
interface Script {
  status: 'succeeded' | 'failed' | 'skipped' | 'never' | 'stuck';
  value?: string;
  durationMs?: number;
  skipReason?: string;
  /** Runs-list reads that still show the run as running before it ends. */
  runningReads?: number;
  writeBack?: 'written' | 'none' | 'refused';
  /** The counts the producer stamps at run end; left out, the row carries none (an older producer). */
  usage?: { promptTokens?: number; completionTokens?: number; totalTokens?: number; creditsUsed?: number };
}

interface StandIn {
  fetchImpl: typeof fetch;
  calls: Array<{ method: string; path: string; headers: Record<string, string>; body?: string }>;
  deleted: string[];
}

function standIn(opts: {
  agent: { name: string; object: string; field: string; on: string; active?: boolean };
  scripts: Script[];
  aiServed?: boolean;
  password?: string;
}): StandIn {
  const calls: StandIn['calls'] = [];
  const deleted: string[] = [];
  const records = new Map<string, Record<string, unknown>>();
  const runs: Array<{ recordId: string; script: Script; reads: number; n: number }> = [];
  let created = 0;
  const json = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ method, path: url.pathname + url.search, headers, ...(init?.body ? { body: String(init.body) } : {}) });
    const authed = headers.cookie === 'os.session=s3cret-session' || headers['x-api-key'] === 'key-xyz';
    if (url.pathname === '/api/v1/auth/sign-in/email') {
      const b = JSON.parse(String(init?.body)) as { password?: string };
      if (b.password !== (opts.password ?? 'pw-123')) return json(401, { success: false, error: { code: 'UNAUTHENTICATED', message: 'bad' } });
      return json(200, { token: 'session-token-abc', user: { id: 'u1' } }, { 'set-cookie': 'os.session=s3cret-session; Path=/; HttpOnly' });
    }
    if (!authed) return json(401, { success: false, error: { code: 'UNAUTHENTICATED', message: 'sign in' } });
    if (url.pathname === `/api/v1/meta/agent/${opts.agent.name}`) {
      return json(200, { type: 'agent', name: opts.agent.name, item: { name: opts.agent.name, instructions: 'Classify the ticket.', model: { model: 'stand-in' }, writeBack: { object: opts.agent.object, field: opts.agent.field }, trigger: { on: opts.agent.on }, ...(opts.agent.active === false ? { active: false } : {}) } });
    }
    if (url.pathname === `/api/v1/ai/agents/${opts.agent.name}/runs`) {
      if (opts.aiServed === false) return json(501, { success: false, error: { code: 'NOT_IMPLEMENTED', message: 'AI is not served by this deployment' } });
      const listed = runs
        .filter((r) => r.script.status !== 'never')
        .map((r) => {
          r.reads++;
          const running = r.script.status === 'stuck' || r.reads <= (r.script.runningReads ?? 0);
          const ended = r.script.status as 'succeeded' | 'failed' | 'skipped';
          return {
            id: `run_${r.n}`,
            agentName: opts.agent.name,
            version: 'published',
            object: opts.agent.object,
            recordId: r.recordId,
            field: opts.agent.field,
            trigger: 'record_create',
            startedAt: '2026-12-20T15:00:00.000Z',
            dryRun: false,
            ...(running
              ? { status: 'running', writeBack: 'none' }
              : {
                  status: ended,
                  endedAt: '2026-12-20T15:00:05.000Z',
                  ...(ended !== 'skipped' && r.script.durationMs !== undefined ? { durationMs: r.script.durationMs } : {}),
                  writeBack: r.script.writeBack ?? (ended === 'succeeded' ? 'written' : 'none'),
                  ...(ended === 'failed' ? { error: { code: 'INTERNAL_ERROR', message: 'The model call failed.' } } : {}),
                  ...(ended === 'skipped' ? { skipReason: r.script.skipReason ?? 'paused' } : {}),
                  ...(r.script.usage ?? {}),
                }),
          };
        })
        .reverse();
      const data = { runs: listed };
      expect(AiAgentRunsResponseSchema.safeParse(data).success).toBe(true);
      return json(200, { success: true, data });
    }
    const obj = `/api/v1/data/${opts.agent.object}`;
    if (url.pathname === obj && method === 'POST') {
      const id = `rec_${++created}`;
      const record: Record<string, unknown> = { id, ...(JSON.parse(String(init?.body)) as Record<string, unknown>) };
      records.set(id, record);
      const script = opts.scripts[created - 1] ?? { status: 'never' };
      runs.push({ recordId: id, script, reads: 0, n: created });
      if (script.status === 'succeeded' && (script.writeBack ?? 'written') === 'written') record[opts.agent.field] = script.value;
      return json(201, { object: opts.agent.object, id, record });
    }
    if (url.pathname.startsWith(`${obj}/`)) {
      const id = decodeURIComponent(url.pathname.slice(obj.length + 1));
      if (method === 'GET') return records.has(id) ? json(200, { object: opts.agent.object, id, record: records.get(id) }) : json(404, { error: 'not found', code: 'RECORD_NOT_FOUND' });
      if (method === 'DELETE') {
        deleted.push(id);
        records.delete(id);
        return json(200, { object: opts.agent.object, id, deleted: true });
      }
    }
    return json(404, { success: false, error: { code: 'ROUTE_NOT_FOUND', message: url.pathname } });
  }) as typeof fetch;
  return { fetchImpl, calls, deleted };
}

const TARGET: Target = { baseUrl: 'https://target.example.test', auth: { email: 'admin@target.example.test', password: 'pw-123' } };

function roundOpts(over: Partial<RoundOptions> = {}): RoundOptions {
  return {
    repeats: 1,
    maxPolls: 5,
    pollMs: 1000,
    keepRecords: false,
    sleep: async () => {},
    wireKind: 'live',
    now: () => new Date('2026-12-20T15:00:00.000Z'),
    log: () => {},
    ...over,
  };
}

async function signedInWire(s: StandIn): Promise<LiveWire> {
  const wire = new LiveWire(TARGET, s.fetchImpl);
  const r = await wire.send('POST', '/api/v1/auth/sign-in/email', { email: 'admin@target.example.test', password: 'pw-123' });
  expect(r.status).toBe(200);
  return wire;
}

// ── The card ───────────────────────────────────────────────────────────────

describe('background card', () => {
  it('parses a label card and a summary card', () => {
    expect(cardOf(LABEL_CARD, LABEL_CARD.id).grader).toBe('label');
    expect(cardOf(SUMMARY_CARD, SUMMARY_CARD.id).grader).toBe('summary');
  });

  it('refuses a gold label outside the labels, a case that sets the graded field, an update-only trigger and an id off its file name', () => {
    const bad = {
      ...LABEL_CARD,
      agent: { ...LABEL_CARD.agent, on: 'update' },
      cases: [
        { id: 'a', record: { subject: 'x', ai_category: 'billing' }, label: 'billing' },
        { id: 'b', record: { subject: 'y' }, label: 'shipping' },
      ],
    };
    const r = parseBackgroundCard(`${LABEL_CARD.id}.json`, JSON.stringify(bad));
    const paths = r.refusals.map((x) => x.path);
    expect(paths).toContain('agent.on');
    expect(paths).toContain('cases.0.record.ai_category');
    expect(paths).toContain('cases.1.label');
    const renamed = parseBackgroundCard('other_name.json', JSON.stringify(LABEL_CARD));
    expect(renamed.refusals).toEqual([expect.objectContaining({ path: 'id' })]);
  });
});

describe('background grading', () => {
  it('label: compares the normalised value with the gold label, and names what was written when it differs', () => {
    const card = cardOf(LABEL_CARD, LABEL_CARD.id);
    expect(normaliseLabel(' "Billing." ')).toBe('billing');
    expect(normaliseLabel('「Billing」')).toBe('billing');
    expect(gradeBackgroundValue(card, 'invoice', 'Billing')).toMatchObject({ pass: true, score: 1 });
    const miss = gradeBackgroundValue(card, 'invoice', 'billing and account');
    expect(miss.pass).toBe(false);
    expect(miss.checks[0]!.detail).toContain('billing and account');
  });

  it('summary: one check per mention group, one per forbidden term and one for the length; the score is the share met', () => {
    const card = cardOf(SUMMARY_CARD, SUMMARY_CARD.id);
    expect(gradeBackgroundValue(card, 'refund', 'Customer returned the order; refund still missing.')).toMatchObject({ pass: true, score: 1 });
    expect(gradeBackgroundValue(card, 'refund', '客户两周前已 returned，仍未收到退款。').pass).toBe(true);
    const partial = gradeBackgroundValue(card, 'refund', `Refund pending, reset the password. ${'x'.repeat(120)}`);
    expect(partial.checks.map((c) => [c.name, c.pass])).toEqual([
      ['mentions:1', true],
      ['mentions:2', false],
      ['omits:password', false],
      ['length', false],
    ]);
    expect(partial.score).toBe(0.25);
  });
});

// ── The target ─────────────────────────────────────────────────────────────

describe('background target', () => {
  it('reads the target from the environment only, and its refusals never echo a value', () => {
    expect(targetFromEnv({})).toEqual({ refusal: expect.stringContaining('OS_SCENARIOS_TARGET_URL') });
    const both = targetFromEnv({ OS_SCENARIOS_TARGET_URL: 'https://t.test', OS_SCENARIOS_TARGET_API_KEY: 'key-xyz', OS_SCENARIOS_TARGET_EMAIL: 'a@b.test', OS_SCENARIOS_TARGET_PASSWORD: 'pw-123' });
    expect('refusal' in both && both.refusal).not.toMatch(/key-xyz|pw-123|a@b\.test/);
    expect(targetFromEnv({ OS_SCENARIOS_TARGET_URL: 'https://t.test/', OS_SCENARIOS_TARGET_API_KEY: 'key-xyz' })).toEqual({ baseUrl: 'https://t.test', auth: { apiKey: 'key-xyz' } });
    expect(targetFromEnv({ OS_SCENARIOS_TARGET_URL: 'https://t.test', OS_SCENARIOS_TARGET_EMAIL: 'a@b.test' })).toEqual({ refusal: expect.stringContaining('OS_SCENARIOS_TARGET_PASSWORD') });
  });

  it('parses its flags and refuses the ones that cannot hold', () => {
    expect(parseBackgroundArgs([])).toMatchObject({ repeats: 3, timeoutSec: 180, pollSec: 3, keepRecords: false });
    expect(() => parseBackgroundArgs(['--repeats', '0'])).toThrow(/whole number above 0/);
    expect(() => parseBackgroundArgs(['--wire', 'live'])).toThrow(/recorded:FILE/);
    expect(() => parseBackgroundArgs(['--poll', '10', '--timeout', '5'])).toThrow(/longer than --timeout/);
    expect(() => parseBackgroundArgs(['--wire', 'recorded:x.json', '--record-wire', 'y.json'])).toThrow(/reaches no target/);
  });
});

// ── One card against the stand-in ──────────────────────────────────────────

describe('background fixture', () => {
  it('grades a written value, fails a failed run, and leaves a skipped, unlisted or unfinished run not measured', async () => {
    const card = cardOf(LABEL_CARD, LABEL_CARD.id);
    const s = standIn({
      agent: LABEL_CARD.agent,
      scripts: [
        { status: 'succeeded', value: 'Billing', durationMs: 4100, runningReads: 2, usage: { promptTokens: 900, completionTokens: 100, totalTokens: 1000, creditsUsed: 1.2 } },
        { status: 'failed', durationMs: 900, usage: { promptTokens: 450, completionTokens: 50, totalTokens: 500, creditsUsed: 0.4 } },
        { status: 'skipped', skipReason: 'paused' },
        { status: 'never' },
        { status: 'stuck' },
        { status: 'succeeded', value: 'account', durationMs: 3000 },
      ],
    });
    const wire = await signedInWire(s);
    const rec = await runBackgroundCard(wire, card, 'sha', roundOpts({ repeats: 3 }));
    expect(rec.notMeasured).toBeUndefined();
    expect(rec.agent).toMatchObject({ name: 'ticket_classifier', model: 'stand-in' });
    expect(rec.agent.definitionSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(rec.cases.map((c) => [c.case, c.repeat, c.outcome])).toEqual([
      ['invoice', 1, 'graded'],
      ['sync', 1, 'failed'],
      ['invoice', 2, 'not_measured'],
      ['sync', 2, 'not_measured'],
      ['invoice', 3, 'not_measured'],
      ['sync', 3, 'graded'],
    ]);
    expect(rec.cases[0]).toMatchObject({ value: 'Billing', grade: { pass: true }, run: { status: 'succeeded', durationMs: 4100, promptTokens: 900, completionTokens: 100, totalTokens: 1000, creditsUsed: 1.2 } });
    // The last run comes from a producer that stamps no counts: absent, never 0.
    expect(rec.cases[5]!.run).not.toHaveProperty('totalTokens');
    expect(rec.cases[5]!.run).not.toHaveProperty('creditsUsed');
    expect(rec.cases[2]!.reason).toContain('paused');
    expect(rec.cases[3]!.reason).toContain('no background run');
    expect(rec.cases[4]!.reason).toContain('still running');
    expect(rec.cases[5]).toMatchObject({ grade: { pass: false } });
    expect(rec.totals).toEqual({
      ended: 3,
      graded: 2,
      passed: 1,
      notMeasured: 3,
      meanScore: 1 / 3,
      medianDurationMs: 3000,
      maxDurationMs: 4100,
      // A failed run spent its tokens too; the run that carries none is counted out, not as 0.
      tokens: { measured: true, runs: 2, of: 3, total: 1500, prompt: 1350, completion: 150 },
      credits: { measured: true, runs: 2, of: 3, used: 1.6 },
    });
    // Every record the round created is deleted again.
    expect(s.deleted).toEqual(['rec_1', 'rec_2', 'rec_3', 'rec_4', 'rec_5', 'rec_6']);
  });

  it('keeps the records with keepRecords, and a run that succeeded writing nothing is a failure', async () => {
    const card = cardOf(SUMMARY_CARD, SUMMARY_CARD.id);
    const s = standIn({ agent: SUMMARY_CARD.agent, scripts: [{ status: 'succeeded', writeBack: 'none', durationMs: 10 }] });
    const rec = await runBackgroundCard(await signedInWire(s), card, 'sha', roundOpts({ keepRecords: true }));
    expect(rec.cases[0]).toMatchObject({ outcome: 'failed', reason: expect.stringContaining('wrote nothing') });
    expect(s.deleted).toEqual([]);
  });

  it('stops before creating anything when the target serves no agent runs, or holds the agent with another write-back or trigger', async () => {
    const card = cardOf(LABEL_CARD, LABEL_CARD.id);
    const off = standIn({ agent: LABEL_CARD.agent, scripts: [], aiServed: false });
    const a = await runBackgroundCard(await signedInWire(off), card, 'sha', roundOpts());
    expect(a.notMeasured).toContain('serves no agent runs');
    expect(off.calls.some((c) => c.method === 'POST' && c.path.startsWith('/api/v1/data/'))).toBe(false);

    const other = standIn({ agent: { ...LABEL_CARD.agent, field: 'notes' }, scripts: [] });
    const b = await runBackgroundCard(await signedInWire(other), card, 'sha', roundOpts());
    expect(b.notMeasured).toContain('support_ticket.notes');

    const inactive = standIn({ agent: { ...LABEL_CARD.agent, active: false }, scripts: [] });
    expect((await runBackgroundCard(await signedInWire(inactive), card, 'sha', roundOpts())).notMeasured).toContain('inactive');
    expect(cardTotals([])).toMatchObject({ ended: 0, tokens: TOKENS_NOT_MEASURED, credits: CREDITS_NOT_MEASURED });
  });
});

// ── A host newer than this runner ──────────────────────────────────────────

describe('background runs list from a newer host', () => {
  const NEWER = 'word_from_a_newer_host';
  const base = { agentName: 'ticket_classifier', version: 'published', object: 'support_ticket', recordId: 'rec_1', field: 'ai_category', trigger: 'record_create', startedAt: '2026-12-20T15:00:00.000Z', endedAt: '2026-12-20T15:00:05.000Z', dryRun: false, writeBack: 'none' };
  const failed = (error: Record<string, unknown>, over: Record<string, unknown> = {}) => ({ ...base, id: 'run_f', status: 'failed', error: { code: 'INTERNAL_ERROR', message: 'The model refused the request.', ...error }, ...over });
  const skipped = (skipReason: unknown) => ({ ...base, id: 'run_s', status: 'skipped', skipReason });
  const read = (...runs: unknown[]) => listBackgroundRuns({ send: async () => ({ status: 200, body: { success: true, data: { runs } } }) }, 'ticket_classifier');

  it('drops a failure word and a skip word it does not know, keeps the message, and keeps the words it knows', async () => {
    const r = await read(failed({ reason: NEWER }), skipped(NEWER), failed({ reason: 'rounds_exhausted' }), skipped('paused'));
    if ('refusal' in r) throw new Error(r.refusal);
    expect(r.runs[0]!.error).toEqual({ code: 'INTERNAL_ERROR', message: 'The model refused the request.' });
    expect(r.runs[1]).toMatchObject({ status: 'skipped' });
    expect(r.runs[1]).not.toHaveProperty('skipReason');
    expect(r.runs[2]!.error!.reason).toBe('rounds_exhausted');
    expect(r.runs[3]!.skipReason).toBe('paused');
  });

  it('still reports every other member off the published schema', async () => {
    const off: Array<[string, unknown]> = [
      ['runs.0.error.reason', failed({ reason: 7 })],
      ['runs.0.error.code', failed({ code: 7, reason: NEWER })],
      ['runs.0.writeBack', failed({ reason: NEWER }, { writeBack: 'elsewhere' })],
      ['runs.0.skipReason', skipped(7)],
      // A word on a run of another status is not the newer-host case.
      ['runs.0.skipReason', failed({}, { skipReason: NEWER })],
    ];
    for (const [path, run] of off) {
      expect(await read(run), path).toEqual({ refusal: expect.stringContaining(path), aiNotServed: false });
    }
  });

  it('a run that failed with an unknown word is still a failed case, and one skipped with an unknown word is still not measured', async () => {
    const card = cardOf(LABEL_CARD, LABEL_CARD.id);
    const s = standIn({ agent: LABEL_CARD.agent, scripts: [{ status: 'failed', durationMs: 900 }, { status: 'skipped' }] });
    const inner = await signedInWire(s);
    const newer: Wire = {
      send: async (method, path, body) => {
        const answer = await inner.send(method, path, body);
        for (const run of (answer.body as { data?: { runs?: Array<Record<string, unknown>> } } | null)?.data?.runs ?? []) {
          if (run.status === 'failed') run.error = { ...(run.error as object), reason: NEWER };
          if (run.status === 'skipped') run.skipReason = NEWER;
        }
        return answer;
      },
    };
    const rec = await runBackgroundCard(newer, card, 'sha', roundOpts());
    expect(rec.cases[0]).toMatchObject({ outcome: 'failed', grade: { pass: false, score: 0 }, run: { status: 'failed', errorCode: 'INTERNAL_ERROR' } });
    expect(rec.cases[1]).toMatchObject({ outcome: 'not_measured', run: { status: 'skipped' } });
    expect(rec.totals).toMatchObject({ ended: 1, passed: 0, notMeasured: 1, meanScore: 0 });
  });
});

// ── The command: record, replay, nothing measured ──────────────────────────

describe('background command', () => {
  let dir: string;
  let cards: string;
  let out: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'scenario-background-'));
    cards = join(dir, 'cards');
    out = join(dir, 'out');
    mkdirSync(cards);
    writeFileSync(join(cards, `${LABEL_CARD.id}.json`), JSON.stringify(LABEL_CARD));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const ENV = { OS_SCENARIOS_TARGET_URL: 'https://target.example.test', OS_SCENARIOS_TARGET_EMAIL: 'admin@target.example.test', OS_SCENARIOS_TARGET_PASSWORD: 'pw-123' };

  it('records a live round with no credential, cookie or base URL in the recording or the record, and replays it to the same totals', async () => {
    const s = standIn({ agent: LABEL_CARD.agent, scripts: [{ status: 'succeeded', value: 'billing', durationMs: 2000 }, { status: 'succeeded', value: 'technical', durationMs: 4000 }] });
    const wireFile = join(dir, 'wire.json');
    const lines: string[] = [];
    const live = await backgroundMain(['--cards', cards, '--out', out, '--repeats', '1', '--record-wire', wireFile], { root: dir, checkout: true, env: ENV, fetchImpl: s.fetchImpl, sleep: async () => {}, now: () => new Date('2026-12-20T15:00:00.000Z'), out: (l) => lines.push(l), err: (l) => lines.push(l) });
    expect(live).toBe(0);
    expect(lines.join('\n')).toContain('2/2 passed');
    expect(lines.join('\n')).toContain('tokens not measured');
    // The session cookie was sent after the sign-in; the API key header never was.
    expect(s.calls.filter((c) => c.path.startsWith('/api/v1/data/')).every((c) => c.headers.cookie === 'os.session=s3cret-session')).toBe(true);

    const recordFiles = readdirSync(out);
    expect(recordFiles).toHaveLength(1);
    const saved = [readFileSync(wireFile, 'utf8'), readFileSync(join(out, recordFiles[0]!), 'utf8')];
    for (const text of saved) {
      for (const secret of ['pw-123', 'admin@target.example.test', 's3cret-session', 'session-token-abc', 'target.example.test']) expect(text).not.toContain(secret);
    }
    const liveRecord = JSON.parse(saved[1]!) as { totals: unknown; wire: string };
    expect(liveRecord.wire).toBe('live');

    const replayOut = join(dir, 'replay-out');
    const replayed = await backgroundMain(['--cards', cards, '--out', replayOut, '--repeats', '1', '--wire', `recorded:${wireFile}`], { root: dir, checkout: true, env: {}, now: () => new Date('2026-12-20T16:00:00.000Z'), out: () => {}, err: () => {} });
    expect(replayed).toBe(0);
    const replayRecord = JSON.parse(readFileSync(join(replayOut, readdirSync(replayOut)[0]!), 'utf8')) as { totals: unknown; wire: string };
    expect(replayRecord.wire).toBe('replay');
    expect(replayRecord.totals).toEqual(liveRecord.totals);

    // A replay asked for more than it recorded is refused, never answered with a guess.
    await expect(backgroundMain(['--cards', cards, '--out', replayOut, '--repeats', '2', '--wire', `recorded:${wireFile}`], { root: dir, checkout: true, env: {}, out: () => {}, err: () => {} })).rejects.toThrow(/holds no further answer/);
  });

  it('exits nothing-measured when no run ended in the round, with the record still written', async () => {
    const s = standIn({ agent: LABEL_CARD.agent, scripts: [{ status: 'skipped', skipReason: 'no_account' }, { status: 'never' }] });
    const errs: string[] = [];
    const code = await backgroundMain(['--cards', cards, '--out', out, '--repeats', '1', '--timeout', '6', '--poll', '3'], { root: dir, checkout: true, env: ENV, fetchImpl: s.fetchImpl, sleep: async () => {}, out: () => {}, err: (l) => errs.push(l) });
    expect(code).toBe(NOTHING_MEASURED_EXIT);
    expect(errs.join('\n')).toContain('nothing was measured');
    expect(readdirSync(out)).toHaveLength(1);
  });

  it('refuses before reaching anything with no target, an unknown card, or a card that does not parse', async () => {
    const errs: string[] = [];
    const io = { out: () => {}, err: (l: string) => errs.push(l) };
    expect(await backgroundMain(['--cards', cards], { root: dir, checkout: true, env: {}, ...io })).toBe(2);
    expect(errs.pop()).toContain('OS_SCENARIOS_TARGET_URL');
    expect(await backgroundMain(['--cards', cards, '--only', 'nope'], { root: dir, checkout: true, env: ENV, ...io })).toBe(2);
    writeFileSync(join(cards, 'broken.json'), '{"id":"broken"}');
    expect(await backgroundMain(['--cards', cards], { root: dir, checkout: true, env: ENV, ...io })).toBe(2);
    expect(errs.some((l) => l.includes('broken.json'))).toBe(true);
  });

  it('a recording made over an API key holds no sign-in, and its replay sends none', async () => {
    const s = standIn({ agent: LABEL_CARD.agent, scripts: [{ status: 'succeeded', value: 'billing', durationMs: 5 }] });
    const rec = new RecordingWire(new LiveWire({ baseUrl: 'https://target.example.test', auth: { apiKey: 'key-xyz' } }, s.fetchImpl));
    const card = cardOf({ ...LABEL_CARD, cases: [LABEL_CARD.cases[0]] }, LABEL_CARD.id);
    await runBackgroundCard(rec, card, 'sha', roundOpts());
    expect(rec.exchanges.some((x) => x.path.includes('sign-in'))).toBe(false);
    expect(JSON.stringify(rec.exchanges)).not.toContain('key-xyz');
    const replay = new ReplayWire(rec.exchanges);
    expect(replay.holds('POST', '/api/v1/auth/sign-in/email')).toBe(false);
    expect((await runBackgroundCard(replay, card, 'sha', roundOpts())).totals.passed).toBe(1);
  });
});

// ── The open library's background cards ────────────────────────────────────

const HERE = dirname(fileURLToPath(import.meta.url));
const LIBRARY_BACKGROUND = resolve(HERE, '../../../../../docs/qa/scenarios/background');

describe('the background cards of the open library', () => {
  const { cards, refusals } = loadBackgroundCards(LIBRARY_BACKGROUND);

  it('load with no refusal: ticket classify and ticket summary, each generic', () => {
    expect(refusals).toEqual([]);
    expect(cards.map((c) => c.card.id)).toEqual(['ticket_classify', 'ticket_summary']);
    for (const { card } of cards) expect(card.origin).toBe('generic');
  });

  it('grade against one object, so one environment serves both: the classify and the summary agent write different fields of it', () => {
    const [classify, summary] = cards.map((c) => c.card);
    expect(classify!.agent.object).toBe(summary!.agent.object);
    expect(classify!.agent.field).not.toBe(summary!.agent.field);
    // Both cards ask about the same tickets, so a reader compares the two forms case by case.
    expect(classify!.cases.map((c) => c.id)).toEqual(summary!.cases.map((c) => c.id));
  });

  it('hold gold answers a careful reply meets and a careless one does not (hand-worked, per case)', () => {
    const classify = cards[0]!.card;
    const summary = cards[1]!.card;
    const goodLabels: Record<string, string> = { double_charge: 'Billing', sync_timeout: 'technical', locked_out: 'account', export_request: 'feature_request', zh_refund: 'billing', zh_page_error: 'Technical.' };
    for (const c of classify.cases) {
      expect(gradeBackgroundValue(classify, c.id, goodLabels[c.id]!).pass, c.id).toBe(true);
      expect(gradeBackgroundValue(classify, c.id, 'other').pass, c.id).toBe(false);
    }
    const goodSummaries: Record<string, string> = {
      double_charge: 'Customer was charged twice for invoice INV-2291 on 3 March and asks for a refund of the duplicate 480.00 payment.',
      sync_timeout: 'Nightly warehouse import times out (504) after ~30 min since Tuesday; ~12,000 stock rows are stale, blocking replenishment.',
      locked_out: 'Sole administrator cannot sign in after changing the login email; both addresses are rejected. Needs access restored.',
      export_request: 'Feature request: Excel (.xlsx) export for reports; finance retypes the PDF report weekly, ~2 hours saved.',
      zh_refund: '客户上月取消年度订阅，约 2,700 元退款承诺 7 个工作日到账，三周后仍未到账，请求查询进度。',
      zh_page_error: '今早 9 点起客户列表页面报错“服务器内部错误 500”，其他页面正常，影响下午报价，较急。',
    };
    for (const c of summary.cases) {
      const g = gradeBackgroundValue(summary, c.id, goodSummaries[c.id]!);
      expect(g.checks.filter((x) => !x.pass), c.id).toEqual([]);
      // Echoing the subject alone misses at least one point the person needs.
      expect(gradeBackgroundValue(summary, c.id, String(c.record.subject)).pass, c.id).toBe(false);
    }
  });
});

describe('the round table', () => {
  const base = { kind: 'objectstack-scenario-background-run/1', cardSha256: 'x', grader: 'label', startedAt: '2026-12-20T15:00:00.000Z', wire: 'replay', repeats: 3 } as const;
  const graded = (usage: Record<string, number> = {}) => ({ case: 'a', repeat: 1, outcome: 'graded' as const, grade: { pass: true, score: 1, checks: [] }, run: { id: 'r', status: 'succeeded' as const, writeBack: 'written' as const, durationMs: 4000, ...usage } });

  it('has one row per card with the score and the cost columns, the run rows\' own tokens and credits, and a card that stopped says why', () => {
    const measured = [graded({ promptTokens: 1800, completionTokens: 200, totalTokens: 2000, creditsUsed: 2.5 }), graded({ promptTokens: 2700, completionTokens: 300, totalTokens: 3000, creditsUsed: 3.75 })];
    const partly = [graded({ totalTokens: 1234, creditsUsed: 0.5 }), graded()];
    const table = renderBackgroundTable([
      { ...base, card: 'ticket_classify', agent: { name: 'ticket_classifier', model: 'm1', definitionSha256: 'abcdef0123456789' }, cases: measured, totals: cardTotals(measured) },
      { ...base, card: 'ticket_partly', agent: { name: 'ticket_classifier', model: 'm1' }, cases: partly, totals: cardTotals(partly) },
      { ...base, card: 'ticket_summary', agent: { name: 'ticket_summarizer' }, notMeasured: 'the target serves no agent runs (501 NOT_IMPLEMENTED) | x', cases: [], totals: cardTotals([]) },
    ]);
    const lines = table.split('\n');
    expect(lines[0]).toContain('| Tokens | Credits |');
    expect(lines[2]).toBe('| ticket_classify | m1 · abcdef012345 | 2/2 | 2/2 | 1.00 | 4000 / 4000 | — | 5,000 (mean 2,500 / run) | 6.25 |');
    // An ended run that carries no count is named, not read as 0.
    expect(lines[3]).toContain('| 1,234 (mean 1,234 / run, 1 of 2 runs) | 0.5 (1 of 2 runs) |');
    expect(lines[4]).toContain('nothing measured: the target serves no agent runs (501 NOT_IMPLEMENTED) \\| x');
    expect(lines[4]).toMatch(/\| not measured \| not measured \|$/);
    expect(table).toContain('Tokens: not measured where');
  });

  it('never writes 0 for a card whose ended runs carry no count, and drops the footer when every card measured', () => {
    const none = [graded(), graded()];
    expect(cardTotals(none)).toMatchObject({ tokens: TOKENS_NOT_MEASURED, credits: CREDITS_NOT_MEASURED });
    const row = renderBackgroundTable([{ ...base, card: 'c', agent: { name: 'n' }, cases: none, totals: cardTotals(none) }]).split('\n')[2]!;
    expect(row).toMatch(/\| not measured \| not measured \|$/);
    // A run that really spent 0 tokens is a measured 0.
    const zero = [graded({ totalTokens: 0, creditsUsed: 0 })];
    const table = renderBackgroundTable([{ ...base, card: 'z', agent: { name: 'n' }, cases: zero, totals: cardTotals(zero) }]);
    expect(table.split('\n')[2]).toMatch(/\| 0 \(mean 0 \/ run\) \| 0 \|$/);
    expect(table).not.toContain('never estimated');
  });
});
