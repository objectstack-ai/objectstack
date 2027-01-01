// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47960: a view for 「mine」 that compares a text column with the
 * signed-in user's id showed that id in its chip. The chip says the person's
 * name, as it does on a user column, and takes it from the session: nothing is
 * read for it. Any other id on a text column stays as it is.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { PredicateScopeProvider } from '@object-ui/react';
import type { FilterBuilderRowGroup } from '@object-ui/components';
import { ConditionChipRow } from '../ListConditionControls';

const ME = 'usr_me';
const USERS = [{ id: ME, name: 'Mei Chen' }, { id: 'usr_other', name: 'Ada Auditor' }];
const FIELDS = [
  { value: 'recipient_id', label: 'Recipient', type: 'text' },
  { value: 'pending_approvers', label: 'Pending approvers', type: 'textarea' },
  { value: 'granted_by', label: 'Granted by', type: 'lookup', referenceTo: 'sys_user' },
];
const EMPTY: FilterBuilderRowGroup = { id: 'root', logic: 'and', conditions: [] };

function mount(viewFilter: unknown, me: string | null = ME) {
  const find = vi.fn(async (_object: string, query: { $filter: { id: { $in: string[] } } }) => ({
    data: USERS.filter((user) => query.$filter.id.$in.includes(user.id)),
  }));
  const dataSource = { find, getObjectSchema: async () => ({ name: 'sys_user', nameField: 'name', fields: { name: { type: 'text' } } }) };
  render(
    <PredicateScopeProvider scope={me ? { current_user: { id: me, name: 'Mei Chen' } } : {}}>
      <ConditionChipRow
        sort={[]}
        sortFields={[]}
        filters={EMPTY}
        filterFields={FIELDS}
        onFiltersChange={() => {}}
        viewFilter={viewFilter}
        dataSource={dataSource as never}
        renderAdvanced={() => null}
        renderSortLevels={() => null}
      />
    </PredicateScopeProvider>,
  );
  return find;
}

afterEach(cleanup);

describe("a chip that compares with the signed-in user's id (objectstack#47960)", () => {
  it.each([
    ['recipient_id', 'equals', 'Recipient: equals Mei Chen', 0],
    ['pending_approvers', 'contains', 'Pending approvers: contains Mei Chen', 0],
    // Control: a user column names whom it holds by reading the record, as before.
    ['granted_by', 'equals', 'Granted by: equals Mei Chen', 1],
  ])('%s %s names the person', async (field, operator, text, reads) => {
    const find = mount([{ field, operator, value: ME }]);
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(find).toHaveBeenCalledTimes(reads);
    expect(screen.queryByText(new RegExp(ME))).toBeNull();
  });

  it("another person's id on a text column stays as it is", async () => {
    const find = mount([
      { field: 'recipient_id', operator: 'equals', value: 'usr_other' },
      { field: 'pending_approvers', operator: 'contains', value: ME },
    ]);
    await screen.findByText('Pending approvers: contains Mei Chen');
    expect(screen.getByText('Recipient: equals usr_other')).toBeInTheDocument();
    expect(find).not.toHaveBeenCalled();
  });

  it('with nobody signed in the id stays', async () => {
    const find = mount([{ field: 'recipient_id', operator: 'equals', value: ME }], null);
    await waitFor(() => expect(screen.getByText(`Recipient: equals ${ME}`)).toBeInTheDocument());
    expect(find).not.toHaveBeenCalled();
  });
});
