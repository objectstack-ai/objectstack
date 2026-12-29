/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44179 — the phone list's sort, filter and view panels take the
 * keyboard focus when they open and give it back to the chip that opened them.
 */

import * as React from 'react';
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { FilterBuilderRowGroup } from '@object-ui/components';
import { PhoneFilterSheet, PhonePanelSheet, PhoneSortSheet } from './PhoneListPanels';
import type { ConditionField } from '../conditions/conditionModel';

afterEach(cleanup);

const FIELDS: ConditionField[] = [
  { value: 'name', label: 'Name', type: 'text' },
  { value: 'city', label: 'City', type: 'text' },
];
const FILTER: FilterBuilderRowGroup = {
  id: 'root',
  logic: 'and',
  conditions: [{ id: 'r1', field: 'name', operator: 'contains', value: 'a' }],
};

type Panel = (props: { open: boolean; onOpenChange: (open: boolean) => void }) => React.ReactElement;
const PANELS: Array<[string, string, Panel]> = [
  ['sort', 'phone-sort-panel', (props) => <PhoneSortSheet {...props} fields={FIELDS} value={[{ id: 's1', field: 'name', order: 'asc' }]} onApply={() => {}} />],
  ['filter', 'phone-filter-panel', (props) => <PhoneFilterSheet {...props} fields={FIELDS} value={FILTER} onApply={() => {}} />],
  // The view switcher and 视图设置 draw their content in the bare panel.
  ['view', 'phone-panel', (props) => <PhonePanelSheet {...props} title="Views"><button type="button">All tasks</button></PhonePanelSheet>],
];

function Host({ panel }: { panel: Panel }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <button type="button">Before</button>
      <button type="button" onClick={() => setOpen(true)}>Chip</button>
      <button type="button">After</button>
      {panel({ open, onOpenChange: setOpen })}
    </>
  );
}

/**
 * The keyboard in an open drawer (objectstack#44179): it takes the focus
 * itself, no field does; Tab and Shift+Tab stay inside; Escape gives the focus
 * back to the button.
 */
async function holdsTheKeyboard(user: ReturnType<typeof userEvent.setup>, drawer: HTMLElement, button: HTMLElement) {
  await waitFor(() => expect(drawer).toHaveFocus());
  for (const shift of [true, false, false, false, true]) {
    await user.tab({ shift });
    expect(drawer).toContainElement(document.activeElement as HTMLElement);
  }
  await user.keyboard('{Escape}');
  expect(drawer).toHaveAttribute('data-state', 'closed');
  // No animation runs here: the end of the slide out is what unmounts it.
  const slideOut = Object.assign(new Event('animationend'), { animationName: getComputedStyle(drawer).animationName });
  act(() => { drawer.dispatchEvent(slideOut); });
  await waitFor(() => expect(button).toHaveFocus());
}

describe('a panel of the phone list holds the keyboard (objectstack#44179)', () => {
  it.each(PANELS)('%s', async (_name, testId, panel) => {
    const user = userEvent.setup();
    render(<Host panel={panel} />);
    const chip = screen.getByRole('button', { name: 'Chip' });
    await user.click(chip);
    await holdsTheKeyboard(user, await screen.findByTestId(testId), chip);
  });
});
