// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42079 — in a narrow inspector panel (Studio's default split on a
 * 390 px phone) the header's ↑ / ↓ / × buttons no longer draw over the kind
 * badge (`COLUMN`), and each stays a usable touch target.
 *
 * The header used to be one row: the badge and the title in a `min-w-0`
 * column, the buttons in a `shrink-0` group beside it. When the panel was
 * narrower than both, the column shrank below the badge's width and the badge
 * overflowed under the buttons. Now the badge and the buttons share one
 * wrapping row (the buttons move under the badge when they do not fit), the
 * title runs below that row, and below `sm` every header button is 44 px.
 *
 * happy-dom lays nothing out, so these cases pin the classes that decide the
 * geometry, read off the real `InspectorShell` with the column inspector's
 * header (kind badge, reorder pair, close). The 390 x 844 before/after capture
 * on the PR is the measurement.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { InspectorReorderButtons, InspectorShell } from './_shared';

afterEach(cleanup);

function mountColumnHeader() {
  return render(
    <InspectorShell
      kindLabel="Column"
      title="company"
      onClose={() => {}}
      closeLabel="Close column"
      headerActions={
        <InspectorReorderButtons index={1} total={4} onMove={() => {}} upLabel="Move up" downLabel="Move down" />
      }
    >
      <div>body</div>
    </InspectorShell>,
  );
}

const classes = (el: Element) => el.className.split(/\s+/);

describe('objectstack#42079 — the inspector header in a narrow panel', () => {
  it('the badge and the buttons share one wrapping row, so the buttons drop below the badge instead of covering it', () => {
    mountColumnHeader();
    const badge = screen.getByTestId('inspector-shell-kind');
    const actions = screen.getByTestId('inspector-shell-header-actions');
    const row = badge.parentElement!;
    expect(actions.parentElement).toBe(row);
    expect(classes(row)).toEqual(expect.arrayContaining(['flex', 'flex-wrap']));
    // The badge keeps its width; the group stays right-aligned on whichever
    // line it lands, and may shrink there so its own buttons wrap instead of
    // running past the panel's edge.
    expect(classes(badge)).toContain('shrink-0');
    expect(classes(actions)).toEqual(expect.arrayContaining(['ml-auto', 'flex-wrap', 'min-w-0']));
    expect(classes(actions)).not.toContain('shrink-0');
    expect(within(actions).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
      'Move up',
      'Move down',
      'Close column',
    ]);
  });

  it('the title runs under the row, so a long title never decides where the buttons go', () => {
    mountColumnHeader();
    const header = screen.getByTestId('inspector-shell-header');
    const title = within(header).getByTitle('company');
    expect(screen.getByTestId('inspector-shell-kind').parentElement!.contains(title)).toBe(false);
    expect(classes(title)).toContain('truncate');
  });

  it('below `sm` every header button is a 44 px target; from `sm` up each keeps its 28 px size', () => {
    mountColumnHeader();
    const actions = screen.getByTestId('inspector-shell-header-actions');
    expect(classes(actions)).toContain('max-sm:[&_button]:size-11');
    for (const button of within(actions).getAllByRole('button')) {
      expect(classes(button)).toEqual(expect.arrayContaining(['h-7', 'w-7']));
    }
  });
});
