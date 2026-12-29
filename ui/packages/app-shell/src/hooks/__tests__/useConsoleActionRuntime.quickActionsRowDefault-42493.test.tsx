/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#42493 — a `defaultFromRow` param opens with the record's current
 * value from BOTH record-page dispatch sites.
 *
 * The console's param prompt seeds `defaultFromRow` from the dispatch's
 * `params._rowRecord` and nothing else. The toolbar (`DeclaredActionsBar`)
 * always stashed the record there; `record:quick_actions` ran the bare def,
 * so the same "rename"-style action opened prefilled from the toolbar and
 * empty from the quick-action bar. The bar now hands the runner the stash too.
 *
 * Both legs mount the real console runtime, the real `ActionProvider` /
 * `ActionRunner` and the real `ActionParamDialog`; only the network, the
 * router and the metadata-label lookups are stood in for.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { ActionProvider, RecordContextProvider } from '@object-ui/react';
import { I18nProvider } from '@object-ui/i18n';
// Module scope, per AGENTS.md 测试纪律: the dialog's widgets sit behind
// `React.lazy`, and this barrel statically re-exports them.
import { getLazyFieldWidget } from '@object-ui/fields';
// Same rule for the permission evaluator the runtime reaches lazily: its first
// load is paid during collection, not inside a test's clock.
import '@objectstack/formula/eval-permissions';
import { RecordQuickActionsRenderer } from '@object-ui/plugin-detail';

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'User', image: null }, activeOrganization: null }),
  createAuthenticatedFetch: () => vi.fn(),
}));
// Only the metadata label lookups are stood in for (no object metadata is
// mounted): every lookup answers its authored fallback, its last argument.
vi.mock('@object-ui/i18n', async (importOriginal) => {
  const passthrough = new Proxy({}, { get: () => (...args: unknown[]) => args[args.length - 1] });
  return {
    ...(await importOriginal<typeof import('@object-ui/i18n')>()),
    useObjectLabel: () => passthrough,
  };
});
vi.mock('../useActionModal', () => ({
  useActionModal: () => ({
    modalHandler: vi.fn(async () => ({ success: true })),
    modalElement: null,
    closeModal: () => {},
    resolveModalTarget: vi.fn(async () => null),
  }),
}));
vi.mock('../../providers/AdapterProvider', () => ({ useAdapter: () => ({}) }));
vi.mock('sonner', () => {
  const fn: any = vi.fn();
  fn.error = vi.fn();
  fn.success = vi.fn();
  return { toast: fn };
});

import { useConsoleActionRuntime } from '../useConsoleActionRuntime';
import { DeclaredActionsBar } from '../../views/DeclaredActionsBar';

void getLazyFieldWidget;
afterEach(() => cleanup());

/**
 * A rename-style action: one text param defaulted from the record's own value.
 * Not field-backed, so the toolbar leg (which receives `actions` and therefore
 * fetches no object def) draws the same control as the quick-action leg.
 */
const RENAME = {
  name: 'rename_organization',
  label: 'Rename',
  type: 'api',
  target: '/api/v1/orgs/{id}/rename',
  locations: ['record_page'],
  params: [{ name: 'name', label: 'Organization name', type: 'text', defaultFromRow: true, required: true }],
};
const ORG_OBJECT = {
  name: 'sys_organization',
  fields: { name: { name: 'name', type: 'text', label: 'Name' } },
  actions: [RENAME],
};
const RECORD = { id: 'org_1', name: 'Acme Holdings' };

/** The record page's ambient provider, wired to the console runtime, as `RecordDetailView` mounts it. */
function ConsolePage({ children }: { children: React.ReactNode }) {
  const runtime = useConsoleActionRuntime({
    dataSource: {},
    objects: [ORG_OBJECT] as any[],
    objectName: 'sys_organization',
  });
  return (
    <ActionProvider {...runtime.actionProviderProps}>
      {children}
      {runtime.dialogs}
    </ActionProvider>
  );
}

function mount(children: React.ReactNode) {
  return render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <RecordContextProvider objectName="sys_organization" recordId={RECORD.id} data={RECORD}>
        {children}
      </RecordContextProvider>
    </I18nProvider>,
  );
}

async function clickRename() {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
  });
  await screen.findByRole('dialog');
}

describe('objectstack#42493 — defaultFromRow prefills from every record-page dispatch site', () => {
  it('record:quick_actions opens the param prompt with the record\'s current value', async () => {
    mount(
      <ConsolePage>
        <RecordQuickActionsRenderer schema={{ actions: [RENAME] } as any} />
      </ConsolePage>,
    );
    await clickRename();
    expect(await screen.findByLabelText(/^Organization name/)).toHaveValue('Acme Holdings');
  });

  it('the toolbar (DeclaredActionsBar) opens the same prompt prefilled, unchanged', async () => {
    mount(
      <DeclaredActionsBar
        objectName="sys_organization"
        record={RECORD}
        location="record_page"
        actions={[RENAME] as any}
      />,
    );
    await clickRename();
    expect(await screen.findByLabelText(/^Organization name/)).toHaveValue('Acme Holdings');
  });
});
