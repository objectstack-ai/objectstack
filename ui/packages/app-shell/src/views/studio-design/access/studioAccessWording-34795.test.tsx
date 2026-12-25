// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#34795 — the Studio permissions page in business wording (zh-CN):
 *
 *   • an accepted member-access suggestion reads as one sentence, and its
 *     action reads 「取消默认授予」 while it makes the same call 撤销 made
 *     (the dismiss door on the accepted row, ADR-0090 D5/D9 unchanged);
 *   • the page text carries no 「Everyone 岗位」, no 「OWD」 and no 「CRUD」.
 *
 * Harness: `studioAccessSuggestions-33158`'s — the
 * metadata client doubled, the suggested-bindings API doubled at its module,
 * the real `SuggestedBindingsPanel` and the real page — mounted in zh the
 * way `AutomationsPillar.newSimilar-28567` mounts its zh pins.
 */

import '@testing-library/jest-dom/vitest';
// The source under test reaches these through dynamic imports: their first load is paid at collection.
import '@objectstack/lint';
import '@objectstack/metadata-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nProvider, createI18n } from '@object-ui/i18n';
// The zh pins read the studio zh catalogue, which loads lazily.
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
await loadStudioCatalogue('zh');

const PKG = 'app.ti8v.meeting_notes';
const SET = 'app_ti8v_member_access';

const api = vi.hoisted(() => ({
  list: vi.fn(),
  confirm: vi.fn(),
  dismiss: vi.fn(),
  reopen: vi.fn(),
}));

vi.mock('../../../services/suggestedBindingsApi', () => ({
  listSuggestedBindings: api.list,
  confirmSuggestedBinding: api.confirm,
  dismissSuggestedBinding: api.dismiss,
  reopenSuggestedBinding: api.reopen,
}));

const client = {
  withPreviewDrafts() {
    return this;
  },
  list: vi.fn(async (type: string) => {
    if (type === 'permission') return [{ name: SET, label: '组织成员', isDefault: true }];
    if (type === 'object') {
      return [
        { name: 'ti8v_meeting', label: '会议' },
        { name: 'ti8v_todo', label: '待办事项' },
      ];
    }
    return [];
  }),
  listDrafts: vi.fn(async () => []),
  layered: vi.fn(async () => ({
    effective: { name: SET, label: '组织成员', isDefault: true, objects: {}, fields: {} },
    code: null,
    overlay: null,
    overlayScope: null,
  })),
  getDraft: vi.fn(async () => null),
  get: vi.fn(async () => ({ fields: [] })),
  save: vi.fn(async (_t: string, _n: string, payload: Record<string, unknown>) => payload),
  reset: vi.fn(),
};

vi.mock('../../metadata-admin/useMetadata', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    useMetadataClient: () => client,
    useMetadataTypes: () => ({
      loading: false,
      error: null,
      entries: [{ type: 'permission', label: 'Permission', allowEnvironmentOverlay: true }],
    }),
  };
});
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock('../../metadata-admin/AccessExplainPanel', () => ({ AccessExplainPanel: () => null }));

import { t } from '../../metadata-admin/i18n';
import { AccessSetAt } from '../__tests__/accessSetsMount';
// Dynamic imports the source under test reaches: their first load is paid here, at
// collection, never inside a case's clock (`check:test-source-alias`).
import '@object-ui/plugin-editor';
import '@objectstack/formula';
import '@objectstack/formula/formula-return';
import '@objectstack/spec/kernel';

window.matchMedia = ((query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
  dispatchEvent: () => false,
})) as unknown as typeof window.matchMedia;

// The page reads the package list; one double for the whole file, so no late read finds the network.
vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ packages: [] }), { status: 200 })));

const zh = (key: string) => t(key, 'zh-CN');

