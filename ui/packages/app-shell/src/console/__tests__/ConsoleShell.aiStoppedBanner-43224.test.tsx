// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The "AI has stopped" banner (objectstack#43224): what each reader sees, and
 * what it costs on the wire.
 *
 * The REAL shell, runtime config, agent catalog and usage reader; only the
 * session and the network are stood in. The route under the shell reads the
 * catalog the way every console layout does (`useAiSurfaceEnabled`).
 */
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';
// The shell reaches these through dynamic imports: loaded here, their first load
// is paid at collection and never inside a case's own time limit.
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import { __resetAgentsCatalog } from '../../../../plugin-chatbot/src/useAgents';

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn(),
    dismiss: vi.fn(), custom: vi.fn(), loading: vi.fn(), promise: vi.fn(),
  }),
  Toaster: () => null,
}));
vi.mock('../RemediationOverlay', () => ({ RemediationOverlay: () => null }));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: vi.fn(),
  useWorkspaceAdminStatus: () => ({ isAdmin: false, isResolved: true }),
}));

import { useAuth } from '@object-ui/auth';
import { initRuntimeConfig, resetRuntimeConfigForTesting } from '../../runtime-config';
import { __resetAiServed } from '../../hooks/aiServedSignal';
import { useAiSurfaceEnabled } from '../../hooks/useAiSurface';
import { AiUsageIndicator } from '../../layout/AiUsageIndicator';
import { ConsoleShell } from '../ConsoleShell';

const copy = (en: string, zh: string) => ({ en, zh, ja: `${en} (ja)`, es: `${en} (es)` });
const TOP_UP = 'https://cloud.example/api/v1/cloud/billing/credits/topup?organization=o1&quantity=10';
const UPGRADE = 'https://cloud.example/_console/plans';
const ADMIN = {
  audience: 'admin',
  messages: copy('AI has stopped. Top up to continue.', 'AI 已停止。充值后即可继续。'),
  action: { kind: 'topUp', labels: copy('Top up now', '立即充值'), url: TOP_UP },
};
const FREE_ADMIN = { ...ADMIN, action: { kind: 'upgrade', labels: copy('Upgrade', '升级') } };
const MEMBER = {
  audience: 'member',
  messages: copy('AI has stopped until 2027-01-01.', 'AI 已停止，2027-01-01 恢复。'),
};

const usageWith = (banner?: unknown) => ({
  pool: { planType: 'paid', fraction: 1, unmetered: false, resetKind: 'monthly', resetsAt: '2027-01-01T00:00:00.000Z', upgrade: false, topUp: true },
  credits: {
    balance: 0,
    includedRemaining: 0,
    purchasedRemaining: 0,
    usedThisMonth: 5000,
    nextGrantAt: '2027-01-01T00:00:00.000Z',
    ...(banner === undefined ? {} : { banner }),
  },
});

function setSignedIn(isAuthenticated: boolean) {
  vi.mocked(useAuth).mockReturnValue({
    isAuthenticated,
    isLoading: false,
    user: isAuthenticated ? { id: 'u1' } : null,
    session: null,
  } as unknown as ReturnType<typeof useAuth>);
}

/** The route: reads the catalog as the layouts do, and may carry the chat header's indicator. */
function Page({ indicator }: { indicator: boolean }) {
  useAiSurfaceEnabled();
  return <div data-testid="route">{indicator ? <AiUsageIndicator apiBase="/api/v1/ai" /> : null}</div>;
}

interface Boot {
  usage?: unknown;
  config?: Record<string, unknown>;
  agents?: Array<{ name: string }>;
  language?: string;
  indicator?: boolean;
  /** A route that reads no catalog, as a sign-in page does not. */
  bare?: boolean;
}

async function boot({ usage, config = {}, agents = [{ name: 'ask' }], language = 'en', indicator = false, bare = false }: Boot) {
  const urls: string[] = [];
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      urls.push(url);
      if (url.endsWith('/runtime/config')) return json(config);
      if (url.endsWith('/ai/agents')) return json({ success: true, data: { agents } });
      if (url.endsWith('/ai/usage')) return json(usage);
      return json({}, 404);
    }),
  );
  await initRuntimeConfig();
  const tree = () => (
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
      <MemoryRouter initialEntries={['/home']}>
        <ConsoleShell>{bare ? <div data-testid="route" /> : <Page indicator={indicator} />}</ConsoleShell>
      </MemoryRouter>
    </I18nProvider>
  );
  const view = render(tree());
  await waitFor(() => expect(screen.getByTestId('route')).toBeInTheDocument());
  await settle();
  const asked = (path: string) => urls.filter((u) => u.endsWith(path)).length;
  return { asked, rerender: () => view.rerender(tree()) };
}

