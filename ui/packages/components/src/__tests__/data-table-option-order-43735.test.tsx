/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A column that lists its `options` sorts in their order (objectstack#43735).
 *
 * The server sorts a single-choice field in the order its options are declared.
 * This table sorts the rows it holds, and compared the stored codes, so the same
 * column came out in two orders depending on who sorted it.
 */
import { describe, it, expect } from 'vitest';
import { fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import { renderComponent } from './test-utils';
// Registers the renderers at module scope, NOT inside a `beforeAll` — there the
// cold transform is billed to `hookTimeout` (objectui#3010/#3021).
import '../renderers';
// The renderers reach it by a dynamic import; load it here, outside any test's clock.
import '@object-ui/react-runtime';

const data = [
  { id: 'r1', name: 'Alpha', stage: 'won' },
  { id: 'r2', name: 'Bravo', stage: null },
  { id: 'r3', name: 'Charlie', stage: 'new' },
  { id: 'r4', name: 'Delta', stage: 'archived' },
  { id: 'r5', name: 'Echo', stage: 'lost' },
];

/** Neither the codes nor the labels are in alphabetical order. */
const options = [
  { label: 'Opened', value: 'new' },
  { label: 'Closed, won', value: 'won' },
  { label: 'Closed, lost', value: 'lost' },
];

const table = (stage: Record<string, unknown>) =>
  renderComponent({
    type: 'data-table',
    columns: [
      { header: 'Name', accessorKey: 'name' },
      { header: 'Stage', accessorKey: 'stage', ...stage },
    ],
    data,
    pagination: false,
  } as any).container;

const rowOrder = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('tbody tr'))
    .map((tr) => tr.querySelector('td')?.textContent?.trim())
    .filter(Boolean);

const clickStage = (container: HTMLElement) =>
  fireEvent.click(
    Array.from(container.querySelectorAll('thead th')).find((th) =>
      th.textContent?.includes('Stage'),
    ) as HTMLElement,
  );

describe('data-table — client-side sort of a column with options', () => {
  it('ascending follows the options, then unlisted codes, then blanks', () => {
    const container = table({ options });
    clickStage(container);
    expect(rowOrder(container)).toEqual(['Charlie', 'Alpha', 'Echo', 'Delta', 'Bravo']);
  });

  it('descending reverses the options alone', () => {
    const container = table({ options });
    clickStage(container);
    clickStage(container);
    expect(rowOrder(container)).toEqual(['Echo', 'Alpha', 'Charlie', 'Delta', 'Bravo']);
  });

  it('a column without options still sorts by its values', () => {
    const container = table({});
    clickStage(container);
    expect(rowOrder(container).filter((n) => n !== 'Bravo')).toEqual(['Delta', 'Echo', 'Charlie', 'Alpha']);
  });
});
