/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45049 — on the desktop table a `conditionalFormatting` fill
 * reaches the whole row, the frozen cells included, and its text is readable
 * on it.
 *
 * The fill was an inline style of the `<tr>` alone: the frozen cells paint a
 * surface of their own and read only `--os-row-tint`, and the text kept the
 * theme's colour, near white on a pale fill in the dark theme.
 *
 * Rendered through the real `ObjectGrid`. happy-dom loads no stylesheet, so
 * these read the row's style and classes; the painted colours were measured in
 * Chromium for the PR.
 */
import { describe, it, expect, afterEach, beforeAll } from 'vitest';
import { render, cleanup, waitFor, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';

import { ObjectGrid } from '../ObjectGrid';
import { ActionProvider } from '@object-ui/react';
import { DateCellRenderer, registerAllFields } from '@object-ui/fields';

beforeAll(() => {
  registerAllFields();
});

afterEach(cleanup);

const JOBS = [
  { id: '1', name: 'Press 4 stands still', site: 'North', state: 'down' },
  { id: '2', name: 'Lathe 2 overdue', site: 'South', state: 'late' },
  { id: '3', name: 'Saw 1 yearly check', site: 'North', state: 'planned' },
];

const rule = (style: Record<string, string>) => ({ conditionalFormatting: [{ condition: "record.state == 'late'", style }] });

async function renderJobs(opts: Record<string, unknown>) {
  render(
    <ActionProvider>
      <ObjectGrid
        schema={{
          type: 'object-grid',
          objectName: 'job_45049',
          columns: [{ field: 'name' }, { field: 'site' }],
          selection: { type: 'multiple' },
          frozenColumns: 1,
          data: { provider: 'value', items: JOBS },
          ...opts,
        } as never}
      />
    </ActionProvider>,
  );
  await waitFor(() => expect(screen.getByText('Saw 1 yearly check')).toBeInTheDocument());
}

const rowOf = (title: string): HTMLTableRowElement => screen.getByText(title).closest('tr')!;
const late = () => rowOf('Lathe 2 overdue');
const prop = (el: HTMLElement, name: string) => el.style.getPropertyValue(name);

const RULE_TINT = '[--os-row-tint:var(--os-rule-fill)]';

describe('a rule\'s fill on a table row (objectstack#45049)', () => {
  it('hands the fill to the tint the row and its frozen cells paint', async () => {
    await renderJobs(rule({ backgroundColor: '#fef3c7' }));
    expect(prop(late(), '--os-rule-fill')).toBe('#fef3c7');
    expect(late().classList).toContain(RULE_TINT);
    expect(late().classList).toContain('bg-[color:var(--os-row-tint)]!');
    // The checkbox cell and the title cell are the frozen ones, and read it.
    const frozen = [...late().cells].filter((td) => td.classList.contains('sticky'));
    expect(frozen).toHaveLength(2);
    for (const td of frozen) expect(td.className).toContain('var(--os-row-tint,transparent)');
  });

  it('gives a fill that names no text colour an ink that reads on it, for the small text and the links too', async () => {
    await renderJobs(rule({ backgroundColor: '#fef3c7' }));
    expect(late()).toHaveStyle({ color: '#020817' });
    expect(prop(late(), '--color-foreground')).toBe('#020817');
    expect(prop(late(), '--color-muted-foreground')).toContain('#020817');
    expect(late().classList).toContain('dark:[&_:is(.text-primary,.text-blue-600)]:text-inherit');
  });

  it('gives a dark fill white text, in hex and in rgb()', async () => {
    await renderJobs(rule({ backgroundColor: 'rgb(127, 29, 29)' }));
    expect(late()).toHaveStyle({ color: '#ffffff' });
    expect(prop(late(), '--os-rule-fill')).toBe('rgb(127, 29, 29)');
    cleanup();
    await renderJobs(rule({ backgroundColor: '#7f1d1d' }));
    expect(late()).toHaveStyle({ color: '#ffffff' });
  });

  it('keeps the theme\'s text on what paints a surface of its own, and lifts an overdue date\'s red off a dark fill', async () => {
    await renderJobs(rule({ backgroundColor: '#7f1d1d' }));
    const resets = [...late().classList].filter((c) => c.endsWith(':[--color-foreground:hsl(var(--foreground))]')).join(' ');
    for (const surface of ['.bg-muted', 'a[data-record-link]', '.bg-background', '.bg-popover']) expect(resets).toContain(surface);
    expect(late().classList).toContain('[&_.tabular-nums:not(.text-foreground,.text-muted-foreground)]:text-inherit');
  });

  it('names the overdue date by what its cell draws', () => {
    render(<DateCellRenderer value="2020-01-02" field={{ name: 'due_date', type: 'date', dueLike: true } as never} />);
    const overdue = document.querySelector('.text-red-600')!;
    expect(overdue).toHaveTextContent('2020');
    expect(overdue.matches('.tabular-nums:not(.text-foreground,.text-muted-foreground)')).toBe(true);
  });

  it('keeps the text colour the rule names', async () => {
    await renderJobs(rule({ backgroundColor: '#7f1d1d', color: '#fde68a' }));
    expect(late()).toHaveStyle({ color: '#fde68a' });
    expect(prop(late(), '--color-foreground')).toBe('#fde68a');
  });

  it('keeps the theme\'s text on a fill that lets the surface through', async () => {
    await renderJobs(rule({ backgroundColor: 'rgba(37, 99, 235, 0.08)' }));
    expect(prop(late(), '--os-rule-fill')).toBe('rgba(37, 99, 235, 0.08)');
    expect(late().classList).toContain(RULE_TINT);
    expect(late().style.color).toBe('');
    expect(prop(late(), '--color-foreground')).toBe('');
    // A neutral chip follows the row there, whose surface is still the theme's.
    expect(late().className).toContain('.bg-background');
    expect(late().className).not.toContain('.bg-muted');
  });

  it('shades the fill under hover, selection and the open record, in place of suspending it', async () => {
    await renderJobs(rule({ backgroundColor: '#fef3c7' }));
    for (const state of ['hover:', 'data-[state=selected]:', 'data-[state=selected]:hover:', 'data-[active-record]:']) {
      const own = [...late().classList].filter((c) => c.startsWith(`${state}[--os-row-tint:`));
      expect(own, state).toHaveLength(1);
      expect(own[0]).toContain('color-mix(in_oklab,var(--os-rule-fill)');
    }
  });

  it('wins over rowColor on the whole row, and leaves the other rows their tint', async () => {
    await renderJobs({ ...rule({ backgroundColor: '#fef3c7' }), rowColor: { field: 'state', colors: { down: 'red', late: 'blue' } } });
    expect(late().className).not.toContain('--color-blue');
    expect(late().classList).toContain(RULE_TINT);
    const down = rowOf('Press 4 stands still');
    expect(down.classList).toContain('[--os-row-tint:var(--color-red-100)]');
    expect(down.classList).toContain('hover:[--os-row-tint:transparent]');
    expect(down).not.toHaveAttribute('style');
  });

  it('leaves a rule that fills nothing, or with no single colour, as it is written, over the row\'s tint', async () => {
    const rowColor = { field: 'state', colors: { late: 'blue' } };
    for (const style of [{ fontWeight: '700' }, { background: 'linear-gradient(red, blue)' }]) {
      await renderJobs({ ...rule(style as unknown as Record<string, string>), rowColor });
      expect(late().classList).toContain('[--os-row-tint:var(--color-blue-100)]');
      expect(late().classList).not.toContain(RULE_TINT);
      expect(prop(late(), '--os-rule-fill')).toBe('');
      expect(prop(late(), '--color-foreground')).toBe('');
      cleanup();
    }
  });

  it('draws a row no rule matches as before', async () => {
    await renderJobs(rule({ backgroundColor: '#fef3c7' }));
    const plain = rowOf('Saw 1 yearly check');
    expect(plain).not.toHaveAttribute('style');
    expect(plain.classList).toContain('[--os-row-tint:transparent]');
    expect(plain.className).not.toContain('--os-rule-fill');
  });
});
