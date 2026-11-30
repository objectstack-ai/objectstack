// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A body the build lowered is judged like one the author wrote.
 *
 * `validate-action-body-capabilities` used to skip a hook body lowered from an
 * inline `handler` (a string `handler` the build registered, or any string
 * `handler` at a door that hands no lowered refs) and to judge an action body
 * lowered from an inline `target` function for `api.write` alone. The grant on
 * such a body is the build's inference, and that inference did not yet read
 * every shape the rule reads, so a finding there would have named a grant the
 * build forgot. The extractor now infers every gate through every receiver the
 * rule reads (`ctx.MEMBER`, a local bound once to it, a destructure off `ctx`,
 * a handle bound once to `.object(…)`), pinned in `@objectstack/cli` against
 * this rule's own `SANDBOX_CAPABILITY_GATES`. So a lowered body that calls a
 * gate without its token is one the sandbox refuses at the call, and the rule
 * says so where it used to stay quiet.
 *
 * Each removed skip has its red-before cases (a lowered body calling a gate
 * ungranted, spelled directly and through an alias), and the controls: the
 * same lowered body granted is not refused.
 */

import { describe, expect, it } from 'vitest';

import {
  ACTION_BODY_CAPABILITY_UNDECLARED,
  ACTION_BODY_WRITE_CAPABILITY_UNDECLARED,
  HOOK_BODY_CAPABILITY_UNDECLARED,
  validateActionBodyCapabilities,
} from './validate-action-body-capabilities.js';
import { runAuthoringRules } from './authoring-rules.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';

const TICKET = {
  name: 'cb_ticket',
  label: 'Ticket',
  sharingModel: 'private',
  fields: { name: { type: 'text', label: 'Name' }, done: { type: 'boolean', label: 'Done' } },
};

/** A hook as `os build` leaves it: the string ref it registered, and the body it minted beside it. */
const loweredHook = (source: string, capabilities: string[]) => ({
  name: 'cb_stamp',
  object: 'cb_ticket',
  events: ['beforeUpdate'],
  handler: 'cb_stamp_fn',
  body: { language: 'js', source, capabilities },
});

/** An action as `os build` leaves it: the string `target` it registered, and the body it minted beside it. */
const loweredAction = (source: string, capabilities: string[]) => ({
  name: 'cb_close',
  label: 'Close',
  objectName: 'cb_ticket',
  type: 'script',
  locations: ['record_page'],
  target: 'cb_ticket_cb_close',
  body: { language: 'js', source, capabilities },
});

const REFS = new Set(['cb_stamp_fn']);
const ofRule = <T extends { rule: string }>(fs: readonly T[], rule: string): T[] => fs.filter((f) => f.rule === rule);

/** One gated call per token, spelled directly and through an alias. */
const CALLS: ReadonlyArray<{ token: string; shape: 'direct' | 'alias'; source: string; faces: ReadonlyArray<'hook' | 'action'> }> = [
  { token: 'log', shape: 'direct', source: "ctx.log.info('x');", faces: ['hook', 'action'] },
  { token: 'log', shape: 'alias', source: "const l = ctx.log; l.info('x');", faces: ['hook', 'action'] },
  { token: 'crypto.uuid', shape: 'direct', source: 'var id = ctx.crypto.randomUUID();', faces: ['hook', 'action'] },
  { token: 'crypto.uuid', shape: 'alias', source: 'const { crypto } = ctx; var id = crypto.randomUUID();', faces: ['hook', 'action'] },
  { token: 'activity.append', shape: 'direct', source: "await ctx.activity.append({ text: 'x' });", faces: ['hook', 'action'] },
  { token: 'activity.append', shape: 'alias', source: "const { activity: a } = ctx; await a.append({ text: 'x' });", faces: ['hook', 'action'] },
  { token: 'api.transaction', shape: 'direct', source: 'await ctx.api.transaction(async () => {});', faces: ['hook', 'action'] },
  { token: 'api.transaction', shape: 'alias', source: 'const api = ctx.api; await api.transaction(async () => {});', faces: ['hook', 'action'] },
  { token: 'api.read', shape: 'direct', source: "var n = await ctx.api.object('cb_ticket').count({});", faces: ['hook', 'action'] },
  { token: 'api.read', shape: 'alias', source: "const repo = ctx.api.object('cb_ticket');\nreturn repo.findOne({});", faces: ['hook', 'action'] },
  { token: 'api.read', shape: 'direct', source: "ctx.input.label = await ctx.title('account_id');", faces: ['hook'] },
  { token: 'api.read', shape: 'alias', source: "const t = ctx.title; ctx.input.label = await t('account_id');", faces: ['hook'] },
];

