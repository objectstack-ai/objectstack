/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#41200 — `cardShowsEveryField`: a host whose fields are exactly
 * what the reader asked to see (a chat answer's table) gets a card subtitle
 * with every body field, not the first two (shown columns) or three
 * (`cardFields` / `highlightFields`).
 *
 * Control: without the prop the card keeps its cut, unchanged.
 */

import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, cleanup, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';

import { ObjectGrid } from '../ObjectGrid';
import { registerAllFields } from '@object-ui/fields';
import { ActionProvider, SchemaRendererProvider } from '@object-ui/react';

registerAllFields();

beforeAll(() => {
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = vi.fn() as any;
  }
});

afterEach(() => {
  cleanup();
});

const ROWS = [
  { id: 'r1', name: 'Ada', email: 'ada@x.test', company: 'Northwind', title: 'Buyer', city: 'Oslo' },
  { id: 'r2', name: 'Alan', email: 'alan@x.test', company: 'Contoso', title: 'Owner', city: 'Rome' },
];

function renderGrid(props: { cardFields?: string[]; cardShowsEveryField?: boolean }) {
  const dataSource = {
    find: vi.fn(async () => ({ data: ROWS, total: ROWS.length, hasMore: false, pageSize: 50 })),
    getObjectSchema: async (name: string) => ({
      name,
      nameField: 'name',
      fields: {
        id: { type: 'text' },
        name: { type: 'text', label: 'Name' },
        email: { type: 'text', label: 'Email' },
        company: { type: 'text', label: 'Company' },
        title: { type: 'text', label: 'Job title' },
        city: { type: 'text', label: 'City' },
      },
    }),
  } as any;
  const schema: any = {
    type: 'object-grid',
    objectName: 'contact',
    columns: ['name', 'email', 'company', 'title', 'city'],
    pagination: { pageSize: 50 },
  };
  render(
    <ActionProvider>
      <SchemaRendererProvider dataSource={dataSource}>
        <ObjectGrid schema={schema} dataSource={dataSource} cardFace {...props} />
      </SchemaRendererProvider>
    </ActionProvider>,
  );
}

const subtitleOf = async () => within((await screen.findAllByTestId('grid-mobile-card'))[0]).getByTestId('grid-card-subtitle');

describe('cardShowsEveryField (objectstack#41200)', () => {
  it('control: the shown-columns card keeps two body fields, the cardFields card three', async () => {
    renderGrid({});
    let subtitle = await subtitleOf();
    expect(subtitle).toHaveTextContent('ada@x.test');
    expect(subtitle).toHaveTextContent('Northwind');
    expect(subtitle).not.toHaveTextContent('Buyer');
    expect(subtitle).not.toHaveTextContent('Oslo');
    cleanup();

    renderGrid({ cardFields: ['email', 'company', 'title', 'city'] });
    subtitle = await subtitleOf();
    expect(subtitle).toHaveTextContent('Buyer');
    expect(subtitle).not.toHaveTextContent('Oslo');
  });

  it('draws every body field of the shown columns', async () => {
    renderGrid({ cardShowsEveryField: true });
    const subtitle = await subtitleOf();
    for (const value of ['ada@x.test', 'Northwind', 'Buyer', 'Oslo']) expect(subtitle).toHaveTextContent(value);
  });

  it('draws every field the host names, in its order', async () => {
    renderGrid({ cardFields: ['city', 'title', 'company', 'email'], cardShowsEveryField: true });
    const subtitle = await subtitleOf();
    expect(subtitle.textContent).toMatch(/Oslo.*Buyer.*Northwind.*ada@x\.test/);
  });
});
