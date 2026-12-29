/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A related list's Import on the record page (objectstack#42538): when the
 * bridge offers it, what the wizard opens with, and the refresh after it.
 *
 * It is offered where the child object's list page offers Import (the
 * `listImport` row: `userActions.import`, the effective API operations, the
 * create grant), with the import predicates bound to the PARENT record, and
 * only where an imported row would carry the link.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup, act, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import React from 'react';

let principal: Record<string, boolean> = {};
let apiOperations: string[] | undefined;
let deniedFields: string[] = [];

vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  return {
    ...actual,
    usePermissions: () => ({
      isLoaded: true,
      getObjectApiOperations: () => apiOperations,
      can: (_name: string, action: string) => principal[action] ?? true,
      checkField: (_name: string, field: string) => !deniedFields.includes(field),
    }),
  };
});

const wizard = vi.hoisted(() => ({ props: null as any }));
vi.mock('@object-ui/plugin-grid', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ImportWizard: (props: any) => {
    wizard.props = props;
    return <div data-testid="import-wizard" />;
  },
}));

// The wizard is lazy and its mock inherits the real package: load it with the
// file, not inside a test's one-second wait.
import '@object-ui/plugin-grid';
import { RelatedRecordActionsBridge } from '../RelatedRecordActionsBridge';
import { withDetailWritesWithheld } from '../recordEditState';
import { useRelatedRecordActions, type RelatedRecordHandlers, type ResolveRelatedRecordActionsInput } from '@object-ui/react';

const PARENT_FIELDS = {
  name: { type: 'text' },
  code: { type: 'autonumber' },
  tax_id: { type: 'text', unique: true },
  industry: { type: 'text' },
  frozen: { type: 'boolean' },
};
const ACCOUNT = { name: 'account', nameField: 'name', fields: PARENT_FIELDS };
const PARENT = { id: 'acc_1', name: 'Acme', code: 'ACC-0001', tax_id: '91-1', industry: 'Retail', frozen: false };

const contact = (over: Record<string, unknown> = {}, fields: Record<string, unknown> = {}) => ({
  name: 'contact',
  label: 'Contact',
  managedBy: 'platform',
  fields: {
    name: { type: 'text', label: 'Name', required: true },
    account: { type: 'lookup', label: 'Account', reference: 'account', required: true },
    ...fields,
  },
  ...over,
});

function mount(child: object, opts: { parent?: object; input?: Partial<ResolveRelatedRecordActionsInput>; serve?: any } = {}) {
  let handlers: RelatedRecordHandlers = {};
  function Probe() {
    handlers = useRelatedRecordActions()?.resolve({
      objectName: 'contact', relationshipField: 'account', parentId: 'acc_1', ...opts.input,
    }) ?? {};
    return null;
  }
  render(
    <MemoryRouter>
      <RelatedRecordActionsBridge
        appName="crm"
        objects={[ACCOUNT, child]}
        dataSource={{}}
        parentObjectName="account"
        parentRecordId="acc_1"
        parentTitle="Acme"
        parentRecord={{ ...PARENT, ...opts.parent }}
        parentObjectFields={PARENT_FIELDS}
        serve={opts.serve}
      >
        <Probe />
      </RelatedRecordActionsBridge>
    </MemoryRouter>,
  );
  return () => handlers;
}

const offered = (...args: Parameters<typeof mount>) => typeof mount(...args)().onImport === 'function';

beforeEach(() => {
  principal = {};
  apiOperations = undefined;
  deniedFields = [];
  wizard.props = null;
});
afterEach(() => cleanup());

