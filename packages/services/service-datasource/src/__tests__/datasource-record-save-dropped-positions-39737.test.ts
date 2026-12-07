// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39737, maintainer ruling A 2026-12-07T11:25Z] What the Setup door registers
 * at a position the kernel save dropped: what the row at rest holds there.
 *
 * The door sends the save the served form, and the save stores a dropped
 * position as the body held it. A slot the read removes (`config.password`) is
 * stored without it; a value the read rewrites in place (a URL with its
 * password stripped) is stored as served. So `withoutPositions` writes the
 * served-form value at each dropped position and deletes only where the served
 * form holds none: deleting a served URL would leave the registry slot without
 * a URL the row still holds. The door-level agreement of row, slot and pool is
 * pinned in `@objectstack/runtime`
 * (`datasource-door-driver-change-carry-forward-39737.test.ts`).
 */
import { describe, expect, it } from 'vitest';
import { withoutPositions } from '../datasource-record-save.js';
import type { StoredDatasource } from '../datasource-admin-service.js';

const record = (over: Record<string, unknown>): StoredDatasource =>
  ({ name: 'ledger', label: 'Ledger', driver: 'mysql', ...over }) as unknown as StoredDatasource;

describe('[#39737] withoutPositions: the registry slot holds what the row holds at a dropped position', () => {
  it('a URL the read rewrites in place is kept as served, its password stripped, never deleted', () => {
    const out = withoutPositions(record({ config: { url: 'mysql://app:pw-39737@db.internal/ledger' } }), ['config.url']);
    expect((out as unknown as { config: Record<string, unknown> }).config).toEqual({ url: 'mysql://app@db.internal/ledger' });
    expect(JSON.stringify(out)).not.toContain('pw-39737');
  });

  it('a URL already in its served form is kept as it is', () => {
    const out = withoutPositions(record({ config: { url: 'postgres://app@db.internal/ledger' } }), ['config.url']);
    expect((out as unknown as { config: Record<string, unknown> }).config).toEqual({ url: 'postgres://app@db.internal/ledger' });
  });

  it('a slot the read removes is deleted: the served form holds none there', () => {
    const out = withoutPositions(
      record({ driver: 'postgres', config: { host: 'db.internal', password: 'pw-39737' } }),
      ['config.password'],
    );
    expect((out as unknown as { config: Record<string, unknown> }).config).toEqual({ host: 'db.internal' });
  });

  it('a position the record does not hold gains no key, and the record passed in is not mutated', () => {
    const input = record({ config: { host: 'db.internal' } });
    const out = withoutPositions(input, ['config.password']);
    expect((out as unknown as { config: Record<string, unknown> }).config).toEqual({ host: 'db.internal' });
    expect(out).not.toBe(input);
    expect(withoutPositions(input, [])).toBe(input);
  });
});
