// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41954] An OBJECT write is judged against the written package's live hooks
 * for a `condition` that reads THROUGH a reference field.
 *
 * The hook write already refuses such a condition. The order it cannot see is
 * the reverse one: the hook goes live while `x` is text, then the object makes
 * `x` a lookup. The hook is untouched, so nothing re-judged it, and every
 * later write that set `x` was aborted. The host now carries the package's live
 * hooks on an object write (`RuntimeStackContext.hooks`), and the gate's
 * differential charges the object write only with the findings it ADDS.
 *
 * Door pins (publish-drafts and the live save) live in
 * `@objectstack/metadata-protocol`'s `protocol-publish-drafts-closure.test.ts`.
 */

import { describe, expect, it } from 'vitest';

import { EXPRESSION_INVALID } from './authoring-rules.js';
import { validateReferenceIntegrity } from './reference-integrity-suite.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';

type AnyRec = Record<string, unknown>;

const TEXT = { type: 'text', label: 'X' };
const LOOKUP = { type: 'lookup', label: 'X', reference: 'crm_account' };
const USER = { type: 'user', label: 'X' };

const account: AnyRec = { name: 'crm_account', label: 'Account', fields: { name: { type: 'text', label: 'Name' } } };
const deal = (x: AnyRec, extra: AnyRec = {}): AnyRec => ({
  name: 'crm_deal',
  label: 'Deal',
  fields: { title: { type: 'text', label: 'Title' }, x },
  ...extra,
});
const THROUGH_X = "record.x != null && record.x.name == 'Acme'";
const gateHook = (extra: AnyRec = {}): AnyRec => ({
  name: 'deal_gate', object: 'crm_deal', events: ['beforeInsert', 'beforeUpdate'], condition: THROUGH_X, ...extra,
});

const objectWrite = (item: AnyRec, stored: AnyRec, hooks?: AnyRec[]) =>
  runRuntimeAuthoringRules({
    type: 'object',
    item,
    context: { objects: [account, stored], ...(hooks ? { hooks } : {}) },
  });

const onHooks = (r: ReturnType<typeof objectWrite>) =>
  [...r.errors, ...r.advisories].filter((f) => f.path.startsWith('hooks') || f.where.startsWith('hook '));

