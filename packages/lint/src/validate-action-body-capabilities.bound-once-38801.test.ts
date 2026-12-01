// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which locals the rule counts as bound once: declared once and never assigned
 * again, counted the way the cli extractor counts them off its parse.
 *
 * A context root (`const c = ctx`) and a member alias (`const l = c.log`,
 * `const { log } = c`) are read only when bound once. The rule counted
 * `const|let|var NAME` and object patterns, so it disagreed with the build on
 * a `catch` binding (counted by the build), an array-pattern element and a
 * declarator past the first in a list (counted by neither the rule's count nor
 * its readers). It now counts every `const` / `let` / `var` / `using`
 * declarator of any shape and no `catch` binding, reads a root or an alias
 * anywhere in its declarator list, counts a destructuring assignment and a
 * `for … of` / `for … in` head as assigning again, reads a step as JavaScript
 * does (`i++` at a line's end steps `i`, not the name opening the next line),
 * and ends a root's initializer by JavaScript's own semicolon-insertion rule.
 *
 * The parity half, each body fed to the build and to this rule, is
 * `packages/cli/test/extract-hook-body-bound-once-38801.test.ts`.
 */

import { describe, expect, it } from 'vitest';

import { ACTION_BODY_CAPABILITY_UNDECLARED, HOOK_BODY_CAPABILITY_UNDECLARED, bodyGatedCalls, validateActionBodyCapabilities } from './validate-action-body-capabilities.js';

const hook = (source: string, capabilities: string[]) => ({
  name: 'cb_stamp',
  object: 'cb_ticket',
  events: ['beforeUpdate'],
  handler: 'cb_stamp_fn',
  body: { language: 'js', source, capabilities },
});

const action = (source: string, capabilities: string[]) => ({
  name: 'cb_close',
  label: 'Close',
  objectName: 'cb_ticket',
  type: 'script',
  locations: ['record_page'],
  target: 'cb_ticket_cb_close',
  body: { language: 'js', source, capabilities },
});

const tokens = (source: string, kind: 'action' | 'hook'): string[] => bodyGatedCalls(source, kind).map((g) => g.token);

/** `log` ungranted is one finding on both doors, and granted is none. */
function judgedLog(source: string): void {
  for (const kind of ['action', 'hook'] as const) {
    expect(tokens(source, kind), `${kind}: ${JSON.stringify(source)}`).toContain('log');
    const ungranted = kind === 'hook' ? { hooks: [hook(source, [])] } : { actions: [action(source, [])] };
    const rule = kind === 'hook' ? HOOK_BODY_CAPABILITY_UNDECLARED : ACTION_BODY_CAPABILITY_UNDECLARED;
    expect(validateActionBodyCapabilities(ungranted).filter((f) => f.rule === rule && f.message.includes("'log'"))).toHaveLength(1);
    const granted = kind === 'hook' ? { hooks: [hook(source, ['log'])] } : { actions: [action(source, ['log'])] };
    expect(validateActionBodyCapabilities(granted)).toEqual([]);
  }
}

/** Nothing is read: no gated call, and no finding on either door. */
function notRead(source: string): void {
  expect(tokens(source, 'action'), JSON.stringify(source)).toEqual([]);
  expect(tokens(source, 'hook'), JSON.stringify(source)).toEqual([]);
  expect(validateActionBodyCapabilities({ actions: [action(source, [])], hooks: [hook(source, [])] })).toEqual([]);
}

describe('a catch binding is no second declaration', () => {
  const rows: Array<[string, string]> = [
    ['a destructure off the hook rebind prologue, the root re-bound by catch', "var e = ctx; const { log } = e; try {} catch (e) { log.error('x'); }"],
    ['a member alias re-bound by catch', "const log = ctx.log; try {} catch (log) {} log.info('x');"],
    ['a root re-bound by catch', "const e = ctx; try {} catch (e) {} e.log.info('x');"],
    ['a root re-bound by a catch pattern', "const e = ctx; try {} catch ({ e }) {} e.log.info('x');"],
    // On record: inside its block the binding is the caught value, read as the outer root.
    ['OVER-READ: the catch binding read inside its own block', "const e = ctx; try {} catch (e) { e.log.info('x'); }"],
  ];
  for (const [what, source] of rows) it(what, () => judgedLog(source));
});

describe('every declarator of a list is read', () => {
  const rows: Array<[string, string]> = [
    ['a root and its member alias in one list', "const c = ctx, l = c.log; l.info('x');"],
    ['a root second in its list', "const a = 1, c = ctx; c.log.info('x');"],
    ['a root after a declarator with no initializer', "let a, c = ctx; c.log.info('x');"],
    ['a root after an initializer holding commas in brackets', "const a = f(1, [2, 3], { b: 4 }), c = ctx; c.log.info('x');"],
    ['a destructure second in its list', "const a = 1, { log } = ctx; log.info('x');"],
    ['a renamed destructure second in its list', "const a = 1, { log: l } = ctx; l.info('x');"],
    ['a list split over lines', "const a = 1,\n  l = ctx.log\nl.info('x')"],
  ];
  for (const [what, source] of rows) it(what, () => judgedLog(source));
});

describe('a root ends where JavaScript ends its initializer', () => {
  const rows: Array<[string, string]> = [
    ['the next line opens with ++', "const c = ctx\n++i\nc.log.info('x')"],
    ['the next line opens with --', "const c = ctx\n--i\nc.log.info('x')"],
    ['the next line opens with !', "const c = ctx\n!i\nc.log.info('x')"],
    ['the next line opens with ~', "const c = ctx\n~i\nc.log.info('x')"],
    ['the next line opens with a single-quoted string', "const c = ctx\n'use x'\nc.log.info('x')"],
    ['the next line opens with a double-quoted string', 'const c = ctx\n"use x"\nc.log.info(1)'],
    ['the next line opens with a number', "const c = ctx\n5\nc.log.info('x')"],
    ['the next line opens with a block', "const c = ctx\n{ c.log.info('x') }"],
    ['the next line opens with a non-ASCII identifier', "const c = ctx\né\nc.log.info('x')"],
    ['a lone carriage return', "const c = ctx\rc.log.info('x')"],
    ['a carriage return and line feed', "const c = ctx\r\nc.log.info('x')"],
    ['U+2028', "const c = ctx c.log.info('x')"],
    ['U+2029', "const c = ctx c.log.info('x')"],
    ['a member alias, the next line opening with !', "const l = ctx.log\n!i\nl.info('x')"],
  ];
  for (const [what, source] of rows) it(what, () => judgedLog(source));
});

describe('a step is read as JavaScript reads it', () => {
  const rows: Array<[string, string]> = [
    ['i++ ends the line before the root', "let i = 0\nconst c = ctx\ni++\nc.log.info('x')"],
    ['i-- ends the line before the root', "let i = 0\nconst c = ctx\ni--\nc.log.info('x')"],
    ['a call result stepped is no step of the root', "const c = ctx\na[0]++\nc.log.info('x')"],
    ['the root ends a line and ++ opens the next', "let i = 0\nconst c = ctx\nc\n++i\nc.log.info('x')"],
  ];
  for (const [what, source] of rows) it(what, () => judgedLog(source));
});

describe('CONTROL: a second declaration or a reassignment roots nothing', () => {
  const rows: Array<[string, string]> = [
    ['an array pattern in a nested block', "const c = ctx; { const [c] = [1]; } c.log.info('x');"],
    ['a nested array pattern', "const c = ctx; { const [a, [c]] = [1, [2]]; } c.log.info('x');"],
    ['an array pattern inside an object pattern', "const c = ctx; { const { a: [c] } = o; } c.log.info('x');"],
    ['a later declarator with no initializer', "const c = ctx; { let a, c; } c.log.info('x');"],
    ['a later declarator in a list', "const c = ctx; { const a = 1, c = 2; } c.log.info('x');"],
    ['a for-of declaration', "const c = ctx; for (const [c] of rows) {} c.log.info('x');"],
    ['a member alias declared again by an array pattern', "const l = ctx.log; { const [l] = [1]; } l.info('x');"],
    ['a destructure declared again in a list', "const { log } = ctx; { const a = 1, log = 2; } log.info('x');"],
    ['a destructuring assignment', "let c = ctx; [c] = [1]; c.log.info('x');"],
    ['a destructuring assignment after a keyword', "let c = ctx; if (x) return [c] = [1]; c.log.info('x');"],
    ['a nested destructuring assignment', "let c = ctx; [a, [c]] = [1, [2]]; c.log.info('x');"],
    ['an object destructuring assignment', "let c = ctx; ({ c } = o); c.log.info('x');"],
    ['a renamed object destructuring assignment', "let c = ctx; ({ k: c } = o); c.log.info('x');"],
    ['a rest element', "let c = ctx; [...c] = []; c.log.info('x');"],
    ['a for-of head', "let c = ctx; for (c of rows) {} c.log.info('x');"],
    ['a for-in head', "let c = ctx; for (c in o) {} c.log.info('x');"],
    ['a for await head', "let c = ctx; for await (c of rows) {} c.log.info('x');"],
    ['a for-of head destructuring', "let c = ctx; for ([c] of rows) {} c.log.info('x');"],
    ['a member alias destructured into', "let l = ctx.log; [l] = [null]; l.info('x');"],
    ['a destructured member assigned by a for head', "let { log } = ctx; for (log of rows) {} log.info('x');"],
    ['a prefix step after a keyword', "let c = ctx; if (x) return ++c; c.log.info('x');"],
    ['a prefix step opening a line', "let c = ctx\n++c\nc.log.info('x')"],
  ];
  for (const [what, source] of rows) it(what, () => notRead(source));

  it('an element assignment is no destructuring of the index', () => {
    judgedLog("const c = ctx; o[c] = 1; c.log.info('x');");
    judgedLog("const c = ctx; f()[c] = 1; c.log.info('x');");
  });
});

describe('CONTROL: an initializer that is no root, or no alias, reads nothing', () => {
  const rows: Array<[string, string]> = [
    ['the next line continues with !==', "const c = ctx\n!== null\nc.log.info('x')"],
    ['the next line continues with a template', "const c = ctx\n`t`\nc.log.info('x')"],
    ['the next line continues with in', "const c = ctx\nin o\nc.log.info('x')"],
    ['a member alias bound to an expression on the member', "const l = ctx.log || null; l.info('x');"],
    ['a member alias continued on the next line', "const l = ctx.log\n  .child()\nl.info('x')"],
    ['a destructure off an expression on ctx', "const { log } = ctx || {}; log.info('x');"],
    ['a destructure off ctx continued on the next line', "const { log } = ctx\n  .input\nlog.info('x')"],
    ['an assignment that is no declarator', "let l; f(0, l = ctx.log); l.info('x');"],
  ];
  for (const [what, source] of rows) it(what, () => notRead(source));
});
