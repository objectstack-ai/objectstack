// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, waitFor, within } from '@testing-library/react';
import { AdapterCtx } from '@object-ui/react';
import type { ResolvedBook } from '@objectstack/spec/system';

import { BookPreview } from './BookPreview';

afterEach(cleanup);

const NO_DOCUMENTS = /^No published document .*is in this group\.$/;
const LOADING = 'Loading documents…';
const UNPUBLISHED = 'Not published yet. The documents are listed after you publish.';

/** Minimal helper — a book with no published version: only `name` + `draft` are read. */
function renderBook(draft: Record<string, unknown>, name = '') {
  return render(<BookPreview type="book" name={name} draft={draft} />);
}

describe('BookPreview', () => {
  it('prompts for a name before anything is authored', () => {
    renderBook({});
    expect(screen.getByText('Name your book')).toBeInTheDocument();
  });

  it('warns when a named book has no groups', () => {
    renderBook({ name: 'crm_manual', label: 'CRM Manual' });
    expect(screen.getByText('CRM Manual')).toBeInTheDocument();
    expect(screen.getByText('No groups yet')).toBeInTheDocument();
  });

  it('renders identity + a derived-membership group with its include glob', () => {
    renderBook({
      name: 'crm_manual',
      label: 'CRM Manual',
      slug: 'manual',
      audience: 'public',
      groups: [{ key: 'guides', label: 'Guides', include: 'crm_guide_*' }],
    });
    expect(screen.getByText('CRM Manual')).toBeInTheDocument();
    expect(screen.getByText('manual')).toBeInTheDocument();
    expect(screen.getByText('Public')).toBeInTheDocument(); // audience chip
    expect(screen.getByText('Guides')).toBeInTheDocument();
    expect(screen.getByText('crm_guide_*')).toBeInTheDocument(); // include glob chip
    expect(screen.getByText(/Members derived from the rule/)).toBeInTheDocument();
  });

  it('renders a tag include rule', () => {
    renderBook({
      name: 'crm_manual',
      groups: [{ key: 'start', label: 'Getting started', include: { tag: 'getting-started' } }],
    });
    expect(screen.getByText('getting-started')).toBeInTheDocument();
  });

  it('renders an explicit pages override incl. separator, rest, badge and external link', () => {
    renderBook({
      name: 'crm_manual',
      groups: [
        {
          key: 'curated',
          label: 'Curated',
          pages: [
            'crm_intro',
            '---',
            { doc: 'crm_advanced', label: 'Advanced', badge: 'beta' },
            { href: 'https://example.com/api', label: 'API ref' },
            '...',
          ],
        },
      ],
    });
    expect(screen.getByText('crm_intro')).toBeInTheDocument();
    expect(screen.getByText('separator')).toBeInTheDocument();
    expect(screen.getByText('Advanced')).toBeInTheDocument();
    expect(screen.getByText('beta')).toBeInTheDocument();
    expect(screen.getByText('API ref')).toBeInTheDocument();
    expect(screen.getByText(/…rest/)).toBeInTheDocument();
  });

  it('says how a document joins a group with no include and no pages, without calling it empty', () => {
    renderBook({
      name: 'crm_manual',
      groups: [{ key: 'orphan', label: 'Orphan' }],
    });
    expect(screen.getByText('group: "orphan"')).toBeInTheDocument();
    expect(screen.queryByText(NO_DOCUMENTS)).toBeNull();
  });

  it('orders groups by their `order` then authored index', () => {
    renderBook({
      name: 'crm_manual',
      groups: [
        { key: 'second', label: 'Second', order: 2, include: 'b_*' },
        { key: 'first', label: 'First', order: 1, include: 'a_*' },
      ],
    });
    const labels = screen.getAllByText(/First|Second/).map((el) => el.textContent);
    expect(labels[0]).toBe('First');
    expect(labels[1]).toBe('Second');
  });

  it('degrades gracefully on a malformed draft instead of throwing', () => {
    expect(() =>
      renderBook({ name: 'crm_manual', groups: 'not-an-array' as unknown }),
    ).not.toThrow();
    expect(screen.getByText('No groups yet')).toBeInTheDocument();
  });
});

/** The card of one group, found by its label. */
function card(label: string): HTMLElement {
  return screen.getByText(label).closest('.rounded.border') as HTMLElement;
}

