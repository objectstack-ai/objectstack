/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectui#12613 — the console's faces for `@object-ui/fields`' widget-hinted
 * reference keys name what the stored value references.
 *
 * Every case carries its control:
 *   - nothing is read per cell — each case counts the calls;
 *   - a record recipient is read by its EXACT id, so one past the picker's
 *     500-row candidate page is still named, with the fields the viewer may
 *     not read left out of its label;
 *   - a value nothing could name draws muted, never blank, and a face that
 *     could not ask (no row, no data source) draws the text it drew before;
 *   - the registration case goes through the REAL key a declared widget
 *     resolves to, so a face that is registered under the wrong key, or not at
 *     all, fails here rather than in a browser.
 */

import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MetadataCtx, SchemaRendererProvider, type MetadataContextValue } from '@object-ui/react';
import { PermissionProvider } from '@object-ui/permissions';
import type { ObjectPermissionConfig } from '@object-ui/types';
import { getCellRenderer, resolveCellRendererType, type CellRendererProps } from '@object-ui/fields';
// The faces are what the registration loads lazily; imported at module scope
// so the lazy factory below resolves at once (AGENTS.md, flaky-test rule).
import { JobRefCellFace, ObjectRefCellFace, QueueRefCellFace, RecipientCellFace, RecipientKindCellFace, SettingRefCellFace } from '../WidgetRefCellFaces';
import { JobRefCell, ObjectRefCell, QueueRefCell, RecipientCell, RecipientKindCell, SettingRefCell } from '../widget-ref-cell-renderers';
import { RecordPointerCell } from '@object-ui/plugin-grid';
import { RelatedRecordActionsProvider } from '@object-ui/react';
import { createI18n, I18nProvider, transformSpecTranslations } from '@object-ui/i18n';

afterEach(() => cleanup());

const POSITIONS = [
  { name: 'sales_manager', label: 'Sales Manager' },
  { name: 'eu_sales_lead', label: 'EU Sales Lead' },
];

/** The registered objects, as the metadata store lists them: full definitions. */
const OBJECTS = [
  { name: 'crm_account', label: 'Account', icon: 'building' },
  { name: 'crm_contact', label: 'Contact' },
];

/** A metadata store answering `ensureType(type)` from `byType`. */
function metadataStore(
  byType: Record<string, unknown[]> = { position: POSITIONS, object: OBJECTS },
): MetadataContextValue & { ensureType: ReturnType<typeof vi.fn> } {
  return {
    apps: [], objects: [], dashboards: [], reports: [], pages: [],
    loading: false, error: null,
    refresh: async () => {}, invalidate: () => {},
    ensureType: vi.fn(async (type: string) => byType[type] ?? []),
    getItem: async () => null,
    getItemsByType: () => [],
  } as any;
}

/**
 * Six hundred users, and a `find` that answers the way the server does: an
 * `$in` over ids returns exactly those rows, and the picker's candidate query
 * (`$top: 500`, by name) returns only the first 500 — which `usr_550` is not in.
 */
const USERS = Array.from({ length: 600 }, (_, i) => ({
  id: `usr_${i}`,
  name: `User ${String(i).padStart(3, '0')}`,
  email: `user${i}@example.com`,
}));
function directorySource() {
  return {
    find: vi.fn(async (object: string, params: any) => {
      const rows = object === 'sys_user' ? USERS : object === 'sys_team' ? [{ id: 'team_eu', name: 'EU Sales' }] : [];
      const ids: string[] | undefined = params?.$filter?.id?.$in;
      return { data: ids ? rows.filter((r) => ids.includes(r.id)) : rows.slice(0, params?.$top ?? rows.length) };
    }),
  };
}

interface CellCase {
  value: unknown;
  dependentValues?: Record<string, unknown>;
}

function renderFaces(
  Face: React.FC<CellRendererProps>,
  cells: CellCase[],
  { dataSource, store }: { dataSource?: any; store?: MetadataContextValue | null } = {},
) {
  const body = (
    <SchemaRendererProvider dataSource={dataSource ?? null}>
      {cells.map((c, i) => (
        <div key={i} data-testid={`cell-${i}`}>
          <Face value={c.value} field={{ name: 'f', type: 'text' } as any} dependentValues={c.dependentValues} />
        </div>
      ))}
    </SchemaRendererProvider>
  );
  return render(store ? <MetadataCtx.Provider value={store}>{body}</MetadataCtx.Provider> : body);
}

const cell = (i: number) => screen.getByTestId(`cell-${i}`);
const unresolvedMark = (i: number) => cell(i).querySelector('[data-slot="unresolved-reference"]');

