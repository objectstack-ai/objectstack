#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * review-transcript-from-events — export a review sub-agent's turns from the session's event log, for a host that
 * keeps no transcript on disk.
 *
 * `verify-review-tier.mjs` judges a transcript: JSON Lines, one `assistant` entry per model turn naming the model
 * that SERVED it. A project-thread container keeps none — no `~/.claude/projects`, and a sub-agent's turns leave no
 * file anywhere — so a seat reviewing there had only the declared route (`TIER_DECLARED_LINE`). The session's own
 * event log still carries every sub-agent turn, server-side, read through the remote-session connector's
 * `list_events`. This script turns the saved pages of that log into the transcript the verifier already judges; it
 * is ⛔ never a second judge: the model check stays in `verify-review-tier.mjs`, and `post-stamped.mjs
 * --tier-evidence=` reads this script's `--out` exactly as it reads any other transcript.
 *
 * ## Usage — from the repo root
 *
 *   node scripts/pm/review-transcript-from-events.mjs --agent=AGENT_ID --out=PATH PAGE_FILE…
 *   node scripts/pm/review-transcript-from-events.mjs --self-test
 *
 * then `node scripts/pm/verify-review-tier.mjs PATH`, or `post-stamped.mjs --tier-evidence=PATH`.
 *
 * ## The pages it reads (measured on this harness)
 *
 * Each PAGE_FILE is one raw `list_events` answer for the session (no `kinds` filter, `limit` 100), saved whole:
 * `{"ccr":{"data":[EVENT…],"first_id":…,"last_id":…}}`. A page over the connector's output limit is saved by the
 * harness itself under `/tmp/claude-tool-results/`, so the seat never retypes the bytes. Pages may overlap; events
 * are deduplicated by `uuid` and ordered by `created_at`.
 *
 * Every event is `{created_at, KIND: {uuid, internal_anthropic_catchall: {...}}}` (KIND `assistant`, `user`,
 * `system`, …). The ones read, all inside `internal_anthropic_catchall`:
 *
 *   - `system`, `subtype: 'task_started'`: `task_id` (= the agent id) and `tool_use_id` (the parent's `Agent` call);
 *   - `assistant` with `agent_id` = the agent: one sub-agent turn — `message.model` is the SERVED model,
 *     `message.content[]` its blocks, `parent_tool_use_id` the spawning call;
 *   - `system`, `subtype: 'task_notification'`: `task_id`, `status: 'completed'` — the run finished;
 *   - the parent's `user` event (no `agent_id`) carrying the `tool_result` for that `tool_use_id`: its text ends with
 *     a harness-written `<usage>…tool_uses: N…</usage>`. Measured `N = 1` for a run of one `Bash` call plus its
 *     `SubagentHandback` call, so the hand-back is NOT counted;
 *   - `system` events whose `subtype` names a fallback (the connector documents `model_fallback` and
 *     `model_refusal_fallback`).
 *
 * ## Refusals — exit 1, one reason line
 *
 *   - a page that cannot be read, does not parse, or is not a `list_events` answer;
 *   - no `task_started` for the agent, or one naming two different spawning calls;
 *   - no `task_notification` for the agent with `status: 'completed'`;
 *   - the parent's `tool_result` for the spawning call, or its `tool_uses: N`, not found; or the agent's `tool_use`
 *     blocks (`SubagentHandback` excluded) not exactly N — the pages do not hold the whole run;
 *   - an agent turn whose `parent_tool_use_id` names another call;
 *   - zero turns of the agent;
 *   - a `system` event whose `subtype` contains `fallback`, or that carries the harness's fallback notice, when it
 *     names this agent OR falls inside the run window (`task_started` … `task_notification`, by `created_at`).
 *
 * ## Output — `--out`
 *
 * JSON Lines, one `{"type":"assistant","message":{"model":…,"content":[{"type":"tool_use","name":…}…]}}` per turn
 * of that agent only, in order. Tool inputs, text and thinking are dropped: the verifier reads the served model and
 * the tool names, nothing else, and the file stays free of the review's content. A turn with no served model is
 * written without one, so the verifier refuses it.
 *
 * ⛔ Nothing this script prints carries a model identifier, a path or page content.
 *
 * Boundary (unchanged from `verify-review-tier.mjs`): this catches honest failure. A seat feeding another run's
 * pages, or another agent's id, is the post-merge audit's job.
 *
 * Exit: 0 written · 1 refused (the reason is printed) · 2 usage.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { isEntrypoint } from '../invoked-as.mjs';
import { CONTRACT_REVIEW_TIER } from './dispatch-gates.mjs';
import { FALLBACK_NOTICE, judgeReviewTranscript } from './verify-review-tier.mjs';

export const EXIT_OK = 0;
export const EXIT_REFUSED = 1;
export const EXIT_USAGE = 2;

/** The sub-agent's hand-back call: the harness's `tool_uses: N` does not count it (measured). */
export const HANDBACK_TOOL = 'SubagentHandback';

/** The harness-written usage block in the parent's `Agent` tool_result, and the count inside it. */
const USAGE_TOOL_USES = /<usage>[\s\S]*?\btool_uses:\s*(\d+)\b[\s\S]*?<\/usage>/;

/** Every string inside a value, flattened. */
function stringsOf(value, out = []) {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const v of value) stringsOf(v, out);
  else if (value !== null && typeof value === 'object') for (const v of Object.values(value)) stringsOf(v, out);
  return out;
}

