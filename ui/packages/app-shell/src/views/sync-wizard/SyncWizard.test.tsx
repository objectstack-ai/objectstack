// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#32064 — the wizard from the table to the created sync, over the
 * answers of the real doors: what it proposes, what it says before anything is
 * written, and what it does when a write or the first copy is refused.
 */

// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/lint';
import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const doors = vi.hoisted(() => ({
  driver: 'postgres',
  unread: undefined as string | undefined,
  /** The sources beside the database, which a plugin's driver serves. */
  systems: true,
  scheduled: true as boolean | undefined,
  hostOff: undefined as string | undefined,
  start: { status: 202, body: { data: { runId: 'run_1', scheduled: true } } } as { status: number; body: unknown },
  sent: [] as Array<{ path: string; body: unknown }>,
  capabilities: true,
  connectors: [] as unknown[],
  packages: undefined as unknown,
  trials: [] as Array<{ status?: number; body: unknown; after?: Promise<void> }>,
}));
const DRAFTS: Record<string, unknown> = {
  orders: {
    definition: { label: 'Orders', external: { remoteName: 'orders' }, fields: {
      order_no: { type: 'number', label: 'Order No' }, customer: { type: 'text', label: 'Customer' }, updated_at: { type: 'datetime', label: 'Updated At' },
    } },
    primaryKey: ['order_no'], digits: { order_no: { scale: 0 } },
  },
  regions: { definition: { label: 'Regions', external: { remoteName: 'regions' }, fields: { region_no: { type: 'number', label: 'Region No' }, title: { type: 'text', label: 'Title' } } }, primaryKey: ['region_no'], digits: { region_no: { scale: 0 } } },
  parts: {
    definition: { label: 'Parts', external: { remoteName: 'parts' }, fields: {
      part_no: { type: 'number', label: 'Part No' }, title: { type: 'text', label: 'Title' }, updated_at: { type: 'datetime', label: 'Updated At' }, removed_flag: { type: 'boolean', label: 'Removed Flag' },
    } },
    primaryKey: ['part_no'], digits: { part_no: { scale: 0 } },
  },
  tickets: {
    definition: { label: 'Tickets', external: { remoteName: 'tickets' }, fields: {
      ticket_no: { type: 'number', label: 'Ticket No' }, updated_at: { type: 'datetime', label: 'Updated At' }, is_deleted: { type: 'boolean', label: 'Is Deleted' }, voided: { type: 'number', label: 'Voided' },
    } },
    primaryKey: ['ticket_no'], digits: { ticket_no: { scale: 0 }, voided: { scale: 0 } },
  },
  // As the server drafts them from an SAP-style OData service; the same invoice is pulled in `sync-wizard-tables.dogfood.test.ts`.
  A_BillingDocument: {
    definition: {
      label: 'A_BillingDocument', external: { remoteName: 'A_BillingDocument', columnMap: { BillingDocument: 'billing_document', TotalNetAmount: 'total_net_amount', LastChangeDateTime: 'last_change_date_time' } },
      fields: { billing_document: { type: 'text', label: 'Billing Document' }, total_net_amount: { type: 'number', label: 'Total Net Amount' }, last_change_date_time: { type: 'datetime', label: 'Last Change Date Time' } },
    },
    primaryKey: ['billing_document'],
  },
  A_SalesItem: {
    definition: {
      label: 'A_SalesItem', external: { remoteName: 'A_SalesItem', columnMap: { SalesOrder: 'sales_order', SalesOrderItem: 'sales_order_item', LastChangeDateTime: 'last_change_date_time' } },
      fields: { sales_order: { type: 'text', label: 'Sales Order' }, sales_order_item: { type: 'text', label: 'Sales Order Item' }, last_change_date_time: { type: 'datetime', label: 'Last Change Date Time' } },
    },
    primaryKey: ['sales_order', 'sales_order_item'],
  },
  codes: { definition: { label: 'Codes', external: { remoteName: 'codes' }, fields: { code: { type: 'text', label: 'Code' } } }, primaryKey: ['code'] },
  // As the server drafts it, table and columns named by the same rule (`external-column-names-45293.test.ts` of service-datasource).
  '订单表': {
    definition: {
      label: '订单表', external: { remoteName: '订单表', columnMap: { 订单编号: 'id', 客户名称: 'kehu_mingcheng' } },
      fields: { id: { type: 'number', label: '订单编号' }, kehu_mingcheng: { type: 'text', label: '客户名称' } },
    },
    primaryKey: ['id'], digits: { id: { scale: 0 } },
  },
  'Заявки': { definition: { label: 'Заявки', external: { remoteName: 'Заявки' }, fields: { order_no: { type: 'number', label: 'Order No' } } }, primaryKey: ['order_no'], digits: { order_no: { scale: 0 } } },
  'Sales.Customers': {
    definition: {
      label: 'Customers', external: { remoteSchema: 'Sales', remoteName: 'Customers', columnMap: { CustomerId: 'customer_id', UpdatedAt: 'updated_at' } },
      fields: { customer_id: { type: 'number', label: 'Customer Id' }, updated_at: { type: 'datetime', label: 'Updated At' } },
    },
    primaryKey: ['customer_id'], digits: { customer_id: { scale: 0 } },
  },
};
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createAuthenticatedFetch: () => async (url: string, init: { body?: string }) => {
    const path = url.replace(/^.*\/api\/v1/, '');
    const body = init.body ? JSON.parse(init.body) : undefined;
    if (body) doors.sent.push({ path, body });
    const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
    if (path === '/datasources') return json({ data: { datasources: [{ name: 'default', schemaMode: 'managed' }, { name: 'erp', label: 'ERP', driver: doors.driver, schemaMode: 'external' }, ...(doors.systems ? [{ name: 'sap', label: 'SAP', driver: 'odata', schemaMode: 'external' }, { name: 'erp_api', label: 'ERP API', driver: 'erp', schemaMode: 'external' }] : [])] } });
    if (path.endsWith('/remote-tables') && doors.unread) return json({ error: { code: 'EXTERNAL_DATASOURCE_ERROR', message: doors.unread } }, 400);
    if (path.endsWith('/remote-tables')) return json({ data: { tables: Object.keys(DRAFTS).map((id) => { const [name, schema] = id.split('.').reverse(); return { name, schema, columnCount: 3 }; }) } });
    if (path.endsWith('/object-draft')) return json({ data: { draft: DRAFTS[[body.remoteSchema, body.table].filter(Boolean).join('.')] } });
    if (path === '/automation/connectors') return json({ data: { connectors: doors.connectors } });
    if (path === '/packages') return doors.packages ? json({ data: { packages: doors.packages } }) : json({}, 404);
    if (path === '/automation/_source-trial') { const next = doors.trials.shift()!; await next.after; return json(next.status ? next.body : { data: next.body }, next.status ?? 200); }
    if (path === '/automation/_status') return json({ data: doors.scheduled === undefined ? {} : { scheduledWork: { enabled: doors.scheduled, ...(doors.hostOff ? { reason: doors.hostOff, hostDisabled: true } : {}) } } });
    if (path === '/automation/_sync-run') return json(doors.start.body, doors.start.status);
    return json({}, 404);
  },
}));
vi.mock('@object-ui/permissions', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePermissions: () => ({ hasCapabilities: () => doors.capabilities }),
}));
let posture: string | undefined;
vi.mock('../../hooks/useTenancyPosture.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTenancyPosture: () => posture,
}));
const client = {
  list: vi.fn(async () => []),
  listDrafts: vi.fn(async (): Promise<unknown[]> => []),
  save: vi.fn(async (..._args: unknown[]) => ({})),
  reset: vi.fn(async () => ({})),
  publishPackageDrafts: vi.fn(async (): Promise<unknown> => ({ failed: [] })),
};
vi.mock('../metadata-admin/useMetadata.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => client,
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }, Toaster: () => null }));

