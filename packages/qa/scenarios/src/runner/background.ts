// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `run-scenarios background [flags]` (`objectstack-scenarios background`) —
 * grade the agents an existing environment runs **in the background**
 * (ADR-0165): for every case of every background card (`background-card.ts`),
 * create the record, wait for the agent's background run on it to end, grade
 * the field it wrote back against the case's gold answer, and read the run's
 * own row for what it cost. One record per card.
 *
 * Why a target, not a booted app: the open edition declares an agent's
 * `trigger` and runs nothing (ADR-0165, Consequences), so a local `os dev`
 * would answer every case with no run. The target is any host that runs agents
 * and serves the published wire: a licensed enterprise edition, or a paid
 * cloud environment (ruling A on objectstack#40918). The model that answers is
 * the target's, under the agent's AI service account; this runner calls no
 * model itself, and every live round spends the target's AI allowance.
 *
 * The target comes from the environment only, never from a flag, a card or a
 * record:
 *
 *   OS_SCENARIOS_TARGET_URL       the environment's base URL
 *   OS_SCENARIOS_TARGET_EMAIL     an administrator's email     ┐ signed in with
 *   OS_SCENARIOS_TARGET_PASSWORD  and password                 ┘ POST /api/v1/auth/sign-in/email
 *   OS_SCENARIOS_TARGET_API_KEY   or an API key it minted, sent as `x-api-key`
 *
 * The wire it reads, each path the published one:
 *
 *   the agent          GET    /api/v1/meta/agent/:name            → { type, name, item }
 *   AI served at all   GET    /api/v1/ai/agents/:name/runs?…      → { success, data: { runs, nextCursor } }
 *                      (`AiAgentRunsResponseSchema`; 501 NOT_IMPLEMENTED or 404 ROUTE_NOT_FOUND:
 *                      the host serves no agent runs)
 *   the case's record  POST   /api/v1/data/:object                → { object, id, record }
 *   its run            the runs list above, `trigger=background`, polled until a run on the
 *                      record ends; parsed with the spec's run schema, so a drifted wire is loud
 *                      (a failure or skip word newer than this runner is dropped first)
 *   the written value  GET    /api/v1/data/:object/:id            → { object, id, record }
 *   clean-up           DELETE /api/v1/data/:object/:id            (unless --keep-records)
 *
 * What a case measures:
 *
 * - a run that `succeeded` and `written`: the value is graded (`graded`);
 * - a run that `failed`, or succeeded and wrote nothing: the product failed
 *   the case (`failed`, score 0);
 * - no run within the deadline, a run still `running` at it, or a run
 *   `skipped` (a check stopped it before the model was called): nothing was
 *   measured (`not_measured`), never a fail and never a pass.
 *
 * Cost per run: duration is the run row's `durationMs`, and `webSearches` when
 * the row carries it; tokens (`promptTokens`, `completionTokens`,
 * `totalTokens`) and `creditsUsed` are the counts the producer stamps on the
 * row when the run ends. A card sums them over its ended runs that carry them
 * and says how many did; an absent count is not measured: ⛔ never 0 and never
 * an estimate.
 *
 * Flags:
 *
 *   --cards DIR        the background card directory (default the open library's
 *                      docs/qa/scenarios/background)
 *   --only ID[,ID]     run only these cards
 *   --repeats N        create each case's record N times (default 3)
 *   --timeout SEC      how long one case waits for its run to end (default 180)
 *   --poll SEC         how often the runs list is read meanwhile (default 3)
 *   --keep-records     leave each case's record in the target (default: deleted once graded)
 *   --record-wire F    also save every exchange with the target to F, for replay;
 *                      credentials, cookies and the base URL are never saved, and the
 *                      sign-in's body and answer are withheld
 *   --wire recorded:F  replay F instead of reaching a target (no network, no target
 *                      variables needed, no waiting between polls)
 *   --out DIR          where records go (default docs/qa/platform-checklist/runs,
 *                      git-ignored; ./scenario-runs from the published package)
 *
 * Exit codes: 2 a refused argument, a card that does not parse, no card, or no
 * target configured; 1 a thrown error; 3 (`NOTHING_MEASURED_EXIT`) no run
 * ended in the whole round (every case not measured); otherwise 0. Every
 * record is written either way.
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { AiAgentRunFailureReasonSchema, AiAgentRunSkipReasonSchema, AiAgentRunsResponseSchema } from '@objectstack/spec/api';

import { codeOf, type HttpAnswer } from './app.js';
import { gradeBackgroundValue, parseBackgroundCard, type BackgroundCard, type BackgroundCardRefusal, type BackgroundGrade } from './background-card.js';
import { NOTHING_MEASURED_EXIT } from './orchestrate.js';

// ── The target ─────────────────────────────────────────────────────────────

/** The environment variables a live round reads its target from. */
export const TARGET_ENV = {
  url: 'OS_SCENARIOS_TARGET_URL',
  email: 'OS_SCENARIOS_TARGET_EMAIL',
  password: 'OS_SCENARIOS_TARGET_PASSWORD',
  apiKey: 'OS_SCENARIOS_TARGET_API_KEY',
} as const;

export type TargetAuth = { email: string; password: string } | { apiKey: string };

export interface Target {
  baseUrl: string;
  auth: TargetAuth;
}

/** The target the environment names, or the reason it names none. Never echoes a value. */
export function targetFromEnv(env: Readonly<Record<string, string | undefined>>): Target | { refusal: string } {
  const url = env[TARGET_ENV.url]?.trim();
  if (!url) return { refusal: `no target: set ${TARGET_ENV.url} to an environment that runs agents in the background (the open edition runs none), or replay a recording with --wire recorded:FILE` };
  if (!/^https?:\/\//.test(url)) return { refusal: `${TARGET_ENV.url} is not an http(s) URL` };
  const apiKey = env[TARGET_ENV.apiKey]?.trim();
  const email = env[TARGET_ENV.email]?.trim();
  const password = env[TARGET_ENV.password];
  if (apiKey && (email || password)) return { refusal: `set either ${TARGET_ENV.apiKey} or ${TARGET_ENV.email} with ${TARGET_ENV.password}, not both` };
  if (apiKey) return { baseUrl: url.replace(/\/$/, ''), auth: { apiKey } };
  if (email && password) return { baseUrl: url.replace(/\/$/, ''), auth: { email, password } };
  return { refusal: `no administrator for the target: set ${TARGET_ENV.email} and ${TARGET_ENV.password}, or ${TARGET_ENV.apiKey}` };
}

// ── The wire: live, recorded, replayed ─────────────────────────────────────

/** One request to the target and its answer, as a recording holds it. */
export interface WireExchange {
  method: string;
  path: string;
  request?: unknown;
  status: number;
  /** The answer's body: parsed JSON, else its text. */
  response: unknown;
}

export const WIRE_KIND = 'objectstack-scenario-background-wire/1';

/** What the sign-in sends and answers carries credentials or a session: a recording holds neither. */
const WITHHELD = '[withheld: credentials]';
const SIGN_IN_PATH = '/api/v1/auth/sign-in/email';

/** How the runner reaches the target: one request, one answer. */
export interface Wire {
  send(method: string, path: string, body?: unknown): Promise<{ status: number; body: unknown }>;
}

function parseText(text: string): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** The live wire: plain HTTP to the target, the session cookie or the API key on every request. */
export class LiveWire implements Wire {
  private readonly cookies = new Map<string, string>();

  constructor(
    private readonly target: Target,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async send(method: string, path: string, body?: unknown): Promise<{ status: number; body: unknown }> {
    const headers: Record<string, string> = { accept: 'application/json' };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if ('apiKey' in this.target.auth) headers['x-api-key'] = this.target.auth.apiKey;
    if (this.cookies.size) headers.cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    const res = await this.fetchImpl(`${this.target.baseUrl}${path}`, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [pair] = c.split(';');
      const i = pair!.indexOf('=');
      if (i > 0) this.cookies.set(pair!.slice(0, i).trim(), pair!.slice(i + 1).trim());
    }
    return { status: res.status, body: parseText(await res.text()) };
  }
}

/** A wire that keeps every exchange of another, credentials withheld, for {@link ReplayWire}. */
export class RecordingWire implements Wire {
  readonly exchanges: WireExchange[] = [];

  constructor(private readonly inner: Wire) {}

  async send(method: string, path: string, body?: unknown): Promise<{ status: number; body: unknown }> {
    const answer = await this.inner.send(method, path, body);
    const signIn = path === SIGN_IN_PATH;
    this.exchanges.push({
      method,
      path,
      ...(body !== undefined ? { request: signIn ? WITHHELD : body } : {}),
      status: answer.status,
      response: signIn ? WITHHELD : answer.body,
    });
    return answer;
  }

  save(file: string): void {
    writeFileSync(file, `${JSON.stringify({ kind: WIRE_KIND, exchanges: this.exchanges }, null, 2)}\n`);
  }
}

/**
 * A recording played back: each request is answered by the next unplayed
 * exchange with the same method and path, in recorded order. A request the
 * recording does not hold is refused, never answered with a guess.
 */
export class ReplayWire implements Wire {
  private readonly played = new Set<number>();

  constructor(private readonly exchanges: readonly WireExchange[]) {}

  static fromFile(file: string): ReplayWire {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as { kind?: unknown; exchanges?: unknown };
    if (raw.kind !== WIRE_KIND || !Array.isArray(raw.exchanges)) throw new Error(`${file} is not a background wire recording (kind ${WIRE_KIND})`);
    return new ReplayWire(raw.exchanges as WireExchange[]);
  }

  async send(method: string, path: string): Promise<{ status: number; body: unknown }> {
    const i = this.exchanges.findIndex((x, n) => !this.played.has(n) && x.method === method && x.path === path);
    if (i < 0) throw new Error(`the recording holds no further answer to ${method} ${path}: it was recorded with other cards, cases, repeats or timings`);
    this.played.add(i);
    const x = this.exchanges[i]!;
    return { status: x.status, body: x.response === WITHHELD ? null : x.response };
  }

  /** Whether the recording holds an exchange with this method and path (a round reached by API key signs in nowhere). */
  holds(method: string, path: string): boolean {
    return this.exchanges.some((x) => x.method === method && x.path === path);
  }
}

// ── The target's doors ─────────────────────────────────────────────────────

/** One run of the agent, as its runs list holds it (`AiAgentRunSchema`). */
export type AgentRun = ReturnType<typeof AiAgentRunsResponseSchema.parse>['runs'][number];

async function call(wire: Wire, method: string, path: string, body?: unknown): Promise<HttpAnswer> {
  const r = await wire.send(method, path, body);
  const ok = r.status >= 200 && r.status < 300 && !(typeof r.body === 'object' && r.body !== null && (r.body as { success?: unknown }).success === false);
  return { ok, status: r.status, body: r.body, ...(ok ? {} : codeOf(r.body)) };
}

const refusalText = (r: HttpAnswer): string => `${r.status}${r.code ? ` ${r.code}` : ''}${r.message ? `: ${r.message.slice(0, 160)}` : ''}`;

/** Sign in as the target's administrator, when it is reached by email and password. */
export async function signIn(wire: Wire, auth: TargetAuth | undefined): Promise<void> {
  if (!auth || 'apiKey' in auth) return;
  const r = await call(wire, 'POST', SIGN_IN_PATH, { email: auth.email, password: auth.password });
  if (!r.ok) throw new Error(`the target refused the administrator's sign-in: ${r.status}${r.code ? ` ${r.code}` : ''}`);
}

/** The published agent, fingerprinted so a record says which definition answered. */
export interface AgentReading {
  definitionSha256: string;
  model?: string;
  active?: boolean;
}

function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(',')}}`;
  return JSON.stringify(v) ?? 'null';
}

/**
 * Read the card's agent from the target and hold it to the card: its
 * write-back target and its trigger must be the card's, or the round would
 * grade some other field or wait for a run that never starts.
 */
export async function readAgent(wire: Wire, card: BackgroundCard): Promise<AgentReading | { refusal: string }> {
  const a = card.agent;
  const r = await call(wire, 'GET', `/api/v1/meta/agent/${encodeURIComponent(a.name)}`);
  if (!r.ok) return { refusal: `the target holds no agent \`${a.name}\` it will show (${refusalText(r)})` };
  const item = (r.body as { item?: unknown } | null)?.item;
  if (!item || typeof item !== 'object') return { refusal: `the target answered agent \`${a.name}\` with no item` };
  const def = item as { writeBack?: { object?: unknown; field?: unknown }; trigger?: { on?: unknown }; model?: { model?: unknown }; active?: unknown };
  if (def.writeBack?.object !== a.object || def.writeBack?.field !== a.field) {
    return { refusal: `agent \`${a.name}\` writes back to ${String(def.writeBack?.object ?? '-')}.${String(def.writeBack?.field ?? '-')}, and the card grades ${a.object}.${a.field}` };
  }
  if (def.trigger?.on !== a.on) return { refusal: `agent \`${a.name}\` has trigger.on ${def.trigger?.on === undefined ? 'unset (no background run)' : String(def.trigger.on)}, and the card expects ${a.on}` };
  // The model name the definition asks for; the provider is the deployment's choice, never the agent's.
  const model = typeof def.model?.model === 'string' ? def.model.model : undefined;
  return {
    definitionSha256: createHash('sha256').update(canonical(item)).digest('hex'),
    ...(model !== undefined ? { model } : {}),
    ...(typeof def.active === 'boolean' ? { active: def.active } : {}),
  };
}