/**
 * Parse one saved page's text into its events. Pure.
 * @returns {{ ok: true, events: object[] } | { ok: false, reason: string }}
 */
export function parsePage(text, label = 'a page') {
  let page;
  try {
    page = JSON.parse(String(text ?? ''));
  } catch {
    return { ok: false, reason: `${label} is not JSON — save the list_events answer whole, as the harness wrote it` };
  }
  const data = page?.ccr?.data;
  if (!Array.isArray(data)) return { ok: false, reason: `${label} is not a list_events answer (no ccr.data array)` };
  return { ok: true, events: data };
}

/**
 * One event read flat: its kind, uuid, created_at (and its parsed time) and the catch-all body. Pure.
 * @returns {{ kind: string, uuid: string|null, at: string, time: number, body: object } | null}
 */
export function readEvent(event) {
  if (event === null || typeof event !== 'object' || Array.isArray(event)) return null;
  const kinds = Object.keys(event).filter((k) => k !== 'created_at');
  if (kinds.length !== 1) return null;
  const kind = kinds[0];
  const inner = event[kind];
  if (inner === null || typeof inner !== 'object') return null;
  const body = inner.internal_anthropic_catchall;
  if (body === null || typeof body !== 'object') return null;
  const at = typeof event.created_at === 'string' ? event.created_at : '';
  return { kind, uuid: typeof inner.uuid === 'string' ? inner.uuid : null, at, time: Date.parse(at), body };
}

/** Merge pages: dedupe by uuid (first seen wins), order by created_at (ties keep page order). Pure. */
export function mergeEvents(pages) {
  const seen = new Set();
  const out = [];
  for (const events of pages) {
    for (const raw of events) {
      const ev = readEvent(raw);
      if (ev === null) continue;
      if (ev.uuid !== null) {
        if (seen.has(ev.uuid)) continue;
        seen.add(ev.uuid);
      }
      out.push({ ...ev, order: out.length });
    }
  }
  const t = (e) => (Number.isNaN(e.time) ? Number.POSITIVE_INFINITY : e.time);
  return out.sort((a, b) => t(a) - t(b) || a.order - b.order);
}

/** The text of a tool_result block's content, string or text blocks. */
function toolResultText(block) {
  const c = block?.content;
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.map((x) => (typeof x === 'string' ? x : typeof x?.text === 'string' ? x.text : '')).join('\n');
  return '';
}

