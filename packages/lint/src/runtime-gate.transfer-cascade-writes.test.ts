// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { applyInjectedSystemColumns } from '@objectstack/metadata-core';

import { runtimeAuthoringRulesFor, runRuntimeAuthoringRules } from './runtime-gate.js';
import type { StoredObjectExtension } from './object-graph.js';
import {
  TRANSFER_CASCADE_CHILD_UPDATE_UNEXPOSED,
  TRANSFER_CASCADE_EXTENSION_CHILD_INELIGIBLE,
  TRANSFER_CASCADE_PARENT_WITHOUT_CHANGE_OWNER,
  validateTransferCascades,
} from './validate-transfer-cascades.js';

/**
 * [#37397] The three `transferBehavior: 'cascade'` shapes Change Owner never
 * offers, at the runtime publish gate's `object` and `object_extension` doors.
 * The context objects are SERVED definitions, as the registry hands them: the
 * injected system columns are declared fields, and an extension's fields are
 * folded onto their object. The same shapes through a real `saveMetaItem` are
 * in `@objectstack/objectql`'s `protocol-transfer-cascade-door.test.ts`.
 */

type Rec = Record<string, unknown>;

const CASCADE_TO = (reference: string): Rec => ({ type: 'lookup', label: 'Parent', reference, transferBehavior: 'cascade' });
const authored = (name: string, extra: Rec = {}, fields: Rec = {}): Rec => ({
  name, label: name, sharingModel: 'private', ...extra, fields: { title: { type: 'text', label: 'Title' }, ...fields },
});
/** The registry's served form: injected columns carried as declared fields. */
const served = (name: string, extra: Rec = {}, fields: Rec = {}): Rec => applyInjectedSystemColumns(authored(name, extra, fields));

const NOTE = (extra: Rec = {}) => ['deal_note', extra, { deal: CASCADE_TO('deal') }] as const;
const OFF = { userActions: { transfer: false } };
/** A parent that offers no Change Owner before the write or after it, for two reasons. */
const REASON_SWAPS: Array<[string, Rec, Rec]> = [
  ['transfer off, then ownership none', OFF, { ownership: 'none' }],
  ['ownership none, then transfer off', { ownership: 'none' }, OFF],
];

const gate = (
  type: 'object' | 'object_extension',
  item: Rec,
  objects: Rec[],
  storedObjectExtensions?: StoredObjectExtension[],
) => {
  const result = runRuntimeAuthoringRules({
    type, item, context: { objects }, ...(storedObjectExtensions ? { storedObjectExtensions } : {}),
  });
  expect(result.rulesRun).toContain('validateTransferCascades');
  return result.errors.filter((e) => e.rule.startsWith('transfer-cascade-'));
};
const at = (findings: Array<{ rule: string; path: string }>) => findings.map((f) => [f.rule, f.path]);

describe('the two doors that write a field run the rule', () => {
  it('is dispatched on object and object_extension writes', () => {
    for (const type of ['object', 'object_extension']) {
      expect(runtimeAuthoringRulesFor(type).map((r) => r.name)).toContain('validateTransferCascades');
    }
  });
});

