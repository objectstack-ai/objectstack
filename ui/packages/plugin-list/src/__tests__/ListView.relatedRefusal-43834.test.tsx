/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43834: a related-record condition the server refuses says what
 * to narrow or remove, by the reference field's label, and the filter stays
 * editable. The reason is the answer's `details`, never its sentence.
 */

import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { DataSource, ListViewSchema } from '@object-ui/types';
import { registerAllFields } from '@object-ui/fields';
import { ActionProvider, SchemaRendererProvider } from '@object-ui/react';
import '@object-ui/components';
import { ListView } from '../ListView';

registerAllFields();
afterEach(cleanup);

const DEFS: Record<string, unknown> = {
  deal: { name: 'deal', nameField: 'name', fields: { name: { type: 'text', label: 'Deal' }, account: { type: 'lookup', label: 'Account', reference: 'account' }, payer: { type: 'lookup', label: 'Payer', reference: 'account' }, parent: { type: 'lookup', label: 'Parent', reference: 'deal' }, score: { type: 'formula', label: 'Score' }, rate: { type: 'formula', label: 'Win rate', hidden: true }, pin: { type: 'password', label: 'Pin code' } } },
  account: { name: 'account', fields: { name: { type: 'text', label: 'Name' }, industry: { type: 'select', label: 'Industry', options: [{ value: 'retail', label: 'Retail' }] }, score: { type: 'formula', label: 'Score' } } },
};

const refusal = (details?: unknown) => Object.assign(new Error('find(deal): refused'), { code: 'INVALID_FILTER', httpStatus: 400, status: 400, statusCode: 400, details });

/** An object closed to the data API, as the client throws the server's flat answer: `object` is the closed one. */
const closed = (object: string | undefined, code = 'OBJECT_API_DISABLED') => {
  const status = code === 'OBJECT_API_METHOD_NOT_ALLOWED' ? 405 : 404;
  const error = `Object '${object}' is not exposed via the API`;
  return Object.assign(new Error(error), { code, httpStatus: status, details: { error, code, object } });
};

/** A field the server does not filter by, as the REST door answers it: `field` without its lookup, `object` the one that has it. */
const unfiltered = (object: string, field: string) => Object.assign(new Error('refused'), { code: 'INVALID_FIELD', httpStatus: 400, details: { error: 'refused', code: 'INVALID_FIELD', field, object } });

const refusedWith = (details?: unknown) => mountFailing(refusal(details));

async function mountFailing(failure: Error, held: string[] = ['account.industry'], view: Record<string, unknown> = {}, initialSearchTerm?: string) {
  const dataSource = {
    find: vi.fn(async (object: string) => { if (object === 'deal') throw failure; return { data: [], total: 0 }; }),
    findOne: vi.fn(async () => null), create: vi.fn(), update: vi.fn(), delete: vi.fn(), getObjectSchema: vi.fn(async (name: string) => DEFS[name]),
  };
  render(
    <ActionProvider>
      <SchemaRendererProvider dataSource={dataSource as unknown as DataSource}>
        <ListView
          schema={{ type: 'list-view', objectName: 'deal', viewType: 'grid', columns: ['name', 'account'], ...view } as unknown as ListViewSchema}
          dataSource={dataSource}
          initialSearchTerm={initialSearchTerm}
          initialFilters={{ id: 'root', logic: 'and', conditions: held.map((field) => ({ id: field, field, operator: 'in', value: ['retail'] })) } as never}
        />
      </SchemaRendererProvider>
    </ActionProvider>,
  );
  return screen.findByTestId('list-error-state');
}

