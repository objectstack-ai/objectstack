/**
 * ActionResultDialogHost — holds the console's action result dialogs above
 * the routes (objectstack#46181).
 *
 * The runtime that ran the action used to hold its own result dialog, inside
 * the page. A handler that answers `{ redirectUrl, openIn: 'self' }` moves the
 * page before its result is shown, so whether the dialog was ever seen turned
 * on where the action ran: a record page stays mounted from one record to the
 * next and kept it, a list page left and took it along, together with a value
 * that may be shown only once. Held here, the dialog is drawn over whichever
 * page the action leads to.
 *
 * A held result goes away in two ways:
 *
 * - The user closes it. Results are shown one after another, in the order
 *   they came: a second one waits, it does not replace the first.
 * - The person signed in changes. What an action answered is that person's to
 *   read, so nothing of it is left for the next one, and an action that still
 *   waits for the dialog does not go on in their name.
 *
 * Going to another page, app or organization keeps it: the open dialog is
 * modal, so only the action itself can have gone there.
 *
 * A runtime mounted outside the console shell has no host and draws its own
 * dialog.
 */
import { createContext, useCallback, useContext, useLayoutEffect, useState, type ReactNode } from 'react';
import { useAuth } from '@object-ui/auth';
import type { ResultDialogSpec } from '@object-ui/core';
import { ActionResultDialog, type ResultDialogState } from './ActionResultDialog.js';

/** Shows an action's result; settles once the user has closed the dialog. */
export type ShowActionResult = (spec: ResultDialogSpec, data: unknown) => Promise<void>;

const ActionResultDialogHostContext = createContext<ShowActionResult | null>(null);

/** The host's `show`, or `null` where no host is mounted. */
export function useActionResultDialogHost(): ShowActionResult | null {
  return useContext(ActionResultDialogHostContext);
}

interface HeldResult {
  /** The dialog's React key, so nothing of one result, such as a revealed secret, reaches the next. */
  key: number;
  state: ResultDialogState;
}

const CLOSED: ResultDialogState = { open: false };

export function ActionResultDialogHost({ children }: { children: ReactNode }) {
  // `latest` is the key given last. Once every result is closed it is the key
  // of the dialog that is fading out, which stays mounted to return focus.
  const [{ latest, results }, setHeld] = useState<{ latest: number; results: HeldResult[] }>({
    latest: 0,
    results: [],
  });
  const show = useCallback<ShowActionResult>(
    (spec, data) => new Promise<void>((resolve) => {
      setHeld((held) => {
        const key = held.latest + 1;
        return { latest: key, results: [...held.results, { key, state: { open: true, spec, data, resolve } }] };
      });
    }),
    [],
  );

  const userId = useAuth().user?.id;
  useLayoutEffect(() => () => setHeld((held) => ({ ...held, results: [] })), [userId]);

  const shown = results[0];
  return (
    <ActionResultDialogHostContext.Provider value={show}>
      {children}
      <ActionResultDialog
        key={shown?.key ?? latest}
        state={shown?.state ?? CLOSED}
        onAcknowledge={() => {
          shown?.state.resolve?.();
          setHeld((held) => ({ ...held, results: held.results.filter((result) => result !== shown) }));
        }}
      />
    </ActionResultDialogHostContext.Provider>
  );
}