describe('a hook body lowered from a handler is judged (the isLoweredHandlerBody skip is gone)', () => {
  for (const { token, shape, source, faces } of CALLS) {
    if (!faces.includes('hook')) continue;
    it(`${token}, ${shape}: refused ungranted under os validate / build / lint, and passes granted`, () => {
      const refused = validateActionBodyCapabilities({ hooks: [loweredHook(source, [])] });
      expect(refused.map((f) => [f.rule, f.severity, f.path])).toEqual([
        [HOOK_BODY_CAPABILITY_UNDECLARED, 'error', 'hooks[0].body.capabilities'],
      ]);
      expect(refused[0].message).toContain(`'${token}'`);
      const stack = { objects: [TICKET], hooks: [loweredHook(source, [])] };
      for (const command of ['validate', 'build', 'lint'] as const) {
        const run = { normalized: stack, parsed: stack, loweredHookRefs: REFS };
        expect(ofRule(runAuthoringRules(command, run), HOOK_BODY_CAPABILITY_UNDECLARED).map((f) => f.path), command).toEqual([
          'hooks[0].body.capabilities',
        ]);
      }
      // CONTROL: the same lowered body, granted.
      expect(validateActionBodyCapabilities({ hooks: [loweredHook(source, [token])] })).toEqual([]);
    });
  }

  it('the hook save door judges a build artifact’s lowered body, and admits it granted', () => {
    const source = "const l = ctx.log; l.info('x');";
    const refused = runRuntimeAuthoringRules({ type: 'hook', item: loweredHook(source, []), context: { objects: [TICKET] } });
    expect(ofRule(refused.errors, HOOK_BODY_CAPABILITY_UNDECLARED).map((e) => e.path)).toEqual(['hooks[0].body.capabilities']);
    const granted = runRuntimeAuthoringRules({ type: 'hook', item: loweredHook(source, ['log']), context: { objects: [TICKET] } });
    expect(ofRule(granted.errors, HOOK_BODY_CAPABILITY_UNDECLARED)).toEqual([]);
  });

  it('a lowered hook body’s ctx.email.send is refused like an authored one’s: no grant fixes it', () => {
    const fs = validateActionBodyCapabilities({ hooks: [loweredHook("await ctx.email.send({ to: ['a@b.c'] });", [])] });
    expect(fs.map((f) => f.rule)).toEqual([HOOK_BODY_CAPABILITY_UNDECLARED]);
    expect(fs[0].message).toContain("never granted 'email.send'");
  });
});

describe('an action body lowered from a target is judged for every token (the non-write isLoweredTargetBody skip is gone)', () => {
  for (const { token, shape, source, faces } of CALLS) {
    if (!faces.includes('action')) continue;
    it(`${token}, ${shape}: refused ungranted, top level and inline, and passes granted`, () => {
      const top = validateActionBodyCapabilities({ actions: [loweredAction(source, [])] });
      expect(top.map((f) => [f.rule, f.severity, f.path])).toEqual([
        [ACTION_BODY_CAPABILITY_UNDECLARED, 'error', 'actions[0].body.capabilities'],
      ]);
      expect(top[0].message).toContain(`'${token}'`);
      const inline = validateActionBodyCapabilities({ objects: [{ ...TICKET, actions: [loweredAction(source, [])] }] });
      expect(inline.map((f) => f.path)).toEqual(['objects[0].actions[0].body.capabilities']);
      // CONTROL: the same lowered body, granted.
      expect(validateActionBodyCapabilities({ actions: [loweredAction(source, [token])] })).toEqual([]);
    });
  }

  it('os validate / build / lint and the action and object doors refuse it the same way', () => {
    const source = 'await ctx.api.transaction(async () => { await ctx.api.object(\'cb_ticket\').insert({ name: \'x\' }); });';
    const lowered = loweredAction(source, ['api.write']);
    const top = { objects: [TICKET], actions: [lowered] };
    const inline = { objects: [{ ...TICKET, actions: [lowered] }] };
    for (const [stack, path] of [
      [top, 'actions[0].body.capabilities'],
      [inline, 'objects[0].actions[0].body.capabilities'],
    ] as const) {
      for (const command of ['validate', 'build', 'lint'] as const) {
        const fs = runAuthoringRules(command, { normalized: stack, parsed: stack, loweredHookRefs: new Set<string>() });
        expect(ofRule(fs, ACTION_BODY_CAPABILITY_UNDECLARED).map((f) => f.path), command).toEqual([path]);
      }
    }
    const door = runRuntimeAuthoringRules({ type: 'action', item: lowered, context: { objects: [TICKET] } });
    expect(ofRule(door.errors, ACTION_BODY_CAPABILITY_UNDECLARED).map((e) => e.path)).toEqual(['actions[0].body.capabilities']);
    const objectDoor = runRuntimeAuthoringRules({ type: 'object', item: { ...TICKET, actions: [lowered] }, context: { objects: [] } });
    expect(ofRule(objectDoor.errors, ACTION_BODY_CAPABILITY_UNDECLARED)).toHaveLength(1);
    // CONTROL: granted both tokens, every door admits it.
    const granted = loweredAction(source, ['api.write', 'api.transaction']);
    expect(validateActionBodyCapabilities({ actions: [granted] })).toEqual([]);
    const grantedDoor = runRuntimeAuthoringRules({ type: 'action', item: granted, context: { objects: [TICKET] } });
    expect(ofRule(grantedDoor.errors, ACTION_BODY_CAPABILITY_UNDECLARED)).toEqual([]);
  });

  it('a lowered body’s write keeps its own id and words, beside the other tokens', () => {
    const source = "await ctx.api.object('cb_ticket').insert({ name: 'x' }); ctx.log.warn('w');";
    const fs = validateActionBodyCapabilities({ actions: [loweredAction(source, [])] });
    expect(fs.map((f) => f.rule)).toEqual([ACTION_BODY_WRITE_CAPABILITY_UNDECLARED, ACTION_BODY_CAPABILITY_UNDECLARED]);
    expect(fs[1].message).toContain("'log'");
  });
});