describe('a refused related-record condition', () => {
  it('at the limit: names the reference field and the limit, offers no retry, and the filter opens', async () => {
    const panel = await refusedWith({ reason: 'relation_filter_limit', field: 'account', limit: 1000 });
    await waitFor(() => expect(panel).toHaveTextContent('More than 1,000 records in “Account” match this filter'));
    expect(screen.queryByTestId('list-error-retry')).toBeNull();
    fireEvent.click(screen.getByTestId('filter-chip-open-account.industry'));
    expect(await screen.findByText('Retail', { selector: '[data-testid$="-values-option-retail"] *' })).toBeInTheDocument();
  });

  it('on a driver that cannot serve it: says to remove the condition', async () => {
    const panel = await refusedWith({ reason: 'relation_filter_unsupported', field: 'account' });
    await waitFor(() => expect(panel).toHaveTextContent('Remove the condition on a field of “Account”'));
  });

  it('CONTROL: any other refused filter, and a refusal about a field this list\'s conditions do not cross, keep the general panel', async () => {
    const other = await refusedWith();
    expect(other).toHaveTextContent('query was rejected');
    expect(screen.getByTestId('list-error-retry')).toBeInTheDocument();
    cleanup();
    for (const field of ['parent', 'region']) {
      const panel = await refusedWith({ reason: 'relation_filter_limit', field, limit: 1000 });
      expect(panel).toHaveTextContent('query was rejected');
      expect(panel).not.toHaveTextContent(/parent|region/i);
      cleanup();
    }
  });

  it.each(['OBJECT_API_DISABLED', 'OBJECT_API_METHOD_NOT_ALLOWED', 'OBJECT_PACKAGE_DISABLED'])('on a related object closed to the data API or of a disabled package (%s): names the lookup, never the object, and the filter opens', async (code) => {
    const panel = await mountFailing(closed('account', code));
    await waitFor(() => expect(panel).toHaveTextContent('Remove the condition on “Account” to see this list'));
    expect(panel).not.toHaveTextContent(/This object|'account'/);
    expect(screen.queryByTestId('list-error-retry')).toBeNull();
    fireEvent.click(screen.getByTestId('filter-chip-open-account.industry'));
    expect(await screen.findByText('Retail', { selector: '[data-testid$="-values-option-retail"] *' })).toBeInTheDocument();
  });

  it('on a related field the server does not filter by: names the lookup, and never says the listed object lacks the field', async () => {
    const panel = await mountFailing(unfiltered('account', 'industry'));
    await waitFor(() => expect(panel).toHaveTextContent('Remove the condition on a field of “Account”'));
    expect(panel).not.toHaveTextContent('does not have');
    expect(screen.queryByTestId('list-error-retry')).toBeNull();
    cleanup();
    expect(await mountFailing(unfiltered('deal', 'industry'))).toHaveTextContent('names the field “industry”');
  });

  it('names every lookup whose condition reaches the closed object', async () => {
    const panel = await mountFailing(closed('account'), ['account.industry', 'payer.industry']);
    await waitFor(() => expect(panel).toHaveTextContent('Remove the condition on “Account, Payer” to see this list'));
  });

  it('names the one condition it was when several lookups reach the object of the refused field', async () => {
    const panel = await mountFailing(unfiltered('account', 'score'), ['account.score', 'payer.industry']);
    await waitFor(() => expect(panel).toHaveTextContent('Remove the condition on a field of “Account”'));
    expect(panel).not.toHaveTextContent('Payer');
    cleanup();
    // Both name it, so both are refused; none names it, so the answer does not tell which.
    for (const field of ['score', 'region']) {
      const both = await mountFailing(unfiltered('account', field), ['account.score', 'payer.score']);
      await waitFor(() => expect(both).toHaveTextContent('Remove the condition on a field of “Account, Payer”'));
      cleanup();
    }
  });

  it('through a lookup to the list\'s own object: names the lookup, and never says that the object lacks the field', async () => {
    // The list shows the field as a column too, which the server serves.
    const panel = await mountFailing(unfiltered('deal', 'score'), ['parent.score'], { columns: ['name', 'score'] });
    await waitFor(() => expect(panel).toHaveTextContent('Remove the condition on a field of “Parent”'));
    expect(panel).not.toHaveTextContent('does not have');
    expect(screen.queryByTestId('list-error-retry')).toBeNull();
  });

  it.each([
    ['a column the object does not have', 'ghost', ['parent.ghost'], { columns: ['name', 'ghost'] }, 'The column “ghost” shows the field “ghost”'],
    ['another field, which it does not have', 'region', ['parent.score'], {}, 'names the field “region”'],
  ])('CONTROL: with a lookup to the list\'s own object filtered by, %s keeps its own sentence', async (_what, field, held, view, sentence) => {
    const panel = await mountFailing(unfiltered('deal', field), held, view);
    expect(panel).toHaveTextContent(sentence);
    expect(panel).not.toHaveTextContent('Parent');
    expect(screen.getByTestId('list-error-retry')).toBeInTheDocument();
  });

  // objectstack#45129
  it.each([
    ['the list\'s own condition on its formula field', 'score', ['parent.score', 'score'], {}, 'Score'],
    ['the view\'s own filter on it', 'score', ['parent.score'], { filter: [{ field: 'score', operator: 'gt', value: 1 }] }, 'Score'],
    ['a condition on it with the field shown as a column', 'score', ['score'], { columns: ['name', 'score'] }, 'Score'],
    ['a condition on its password field', 'pin', ['pin'], {}, 'Pin code'],
    ['a condition on a field the board\'s cards show', 'score', ['score'], { viewType: 'kanban', kanban: { groupByField: 'account', columns: ['name', 'score'] } }, 'Score'],
    ['a condition on a field the gallery shows and takes its title from', 'score', ['score'], { viewType: 'gallery', gallery: { titleField: 'score', visibleFields: ['name', 'score'] } }, 'Score'],
    ['a condition on the calendar\'s title field', 'score', ['score'], { viewType: 'calendar', calendar: { startDateField: 'due', titleField: 'score' } }, 'Score'],
    ['the view\'s own filter on a formula field hidden from the panel', 'rate', [], { filter: [{ field: 'rate', operator: 'gt', value: 1 }] }, 'Win rate'],
  ])('on %s: names that condition and says to remove it, and never that the object lacks the field', async (_what, field, held, view, label) => {
    const panel = await mountFailing(unfiltered('deal', field), held, view);
    await waitFor(() => expect(panel).toHaveTextContent(`The condition on “${label}” cannot be used in this list. Remove it to see the list.`));
    expect(panel).not.toHaveTextContent(/does not have|Parent/);
    expect(screen.queryByTestId('list-error-retry')).toBeNull();
    if (held.includes(field)) expect(screen.getByTestId(`filter-chip-open-${field}`)).toBeInTheDocument();
  });

  const condition = (field: string) => ({ filter: [{ field, operator: 'contains', value: 'x' }] });
  it.each([
    ['another field than the condition\'s', 'payer', ['parent.score'], {}],
    ['the list\'s sort by it', 'score', ['parent.score'], { sort: [{ field: 'score', order: 'asc' }] }],
    ['a password field both sorted and filtered by', 'pin', ['pin'], { sort: [{ field: 'pin', order: 'asc' }] }],
    ['the board\'s lanes on it', 'score', ['parent.score'], { viewType: 'kanban', kanban: { groupByField: 'score', columns: ['name'] } }],
    ['the calendar\'s days on it, filtered by too', 'score', [], { viewType: 'calendar', calendar: { startDateField: 'score', titleField: 'name' }, ...condition('score') }],
    ['a column on it alone', 'score', [], { columns: ['name', 'score'] }],
  ])('on %s, which the object has: the general sentence, never that the object lacks the field, and no retry', async (_what, field, held, view) => {
    const panel = await mountFailing(unfiltered('deal', field), held, view);
    expect(panel).toHaveTextContent('could not process this view’s filter or query options');
    expect(panel).not.toHaveTextContent(/does not have|Parent|cannot be used/);
    expect(screen.queryByTestId('list-error-retry')).toBeNull();
  });

  it('CONTROL: a condition on a field the object does not have keeps the sentence that says so', async () => {
    const panel = await mountFailing(unfiltered('deal', 'ghost'), ['ghost']);
    expect(panel).toHaveTextContent('names the field “ghost”');
    expect(panel).not.toHaveTextContent('cannot be used');
  });

  it('CONTROL: nor is the refused search over the field taken for the condition', async () => {
    const view = { searchableFields: ['score'] };
    const panel = await mountFailing(unfiltered('deal', 'score'), ['parent.score'], view, 'acme');
    expect(panel).toHaveTextContent('refused');
    expect(panel).not.toHaveTextContent('Parent');
    cleanup();
    // The same search over another field leaves the condition the only one that asks for it.
    const other = await mountFailing(unfiltered('deal', 'score'), ['parent.score'], { searchableFields: ['name'] }, 'acme');
    await waitFor(() => expect(other).toHaveTextContent('Remove the condition on a field of “Parent”'));
  });

  it('CONTROL: the listed object itself closed, or an answer that names no object, says that this object is not available', async () => {
    for (const object of ['deal', undefined]) {
      const panel = await mountFailing(closed(object));
      expect(panel).toHaveTextContent('This object isn’t available through the API');
      expect(panel).not.toHaveTextContent('Account');
      cleanup();
    }
  });

  it('CONTROL: the listed object of a disabled package keeps the server\'s answer, its code and the retry', async () => {
    const panel = await mountFailing(closed('deal', 'OBJECT_PACKAGE_DISABLED'));
    expect(panel).toHaveTextContent("Object 'deal' is not exposed via the API");
    expect(screen.getByTestId('list-error-code')).toHaveTextContent('OBJECT_PACKAGE_DISABLED');
    expect(panel).not.toHaveTextContent(/Account|Remove the condition/);
    expect(screen.getByTestId('list-error-retry')).toBeInTheDocument();
  });

  it('a closed object that no condition here reaches directly is the filter\'s refusal, unnamed', async () => {
    const panel = await mountFailing(closed('region'));
    expect(panel).toHaveTextContent('query was rejected');
    expect(panel).not.toHaveTextContent(/This object|region/);
    expect(screen.queryByTestId('list-error-retry')).toBeNull();
  });
});
