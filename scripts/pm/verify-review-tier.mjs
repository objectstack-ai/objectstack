#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * verify-review-tier — was a contract-review sub-agent SERVED at `CONTRACT_REVIEW_TIER`?
 *
 * A `## Contract review` record names its tier as the constant's NAME (`Served-tier: CONTRACT_REVIEW_TIER`),
 * because no model identifier may land in a comment. The name is a declaration the seat writes; nothing in the
 * record proves which model served the review. A sub-agent launched without its tier's model parameter, or one
 * the harness switched to another model mid-run, writes a record that reads exactly like an at-tier one. This
 * script reads the reviewer's own transcript — the evidence that never leaves the seat's container — and answers
 * whether every turn of it was served at the tier.
 *
 * ## Usage — from the repo root
 *
 *   node scripts/pm/verify-review-tier.mjs PATH      # the transcript of the run that reviewed
 *   node scripts/pm/verify-review-tier.mjs --self-test
 *
 * `post-stamped.mjs --tier-evidence=PATH` runs the same check before it writes a record that names the tier.
 *
 * ## The transcript it reads (measured on this harness, every shape)
 *
 * Two transcripts kept on disk, one format: a review SUB-AGENT's output file (the Agent tool names it when the agent starts), and
 * a SESSION's own transcript (`~/.claude/projects/SLUG/SESSION.jsonl`) for a review the session ran itself — a card
 * thread, or a seat reviewing in-seat. The session form carries every turn of the session, so it passes only when
 * the WHOLE session ran at the tier; a session that ran at another tier refuses, as it should. Measured: a session
 * transcript adds `queue-operation`, `last-prompt`, `mode` and `system` (`stop_hook_summary`) entries beside the
 * same `assistant` and `attachment` entries; none of the extra kinds carries a model, so they are not judged.
 *
 * A third source, same format, for a host that keeps NO transcript (a project-thread container: no
 * `~/.claude/projects`, and a sub-agent's turns leave no file): `review-transcript-from-events.mjs` exports one review
 * sub-agent's turns from the session's saved `list_events` pages — one `assistant` entry per turn, the served model
 * and the tool names only — refusing a run the pages do not hold whole (no start or completion, a tool count off the
 * harness's own, the hand-back the completion names absent, an event naming the run it cannot read) with
 * `incomplete:`, and one a fallback event touches or a turn under another spawning call with `rerun:`. This script
 * judges that file like any other.
 *
 * JSON Lines, one entry per line. An entry with `type: 'assistant'` is one model turn: `message.model` is the
 * model that SERVED it, `requestedModel` the one the harness asked for and `advisorModel` the one it consults
 * (measured equal to the served model on every turn). An entry with `type: 'attachment'`
 * whose `attachment.type` is `model` carries `attachment.identity.modelId`, the model the run was told it is.
 * The model-fallback notice ("switched to … because its earlier model could not be used") was seen only in the
 * parent's completion notification, never in the sub-agent's file; a mid-run switch shows in the file as a turn
 * served by another model, which refuses on its own. The notice is still refused if a harness-written `system`
 * entry carries it. ⛔ The notice is NOT searched in tool results, assistant text or attachments: a review that
 * reads this file, the rulebook or a memory note quoting the notice would refuse itself.
 *
 * ## Verdict — passes ONLY when all of these hold
 *
 *   - the file reads, is non-empty, and every non-blank line parses as a JSON object;
 *   - at least one assistant turn exists, and every one names a served model equal to `CONTRACT_REVIEW_TIER`
 *     (a turn with no model field refuses: a turn nobody can attribute is not a turn at the tier);
 *   - every `requestedModel`, every `advisorModel` and every `model` attachment present names the same value;
 *   - no assistant turn calls a tool that runs or drives ANOTHER agent (`SUB_AGENT_TOOLS`, `SUB_AGENT_TOOL_SHAPES`,
 *     read by `handsWorkToAnotherAgent`): that agent's turns
 *     live in its own file, so this one cannot show them at the tier, nor which agent served the review — the
 *     evidence is the transcript of the agent that RAN the review, one that ran no other (a seat that reviewed
 *     in-seat while it ran unrelated agents passes the review's own sub-agent file, or reviews in a fresh agent);
 *   - no `system` entry carries the fallback notice.
 *
 * Model values are compared EXACTLY. A context-window suffix on an id would refuse an at-tier run, which fails
 * closed; measured: a session configured with a suffixed id records every model field without it.
 *
 * ⛔ Output carries no model identifier and no transcript content: a seat may quote it, and AGENTS.md keeps model
 * identifiers out of every GitHub artefact. A turn served elsewhere is named by its line number only.
 *
 * Boundary: this catches honest failure (a missing model parameter, a mid-run fallback, a review handed on to a
 * sub-agent). It does not stop a seat writing a false record, passing another run's transcript or cutting one
 * short; that is the post-merge audit's job, and it reads the record, not the run.
 *
 * Exit: 0 served at the tier · 1 refused (the reason is printed) · 2 usage.
 */

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { isEntrypoint } from '../invoked-as.mjs';
import { CONTRACT_REVIEW_TIER, CONTRACT_REVIEW_TIER_NAME } from './dispatch-gates.mjs';

export const EXIT_OK = 0;
export const EXIT_REFUSED = 1;
export const EXIT_USAGE = 2;

/** The harness's model-fallback notice, as the completion notification words it. */
export const FALLBACK_NOTICE = /\bswitched to\b[^\n]*\bbecause its earlier model could not be used\b/i;

/**
 * The tools that run or drive another agent, whose turns land in that agent's own transcript: the harness's
 * sub-agent spawn (and its older name), a workflow of sub-agents, and a message to a running agent.
 */
export const SUB_AGENT_TOOLS = Object.freeze(['Agent', 'Task', 'Workflow', 'SendMessage']);

/**
 * The same refusal by SHAPE (#33729 N3), because an exact-name list misses a door it was never told about:
 *   - `Skill`: a skill can fork into a sub-agent, and the call reads the same in this file whether it forked or not;
 *   - a connector tool (`mcp__SERVER__TOOL`, the spelling measured in a session transcript) whose tool name starts
 *     with a verb that sends to or starts another agent, thread or session (`send_message`, `message_thread`,
 *     `start_remote_control`, `fire_trigger`), or that names a trigger (a trigger runs a session).
 * ⛔ Fail closed: a read-only connector tool that happens to fit refuses too, and the remedy is the same one —
 * review in an agent that calls none of these.
 */
export const SUB_AGENT_TOOL_SHAPES = Object.freeze([
  /^Skill$/,
  /^mcp__.+__(?:send|message|start|fire|spawn|dispatch|delegate)(?:_\w*)?$/i,
  /^mcp__.+__\w*_triggers?$/i,
]);

/** A connector tool's first word that sends to, starts or drives another agent, thread or session. */
export const HAND_OFF_VERBS = Object.freeze(['send', 'message', 'start', 'fire', 'spawn', 'dispatch', 'delegate', 'interrupt']);
/** A word naming what a hand-off reaches; under any first word but a read verb it refuses too. */
export const HAND_OFF_TARGETS = Object.freeze(['session', 'agent', 'subagent', 'copilot', 'thread', 'trigger', 'worker']);
/** First words that only read. */
export const READ_VERBS = Object.freeze(['get', 'list', 'read', 'search', 'fetch', 'view', 'describe', 'query']);

/**
 * The words of a connector tool's name (`mcp__SERVER__TOOL`, the part after the last `__`), split on `_`, `-` and
 * camelCase humps and lower-cased; null for a name that is not a connector tool. Pure.
 */
export function connectorToolWords(name) {
  const m = /^mcp__.+__(.+)$/.exec(String(name ?? ''));
  if (!m) return null;
  return m[1].replace(/([a-z0-9])([A-Z])/g, '$1_$2').split(/[_-]+/).filter(Boolean).map((w) => w.toLowerCase());
}

/**
 * The shapes by WORD (#33765 N-d), beside the snake_case regexes above: a connector tool whose first word is a
 * hand-off verb in any spelling (`sendMessage`, `send-message`, `interrupt_session`), or that names a hand-off
 * target under any first word but a read verb (`request_copilot_review`, `create_session`, `run_session`). Pure.
 */
export function connectorHandsOff(name) {
  const words = connectorToolWords(name);
  if (!words || words.length === 0) return false;
  if (HAND_OFF_VERBS.includes(words[0])) return true;
  return !READ_VERBS.includes(words[0]) && words.some((w) => HAND_OFF_TARGETS.includes(w) || HAND_OFF_TARGETS.includes(w.replace(/s$/, '')));
}

/** Does a `tool_use` name run or drive another agent? Exact names first, then the shapes. Pure. */
export function handsWorkToAnotherAgent(name) {
  return typeof name === 'string' && (SUB_AGENT_TOOLS.includes(name) || SUB_AGENT_TOOL_SHAPES.some((re) => re.test(name)) || connectorHandsOff(name));
}

/** Every string inside a value, flattened — for the notice scan of a harness `system` entry. */
function stringsOf(value, out = []) {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const v of value) stringsOf(v, out);
  else if (value !== null && typeof value === 'object') for (const v of Object.values(value)) stringsOf(v, out);
  return out;
}

/**
 * Judge one transcript's text. Pure.
 * @param {string} text the transcript file's contents
 * @param {string} tier the model value every turn must equal; defaults to `CONTRACT_REVIEW_TIER`
 * @returns {{ ok: true, turns: number } | { ok: false, reason: string }}
 */
export function judgeReviewTranscript(text, tier = CONTRACT_REVIEW_TIER) {
  const name = CONTRACT_REVIEW_TIER_NAME;
  const raw = String(text ?? '');
  if (raw.trim() === '') return { ok: false, reason: 'the transcript is empty — no turn can be read, so none is at the tier' };
  let turns = 0;
  const lines = raw.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (line === '') continue;
    const at = `line ${i + 1}`;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      return { ok: false, reason: `${at} is not JSON — a transcript that does not parse whole cannot show every turn` };
    }
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      return { ok: false, reason: `${at} is not a JSON object — not a transcript entry` };
    }
    if (entry.type === 'assistant') {
      turns += 1;
      const served = entry.message?.model;
      if (typeof served !== 'string' || served === '') {
        return { ok: false, reason: `${at} is an assistant turn with no served model — a turn nobody can attribute is not at ${name}` };
      }
      if (served !== tier) return { ok: false, reason: `${at} is an assistant turn served by a model other than ${name}` };
      if ('requestedModel' in entry && entry.requestedModel !== tier) {
        return { ok: false, reason: `${at} is an assistant turn whose requested model is not ${name}` };
      }
      if (entry.advisorModel !== undefined && entry.advisorModel !== null && entry.advisorModel !== tier) {
        return { ok: false, reason: `${at} is an assistant turn whose advisor model is not ${name}` };
      }
      const content = Array.isArray(entry.message?.content) ? entry.message.content : [];
      const spawn = content.find((c) => c?.type === 'tool_use' && handsWorkToAnotherAgent(c?.name));
      if (spawn) {
        return { ok: false, reason: `${at} calls ${spawn.name}, so this file cannot show which agent served the review, and part of the run is in a file this one does not name — pass the transcript of the agent that ran the review, one that called no other agent: a review sub-agent's own output file, or a session that reviewed without running any other agent` };
      }
    } else if (entry.type === 'attachment' && entry.attachment?.type === 'model') {
      if (entry.attachment?.identity?.modelId !== tier) {
        return { ok: false, reason: `${at} tells the run it is a model other than ${name}` };
      }
    } else if (entry.type === 'system' && stringsOf(entry).some((s) => FALLBACK_NOTICE.test(s))) {
      return { ok: false, reason: `${at} carries the harness's model-fallback notice — the run left ${name}` };
    }
  }
  if (turns === 0) return { ok: false, reason: `no assistant turn names a served model — nothing shows the review ran at ${name}` };
  return { ok: true, turns };
}

