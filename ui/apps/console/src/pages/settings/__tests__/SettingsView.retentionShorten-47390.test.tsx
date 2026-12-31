// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * SettingsView — the Data Retention page says what each object keeps today and
 * asks before a save that erases records sooner (objectstack#47390).
 *
 * The object definitions carry the `lifecycle` blocks the platform ships:
 * `sys_job_run` (30 days from creation), `sys_audit_log` (archived after 90
 * days), `sys_inbox_message` (90 days from a date field), and `sys_recycle_bin`,
 * whose entries carry their own deadline, so no override can shorten them.
 */

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { MetadataCtx, type MetadataContextValue } from '@object-ui/react';
import { createI18n, I18nProvider } from '@object-ui/i18n';

const getSettingsNamespace = vi.fn();
const saveSettingsNamespace = vi.fn();

vi.mock('../api', async () => {
  const actual = await vi.importActual<typeof import('../api')>('../api');
  return {
    ...actual,
    getSettingsNamespace: (...a: unknown[]) => getSettingsNamespace(...a),
    saveSettingsNamespace: (...a: unknown[]) => saveSettingsNamespace(...a),
  };
});
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { SettingsView } from '../SettingsView';
import { declaredWindows, shortenedWindows } from '../retentionWindows';

const LIFECYCLES: Record<string, unknown> = {
  sys_job_run: { class: 'telemetry', retention: { maxAge: '30d' } },
  sys_audit_log: {
    class: 'audit',
    retention: { maxAge: '90d' },
    archive: { after: '90d', to: 'archive', keep: '7y' },
  },
  sys_inbox_message: { class: 'transient', ttl: { field: 'created_at', expireAfter: '90d' } },
  sys_recycle_bin: { class: 'transient', ttl: { field: 'purge_after', expireAfter: '0h' } },
};

const getItem = vi.fn(async (_type: string, name: string) =>
  name in LIFECYCLES
    ? { name, lifecycle: LIFECYCLES[name], fields: { purge_after: { label: 'Purge After' }, created_at: { label: 'Created At' } } }
    : null,
);

const metadata = {
  apps: [], objects: [], dashboards: [], reports: [], pages: [], loading: false, error: null,
  refresh: async () => {}, invalidate: () => {}, ensureType: async () => [], getItemsByType: () => [],
  getItem,
} as unknown as MetadataContextValue;

function payload(overrides: Record<string, unknown>) {
  return {
    manifest: {
      namespace: 'lifecycle',
      label: 'Data Lifecycle',
      specifiers: [
        {
          type: 'map', key: 'retention_overrides', label: 'Custom retention', default: {},
          keyColumn: { label: 'Object' },
          columns: [
            { name: 'maxAge', label: 'From creation', kind: 'duration' },
            { name: 'expireAfter', label: 'From another date', kind: 'duration' },
          ],
          options: [
            { value: 'sys_audit_log', label: 'Audit Log' },
            { value: 'sys_inbox_message', label: 'Inbox Message' },
            { value: 'sys_job_run', label: 'Job Run' },
            { value: 'sys_recycle_bin', label: 'Recycle Bin Entry' },
          ],
        },
        { type: 'number', key: 'growth_alert_rows', label: 'Growth warning', default: 0 },
      ],
    },
    values: {
      retention_overrides: { value: overrides, source: 'tenant', locked: false },
      growth_alert_rows: { value: 0, source: 'default', locked: false },
    },
  };
}

async function open(overrides: Record<string, unknown> = {}, language = 'en') {
  getSettingsNamespace.mockResolvedValue(payload(overrides));
  const i18n = createI18n({ defaultLanguage: language, detectBrowserLanguage: false });
  if (language === 'zh') {
    i18n.addResourceBundle('zh', 'translation', {
      platform: { objects: { sys_recycle_bin: { label: '回收站条目', pluralLabel: '回收站' } } },
    }, true, true);
  }
  render(
    <I18nProvider instance={i18n}>
      <MetadataCtx.Provider value={metadata}>
        <MemoryRouter initialEntries={['/settings/lifecycle']}>
          <Routes>
            <Route path="/settings/:namespace" element={<SettingsView />} />
          </Routes>
        </MemoryRouter>
      </MetadataCtx.Provider>
    </I18nProvider>,
  );
  await screen.findByText('Custom retention');
}

const entry = (object: string) => document.querySelector<HTMLElement>(`[data-map-entry="${object}"]`)!;
const column = (object: string, name: string) => entry(object).querySelector<HTMLElement>(`[data-map-column="${name}"]`)!;
const setPeriod = (object: string, name: string, value: string) =>
  fireEvent.change(within(column(object, name)).getByRole('spinbutton'), { target: { value } });
const pressSave = () => fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
const periods = (root: HTMLElement) =>
  [...root.querySelectorAll('[data-testid="settings-retention-change"] > span')].map((n) => n.textContent);
const question = () => screen.findByTestId('settings-retention-shorten');

beforeEach(() => {
  vi.clearAllMocks();
  saveSettingsNamespace.mockResolvedValue({ values: {} });
});
afterEach(cleanup);

describe('SettingsView — a shorter retention is asked about before it is saved (objectstack#47390)', () => {
  it('names the object, both periods and the loss, and sends nothing until confirmed', async () => {
    await open({ sys_job_run: { maxAge: '30d' } });
    setPeriod('sys_job_run', 'maxAge', '1');
    pressSave();

    const dialog = await question();
    const item = dialog.querySelector<HTMLElement>('[data-retention-object="sys_job_run"]')!;
    expect(item.textContent).toContain('Job Run');
    expect(periods(item)).toEqual(['30 days', '1 day']);
    expect(item.textContent).toMatch(/erased for good/);
    expect(saveSettingsNamespace).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Shorten and save' }));
    await waitFor(() =>
      expect(saveSettingsNamespace).toHaveBeenCalledWith('lifecycle', { retention_overrides: { sys_job_run: { maxAge: '1d' } } }),
    );
  });

  it('Cancel sends nothing and keeps the edit on the page', async () => {
    await open({ sys_job_run: { maxAge: '30d' } });
    setPeriod('sys_job_run', 'maxAge', '1');
    pressSave();
    fireEvent.click(within(await question()).getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByTestId('settings-retention-shorten')).toBeNull());
    expect(saveSettingsNamespace).not.toHaveBeenCalled();
    expect((within(column('sys_job_run', 'maxAge')).getByRole('spinbutton') as HTMLInputElement).value).toBe('1');
  });

  it('removing a row that kept records longer than the default asks too', async () => {
    await open({ sys_job_run: { maxAge: '1y' } });
    fireEvent.click(within(entry('sys_job_run')).getByRole('button', { name: /Remove/ }));
    pressSave();
    expect(periods(await question())).toEqual(['1 year', '30 days']);
  });

  it('a longer period, and a save of another setting, ask nothing', async () => {
    await open({ sys_job_run: { maxAge: '30d' } });
    setPeriod('sys_job_run', 'maxAge', '60');
    fireEvent.change(screen.getByLabelText('Growth warning'), { target: { value: '5' } });
    pressSave();
    await waitFor(() => expect(saveSettingsNamespace).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('settings-retention-shorten')).toBeNull();
  });

  it('an archived object is said to move to the archive, never to be erased', async () => {
    await open({ sys_audit_log: { maxAge: '90d' } });
    setPeriod('sys_audit_log', 'maxAge', '30');
    pressSave();
    const text = (await question()).querySelector('[data-retention-object="sys_audit_log"]')!.textContent!;
    expect(text).toContain('archive');
    expect(text).not.toContain('erased for good');
  });

  it('asks when the object’s own retention cannot be read', async () => {
    await open({ app_unread: { maxAge: '1y' } });
    fireEvent.click(within(entry('app_unread')).getByRole('button', { name: /Remove/ }));
    pressSave();
    expect((await question()).textContent).toContain('could not be read');
  });
});