/** Past the catalog's one-frame wait and every request it starts. */
async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 60));
  });
}

describe('ConsoleShell — the "AI has stopped" banner (objectstack#43224)', () => {
  beforeEach(() => {
    __resetAgentsCatalog();
    __resetAiServed();
    setSignedIn(true);
  });
  afterEach(() => {
    resetRuntimeConfigForTesting();
    vi.unstubAllGlobals();
  });

  it('an administrator on a paid plan: the sentence, and a button that opens the served address in a new tab', async () => {
    await boot({ usage: usageWith(ADMIN), config: { upgradeUrl: UPGRADE } });
    const banner = await screen.findByTestId('ai-stopped-banner');
    expect(banner).toHaveAttribute('role', 'status');
    expect(banner).toHaveTextContent(ADMIN.messages.en);
    const button = screen.getByRole('link', { name: 'Top up now' });
    expect(button).toHaveAttribute('href', TOP_UP);
    expect(button).toHaveAttribute('target', '_blank');
    expect(button).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('an administrator on Free: the button uses the declared upgrade address', async () => {
    await boot({ usage: usageWith(FREE_ADMIN), config: { upgradeUrl: UPGRADE, cloudUrl: 'https://cloud.example' } });
    expect(await screen.findByRole('link', { name: 'Upgrade' })).toHaveAttribute('href', UPGRADE);
  });

  it('with no declared upgrade address, the button opens the control plane', async () => {
    await boot({ usage: usageWith(FREE_ADMIN), config: { cloudUrl: 'https://cloud.example' } });
    expect(await screen.findByRole('link', { name: 'Upgrade' })).toHaveAttribute('href', 'https://cloud.example');
  });

  it('with no address at all, the sentence stands without a button', async () => {
    await boot({ usage: usageWith(FREE_ADMIN), config: { cloudUrl: '' } });
    expect(await screen.findByTestId('ai-stopped-banner')).toHaveTextContent(ADMIN.messages.en);
    expect(screen.queryByTestId('ai-stopped-action')).toBeNull();
  });

  it('a member, in their display language: the member sentence and no button', async () => {
    await boot({ usage: usageWith(MEMBER), language: 'zh-CN', config: { upgradeUrl: UPGRADE } });
    const banner = await screen.findByTestId('ai-stopped-banner');
    expect(banner).toHaveTextContent(MEMBER.messages.zh);
    expect(screen.queryByTestId('ai-stopped-action')).toBeNull();
  });

  it('a language the server does not write falls back to English', async () => {
    await boot({ usage: usageWith(MEMBER), language: 'de' });
    expect(await screen.findByTestId('ai-stopped-banner')).toHaveTextContent(MEMBER.messages.en);
  });

  it.each([
    ['no banner, although the balance is 0', undefined],
    ['a malformed banner', { ...MEMBER, audience: 'guest' }],
  ])('%s: nothing renders, and the usage indicator still shows the balance', async (_label, banner) => {
    const { asked } = await boot({ usage: usageWith(banner), indicator: true });
    expect(await screen.findByTestId('ai-usage-balance-compact')).toHaveTextContent('0');
    expect(asked('/ai/usage')).toBe(1);
    expect(screen.queryByTestId('ai-stopped-banner')).toBeNull();
  });

  it('shares one request with the chat header', async () => {
    const { asked } = await boot({ usage: usageWith(ADMIN), indicator: true });
    await screen.findByTestId('ai-stopped-banner');
    await screen.findByTestId('ai-usage-indicator');
    expect(asked('/ai/usage')).toBe(1);
    expect(asked('/ai/agents')).toBe(1);
  });

  it('a runtime with no AI is never asked for usage', async () => {
    const { asked } = await boot({ agents: [], usage: usageWith(ADMIN) });
    expect(asked('/ai/agents')).toBe(1);
    expect(asked('/ai/usage')).toBe(0);
    expect(screen.queryByTestId('ai-stopped-banner')).toBeNull();
  });

  it('a page that reads no catalog gets no request from the banner', async () => {
    const { asked } = await boot({ bare: true, usage: usageWith(ADMIN) });
    expect(asked('/ai/agents')).toBe(0);
    expect(asked('/ai/usage')).toBe(0);
  });

  it('signing out takes the banner down', async () => {
    const { rerender } = await boot({ usage: usageWith(ADMIN) });
    await screen.findByTestId('ai-stopped-banner');
    setSignedIn(false);
    rerender();
    await waitFor(() => expect(screen.queryByTestId('ai-stopped-banner')).toBeNull());
  });
});
