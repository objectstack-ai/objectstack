/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The identity import's result step says, per created row, how its person
 * gets in — an email invitation, an SMS invitation or a one-time password —
 * read from the row's own `delivery`, so an owner can tell a row that was
 * invited from one whose password they must hand over.
 *
 * Pinned:
 *  ① each created row is listed with its own delivery kind;
 *  ② rows that carry no delivery (identity only, a failed invitation, an
 *    update, a failed row) are not listed — a missing password never reads
 *    as "invited";
 *  ③ the one-time-password reveal still follows the list;
 *  ④ nothing to say renders nothing.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import React from 'react';
import type { ImportRecordsResult } from '@object-ui/types';
import { IdentityImportResultExtra, collectRowDeliveries } from '../IdentityImportPanels';

afterEach(() => cleanup());

const result = (rows: Array<Record<string, unknown>>) => ({ results: rows }) as unknown as ImportRecordsResult;

describe('IdentityImportResultExtra — how each created user signs in', () => {
  const mixed = result([
    { row: 1, ok: true, action: 'created', identity: 'mailed@acme.test', delivery: 'email' },
    { row: 2, ok: true, action: 'created', identity: 'no-mail@acme.test', delivery: 'temporary', temporaryPassword: 'Tmp-pass-2' },
    { row: 3, ok: true, action: 'created', identity: '+8613800000000', delivery: 'sms' },
    { row: 4, ok: true, action: 'created', identity: 'identity-only@acme.test' },
    { row: 5, ok: false, action: 'failed', identity: 'invite-failed@acme.test', code: 'INVITATION_FAILED' },
    { row: 6, ok: true, action: 'updated', identity: 'existing@acme.test' },
  ]);

  it('① each created row is listed with its own delivery kind', () => {
    render(<IdentityImportResultExtra serverResult={mixed} />);
    expect(screen.getByTestId('identity-import-delivery-row-1').getAttribute('data-delivery')).toBe('email');
    expect(screen.getByTestId('identity-import-delivery-row-2').getAttribute('data-delivery')).toBe('temporary');
    expect(screen.getByTestId('identity-import-delivery-row-3').getAttribute('data-delivery')).toBe('sms');
    expect(screen.getByTestId('identity-import-delivery-row-1').textContent).toContain('mailed@acme.test');
  });

  it('② rows without a delivery are not listed', () => {
    expect(collectRowDeliveries(mixed).map((e) => e.row)).toEqual([1, 2, 3]);
    render(<IdentityImportResultExtra serverResult={mixed} />);
    for (const row of [4, 5, 6]) {
      expect(screen.queryByTestId(`identity-import-delivery-row-${row}`)).toBeNull();
    }
  });

  it('③ the one-time-password reveal still follows the list', () => {
    render(<IdentityImportResultExtra serverResult={mixed} />);
    expect(screen.getByTestId('identity-import-deliveries')).toBeTruthy();
    expect(screen.getByTestId('identity-import-password-row-2').textContent).toContain('Tmp-pass-2');
  });

  it('④ nothing to say renders nothing', () => {
    const { container } = render(
      <IdentityImportResultExtra serverResult={result([{ row: 1, ok: true, action: 'updated', identity: 'x@acme.test' }])} />,
    );
    expect(container.innerHTML).toBe('');
  });
});
