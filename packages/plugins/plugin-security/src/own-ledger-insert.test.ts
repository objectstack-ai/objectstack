// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [Ruling record 8013726162] An app's own code may insert into the app's own
 * append-only object: the rule, one block per condition the security review
 * set. The registry is the real `SchemaRegistry`; the contexts are the ones the
 * doors build (`appAuthoredSystemContext`; a flow run's, with its run id).
 *
 * That each door stamps the right owner is driven on a real boot in dogfood
 * (`own-ledger-insert.dogfood.test.ts`).
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { SchemaRegistry } from '@objectstack/objectql';
import {
  APP_AUTOMATION_ELEVATIONS,
  appAuthoredSystemContext,
  shippedByPackage,
  storedInEnvironment,
  withAppAutomationOwner,
  type AppAutomationOwner,
} from '@objectstack/core';

import {
  assertAppAutomationAppendOnlyWriteAllowed,
  resetAppAutomationAppendOnlyInsertWarnings,
  warnAppAutomationAppendOnlyInsert,
} from './flow-system-identity-write-refusal.js';
import { isOwnLedgerInsert } from './own-ledger-insert.js';

const A = 'com.example.a';
const B = 'com.example.b';

const ledger = (name: string, extra: Record<string, unknown> = {}) => ({
  name, label: name, managedBy: 'append-only', fields: { note: { type: 'text', label: 'Note' } }, ...extra,
});
/** The mark a stored definition is hydrated with. */
const STORED = { _provenance: 'org' };

function registry(): SchemaRegistry {
  const reg = new SchemaRegistry({ logLevel: 'silent' } as never);
  for (const [id, namespace] of [[A, 'a'], [B, 'b']] as const) {
    reg.installPackage({ id, name: id, namespace, version: '1.0.0', type: 'app', scope: 'project' } as never, 'code');
  }
  reg.registerObject(ledger('a_entry') as never, A, 'a');
  reg.registerObject(ledger('a_made_here', STORED) as never, A, 'a');
  reg.registerObject(ledger('env_entry', STORED) as never, 'sys_metadata');
  reg.registerObject(ledger('unattributed_entry') as never, 'metadata-service');
  return reg;
}

/** The context of a body of each kind, owned by `owner`. */
const BODIES: Record<string, (owner: AppAutomationOwner | undefined) => object> = {
  ...Object.fromEntries(APP_AUTOMATION_ELEVATIONS.map((kind) =>
    [kind, (owner: AppAutomationOwner | undefined) => appAuthoredSystemContext(kind, { userId: 'u1' }, owner)])),
  flow: (owner) => withAppAutomationOwner({ isSystem: true, userId: 'u1', flowRunId: 'run_1' }, owner),
};

/** Is the insert told it is deprecated? The production reader, over the real registry. */
function told(reg: SchemaRegistry, object: string, context: object): boolean {
  resetAppAutomationAppendOnlyInsertWarnings();
  return warnAppAutomationAppendOnlyInsert(
    { object, operation: 'insert', context }, (name) => reg.getObject(name) as never, vi.fn(), reg,
  ) !== undefined;
}
const own = (reg: SchemaRegistry, object: string, context: object) => isOwnLedgerInsert(context, object, reg.getObject(object), reg);

afterEach(() => resetAppAutomationAppendOnlyInsertWarnings());

describe('1. the owner is the registry\'s fact, on both sides', () => {
  it('a package that only extends the object is not its owner', () => {
    const reg = registry();
    reg.registerObject({ name: 'a_entry', fields: { b_extra: { type: 'text', label: 'Extra' } } } as never, B, undefined, 'extend');
    expect(reg.getObject('a_entry')?.fields).toHaveProperty('b_extra');
    expect(own(reg, 'a_entry', BODIES.hook!(shippedByPackage(B)))).toBe(false);
    expect(own(reg, 'a_entry', BODIES.hook!(shippedByPackage(A)))).toBe(true);
  });

  it('a name or a value the body passes names no owner', () => {
    const reg = registry();
    const claims = { packageId: A, _packageId: A, owner: { packageId: A, stored: false }, 'objectstack.core.appAutomationOwner': { packageId: A, stored: false } };
    const context = { ...BODIES.action!(shippedByPackage(B)), ...claims };
    expect(own(reg, 'a_entry', context)).toBe(false);
    expect(told(reg, 'a_entry', context)).toBe(true);
  });
});

describe('2. the body that writes is judged, not the one that set it off', () => {
  it("B's body started under A's context is B's, and A's under B's is A's", () => {
    const reg = registry();
    const a = BODIES.action!(shippedByPackage(A));
    expect(own(reg, 'a_entry', appAuthoredSystemContext('hook', a, shippedByPackage(B)))).toBe(false);
    const b = BODIES.flow!(shippedByPackage(B));
    expect(own(reg, 'a_entry', appAuthoredSystemContext('action', b, shippedByPackage(A)))).toBe(true);
    // A body the server could not attribute does not borrow its caller's owner.
    expect(own(reg, 'a_entry', appAuthoredSystemContext('hook', a))).toBe(false);
  });
});

describe('3. a missing owner, or another one, is outside the exception', () => {
  it('the environment is one owner on both sides, and never a package', () => {
    const reg = registry();
    const environment = BODIES.job!(storedInEnvironment(null));
    expect(own(reg, 'env_entry', environment)).toBe(true);
    expect(own(reg, 'a_entry', environment)).toBe(false);
    expect(own(reg, 'a_made_here', environment)).toBe(false);
    expect(own(reg, 'env_entry', BODIES.job!(shippedByPackage(A)))).toBe(false);
  });

  it("what is stored here under a package's id is not what the package ships", () => {
    const reg = registry();
    const storedInA = BODIES.action!(storedInEnvironment(A));
    expect(own(reg, 'a_made_here', storedInA)).toBe(true);
    expect(own(reg, 'a_entry', storedInA)).toBe(false);
    expect(own(reg, 'a_made_here', BODIES.action!(shippedByPackage(A)))).toBe(false);
  });

  it('nothing is assumed where either owner is unknown', () => {
    const reg = registry();
    expect(own(reg, 'a_entry', BODIES.hook!(undefined))).toBe(false);
    for (const owner of [undefined, shippedByPackage('metadata-service'), storedInEnvironment(null)]) {
      expect(own(reg, 'unattributed_entry', BODIES.hook!(owner))).toBe(false);
    }
    expect(own(reg, 'no_such_object', BODIES.hook!(shippedByPackage(A)))).toBe(false);
    // A registry that cannot be asked.
    expect(isOwnLedgerInsert(BODIES.hook!(shippedByPackage(A)), 'a_entry', reg.getObject('a_entry'), undefined)).toBe(false);
    expect(isOwnLedgerInsert(BODIES.hook!(shippedByPackage(A)), 'a_entry', reg.getObject('a_entry'), {})).toBe(false);
  });
});

describe('4. a platform object is outside the exception, whatever a package declares', () => {
  it("sys_audit_log: declared by an app, the app's own insert is still told", () => {
    const reg = registry();
    reg.registerObject(ledger('sys_audit_log') as never, A);
    expect(reg.getObjectOwner('sys_audit_log')?.packageId).toBe(A);
    for (const body of Object.values(BODIES)) {
      expect(own(reg, 'sys_audit_log', body(shippedByPackage(A)))).toBe(false);
      expect(told(reg, 'sys_audit_log', body(shippedByPackage(A)))).toBe(true);
    }
  });

  it("an object of a package with the platform's id or scope, for that package's own body", () => {
    const reg = registry();
    reg.installPackage({ id: 'com.objectstack.thing', name: 'Thing', namespace: 'thing', version: '1.0.0', type: 'plugin' } as never, 'code');
    reg.installPackage({ id: 'com.example.sys', name: 'Sys', namespace: 'other', version: '1.0.0', type: 'plugin', scope: 'system' } as never, 'code');
    reg.registerObject(ledger('thing_entry') as never, 'com.objectstack.thing');
    reg.registerObject(ledger('other_entry') as never, 'com.example.sys');
    expect(own(reg, 'thing_entry', BODIES.job!(shippedByPackage('com.objectstack.thing')))).toBe(false);
    expect(own(reg, 'other_entry', BODIES.job!(shippedByPackage('com.example.sys')))).toBe(false);
  });
});

describe('5. one rule, whatever kind of body inserts', () => {
  it.each(Object.keys(BODIES))('%s: the owner is not told, every other body is', (kind) => {
    const reg = registry();
    const body = BODIES[kind]!;
    expect(told(reg, 'a_entry', body(shippedByPackage(A)))).toBe(false);
    for (const other of [shippedByPackage(B), storedInEnvironment(null), storedInEnvironment(A), undefined]) {
      expect(told(reg, 'a_entry', body(other)), JSON.stringify(other)).toBe(true);
    }
  });

  it("the owner's own insert does not use up the one notice another body is owed", () => {
    const reg = registry();
    const warn = vi.fn();
    const insert = (owner: string) => warnAppAutomationAppendOnlyInsert(
      { object: 'a_entry', operation: 'insert', context: BODIES.action!(shippedByPackage(owner)) }, (name) => reg.getObject(name) as never, warn, reg,
    );
    expect(insert(A)).toBeUndefined();
    expect(insert(B)).toMatch(/only its owner adds to it: a platform service, or the app that declares the object/);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe('6. it is an insert only: the owner changes and deletes nothing', () => {
  it.each(Object.keys(BODIES))('%s: update, transfer, delete, purge and restore of its own ledger are refused', (kind) => {
    const reg = registry();
    const context = BODIES[kind]!(shippedByPackage(A));
    const attempt = (operation: string) => () =>
      assertAppAutomationAppendOnlyWriteAllowed({ object: 'a_entry', operation, context }, (name) => reg.getObject(name) as never);
    for (const operation of ['update', 'transfer', 'delete', 'purge', 'restore']) {
      expect(attempt(operation), operation).toThrow(/added by the object's owner and never changed or deleted afterwards/);
    }
    expect(attempt('insert')).not.toThrow();
  });
});
