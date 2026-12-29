/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44279 — an action's dialog that is replaced, while it is open, by
 * one of another shape still returns focus to the control that opened the first
 * one. The first content leaves as the second is drawn, and took the opener
 * with it.
 */

import * as React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
// The first load of this module is paid here, during collection, and not inside a case's clock.
import '@objectstack/formula/eval-permissions';
import { useActionModal, type ModalDescriptor } from '../useActionModal';

afterEach(cleanup);

type Placement = NonNullable<ModalDescriptor['placement']>;

function Host({ first }: { first: Placement }) {
  const { modalHandler, modalElement } = useActionModal();
  const show = (title: string, placement: Placement) =>
    void modalHandler({ title, placement, content: { type: 'text', content: 'Two lines.' } });
  React.useEffect(() => {
    replace = (placement) => show('Second', placement);
  });
  return (
    <>
      <button>Before</button>
      <button onClick={() => show('First', first)}>Open</button>
      {modalElement}
    </>
  );
}
let replace: (placement: Placement) => void;

/** `title`'s dialog is open and holds focus. */
async function shown(title: string) {
  const dialog = await screen.findByRole('dialog', { name: title });
  await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
}

describe('useActionModal: a replaced dialog returns focus to the first one’s opener (objectstack#44279)', () => {
  it.each<[Placement, Placement]>([
    ['center', 'side'],
    ['side', 'center'],
    ['fullscreen', 'side'],
    // The same content element, which was right before too.
    ['center', 'fullscreen'],
  ])('%s, replaced by %s', async (first, second) => {
    const user = userEvent.setup();
    render(<Host first={first} />);
    const opener = screen.getByRole('button', { name: 'Open' });
    // Twice: what a replacement keeps does not outlive it.
    for (let round = 0; round < 2; round += 1) {
      act(() => opener.focus());
      await user.keyboard('{Enter}');
      await shown('First');
      await act(async () => replace(second));
      await shown('Second');
      // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that nothing happens: the first content's own return runs in a timer set as it left, and this one runs after it
      await act(() => new Promise<void>((resolve) => { setTimeout(resolve, 0); }));
      await shown('Second');
      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await waitFor(() => expect(document.activeElement).toBe(opener));
    }
  });
});