describe('BookPreview shows the documents the server resolves (objectstack#43596)', () => {
  const PUBLISHED = {
    name: 'ops_manual',
    label: 'Ops Manual',
    groups: [
      { key: 'start', label: 'Getting started' },
      { key: 'guides', label: 'Guides', include: 'ops_*_guide' },
    ],
  };
  const TREE: ResolvedBook = {
    name: 'ops_manual',
    label: 'Ops Manual',
    groups: [
      { key: 'start', label: 'Getting started', entries: [{ doc: 'ops_intro', label: 'Read me first' }] },
      { key: 'guides', label: 'Guides', entries: [] },
    ],
  };

  function renderPublished(
    getBookTree: (name: string, opts?: { packageId?: string }) => Promise<ResolvedBook>,
    draft: Record<string, unknown> = PUBLISHED,
    published: Record<string, unknown> | undefined = PUBLISHED,
  ) {
    const adapter = { getClient: () => ({ meta: { getBookTree } }) };
    return render(
      <AdapterCtx.Provider value={adapter as never}>
        <BookPreview type="book" name="ops_manual" draft={draft} baseline={published} />
      </AdapterCtx.Provider>,
    );
  }

  afterEach(() => window.history.replaceState(null, '', '/'));

  it('lists a document placed by its own `group`, and calls only the group read as empty empty', async () => {
    renderPublished(async () => TREE);
    expect(await within(card('Getting started')).findByText('Read me first')).toBeInTheDocument();
    expect(within(card('Getting started')).queryByText(NO_DOCUMENTS)).toBeNull();
    expect(within(card('Guides')).getByText(NO_DOCUMENTS)).toBeInTheDocument();
  });

  it('names the package the page is bound to, and none for the `all` scope', async () => {
    const read = vi.fn(async () => TREE);
    window.history.replaceState(null, '', '/?package=com.acme.ops');
    renderPublished(read);
    await waitFor(() => expect(read).toHaveBeenCalledWith('ops_manual', { packageId: 'com.acme.ops' }));
    cleanup();
    read.mockClear();
    window.history.replaceState(null, '', '/?package=all');
    renderPublished(read);
    await waitFor(() => expect(read).toHaveBeenCalledWith('ops_manual', undefined));
  });

  it('calls no group empty while the read is pending', () => {
    renderPublished(() => new Promise(() => {}));
    expect(screen.getAllByText(LOADING)).toHaveLength(2);
    expect(screen.queryByText(NO_DOCUMENTS)).toBeNull();
  });

  it('calls no group empty after a failed read, and shows the server\'s reason', async () => {
    renderPublished(async () => {
      throw new Error('Metadata store is offline');
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('Metadata store is offline');
    expect(screen.queryByText(NO_DOCUMENTS)).toBeNull();
    expect(screen.queryByText(LOADING)).toBeNull();
  });

  it('shows the authored rule, not the published documents, for a group whose membership was edited', async () => {
    renderPublished(async () => TREE, {
      ...PUBLISHED,
      groups: [{ key: 'start', label: 'Getting started', pages: ['ops_other'] }, PUBLISHED.groups[1]],
    });
    await within(card('Guides')).findByText(NO_DOCUMENTS);
    expect(within(card('Getting started')).getByText(UNPUBLISHED)).toBeInTheDocument();
    expect(within(card('Getting started')).getByText('ops_other')).toBeInTheDocument();
    expect(within(card('Getting started')).queryByText('Read me first')).toBeNull();
  });

  it('keeps the documents when only a label or the order was edited', async () => {
    renderPublished(async () => TREE, {
      ...PUBLISHED,
      groups: [{ key: 'start', label: 'Start here', order: 3 }, PUBLISHED.groups[1]],
    });
    expect(await within(card('Start here')).findByText('Read me first')).toBeInTheDocument();
  });

  it('does not ask for the tree of a book with no published version', () => {
    // The tree door reads an unknown book name as a package id and answers with that package's implicit book.
    const read = vi.fn(async () => TREE);
    const adapter = { getClient: () => ({ meta: { getBookTree: read } }) };
    render(
      <AdapterCtx.Provider value={adapter as never}>
        <BookPreview type="book" name="ops_manual" draft={PUBLISHED} hasDraft />
      </AdapterCtx.Provider>,
    );
    expect(read).not.toHaveBeenCalled();
    expect(screen.getByText(UNPUBLISHED)).toBeInTheDocument();
    expect(screen.queryByText(NO_DOCUMENTS)).toBeNull();
  });

  it('does not call a group empty when the answer cannot tell', async () => {
    // `start` takes another package's documents than the read's; the tree left `guides` out.
    window.history.replaceState(null, '', '/?package=com.acme.ops');
    const book = {
      ...PUBLISHED,
      groups: [
        { key: 'start', label: 'Getting started', include: 'crm_*', package: 'com.acme.crm' },
        { key: 'guides', label: 'Guides', include: 'ops_*_guide' },
      ],
    };
    renderPublished(
      async () => ({ name: 'ops_manual', groups: [{ key: 'start', label: 'Getting started', entries: [] }] }),
      book,
      book,
    );
    await waitFor(() => expect(screen.queryByText(LOADING)).toBeNull());
    expect(screen.queryByText(NO_DOCUMENTS)).toBeNull();
    expect(within(card('Getting started')).getByText(/takes documents from the package com\.acme\.crm/)).toBeInTheDocument();
    expect(within(card('Guides')).getByText(/Members derived from the rule/)).toBeInTheDocument();
  });

  it('says an empty group is empty of the bound package\'s documents, not of every document', async () => {
    window.history.replaceState(null, '', '/?package=com.acme.ops');
    renderPublished(async () => TREE);
    expect(
      await within(card('Guides')).findByText('No published document of this package is in this group.'),
    ).toBeInTheDocument();
  });

  it('offers no link to the tree endpoint, which is not a page', async () => {
    renderPublished(async () => TREE);
    await screen.findByText('Read me first');
    expect(screen.queryByRole('link')).toBeNull();
  });
});