describe('[#41954] an object write re-judges the package\'s live hook conditions', () => {
  it('REFUSES making a field a lookup while a live hook reads through it, in the words of the hook write', () => {
    const result = objectWrite(deal(LOOKUP), deal(TEXT), [gateHook()]);

    const found = onHooks(result);
    expect(found).toHaveLength(1);
    expect(result.errors).toContain(found[0]);
    expect(found[0]).toMatchObject({
      severity: 'error',
      rule: EXPRESSION_INVALID,
      where: "hook 'deal_gate' (crm_deal) condition",
      // Keyed by the hook's NAME: the index is the gate's private snapshot slot.
      path: 'hooks.deal_gate.condition',
    });

    // The finding the hook's own write is refused with against the same object.
    const hookWrite = runRuntimeAuthoringRules({
      type: 'hook', item: gateHook(), context: { objects: [account, deal(LOOKUP)] },
    });
    const own = hookWrite.errors.filter((f) => f.message.includes('never reads the related record'));
    expect(own).toHaveLength(1);
    expect({ rule: found[0].rule, where: found[0].where, message: found[0].message })
      .toEqual({ rule: own[0].rule, where: own[0].where, message: own[0].message });
  });

  it('CONTROL: a retype that leaves the condition valid adds nothing', () => {
    // The id itself is compared, not a column of the related record.
    expect(onHooks(objectWrite(deal(LOOKUP), deal(TEXT), [gateHook({ condition: "record.x == 'acc_1'" })]))).toEqual([]);
    // The same read-through, over a type that is not a reference.
    expect(onHooks(objectWrite(deal({ type: 'json', label: 'X' }), deal(TEXT), [gateHook()]))).toEqual([]);
    // Another field becomes the reference.
    const other = deal(TEXT);
    (other.fields as AnyRec).y = { ...LOOKUP, label: 'Y' };
    expect(onHooks(objectWrite(other, deal(TEXT), [gateHook()]))).toEqual([]);
  });

  it('a hook already broken is not charged to an unrelated save of the object', () => {
    expect(onHooks(objectWrite(deal(LOOKUP, { label: 'Deal (renamed)' }), deal(LOOKUP), [gateHook()]))).toEqual([]);
  });

  it('a hook already broken is not charged when the field moves between reference types', () => {
    // The sentence names the field's type, so only the stable reading cancels it.
    expect(onHooks(objectWrite(deal(USER), deal(LOOKUP), [gateHook()]))).toEqual([]);
    // …and a second field read through is still this write's own.
    const hook = gateHook({ condition: "record.x.name == 'a' && record.title.name == 'b'" });
    const item = deal(USER);
    (item.fields as AnyRec).title = { ...LOOKUP, label: 'Title' };
    const added = onHooks(objectWrite(item, deal(LOOKUP), [hook]));
    expect(added).toHaveLength(1);
    expect(added[0].message).toContain('through `record.title`, a `lookup` field');
  });

  it('names the target in a hook on many objects, and judges only that target', () => {
    const found = onHooks(objectWrite(deal(LOOKUP), deal(TEXT), [gateHook({ object: ['crm_account', 'crm_deal'] })]));
    expect(found.map((f) => f.where)).toEqual(["hook 'deal_gate' (crm_deal) condition"]);
  });

  it('reads `previous`, a CEL envelope, and the position of the hook that broke', () => {
    const fine = gateHook({ name: 'fine', condition: "record.title == 'a'" });
    const hooks = [fine, gateHook({ condition: { dialect: 'cel', source: "previous.x.name == 'a'" } })];
    expect(onHooks(objectWrite(deal(LOOKUP), deal(TEXT), hooks)).map((f) => f.path)).toEqual(['hooks.deal_gate.condition']);
  });

  it('judges no hook run by read events alone, no wildcard hook, and no hook without a condition', () => {
    const hooks = [
      gateHook({ name: 'on_read', events: ['beforeFind'] }),
      gateHook({ name: 'on_all', object: '*' }),
      gateHook({ name: 'bare', condition: undefined }),
      gateHook({ name: 'js', condition: { dialect: 'js', source: THROUGH_X } }),
    ];
    expect(onHooks(objectWrite(deal(LOOKUP), deal(TEXT), hooks))).toEqual([]);
  });

  it('subjectObjects: a publish batch\'s own draft of the object does not cancel the finding', () => {
    const draft = deal(LOOKUP);
    const context = { objects: [account, draft], hooks: [gateHook()] };
    expect(onHooks(runRuntimeAuthoringRules({ type: 'object', item: draft, context }))).toEqual([]);
    expect(onHooks(runRuntimeAuthoringRules({
      type: 'object', item: draft, context, subjectObjects: [account, deal(TEXT)],
    })).map((f) => f.path)).toEqual(['hooks.deal_gate.condition']);
  });

  it('a hook write ignores a passed `hooks` context and is judged as before', () => {
    const run = (hooks?: AnyRec[]) => runRuntimeAuthoringRules({
      type: 'hook', item: gateHook(), context: { objects: [account, deal(LOOKUP)], ...(hooks ? { hooks } : {}) },
    });
    expect(run([gateHook(), gateHook({ name: 'other' })])).toEqual(run());
  });

  it('the suite member answers on the subject pass only, so no other run reports the hook twice', () => {
    const stack = { objects: [account, deal(LOOKUP)], hooks: [gateHook()] };
    const traversals = (options?: Parameters<typeof validateReferenceIntegrity>[1]) =>
      validateReferenceIntegrity(stack, options).filter((f) => f.rule === EXPRESSION_INVALID);

    expect(traversals()).toEqual([]);
    expect(traversals({ runtimeWriteType: 'hook' })).toEqual([]);
    expect(traversals({ runtimeWriteType: 'object' })).toEqual([]);
    expect(traversals({ runtimeWriteType: 'object', subjectPass: true })).toHaveLength(1);
  });
});
