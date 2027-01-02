// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48423] How the code of an action, hook or job body is read as text: what is
 * code and what is a comment or a string ({@link maskBodySource}), which names
 * are `ctx` or one of its members, and which calls are made on them.
 *
 * Moved here whole from `@objectstack/lint`, which judges a body with it before
 * it is published (`validate-action-body-capabilities.ts` says what is found and
 * what is not). The engine depends on this package and not on that one, and it
 * has to answer one of the questions itself: does a `before*` hook hold the
 * records it reads ({@link bodyHoldsRecords}, ADR-0119 D4).
 *
 * It is a reading, no parser: a call reached another way is not found, and a
 * caller must be right either way.
 */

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

export function escapeIdentifier(name: string): string {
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
export interface DeclarationScan {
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
export function scanDeclarations(masked: string): DeclarationScan {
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
export function contextRoots(masked: string): string[] {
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
export const leavesOf = (sites: readonly ApiCallSite[]): string[] => [...new Set(sites.map((site) => site.leaf))];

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
export function objectLeafCalls(masked: string, receivers: readonly string[], leaves: readonly string[]): string[] {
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
