/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44867 — a list's row rules (`conditionalFormatting`, `rowColor`,
 * a host's `rowTint`) reach its cards on a phone, plain and grouped.
 *
 * They reached the table row only, so a list that marks what stands still in
 * red on a desktop drew every card alike on a phone.
 *
 * Rendered through the real `ObjectGrid` at 390 px and read off the card.
 */
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { render, cleanup, fireEvent, waitFor, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';

import { ObjectGrid } from '../ObjectGrid';
import { ActionProvider } from '@object-ui/react';
import { registerAllFields } from '@object-ui/fields';

beforeAll(() => {
  registerAllFields();
});

const ORIGINAL_INNER_WIDTH = window.innerWidth;

function setWidth(px: number) {
  Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: px });
}

afterEach(() => {
  cleanup();
  setWidth(ORIGINAL_INNER_WIDTH);
});

const JOBS = [
  { id: '1', name: 'Press 4 stands still', site: 'North', state: 'down' },
  { id: '2', name: 'Lathe 2 overdue', site: 'South', state: 'late' },
  { id: '3', name: 'Saw 1 yearly check', site: 'North', state: 'planned' },
];

const RULES = [
  { condition: "record.state == 'down'", style: { backgroundColor: '#7f1d1d', color: '#ffffff', borderColor: '#ef4444' } },
  { condition: "record.state == 'late'", style: { backgroundColor: '#fef3c7' } },
];

const ROW_COLOR = { field: 'state', colors: { down: 'red', late: 'amber' } };

async function renderJobs(opts: Record<string, unknown>, props: Record<string, unknown> = {}, width = 390) {
  setWidth(width);
  render(
    <ActionProvider>
      <ObjectGrid
        schema={{
          type: 'object-grid',
          objectName: 'job_44867',
          columns: [{ field: 'name' }, { field: 'site' }],
          data: { provider: 'value', items: JOBS },
          ...opts,
        } as never}
        {...props}
      />
    </ActionProvider>,
  );
  await waitFor(() => expect(screen.getByText('Saw 1 yearly check')).toBeInTheDocument());
}

const cardOf = (title: string): HTMLElement => screen.getByText(title).closest('[data-testid="grid-mobile-card"]')!;
const token = (card: HTMLElement, name: string) => card.style.getPropertyValue(`--color-${name}`);

/** The three cards wear the rule styles, and the unmatched one wears nothing. */
function expectRuleStyles() {
  const down = cardOf('Press 4 stands still');
  expect(down).toHaveStyle({ backgroundColor: '#7f1d1d', color: '#ffffff', borderColor: '#ef4444' });
  // The small text follows the rule's text colour, not the theme's grey.
  expect(token(down, 'muted-foreground')).toContain('#ffffff');

  // So does a link on it, whose brand colour is gone on a dark fill.
  expect(down.classList).toContain('[&_:is(.text-primary,.text-blue-600)]:text-inherit');

  // A fill with no text colour of its own gets an ink that reads on it.
  const late = cardOf('Lathe 2 overdue');
  expect(late).toHaveStyle({ backgroundColor: '#fef3c7', color: '#020817' });
  expect(token(late, 'muted-foreground')).toContain('#020817');

  expect(cardOf('Saw 1 yearly check')).not.toHaveAttribute('style');
}

describe('row rules on a phone card (objectstack#44867)', () => {
  it('draws the conditionalFormatting style on the cards of a plain list', async () => {
    await renderJobs({ conditionalFormatting: RULES });
    expectRuleStyles();
  });

  it('draws it on the cards of a grouped list', async () => {
    await renderJobs({ conditionalFormatting: RULES, grouping: { fields: [{ field: 'site' }] } });
    expect(screen.getAllByTestId('grouped-grid-card-band')).toHaveLength(2);
    expectRuleStyles();
  });

  it('paints the rowColor tint in place of the plain surface, the tint the table row wears', async () => {
    await renderJobs({ rowColor: ROW_COLOR });
    const down = cardOf('Press 4 stands still');
    expect(down.className).toContain('[--os-row-tint:var(--color-red-100)]');
    expect(down.classList).toContain('bg-[color:var(--os-row-tint)]');
    expect(down.classList).not.toContain('bg-card');
    expect(token(down, 'muted-foreground')).toContain('--color-foreground');
    expect(cardOf('Lathe 2 overdue').className).toContain('[--os-row-tint:var(--color-amber-100)]');

    const plain = cardOf('Saw 1 yearly check');
    expect(plain.className).not.toContain('--os-row-tint');
    expect(plain.classList).toContain('bg-card');
    expect(plain).not.toHaveAttribute('style');
  });

  it('keeps the precedence of the row: a host tint over rowColor, a rule over both', async () => {
    await renderJobs(
      { rowColor: ROW_COLOR, conditionalFormatting: [RULES[1]] },
      { rowTint: (row: { state: string }) => (row.state === 'down' ? 'blue' : null) },
    );
    const down = cardOf('Press 4 stands still');
    expect(down.className).toContain('var(--color-blue-100)');
    expect(down.className).not.toContain('var(--color-red-100)');
    expect(cardOf('Lathe 2 overdue')).toHaveStyle({ backgroundColor: '#fef3c7' });
  });

  it('draws a list with no rule as before', async () => {
    await renderJobs({});
    for (const job of JOBS) {
      const card = cardOf(job.name);
      expect(card).not.toHaveAttribute('style');
      expect(card.classList).toContain('bg-card');
      expect(card.className).not.toContain('--os-row-tint');
    }
  });

  it('shows the tick on a colored card: its own border and a ring over the rule', async () => {
    await renderJobs({ conditionalFormatting: RULES, selection: { type: 'multiple' } }, { onRowSelect: vi.fn() });
    const down = cardOf('Press 4 stands still');
    fireEvent.pointerDown(down, { clientX: 10, clientY: 10 });
    await waitFor(() => expect(down).toHaveAttribute('aria-pressed', 'true'));
    fireEvent.pointerUp(down);
    fireEvent.click(down);

    expect(down).toHaveAttribute('aria-pressed', 'true');
    expect(down).toHaveStyle({ backgroundColor: '#7f1d1d', color: '#ffffff' });
    expect(down.style.borderColor).toBe('');
    expect(down.classList).toContain('border-primary');
    expect(down.classList).toContain('ring-primary');
    // Another card, not ticked, keeps the rule's look and gets no ring.
    expect(cardOf('Lathe 2 overdue').classList).not.toContain('ring-primary');
  });

  // The row's own text and fill are pinned in `ruleRowFill-45049.test.tsx`.
  it('leaves the precedence of a desktop\'s table rows as it was', async () => {
    await renderJobs({ rowColor: ROW_COLOR, conditionalFormatting: [RULES[1]] }, {}, 1280);
    const row = (title: string) => screen.getByText(title).closest('tr')!;
    expect(row('Press 4 stands still').className).toContain('[--os-row-tint:var(--color-red-100)]');
    expect(row('Lathe 2 overdue')).toHaveStyle({ backgroundColor: '#fef3c7' });
    expect(row('Saw 1 yearly check')).not.toHaveAttribute('style');
  });
});