describe('objectui#12613 — the registered faces, through the key a declared widget resolves to', () => {
  it('registers the faces under the widget keys', () => {
    expect(getCellRenderer(resolveCellRendererType({ type: 'text', widget: 'object-ref' }))).toBe(ObjectRefCell);
    expect(getCellRenderer(resolveCellRendererType({ type: 'text', widget: 'recipient-picker' }))).toBe(RecipientCell);
    expect(getCellRenderer(resolveCellRendererType({ type: 'text', widget: 'queue-ref' }))).toBe(QueueRefCell);
  });

  it('a rule with recipient `sales_manager` renders "Sales Manager", and its object renders "Account"', async () => {
    const store = metadataStore();
    const ds = { find: vi.fn() };
    const ObjectCell = getCellRenderer(resolveCellRendererType({ type: 'text', widget: 'object-ref' }));
    const Recipient = getCellRenderer(resolveCellRendererType({ type: 'text', widget: 'recipient-picker' }));
    const row = { object_name: 'crm_account', recipient_type: 'position', recipient_id: 'sales_manager' };
    render(
      <MetadataCtx.Provider value={store}>
        <SchemaRendererProvider dataSource={ds as any}>
          <div data-testid="object">
            <ObjectCell value={row.object_name} field={{ name: 'object_name', type: 'object-ref' } as any} dependentValues={row} />
          </div>
          <div data-testid="recipient">
            <Recipient value={row.recipient_id} field={{ name: 'recipient_id', type: 'recipient-picker' } as any} dependentValues={row} />
          </div>
        </SchemaRendererProvider>
      </MetadataCtx.Provider>,
    );

    await waitFor(() => expect(screen.getByTestId('recipient')).toHaveTextContent('Sales Manager'));
    await waitFor(() => expect(screen.getByTestId('object')).toHaveTextContent('Account'));
    expect(screen.getByTestId('object').querySelector('[title]')?.getAttribute('title')).toBe('Account');
  });
});

describe('objectui#12613 — the `object-ref` face', () => {
  it("draws the object's icon and label, with the label in the tooltip, from ONE store read", async () => {
    const store = metadataStore();
    renderFaces(ObjectRefCellFace, [{ value: 'crm_account' }, { value: 'crm_contact' }, { value: 'crm_account' }], {
      dataSource: { find: vi.fn() },
      store,
    });

    await waitFor(() => expect(cell(0)).toHaveTextContent('Account'));
    expect(cell(0)).not.toHaveTextContent('crm_account');
    expect(cell(0).querySelector('[title]')?.getAttribute('title')).toBe('Account');
    expect(cell(1)).toHaveTextContent('Contact');
    expect(cell(2)).toHaveTextContent('Account');
    // The icon the object declares, and the database glyph for one that names
    // none — the console's navigation draws an object the same way.
    await waitFor(() => expect(cell(0).querySelector('svg.lucide-building')).not.toBeNull());
    await waitFor(() => expect(cell(1).querySelector('svg.lucide-database')).not.toBeNull());
    expect(cell(1).querySelector('svg.lucide-building'), 'the icon is the object\'s own').toBeNull();
    expect(store.ensureType, 'one object-list read for every row, not one per cell').toHaveBeenCalledTimes(1);
    expect(store.ensureType).toHaveBeenCalledWith('object');
  });

  it('draws a name the store does not list as the raw value, muted — never blank', async () => {
    renderFaces(ObjectRefCellFace, [{ value: 'crm_account' }, { value: 'crm_retired' }], {
      dataSource: { find: vi.fn() },
      store: metadataStore(),
    });

    await waitFor(() => expect(cell(0)).toHaveTextContent('Account'));
    await waitFor(() => expect(unresolvedMark(1), 'the unknown name wears the unresolved mark').not.toBeNull());
    expect(cell(1)).toHaveTextContent('crm_retired');
    expect(unresolvedMark(0), 'the resolved one does not').toBeNull();
  });

  it('draws the stored text exactly as before outside a metadata store', () => {
    renderFaces(ObjectRefCellFace, [{ value: 'crm_account' }], { dataSource: { find: vi.fn() } });
    expect(cell(0)).toHaveTextContent('crm_account');
    expect(unresolvedMark(0)).toBeNull();
  });
});

