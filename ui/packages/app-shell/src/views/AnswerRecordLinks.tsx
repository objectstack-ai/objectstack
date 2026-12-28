/**
 * AnswerRecordLinks — a value of an action's answer as the link that opens its
 * record (objectstack#46181, the contract's `recordLink`).
 *
 * One provider stands around the fields a surface draws: the result dialog,
 * the panel it shrinks to, the param dialog's preflight panel. A surface that
 * passes `onFollow` stays on screen while this window goes to the record, so
 * its links open there. One that passes none would be lost with the page, or
 * holds a value the server shows once: its links open a new tab and it stays
 * exactly as it is. So does any surface for a click that asks for a new tab.
 *
 * Without a router there is nothing to open, and values are drawn as text.
 */
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Link, useInRouterContext, useLocation } from 'react-router-dom';
import { ExternalLink } from 'lucide-react';
import type { ResultDialogFieldSpec } from '@object-ui/core';
import {
  answerRecordPath,
  linkedObjectNames,
  useAnswerRecordRoutes,
  type AnswerRecordLinkSpec,
  type AnswerRecordRoutes,
} from './answerRecordRoutes.js';
import { navigatesInPlace } from './navigatesInPlace.js';

interface AnswerRecordLinksProps {
  fields: readonly ResultDialogFieldSpec[] | undefined;
  /** What a field's own `recordId` is read in. */
  answer: unknown;
  /** Where the records open, asked by the page that ran the action. Omitted, it is asked here. */
  routes?: Promise<AnswerRecordRoutes>;
  onFollow?: () => void;
  children: ReactNode;
}

interface AnswerRecordLinksValue {
  routes: AnswerRecordRoutes;
  answer: unknown;
  onFollow?: () => void;
  pathname: string;
}

const AnswerRecordLinksContext = createContext<AnswerRecordLinksValue | null>(null);

/** Joins the object names into one dependency; no object name holds it. */
const NAMES_SEPARATOR = '\u0000';
const NO_ROUTES: AnswerRecordRoutes = new Map();

export function AnswerRecordLinks(props: AnswerRecordLinksProps) {
  const names = linkedObjectNames(props.fields).join(NAMES_SEPARATOR);
  // An answer that links nothing asks nothing, not even for a router.
  return names === '' ? <>{props.children}</> : <AnswerRecordLinksWhereRouted {...props} names={names} />;
}

function AnswerRecordLinksWhereRouted(props: AnswerRecordLinksProps & { names: string }) {
  // Rules-of-hooks safe: whether a router sits above is a fact about the mount,
  // and cannot change under it.
  return useInRouterContext() ? <RoutedAnswerRecordLinks {...props} /> : <>{props.children}</>;
}

function RoutedAnswerRecordLinks({
  names,
  answer,
  routes: given,
  onFollow,
  children,
}: AnswerRecordLinksProps & { names: string }) {
  const ask = useAnswerRecordRoutes();
  const { pathname } = useLocation();
  // Where this surface opened: that page's app is the one its records open in.
  const [openedAt] = useState(pathname);
  const [routes, setRoutes] = useState<AnswerRecordRoutes>(NO_ROUTES);
  useEffect(() => {
    let left = false;
    void (given ?? ask(names.split(NAMES_SEPARATOR), openedAt)).then((answered) => {
      if (!left) setRoutes(answered);
    });
    return () => {
      left = true;
    };
  }, [given, ask, names, openedAt]);
  return (
    <AnswerRecordLinksContext.Provider value={{ routes, answer, onFollow, pathname }}>
      {children}
    </AnswerRecordLinksContext.Provider>
  );
}

/**
 * `children` as a link to the record `link` names, or as they are when there
 * is none to open. `row` is the element a table cell's `recordId` is read in;
 * a field leaves it out and is read in the whole answer.
 */
export function AnswerRecordLink({
  link,
  row,
  children,
}: {
  link: AnswerRecordLinkSpec | undefined;
  row?: unknown;
  children: ReactNode;
}) {
  const links = useContext(AnswerRecordLinksContext);
  // An empty text has nothing to press.
  const path = link && links && children !== '' ? answerRecordPath(links.routes, link, row ?? links.answer) : null;
  if (!links || path === null) return <>{children}</>;
  const { onFollow } = links;
  return (
    <Link
      to={path}
      className="text-primary underline-offset-4 hover:underline aria-[current=page]:font-semibold"
      aria-current={links.pathname === path ? 'page' : undefined}
      {...(onFollow
        ? { onClick: (event) => { if (navigatesInPlace(event)) onFollow(); } }
        : { target: '_blank', rel: 'noopener' })}
    >
      {children}
      {onFollow ? null : <ExternalLink className="ms-1 inline h-3 w-3" aria-hidden="true" />}
    </Link>
  );
}