describe('an object write', () => {
  it('refuses a cascade to a parent without Change Owner, with the message the build gives', () => {
    const errors = gate('object', authored(...NOTE()), [served('deal', { ownership: 'none' })]);
    expect(at(errors)).toEqual([
      [TRANSFER_CASCADE_PARENT_WITHOUT_CHANGE_OWNER, 'objects.deal_note.fields.deal.transferBehavior'],
    ]);
    const build = validateTransferCascades({ objects: [authored('deal', { ownership: 'none' }), authored(...NOTE())] });
    expect(errors.map((e) => [e.rule, e.message, e.hint])).toEqual(build.map((f) => [f.rule, f.message, f.hint]));
  });

  it('refuses a cascade on a child that does not serve update', () => {
    const errors = gate('object', authored(...NOTE({ enable: { apiMethods: ['get', 'list'] } })), [served('deal')]);
    expect(at(errors)).toEqual([
      [TRANSFER_CASCADE_CHILD_UPDATE_UNEXPOSED, 'objects.deal_note.fields.deal.transferBehavior'],
    ]);
  });

  it('publishes a cascade that can run, authored or re-saved as served (the control)', () => {
    const context = [served('deal'), served(...NOTE())];
    expect(gate('object', authored(...NOTE()), context)).toEqual([]);
    expect(gate('object', served(...NOTE()), context)).toEqual([]);
  });

  it('refuses a parent write that turns Change Owner off under a stored cascade, naming the stored field', () => {
    const errors = gate('object', authored('deal', OFF), [served('deal'), served(...NOTE())]);
    expect(at(errors)).toEqual([
      [TRANSFER_CASCADE_PARENT_WITHOUT_CHANGE_OWNER, 'objects.deal_note.fields.deal.transferBehavior'],
    ]);
  });

  it('charges a stored conflict to no other write, only to the next save of the object declaring it', () => {
    const context = [served('deal', OFF), served(...NOTE())];
    expect(gate('object', authored('deal', { ...OFF, label: 'Deals' }), context)).toEqual([]);
    expect(gate('object', authored('invoice'), context)).toEqual([]);
    expect(at(gate('object', authored(...NOTE({ label: 'Notes' })), context))).toEqual([
      [TRANSFER_CASCADE_PARENT_WITHOUT_CHANGE_OWNER, 'objects.deal_note.fields.deal.transferBehavior'],
    ]);
  });

  // [#42895 review] The finding's sentence carries the reason, so a changed
  // reason alone must not read as a new conflict.
  it.each(REASON_SWAPS)('charges a stored conflict to no parent save that only changes why: %s', (_, before, after) => {
    expect(gate('object', authored('deal', after), [served('deal', before), served(...NOTE())])).toEqual([]);
  });

  it('judges only a cascade the saved package can see, not one in a package that depends on it', () => {
    const owned = (object: Rec, packageId: string): Rec => ({ ...object, _packageId: packageId });
    const save = (childPackage: string) => runRuntimeAuthoringRules({
      type: 'object',
      item: owned(authored('deal', OFF), 'crm'),
      context: { objects: [owned(served('deal'), 'crm'), owned(served(...NOTE()), childPackage)] },
      packageScope: { packageId: 'crm', dependencies: [] },
    }).errors.filter((e) => e.rule.startsWith('transfer-cascade-'));
    expect(save('ext')).toEqual([]);
    expect(at(save('crm'))).toEqual([
      [TRANSFER_CASCADE_PARENT_WITHOUT_CHANGE_OWNER, 'objects.deal_note.fields.deal.transferBehavior'],
    ]);
  });

  it('refuses an object write that leaves its own extension\'s cascade with a child that cannot take one', () => {
    // The door hands the body with its package's extension fields folded on.
    const errors = gate('object', authored(...NOTE(OFF)), [served('deal'), served(...NOTE())]);
    expect(at(errors)).toEqual([
      [TRANSFER_CASCADE_EXTENSION_CHILD_INELIGIBLE, 'objects.deal_note.fields.deal.transferBehavior'],
    ]);
  });
});

// [#39764] A finding charged to a write on ANOTHER entry speaks to that write's
// author; one on the written entry keeps the build's sentence (pinned above).
describe('the wording of a cascade the write stops on another entry', () => {
  const pinned = { type: 'user', label: 'Owner', reference: 'sys_user', readonly: true };
  const parentHint =
    "Change the field first: set its transferBehavior to 'none' or remove it, then save this change. If both are in "
    + 'one package, you can draft both and publish them together. To keep the cascade, leave Change Owner on for '
    + "'deal'.";
  const wording = (errors: Array<{ message: string; hint: string }>) => errors.map((e) => [e.message, e.hint]);

  it('a parent save says this change turns Change Owner off, and to change the field first or publish both', () => {
    expect(wording(gate('object', authored('deal', OFF), [served('deal'), served(...NOTE())]))).toEqual([[
      "Field 'deal' on 'deal_note' declares transferBehavior: 'cascade' to 'deal', but with this change 'deal' does "
      + 'not offer Change Owner: its userActions.transfer is off; to offer it, turn userActions.transfer on. A cascade '
      + 'runs only inside a Change Owner of the parent, so it would never run.',
      parentHint,
    ]]);
  });

  it('so does an extension that pins the parent\'s owner', () => {
    const errors = gate('object_extension', { extend: 'deal', fields: { owner_id: pinned } }, [served('deal'), served(...NOTE())]);
    expect(errors.map((e) => e.hint)).toEqual([parentHint]);
    expect(errors[0]!.message).toContain("but with this change 'deal' does not offer Change Owner: it declares owner_id readonly");
  });

  it('an extension that pins the owner of the object declaring the cascade is not told the field is an extension\'s', () => {
    const errors = gate('object_extension', { extend: 'deal_note', fields: { owner_id: pinned } }, [served('deal'), served(...NOTE())]);
    expect(at(errors)).toEqual([
      [TRANSFER_CASCADE_EXTENSION_CHILD_INELIGIBLE, 'objects.deal_note.fields.deal.transferBehavior'],
    ]);
    expect(errors[0]!.message).toContain(
      "Field 'deal' on 'deal_note' declares transferBehavior: 'cascade', but with this change 'deal_note' cannot take "
      + 'a Change Owner cascade: it declares owner_id readonly',
    );
    expect(errors[0]!.message).not.toContain('through an object extension');
    expect(errors[0]!.hint).toBe(
      'To keep the cascade, take out of this extension what the reason names. Otherwise change the field first, where '
      + "it is declared (on 'deal_note' or in another extension of it): set its transferBehavior to 'none' or remove "
      + 'it, then save this change.',
    );
  });

  it('an extension\'s own cascade keeps the build\'s sentence (the control)', () => {
    const item = { extend: 'deal_note', fields: { deal: CASCADE_TO('deal') } };
    const errors = gate('object_extension', item, [served('deal', OFF), served('deal_note', { ownership: 'org' })]);
    const build = validateTransferCascades({
      objects: [authored('deal', OFF), authored('deal_note', { ownership: 'org' })], objectExtensions: [item],
    });
    expect(wording(errors)).toEqual(wording(build));
    expect(errors).toHaveLength(2);
  });
});

