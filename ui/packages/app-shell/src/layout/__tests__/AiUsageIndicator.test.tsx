/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * AiUsageIndicator (ADR-0057 #8) — renders ONE gauge for the ONE AI quota pool
 * (objectui#8524), hides itself when there's nothing to show (fail-soft), surfaces
 * a "running low" hint near the cap, offers the upgrade / top-up CTA (reusing the
 * 429 deep-link), and shows ONE figure in the popover — the pool's used share —
 * never the build / data-Q&A split (objectui#11658). Never a token #.
 */
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { AiUsageResponse, AiMeterUsage } from '../../hooks/useAiUsage';

// The console language the mocked `useObjectTranslation` reports; the credit
// notice cases switch it, `beforeEach` puts it back.
const lang = vi.hoisted(() => ({ current: 'en' }));
vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    // Interpolates `{{name}}` from the options object (mirrors real i18next
    // closely enough for count-driven copy like `resetsWeeklyDays`) — a plain
    // `String(options?.defaultValue ?? key)` would leave `{{count}}` literal.
    t: (key: string, options?: Record<string, unknown>) =>
      String(options?.defaultValue ?? key).replace(/\{\{(\w+)\}\}/g, (_m, name: string) =>
        String(options?.[name] ?? ''),
      ),
    language: lang.current,
  }),
}));
const openMock = vi.fn();
vi.mock('../../console/marketplace/marketplaceApi', () => ({
  cloudConsoleUrl: vi.fn(() => 'https://cloud.example'),
}));
vi.mock('../../hooks/useAiUsage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../hooks/useAiUsage')>()),
  useAiUsage: vi.fn(),
}));
// objectui#11799 — the indicator reads usage only while the agent catalog lists
// an agent, so every case here is a viewer with AI on. AI off is pinned in
// `AiUsageIndicator.aiOff-11799.test.tsx`, over the real catalog hook.
vi.mock('@object-ui/plugin-chatbot/core', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAgents: () => ({ agents: [{ name: 'ask', label: 'Ask' }], isLoading: false, error: undefined, refetch: () => {} }),
}));

import { useAiUsage } from '../../hooks/useAiUsage';
import { AiUsageIndicator } from '../AiUsageIndicator';
import { cloudConsoleUrl } from '../../console/marketplace/marketplaceApi';
import { initRuntimeConfig, resetRuntimeConfigForTesting } from '../../runtime-config';

// The REAL hook, for the cases that drive a wire payload through the parser
// into the component. Loaded at module scope so its import cost is paid in the
// import phase, never inside a test's bounded window.
const { useAiUsage: realUseAiUsage } =
  await vi.importActual<typeof import('../../hooks/useAiUsage')>('../../hooks/useAiUsage');

const pool = (over: Partial<AiMeterUsage> = {}): AiMeterUsage => ({
  planType: 'free',
  fraction: 0.3,
  unmetered: false,
  resetKind: 'daily',
  resetsAt: null,
  upgrade: true,
  topUp: false,
  ...over,
});

function setUsage(usage: AiUsageResponse | null) {
  (useAiUsage as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
    usage,
    loading: false,
    error: undefined,
    refetch: vi.fn(),
  });
}

/** Gauges drawn inside an element — each `MeterGauge` is one `svg`. */
const ringsIn = (el: HTMLElement) => el.querySelectorAll('svg').length;

