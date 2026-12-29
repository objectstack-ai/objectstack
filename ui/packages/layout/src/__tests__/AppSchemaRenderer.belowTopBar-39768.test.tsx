/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#39768: on a wide screen the shell's top bar covered the head of
 * the app sidebar, so the app's logo, title and description could not be seen.
 *
 * The sidebar is a `fixed` column, so nothing in the page's flow moves it below
 * the bar: its own top and height have to. jsdom lays nothing out, so the case
 * reads the bar's height off the drawn `header` and asks the sidebar for the
 * same number, and a change to either one alone turns it red.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import React from 'react';
import { AppSchemaRenderer } from '../AppSchemaRenderer';

afterEach(cleanup);

function shell(navbar?: React.ReactNode) {
  const { container } = render(
    <MemoryRouter>
      <AppSchemaRenderer schema={{ type: 'app', name: 'acme_crm', title: 'Acme CRM' }} basePath="/apps/acme_crm" navbar={navbar}>
        <div>page</div>
      </AppSchemaRenderer>
    </MemoryRouter>,
  );
  const bar = container.querySelector('header')!;
  const head = container.querySelector('[data-sidebar="header"]')!;
  return { bar, head, column: head.closest('.fixed')! };
}

describe('AppSchemaRenderer: the sidebar starts below the top bar (objectstack#39768)', () => {
  it.each([
    ['with a navbar', <span key="n">Search</span>],
    ['with none, where the shell still draws the bar', undefined],
  ])('%s', (_case, navbar) => {
    const { bar, head, column } = shell(navbar);
    expect(head.textContent).toContain('Acme CRM');
    const step = Number(/(?:^|\s)h-(\d+)(?:\s|$)/.exec(bar.className)?.[1]);
    expect(step, 'the bar names its height').toBeGreaterThan(0);
    expect(column.classList).toContain(`!top-${step}`);
    expect(column.classList).toContain(`!h-[calc(100svh-${step / 4}rem)]`);
  });
});
