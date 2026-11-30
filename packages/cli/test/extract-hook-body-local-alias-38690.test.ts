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
 * now), the controls that infer nothing, and an enumeration of every gate
 * whose member is a `ctx.MEMBER` receiver.
 */

import { describe, expect, it } from 'vitest';
import { extractLoweredBody, type ExtractedBody } from '../src/utils/extract-hook-body.js';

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
    { token: 'activity.append', shape: 'a destructure off ctx', body: "const { activity } = ctx; await activity.append({ kind: 'note' });", faces: ['hook', 'action'] },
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
 * Every capability gate the sandbox installs whose member is a `ctx.MEMBER`
 * receiver, with one gated call spelled through that receiver.
 *
 * This mirrors `SANDBOX_CAPABILITY_GATES` in `@objectstack/lint`'s
 * `validate-action-body-capabilities.ts`, which no entry of that package
 * exports, so this file cannot import it. It is pinned to this package's own
 * token list instead: `EVERY_TOKEN` must name each token of the published
 * `ExtractedBody['capabilities']` union (a missing or extra key is a type
 * error) and every token must have a gate row here.
 */
const CTX_MEMBER_GATES: ReadonlyArray<{ token: Token; member: string; call: (receiver: string) => string; kinds: readonly Face[] }> = [
  { token: 'api.read', member: 'api', call: (r) => `await ${r}.object('x').find({});`, kinds: ['action', 'hook'] },
  { token: 'api.write', member: 'api', call: (r) => `await ${r}.object('x').update('1', {});`, kinds: ['action', 'hook'] },
  { token: 'api.transaction', member: 'api', call: (r) => `await ${r}.transaction(async () => {});`, kinds: ['action', 'hook'] },
  { token: 'log', member: 'log', call: (r) => `${r}.debug('x');`, kinds: ['action', 'hook'] },
  { token: 'crypto.uuid', member: 'crypto', call: (r) => `ctx.input.id = ${r}.randomUUID();`, kinds: ['action', 'hook'] },
  { token: 'email.send', member: 'email', call: (r) => `await ${r}.send({});`, kinds: ['action', 'hook'] },
  { token: 'activity.append', member: 'activity', call: (r) => `await ${r}.append({});`, kinds: ['action', 'hook'] },
  { token: 'api.read', member: 'title', call: (r) => `ctx.input.label = await ${r}('account_id');`, kinds: ['hook'] },
];

const EVERY_TOKEN = {
  'api.read': true,
  'api.write': true,
  'api.transaction': true,
  'crypto.uuid': true,
  log: true,
  'email.send': true,
  'activity.append': true,
} as const satisfies Record<Token, true>;

describe('ENUMERATION: every ctx.MEMBER gate is inferred through each receiver shape', () => {
  it('the gate table covers every token of the published capability union', () => {
    expect([...new Set(CTX_MEMBER_GATES.map((g) => g.token))].sort()).toEqual(Object.keys(EVERY_TOKEN).sort());
  });

  const receivers: Array<{ shape: string; spell: (member: string) => { decl: string; receiver: string } }> = [
    { shape: 'ctx.MEMBER', spell: (m) => ({ decl: '', receiver: `ctx.${m}` }) },
    { shape: 'a local bound once to ctx.MEMBER', spell: (m) => ({ decl: `const alias_${m} = ctx.${m};`, receiver: `alias_${m}` }) },
    { shape: 'a destructure off ctx', spell: (m) => ({ decl: `const { ${m} } = ctx;`, receiver: m }) },
    { shape: 'a renamed destructure off ctx', spell: (m) => ({ decl: `const { ${m}: local_${m} } = ctx;`, receiver: `local_${m}` }) },
  ];
  for (const gate of CTX_MEMBER_GATES) {
    for (const face of gate.kinds) {
      for (const { shape, spell } of receivers) {
        it(`${gate.token} via ctx.${gate.member} through ${shape} (${face} face)`, () => {
          const { decl, receiver } = spell(gate.member);
          expect(infer(`${decl} ${gate.call(receiver)}`, face)).toContain(gate.token);
        });
      }
    }
  }
});
