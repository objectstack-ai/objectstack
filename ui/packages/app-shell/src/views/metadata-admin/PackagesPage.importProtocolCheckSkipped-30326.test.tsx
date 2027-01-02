// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Packages → Import says when the install door admitted the imported package
 * WITHOUT checking its platform protocol range: the answer's
 * `data.protocolCheckSkipped` (objectstack#30326), drawn under the success
 * sentence. The REAL locale packs are mounted (`I18nProvider`), so the zh case
 * asserts the sentence an administrator reads, not a key.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useWorkspaceAdminStatus: () => ({ isAdmin: true, isResolved: true }),
}));

/** Whether the note's words cannot be fetched, until the reader asks again. */
const words = vi.hoisted(() => ({ fail: false }));
vi.mock('@object-ui/i18n/namespaces/marketplace', async (importOriginal) => {
  const real = await importOriginal<typeof import('@object-ui/i18n/namespaces/marketplace')>();
  const { useState } = await import('react');
  return {
    ...real,
    useMarketplaceNamespace: () => {
      const actual = real.useMarketplaceNamespace();
      const [failed, setFailed] = useState(words.fail);
      return failed ? { status: 'failed', retry: () => setFailed(false) } : actual;
    },
  };
});

// Pay the source's dynamic import at collection, never inside a case's
// clocked window (`check:test-source-alias`).
import '@objectstack/formula/formula-return';
import { PackagesPage } from './PackagesPage';
import { initRuntimeConfig, resetRuntimeConfigForTesting } from '../../runtime-config';
// The page's package form reaches the CEL authoring helpers and the tool
// binding fields, which load these lazily; warmed here so their first load is
// paid at import, not inside a test's bounded wait.
import '@objectstack/formula/eval-permissions';
import '@objectstack/lint';
import '@objectstack/metadata-core';

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const SERVER_MESSAGE = 'SERVER-ENGLISH sentinel: installed without a compatibility check.';
const PSA = { id: 'com.acme.psa', name: 'PSA', version: '1.0.0', type: 'app' };
const MANAGED = { manifestId: 'com.acme.psa', version: '1.0.0', versionId: 'ver_1', installedAt: '2026-11-05T00:00:00Z', hotLoaded: true, upgradedFrom: null };