/** Read a transcript file and judge it. Never throws: an unreadable file is a refusal. */
export function verifyReviewTranscriptFile(path, tier = CONTRACT_REVIEW_TIER) {
  if (typeof path !== 'string' || path === '') return { ok: false, reason: 'no transcript path was given' };
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (err) {
    return { ok: false, reason: `the transcript could not be read (${err.code ?? 'read error'})` };
  }
  return judgeReviewTranscript(text, tier);
}

/**
 * Does this HOST keep a session transcript — any `SLUG/SESSION.jsonl` directly under a projects directory
 * (`$CLAUDE_CONFIG_DIR/projects` when that is set, and `$HOME/.claude/projects`)? The declared-tier route
 * (`TIER_DECLARED_LINE`, ruling record 7463159328) is for a host that keeps NONE, so a writer refuses the line
 * where this answers `held` (review 7463721907, S2 item 3).
 *
 * The narrowest probe that is honest, measured: the harness's session id names no directory under the projects
 * directory on the host the card measured, and `SLUG` is spelled from the directory the session was LAUNCHED in,
 * which a script cannot see — so neither the session nor the project can be picked out, and any session transcript
 * of the host counts. Sub-agent files deeper in the tree are not looked for: the session file sits beside them.
 * Fail closed: a projects directory that exists but cannot be read answers `held` (a transcript may be there); only
 * one that is absent (ENOENT, ENOTDIR) answers nothing. Pure but for the directory reads; `env` is injectable so the
 * self-test drives a fake HOME. ⛔ The answer carries no path: a caller may print it.
 *
 * @returns {{ held: boolean, reason: string }}
 */
