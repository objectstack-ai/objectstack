/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The record page's 动态 tab draws a change to a `richtext`, `html` or
 * `markdown` field as plain text (objectstack#40112): the stored markup's words
 * with its line breaks, never its tags or markdown syntax, and a stored
 * `<script>` never runs. The row is a `sys_activity` row as plugin-audit serves
 * it (its field-change code in `metadata.summary_message`, an empty side as the
 * writer's empty marker), read by the real `activityRowToFeedItem`.
 *
 * Direction, written before the run: with `fieldValuePlainText` taken out of
 * `useFieldChangeWording`, the richtext, html and markdown cells go RED (the
 * tags and the asterisks show); the text-field CONTROL and the empty side stay
 * GREEN.
 */

import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { RecordContextProvider } from '@object-ui/react';
import { RecordActivityTimeline } from '../RecordActivityTimeline';
import { FieldHistoryCard } from '../FieldHistory';
import { activityRowToFeedItem } from '../renderers/recordActivityFeed';

const OBJECT = 'sys_task';

const objectSchema = {
  name: OBJECT,
  fields: {
    description: { type: 'richtext', label: 'Description' },
    notes_html: { type: 'html', label: 'Notes' },
    body: { type: 'markdown', label: 'Body' },
    subject: { type: 'text', label: 'Subject' },
  },
};

const RICHTEXT = '<p>Call notes: <strong>quote</strong></p><ul><li><p>confirm delivery</p></li></ul>';
const HOSTILE = '<p>hello</p><script>window.__pwned40112 = 1</script><img src="x" onerror="window.__pwned40112 = 2">';
const MARKDOWN = '# Welcome\n\nThis is **bold** text.\n\n- first\n- second';

function row(field: string, from: string, to: string) {
  return {
    id: `act-${field}`,
    type: 'updated',
    summary: `${field}: ${from} → ${to}`,
    timestamp: '2026-12-07T09:00:00.000Z',
    actor_name: 'Dev Admin',
    metadata: JSON.stringify({
      summary_message: { key: 'fieldChanges', object: OBJECT, changes: [{ field, from: { text: from }, to: { text: to } }] },
    }),
  };
}

function drawStream(rows: Array<ReturnType<typeof row>>) {
  const items = rows.map((r) => activityRowToFeedItem(r, 'System')!);
  return render(
    <RecordContextProvider objectName={OBJECT} recordId="t1" data={{ id: 't1' }} objectSchema={objectSchema as never}>
      <RecordActivityTimeline items={items} />
    </RecordContextProvider>,
  );
}

/** Each side of the change line for `field`, as drawn. */
function sidesOf(container: HTMLElement, field: string): { old: string; new: string } {
  const line = container.querySelector(`[data-field-change="${field}"]`);
  expect(line, `no change line for ${field}`).not.toBeNull();
  return {
    old: line!.querySelector('[data-field-change-side="old"]')!.textContent ?? '',
    new: line!.querySelector('[data-field-change-side="new"]')!.textContent ?? '',
  };
}

afterEach(() => {
  cleanup();
  delete (window as { __pwned40112?: unknown }).__pwned40112;
});

describe('the record 动态 tab draws a rich-content change as plain text (objectstack#40112)', () => {
  it('richtext: the words, a list item on its own line, the empty side as the word for empty', () => {
    const { container } = drawStream([row('description', '∅', RICHTEXT)]);
    const sides = sidesOf(container, 'description');
    expect(sides.old).toBe('Empty');
    expect(sides.new).toBe('Call notes: quote\n• confirm delivery');
    expect(container.querySelector('[data-field-change="description"] strong')).toBeNull();
  });

  it('a multi-line side still offers the existing expand control, and expanded it keeps its line breaks', () => {
    const { container } = drawStream([row('description', '∅', RICHTEXT)]);
    const toggle = container.querySelector('[data-field-change="description"] [data-field-change-toggle]');
    expect(toggle).not.toBeNull();
    fireEvent.click(toggle!);
    const side = container.querySelector('[data-field-change="description"] [data-field-change-side="new"]')!;
    expect(side.className).toContain('whitespace-pre-wrap');
    expect(side.textContent).toBe('Call notes: quote\n• confirm delivery');
  });

  it('html: a stored script is dropped with its content and never runs; an event attribute goes with its tag', () => {
    const { container } = drawStream([row('notes_html', '∅', HOSTILE)]);
    expect(sidesOf(container, 'notes_html').new).toBe('hello');
    expect(container.querySelector('script, img')).toBeNull();
    expect((window as { __pwned40112?: unknown }).__pwned40112).toBeUndefined();
  });

  it('markdown: no heading marks, asterisks or list dashes, one line per block', () => {
    const { container } = drawStream([row('body', 'old **draft**', MARKDOWN)]);
    const sides = sidesOf(container, 'body');
    expect(sides.old).toBe('old draft');
    expect(sides.new).toBe('Welcome\nThis is bold text.\n• first\n• second');
  });

  it('CONTROL: a text field keeps its served text, markup-shaped or not', () => {
    const { container } = drawStream([row('subject', '∅', '<b>literal</b> **stars**')]);
    expect(sidesOf(container, 'subject').new).toBe('<b>literal</b> **stars**');
  });
});

describe("a field's change history card draws a rich-content change as plain text (objectstack#40112)", () => {
  it('richtext: each entry reads as the 动态 tab reads it, the empty side as the word for empty', async () => {
    const rows = [row('description', RICHTEXT, '<p>Done</p>'), row('description', '∅', RICHTEXT)].map((r, index) => ({ ...r, id: `h${index}` }));
    const source = { find: vi.fn(async () => ({ data: rows })) };
    const { container } = render(
      <FieldHistoryCard dataSource={source as never} objectName={OBJECT} recordId="t1" field="description" objectSchema={objectSchema} />,
    );
    await waitFor(() => expect(container.querySelectorAll('[data-field-history-entry]')).toHaveLength(2));
    const sides = Array.from(container.querySelectorAll('[data-field-history-entry]')).map((entry) => [
      entry.querySelector('[data-field-change-side="old"]')?.textContent,
      entry.querySelector('[data-field-change-side="new"]')?.textContent,
    ]);
    expect(sides).toEqual([
      ['Call notes: quote\n• confirm delivery', 'Done'],
      ['Empty', 'Call notes: quote\n• confirm delivery'],
    ]);
    expect(container.querySelector('[data-field-history-entry] strong, [data-field-history-entry] li')).toBeNull();
  });
});
