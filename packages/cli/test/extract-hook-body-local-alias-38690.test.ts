// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A body-local alias of a capability-bearing context member.
 *
 * The publish rule that judges a body's capabilities
 * (`validate-action-body-capabilities` in `@objectstack/lint`) reads a gated
 * call through three receivers of `ctx.MEMBER`: the expression itself, a local
 * bound once to it (`const l = ctx.log`) and a local destructured once off
 * `ctx` (`const { log } = ctx`, `const { log: l } = ctx`). The sandbox gates
 * the call the same way whatever the receiver is called. The extractor's
 * member patterns spelled `ctx.`, and its rebind followed only the handler's
 * own parameter, so the two alias shapes inferred nothing: the lowered body
 * shipped without the token and the sandbox refused it at the call.
 *
 * These pin each member through each alias shape (refused before, inferred
 * now), the controls that infer nothing, an enumeration of every gate of the
 * rule's own census through every receiver, and the parity the rule now leans
 * on: it judges a lowered body, so no call it reads may go ungranted.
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

const infer = (body: string, face: Face): Token[] =>
  extractLoweredBody(handler(`async (ctx) => { ${body} }`), `${face} 'h'`, face).capabilities;

describe('a member token is inferred through a body-local alias of ctx.MEMBER', () => {
  const cases: Array<{ token: Token; shape: string; body: string; faces: readonly Face[] }> = [
    { token: 'log', shape: 'a local bound to ctx.log', body: "const l = ctx.log; l.info('x');", faces: ['hook', 'action'] },
    { token: 'log', shape: 'a destructure off ctx', body: "const { log } = ctx; log.warn('x');", faces: ['hook', 'action'] },
    { token: 'log', shape: 'a renamed destructure off ctx', body: "const { log: lg } = ctx; lg.error('x');", faces: ['hook', 'action'] },
    { token: 'crypto.uuid', shape: 'a local bound to ctx.crypto', body: 'const c = ctx.crypto; ctx.input.id = c.randomUUID();', faces: ['hook', 'action'] },
    { token: 'crypto.uuid', shape: 'a destructure off ctx', body: 'const { crypto } = ctx; ctx.input.id = crypto.randomUUID();', faces: ['hook', 'action'] },
    { token: 'email.send', shape: 'a local bound to ctx.email', body: "const e = ctx.email; await e.send({ to: 'a@b.c' });", faces: ['hook', 'action'] },
    { token: 'email.send', shape: 'a destructure off ctx', body: "const { email } = ctx; await email.send({ to: 'a@b.c' });", faces: ['hook', 'action'] },
    { token: 'activity.append', shape: 'a local bound to ctx.activity', body: "const a = ctx.activity; await a.append({ kind: 'note' });", faces: ['hook', 'action'] },
    { token: 'notification.send', shape: 'a local bound to ctx.notification', body: "const n = ctx.notification; await n.send({ recipients: 'position:p', title: 't' });", faces: ['hook', 'action'] },
    { token: 'activity.append', shape: 'a destructure off ctx', body: "const { activity } = ctx; await activity.append({ kind: 'note' });", faces: ['hook', 'action'] },
    { token: 'calendar.read', shape: 'a local bound to ctx.workCalendar', body: "const w = ctx.workCalendar; await w.workingDays({ from: '2027-01-01', through: '2027-01-31' });", faces: ['hook', 'action'] },
    { token: 'calendar.read', shape: 'a destructure off ctx', body: "const { workCalendar } = ctx; await workCalendar.workingDays({ from: '2027-01-01', through: '2027-01-31' });", faces: ['hook', 'action'] },
    { token: 'settings.read', shape: 'a local bound to ctx.settings', body: 'const s = ctx.settings; ctx.input.days = (await s.read()).days;', faces: ['hook', 'action'] },
    { token: 'settings.read', shape: 'a destructure off ctx', body: 'const { settings } = ctx; ctx.input.days = (await settings.read()).days;', faces: ['hook', 'action'] },
    { token: 'api.read', shape: 'a local bound to ctx.title', body: "const t = ctx.title; ctx.input.label = await t('account_id');", faces: ['hook'] },
    { token: 'api.read', shape: 'a destructure off ctx', body: "const { title } = ctx; ctx.input.label = await title('account_id');", faces: ['hook'] },
  ];
  for (const { token, shape, body, faces } of cases) {
    for (const face of faces) {
      it(`${token} through ${shape} (${face} face)`, () => {
        expect(infer(body, face)).toEqual([token]);
      });
    }
  }

  it('optional calls through the alias count as the call', () => {
    expect(infer("const l = ctx.log; l?.info?.('x');", 'action')).toEqual(['log']);
  });
});

