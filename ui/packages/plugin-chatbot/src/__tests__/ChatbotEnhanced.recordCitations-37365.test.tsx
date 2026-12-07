/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * objectstack#37365 (ADR-0160 D9) — an answer draws its verified record
 * citations as chips, and a chip opens the cited record at its section.
 *
 * The turns are built from wire parts through `uiMessageToChatMessage`, so the
 * lift (`extractRecordCitations`, through the spec's `RecordCitationsSchema`)
 * and the draw are pinned together, the way a streamed conversation reaches
 * the chat.
 *
 * - A chip shows the quote; a click calls `onOpenRecord` with the citation's
 *   `object` / `id` and its `anchor`.
 * - A quote taken from a related row still opens the root record: the chip
 *   opens the citation's `object` / `id`, nothing else.
 * - The list is drawn as persisted: nothing is fetched to verify it again.
 * - A part the parse refuses draws nothing, and the CONTROL (the same turn
 *   with a part that parses) draws its chips.
 * - The record-link grammar is unchanged: a fragment is still refused.
 */
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { DRAFT_REVIEW_PART_TYPE, RECORD_CITATIONS_MAX, RECORD_CITATIONS_PART_TYPE } from '@objectstack/spec/ai';
import { ChatbotEnhanced } from '../ChatbotEnhanced';
import { findQuestions } from '../chat/pendingQuestion';
import { extractRecordCitations, uiMessageToChatMessage } from '../mapMessages';
import { parseRecordLink } from '../recordLink';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** A citation to a section of the root record's body. */
const SECTION_CITATION = {
  object: 'policy',
  id: 'pol_7',
  context: 'policy_document',
  anchor: 'scope',
  quote: 'Applies to every contractor on site.',
};

/** A citation whose quote came from a related-list cell: it still names the root record. */
const RELATED_ROW_CITATION = {
  object: 'policy',
  id: 'pol_7',
  context: 'policy_document',
  quote: 'Revision 3 published 2026-10-01',
};

const citationsPart = (data: unknown) => ({ type: RECORD_CITATIONS_PART_TYPE, id: 'record-citations', data });

const question = { id: 'u1', role: 'user' as const, content: 'Who does the policy cover?' };

const chips = () => screen.queryAllByTestId('record-citation');

describe('objectstack#37365 — extractRecordCitations reads the part through the spec schema', () => {
  it('lifts the parsed list', () => {
    expect(extractRecordCitations([citationsPart([SECTION_CITATION, RELATED_ROW_CITATION])] as never)).toEqual([
      SECTION_CITATION,
      RELATED_ROW_CITATION,
    ]);
  });

  it('reads the last part of the type', () => {
    const parts = [citationsPart([SECTION_CITATION]), citationsPart([RELATED_ROW_CITATION])];
    expect(extractRecordCitations(parts as never)).toEqual([RELATED_ROW_CITATION]);
  });

  it.each([
    ['an alias the schema refuses by name (`section` for `anchor`)', [{ ...RELATED_ROW_CITATION, section: 'scope' }]],
    ['a key the schema does not declare', [{ ...SECTION_CITATION, field: 'content' }]],
    ['a citation with no quote', [{ object: 'policy', id: 'pol_7' }]],
    ['more citations than the bound', Array.from({ length: RECORD_CITATIONS_MAX + 1 }, () => SECTION_CITATION)],
    ['data that is not a list', { citations: [SECTION_CITATION] }],
  ])('a part the parse refuses is no list: %s', (_label, data) => {
    expect(extractRecordCitations([citationsPart(data)] as never)).toBeUndefined();
  });

  it('a stored message with no part reads the list back off its last `cite_records` result', () => {
    const cite = (output: unknown) => ({ type: 'tool-cite_records', toolCallId: 'c1', state: 'output-available', input: {}, output });
    const verified = { citations: [SECTION_CITATION], refused: [] };
    expect(extractRecordCitations([cite(verified)] as never)).toEqual([SECTION_CITATION]);
    // The stored tool row keeps the output as the model message part does: a text envelope.
    expect(extractRecordCitations([cite({ type: 'text', value: JSON.stringify(verified) })] as never)).toEqual([SECTION_CITATION]);
    // A result the schema refuses is still no list, and a part, when present, wins.
    expect(extractRecordCitations([cite({ citations: [{ ...SECTION_CITATION, section: 'scope' }] })] as never)).toBeUndefined();
    expect(
      extractRecordCitations([cite(verified), citationsPart([RELATED_ROW_CITATION])] as never),
    ).toEqual([RELATED_ROW_CITATION]);
  });

  it('an empty list, or no part at all, is no list', () => {
    expect(extractRecordCitations([citationsPart([])] as never)).toBeUndefined();
    expect(extractRecordCitations([{ type: 'text', text: 'hi' }] as never)).toBeUndefined();
  });
});

describe('objectstack#40077 — no citation is listed before the turn draws an answer', () => {
  const cite = { type: 'tool-cite_records', toolCallId: 'c1', state: 'output-available', input: {}, output: { ok: true } };
  const search = { type: 'tool-search_knowledge', toolCallId: 's1', state: 'output-available', input: {}, output: { ok: true } };
  const chart = {
    type: 'data-chart',
    id: 'ch1',
    data: { type: 'chart', chartType: 'bar', xAxisKey: 'k', series: [{ dataKey: 'n' }], data: [{ k: 'a', n: 1 }] },
  };
  const turn = (id: string, parts: unknown[], streaming = false) =>
    uiMessageToChatMessage({ id, role: 'assistant', parts } as never, { streaming });
  const draw = (...messages: ReturnType<typeof turn>[]) =>
    render(<ChatbotEnhanced messages={[question, ...messages]} onOpenRecord={vi.fn()} />);
  const list = citationsPart([SECTION_CITATION]);
  const prose = { type: 'text', text: 'It covers contractors.' };

  it('live: none while the answer has not begun; CONTROL: listed once the answer, which does not quote it, has ended', () => {
    const { rerender } = draw(turn('a1', [cite, list], true));
    expect(chips()).toHaveLength(0);
    rerender(<ChatbotEnhanced messages={[question, turn('a1', [cite, list, prose])]} onOpenRecord={vi.fn()} />);
    expect(chips()).toHaveLength(1);
  });

  it('live: a chart drawn before the first word does not bring the list ahead of it; CONTROL: a turn that ends on the chart lists it', () => {
    const { rerender } = draw(turn('a1', [cite, list, chart], true));
    expect(chips()).toHaveLength(0);
    rerender(<ChatbotEnhanced messages={[question, turn('a1', [cite, list, chart])]} onOpenRecord={vi.fn()} />);
    expect(chips()).toHaveLength(1);
  });

  it('a turn that ends on a question card lists them', () => {
    // A question turn ends on the envelope's `reply` as its text; without that
    // text `findQuestions` reads no question and no card is drawn.
    const reply = 'Which policy did you mean?';
    const asked = {
      type: 'tool-ask_which',
      toolCallId: 'q1',
      state: 'output-available',
      input: {},
      output: {
        type: 'text',
        value: JSON.stringify({
          success: true,
          status: 'asked_which',
          question: reply,
          readings: ['Site access', 'Travel'],
          reply,
        }),
      },
    };
    const ended = turn('a1', [cite, list, asked, { type: 'text', text: reply }]);
    expect(findQuestions([question, ended])).toHaveLength(1);
    draw(ended);
    expect(chips()).toHaveLength(1);
  });

  it('a draft review lists them once the turn has ended, not while it streams', () => {
    const drafts = {
      drafts: [
        {
          type: 'object',
          name: 'acme_invoice',
          package: 'acme',
          label: 'Invoice',
          verdict: { publishable: true, refusals: [], advisories: [] },
          verdictRead: 'turn-end',
          review: { changes: '/studio/acme/data?changes=review', item: '/studio/acme/metadata/object/acme_invoice?review=1' },
        },
      ],
    };
    const review = { type: DRAFT_REVIEW_PART_TYPE, id: 'draft-review', data: drafts };
    expect(turn('a1', [review]).draftReview).toBeDefined();
    const { rerender } = draw(turn('a1', [cite, list, review], true));
    expect(chips()).toHaveLength(0);
    rerender(<ChatbotEnhanced messages={[question, turn('a1', [cite, list, review])]} onOpenRecord={vi.fn()} />);
    expect(chips()).toHaveLength(1);
  });

  it('opened from history while the turn still runs: none, whichever step is the last one stored', () => {
    const stored = (id: string, part: unknown) => turn(id, [{ type: 'text', text: '(called a tool)' }, part]);
    const citing = { ...stored('s1', cite), recordCitations: [SECTION_CITATION] } as never;
    const { rerender } = draw(citing);
    expect(chips()).toHaveLength(0);
    rerender(<ChatbotEnhanced messages={[question, citing, stored('s2', search)]} onOpenRecord={vi.fn()} />);
    expect(chips()).toHaveLength(0);
    // CONTROL: the stored answer arrives.
    rerender(<ChatbotEnhanced messages={[question, citing, turn('a1', [prose])]} onOpenRecord={vi.fn()} />);
    expect(chips()).toHaveLength(1);
  });
});

describe('objectstack#39507 — the cited passages are marked where the answer quotes them', () => {
  const quoting = (text: string, parts: unknown[]) =>
    uiMessageToChatMessage({ id: 'a1', role: 'assistant', parts: [{ type: 'text', text }, ...parts] } as never);
  const renderQuoting = (
    text: string,
    parts: unknown[],
    opener: 'opener' | 'none' = 'opener',
  ) => {
    const onOpenRecord = vi.fn();
    render(
      <ChatbotEnhanced
        messages={[question, quoting(text, parts)]}
        {...(opener === 'opener' ? { onOpenRecord } : {})}
      />,
    );
    return onOpenRecord;
  };
  const marked = () => Array.from(document.querySelectorAll('[data-cited-passage]'));

  it('a passage the answer quotes whole opens its record at it', async () => {
    const onOpenRecord = renderQuoting(`- Scope: "${SECTION_CITATION.quote}"`, [citationsPart([SECTION_CITATION])]);
    await vi.waitFor(() => expect(marked()).toHaveLength(1));
    expect(chips()).toHaveLength(0);
    fireEvent.click(marked()[0]);
    expect(onOpenRecord).toHaveBeenCalledWith({
      objectName: 'policy',
      recordId: 'pol_7',
      anchor: 'scope',
      context: SECTION_CITATION.context,
      quote: SECTION_CITATION.quote,
      siblingQuotes: [],
    });
  });

  it('an excerpt of the passage inside quotation marks marks it too; the record carries its other passages', async () => {
    const onOpenRecord = renderQuoting('- Article 3: "every contractor on site"', [citationsPart([SECTION_CITATION, RELATED_ROW_CITATION])]);
    await vi.waitFor(() => expect(marked()).toHaveLength(1));
    fireEvent.click(marked()[0]);
    expect(onOpenRecord).toHaveBeenCalledWith(
      expect.objectContaining({ quote: SECTION_CITATION.quote, siblingQuotes: [RELATED_ROW_CITATION.quote] }),
    );
  });

  it('an excerpt that skips words with an ellipsis still marks its passage', async () => {
    const onOpenRecord = renderQuoting('- Scope: "Applies to every……on site."', [citationsPart([SECTION_CITATION])]);
    await vi.waitFor(() => expect(marked()).toHaveLength(1));
    expect(chips()).toHaveLength(0);
    fireEvent.click(marked()[0]);
    expect(onOpenRecord).toHaveBeenCalledWith(expect.objectContaining({ quote: SECTION_CITATION.quote }));
  });

  it('a citation the answer does not quote is listed as a chip under it; nothing is fetched to verify it again', async () => {
    const fetchSpy = vi.fn(async () => new Response('{}'));
    vi.stubGlobal('fetch', fetchSpy);
    const onOpenRecord = renderQuoting(`"${SECTION_CITATION.quote}"`, [citationsPart([SECTION_CITATION, RELATED_ROW_CITATION])]);
    await vi.waitFor(() => expect(marked()).toHaveLength(1));
    expect(chips()).toHaveLength(1);
    expect(chips()[0]).toHaveTextContent(RELATED_ROW_CITATION.quote);
    fireEvent.click(chips()[0]);
    expect(onOpenRecord).toHaveBeenCalledWith(
      expect.objectContaining({ quote: RELATED_ROW_CITATION.quote, siblingQuotes: [SECTION_CITATION.quote] }),
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('a part that fails the parse marks nothing; CONTROL: the same turn with a part that parses marks its passage', async () => {
    renderQuoting(`"${SECTION_CITATION.quote}"`, [citationsPart([{ ...SECTION_CITATION, section: 'scope' }])]);
    await new Promise((r) => setTimeout(r, 0));
    expect(marked()).toHaveLength(0);
    cleanup();
    renderQuoting(`"${SECTION_CITATION.quote}"`, [citationsPart([SECTION_CITATION])]);
    await vi.waitFor(() => expect(marked()).toHaveLength(1));
  });

  it('with no record opener nothing is marked, and the chips are drawn and open nothing', async () => {
    renderQuoting(`"${SECTION_CITATION.quote}"`, [citationsPart([SECTION_CITATION])], 'none');
    await new Promise((r) => setTimeout(r, 0));
    expect(marked()).toHaveLength(0);
    expect(chips()).toHaveLength(1);
    expect(chips()[0].tagName).not.toBe('BUTTON');
  });

  it('a quote from a related row opens the root record, with no anchor', async () => {
    const onOpenRecord = renderQuoting('- An unquoted answer.', [citationsPart([RELATED_ROW_CITATION])]);
    await vi.waitFor(() => expect(chips()).toHaveLength(1));
    fireEvent.click(chips()[0]);
    expect(onOpenRecord).toHaveBeenCalledWith({
      objectName: 'policy',
      recordId: 'pol_7',
      context: RELATED_ROW_CITATION.context,
      quote: RELATED_ROW_CITATION.quote,
      siblingQuotes: [],
    });
  });
});

describe('objectstack#39507 — what an answer marks is its verified list, no more and no fewer', () => {
  const marked = () => Array.from(document.querySelectorAll('[data-cited-passage]'));
  const answerOf = (text: string, parts: unknown[] = []) =>
    uiMessageToChatMessage({ id: 'a1', role: 'assistant', parts: [{ type: 'text', text }, ...parts] } as never);
  const renderAnswer = (text: string, parts: unknown[]) => {
    const onOpenRecord = vi.fn();
    render(<ChatbotEnhanced messages={[question, answerOf(text, parts)]} onOpenRecord={onOpenRecord} />);
    return onOpenRecord;
  };
  const LINKED = '**出处**\n- [Site safety policy](/record/policy/pol_7)';

  it('a quoted passage no citation covers stays plain text; the 出处 link opens the record with every passage the answer cites', async () => {
    const fetchSpy = vi.fn(async () => new Response('{}'));
    vi.stubGlobal('fetch', fetchSpy);
    const text = `- "${SECTION_CITATION.quote}"\n- "No ladder may stand on a pallet."\n\n${LINKED}`;
    const onOpenRecord = renderAnswer(text, [citationsPart([SECTION_CITATION])]);
    await vi.waitFor(() => expect(marked()).toHaveLength(1));
    expect(marked()[0]).toHaveTextContent(SECTION_CITATION.quote);
    expect(screen.getByText(/No ladder may stand on a pallet/).closest('[data-cited-passage]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Site safety policy' }));
    expect(onOpenRecord).toHaveBeenCalledWith(
      expect.objectContaining({ objectName: 'policy', recordId: 'pol_7', siblingQuotes: [SECTION_CITATION.quote] }),
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('an answer with no citations marks nothing, whatever it quotes or links', async () => {
    renderAnswer(`- "No ladder may stand on a pallet."\n\n${LINKED}`, []);
    await new Promise((r) => setTimeout(r, 0));
    expect(marked()).toHaveLength(0);
    expect(chips()).toHaveLength(0);
  });

  it('a table row the answer quotes with its cells joined by ｜ marks the cited row', async () => {
    const row = { object: 'policy', id: 'pol_7', quote: '| 2 | Fixed asset purchase | land, buildings | 7 |' };
    renderAnswer('- Annex 3 item 2: 「Fixed asset purchase｜land, buildings｜board chair 7」', [citationsPart([row])]);
    await vi.waitFor(() => expect(marked()).toHaveLength(1));
  });

  it('two blocks quoting a passage alike are both marked', async () => {
    const text = `- The policy says "No ladder may stand on a pallet" plainly.\n\n**依据**\n- "No ladder may stand on a pallet."`;
    renderAnswer(text, [citationsPart([{ object: 'policy', id: 'pol_7', quote: 'No ladder may stand on a pallet.' }])]);
    await vi.waitFor(() => expect(marked()).toHaveLength(2));
  });

  it('the block that quotes the most of a passage is the one it marks', async () => {
    const text = `- Ladders: "on a pallet" is not allowed.\n\n**依据**\n- "No ladder may stand on a pallet."`;
    renderAnswer(text, [citationsPart([{ object: 'policy', id: 'pol_7', quote: 'No ladder may stand on a pallet.' }])]);
    await vi.waitFor(() => expect(marked()).toHaveLength(1));
    expect(marked()[0]).toHaveTextContent('No ladder may stand on a pallet.');
  });
});

describe('objectstack#37365 — the record-link grammar is unchanged', () => {
  it('refuses a fragment; CONTROL: the bare record form is read', () => {
    expect(parseRecordLink('/record/policy/pol_7#scope')).toBeNull();
    expect(parseRecordLink('/record/policy/pol_7?section=scope')).toBeNull();
    expect(parseRecordLink('/record/policy/pol_7')).toEqual({ objectName: 'policy', recordId: 'pol_7' });
  });
});
