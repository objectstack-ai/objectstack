/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#47389 — a related list hands every cell its own row, as the grid
 * does. A queue's member list stores a position's or a person's id in one
 * column and which of the two it is in another; the cell that names it reads
 * the second column off `dependentValues`. Without the row the record page
 * showed the raw id where the member list page showed the name.
 *
 * The real list and data-table render; only the registered cell face is a
 * probe under the same key, because the real one lives in app-shell.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import * as React from 'react';

import '@object-ui/components';
import { registerFieldRenderer } from '@object-ui/fields';
import { RelatedList } from '../RelatedList';

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
});
afterEach(cleanup);

const ROWS = [
  { id: 'm1', queue: 'q1', member_type: 'position', member_id: 'sales_rep' },
  { id: 'm2', queue: 'q1', member_type: 'user', member_id: 'usr_1' },
];

describe('RelatedList — a cell reads its row', () => {
  it('gives the member cell the type stored beside it', async () => {
    registerFieldRenderer('recipient-picker', ({ value, dependentValues }) => (
      <span>{`${String(dependentValues?.member_type)}/${String(value)}`}</span>
    ));
    const { container } = render(
      <RelatedList
        title="Members"
        type="table"
        api="queue_member"
        objectName="queue_member"
        referenceField="queue"
        parentId="q1"
        columns={['member_type', 'member_id']}
        dataSource={{
          getObjectSchema: vi.fn(async () => ({
            name: 'queue_member',
            fields: {
              member_type: { type: 'text', label: 'Type' },
              member_id: { type: 'text', label: 'Member', widget: 'recipient-picker' },
            },
          })),
          find: vi.fn(async () => ({ data: ROWS, total: ROWS.length })),
        } as any}
      />,
    );
    await waitFor(() => expect(container.textContent).toContain('/usr_1'));
    expect(container.textContent).toContain('position/sales_rep');
    expect(container.textContent).toContain('user/usr_1');
  });
});
