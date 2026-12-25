/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * objectui#7587 — what a free-plan 429 actually puts on screen, now that the
 * producer moved under this consumer: cloud PR #1852 (the rolling 7-day free
 * quota) left `error.details.resetsTonight` a boolean but inverted its value
 * for the free plan (`true` -> `false`) and started sending an ISO `resetsAt`
 * beside it. `tool-display.ts` reads the flag and not the timestamp.
 *
 * #6385 already pinned that field — about its TYPE ("leaves `resetsTonight`
 * undefined unless a producer sends an actual boolean", `tool-display.test.ts`).
 * The type did not move. A value inversion and a new sibling key are exactly
 * what a type pin cannot see, so this file pins the CONSEQUENCE: the rendered
 * result.
 *
 * The measurement, taken here rather than assumed: after the parser populates
 * `resetsTonight`, NOTHING reads it. `useAiQuotaCopy` — the only consumer of
 * the parsed shape's fields — builds the banner from `message` / `messageEn` /
 * `topUp`; the two other `parseAiQuotaError` call sites in `ChatbotEnhanced`
 * use it as a yes/no predicate. So the free plan's inversion is invisible here,
 * and the answer to "does this render nothing, or does it render a false
 * promise?" is RENDERS NOTHING: every word the user gets about when the
 * allowance returns is the server's own sentence, passed through verbatim.
 *
 * That is worth pinning in both directions. The banner is pinned by exact
 * accounting (title + server sentence + CTA, and nothing else), so a reset line
 * of our own cannot appear unnoticed; and the flag is pinned as inert, so the
 * day someone wires "resets tonight" copy to a boolean that is now `false` for
 * exactly the plan that needs the answer, this file says so.
 */
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import * as React from 'react';
import { ChatbotEnhanced } from '../ChatbotEnhanced';
import { PLATFORM_LOCALE_READ_ALIASES, PLATFORM_LOCALE_TAGS } from '@objectstack/spec/system';
import { parseAiQuotaError } from '../tool-display';

/** The server-owned refusal prose, as the cloud guardrail sends it. */
const FREE_PLAN_ZH = 'AI 额度已用完，9 月 13 日恢复；升级后可继续使用。';
const FREE_PLAN_EN =
  'Your free AI allowance is used up. It comes back on 13 Sep — upgrade to keep going.';
/** The ISO instant cloud PR #1852 added; no reader in this package. */
const RESETS_AT = '2026-09-13T00:00:00Z';

/**
 * The free plan's post-#1852 wire shape: the declared envelope (ADR-0112) with
 * the ledger code, `resetsTonight` now `false`, and `resetsAt` beside it —
 * tagged the way `sendAwareFetch` tags a POST refused before any tokens
 * streamed.
 */
function freePlanRefusal(resetsTonight: boolean): Error {
  const e = new Error(
    JSON.stringify({
      success: false,
      error: {
        code: 'AI_ALLOWANCE_EXHAUSTED',
        message: FREE_PLAN_ZH,
        category: 'rate_limit',
        details: {
          messageEn: FREE_PLAN_EN,
          upgrade: true,
          topUp: false,
          resetsTonight,
          resetsAt: RESETS_AT,
        },
      },
    }),
  ) as Error & { notSent?: boolean; status?: number };
  e.notSent = true;
  e.status = 429;
  return e;
}

function renderRefusal(resetsTonight: boolean) {
  return render(
    <ChatbotEnhanced
      placeholder="Ask…"
      messages={[]}
      onSendMessage={vi.fn()}
      onUpgrade={vi.fn()}
      error={freePlanRefusal(resetsTonight)}
    />,
  );
}