/**
 * Export one agent's turns from merged events. Pure.
 * @param {ReturnType<typeof mergeEvents>} events
 * @param {string} agent the sub-agent's id (`task_id` / `agent_id`)
 * @returns {{ ok: true, lines: string[], turns: number, toolUses: number } | { ok: false, reason: string }}
 */
export function exportAgentTranscript(events, agent) {
  if (typeof agent !== 'string' || agent === '') return { ok: false, reason: 'no agent id was given' };
  const sys = (e, subtype) => e.kind === 'system' && e.body.subtype === subtype && e.body.task_id === agent;

  const started = events.filter((e) => sys(e, 'task_started'));
  if (started.length === 0) return { ok: false, reason: 'no task_started event names the agent — the pages do not hold the start of its run, or the id is not a sub-agent of this session' };
  const spawnIds = [...new Set(started.map((e) => e.body.tool_use_id))];
  if (spawnIds.length !== 1 || typeof spawnIds[0] !== 'string' || spawnIds[0] === '') {
    return { ok: false, reason: 'the agent\'s task_started events do not name exactly one spawning call — one run cannot be told apart' };
  }
  const spawn = spawnIds[0];

  const done = events.filter((e) => sys(e, 'task_notification') && e.body.status === 'completed');
  if (done.length === 0) return { ok: false, reason: 'no task_notification with status completed names the agent — the run did not finish, or the pages stop before it did' };

  const from = started[0].time;
  const to = done[done.length - 1].time;
  const inWindow = (e) => !Number.isNaN(e.time) && !Number.isNaN(from) && !Number.isNaN(to) && e.time >= from && e.time <= to;
  for (const e of events) {
    if (e.kind !== 'system') continue;
    const subtype = typeof e.body.subtype === 'string' ? e.body.subtype : '';
    const fallback = /fallback/i.test(subtype) || stringsOf(e.body).some((s) => FALLBACK_NOTICE.test(s));
    if (!fallback) continue;
    if (e.body.task_id === agent || e.body.agent_id === agent || inWindow(e)) {
      return { ok: false, reason: 'a model-fallback system event names the agent or falls inside its run — the run may have left the tier it was spawned at' };
    }
  }

  let expected = null;
  let resultFound = false;
  for (const e of events) {
    if (e.kind !== 'user' || 'agent_id' in e.body) continue;
    const content = Array.isArray(e.body.message?.content) ? e.body.message.content : [];
    for (const block of content) {
      if (block?.type !== 'tool_result' || block.tool_use_id !== spawn) continue;
      resultFound = true;
      const m = USAGE_TOOL_USES.exec(toolResultText(block));
      if (!m) continue;
      const n = Number(m[1]);
      if (expected !== null && expected !== n) return { ok: false, reason: 'the parent holds two tool results for the spawning call with different tool_uses counts' };
      expected = n;
    }
  }
  if (!resultFound) return { ok: false, reason: 'the parent\'s tool_result for the spawning call is not in the pages — its harness-written tool_uses count cannot be read' };
  if (expected === null) return { ok: false, reason: 'the parent\'s tool_result for the spawning call carries no tool_uses count in a usage block' };

  const lines = [];
  let toolUses = 0;
  for (const e of events) {
    if (e.kind !== 'assistant' || e.body.agent_id !== agent) continue;
    const parent = e.body.parent_tool_use_id;
    if (parent !== undefined && parent !== null && parent !== spawn) {
      return { ok: false, reason: 'a turn of the agent names another spawning call — two runs share the id' };
    }
    const message = e.body.message ?? {};
    const content = (Array.isArray(message.content) ? message.content : [])
      .filter((c) => c?.type === 'tool_use' && typeof c.name === 'string')
      .map((c) => ({ type: 'tool_use', name: c.name }));
    toolUses += content.filter((c) => c.name !== HANDBACK_TOOL).length;
    const out = { type: 'assistant', message: { ...(typeof message.model === 'string' ? { model: message.model } : {}), content } };
    lines.push(JSON.stringify(out));
  }
  if (lines.length === 0) return { ok: false, reason: 'the pages hold no turn of the agent — nothing shows which model served it' };
  if (toolUses !== expected) {
    return { ok: false, reason: `the pages hold ${toolUses} tool call(s) of the agent (hand-back excluded) but the harness counted ${expected} — the pages do not hold the whole run` };
  }
  return { ok: true, lines, turns: lines.length, toolUses };
}

