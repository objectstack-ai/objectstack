// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Packages → Import says which parts of an imported app do not work, because
 * this server does not run a service the app requires (objectstack#48202).
 * The REAL locale packs are mounted, so the zh case asserts what a person reads.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';
// Reached through `import()` in function bodies: the first load is paid here, at
// collection, not inside a timed case (check-test-source-alias).
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useWorkspaceAdminStatus: () => ({ isAdmin: true, isResolved: true }),
}));

import { PackagesPage } from './PackagesPage';
import { initRuntimeConfig, resetRuntimeConfigForTesting } from '../../runtime-config';

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const PSA = { id: 'com.acme.psa', name: 'PSA', version: '1.0.0', type: 'app' };

async function serve(installAnswer: { status: number; body: unknown }) {
  resetRuntimeConfigForTesting();
  vi.stubGlobal('fetch', vi.fn(async () => reply(200, { features: { installLocal: true } })));
  await initRuntimeConfig();
  vi.stubGlobal('fetch', vi.fn(async (input: unknown, init?: { method?: string }) => {
    const path = new URL(String(input), 'http://console.test').pathname;
    const method = (init?.method ?? 'GET').toUpperCase();
    if (path === '/api/v1/packages/summary') return reply(200, { success: true, data: { packages: [] } });
    if (path === '/api/v1/cloud-connection/installed') return reply(404, {});
    if (path === '/api/v1/marketplace/install-local' && method === 'GET') return reply(200, { success: true, data: { items: [] } });
    if (path === '/api/v1/marketplace/install-local' && method === 'POST') return reply(installAnswer.status, installAnswer.body);
    return reply(404, { success: false, error: { code: 'NOT_FOUND', message: `no route ${method} ${path}` } });
  }));
}

async function importFile(lang: 'en' | 'zh') {
  render(
    <I18nProvider config={{ defaultLanguage: lang, detectBrowserLanguage: false }}>
      <MemoryRouter initialEntries={['/apps/setup/component/developer/packages']}>
        <PackagesPage />
      </MemoryRouter>
    </I18nProvider>,
  );
  const input = await vi.waitFor(() => {
    const el = document.querySelector('input[type="file"]');
    if (!el) throw new Error('no import input yet');
    return el as HTMLInputElement;
  });
  const file = new File([JSON.stringify(PSA)], 'psa.json', { type: 'application/json' });
  fireEvent.change(input, { target: { files: [file] } });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  resetRuntimeConfigForTesting();
});

const answer = (extra: object) => ({
  status: 200,
  body: { success: true, data: { manifestId: 'com.acme.psa', version: '1.0.0', hotLoaded: true, upgradedFrom: null, ...extra } },
});
const notRunning = {
  rule: 'required-capability-not-running', severity: 'warning', packageId: 'com.acme.psa', path: 'requires',
  message: 'English for the CLI.', hint: '',
  capabilities: [{ capability: 'automation', edition: 'open' }, { capability: 'triggers', edition: 'open' }],
};

describe('Packages → Import says what the server does not run (objectstack#48202)', () => {
  it('zh: what does not work, and who turns it on', async () => {
    await serve(answer({ advisories: [notRunning] }));
    await importFile('zh');
    const note = await screen.findByTestId('missing-capabilities');
    expect([...note.querySelectorAll('p')].map((p) => p.textContent)).toEqual([
      '这个应用的一部分功能在这台服务器上用不了',
      '它的流程不会运行。',
      '服务器没有运行这些服务：automation, triggers。需要由维护服务器的人打开，方法写在服务器日志里。',
    ]);
    expect(screen.queryByTestId('open-addresses')).toBeNull();
  });

  it('CONTROL: an import that lacks nothing draws no such note', async () => {
    await serve(answer({}));
    await importFile('en');
    await screen.findByText(/com\.acme\.psa|PSA/);
    expect(screen.queryByTestId('missing-capabilities')).toBeNull();
  });
});
