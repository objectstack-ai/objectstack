// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A capability alias reached through a context root other than `ctx`.
 *
 * The extractor's member aliases (`const l = ctx.log`, `const { log } = ctx`)
 * and the publish rule's receivers were rooted at `ctx` alone. A handler that
 * holds the context under another name reaches the same sandbox gate:
 *
 * - `async (c) => { const l = c.log; l.info('x') }` (a hook handler's renamed
 *   parameter, which the build rebinds as `var c = ctx;`);
 * - `async (c) => { const { log } = c; log.info('x') }`;
 * - `async (ctx) => { const c = ctx; const l = c.log; l.info('x') }`.
 *
 * Each inferred nothing at `6cc2024e`, the rule drew nothing either, and the
 * sandbox refused the call. A context root is now `ctx`, a hook handler's
 * rebound parameter names, and a local bound once to one of those; a root that
 * is assigned again roots no alias. The action face rebinds no parameter (its
 * wrapper is `(input, ctx)`), so there the roots are `ctx` and a local bound
 * once to it.
 *
 * These pin the three bodies, the controls, an enumeration of every gate of the
 * rule's census through every root and receiver, and the parity the rule leans
 * on: it judges a lowered body, so no call it reads through a root may go
 * ungranted.
 */

import { describe, expect, it } from 'vitest';
import {
  ACTION_BODY_CAPABILITY_UNDECLARED,
  ACTION_BODY_WRITE_CAPABILITY_UNDECLARED,
  HOOK_BODY_CAPABILITY_UNDECLARED,
  SANDBOX_CAPABILITY_GATES,
  runAuthoringRules,
  type SandboxCapabilityGate,
} from '@objectstack/lint';
import { HookSchema } from '@objectstack/spec/data';
import { extractLoweredBody, type ExtractedBody } from '../src/utils/extract-hook-body.js';
import { lowerCallables } from '../src/utils/lower-callables.js';

type Token = ExtractedBody['capabilities'][number];
type Face = 'hook' | 'action';

/** A handler built from source text, so `String(fn)` is exactly that text. */
const handler = (src: string): ((...a: unknown[]) => unknown) =>
  new Function(`return (${src});`)() as (...a: unknown[]) => unknown;

const lower = (param: string, body: string, face: Face): ExtractedBody =>
  extractLoweredBody(handler(`async (${param}) => { ${body} }`), `${face} 'h'`, face);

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

describe('the card’s three bodies infer log, and the rule reads them', () => {
  const bodies: Array<{ what: string; param: string; body: string; faces: readonly Face[] }> = [
    { what: 'a local bound to a renamed parameter’s member', param: 'c', body: "const l = c.log; l.info('x');", faces: ['hook'] },
    { what: 'a destructure off a renamed parameter', param: 'c', body: "const { log } = c; log.info('x');", faces: ['hook'] },
    { what: 'a local bound to ctx, then to its member', param: 'ctx', body: "const c = ctx; const l = c.log; l.info('x');", faces: ['hook', 'action'] },
    // The review's S2: a body written without semicolons.
    { what: 'a local bound to ctx with no semicolon, then a member call', param: 'ctx', body: "const c = ctx\n  c.log.info('x')", faces: ['hook', 'action'] },
    { what: 'a local bound to ctx with no semicolon, then a member alias', param: 'ctx', body: "const c = ctx\n  const l = c.log\n  l.info('x')", faces: ['hook', 'action'] },
    // [#38800] An action target's renamed second parameter, which the build rebinds as `var c = ctx;`.
    { what: 'an action target’s renamed context parameter, called', param: 'input, c', body: "c.log.info('x');", faces: ['action'] },
    { what: 'a local bound to an action target’s renamed context parameter’s member', param: 'input, c', body: "const l = c.log; l.info('x');", faces: ['action'] },
    { what: 'a destructure off an action target’s renamed context parameter', param: 'input, c', body: "const { log } = c; log.info('x');", faces: ['action'] },
  ];
  for (const { what, param, body, faces } of bodies) {
    for (const face of faces) {
      it(`${what} (${face} face)`, () => {
        const lowered = lower(param, body, face);
        expect(lowered.capabilities).toEqual(['log']);
        expect(judged(face, { ...lowered, capabilities: [] }).some((f) => f.includes("'log'"))).toBe(true);
        expect(judged(face, lowered)).toEqual([]);
      });
    }
  }
});