/**
 * Read page files, export the agent, write `out`. Never throws: every failure is a refusal.
 * @returns {{ ok: true, turns: number, toolUses: number } | { ok: false, reason: string }}
 */
export function exportFromFiles(pageFiles, agent, out) {
  if (!Array.isArray(pageFiles) || pageFiles.length === 0) return { ok: false, reason: 'no page file was given' };
  const pages = [];
  for (let i = 0; i < pageFiles.length; i += 1) {
    const label = `page ${i + 1}`;
    let text;
    try {
      text = readFileSync(pageFiles[i], 'utf8');
    } catch (err) {
      return { ok: false, reason: `${label} could not be read (${err?.code ?? 'read error'})` };
    }
    const page = parsePage(text, label);
    if (!page.ok) return page;
    pages.push(page.events);
  }
  const verdict = exportAgentTranscript(mergeEvents(pages), agent);
  if (!verdict.ok) return verdict;
  try {
    writeFileSync(out, `${verdict.lines.join('\n')}\n`, 'utf8');
  } catch (err) {
    return { ok: false, reason: `the --out file could not be written (${err?.code ?? 'write error'})` };
  }
  return { ok: true, turns: verdict.turns, toolUses: verdict.toolUses };
}

/** The one-line verdict a caller prints. ⛔ No model identifier, no path. */
export function verdictText(verdict) {
  return verdict.ok
    ? `review-transcript-from-events: PASS — exported ${verdict.turns} assistant turn(s) of the agent, ${verdict.toolUses} tool call(s) matching the harness count; judge it with verify-review-tier.mjs.`
    : `review-transcript-from-events: REFUSED — ${verdict.reason}.`;
}

/** Parse argv. @returns {{ ok: true, agent: string, out: string, pages: string[] } | { ok: false }} */
export function parseArgs(argv) {
  let agent = null;
  let out = null;
  const pages = [];
  for (const a of argv) {
    if (a === '') continue;
    if (a.startsWith('--agent=')) agent = a.slice('--agent='.length);
    else if (a.startsWith('--out=')) out = a.slice('--out='.length);
    else if (a.startsWith('-')) return { ok: false };
    else pages.push(a);
  }
  if (!agent || !out || pages.length === 0) return { ok: false };
  return { ok: true, agent, out, pages };
}

const USAGE = 'usage: node scripts/pm/review-transcript-from-events.mjs --agent=AGENT_ID --out=PATH PAGE_FILE…   (saved list_events pages of this session) · --self-test';

function main(argv) {
  const args = parseArgs(argv);
  if (!args.ok) {
    console.error(USAGE);
    return EXIT_USAGE;
  }
  const verdict = exportFromFiles(args.pages, args.agent, args.out);
  (verdict.ok ? console.log : console.error)(verdictText(verdict));
  return verdict.ok ? EXIT_OK : EXIT_REFUSED;
}

// ---------------------------------------------------------------------------
// Self-test — pinned battery NAMES with floors, and a verdict handshake (AGENTS.md, Writing a `--self-test`).
// ---------------------------------------------------------------------------

let selfTestReachedVerdict = false;

const SELF_TEST_BATTERIES = Object.freeze({
  'export: one agent\'s turns, deduped and ordered, inputs and text dropped': 6,
  'round trip: verify-review-tier passes an at-tier export and refuses an off-tier one': 4,
  'refuses: the run is not bracketed by a start and a completion': 5,
  'refuses: the tool calls do not match the harness count': 6,
  'refuses: a fallback event naming the agent or inside its run, and only there': 5,
  'refuses: a page that cannot be read, parsed or recognised, and zero turns': 5,
  'output: no model identifier, no path and no content in any verdict line or export': 3,
  'cli: arguments, exit codes and the written file': 5,
});
const SELF_TEST_BATTERY_FLOOR = 8;

