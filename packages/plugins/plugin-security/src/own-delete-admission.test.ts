// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0148 D2] Whom `allowDeleteOwn` admits, asked of the judgment itself.
 * The same rule over the HTTP stack is dogfood `own-record-delete`.
 */

import { describe, it, expect, expectTypeOf, vi } from 'vitest';
import type { OperationContext } from '@objectstack/objectql';
import type { PermissionSet } from '@objectstack/spec/security';
import { PermissionEvaluator } from './permission-evaluator.js';
import { deletesByConditionOf, ownDeleteAdmissionFor, ownDeleteQuestionOf, type OwnDeleteAdmission, type OwnDeleteQuestionInput } from './own-delete-admission.js';

const evaluator = new PermissionEvaluator();
const set = (objects: Record<string, Record<string, boolean>>) => [{ name: 'qa', label: 'qa', objects } as unknown as PermissionSet];
const KEY = set({ doc: { allowRead: true, allowDeleteOwn: true } });
const GRANT = set({ doc: { allowRead: true, allowDelete: true } });
const READ = set({ doc: { allowRead: true } });
const schemas: Record<string, unknown> = {
  sys_recycle_bin: { name: 'sys_recycle_bin', fields: {} },
  doc: { name: 'doc', sharingModel: 'private', fields: { id: {}, owner_id: {} } },
  sys_doc: { name: 'sys_doc', sharingModel: 'private', fields: { id: {}, owner_id: {} } },
  line: { name: 'line', sharingModel: 'controlled_by_parent', fields: { id: {}, owner_id: {} } },
  bare: { name: 'bare', sharingModel: 'private', fields: { id: {} } },
};
const ask = (over: Partial<OwnDeleteQuestionInput> = {}) => ownDeleteQuestionOf(evaluator, {
  operation: 'delete', object: 'doc', id: 'd1', multi: false, cascadeIssued: false, isPrivate: false,
  schemaOf: (name) => schemas[name], deletesByCondition: () => true, caller: { userId: 'u1', permissionSets: KEY }, ...over,
});
const denied = () => new Error('denied');
const answer = async (question: ReturnType<typeof ask>, owner: unknown) => ownDeleteAdmissionFor(question!, async () => owner, denied);