async function serve(installData: Record<string, unknown>) {
  resetRuntimeConfigForTesting();
  vi.stubGlobal('fetch', vi.fn(async () => reply(200, { features: { installLocal: true } })));
  await initRuntimeConfig();
  vi.stubGlobal('fetch', vi.fn(async (input: unknown, init?: { method?: string }) => {
    const path = new URL(String(input), 'http://console.test').pathname;
    const method = (init?.method ?? 'GET').toUpperCase();
    if (path === '/api/v1/packages/summary') return reply(200, { success: true, data: { packages: [] } });
    if (path === '/api/v1/cloud-connection/installed') return reply(404, {});
    if (path === '/api/v1/marketplace/install-local' && method === 'GET') return reply(200, { success: true, data: { items: [] } });
    if (path === '/api/v1/marketplace/install-local' && method === 'POST') return reply(200, { success: true, data: installData });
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

describe('Packages → Import draws protocolCheckSkipped (objectstack#30326)', () => {
  it('zh: no range — the app by its name, in plain words, in place of the server\'s English (objectstack#39802)', async () => {
    await serve({ ...MANAGED, protocolCheckSkipped: { reason: 'no-range', packageId: 'com.acme.psa', protocolVersion: '18.1.0', message: SERVER_MESSAGE } });
    await importFile('zh');

    const line = await screen.findByTestId('protocol-check-skipped');
    expect(line).toHaveTextContent(/^PSA 没有说明它支持哪个平台版本，因此安装时没有检查兼容性/);
    expect(screen.queryByText(SERVER_MESSAGE)).not.toBeInTheDocument();
  });

  it('en: an unreadable range — the range it declared', async () => {
    await serve({
      ...MANAGED,
      protocolCheckSkipped: {
        reason: 'unparsed-range', packageId: 'com.acme.psa', protocolVersion: '18.1.0',
        requiredRange: 'latest', rangeSource: 'engines.protocol', message: SERVER_MESSAGE,
      },
    });
    await importFile('en');

    const line = await screen.findByTestId('protocol-check-skipped');
    expect(line).toHaveTextContent(/^PSA states the platform version it supports in a form this system cannot read \(latest\), so it was installed without a compatibility check/);
  });

  it('CONTROL: an import whose range was checked draws no such line', async () => {
    await serve({ ...MANAGED });
    await importFile('en');

    await screen.findByText(/com\.acme\.psa/);
    expect(screen.queryByTestId('protocol-check-skipped')).not.toBeInTheDocument();
  });
});

/** objectstack#43415 — the answer's `openAddresses`: what the imported package opens to callers who are not signed in. */
describe('Packages → Import lists the addresses the package opens without a sign-in', () => {
  const address = (path: string, more = {}) => ({ kind: 'endpoint', method: 'POST', path: `/api/v1/apps/psa/${path}`, name: path, packageId: 'com.acme.psa', ...more });

  it('en: the sentence, then each address; one an upgrade added is marked', async () => {
    await serve({ ...MANAGED, openAddresses: [address('intake'), address('status', { new: true })] });
    await importFile('en');
    const note = await screen.findByTestId('open-addresses');
    expect(note).toHaveTextContent('This app opens 2 addresses that anyone can call without signing in:');
    expect([...note.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      'POST /api/v1/apps/psa/intake', 'POST /api/v1/apps/psa/statusNew',
    ]);
  });

  it('en: one address reads as one', async () => {
    await serve({ ...MANAGED, openAddresses: [address('intake')] });
    await importFile('en');
    expect(await screen.findByTestId('open-addresses')).toHaveTextContent(/^This app opens 1 address that anyone can call without signing in:/);
  });

  it('zh: in the reader\'s language', async () => {
    await serve({ ...MANAGED, openAddresses: [address('intake')] });
    await importFile('zh');
    expect(await screen.findByTestId('open-addresses')).toHaveTextContent('此应用开放了 1 个地址，任何人不用登录就能访问：');
  });

  it.each([
    ['en', 'The app is installed, but which of its addresses anyone can call without signing in could not be read.'],
    ['zh', '应用已安装，但没能读取它开放了哪些不用登录就能访问的地址，它可能开放了一些。'],
  ] as const)('%s: a list the runtime could not read is a caution, not silence', async (locale, sentence) => {
    await serve({ ...MANAGED, openAddresses: null });
    await importFile(locale);
    expect(await screen.findByTestId('open-addresses-unread')).toHaveTextContent(sentence);
    expect(screen.queryByTestId('open-addresses')).not.toBeInTheDocument();
  });

  it('words that cannot be fetched say so, and asking again draws the list', async () => {
    words.fail = true;
    try {
      await serve({ ...MANAGED, openAddresses: [address('intake')] });
      await importFile('en');
      const again = await screen.findByRole('button', { name: 'Try Again' });
      expect(screen.queryByTestId('open-addresses')).not.toBeInTheDocument();
      fireEvent.click(again);
      expect(await screen.findByTestId('open-addresses')).toHaveTextContent('POST /api/v1/apps/psa/intake');
    } finally {
      words.fail = false;
    }
  });

  it('CONTROL: a package that opens none draws no list', async () => {
    await serve({ ...MANAGED });
    await importFile('en');
    await screen.findByText(/com\.acme\.psa/);
    expect(screen.queryByTestId('open-addresses')).not.toBeInTheDocument();
  });
});

/** objectstack#44414 — the flows whose short address the import ended, from the answer's `advisories`. */
describe('Packages → Import says which flow\'s short address the import ended', () => {
  const SENTENCE = '流程“接单”的短地址已失效，因为另一个应用现在也有同名流程。';

  it('the server\'s sentence for the person, and no other rule\'s', async () => {
    await serve({ ...MANAGED, advisories: [
      { rule: 'agent-without-ai-service', severity: 'warning', message: 'English.', userMessage: 'Another sentence.' },
      { rule: 'flow-bare-address-ended', severity: 'warning', message: 'English for the CLI.', hint: '', userMessage: SENTENCE },
    ] });
    await importFile('zh');
    await waitFor(() => expect(screen.getByTestId('flow-addresses-ended').textContent).toBe(SENTENCE));
  });
});

/** objectstack#47640 — the unique rules the import left off, because the records here repeat a value. */
describe('Packages → Import says which unique rules are not in force', () => {
  const off = (path: string) => ({ rule: 'unique-rule-not-in-force', severity: 'warning', where: '', path, message: SERVER_MESSAGE, hint: 'run "os migrate apply"' });

  it.each([
    ['en', 'psa_task (several fields together)', 'then import the same file again.'],
    ['zh', 'psa_task（多个字段组合）', '再导入一次同一个文件。'],
  ] as const)('%s: each rule, and that the file is imported again once the records are corrected', async (locale, together, way) => {
    await serve({ ...MANAGED, advisories: [off('objects.psa_task.fields.code'), off('objects.psa_task.indexes')] });
    await importFile(locale);
    const note = await screen.findByTestId('unique-rules-not-in-force');
    expect([...note.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['psa_task › code', together]);
    expect(note).toHaveTextContent(way);
    expect(note).not.toHaveTextContent(SERVER_MESSAGE);
  });

  it('CONTROL: every rule in force: no note', async () => {
    await serve({ ...MANAGED, openAddresses: null, advisories: [{ rule: 'agent-without-ai-service', severity: 'warning', message: 'English.' }] });
    await importFile('en');
    await screen.findByTestId('open-addresses-unread');
    expect(screen.queryByTestId('unique-rules-not-in-force')).not.toBeInTheDocument();
  });
});