function selfTest() {
  const TIER = CONTRACT_REVIEW_TIER;
  const OTHER = 'other-model-for-the-self-test';
  const AGENT = 'agent-self-test-1';
  const SPAWN = 'toolu_spawn_self_test';
  const SECRET = 'review-content-that-must-not-leak';
  const seen = new Map();
  let current = null;
  let failed = 0;
  const battery = (name) => {
    current = name;
  };
  const t = (label, ok) => {
    seen.set(current, (seen.get(current) ?? 0) + 1);
    if (ok) console.log(`  ✓ ${label}`);
    else {
      failed += 1;
      console.error(`  ✗ ${label}`);
    }
  };

  // Synthetic events in the measured shape: `{created_at, KIND: {uuid, internal_anthropic_catchall}}`.
  let seq = 0;
  const at = (s) => `2026-01-01T00:00:${String(s).padStart(2, '0')}.000000Z`;
  const ev = (kind, s, body, uuid = `u-${(seq += 1)}`) => ({ created_at: at(s), [kind]: { uuid, internal_anthropic_catchall: body } });
  const started = (s, task = AGENT, spawn = SPAWN) => ev('system', s, { subtype: 'task_started', task_id: task, tool_use_id: spawn, prompt: SECRET });
  const parentSpawn = (s) => ev('assistant', s, { parent_tool_use_id: null, message: { model: OTHER, content: [{ type: 'tool_use', id: SPAWN, name: 'Agent', input: { prompt: SECRET } }] } });
  const prompt = (s) => ev('user', s, { agent_id: AGENT, parent_tool_use_id: SPAWN, message: { role: 'user', content: [{ type: 'text', text: SECRET }] } });
  const turn = (s, model, names = ['Bash'], extra = {}) => ev('assistant', s, {
    agent_id: AGENT,
    parent_tool_use_id: SPAWN,
    message: { model, content: [{ type: 'thinking', thinking: SECRET }, { type: 'text', text: SECRET }, ...names.map((name) => ({ type: 'tool_use', id: `t-${name}`, name, input: { command: SECRET } }))] },
    ...extra,
  });
  const handback = (s, model) => turn(s, model, [HANDBACK_TOOL]);
  const notified = (s, status = 'completed', task = AGENT) => ev('system', s, { subtype: 'task_notification', task_id: task, status, tool_use_id: SPAWN, summary: SECRET });
  const result = (s, n, spawn = SPAWN) => ev('user', s, { parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: spawn, content: [{ type: 'text', text: `${SECRET}\nagentId: ${AGENT}\n<usage>subagent_tokens: 10\ntool_uses: ${n}\nduration_ms: 5</usage>` }] }] } });
  const run = (model = TIER, n = 2, opts = {}) => [
    parentSpawn(1),
    started(2),
    prompt(2),
    turn(3, model, ['Read']),
    turn(4, opts.second ?? model, ['Bash']),
    handback(5, model),
    notified(6),
    result(6, n),
  ];
  const exp = (pages, agent = AGENT) => exportAgentTranscript(mergeEvents(pages), agent);

  battery('export: one agent\'s turns, deduped and ordered, inputs and text dropped');
  const good = exp([run()]);
  t('an at-tier run exports one line per turn of the agent (three, the hand-back included)', good.ok && good.turns === 3 && good.toolUses === 2);
  t('every line is the verifier\'s shape: type assistant, the served model, tool_use names only', good.ok && good.lines.every((l) => {
    const e = JSON.parse(l);
    return e.type === 'assistant' && e.message.model === TIER && e.message.content.every((c) => c.type === 'tool_use' && Object.keys(c).join() === 'type,name');
  }));
  t('the parent\'s own turn (its Agent call) and another agent\'s turns are not exported', (() => {
    const other = ev('assistant', 4, { agent_id: 'another-agent', parent_tool_use_id: 'x', message: { model: OTHER, content: [] } });
    const v = exp([[...run(), other]]);
    return v.ok && v.turns === 3 && v.lines.every((l) => !l.includes('"Agent"') && JSON.parse(l).message.model === TIER);
  })());
  t('overlapping pages dedupe by uuid: the same run on two pages exports once', (() => {
    const events = run();
    const v = exp([events, events.slice(2)]);
    return v.ok && v.turns === 3;
  })());
  t('pages in any order export in created_at order (the hand-back last)', (() => {
    const events = run();
    const v = exp([events.slice(4), events.slice(0, 4).reverse()]);
    return v.ok && JSON.parse(v.lines[0]).message.content[0].name === 'Read' && JSON.parse(v.lines[2]).message.content[0].name === HANDBACK_TOOL;
  })());
  t('a turn with no served model is exported without one (the verifier refuses it, not this script)', (() => {
    const events = run();
    events[3] = ev('assistant', 3, { agent_id: AGENT, parent_tool_use_id: SPAWN, message: { content: [{ type: 'tool_use', name: 'Read' }] } });
    const v = exp([events]);
    return v.ok && !('model' in JSON.parse(v.lines[0]).message);
  })());

  battery('round trip: verify-review-tier passes an at-tier export and refuses an off-tier one');
  const judged = (v) => v.ok && judgeReviewTranscript(`${v.lines.join('\n')}\n`);
  t('⭐ an at-tier run → export → verify-review-tier PASS, every turn counted', (() => {
    const j = judged(good);
    return j && j.ok && j.turns === 3;
  })());
  t('⛔ a run spawned at another model → export → verify-review-tier REFUSED', (() => {
    const j = judged(exp([run(OTHER)]));
    return j && !j.ok;
  })());
  t('⛔ a run that switched model mid-run (one turn off the tier) → REFUSED', (() => {
    const j = judged(exp([run(TIER, 2, { second: OTHER })]));
    return j && !j.ok;
  })());
  t('⛔ a reviewer that spawned its own sub-agent → export carries the call → REFUSED', (() => {
    const events = run(TIER, 2);
    events[4] = turn(4, TIER, ['Agent']);
    const j = judged(exp([events]));
    return j && !j.ok && j.reason.includes('calls Agent');
  })());

  battery('refuses: the run is not bracketed by a start and a completion');
  t('no task_started for the agent refuses', !exp([run().filter((e) => e.system?.internal_anthropic_catchall?.subtype !== 'task_started')]).ok);
  t('a task_started for another agent only refuses (an id typed wrong)', !exp([run()], 'agent-not-in-pages').ok);
  t('no task_notification refuses (the run did not finish)', !exp([run().filter((e) => e.system?.internal_anthropic_catchall?.subtype !== 'task_notification')]).ok);
  t('a task_notification that is not completed refuses', (() => {
    const events = run();
    events[6] = notified(6, 'failed');
    return !exp([events]).ok;
  })());
  t('two task_started naming different spawning calls refuse (two runs under one id)', !exp([[...run(), started(7, AGENT, 'toolu_other')]]).ok);

  battery('refuses: the tool calls do not match the harness count');
  t('a harness count above the exported calls refuses (a page is missing)', (() => {
    const v = exp([run(TIER, 3)]);
    return !v.ok && v.reason.includes('harness counted 3');
  })());
  t('a harness count below the exported calls refuses', !exp([run(TIER, 1)]).ok);
  t('⛔ the hand-back call is NOT counted: a count that includes it refuses', !exp([run(TIER, 3)]).ok && exp([run(TIER, 2)]).ok);
  t('a missing turn (a page that stops early) refuses on the count', !exp([run().filter((_, i) => i !== 4)]).ok);
  t('no parent tool_result for the spawning call refuses', (() => {
    const v = exp([run().filter((e) => !(e.user && e.user.internal_anthropic_catchall.parent_tool_use_id === null))]);
    return !v.ok && v.reason.includes('tool_result');
  })());
  t('a tool_result with no usage block refuses, and a sub-agent\'s own tool_result is not the parent\'s', (() => {
    const events = run();
    events[7] = ev('user', 6, { parent_tool_use_id: null, message: { content: [{ type: 'tool_result', tool_use_id: SPAWN, content: 'no usage here' }] } });
    const inner = run().slice(0, 7).concat(ev('user', 6, { agent_id: AGENT, parent_tool_use_id: SPAWN, message: { content: [{ type: 'tool_result', tool_use_id: SPAWN, content: '<usage>tool_uses: 2</usage>' }] } }));
    return !exp([events]).ok && !exp([inner]).ok;
  })());

  battery('refuses: a fallback event naming the agent or inside its run, and only there');
  const fb = (s, subtype, extra = {}) => ev('system', s, { subtype, ...extra });
  t('⛔ a model_fallback event naming the agent refuses, even outside the window', !exp([[...run(), fb(30, 'model_fallback', { task_id: AGENT })]]).ok);
  t('⛔ a model_refusal_fallback event inside the run window refuses, whoever it names', !exp([[...run(), fb(4, 'model_refusal_fallback')]]).ok);
  t('⛔ a system event carrying the harness fallback notice inside the window refuses', !exp([[...run(), fb(4, 'notice', { text: 'This agent switched to another model because its earlier model could not be used.' })]]).ok);
  t('control: a fallback for another agent, outside the window, does not refuse', exp([[...run(), fb(40, 'model_fallback', { task_id: 'another-agent' })]]).ok);
  t('control: an ordinary system event inside the window (task_updated) does not refuse', exp([[...run(), fb(5, 'task_updated', { task_id: AGENT })]]).ok);

  battery('refuses: a page that cannot be read, parsed or recognised, and zero turns');
  t('a page that is not JSON refuses', !parsePage('{"ccr":').ok);
  t('a JSON page with no ccr.data array refuses', !parsePage('{"data":[]}').ok && !parsePage('[1]').ok);
  t('a saved page parses to its events', (() => {
    const p = parsePage(JSON.stringify({ ccr: { data: run(), first_id: 'a', last_id: 'b' } }));
    return p.ok && p.events.length === 8;
  })());
  t('zero turns of the agent refuses', (() => {
    const v = exp([[started(2), notified(6), result(6, 0)]]);
    return !v.ok && v.reason.includes('no turn');
  })());
  t('no agent id refuses', !exportAgentTranscript(mergeEvents([run()]), '').ok);

  battery('output: no model identifier, no path and no content in any verdict line or export');
  const dir = mkdtempSync(join(tmpdir(), 'review-transcript-from-events-'));
  try {
    const verdicts = [
      good,
      exp([run(TIER, 3)]),
      exp([[...run(), fb(4, 'model_fallback')]]),
      exportFromFiles([join(dir, 'missing.json')], AGENT, join(dir, 'out.jsonl')),
    ];
    const lines = verdicts.map(verdictText);
    t('no verdict line carries the tier value or the other model', lines.every((l) => !l.includes(TIER) && !l.includes(OTHER)));
    t('no verdict line carries a path it read or wrote', lines.every((l) => !l.includes(dir)));
    t('⛔ the export carries no prompt, text, thinking or tool input', good.lines.every((l) => !l.includes(SECRET)) && lines.every((l) => !l.includes(SECRET)));

    battery('cli: arguments, exit codes and the written file');
    t('parseArgs needs --agent, --out and at least one page', !parseArgs([`--out=${dir}/o`, 'p']).ok && !parseArgs([`--agent=${AGENT}`, 'p']).ok && !parseArgs([`--agent=${AGENT}`, `--out=${dir}/o`]).ok && !parseArgs([`--agent=${AGENT}`, `--out=${dir}/o`, '--bogus', 'p']).ok);
    t('parseArgs reads several pages', (() => {
      const a = parseArgs([`--agent=${AGENT}`, `--out=${dir}/o`, 'p1', 'p2']);
      return a.ok && a.pages.length === 2 && a.agent === AGENT;
    })());
    const events = run();
    const p1 = join(dir, 'p1.json');
    const p2 = join(dir, 'p2.json');
    const out = join(dir, 'review.jsonl');
    writeFileSync(p1, JSON.stringify({ ccr: { data: events.slice(0, 5), first_id: 'a', last_id: 'b' } }), 'utf8');
    writeFileSync(p2, JSON.stringify({ ccr: { data: events.slice(3), first_id: 'c', last_id: 'd' } }), 'utf8');
    t('⭐ two saved pages → the file is written and the verifier passes it', (() => {
      const v = exportFromFiles([p1, p2], AGENT, out);
      const j = judgeReviewTranscript(readFileSync(out, 'utf8'));
      return v.ok && v.turns === 3 && j.ok && j.turns === 3;
    })());
    t('main: exit 0 on export, 1 on refusal, 2 on usage', (() => {
      const log = console.log;
      const err = console.error;
      console.log = () => {};
      console.error = () => {};
      try {
        return main([`--agent=${AGENT}`, `--out=${out}`, p1, p2]) === EXIT_OK
          && main([`--agent=nobody`, `--out=${out}`, p1, p2]) === EXIT_REFUSED
          && main([`--agent=${AGENT}`, p1]) === EXIT_USAGE;
      } finally {
        console.log = log;
        console.error = err;
      }
    })());
    t('an unreadable page and an unwritable --out refuse, never throw', !exportFromFiles([join(dir, 'missing.json')], AGENT, out).ok && !exportFromFiles([p1, p2], AGENT, join(dir, 'no-such-dir', 'o.jsonl')).ok);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  const floorFailure = (message) => {
    failed += 1;
    console.error(`✗ self-test floor: ${message}`);
  };
  const declared = Object.keys(SELF_TEST_BATTERIES);
  if (declared.length < SELF_TEST_BATTERY_FLOOR) {
    floorFailure(`SELF_TEST_BATTERIES declares ${declared.length} batteries, below the pinned ${SELF_TEST_BATTERY_FLOOR}.`);
  }
  for (const [name, count] of seen) {
    if (!(name in SELF_TEST_BATTERIES)) floorFailure(`battery "${name}" registered ${count} case(s) but is not declared.`);
  }
  for (const name of declared) {
    const count = seen.get(name) ?? 0;
    if (count < SELF_TEST_BATTERIES[name]) {
      floorFailure(
        count === 0
          ? `battery "${name}" DID NOT RUN — 0 cases registered, ${SELF_TEST_BATTERIES[name]} pinned.`
          : `battery "${name}" registered ${count} case(s), below its pinned floor of ${SELF_TEST_BATTERIES[name]}.`,
      );
    }
  }
  if (failed > 0) {
    console.error(`\n✗ review-transcript-from-events self-test: ${failed} failure(s) (cases and floor).`);
    process.exit(1);
  }
  console.log(`\n✓ review-transcript-from-events self-test: ${[...seen.values()].reduce((a, b) => a + b, 0)} cases pass across ${declared.length} batteries.`);
  selfTestReachedVerdict = true;
  return 0;
}

if (isEntrypoint(import.meta.url)) {
  if (process.argv.includes('--self-test')) {
    const code = selfTest();
    if (!selfTestReachedVerdict) {
      console.error('\n✗ review-transcript-from-events self-test: selfTest() returned without reaching its verdict, so no success line was printed.');
      process.exit(1);
    }
    process.exit(code);
  } else {
    process.exit(main(process.argv.slice(2)));
  }
}