/**
 * A run as the published run schema of this runner reads it when its host is
 * newer: a failed run whose `error.reason`, or a skipped run whose
 * `skipReason`, is a word this runner's copy of the enum does not hold loses
 * that word and nothing more. The run keeps its `status`, its `error.code` and
 * its `error.message`, which the contract tells a reader to use for a word it
 * does not know.
 *
 * Narrow on purpose: a word that is not a string, a word on a run of another
 * status, and any other field off the contract are left as they came and still
 * fail the parse. The Studio reader applies the same rule (`dropUnknownRunWords`,
 * ui/packages/app-shell/src/views/metadata-admin/previews/agent-run-api.ts);
 * the two packages share no home for it, so change both together.
 */
function dropUnknownRunWords(run: unknown): unknown {
  if (!run || typeof run !== 'object') return run;
  const { status, skipReason, error } = run as { status?: unknown; skipReason?: unknown; error?: unknown };
  if (status === 'skipped' && typeof skipReason === 'string' && !AiAgentRunSkipReasonSchema.safeParse(skipReason).success) {
    const { skipReason: _unknown, ...rest } = run as Record<string, unknown>;
    return rest;
  }
  if (status === 'failed' && error && typeof error === 'object') {
    const { reason, ...rest } = error as Record<string, unknown>;
    if (typeof reason === 'string' && !AiAgentRunFailureReasonSchema.safeParse(reason).success) return { ...run, error: rest };
  }
  return run;
}

