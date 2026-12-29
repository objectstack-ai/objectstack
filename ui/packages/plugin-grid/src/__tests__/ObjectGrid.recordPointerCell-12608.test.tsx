/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectui#12608 — a `referenceVia` pointer column in the list grid draws the
 * record it names, not the record id.
 *
 * `sys_approval_request.record_id` is a `text` field declaring
 * `referenceVia: 'object_name'`: its value is a record id of the object the
 * row's `object_name` names. The grid asks `resolveRecordPointer`
 * (`@object-ui/fields`) per row and draws the pair with `RecordPointerCell`:
 *
 *   - readable   → the target object's icon + the record's name, linking to
 *                  the record through the host's `recordHref`; the raw id is
 *                  the tooltip;
 *   - unreadable → the object's label + "record unavailable", the raw id only
 *                  in the tooltip, never the id alone;
 *   - one `find` per target object for the whole page, not one per row.
 */
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';

import { ObjectGrid } from '../ObjectGrid';
import { registerAllFields, registerFieldRenderer, TextCellRenderer, type CellRendererProps } from '@object-ui/fields';
import { ActionProvider, RelatedRecordActionsProvider } from '@object-ui/react';
import { MePermissionsProvider } from '@object-ui/permissions';
import { I18nProvider } from '@object-ui/i18n';

registerAllFields();

const REQUEST_DEF = {
  name: 'sys_approval_request',
  label: 'Approval Request',
  fields: {
    process_name: { name: 'process_name', type: 'text', label: 'Source' },
    object_name: { name: 'object_name', type: 'text', label: 'Object' },
    record_id: { name: 'record_id', type: 'text', label: 'Record ID', referenceVia: 'object_name' },
  },
};

const OPPORTUNITY_DEF = {
  name: 'crm_opportunity',
  label: 'Opportunity',
  icon: 'briefcase',
  color: 'purple',
  nameField: 'name',
  fields: { name: { name: 'name', type: 'text', label: 'Name' } },
};

const OPPORTUNITIES = [
  { id: 'opp-1', name: 'Acme renewal' },
  { id: 'opp-2', name: 'Globex expansion' },
];

function makeDataSource() {
  const find = vi.fn(async (objectName: string, params?: any) => {
    if (objectName !== 'crm_opportunity') return { data: [] };
    const wanted: string[] = params?.$filter?.id?.$in ?? [];
    return { data: OPPORTUNITIES.filter((r) => wanted.includes(r.id)) };
  });
  const getObjectSchema = vi.fn(async (objectName: string) => {
    if (objectName === 'sys_approval_request') return REQUEST_DEF;
    if (objectName === 'crm_opportunity') return OPPORTUNITY_DEF;
    throw new Error('unknown object');
  });
  return { find, getObjectSchema, findOne: vi.fn() } as any;
}

function makeHost() {
  return {
    resolve: () => ({}),
    recordHref: (objectName: string, recordId: string | number) =>
      `/apps/crm/${objectName}/record/${encodeURIComponent(String(recordId))}`,
    openRecord: vi.fn(),
  } as any;
}

function renderGrid(rows: Array<Record<string, unknown>>, dataSource = makeDataSource()) {
  const schema: any = {
    type: 'object-grid' as const,
    objectName: 'sys_approval_request',
    columns: ['process_name', 'object_name', 'record_id'],
    data: { provider: 'value', items: rows },
  };
  const utils = render(
    <ActionProvider>
      <RelatedRecordActionsProvider value={makeHost()}>
        <ObjectGrid schema={schema} dataSource={dataSource} />
      </RelatedRecordActionsProvider>
    </ActionProvider>,
  );
  return { ...utils, dataSource };
}

