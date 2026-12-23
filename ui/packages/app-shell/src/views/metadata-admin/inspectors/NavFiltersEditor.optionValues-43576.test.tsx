// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43576 — a menu entry's URL filter on a choice field.
 *
 * The filter compares the stored value, so a value typed as the option's label
 * matches no record. The value is picked from the field's options, by label,
 * and stored as the option's value. A stored value no option carries is shown
 * and kept; every other field, and a template variable, is unchanged.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const FIELDS = [
  { name: 'status', label: 'Status', type: 'select', options: [{ value: 'draft', label: 'Draft' }, { value: 'signed', label: 'Signed off' }] },
  { name: 'title', label: 'Title', type: 'text' },
  // A shared picklist the catalog does not expand carries no options.
  { name: 'stage', label: 'Stage', type: 'select' },
];
vi.mock('../previews/useObjectFields', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectFields: () => ({ fields: FIELDS, loading: false, error: null }),
}));

import { FiltersEditor } from './NavFiltersEditor';

beforeAll(() => {
  // Radix Select probes pointer-capture and scroll APIs the test DOM lacks.
  Object.assign(Element.prototype, { hasPointerCapture: () => false, setPointerCapture: () => {}, releasePointerCapture: () => {}, scrollIntoView: () => {} });
});
afterEach(cleanup);

function mount(initial: Record<string, string>) {
  let current = initial;
  const onCommit = vi.fn();
  function Host() {
    const [filters, setFilters] = React.useState(initial);
    return (
      <FiltersEditor
        objectName="contract"
        filters={filters}
        onCommit={(next) => { onCommit(next); current = next; setFilters(next); }}
        locale="en-US"
      />
    );
  }
  render(<Host />);
  return { filters: () => current, onCommit };
}

describe('objectstack#43576 — a menu URL filter picks a choice field\'s value from its options', () => {
  it('offers the options by label and stores the picked option\'s value', async () => {
    const user = userEvent.setup();
    const { filters } = mount({ status: '' });
    await user.click(screen.getByTestId('nav-filter-value-status'));
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Draftdraft', 'Signed offsigned']);
    await user.click(screen.getByRole('option', { name: /Signed off/ }));
    expect(filters()).toEqual({ status: 'signed' });
    expect(screen.getByTestId('nav-filter-value-status')).toHaveTextContent('Signed off');
    expect(screen.queryByTestId('nav-filter-value-warning-status')).not.toBeInTheDocument();
  });

  it('shows a stored label as it is, says it is not the value, and changes it only when asked', () => {
    const { filters, onCommit } = mount({ status: 'Signed off' });
    expect(screen.getByTestId('nav-filter-value-status')).toHaveTextContent('Signed off');
    const notice = screen.getByTestId('nav-filter-value-warning-status');
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.click(notice.querySelector('button') as HTMLButtonElement);
    expect(filters()).toEqual({ status: 'signed' });
  });

  it('keeps a value that is no longer an option, with no value to offer for it', () => {
    const { onCommit } = mount({ status: 'archived' });
    expect(screen.getByTestId('nav-filter-value-status')).toHaveTextContent('archived');
    expect(screen.getByTestId('nav-filter-value-warning-status').querySelector('button')).toBeNull();
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('does not judge a template variable', () => {
    mount({ status: '{current_status}' });
    expect(screen.getByTestId('nav-filter-value-status')).toHaveTextContent('{current_status}');
    expect(screen.queryByTestId('nav-filter-value-warning-status')).not.toBeInTheDocument();
  });

  it.each(['title', 'stage'])('`%s`, with no options to pick from, keeps the text box', (field) => {
    const { filters } = mount({ [field]: 'Apollo' });
    const input = screen.getByTestId(`nav-filter-value-${field}`);
    expect(input.tagName).toBe('INPUT');
    fireEvent.change(input, { target: { value: 'Hermes' } });
    expect(filters()).toEqual({ [field]: 'Hermes' });
  });
});