/** The runs page, with {@link dropUnknownRunWords} applied to each run. */
function dropUnknownPageWords(data: unknown): unknown {
  const runs = (data as { runs?: unknown } | null | undefined)?.runs;
  return Array.isArray(runs) ? { ...(data as object), runs: runs.map(dropUnknownRunWords) } : data;
}

/**
 * The agent's newest background runs, parsed against the published run schema;
 * a failure or skip word this runner does not know reads as no word.
 */
export async function listBackgroundRuns(wire: Wire, agent: string): Promise<{ runs: AgentRun[] } | { refusal: string; aiNotServed: boolean }> {
  const r = await call(wire, 'GET', `/api/v1/ai/agents/${encodeURIComponent(agent)}/runs?trigger=background&limit=100`);
  if (!r.ok) {
    const aiNotServed = r.status === 501 || r.code === 'NOT_IMPLEMENTED' || r.code === 'ROUTE_NOT_FOUND';
    return { refusal: aiNotServed ? `the target serves no agent runs (${refusalText(r)}): it runs no agent in the background` : `the runs list refused: ${refusalText(r)}`, aiNotServed };
  }
  const parsed = AiAgentRunsResponseSchema.safeParse(dropUnknownPageWords((r.body as { data?: unknown } | null)?.data));
  if (!parsed.success) return { refusal: `the runs list answered off the published run schema: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`, aiNotServed: false };
  return { runs: parsed.data.runs };
}

