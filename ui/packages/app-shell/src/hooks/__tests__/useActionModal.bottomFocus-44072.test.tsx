/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44072 — an action that opens a bottom drawer moves the keyboard
 * into it. vaul lets a drawer take no focus unless it is told to, so Tab walked
 * the page behind it.
 */

import * as React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
// The first load of this module is paid here, during collection, and not inside a case's clock.
import '@objectstack/formula/eval-permissions';
import { ActionProvider } from '@object-ui/react';
import { useActionModal } from '../useActionModal';

afterEach(cleanup);

const GUIDE = {
  title: 'Guide',
  placement: 'bottom',
  content: {
    type: 'box',
    children: [
      { type: 'input', id: 'note', placeholder: 'Write a note' },
      { type: 'button', label: 'Save note' },
    ],
  },
};

function Host() {
  const { modalHandler, modalElement } = useActionModal();
  return (
    <ActionProvider>
      <button type="button" onClick={() => void modalHandler(GUIDE)}>Open guide</button>
      <button type="button">Behind the drawer</button>
      {modalElement}
    </ActionProvider>
  );
}

async function openGuide() {
  const user = userEvent.setup();
  render(<Host />);
  const opener = screen.getByRole('button', { name: 'Open guide' });
  await user.click(opener);
  const drawer = await screen.findByRole('dialog', { name: 'Guide' });
  await waitFor(() => expect(drawer).toHaveFocus());
  return { user, opener };
}

describe('useActionModal: a bottom drawer and the keyboard (objectstack#44072)', () => {
  it('takes the focus itself, and Tab stays inside it', async () => {
    const { user } = await openGuide();
    const note = screen.getByPlaceholderText('Write a note');
    const save = screen.getByRole('button', { name: 'Save note' });

    await user.tab();
    expect(note).toHaveFocus();
    await user.tab();
    expect(save).toHaveFocus();
    await user.tab();
    expect(note).toHaveFocus();
  });

  it('Escape closes it and gives the focus back to what opened it', async () => {
    const { user, opener } = await openGuide();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(opener).toHaveFocus());
  });
});