describe('when a related list offers Import (objectstack#42538)', () => {
  it('offers it where the child object allows import', () => {
    expect(offered(contact())).toBe(true);
  });

  it('follows `userActions.import`, not `create`', () => {
    expect(offered(contact({ userActions: { import: false } }))).toBe(false);
    cleanup();
    const handlers = mount(contact({ userActions: { create: false } }))();
    expect(handlers.onImport).toBeTypeOf('function');
    expect(handlers.onCreate).toBeUndefined();
  });

  it('follows the caller’s create grant and the effective API operations', () => {
    principal = { create: false };
    expect(offered(contact())).toBe(false);
    cleanup();
    principal = {};
    apiOperations = ['list', 'get', 'create'];
    expect(offered(contact())).toBe(false);
  });

  it('binds the import predicates to the parent record', () => {
    const child = contact({
      userActions: { import: { enabled: true, visibleWhen: "record.industry == 'Retail'", disabledWhen: 'record.frozen == true' } },
    });
    expect(mount(child)()).toMatchObject({ onImport: expect.any(Function) });
    cleanup();
    expect(mount(child, { parent: { frozen: true } })()).toMatchObject({ onImport: expect.any(Function), importDisabled: true });
    cleanup();
    expect(offered(child, { parent: { industry: 'Banking' } })).toBe(false);
  });

  it('an unevaluable `visibleWhen` hides it, an unevaluable `disabledWhen` leaves it live', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(offered(contact({ userActions: { import: { enabled: true, visibleWhen: 'nope(' } } }))).toBe(false);
    cleanup();
    const handlers = mount(contact({ userActions: { import: { enabled: true, disabledWhen: 'nope(' } } }))();
    expect(handlers.onImport).toBeTypeOf('function');
    expect(handlers.importDisabled).toBeUndefined();
  });

  it('withholds it where the link would not be saved, as New is', () => {
    const readonlyLink = contact({}, { account: { type: 'lookup', reference: 'account', readonly: true } });
    const handlers = mount(readonlyLink)();
    expect(handlers.onImport).toBeUndefined();
    expect(handlers.onCreate).toBeUndefined();
    cleanup();
    deniedFields = ['account'];
    expect(offered(contact())).toBe(false);
  });

  it('withholds it with no parent to link to', () => {
    expect(offered(contact(), { input: { parentId: null } })).toBe(false);
    cleanup();
    expect(offered(contact(), { input: { relationshipField: undefined } })).toBe(false);
  });

  it('withholds it on a reference that stores something other than the parent’s id', () => {
    expect(offered(contact(), { input: { parentId: 'Acme' } })).toBe(false);
  });

  it('withholds it on the lines of a locked record', () => {
    const serve = (bridge: any) => withDetailWritesWithheld(bridge, () => true);
    expect(offered(contact(), { serve })).toBe(false);
  });
});

describe('the wizard a related list opens (objectstack#42538)', () => {
  const openWizard = async (...args: Parameters<typeof mount>) => {
    const handlers = mount(...args);
    act(() => handlers().onImport!());
    await screen.findByTestId('import-wizard');
    return wizard.props;
  };

  it('fixes the parent, by every text the import door matches it by', async () => {
    const props = await openWizard(contact());
    expect(props).toMatchObject({ objectName: 'contact', objectLabel: 'Contact', open: true });
    expect(props.fields.map((f: { name: string }) => f.name)).toEqual(['name', 'account']);
    expect(props.fixedValues).toEqual([
      { field: 'account', value: 'acc_1', label: 'Acme', accepts: ['Acme', 'ACC-0001', '91-1'] },
    ]);
    // Every write mode, and no door that would save a mapping without the parent.
    expect(props.writeModes).toBeUndefined();
    expect(props.onSaveSharedMapping).toBeUndefined();
  });

  it('offers only new records on a relationship that holds a list of parents', async () => {
    const props = await openWizard(contact({}, { account: { type: 'lookup', reference: 'account', multiple: true } }));
    expect(props.writeModes).toEqual(['insert']);
  });

  it('fixes both halves of a record pointer, and takes only the stored id for it', async () => {
    const child = contact({}, {
      record_id: { type: 'text', referenceVia: 'record_object' }, record_object: { type: 'text' },
    });
    const props = await openWizard(child, {
      input: { relationshipField: 'record_id', filter: { record_object: 'account' } as never },
    });
    expect(props.fixedValues).toEqual([
      { field: 'record_id', value: 'acc_1', label: 'Acme' }, { field: 'record_object', value: 'account' },
    ]);
    cleanup();
    // A list that does not say which object it points at could only write half the pair.
    expect(offered(child, { input: { relationshipField: 'record_id' } })).toBe(false);
  });

  it('refetches the child’s lists when the import ends, and closes on request', async () => {
    const changed = vi.fn();
    window.addEventListener('objectui:related-changed', changed);
    const props = await openWizard(contact());
    act(() => props.onComplete({ totalRows: 2, importedRows: 2, skippedRows: 0, errors: [] }));
    expect(changed).toHaveBeenCalledTimes(1);
    expect((changed.mock.calls[0][0] as CustomEvent).detail).toMatchObject({ objectName: 'contact' });
    act(() => props.onOpenChange(false));
    await waitFor(() => expect(screen.queryByTestId('import-wizard')).not.toBeInTheDocument());
    window.removeEventListener('objectui:related-changed', changed);
  });
});