// ── One case ───────────────────────────────────────────────────────────────

export type CaseOutcome = 'graded' | 'failed' | 'not_measured';

/** What the run row says about one run: the cost columns read from here and nowhere else. */
export interface RunFacts {
  id: string;
  status: AgentRun['status'];
  trigger?: string;
  writeBack: AgentRun['writeBack'];
  durationMs?: number;
  webSearches?: number;
  /** The run row's own token and credit counts; absent when the producer stamped none (⛔ never read as 0). */
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  creditsUsed?: number;
  skipReason?: string;
  errorCode?: string;
}

export interface CaseResult {
  case: string;
  repeat: number;
  outcome: CaseOutcome;
  /** Why the case was not graded: present unless `graded`. */
  reason?: string;
  recordId?: string;
  run?: RunFacts;
  /** The written value, at most {@link VALUE_KEPT} characters of it. */
  value?: string;
  grade?: BackgroundGrade;
  /** The clean-up's refusal, when the record could not be deleted. */
  cleanup?: string;
}

const VALUE_KEPT = 2000;

export interface CaseOptions {
  /** Reads of the runs list before the case gives up waiting. */
  maxPolls: number;
  pollMs: number;
  keepRecords: boolean;
  sleep: (ms: number) => Promise<void>;
}

function factsOf(run: AgentRun): RunFacts {
  return {
    id: run.id,
    status: run.status,
    ...(run.trigger !== undefined ? { trigger: run.trigger } : {}),
    writeBack: run.writeBack,
    ...(run.durationMs !== undefined ? { durationMs: run.durationMs } : {}),
    ...(run.webSearches !== undefined ? { webSearches: run.webSearches } : {}),
    ...(run.promptTokens !== undefined ? { promptTokens: run.promptTokens } : {}),
    ...(run.completionTokens !== undefined ? { completionTokens: run.completionTokens } : {}),
    ...(run.totalTokens !== undefined ? { totalTokens: run.totalTokens } : {}),
    ...(run.creditsUsed !== undefined ? { creditsUsed: run.creditsUsed } : {}),
    ...(run.skipReason !== undefined ? { skipReason: run.skipReason } : {}),
    ...(run.error ? { errorCode: run.error.code } : {}),
  };
}

/** Create the case's record, wait for the background run on it to end, and grade what it wrote. */
export async function runBackgroundCase(wire: Wire, card: BackgroundCard, caseId: string, repeat: number, opts: CaseOptions): Promise<CaseResult> {
  const c = card.cases.find((x) => x.id === caseId);
  if (!c) throw new Error(`card ${card.id} has no case \`${caseId}\``);
  const base = { case: caseId, repeat };
  const { object } = card.agent;
  const created = await call(wire, 'POST', `/api/v1/data/${encodeURIComponent(object)}`, c.record);
  const recordId = (created.body as { id?: unknown } | null)?.id;
  if (!created.ok || typeof recordId !== 'string') return { ...base, outcome: 'not_measured', reason: `the record was not created: ${created.ok ? 'the answer names no id' : refusalText(created)}` };

  const result = await waitAndGrade(wire, card, caseId, recordId, opts);
  const out: CaseResult = { ...base, recordId, ...result };
  if (!opts.keepRecords) {
    const del = await call(wire, 'DELETE', `/api/v1/data/${encodeURIComponent(object)}/${encodeURIComponent(recordId)}`);
    if (!del.ok) out.cleanup = `not deleted: ${refusalText(del)}`;
  }
  return out;
}