describe('CONTROL: no semicolon, and the next line continues the initializer: neither side reads a root', () => {
  for (const face of ['hook', 'action'] as const) {
    it(`const c = ctx, then a line opening with .input (${face} face)`, () => {
      const lowered = lower('ctx', "const c = ctx\n  .input\n  c.log.info('x')", face);
      expect(lowered.capabilities).toEqual([]);
      expect(judged(face, lowered)).toEqual([]);
    });
  }
});

describe('CONTROL: a root assigned again, or a name that is no root, infers nothing through an alias', () => {
  const controls: Array<{ what: string; param: string; body: string; face: Face }> = [
    { what: 'a renamed hook parameter assigned again', param: 'c', body: "c = c.input; const l = c.log; l.info('x');", face: 'hook' },
    { what: 'a renamed hook parameter assigned again, destructured', param: 'c', body: "c = c.input; const { log } = c; log.info('x');", face: 'hook' },
    { what: 'a renamed hook parameter re-declared with var', param: 'c', body: "var c = c.input; const l = c.log; l.info('x');", face: 'hook' },
    { what: 'a local bound to ctx, assigned again', param: 'ctx', body: "let c = ctx; c = ctx.input; const l = c.log; l.info('x');", face: 'action' },
    { what: 'a local bound to ctx, stepped', param: 'ctx', body: "let c = ctx; c++; const l = c.log; l.info('x');", face: 'action' },
    { what: 'a local bound to ctx, declared twice', param: 'ctx', body: "var c = ctx; var c = ctx.input; const l = c.log; l.info('x');", face: 'action' },
    { what: 'a local bound to a local bound to ctx (one level)', param: 'ctx', body: "const c = ctx; const d = c; const l = d.log; l.info('x');", face: 'action' },
    { what: 'a local bound to an expression on ctx', param: 'ctx', body: "const c = ctx || {}; const l = c.log; l.info('x');", face: 'action' },
    { what: 'a local bound to a member of ctx', param: 'ctx', body: "const c = ctx.input; const l = c.log; l.info('x');", face: 'action' },
    { what: 'a local bound to ctx with ?.', param: 'ctx', body: "const c = ctx; const l = c?.log; l.info('x');", face: 'action' },
    // The action face runs `(input, ctx)`: a lone parameter is the first position, rebound to `input` (#38800).
    { what: 'an action target’s renamed first parameter', param: 'c', body: "const l = c.log; l.info('x');", face: 'action' },
  ];
  for (const { what, param, body, face } of controls) {
    it(`${what} (${face} face)`, () => {
      expect(lower(param, body, face).capabilities).toEqual([]);
    });
  }
});

/** Each gated call a gate names through `receiver`: plain, and `?.` before the leaf. */
function gatedCalls(gate: SandboxCapabilityGate, receiver: string): string[] {
  if (gate.shape === 'object-leaf') {
    return gate.leaves.flatMap((leaf) => [`await ${receiver}.object('x').${leaf}({});`, `await ${receiver}?.object('x')?.${leaf}({});`]);
  }
  if (gate.shape === 'member-leaf') {
    return gate.leaves.flatMap((leaf) => [`void (await ${receiver}.${leaf}({}));`, `void (await ${receiver}?.${leaf}({}));`]);
  }
  return [`void (await ${receiver}('account_id'));`, `void (await ${receiver}?.('account_id'));`];
}

/**
 * The context roots other than `ctx`, per face. `ruleReads` is whether the
 * publish rule reads the root in the lowered source: a local bound once to
 * `ctx`, and the `var c = ctx;` a renamed hook parameter is rebound as, are; a
 * local bound to that parameter, and an object-rest parameter element, are not
 * (the rule reads one level off `ctx`), so there the lowered body must draw
 * none and the inference is the build's margin.
 */
