/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * `record:details` leaves out a field the reader is not served
 * (objectstack#44800): one guarded by its own `requiredPermissions`, which the
 * server takes out of the definition and the record while
 * `/auth/me/permissions` names nothing for it. The block used to draw it empty,
 * under its raw name.
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import * as React from 'react';
import { ActionProvider, RecordContextProvider, PrintPageProvider } from '@object-ui/react';
import { MePermissionsProvider } from '@object-ui/permissions';
import { RecordDetailsRenderer } from '../renderers/record-details';

const OPEN = { customer: { type: 'text', label: 'Customer' }, status: { type: 'text', label: 'Status' } };
const TRIMMED = { name: 'order', label: 'Order', fields: OPEN };
const WHOLE = { ...TRIMMED, fields: { ...OPEN, amount_due: { type: 'number', label: 'Order total' } } };
const NAMES = ['customer', 'status', 'amount_due'];

function draw(body: Record<string, unknown>, served: typeof TRIMMED, systemPermissions: string[], print = false): string {
  const record = { id: 'o1', customer: 'Brightwater', status: 'open', ...('amount_due' in served.fields ? { amount_due: 1740 } : {}) };
  const permissions = {
    authenticated: true, userId: 'u1', tenantId: null, roles: [], permissionSets: [], systemPermissions,
    objects: { order: { allowRead: true } }, fields: {},
  };
  const block = (
    <MePermissionsProvider initialPermissions={permissions as never}>
      <RecordContextProvider objectName="order" recordId="o1" data={record} objectSchema={served}>
        <RecordDetailsRenderer schema={body as never} />
      </RecordContextProvider>
    </MePermissionsProvider>
  );
  const { container } = render(
    <ActionProvider>
      {print ? <PrintPageProvider value={{ paperSize: 'A4' }}>{block}</PrintPageProvider> : block}
    </ActionProvider>,
  );
  return container.textContent ?? '';
}

beforeEach(() => {
  // `useRecordEditable` probes `POST /api/v1/security/explain` (objectui#6640).
  vi.stubGlobal('fetch', vi.fn(async () => ({
    ok: true, status: 200, json: async () => ({ allowed: true }), text: async () => '{"allowed":true}',
  })) as never);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('record:details: a field the reader is not served (objectstack#44800)', () => {
  it.each([
    ['a section, on a print page', { sections: [{ name: 's', label: 'Order', fields: NAMES }] }, true],
    ['a section, on a screen page', { sections: [{ name: 's', label: 'Order', fields: NAMES }] }, false],
    ['a flat list with an authored label', { fields: ['customer', 'status', { name: 'amount_due', label: 'Order total' }] }, true],
  ] as const)('is left out of %s', (_where, body, print) => {
    const text = draw(body as never, TRIMMED, [], print);
    expect(text).toContain('Status');
    expect(text).not.toMatch(/amount.due|Order total/i);
  });

  it('CONTROL: a reader served the field sees it', () => {
    const text = draw({ sections: [{ name: 's', fields: NAMES }] }, WHOLE, ['app.view_prices'], true);
    expect(text).toContain('Order total');
    expect(text).toMatch(/1,?740/);
  });

  it('still shows a wrong field name to a reader served the whole definition', () => {
    const text = draw({ sections: [{ name: 's', fields: ['customer', 'totl'] }] }, WHOLE, ['studio.access'], true);
    expect(text).toMatch(/totl/i);
  });
});
