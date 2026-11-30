// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A gated call reached through a local bound once to the context itself.
 *
 * The rule read a gated call through receivers of `ctx.MEMBER` rooted at `ctx`
 * alone. A body that holds the context under another name (`const c = ctx`,
 * or a hook body `os build` lowered from `async (c) => …`, which opens with
 * `var c = ctx;`) reaches the same sandbox gate, and the sandbox refuses the
 * call just the same when the token is not granted, but the rule was silent.
 * A context root is now `ctx` or a local bound once to it, and every receiver
 * shape is read off each root.
 *
 * Red before: each judged case drew no finding at `6cc2024e`. Controls: a root
 * that is assigned again, a local bound to such a local, a local bound to an
 * expression that is not `ctx` itself, and the spelling inside a string.
 */

import { describe, expect, it } from 'vitest';

import {
  ACTION_BODY_CAPABILITY_UNDECLARED,
  ACTION_BODY_WRITE_CAPABILITY_UNDECLARED,
  HOOK_BODY_CAPABILITY_UNDECLARED,
  bodyApiWriteCalls,
  bodyGatedCalls,
  validateActionBodyCapabilities,
} from './validate-action-body-capabilities.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';

const TICKET = {
  name: 'cb_ticket',
  label: 'Ticket',
  sharingModel: 'private',
  fields: { name: { type: 'text', label: 'Name' } },
};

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

describe('a gated call through a context root other than ctx is judged', () => {
  const judged: Array<{ what: string; source: string; token: string; kinds: Array<'action' | 'hook'> }> = [
    { what: 'a member read off a local bound to ctx', source: "const c = ctx; c.log.info('x');", token: 'log', kinds: ['action', 'hook'] },
    { what: '?. off a local bound to ctx', source: "const c = ctx; c?.log.info('x');", token: 'log', kinds: ['action', 'hook'] },
    { what: 'a member alias off a local bound to ctx', source: "const c = ctx; const l = c.log; l.info('x');", token: 'log', kinds: ['action', 'hook'] },
    { what: 'a destructure off a local bound to ctx', source: "const c = ctx; const { log } = c; log.warn('x');", token: 'log', kinds: ['action', 'hook'] },
    { what: 'a renamed destructure off a local bound to ctx', source: 'const c = ctx; const { crypto: k } = c; k.randomUUID();', token: 'crypto.uuid', kinds: ['action', 'hook'] },
    { what: 'a let bound once to ctx', source: "let c = ctx; c.activity.append({ kind: 'note' });", token: 'activity.append', kinds: ['action', 'hook'] },
    { what: 'a read leaf through a local bound to ctx', source: "const c = ctx; await c.api.object('cb_ticket').find({});", token: 'api.read', kinds: ['action', 'hook'] },
    { what: 'a transaction through a destructure off a local bound to ctx', source: 'const c = ctx; const { api } = c; await api.transaction(async () => {});', token: 'api.transaction', kinds: ['action', 'hook'] },
    { what: 'the related-record title through a local bound to ctx', source: "const c = ctx; await c.title('account_id');", token: 'api.read', kinds: ['hook'] },
    { what: 'a title alias off a local bound to ctx', source: "const c = ctx; const t = c.title; await t('account_id');", token: 'api.read', kinds: ['hook'] },
    // The prologue `os build` writes for `async (c) => { const l = c.log; l.info('x') }`.
    { what: 'a member alias off the hook rebind prologue', source: "var c = ctx; const l = c.log; l.info('x');", token: 'log', kinds: ['hook'] },
    { what: 'a destructure off the hook rebind prologue', source: "var c = ctx; const { log } = c; log.info('x');", token: 'log', kinds: ['hook'] },
    { what: 'a member read off the hook rebind prologue', source: "var c = ctx; c.log.info('x');", token: 'log', kinds: ['hook'] },
    // A body written without semicolons: a line break before a token that cannot continue the initializer.
    { what: 'a member read off a local bound to ctx, no semicolons', source: "const c = ctx\nc.log.info('x')", token: 'log', kinds: ['action', 'hook'] },
    { what: 'a member alias off a local bound to ctx, no semicolons', source: "const c = ctx\n  const l = c.log\n  l.info('x')", token: 'log', kinds: ['action', 'hook'] },
  ];
  for (const { what, source, token, kinds } of judged) {
    for (const kind of kinds) {
      it(`${what} (${kind} body): '${token}' ungranted is a finding, granted is none`, () => {
        expect(tokens(source, kind), source).toContain(token);
        const ungranted = kind === 'hook' ? { hooks: [hook(source, [])] } : { actions: [action(source, [])] };
        const rule = kind === 'hook' ? HOOK_BODY_CAPABILITY_UNDECLARED : ACTION_BODY_CAPABILITY_UNDECLARED;
        expect(validateActionBodyCapabilities(ungranted).filter((f) => f.rule === rule && f.message.includes(`'${token}'`))).toHaveLength(1);
        const granted = kind === 'hook' ? { hooks: [hook(source, [token])] } : { actions: [action(source, [token])] };
        expect(validateActionBodyCapabilities(granted)).toEqual([]);
      });
    }
  }

  it('a write through a local bound to ctx keeps the write id and words', () => {
    const source = "const c = ctx; await c.api.object('cb_ticket').update('1', { name: 'x' });";
    expect(bodyApiWriteCalls(source)).toEqual(['update']);
    const fs = validateActionBodyCapabilities({ actions: [action(source, [])] });
    expect(fs.map((f) => [f.rule, f.path])).toEqual([[ACTION_BODY_WRITE_CAPABILITY_UNDECLARED, 'actions[0].body.capabilities']]);
    expect(validateActionBodyCapabilities({ actions: [action(source, ['api.write'])] })).toEqual([]);
  });

  it('a handle bound off a local bound to ctx is read', () => {
    expect(bodyApiWriteCalls("const c = ctx; const repo = c.api.object('cb_ticket'); await repo.insert({});")).toEqual(['insert']);
  });

  it('a hook body never granted email.send is refused through a context root too', () => {
    const fs = validateActionBodyCapabilities({ hooks: [hook('var c = ctx; const e = c.email; await e.send({});', [])] });
    expect(fs.map((f) => f.rule)).toEqual([HOOK_BODY_CAPABILITY_UNDECLARED]);
  });

  it('the save doors refuse it: hook, action and the object carrying the action', () => {
    const hookDoor = runRuntimeAuthoringRules({ type: 'hook', item: hook("var c = ctx; const l = c.log; l.info('x');", []), context: { objects: [TICKET] } });
    expect(hookDoor.errors.filter((e) => e.rule === HOOK_BODY_CAPABILITY_UNDECLARED).map((e) => e.path)).toEqual(['hooks[0].body.capabilities']);
    const a = action("const c = ctx; const { log } = c; log.info('x');", []);
    const actionDoor = runRuntimeAuthoringRules({ type: 'action', item: a, context: { objects: [TICKET] } });
    expect(actionDoor.errors.filter((e) => e.rule === ACTION_BODY_CAPABILITY_UNDECLARED).map((e) => e.path)).toEqual(['actions[0].body.capabilities']);
    const objectDoor = runRuntimeAuthoringRules({ type: 'object', item: { ...TICKET, actions: [a] }, context: { objects: [] } });
    expect(objectDoor.errors.filter((e) => e.rule === ACTION_BODY_CAPABILITY_UNDECLARED)).toHaveLength(1);
  });
});