describe('AiUsageIndicator', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('open', openMock);
    lang.current = 'en';
  });

  it('renders nothing when usage is unknown (null)', () => {
    setUsage(null);
    const { container } = render(<AiUsageIndicator apiBase="/api/v1/ai" />);
    expect(screen.queryByTestId('ai-usage-indicator')).not.toBeInTheDocument();
    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing when the pool is unmetered', () => {
    setUsage({ pool: pool({ unmetered: true, fraction: null }) });
    render(<AiUsageIndicator apiBase="/api/v1/ai" />);
    expect(screen.queryByTestId('ai-usage-indicator')).not.toBeInTheDocument();
  });

  it('renders nothing when the pool fraction is unknown (null)', () => {
    setUsage({ pool: pool({ fraction: null }), breakdown: { build: null, dataChat: null } });
    render(<AiUsageIndicator apiBase="/api/v1/ai" />);
    expect(screen.queryByTestId('ai-usage-indicator')).not.toBeInTheDocument();
  });

  it('draws ONE ring for the pool, even when the split is measured', () => {
    setUsage({ pool: pool({ fraction: 0.5 }), breakdown: { build: 0.3, dataChat: 0.2 } });
    render(<AiUsageIndicator apiBase="/api/v1/ai" />);
    const trigger = screen.getByTestId('ai-usage-indicator');
    expect(ringsIn(trigger)).toBe(1);
    // No token numbers anywhere in the rendered output (D5).
    expect(trigger.textContent ?? '').not.toMatch(/\d{3,}/);
  });

  it('shows a "running low" hint when the pool is near full', () => {
    setUsage({ pool: pool({ fraction: 0.9 }) });
    render(<AiUsageIndicator apiBase="/api/v1/ai" />);
    expect(screen.getByText('Running low')).toBeInTheDocument();
  });

  it('does not show the low hint when the pool has headroom', () => {
    setUsage({ pool: pool({ fraction: 0.2 }) });
    render(<AiUsageIndicator apiBase="/api/v1/ai" />);
    expect(screen.queryByText('Running low')).not.toBeInTheDocument();
  });

  it('opens the upgrade deep-link from the CTA when a free pool is near full', () => {
    setUsage({ pool: pool({ fraction: 0.95, upgrade: true }) });
    render(<AiUsageIndicator apiBase="/api/v1/ai" />);
    fireEvent.click(screen.getByTestId('ai-usage-indicator'));
    fireEvent.click(screen.getByTestId('ai-usage-cta'));
    expect(openMock).toHaveBeenCalledWith('https://cloud.example', '_blank', 'noopener,noreferrer');
  });

  // objectui#11658 item 3 — the popover shows ONE figure. The pool's split
  // (`breakdown`) read「AI 搭建 19% · 数据问询 0%」after a data question asked
  // through the single composer: it cannot attribute a composer turn, so it is
  // not drawn, whatever the wire carries.
  describe('the popover figure (one meter)', () => {
    it("shows the pool's used share as one percentage — and no split, even when the split is measured", () => {
      setUsage({ pool: pool({ fraction: 0.19 }), breakdown: { build: 0.19, dataChat: 0 } });
      render(<AiUsageIndicator apiBase="/api/v1/ai" />);
      fireEvent.click(screen.getByTestId('ai-usage-indicator'));
      const popover = screen.getByTestId('ai-usage-popover');
      expect(screen.getByTestId('ai-usage-pool-used')).toHaveTextContent('19% used');
      // Exactly one percentage in the whole popover: the pool's.
      expect(popover.textContent?.match(/\d+\s?%/g)).toEqual(['19%']);
      expect(screen.queryByTestId('ai-usage-breakdown')).not.toBeInTheDocument();
      expect(popover).not.toHaveTextContent('Build');
      expect(popover).not.toHaveTextContent('Ask');
      expect(ringsIn(popover)).toBe(1);
    });

    it('with no breakdown at all: the same one figure', () => {
      setUsage({ pool: pool({ fraction: 0.5 }) });
      render(<AiUsageIndicator apiBase="/api/v1/ai" />);
      expect(ringsIn(screen.getByTestId('ai-usage-indicator'))).toBe(1);
      fireEvent.click(screen.getByTestId('ai-usage-indicator'));
      expect(screen.getByTestId('ai-usage-pool-used')).toHaveTextContent('50% used');
    });
  });

  // cloud#5832 / objectstack#41633 — on the credit balance the indicator speaks
  // credits: the balance on the trigger, and the balance, this month's use, the
  // purchased credits left and the next grant in the popover.
  describe('the credit balance', () => {
    const NEXT_GRANT = '2027-01-01T00:00:00.000Z';
    const NOTICE_PAID = {
      messages: {
        en: "This month's AI credits are used up. Top up to keep going.",
        zh: '本月 AI 积分已用完，充值后可继续使用。',
        ja: '今月の AI クレジットを使い切りました。',
        es: 'Se agotaron los créditos de IA de este mes.',
      },
      actionLabels: { en: 'Top up credits', zh: '充值积分', ja: 'クレジットを追加購入', es: 'Recargar créditos' },
    };
    const NOTICE_FREE = {
      messages: { ...NOTICE_PAID.messages, en: "This month's AI credits are used up. Upgrade to keep going." },
      actionLabels: { en: 'Upgrade plan', zh: '升级方案', ja: 'プランをアップグレード', es: 'Mejorar plan' },
    };
    const onCredits = (over: Partial<NonNullable<AiUsageResponse['credits']>> = {}, poolOver: Partial<AiMeterUsage> = {}): AiUsageResponse => ({
      pool: pool({ planType: 'paid', fraction: 0.2, resetKind: 'monthly', resetsAt: NEXT_GRANT, upgrade: false, topUp: false, ...poolOver }),
      credits: {
        balance: 12340,
        includedRemaining: 11840,
        purchasedRemaining: 500,
        usedThisMonth: 3210,
        nextGrantAt: NEXT_GRANT,
        ...over,
      },
    });
    const open = () => {
      fireEvent.click(screen.getByTestId('ai-usage-indicator'));
      return screen.getByTestId('ai-usage-popover');
    };

    it('shows the balance on the trigger, and the balance and this month\'s use in the popover', () => {
      setUsage(onCredits());
      render(<AiUsageIndicator apiBase="/api/v1/ai" />);
      expect(screen.getByTestId('ai-usage-balance-compact')).toHaveTextContent('12.3K');
      expect(screen.getByTestId('ai-usage-indicator')).toHaveAttribute('aria-label', 'AI credits: 12,340 left');
      const popover = open();
      expect(popover).toHaveTextContent('AI credits');
      expect(screen.getByTestId('ai-usage-balance')).toHaveTextContent('12,340 credits left');
      expect(screen.getByTestId('ai-usage-used-this-month')).toHaveTextContent('3,210');
      expect(screen.getByTestId('ai-usage-purchased')).toHaveTextContent('500');
      expect(screen.getByTestId('ai-usage-next-grant')).toHaveTextContent('Jan 1, 2027');
      // Credits in place of the percentage, and no weekly reset line.
      expect(screen.queryByTestId('ai-usage-pool-used')).not.toBeInTheDocument();
      expect(popover).not.toHaveTextContent(/%|Resets/);
      expect(screen.queryByTestId('ai-usage-cta')).not.toBeInTheDocument();
    });

    it('names the next grant by its UTC day, so a viewer west of UTC never reads the day before', () => {
      setUsage(onCredits({ nextGrantAt: '2027-02-01T00:00:00.000Z' }));
      render(<AiUsageIndicator apiBase="/api/v1/ai" />);
      open();
      expect(screen.getByTestId('ai-usage-next-grant')).toHaveTextContent('Feb 1, 2027');
    });

    it('draws a balance under 10 with one decimal, never an empty 0 that can still be spent', () => {
      setUsage(onCredits({ balance: 0.4 }, { fraction: 0.99 }));
      render(<AiUsageIndicator apiBase="/api/v1/ai" />);
      open();
      expect(screen.getByTestId('ai-usage-balance')).toHaveTextContent('0.4 credits left');
      expect(screen.getByTestId('ai-usage-balance')).not.toHaveTextContent('Limit reached');
    });

    it('a paid balance at 0: "Limit reached", the server sentence and the top-up button — never "upgrade"', () => {
      setUsage(onCredits({ balance: 0, includedRemaining: 0, purchasedRemaining: 0, notice: NOTICE_PAID }, { fraction: 1, topUp: true }));
      render(<AiUsageIndicator apiBase="/api/v1/ai" />);
      open();
      expect(screen.getByTestId('ai-usage-popover')).toHaveTextContent('Limit reached');
      expect(screen.getByTestId('ai-usage-credit-notice')).toHaveTextContent(NOTICE_PAID.messages.en);
      const cta = screen.getByTestId('ai-usage-cta');
      expect(cta).toHaveTextContent('Top up credits');
      expect(cta).not.toHaveTextContent(/upgrade/i);
      fireEvent.click(cta);
      expect(openMock).toHaveBeenCalledWith('https://cloud.example', '_blank', 'noopener,noreferrer');
    });

    it('a Free balance at 0: the upgrade button', () => {
      setUsage(onCredits(
        { balance: 0, includedRemaining: 0, purchasedRemaining: 0, notice: NOTICE_FREE },
        { planType: 'free', fraction: 1, upgrade: true },
      ));
      render(<AiUsageIndicator apiBase="/api/v1/ai" />);
      open();
      expect(screen.getByTestId('ai-usage-cta')).toHaveTextContent('Upgrade plan');
    });

    it('`upgrade: false, topUp: true` with no server label: our top-up words, never "Upgrade"', () => {
      setUsage(onCredits({ balance: 0, includedRemaining: 0, purchasedRemaining: 0 }, { fraction: 1, topUp: true }));
      render(<AiUsageIndicator apiBase="/api/v1/ai" />);
      open();
      expect(screen.getByTestId('ai-usage-cta')).toHaveTextContent('Top up credits');
      expect(screen.getByTestId('ai-usage-cta')).not.toHaveTextContent(/upgrade/i);
    });

    it('a Developer Edition balance at 0 (no flag, no label): the sentence and no button', () => {
      setUsage(onCredits(
        { balance: 0, includedRemaining: 0, purchasedRemaining: 0, notice: { messages: NOTICE_PAID.messages } },
        { planType: 'free', fraction: 1 },
      ));
      render(<AiUsageIndicator apiBase="/api/v1/ai" />);
      open();
      expect(screen.getByTestId('ai-usage-credit-notice')).toBeInTheDocument();
      expect(screen.queryByTestId('ai-usage-cta')).not.toBeInTheDocument();
    });

    it.each([
      ['zh-Hans', NOTICE_PAID.messages.zh, NOTICE_PAID.actionLabels.zh],
      ['zh-Hant', NOTICE_PAID.messages.zh, NOTICE_PAID.actionLabels.zh],
      ['ja', NOTICE_PAID.messages.ja, NOTICE_PAID.actionLabels.ja],
      ['es', NOTICE_PAID.messages.es, NOTICE_PAID.actionLabels.es],
      ['fr', NOTICE_PAID.messages.en, NOTICE_PAID.actionLabels.en],
    ])('shows the server sentence and button in the console language %s (else English)', (language, text, label) => {
      lang.current = language;
      setUsage(onCredits({ balance: 0, includedRemaining: 0, purchasedRemaining: 0, notice: NOTICE_PAID }, { fraction: 1, topUp: true }));
      render(<AiUsageIndicator apiBase="/api/v1/ai" />);
      open();
      expect(screen.getByTestId('ai-usage-credit-notice')).toHaveTextContent(text);
      expect(screen.getByTestId('ai-usage-cta')).toHaveTextContent(label);
    });

    it('with no `credits`: the one pool figure as before, no credit rows', () => {
      setUsage({ pool: pool({ fraction: 0.4 }) });
      render(<AiUsageIndicator apiBase="/api/v1/ai" />);
      open();
      expect(screen.queryByTestId('ai-usage-credits')).not.toBeInTheDocument();
      expect(screen.queryByTestId('ai-usage-balance-compact')).not.toBeInTheDocument();
      expect(screen.getByTestId('ai-usage-pool-used')).toHaveTextContent('40% used');
    });
  });

  // objectui#11658 item 4 — at low usage the old ring was a short stroked arc
  // over a faint track: the silhouette of a loading spinner. The gauge is a
  // CLOSED outline in the tone colour around a pie wedge, which reads as a
  // quantity at any fraction.
  describe('the gauge glyph (not a spinner)', () => {
    const parts = (svg: SVGElement) => ({
      track: svg.querySelector('[data-gauge-part="track"]'),
      fill: svg.querySelector('[data-gauge-part="fill"]'),
    });

    it.each([0, 0.05, 0.19])('at %s: a full, tone-coloured track around a pie wedge', (fraction) => {
      setUsage({ pool: pool({ fraction }) });
      render(<AiUsageIndicator apiBase="/api/v1/ai" />);
      const svg = screen.getByTestId('ai-usage-indicator').querySelector('svg') as SVGElement;
      const { track, fill } = parts(svg);
      // The track is a closed circle: undashed, drawn in the tone colour, no
      // faded-out opacity class — as visible as the fill.
      expect(track).not.toBeNull();
      expect(track?.getAttribute('stroke')).toBe('currentColor');
      expect(track?.hasAttribute('stroke-dasharray')).toBe(false);
      expect(track?.getAttribute('class') ?? '').not.toMatch(/\/\d+/);
      // The fill is a pie: a circle whose stroke is as wide as its diameter
      // (a sector of a disc), inside the track — never an arc ON the track.
      const r = Number(fill?.getAttribute('r'));
      expect(Number(fill?.getAttribute('stroke-width'))).toBeCloseTo(2 * r);
      expect(Number(track?.getAttribute('r'))).toBeGreaterThan(2 * r);
      // The wedge's share is the pool's fraction.
      const [dash, gap] = (fill?.getAttribute('stroke-dasharray') ?? '').split(' ').map(Number);
      expect(dash / gap).toBeCloseTo(fraction);
    });
  });

  // The wire payload through the REAL parser into the component — the path
  // that went blank when the endpoint became one pool (objectui#8524).
  describe('through the real hook', () => {
    const okResponse = (body: unknown) => ({ headers: new Headers(), ok: true, status: 200, json: async () => body }) as unknown as Response;
    // What the real hook last handed the component — read to know the fetch has
    // settled, so an empty DOM is a reading and not the pre-fetch first frame.
    let last: ReturnType<typeof realUseAiUsage> | undefined;

    beforeEach(() => {
      last = undefined;
      (useAiUsage as unknown as ReturnType<typeof vi.fn>).mockImplementation(
        (options: Parameters<typeof realUseAiUsage>[0]) => (last = realUseAiUsage(options)),
      );
    });
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('renders the ring for a `{ pool }` answer that carries no `breakdown`', async () => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okResponse({ pool: pool({ fraction: 0.4 }) })));
      render(<AiUsageIndicator apiBase="/api/v1/ai" />);
      const trigger = await screen.findByTestId('ai-usage-indicator');
      expect(ringsIn(trigger)).toBe(1);
      expect(last?.error).toBeUndefined();
    });

    it('renders nothing for the retired per-meter `{ meters }` answer', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(
          okResponse({ meters: { build: pool({ fraction: 0.4 }), dataChat: pool({ fraction: 0.1 }) } }),
        ),
      );
      const { container } = render(<AiUsageIndicator apiBase="/api/v1/ai" />);
      await waitFor(() => expect(last?.error).toBeDefined());
      expect(last?.usage).toBeNull();
      expect(container).toBeEmptyDOMElement();
    });

    // cloud#5832 — `credits` through the real parser: rendered when well-formed,
    // dropped alone (the ring and its percentage stay) when not.
    it('renders the balance for an answer that carries `credits`', async () => {
      const credits = { balance: 800, includedRemaining: 800, purchasedRemaining: 0, usedThisMonth: 200, nextGrantAt: '2027-01-01T00:00:00.000Z' };
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okResponse({ pool: pool({ fraction: 0.2, resetKind: 'monthly' }), credits })));
      render(<AiUsageIndicator apiBase="/api/v1/ai" />);
      fireEvent.click(await screen.findByTestId('ai-usage-indicator'));
      expect(screen.getByTestId('ai-usage-balance')).toHaveTextContent('800 credits left');
      expect(screen.getByTestId('ai-usage-used-this-month')).toHaveTextContent('200');
    });

    it('a malformed `credits` still renders the ring and the one pool figure', async () => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okResponse({ pool: pool({ fraction: 0.5 }), credits: { balance: 'x' } })));
      render(<AiUsageIndicator apiBase="/api/v1/ai" />);
      fireEvent.click(await screen.findByTestId('ai-usage-indicator'));
      expect(screen.getByTestId('ai-usage-pool-used')).toHaveTextContent('50% used');
      expect(screen.queryByTestId('ai-usage-credits')).not.toBeInTheDocument();
      expect(last?.error).toBeUndefined();
    });

    // The control plane's one rolling window reaches the reset line through the real parser.
    it('renders the reset line for a `resetKind: weekly` answer', async () => {
      const resetsAt = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(okResponse({ pool: pool({ resetKind: 'weekly', resetsAt }) })),
      );
      render(<AiUsageIndicator apiBase="/api/v1/ai" />);
      fireEvent.click(await screen.findByTestId('ai-usage-indicator'));
      expect(screen.getByText('Resets in 2 hours')).toBeInTheDocument();
      expect(last?.error).toBeUndefined();
    });
  });

  // objectui#7371 — the free plan's `resetKind: 'weekly'` (cloud PR #1852).
  describe('resetKind: weekly', () => {
    const ONE_HOUR_MS = 60 * 60 * 1000;
    const ONE_DAY_MS = 24 * ONE_HOUR_MS;

    it('shows "N days" when resetsAt is more than a day out', () => {
      const resetsAt = new Date(Date.now() + 3 * ONE_DAY_MS).toISOString();
      setUsage({ pool: pool({ resetKind: 'weekly', resetsAt }) });
      render(<AiUsageIndicator apiBase="/api/v1/ai" />);
      fireEvent.click(screen.getByTestId('ai-usage-indicator'));
      expect(screen.getByText('Resets in 3 days')).toBeInTheDocument();
    });

    it('switches to hours when resetsAt is within a day (D5: never a token count)', () => {
      const resetsAt = new Date(Date.now() + 5 * ONE_HOUR_MS).toISOString();
      setUsage({ pool: pool({ resetKind: 'weekly', resetsAt }) });
      render(<AiUsageIndicator apiBase="/api/v1/ai" />);
      fireEvent.click(screen.getByTestId('ai-usage-indicator'));
      expect(screen.getByText('Resets in 5 hours')).toBeInTheDocument();
    });

    it('rounds a reset under an hour away up to 1, never "0 hours"', () => {
      const resetsAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
      setUsage({ pool: pool({ resetKind: 'weekly', resetsAt }) });
      render(<AiUsageIndicator apiBase="/api/v1/ai" />);
      fireEvent.click(screen.getByTestId('ai-usage-indicator'));
      // The test `t` interpolates `defaultValue` without plural selection, so
      // the count is what is pinned here, not the plural form.
      expect(screen.getByText(/^Resets in 1 hours?$/)).toBeInTheDocument();
      expect(screen.queryByText(/Resets in 0\b/)).not.toBeInTheDocument();
    });

    it('shows no reset line when weekly has no resetsAt yet — contract-first, never guessed client-side', () => {
      setUsage({ pool: pool({ resetKind: 'weekly', resetsAt: null }) });
      render(<AiUsageIndicator apiBase="/api/v1/ai" />);
      fireEvent.click(screen.getByTestId('ai-usage-indicator'));
      expect(screen.queryByText(/Resets/)).not.toBeInTheDocument();
    });

    it('falls back to no reset line (not a crash or stale copy) on an unrecognized resetKind', () => {
      // Cast past the union: a future backend value this build doesn't know yet.
      setUsage({ pool: pool({ resetKind: 'quarterly' as unknown as AiMeterUsage['resetKind'] }) });
      expect(() => render(<AiUsageIndicator apiBase="/api/v1/ai" />)).not.toThrow();
      fireEvent.click(screen.getByTestId('ai-usage-indicator'));
      expect(screen.queryByText(/Resets/)).not.toBeInTheDocument();
    });
  });
});