async function waitAndGrade(wire: Wire, card: BackgroundCard, caseId: string, recordId: string, opts: CaseOptions): Promise<Omit<CaseResult, 'case' | 'repeat' | 'recordId'>> {
  const { object, field, name: agent } = card.agent;
  let run: AgentRun | undefined;
  for (let poll = 0; poll < opts.maxPolls; poll++) {
    if (poll > 0) await opts.sleep(opts.pollMs);
    const list = await listBackgroundRuns(wire, agent);
    if ('refusal' in list) return { outcome: 'not_measured', reason: list.refusal };
    // The save this case made is a create: the run it starts is a record_create run on this record.
    run = list.runs.filter((r) => r.recordId === recordId && r.trigger === 'record_create')[0];
    if (run && run.status !== 'running') break;
  }
  const waited = `${Math.round((opts.maxPolls * opts.pollMs) / 1000)} s`;
  if (!run) return { outcome: 'not_measured', reason: `no background run on the record was listed within ${waited}` };
  const facts = factsOf(run);
  if (run.status === 'running') return { outcome: 'not_measured', reason: `the run was still running after ${waited}`, run: facts };
  if (run.status === 'skipped') return { outcome: 'not_measured', reason: `the run was skipped before the model was called (${run.skipReason ?? 'no reason given'})`, run: facts };
  if (run.status === 'failed') return { outcome: 'failed', reason: `the run failed${run.error ? ` (${run.error.code})` : ''}`, run: facts, grade: { pass: false, score: 0, checks: [] } };
  if (run.writeBack !== 'written') return { outcome: 'failed', reason: `the run succeeded and wrote nothing (writeBack ${run.writeBack})`, run: facts, grade: { pass: false, score: 0, checks: [] } };

  const read = await call(wire, 'GET', `/api/v1/data/${encodeURIComponent(object)}/${encodeURIComponent(recordId)}`);
  if (!read.ok) return { outcome: 'not_measured', reason: `the written record could not be read back: ${refusalText(read)}`, run: facts };
  const value = (read.body as { record?: Record<string, unknown> } | null)?.record?.[field];
  if (typeof value !== 'string' || value.trim() === '') {
    return { outcome: 'failed', reason: `the run says written, and ${field} reads ${value === undefined || value === null ? 'empty' : `a ${typeof value}`}`, run: facts, grade: { pass: false, score: 0, checks: [] } };
  }
  const grade = gradeBackgroundValue(card, caseId, value);
  return { outcome: 'graded', run: facts, value: value.slice(0, VALUE_KEPT), grade };
}

// ── One card, one round ────────────────────────────────────────────────────

export const BACKGROUND_RECORD_KIND = 'objectstack-scenario-background-run/1';

/**
 * A cost column no ended run stamped: stated, ⛔ never estimated and never 0. A
 * run row carries its counts only when its producer stamps them at run end; a
 * row recorded before the count, or a provider that reported no usage, has none.
 */
export const TOKENS_NOT_MEASURED = { measured: false, reason: 'no ended run carries a token count' } as const;
export const CREDITS_NOT_MEASURED = { measured: false, reason: 'no ended run carries a credit cost' } as const;

/** Tokens summed over the ended runs that carry a count; `runs` of `of` say how many did. */
export interface TokensMeasured {
  measured: true;
  runs: number;
  of: number;
  total: number;
  /** Summed only when every counted run carries it too. */
  prompt?: number;
  completion?: number;
}

export interface CreditsMeasured {
  measured: true;
  runs: number;
  of: number;
  used: number;
}

export type TokenTotals = TokensMeasured | typeof TOKENS_NOT_MEASURED;
export type CreditTotals = CreditsMeasured | typeof CREDITS_NOT_MEASURED;

export interface CardTotals {
  /** Cases whose run ended (graded or failed): what the round measured. */
  ended: number;
  graded: number;
  passed: number;
  notMeasured: number;
  /** Mean score over ended cases, a failed run scoring 0; absent when none ended. */
  meanScore?: number;
  medianDurationMs?: number;
  maxDurationMs?: number;
  webSearches?: number;
  tokens: TokenTotals;
  credits: CreditTotals;
}

export interface BackgroundRecord {
  kind: typeof BACKGROUND_RECORD_KIND;
  card: string;
  cardSha256: string;
  grader: BackgroundCard['grader'];
  startedAt: string;
  wire: 'live' | 'replay';
  repeats: number;
  agent: { name: string } & Partial<AgentReading>;
  /** Why nothing of the card was measured, when the card stopped before its first case. */
  notMeasured?: string;
  cases: CaseResult[];
  totals: CardTotals;
}

function median(xs: number[]): number | undefined {
  if (!xs.length) return undefined;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1]! + s[m]!) / 2);
}

export function cardTotals(cases: readonly CaseResult[]): CardTotals {
  const ended = cases.filter((c) => c.outcome !== 'not_measured');
  const durations = ended.map((c) => c.run?.durationMs).filter((d): d is number => d !== undefined);
  const searches = ended.map((c) => c.run?.webSearches).filter((d): d is number => d !== undefined);
  const meanScore = ended.length ? ended.reduce((s, c) => s + (c.grade?.score ?? 0), 0) / ended.length : undefined;
  const med = median(durations);
  return {
    ended: ended.length,
    graded: cases.filter((c) => c.outcome === 'graded').length,
    passed: cases.filter((c) => c.grade?.pass === true).length,
    notMeasured: cases.length - ended.length,
    ...(meanScore !== undefined ? { meanScore } : {}),
    ...(med !== undefined ? { medianDurationMs: med, maxDurationMs: Math.max(...durations) } : {}),
    ...(searches.length ? { webSearches: searches.reduce((a, b) => a + b, 0) } : {}),
    tokens: tokenTotals(ended),
    credits: creditTotals(ended),
  };
}