describe('CONTROL: what is not a gated call through a ctx.MEMBER alias infers nothing', () => {
  const controls: Array<{ what: string; body: string; face: Face }> = [
    { what: 'a local bound to another object’s log member', body: "const l = ctx.input.log; l.info('x');", face: 'action' },
    { what: 'a local reassigned after its declaration', body: "let l = ctx.log; l = ctx.input; l.info('x');", face: 'action' },
    { what: 'a local bound to a member chain, not the member', body: "const l = ctx.log.child; l.info('x');", face: 'action' },
    { what: 'a field read off a log alias, not a call', body: 'const l = ctx.log; ctx.input.f = l.info;', face: 'action' },
    { what: 'a field read off a crypto destructure, not a call', body: 'const { crypto } = ctx; ctx.input.f = crypto.randomUUID;', face: 'action' },
    { what: 'a field read off an email alias, not a call', body: 'const e = ctx.email; ctx.input.f = e.send;', face: 'action' },
    { what: 'a field read off an activity destructure, not a call', body: 'const { activity } = ctx; ctx.input.f = activity.append;', face: 'action' },
    { what: 'a title alias read, not called', body: 'const t = ctx.title; ctx.input.f = t;', face: 'hook' },
    { what: 'a title alias called with no argument (this record’s own title)', body: 'const t = ctx.title; ctx.input.label = await t();', face: 'hook' },
    { what: 'an alias declaration spelled inside a string', body: "ctx.input.note = 'const l = ctx.log; l.info(1)';", face: 'action' },
    { what: 'a destructure with a default', body: "const { log = null } = ctx; log.info('x');", face: 'action' },
  ];
  for (const { what, body, face } of controls) {
    it(what, () => {
      expect(infer(body, face)).toEqual([]);
    });
  }
});

/**
 * Every capability gate the sandbox installs, read straight off the publish
 * rule's own census (`SANDBOX_CAPABILITY_GATES` in `@objectstack/lint`), so a
 * gate the rule learns is a gate this enumeration spells through every
 * receiver the next time it runs. `EVERY_TOKEN` must name each token of the
 * published `ExtractedBody['capabilities']` union (a missing or extra key is a
 * type error), and the census must cover every one of them.
 */
const EVERY_TOKEN = {
  'api.read': true,
  'api.write': true,
  'api.transaction': true,
  'crypto.uuid': true,
  log: true,
  'email.send': true,
  'activity.append': true,
  'calendar.read': true,
  'notification.send': true,
  'settings.read': true,
} as const satisfies Record<Token, true>;

/**
 * Each gated call a gate names, spelled through `receiver` in every way the
 * publish rule reads a call (`memberLeafCalls`, `objectLeafCalls`,
 * `calledWithArgument`): plain, `?.` before the leaf, the optional call
 * `LEAF?.(…)` where the rule reads one, whitespace around the dot and before
 * the paren, and a comment between the steps (the rule blanks comments); an
 * `.object(…)` leaf also through a handle bound once to it, its receiver chain
 * split by a line break or a comment.
 */
function gatedCalls(gate: SandboxCapabilityGate, receiver: string): string[] {
  if (gate.shape === 'object-leaf') {
    return gate.leaves.flatMap((leaf) => [
      `await ${receiver}.object('x').${leaf}({});`,
      `await ${receiver}?.object('x')?.${leaf}({});`,
      `await ${receiver} . object('x') . ${leaf} ({});`,
      `await ${receiver}.object('x')/* c */.${leaf}({});`,
      // [#38777] A handle bound once to `.object(…)`, its receiver chain split
      // the ways the rule's step reads: a line break, a line comment, a block comment.
      `const h = ${receiver}.object('x'); await h.${leaf}({});`,
      `const h = ${receiver}\n  .object('x');\n  await h.${leaf}({});`,
      `const h = ${receiver} // c\n  .object('x');\n  await h.${leaf}({});`,
      `const h = ${receiver}/* c */.object('x'); await h.${leaf}({});`,
    ]);
  }
  if (gate.shape === 'member-leaf') {
    return gate.leaves.flatMap((leaf) => [
      `ctx.input.v = await ${receiver}.${leaf}({});`,
      `ctx.input.v = await ${receiver}?.${leaf}({});`,
      `ctx.input.v = await ${receiver}.${leaf}?.({});`,
      `ctx.input.v = await ${receiver} . ${leaf} ({});`,
      `ctx.input.v = await ${receiver}/* c */.${leaf}({});`,
      `ctx.input.v = await ${receiver} // c\n  .${leaf}({});`,
    ]);
  }
  return [
    `ctx.input.label = await ${receiver}('account_id');`,
    `ctx.input.label = await ${receiver}?.('account_id');`,
    `ctx.input.label = await ${receiver} ( 'account_id');`,
    `ctx.input.label = await ${receiver}/* c */('account_id');`,
  ];
}

