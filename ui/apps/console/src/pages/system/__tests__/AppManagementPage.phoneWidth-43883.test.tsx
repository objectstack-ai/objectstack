// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43883 — Setup, Applications at phone width.
 *
 * At 390 px the five actions of every app sat outside the screen, where nothing
 * scrolls to them: the list's implicit grid column grew to the longest
 * description, and the actions followed it. One long description did the same
 * at 1280 px.
 *
 * jsdom has no layout engine, so this file pins the classes the geometry comes
 * from, on the real page; the browser reading is in the pull request.
 *
 * 1. The list's column is limited to the container (`grid-cols-1`).
 * 2. Below `sm` a card wraps and its actions take a line of their own; from
 *    `sm` up they stay beside the name.
 * 3. Below `sm` each action is a 44 px touch target, and from `sm` up it keeps
 *    the 40 px it had. The delete button keeps it while it asks to confirm.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const { apps } = vi.hoisted(() => ({ apps: { value: [] as Record<string, unknown>[] } }));

vi.mock('@object-ui/app-shell', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadata: () => ({ apps: apps.value, refresh: async () => {} }),
  useAdapter: () => null,
}));

const { AppManagementPage } = await import('../AppManagementPage');

const LONG = 'Supplier contracts and renewals for every region the company works in. '.repeat(4).trim();
const DEFAULT_APP = { name: 'crm_app', label: 'CRM', isDefault: true, active: true };
const LONG_APP = { name: 'long_app', label: LONG, description: LONG, active: true };
const DISABLED_APP = { name: 'off_app', label: 'Off', active: false };

beforeEach(() => {
  apps.value = [DEFAULT_APP, LONG_APP, DISABLED_APP];
  render(
    <MemoryRouter>
      <AppManagementPage />
    </MemoryRouter>,
  );
});
afterEach(() => cleanup());

const card = (name: string) => screen.getByTestId(`app-card-${name}`);
const classes = (el: Element) => (el.getAttribute('class') ?? '').split(/\s+/);

describe('Setup, Applications at phone width', () => {
  it('limits the list to one column of the container', () => {
    expect(classes(card('long_app').parentElement!)).toEqual(expect.arrayContaining(['grid', 'grid-cols-1']));
  });

  it.each(['crm_app', 'long_app', 'off_app'])('%s: five actions, on a line of their own, 44 px each', (name) => {
    const actions = within(card(name)).getAllByRole('button');
    expect(actions).toHaveLength(5);

    const row = within(card(name)).getByRole('button', { name: /^Open / }).parentElement!;
    for (const action of actions) {
      expect(row).toContainElement(action);
      expect(classes(action)).toEqual(expect.arrayContaining(['h-11', 'w-11', 'sm:h-10', 'sm:w-10']));
      expect(classes(action)).not.toContain('h-10');
    }
    expect(classes(row)).toEqual(expect.arrayContaining(['w-full', 'sm:w-auto']));
    expect(classes(row.parentElement!)).toEqual(expect.arrayContaining(['flex-wrap', 'sm:flex-nowrap']));
  });

  it('the delete button keeps its touch size while it asks to confirm', () => {
    fireEvent.click(within(card('long_app')).getByRole('button', { name: /^Delete / }));
    const confirm = within(card('long_app')).getByRole('button', { name: /^Confirm delete / });
    expect(classes(confirm)).toEqual(expect.arrayContaining(['h-11', 'w-11', 'text-destructive']));
  });

  it('a card can be ticked with a finger, and so can the bulk actions it opens', () => {
    const box = within(card('long_app')).getByRole('checkbox');
    expect(classes(box)).toEqual(expect.arrayContaining(['h-4', 'w-4', 'max-sm:after:size-11']));
    fireEvent.click(box);
    for (const name of ['Enable', 'Disable']) {
      expect(classes(screen.getByRole('button', { name }))).toEqual(expect.arrayContaining(['h-11', 'sm:h-9']));
    }
  });
});