describe('ObjectGrid — a referenceVia pointer cell draws the record it names (objectui#12608)', () => {
  it('renders the resolved record name with the object icon, linking to the record', async () => {
    const { container, dataSource } = renderGrid([
      { id: 'req-1', process_name: 'flow:opportunity_approval', object_name: 'crm_opportunity', record_id: 'opp-1' },
      { id: 'req-2', process_name: 'flow:opportunity_approval', object_name: 'crm_opportunity', record_id: 'opp-2' },
    ]);

    const link = await screen.findByRole('link', { name: 'Acme renewal' });
    expect(link).toHaveAttribute('href', '/apps/crm/crm_opportunity/record/opp-1');
    expect(await screen.findByRole('link', { name: 'Globex expansion' })).toHaveAttribute(
      'href',
      '/apps/crm/crm_opportunity/record/opp-2',
    );

    const cell = link.closest('[data-record-pointer="readable"]') as HTMLElement;
    expect(cell).not.toBeNull();
    // The tooltip is the whole name, never the id; the object's icon is drawn beside the name.
    expect(cell).toHaveAttribute('title', 'Acme renewal');
    expect(cell.querySelector('svg.lucide-briefcase')).not.toBeNull();
    // objectstack#35985 — drawn as the object's tile, in the object's colour.
    expect(cell.querySelector('[data-object-icon-tile]')).toHaveAttribute('data-object-icon-tile', 'purple');
    // The id is not printed as cell text anywhere.
    expect(screen.queryByText('opp-1')).toBeNull();

    // One read for the page's targets of one object, not one per row.
    const targetReads = dataSource.find.mock.calls.filter(([name]: [string]) => name === 'crm_opportunity');
    expect(targetReads).toHaveLength(1);
    expect(targetReads[0][1].$filter.id.$in.sort()).toEqual(['opp-1', 'opp-2']);
    expect(container.querySelectorAll('[data-record-pointer="readable"]')).toHaveLength(2);
  });

  it('renders the object label plus "record unavailable" for an unresolvable record, never the id alone', async () => {
    renderGrid([
      { id: 'req-3', process_name: 'flow:opportunity_approval', object_name: 'crm_opportunity', record_id: 'opp-gone' },
    ]);

    const unavailable = await screen.findByText('Opportunity · record unavailable');
    const cell = unavailable.closest('[data-record-pointer="unreadable"]') as HTMLElement;
    expect(cell).not.toBeNull();
    expect(cell).toHaveAttribute('title', 'opp-gone');
    expect(cell.querySelector('a')).toBeNull();
    expect(screen.queryByText('opp-gone')).toBeNull();
  });

  it('a half-addressed row keeps the stored text (control)', async () => {
    renderGrid([{ id: 'req-4', process_name: 'flow:x', object_name: '', record_id: 'loose-id' }]);
    await waitFor(() => expect(screen.getByText('loose-id')).toBeInTheDocument());
    expect(document.querySelector('[data-record-pointer]')).toBeNull();
  });
});

/**
 * objectstack#30209 row 3 — a record whose name field is a REFERENCE reads as
 * the referenced record's name. `sys_session` is named by `user_id`, a lookup
 * that stores a user id: read without `$expand` the name ladder printed that
 * id, so every sign-in row of the audit list read `05bdsJ9C…` where its update
 * rows read "Dev Admin". The read now expands that one field, and only it.
 */
