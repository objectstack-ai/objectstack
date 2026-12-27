// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [Ruling record 8013726162] Whose body writes, at its home: how the owner is
 * set, read, carried and taken off. What each kind of body is stamped with is
 * driven on a real boot in dogfood (`own-ledger-insert.dogfood.test.ts`); the
 * rule that reads it is plugin-security's `own-ledger-insert.ts`.
 */

import { describe, it, expect } from 'vitest';
import { ExecutionContextSchema } from '@objectstack/spec/kernel';

import { appAuthoredSystemContext, appAutomationElevationOf, carryAppAutomationElevation, withoutAppAutomationElevation } from './app-automation-elevation.js';
import {
  APP_AUTOMATION_OWNER,
  appAutomationOwnerOf,
  sameAppAutomationOwner,
  shippedByPackage,
  storedInEnvironment,
  withAppAutomationOwner,
} from './app-automation-owner.js';

const A = shippedByPackage('com.a')!;
const B = shippedByPackage('com.b')!;

describe('the owner of an app-authored body', () => {
  it('is a registry symbol, which no JSON payload spells', () => {
    expect(APP_AUTOMATION_OWNER).toBe(Symbol.for('objectstack.core.appAutomationOwner'));
    const sent = JSON.parse(JSON.stringify({ 'objectstack.core.appAutomationOwner': A, ...withAppAutomationOwner({}, A) }));
    expect(appAutomationOwnerOf(sent)).toBe(undefined);
  });

  it('is replaced, never kept, where a body starts: a body handed no owner has none', () => {
    const callers = appAuthoredSystemContext('action', { userId: 'u1' }, A);
    expect(appAutomationOwnerOf(callers)).toBe(A);

    const nested = appAuthoredSystemContext('hook', callers, B);
    expect(appAutomationOwnerOf(nested)).toBe(B);
    expect(nested).toMatchObject({ isSystem: true, userId: 'u1' });

    expect(appAutomationOwnerOf(appAuthoredSystemContext('hook', callers))).toBe(undefined);
    expect(appAutomationOwnerOf(callers)).toBe(A);
  });

  it('rides a spread within the body, and is carried across a parse with the mark', () => {
    const context = appAuthoredSystemContext('job', { tenantId: 'org' }, A);
    expect(appAutomationOwnerOf({ ...context, transaction: {} })).toBe(A);

    const parsed = ExecutionContextSchema.parse(context);
    expect(appAutomationOwnerOf(parsed)).toBe(undefined);
    const carried = carryAppAutomationElevation(context, parsed);
    expect(appAutomationOwnerOf(carried)).toBe(A);
    expect(appAutomationElevationOf(carried)).toBe('job');
  });

  it("a flow's context has no mark, and its owner is carried and taken off all the same", () => {
    const flow = withAppAutomationOwner({ isSystem: true, flowRunId: 'run' }, A);
    expect(appAutomationOwnerOf(carryAppAutomationElevation(flow, { isSystem: true }))).toBe(A);

    const platforms = withoutAppAutomationElevation(flow);
    expect(platforms).toEqual({ isSystem: true, flowRunId: 'run' });
    expect(Object.getOwnPropertySymbols(platforms)).toEqual([]);
  });

  it('writes a fresh copy, and hands the carrier back when nothing changes', () => {
    const plain = { isSystem: true };
    expect(withAppAutomationOwner(plain, undefined)).toBe(plain);
    const stamped = withAppAutomationOwner(plain, A);
    expect(appAutomationOwnerOf(plain)).toBe(undefined);
    expect(withAppAutomationOwner(stamped, A)).toBe(stamped);
    expect(Object.getOwnPropertySymbols(withAppAutomationOwner(stamped, undefined))).toEqual([]);
    for (const none of [null, undefined, 'com.a']) expect(appAutomationOwnerOf(none)).toBe(undefined);
  });
});

describe('two owners are one', () => {
  it('when both are known and the same package, shipped or stored alike', () => {
    expect(sameAppAutomationOwner(A, shippedByPackage('com.a'))).toBe(true);
    expect(sameAppAutomationOwner(storedInEnvironment('com.a'), storedInEnvironment('com.a'))).toBe(true);
    expect(sameAppAutomationOwner(A, B)).toBe(false);
    // What the environment stores under a package's id is not what the package ships.
    expect(sameAppAutomationOwner(A, storedInEnvironment('com.a'))).toBe(false);
  });

  it('the environment is one owner, however "no package" is spelled', () => {
    const environment = storedInEnvironment(null);
    expect(environment).toEqual({ packageId: null, stored: true });
    for (const none of [undefined, '', 'sys_metadata']) expect(sameAppAutomationOwner(environment, storedInEnvironment(none))).toBe(true);
    expect(sameAppAutomationOwner(environment, storedInEnvironment('com.a'))).toBe(false);
  });

  it('never when either is unknown', () => {
    for (const none of [null, undefined, '']) expect(shippedByPackage(none)).toBe(undefined);
    expect(sameAppAutomationOwner(undefined, undefined)).toBe(false);
    expect(sameAppAutomationOwner(A, undefined)).toBe(false);
    expect(sameAppAutomationOwner(undefined, A)).toBe(false);
  });
});
