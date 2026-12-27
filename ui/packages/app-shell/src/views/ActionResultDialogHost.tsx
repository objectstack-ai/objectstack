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
 * Going to another page, app or organization keeps it. The open dialog covers
 * the page's own links, so what is left is the action's redirect and the
 * browser's Back, and neither says the reader is done with a value that may be
 * shown only once. After a Back, though, an action whose page is gone goes no
 * further when the dialog closes: its next step, such as `onSuccess.navigate`,
 * would take the reader away from where they went.
 *
 * The page is where the reader's display locale is known, so it hands that over
 * with the result (`AnswerLocale`). A result that cannot be drawn is closed
 * with a toast, and the page stands.
 *
 * A runtime mounted outside the console shell has no host and draws its own
 * dialog.
 */
import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuth } from '@object-ui/auth';
import type { ResultDialogSpec } from '@object-ui/core';
import { useLocalization, useObjectTranslation } from '@object-ui/i18n';
import { ErrorBoundary } from '../chrome/ErrorBoundary.js';
import { ActionResultDialog, type ResultDialogState } from './ActionResultDialog.js';
import { AnswerLocale } from './answerLocale.js';

/** Shows an action's result; settles once the user has closed the dialog. */
export type ShowActionResult = (spec: ResultDialogSpec, data: unknown) => Promise<void>;

/** `locale` is the caller's display locale; settles with whether the reader went Back meanwhile. */
type HoldActionResult = (spec: ResultDialogSpec, data: unknown, locale: string | undefined) => Promise<boolean>;

const ActionResultDialogHostContext = createContext<HoldActionResult | null>(null);

/**
 * The host's `show`, or `null` where no host is mounted. It never settles for
 * a caller that is gone once the reader went Back, so that action stops there.
 */
export function useActionResultDialogHost(): ShowActionResult | null {
  const hold = useContext(ActionResultDialogHostContext);
  const { locale } = useLocalization();
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return useMemo<ShowActionResult | null>(
    () => hold && ((spec, data) => new Promise<void>((resolve) => {
      void hold(spec, data, locale).then((wentBack) => {
        if (mounted.current || !wentBack) resolve();
      });
    })),
    [hold, locale],
  );
}

interface HeldResult {
  /** The dialog's React key, so nothing of one result, such as a revealed secret, reaches the next. */
  key: number;
  state: ResultDialogState;
  locale: string | undefined;
  /** The browser went Back or Forward while the result was held. */
  wentBack: boolean;
  settle: (wentBack: boolean) => void;
}

const CLOSED: ResultDialogState = { open: false };

export function ActionResultDialogHost({ children }: { children: ReactNode }) {
  // `latest` is the key given last. Once every result is closed it is the key
  // of the dialog that is fading out, which stays mounted to return focus.
  const [{ latest, results }, setHeld] = useState<{ latest: number; results: HeldResult[] }>({
    latest: 0,
    results: [],
  });
  const hold = useCallback<HoldActionResult>(
    (spec, data, locale) => new Promise<boolean>((settle) => {
      setHeld((held) => {
        const key = held.latest + 1;
        const result: HeldResult = { key, state: { open: true, spec, data }, locale, wentBack: false, settle };
        return { latest: key, results: [...held.results, result] };
      });
    }),
    [],
  );

  // A redirect of the action is a push or a replace; only the browser's own
  // Back and Forward are a `POP`.
  const { key: place } = useLocation();
  const wentBack = useNavigationType() === 'POP';
  useLayoutEffect(() => {
    if (!wentBack) return;
    setHeld((held) => (held.results.length === 0
      ? held
      : { ...held, results: held.results.map((result) => ({ ...result, wentBack: true })) }));
  }, [place, wentBack]);

  const userId = useAuth().user?.id;
  useLayoutEffect(() => () => setHeld((held) => ({ ...held, results: [] })), [userId]);

  const { t } = useObjectTranslation();
  const shown = results[0];
  const close = () => {
    shown?.settle(shown.wentBack);
    setHeld((held) => ({ ...held, results: held.results.filter((result) => result.key !== shown?.key) }));
  };
  return (
    <ActionResultDialogHostContext.Provider value={hold}>
      {children}
      <ErrorBoundary
        key={shown?.key ?? latest}
        fallback={() => null}
        onError={(error) => {
          toast.error(t('console.errors.somethingWentWrong'), { description: error.message });
          close();
        }}
      >
        <AnswerLocale.Provider value={shown?.locale}>
          <ActionResultDialog state={shown?.state ?? CLOSED} onAcknowledge={close} />
        </AnswerLocale.Provider>
      </ErrorBoundary>
    </ActionResultDialogHostContext.Provider>
  );
}
