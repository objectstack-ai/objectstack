/**
 * objectstack#40300 — one action reads as one row, and the Record column names
 * what changed in the owner's words.
 *
 * Measured on main before this change: the browser sent no filter until a
 * preset was picked, so one auth setting change showed 3 rows, a mail channel
 * save 19 and a public-form switch 7; the Record column showed `timezone`, a
 * raw trail id and "Employee A → organization_admin_no_bypass".
 *
 * Pinned:
 *  - the browser opens with the ledger's `recent` view filter applied (the
 *    view plugin-audit declares first), joined with the bar's filters;
 *  - "Show internal trail" (a switch named by its visible label) drops it, and
 *    turning it off applies it again;
 *  - with no `recent` view served there is no switch and no filter;
 *  - a `config_change` row names the setting by its settings-page words, and a
 *    permission-set grant by the set's served label; the raw id is the tooltip.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const { ADAPTER, STATE, RECENT } = vi.hoisted(() => {
  const RECENT = {
    type: 'grid',
    name: 'recent',
    label: 'Recent',
    data: { provider: 'object', object: 'sys_audit_log' },
    columns: ['created_at'],
    filter: [{ field: 'object_name', operator: 'not_in', value: ['sys_secret', 'sys_metadata_history'] }],
  };
  const STATE = { withRecent: true };
  return {
    STATE,
    RECENT,
    ADAPTER: {
      find: vi.fn(async (object: string) =>
        object === 'sys_user_permission_set'
          ? { data: [{ id: 'g1', permission_set: 'organization_admin', display_title: 'Employee A → organization_admin' }] }
          : { data: [] },
      ),
      findOne: async () => null,
      getObjectSchema: async () => undefined,
      listMetadataItems: vi.fn(async () => [{ name: 'organization_admin', label: 'Organization Administrator' }]),
    },
  };
});

vi.mock('@object-ui/app-shell', async (importOriginal) => {
  const RECENT_VIEW = RECENT;
  return {
    ...(await importOriginal<Record<string, unknown>>()),
    useAdapter: () => ADAPTER,
    useMetadata: () => ({
      objects: [
        { name: 'sys_setting', label: 'Setting' },
        { name: 'sys_user_permission_set', label: 'Permission Set Assignment' },
        STATE.withRecent
          ? { name: 'sys_audit_log', listViews: { recent: RECENT_VIEW, all_events: { ...RECENT_VIEW, name: 'all_events', label: 'All', filter: undefined } } }
          : { name: 'sys_audit_log', listViews: {} },
      ],
    }),
  };
});

import { AuditLogPage } from './AuditLogPage';

const ROWS = [
  {
    id: 'a1', action: 'config_change', object_name: 'sys_setting', record_id: 'sisen4QRXcst-gOe',
    metadata: JSON.stringify({ event: 'settings.set', namespace: 'localization', key: 'timezone' }),
  },
  { id: 'a2', action: 'create', object_name: 'sys_user_permission_set', record_id: 'g1' },
];

let filters: unknown[] = [];

beforeEach(() => {
  filters = [];
  STATE.withRecent = true;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'http://console.test');
      if (url.pathname.endsWith('/api/settings')) {
        return new Response(JSON.stringify({
          manifests: [{ namespace: 'localization', version: 2, label: 'Localization', specifiers: [{ type: 'select', key: 'timezone', label: 'Default timezone' }] }],
        }), { status: 200 });
      }
      const raw = url.searchParams.get('$filter');
      filters.push(raw === null ? null : JSON.parse(raw));
      return new Response(JSON.stringify({ object: 'sys_audit_log', records: ROWS }), { status: 200 });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function settle(): Promise<void> {
  for (let i = 0; i < 8; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

function renderPage() {
  render(
    <MemoryRouter initialEntries={['/apps/setup/component/audit/log']}>
      <Routes>
        <Route path="/apps/:appName/component/audit/log" element={<AuditLogPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

const lastFilter = () => JSON.stringify(filters[filters.length - 1] ?? null);

describe('AuditLogPage — one action, one row; the internal trail behind a switch (objectstack#40300)', () => {
  it('opens with the acts view filter applied', async () => {
    renderPage();
    await settle();
    expect(lastFilter()).toContain('sys_metadata_history');
    expect(screen.getByRole('switch', { name: 'Show internal trail' })).not.toBeChecked();
  });

  it('"Show internal trail" drops the filter, and turning it off applies it again', async () => {
    renderPage();
    await settle();
    fireEvent.click(screen.getByRole('switch', { name: 'Show internal trail' }));
    await settle();
    expect(filters[filters.length - 1]).toBeNull();
    fireEvent.click(screen.getByRole('switch', { name: 'Show internal trail' }));
    await settle();
    expect(lastFilter()).toContain('sys_metadata_history');
  });

  it('the acts filter joins the bar filters', async () => {
    renderPage();
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Recent' }));
    await settle();
    // Choosing the acts view itself sends its filter once, not twice.
    expect(lastFilter().split('sys_metadata_history').length - 1).toBe(1);
  });

  it('with no acts view served there is no switch and no filter', async () => {
    STATE.withRecent = false;
    renderPage();
    await settle();
    expect(screen.queryByRole('switch', { name: 'Show internal trail' })).toBeNull();
    expect(filters[filters.length - 1]).toBeNull();
  });

  it('names a setting and a permission-set grant in words, the raw id as the tooltip', async () => {
    renderPage();
    await settle();
    const setting = screen.getByText('Localization · Default timezone');
    expect(setting).toHaveAttribute('title', 'sisen4QRXcst-gOe');
    expect(screen.getByText('Employee A → Organization Administrator')).toHaveAttribute('title', 'g1');
    expect(screen.queryByText('timezone')).toBeNull();
  });
});