const ROOTS: Array<{ shape: string; faces: readonly Face[]; param: string; decl: string; root: string; ruleReads: boolean }> = [
  { shape: 'a const bound to ctx', faces: ['hook', 'action'], param: 'ctx', decl: 'const c = ctx;', root: 'c', ruleReads: true },
  { shape: 'a let bound once to ctx', faces: ['hook', 'action'], param: 'ctx', decl: 'let c = ctx;', root: 'c', ruleReads: true },
  { shape: 'a renamed hook parameter', faces: ['hook'], param: 'c', decl: '', root: 'c', ruleReads: true },
  { shape: 'a const bound to a renamed hook parameter', faces: ['hook'], param: 'p', decl: 'const c = p;', root: 'c', ruleReads: false },
  { shape: 'an object-rest hook parameter', faces: ['hook'], param: '{ input, ...c }', decl: '', root: 'c', ruleReads: false },
];

/** Every receiver of `ROOT.MEMBER`. */
const RECEIVERS: Array<{ shape: string; spell: (root: string, member: string) => { decl: string; receiver: string } }> = [
  { shape: 'ROOT.MEMBER', spell: (r, m) => ({ decl: '', receiver: `${r}.${m}` }) },
  { shape: 'ROOT?.MEMBER', spell: (r, m) => ({ decl: '', receiver: `${r}?.${m}` }) },
  { shape: 'a local bound once to ROOT.MEMBER', spell: (r, m) => ({ decl: `const alias_${m} = ${r}.${m};`, receiver: `alias_${m}` }) },
  { shape: 'a destructure off ROOT', spell: (r, m) => ({ decl: `const { ${m} } = ${r};`, receiver: m }) },
  { shape: 'a renamed destructure off ROOT', spell: (r, m) => ({ decl: `const { ${m}: local_${m} } = ${r};`, receiver: `local_${m}` }) },
];

describe('ENUMERATION and PARITY: every gate through every context root and receiver', () => {
  for (const gate of SANDBOX_CAPABILITY_GATES) {
    for (const face of gate.kinds) {
      for (const root of ROOTS.filter((r) => r.faces.includes(face))) {
        for (const { shape, spell } of RECEIVERS) {
          it(`${gate.token} via ${gate.member} through ${shape}, ROOT ${root.shape} (${face} face)`, () => {
            const { decl, receiver } = spell(root.root, gate.member);
            for (const call of gatedCalls(gate, receiver)) {
              const body = lower(root.param, `${root.decl} ${decl} ${call}`, face);
              expect(body.capabilities, call).toContain(gate.token);
              // A hook body is never granted email.send: the build refuses it (below).
              if (face === 'hook' && gate.token === 'email.send') continue;
              if (root.ruleReads) {
                expect(judged(face, { ...body, capabilities: [] }).some((f) => f.includes(`'${gate.token}'`)), `the rule reads ${call}`).toBe(true);
              }
              expect(judged(face, body), call).toEqual([]);
            }
          });
        }
      }
    }
  }
});

describe('a hook handler that sends mail through a context root is refused at build', () => {
  const spellings: Array<{ param: string; body: string }> = [
    { param: 'c', body: 'const e = c.email; await e.send({});' },
    { param: 'c', body: 'const { email } = c; await email.send({});' },
    { param: 'ctx', body: 'const c = ctx; const e = c.email; await e.send({});' },
    { param: 'ctx', body: 'const c = ctx; await c.email.send({});' },
  ];
  for (const { param, body } of spellings) {
    it(`async (${param}) => { ${body} }`, () => {
      const out = lowerCallables({
        hooks: [{ name: 'h', object: 'x', events: ['afterInsert'], handler: handler(`async (${param}) => { ${body} }`) }],
      });
      const lowered = (out.lowered.hooks as Array<{ body: { capabilities: string[] } }>)[0];
      expect(lowered.body.capabilities).toContain('email.send');
      const r = HookSchema.safeParse(lowered);
      expect(r.success).toBe(false);
      expect(r.success ? '' : r.error.issues[0].message).toContain('A hook body cannot be granted `email.send`');
    });
  }
});
