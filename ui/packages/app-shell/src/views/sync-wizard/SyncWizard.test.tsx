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
  scheduled: true as boolean | undefined,
  hostOff: undefined as string | undefined,
  start: { status: 202, body: { data: { runId: 'run_1', scheduled: true } } } as { status: number; body: unknown },
  sent: [] as Array<{ path: string; body: unknown }>,
  capabilities: true,
}));
const DRAFTS: Record<string, unknown> = {
  orders: {
    definition: { label: 'Orders', external: { remoteName: 'orders' }, fields: {
      order_no: { type: 'number', label: 'Order No' }, customer: { type: 'text', label: 'Customer' }, updated_at: { type: 'datetime', label: 'Updated At' },
    } },
    primaryKey: ['order_no'], digits: { order_no: { scale: 0 } },
  },
  regions: { definition: { label: 'Regions', external: { remoteName: 'regions' }, fields: { region_no: { type: 'number', label: 'Region No' }, title: { type: 'text', label: 'Title' } } }, primaryKey: ['region_no'], digits: { region_no: { scale: 0 } } },
  codes: { definition: { label: 'Codes', external: { remoteName: 'codes' }, fields: { code: { type: 'text', label: 'Code' } } }, primaryKey: ['code'] },
  // As the server drafts it, table and columns named by the same rule (`external-column-names-45293.test.ts` of service-datasource).
  '订单表': {
    definition: {
      label: '订单表', external: { remoteName: '订单表', columnMap: { 订单编号: 'dingdan_bianhao', 客户名称: 'kehu_mingcheng' } },
      fields: { dingdan_bianhao: { type: 'number', label: '订单编号' }, kehu_mingcheng: { type: 'text', label: '客户名称' } },
    },
    primaryKey: ['dingdan_bianhao'], digits: { dingdan_bianhao: { scale: 0 } },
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
    if (path === '/datasources') return json({ data: { datasources: [{ name: 'default', schemaMode: 'managed' }, { name: 'erp', label: 'ERP', driver: 'postgres', schemaMode: 'external' }, { name: 'sap', label: 'SAP', driver: 'odata', schemaMode: 'external' }, { name: 'erp_api', label: 'ERP API', driver: 'erp', schemaMode: 'external' }] } });
    if (path.endsWith('/remote-tables')) return json({ data: { tables: Object.keys(DRAFTS).map((id) => { const [name, schema] = id.split('.').reverse(); return { name, schema, columnCount: 3 }; }) } });
    if (path.endsWith('/object-draft')) return json({ data: { draft: DRAFTS[[body.remoteSchema, body.table].filter(Boolean).join('.')] } });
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

import { toast } from 'sonner';
import { t, tFormat } from '../metadata-admin/i18n';
import { emitSaveAdvisories } from '../../providers/saveAdvisoryToast';
import { SyncWizard } from './SyncWizard';

const L = 'en-US' as const;
const s = (key: string) => t(`engine.studio.sync.${key}`, L);
const click = (key: string) => fireEvent.click(screen.getByRole('button', { name: s(key) }));

beforeEach(() => {
  Object.assign(doors, { scheduled: true, hostOff: undefined, start: { status: 202, body: { data: { runId: 'run_1' } } }, sent: [], capabilities: true });
  posture = 'single';
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

async function open(table: string) {
  const onCreated = vi.fn();
  render(
    <SyncWizard
      open onOpenChange={() => {}} onBack={() => {}} onConnect={() => {}} packageId="com.acme.crm" namespace="crm"
      target={async () => ({ packageId: 'com.acme.crm', namespace: 'crm' })} locale={L} onCreated={onCreated}
    />,
  );
  fireEvent.click(await screen.findByRole('radio', { name: new RegExp(table) }));
  await waitFor(() => expect(screen.queryByText(s('reading'))).toBeNull());
  return onCreated;
}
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

  it('offers a database only, not an OData source under whatever driver name', async () => {
    await open('orders');
    fireEvent.click(screen.getByLabelText(s('source')));
    await waitFor(() => expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['ERP']));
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