describe('ObjectGrid — a pointer cell names a record whose name field is a lookup (objectstack#30209)', () => {
  const AUDIT_DEF = {
    name: 'sys_audit_log',
    label: 'Audit Log',
    fields: {
      action: { name: 'action', type: 'text', label: 'Action' },
      object_name: { name: 'object_name', type: 'text', label: 'Object' },
      record_id: { name: 'record_id', type: 'text', label: 'Record', referenceVia: 'object_name' },
    },
  };
  const SESSION_DEF = {
    name: 'sys_session',
    label: 'Session',
    nameField: 'user_id',
    fields: {
      user_id: { name: 'user_id', type: 'lookup', reference: 'sys_user', label: 'User' },
      ip_address: { name: 'ip_address', type: 'text', label: 'IP' },
      device: { name: 'device', type: 'lookup', reference: 'sys_device', label: 'Device' },
    },
  };

  function sessionSource() {
    const find = vi.fn(async (objectName: string, params?: any) => {
      if (objectName !== 'sys_session') return { data: [] };
      const expanded = Array.isArray(params?.$expand) && params.$expand.includes('user_id');
      return {
        data: [{ id: 'ses-1', user_id: expanded ? { id: 'u-1', name: 'Dev Admin' } : 'u-1', ip_address: '10.0.0.1' }],
      };
    });
    const getObjectSchema = vi.fn(async (objectName: string) => {
      if (objectName === 'sys_audit_log') return AUDIT_DEF;
      if (objectName === 'sys_session') return SESSION_DEF;
      if (objectName === 'crm_opportunity') return OPPORTUNITY_DEF;
      throw new Error('unknown object');
    });
    return { find, getObjectSchema, findOne: vi.fn() } as any;
  }

  function renderAudit(rows: Array<Record<string, unknown>>, dataSource: any) {
    const schema: any = {
      type: 'object-grid' as const,
      objectName: 'sys_audit_log',
      columns: ['action', 'object_name', 'record_id'],
      data: { provider: 'value', items: rows },
    };
    return render(
      <ActionProvider>
        <RelatedRecordActionsProvider value={makeHost()}>
          <ObjectGrid schema={schema} dataSource={dataSource} />
        </RelatedRecordActionsProvider>
      </ActionProvider>,
    );
  }

  it("draws the session's user name, not the user id it stores, and expands only the name field", async () => {
    const dataSource = sessionSource();
    renderAudit([{ id: 'a-1', action: 'login', object_name: 'sys_session', record_id: 'ses-1' }], dataSource);

    expect(await screen.findByRole('link', { name: 'Dev Admin' })).toHaveAttribute(
      'href',
      '/apps/crm/sys_session/record/ses-1',
    );
    expect(screen.queryByText('u-1')).toBeNull();
    const reads = dataSource.find.mock.calls.filter(([name]: [string]) => name === 'sys_session');
    expect(reads).toHaveLength(1);
    // The other lookup on the object is not expanded: no cell shows it.
    expect(reads[0][1].$expand).toEqual(['user_id']);
  });

  it('a record named by a text field is read without an `$expand` (control)', async () => {
    const dataSource = sessionSource();
    dataSource.find.mockImplementation(async (objectName: string, params?: any) =>
      objectName === 'crm_opportunity'
        ? { data: OPPORTUNITIES.filter((r) => (params?.$filter?.id?.$in ?? []).includes(r.id)) }
        : { data: [] },
    );
    renderAudit([{ id: 'a-2', action: 'update', object_name: 'crm_opportunity', record_id: 'opp-1' }], dataSource);

    await screen.findByRole('link', { name: 'Acme renewal' });
    const reads = dataSource.find.mock.calls.filter(([name]: [string]) => name === 'crm_opportunity');
    expect(reads).toHaveLength(1);
    expect(reads[0][1]).not.toHaveProperty('$expand');
  });
});

/**
 * A pointer to an object the viewer has no read path to is drawn without a
 * record read. The audit log names `sys_jwks` rows (the signing key minted at
 * first sign-in); that object declares `enable.apiEnabled: false`, so its
 * effective operation set is empty and `GET /data/sys_jwks` answers
 * `404 OBJECT_API_DISABLED` — the cell used to send that read on every visit
 * and draw "record unavailable". The same holds for an object the policy
 * denies `read` on. A readable object on the same page is still batched.
 */