describe('objectui#12613 — the `recipient-picker` face', () => {
  it('names position recipients through the registry, with one store read', async () => {
    const store = metadataStore();
    renderFaces(
      RecipientCellFace,
      [
        { value: 'sales_manager', dependentValues: { recipient_type: 'position' } },
        { value: 'eu_sales_lead', dependentValues: { recipient_type: 'position' } },
      ],
      { dataSource: { find: vi.fn() }, store },
    );

    await waitFor(() => expect(cell(0)).toHaveTextContent('Sales Manager'));
    expect(cell(0)).not.toHaveTextContent('sales_manager');
    expect(cell(1)).toHaveTextContent('EU Sales Lead');
    expect(store.ensureType).toHaveBeenCalledTimes(1);
    expect(store.ensureType).toHaveBeenCalledWith('position');
  });

  it('names record recipients by EXACT id — one past the first 500 candidates too — with one `$in` query per kind', async () => {
    const ds = directorySource();
    renderFaces(
      RecipientCellFace,
      [
        // Not in the picker's first page of 500 candidates by name.
        { value: 'usr_550', dependentValues: { recipient_type: 'user' } },
        { value: 'usr_7', dependentValues: { recipient_type: 'user' } },
        { value: 'team_eu', dependentValues: { recipient_type: 'team' } },
        { value: 'usr_gone', dependentValues: { recipient_type: 'user' } },
      ],
      { dataSource: ds },
    );

    await waitFor(() => expect(cell(0)).toHaveTextContent('User 550'));
    expect(cell(1)).toHaveTextContent('User 007');
    await waitFor(() => expect(cell(2)).toHaveTextContent('EU Sales'));
    await waitFor(() => expect(unresolvedMark(3)).not.toBeNull());
    expect(cell(3)).toHaveTextContent('usr_gone');

    // One query per kind for the whole page, each an exact-id read — never the
    // picker's `$top: 500` candidate query.
    expect(ds.find).toHaveBeenCalledTimes(2);
    const byObject = Object.fromEntries(ds.find.mock.calls.map(([object, params]: [string, any]) => [object, params]));
    expect([...byObject.sys_user.$filter.id.$in].sort()).toEqual(['usr_550', 'usr_7', 'usr_gone']);
    expect(byObject.sys_user.$top).toBe(3);
    expect(byObject.sys_team.$filter.id.$in).toEqual(['team_eu']);
  });

  it('leaves the fields the viewer may not read out of a record label, as the lookup picker does', async () => {
    const denyName: ObjectPermissionConfig[] = [
      {
        object: 'sys_user',
        roles: { viewer: { actions: ['read'], fieldPermissions: [{ field: 'name', read: false }] } },
      } as ObjectPermissionConfig,
    ];
    render(
      <PermissionProvider roles={[]} userRoles={['viewer']} permissions={denyName}>
        <SchemaRendererProvider dataSource={directorySource() as any}>
          <div data-testid="cell-0">
            <RecipientCellFace value="usr_550" field={{ name: 'f', type: 'text' } as any} dependentValues={{ recipient_type: 'user' }} />
          </div>
        </SchemaRendererProvider>
      </PermissionProvider>,
    );

    // `name` is denied, so the label falls through to the kind's next field.
    await waitFor(() => expect(cell(0)).toHaveTextContent('user550@example.com'));
    expect(cell(0)).not.toHaveTextContent('User 550');
  });

  it("names a `field` recipient by the shared object's user column label", async () => {
    const getObjectSchema = vi.fn(async () => ({
      name: 'crm_case',
      fields: {
        escalated_from: { type: 'user', label: 'Escalated from' },
        subject: { type: 'text', label: 'Subject' },
      },
    }));
    renderFaces(
      RecipientCellFace,
      [
        { value: 'escalated_from', dependentValues: { recipient_type: 'field', object_name: 'crm_case' } },
        // Not a user column: the evaluator grants nobody for it, so it is not
        // named as one.
        { value: 'subject', dependentValues: { recipient_type: 'field', object_name: 'crm_case' } },
      ],
      { dataSource: { find: vi.fn(), getObjectSchema } },
    );

    await waitFor(() => expect(cell(0)).toHaveTextContent('Escalated from'));
    await waitFor(() => expect(unresolvedMark(1)).not.toBeNull());
    expect(cell(1)).toHaveTextContent('subject');
    expect(getObjectSchema).toHaveBeenCalledTimes(1);
    expect(getObjectSchema).toHaveBeenCalledWith('crm_case');
  });

  it('draws a read the viewer is refused as the raw value, muted', async () => {
    const find = vi.fn(async () => {
      throw new Error('OBJECT_API_DISABLED');
    });
    renderFaces(RecipientCellFace, [{ value: 'usr_1', dependentValues: { recipient_type: 'user' } }], {
      dataSource: { find },
    });

    await waitFor(() => expect(unresolvedMark(0)).not.toBeNull());
    expect(cell(0)).toHaveTextContent('usr_1');
  });

  it('draws the stored text exactly as before when the call site passes no row', () => {
    const find = vi.fn();
    renderFaces(RecipientCellFace, [{ value: 'sales_manager' }], { dataSource: { find } });
    expect(cell(0)).toHaveTextContent('sales_manager');
    expect(unresolvedMark(0)).toBeNull();
    expect(find).not.toHaveBeenCalled();
  });
});

