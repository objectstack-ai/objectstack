/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44169 — the dialog an action opens gives focus back to the
 * control that started the action, and to that control's neighbour when it is
 * gone. Before, focus fell to the page body: the dialog opens from the runner,
 * with no trigger for Radix to return to.
 */

import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
// The first load of this module is paid here, during collection, and not inside a case's clock.
import '@objectstack/formula/eval-permissions';
import { useActionModal } from '../useActionModal';

afterEach(cleanup);

type Row = 'here' | 'gone';

/** An action button as the console draws one: disabled while its action runs, the time its dialog is open included. */
function Host({ descriptor, row = 'here', settled }: {
  descriptor: Record<string, unknown>;
  row?: Row;
  /** The rest of the run, after the dialog closed: the button leaves the page when it ends. */
  settled?: Promise<void>;
}) {
  const { modalHandler, modalElement } = useActionModal();
  const [running, setRunning] = React.useState(false);
  const [ran, setRan] = React.useState(false);
  const run = async (event: React.MouseEvent<HTMLButtonElement>) => {
    event.currentTarget.blur(); // a browser blurs a button that turns disabled; jsdom does not
    setRunning(true);
    await modalHandler({ title: 'Summary', content: { type: 'text', content: 'Two lines.' }, ...descriptor });
    if (settled) {
      await settled;
      setRan(true);
    } else setRunning(false);
  };
  return (
    <>
      <button>Before</button>
      {row !== 'gone' && !ran && <span><button disabled={running} onClick={run}>Open</button></span>}
      <button>After</button>
      {modalElement}
    </>
  );
}

const button = (name: string) => screen.getByRole('button', { name });
type User = ReturnType<typeof userEvent.setup>;

async function open(user: User) {
  act(() => button('Open').focus());
  await user.keyboard('{Enter}');
  const dialog = await screen.findByRole('dialog');
  await waitFor(() => expect(dialog).toContainElement(document.activeElement as HTMLElement));
}
async function closed() {
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
}

const escape = (user: User) => user.keyboard('{Escape}');
/** The corner X: the last button of the dialog. */
const corner = (user: User) => user.click([...document.querySelectorAll<HTMLElement>('[role="dialog"] button')].pop()!);

const CENTER = { placement: 'center' };
const FULL = { placement: 'fullscreen' };
const SIDE = { placement: 'side' };

describe('useActionModal: closing returns focus to the opener (objectstack#44169)', () => {
  it.each([
    ['the centred dialog, by Escape', CENTER, escape],
    ['the centred dialog, by the close button', CENTER, corner],
    ['the full-screen dialog, by Escape', FULL, escape],
    ['the full-screen dialog, by the close button', FULL, corner],
    ['the side sheet, by Escape', SIDE, escape],
    ['the side sheet, by the close button', SIDE, corner],
  ])('%s', async (_name, descriptor, close) => {
    const user = userEvent.setup();
    render(<Host descriptor={descriptor} />);
    // Twice: the opener is read at each opening.
    for (let round = 0; round < 2; round += 1) {
      await open(user);
      await close(user);
      await closed();
      await waitFor(() => expect(button('Open')).toHaveFocus());
    }
  });

  it.each([
    ['the centred dialog', CENTER],
    ['the side sheet', SIDE],
  ])('%s: the opener is gone, so the control after it has focus', async (_name, descriptor) => {
    const user = userEvent.setup();
    const { rerender } = render(<Host descriptor={descriptor} />);
    await open(user);
    rerender(<Host descriptor={descriptor} row="gone" />);
    await escape(user);
    await closed();
    await waitFor(() => expect(button('After')).toHaveFocus());
  });

  it('the opener leaves as the run settles, after the dialog closed: the control after it has focus', async () => {
    const user = userEvent.setup();
    let settle!: () => void;
    const settled = new Promise<void>((resolve) => { settle = resolve; });
    render(<Host descriptor={CENTER} settled={settled} />);
    await open(user);
    // The closed dialog tries the opener, which is disabled, and waits for it.
    const tried = vi.spyOn(screen.getByText('Open'), 'focus');
    await escape(user);
    await closed();
    await waitFor(() => expect(tried).toHaveBeenCalled());
    await act(async () => settle());
    await waitFor(() => expect(button('After')).toHaveFocus());
  });
});