describe('ObjectGrid — a pointer to an object the viewer cannot read sends no record read', () => {
  const AUDIT_DEF = {
    name: 'sys_audit_log',
    label: 'Audit Log',
    fields: {
      action: { name: 'action', type: 'text', label: 'Action' },
      object_name: { name: 'object_name', type: 'text', label: 'Object' },
      record_id: { name: 'record_id', type: 'text', label: 'Record', referenceVia: 'object_name' },
    },
  };
  const JWKS_DEF = { name: 'sys_jwks', label: 'JWKS Key', icon: 'key', fields: { id: { name: 'id', type: 'text' } } };
  const SECRET_DEF = { name: 'hr_salary', label: 'Salary', fields: { name: { name: 'name', type: 'text' } } };

  function source() {
    const find = vi.fn(async (objectName: string, params?: any) => {
      if (objectName !== 'crm_opportunity') return { data: [] };
      const wanted: string[] = params?.$filter?.id?.$in ?? [];
      return { data: OPPORTUNITIES.filter((r) => wanted.includes(r.id)) };
    });
    const getObjectSchema = vi.fn(async (objectName: string) => {
      if (objectName === 'sys_audit_log') return AUDIT_DEF;
      if (objectName === 'sys_jwks') return JWKS_DEF;
      if (objectName === 'hr_salary') return SECRET_DEF;
      if (objectName === 'crm_opportunity') return OPPORTUNITY_DEF;
      throw new Error('unknown object');
    });
    return { find, getObjectSchema, findOne: vi.fn() } as any;
  }

  // The served shape of `/auth/me/permissions` for the dev admin on a fresh
  // install: `sys_jwks` is readable by grant but serves no operation.
  const PERMISSIONS: any = {
    authenticated: true,
    userId: 'u-admin',
    positions: [],
    permissionSets: [],
    objects: {
      '*': { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true, viewAllRecords: true },
      sys_jwks: { allowRead: true, apiOperations: [] },
      hr_salary: { allowRead: false },
      crm_opportunity: { allowRead: true, apiOperations: ['get', 'list'] },
    },
    fields: {},
  };

  function renderAudit(rows: Array<Record<string, unknown>>, dataSource: any) {
    const schema: any = {
      type: 'object-grid' as const,
      objectName: 'sys_audit_log',
      columns: ['action', 'object_name', 'record_id'],
      data: { provider: 'value', items: rows },
    };
    return render(
      <MePermissionsProvider initialPermissions={PERMISSIONS}>
        <ActionProvider>
          <RelatedRecordActionsProvider value={makeHost()}>
            <ObjectGrid schema={schema} dataSource={dataSource} />
          </RelatedRecordActionsProvider>
        </ActionProvider>
      </MePermissionsProvider>,
    );
  }

  it('draws the object label, sends no read for a no-route or unreadable object, and still batches a readable one', async () => {
    const dataSource = source();
    const { container } = renderAudit(
      [
        { id: 'a-1', action: 'create', object_name: 'sys_jwks', record_id: 'kid-1' },
        { id: 'a-2', action: 'update', object_name: 'hr_salary', record_id: 'sal-1' },
        { id: 'a-3', action: 'update', object_name: 'crm_opportunity', record_id: 'opp-1' },
        { id: 'a-4', action: 'update', object_name: 'crm_opportunity', record_id: 'opp-2' },
      ],
      dataSource,
    );

    await screen.findByRole('link', { name: 'Acme renewal' });
    await screen.findByRole('link', { name: 'Globex expansion' });

    const jwks = await screen.findByText('JWKS Key');
    const jwksCell = jwks.closest('[data-record-pointer="unreached"]') as HTMLElement;
    expect(jwksCell).not.toBeNull();
    expect(jwksCell).toHaveAttribute('title', 'kid-1');
    expect(jwksCell.querySelector('a')).toBeNull();
    expect(jwksCell.querySelector('svg.lucide-key')).not.toBeNull();

    const salary = await screen.findByText('Salary');
    expect(salary.closest('[data-record-pointer="unreached"]')).toHaveAttribute('title', 'sal-1');

    expect(container.querySelector('[data-record-pointer="unreadable"]')).toBeNull();
    expect(screen.queryByText(/record unavailable/)).toBeNull();

    const readObjects = dataSource.find.mock.calls.map(([name]: [string]) => name);
    expect(readObjects).not.toContain('sys_jwks');
    expect(readObjects).not.toContain('hr_salary');
    const targetReads = dataSource.find.mock.calls.filter(([name]: [string]) => name === 'crm_opportunity');
    expect(targetReads).toHaveLength(1);
    expect(targetReads[0][1].$filter.id.$in.sort()).toEqual(['opp-1', 'opp-2']);
  });
});

/**
 * objectstack#41947 — a record whose declared name field carries a `widget`
 * face is titled THROUGH that face, the rule the phone card title follows
 * (`titleFieldDrawsWidgetFace`, shared). An import job is titled by
 * `object_name` (an object api name, `widget: 'object-ref'`) and a setting by
 * `key` (`widget: 'setting-ref'`, read with the row's `namespace`); printed as
 * stored, the audit log read `showcase_task` and `fiscal_year_start`.
 *
 * The faces here are stand-ins registered under the real widget keys (the
 * console's own faces are pinned with the real ones in app-shell's
 * `WidgetRefCellFaces-12613.test.tsx`): what this file holds is that the cell
 * asks the face, hands it the row, and keeps its own link around it.
 */
