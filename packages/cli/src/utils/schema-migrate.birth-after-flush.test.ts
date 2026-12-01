// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0131 D10] The birth half `SchemaStack.flushSchemaDdl` runs once a
 * deferred boot's DDL is performed (`recordBirthOfFlushedStore`), at the seam
 * the real-database pins cannot reach: a birth marker that cannot be written.
 *
 * The tables exist and the marker does not, so the first `os serve` would
 * refuse the database as one an earlier release created. The flush must hand
 * that failure to its caller — `os migrate apply` then exits 1 — naming what
 * was not written and the ceremony that certifies such a database, never
 * report success. The real driver, the real guard and the decision itself
 * are `apply.organization-ownership-birth.integration.test.ts`'s.
 */

import { describe, expect, it, vi } from 'vitest';
import { FORM_TYPE_SWITCH_MIGRATION_ID, ORGANIZATION_OWNERSHIP_MIGRATION_ID } from '@objectstack/spec/system';
import { formTypeSwitchBirthFailure, recordBirthOfFlushedStore } from './schema-migrate.js';

// Pay the first transform of the dist-resolved workspace deps `schema-migrate`
// reaches through dynamic `import()`s at MODULE LOAD, never inside a case's
// clocked window (`scripts/check-test-source-alias.mjs`).
import '@objectstack/runtime';
import '@objectstack/service-datasource';
import '@objectstack/driver-turso';
import '@objectstack/driver-sql';
import '@objectstack/platform-objects/plugin';
import '@objectstack/plugin-security';
import '@objectstack/rest';

/** The ceremony's two steps, as the boot refusal prescribes them. */
const CEREMONY_STEPS = [
  'os migrate organization-ownership --out PLAN',
  'os migrate organization-ownership --apply --plan-file PLAN --backup-taken',
];

const engine = { getDriverForObject: () => ({}) };
const kernelWith = (service: unknown) => ({ getService: (name: string) => (name === 'objectql' ? service : undefined) });

describe('recordBirthOfFlushedStore — the birth half after a deferred flush', () => {
  it('hands the runtime its engine and the logger, and resolves when the birth half does', async () => {
    const logger = { info: vi.fn() };
    const recordBirth = vi.fn(async () => null);
    await expect(recordBirthOfFlushedStore(kernelWith(engine), recordBirth, logger)).resolves.toBeUndefined();
    expect(recordBirth).toHaveBeenCalledWith(engine, logger);
  });

  it('a birth marker that cannot be written fails the flush, naming the row, the cause and the ceremony', async () => {
    const cause = new Error('SQLITE_READONLY: attempt to write a readonly database');
    const recordBirth = vi.fn(async () => { throw cause; });
    const failure = await recordBirthOfFlushedStore(kernelWith(engine), recordBirth, undefined).then(
      () => null,
      (error: unknown) => error as Error,
    );
    expect(failure).toBeInstanceOf(Error);
    expect(failure!.cause).toBe(cause);
    expect(failure!.message).toContain(ORGANIZATION_OWNERSHIP_MIGRATION_ID);
    expect(failure!.message).toContain(cause.message);
    for (const step of CEREMONY_STEPS) expect(failure!.message).toContain(step);
  });

  it('a kernel with no engine has no ledger to write: nothing is asked', async () => {
    const recordBirth = vi.fn(async () => null);
    await expect(recordBirthOfFlushedStore(kernelWith(undefined), recordBirth, undefined)).resolves.toBeUndefined();
    await expect(
      recordBirthOfFlushedStore({ getService: () => { throw new Error('not registered'); } }, recordBirth, undefined),
    ).resolves.toBeUndefined();
    expect(recordBirth).not.toHaveBeenCalled();
  });
});

/**
 * [ADR-0159 D7] The protocol-19 switch's birth half goes through the same
 * seam with its own failure sentence: the row it could not write, the cause,
 * and the command that records the switch on such a database. The decision
 * itself, on a real database, is `apply.organization-ownership-birth.integration.test.ts`'s.
 */
describe('recordBirthOfFlushedStore, the protocol-19 switch birth half after a deferred flush', () => {
  it('a switch birth marker that cannot be written fails the flush, naming the row, the cause and the command', async () => {
    const cause = new Error('SQLITE_READONLY: attempt to write a readonly database');
    const recordBirth = vi.fn(async () => { throw cause; });
    const failure = await recordBirthOfFlushedStore(kernelWith(engine), recordBirth, undefined, formTypeSwitchBirthFailure).then(
      () => null,
      (error: unknown) => error as Error,
    );
    expect(failure).toBeInstanceOf(Error);
    expect(failure!.cause).toBe(cause);
    expect(failure!.message).toContain(FORM_TYPE_SWITCH_MIGRATION_ID);
    expect(failure!.message).toContain(cause.message);
    expect(failure!.message).toContain('os migrate protocol --to 19 --apply --yes');
    // Its own sentence, not the ownership ceremony's.
    for (const step of CEREMONY_STEPS) expect(failure!.message).not.toContain(step);
  });

  it('resolves when the birth half does, handing it the engine and the logger', async () => {
    const logger = { info: vi.fn() };
    const recordBirth = vi.fn(async () => null);
    await expect(recordBirthOfFlushedStore(kernelWith(engine), recordBirth, logger, formTypeSwitchBirthFailure)).resolves.toBeUndefined();
    expect(recordBirth).toHaveBeenCalledWith(engine, logger);
  });
});