describe("objectstack#46271 — a rule that shares only within the record's company says so beside its recipient", () => {
  const RULE_OBJECT = { name: 'sys_sharing_rule', label: 'Sharing Rule', fields: { within_record_company: { type: 'boolean', label: "Only within the record's company" } } };
  const OPTION = "Only within the record's company";

  it('in the words of the option, on the rule that has it alone, with one read of the objects', async () => {
    const store = metadataStore({ position: POSITIONS, object: [...OBJECTS, RULE_OBJECT] });
    const position = { recipient_type: 'position', object_name: 'crm_account' };
    renderFaces(RecipientCellFace, [
      { value: 'sales_manager', dependentValues: { ...position, within_record_company: true } },
      { value: 'eu_sales_lead', dependentValues: { ...position, within_record_company: 1 } },
      { value: 'sales_manager', dependentValues: { ...position, within_record_company: false } },
      { value: 'sales_manager', dependentValues: position },
      { value: 'usr_1', dependentValues: { recipient_type: 'user', within_record_company: true } },
    ], { dataSource: directorySource(), store });
    await waitFor(() => expect(cell(0)).toHaveTextContent(`Sales Manager${OPTION}`));
    expect(cell(1)).toHaveTextContent(`EU Sales Lead${OPTION}`);
    for (const i of [2, 3, 4]) expect(cell(i)).not.toHaveTextContent(OPTION);
    expect(cell(3)).toHaveTextContent('Sales Manager');
    expect(store.ensureType.mock.calls.filter(([type]) => type === 'object')).toHaveLength(1);
  });

  it('puts the note on its own line rather than cut the name', async () => {
    renderFaces(RecipientCellFace, [
      { value: 'sales_manager', dependentValues: { recipient_type: 'position', within_record_company: true } },
    ], { dataSource: directorySource(), store: metadataStore({ position: POSITIONS, object: [RULE_OBJECT] }) });
    const note = await screen.findByText(OPTION);
    expect(note.parentElement).toHaveClass('flex-wrap');
  });

  it('draws no note, and no column name, where the words of the option cannot be read', async () => {
    renderFaces(RecipientCellFace, [
      { value: 'sales_manager', dependentValues: { recipient_type: 'position', within_record_company: true } },
    ], { dataSource: directorySource(), store: metadataStore({ position: POSITIONS, object: OBJECTS }) });
    await waitFor(() => expect(cell(0)).toHaveTextContent('Sales Manager'));
    expect(cell(0)).not.toHaveTextContent(/company/i);
  });
});

describe('the `queue-ref` face — a queue member names its queue by label', () => {
  const DECLARED_QUEUES = [{ name: 'support_intake', label: 'Support Intake' }];
  const ORG_QUEUES = [{ id: 'q_1', name: 'weixiu_zu', label: '维修组' }, { id: 'q_2', name: 'night_desk' }];
  function queueSource() {
    return { find: vi.fn(async (object: string) => ({ data: object === 'sys_queue' ? ORG_QUEUES : [] })) };
  }

  it('names declared and organization queues by label, the stored name a hover away, with one read of each source', async () => {
    const store = metadataStore({ queue: DECLARED_QUEUES });
    const ds = queueSource();
    // A queue-member row: its `recipient_type` is the MEMBER's kind, never read.
    const member = { queue: 'weixiu_zu', recipient_type: 'position', recipient_id: 'sales_manager' };
    renderFaces(
      QueueRefCellFace,
      [
        { value: 'weixiu_zu', dependentValues: member },
        { value: 'support_intake' },
        { value: 'night_desk' },
      ],
      { dataSource: ds, store },
    );

    await waitFor(() => expect(cell(0)).toHaveTextContent('维修组'));
    expect(cell(0)).not.toHaveTextContent('weixiu_zu');
    expect(cell(0).querySelector('[title]')).toHaveAttribute('title', '维修组');
    expect(cell(1)).toHaveTextContent('Support Intake');
    // A queue with no label is named by its name, which is all it has.
    expect(cell(2)).toHaveTextContent('night_desk');
    expect(unresolvedMark(2)).toBeNull();
    expect(store.ensureType).toHaveBeenCalledTimes(1);
    expect(store.ensureType).toHaveBeenCalledWith('queue');
    expect(store.ensureType).not.toHaveBeenCalledWith('position');
    expect(ds.find).toHaveBeenCalledTimes(1);
    expect(ds.find).toHaveBeenCalledWith('sys_queue', { $top: 500, $orderby: { name: 'asc' } });
  });

  it('draws a name neither list holds as the raw name, muted — the machine name is the fallback', async () => {
    renderFaces(QueueRefCellFace, [{ value: 'retired_desk' }], {
      dataSource: queueSource(),
      store: metadataStore({ queue: DECLARED_QUEUES }),
    });

    await waitFor(() => expect(unresolvedMark(0)).not.toBeNull());
    expect(cell(0)).toHaveTextContent('retired_desk');
  });

  it('draws the stored text exactly as the text cell does without the metadata store', () => {
    const ds = queueSource();
    renderFaces(QueueRefCellFace, [{ value: 'weixiu_zu' }], { dataSource: ds });
    expect(cell(0)).toHaveTextContent('weixiu_zu');
    expect(unresolvedMark(0)).toBeNull();
    expect(ds.find).not.toHaveBeenCalled();
  });
});

/**
 * objectstack#41947 — the audit log's Record column names an import job and a
 * setting change by what a person reads, through the REAL faces: the pointer
 * cell titles a record whose declared name field has a widget face through
 * that face, `sys_import_job.object_name` draws the object face and
 * `sys_setting.key` the `setting-ref` face, which reads the settings manifest
 * list (`GET /api/settings`) once and labels the key in the reader's language.
 */