export function hostTranscriptHeld(env = process.env) {
  const home = typeof env.HOME === 'string' && env.HOME !== '' ? env.HOME : homedir();
  const roots = [...(typeof env.CLAUDE_CONFIG_DIR === 'string' && env.CLAUDE_CONFIG_DIR !== '' ? [join(env.CLAUDE_CONFIG_DIR, 'projects')] : []), join(home, '.claude', 'projects')];
  const absent = (err) => err?.code === 'ENOENT' || err?.code === 'ENOTDIR';
  for (const root of roots) {
    let slugs;
    try {
      slugs = readdirSync(root, { withFileTypes: true });
    } catch (err) {
      if (absent(err)) continue;
      return { held: true, reason: `a projects directory could not be read (${err?.code ?? 'read error'}), so a session transcript there cannot be ruled out` };
    }
    for (const slug of slugs.filter((d) => d.isDirectory())) {
      let files;
      try {
        files = readdirSync(join(root, slug.name), { withFileTypes: true });
      } catch (err) {
        if (absent(err)) continue;
        return { held: true, reason: `a project directory could not be read (${err?.code ?? 'read error'}), so a session transcript there cannot be ruled out` };
      }
      if (files.some((f) => !f.isDirectory() && f.name.endsWith('.jsonl'))) return { held: true, reason: 'this host keeps a session transcript (a SESSION.jsonl under its projects directory)' };
    }
  }
  return { held: false, reason: 'this host keeps no session transcript (no SESSION.jsonl under its projects directory)' };
}