const ACCEPTED = {
  id: 'sug_member',
  package_id: PKG,
  permission_set_name: SET,
  anchor: 'everyone' as const,
  status: 'confirmed' as const,
  deployment_decision: true,
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

async function mountZh() {
  const i18n = createI18n({ defaultLanguage: 'zh', detectBrowserLanguage: false, resources: { zh: {} } });
  render(
    <I18nProvider instance={i18n}>
      <AccessSetAt packageId={PKG} name={SET} />
    </I18nProvider>,
  );
  await screen.findByTestId(`suggested-binding-${SET}`);
}

describe('objectstack#34795 — the accepted suggestion reads as one business sentence', () => {
  it('reads the card sentence, and its action reads 取消默认授予', async () => {
    api.list.mockResolvedValue([ACCEPTED]);
    await mountZh();
    const row = screen.getByTestId(`suggested-binding-${SET}`);
    expect(row).toHaveAttribute('data-state', 'accepted');
    expect(row).toHaveTextContent('所有成员默认拥有这个权限集，新加入的人也会自动拥有。');
    expect(within(row).getByRole('button', { name: '取消默认授予' })).toBeInTheDocument();
  });

  it('取消默认授予 makes the call 撤销 made: the dismiss door, once, on the accepted row', async () => {
    api.list.mockResolvedValue([ACCEPTED]);
    api.dismiss.mockResolvedValue({ ...ACCEPTED, status: 'dismissed' });
    await mountZh();
    fireEvent.click(screen.getByRole('button', { name: '取消默认授予' }));
    await waitFor(() => expect(api.dismiss).toHaveBeenCalledTimes(1));
    expect(api.dismiss).toHaveBeenCalledWith('sug_member');
    expect(api.confirm).not.toHaveBeenCalled();
    expect(api.reopen).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.getByTestId(`suggested-binding-${SET}`)).toHaveAttribute('data-state', 'dismissed'),
    );
  });

  it('a pending suggestion names the set by its label, never by its machine name', async () => {
    api.list.mockResolvedValue([{ ...ACCEPTED, status: 'pending' as const, deployment_decision: false }]);
    await mountZh();
    const row = screen.getByTestId(`suggested-binding-${SET}`);
    expect(row).toHaveTextContent('「组织成员」');
    expect(row.textContent).not.toContain(SET);
  });
});

describe('objectstack#34795 — the open set in business terms', () => {
  it('the page text carries no Everyone 岗位, no OWD and no CRUD', async () => {
    api.list.mockResolvedValue([ACCEPTED]);
    await mountZh();
    const text = document.body.textContent ?? '';
    expect(text).not.toContain('Everyone');
    expect(text).not.toContain('OWD');
    expect(text).not.toContain('CRUD');
    // CONTROL: the scan reads the rendered page — the sentence and the title are in it.
    expect(text).toContain('所有成员默认拥有这个权限集');
    expect(screen.getByTestId('studio-access-set-title')).toHaveTextContent('组织成员');
  });
});

/**
 * objectstack#41723 (objectstack#39472 item 6, ruling A) — the question Grant
 * asks on the Studio page, in the business wording above: the set by its
 * label, the position as 所有成员 / 所有已登录用户 (never 「Everyone 岗位」, never
 * the machine set name) and the package; Cancel makes no confirm call. And the
 * locale-presence check: the three keys answer in en and in zh, each with its
 * own text and the same placeholders.
 */
describe('objectstack#41723 — the Grant question in zh, and its keys in en and zh', () => {
  const PENDING = { ...ACCEPTED, status: 'pending' as const, deployment_decision: false };

  it('Grant asks in the business words: the set label, 所有成员, the package; no Everyone, no machine name', async () => {
    api.list.mockResolvedValue([PENDING]);
    await mountZh();
    fireEvent.click(screen.getByRole('button', { name: '默认授予' }));
    const dialog = await screen.findByTestId('suggested-binding-grant-confirm-dialog');
    expect(dialog).toHaveTextContent('将「组织成员」默认授予所有成员？');
    expect(dialog).toHaveTextContent(`本环境中的所有已登录用户都会立即获得 ${PKG} 的「组织成员」权限集`);
    expect(dialog.textContent).not.toContain('Everyone');
    expect(dialog.textContent).not.toContain(SET);
    expect(within(dialog).getByRole('button', { name: '授予所有成员' })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: '取消' }));
    await waitFor(() => expect(screen.queryByTestId('suggested-binding-grant-confirm-dialog')).toBeNull());
    expect(api.confirm).not.toHaveBeenCalled();
    expect(screen.getByTestId(`suggested-binding-${SET}`)).toHaveAttribute('data-state', 'pending');
  });

  it('the three keys are present in en and zh, translated, with the same placeholders', () => {
    const keys = {
      'engine.studio.access.suggestGrantConfirmTitle': ['set'],
      'engine.studio.access.suggestGrantConfirmBody': ['package', 'set'],
      'engine.studio.access.suggestGrantConfirmAction': [],
    } as const;
    const placeholders = (v: string) => [...new Set(Array.from(v.matchAll(/\{(\w+)\}/g), (m) => m[1]))].sort();
    for (const [key, want] of Object.entries(keys)) {
      const enText = t(key, 'en');
      const zhText = zh(key);
      expect(enText, `${key} en`).not.toBe(key);
      expect(zhText, `${key} zh`).not.toBe(key);
      expect(zhText, `${key} zh is not the en copy`).not.toBe(enText);
      expect(zhText, `${key} zh is Chinese`).toMatch(/\p{Script=Han}/u);
      expect(placeholders(enText), `${key} en placeholders`).toEqual([...want]);
      expect(placeholders(zhText), `${key} zh placeholders`).toEqual([...want]);
    }
  });
});
