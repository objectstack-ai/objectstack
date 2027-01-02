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
 * `insert`, `update`, `updateById`, `updateEach` and `delete`, and three names
 * it refuses at every call ({@link SANDBOX_API_WRITE_METHODS}) — behind the
 * `api.write` token (`installCtx`, `packages/runtime/src/sandbox/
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
 * (`runtime-lazy-deps.test.ts`, tier 1). Strings, template literals, regular
 * expressions and comments are blanked first, so a call spelled inside one is
 * never read as code. Then three shapes are recognised:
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
 * [#38801] "Declared once" counts what the cli extractor counts off its parse:
 * every declarator of a `const` / `let` / `var` list, whatever its shape (a
 * name, an object or array pattern at any depth) and wherever it stands in the
 * list, and no `catch` binding, which is a parameter of its own block like a
 * nested function's parameter. "Never reassigned" covers `=`, a compound
 * assignment, a step, a destructuring assignment and a `for … of` / `for … in`
 * head. A root or an alias may stand anywhere in its declarator list. The
 * count is blind to scope, on both sides: a name declared again in a nested
 * block is no root, and a `catch` binding read inside its block is read as the
 * outer root.
 *
 * Anything else is not judged (a dynamic method, `ctx.api['object']`, a local
 * bound to such a local, an alias of a member alias): a missed finding, never a
 * false one.
 *
 * [#37838] Two remainders of reading without a parse, accepted and
 * listed here so none reads as a guarantee:
 *
 *   - A template literal is blanked from its opening backtick to the next
 *     backtick, `${ }` included. A template nested inside `${ }` therefore
 *     ends the outer one early, and the nested template's own text is read as
 *     code: a call spelled there is a FALSE finding.
 *   - A function parameter that shadows a bound alias is not a declaration
 *     the "declared once" count sees, so `function f(api) { api.object(…)
 *     .update(…) }` beside `const api = ctx.api` is read as the alias: a
 *     FALSE finding.
 *
 * ## Severity
 *
 * `error`: the grant is a fact of the metadata and the refusal is a fact of
 * the sandbox, so a body that reaches the call fails every time. The one
 * reading under which the body works is that the call is never reached, and a
 * write the author wrote and never runs is no reason to publish it.
 *
 * One finding is a `warning`: a `find` / `findOne` that holds its records
 * (`lockRows: true`) without `api.write`. The sandbox refuses it like the
 * others, but this rule reads the option anywhere in the body and does not
 * trace it to the read's argument ({@link bodyHoldsRecords}).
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
 *     `ctx.activity.append(…)`; `calendar.read`:
 *     `ctx.workCalendar.workingDays(…)`; `notification.send`:
 *     `ctx.notification.send(…)`; `settings.read`: `ctx.settings.read()`.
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
 * [#38801] A second parity pin there feeds the same bodies to the build and to
 * this rule for the declared-once count above, on the hook and the action
 * spelling. The build's reading covers this rule's by that enumeration, not by proof: a
 * spelling outside it may still diverge, and the finding then names the token
 * the build missed.
 */

import { collectActionBodies } from './validate-action-body-writes.js';
import { recordsOf } from './object-graph.js';
import { subjectCollection } from './subject-reads.js';

type AnyRec = Record<string, unknown>;

export const ACTION_BODY_WRITE_CAPABILITY_UNDECLARED = 'action-body-write-capability-undeclared';

/**
 * The write leaves the sandbox installs on `ctx.api.object(name)` behind
 * `api.write` — `WRITE` in `installCtx`. Pinned equal to the runner's list by
 * this rule's test.
 *
 * What is gated, not what works: `updateMany`, `deleteMany` and `upsert` are
 * installed only to answer with the form that does, and a body that calls one is
 * refused whatever it is granted (`body-unrunnable-write`,
 * `validate-body-unrunnable-writes.ts`). They stay listed because the sandbox
 * asks for the token first, so a body without it is told of both.
 */
export const SANDBOX_API_WRITE_METHODS: readonly string[] = [
  'insert',
  'update',
  'updateById',
  'updateEach',
  'delete',
  'updateMany',
  'deleteMany',
  'upsert',
];

export interface ActionBodyCapabilityFinding {
  severity: 'error' | 'warning';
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
 * leaves, the log levels and the three doors.
 */
export const SANDBOX_CAPABILITY_GATES: readonly SandboxCapabilityGate[] = [
  { token: 'api.read', member: 'api', shape: 'object-leaf', leaves: SANDBOX_API_READ_METHODS, kinds: ['action', 'hook'] },
  { token: 'api.write', member: 'api', shape: 'object-leaf', leaves: SANDBOX_API_WRITE_METHODS, kinds: ['action', 'hook'] },
  { token: 'api.transaction', member: 'api', shape: 'member-leaf', leaves: ['transaction'], kinds: ['action', 'hook'] },
  { token: 'log', member: 'log', shape: 'member-leaf', leaves: SANDBOX_LOG_LEVELS, kinds: ['action', 'hook'] },
  { token: 'crypto.uuid', member: 'crypto', shape: 'member-leaf', leaves: ['randomUUID'], kinds: ['action', 'hook'] },
  { token: 'email.send', member: 'email', shape: 'member-leaf', leaves: ['send'], kinds: ['action', 'hook'] },
  { token: 'activity.append', member: 'activity', shape: 'member-leaf', leaves: ['append'], kinds: ['action', 'hook'] },
  { token: 'calendar.read', member: 'workCalendar', shape: 'member-leaf', leaves: ['workingDays'], kinds: ['action', 'hook'] },
  { token: 'notification.send', member: 'notification', shape: 'member-leaf', leaves: ['send'], kinds: ['action', 'hook'] },
  { token: 'settings.read', member: 'settings', shape: 'member-leaf', leaves: ['read'], kinds: ['action', 'hook'] },
  // `ctx.title` is built only where the host builds its seam: hook bodies.
  { token: 'api.read', member: 'title', shape: 'called-with-argument', leaves: [], kinds: ['hook'] },
];

/** Keywords after which an operand starts: a `[` there opens an array, a `++` there is a prefix, a `/` opens a regular expression. */
const OPERATOR_KEYWORDS = new Set(['return', 'typeof', 'void', 'delete', 'await', 'yield', 'case', 'in', 'of', 'do', 'else', 'throw', 'new', 'instanceof']);

/** The words whose `(…)` is a head: what follows its `)` is a statement, not the rest of an expression. */
const HEAD_KEYWORDS = new Set(['if', 'while', 'for', 'with']);

/** The index just past the string that opens at `at`, or past the line it never closes on. */
function stringEnd(source: string, at: number): number {
  let k = at + 1;
  while (k < source.length && source[k] !== source[at] && source[k] !== '\n') k += source[k] === '\\' ? 2 : 1;
  return k + 1;
}

/** The index just past the comment that opens at `at`: the line break that ends a `//` one is not in it. */
function commentEnd(source: string, at: number): number {
  const block = source[at + 1] === '*';
  const close = block ? source.indexOf('*/', at + 2) : source.indexOf('\n', at);
  return close < 0 ? source.length : block ? close + 2 : close;
}

/** The index of the `/` that closes the regular expression opening at `at`, or -1 when its line ends first. */
function regExpClose(source: string, at: number): number {
  let inClass = false;
  for (let k = at + 1; k < source.length; k++) {
    const escaped = source[k] === '\\';
    if (escaped) k++;
    const c = source[k];
    if (c === undefined || /[\n\r\u2028\u2029]/.test(c)) return -1;
    if (escaped) continue;
    if (c === '/' && !inClass) return k;
    if (c === '[') inClass = true;
    else if (c === ']') inClass = false;
  }
  return -1;
}

/**
 * Blank the contents of every comment, string, template literal and regular
 * expression, keeping every offset.
 *
 * A `/` opens a regular expression where an operand may start, and divides
 * where one has just ended: after a name that is no keyword, a literal, a `]`,
 * and a `)` that closes no `if`, `while`, `for` or `with` head. After a `}` it
 * opens one: a block may end there, and an object is not divided. One that does
 * not close on its line is none, and nor is any other on that line: such a
 * source does not compile, and is read as it stands.
 *
 * A template literal with another inside it is read from backtick to backtick
 * (the header's accepted remainder), and up to the backtick that really closes
 * it, so the code after it is read as code.
 */
export function maskBodySource(source: string): string {
  const out = source.split('');
  const blank = (from: number, to: number): void => {
    for (let k = from; k < Math.min(to, source.length); k++) if (out[k] !== '\n') out[k] = ' ';
  };
  /** The word before each `(` open here, and for any other bracket the bracket; '`' is the `${` of a template. */
  const open: string[] = [];
  let interpolations = 0;
  let template = 0; // where the outermost template open here starts
  let nested = false; // whether another one opens inside it
  let operand = false; // whether an operand ends just before `i`
  let word = ''; // the word just before `i`, or the `.` before a member
  let i = 0;
  let readsRegExpsFrom = 0;
  /** From `k` in the text of a template to where code goes on: past its `${`, or past its closing backtick. */
  const pastText = (k: number): number => {
    while (k < source.length && source[k] !== '`' && !source.startsWith('${', k)) k += source[k] === '\\' ? 2 : 1;
    operand = source[k] !== '$';
    if (operand) {
      if (interpolations === 0) blankTemplate(k + 1);
      return k + 1;
    }
    open.push('`');
    interpolations++;
    return k + 2;
  };
  /** Blanks the outermost template, which ends at `end`: whole, or from backtick to backtick when another opens inside it. */
  const blankTemplate = (end: number): void => {
    if (!nested) blank(template + 1, end - 1);
    let k = nested ? template : end;
    while (k < end) {
      const c = source[k];
      let to = k + 1;
      if (c === '/' && (source[to] === '/' || source[to] === '*')) blank(k, (to = Math.min(commentEnd(source, k), end)));
      else if (c === '"' || c === "'") blank(k + 1, (to = Math.min(stringEnd(source, k), end)) - 1);
      else if (c === '`') {
        while (to < end && source[to] !== '`') to += source[to] === '\\' ? 2 : 1;
        blank(k + 1, to++);
      }
      k = to;
    }
  };
  while (i < source.length) {
    const ch = source[i];
    let end = i + 1;
    let next = ''; // the word this step reads
    if (ch === '/' && (source[end] === '/' || source[end] === '*')) {
      end = commentEnd(source, i);
      if (interpolations === 0) blank(i, end);
      i = end;
      continue;
    }
    if (/\s/.test(ch)) {
      i = end;
      continue;
    }
    if (ch === '"' || ch === "'") {
      end = stringEnd(source, i);
      if (interpolations === 0) blank(i + 1, end - 1);
      operand = true;
    } else if (ch === '`') {
      nested = interpolations > 0;
      if (!nested) template = i;
      end = pastText(end);
    } else if (ch === '/' && !operand && i >= readsRegExpsFrom) {
      const close = regExpClose(source, i);
      if (close > 0) {
        if (interpolations === 0) blank(end, close);
        end = close + 1;
        operand = true;
      } else readsRegExpsFrom = source.indexOf('\n', i) + 1 || source.length;
    } else if (/[\w$]|[^\x00-\x7F\s]/.test(ch)) {
      while (end < source.length && /[\w$]|[^\x00-\x7F\s]/.test(source[end])) end++;
      next = source.slice(i, end);
      const member = word === '.';
      operand = member || !OPERATOR_KEYWORDS.has(next) || (next === 'of' && open[open.length - 1] !== 'for');
      if (member) next = '';
      else if (next === 'await' && word === 'for') next = word;
    } else if (ch === '(' || ch === '[' || ch === '{') {
      open.push(ch === '(' ? word : ch);
      operand = false;
    } else if (ch === '}' && open[open.length - 1] === '`') {
      open.pop();
      interpolations--;
      end = pastText(end);
    } else if (ch === ')' || ch === ']' || ch === '}') {
      const opened = open[open.length - 1] === '`' ? '' : open.pop();
      operand = ch === ']' || (ch === ')' && !HEAD_KEYWORDS.has(opened ?? ''));
    } else if ((ch === '+' || ch === '-') && source[end] === ch) {
      end++; // a step: `i++ / 2` divides
    } else if (ch === '.' && !source.startsWith('...', i)) {
      operand = true;
      next = ch;
    } else {
      if (ch === '.') end += 2;
      operand = false;
    }
    word = next;
    i = end;
  }
  if (interpolations > 0) blankTemplate(source.length + 1);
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
export function closeParen(masked: string, open: number): number {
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

/** Whitespace that is not a line terminator, and one line terminator, as JavaScript reads them. */
const LINE_SPACE = String.raw`[^\S\r\n\u2028\u2029]`;
const LINE_BREAK = String.raw`(?:\r\n?|[\n\u2028\u2029])`;

/** The index just past the bracket that closes the one at `open` (any of `(`, `[`, `{`), or -1. */
function closeBracket(masked: string, open: number): number {
  let depth = 0;
  for (let k = open; k < masked.length; k++) {
    const c = masked[k];
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') {
      depth--;
      if (depth === 0) return k + 1;
    }
  }
  return -1;
}

/** The index of the bracket that opens the one closing at `close`, or -1. */
function openBracket(masked: string, close: number): number {
  let depth = 0;
  for (let k = close; k >= 0; k--) {
    const c = masked[k];
    if (c === ')' || c === ']' || c === '}') depth++;
    else if (c === '(' || c === '[' || c === '{') {
      depth--;
      if (depth === 0) return k;
    }
  }
  return -1;
}

/**
 * The index where an initializer starting at `from` ends: the first `,` or `;`
 * outside brackets, a bracket that closes one opened before `from`, or the end.
 */
function initializerEnd(masked: string, from: number): number {
  let depth = 0;
  for (let k = from; k < masked.length; k++) {
    const c = masked[k];
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') {
      if (depth === 0) return k;
      depth--;
    } else if (depth === 0 && (c === ',' || c === ';')) return k;
  }
  return masked.length;
}

/** Every identifier spelled inside a pattern: its bindings, and its keys and defaults besides. */
function patternNames(pattern: string): string[] {
  return pattern.match(/(?<![\w$])[A-Za-z_$][\w$]*/g) ?? [];
}

/** What {@link scanDeclarations} reads off a masked body. */
interface DeclarationScan {
  /** How many declarations each name has. */
  counts: ReadonlyMap<string, number>;
  /** The offset of every declarator's binding (a name, or the bracket opening a pattern). */
  starts: ReadonlySet<number>;
}

let lastScan: { masked: string; scan: DeclarationScan } | undefined;

/**
 * [#38801] The declarations of a body, counted the way the cli extractor
 * counts its `VariableDeclaration`s: every declarator of a `const`, `let`,
 * `var` or `using` list, whatever its shape (a name, an object or array pattern
 * at any depth) and wherever it stands in the list (`const c = ctx, l = c.log`
 * declares both). A `catch` binding is not counted, on either side: like a
 * nested function's parameter, it is a parameter of its own block.
 *
 * Every identifier inside a pattern counts, so a key or a default is counted
 * too: an over-count makes a name no root and no receiver, a missed finding,
 * never a false one.
 */
function scanDeclarations(masked: string): DeclarationScan {
  if (lastScan?.masked === masked) return lastScan.scan;
  const counts = new Map<string, number>();
  const starts = new Set<number>();
  const count = (name: string): void => {
    counts.set(name, (counts.get(name) ?? 0) + 1);
  };
  const skipSpace = (k: number): number => {
    while (k < masked.length && /\s/.test(masked[k])) k++;
    return k;
  };
  const name = /[A-Za-z_$][\w$]*/y;
  for (const keyword of masked.matchAll(/(?<![\w$.])(?:const|let|var|using)(?![\w$])/g)) {
    let k = skipSpace((keyword.index ?? 0) + keyword[0].length);
    for (;;) {
      let end: number;
      if (masked[k] === '{' || masked[k] === '[') {
        end = closeBracket(masked, k);
        patternNames(masked.slice(k, end < 0 ? masked.length : end)).forEach(count);
        if (end < 0) break;
      } else {
        name.lastIndex = k;
        const m = name.exec(masked);
        if (!m) break;
        count(m[0]);
        end = k + m[0].length;
      }
      starts.add(k);
      k = skipSpace(end);
      if (masked[k] === '=' && masked[k + 1] !== '=' && masked[k + 1] !== '>') k = initializerEnd(masked, k + 1);
      if (masked[k] !== ',') break;
      k = skipSpace(k + 1);
    }
  }
  const scan = { counts, starts };
  lastScan = { masked, scan };
  return scan;
}

/**
 * Whether an operand ends just before `index` on the same line (a name that is
 * no operator keyword, non-ASCII included, a `)` or a `]`), so a `[` there indexes it and a `++`
 * there steps it.
 */
function operandBefore(masked: string, index: number): boolean {
  const before = new RegExp(String.raw`([\w$)\]]|[^\s\x00-\x7F])${LINE_SPACE}*$`).exec(masked.slice(0, index));
  if (!before) return false;
  const word = /[A-Za-z_$][\w$]*$/.exec(masked.slice(0, (before.index ?? 0) + 1));
  return !word || !OPERATOR_KEYWORDS.has(word[0]);
}

let lastAssigned: { masked: string; names: ReadonlySet<string> } | undefined;

/**
 * [#38801] The names a destructuring assignment or a `for … in` / `for … of`
 * head assigns again: `[c] = …`, `({ c } = …)`, `for (c of …)`,
 * `for ([c] of …)`. The cli extractor counts each as a reassignment, as it does
 * `c = …`. Every identifier inside the pattern counts (an over-count is a
 * missed finding, never a false one); a declaration's own pattern is no
 * reassignment.
 */
function patternAssigned(masked: string): ReadonlySet<string> {
  if (lastAssigned?.masked === masked) return lastAssigned.names;
  const out = new Set<string>();
  const { starts } = scanDeclarations(masked);
  for (const m of masked.matchAll(/[\]}](?=\s*=(?![=>]))/g)) {
    const open = openBracket(masked, m.index ?? 0);
    if (open < 0 || starts.has(open)) continue;
    if (masked[open] === '[' && operandBefore(masked, open)) continue;
    patternNames(masked.slice(open, (m.index ?? 0) + 1)).forEach((n) => out.add(n));
  }
  for (const m of masked.matchAll(/(?<![\w$.])for\s*(?:await\s*)?\(\s*/g)) {
    const k = (m.index ?? 0) + m[0].length;
    if (/^(?:const|let|var|using)(?![\w$])/.test(masked.slice(k))) continue;
    if (masked[k] === '[' || masked[k] === '{') {
      const end = closeBracket(masked, k);
      if (end > 0 && /^\s*(?:of|in)(?![\w$])/.test(masked.slice(end))) patternNames(masked.slice(k, end)).forEach((n) => out.add(n));
      continue;
    }
    const head = /^([A-Za-z_$][\w$]*)\s+(?:of|in)(?![\w$])/.exec(masked.slice(k));
    if (head) out.add(head[1]);
  }
  lastAssigned = { masked, names: out };
  return out;
}