/** The one-line verdict a caller prints. ⛔ No model identifier, no path. */
export function verdictText(verdict) {
  return verdict.ok
    ? `verify-review-tier: PASS — ${verdict.turns} assistant turn(s), every one served at ${CONTRACT_REVIEW_TIER_NAME}.`
    : `verify-review-tier: REFUSED — ${verdict.reason}.`;
}

// ---------------------------------------------------------------------------
// Self-test — pinned battery NAMES with floors, and a verdict handshake (AGENTS.md, Writing a `--self-test`).
// ---------------------------------------------------------------------------

let selfTestReachedVerdict = false;

const SELF_TEST_BATTERIES = Object.freeze({
  'passes: every turn at the tier': 4,
  'refuses: a turn, a request or an identity off the tier': 5,
  'refuses: an advisor off the tier, and a run that hands work to another agent': 10,
  'refuses: the fallback notice in a harness entry, and only there': 3,
  'refuses: no model field, empty, unparseable or unreadable': 6,
  'output: no model identifier and no path in any verdict line': 2,
  'host: whether a session transcript is kept, on a fake HOME': 6,
});
const SELF_TEST_BATTERY_FLOOR = 7;

function selfTest() {
  const TIER = CONTRACT_REVIEW_TIER;
  const OTHER = 'other-model-for-the-self-test';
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
  const jl = (...entries) => entries.map((e) => (typeof e === 'string' ? e : JSON.stringify(e))).join('\n');
  const user = { type: 'user', message: { role: 'user', content: 'review this' } };
  const turn = (model, requested = model) => ({ type: 'assistant', requestedModel: requested, message: { role: 'assistant', model, content: [] } });
  const ident = (modelId) => ({ type: 'attachment', attachment: { type: 'model', identity: { modelId } } });
  const NOTICE = 'This agent switched to another model because its earlier model could not be used.';
  const toolResult = (text) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: text }] } });

  battery('passes: every turn at the tier');
  const pass = judgeReviewTranscript(jl(user, ident(TIER), turn(TIER), turn(TIER)));
  t('all turns at the tier, with a matching identity attachment, pass and count the turns', pass.ok && pass.turns === 2);
  t('a turn with no requestedModel key still passes on its served model', judgeReviewTranscript(jl(user, { type: 'assistant', message: { model: TIER } })).ok);
  t('blank lines and a trailing newline are not entries', judgeReviewTranscript(`${jl(user, turn(TIER))}\n\n`).ok);
  const session = (...turns) => jl({ type: 'queue-operation', operation: 'enqueue' }, user, { type: 'last-prompt' }, ident(TIER), ...turns, { type: 'system', subtype: 'stop_hook_summary', content: 'hooks ran' }, { type: 'mode', mode: 'auto' });
  t('⭐ a SESSION transcript (a card thread or in-seat review) run wholly at the tier passes: its extra entry kinds carry no model', judgeReviewTranscript(session(turn(TIER), turn(TIER))).ok);

  battery('refuses: a turn, a request or an identity off the tier');
  t('one off-tier turn among at-tier turns refuses, naming its line', (() => {
    const v = judgeReviewTranscript(jl(user, turn(TIER), turn(OTHER), turn(TIER)));
    return !v.ok && v.reason.startsWith('line 3 ');
  })());
  t('a run served entirely off the tier refuses', !judgeReviewTranscript(jl(user, turn(OTHER), turn(OTHER))).ok);
  t('a turn served at the tier but requested as another model refuses', !judgeReviewTranscript(jl(user, turn(TIER, OTHER))).ok);
  t('a model attachment naming another model refuses', !judgeReviewTranscript(jl(user, ident(OTHER), turn(TIER))).ok);
  t('⛔ a SESSION transcript with one turn at another tier (a session that switched, or ran its own work elsewhere) refuses', !judgeReviewTranscript(session(turn(TIER), turn(OTHER), turn(TIER))).ok);

  battery('refuses: an advisor off the tier, and a run that hands work to another agent');
  const advised = (advisor) => ({ ...turn(TIER), advisorModel: advisor });
  const calls = (name) => ({ ...turn(TIER), message: { role: 'assistant', model: TIER, content: [{ type: 'tool_use', name, input: {} }] } });
  t('an advisor model equal to the tier passes, and a null one is no advisor', judgeReviewTranscript(jl(user, advised(TIER), advised(null))).ok);
  t('an advisor model off the tier refuses, naming its line', (() => {
    const v = judgeReviewTranscript(jl(user, turn(TIER), advised(OTHER)));
    return !v.ok && v.reason.startsWith('line 3 ') && v.reason.includes('advisor');
  })());
  t('⛔ a review that spawns a sub-agent refuses: its turns are in another file (a nested reviewer)', !judgeReviewTranscript(jl(user, calls('Agent'), turn(TIER))).ok);
  t('⛔ a SESSION transcript that delegated its review refuses, whatever served the sub-agent', !judgeReviewTranscript(session(turn(TIER), calls('Agent'), turn(TIER))).ok);
  t('⛔ the older spawn name, a workflow and a message to a running agent refuse too', ['Task', 'Workflow', 'SendMessage'].every((n) => !judgeReviewTranscript(jl(user, calls(n))).ok));
  t('the refusal names the REVIEWING agent\'s transcript, not the spawned one (a seat that reviewed in-seat beside unrelated agents)', (() => {
    const v = judgeReviewTranscript(session(calls('Agent'), turn(TIER)));
    return !v.ok && v.reason.includes('the transcript of the agent that ran the review') && !v.reason.includes("that agent's own transcript");
  })());
  t('a tool that runs in this agent (Read, Bash) passes', judgeReviewTranscript(jl(user, calls('Read'), calls('Bash'))).ok);
  t('⛔ #33729 N3: a skill (it can fork into a sub-agent) refuses, naming the call', (() => {
    const v = judgeReviewTranscript(jl(user, calls('Skill'), turn(TIER)));
    return !v.ok && v.reason.includes('calls Skill');
  })());
  t('⛔ #33729 N3: a connector tool that messages or starts another thread, session or trigger refuses',
    ['mcp__hearthbot__message_thread', 'mcp__hearthbot__message_coordinator', 'mcp__claude-code-remote__send_message', 'mcp__hearthbot__start_remote_control', 'mcp__claude-code-remote__fire_trigger', 'mcp__claude-code-remote__create_trigger']
      .every((n) => !judgeReviewTranscript(jl(user, calls(n))).ok));
  t('control: a connector tool that reads (a GitHub file, a thread\'s messages) and a name merely containing a verb pass',
    ['mcp__github__get_file_contents', 'mcp__hearthbot__read_thread', 'mcp__github__pull_request_read', 'SkillSearch', 'mcp__x__resend_log']
      .every((n) => judgeReviewTranscript(jl(user, calls(n), turn(TIER))).ok));
  t('⛔ #33765 N-d: a camelCase or hyphenated hand-off verb refuses',
    ['mcp__x__sendMessage', 'mcp__x__send-message', 'mcp__x__startThread', 'mcp__x__fire-trigger', 'mcp__x__SendMessage']
      .every((n) => !judgeReviewTranscript(jl(user, calls(n))).ok));
  t('⛔ #33765 N-d: a hand-off under another verb (a copilot review, a session interrupted, created or run) refuses',
    ['mcp__github__request_copilot_review', 'mcp__claude-code-remote__interrupt_session', 'mcp__claude-code-remote__create_session', 'mcp__x__run_session', 'mcp__x__createRemoteSession', 'mcp__x__run-agent']
      .every((n) => !judgeReviewTranscript(jl(user, calls(n))).ok));
  t('#33765 N-d control: a read verb before a target word, and a word that merely starts with a verb, pass',
    ['mcp__claude-code-remote__get_session', 'mcp__claude-code-remote__list_sessions', 'mcp__hearthbot__read_thread', 'mcp__x__messages_list', 'mcp__x__sender_info', 'mcp__github__get_me']
      .every((n) => judgeReviewTranscript(jl(user, calls(n), turn(TIER))).ok));

  battery('refuses: the fallback notice in a harness entry, and only there');
  t('a system entry carrying the fallback notice refuses', !judgeReviewTranscript(jl(user, turn(TIER), { type: 'system', content: NOTICE })).ok);
  t('the notice nested in a system entry still refuses', !judgeReviewTranscript(jl(user, turn(TIER), { type: 'system', data: { lines: [NOTICE] } })).ok);
  t('⛔ the notice quoted in a tool result (a reviewer reading the rulebook) does NOT refuse', judgeReviewTranscript(jl(user, toolResult(NOTICE), turn(TIER))).ok);

  battery('refuses: no model field, empty, unparseable or unreadable');
  t('an assistant turn with no model field refuses', !judgeReviewTranscript(jl(user, { type: 'assistant', message: { role: 'assistant', content: [] } })).ok);
  t('a transcript with no assistant turn refuses', !judgeReviewTranscript(jl(user, ident(TIER))).ok);
  t('an empty transcript refuses', !judgeReviewTranscript('').ok && !judgeReviewTranscript('  \n\n').ok);
  t('a line that is not JSON refuses (a torn last line too)', !judgeReviewTranscript(`${jl(user, turn(TIER))}\n{"type":"assis`).ok);
  t('a JSON value that is not an object refuses', !judgeReviewTranscript(jl(user, '[1,2]', turn(TIER))).ok);
  t('a path that does not exist refuses with a reason, never throws', (() => {
    const v = verifyReviewTranscriptFile('/nonexistent/verify-review-tier-self-test.output');
    return !v.ok && v.reason.includes('could not be read') && !verifyReviewTranscriptFile('').ok;
  })());

  battery('output: no model identifier and no path in any verdict line');
  const lines = [
    verdictText(pass),
    verdictText(judgeReviewTranscript(jl(user, turn(OTHER)))),
    verdictText(judgeReviewTranscript(jl(user, ident(OTHER), turn(TIER)))),
    verdictText(judgeReviewTranscript(jl(user, turn(TIER, OTHER)))),
    verdictText(verifyReviewTranscriptFile('/nonexistent/verify-review-tier-self-test.output')),
  ];
  t('no verdict line carries the tier value or the other model', lines.every((l) => !l.includes(TIER) && !l.includes(OTHER)));
  t('no verdict line carries the path it read', lines.every((l) => !l.includes('/nonexistent/')));

  battery('host: whether a session transcript is kept, on a fake HOME');
  const fake = mkdtempSync(join(tmpdir(), 'verify-review-tier-host-'));
  try {
    const home = (name) => join(fake, name);
    const projects = (name) => join(home(name), '.claude', 'projects');
    mkdirSync(home('none'), { recursive: true });
    mkdirSync(join(projects('bare'), '-home-user', '9988e7c8', 'tool-results'), { recursive: true });
    mkdirSync(join(projects('kept'), '-home-user'), { recursive: true });
    writeFileSync(join(projects('kept'), '-home-user', 'SESSION.jsonl'), '{}\n', 'utf8');
    mkdirSync(join(projects('deep'), '-home-user', 'SESSION', 'subagents'), { recursive: true });
    writeFileSync(join(projects('deep'), '-home-user', 'SESSION', 'subagents', 'agent-1.jsonl'), '{}\n', 'utf8');
    mkdirSync(join(home('cfg'), 'alt', 'projects', 'slug'), { recursive: true });
    writeFileSync(join(home('cfg'), 'alt', 'projects', 'slug', 'S.jsonl'), '{}\n', 'utf8');
    mkdirSync(home('file'), { recursive: true });
    writeFileSync(join(home('file'), '.claude'), 'not a directory', 'utf8');
    t('a HOME with no projects directory, or one not a directory, keeps no transcript', !hostTranscriptHeld({ HOME: home('none') }).held && !hostTranscriptHeld({ HOME: home('file') }).held);
    t('⭐ the card\'s host, measured: a session directory holding only tool results keeps no transcript', !hostTranscriptHeld({ HOME: home('bare') }).held);
    t('⛔ a SESSION.jsonl under a project slug is a transcript kept', hostTranscriptHeld({ HOME: home('kept') }).held);
    t('a sub-agent file deeper in the tree alone is not looked for (the session file sits beside it)', !hostTranscriptHeld({ HOME: home('deep') }).held);
    t('⛔ CLAUDE_CONFIG_DIR is probed too, beside HOME', hostTranscriptHeld({ HOME: home('none'), CLAUDE_CONFIG_DIR: join(home('cfg'), 'alt') }).held);
    t('no answer carries the path it probed', [home('none'), home('kept')].map((h) => hostTranscriptHeld({ HOME: h }).reason).every((r) => !r.includes(fake)));
  } finally {
    rmSync(fake, { recursive: true, force: true });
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
    console.error(`\n✗ verify-review-tier self-test: ${failed} failure(s) (cases and floor).`);
    process.exit(1);
  }
  console.log(`\n✓ verify-review-tier self-test: ${[...seen.values()].reduce((a, b) => a + b, 0)} cases pass across ${declared.length} batteries.`);
  selfTestReachedVerdict = true;
  return 0;
}

function main(argv) {
  const args = argv.filter((a) => a !== '');
  if (args.length !== 1 || args[0].startsWith('-')) {
    console.error('usage: node scripts/pm/verify-review-tier.mjs PATH   (the reviewing run\'s transcript: a sub-agent output file, or a session\'s own .jsonl) · --self-test');
    return EXIT_USAGE;
  }
  const verdict = verifyReviewTranscriptFile(args[0]);
  (verdict.ok ? console.log : console.error)(verdictText(verdict));
  return verdict.ok ? EXIT_OK : EXIT_REFUSED;
}

if (isEntrypoint(import.meta.url)) {
  if (process.argv.includes('--self-test')) {
    const code = selfTest();
    if (!selfTestReachedVerdict) {
      console.error('\n✗ verify-review-tier self-test: selfTest() returned without reaching its verdict, so no success line was printed.');
      process.exit(1);
    }
    process.exit(code);
  } else {
    process.exit(main(process.argv.slice(2)));
  }
}