describe('SettingsView — each retention row shows what stands without it (objectstack#47390)', () => {
  it('shows the default, and draws no inputs for a period the object does not use', async () => {
    await open({ sys_job_run: { maxAge: '7d' } });
    await within(column('sys_job_run', 'maxAge')).findByText('Default: 30 days');
    expect(within(column('sys_job_run', 'expireAfter')).queryByRole('spinbutton')).toBeNull();
    expect(column('sys_job_run', 'expireAfter').textContent).toBe('Not used by this object');
  });

  it('a stored period the object does not use stays editable and says it has no effect', async () => {
    await open({ sys_recycle_bin: { maxAge: '1d' } });
    await within(column('sys_recycle_bin', 'maxAge')).findByText(/No effect/);
    expect(within(column('sys_recycle_bin', 'maxAge')).getByRole('spinbutton')).toBeTruthy();
  });

  it('the recycle bin is found by its name, says where its days are set, and lengthening it asks nothing', async () => {
    await open({ sys_recycle_bin: {} }, 'zh');
    expect(within(entry('sys_recycle_bin')).getByRole('combobox', { name: 'Object' }).textContent).toContain('回收站');
    expect(entry('sys_recycle_bin').textContent).toContain('OS_RECYCLE_BIN_RETENTION_DAYS');
    await within(column('sys_recycle_bin', 'expireAfter')).findByText('默认：“Purge After”一到就清除');
    setPeriod('sys_recycle_bin', 'expireAfter', '1');
    fireEvent.click(screen.getByRole('button', { name: '保存更改' }));
    await waitFor(() => expect(saveSettingsNamespace).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('settings-retention-shorten')).toBeNull();
  });
});

describe('retentionWindows — the windows the sweep reads', () => {
  it('maps each lifecycle block onto the override that replaces it', () => {
    expect(declaredWindows(LIFECYCLES.sys_audit_log)).toEqual({
      maxAge: { period: '90d', from: 'created_at', outcome: 'archive', conditional: false },
    });
    expect(declaredWindows({ archive: { after: '90d' }, ttl: { field: 'due_at', expireAfter: '5d' } })).toEqual({
      expireAfter: { period: '5d', from: 'due_at', outcome: 'archive', conditional: false },
    });
    expect(declaredWindows({ storage: { strategy: 'rotation', shards: 4, unit: 'week' } }).maxAge?.period).toBe('28d');
    expect(declaredWindows({ retention: { maxAge: '7d', onlyWhen: { status: 'completed' } } }).maxAge?.conditional).toBe(true);
    expect(declaredWindows(undefined)).toEqual({});
  });

  it('compares lengths across units, and ignores a period the object never reads', () => {
    const windowsOf = (o: string) => declaredWindows(LIFECYCLES[o]);
    const shortens = (prev: unknown, next: unknown) => shortenedWindows(prev, next, windowsOf).map((s) => s.object);
    expect(shortens({}, { sys_job_run: { maxAge: '5w' } })).toEqual([]);
    expect(shortens({}, { sys_job_run: { maxAge: '4w' } })).toEqual(['sys_job_run']);
    expect(shortens({ sys_job_run: { maxAge: '7d' } }, null)).toEqual([]);
    expect(shortens({}, { sys_recycle_bin: { maxAge: '1d' } })).toEqual([]);
  });
});
