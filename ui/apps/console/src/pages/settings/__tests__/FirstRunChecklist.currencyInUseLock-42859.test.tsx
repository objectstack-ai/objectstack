// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The first-run checklist's basics form: the default currency reads as locked
 * while the server says it is in use, as on the Localization page, and as an
 * ordinary field otherwise (objectstack#42859).
 *
 * The checklist's reads are stubbed at their hook, handing the form the
 * localization namespace the way the server serves it: the live-status banner
 * is present exactly while something uses the currency, and the value is
 * `locked: true` only once the server has recorded it. Save runs the real
 * settings client over a stubbed `fetch`.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider, en } from '@object-ui/i18n';

const { STATE } = vi.hoisted(() => ({ STATE: { data: null as unknown } }));

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ updateOrganization: vi.fn() }),
}));
vi.mock('../firstRunChecklistState', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useFirstRunChecklist: () => STATE.data,
}));

import { FirstRunChecklist } from '../FirstRunChecklist';
import { organizationBasics, type BrowserAnswers } from '../firstRunChecklistLogic';
import { SELF_HOSTED_PROFILE } from '../firstRunChecklistProfile';
import type { FirstRunChecklistData } from '../firstRunChecklistState';
import type { ResolvedSettingValue, SettingsManifest, Specifier } from '../types';

const IN_USE = 'In use by 1 exchange rate. It can change again only once no exchange rate is recorded.';

const SPECIFIERS: Specifier[] = [
  { type: 'text', key: 'locale', label: 'Default locale' },
  { type: 'text', key: 'default_country', label: 'Default country' },
  { type: 'text', key: 'timezone', label: 'Default timezone' },
  { type: 'text', key: 'currency', label: 'Default currency' },
];

function saved(value: string | null, over: Partial<ResolvedSettingValue> = {}): ResolvedSettingValue {
  const source = value === null ? 'default' : 'tenant';
  return { value, source, locked: false, cascadeChain: [{ scope: source, value, effective: true }], ...over } as ResolvedSettingValue;
}

/** The checklist's reading of a localization namespace that states `banner` and holds `currency`. */
function serve(
  currency: ResolvedSettingValue,
  banner?: Specifier,
  from: { browser?: BrowserAnswers; locale?: ResolvedSettingValue; specifiers?: Specifier[] } = {},
) {
  const manifest = {
    namespace: 'localization',
    version: 2,
    label: 'Localization',
    scope: 'tenant',
    specifiers: banner ? [banner, ...(from.specifiers ?? SPECIFIERS)] : from.specifiers ?? SPECIFIERS,
  } as SettingsManifest;
  const values = { locale: from.locale ?? saved('en-US'), default_country: saved('US'), timezone: saved('UTC'), currency };
  const basics = organizationBasics(manifest, values, from.browser ?? {}, 'Acme');
  STATE.data = {
    orgId: 'org_1',
    organizationName: 'Acme',
    setupPath: '/apps/setup',
    opensStudio: false,
    localization: { manifest, values },
    browser: {},
    readings: { profile: SELF_HOSTED_PROFILE, basics },
    rows: [{ id: 'organization_basics', done: false, optional: false }],
    completion: { done: 0, total: 1, complete: false, allDone: false },
    ownApps: [],
    dismissed: false,
    hide: () => {},
    localizationSaved: () => {},
  } satisfies FirstRunChecklistData;
}

const inUse = (over: Partial<Specifier> = {}): Specifier => ({
  type: 'info_banner',
  id: 'live_status',
  label: 'Default currency locked: USD',
  bannerText: IN_USE,
  bannerSeverity: 'info',
  ...over,
});

const fetchMock = vi.fn();
const putBodies = () =>
  fetchMock.mock.calls
    .filter(([, init]) => (init as RequestInit | undefined)?.method === 'PUT')
    .map(([, init]) => JSON.parse(String((init as RequestInit).body)));

const checklist = () => (
  <MemoryRouter>
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <FirstRunChecklist placement="dialog" />
    </I18nProvider>
  </MemoryRouter>
);
let rerender: ReturnType<typeof render>['rerender'];