describe('free-plan 429 banner — the reset promise nobody makes (objectui#7587)', () => {
  it('renders the server sentence and nothing of our own about the reset', () => {
    renderRefusal(false);
    const banner = screen.getByRole('alert');

    // Exact accounting: three parts, each with a named source — our own title,
    // the server's sentence verbatim, and the CTA `topUp` picks. Anything this
    // package starts deriving from the 429's reset fields has to land inside
    // this string, so it cannot arrive unnoticed.
    expect(banner.textContent).toBe(`Upgrade needed${FREE_PLAN_EN}Upgrade plan`);

    // The two halves of "renders nothing": the instant the producer sent never
    // reaches the DOM, and no reset copy of our own stands in for it. (The
    // package HAS such copy for the separate `GET /api/v1/ai/usage` surface —
    // "Resets tonight" / "Resets in N days" in `@object-ui/i18n` — which is a
    // different envelope on a different screen, and none of it is here.)
    expect(banner.textContent).not.toContain(RESETS_AT);
    expect(banner.textContent).not.toMatch(/resets?\s+(?:tonight|tomorrow|in\b)/i);
  });

  it('renders identically whether the producer says resetsTonight true or false', () => {
    // The control first: the two envelopes really do differ where it counts,
    // so a green invariance below is a measurement and not a fixture that
    // forgot to vary its input.
    expect(parseAiQuotaError(freePlanRefusal(false))?.resetsTonight).toBe(false);
    expect(parseAiQuotaError(freePlanRefusal(true))?.resetsTonight).toBe(true);

    const first = renderRefusal(false);
    const withFalse = screen.getByRole('alert').innerHTML;
    first.unmount();

    const second = renderRefusal(true);
    const withTrue = screen.getByRole('alert').innerHTML;
    second.unmount();

    // The inversion cloud PR #1852 shipped changes not one byte of what the
    // free-plan user sees. That is the state #7587 measured this file into
    // existence to record — and the assertion that turns red the day the flag
    // alone starts driving copy, which is the failure the card feared.
    expect(withTrue).toBe(withFalse);
  });
});

/**
 * cloud#4853 — the banner's title and action follow the refusal's own
 * next-step flags. The 429 the composer actually receives carries no
 * planType/resetKind, only the flags in `error.details` beside the server's
 * sentence. Each fixture below is the cloud guardrail's body for that plan and
 * window, so the card's acceptance reads 1:1 against what reaches the banner.
 */
describe('quota banner — title and action follow upgrade / topUp (cloud#4853)', () => {
  const DEVELOPER_ZH = '本周的 AI 额度已用完，将于 9 月 13 日重置。开发者组织不提供升级。';
  const DEVELOPER_EN =
    "You've used this week's AI allowance. It resets on September 13. A developer organization has no upgrade.";

  function refusal(details: Record<string, unknown>, message = DEVELOPER_ZH): Error {
    const e = new Error(
      JSON.stringify({
        success: false,
        error: { code: 'AI_ALLOWANCE_EXHAUSTED', message, category: 'rate_limit', details },
      }),
    ) as Error & { notSent?: boolean; status?: number };
    e.notSent = true;
    e.status = 429;
    return e;
  }

  function renderZh(error: Error, onUpgrade = vi.fn()) {
    render(
      <I18nProvider config={{ defaultLanguage: 'zh', detectBrowserLanguage: false }}>
        <ChatbotEnhanced placeholder="Ask…" messages={[]} onSendMessage={vi.fn()} onUpgrade={onUpgrade} error={error} />
      </I18nProvider>,
    );
    return screen.getByRole('alert');
  }

  it('developer plan (upgrade:false, no topUp key): neutral title and no action', () => {
    const banner = renderZh(refusal({ messageEn: DEVELOPER_EN, upgrade: false, resetsTonight: false, resetsAt: RESETS_AT }));
    expect(banner).not.toHaveTextContent('需要升级');
    expect(screen.queryByRole('button', { name: '升级方案' })).toBeNull();
    expect(banner.querySelectorAll('button')).toHaveLength(0);
    // The notice still says when it frees up: the server's sentence, verbatim.
    expect(banner.textContent).toBe(`AI 积分已用完${DEVELOPER_ZH}`);
  });

  it('paid plan, weekly allowance (topUp:true): a top-up action, not an upgrade', () => {
    const onUpgrade = vi.fn();
    const banner = renderZh(
      refusal({ messageEn: 'Weekly allowance used up.', upgrade: false, topUp: true }, '本周的 AI 额度已用完。'),
      onUpgrade,
    );
    expect(banner).not.toHaveTextContent('需要升级');
    expect(screen.queryByRole('button', { name: '升级方案' })).toBeNull();
    screen.getByRole('button', { name: '充值积分' }).click();
    expect(onUpgrade).toHaveBeenCalledTimes(1);
  });

  it('free plan (upgrade:true): the upgrade heading and button stay', () => {
    const banner = renderZh(refusal({ messageEn: FREE_PLAN_EN, upgrade: true }, FREE_PLAN_ZH));
    expect(banner).toHaveTextContent('需要升级');
    expect(screen.getByRole('button', { name: '升级方案' })).toBeInTheDocument();
  });
});

