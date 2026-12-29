/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44179 — the filters' drawer takes the keyboard focus when it
 * opens and gives it back to the Filters button.
 */

import * as React from 'react';
import '@testing-library/jest-dom/vitest';
import { afterEach, expect, it } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { FilterUISchema } from '@object-ui/types';
import { FilterUI } from '../FilterUI';

afterEach(cleanup);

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

it('the drawer of `layout: drawer` holds the keyboard (objectstack#44179)', async () => {
  const user = userEvent.setup();
  const schema: FilterUISchema = {
    type: 'filter-ui',
    layout: 'drawer',
    showApply: true,
    filters: [{ field: 'name', label: 'Name', type: 'text' }],
  };
  render(<><button type="button">Before</button><FilterUI schema={schema} /><button type="button">After</button></>);
  const button = screen.getByRole('button', { name: 'Filters' });
  await user.click(button);
  await holdsTheKeyboard(user, await screen.findByRole('dialog', { name: 'Filters' }), button);
});
