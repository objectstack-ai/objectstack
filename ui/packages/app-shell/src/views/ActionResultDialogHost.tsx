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
 * A value of the answer may open its record (`recordLink`). This window then
 * goes to the record and the dialog shrinks to a panel beside it
 * (`ActionResultPanel`), one panel however many records are opened, whatever
 * page the reader goes on to, Back included. It opens again in full from there.
 *
 * A held result goes away in three ways:
 *
 * - The user closes it, the dialog or its panel. Results are shown one after
 *   another, in the order they came: a second one waits, it does not replace
 *   the first. One that comes while another is a panel is shown over it, and
 *   the last to become a panel is the one drawn.
 * - The person signed in changes. What an action answered is that person's to
 *   read, so nothing of it is left for the next one, and an action that still
 *   waits for the dialog does not go on in their name.
 * - The organization changes while it is a panel: its links open records of
 *   the organization that was left.
 *
 * Otherwise going to another page, app or organization keeps it. The open
 * dialog covers the page's own links, so what is left is the action's redirect
 * and the browser's Back, and neither says the reader is done with a value that
 * may be shown only once. When the reader leaves while the result is held, by a
 * Back or by a record link, though, an action whose page that takes away goes
 * no further once the result closes: its next step, such as
 * `onSuccess.navigate`, would take them away from where they went. A page that
 * still stands, as from one record to the next, finishes its action; after a
 * record link that is all but `onSuccess.navigate` (`openedRecord`).
 *
 * The page is where the reader's display locale is known, and where the linked
 * records open, so it hands both over with the result. A result that cannot be
 * drawn is closed with a toast, and the page stands.
 *
 * A runtime mounted outside the console shell has no host and draws its own
 * dialog.
 */
import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useInRouterContext, useLocation, useNavigationType } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuth } from '@object-ui/auth';
import type { ResultDialogOutcome, ResultDialogSpec } from '@object-ui/core';
import { useLocalization, useObjectTranslation } from '@object-ui/i18n';
import { ErrorBoundary } from '../chrome/ErrorBoundary.js';
import { ActionResultDialog, type ResultDialogState } from './ActionResultDialog.js';
import { ActionResultPanel } from './ActionResultPanel.js';
import { AnswerLocale } from './answerLocale.js';
import { linkedObjectNames, useAnswerRecordRoutes, type AskAnswerRecordRoutes } from './answerRecordRoutes.js';

/** Shows an action's result; settles, with what the reader did, once they have closed it. */
export type ShowActionResult = (spec: ResultDialogSpec, data: unknown) => Promise<ResultDialogOutcome>;

/** What the page that ran the action knows and the host does not. */
interface AnswerPage {
  /** The served display locale. */
  locale: string | undefined;
  /** Asks its metadata and permissions where linked records open. */
  askRoutes: AskAnswerRecordRoutes;
}

/**
 * How the reader left the page while its result was held: the browser went
 * Back or Forward, or a link of the result opened a record.
 */
type LeftBy = 'history' | 'recordLink';

/** Settles with how the reader left meanwhile, if they did. */
type HoldActionResult = (spec: ResultDialogSpec, data: unknown, page: AnswerPage) => Promise<LeftBy | undefined>;

const ActionResultDialogHostContext = createContext<HoldActionResult | null>(null);

/**
 * The host's `show`, or `null` where no host is mounted. It never settles for
 * a caller that is gone once the reader left, so that action stops there.
 */
export function useActionResultDialogHost(): ShowActionResult | null {
  const hold = useContext(ActionResultDialogHostContext);
  const { locale } = useLocalization();
  // Read when a result is shown: an `ActionProvider` keeps the first handler it
  // is given, and the served locale can arrive, or change, after that.
  const latestLocale = useRef(locale);
  useLayoutEffect(() => {
    latestLocale.current = locale;
  }, [locale]);
  const askRoutes = useAnswerRecordRoutes();
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return useMemo<ShowActionResult | null>(
    () => hold && ((spec, data) => new Promise<ResultDialogOutcome>((resolve) => {
      void hold(spec, data, { locale: latestLocale.current, askRoutes }).then((leftBy) => {
        if (mounted.current || !leftBy) resolve({ openedRecord: leftBy === 'recordLink' });
      });
    })),
    [hold, askRoutes],
  );
}

interface HeldResult {
  /** The dialog's React key, so nothing of one result, such as a revealed secret, reaches the next. */
  key: number;
  state: ResultDialogState;
  locale: string | undefined;
  /** A record link outweighs the browser's moves before or after it. */
  leftBy: LeftBy | undefined;
  /** Shrunk to the panel, its reader at a record it opened. */
  panel: boolean;
  settle: (leftBy: LeftBy | undefined) => void;
}

