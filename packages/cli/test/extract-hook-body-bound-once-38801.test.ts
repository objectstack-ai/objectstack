// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The build and the publish rule count "declared once and never assigned
 * again" the same way.
 *
 * A local is a context root (`const c = ctx`) or a member alias
 * (`const l = c.log`, `const { log } = c`) only when it is declared once in the
 * handler and never assigned again. The extractor read that off the parse and
 * counted a `catch` binding and an array-pattern element as declarations; the
 * rule read it off the text and counted neither, nor a declarator past the
 * first in a list. So `os build` lowered a body with no grant and the rule
 * refused the same body (`async (e) => { const { log } = e; try {} catch (e) {
 * log.error('x') } }`), or the build granted a token the rule never read.
 *
 * Both sides now count every `const` / `let` / `var` declarator, whatever its
 * shape and wherever it stands in its list, and no `catch` binding (a parameter
 * of its own block, like a nested function's parameter); both count a
 * destructuring assignment and a `for … of` / `for … in` head as assigning
 * again. Every body here is fed to both sides, with the hook spelling
 * `async (c) => …` and the action spelling `async (input, c) => …`: the rows
 * that infer a token must draw the rule's finding when the grant is dropped and
 * none on the body the build writes, and the rows that infer none must draw no
 * finding either way.
 */

import { describe, expect, it } from 'vitest';
import {
  ACTION_BODY_CAPABILITY_UNDECLARED,
  ACTION_BODY_WRITE_CAPABILITY_UNDECLARED,
  HOOK_BODY_CAPABILITY_UNDECLARED,
  runAuthoringRules,
} from '@objectstack/lint';
import { extractLoweredBody, type ExtractedBody } from '../src/utils/extract-hook-body.js';

type Face = 'hook' | 'action';
const FACES: readonly Face[] = ['hook', 'action'];

/** A handler built from source text, so `String(fn)` is exactly that text. */
const handler = (src: string): ((...a: unknown[]) => unknown) =>
  new Function(`return (${src});`)() as (...a: unknown[]) => unknown;

/** The handler with its context parameter named `param`: `(param)` on a hook, `(input, param)` on an action. */
const lower = (param: string, body: string, face: Face): ExtractedBody =>
  extractLoweredBody(handler(`async (${face === 'hook' ? param : `input, ${param}`}) => { ${body} }`), `${face} 'h'`, face);

/** The capability findings the publish rule draws on the body record the build writes. */
const judged = (face: Face, extracted: Pick<ExtractedBody, 'source' | 'capabilities'>): string[] => {
  const body = { language: 'js', source: extracted.source, capabilities: extracted.capabilities };
  const stack =
    face === 'hook'
      ? { hooks: [{ name: 'h', object: 'x', events: ['beforeUpdate'], handler: 'h_fn', body }] }
      : { actions: [{ name: 'a', label: 'A', objectName: 'x', type: 'script', target: 'x_a', body }] };
  return runAuthoringRules('build', { normalized: stack, parsed: stack, loweredHookRefs: new Set(['h_fn']) })
    .filter((f) => [HOOK_BODY_CAPABILITY_UNDECLARED, ACTION_BODY_CAPABILITY_UNDECLARED, ACTION_BODY_WRITE_CAPABILITY_UNDECLARED].includes(f.rule))
    .map((f) => `${f.rule}: ${f.message}`);
};

/** Both sides read the body: the build infers `log`, the rule finds it ungranted and passes the lowered body. */
function bothRead(param: string, body: string): void {
  for (const face of FACES) {
    const lowered = lower(param, body, face);
    expect(lowered.capabilities, `${face}: ${body}`).toEqual(['log']);
    expect(judged(face, { ...lowered, capabilities: [] }).some((f) => f.includes("'log'")), `${face}: the rule reads ${body}`).toBe(true);
    expect(judged(face, lowered), `${face}: ${body}`).toEqual([]);
  }
}

/** Neither side reads the body: the build infers nothing and the rule finds nothing, granted or not. */
function neitherReads(param: string, body: string): void {
  for (const face of FACES) {
    const lowered = lower(param, body, face);
    expect(lowered.capabilities, `${face}: ${body}`).toEqual([]);
    expect(judged(face, lowered), `${face}: ${body}`).toEqual([]);
  }
}

describe('a catch binding is no declaration on either side (item 1)', () => {
  const rows: Array<{ what: string; param: string; body: string }> = [
    { what: 'a destructure off the context parameter, the parameter re-bound by catch', param: 'e', body: "const { log } = e; try { void 0; } catch (e) { log.error('x'); }" },
    { what: 'a member alias off the context parameter, the parameter re-bound by catch', param: 'c', body: "const l = c.log; try { l.info('x'); } catch (c) {}" },
    { what: 'a local bound to ctx, re-bound by catch, then called', param: 'ctx', body: "const e = ctx; try { void 0; } catch (e) {} e.log.info('x');" },
    { what: 'a member alias re-bound by catch (the class on main before this change)', param: 'ctx', body: "const log = ctx.log; try { void 0; } catch (log) {} log.info('x');" },
    // The over-read, on record: inside its block `e` is the caught value, and
    // both sides read it as the outer root, so the build grants a `log` the
    // call never uses. An over-grant is never a refusal.
    { what: 'OVER-READ: the catch binding read inside its own block', param: 'ctx', body: "const e = ctx; try { void 0; } catch (e) { e.log.info('x'); }" },
  ];
  for (const { what, param, body } of rows) it(what, () => bothRead(param, body));
});

describe('every declarator of a list is read on both sides (item 2)', () => {
  const rows: Array<{ what: string; param: string; body: string }> = [
    { what: 'a root and its member alias in one list', param: 'ctx', body: "const c = ctx, l = c.log; l.info('x');" },
    { what: 'a root second in its list', param: 'ctx', body: "const a = 1, c = ctx; c.log.info('x');" },
    { what: 'a destructure second in its list', param: 'ctx', body: "const a = 1, { log } = ctx; log.info('x');" },
    { what: 'a member alias off the context parameter, second in its list', param: 'c', body: "const a = 1, l = c.log; l.info('x');" },
  ];
  for (const { what, param, body } of rows) it(what, () => bothRead(param, body));
});

describe('a root is read wherever JavaScript ends its initializer (items 4 and 5)', () => {
  const rows: Array<{ what: string; body: string }> = [
    { what: 'the next line opens with ++', body: "let i = 0; const c = ctx\n++i\nc.log.info('x')" },
    { what: 'the next line opens with --', body: "let i = 0; const c = ctx\n--i\nc.log.info('x')" },
    { what: 'the next line opens with !', body: "let i = 0; const c = ctx\n!i\nc.log.info('x')" },
    { what: 'the next line opens with ~', body: "let i = 0; const c = ctx\n~i\nc.log.info('x')" },
    { what: 'the next line opens with a string literal', body: "const c = ctx\n'use x'\nc.log.info('x')" },
    { what: 'the next line opens with a number literal', body: "const c = ctx\n5\nc.log.info('x')" },
    { what: 'the next line opens with a block', body: "const c = ctx\n{ c.log.info('x') }" },
    { what: 'the next line opens with a non-ASCII identifier', body: "let é = 0; const c = ctx\né++\nc.log.info('x')" },
    { what: 'a lone carriage return ends the line', body: "const c = ctx\rc.log.info('x')" },
    { what: 'U+2028 ends the line', body: "const c = ctx c.log.info('x')" },
    { what: 'U+2029 ends the line', body: "const c = ctx c.log.info('x')" },
    // Item 5: `i++` steps `i`, not the root opening the next line.
    { what: 'a step at the end of the line before the root is read', body: "let i = 0\nconst c = ctx\ni++\nc.log.info('x')" },
    { what: 'a root at the end of a line, a step opening the next', body: "let i = 0\nconst c = ctx\nc\n++i\nc.log.info('x')" },
  ];
  for (const { what, body } of rows) it(what, () => bothRead('ctx', body));
});

describe('CONTROL: what assigns a root again, or declares it twice, roots nothing on either side (items 1 and 3)', () => {
  const rows: Array<{ what: string; param: string; body: string }> = [
    { what: 'a destructuring assignment', param: 'ctx', body: "let c = ctx; [c] = [1]; c.log.info('x');" },
    { what: 'a nested destructuring assignment', param: 'ctx', body: "let c = ctx; [[c]] = [[1]]; c.log.info('x');" },
    { what: 'an object destructuring assignment', param: 'ctx', body: "let c = ctx; ({ c } = { c: 1 }); c.log.info('x');" },
    { what: 'a renamed object destructuring assignment', param: 'ctx', body: "let c = ctx; ({ k: c } = { k: 1 }); c.log.info('x');" },
    { what: 'a rest element in a destructuring assignment', param: 'ctx', body: "let c = ctx; [...c] = []; c.log.info('x');" },
    { what: 'a for-of head', param: 'ctx', body: "let c = ctx; for (c of [1]) { void 0; } c.log.info('x');" },
    { what: 'a for-in head', param: 'ctx', body: "let c = ctx; for (c in {}) { void 0; } c.log.info('x');" },
    { what: 'a for-of head destructuring', param: 'ctx', body: "let c = ctx; for ([c] of [[1]]) { void 0; } c.log.info('x');" },
    { what: 'a member alias assigned again by destructuring', param: 'ctx', body: "let l = ctx.log; [l] = [null]; l.info('x');" },
    { what: 'the context parameter assigned again by destructuring', param: 'c', body: "[c] = [1]; const l = c.log; l.info('x');" },
    // Scope-blind, on both sides: an array pattern in a nested block is a second declaration.
    { what: 'a root declared again by an array pattern in a nested block', param: 'ctx', body: "const c = ctx; { const [c] = [1]; void c; } c.log.info('x');" },
    { what: 'a root declared again by a nested array pattern', param: 'ctx', body: "const c = ctx; { const [a, [c]] = [1, [2]]; void a; void c; } c.log.info('x');" },
    { what: 'a root declared again later in a declarator list', param: 'ctx', body: "const c = ctx; { let a, c; void a; void c; } c.log.info('x');" },
    { what: 'a member alias declared again by an array pattern', param: 'ctx', body: "const l = ctx.log; { const [l] = [1]; void l; } l.info('x');" },
    // A member alias is the member itself, as a root is `ctx` itself.
    { what: 'a member alias bound to an expression on the member', param: 'ctx', body: "const l = ctx.log || null; l.info('x');" },
    { what: 'a destructure off an expression on ctx', param: 'ctx', body: "const { log } = ctx || {}; log.info('x');" },
  ];
  for (const { what, param, body } of rows) it(what, () => neitherReads(param, body));
});
