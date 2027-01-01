// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47788 — an entry that names a value which does not exist is drawn
 * greyed: no link, still a focus stop, and its reason is the button's
 * accessible description, its tooltip on a desktop (hover and keyboard focus)
 * and a visible line under the row on a phone. A selector without a value and a
 * session not read yet keep their link.
 */

import { afterEach, describe, expect, it } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { NavigationItem } from '@object-ui/types';
import { SidebarProvider, useSidebar } from '@object-ui/components';
import { NavigationRenderer } from '../NavigationRenderer';

const BASE = '/apps/crm';
const entry = (id: string, label: string, filters: Record<string, string>, more: object = {}) =>
  ({ id, type: 'object', label, objectName: 'task', filters, ...more }) as NavigationItem;
const ITEMS = [
  entry('today', 'Due today', { due_date: '{today}' }, { pinned: true }),
  entry('region', 'My region', { region: '{region}' }),
  entry('mine', 'Mine', { owner: '{current_user_id}' }, { pinned: true }),
];
const SENTENCE = 'This menu item can\'t be opened: its settings use “today”, which doesn\'t exist. Ask an administrator to fix it.';

function setViewportWidth(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width });
}
function Phone({ children }: { children: React.ReactNode }) {
  return useSidebar().isMobile ? <>{children}</> : null;
}
function draw(props: object = {}, phone = false) {
  const nav = (
    <NavigationRenderer
      items={ITEMS}
      basePath={BASE}
      templateContext={{ currentUserId: null, contextValues: { region: '' }, contextSelectorIds: ['region'] }}
      {...props}
    />
  );
  return render(
    <MemoryRouter initialEntries={[BASE]}>
      <SidebarProvider>{phone ? <Phone>{nav}</Phone> : nav}</SidebarProvider>
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  setViewportWidth(1024);
});

describe('an entry that names a value which does not exist (objectstack#47788)', () => {
  it('is no link; the two without a value yet still are', () => {
    draw();
    expect(screen.queryByRole('link', { name: 'Due today' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Due today' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('link', { name: 'My region' })).toHaveAttribute('href', `${BASE}/task/data`);
    expect(screen.getByRole('link', { name: 'Mine' })).toHaveAttribute('href', `${BASE}/task/data`);
  });

  it('desktop: a screen reader and the keyboard get the reason', async () => {
    draw();
    const button = screen.getByRole('button', { name: 'Due today' });
    expect(button).toHaveAccessibleDescription(SENTENCE);
    expect(screen.queryByRole('tooltip')).toBeNull();
    fireEvent.focus(button);
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent(SENTENCE));
  });

  it('phone: the reason stands under the row, with no tooltip to ask for', () => {
    setViewportWidth(390);
    draw({}, true);
    const line = screen.getByText(SENTENCE);
    expect(line).not.toHaveClass('sr-only');
    expect(screen.getByRole('button', { name: 'Due today' })).toHaveAccessibleDescription(SENTENCE);
  });

  it('the host says it in its own words', () => {
    draw({ describeUnknownName: (name: string) => <em>no {name} here</em> });
    expect(screen.getByRole('button', { name: 'Due today' })).toHaveAccessibleDescription('no today here');
  });

  it('a pin of it is not among the Favorites, the other pin is', () => {
    draw({ enablePinning: true, onPinToggle: () => {} });
    const section = screen.getByTestId('nav-favorites-section');
    expect(section).toHaveTextContent('Mine');
    expect(section).not.toHaveTextContent('Due today');
  });
});