// The wizard loads this on demand; loaded here, no case pays for it.
import '@objectstack/metadata-core';
import { suggestFieldTypeForSqlType } from '@objectstack/spec/data';
import { toast } from 'sonner';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
import { t, tFormat } from '../metadata-admin/i18n';
import { emitSaveAdvisories } from '../../providers/saveAdvisoryToast';
import { SyncWizard } from './SyncWizard';

// One case reads the wizard in Chinese.
await loadStudioCatalogue('zh');

const L = 'en-US' as const;
const s = (key: string) => t(`engine.studio.sync.${key}`, L);
const click = (key: string) => fireEvent.click(screen.getByRole('button', { name: s(key) }));

beforeEach(() => {
  Object.assign(doors, { driver: 'postgres', unread: undefined, systems: true, scheduled: true, hostOff: undefined, start: { status: 202, body: { data: { runId: 'run_1' } } }, sent: [], capabilities: true, connectors: [], packages: undefined, trials: [] });
  posture = 'single';
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

async function open(table: string, locale: 'en-US' | 'zh-CN' = L, source = 'ERP') {
  const onCreated = vi.fn();
  render(
    <SyncWizard
      open onOpenChange={() => {}} onBack={() => {}} onConnect={() => {}} packageId="com.acme.crm" namespace="crm"
      target={async () => ({ packageId: 'com.acme.crm', namespace: 'crm' })} locale={locale} onCreated={onCreated}
    />,
  );
  await screen.findByText(t('engine.studio.sync.sourceHint', locale));
  fireEvent.click(screen.getByLabelText(t('engine.studio.sync.source', locale)));
  fireEvent.click(await screen.findByRole('option', { name: source }));
  if (!table) return onCreated;
  fireEvent.click(await screen.findByRole('radio', { name: new RegExp(table) }));
  await waitFor(() => expect(screen.queryByText(t('engine.studio.sync.reading', locale))).toBeNull());
  return onCreated;
}
const pick = async (picker: string, option: string) => {
  fireEvent.click(screen.getByLabelText(s(picker)));
  fireEvent.click(await screen.findByRole('option', { name: option }));
};
const offered = async (picker: string) => {
  fireEvent.click(screen.getByLabelText(s(picker)));
  const names = (await screen.findAllByRole('option')).map((o) => o.textContent);
  fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
  return names;
};
/** The text of every warning on the screen, whatever it says. */
const warnings = () => [...document.querySelectorAll('.lucide-triangle-alert')].map((icon) => icon.parentElement?.textContent);
const saved = () => client.save.mock.calls.map(([type, name, item]) => ({ type, name, item: item as Record<string, any> }));

describe('the sync wizard', () => {
  it('goes from a table to a created sync whose first copy is started', async () => {
    const onCreated = await open('orders');
    expect(screen.getByText(tFormat('engine.studio.sync.ready', L, { key: 'Order No', change: 'Updated At' }))).toBeInTheDocument();
    click('next');
    expect(screen.getByRole('checkbox', { name: 'order_no' })).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: 'customer' }));
    click('next');
    expect(screen.getByText(tFormat('engine.studio.sync.storedAs', L, { name: 'crm_orders' }))).toBeInTheDocument();
    click('create');
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith({ name: 'crm_orders', packageId: 'com.acme.crm', label: 'Orders' }));
    expect(saved().map((i) => `${i.type} ${i.name}`)).toEqual(['object crm_orders_source', 'object crm_orders', 'mapping crm_orders_sync', 'job crm_orders_sync_job']);
    expect(Object.keys(saved()[1].item.fields)).toEqual(['order_no', 'source_updated_at']);
    expect(doors.sent.at(-1)).toEqual({ path: '/automation/_sync-run', body: { package: 'com.acme.crm', job: 'crm_orders_sync_job' } });
    expect(toast.success).toHaveBeenCalledWith(s('createdStarted'));
  });

  it('a table with no date is read whole each time, and says so before it is chosen', async () => {
    const onCreated = await open('regions');
    expect(screen.getByText(s('readyFull'))).toBeInTheDocument();
    click('next');
    expect(screen.getByText(s('changeFullHint'))).toBeInTheDocument();
    click('next');
    expect(screen.getByText(/all records are copied from regions in ERP/)).toBeInTheDocument();
    click('create');
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(saved()[2].item.datasourceSource).toMatchObject({ full: true, watermark: { field: 'id', start: -999_999_999_999_999 } });
  });

  it('a deletion flag under a name of its own is picked by hand, and saved as a proposed one is', async () => {
    const onCreated = await open('parts');
    click('next'); click('next');
    expect(screen.queryByLabelText(s('flag'))).toBeNull();
    await pick('deleted', s('mark'));
    // Nothing is proposed, so each sync reads the whole table until a column is picked.
    expect(screen.getByLabelText(s('flag'))).toHaveTextContent(s('flagNone'));
    expect(screen.getByText(s('markFullHint'))).toBeInTheDocument();
    expect(screen.getByText(/all records are copied from parts in ERP/)).toBeInTheDocument();
    expect(await offered('flag')).toEqual(['Removed Flag', s('flagNone')]);
    await pick('flag', 'Removed Flag');
    expect(screen.getByText(s('flagHint'))).toBeInTheDocument();
    expect(screen.queryByText(s('markFullHint'))).toBeNull();
    expect(screen.getByText(/changed records are copied from parts in ERP/)).toBeInTheDocument();
    click('create');
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(saved()[2].item.datasourceSource).toEqual({
      object: 'crm_parts_source', watermark: { field: 'updated_at', start: '1900-01-01T00:00:00.000Z' }, deletePolicy: 'mark', deletedField: 'removed_flag',
    });
    expect(saved()[0].item.fields).toHaveProperty('removed_flag');
  });

  // The driver reads a bit(1) as the yes or no it holds (#45794), and the draft calls it a boolean on both databases.
  it.each([['postgres', 'postgres'], ['mysql2', 'mysql']] as const)(
    'a bit(1) column picked as the deletion flag gets no warning: %s', async (driver, dialect) => {
      expect(suggestFieldTypeForSqlType('bit(1)', dialect)).toBe('boolean');
      doors.driver = driver;
      const onCreated = await open('parts');
      click('next'); click('next');
      await pick('deleted', s('mark'));
      await pick('flag', 'Removed Flag');
      expect(screen.getByText(s('flagHint'))).toBeInTheDocument();
      expect(warnings()).toEqual([]);
      click('create');
      await waitFor(() => expect(onCreated).toHaveBeenCalled());
      expect(saved()[2].item.datasourceSource).toMatchObject({ deletePolicy: 'mark', deletedField: 'removed_flag' });
    });

  it('a proposed deletion flag stands picked; without one, each sync reads the whole table as before', async () => {
    const onCreated = await open('tickets');
    click('next'); click('next');
    await pick('deleted', s('mark'));
    expect(screen.getByLabelText(s('flag'))).toHaveTextContent('Is Deleted');
    expect(await offered('flag')).toEqual(['Is Deleted', 'Voided', s('flagNone')]);
    await pick('flag', s('flagNone'));
    expect(screen.getByText(/all records are copied from tickets in ERP/)).toBeInTheDocument();
    click('create');
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(saved()[2].item.datasourceSource).toMatchObject({ deletePolicy: 'mark', full: true });
    expect(saved()[2].item.datasourceSource).not.toHaveProperty('deletedField');
  });

  it('a table with nothing to go by stops at the first step', async () => {
    await open('codes');
    expect(screen.getByText(s('cannot'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: s('next') })).toBeDisabled();
  });

  it('says on the last step that no schedule runs here, and who may start one', async () => {
    doors.scheduled = false;
    doors.capabilities = false;
    const onCreated = await open('orders');
    click('next'); click('next');
    expect(screen.getByText(t('engine.studio.sync.schedulesOff', L))).toBeInTheDocument();
    expect(screen.getByText(tFormat('engine.studio.sync.noStart', L, { capability: 'setup.write' }))).toBeInTheDocument();
    expect(warnings()).toHaveLength(2);
    click('createOnly');
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    // No start is asked for that the server would refuse.
    expect(doors.sent.some((r) => r.path === '/automation/_sync-run')).toBe(false);
    expect(toast.success).toHaveBeenCalledWith(s('created'));
  });

  it.each([[false, 0], [true, 1]])('schedules on: %s, the server\'s notice that the job is not scheduled is announced %i times', async (on, times) => {
    doors.scheduled = on;
    const warning = vi.fn();
    client.publishPackageDrafts.mockImplementationOnce(async () => {
      emitSaveAdvisories({
        door: 'publish', type: 'job', name: 'crm_orders_sync_job',
        advisories: [{ rule: 'job-schedule-notice', severity: 'info', message: 'not scheduled', path: '' }],
      } as never, (key) => key, { warning });
      return { failed: [] };
    });
    const onCreated = await open('orders');
    click('next'); click('next'); click('create');
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(warning).toHaveBeenCalledTimes(times);
  });

  it('where the host turned syncs off, says its reason and starts none', async () => {
    Object.assign(doors, { scheduled: false, hostOff: 'Syncs are not in the Free plan.' });
    const onCreated = await open('orders');
    click('next'); click('next');
    expect(screen.getByText('Syncs are not in the Free plan.')).toBeInTheDocument();
    expect(screen.queryByText(t('engine.studio.sync.schedulesOff', L))).toBeNull();
    click('createOnly');
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(doors.sent.some((r) => r.path === '/automation/_sync-run')).toBe(false);
  });

  it('says none of it where the deployment does not say, or runs its schedules', async () => {
    doors.scheduled = undefined;
    await open('orders');
    click('next'); click('next');
    expect(screen.queryByText(t('engine.studio.sync.schedulesOff', L))).toBeNull();
  });

  it('under an organization wall says that it is not supported there, offers no table and writes nothing', async () => {
    posture = 'isolated';
    render(<SyncWizard open onOpenChange={() => {}} onBack={() => {}} onConnect={() => {}} packageId="com.acme.crm" namespace="crm" target={vi.fn()} locale={L} onCreated={() => {}} />);
    expect(await screen.findByText(s('walled'))).toBeInTheDocument();
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.getByRole('button', { name: s('next') })).toBeDisabled();
    click('next');
    expect([doors.sent, client.save.mock.calls, client.publishPackageDrafts.mock.calls]).toEqual([[], [], []]);
  });

  it('proposes a Chinese table under its pinyin, with every column\'s own name as its label', async () => {
    const onCreated = await open('订单表');
    click('next');
    expect(screen.getByLabelText(`${s('colName')}: 客户名称`)).toHaveValue('客户名称');
    click('next');
    expect(screen.getByLabelText(s('name'))).toHaveValue('订单表');
    expect(screen.getByLabelText(s('identifier'))).toHaveValue('dingdan_biao');
    click('create');
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    const [source, synced] = saved().map((i) => i.item);
    expect(source.external).toEqual({ remoteName: '订单表', columnMap: { 订单编号: 'id', 客户名称: 'kehu_mingcheng' } });
    expect(synced.name).toBe('crm_dingdan_biao');
    expect(Object.entries(synced.fields as Record<string, { label: string }>).map(([name, f]) => [name, f.label])).toEqual([
      ['dingdan_bianhao', '订单编号'],
      ['kehu_mingcheng', '客户名称'],
    ]);
  });

  it('proposes no identifier for a table whose name nothing can be spelled from, and says what one is', async () => {
    await open('Заявки');
    click('next'); click('next');
    const id = screen.getByLabelText(s('identifier'));
    expect(id).toHaveValue('');
    expect(screen.getByText(s('identifierRule'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: s('create') })).toBeDisabled();
    fireEvent.change(id, { target: { value: 'orders' } });
    expect(screen.queryByText(s('identifierRule'))).toBeNull();
    expect(screen.getByRole('button', { name: s('create') })).toBeEnabled();
  });

  it('offers the sources of a plugin driver, under whatever driver name, apart from the databases', async () => {
    await open('');
    fireEvent.click(screen.getByLabelText(s('source')));
    await waitFor(() => expect(screen.getAllByRole('group').map((g) => g.textContent)).toEqual([`${s('databases')}ERP`, `${s('systems')}SAPERP API`]));
  });

  it('chooses the only source there is by itself', async () => {
    doors.systems = false;
    render(<SyncWizard open onOpenChange={() => {}} onBack={() => {}} onConnect={() => {}} packageId="com.acme.crm" namespace="crm" target={vi.fn()} locale={L} onCreated={() => {}} />);
    expect(await screen.findByRole('radio', { name: /orders/ })).toBeInTheDocument();
    expect(screen.getByLabelText(s('source'))).toHaveTextContent('ERP');
  });

  it('goes from a table of a plugin driver\'s source to a created sync, its one key column kept as the record\'s id', async () => {
    const onCreated = await open('A_BillingDocument', L, 'SAP');
    expect(doors.sent.at(-1)).toEqual({ path: '/datasources/sap/object-draft', body: { table: 'A_BillingDocument' } });
    expect(screen.getByText(s('pickNext'))).toBeInTheDocument();
    click('next');
    expect(screen.getByLabelText(s('key'))).toHaveTextContent('Billing Document');
    await pick('change', 'Last Change Date Time');
    click('next');
    expect(screen.getByText(/changed records are copied from A_BillingDocument in SAP/)).toBeInTheDocument();
    click('create');
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    const [source, , mapping] = saved().map((i) => i.item);
    expect(source).toMatchObject({ datasource: 'sap', external: { remoteName: 'A_BillingDocument', columnMap: { BillingDocument: 'id' } } });
    expect(mapping).toMatchObject({ upsertKey: ['billing_document'], datasourceSource: { watermark: { field: 'last_change_date_time' } } });
    expect(doors.sent.at(-1)?.path).toBe('/automation/_sync-run');
  });

  it('refuses a plugin driver\'s table with a key of several columns before anything is written', async () => {
    await open('A_SalesItem', L, 'SAP');
    expect(screen.getByText(tFormat('engine.studio.sync.jointKey', L, { columns: 'Sales Order, Sales Order Item' }))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: s('next') })).toBeDisabled();
    fireEvent.click(screen.getByRole('radio', { name: /A_BillingDocument/ }));
    await waitFor(() => expect(screen.getByRole('button', { name: s('next') })).toBeEnabled());
  });

  it('a database\'s table with such a key still lets the person choose the column', async () => {
    await open('A_SalesItem');
    expect(screen.getByText(s('pickNext'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: s('next') })).toBeEnabled();
  });

  it('a source whose tables cannot be read says so with the server\'s reason, and offers no table', async () => {
    doors.unread = 'Driver does not list tables.';
    await open('', L, 'ERP API');
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(tFormat('engine.studio.sync.unread', L, { label: 'ERP API', message: doors.unread! })));
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(screen.getByRole('button', { name: s('next') })).toBeDisabled();
  });

  it('goes no further where the deployment\'s posture cannot be read', async () => {
    posture = undefined;
    await open('orders');
    expect(screen.getByText(s('postureUnread'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: s('next') })).toBeDisabled();
  });

  it('while the package holds other unpublished changes, says so first and goes no further', async () => {
    client.listDrafts.mockResolvedValueOnce([{ type: 'view', name: 'a' }, { type: 'view', name: 'b' }]);
    await open('orders');
    expect(screen.getByText(tFormat('engine.studio.sync.otherDrafts', L, { n: 2 }))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: s('next') })).toBeDisabled();
  });

  it('a change somebody saves in the package meanwhile stops the create, and is said on the first step', async () => {
    const onCreated = await open('orders');
    click('next'); click('next');
    client.listDrafts.mockResolvedValueOnce([{ type: 'view', name: 'a' }]);
    click('create');
    expect(await screen.findByText(tFormat('engine.studio.sync.otherDrafts', L, { n: 1 }))).toBeInTheDocument();
    expect(client.save).not.toHaveBeenCalled();
    expect(onCreated).not.toHaveBeenCalled();
  });

  it('names a table with its schema and a column as the database does, and binds them so', async () => {
    const onCreated = await open('Sales.Customers');
    expect(doors.sent.at(-1)).toMatchObject({ body: { table: 'Customers', remoteSchema: 'Sales' } });
    click('next');
    expect(screen.getByRole('checkbox', { name: 'CustomerId' })).toBeDisabled();
    click('next'); click('create');
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith({ name: 'crm_customers', packageId: 'com.acme.crm', label: 'Customers' }));
    expect(saved()[0].item.external).toEqual({ remoteSchema: 'Sales', remoteName: 'Customers', columnMap: { CustomerId: 'id', UpdatedAt: 'updated_at' } });
  });

  it('a column named as a system field is marked at that column in the console\'s language, and goes no further', async () => {
    await open('orders', 'zh-CN');
    const zh = (key: string) => t(`engine.studio.sync.${key}`, 'zh-CN');
    const next = () => screen.getByRole('button', { name: zh('next') });
    fireEvent.click(next());
    const name = screen.getByLabelText(`${zh('colName')}: updated_at`);
    fireEvent.change(name, { target: { value: '更新时间' } });
    expect(name).toHaveAccessibleDescription('系统字段已使用名称“更新时间”，请换一个名称。');
    expect(name).toBeInvalid();
    expect(next()).toBeDisabled();
    fireEvent.change(name, { target: { value: '来源更新时间' } });
    expect(name).toBeValid();
    expect(next()).toBeEnabled();
  });

  it('two columns given one name are both marked, until one is renamed or left out', async () => {
    await open('orders');
    click('next');
    const name = (column: string) => screen.getByLabelText(`${s('colName')}: ${column}`);
    fireEvent.change(name('customer'), { target: { value: 'Order No ' } });
    for (const column of ['customer', 'order_no']) {
      expect(name(column)).toHaveAccessibleDescription(tFormat('engine.studio.sync.nameTwice', L, { label: 'Order No' }));
    }
    expect(screen.getByRole('button', { name: s('next') })).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: 'customer' }));
    expect(name('order_no')).toBeValid();
    expect(screen.getByRole('button', { name: s('next') })).toBeEnabled();
  });

  it('a deletion flag that is not brought in is marked where it is picked, when a field has its name', async () => {
    await open('tickets');
    click('next');
    fireEvent.click(screen.getByRole('checkbox', { name: 'is_deleted' }));
    fireEvent.change(screen.getByLabelText(`${s('colName')}: voided`), { target: { value: 'Is Deleted' } });
    // The flag is not read yet, so nothing clashes here.
    click('next');
    const create = () => screen.getByRole('button', { name: s('create') });
    expect(create()).toBeEnabled();
    fireEvent.click(screen.getByLabelText(s('deleted')));
    fireEvent.click(await screen.findByRole('option', { name: s('mark') }));
    expect(screen.getByRole('alert')).toHaveTextContent(tFormat('engine.studio.sync.nameTwice', L, { label: 'Is Deleted' }));
    expect(create()).toBeDisabled();
    fireEvent.click(screen.getByLabelText(s('flag')));
    fireEvent.click(await screen.findByRole('option', { name: s('flagNone') }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(create()).toBeEnabled();
  });

  it('a refused mapping goes back to its step, and creates nothing', async () => {
    client.publishPackageDrafts.mockResolvedValueOnce({ failed: [{ type: 'mapping', name: 'crm_orders_sync', error: 'refused', issues: [{ path: 'upsertKey', message: 'The key is not usable.' }] }] });
    const onCreated = await open('orders');
    click('next'); click('next'); click('create');
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('The key is not usable.'));
    expect(screen.getByLabelText(s('key'))).toBeInTheDocument();
    expect(client.reset).toHaveBeenCalledTimes(4);
    expect(onCreated).not.toHaveBeenCalled();
  });

  it('a first copy that does not start leaves the sync created, and says why', async () => {
    doors.start = { status: 503, body: { error: { code: 'SERVICE_UNAVAILABLE', message: 'The run record is not served.', details: { reason: 'run_record_unavailable' } } } };
    const onCreated = await open('orders');
    click('next'); click('next'); click('create');
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining('its first copy did not start'));
  });
});