describe('ObjectGrid — a pointer cell titles a record through its name field face (objectstack#41947)', () => {
  const OBJECT_LABELS: Record<string, string> = { showcase_task: 'Task' };
  const SETTING_LABELS: Record<string, string> = { 'localization.fiscal_year_start': 'Fiscal year start' };
  function ObjectFace({ value }: CellRendererProps) {
    return <span data-face="object-ref">{OBJECT_LABELS[String(value)] ?? String(value)}</span>;
  }
  function SettingFace({ value, dependentValues }: CellRendererProps) {
    const address = `${String(dependentValues?.namespace ?? '')}.${String(value)}`;
    return <span data-face="setting-ref">{SETTING_LABELS[address] ?? String(value)}</span>;
  }
  beforeAll(() => {
    registerFieldRenderer('object-ref', ObjectFace);
    registerFieldRenderer('setting-ref', SettingFace);
  });
  afterAll(() => {
    registerFieldRenderer('object-ref', TextCellRenderer);
    registerFieldRenderer('setting-ref', TextCellRenderer);
  });

  const AUDIT_DEF = {
    name: 'sys_audit_log',
    label: 'Audit Log',
    fields: {
      action: { name: 'action', type: 'text', label: 'Action' },
      object_name: { name: 'object_name', type: 'text', label: 'Object' },
      record_id: { name: 'record_id', type: 'text', label: 'Record', referenceVia: 'object_name' },
    },
  };
  const IMPORT_JOB_DEF = {
    name: 'sys_import_job',
    label: 'Import Job',
    icon: 'upload',
    nameField: 'object_name',
    fields: { object_name: { name: 'object_name', type: 'text', label: 'Object', widget: 'object-ref' } },
  };
  const SETTING_DEF = {
    name: 'sys_setting',
    label: 'Setting',
    icon: 'sliders',
    nameField: 'key',
    fields: {
      namespace: { name: 'namespace', type: 'text', label: 'Namespace' },
      key: { name: 'key', type: 'text', label: 'Key', widget: 'setting-ref', dependsOn: ['namespace'] },
    },
  };
  const ROWS: Record<string, Array<Record<string, unknown>>> = {
    sys_import_job: [
      { id: 'job-1', object_name: 'showcase_task' },
      // A job whose name value the row lacks: the ladder's next rung titles it.
      { id: 'job-2', object_name: '' },
    ],
    sys_setting: [{ id: 'set-1', namespace: 'localization', key: 'fiscal_year_start' }],
  };

  function source() {
    const find = vi.fn(async (objectName: string, params?: any) => {
      const wanted: string[] = params?.$filter?.id?.$in ?? [];
      return { data: (ROWS[objectName] ?? []).filter((r) => wanted.includes(String(r.id))) };
    });
    const getObjectSchema = vi.fn(async (objectName: string) => {
      if (objectName === 'sys_audit_log') return AUDIT_DEF;
      if (objectName === 'sys_import_job') return IMPORT_JOB_DEF;
      if (objectName === 'sys_setting') return SETTING_DEF;
      if (objectName === 'crm_opportunity') return OPPORTUNITY_DEF;
      throw new Error('unknown object');
    });
    return { find, getObjectSchema, findOne: vi.fn() } as any;
  }

  function renderAudit(rows: Array<Record<string, unknown>>, dataSource: any) {
    const schema: any = {
      type: 'object-grid' as const,
      objectName: 'sys_audit_log',
      columns: ['action', 'object_name', 'record_id'],
      data: { provider: 'value', items: rows },
    };
    return render(
      <ActionProvider>
        <RelatedRecordActionsProvider value={makeHost()}>
          <ObjectGrid schema={schema} dataSource={dataSource} />
        </RelatedRecordActionsProvider>
      </ActionProvider>,
    );
  }

  it("an import-job row reads the target object's label, inside the link to the job", async () => {
    renderAudit([{ id: 'a-1', action: 'create', object_name: 'sys_import_job', record_id: 'job-1' }], source());

    const link = await screen.findByRole('link', { name: 'Task' });
    expect(link).toHaveAttribute('href', '/apps/crm/sys_import_job/record/job-1');
    expect(link.querySelector('[data-face="object-ref"]')).not.toBeNull();
    expect(screen.queryByText('showcase_task')).toBeNull();
  });

  it("a Config Change row reads the setting's label, the face handed the row's namespace", async () => {
    renderAudit([{ id: 'a-2', action: 'config_change', object_name: 'sys_setting', record_id: 'set-1' }], source());

    const link = await screen.findByRole('link', { name: 'Fiscal year start' });
    expect(link).toHaveAttribute('href', '/apps/crm/sys_setting/record/set-1');
    expect(screen.queryByText('fiscal_year_start')).toBeNull();
  });

  it('a name field with no value keeps the ladder, and a plain text name field never asks a face (controls)', async () => {
    const dataSource = source();
    dataSource.find.mockImplementation(async (objectName: string, params?: any) => {
      const wanted: string[] = params?.$filter?.id?.$in ?? [];
      if (objectName === 'crm_opportunity') return { data: OPPORTUNITIES.filter((r) => wanted.includes(r.id)) };
      return { data: (ROWS[objectName] ?? []).filter((r) => wanted.includes(String(r.id))) };
    });
    const { container } = renderAudit(
      [
        { id: 'a-3', action: 'create', object_name: 'sys_import_job', record_id: 'job-2' },
        { id: 'a-4', action: 'update', object_name: 'crm_opportunity', record_id: 'opp-1' },
      ],
      dataSource,
    );

    await screen.findByRole('link', { name: 'Acme renewal' });
    await waitFor(() => expect(container.querySelectorAll('[data-record-pointer="readable"]')).toHaveLength(2));
    expect(container.querySelector('[data-face]')).toBeNull();
  });
});