function sum(xs: readonly number[]): number {
  return xs.reduce((a, b) => a + b, 0);
}

function tokenTotals(ended: readonly CaseResult[]): TokenTotals {
  const counted = ended.map((c) => c.run).filter((r): r is RunFacts & { totalTokens: number } => r?.totalTokens !== undefined);
  if (!counted.length) return TOKENS_NOT_MEASURED;
  const prompts = counted.map((r) => r.promptTokens).filter((n): n is number => n !== undefined);
  const completions = counted.map((r) => r.completionTokens).filter((n): n is number => n !== undefined);
  return {
    measured: true,
    runs: counted.length,
    of: ended.length,
    total: sum(counted.map((r) => r.totalTokens)),
    ...(prompts.length === counted.length ? { prompt: sum(prompts) } : {}),
    ...(completions.length === counted.length ? { completion: sum(completions) } : {}),
  };
}

function creditTotals(ended: readonly CaseResult[]): CreditTotals {
  const used = ended.map((c) => c.run?.creditsUsed).filter((n): n is number => n !== undefined);
  if (!used.length) return CREDITS_NOT_MEASURED;
  // Credits are a unit of account to three decimals: round the sum, not each run.
  return { measured: true, runs: used.length, of: ended.length, used: Math.round(sum(used) * 1000) / 1000 };
}

/** `12,345 (mean 2,058 / run)`, with `, 5 of 6 runs` when some ended run carries no count. */
export function tokensCell(t: TokenTotals): string {
  if (!t.measured) return 'not measured';
  const partial = t.runs < t.of ? `, ${t.runs} of ${t.of} runs` : '';
  return `${t.total.toLocaleString('en-US')} (mean ${Math.round(t.total / t.runs).toLocaleString('en-US')} / run${partial})`;
}

export function creditsCell(c: CreditTotals): string {
  if (!c.measured) return 'not measured';
  const partial = c.runs < c.of ? ` (${c.runs} of ${c.of} runs)` : '';
  return `${c.used.toLocaleString('en-US', { maximumFractionDigits: 3 })}${partial}`;
}

export interface RoundOptions extends CaseOptions {
  repeats: number;
  auth?: TargetAuth;
  wireKind: 'live' | 'replay';
  now: () => Date;
  log: (line: string) => void;
}

/** Run one card against the target: its agent checked first, then every case `repeats` times. */
export async function runBackgroundCard(wire: Wire, card: BackgroundCard, cardSha256: string, opts: RoundOptions): Promise<BackgroundRecord> {
  const head = { kind: BACKGROUND_RECORD_KIND, card: card.id, cardSha256, grader: card.grader, startedAt: opts.now().toISOString(), wire: opts.wireKind, repeats: opts.repeats } as const;
  const stop = (reason: string, agent: BackgroundRecord['agent'] = { name: card.agent.name }): BackgroundRecord => ({ ...head, agent, notMeasured: reason, cases: [], totals: cardTotals([]) });
  const agent = await readAgent(wire, card);
  if ('refusal' in agent) return stop(agent.refusal);
  if (agent.active === false) return stop(`agent \`${card.agent.name}\` is published inactive: it runs nothing`, { name: card.agent.name, ...agent });
  const probe = await listBackgroundRuns(wire, card.agent.name);
  if ('refusal' in probe) return stop(probe.refusal, { name: card.agent.name, ...agent });
  const cases: CaseResult[] = [];
  for (let repeat = 1; repeat <= opts.repeats; repeat++) {
    for (const c of card.cases) {
      const r = await runBackgroundCase(wire, card, c.id, repeat, opts);
      cases.push(r);
      opts.log(caseLine(card, r));
    }
  }
  return { ...head, agent: { name: card.agent.name, ...agent }, cases, totals: cardTotals(cases) };
}

export function caseLine(card: BackgroundCard, r: CaseResult): string {
  const at = `${card.id} ${r.case} #${r.repeat}`;
  const ms = r.run?.durationMs !== undefined ? ` ${r.run.durationMs} ms` : '';
  if (r.outcome === 'graded') return `${at}: ${r.grade!.pass ? 'pass' : 'fail'} ${r.grade!.score.toFixed(2)}${ms}${r.grade!.pass ? '' : ` (${r.grade!.checks.filter((x) => !x.pass).map((x) => `${x.name}: ${x.detail ?? 'not met'}`).join('; ')})`}`;
  if (r.outcome === 'failed') return `${at}: fail 0.00${ms} (${r.reason})`;
  return `${at}: not measured (${r.reason})`;
}

