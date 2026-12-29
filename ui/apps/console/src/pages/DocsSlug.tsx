/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { useEffect, useState } from 'react';
import { Navigate, useLocation, useParams } from 'react-router-dom';
import { FileQuestion, Loader2 } from 'lucide-react';
import { useObjectTranslation } from '@object-ui/i18n';
import { useAdapter } from '@object-ui/app-shell';
import { DocShell } from './DocShell';
import { DocsLoadFailure } from './DocsLoadFailure';
import BookPage, { DocRefusal, NAME_SLOT, NamedSentence } from './BookPage';
import { useBookData } from './use-book-data';
import { bookNamedBy, bookSlug, homeBook, pkgOf } from './book-nav';
import { conflictCandidates, readsByNameAfter } from './doc-address';
import { useReadAgain } from './useReadAgain';

/**
 * What the server says about one name: it refuses this member, or the read
 * itself failed. Null when neither, and the portal's own answer stands.
 */
type NameAnswer = { kind: 'refused' | 'failed'; message?: string } | null;

/** What the server says about one segment the member's lists do not answer, and which asking (`again`) it answers. */
type SegmentAnswer = { slug: string; again: number; answer: NameAnswer };

/**
 * objectui#10188 — ask the server about ONE name: the doc, then the book. The
 * member's `doc` / `book` lists are pruned per caller (ADR-0046 §6.7), so a name
 * missing from them is either absent or refused, and only the single-item read
 * tells the two apart: 401 / 403 is the audience gate refusing this member, and
 * the server's reason comes back as the answer. A served item, a 404, and a name
 * several packages hold (which the reader lists) leave the portal's own answer
 * standing. Any other rejection is a read that failed, which says nothing about
 * the name (objectstack#45429). `@objectstack/client` rejects a non-2xx read with
 * the status in `httpStatus`.
 *
 * The route's package segment is prefer-local context, not an exact address
 * (objectstack#34247, `doc-address.ts`): a name the segment's package ships
 * none of is asked about again by name, so a cross-reference to another
 * package's doc, and the app-name segment of a package that ships several
 * apps, reach the audience verdict of the doc's holder.
 */
async function answerFor(
  client: { meta: { getItem: (type: string, name: string, options?: { packageId?: string }) => Promise<unknown> } },
  name: string,
  options: { packageId?: string } | undefined,
): Promise<NameAnswer> {
  for (const type of ['doc', 'book'] as const) {
    try {
      try {
        await client.meta.getItem(type, name, options);
      } catch (localErr) {
        const packageId = options?.packageId;
        if (!packageId || !readsByNameAfter(localErr, packageId)) throw localErr;
        await client.meta.getItem(type, name);
      }
      return null; // served
    } catch (err) {
      const status = (err as { httpStatus?: unknown } | null)?.httpStatus;
      const message = (err as Error | null)?.message;
      if (status === 401 || status === 403) return { kind: 'refused', message };
      if (conflictCandidates(err)) return null;
      if (status !== 404) return { kind: 'failed', message };
    }
  }
  return null;
}

/**
 * `/docs/:slug` — resolves a single segment under the portal to either a book
 * landing or a legacy doc permalink (ADR-0046).
 *
 * Books and docs share the `/docs/<segment>` space deliberately: a doc's
 * identity stays single-coordinate (`<name>`, ADR §4) while a book occupies a
 * `slug` portal segment (ADR §6). When the segment is a book slug we render its
 * landing; otherwise we treat it as a flat doc name and redirect to its
 * canonical in-book URL `/docs/<homeBook>/<name>` — every doc has a home book
 * (its package's authored or implicit book, §6.4), so this resolves for any
 * installed doc. An unknown segment degrades to a "not found" notice.
 *
 * A segment that is a book's NAME rather than its slug — what a
 * `{ type: 'doc', book }` navigation entry links to (objectui#11197) — redirects
 * to that book's canonical slug URL. It is looked up only AFTER the two answers
 * that stand today (a book slug, then an installed doc's name), and before the
 * name-prefix fallback, whose redirect for a name no installed doc carries lands
 * on "not found". So nothing that resolves today changes its answer.
 *
 * When the lists themselves failed to load, the page says that and nothing about
 * the segment (objectstack#45077). So it does for a segment nothing answers when
 * only the books, or the read of that one name, failed (objectstack#45429).
 *
 * A segment none of the member's lists answers is asked about ONCE, by name, before
 * that fallback (objectui#10188): a doc or book the member may not read renders the
 * refusal, in place, and a name nothing carries keeps every answer above.
 */
