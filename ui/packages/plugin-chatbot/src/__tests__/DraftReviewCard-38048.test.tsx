/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * objectstack#38048 — an ask turn that saved drafts ends with a
 * `data-draft-review` part, and the chat draws it as a review card under the
 * answer: one row per draft with its verdict badge and a Review link, one
 * "Review and publish" link per package, and "+N more" for `omitted`.
 *
 * The turns are built from wire parts through `uiMessageToChatMessage`, so the
 * lift (`extractDraftReview`, through the spec's `DraftReviewListSchema`) and
 * the draw are pinned together, the way a streamed conversation reaches the
 * chat.
 *
 * - N rows, the right badges, the right links with accessible names.
 * - A plain click goes through `onOpenReviewLink`; a modified click keeps the
 *   browser's own; the href is the host's `reviewLinkHref`.
 * - With no host `onPublishDraft` the card has no publish and no discard
 *   control.
 * - objectstack#38983 — with one, a row with a `version` and a `publishable`
 *   verdict publishes that one draft through it; any other row shows Publish
 *   disabled with the reason; each result (published, conflict, refused with
 *   the platform's code) stays on its row.
 * - A part the parse refuses draws nothing and does not throw, and the CONTROL
 *   (the same turn with a part that parses) draws the card.
 * - A turn without the part renders as before.
 * - The part is not kept for a history or cache rebuild (live only).
 * - objectstack#45717 — a redraw that gives the answer another id keeps each
 *   row's result, for the version that was published and in its own turn.
 */
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { DRAFT_REVIEW_PART_TYPE, type DraftReviewItemParsed } from '@objectstack/spec/ai';
import { ChatbotEnhanced } from '../ChatbotEnhanced';
import { extractDraftReview, storedAnswerData, uiMessageToChatMessage } from '../mapMessages';
import { STORED_ANSWER_DATA_PARTS } from '../toolResultParsers';
import { groupDraftsByPackage } from '../chat/draftReviewGroups';
import type { DraftReviewPublishResult } from '../chat/DraftReviewCard';

afterEach(() => {
  cleanup();
});

const ISSUE = {
  rule: 'flow-multi-write-unfiltered',
  path: 'flows[0].nodes[1].config.multi',
  where: 'flow "close_invoices" · node "update"',
  message: 'A multi-record write names no filter.',
  hint: 'Add a filter.',
  severity: 'error' as const,
};

const review = (pkg: string, type: string, name: string) => ({
  changes: `/studio/${pkg}/data?changes=review`,
  item: `/studio/${pkg}/metadata/${type}/${name}?review=1`,
});

/** Three drafts in two packages: one publishable, one with two refusals, one withheld. */
const LIST = {
  drafts: [
    {
      type: 'object',
      name: 'acme_invoice',
      package: 'acme',
      label: 'Invoice',
      verdict: { publishable: true, refusals: [], advisories: [] },
      verdictRead: 'turn-end',
      review: review('acme', 'object', 'acme_invoice'),
    },
    {
      type: 'flow',
      name: 'close_invoices',
      package: 'billing',
      verdict: { publishable: false, refusals: [ISSUE, { ...ISSUE, path: 'flows[0].nodes[2].config.multi' }], advisories: [] },
      verdictRead: 'save',
      review: review('billing', 'flow', 'close_invoices'),
    },
    {
      type: 'view',
      name: 'acme_invoice_list',
      package: 'acme',
      verdict: null,
      verdictWithheld: { code: 'PERMISSION_DENIED', message: 'You may not read view drafts.', status: 403 },
      verdictRead: 'turn-end',
      review: review('acme', 'view', 'acme_invoice_list'),
    },
  ],
  omitted: 4,
};

const draftReviewPart = (data: unknown) => ({ type: DRAFT_REVIEW_PART_TYPE, id: 'draft-review', data });

const turn = (parts: unknown[]) =>
  uiMessageToChatMessage({
    id: 'a1',
    role: 'assistant',
    parts: [{ type: 'text', text: 'I saved the invoice object, its list view and the closing flow.' }, ...parts],
  } as never);

const question = { id: 'u1', role: 'user' as const, content: 'Build me invoicing.' };

function renderTurn(
  parts: unknown[],
  props: {
    onOpenReviewLink?: (path: string) => void;
    reviewLinkHref?: (path: string) => string;
    onPublishDraft?: (draft: DraftReviewItemParsed) => Promise<DraftReviewPublishResult>;
  } = {},
) {
  return render(<ChatbotEnhanced messages={[question, turn(parts)]} {...props} />);
}

describe('objectstack#38048 — extractDraftReview reads the part through the spec schema', () => {
  it('lifts the parsed list', () => {
    expect(extractDraftReview([draftReviewPart(LIST)] as never)).toEqual(LIST);
  });

  it('answers undefined for a part the schema refuses, and for a turn without the part', () => {
    expect(extractDraftReview([draftReviewPart({ drafts: [{ ...LIST.drafts[0], extra: 1 }] })] as never)).toBeUndefined();
    expect(extractDraftReview([draftReviewPart({ drafts: [] })] as never)).toBeUndefined();
    expect(extractDraftReview([draftReviewPart('not a list')] as never)).toBeUndefined();
    expect(extractDraftReview([{ type: 'text', text: 'hi' }] as never)).toBeUndefined();
  });

  it('groups rows by package, packages in first-save order', () => {
    const groups = groupDraftsByPackage(extractDraftReview([draftReviewPart(LIST)] as never)!.drafts);
    expect(groups.map((g) => [g.name, g.drafts.map((d) => d.name), g.changes])).toEqual([
      ['acme', ['acme_invoice', 'acme_invoice_list'], '/studio/acme/data?changes=review'],
      ['billing', ['close_invoices'], '/studio/billing/data?changes=review'],
    ]);
  });
});

describe('objectstack#38048 — the card under the answer', () => {
  it('draws one row per draft, with the right badge and Review link', () => {
    renderTurn([draftReviewPart(LIST)]);
    const card = screen.getByTestId('draft-review-card');
    const rows = within(card).getAllByTestId('draft-review-row');
    expect(rows).toHaveLength(3);

    const [invoice, list] = within(within(card).getAllByTestId('draft-review-package')[0]).getAllByTestId('draft-review-row');
    const [flow] = within(within(card).getAllByTestId('draft-review-package')[1]).getAllByTestId('draft-review-row');

    expect(invoice).toHaveTextContent('Invoice');
    expect(invoice).toHaveTextContent('object');
    expect(within(invoice).getByTestId('draft-review-verdict')).toHaveAttribute('data-verdict', 'publishable');
    expect(within(invoice).getByTestId('draft-review-verdict')).toHaveTextContent('Will publish');

    // A draft with no label shows its name.
    expect(flow).toHaveTextContent('close_invoices');
    expect(within(flow).getByTestId('draft-review-verdict')).toHaveAttribute('data-verdict', 'refused');
    expect(within(flow).getByTestId('draft-review-verdict')).toHaveTextContent('2 problems');
    expect(within(flow).getByTestId('draft-review-verdict-at-save')).toBeInTheDocument();

    expect(within(list).getByTestId('draft-review-verdict')).toHaveAttribute('data-verdict', 'withheld');
    expect(within(list).getByTestId('draft-review-verdict')).toHaveTextContent('Verdict withheld');
    expect(within(list).getByTestId('draft-review-verdict')).toHaveAttribute('title', 'You may not read view drafts.');
    expect(within(invoice).queryByTestId('draft-review-verdict-at-save')).toBeNull();

    const invoiceLink = within(invoice).getByRole('link', { name: 'Review the draft Invoice in App Studio' });
    expect(invoiceLink).toHaveAttribute('href', '/studio/acme/metadata/object/acme_invoice?review=1');
    expect(within(flow).getByRole('link', { name: 'Review the draft close_invoices in App Studio' })).toHaveAttribute(
      'href',
      '/studio/billing/metadata/flow/close_invoices?review=1',
    );
  });

  it('draws one Review and publish link per package, and +N more for omitted', () => {
    renderTurn([draftReviewPart(LIST)]);
    const card = screen.getByTestId('draft-review-card');
    const changes = within(card).getAllByTestId('draft-review-changes-link');
    expect(changes.map((a) => [a.getAttribute('aria-label'), a.getAttribute('href')])).toEqual([
      ['Review and publish the drafts of package acme in App Studio', '/studio/acme/data?changes=review'],
      ['Review and publish the drafts of package billing in App Studio', '/studio/billing/data?changes=review'],
    ]);
    expect(within(card).getByTestId('draft-review-omitted')).toHaveTextContent('+4 more');
  });

  it('with no host onPublishDraft, has no publish and no discard control: every control is a review link', () => {
    renderTurn([draftReviewPart(LIST)]);
    const card = screen.getByTestId('draft-review-card');
    expect(within(card).queryAllByRole('button')).toHaveLength(0);
    expect(within(card).getAllByRole('link')).toHaveLength(5);
  });

  it('opens a link through onOpenReviewLink on a plain click, and keeps a modified click the browser\'s', () => {
    const onOpenReviewLink = vi.fn();
    renderTurn([draftReviewPart(LIST)], { onOpenReviewLink, reviewLinkHref: (path) => `/_console${path}` });
    const card = screen.getByTestId('draft-review-card');
    const [acmeChanges] = within(card).getAllByTestId('draft-review-changes-link');
    expect(acmeChanges).toHaveAttribute('href', '/_console/studio/acme/data?changes=review');

    const plain = fireEvent.click(acmeChanges);
    expect(plain).toBe(false); // default prevented
    expect(onOpenReviewLink).toHaveBeenCalledWith('/studio/acme/data?changes=review');

    onOpenReviewLink.mockClear();
    const [itemLink] = within(card).getAllByTestId('draft-review-item-link');
    const modified = fireEvent.click(itemLink, { ctrlKey: true });
    expect(modified).toBe(true);
    expect(onOpenReviewLink).not.toHaveBeenCalled();
  });

  it('draws nothing for a part the parse refuses, and the control draws the card', () => {
    // A review link that is not a Console path: the whole part is refused.
    const bad = { drafts: [{ ...LIST.drafts[0], review: { ...LIST.drafts[0].review, item: 'javascript:alert(1)' } }] };
    expect(() => renderTurn([draftReviewPart(bad)])).not.toThrow();
    expect(screen.queryByTestId('draft-review-card')).toBeNull();
    expect(screen.getByText('I saved the invoice object, its list view and the closing flow.')).toBeInTheDocument();
    cleanup();

    renderTurn([draftReviewPart({ drafts: [LIST.drafts[0]] })]);
    expect(screen.getByTestId('draft-review-card')).toBeInTheDocument();
    expect(screen.queryByTestId('draft-review-omitted')).toBeNull();
  });

  it('a turn without the part renders as before', () => {
    const withoutPart = turn([]);
    expect(withoutPart).not.toHaveProperty('draftReview');
    renderTurn([]);
    expect(screen.queryByTestId('draft-review-card')).toBeNull();
  });
});

describe('objectstack#38048 — live only', () => {
  it('is not a kept data part, so a history or cache rebuild draws no card', () => {
    expect(Object.values(STORED_ANSWER_DATA_PARTS)).not.toContain(DRAFT_REVIEW_PART_TYPE);
    expect(storedAnswerData([draftReviewPart(LIST)] as never)).toEqual({});
  });
});

/** LIST with versions: the publishable invoice and the refused flow carry one, the withheld view too. */
const VERSIONED = {
  ...LIST,
  drafts: [
    { ...LIST.drafts[0], version: 'v-invoice-3' },
    { ...LIST.drafts[1], version: 'v-flow-1' },
    { ...LIST.drafts[2], version: 'v-view-2' },
  ],
};

/** The rows of a rendered card, by draft name. */
function rowsByName() {
  const card = screen.getByTestId('draft-review-card');
  const rows = within(card).getAllByTestId('draft-review-row');
  const byName = (text: string) => rows.find((row) => row.textContent?.includes(text))!;
  return { card, invoice: byName('Invoice'), flow: byName('close_invoices'), view: byName('acme_invoice_list') };
}

describe('objectstack#38983 — Publish on the card, pinned to the version the turn saved', () => {
  it('publishes the one publishable, versioned draft through onPublishDraft and shows it published', async () => {
    const onPublishDraft = vi.fn(async () => ({ kind: 'published' }) as const);
    renderTurn([draftReviewPart(VERSIONED)], { onPublishDraft });
    const { card, invoice } = rowsByName();
    expect(card).toHaveTextContent('Publish a draft here, or review the drafts in App Studio.');

    const button = within(invoice).getByRole('button', { name: 'Publish the draft Invoice' });
    expect(button).toBeEnabled();
    await act(async () => {
      fireEvent.click(button);
    });
    expect(onPublishDraft).toHaveBeenCalledTimes(1);
    expect(onPublishDraft).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'object', name: 'acme_invoice', package: 'acme', version: 'v-invoice-3' }),
    );
    expect(within(invoice).getByTestId('draft-review-publish-result')).toHaveAttribute('data-result', 'published');
    expect(within(invoice).queryByTestId('draft-review-publish')).toBeNull();
  });

  it('offers no Publish on a row that is refused, withheld or carries no version, and says why', () => {
    const onPublishDraft = vi.fn(async () => ({ kind: 'published' }) as const);
    const noVersion = { ...VERSIONED, drafts: [LIST.drafts[0], VERSIONED.drafts[1], VERSIONED.drafts[2]] };
    renderTurn([draftReviewPart(noVersion)], { onPublishDraft });
    const { invoice, flow, view } = rowsByName();

    const cases = [
      [invoice, 'noVersion', 'Publish this draft in App Studio.'],
      [flow, 'refusals', 'Fix the problems before publishing.'],
      [view, 'withheld', 'No verdict was read for this draft, so it cannot be published here.'],
    ] as const;
    for (const [row, block, reason] of cases) {
      const button = within(row).getByTestId('draft-review-publish');
      expect(button).toBeDisabled();
      expect(button).toHaveAttribute('data-block', block);
      expect(button).toHaveAttribute('title', reason);
      expect(button.getAttribute('aria-label')).toContain(reason);
      fireEvent.click(button);
    }
    expect(onPublishDraft).not.toHaveBeenCalled();
  });

  it('shows a draft changed since the turn as a conflict, not published, with no second Publish', async () => {
    const onPublishDraft = vi.fn(async () => ({ kind: 'conflict' }) as const);
    renderTurn([draftReviewPart(VERSIONED)], { onPublishDraft });
    const { invoice } = rowsByName();
    await act(async () => {
      fireEvent.click(within(invoice).getByTestId('draft-review-publish'));
    });
    const result = within(invoice).getByTestId('draft-review-publish-result');
    expect(result).toHaveAttribute('data-result', 'conflict');
    expect(result).toHaveTextContent('Changed since this turn, not published.');
    expect(within(invoice).queryByTestId('draft-review-publish')).toBeNull();
  });

  it('shows the platform\'s refusal with its code, and keeps Publish for another try', async () => {
    const onPublishDraft = vi.fn(async () => ({
      kind: 'refused',
      code: 'PERMISSION_DENIED',
      message: 'You may not publish object metadata.',
    }) as const);
    renderTurn([draftReviewPart(VERSIONED)], { onPublishDraft });
    const { invoice } = rowsByName();
    await act(async () => {
      fireEvent.click(within(invoice).getByTestId('draft-review-publish'));
    });
    const result = within(invoice).getByTestId('draft-review-publish-result');
    expect(result).toHaveAttribute('data-result', 'refused');
    expect(result).toHaveAttribute('data-code', 'PERMISSION_DENIED');
    expect(result).toHaveTextContent('Not published (PERMISSION_DENIED): You may not publish object metadata.');
    expect(within(invoice).getByTestId('draft-review-publish')).toBeEnabled();
  });

  it('goes back to Publish, with nothing said, when the person answers no to the host\'s question (objectstack#47493)', async () => {
    const onPublishDraft = vi.fn(async () => ({ kind: 'cancelled' }) as const);
    renderTurn([draftReviewPart(VERSIONED)], { onPublishDraft });
    const { invoice } = rowsByName();
    await act(async () => {
      fireEvent.click(within(invoice).getByTestId('draft-review-publish'));
    });
    expect(onPublishDraft).toHaveBeenCalledTimes(1);
    expect(within(invoice).queryByTestId('draft-review-publish-result')).toBeNull();
    expect(within(invoice).getByTestId('draft-review-publish')).toBeEnabled();
  });

  it('shows a host that throws as a refusal, never swallows it', async () => {
    const onPublishDraft = vi.fn(async () => {
      throw Object.assign(new Error('Network down'), { code: 'NETWORK_ERROR' });
    });
    renderTurn([draftReviewPart(VERSIONED)], { onPublishDraft });
    const { invoice } = rowsByName();
    await act(async () => {
      fireEvent.click(within(invoice).getByTestId('draft-review-publish'));
    });
    expect(within(invoice).getByTestId('draft-review-publish-result')).toHaveTextContent('Not published (NETWORK_ERROR): Network down');
  });
});