describe('CONTROL: what is not a context root is not read as one', () => {
  const controls: Array<{ what: string; source: string }> = [
    { what: 'a root assigned again', source: "let c = ctx; c = ctx.input; const l = c.log; l.info('x');" },
    { what: 'the hook rebind prologue assigned again', source: "var c = ctx; c = {}; const l = c.log; l.info('x');" },
    { what: 'a root stepped', source: "let c = ctx; c++; c.log.info('x');" },
    { what: 'a root declared twice', source: "var c = ctx; var c = ctx.input; c.log.info('x');" },
    { what: 'a local bound to a local bound to ctx (one level)', source: "const c = ctx; const d = c; d.log.info('x'); const l = d.log; l.info('x');" },
    { what: 'a local bound to an expression on ctx', source: "const c = ctx || {}; c.log.info('x');" },
    { what: 'a local bound to a member of ctx, read as a root', source: "const c = ctx.input; c.log.info('x');" },
    { what: 'the binding spelled inside a string', source: "const s = 'const c = ctx'; c.log.info('x');" },
    { what: 'a member alias off a non-root', source: "const c = other; const l = c.log; l.info('x');" },
    // No semicolons, and the next line continues the initializer: `c` is `ctx.input`, `ctx || {}`.
    { what: 'a line break before a member step continues the initializer', source: "const c = ctx\n  .input\nc.log.info('x')" },
    { what: 'a line break before an operator continues the initializer', source: "const c = ctx\n  || {}\nc.log.info('x')" },
  ];
  for (const { what, source } of controls) {
    it(what, () => {
      expect(tokens(source, 'action'), source).toEqual([]);
      expect(tokens(source, 'hook'), source).toEqual([]);
      expect(validateActionBodyCapabilities({ actions: [action(source, [])], hooks: [hook(source, [])] })).toEqual([]);
    });
  }
});
