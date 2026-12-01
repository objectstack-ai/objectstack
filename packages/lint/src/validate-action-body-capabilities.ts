// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An L2 action or hook body that calls a member the sandbox gates without
 * granting itself the member's token: a `ctx.api` write without `api.write`
 * (#35143, Seeds and actions family), and every other gate (#37815).
 *
 * ## Why
 *
 * An action body runs in the QuickJS sandbox with exactly the capabilities its
 * `body.capabilities` grants (`HookBodyCapability`, `@objectstack/spec/data`).
 * The sandbox installs the write leaves of `ctx.api.object(name)` —
 * `insert`, `update`, `updateById`, `delete`, `updateMany`, `deleteMany`,
 * `upsert` — behind
 * the `api.write` token (`installCtx`, `packages/runtime/src/sandbox/
 * quickjs-runner.ts`), and a call the body was not granted throws at the call
 * site: the action answers `403 INSUFFICIENT_PRIVILEGES` on every click that
 * reaches it, and nothing is written. Until this rule nothing at authoring time
 * compared the calls with the grant; the save and `os validate` passed.
 *
 * The grant is the author's to write: Studio's action inspector draws the
 * capability list (`ScriptCapabilitiesField`), and a body `os build` lowers
 * from a handler or a `target` function gets the grant inferred from its
 * calls. For the writes the extractor
 * (`packages/cli/src/utils/extract-hook-body.ts`) reads each shape listed
 * below — a direct chain, `?.` before the leaf, an argument holding a call, a
 * handle bound to `.object(…)` — so a lowered body's writes are not refused by
 * the next step of the same build; its pins hold that shape by shape. It reads
 * every other gate through the same receivers too, so a lowered body is judged
 * like an authored one (see the last section).
 *
 * ## How the source is read
 *
 * Read, never parsed or run: this rule gates the runtime `action`, `object`
 * and `hook` publish doors, where the source parsers may never load
 * (`runtime-lazy-deps.test.ts`, tier 1). Strings, template literals and
 * comments are blanked first, so a call spelled inside one is never read as
 * code. Then three shapes are recognised:
 *
 *   - a write called on `ctx.api.object(…)` itself (`?.` allowed);
 *   - the same on a local bound to `ctx.api` — `const api = ctx.api` or
 *     `const { api } = ctx` / `const { api: a } = ctx` — declared once and
 *     never reassigned;
 *   - a write called on a local bound to the handle —
 *     `const repo = ctx.api.object('x')` then `repo.update(…)` — declared once
 *     and never reassigned.
 *
 * [#38733] `ctx` in each shape is a context root: `ctx` itself, or a local
 * bound once to it (`const c = ctx`, then `c.api.object(…)`, `const api =
 * c.api` or `const { api } = c`), declared once and never reassigned. A hook
 * body `os build` lowered from a handler whose parameter is not named `ctx`
 * opens with `var NAME = ctx;`, so its parameter is such a local.
 *
 * Anything else is not judged (a dynamic method, `ctx.api['object']`, a local
 * bound to such a local, an alias of a member alias): a missed finding, never a
 * false one. A regular-expression literal is not blanked; one that spells a
 * whole write call is the accepted remainder.
 *
 * ## Severity
 *
 * `error`: the grant is a fact of the metadata and the refusal is a fact of
 * the sandbox, so a body that reaches the call fails every time. The one
 * reading under which the body works is that the call is never reached, and a
 * write the author wrote and never runs is no reason to publish it.
 *
 * ## Every gate, on action and hook bodies (#37815)
 *
 * `installCtx` gates more than the writes, and a hook body runs in the same
 * sandbox with the same `body.capabilities`. {@link SANDBOX_CAPABILITY_GATES}
 * is the runner's census, token by token, pinned to the runner's source by
 * this rule's test so a gate the runner adds or drops turns the pin red. Each
 * gate is read the way the writes are (blanked source, the receiver itself or
 * a local bound once to it):
 *
 *   - `api.read`: a read leaf on `ctx.api.object(…)`, and on a hook body
 *     `ctx.title(FIELD)` with an argument (the related-record form; the action
 *     face installs no `ctx.title`, and `ctx.title()` needs no token);
 *   - `api.transaction`: `ctx.api.transaction(…)`;
 *   - `log`: `ctx.log.debug|info|warn|error(…)`;
 *   - `crypto.uuid`: `ctx.crypto.randomUUID(…)`;
 *   - `email.send`: `ctx.email.send(…)`; `activity.append`:
 *     `ctx.activity.append(…)`.
 *
 * Ids: an action body's missing `api.write` keeps its own id and words
 * ({@link ACTION_BODY_WRITE_CAPABILITY_UNDECLARED}); every other token on an
 * action body is {@link ACTION_BODY_CAPABILITY_UNDECLARED}; every token on a
 * hook body is {@link HOOK_BODY_CAPABILITY_UNDECLARED}. One finding per body
 * and token, since each token is its own grant.
 *
 * A hook body is never granted `email.send` (the hook's parse refuses the
 * grant: a message cannot be taken back if the write that runs the hook rolls
 * back), so a hook's `ctx.email.send` call is refused with the remedy that
 * works: remove the call and send the mail from an action, a job or a flow.
 *
 * Lowered bodies are judged like authored ones (#38690). The rule does not
 * tell them apart: a body beside a string `handler` or `target` is judged
 * whether `os build` / `os verify` lowered it from an inline function or the
 * author wrote it by hand. A lowered body carries the grant the build inferred
 * from its calls, and the cli extractor reads each gated call the way this
 * rule reads it: every gate of {@link SANDBOX_CAPABILITY_GATES}, through each
 * receiver (`ctx.MEMBER`, a local bound once to it, a destructure off `ctx`, a
 * handle bound once to `.object(…)`, a hook handler's destructured context,
 * which the build rebinds to a destructure off `ctx`, and [#38733] each of
 * those off a local bound once to `ctx` or off a hook handler's renamed
 * parameter), with `?.` or whitespace on either side of a step, the optional
 * call `LEAF?.(…)`, and a comment between steps; it reads more besides (a local
 * bound to such a local, a spelling inside a string). Its parity pin in
 * `@objectstack/cli` judges each of those spellings through this rule twice,
 * ungranted (a finding) and lowered (none). So a fresh build of an inline
 * handler draws no finding here, and a lowered body this rule refuses is one
 * whose grant was lost after the build, which the sandbox refuses at the call.
 * The build's reading covers this rule's by that enumeration, not by proof: a
 * spelling outside it may still diverge, and the finding then names the token
 * the build missed.
 */

import { collectActionBodies } from './validate-action-body-writes.js';
import { recordsOf } from './object-graph.js';

type AnyRec = Record<string, unknown>;

export const ACTION_BODY_WRITE_CAPABILITY_UNDECLARED = 'action-body-write-capability-undeclared';

/**
 * The write leaves the sandbox installs on `ctx.api.object(name)` behind
 * `api.write` — `WRITE` in `installCtx`. Pinned equal to the runner's list by
 * this rule's test.
 */
export const SANDBOX_API_WRITE_METHODS: readonly string[] = [
  'insert',
  'update',
  'updateById',
  'delete',
  'updateMany',
  'deleteMany',
  'upsert',
];

export interface ActionBodyCapabilityFinding {
  severity: 'error';
  rule: string;
  where: string;
  path: string;
  message: string;
  hint: string;
}

/** [#37815] A token other than `api.write` an action body calls without being granted. */
export const ACTION_BODY_CAPABILITY_UNDECLARED = 'action-body-capability-undeclared';
/** [#37815] Any token a hook body calls without being granted. */
export const HOOK_BODY_CAPABILITY_UNDECLARED = 'hook-body-capability-undeclared';

/** The read leaves the sandbox installs on `ctx.api.object(name)` behind `api.read` — `READ` in `installCtx`. */
export const SANDBOX_API_READ_METHODS: readonly string[] = ['find', 'findOne', 'count', 'aggregate'];

/** The levels the sandbox installs on `ctx.log` behind `log`. */
export const SANDBOX_LOG_LEVELS: readonly string[] = ['debug', 'info', 'warn', 'error'];

/** Which kinds of body a gate is installed on. */
export type BodyKind = 'action' | 'hook';

/**
 * One capability gate of the sandbox: the token, the `ctx` member it sits on
 * and how the gated call is spelled.
 *
 *   - `object-leaf`: `ctx.MEMBER.object(…).LEAF(…)`;
 *   - `member-leaf`: `ctx.MEMBER.LEAF(…)`;
 *   - `called-with-argument`: `ctx.MEMBER(ARG)`, gated only when an argument
 *     is passed.
 */
export interface SandboxCapabilityGate {
  token: string;
  member: string;
  shape: 'object-leaf' | 'member-leaf' | 'called-with-argument';
  leaves: readonly string[];
  /** The bodies the gated member is installed on. */
  kinds: readonly BodyKind[];
}

/**
 * Every capability gate `installCtx` (`packages/runtime/src/sandbox/
 * quickjs-runner.ts`) puts on a body's `ctx`, in the runner's order. Pinned to
 * the runner's source by this rule's test: the token set, the read and write
 * leaves, the log levels and the two doors.
 */
export const SANDBOX_CAPABILITY_GATES: readonly SandboxCapabilityGate[] = [
  { token: 'api.read', member: 'api', shape: 'object-leaf', leaves: SANDBOX_API_READ_METHODS, kinds: ['action', 'hook'] },
  { token: 'api.write', member: 'api', shape: 'object-leaf', leaves: SANDBOX_API_WRITE_METHODS, kinds: ['action', 'hook'] },
  { token: 'api.transaction', member: 'api', shape: 'member-leaf', leaves: ['transaction'], kinds: ['action', 'hook'] },
  { token: 'log', member: 'log', shape: 'member-leaf', leaves: SANDBOX_LOG_LEVELS, kinds: ['action', 'hook'] },
  { token: 'crypto.uuid', member: 'crypto', shape: 'member-leaf', leaves: ['randomUUID'], kinds: ['action', 'hook'] },
  { token: 'email.send', member: 'email', shape: 'member-leaf', leaves: ['send'], kinds: ['action', 'hook'] },
  { token: 'activity.append', member: 'activity', shape: 'member-leaf', leaves: ['append'], kinds: ['action', 'hook'] },
  // `ctx.title` is built only where the host builds its seam: hook bodies.
  { token: 'api.read', member: 'title', shape: 'called-with-argument', leaves: [], kinds: ['hook'] },
];

/** Blank string, template-literal and comment contents, keeping every offset. */
export function maskBodySource(source: string): string {
  const out = source.split('');
  const blank = (from: number, to: number): void => {
    for (let k = from; k < to; k++) if (out[k] !== '\n') out[k] = ' ';
  };
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (ch === '/' && source[i + 1] === '/') {
      const nl = source.indexOf('\n', i);
      const end = nl === -1 ? source.length : nl;
      blank(i, end);
      i = end;
    } else if (ch === '/' && source[i + 1] === '*') {
      const close = source.indexOf('*/', i + 2);
      const end = close === -1 ? source.length : close + 2;
      blank(i, end);
      i = end;
    } else if (ch === '"' || ch === "'" || ch === '`') {
      let j = i + 1;
      while (j < source.length && source[j] !== ch) {
        if (source[j] === '\\') j++;
        else if (ch !== '`' && source[j] === '\n') break;
        j++;
      }
      blank(i + 1, Math.min(j, source.length));
      i = j + 1;
    } else {
      i++;
    }
  }
  return out.join('');
}

const IDENT = String.raw`[A-Za-z_$][\w$]*`;

/** The leaves as one alternation, longest first so `update` never shadows `updateMany`. */
function leafAlternation(leaves: readonly string[]): string {
  return [...leaves].sort((a, b) => b.length - a.length).join('|');
}

function escapeIdentifier(name: string): string {
  return name.replace(/\$/g, '\\$');
}

/** The index just past the `)` that closes the `(` at `open`, or -1. */
function closeParen(masked: string, open: number): number {
  let depth = 0;
  for (let k = open; k < masked.length; k++) {
    const c = masked[k];
    if (c === '(') depth++;
    else if (c === ')') {
      depth--;
      if (depth === 0) return k + 1;
    }
  }
  return -1;
}

/** `name` is declared exactly once (`const|let|var`) and never assigned again. */
function boundOnce(masked: string, name: string, declarations: number): boolean {
  const id = escapeIdentifier(name);
  const declared = masked.match(new RegExp(String.raw`\b(?:const|let|var)\s+${id}(?![\w$])`, 'g'))?.length ?? 0;
  const inPattern = masked.match(new RegExp(String.raw`\b(?:const|let|var)\s*\{[^}]*(?<![\w$])${id}(?![\w$])[^}]*\}`, 'g'))?.length ?? 0;
  if (declared + inPattern !== 1) return false;
  const assigned =
    masked.match(new RegExp(String.raw`(?<![\w$.])${id}\s*(?:[-+*/%&|^]|\*\*|<<|>>>?|&&|\|\||\?\?)?=(?![=>])`, 'g'))?.length ?? 0;
  const stepped = masked.match(new RegExp(String.raw`(?:\+\+|--)\s*${id}(?![\w$])|(?<![\w$.])${id}\s*(?:\+\+|--)`, 'g'))?.length ?? 0;
  return assigned === declarations && stepped === 0;
}

/**
 * [#38733] The names a body reaches the whole context through: `ctx`, and a
 * local bound once to it (`const c = ctx`, a plain name with nothing after it).
 * A hook body `os build` lowered from a handler whose parameter is not named
 * `ctx` opens with `var NAME = ctx;`, which is that local. One level: a local
 * bound to such a local is no root.
 *
 * "Nothing after it" is `;`, `,`, `}` or the end of the source, or a line
 * break followed by a token that cannot continue the expression, so a body
 * written without semicolons is read too: an identifier that is not `in` /
 * `instanceof`, `;`, `}` or the end. A next line opening with `.`, `?`, `[`,
 * `(`, a template, an operator or `in` / `instanceof` continues the
 * initializer, and the local is no root.
 */
const ROOT_INITIALIZER_END = String.raw`(?=\s*(?:[;,}]|$)|[ \t]*\r?\n\s*(?:[;}]|$|(?!(?:in|instanceof)(?![\w$]))[A-Za-z_$]))`;

function contextRoots(masked: string): string[] {
  const roots = ['ctx'];
  for (const m of masked.matchAll(new RegExp(String.raw`\b(?:const|let|var)\s+(${IDENT})\s*=\s*ctx(?![\w$])${ROOT_INITIALIZER_END}`, 'g'))) {
    if (m[1] !== 'ctx' && !roots.includes(m[1]) && boundOnce(masked, m[1], 1)) roots.push(m[1]);
  }
  return roots;
}

/**
 * The receivers that are `ctx.MEMBER`, for each context root ROOT
 * ({@link contextRoots}): the expression `ROOT.MEMBER` itself (`?.` allowed),
 * a local bound once to it (`const api = ctx.api`) and a local destructured
 * once from ROOT (`const { api } = ctx`, `const { api: a } = ctx`).
 */
function memberReceivers(masked: string, member: string, roots: readonly string[] = contextRoots(masked)): string[] {
  const receivers: string[] = [];
  for (const root of roots) {
    const r = escapeIdentifier(root);
    receivers.push(String.raw`(?<![\w$.])${r}\s*\??\.\s*${member}(?![\w$])`);
    for (const m of masked.matchAll(new RegExp(String.raw`\b(?:const|let|var)\s+(${IDENT})\s*=\s*${r}\s*\.\s*${member}(?![\w$])(?!\s*(?:\?|\.|\[|\())`, 'g'))) {
      if (boundOnce(masked, m[1], 1)) receivers.push(String.raw`(?<![\w$.])${escapeIdentifier(m[1])}(?![\w$])`);
    }
    for (const m of masked.matchAll(new RegExp(String.raw`\b(?:const|let|var)\s*\{([^}]*)\}\s*=\s*${r}(?![\w$])(?!\s*(?:\?|\.|\[|\())`, 'g'))) {
      for (const part of m[1].split(',')) {
        const bound = new RegExp(String.raw`^\s*${member}\s*(?::\s*([A-Za-z_$][\w$]*)\s*)?$`).exec(part);
        if (!bound) continue;
        const local = bound[1] ?? member;
        if (boundOnce(masked, local, 0)) receivers.push(String.raw`(?<![\w$.])${escapeIdentifier(local)}(?![\w$])`);
      }
    }
  }
  return receivers;
}

/** The leaves called on `RECEIVER.object(…)`, directly or through a handle bound once to it. */
function objectLeafCalls(masked: string, receivers: readonly string[], leaves: readonly string[]): string[] {
  const alt = leafAlternation(leaves);
  const chained = new RegExp(String.raw`^\s*\??\.\s*(${alt})(?![\w$])\s*\(`);
  const calls: string[] = [];
  const handles: string[] = [];
  for (const receiver of receivers) {
    const handle = new RegExp(receiver + String.raw`\s*\??\.\s*object\s*\(`, 'g');
    for (const m of masked.matchAll(handle)) {
      const open = (m.index ?? 0) + m[0].length - 1;
      const close = closeParen(masked, open);
      if (close < 0) continue;
      const leaf = chained.exec(masked.slice(close));
      if (leaf) {
        calls.push(leaf[1]);
        continue;
      }
      // `const repo = <receiver>.object(…)` with nothing chained after it.
      const before = masked.slice(0, m.index ?? 0);
      const bound = new RegExp(String.raw`\b(?:const|let|var)\s+(${IDENT})\s*=\s*$`).exec(before);
      if (bound && /^\s*(?:;|\n|$)/.test(masked.slice(close)) && boundOnce(masked, bound[1], 1)) handles.push(bound[1]);
    }
  }
  for (const name of handles) {
    const call = new RegExp(String.raw`(?<![\w$.])${escapeIdentifier(name)}\s*\??\.\s*(${alt})(?![\w$])\s*\(`, 'g');
    for (const m of masked.matchAll(call)) calls.push(m[1]);
  }
  return [...new Set(calls)];
}

/** The leaves called on a receiver itself: `RECEIVER.LEAF(…)`. */
function memberLeafCalls(masked: string, receivers: readonly string[], leaves: readonly string[]): string[] {
  const alt = leafAlternation(leaves);
  const calls: string[] = [];
  for (const receiver of receivers) {
    for (const m of masked.matchAll(new RegExp(receiver + String.raw`\s*\??\.\s*(${alt})(?![\w$])\s*(?:\?\.\s*)?\(`, 'g'))) {
      calls.push(m[1]);
    }
  }
  return [...new Set(calls)];
}

/** Whether a receiver is called with an argument: `RECEIVER(ARG)`. */
function calledWithArgument(masked: string, receivers: readonly string[]): boolean {
  return receivers.some((receiver) => new RegExp(receiver + String.raw`\s*(?:\?\.\s*)?\(\s*[^)\s]`).test(masked));
}

/**
 * The write methods a body calls through `ctx.api` (see the header for the
 * three shapes), in first-seen order.
 */
export function bodyApiWriteCalls(source: string): string[] {
  if (!/\bapi\b/.test(source)) return [];
  const masked = maskBodySource(source);
  return objectLeafCalls(masked, memberReceivers(masked, 'api'), SANDBOX_API_WRITE_METHODS);
}

/** The gated calls of one token that a body makes, spelled the way a message names them. */
export interface GatedCalls {
  token: string;
  calls: string[];
}

/**
 * Every gated call a body of `kind` makes, grouped by token in the order of
 * {@link SANDBOX_CAPABILITY_GATES}, whether or not the body is granted it.
 */
export function bodyGatedCalls(source: string, kind: BodyKind): GatedCalls[] {
  const gates = SANDBOX_CAPABILITY_GATES.filter((g) => g.kinds.includes(kind) && new RegExp(String.raw`\b${g.member}\b`).test(source));
  if (gates.length === 0) return [];
  const masked = maskBodySource(source);
  const byToken = new Map<string, string[]>();
  const receiversOf = new Map<string, string[]>();
  const roots = contextRoots(masked);
  for (const gate of gates) {
    let receivers = receiversOf.get(gate.member);
    if (!receivers) {
      receivers = memberReceivers(masked, gate.member, roots);
      receiversOf.set(gate.member, receivers);
    }
    let calls: string[];
    if (gate.shape === 'object-leaf') {
      calls = objectLeafCalls(masked, receivers, gate.leaves).map((leaf) => `ctx.${gate.member}.object(…).${leaf}(…)`);
    } else if (gate.shape === 'member-leaf') {
      calls = memberLeafCalls(masked, receivers, gate.leaves).map((leaf) => `ctx.${gate.member}.${leaf}(…)`);
    } else {
      calls = calledWithArgument(masked, receivers) ? [`ctx.${gate.member}(FIELD)`] : [];
    }
    if (calls.length === 0) continue;
    byToken.set(gate.token, [...(byToken.get(gate.token) ?? []), ...calls]);
  }
  return [...byToken].map(([token, calls]) => ({ token, calls }));
}

function isRecord(v: unknown): v is AnyRec {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** The sandbox's answer to an ungranted call, and what is lost with it. */
function refusalClause(token: string, kind: BodyKind): string {
  const lost =
    token === 'api.write' ? ', and nothing is written' : token === 'email.send' ? ', and no mail is sent' : '';
  return `so the sandbox refuses the call (403 INSUFFICIENT_PRIVILEGES) every time the ${kind} reaches it${lost}.`;
}

/**
 * Every L2 action body, and every L2 hook body, that calls a member the
 * sandbox gates without granting itself the member's token (the header lists
 * the gates and the ids), whether the author wrote the body or the build
 * lowered it from a handler or a `target` function (#38690).
 */
export function validateActionBodyCapabilities(stack: AnyRec): ActionBodyCapabilityFinding[] {
  const findings: ActionBodyCapabilityFinding[] = [];
  if (!stack || typeof stack !== 'object') return findings;
  for (const site of collectActionBodies(stack)) {
    for (const { token, calls } of bodyGatedCalls(site.source, 'action')) {
      if (site.capabilities.includes(token)) continue;
      const path = site.path.replace(/\.source$/, '.capabilities');
      const where = `action "${site.name}" › body`;
      if (token === 'api.write') {
        const listed = calls.map((c) => c.replace(/^ctx\.api\.object\(…\)\./, '')).join(', ');
        findings.push({
          severity: 'error',
          rule: ACTION_BODY_WRITE_CAPABILITY_UNDECLARED,
          where,
          path,
          message:
            `body calls ctx.api.object(…).${listed} but its capabilities do not grant 'api.write', so the sandbox ` +
            'refuses the call (403 INSUFFICIENT_PRIVILEGES) every time the action reaches it, and nothing is written.',
          hint: "Add 'api.write' to the action's body.capabilities, or remove the write.",
        });
        continue;
      }
      findings.push({
        severity: 'error',
        rule: ACTION_BODY_CAPABILITY_UNDECLARED,
        where,
        path,
        message: `body calls ${calls.join(', ')} but its capabilities do not grant '${token}', ${refusalClause(token, 'action')}`,
        hint: `Add '${token}' to the action's body.capabilities, or remove the call.`,
      });
    }
  }
  recordsOf(stack.hooks).forEach((hook, index) => {
    const body = hook.body;
    if (!isRecord(body) || body.language !== 'js') return;
    const source = body.source;
    if (typeof source !== 'string' || source.trim() === '') return;
    const granted: readonly unknown[] = Array.isArray(body.capabilities) ? body.capabilities : [];
    const name = typeof hook.name === 'string' && hook.name ? hook.name : `#${index}`;
    for (const { token, calls } of bodyGatedCalls(source, 'hook')) {
      if (granted.includes(token)) continue;
      const listed = calls.join(', ');
      const mail = token === 'email.send';
      findings.push({
        severity: 'error',
        rule: HOOK_BODY_CAPABILITY_UNDECLARED,
        where: `hook "${name}" › body`,
        path: `hooks[${index}].body.capabilities`,
        message:
          (mail
            ? `body calls ${listed}, and a hook body is never granted 'email.send' (a message cannot be taken back ` +
              "if the write that runs the hook rolls back), so the sandbox refuses the call every time the hook reaches it, and no mail is sent."
            : `body calls ${listed} but its capabilities do not grant '${token}', ${refusalClause(token, 'hook')}`),
        hint: mail
          ? 'Remove the ctx.email.send call, and send mail on a record change from an action, a job or a flow.'
          : `Add '${token}' to the hook's body.capabilities, or remove the call.`,
      });
    }
  });
  return findings;
}