const SERVICE = { name: 'orders_api', label: 'Orders service', packageId: 'com.acme.crm', provider: 'rest', origin: 'declarative', state: 'ready', actions: [{ key: 'request', label: 'HTTP Request' }] };
const DOCUMENTED = {
  ...SERVICE, name: 'orders_doc', label: 'Orders (documented)', provider: 'openapi',
  actions: [
    { key: 'listOrders', label: 'List orders', effect: 'read', inputSchema: { properties: { query: { properties: { updated_since: { type: 'string' } } } } } },
    { key: 'createOrder', label: 'Create an order', effect: 'write' },
  ],
};
const REPORT = {
  outcome: 'records', calls: 2, durationMs: 80, lists: [{ path: 'body.results', records: 100 }], recordsPath: 'body.results', records: 100,
  fields: [
    { name: 'id', type: 'integer', filled: 100 }, { name: 'status', type: 'text', filled: 100 }, { name: 'updated_at', type: 'datetime', filled: 100 },
    { name: 'created_at', type: 'datetime', filled: 100 },
    { name: 'customer', type: 'object', filled: 100, problem: 'object' }, { name: 'name', parent: 'customer', type: 'text', filled: 100, problem: 'nested' },
  ],
  fieldsLeftOut: 0, sample: [{ id: 1000, status: 'open', updated_at: '2026-12-24T09:12:00Z', created_at: '2026-12-01T00:00:00Z', customer: '{"name":"A"}' }],
  keys: ['id'], changeTimes: [{ field: 'updated_at', testFrom: '2026-12-20T00:00:00.000Z' }],
  paging: { state: 'proven', style: 'page', param: 'page', nextPath: 'body.has_more' },
};

