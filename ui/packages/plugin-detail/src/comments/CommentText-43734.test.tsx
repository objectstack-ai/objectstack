/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A sent comment is drawn as its preview was (objectstack#43734): the marks the
 * comment box writes and the mentions, on every surface that prints a comment,
 * and never as HTML.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { FeedItem } from '@object-ui/types';
import { RichTextCommentInput } from '../RichTextCommentInput';
import { RecordActivityTimeline } from '../RecordActivityTimeline';
import { DETAIL_DEFAULT_TRANSLATIONS } from '../useDetailTranslation';
import { CommentText, commentLine } from './CommentText';
import { CommentThread } from './CommentThread';
import { ViewCommentsPanel } from './ViewCommentsPanel';

const PEOPLE = [
  { id: 'u-grace', label: 'Grace Hopper' },
  { id: 'u-zhang', label: '张三' },
];

const FORMATTED = [
  '**Visit tomorrow** with @Grace Hopper',
  'bring the *signed* copy, run `a*b*c`',
  '- quote **v2**',
  '- samples',
  'thanks',
  '```',
  'const x = 2 * 3 * 4;',
  '```',
].join('\n');

const HOSTILE = '<img src=x onerror="alert(1)"> <script>alert(2)</script> **<b>x</b>** @<i>y</i>';

const comment = (body: string, extra: Partial<FeedItem> = {}): FeedItem => ({
  id: 'c1',
  type: 'comment',
  actor: 'Ada',
  body,
  createdAt: '2026-12-23T08:00:00Z',
  ...extra,
});

afterEach(() => cleanup());

function previewOf(text: string): string {
  const { container, unmount } = render(
    <RichTextCommentInput value={text} onChange={vi.fn()} mentionSuggestions={PEOPLE} />,
  );
  fireEvent.click(screen.getByTitle(DETAIL_DEFAULT_TRANSLATIONS['detail.preview']));
  const html = container.querySelector('[data-comment-preview]')!.innerHTML;
  unmount();
  return html;
}

const thread = (body: string, replies: FeedItem[] = []) => (
  <CommentThread thread={{ root: comment(body), replies }} comments={{ mentionSuggestions: PEOPLE }} mode="page" />
);

describe('a sent comment is drawn as its preview (objectstack#43734)', () => {
  it('bold, italic, code, a list, a code block and a mention, in the panel and in the activity stream', () => {
    const preview = previewOf(FORMATTED);

    const panel = render(thread(FORMATTED));
    const body = panel.container.querySelector('[data-comment-body]')!;
    expect(body.innerHTML).toBe(preview);
    expect(body.querySelector('strong')).toHaveTextContent('Visit tomorrow');
    expect(body.querySelector('em')).toHaveTextContent('signed');
    expect(body.querySelector('code')).toHaveTextContent('a*b*c');
    expect([...body.querySelectorAll('ul > li')].map((li) => li.textContent)).toEqual(['quote v2', 'samples']);
    expect(body.querySelector('pre')!.textContent).toBe('const x = 2 * 3 * 4;');
    expect(body.querySelector('[data-mention-chip]')).toHaveTextContent('@Grace Hopper');
    expect(body.textContent).not.toContain('**');
    panel.unmount();

    const stream = render(<RecordActivityTimeline items={[comment(FORMATTED)]} mentionSuggestions={PEOPLE} />);
    expect(stream.container.querySelector('[data-comment-body]')!.innerHTML).toBe(preview);
  });

  it('a reply too, with a thread author named whole where no mention list was read', () => {
    const { container } = render(
      <CommentThread
        thread={{ root: comment('hi', { actor: 'Grace Hopper' }), replies: [comment('*ok* @Grace Hopper', { id: 'c2', parentId: 'c1' })] }}
        comments={{}}
        mode="page"
      />,
    );
    const reply = container.querySelector('[data-comment-id="c2"] [data-comment-body]')!;
    expect(reply.querySelector('em')).toHaveTextContent('ok');
    expect(reply.querySelector('[data-mention-chip]')).toHaveTextContent('@Grace Hopper');
  });

  it("the list page's card draws the same marks as running text, for it sits in a button", () => {
    const { container } = render(
      <ViewCommentsPanel
        threads={[{ id: 'c1', recordId: 'r1', recordName: 'Acme', comment: comment(FORMATTED), replyCount: 0, repliers: [] }]}
        state="ready"
        filter={{ showResolved: true, onlyMine: false }}
        onFilterChange={vi.fn()}
        expandedIds={new Set()}
        onExpand={vi.fn()}
        renderExpanded={() => null}
        mentionLabels={['Grace Hopper']}
      />,
    );
    const body = container.querySelector('[data-comment-body]')!;
    expect(body.querySelector('strong')).toHaveTextContent('Visit tomorrow');
    expect(body.querySelector('ul, pre, div, p')).toBeNull();
    expect(body.textContent).toBe(
      'Visit tomorrow with @Grace Hopper\nbring the signed copy, run a*b*c\n• quote v2\n• samples\nthanks\nconst x = 2 * 3 * 4;',
    );
  });

  it('the one-line activity row reads the words, and only a comment has marks to read', () => {
    const { container } = render(
      <RecordActivityTimeline
        variant="peek"
        items={[comment('**Visit** tomorrow\n- bring `samples`')]}
      />,
    );
    const row = container.querySelector('[data-record-timeline-peek-row]')!;
    expect(row).toHaveTextContent('Visit tomorrow • bring samples');
    expect(row.getAttribute('title')).toContain('Visit tomorrow • bring samples');
  });
});

describe('a comment is text, never HTML', () => {
  it('a tag or a script in a comment shows as it was typed, on every surface', () => {
    for (const view of [
      thread(HOSTILE),
      <RecordActivityTimeline items={[comment(HOSTILE)]} />,
      <CommentText text={HOSTILE} inline />,
      <CommentText text={'```\n<script>alert(3)</script>\n```\n- <img src=x>'} mentionLabels={['<i>y</i>']} />,
    ]) {
      const { container, unmount } = render(view);
      expect(container.querySelector('script, img, b, i')).toBeNull();
      expect(container.textContent).toContain('<img src=x');
      expect(container.textContent).toContain('</script>');
      unmount();
    }
  });
});

describe('what is a mark, and what stays text', () => {
  const htmlOf = (text: string) => {
    const { container, unmount } = render(<CommentText text={text} />);
    const html = container.innerHTML.replace(/ (class|data-[a-z-]+)="[^"]*"/g, '');
    unmount();
    return html;
  };

  it.each([
    ['2 * 3 * 4', '2 * 3 * 4'],
    ['*.ts and *.tsx', '*.ts and *.tsx'],
    ['a ** b', 'a ** b'],
    ['**open', '**open'],
    ['`open', '`open'],
    ['```open', '```open'],
    ['***both***', '<strong><em>both</em></strong>'],
    ['*a **b** c*', '<em>a <strong>b</strong> c</em>'],
    ['**a `**` b**', '<strong>a <code>**</code> b</strong>'],
    ['**word **next', '<strong>word </strong>next'],
    ['**one\ntwo**', '**one\ntwo**'],
    ['a  b\n\nc', 'a  b\n\nc'],
    ['', ''],
  ])('%j', (text, html) => {
    expect(htmlOf(text)).toBe(html);
  });

  it('a mention starts after a bracket or a Chinese character, not inside an address', () => {
    expect(htmlOf('请@张三 看 (@bob) a@b.com')).toBe('请<span>@张三</span> 看 (<span>@bob</span>) a@b.com');
  });

  it('a long comment of marks that never close is read in time linear in its length', () => {
    const start = performance.now();
    for (const piece of ['*a ', '**a ', '`a', '*a `', '``` ']) commentLine(piece.repeat(40_000) + '\nend');
    expect(performance.now() - start).toBeLessThan(5_000);
  });
});

describe('the toolbar puts a mark round the words', () => {
  function Box({ initial }: { initial: string }) {
    const [value, setValue] = React.useState(initial);
    return <RichTextCommentInput value={value} onChange={setValue} />;
  }

  it('a selection that ends in a space keeps the space outside the mark', () => {
    render(<Box initial="visit tomorrow" />);
    const box = screen.getByRole<HTMLTextAreaElement>('textbox');
    box.setSelectionRange(0, 6);
    fireEvent.click(screen.getByTitle(DETAIL_DEFAULT_TRANSLATIONS['detail.italic']));
    expect(box.value).toBe('*visit* tomorrow');
  });
});