// objectstack#41633 — a spent AI credit balance's 429 (cloud#5834) carries its
// sentence and button label in several languages; the banner reads them in the
// console's language, and the button's verb still follows the flags.
describe('a spent credit balance: the server copy in the console language', () => {
  const MESSAGES = {
    en: "This month's AI credits are used up. Top up to keep going.",
    zh: '本月 AI 积分已用完，充值后可继续使用。',
    ja: '今月の AI クレジットを使い切りました。追加購入すると続けられます。',
    es: 'Se agotaron los créditos de IA de este mes. Recargue para continuar.',
  };
  const LABELS = { en: 'Top up credits', zh: '充值积分', ja: 'クレジットを追加購入', es: 'Recargar créditos' };

  function spent(details: Record<string, unknown>): Error {
    const e = new Error(
      JSON.stringify({
        success: false,
        error: { code: 'AI_ALLOWANCE_EXHAUSTED', message: MESSAGES.zh, category: 'rate_limit', details },
      }),
    ) as Error & { notSent?: boolean; status?: number };
    e.notSent = true;
    e.status = 429;
    return e;
  }

  function renderIn(language: string, error: Error, onUpgrade = vi.fn()) {
    render(
      <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
        <ChatbotEnhanced placeholder="Ask…" messages={[]} onSendMessage={vi.fn()} onUpgrade={onUpgrade} error={error} />
      </I18nProvider>,
    );
    return screen.getByRole('alert');
  }

  it.each([
    ['ja', MESSAGES.ja, LABELS.ja],
    ['es', MESSAGES.es, LABELS.es],
    ['en', MESSAGES.en, LABELS.en],
  ])('%s: the sentence and the button in that language', (language, text, label) => {
    const banner = renderIn(language, spent({ messageEn: MESSAGES.en, upgrade: false, topUp: true, messages: MESSAGES, actionLabels: LABELS }));
    expect(banner).toHaveTextContent(text);
    expect(screen.getByRole('button', { name: label })).toBeInTheDocument();
  });

  it('a label with no flag behind it draws no button', () => {
    const banner = renderIn('en', spent({ messageEn: MESSAGES.en, upgrade: false, topUp: false, messages: MESSAGES, actionLabels: LABELS }));
    expect(banner.querySelectorAll('button')).toHaveLength(0);
  });

  // objectstack#45195 — the platform's languages, from its own table.
  const EVERY = Object.fromEntries(PLATFORM_LOCALE_TAGS.map((tag) => [tag, `sentence ${tag}`]));
  const EVERY_LABEL = Object.fromEntries(PLATFORM_LOCALE_TAGS.map((tag) => [tag, `button ${tag}`]));

  it.each(PLATFORM_LOCALE_TAGS)('%s: the sentence and the button the server sent in that language', (tag) => {
    const banner = renderIn(tag, spent({ upgrade: false, topUp: true, messages: EVERY, actionLabels: EVERY_LABEL }));
    expect(banner).toHaveTextContent(`sentence ${tag}`);
    expect(screen.getByRole('button', { name: `button ${tag}` })).toBeInTheDocument();
  });

  it.each(PLATFORM_LOCALE_TAGS)('%s: an answer in `en zh ja es` alone reads as it did before', (tag) => {
    const base = (['zh', 'ja', 'es'] as const).find((code) => tag.startsWith(code)) ?? 'en';
    const banner = renderIn(tag, spent({ upgrade: false, topUp: true, messages: MESSAGES, actionLabels: LABELS }));
    expect(banner).toHaveTextContent(MESSAGES[base]);
    expect(screen.getByRole('button', { name: LABELS[base] })).toBeInTheDocument();
  });

  it.each(Object.entries(PLATFORM_LOCALE_READ_ALIASES))('a sentence sent under %s is the %s one', (alias, tag) => {
    const { [tag]: own, ...rest } = EVERY;
    expect(parseAiQuotaError(spent({ messages: { ...rest, [alias]: own } }))?.messages).toEqual(EVERY);
  });

  it('a language with no words is only absent; English with none refuses the copy', () => {
    const { ko: _ko, ...rest } = EVERY;
    for (const none of ['', '  ', 7, undefined])
      expect(parseAiQuotaError(spent({ messages: { ...EVERY, ko: none } }))?.messages).toEqual(rest);
    // A blank tag does not hide the words sent under its other spelling.
    expect(parseAiQuotaError(spent({ messages: { ...EVERY, ja: ' ', 'ja-JP': 'x' } }))?.messages).toEqual({ ...EVERY, ja: 'x' });
    for (const messages of [{ ...EVERY, en: '' }, { ...EVERY, en: '  ' }, { ko: 'x' }, ['x'], 'x', null]) {
      const parsed = parseAiQuotaError(spent({ messages, actionLabels: messages }));
      expect(parsed).not.toBeNull();
      expect(parsed).not.toHaveProperty('messages');
      expect(parsed).not.toHaveProperty('actionLabels');
    }
  });
});