/** The card's one-line summary: score, pass rate and the cost columns. */
export function totalsLine(rec: BackgroundRecord): string {
  if (rec.notMeasured) return `${rec.card}: nothing measured (${rec.notMeasured})`;
  const t = rec.totals;
  const parts = [
    `${t.passed}/${t.ended} passed`,
    t.meanScore !== undefined ? `mean score ${t.meanScore.toFixed(2)}` : 'mean score not measured',
    t.medianDurationMs !== undefined ? `duration median ${t.medianDurationMs} ms, max ${t.maxDurationMs} ms` : 'duration not measured',
    ...(t.webSearches !== undefined ? [`web searches ${t.webSearches}`] : []),
    t.tokens.measured ? `tokens ${tokensCell(t.tokens)}` : `tokens not measured (${t.tokens.reason})`,
    t.credits.measured ? `credits ${creditsCell(t.credits)}` : `credits not measured (${t.credits.reason})`,
    ...(t.notMeasured ? [`${t.notMeasured} case run(s) not measured`] : []),
  ];
  return `${rec.card}: ${parts.join(' · ')}`;
}

/**
 * The round's score and cost table, one row per card: what the acceptance of a
 * round asks for (the same configuration, run `repeats` times). Runs counts the
 * case runs that ended out of those planned; the score is the mean over the
 * ended ones, a failed run scoring 0; the cost columns are the run rows' own.
 */
export function renderBackgroundTable(records: readonly BackgroundRecord[]): string {
  const cell = (v: string) => v.replace(/\|/g, '\\|');
  const rows = records.map((r) => {
    const t = r.totals;
    const planned = r.notMeasured ? '—' : String(r.cases.length);
    const model = r.agent.model ?? '—';
    const def = r.agent.definitionSha256 ? r.agent.definitionSha256.slice(0, 12) : '—';
    return [
      r.card,
      `${model} · ${def}`,
      r.notMeasured ? `nothing measured: ${r.notMeasured}` : `${t.ended}/${planned}`,
      t.ended ? `${t.passed}/${t.ended}` : '—',
      t.meanScore !== undefined ? t.meanScore.toFixed(2) : 'not measured',
      t.medianDurationMs !== undefined ? `${t.medianDurationMs} / ${t.maxDurationMs}` : 'not measured',
      t.webSearches !== undefined ? String(t.webSearches) : '—',
      tokensCell(t.tokens),
      creditsCell(t.credits),
    ].map(cell);
  });
  const unmeasured = [
    ...(records.some((r) => !r.totals.tokens.measured) ? [`Tokens: not measured where a card's ended runs carry no count; ⛔ never estimated.`] : []),
    ...(records.some((r) => !r.totals.credits.measured) ? [`Credits: not measured where a card's ended runs carry no cost; ⛔ never estimated.`] : []),
  ];
  return [
    '| Card | Model · definition | Runs ended | Passed | Mean score | Duration ms (median / max) | Web searches | Tokens | Credits |',
    '|:--|:--|--:|--:|--:|--:|--:|--:|--:|',
    ...rows.map((r) => `| ${r.join(' | ')} |`),
    ...(unmeasured.length ? ['', ...unmeasured] : []),
  ].join('\n');
}

// ── The command ────────────────────────────────────────────────────────────

export interface BackgroundArgs {
  cards?: string;
  only?: string[];
  repeats: number;
  timeoutSec: number;
  pollSec: number;
  keepRecords: boolean;
  recordWire?: string;
  replay?: string;
  out?: string;
}

export function parseBackgroundArgs(argv: readonly string[]): BackgroundArgs {
  const a: BackgroundArgs = { repeats: 3, timeoutSec: 180, pollSec: 3, keepRecords: false };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]!;
    const val = () => {
      const v = argv[++i];
      if (v === undefined || v.startsWith('--')) throw new Error(`${flag} needs a value`);
      return v;
    };
    const positive = (integer: boolean) => {
      const raw = val();
      const n = Number(raw);
      if (!Number.isFinite(n) || n <= 0 || (integer && !Number.isInteger(n))) throw new Error(`${flag} takes a ${integer ? 'whole ' : ''}number above 0, not \`${raw}\``);
      return n;
    };
    if (flag === '--cards') a.cards = val();
    else if (flag === '--only') a.only = val().split(',').map((x) => x.trim());
    else if (flag === '--repeats') a.repeats = positive(true);
    else if (flag === '--timeout') a.timeoutSec = positive(false);
    else if (flag === '--poll') a.pollSec = positive(false);
    else if (flag === '--keep-records') a.keepRecords = true;
    else if (flag === '--record-wire') a.recordWire = val();
    else if (flag === '--out') a.out = val();
    else if (flag === '--wire') {
      const v = val();
      if (!v.startsWith('recorded:') || v.length === 'recorded:'.length) throw new Error(`--wire takes recorded:FILE, not \`${v}\` (a live round reads its target from ${TARGET_ENV.url})`);
      a.replay = v.slice('recorded:'.length);
    } else throw new Error(`unknown flag \`${flag}\``);
  }
  if (a.pollSec > a.timeoutSec) throw new Error(`--poll ${a.pollSec} is longer than --timeout ${a.timeoutSec}`);
  if (a.replay && a.recordWire) throw new Error('--record-wire saves a live round; a replay (--wire recorded:) reaches no target to record');
  return a;
}