describe('which deletes the key has a say in', () => {
  it('a by-id delete of an owned object whose records the bin keeps', () => {
    expect(ask()).toMatchObject({ object: 'doc', id: 'd1', onlyBasis: true, caller: { key: true, grant: false } });
  });

  it.each<[string, Partial<OwnDeleteQuestionInput>]>([
    ['another operation', { operation: 'purge' }],
    ['a delete asked for as many', { multi: true }],
    ['no single id', { id: null }],
    ['an id that is a filter', { id: { $in: ['d1'] } }],
    ['a child of the cascade', { cascadeIssued: true }],
    ['a caller with no identity', { caller: { userId: undefined, permissionSets: KEY } }],
    ['a caller without the key', { caller: { userId: 'u1', permissionSets: READ } }],
    ['the key without read', { caller: { userId: 'u1', permissionSets: set({ doc: { allowDeleteOwn: true } }) } }],
    ['the key on every object', { caller: { userId: 'u1', permissionSets: set({ '*': { allowRead: true, allowDeleteOwn: true } }) } }],
    ['a detail', { object: 'line', caller: { userId: 'u1', permissionSets: set({ line: { allowRead: true, allowDeleteOwn: true } }) } }],
    ['no owner column', { object: 'bare', caller: { userId: 'u1', permissionSets: set({ bare: { allowRead: true, allowDeleteOwn: true } }) } }],
    ['a platform object', { object: 'sys_doc', caller: { userId: 'u1', permissionSets: set({ sys_doc: { allowRead: true, allowDeleteOwn: true } }) } }],
    ['a composition without the bin', { schemaOf: (name) => (name === 'sys_recycle_bin' ? undefined : schemas[name]) }],
    ['a store that deletes by id alone', { deletesByCondition: deletesByConditionOf({ getDriverForObject: () => ({}) }) }],
    ['an agent for a person with neither', { delegator: { userId: 'u1', permissionSets: READ } }],
    ['a person with the key, an agent with neither', { caller: { userId: 'u1', permissionSets: READ }, delegator: { userId: 'u1', permissionSets: KEY } }],
  ])('not %s', (_title, over) => {
    expect(ask(over)).toBeNull();
  });

  it('the store is asked through the driver the engine holds, and an engine that names none is left to judge itself', () => {
    const store = deletesByConditionOf({ getDriverForObject: (name: string) => ({ deleteMany: name === 'doc' ? () => 1 : undefined }) });
    expect([store('doc'), store('other'), deletesByConditionOf({})('doc')]).toEqual([true, false, true]);
    expect(deletesByConditionOf({ getDriverForObject: () => undefined })('doc'), 'an engine that has no driver for it').toBe(false);
  });

  it('the driver is asked for by the storage name, the one the engine\'s delete routes by', () => {
    const asked: string[] = [];
    const store = deletesByConditionOf({
      // `note` is registered under another spelling than the one it is asked by.
      getSchema: (name: string) => ({ name: name === 'note' ? 'crm__doc' : name }),
      getDriverForObject: (name: string) => { asked.push(name); return { deleteMany: name === 'doc' ? () => 1 : undefined }; },
    });
    expect([store('crm__doc'), store('note'), store('crm_doc')]).toEqual([true, true, false]);
    expect(asked).toEqual(['doc', 'doc', 'crm_doc']);
  });

  it('a holder of the delete grant without the key is asked nothing of the schema', () => {
    const schemaOf = vi.fn();
    expect(ask({ caller: { userId: 'u1', permissionSets: GRANT }, schemaOf })).toBeNull();
    expect(schemaOf).not.toHaveBeenCalled();
  });
});

describe('whose record it is', () => {
  it('the stored owner\'s, and an empty owner is nobody', async () => {
    expect(await answer(ask(), 'u1')).toMatchObject({ outcome: 'admitted', admission: { caller: true, delegator: false, ownerId: 'u1', onlyBasis: true } });
    for (const owner of ['u2', null, undefined, '', { id: 'u1' }, ['u1']]) {
      expect(await answer(ask(), owner), String(owner)).toEqual({ outcome: 'notOwner' });
    }
  });

  it('beside the delete grant, another owner\'s record is an ordinary delete', async () => {
    const both = ask({ caller: { userId: 'u1', permissionSets: [...KEY, ...GRANT] } });
    expect(await answer(both, 'u2')).toEqual({ outcome: 'admitted', admission: null });
    expect(await answer(both, 'u1')).toMatchObject({ admission: { caller: true, onlyBasis: false } });
  });

  it('on behalf of a person, each side by its own right', async () => {
    const agentGrant = ask({ caller: { userId: 'u1', permissionSets: GRANT }, delegator: { userId: 'u1', permissionSets: KEY } });
    expect(await answer(agentGrant, 'u1')).toMatchObject({ admission: { caller: false, delegator: true, onlyBasis: true } });
    expect(await answer(agentGrant, 'u2')).toEqual({ outcome: 'notOwner' });
    const agentKey = ask({ delegator: { userId: 'u1', permissionSets: GRANT } });
    expect(await answer(agentKey, 'u1')).toMatchObject({ admission: { caller: true, delegator: false } });
    // A record the account owns and the person does not.
    const apart = ask({ caller: { userId: 'bot', permissionSets: KEY }, delegator: { userId: 'u1', permissionSets: KEY } });
    expect(await answer(apart, 'bot')).toEqual({ outcome: 'notOwner' });
    expect(await answer(apart, 'u1')).toEqual({ outcome: 'notOwner' });
  });
});

it('is the shape the engine reads', () => {
  expectTypeOf<OwnDeleteAdmission>().toExtend<NonNullable<OperationContext['ownDeleteAdmission']>>();
});