/** Every receiver of `ctx.MEMBER` the publish rule reads (`memberReceivers`). */
const RECEIVERS: Array<{ shape: string; spell: (member: string) => { decl: string; receiver: string } }> = [
  { shape: 'ctx.MEMBER', spell: (m) => ({ decl: '', receiver: `ctx.${m}` }) },
  { shape: 'ctx?.MEMBER', spell: (m) => ({ decl: '', receiver: `ctx?.${m}` }) },
  { shape: 'ctx . MEMBER (whitespace)', spell: (m) => ({ decl: '', receiver: `ctx . ${m}` }) },
  { shape: 'ctx/* c */.MEMBER (a comment)', spell: (m) => ({ decl: '', receiver: `ctx/* c */.${m}` }) },
  { shape: 'a local bound once to ctx.MEMBER', spell: (m) => ({ decl: `const alias_${m} = ctx.${m};`, receiver: `alias_${m}` }) },
  { shape: 'a destructure off ctx', spell: (m) => ({ decl: `const { ${m} } = ctx;`, receiver: m }) },
  { shape: 'a renamed destructure off ctx', spell: (m) => ({ decl: `const { ${m}: local_${m} } = ctx;`, receiver: `local_${m}` }) },
];

describe('ENUMERATION: every ctx.MEMBER gate is inferred through each receiver shape', () => {
  it('the census covers every token of the published capability union', () => {
    expect([...new Set(SANDBOX_CAPABILITY_GATES.map((g) => g.token))].sort()).toEqual(Object.keys(EVERY_TOKEN).sort());
  });

  for (const gate of SANDBOX_CAPABILITY_GATES) {
    for (const face of gate.kinds) {
      for (const { shape, spell } of RECEIVERS) {
        it(`${gate.token} via ctx.${gate.member} through ${shape} (${face} face)`, () => {
          const { decl, receiver } = spell(gate.member);
          for (const call of gatedCalls(gate, receiver)) {
            expect(infer(`${decl} ${call}`, face), call).toContain(gate.token);
          }
        });
      }
    }
  }
});

/**
 * PARITY: the publish rule judges a lowered body like an authored one, so
 * every gated call it reads must be one the build granted. Each spelling of
 * each call of the census, through each receiver, is judged by the rule twice
 * over `runAuthoringRules`: ungranted, it must draw the gate's finding (so the
 * rule reads that spelling and the pin is not vacuous); lowered through
 * `extractLoweredBody`, with the grant the build inferred, it must draw none.
 * A hook body calling `email.send` is the one exception by design (a hook body
 * is never granted it, and the hook's parse refuses the inferred grant at
 * build; the ENUMERATION above holds that the build infers it).
 */
describe('PARITY: a lowered body draws no capability finding from the publish rule', () => {
  // The body record the build writes beside the string ref: `lowerCallables`
  // stores `{ language: 'js', source, capabilities }`.
  const findings = (face: Face, extracted: Pick<ExtractedBody, 'source' | 'capabilities'>): string[] => {
    const body = { language: 'js', source: extracted.source, capabilities: extracted.capabilities };
    const stack =
      face === 'hook'
        ? { hooks: [{ name: 'h', object: 'x', events: ['beforeUpdate'], handler: 'h_fn', body }] }
        : { actions: [{ name: 'a', label: 'A', objectName: 'x', type: 'script', target: 'x_a', body }] };
    const run = { normalized: stack, parsed: stack, loweredHookRefs: new Set(['h_fn']) };
    return runAuthoringRules('build', run)
      .filter((f) => [HOOK_BODY_CAPABILITY_UNDECLARED, ACTION_BODY_CAPABILITY_UNDECLARED, ACTION_BODY_WRITE_CAPABILITY_UNDECLARED].includes(f.rule))
      .map((f) => `${f.rule}: ${f.message}`);
  };

  for (const gate of SANDBOX_CAPABILITY_GATES) {
    for (const face of gate.kinds) {
      if (face === 'hook' && gate.token === 'email.send') continue;
      for (const { shape, spell } of RECEIVERS) {
        it(`${gate.token} via ctx.${gate.member} through ${shape} (${face} face)`, () => {
          const { decl, receiver } = spell(gate.member);
          for (const call of gatedCalls(gate, receiver)) {
            const body = extractLoweredBody(handler(`async (ctx) => { ${decl} ${call} }`), `${face} 'h'`, face);
            const ungranted = findings(face, { ...body, capabilities: [] });
            expect(ungranted.some((f) => f.includes(`'${gate.token}'`)), `the rule reads ${call}`).toBe(true);
            expect(findings(face, body), call).toEqual([]);
          }
        });
      }
    }
  }
});