/**
 * `name` is declared exactly once ({@link scanDeclarations}) and never assigned
 * again: not by `=` or a compound assignment beyond the `declarations` its own
 * declaration writes, not stepped, not destructured into, not a `for` head.
 *
 * [#38801] A step is read as JavaScript reads it: `i++` at the end of one line
 * steps `i`, and the name opening the next line is not stepped.
 */
function boundOnce(masked: string, name: string, declarations: number): boolean {
  const id = escapeIdentifier(name);
  if (scanDeclarations(masked).counts.get(name) !== 1) return false;
  const assigned =
    masked.match(new RegExp(String.raw`(?<![\w$.])${id}\s*(?:[-+*/%&|^]|\*\*|<<|>>>?|&&|\|\||\?\?)?=(?![=>])`, 'g'))?.length ?? 0;
  const prefixed = [...masked.matchAll(new RegExp(String.raw`(?:\+\+|--)\s*${id}(?![\w$])`, 'g'))].some((m) => !operandBefore(masked, m.index ?? 0));
  const postfixed = new RegExp(String.raw`(?<![\w$.])${id}${LINE_SPACE}*(?:\+\+|--)`).test(masked);
  return assigned === declarations && !prefixed && !postfixed && !patternAssigned(masked).has(name);
}

/**
 * The end of an initializer that is a root or a member alias, with nothing
 * after it: `;`, `,`, `}` or the end of the source, or a line break before a
 * token that cannot continue the expression, so a body written without
 * semicolons is read too. [#38801] That is JavaScript's own rule: the line
 * terminator is `\n`, `\r\n`, a lone `\r`, U+2028 or U+2029, and the next
 * line opens with `;`, `}`, `{`, a string or number literal, `++`, `--`, `!`
 * (not `!=`), `~`, or an identifier (non-ASCII included) other than `in` /
 * `instanceof`, or the source ends. A next line opening with `.`, `?`, `[`,
 * `(`, a template, a binary operator or `in` / `instanceof` continues the
 * initializer, and the local is no root and no alias.
 */