function openForm(): HTMLElement {
  ({ rerender } = render(checklist()));
  fireEvent.click(screen.getByTestId('first-run-checklist-set-organization_basics'));
  return screen.getByTestId('first-run-checklist-editor-organization_basics');
}
const field = (editor: HTMLElement, name: string) => within(editor).getByLabelText(name) as HTMLInputElement;
const save = () => fireEvent.click(screen.getByTestId('first-run-checklist-save-organization_basics'));

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({
    ok: true, status: 200, statusText: 'OK', headers: new Headers(), json: async () => ({ success: true, data: { values: {} } }),
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('first-run checklist: a default currency in use', () => {
  it.each([
    ['not recorded yet', saved('USD')],
    ['recorded, served locked', saved('USD', { locked: true, lockedReason: 'Recorded in this database' })],
  ])('%s: disabled, with the in-use badge and the reason; the rest of the form still saves', async (_, currency) => {
    serve(currency, inUse());
    const editor = openForm();
    expect(field(editor, 'Default currency').disabled).toBe(true);
    expect(field(editor, 'Default currency').value).toBe('USD');
    expect(within(editor).getByTestId('settings-in-use-lock-badge').textContent).toBe(en.console.settingsView.inUseLockBadge);
    expect(within(editor).queryByText(en.console.settingsView.envLockBadge)).toBeNull();
    expect(within(editor).getByText(IN_USE)).toBeTruthy();

    fireEvent.change(field(editor, 'Default timezone'), { target: { value: 'Asia/Shanghai' } });
    save();
    await waitFor(() => expect(putBodies()).toEqual([{ timezone: 'Asia/Shanghai' }]));
  });

  it('nothing uses it: editable, no badge, and a change is saved', async () => {
    serve(saved('USD'));
    const editor = openForm();
    expect(field(editor, 'Default currency').disabled).toBe(false);
    expect(within(editor).queryByTestId('settings-in-use-lock-badge')).toBeNull();
    fireEvent.change(field(editor, 'Default currency'), { target: { value: 'EUR' } });
    save();
    await waitFor(() => expect(putBodies()).toEqual([{ currency: 'EUR' }]));
  });

  it('in use but not set yet: editable, and the first choice is saved', async () => {
    serve(saved(null), inUse({ label: 'No default currency set', bannerText: 'Choose it below.', bannerSeverity: 'warning' }));
    const editor = openForm();
    expect(field(editor, 'Default currency').disabled).toBe(false);
    expect(within(editor).queryByTestId('settings-in-use-lock-badge')).toBeNull();
    fireEvent.change(field(editor, 'Default currency'), { target: { value: 'EUR' } });
    save();
    await waitFor(() => expect(putBodies()).toEqual([{ currency: 'EUR' }]));
  });

  it('a change typed before a later read finds the currency in use is neither shown nor sent', async () => {
    serve(saved('USD'));
    const editor = openForm();
    fireEvent.change(field(editor, 'Default currency'), { target: { value: 'EUR' } });
    serve(saved('USD'), inUse());
    rerender(checklist());
    fireEvent.change(field(editor, 'Default timezone'), { target: { value: 'Asia/Shanghai' } });
    expect(field(editor, 'Default currency').value).toBe('USD');
    save();
    await waitFor(() => expect(putBodies()).toEqual([{ timezone: 'Asia/Shanghai' }]));
  });
});

describe('first-run checklist: a default currency nobody chose yet (objectstack#46460)', () => {
  const COPY = en.console.settingsView;
  /** The platform's default language: no language is stored, so the browser decides. */
  const NO_LANGUAGE = { value: 'en-US', source: 'default', locked: false } as ResolvedSettingValue;
  /** The currency as the server declares it: any ISO 4217 code is admitted. */
  const DECLARED = SPECIFIERS.map((spec) => (spec.key === 'currency' ? { ...spec, valueDomain: 'iso_4217_currency' } : spec)) as Specifier[];
  const note = (editor: HTMLElement) =>
    within(editor.querySelector<HTMLElement>('[data-settings-key="currency"]')!).queryByTestId('settings-field-note');

  it('the suggestion fills the field, and the line under it says when the currency can no longer be changed; the form\'s own line says it is not saved', () => {
    serve(saved(null), undefined, { browser: { language: 'zh-CN' }, locale: NO_LANGUAGE, specifiers: DECLARED });
    const editor = openForm();
    expect(field(editor, 'Default currency').value).toBe('CNY');
    expect(note(editor)?.textContent).toBe(COPY.currencyUnsetNote);
    expect(note(editor)?.textContent).not.toContain('not saved');
    expect(within(editor).getByText(en.console.firstRunChecklist.organizationBasics.prefilled)).toBeTruthy();
    expect(putBodies()).toEqual([]);
  });

  it('a stored language decides the suggestion before the browser does, and Save is what writes it', async () => {
    serve(saved(null), undefined, { browser: { language: 'zh-CN' }, locale: saved('de-DE'), specifiers: DECLARED });
    const editor = openForm();
    expect(field(editor, 'Default currency').value).toBe('EUR');
    expect(putBodies()).toEqual([]);

    save();
    await waitFor(() => expect(putBodies()).toEqual([{ currency: 'EUR' }]));
  });

  it('another currency typed over the suggestion: the line no longer calls it a suggestion', () => {
    serve(saved(null), undefined, { browser: { language: 'zh-CN' }, locale: NO_LANGUAGE, specifiers: DECLARED });
    const editor = openForm();
    fireEvent.change(field(editor, 'Default currency'), { target: { value: 'EUR' } });
    expect(note(editor)?.textContent).toBe(COPY.currencyUnsetNote);
  });

  it('a currency that is set and not in use carries the line on when it becomes fixed', () => {
    serve(saved('USD'));
    const editor = openForm();
    expect(note(editor)?.textContent).toBe(COPY.currencyChangeableNote);
  });

  it('a currency pinned by the environment carries no such line', () => {
    serve(saved('USD', { source: 'env', locked: true }));
    const editor = openForm();
    expect(note(editor)).toBeNull();
  });
});