/**
 * The rebound siblings (#22837): a hook handler that names its context
 * parameter something else, or destructures it, reaches the same gates through
 * its own names, and the build rebinds them (`var hookCtx = ctx;`,
 * `var { log } = ctx;`). Every spelling of every call of the census through
 * each rebound shape infers its token. Where the publish rule reads the
 * rebound receiver (a destructure off `ctx`, which the prologue spells, and
 * [#38733] a renamed root, which the prologue `var hookCtx = ctx;` binds once
 * to `ctx`), the ungranted body draws the gate's finding and the lowered one
 * draws none. The hook face alone: the action face runs `(input, ctx)` and is
 * not rebound.
 */
const REBOUND: Array<{ shape: string; spell: (member: string) => { param: string; receiver: string }; ruleReads: boolean }> = [
  { shape: 'a renamed context parameter', spell: (m) => ({ param: 'hookCtx', receiver: `hookCtx.${m}` }), ruleReads: true },
  { shape: 'a renamed context parameter, ?.', spell: (m) => ({ param: 'hookCtx', receiver: `hookCtx?.${m}` }), ruleReads: true },
  { shape: 'a renamed context parameter, whitespace', spell: (m) => ({ param: 'hookCtx', receiver: `hookCtx . ${m}` }), ruleReads: true },
  { shape: 'a destructured parameter', spell: (m) => ({ param: `{ ${m} }`, receiver: m }), ruleReads: true },
  { shape: 'a renamed destructured parameter', spell: (m) => ({ param: `{ ${m}: p_${m} }`, receiver: `p_${m}` }), ruleReads: true },
];

describe('REBOUND: every gate is inferred through the handler’s own names, and the rule draws nothing on the lowered body', () => {
  const lower = (param: string, body: string, face: Face): ExtractedBody =>
    extractLoweredBody(handler(`async (${param}) => { ${body} }`), `${face} 'h'`, face);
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

  for (const gate of SANDBOX_CAPABILITY_GATES) {
    for (const face of gate.kinds.filter((k): k is 'hook' => k === 'hook')) {
      for (const { shape, spell, ruleReads } of REBOUND) {
        it(`${gate.token} via ctx.${gate.member} through ${shape} (${face} face)`, () => {
          const { param, receiver } = spell(gate.member);
          // The body's own `ctx.input` is the context only where the parameter is named for it.
          for (const call of gatedCalls(gate, receiver).map((c) => (param === 'hookCtx' ? c.replace(/^ctx\.input\./, 'hookCtx.input.') : c.replace(/^ctx\.input\.\w+ = /, 'void ')))) {
            const body = lower(param, call, face);
            expect(body.capabilities, call).toContain(gate.token);
            if (face === 'hook' && gate.token === 'email.send') continue;
            if (ruleReads) {
              expect(judged(face, { ...body, capabilities: [] }).some((f) => f.includes(`'${gate.token}'`)), `the rule reads ${call}`).toBe(true);
            }
            expect(judged(face, body), call).toEqual([]);
          }
        });
      }
    }
  }
});

/**
 * The one over-inference that is not harmless stays a refusal in every
 * spelling: a hook handler that calls `ctx.email.send` lowers to a body granted
 * `email.send`, and the hook parse every build runs after lowering refuses
 * that grant (#32004), however the call is spelled.
 */
describe('a hook handler that sends mail is refused at build in every spelling the rule reads', () => {
  const spellings = [
    'await ctx.email.send({});',
    'await ctx?.email.send({});',
    'await ctx.email?.send({});',
    'await ctx.email.send?.({});',
    'await ctx . email . send ({});',
    'const { email } = ctx; await email?.send({});',
    'const e = ctx.email; await e?.send?.({});',
  ];
  for (const call of spellings) {
    it(call, () => {
      const out = lowerCallables({
        hooks: [{ name: 'h', object: 'x', events: ['afterInsert'], handler: handler(`async (ctx) => { ${call} }`) }],
      });
      const lowered = (out.lowered.hooks as Array<{ body: { capabilities: string[] } }>)[0];
      expect(lowered.body.capabilities).toContain('email.send');
      const r = HookSchema.safeParse(lowered);
      expect(r.success).toBe(false);
      expect(r.success ? '' : r.error.issues[0].message).toContain('A hook body cannot be granted `email.send`');
    });
  }
  it('rebound: a renamed context parameter', () => {
    const out = lowerCallables({
      hooks: [{ name: 'h', object: 'x', events: ['afterInsert'], handler: handler('async (hookCtx) => { await hookCtx?.email?.send({}); }') }],
    });
    expect(HookSchema.safeParse((out.lowered.hooks as unknown[])[0]).success).toBe(false);
  });
});