const INITIALIZER_END = String.raw`(?=\s*(?:[;,}]|$)|${LINE_SPACE}*${LINE_BREAK}\s*(?!\s)(?:[;}{'"\d~]|$|\+\+|--|!(?!=)|(?!(?:in|instanceof)(?![\w$]))[A-Za-z_$]|[^\x00-\x7F]))`;

/**
 * The end of a member alias's initializer: {@link INITIALIZER_END}, or a
 * TypeScript cast after it (`const api = ctx.api as HookApi`), which leaves the
 * value as it is. A lowered body carries no cast: the config's bundler strips
 * types before the build reads the handler.
 */
const ALIAS_INITIALIZER_END = String.raw`(?:(?=\s+as\s)|${INITIALIZER_END})`;

/**
 * [#38733] The names a body reaches the whole context through: `ctx`, and a
 * local bound once to it (`const c = ctx`, a plain name with nothing after it).
 * A hook body `os build` lowered from a handler whose parameter is not named
 * `ctx` opens with `var NAME = ctx;`, which is that local. One level: a local
 * bound to such a local is no root. [#38801] The local may stand anywhere in
 * its declarator list (`const a = 1, c = ctx`).
 */
function contextRoots(masked: string): string[] {
  const roots = ['ctx'];
  const { starts } = scanDeclarations(masked);
  for (const m of masked.matchAll(new RegExp(String.raw`(?<![\w$.])(${IDENT})\s*=\s*ctx(?![\w$])${INITIALIZER_END}`, 'g'))) {
    if (!starts.has(m.index ?? -1)) continue;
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
export function memberReceivers(masked: string, member: string, roots: readonly string[] = contextRoots(masked)): string[] {
  const receivers: string[] = [];
  const { starts } = scanDeclarations(masked);
  for (const root of roots) {
    const r = escapeIdentifier(root);
    receivers.push(String.raw`(?<![\w$.])${r}\s*\??\.\s*${member}(?![\w$])`);
    for (const m of masked.matchAll(new RegExp(String.raw`(?<![\w$.])(${IDENT})\s*=\s*${r}\s*\.\s*${member}(?![\w$])${ALIAS_INITIALIZER_END}`, 'g'))) {
      if (starts.has(m.index ?? -1) && boundOnce(masked, m[1], 1)) receivers.push(String.raw`(?<![\w$.])${escapeIdentifier(m[1])}(?![\w$])`);
    }
    for (const m of masked.matchAll(new RegExp(String.raw`\{([^{}]*)\}\s*=\s*${r}(?![\w$])${ALIAS_INITIALIZER_END}`, 'g'))) {
      if (!starts.has(m.index ?? -1)) continue;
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

/**
 * One call a reading found: its leaf, and where the `(` of its arguments stands in the masked source. `object`, on a
 * call of an object's member: where the `(` of the `object(…)` it was read through stands.
 */
export interface ApiCallSite {
  leaf: string;
  open: number;
  object?: number;
}

/** Each leaf of `sites` once, in first-seen order. */
const leavesOf = (sites: readonly ApiCallSite[]): string[] => [...new Set(sites.map((site) => site.leaf))];

/** The calls of a leaf on `RECEIVER.object(…)`, directly or through a handle bound once to it, and the names of those handles. */
export function objectLeafSites(masked: string, receivers: readonly string[], leaves: readonly string[]): { calls: ApiCallSite[]; handles: string[] } {
  const alt = leafAlternation(leaves);
  const chained = new RegExp(String.raw`^\s*\??\.\s*(${alt})(?![\w$])\s*\(`);
  const calls: ApiCallSite[] = [];
  const handles: string[] = [];
  const objectOf = new Map<string, number>();
  for (const receiver of receivers) {
    const handle = new RegExp(receiver + String.raw`\s*\??\.\s*object\s*\(`, 'g');
    for (const m of masked.matchAll(handle)) {
      const open = (m.index ?? 0) + m[0].length - 1;
      const close = closeParen(masked, open);
      if (close < 0) continue;
      const leaf = chained.exec(masked.slice(close));
      if (leaf) {
        calls.push({ leaf: leaf[1], open: close + leaf[0].length - 1, object: open });
        continue;
      }
      // `const repo = <receiver>.object(…)` with nothing chained after it.
      const before = masked.slice(0, m.index ?? 0);
      const bound = new RegExp(String.raw`\b(?:const|let|var)\s+(${IDENT})\s*=\s*$`).exec(before);
      if (bound && /^\s*(?:;|\n|$)/.test(masked.slice(close)) && boundOnce(masked, bound[1], 1)) {
        handles.push(bound[1]);
        objectOf.set(bound[1], open);
      }
    }
  }
  for (const name of handles) {
    const call = new RegExp(String.raw`(?<![\w$.])${escapeIdentifier(name)}\s*\??\.\s*(${alt})(?![\w$])\s*\(`, 'g');
    for (const m of masked.matchAll(call)) calls.push({ leaf: m[1], open: (m.index ?? 0) + m[0].length - 1, object: objectOf.get(name) });
  }
  return { calls, handles };
}

/** The leaves of {@link objectLeafSites}. */
function objectLeafCalls(masked: string, receivers: readonly string[], leaves: readonly string[]): string[] {
  return leavesOf(objectLeafSites(masked, receivers, leaves).calls);
}

/** The calls of a leaf on a receiver itself: `RECEIVER.LEAF(…)`, and `RECEIVER.LEAF?.(…)` unless `optional` is false. */
export function memberLeafSites(masked: string, receivers: readonly string[], leaves: readonly string[], optional = true): ApiCallSite[] {
  const alt = leafAlternation(leaves);
  const calls: ApiCallSite[] = [];
  for (const receiver of receivers) {
    const call = receiver + String.raw`\s*\??\.\s*(${alt})(?![\w$])\s*${optional ? String.raw`(?:\?\.\s*)?` : ''}\(`;
    for (const m of masked.matchAll(new RegExp(call, 'g'))) calls.push({ leaf: m[1], open: (m.index ?? 0) + m[0].length - 1 });
  }
  return calls;
}

/** The leaves of {@link memberLeafSites}. */
function memberLeafCalls(masked: string, receivers: readonly string[], leaves: readonly string[]): string[] {
  return leavesOf(memberLeafSites(masked, receivers, leaves));
}

/** Whether a receiver is called with an argument: `RECEIVER(ARG)`. */
function calledWithArgument(masked: string, receivers: readonly string[]): boolean {
  return receivers.some((receiver) => new RegExp(receiver + String.raw`\s*(?:\?\.\s*)?\(\s*[^)\s]`).test(masked));
}

/**
 * The write methods a body calls through `ctx.api` (see the header for the
 * three shapes), in first-seen order: the gated ones, or `methods`.
 */
export function bodyApiWriteCalls(source: string, methods: readonly string[] = SANDBOX_API_WRITE_METHODS): string[] {
  return /\bapi\b/.test(source) ? maskedApiWriteCalls(maskBodySource(source), methods) : [];
}

/** {@link bodyApiWriteCalls} of a body that is masked already. */
export function maskedApiWriteCalls(masked: string, methods: readonly string[]): string[] {
  return objectLeafCalls(masked, memberReceivers(masked, 'api'), methods);
}

/**
 * Every call of `objectLeaves` on `ctx.api.object(…)` and of `apiLeaves` on
 * `ctx.api` itself in a masked body, through the receivers above, in source
 * order. An optional call (`LEAF?.(…)`) is no such call: where the member is
 * not there, it does nothing. `places` are patterns, each finding where the body
 * names the context, `ctx.api` or a handle the calls were read through, and the
 * offsets of the declarators.
 */
export function bodyApiCallSites(
  masked: string,
  objectLeaves: readonly string[],
  apiLeaves: readonly string[],
): {
  onObject: ApiCallSite[];
  onApi: ApiCallSite[];
  places: { context: string[]; api: string[]; handles: string[]; declarators: ReadonlySet<number> };
} {
  const roots = contextRoots(masked);
  const receivers = memberReceivers(masked, 'api', roots);
  const { calls, handles } = objectLeafSites(masked, receivers, objectLeaves);
  const named = (names: readonly string[]): string[] => names.map((name) => String.raw`(?<![\w$.])${escapeIdentifier(name)}(?![\w$])`);
  const inOrder = (sites: ApiCallSite[]): ApiCallSite[] => sites.sort((a, b) => a.open - b.open);
  return {
    onObject: inOrder(calls),
    onApi: inOrder(memberLeafSites(masked, receivers, apiLeaves, false)),
    places: { context: named(roots), api: receivers, handles: named(handles), declarators: scanDeclarations(masked).starts },
  };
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

/** `lockRows` spelled `true` or in shorthand, in masked code. A quoted key is blanked with the strings, so it is not found. */
export const ASKS_TO_HOLD = /(?<![\w$.])lockRows\s*(?::\s*true(?![\w$])|[,}])/;

/**
 * Does a body ask a read to hold its records: a `find` / `findOne` on
 * `ctx.api.object(…)`, and `lockRows` spelled `true` or in shorthand somewhere
 * in the code? The sandbox asks for `api.write` on that read beside `api.read`.
 */
export function bodyHoldsRecords(source: string): boolean {
  if (!/\blockRows\b/.test(source)) return false;
  const masked = maskBodySource(source);
  return ASKS_TO_HOLD.test(masked)
    && objectLeafCalls(masked, memberReceivers(masked, 'api'), ['find', 'findOne']).length > 0;
}

/** The finding of {@link bodyHoldsRecords} for a body not granted `api.write`. */
function heldReadFinding(kind: BodyKind, name: string, path: string): ActionBodyCapabilityFinding {
  return {
    severity: 'warning',
    rule: kind === 'action' ? ACTION_BODY_WRITE_CAPABILITY_UNDECLARED : HOOK_BODY_CAPABILITY_UNDECLARED,
    where: `${kind} "${name}" › body`,
    path,
    message:
      "body reads records with lockRows but its capabilities do not grant 'api.write'. A held record makes every other "
      + `writer of it wait, ${refusalClause('api.read', kind)}`,
    hint: `Add 'api.write' to the ${kind}'s body.capabilities, or read without lockRows.`,
  };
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
    if (!site.capabilities.includes('api.write') && bodyHoldsRecords(site.source)) {
      findings.push(heldReadFinding('action', site.name, site.path.replace(/\.source$/, '.capabilities')));
    }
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
  recordsOf(subjectCollection(stack, 'hooks')).forEach((hook, index) => {
    const body = hook.body;
    if (!isRecord(body) || body.language !== 'js') return;
    const source = body.source;
    if (typeof source !== 'string' || source.trim() === '') return;
    const granted: readonly unknown[] = Array.isArray(body.capabilities) ? body.capabilities : [];
    const name = typeof hook.name === 'string' && hook.name ? hook.name : `#${index}`;
    if (!granted.includes('api.write') && bodyHoldsRecords(source)) {
      findings.push(heldReadFinding('hook', name, `hooks[${index}].body.capabilities`));
    }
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
