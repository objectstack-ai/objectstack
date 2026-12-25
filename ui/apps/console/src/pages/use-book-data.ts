/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { useAdapter } from '@object-ui/app-shell';
import { useDataInvalidation } from '@object-ui/react';
import { buildPortalBooks, type Book, type ResolverDoc } from './book-nav';

/**
 * Fetch the `book` + `doc` metadata that drives the portal navigation
 * (ADR-0046 §6). Both are loaded through the ordinary metadata API the doc
 * pages already use (`meta.getItems`), so this works the moment the backend
 * serves these types — no new endpoint required.
 *
 * Degrades softly: a backend that doesn't serve `book` (404), or fails to
 * answer for it, yields no authored books, so the docs stay readable in their
 * packages' implicit books rather than failing the whole page. A failed read is
 * reported in `booksFailure` (objectstack#45429): a page may then not say that
 * a book is missing.
 */
export interface BookData {
  /** Authored books exactly as published. */
  authoredBooks: Book[];
  /**
   * The portal's full book set: authored books plus a synthetic implicit book
   * for any package that has docs but no authored book (ADR-0046 §6.4). This
   * is what the portal navigates — there is no "flat vs book" fork.
   */
  books: Book[];
  docs: ResolverDoc[];
  state: 'loading' | 'ready' | 'error';
  /** The failed read's own message; absent when it carried none. */
  error?: string;
  /**
   * Set when the docs were read (`state: 'ready'`) but the authored books were
   * not: `authoredBooks` is then empty because it is unknown.
   */
  booksFailure?: BooksFailure;
}

/** Why the list of books could not be read: the failed read's own message, when it carried one. */
export interface BooksFailure {
  message?: string;
}

function unwrapList(result: unknown): any[] {
  if (Array.isArray(result)) return result;
  const r = result as any;
  if (Array.isArray(r?.items)) return r.items;
  if (Array.isArray(r?.value)) return r.value;
  return [];
}

function toBook(it: any): Book | null {
  if (!it || typeof it.name !== 'string' || !it.name) return null;
  return {
    name: it.name,
    label: it.label,
    description: it.description,
    slug: it.slug,
    icon: it.icon,
    order: typeof it.order === 'number' ? it.order : undefined,
    audience: it.audience,
    groups: Array.isArray(it.groups) ? it.groups : [],
    packageId: it._packageId ?? it.packageId,
  };
}

function toDoc(it: any): ResolverDoc | null {
  if (!it || typeof it.name !== 'string' || !it.name) return null;
  return {
    name: it.name,
    label: it.label,
    description: it.description,
    order: typeof it.order === 'number' ? it.order : undefined,
    group: typeof it.group === 'string' ? it.group : undefined,
    tags: Array.isArray(it.tags) ? it.tags : undefined,
    packageId: it._packageId ?? it.packageId,
  };
}

interface RawState {
  authoredBooks: Book[];
  docs: ResolverDoc[];
  state: 'loading' | 'ready' | 'error';
  error?: string;
  booksFailure?: BooksFailure;
}

/** Read the authored books; a failed read is reported, never thrown. */
async function readBooks(client: any): Promise<{ authoredBooks: Book[]; booksFailure?: BooksFailure }> {
  try {
    const raw = await client.meta.getItems('book');
    return { authoredBooks: unwrapList(raw).map(toBook).filter((b): b is Book => b !== null) };
  } catch (err: any) {
    // 404: this backend serves no `book` type, so there are none.
    return { authoredBooks: [], booksFailure: err?.httpStatus === 404 ? undefined : { message: err?.message } };
  }
}

/**
 * Fetch the book + doc metadata once. Used by {@link BookDataProvider} at the
 * `/docs` layout route so the whole docs section shares a single fetch, rather
 * than each page (index, book landing, reader) re-fetching independently.
 *
 * A read that failed is asked again when the connection notice's Retry reaches
 * the server: Retry then says that all data changed, which every
 * `useDataInvalidation` hears whatever it names. Only a failed read listens, so
 * what was read stays as it is (objectstack#44398).
 */
function useBookDataFetch(): BookData {
  const adapter = useAdapter();
  const [data, setData] = useState<RawState>({ authoredBooks: [], docs: [], state: 'loading' });
  const again = useDataInvalidation(data.state === 'error' ? 'doc' : undefined);
  const booksAgain = useDataInvalidation(data.booksFailure ? 'book' : undefined);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (!adapter) return;
      const client: any = adapter.getClient();
      if (!client?.meta?.getItems) {
        setData({ authoredBooks: [], docs: [], state: 'error', error: 'meta.getItems is not available' });
        return;
      }
      setData((d) => ({ ...d, state: 'loading' }));
      try {
        // Docs are required; books are optional (the type may not be served
        // yet) — so tolerate a book fetch failure without failing the page.
        const docsRaw = await client.meta.getItems('doc');
        const read = await readBooks(client);
        if (cancelled) return;
        const docs = unwrapList(docsRaw).map(toDoc).filter((d): d is ResolverDoc => d !== null);
        setData({ ...read, docs, state: 'ready' });
      } catch (err: any) {
        if (cancelled) return;
        setData({ authoredBooks: [], docs: [], state: 'error', error: err?.message });
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [adapter, again]);

  // The docs were read and only the books were not: read those alone, in place.
  useEffect(() => {
    if (!adapter || booksAgain === 0) return;
    let cancelled = false;
    void readBooks(adapter.getClient()).then((read) => {
      if (!cancelled) setData((d) => (d.state === 'ready' ? { ...d, booksFailure: undefined, ...read } : d));
    });
    return () => {
      cancelled = true;
    };
  }, [adapter, booksAgain]);

  // Synthesize the portal's implicit per-package books on top of the authored
  // ones, so every package with docs is browsable as a book (ADR-0046 §6.4).
  const books = useMemo(
    () => buildPortalBooks(data.authoredBooks, data.docs),
    [data.authoredBooks, data.docs],
  );

  return { ...data, books };
}

const LOADING: BookData = { authoredBooks: [], books: [], docs: [], state: 'loading' };

/**
 * Shared book/doc data, provided once at the `/docs` layout route (see
 * DocsLayout) and consumed by {@link useBookData}. Exported so the layout's
 * provider — which lives in a `.tsx` file — can supply it.
 */
export const BookDataContext = createContext<BookData | null>(null);

/** The one-time fetcher the layout drives. Internal to the docs section. */
export { useBookDataFetch };

/** Read the shared book/doc data. Returns a loading state outside the provider. */
export function useBookData(): BookData {
  return useContext(BookDataContext) ?? LOADING;
}