describe('an object draft published in a batch', () => {
  // The host folds the batch's drafts into the context, the written one
  // included, and states the live objects as `subjectObjects`.
  const publish = (draft: Rec, live: Rec[]) => {
    const drafted = live.map((o) => (o.name === draft.name ? draft : o));
    const result = runRuntimeAuthoringRules({ type: 'object', item: draft, context: { objects: drafted }, subjectObjects: live });
    return result.errors.filter((e) => e.rule.startsWith('transfer-cascade-'));
  };

  it('refuses the parent draft that turns Change Owner off under a stored cascade, once', () => {
    expect(at(publish(authored('deal', OFF), [served('deal'), served(...NOTE())]))).toEqual([
      [TRANSFER_CASCADE_PARENT_WITHOUT_CHANGE_OWNER, 'objects.deal_note.fields.deal.transferBehavior'],
    ]);
  });

  it('words that refusal as the save does', () => {
    const live = [served('deal'), served(...NOTE())];
    const text = (errors: Array<{ message: string; hint: string }>) => errors.map((e) => [e.message, e.hint]);
    expect(text(publish(authored('deal', OFF), live))).toEqual(text(gate('object', authored('deal', OFF), live)));
  });

  it('publishes a parent draft over a conflict already live (the control)', () => {
    expect(publish(authored('deal', { ...OFF, label: 'Deals' }), [served('deal', OFF), served(...NOTE())])).toEqual([]);
  });

  it.each(REASON_SWAPS)('publishes a parent draft that only changes why: %s', (_, before, after) => {
    expect(publish(authored('deal', after), [served('deal', before), served(...NOTE())])).toEqual([]);
  });
});