// objectstack#34622 — the call to action opens the control plane's declared
// `upgradeUrl` (served by /api/v1/runtime/config) when the runtime serves one,
// and is unchanged — target and show/hide rule — when it does not. Driven
// through the REAL runtime-config reader: only `fetch` is replaced, for the one
// config request.
describe('AiUsageIndicator — declared upgradeUrl (objectstack#34622)', () => {
  const UPGRADE = 'https://cloud.example/_console/billing?org=acme';
  const cloudMock = cloudConsoleUrl as unknown as ReturnType<typeof vi.fn>;

  async function serveRuntimeConfig(payload: Record<string, unknown>) {
    const realFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => ({ headers: new Headers(), ok: true, json: async () => payload })) as unknown as typeof fetch;
    try {
      await initRuntimeConfig();
    } finally {
      globalThis.fetch = realFetch;
    }
  }

  function openCta() {
    render(<AiUsageIndicator apiBase="/api/v1/ai" />);
    fireEvent.click(screen.getByTestId('ai-usage-indicator'));
    return screen.queryByTestId('ai-usage-cta');
  }

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('open', openMock);
    resetRuntimeConfigForTesting();
  });
  afterEach(() => {
    resetRuntimeConfigForTesting();
    cloudMock.mockImplementation(() => 'https://cloud.example');
  });

  it.each([
    ['upgrade', { upgrade: true, topUp: false }],
    ['top-up', { upgrade: false, topUp: true }],
  ])('declared: the %s CTA opens the declared address, not the Cloud origin', async (_label, flags) => {
    await serveRuntimeConfig({ upgradeUrl: UPGRADE });
    setUsage({ pool: pool({ fraction: 0.95, ...flags }) });
    fireEvent.click(openCta()!);
    expect(openMock).toHaveBeenCalledTimes(1);
    expect(openMock).toHaveBeenCalledWith(UPGRADE, '_blank', 'noopener,noreferrer');
  });

  it('declared on a runtime that names no upstream cloud: the CTA is drawn, to the declared address', async () => {
    cloudMock.mockReturnValue('');
    await serveRuntimeConfig({ upgradeUrl: UPGRADE });
    setUsage({ pool: pool({ fraction: 0.95, upgrade: true }) });
    fireEvent.click(openCta()!);
    expect(openMock).toHaveBeenCalledWith(UPGRADE, '_blank', 'noopener,noreferrer');
  });

  it('declared: a pool with headroom still shows no CTA', async () => {
    await serveRuntimeConfig({ upgradeUrl: UPGRADE });
    setUsage({ pool: pool({ fraction: 0.2, upgrade: true }) });
    expect(openCta()).toBeNull();
  });

  // CONTROL — absent, today's target and today's show/hide rule.
  it('absent: the CTA opens the Cloud origin, as before', async () => {
    await serveRuntimeConfig({ cloudUrl: 'https://cloud.example' });
    setUsage({ pool: pool({ fraction: 0.95, upgrade: true }) });
    fireEvent.click(openCta()!);
    expect(openMock).toHaveBeenCalledWith('https://cloud.example', '_blank', 'noopener,noreferrer');
  });

  it('absent on a runtime that names no upstream cloud: no CTA, as before', async () => {
    cloudMock.mockReturnValue('');
    await serveRuntimeConfig({ singleEnvironment: true });
    setUsage({ pool: pool({ fraction: 0.95, upgrade: true }) });
    expect(openCta()).toBeNull();
  });
});
