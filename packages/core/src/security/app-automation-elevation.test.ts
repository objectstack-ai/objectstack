// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#25653] The app-automation elevation mark at its home: how it is set, read
 * and carried. Its producers and its one reader are driven end to end in
 * runtime (`app-automation-identity-write-refusal.integration.test.ts`).
 */

import { describe, it, expect } from 'vitest';
import { ExecutionContextSchema } from '@objectstack/spec/kernel';

import {
  APP_AUTOMATION_ELEVATION,
  APP_AUTOMATION_ELEVATIONS,
  appAuthoredSystemContext,
  appAutomationElevationOf,
  carryAppAutomationElevation,
  markAppAutomationElevation,
  withoutAppAutomationElevation,
} from './app-automation-elevation.js';

describe('the app-automation elevation mark', () => {
  it('is the registry symbol, so an ESM and a CJS copy of this package agree on it', () => {
    expect(APP_AUTOMATION_ELEVATION).toBe(Symbol.for('objectstack.core.appAutomationElevation'));
  });

  it('marks a fresh copy and leaves the given context unchanged', () => {
    const context = { isSystem: true, userId: 'u1' };
    const marked = markAppAutomationElevation(context, 'hook');
    expect(marked).not.toBe(context);
    expect(appAutomationElevationOf(marked)).toBe('hook');
    expect(appAutomationElevationOf(context)).toBe(undefined);
    expect(marked).toMatchObject({ isSystem: true, userId: 'u1' });
  });

  it('rides a spread, as every sudo()-shaped derivation spreads its caller', () => {
    const marked = markAppAutomationElevation({ isSystem: true }, 'action');
    expect(appAutomationElevationOf({ ...marked, transaction: {} })).toBe('action');
  });

  it('reads nothing from a context that carries none, a value outside the listed sources, or a non-object', () => {
    expect(appAutomationElevationOf({ isSystem: true })).toBe(undefined);
    expect(appAutomationElevationOf({ [APP_AUTOMATION_ELEVATION]: 'flow' })).toBe(undefined);
    expect(appAutomationElevationOf(null)).toBe(undefined);
    expect(appAutomationElevationOf('hook')).toBe(undefined);
  });

  it('cannot be spelled by a JSON payload', () => {
    const parsed = JSON.parse(JSON.stringify({ isSystem: true, 'objectstack.core.appAutomationElevation': 'hook' }));
    expect(appAutomationElevationOf(parsed)).toBe(undefined);
  });

  it('is dropped by the schema parse, and carried across it', () => {
    const marked = markAppAutomationElevation({ isSystem: true, userId: 'u1' }, 'action');
    const parsed = ExecutionContextSchema.parse(marked);
    expect(appAutomationElevationOf(parsed)).toBe(undefined);

    const carried = carryAppAutomationElevation(marked, parsed);
    expect(appAutomationElevationOf(carried)).toBe('action');
    expect(carried).toMatchObject({ isSystem: true, userId: 'u1' });

    const unmarked = ExecutionContextSchema.parse({ isSystem: true });
    expect(carryAppAutomationElevation({ isSystem: true }, unmarked)).toBe(unmarked);
  });

  it('is taken off a fresh copy that keeps every other property, and an unmarked context is handed back as is', () => {
    const transaction = {};
    const marked = markAppAutomationElevation({ isSystem: true, userId: 'u1', transaction }, 'action');
    const taken = withoutAppAutomationElevation(marked);
    expect(taken).not.toBe(marked);
    expect(appAutomationElevationOf(taken)).toBe(undefined);
    expect(Object.getOwnPropertySymbols(taken)).toEqual([]);
    expect(taken).toEqual({ isSystem: true, userId: 'u1', transaction });
    expect((taken as { transaction?: unknown }).transaction).toBe(transaction);
    expect(appAutomationElevationOf(marked)).toBe('action');

    const unmarked = { isSystem: true };
    expect(withoutAppAutomationElevation(unmarked)).toBe(unmarked);
    expect(withoutAppAutomationElevation(null)).toBe(null);
  });
});

describe('the system context of app-authored code', () => {
  it('names the elevations once: the list is what the reader reads', () => {
    expect(APP_AUTOMATION_ELEVATIONS).toEqual(['hook', 'action', 'job']);
    for (const source of APP_AUTOMATION_ELEVATIONS) {
      expect(appAutomationElevationOf({ [APP_AUTOMATION_ELEVATION]: source })).toBe(source);
    }
  });

  it('is system and marked, for a run with an envelope and for a run with none', () => {
    for (const source of APP_AUTOMATION_ELEVATIONS) {
      expect(appAuthoredSystemContext(source)).toEqual({ isSystem: true, [APP_AUTOMATION_ELEVATION]: source });
      expect(appAuthoredSystemContext(source, { userId: 'u1', isSystem: false })).toEqual({
        userId: 'u1', isSystem: true, [APP_AUTOMATION_ELEVATION]: source,
      });
    }
    // No key but `isSystem` where there is no envelope: a job with no organization names none.
    expect(Object.keys(appAuthoredSystemContext('job'))).toEqual(['isSystem']);
  });

  it('is a fresh object, and leaves the envelope unchanged', () => {
    const base = { userId: 'u1' };
    const context = appAuthoredSystemContext('action', base);
    expect(context).not.toBe(base);
    expect(base).toEqual({ userId: 'u1' });
    expect(appAuthoredSystemContext('job')).not.toBe(appAuthoredSystemContext('job'));
  });

  it('equals the envelope spread, elevated and marked: the form every deriver spelled', () => {
    const base = { userId: 'u1', tenantId: 'org_a', permissions: ['p'] };
    for (const source of APP_AUTOMATION_ELEVATIONS) {
      expect(appAuthoredSystemContext(source, base)).toEqual(markAppAutomationElevation({ ...base, isSystem: true }, source));
    }
  });
});