describe('objectstack#41947 — the Record cell names an import job and a setting by their labels', () => {
  const IMPORT_JOB_DEF = {
    name: 'sys_import_job',
    label: 'Import Job',
    icon: 'upload',
    nameField: 'object_name',
    fields: { object_name: { name: 'object_name', type: 'text', widget: 'object-ref' } },
  };
  const SETTING_DEF = {
    name: 'sys_setting',
    label: 'Setting',
    icon: 'sliders',
    nameField: 'key',
    fields: {
      namespace: { name: 'namespace', type: 'text' },
      key: { name: 'key', type: 'text', widget: 'setting-ref', dependsOn: ['namespace'] },
    },
  };
  const ROWS: Record<string, Record<string, unknown>> = {
    sys_import_job: { id: 'job-1', object_name: 'showcase_task' },
    sys_setting: { id: 'set-1', namespace: 'localization', key: 'fiscal_year_start' },
  };
  const MANIFESTS = {
    success: true,
    data: {
      manifests: [
        { namespace: 'localization', label: 'Localization', specifiers: [{ type: 'select', key: 'fiscal_year_start', label: 'Fiscal year start' }] },
      ],
    },
  };

  function pointerSource() {
    return {
      find: vi.fn(async (object: string, params: any) => {
        const row = ROWS[object];
        const ids: string[] = params?.$filter?.id?.$in ?? [];
        return { data: row && ids.includes(String(row.id)) ? [row] : [] };
      }),
      getObjectSchema: vi.fn(async (object: string) =>
        object === 'sys_import_job' ? IMPORT_JOB_DEF : object === 'sys_setting' ? SETTING_DEF : null,
      ),
    };
  }

  function stubSettingsList(answer: () => Response) {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => answer());
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  function renderPointer(objectName: string, recordId: string, language: 'en' | 'zh-CN') {
    const ds = pointerSource();
    const i18n = createI18n({
      defaultLanguage: language,
      detectBrowserLanguage: false,
      resources: {
        [language]: transformSpecTranslations(
          language === 'zh-CN'
            ? { settings: { localization: { title: '本地化', keys: { fiscal_year_start: { label: '财年起始月' } } } } }
            : {},
        ),
      },
    });
    const host = { resolve: () => ({}), recordHref: (o: string, id: string) => `/r/${o}/${id}`, openRecord: vi.fn() } as any;
    render(
      <I18nProvider instance={i18n}>
        <MetadataCtx.Provider value={metadataStore({ object: [{ name: 'showcase_task', label: 'Task', icon: 'check-square' }] })}>
          <SchemaRendererProvider dataSource={ds as any}>
            <RelatedRecordActionsProvider value={host}>
              <div data-testid="record">
                <RecordPointerCell pointer={{ objectName, recordId }} dataSource={ds} />
              </div>
            </RelatedRecordActionsProvider>
          </SchemaRendererProvider>
        </MetadataCtx.Provider>
      </I18nProvider>,
    );
  }

  afterEach(() => vi.unstubAllGlobals());

  it('registers the setting face under the `setting-ref` key', () => {
    expect(getCellRenderer(resolveCellRendererType({ type: 'text', widget: 'setting-ref' }))).toBe(SettingRefCell);
  });

  it("an import-job row reads the target object's label, linking to the job", async () => {
    stubSettingsList(() => new Response('{}', { status: 500 }));
    renderPointer('sys_import_job', 'job-1', 'en');
    await waitFor(() => expect(screen.getByTestId('record')).toHaveTextContent('Task'));
    expect(screen.getByTestId('record')).not.toHaveTextContent('showcase_task');
    expect(screen.getByRole('link')).toHaveAttribute('href', '/r/sys_import_job/job-1');
  });

  it("a Config Change row reads the setting's manifest label in the reader's language", async () => {
    const fetchMock = stubSettingsList(() => new Response(JSON.stringify(MANIFESTS), { status: 200 }));
    renderPointer('sys_setting', 'set-1', 'zh-CN');
    await waitFor(() => expect(screen.getByTestId('record')).toHaveTextContent('财年起始月'));
    expect(screen.getByTestId('record')).not.toHaveTextContent('fiscal_year_start');
    expect(screen.getByRole('link')).toHaveAttribute('href', '/r/sys_setting/set-1');
    expect(String(fetchMock.mock.calls[0]?.[0])).toMatch(/\/api\/settings$/);
  });

  it('reads the manifest literal where no pack translates the key', async () => {
    stubSettingsList(() => new Response(JSON.stringify(MANIFESTS), { status: 200 }));
    renderPointer('sys_setting', 'set-1', 'en');
    await waitFor(() => expect(screen.getByTestId('record')).toHaveTextContent('Fiscal year start'));
  });

  it('reads the key when the manifest list cannot be read', async () => {
    const fetchMock = stubSettingsList(() => new Response('{}', { status: 403 }));
    renderPointer('sys_setting', 'set-1', 'zh-CN');
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByTestId('record')).toHaveTextContent('fiscal_year_start'));
    expect(screen.getByTestId('record').querySelector('[data-slot="unresolved-reference"]')).toBeNull();
  });

  it('draws a key no readable manifest declares as the key, muted; one list read for every cell', async () => {
    const fetchMock = stubSettingsList(() => new Response(JSON.stringify(MANIFESTS), { status: 200 }));
    renderFaces(
      SettingRefCellFace,
      [
        { value: 'fiscal_year_start', dependentValues: { namespace: 'localization' } },
        { value: 'retired_key', dependentValues: { namespace: 'localization' } },
        { value: 'fiscal_year_start' },
      ],
      { dataSource: { find: vi.fn() } },
    );
    await waitFor(() => expect(cell(0)).toHaveTextContent('Fiscal year start'));
    expect(cell(0).querySelector('[title]')?.getAttribute('title')).toBe('Fiscal year start');
    await waitFor(() => expect(unresolvedMark(1)).not.toBeNull());
    expect(cell(1)).toHaveTextContent('retired_key');
    expect(cell(2), 'a row without its namespace draws the stored key').toHaveTextContent('fiscal_year_start');
    expect(unresolvedMark(2)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('objectstack#45905 — the `job-ref` face names a platform job in the reader\'s language', () => {
  const MESSAGES = {
    en: { 'jobName_sharing_passed_dates_recompute': 'Update access after dates pass' },
    'zh-CN': {
      'jobName_sharing_passed_dates_recompute': '日期过后更新访问权限',
      'jobName_approvals-sla-escalation': '处理逾期审批',
      'jobName_knowledge:reconcile': '更新知识库索引',
      'jobName_mailbox:imap-sync': '从邮箱收取邮件',
    },
  };

  function renderJobs(language: 'en' | 'zh-CN', names: unknown[]) {
    const i18n = createI18n({
      defaultLanguage: language,
      detectBrowserLanguage: false,
      resources: { [language]: transformSpecTranslations({ messages: MESSAGES[language] }) },
    });
    return render(
      <I18nProvider instance={i18n}>
        {names.map((name, i) => (
          <div key={i} data-testid={`cell-${i}`}>
            <JobRefCellFace value={name} field={{ name: 'job_name', type: 'text' } as any} />
          </div>
        ))}
      </I18nProvider>,
    );
  }

  it('registers the face under the `job-ref` key', () => {
    expect(getCellRenderer(resolveCellRendererType({ type: 'text', widget: 'job-ref' }))).toBe(JobRefCell);
  });

  it('draws the name each package gives its job, a name with a colon or a dash too, with it as the tooltip', () => {
    renderJobs('zh-CN', ['sharing_passed_dates_recompute', 'approvals-sla-escalation', 'knowledge:reconcile', 'mailbox:imap-sync']);
    ['日期过后更新访问权限', '处理逾期审批', '更新知识库索引', '从邮箱收取邮件'].forEach((label, i) => {
      expect(cell(i).textContent).toBe(label);
      expect(cell(i).querySelector('[title]')?.getAttribute('title')).toBe(label);
    });
  });

  it('draws the English name for an English reader', () => {
    renderJobs('en', ['sharing_passed_dates_recompute']);
    expect(cell(0).textContent).toBe('Update access after dates pass');
  });

  it('draws any other job as stored, not muted: a flow, a stored pull, an app job whose name only resembles a platform one', () => {
    const others = ['flow-schedule:crm_digest', 'runtime:com.example.crm:nightly', 'knowledge_reconcile', 'approvals_sla_escalation'];
    renderJobs('zh-CN', others);
    others.forEach((name, i) => {
      expect(cell(i).textContent).toBe(name);
      expect(unresolvedMark(i)).toBeNull();
    });
  });

  it('draws the stored name without an i18n provider', () => {
    renderFaces(JobRefCellFace, [{ value: 'sharing_passed_dates_recompute' }]);
    expect(cell(0).textContent).toBe('sharing_passed_dates_recompute');
  });
});

describe('objectstack#46018 — the `job-ref` face names a flow\'s job by the flow and an app\'s job by its label', () => {
  const FLOWS = [
    { name: 'crm_digest', label: 'Send the weekly digest', _packageId: 'com.example.crm' },
    { name: 'renewal_check', label: 'Check renewals', _packageId: 'com.example.crm' },
    { name: 'sync_all', label: 'Sync orders', _packageId: 'com.example.orders' },
    { name: 'sync_all', label: 'Sync stock', _packageId: 'com.example.stock' },
    { name: 'env_flow', label: 'Remind the owner' },
  ];
  const JOBS = [
    { name: 'health_sweep', label: 'Nightly health sweep', _packageId: 'com.example.crm' },
    { name: 'no_label', _packageId: 'com.example.crm' },
    { name: 'pull_orders', label: 'Pull the orders', _packageId: 'com.example.orders' },
    { name: 'nightly', label: 'Close the day', _packageId: 'com.example.orders' },
    { name: 'nightly', label: 'Count the stock', _packageId: 'com.example.stock' },
  ];
  /** Run rows as the automation service stores them: a parked run under its id, an ended one under `run_` and its id. */
  const RUNS = [
    { id: 'run_a1', flow_name: 'renewal_check' },
    { id: 'run_run_b2', flow_name: 'env_flow' },
  ];
  const runSource = () => ({
    find: vi.fn(async (_object: string, params: any) => ({
      data: RUNS.filter((r) => params.$filter.id.$in.includes(r.id)),
    })),
  });

  function renderJobs(
    names: string[],
    {
      language = 'en',
      translations = {},
      store = metadataStore({ flow: FLOWS, job: JOBS }),
      dataSource = runSource(),
    }: { language?: string; translations?: Record<string, unknown>; store?: ReturnType<typeof metadataStore>; dataSource?: any } = {},
  ) {
    const i18n = createI18n({
      defaultLanguage: language,
      detectBrowserLanguage: false,
      resources: { [language]: transformSpecTranslations(translations as any) },
    });
    render(
      <I18nProvider instance={i18n}>
        <MetadataCtx.Provider value={store}>
          <SchemaRendererProvider dataSource={dataSource}>
            {names.map((name, i) => (
              <div key={i} data-testid={`cell-${i}`}>
                <JobRefCellFace value={name} field={{ name: 'job_name', type: 'text' } as any} />
              </div>
            ))}
          </SchemaRendererProvider>
        </MetadataCtx.Provider>
      </I18nProvider>,
    );
    return { store, dataSource };
  }

  it('draws the flow label for both kinds of schedule, with it as the tooltip, from one list read', async () => {
    const { store, dataSource } = renderJobs(['flow-schedule:crm_digest', 'flow-time-relative:renewal_check', 'flow-schedule:env_flow']);
    await waitFor(() => expect(cell(0).textContent).toBe('Send the weekly digest'));
    expect(cell(0).querySelector('[title]')?.getAttribute('title')).toBe('Send the weekly digest');
    expect(cell(1).textContent).toBe('Check renewals');
    expect(cell(2).textContent).toBe('Remind the owner');
    expect(store.ensureType.mock.calls).toEqual([['flow']]);
    expect(dataSource.find).not.toHaveBeenCalled();
  });

  it('draws the flow label in the reader\'s language where the app translates it', async () => {
    renderJobs(['flow-schedule:crm_digest', 'flow-schedule:renewal_check'], {
      language: 'zh-CN',
      translations: { flows: { crm_digest: { label: '发送每周摘要' } } },
    });
    await waitFor(() => expect(cell(0).textContent).toBe('发送每周摘要'));
    expect(cell(1).textContent).toBe('Check renewals');
  });

  it('names the flow of the package the stored name gives, and none where two packages label one bare name differently', async () => {
    renderJobs(['flow-schedule:com.example.orders/sync_all', 'flow-schedule:com.example.stock/sync_all', 'flow-schedule:sync_all']);
    await waitFor(() => expect(cell(0).textContent).toBe('Sync orders'));
    expect(cell(1).textContent).toBe('Sync stock');
    expect(cell(2).textContent).toBe('flow-schedule:sync_all');
  });

  it('names a wait timer by the flow of its run, parked or ended, in one read of two columns', async () => {
    const { dataSource } = renderJobs(['flow-wait:run_a1:wait_30_days', 'flow-wait:run_b2:pause', 'flow-wait:run_gone:pause']);
    await waitFor(() => expect(cell(0).textContent).toBe('Check renewals'));
    await waitFor(() => expect(cell(1).textContent).toBe('Remind the owner'));
    expect(cell(2).textContent).toBe('flow-wait:run_gone:pause');
    expect(dataSource.find).toHaveBeenCalledTimes(1);
    expect(dataSource.find).toHaveBeenCalledWith('sys_automation_run', {
      $filter: { id: { $in: ['run_a1', 'run_run_a1', 'run_b2', 'run_run_b2', 'run_gone', 'run_run_gone'] } },
      $top: 6,
      $select: ['id', 'flow_name'],
    });
  });

  it('draws the label an app gives its job, else the job name, under each name it can be scheduled as', async () => {
    const { store } = renderJobs([
      'health_sweep',
      'com.example.crm:no_label',
      'runtime:pull_orders',
      'runtime:com.example.orders:pull_orders',
      'com.example.orders:nightly',
      'com.example.stock:nightly',
      'nightly',
    ]);
    await waitFor(() => expect(cell(0).textContent).toBe('Nightly health sweep'));
    expect([1, 2, 3, 4, 5, 6].map((i) => cell(i).textContent)).toEqual([
      'no_label', 'Pull the orders', 'Pull the orders', 'Close the day', 'Count the stock', 'nightly',
    ]);
    expect(store.ensureType.mock.calls).toEqual([['job']]);
  });

  it('prefers the message an app gives its job in the reader\'s language, and reads no list for it', async () => {
    const { store } = renderJobs(['health_sweep'], {
      language: 'zh-CN',
      translations: { messages: { jobName_health_sweep: '每晚健康检查' } },
    });
    expect(cell(0).textContent).toBe('每晚健康检查');
    // A read the face asked for would have started by the next task.
    await Promise.resolve();
    expect(store.ensureType).not.toHaveBeenCalled();
  });

  it('draws the stored name, not muted, where the flow or the app is gone or a read fails', async () => {
    const gone = ['flow-schedule:deleted_flow', 'com.example.gone:sweep', 'old_sweep', 'flow-wait:run_a1:wait'];
    const { store, dataSource } = renderJobs(gone, { dataSource: { find: vi.fn(async () => { throw new Error('403'); }) } });
    await waitFor(() => expect(store.ensureType).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(dataSource.find).toHaveBeenCalled());
    gone.forEach((name, i) => {
      expect(cell(i).textContent).toBe(name);
      expect(unresolvedMark(i)).toBeNull();
    });
  });
});

describe('a sharing rule that takes the business unit from the record', () => {
  const kind = (width: unknown, withWidth = true): CellCase => ({
    value: 'field',
    dependentValues: { recipient_type: 'field', object_name: 'crm_contract', ...(withWidth ? { recipient_expand_as: width } : {}) },
  });
  const OPTIONS = [{ value: 'field', label: 'User on the record' }, { value: 'queue', label: 'Queue' }];
  const KindFace: React.FC<CellRendererProps> = (props) => (
    <RecipientKindCellFace {...props} field={{ name: 'recipient_type', type: 'select', options: OPTIONS } as any} />
  );

  it('registers the kind face under its widget key, over the select it is declared on', () => {
    expect(getCellRenderer(resolveCellRendererType({ type: 'select', widget: 'recipient-kind' }))).toBe(RecipientKindCell);
  });

  it('names nothing until the face lands, where its option would call a unit a user', async () => {
    const Lazy: React.FC<CellRendererProps> = (props) => (
      <RecipientKindCell {...props} field={{ name: 'recipient_type', type: 'select', options: OPTIONS } as any} />
    );
    renderFaces(Lazy, [kind('business_unit')]);
    expect(cell(0)).toBeEmptyDOMElement();
    await waitFor(() => expect(cell(0)).toHaveTextContent(/^Business unit on the record$/));
  });

  it('names the kind by the width beside it, and never calls a unit a user where the width is not known', async () => {
    renderFaces(KindFace, [
      kind('business_unit'), kind('unit_and_subordinates'), kind(null), kind(undefined, false), kind('a_later_width'),
      { value: 'queue', dependentValues: { recipient_type: 'queue' } },
    ]);
    await waitFor(() => expect(cell(0)).toHaveTextContent(/^Business unit on the record$/));
    expect(cell(1)).toHaveTextContent(/^Business unit on the record and subordinates$/);
    expect(cell(2)).toHaveTextContent(/^User on the record$/);
    expect(cell(3)).toHaveTextContent(/^User or business unit on the record$/);
    expect(cell(4)).toHaveTextContent(/^User or business unit on the record$/);
    expect(cell(5)).toHaveTextContent(/^Queue$/);
  });

  it('names the field by its label, beside a rule whose field holds a user', async () => {
    const dataSource = {
      find: vi.fn(),
      getObjectSchema: vi.fn(async () => ({
        fields: { owning_unit: { type: 'lookup', reference: 'sys_business_unit', label: 'Owning unit' }, signer: { type: 'user', label: 'Signer' } },
      })),
    };
    const siblings = { recipient_type: 'field', object_name: 'crm_contract' };
    renderFaces(RecipientCellFace, [
      { value: 'owning_unit', dependentValues: { ...siblings, recipient_expand_as: 'business_unit' } },
      { value: 'signer', dependentValues: { ...siblings, recipient_expand_as: null } },
      { value: 'owning_unit', dependentValues: { ...siblings, recipient_expand_as: null } },
    ], { dataSource });
    await waitFor(() => expect(cell(0)).toHaveTextContent('Owning unit'));
    expect(cell(1)).toHaveTextContent('Signer');
    // A unit's field is no user's: without the width it is not named as one.
    await waitFor(() => expect(unresolvedMark(2)).not.toBeNull());
  });

  it('a unit that stands for those below it says so, and one that does not is named alone', async () => {
    const dataSource = { find: vi.fn(async () => ({ data: [{ id: 'bu_east', name: 'East' }] })) };
    renderFaces(RecipientCellFace, [
      { value: 'bu_east', dependentValues: { recipient_type: 'unit_and_subordinates' } },
      { value: 'bu_east', dependentValues: { recipient_type: 'business_unit' } },
    ], { dataSource });
    await waitFor(() => expect(cell(0)).toHaveTextContent(/^East and the units below it$/));
    expect(cell(1)).toHaveTextContent(/^East$/);
  });
});