describe('the sync wizard on a web service', () => {
  async function openService(...trials: typeof doors.trials) {
    Object.assign(doors, { connectors: doors.connectors.length ? doors.connectors : [SERVICE], trials });
    const onCreated = vi.fn();
    render(
      <SyncWizard
        open onOpenChange={() => {}} onBack={() => {}} onConnect={() => {}} packageId="com.acme.crm" namespace="crm"
        target={async () => ({ packageId: 'com.acme.crm', namespace: 'crm' })} locale={L} onCreated={onCreated}
      />,
    );
    await waitFor(() => expect(screen.queryByText(s('sourceHint'))).toBeInTheDocument());
    fireEvent.click(screen.getByLabelText(s('source')));
    fireEvent.click(await screen.findByRole('option', { name: 'Orders service' }));
    fireEvent.change(await screen.findByLabelText(s('address')), { target: { value: '/orders' } });
    return onCreated;
  }
  const tests = () => doors.sent.filter((r) => r.path === '/automation/_source-trial').map((r) => r.body as Record<string, any>);
  const next = () => screen.getByRole('button', { name: s('next') });

  it('lists databases and services apart, and says who connects a service', async () => {
    doors.connectors = [SERVICE, { ...SERVICE, name: 'chat', label: 'Chat', provider: 'mcp' }];
    await openService();
    fireEvent.click(screen.getByLabelText(s('source')));
    await waitFor(() => expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['ERP', 'SAP', 'ERP API', 'Orders service']));
    expect(screen.getByText(s('databases'))).toBeInTheDocument();
    expect(screen.getByText(s('services'))).toBeInTheDocument();
  });

  it('goes from an address to a created sync: tested first, written as it was tested', async () => {
    const onCreated = await openService({ body: REPORT });
    expect(next()).toBeDisabled();
    click('test');
    expect(await screen.findByText(tFormat('engine.studio.sync.paging.proven', L, { n: 100 }))).toBeInTheDocument();
    expect(tests()).toEqual([{ package: 'com.acme.crm', connector: 'orders_api', action: 'request', path: '/orders' }]);
    expect(screen.getByText(tFormat('engine.studio.sync.readyService', L, { key: 'Id' }))).toBeInTheDocument();
    click('next');
    expect(screen.getByText(s('problem.list'))).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'customer' })).toBeDisabled();
    // The platform's own column beside it reads "Created At".
    expect(screen.getByLabelText(`${s('colName')}: created_at`)).toHaveValue('Created At (source)');
    fireEvent.click(screen.getByRole('checkbox', { name: 'status' }));
    click('next');
    expect(screen.getByText(/all records are read from \/orders in Orders service into Orders/)).toBeInTheDocument();
    expect(screen.getByText(tFormat('engine.studio.sync.callsHint', L, { n: 100 }))).toBeInTheDocument();
    click('create');
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith({ name: 'crm_orders', packageId: 'com.acme.crm', label: 'Orders' }));
    expect(saved().map((i) => `${i.type} ${i.name}`)).toEqual(['object crm_orders', 'mapping crm_orders_sync', 'job crm_orders_sync_job']);
    expect(Object.keys(saved()[0].item.fields)).toEqual(['source_id', 'source_updated_at', 'source_created_at']);
    expect(saved()[1].item.connectorSource).toEqual({
      connector: 'orders_api', action: 'request', input: { method: 'GET', path: '/orders' }, recordsPath: 'body.results',
      paging: { style: 'page', param: 'page', nextPath: 'body.has_more' }, deletePolicy: 'ignore',
    });
    expect(doors.sent.at(-1)).toEqual({ path: '/automation/_sync-run', body: { package: 'com.acme.crm', job: 'crm_orders_sync_job' } });
  });

  it('goes no further while it is not known that every page can be read, and tests what the person then says', async () => {
    await openService({ body: { ...REPORT, paging: { state: 'unknown' } } }, { body: { ...REPORT, paging: { state: 'not_tried', style: 'none' } } });
    click('test');
    expect(await screen.findByText(tFormat('engine.studio.sync.paging.unknown', L, { n: 100 }))).toBeInTheDocument();
    expect(next()).toBeDisabled();
    fireEvent.click(screen.getByLabelText(s('paging')));
    fireEvent.click(await screen.findByRole('option', { name: s('byNone') }));
    expect(screen.getByText(s('byNoneHint'))).toBeInTheDocument();
    expect(next()).toBeDisabled();
    click('testAgain');
    expect(await screen.findByText(tFormat('engine.studio.sync.paging.not_tried', L, { n: 100 }))).toBeInTheDocument();
    expect(tests()[1].paging).toEqual({ style: 'none' });
    expect(next()).toBeEnabled();
  });

  it('fields named in Chinese get their pinyin, and keep their own name as the label', async () => {
    const onCreated = await openService({ body: {
      ...REPORT, keys: ['订单编号'], changeTimes: [], sample: [{ 订单编号: 'A1', 客户名称: '甲' }],
      fields: [{ name: '订单编号', type: 'text', filled: 100 }, { name: '客户名称', type: 'text', filled: 100 }, { name: '负责人', type: 'text', filled: 100 }],
    } });
    fireEvent.change(screen.getByLabelText(s('address')), { target: { value: '/api/订单' } });
    click('test');
    await waitFor(() => expect(next()).toBeEnabled());
    click('next'); click('next');
    expect(screen.getByLabelText(s('identifier'))).toHaveValue('dingdan');
    click('create');
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(Object.entries(saved()[0].item.fields as Record<string, { label: string }>).map(([name, f]) => [name, f.label])).toEqual([
      ['dingdan_bianhao', '订单编号'], ['kehu_mingcheng', '客户名称'], ['fuze_ren', '负责人 (source)'],
    ]);
  });

  const SHORT = { ...REPORT, calls: 1, records: 3 };
  const UNTRIED = { ...SHORT, paging: { state: 'complete', style: 'page', param: 'page' } };

  it('a short list that names a way to page 2 is asked for page 2 in the same test, before that way is saved', async () => {
    const onCreated = await openService({ body: UNTRIED }, { body: { ...UNTRIED, calls: 2 } });
    click('test');
    expect(await screen.findByText(tFormat('engine.studio.sync.paging.complete', L, { n: 3 }))).toBeInTheDocument();
    expect(tests()).toEqual([
      { package: 'com.acme.crm', connector: 'orders_api', action: 'request', path: '/orders' },
      { package: 'com.acme.crm', connector: 'orders_api', action: 'request', path: '/orders', recordsPath: 'body.results', paging: { style: 'page', param: 'page' } },
    ]);
    expect(screen.getByText(tFormat('engine.studio.sync.readCount', L, { n: 3, calls: 3 }))).toBeInTheDocument();
    click('next'); click('next');
    // Three records are the length of a short list, not of a page.
    expect(screen.queryByText(tFormat('engine.studio.sync.callsHint', L, { n: 3 }))).toBeNull();
    click('create');
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(saved()[1].item.connectorSource).toMatchObject({ paging: { style: 'page', param: 'page' } });
  });

  const FLAGGED = { ...UNTRIED, paging: { ...UNTRIED.paging, nextPath: 'body.has_more' } };

  it('a short list whose flag says "no more" is asked for by its page too, and then keeps the flag', async () => {
    const onCreated = await openService({ body: FLAGGED }, { body: FLAGGED });
    click('test');
    await waitFor(() => expect(next()).toBeEnabled());
    expect(tests()).toHaveLength(2);
    expect(tests()[1].paging).toEqual({ style: 'page', param: 'page', nextPath: 'body.has_more' });
    click('next'); click('next'); click('create');
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(saved()[1].item.connectorSource).toMatchObject({ paging: { style: 'page', param: 'page', nextPath: 'body.has_more' } });
  });

  const NOTHING = { ...SHORT, recordsPath: undefined, records: 0, fields: [], sample: [], keys: [], changeTimes: [], paging: { state: 'not_tried' } };
  it.each([
    ['a flag, and a service that refuses the parameter', FLAGGED, { body: { ...NOTHING, outcome: 'rejected', sourceStatus: 400 } }, ' (400)', 2],
    ['a flag, and a service that counts its pages from 0', FLAGGED, { body: { ...NOTHING, outcome: 'no_records', sourceStatus: 200 } }, '', 2],
    ['a total, and a service that refuses the parameter', UNTRIED, { body: { ...NOTHING, outcome: 'rejected', sourceStatus: 400 } }, ' (400)', 2],
    ['a parameter declared in a form that a sync cannot send', UNTRIED, { status: 400, body: { error: { code: 'VALIDATION_ERROR', message: 'raw', details: { reason: 'input_schema_mismatch' } } } }, '', 1],
  ])('keeps the records of a short list when its page cannot be asked for: %s', async (_, first, second, status, calls) => {
    const onCreated = await openService({ body: first }, second, { body: { ...SHORT, paging: { state: 'not_tried', style: 'none' } } });
    click('test');
    expect(await screen.findByText(tFormat('engine.studio.sync.paging.second_page_failed', L, { status }))).toBeInTheDocument();
    expect(screen.getByText(tFormat('engine.studio.sync.readCount', L, { n: 3, calls }))).toBeInTheDocument();
    expect(next()).toBeDisabled();
    fireEvent.click(screen.getByLabelText(s('paging')));
    fireEvent.click(await screen.findByRole('option', { name: s('byNone') }));
    click('testAgain');
    await waitFor(() => expect(next()).toBeEnabled());
    click('next'); click('next'); click('create');
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(saved()[1].item.connectorSource.paging).toEqual({ style: 'none' });
  });

  it('a test of page 2 that is not sent for another reason is refused as a whole', async () => {
    await openService({ body: UNTRIED }, { status: 409, body: { error: { code: 'RESOURCE_CONFLICT', message: 'raw', details: { reason: 'trial_running' } } } });
    click('test');
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(next()).toBeDisabled();
  });

  it('a short list that comes again as page 2 goes on only once the person says that the service does not page', async () => {
    await openService(
      { body: UNTRIED }, { body: { ...UNTRIED, calls: 2, paging: { state: 'repeated', style: 'page', param: 'page' } } },
      { body: { ...SHORT, paging: { state: 'not_tried', style: 'none' } } },
    );
    click('test');
    expect(await screen.findByText(tFormat('engine.studio.sync.paging.repeated', L, { param: 'page' }))).toBeInTheDocument();
    expect(next()).toBeDisabled();
    fireEvent.click(screen.getByLabelText(s('paging')));
    fireEvent.click(await screen.findByRole('option', { name: s('byNone') }));
    click('testAgain');
    await waitFor(() => expect(next()).toBeEnabled());
    expect(tests()).toHaveLength(3);
  });

  it('where page 2 is an error, the place that says whether there is more can be named', async () => {
    await openService(
      { body: UNTRIED }, { body: { ...UNTRIED, calls: 2, paging: { state: 'second_page_failed', style: 'page', param: 'page', sourceStatus: 404 } } },
      { body: { ...SHORT, paging: { state: 'complete', style: 'page', param: 'page', nextPath: 'body.next' } } },
    );
    click('test');
    expect(await screen.findByText(tFormat('engine.studio.sync.paging.second_page_failed', L, { status: ' (404)' }))).toBeInTheDocument();
    expect(next()).toBeDisabled();
    fireEvent.change(screen.getByLabelText(s('morePath')), { target: { value: 'body.next' } });
    click('testAgain');
    await waitFor(() => expect(next()).toBeEnabled());
    expect(tests()[2].paging).toEqual({ style: 'page', param: 'page', nextPath: 'body.next' });
  });

  const START = { ...REPORT, calls: 3, paging: { ...REPORT.paging, state: 'second_page_failed', sourceStatus: 429, startUnchecked: true } };

  it('a service that allows two calls is synced by its pages, once the person says that the first is page 1', async () => {
    const onCreated = await openService({ body: START }, { body: START });
    click('test');
    expect(await screen.findByText(tFormat('engine.studio.sync.paging.start_unchecked', L, { status: ' (429)' }))).toBeInTheDocument();
    expect(next()).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: s('fromOne') }));
    expect(next()).toBeEnabled();
    // It was said of the answer on screen: another test asks anew.
    click('testAgain');
    await waitFor(() => expect(screen.getByRole('checkbox', { name: s('fromOne') })).not.toBeChecked());
    expect(next()).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: s('fromOne') }));
    click('next'); click('next');
    // The last step does not pass it off as tested.
    expect(screen.getByText(s('startUncheckedNote'))).toBeInTheDocument();
    click('create');
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(saved()[1].item.connectorSource.paging).toEqual({ style: 'page', param: 'page', nextPath: 'body.has_more' });
  });

  const REFUSED = { ...REPORT, calls: 1, lists: [], recordsPath: undefined, records: 0, fields: [], sample: [], keys: [], changeTimes: [], paging: { state: 'not_tried' } };
  const PROVEN = { ...REPORT, calls: 3, paging: { state: 'proven', style: 'page', param: 'page' } };

  it.each([
    ['fails', { ...REFUSED, outcome: 'source_error', sourceStatus: 500 }],
    ['refuses it', { ...REFUSED, outcome: 'rejected', sourceStatus: 400 }],
    ['answers with a message', { ...REFUSED, outcome: 'no_list', sourceStatus: 200 }],
  ])('a service that has nothing to say when no page is named can be tested with page 0: it %s', async (_, first) => {
    await openService({ body: first }, { body: PROVEN });
    click('test');
    fireEvent.click(await screen.findByRole('button', { name: s('testPageZero') }));
    await waitFor(() => expect(next()).toBeEnabled());
    expect(tests()[1]).toMatchObject({ query: { page: '0' }, paging: { style: 'page', param: 'page' } });
  });

  it.each([
    ['another list was asked for', { ...REFUSED, outcome: 'no_list', lists: [{ path: 'body.ids', records: 0 }] }],
    ['the key is refused', { ...REFUSED, outcome: 'unauthorized', sourceStatus: 401 }],
  ])('page 0 is not offered where naming a page mends nothing: %s', async (_, first) => {
    await openService({ body: first });
    click('test');
    await screen.findByText(tFormat(`engine.studio.sync.outcome.${first.outcome}`, L, { status: 'sourceStatus' in first ? ' (401)' : '' }));
    expect(screen.queryByRole('button', { name: s('testPageZero') })).toBeNull();
  });

  it('a service whose start could not be checked is tested with page 0 beside it, and saved so', async () => {
    const onCreated = await openService({ body: { ...START, paging: { ...START.paging, sourceStatus: 500 } } }, { body: { ...REPORT, calls: 3 } });
    click('test');
    fireEvent.click(await screen.findByRole('button', { name: s('testPageZero') }));
    await waitFor(() => expect(next()).toBeEnabled());
    expect(tests()[1]).toMatchObject({ query: { page: '0' }, paging: { style: 'page', param: 'page', nextPath: 'body.has_more' } });
    expect(screen.queryByRole('checkbox', { name: s('fromOne') })).toBeNull();
    click('next'); click('next');
    expect(screen.queryByText(s('startUncheckedNote'))).toBeNull();
    click('create');
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(saved()[1].item.connectorSource).toMatchObject({ input: { query: { page: '0' } }, paging: { style: 'page', param: 'page' } });
  });

  it.each([
    ['page 0 was tried already', START, { body: START }, 1, 0],
    ['a second page that failed', { ...START, paging: { ...START.paging, startUnchecked: undefined } }, undefined, 0, 0],
  ])('offers no way that is not there: %s', async (_, first, second, boxes, buttons) => {
    await openService({ body: first }, ...(second ? [second] : []));
    click('test');
    await screen.findByText(tFormat('engine.studio.sync.readCount', L, { n: 100, calls: 3 }));
    if (second) { click('testPageZero'); await waitFor(() => expect(tests()).toHaveLength(2)); }
    await waitFor(() => expect(screen.queryAllByRole('button', { name: s('testPageZero') })).toHaveLength(buttons));
    expect(screen.queryAllByRole('checkbox', { name: s('fromOne') })).toHaveLength(boxes);
    expect(next()).toBeDisabled();
  });

  it('a short list that does not say how the service pages is asked about, not taken for everything', async () => {
    await openService({ body: { ...SHORT, paging: { state: 'complete' } } });
    click('test');
    expect(await screen.findByText(tFormat('engine.studio.sync.paging.unknown', L, { n: 3 }))).toBeInTheDocument();
    expect(next()).toBeDisabled();
    expect(tests()).toHaveLength(1);
  });

  it('a name that the base and its library both hold is not offered where the customization package is still to be made', async () => {
    doors.packages = [
      { manifest: { id: 'com.acme.crm', name: 'CRM', version: '1.0.0', dependencies: { 'com.acme.lib': '*' } } }, { manifest: { id: 'com.acme.lib', name: 'Lib', version: '1.0.0' } },
    ];
    doors.connectors = [SERVICE, { ...SERVICE, packageId: 'com.acme.lib' }, { ...SERVICE, name: 'stock_api', label: 'Stock service', packageId: 'com.acme.lib' }];
    render(<SyncWizard open onOpenChange={() => {}} onBack={() => {}} onConnect={() => {}} packageId="com.acme.crm.custom" namespace="crm_custom" target={vi.fn()} locale={L} onCreated={() => {}} />);
    await waitFor(() => expect(screen.queryByText(s('sourceHint'))).toBeInTheDocument());
    fireEvent.click(screen.getByLabelText(s('source')));
    await waitFor(() => expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['ERP', 'SAP', 'ERP API', 'Stock service']));
  });

  it('an App\'s customization package is offered the services of the packages the App brings, and no other package\'s', async () => {
    const pkg = (id: string, type: string, ...on: string[]) => ({ manifest: { id, name: id, version: '1.0.0', type, dependencies: Object.fromEntries(on.map((dep) => [dep, '*'])) } });
    doors.packages = [pkg('com.acme.crm', 'app'), pkg('com.acme.crm.custom', 'module', 'com.acme.crm'), pkg('com.acme.stock', 'module', 'com.acme.crm'), pkg('com.acme.other', 'app')];
    doors.connectors = [{ ...SERVICE, name: 'stock_api', label: 'Stock service', packageId: 'com.acme.stock' }, { ...SERVICE, name: 'other_api', label: 'Other service', packageId: 'com.acme.other' }];
    render(<SyncWizard open onOpenChange={() => {}} onBack={() => {}} onConnect={() => {}} packageId="com.acme.crm.custom" namespace="crm_custom" target={vi.fn()} locale={L} onCreated={() => {}} />);
    await waitFor(() => expect(screen.queryByText(s('sourceHint'))).toBeInTheDocument());
    fireEvent.click(screen.getByLabelText(s('source')));
    await waitFor(() => expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['ERP', 'SAP', 'ERP API', 'Stock service']));
  });

  it('another address is tried afresh, without the paging of the one before', async () => {
    await openService({ body: { ...REPORT, paging: { state: 'repeated', style: 'page', param: 'page' } } }, { body: REPORT });
    click('test');
    await waitFor(() => expect(screen.getByLabelText(s('pageParam'))).toHaveValue('page'));
    fireEvent.change(screen.getByLabelText(s('address')), { target: { value: '/customers' } });
    expect(screen.queryByLabelText(s('pageParam'))).toBeNull();
    click('testAgain');
    await waitFor(() => expect(next()).toBeEnabled());
    expect(tests()[1]).toEqual({ package: 'com.acme.crm', connector: 'orders_api', action: 'request', path: '/customers' });
  });

  it('a change after the test is tested before it is used', async () => {
    await openService({ body: REPORT });
    click('test');
    await waitFor(() => expect(next()).toBeEnabled());
    fireEvent.change(screen.getByLabelText(s('address')), { target: { value: '/customers' } });
    expect(next()).toBeDisabled();
    expect(screen.getByText(s('testStale'))).toBeInTheDocument();
  });

  it('a test that reads nothing takes back what the one before it proposed', async () => {
    await openService({ body: { ...REPORT, paging: { state: 'complete', style: 'page', param: 'page' } } }, { body: { ...REPORT, outcome: 'no_records', records: 0, paging: { state: 'not_tried', style: 'none' } } });
    click('test');
    await waitFor(() => expect(next()).toBeEnabled());
    click('testAgain');
    expect(await screen.findByText(tFormat('engine.studio.sync.outcome.no_records', L, { status: '' }))).toBeInTheDocument();
    expect(next()).toBeDisabled();
  });

  it('says what the service answered, and where its key is mended', async () => {
    await openService({ body: { ...REPORT, outcome: 'unauthorized', sourceStatus: 401, records: 0, fields: [], sample: [], keys: [], changeTimes: [], lists: [], paging: { state: 'not_tried' } } });
    click('test');
    expect(await screen.findByText(/refused the read \(401\)\. Ask an administrator .* Setup → Connector Credentials/)).toBeInTheDocument();
    expect(next()).toBeDisabled();
  });

  it('says in words why a test was not sent, until the next one is', async () => {
    await openService({ status: 409, body: { error: { code: 'RESOURCE_CONFLICT', message: 'raw', details: { reason: 'trial_running' } } } }, { body: REPORT });
    click('test');
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(s('reason.testRunning')));
    click('test');
    await waitFor(() => expect(next()).toBeEnabled());
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('records that nothing tells apart are not synced', async () => {
    await openService({ body: { ...REPORT, keys: [] } });
    click('test');
    expect(await screen.findByText(s('noKey'))).toBeInTheDocument();
    expect(next()).toBeDisabled();
  });

  it('reads only the changes once a test shows that the service keeps to the time', async () => {
    const onCreated = await openService({ body: REPORT }, { body: { ...REPORT, watermark: { state: 'ignored' } } }, { body: { ...REPORT, watermark: { state: 'kept' } } }, { body: { ...REPORT, watermark: { state: 'kept' } } });
    click('test');
    await waitFor(() => expect(next()).toBeEnabled());
    click('next');
    fireEvent.click(screen.getByLabelText(s('which')));
    fireEvent.click(await screen.findByRole('option', { name: tFormat('engine.studio.sync.whichChanged', L, { field: 'Updated At' }) }));
    expect(next()).toBeDisabled();
    fireEvent.change(screen.getByLabelText(s('since')), { target: { value: 'since' } });
    click('sinceTest');
    expect(await screen.findByText(s('since.ignored'))).toBeInTheDocument();
    expect(next()).toBeDisabled();
    fireEvent.change(screen.getByLabelText(s('since')), { target: { value: 'updated_since' } });
    expect(screen.queryByText(s('since.ignored'))).toBeNull();
    // Edited while its test runs: the answer is not this parameter's.
    click('sinceTest');
    fireEvent.change(screen.getByLabelText(s('since')), { target: { value: 'updated_sinc' } });
    await waitFor(() => expect(screen.getByRole('button', { name: s('sinceTest') })).toBeEnabled());
    expect(screen.queryByText(s('since.kept'))).toBeNull();
    expect(next()).toBeDisabled();
    fireEvent.change(screen.getByLabelText(s('since')), { target: { value: 'updated_since' } });
    click('sinceTest');
    expect(await screen.findByText(s('since.kept'))).toBeInTheDocument();
    expect(tests()[3]).toMatchObject({ recordsPath: 'body.results', paging: { style: 'page', param: 'page' }, watermark: { field: 'updated_at', param: 'updated_since', from: '2026-12-20T00:00:00.000Z' } });
    click('next');
    expect(screen.getByText(/changed records are read from/)).toBeInTheDocument();
    click('create');
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(saved()[1].item.connectorSource).toMatchObject({ watermark: { field: 'updated_at', param: 'updated_since' }, deletePolicy: 'ignore' });
  });

  /** To step 3 with "only changed ones", and the time's parameter tested as kept. */
  async function toChanged() {
    click('test');
    await waitFor(() => expect(next()).toBeEnabled());
    click('next');
    fireEvent.click(screen.getByLabelText(s('which')));
    fireEvent.click(await screen.findByRole('option', { name: tFormat('engine.studio.sync.whichChanged', L, { field: 'Updated At' }) }));
    fireEvent.change(screen.getByLabelText(s('since')), { target: { value: 'since' } });
    click('sinceTest');
    await waitFor(() => expect(next()).toBeEnabled());
  }
  const KEPT = { body: { ...REPORT, watermark: { state: 'kept' } } };

  it('among only the changes, a delete is marked by a column the person picks, and not before one is', async () => {
    const fields = [...REPORT.fields, { name: 'voided', type: 'boolean', filled: 100 }, { name: 'removed_on', type: 'unknown', filled: 0 }];
    const onCreated = await openService({ body: { ...REPORT, fields } }, { body: { ...REPORT, fields, watermark: { state: 'kept' } } });
    await toChanged();
    expect(screen.getByText(tFormat('engine.studio.sync.whichChangedFlag', L, { n: 100 }))).toBeInTheDocument();
    click('next');
    await pick('deleted', s('mark'));
    expect(screen.getByRole('button', { name: s('create') })).toBeDisabled();
    expect(screen.getByText(s('flagNeededHint'))).toBeInTheDocument();
    // Neither the key nor the change time, which every record fills; and no whole read, which step 2 chose against.
    expect(await offered('flag')).toEqual([s('choose'), 'Created At (source)', 'Voided', 'Removed On']);
    // Empty in every record tested, so its type is not known: a "0" that comes later is text, and marks.
    await pick('flag', 'Removed On');
    expect(screen.getByText(s('flagEmptyHint'))).toBeInTheDocument();
    await pick('flag', 'Voided');
    expect(screen.getByText(s('flagHint'))).toBeInTheDocument();
    expect(screen.queryByText(s('flagNeededHint'))).toBeNull();
    click('create');
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(saved()[1].item.connectorSource).toMatchObject({ watermark: { field: 'updated_at' }, deletePolicy: 'mark', deletedField: 'voided' });
  });

  it('among only the changes, deletes cannot be marked where no column could say so', async () => {
    const report = { ...REPORT, fields: REPORT.fields.filter((f) => f.name !== 'created_at') };
    const onCreated = await openService({ body: report }, { body: { ...report, watermark: { state: 'kept' } } });
    await toChanged();
    expect(screen.getByText(tFormat('engine.studio.sync.whichChangedBlind', L, { n: 100 }))).toBeInTheDocument();
    click('next');
    expect(screen.getByText(s('blindHint'))).toBeInTheDocument();
    expect(await offered('deleted')).toEqual([s('keep')]);
    click('create');
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(saved()[1].item.connectorSource).toMatchObject({ deletePolicy: 'ignore' });
  });

  it('on a whole read of a service the flag is picked too, or none is', async () => {
    const onCreated = await openService({ body: { ...REPORT, fields: [...REPORT.fields, { name: 'voided', type: 'boolean', filled: 100 }] } });
    click('test');
    await waitFor(() => expect(next()).toBeEnabled());
    click('next'); click('next');
    await pick('deleted', s('mark'));
    expect(screen.getByLabelText(s('flag'))).toHaveTextContent(s('flagNone'));
    await pick('flag', 'Voided');
    click('create');
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(saved()[1].item.connectorSource).toMatchObject({ deletePolicy: 'mark', deletedField: 'voided' });
  });

  it('a repeated test that is not sent leaves the choice of changed records as it was, down to what is saved', async () => {
    const onCreated = await openService({ body: REPORT }, KEPT, { status: 409, body: { error: { code: 'RESOURCE_CONFLICT', message: 'raw', details: { reason: 'trial_running' } } } });
    await toChanged();
    click('back'); click('testAgain');
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(s('reason.testRunning')));
    click('next');
    expect(screen.getByLabelText(s('which'))).toHaveTextContent(tFormat('engine.studio.sync.whichChanged', L, { field: 'Updated At' }));
    click('next');
    expect(screen.getByText(/changed records are read from/)).toBeInTheDocument();
    click('create');
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(saved()[1].item.connectorSource).toMatchObject({ watermark: { field: 'updated_at', param: 'since' }, deletePolicy: 'ignore' });
  });

  it('a repeated test that is answered takes the choice back, and every step says so', async () => {
    const onCreated = await openService({ body: REPORT }, KEPT, { body: REPORT });
    await toChanged();
    click('back'); click('testAgain');
    await waitFor(() => expect(next()).toBeEnabled());
    click('next');
    expect(screen.getByLabelText(s('which'))).toHaveTextContent(s('whichAll'));
    click('next');
    expect(screen.getByText(/all records are read from/)).toBeInTheDocument();
    expect(screen.queryByText(s('blindHint'))).toBeNull();
    click('create');
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(saved()[1].item.connectorSource).not.toHaveProperty('watermark');
  });

  it('goes no further while a test runs, nor when it then reads nothing', async () => {
    let answer = () => {};
    const after = new Promise<void>((done) => { answer = done; });
    await openService({ body: REPORT }, { body: { ...REPORT, outcome: 'timed_out', records: 0, paging: { state: 'not_tried' } }, after });
    click('test');
    await waitFor(() => expect(next()).toBeEnabled());
    click('testAgain');
    expect(next()).toBeDisabled();
    answer();
    expect(await screen.findByText(tFormat('engine.studio.sync.outcome.timed_out', L, { status: '' }))).toBeInTheDocument();
    expect(next()).toBeDisabled();
  });

  it('says how many fields it cannot list', async () => {
    await openService({ body: { ...REPORT, fieldsLeftOut: 12 } });
    click('test');
    await waitFor(() => expect(next()).toBeEnabled());
    click('next');
    expect(screen.getByText(tFormat('engine.studio.sync.fieldsMore', L, { n: 12 }))).toBeInTheDocument();
  });

  it('a described service offers its read operations, and names the start-time parameter it declares', async () => {
    doors.connectors = [DOCUMENTED, SERVICE];
    await openService({ body: REPORT });
    fireEvent.click(screen.getByLabelText(s('source')));
    fireEvent.click(await screen.findByRole('option', { name: 'Orders (documented)' }));
    await waitFor(() => expect(screen.getAllByRole('radio').map((r) => r.textContent)).toEqual(['List orderslistOrders']));
    click('test');
    await waitFor(() => expect(next()).toBeEnabled());
    click('next');
    fireEvent.click(screen.getByLabelText(s('which')));
    fireEvent.click(await screen.findByRole('option', { name: tFormat('engine.studio.sync.whichChanged', L, { field: 'Updated At' }) }));
    expect(screen.getByLabelText(s('since'))).toHaveValue('updated_since');
  });

  it('is asked for the base while a read-only package has no customization package yet', async () => {
    doors.packages = [{ manifest: { id: 'com.acme.crm', name: 'CRM', version: '1.0.0' } }];
    Object.assign(doors, { connectors: [SERVICE], trials: [{ body: REPORT }] });
    render(<SyncWizard open onOpenChange={() => {}} onBack={() => {}} onConnect={() => {}} packageId="com.acme.crm.custom" namespace="crm_custom" target={vi.fn()} locale={L} onCreated={() => {}} />);
    await waitFor(() => expect(screen.queryByText(s('sourceHint'))).toBeInTheDocument());
    fireEvent.click(screen.getByLabelText(s('source')));
    fireEvent.click(await screen.findByRole('option', { name: 'Orders service' }));
    fireEvent.change(await screen.findByLabelText(s('address')), { target: { value: '/orders' } });
    click('test');
    await waitFor(() => expect(tests()[0]?.package).toBe('com.acme.crm'));
  });

  it('a person who may not test it reads what it needs', async () => {
    doors.capabilities = false;
    await openService();
    expect(screen.getByText(tFormat('engine.studio.sync.testNeeds', L, { capabilities: 'manage_metadata, setup.write' }))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: s('test') })).toBeDisabled();
  });
});