/** Every card of `dir`, or the located refusals of the ones that do not parse. */
export function loadBackgroundCards(dir: string): { cards: Array<{ card: BackgroundCard; sha256: string }>; refusals: BackgroundCardRefusal[] } {
  const cards: Array<{ card: BackgroundCard; sha256: string }> = [];
  const refusals: BackgroundCardRefusal[] = [];
  for (const name of readdirSync(dir).filter((n) => n.endsWith('.json')).sort()) {
    const file = join(dir, name);
    const text = readFileSync(file, 'utf8');
    const parsed = parseBackgroundCard(file, text);
    refusals.push(...parsed.refusals);
    if (parsed.card) cards.push({ card: parsed.card, sha256: createHash('sha256').update(text).digest('hex') });
  }
  return { cards, refusals };
}

export interface BackgroundMainContext {
  /** The library root and whether it is a checkout (`locateLibraryRoot`). */
  root: string;
  checkout: boolean;
  env?: Readonly<Record<string, string | undefined>>;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
  out?: (line: string) => void;
  err?: (line: string) => void;
}

/** `run-scenarios background`: answers the process exit code. */
export async function backgroundMain(argv: readonly string[], ctx: BackgroundMainContext): Promise<number> {
  const out = ctx.out ?? ((l: string) => console.log(l));
  const err = ctx.err ?? ((l: string) => console.error(l));
  let args: BackgroundArgs;
  try {
    args = parseBackgroundArgs(argv);
  } catch (e) {
    err(e instanceof Error ? e.message : String(e));
    return 2;
  }
  const dir = resolve(args.cards ?? join(ctx.root, 'docs/qa/scenarios/background'));
  if (!existsSync(dir)) {
    err(`no background card directory at ${dir}`);
    return 2;
  }
  const loaded = loadBackgroundCards(dir);
  if (loaded.refusals.length) {
    for (const r of loaded.refusals) err(`${r.file}: ${r.path || '(card)'}: ${r.message}`);
    return 2;
  }
  const unknown = (args.only ?? []).filter((id) => !loaded.cards.some((c) => c.card.id === id));
  if (unknown.length) {
    err(`--only names no background card ${unknown.map((u) => `\`${u}\``).join(', ')} in ${dir}`);
    return 2;
  }
  const chosen = loaded.cards.filter((c) => !args.only || args.only.includes(c.card.id));
  if (!chosen.length) {
    err(`no background card in ${dir}`);
    return 2;
  }

  let wire: Wire;
  let replay: ReplayWire | undefined;
  let auth: TargetAuth | undefined;
  let recorder: RecordingWire | undefined;
  if (args.replay) wire = replay = ReplayWire.fromFile(args.replay);
  else {
    const target = targetFromEnv(ctx.env ?? process.env);
    if ('refusal' in target) {
      err(target.refusal);
      return 2;
    }
    auth = target.auth;
    wire = new LiveWire(target, ctx.fetchImpl);
    if (args.recordWire) wire = recorder = new RecordingWire(wire);
  }
  const replaying = args.replay !== undefined;
  const sleep = replaying ? async () => {} : (ctx.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms))));
  const outDir = resolve(args.out ?? (ctx.checkout ? join(ctx.root, 'docs/qa/platform-checklist/runs') : 'scenario-runs'));
  mkdirSync(outDir, { recursive: true });

  const opts: RoundOptions = {
    repeats: args.repeats,
    maxPolls: Math.max(1, Math.ceil(args.timeoutSec / args.pollSec)),
    pollMs: Math.round(args.pollSec * 1000),
    keepRecords: args.keepRecords,
    sleep,
    ...(auth ? { auth } : {}),
    wireKind: replaying ? 'replay' : 'live',
    now: ctx.now ?? (() => new Date()),
    log: out,
  };
  let ended = 0;
  const records: BackgroundRecord[] = [];
  try {
    // A replay signs in where its recording did; the withheld credentials are never sent anywhere.
    await signIn(wire, replay ? (replay.holds('POST', SIGN_IN_PATH) ? { email: '', password: '' } : undefined) : auth);
    for (const { card, sha256 } of chosen) {
      const rec = await runBackgroundCard(wire, card, sha256, opts);
      const file = join(outDir, `${card.id}.background.${rec.startedAt.replace(/[:.]/g, '-')}.json`);
      writeFileSync(file, `${JSON.stringify(rec, null, 2)}\n`);
      out(totalsLine(rec));
      out(`record: ${file}`);
      ended += rec.totals.ended;
      records.push(rec);
    }
    out('');
    out(renderBackgroundTable(records));
  } finally {
    if (recorder && args.recordWire) recorder.save(args.recordWire);
  }
  if (ended === 0) {
    err(`exit ${NOTHING_MEASURED_EXIT}: no background run ended in this round, so nothing was measured; every record is written`);
    return NOTHING_MEASURED_EXIT;
  }
  return 0;
}
