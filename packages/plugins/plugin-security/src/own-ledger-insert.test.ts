// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [Ruling record 8013726162] An app's own code may insert into the app's own
 * append-only object: the rule, one block per condition the security review
 * set. The registry is the real `SchemaRegistry`; the contexts are the ones the
 * doors build (`appAuthoredSystemContext`; a flow run's, with its run id).
 * Every insert outside the exception is refused, by the same function.
 *
 * That each door stamps the right owner is driven on a real boot in dogfood
 * (`own-ledger-insert.dogfood.test.ts`).
 */

import { describe, expect, it } from 'vitest';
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
  assertAppAutomationAppendOnlyInsertAllowed,
  assertAppAutomationAppendOnlyWriteAllowed,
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

interface Refusal { code: string; status: number; message: string; details: Record<string, unknown>; logged: string }
/** What the middleware's check throws for the insert, or `undefined` where it lets it through. Over the real registry. */
function refusalOf(reg: SchemaRegistry, object: string, context: object): Refusal | undefined {
  const lines: string[] = [];
  try {
    assertAppAutomationAppendOnlyInsertAllowed({ object, operation: 'insert', context }, (name) => reg.getObject(name) as never, reg, (line) => lines.push(line));
  } catch (error) {
    expect(lines).toHaveLength(1);
    const { code, status, message, details } = error as Refusal;
    return { code, status, message, details, logged: lines[0]! };
  }
  expect(lines).toEqual([]);
  return undefined;
}
/** The refusal's one envelope, and the case its log line names. */
const refusedFor = (reason: string) => ({
  code: 'PERMISSION_DENIED', status: 403, details: { operation: 'insert', managedBy: 'append-only', reason: 'not_own_ledger' },
  logged: expect.stringContaining(`(${reason})`),
});
const own = (reg: SchemaRegistry, object: string, context: object) => isOwnLedgerInsert(context, object, reg.getObject(object), reg);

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
    expect(refusalOf(reg, 'a_entry', context)).toMatchObject(refusedFor('other_owner'));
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
  it("sys_audit_log: declared by an app, the app's own insert is refused", () => {
    const reg = registry();
    reg.registerObject(ledger('sys_audit_log') as never, A);
    expect(reg.getObjectOwner('sys_audit_log')?.packageId).toBe(A);
    for (const body of Object.values(BODIES)) {
      expect(own(reg, 'sys_audit_log', body(shippedByPackage(A)))).toBe(false);
      expect(refusalOf(reg, 'sys_audit_log', body(shippedByPackage(A)))).toMatchObject(refusedFor('platform_object'));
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
  it.each(Object.keys(BODIES))('%s: the owner inserts, every other body is refused', (kind) => {
    const reg = registry();
    const body = BODIES[kind]!;
    expect(refusalOf(reg, 'a_entry', body(shippedByPackage(A)))).toBeUndefined();
    for (const other of [shippedByPackage(B), storedInEnvironment(null), storedInEnvironment(A)]) {
      expect(refusalOf(reg, 'a_entry', body(other)), JSON.stringify(other)).toMatchObject(refusedFor('other_owner'));
    }
    expect(refusalOf(reg, 'a_entry', body(undefined))).toMatchObject(refusedFor('source_unknown'));
  });

  it('a system context that names no elevation, and a person, are not judged: the platform writes its ledgers', () => {
    const reg = registry();
    for (const context of [{ isSystem: true }, { userId: 'u1' }, { userId: 'u1', flowRunId: 'run_1' }]) {
      expect(refusalOf(reg, 'a_entry', context)).toBeUndefined();
    }
  });
});

describe('6. one answer for every case; the log names the owners', () => {
  const refused = (object: string, owner: AppAutomationOwner | undefined) => {
    const reg = registry();
    reg.registerObject(ledger('sys_activity') as never, 'com.objectstack.audit');
    reg.registerObject(ledger('sys_email') as never, 'com.objectstack.email');
    reg.registerObject(ledger('sys_audit_log') as never, 'com.objectstack.audit');
    return refusalOf(reg, object, BODIES.action!(owner))!;
  };
  /** What the caller is told, with the object's name taken out. */
  const told = (object: string, owner: AppAutomationOwner | undefined) => {
    const { logged: _logged, ...answer } = refused(object, owner);
    return JSON.stringify(answer).replaceAll(object, 'OBJECT');
  };

  it('another owner, a stored copy, an unknown source, an unknown or environment object and a platform ledger answer the same', () => {
    const cases: ReadonlyArray<readonly [string, AppAutomationOwner | undefined]> = [
      ['a_entry', shippedByPackage(B)], ['a_entry', storedInEnvironment(A)], ['a_entry', undefined],
      ['a_made_here', shippedByPackage(A)], ['env_entry', shippedByPackage(A)], ['unattributed_entry', shippedByPackage(A)],
      ['sys_audit_log', shippedByPackage(A)], ['sys_audit_log', undefined],
    ];
    const answers = new Set(cases.map(([object, owner]) => told(object, owner)));
    expect([...answers]).toHaveLength(1);
    const [answer] = answers;
    for (const said of [
      'only to an append-only object that its own app is known to own',
      'declare the automation and the object in one app',
      'call an action or a flow which that app offers for it',
      'registered without an app belongs to none: declare it in one',
      'If the flow has changed since this run began, start the run again.',
      'The server log says which case this is, and names the owner.',
    ]) expect(answer).toContain(said);
    for (const word of [A, B, 'platform', 'environment', 'package', 'source']) expect(answer).not.toContain(word);
  });

  it.each([
    ['a_entry', shippedByPackage(B), "(other_owner): the object belongs to package 'com.example.a' as shipped; the code that writes belongs to package 'com.example.b' as shipped."],
    ['a_entry', storedInEnvironment(A), "belongs to package 'com.example.a' as shipped; the code that writes belongs to package 'com.example.a' as stored in this environment."],
    ['a_entry', undefined, "(source_unknown): the object belongs to package 'com.example.a' as shipped; the code that writes belongs to an owner the server does not know."],
    ['unattributed_entry', shippedByPackage(A), '(object_owner_unknown): the object belongs to an owner the server does not know;'],
    ['env_entry', shippedByPackage(A), 'the object belongs to this environment, in no package;'],
    ['sys_audit_log', shippedByPackage(A), '(platform_object): the object belongs to the platform;'],
  ] as const)('the log line of %s, case %#, names the case and both owners', (object, owner, line) => {
    expect(refused(object, owner).logged).toContain(line);
    expect(refused(object, owner).logged).toContain(`'${object}' from an action body`);
  });

  it('a platform ledger with a door of its own names it, by the name of the object alone', () => {
    for (const owner of [shippedByPackage(A), undefined]) {
      expect(refused('sys_activity', owner).message).toContain('ctx.activity.append');
      expect(refused('sys_email', owner).message).toMatch(/ctx\.email\.send in the body of an action or a job .*notify node in a flow/);
    }
    expect(told('sys_activity', undefined)).toBe(told('sys_activity', shippedByPackage(A)));
  });
});

describe('7. it is an insert only: the owner changes and deletes nothing', () => {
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