const CLOSED: ResultDialogState = { open: false };

/**
 * Tells the host each place the reader comes to, and whether the browser went
 * there by Back or Forward. A redirect of the action is a push or a replace;
 * only the browser's own moves are a `POP`.
 */
function PlaceWatch({ onPlace }: { onPlace: (pathname: string, wentBack: boolean) => void }) {
  const { key: place, pathname } = useLocation();
  const wentBack = useNavigationType() === 'POP';
  useLayoutEffect(() => {
    onPlace(pathname, wentBack);
  }, [place, pathname, wentBack, onPlace]);
  return null;
}

export function ActionResultDialogHost({ children }: { children: ReactNode }) {
  // `latest` is the key given last. Once every result is closed it is the key
  // of the dialog that is fading out, which stays mounted to return focus.
  const [{ latest, results }, setHeld] = useState<{ latest: number; results: HeldResult[] }>({
    latest: 0,
    results: [],
  });
  // The shell also stands without a router (see `HostNavigationBridge`).
  const inRouter = useInRouterContext();
  const latestPathname = useRef('');
  const onPlace = useCallback((pathname: string, wentBack: boolean) => {
    latestPathname.current = pathname;
    if (!wentBack) return;
    setHeld((held) => (held.results.length === 0
      ? held
      : { ...held, results: held.results.map((result) => ({ ...result, leftBy: result.leftBy ?? 'history' })) }));
  }, []);
  const hold = useCallback<HoldActionResult>(
    (spec, data, { locale, askRoutes }) => new Promise<LeftBy | undefined>((settle) => {
      const routes = askRoutes(linkedObjectNames(spec.fields), latestPathname.current);
      setHeld((held) => {
        const key = held.latest + 1;
        const state: ResultDialogState = { open: true, spec, data, routes };
        return { latest: key, results: [...held.results, { key, state, locale, leftBy: undefined, panel: false, settle }] };
      });
    }),
    [],
  );

  const { user, activeOrganization } = useAuth();
  const userId = user?.id;
  const organizationId = activeOrganization?.id;
  useLayoutEffect(() => () => setHeld((held) => ({ ...held, results: [] })), [userId]);
  useLayoutEffect(
    () => () => setHeld((held) => ({ ...held, results: held.results.filter((result) => !result.panel) })),
    [organizationId],
  );

  const { t } = useObjectTranslation();
  const shown = results.find((result) => !result.panel);
  const panels = results.filter((result) => result.panel);
  const panel = panels[panels.length - 1];
  const close = (closed: HeldResult | undefined) => {
    closed?.settle(closed.leftBy);
    setHeld((held) => ({ ...held, results: held.results.filter((result) => result.key !== closed?.key) }));
  };
  const follow = () => setHeld((held) => {
    const followed = held.results.find((result) => result.key === shown?.key);
    if (!followed) return held;
    const rest = held.results.filter((result) => result !== followed);
    return { ...held, results: [...rest, { ...followed, panel: true, leftBy: 'recordLink' }] };
  });
  const expand = () => setHeld((held) => ({
    ...held,
    results: held.results.map((result) => (result.key === panel?.key ? { ...result, panel: false } : result)),
  }));
  const closeUndrawn = (undrawn: HeldResult | undefined, error: Error) => {
    toast.error(t('console.errors.somethingWentWrong'), { description: error.message });
    close(undrawn);
  };
  return (
    <ActionResultDialogHostContext.Provider value={hold}>
      {inRouter ? <PlaceWatch onPlace={onPlace} /> : null}
      {children}
      <ErrorBoundary
        key={shown?.key ?? latest}
        fallback={() => null}
        onError={(error) => closeUndrawn(shown, error)}
      >
        <AnswerLocale.Provider value={shown?.locale}>
          <ActionResultDialog state={shown?.state ?? CLOSED} onAcknowledge={() => close(shown)} onFollow={follow} />
        </AnswerLocale.Provider>
      </ErrorBoundary>
      {panel ? (
        <ErrorBoundary
          key={`panel-${panel.key}`}
          fallback={() => null}
          onError={(error) => closeUndrawn(panel, error)}
        >
          <AnswerLocale.Provider value={panel.locale}>
            <ActionResultPanel state={panel.state} onExpand={expand} onClose={() => close(panel)} />
          </AnswerLocale.Provider>
        </ErrorBoundary>
      ) : null}
    </ActionResultDialogHostContext.Provider>
  );
}