describe('an object_extension write', () => {
  const extension = (extend: string, fields: Rec): Rec => ({ extend, fields });

  it('refuses a cascade onto an extended object that cannot take one', () => {
    const errors = gate('object_extension', extension('deal_note', { deal: CASCADE_TO('deal') }), [
      served('deal'), served('deal_note', { ownership: 'org' }),
    ]);
    expect(at(errors)).toEqual([
      [TRANSFER_CASCADE_EXTENSION_CHILD_INELIGIBLE, 'objectExtensions[0].fields.deal.transferBehavior'],
    ]);
  });

  it('refuses a cascade to a parent without Change Owner, and one on a child that does not serve update', () => {
    const errors = gate('object_extension', extension('deal_note', { deal: CASCADE_TO('deal') }), [
      served('deal', OFF), served('deal_note', { enable: { apiEnabled: false } }),
    ]);
    expect(at(errors)).toEqual([
      [TRANSFER_CASCADE_PARENT_WITHOUT_CHANGE_OWNER, 'objectExtensions[0].fields.deal.transferBehavior'],
      [TRANSFER_CASCADE_CHILD_UPDATE_UNEXPOSED, 'objectExtensions[0].fields.deal.transferBehavior'],
    ]);
  });

  it('publishes a cascade that can run (the control)', () => {
    expect(gate('object_extension', extension('deal_note', { deal: CASCADE_TO('deal') }), [served('deal'), served('deal_note')]))
      .toEqual([]);
  });

  it('refuses an extension that pins the owner of a stored cascade\'s parent, unless another package\'s owner_id outranks it', () => {
    const pinned = { type: 'user', label: 'Owner', reference: 'sys_user', readonly: true };
    const item = extension('deal', { owner_id: pinned });
    const context = [served('deal'), served(...NOTE())];
    expect(at(gate('object_extension', item, context))).toEqual([
      [TRANSFER_CASCADE_PARENT_WITHOUT_CHANGE_OWNER, 'objects.deal_note.fields.deal.transferBehavior'],
    ]);
    const outranking = [{ extend: 'deal', priority: 300, fields: { owner_id: { ...pinned, readonly: false } } }] as unknown as StoredObjectExtension[];
    expect(gate('object_extension', item, context, outranking)).toEqual([]);
  });

  it('charges a conflict the live extension already caused to no re-save of it (#42541)', () => {
    const pinned = { type: 'user', label: 'Owner', reference: 'sys_user', readonly: true };
    const entry = (label: string) => extension('deal', { owner_id: { ...pinned, label } });
    const errorsWith = (liveObjectExtension?: StoredObjectExtension) => runRuntimeAuthoringRules({
      type: 'object_extension',
      item: entry('Renamed'),
      context: { objects: [served('deal'), served(...NOTE())] },
      ...(liveObjectExtension ? { liveObjectExtension } : {}),
    }).errors.filter((e) => e.rule.startsWith('transfer-cascade-'));
    expect(errorsWith(entry('Owner') as unknown as StoredObjectExtension)).toEqual([]);
    expect(errorsWith()).toHaveLength(1);
  });

  it('charges a stored conflict to no extension that only changes why the parent or the child is ineligible', () => {
    const pinned = { type: 'user', label: 'Owner', reference: 'sys_user', readonly: true };
    expect(gate('object_extension', extension('deal', { owner_id: pinned }), [served('deal', OFF), served(...NOTE())]))
      .toEqual([]);
    expect(gate('object_extension', extension('deal_note', { owner_id: pinned }), [served('deal'), served(...NOTE(OFF))]))
      .toEqual([]);
  });
});

describe('the injected columns move no verdict', () => {
  // Every arm of `transferIneligibilityReason` and of the switch: who injects
  // `owner_id`, whether an owner is provable, whether the author declares it.
  const axes: Record<string, unknown[]> = {
    ownership: [undefined, 'user', 'org', 'none', 'business_unit'],
    managedBy: [undefined, 'platform'],
    systemFields: [undefined, false, { owner: false }],
    sharingModel: [undefined, 'private', 'controlled_by_parent'],
    external: [undefined, { remoteName: 'r' }, { remoteName: 'r', columnMap: { own: 'owner_id' } }, { remoteName: 'r', columnMap: { owner_id: 'own' } }],
    transfer: [undefined, true, false],
    owner: [undefined, { type: 'user', label: 'Owner' }, { type: 'user', label: 'Owner', readonly: true }],
  };
  const shapes = Object.entries(axes).reduce<Rec[]>(
    (acc, [key, values]) => acc.flatMap((shape) => values.map((value) => (value === undefined ? shape : { ...shape, [key]: value }))),
    [{}],
  );

  it('judges a parent and an extended child the same as authored and as served, over every shape', () => {
    const verdicts = new Set<string>();
    const differing: Rec[] = [];
    for (const { transfer, owner, ...rest } of shapes) {
      const extra = { sharingModel: undefined, ...rest, ...(transfer === undefined ? {} : { userActions: { transfer } }) };
      const fields = owner === undefined ? {} : { owner_id: owner };
      const judge = (make: typeof authored) => JSON.stringify([
        validateTransferCascades({ objects: [make('deal', extra, fields), make(...NOTE())] }),
        validateTransferCascades({
          objects: [make('deal'), make('deal_note', extra, fields)],
          objectExtensions: [{ extend: 'deal_note', fields: { deal: CASCADE_TO('deal') } }],
        }),
      ].map((found) => found.map((f) => [f.rule, f.message])));
      const verdict = judge(authored);
      verdicts.add(verdict);
      if (verdict !== judge(served)) differing.push({ transfer, owner, ...rest });
    }
    expect(differing).toEqual([]);
    // The sweep is not vacuous: it reaches a clean verdict and many refusals.
    expect(verdicts.has('[[],[]]')).toBe(true);
    expect(verdicts.size).toBeGreaterThan(8);
  });
});