// objectstack#41633 — a turn the server ended on the AI allowance (turn end
// reason `credit_exhausted`, cloud#5048) gets, above the composer, the one button
// the host's reading of the balance names. objectstack#44160 — and no words of
// ours: the server's own sentence in the answer says what happened, and it may
// say that something is left, so the row's text is exactly the button's label.
describe('an answer whose turn ended on the AI allowance', () => {
  const ANSWER = 'What is left does not cover this request. A shorter question may still go through.';
  const ended = (reason: string) => [
    { id: 'u1', role: 'user' as const, content: 'Summarize the pipeline' },
    {
      id: 'a1',
      role: 'assistant' as const,
      content: ANSWER,
      turnEnd: { turnId: 't1', reason, wrapUp: true, resumable: false, resumesLeft: 0, stopped: false },
    },
  ];

  function renderEnded(
    props: Partial<React.ComponentProps<typeof ChatbotEnhanced>>,
    { reason = 'credit_exhausted', language = 'en' } = {},
  ) {
    return render(
      <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
        <ChatbotEnhanced placeholder="Ask…" messages={ended(reason) as never} onSendMessage={vi.fn()} {...props} />
      </I18nProvider>,
    );
  }

  it.each([
    ['en', 'topUp', 'Top up credits'],
    ['en', 'upgrade', 'Upgrade plan'],
    ['zh', 'topUp', '充值积分'],
    ['zh', 'upgrade', '升级方案'],
  ] as const)('%s, %s: the button, and not a word beside it', (language, creditAction, label) => {
    const onUpgrade = vi.fn();
    renderEnded({ onUpgrade, creditAction }, { language });
    expect(screen.getByTestId('chat-credit-exhausted-turn').textContent).toBe(label);
    screen.getByRole('button', { name: label }).click();
    expect(onUpgrade).toHaveBeenCalledTimes(1);
  });

  it('the button is worded by the server where it words it', () => {
    renderEnded({ onUpgrade: vi.fn(), creditAction: 'topUp', creditActionLabel: 'Add credits' });
    expect(screen.getByTestId('chat-credit-exhausted-turn').textContent).toBe('Add credits');
  });

  it.each([
    ['no next step known (no reading yet, a Developer Edition)', { creditAction: null, onUpgrade: vi.fn() }],
    ['a host with no door to open', { creditAction: 'topUp' as const }],
  ])('%s: the answer alone, no empty bar', (_case, props) => {
    renderEnded(props);
    expect(screen.getByText(ANSWER)).toBeInTheDocument();
    expect(screen.queryByTestId('chat-credit-exhausted-turn')).toBeNull();
    expect(screen.queryByTestId('chat-credit-exhausted-cta')).toBeNull();
  });

  it('CONTROL: a turn that ended for another reason draws no notice', () => {
    renderEnded({ onUpgrade: vi.fn(), creditAction: 'topUp' }, { reason: 'answered' });
    expect(screen.queryByTestId('chat-credit-exhausted-turn')).toBeNull();
  });
});
