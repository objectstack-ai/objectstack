/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * SettingsView — Language & Region names the default working calendar's time
 * zone under the organization's time zone row when the two differ
 * (objectstack#39429). Informational only (ADR-0157 D7): a calendar may keep
 * its own zone, so nothing is refused and nothing is changed.
 */

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';

const getSettingsNamespace = vi.fn();
const find = vi.fn();
let adapter: { find: typeof find } | null = { find };

vi.mock('../api', async () => {
  const actual = await vi.importActual<typeof import('../api')>('../api');
  return {
    ...actual,
    getSettingsNamespace: (...a: unknown[]) => getSettingsNamespace(...a),
    saveSettingsNamespace: vi.fn(),
    runSettingsAction: vi.fn(),
  };
});

vi.mock('@object-ui/app-shell', async () => {
  const actual = await vi.importActual<typeof import('@object-ui/app-shell')>('@object-ui/app-shell');
  return { ...actual, useAdapter: () => adapter };
});

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { SettingsView } from '../SettingsView';
import { calendarZoneMismatch, readDefaultCalendar } from '../defaultCalendarZone';

function payload(namespace: string, timezone: string) {
  return {
    manifest: {
      namespace,
      label: 'Language & Region',
      specifiers: [
        { type: 'text', key: 'timezone', label: 'Time zone' },
        { type: 'text', key: 'locale', label: 'Locale' },
      ],
    },
    values: {
      timezone: { value: timezone, source: 'settings', locked: false },
      locale: { value: 'zh-CN', source: 'settings', locked: false },
    },
  };
}

const SHANGHAI_CALENDAR = { name: 'Shanghai HQ Standard', code: 'cn_standard', timezone: 'Asia/Shanghai', is_default: true };

function renderView(namespace = 'localization') {
  return render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <MemoryRouter initialEntries={[`/settings/${namespace}`]}>
        <Routes>
          <Route path="/settings/:namespace" element={<SettingsView />} />
        </Routes>
      </MemoryRouter>
    </I18nProvider>,
  );
}

const rowOf = (key: string) => document.querySelector<HTMLElement>(`[data-settings-key="${key}"]`);

beforeEach(() => {
  vi.clearAllMocks();
  adapter = { find };
});
afterEach(cleanup);

describe('SettingsView — default calendar zone vs organization zone (objectstack#39429)', () => {
  it('zones differ: the time zone row names the calendar and both zones', async () => {
    getSettingsNamespace.mockResolvedValue(payload('localization', 'Asia/Singapore'));
    find.mockResolvedValue({ data: [SHANGHAI_CALENDAR] });
    renderView();

    const note = await screen.findByTestId('settings-field-note');
    expect(rowOf('timezone')!.contains(note)).toBe(true);
    expect(note.textContent).toContain('Asia/Shanghai');
    expect(note.textContent).toContain('Asia/Singapore');
    expect(note.textContent).toContain('Shanghai HQ Standard');
    expect(rowOf('locale')!.querySelector('[data-testid="settings-field-note"]')).toBeNull();
    expect(find).toHaveBeenCalledWith('sys_work_calendar', { $filter: { is_default: true }, $top: 1 });
  });

  it('zones match: no note', async () => {
    getSettingsNamespace.mockResolvedValue(payload('localization', 'Asia/Shanghai'));
    find.mockResolvedValue({ data: [SHANGHAI_CALENDAR] });
    renderView();

    await screen.findByText('Time zone');
    await waitFor(() => expect(find).toHaveBeenCalled());
    await Promise.resolve();
    expect(screen.queryByTestId('settings-field-note')).toBeNull();
  });

  it('no default calendar: no note', async () => {
    getSettingsNamespace.mockResolvedValue(payload('localization', 'Asia/Singapore'));
    find.mockResolvedValue({ data: [] });
    renderView();

    await screen.findByText('Time zone');
    await waitFor(() => expect(find).toHaveBeenCalled());
    await Promise.resolve();
    expect(screen.queryByTestId('settings-field-note')).toBeNull();
  });

  it('a failed calendar read: no note, the page still renders', async () => {
    getSettingsNamespace.mockResolvedValue(payload('localization', 'Asia/Singapore'));
    find.mockRejectedValue(Object.assign(new Error('forbidden'), { status: 403 }));
    renderView();

    await screen.findByText('Time zone');
    await waitFor(() => expect(find).toHaveBeenCalled());
    await Promise.resolve();
    expect(screen.queryByTestId('settings-field-note')).toBeNull();
  });

  it('another namespace with a `timezone` key never reads the calendar', async () => {
    getSettingsNamespace.mockResolvedValue(payload('regional_test', 'Asia/Singapore'));
    find.mockResolvedValue({ data: [SHANGHAI_CALENDAR] });
    renderView('regional_test');

    await screen.findByText('Time zone');
    expect(find).not.toHaveBeenCalled();
    expect(screen.queryByTestId('settings-field-note')).toBeNull();
  });
});

describe('defaultCalendarZone helpers (objectstack#39429)', () => {
  it('readDefaultCalendar takes the name, else the code; null without a row or zone', async () => {
    expect(await readDefaultCalendar({ find: async () => [SHANGHAI_CALENDAR] })).toEqual({
      name: 'Shanghai HQ Standard',
      timezone: 'Asia/Shanghai',
    });
    expect(
      await readDefaultCalendar({ find: async () => ({ data: [{ code: 'cn_standard', timezone: 'Asia/Shanghai' }] }) }),
    ).toEqual({ name: 'cn_standard', timezone: 'Asia/Shanghai' });
    expect(await readDefaultCalendar({ find: async () => ({ data: [] }) })).toBeNull();
    expect(await readDefaultCalendar({ find: async () => ({ data: [{ name: 'x', timezone: '' }] }) })).toBeNull();
  });

  it('calendarZoneMismatch is null for a match, a missing org zone or no calendar', () => {
    const cal = { name: 'HQ', timezone: 'Asia/Shanghai' };
    expect(calendarZoneMismatch('Asia/Singapore', cal)).toEqual({
      calendar: 'HQ',
      calendarZone: 'Asia/Shanghai',
      orgZone: 'Asia/Singapore',
    });
    expect(calendarZoneMismatch('Asia/Shanghai', cal)).toBeNull();
    expect(calendarZoneMismatch(null, cal)).toBeNull();
    expect(calendarZoneMismatch('Asia/Singapore', null)).toBeNull();
  });
});