describe('objectstack#45717 — a redraw of the thread keeps what was published', () => {
  const draft = (version: string) => ({ ...LIST.drafts[0], version });
  const answer = (id: string, turnId: string, version = 'v1') => ({
    ...turn([draftReviewPart({ drafts: [draft(version)] })]),
    id,
    turnId,
  });
  const offered = () => screen.queryAllByTestId('draft-review-publish').length;
  const results = () => screen.queryAllByTestId('draft-review-publish-result').map((r) => r.getAttribute('data-result'));

  it('a publish still running when the answer is drawn anew ends on the new card', async () => {
    let done = (_result: DraftReviewPublishResult) => {};
    const onPublishDraft = vi.fn(() => new Promise<DraftReviewPublishResult>((resolve) => { done = resolve; }));
    const { rerender } = render(<ChatbotEnhanced messages={[question, answer('live', 't1')]} onPublishDraft={onPublishDraft} />);
    fireEvent.click(screen.getByTestId('draft-review-publish'));
    rerender(<ChatbotEnhanced messages={[question, answer('stored', 't1')]} onPublishDraft={onPublishDraft} />);
    expect(screen.getByTestId('draft-review-publish')).toBeDisabled();
    await act(async () => done({ kind: 'published' }));
    expect(results()).toEqual(['published']);
    expect(offered()).toBe(0);
  });

  it('a newer version of the draft, and the same draft in another turn, are offered', async () => {
    const onPublishDraft = vi.fn(async () => ({ kind: 'published' }) as const);
    const { rerender } = render(<ChatbotEnhanced messages={[question, answer('a1', 't1')]} onPublishDraft={onPublishDraft} />);
    await act(async () => {
      fireEvent.click(screen.getByTestId('draft-review-publish'));
    });
    expect(results()).toEqual(['published']);
    rerender(<ChatbotEnhanced messages={[question, answer('a1', 't1', 'v2')]} onPublishDraft={onPublishDraft} />);
    expect([results(), offered()]).toEqual([[], 1]);
    rerender(<ChatbotEnhanced messages={[question, answer('a1', 't1'), answer('b1', 't2')]} onPublishDraft={onPublishDraft} />);
    expect([results(), offered()]).toEqual([['published'], 1]);
  });
});