/**
 * objectstack#45507 — a record whose declared name field is a CHOICE is named
 * by the option's label in the reader's language, the rule the phone card title
 * follows (`titleFieldStoresOptionCode`, shared), never by the stored code.
 */
describe('ObjectGrid — a pointer cell names a record by the label of its choice name field (objectstack#45507)', () => {
  const OPTIONS = [
    { value: 'plan', label: 'The Plan' },
    { value: 'actuals', label: 'The Actuals' },
  ];
  const planDef = (key: Record<string, unknown>) => ({
    name: 'erp_plan',
    label: 'Planning',
    icon: 'calendar',
    nameField: 'key',
    fields: { key: { name: 'key', label: 'Key', options: OPTIONS, ...key } },
  });

  function renderPointer(key: Record<string, unknown>, stored: unknown, language?: string) {
    const dataSource: any = {
      find: vi.fn(async (objectName: string) => ({ data: objectName === 'erp_plan' ? [{ id: 'p-1', key: stored }] : [] })),
      getObjectSchema: vi.fn(async (objectName: string) => (objectName === 'erp_plan' ? planDef(key) : REQUEST_DEF)),
      findOne: vi.fn(),
    };
    const schema: any = {
      type: 'object-grid' as const,
      objectName: 'sys_approval_request',
      columns: ['process_name', 'object_name', 'record_id'],
      data: {
        provider: 'value',
        items: [{ id: 'req-1', process_name: 'flow:plan_approval', object_name: 'erp_plan', record_id: 'p-1' }],
      },
    };
    const grid = (
      <ActionProvider>
        <RelatedRecordActionsProvider value={makeHost()}>
          <ObjectGrid schema={schema} dataSource={dataSource} />
        </RelatedRecordActionsProvider>
      </ActionProvider>
    );
    // The app's own bundle, under the keys `useObjectLabel` reads an option's label by.
    const resources = { zh: { erp: { objects: {}, fieldOptions: { erp_plan: { key: { plan: '计划' } } } } } };
    return render(language === undefined ? grid : (
      <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false, resources }}>{grid}</I18nProvider>
    ));
  }

  it.each([
    ['select', { type: 'select' }, 'plan', 'The Plan'],
    ['multiselect', { type: 'multiselect' }, ['plan', 'actuals'], /^The Plan\s*The Actuals$/],
    ['text with an options list', { type: 'text' }, 'plan', 'The Plan'],
  ])('a %s name field reads its label, inside the one link to the record', async (_kind, key, stored, name) => {
    renderPointer(key, stored);
    const link = await screen.findByRole('link', { name });
    expect(link).toHaveAttribute('href', '/apps/crm/erp_plan/record/p-1');
    expect(link.querySelector('a')).toBeNull();
    expect(screen.queryByText('plan')).toBeNull();
  });

  it("the label is the one of the reader's language", async () => {
    renderPointer({ type: 'select' }, 'plan', 'zh');
    await waitFor(() =>
      expect(screen.getByRole('link', { name: '计划' })).toHaveAttribute('href', '/apps/crm/erp_plan/record/p-1'));
  });

  it('CONTROL: a text name field whose format draws a link keeps its stored text', async () => {
    renderPointer({ type: 'text', format: 'email' }, 'plan@example.com');
    const link = await screen.findByRole('link', { name: 'plan@example.com' });
    expect(link.children).toHaveLength(0);
  });
});
