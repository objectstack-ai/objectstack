/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43062 — a record block's dispatch names the object it is bound
 * to. `record:quick_actions` and `record:alert`'s call to action now put the
 * record context's `objectName` on the def they hand the runner when the
 * action declares none, as `DeclaredActionsBar` does.
 *
 * The console's param prompt resolves a field-backed param (`{ field }`)
 * against `action.objectName`, falling back to the ROUTE's object. On a page
 * bound through `dataSource` the route names no object, so the fallback is
 * `''`: `''.display_name` is not found, the param comes back `unresolvedField`
 * and `ActionParamDialog` refuses it.
 *
 * The param handler below is NOT a stub of the answer: it calls the real
 * `resolveActionParams` with the same object choice the console runtime makes
 * (`action.objectName || routeObject`), with a route that names no object.
 */

import * as React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { resolveActionParams } from '@object-ui/fields';

const RECORD = { id: 'org_1', display_name: 'Acme Holdings' };
const ORG_OBJECT = {
  name: 'sys_organization',
  fields: { display_name: { name: 'display_name', type: 'text', label: 'Organization name' } },
};
const OTHER_OBJECT = {
  name: 'sys_tenant',
  fields: { display_name: { name: 'display_name', type: 'text', label: 'Tenant name' } },
};
const RENAME = {
  name: 'rename_organization',
  label: 'Rename',
  type: 'script',
  target: '"ok"',
  locations: ['record_page'],
  params: [{ field: 'display_name', defaultFromRow: true }],
};

// Only the metadata fetch behind the alert's CTA is doubled.
let ctaAction: Record<string, unknown> = RENAME;
vi.mock('@object-ui/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/react')>();
  return { ...actual, useMetadataItem: () => ({ item: { actions: [ctaAction] } }) };
});

import { RecordContextProvider, ActionProvider } from '@object-ui/react';
import { RecordQuickActionsRenderer } from '../record-quick-actions';
import { RecordAlertRenderer } from '../record-alert';

/** The console runtime's object choice, on a page route that names none. */
const ROUTE_OBJECT = '';

function consoleParamHandler() {
  const resolved: any[] = [];
  const dispatched: any[] = [];
  const handler = vi.fn(async (params: any[], action: any) => {
    dispatched.push(action);
    const row = action?.params && !Array.isArray(action.params) ? action.params._rowRecord : undefined;
    const actionObject = typeof action?.objectName === 'string' && action.objectName ? action.objectName : undefined;
    resolved.push(
      resolveActionParams(params as any, {
        objectName: actionObject || ROUTE_OBJECT,
        objects: [ORG_OBJECT, OTHER_OBJECT] as any,
        fieldLabel: (_o, _f, fallback) => fallback,
        row,
      }),
    );
    return null;
  });
  return { handler, resolved, dispatched };
}

function mountQuickActions(handler: any, action: Record<string, unknown> = RENAME) {
  return render(
    // What a `dataSource` binding provides (`./recordBinding`): the bound
    // object and row, on a page whose route names no object.
    <RecordContextProvider objectName="sys_organization" recordId={RECORD.id} data={RECORD}>
      <ActionProvider onParamCollection={handler}>
        <RecordQuickActionsRenderer schema={{ actions: [action] } as any} />
      </ActionProvider>
    </RecordContextProvider>,
  );
}

function mountAlert(handler: any) {
  return render(
    <RecordContextProvider objectName="sys_organization" recordId={RECORD.id} data={RECORD}>
      <ActionProvider onParamCollection={handler}>
        <RecordAlertRenderer
          schema={{ properties: { title: 'Name pending review', action: { actionName: 'rename_organization', label: 'Rename' } } } as any}
        />
      </ActionProvider>
    </RecordContextProvider>,
  );
}

describe('record:quick_actions — the dispatch names the bound object (objectstack#43062)', () => {
  it('a field-backed param resolves to an input, prefilled from the row', async () => {
    const { handler, resolved, dispatched } = consoleParamHandler();
    mountQuickActions(handler);

    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));

    await waitFor(() => expect(handler).toHaveBeenCalledOnce());
    const [param] = resolved[0];
    expect(param.unresolvedField).toBeUndefined();
    expect(param).toMatchObject({ name: 'display_name', type: 'text', label: 'Organization name', defaultValue: 'Acme Holdings' });
    expect(dispatched[0].objectName).toBe('sys_organization');
  });

  it("an action's own objectName wins over the bound object", async () => {
    const { handler, resolved, dispatched } = consoleParamHandler();
    mountQuickActions(handler, { ...RENAME, objectName: 'sys_tenant' });

    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));

    await waitFor(() => expect(handler).toHaveBeenCalledOnce());
    expect(dispatched[0].objectName).toBe('sys_tenant');
    expect(resolved[0][0]).toMatchObject({ label: 'Tenant name', defaultValue: 'Acme Holdings' });
    expect(resolved[0][0].unresolvedField).toBeUndefined();
  });
});

describe('record:alert CTA — the dispatch names the bound object (objectstack#43062)', () => {
  it('a field-backed param resolves to an input, prefilled from the row', async () => {
    ctaAction = RENAME;
    const { handler, resolved, dispatched } = consoleParamHandler();
    mountAlert(handler);

    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));

    await waitFor(() => expect(handler).toHaveBeenCalledOnce());
    const [param] = resolved[0];
    expect(param.unresolvedField).toBeUndefined();
    expect(param).toMatchObject({ name: 'display_name', type: 'text', label: 'Organization name', defaultValue: 'Acme Holdings' });
    expect(dispatched[0].objectName).toBe('sys_organization');
  });

  it("an action's own objectName wins over the bound object", async () => {
    ctaAction = { ...RENAME, objectName: 'sys_tenant' };
    const { handler, resolved, dispatched } = consoleParamHandler();
    mountAlert(handler);

    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));

    await waitFor(() => expect(handler).toHaveBeenCalledOnce());
    expect(dispatched[0].objectName).toBe('sys_tenant');
    expect(resolved[0][0]).toMatchObject({ label: 'Tenant name', defaultValue: 'Acme Holdings' });
    ctaAction = RENAME;
  });
});
