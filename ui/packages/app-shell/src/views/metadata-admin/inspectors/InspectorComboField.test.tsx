// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `InspectorComboField` opens on its current choice, so Enter pressed at once
 * keeps the stored value (objectstack#47388).
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { InspectorComboField, type InspectorComboFieldProps } from './InspectorComboField';

afterEach(cleanup);

const OPTIONS = [
  { value: 'visitor_name', label: 'Visitor' },
  { value: 'deposit', label: 'Deposit' },
  { value: 'CamelCase', label: 'Camel' },
];

/** A host that stores what the picker commits. */
function Host({ initial, ...rest }: { initial: string } & Pick<InspectorComboFieldProps, 'emptyLabel' | 'allowCustom'>) {
  const [value, setValue] = React.useState(initial);
  return (
    <>
      <InspectorComboField ariaLabel="Field" value={value} onCommit={setValue} options={OPTIONS} {...rest} />
      <output>{value}</output>
    </>
  );
}

describe('InspectorComboField · the list opens on the current choice (objectstack#47388)', () => {
  it.each([
    ['a listed value', 'deposit', undefined],
    ['a value with capitals', 'CamelCase', undefined],
    ['a value no option has', 'gone_field', undefined],
    ['a listed value, with a row for the empty value', 'deposit', 'None'],
    ['a value no option has, with a row for the empty value', 'gone_field', 'None'],
    ['the empty value, with a row for it', '', 'None'],
  ])('Enter pressed right after opening keeps the stored value: %s', async (_what, initial, emptyLabel) => {
    const user = userEvent.setup();
    render(<Host initial={initial} emptyLabel={emptyLabel} />);
    await user.click(screen.getByRole('combobox', { name: 'Field' }));
    expect(screen.getAllByRole('option')).toHaveLength(emptyLabel ? 4 : 3);
    await user.keyboard('{Enter}');
    expect(screen.getByRole('status')).toHaveTextContent(new RegExp(`^${initial}$`));
  });

  it.each(['{ArrowDown}', '{ArrowUp}', '{Enter}', ' '])('opens from the keyboard on %j, ready to be typed in', async (key) => {
    const user = userEvent.setup();
    render(<Host initial="deposit" />);
    await user.tab();
    expect(screen.getByRole('combobox', { name: 'Field' })).toHaveFocus();
    await user.keyboard(key);
    expect(screen.getAllByRole('option')).toHaveLength(3);
    await user.keyboard('visi{Enter}');
    expect(screen.getByRole('status')).toHaveTextContent(/^visitor_name$/);
  });

  it('leaves an arrow key with a modifier to the panel around it', async () => {
    const user = userEvent.setup();
    render(<Host initial="deposit" />);
    await user.tab();
    await user.keyboard('{Alt>}{ArrowDown}{/Alt}');
    expect(screen.queryByRole('option')).toBeNull();
  });

  it('a typed match still leads: Enter picks it, not the current choice', async () => {
    const user = userEvent.setup();
    render(<Host initial="deposit" />);
    await user.click(screen.getByRole('combobox', { name: 'Field' }));
    await user.keyboard('visi{Enter}');
    expect(screen.getByRole('status')).toHaveTextContent(/^visitor_name$/);
  });
});