export default function DocsSlug() {
  const { slug, appName } = useParams<{ slug: string; appName?: string }>();
  const { t } = useObjectTranslation();
  const { books, docs, state, error, booksFailure } = useBookData();
  const adapter = useAdapter();
  // A flat permalink may name a section (`…/docs/<name>#section`); the redirect
  // to the canonical in-book URL carries that fragment, and DocPage scrolls to it.
  const { hash } = useLocation();

  // Answered by the member's own lists: a book slug, a readable doc, a book NAME.
  const unanswered =
    state === 'ready' &&
    !!slug &&
    !books.some((b) => bookSlug(b) === slug) &&
    !docs.some((d) => d.name === slug) &&
    !bookNamedBy(slug, books);
  const [answer, setAnswer] = useState<SegmentAnswer | null>(null);
  // A failed read of the name is asked again after the connection notice's Retry (objectstack#44398).
  const asked = answer?.slug === slug ? answer : null;
  const again = useReadAgain('doc', asked?.answer?.kind === 'failed' ? 'failed' : unanswered && !asked ? 'pending' : 'answered');
  useEffect(() => {
    if (!unanswered || !slug || !adapter) return;
    let cancelled = false;
    void answerFor(adapter.getClient(), slug, appName ? { packageId: appName } : undefined).then(
      (said) => {
        if (!cancelled) setAnswer({ slug, again, answer: said });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [unanswered, slug, appName, adapter, again]);

  if (state === 'loading' || (unanswered && !!adapter && (answer?.slug !== slug || answer?.again !== again))) {
    return (
      <div className="flex h-full items-center justify-center p-10 text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin" aria-label={t('help.loadingDocumentation', { defaultValue: 'Loading documentation' })} />
      </div>
    );
  }

  // The lists were never read, so nothing can be said to be missing from them.
  if (state === 'error') {
    return (
      <DocShell>
        <DocsLoadFailure message={error} />
      </DocShell>
    );
  }

  // A book slug → render its landing (BookPage reads the same `:slug` param).
  if (slug && books.some((b) => bookSlug(b) === slug)) {
    return <BookPage />;
  }

  // Otherwise a flat doc permalink → redirect to its canonical in-book URL.
  const base = appName ? `/apps/${appName}/docs` : '/docs';
  // Under a package container that ships this name, its own copy decides the
  // home book: two packages may ship one doc name, and the doc read there names
  // the container's package (objectstack#34070), so the book must be its too.
  const ownCopy = !!appName && docs.some((d) => d.name === slug && pkgOf(d) === appName);
  const hb = slug ? homeBook(slug, books, docs, ownCopy ? appName : undefined) : null;
  if (hb && slug && docs.some((d) => d.name === slug)) {
    return <Navigate to={{ pathname: `${base}/${bookSlug(hb)}/${slug}`, hash }} replace />;
  }

  // A book NAME that is not its slug → the book's canonical URL (objectui#11197).
  const named = slug ? bookNamedBy(slug, books) : null;
  if (named) {
    return <Navigate to={`${base}/${bookSlug(named)}`} replace />;
  }

  // A doc or book the member may not read: the server's refusal, in place. No
  // answer for this segment (none was asked, or the server neither refused nor
  // failed) leaves the portal's own answer below standing.
  const said = answer !== null && answer.slug === slug ? answer.answer : null;
  if (said?.kind === 'refused') {
    return <DocRefusal message={said.message} />;
  }

  // The segment may name a book of the list that was not read, or an item the
  // server could not look up: neither can be said to be missing.
  const failure = said ?? booksFailure;
  if (failure) {
    return (
      <DocShell>
        <DocsLoadFailure message={failure.message} />
      </DocShell>
    );
  }

  // The name-prefix fallback for a name no installed doc carries (unchanged).
  if (hb && slug) {
    return <Navigate to={{ pathname: `${base}/${bookSlug(hb)}/${slug}`, hash }} replace />;
  }

  return (
    <DocShell>
      <div className="mx-auto flex max-w-3xl flex-col items-center gap-3 p-10 text-center">
        <FileQuestion className="h-10 w-10 text-muted-foreground" />
        <h1 className="text-lg font-semibold">
          {t('help.docNotFoundTitle', { defaultValue: 'Documentation not found' })}
        </h1>
        <NamedSentence
          sentence={t('help.bookOrDocNotFoundDescription', {
            defaultValue: 'No book or document named {{name}} is installed.',
            name: NAME_SLOT,
          })}
          name={slug}
        />
      </div>
    </DocShell>
  );
}
