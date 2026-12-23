/**
 * objectstack#42428 — `record:details` draws the row a list showed for the
 * record (`RecordContextValue.provisionalData`) while the record's own read is
 * out: the fields the row carries at once, every other field as a loading
 * skeleton (never the empty dash, never folded as empty), no in-place edit,
 * the body marked provisional; the loaded record replaces all of it.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import * as React from 'react';
import { RecordContextProvider } from '@object-ui/react';
import { RecordDetailsRenderer } from '../record-details';

const objectSchema = {
  fields: {
    name: { type: 'text', label: 'Name' },
    industry: { type: 'text', label: 'Industry' },
    stage: { type: 'text', label: 'Stage' },
    next_step: { type: 'text', label: 'Next Step' },
  },
};

const schema = {
  sections: [
    { name: 'summary', label: 'Summary', fields: ['industry', 'stage'] },
    { name: 'plan', label: 'Plan', fields: ['next_step'] },
  ],
};

const listRow = { id: 'O1', name: 'Acme', industry: 'Manufacturing' };

const renderDetails = (props: { data?: Record<string, unknown> | null; provisionalData?: Record<string, unknown> | null }) => (
  <RecordContextProvider
    objectName="crm_opportunity"
    recordId="O1"
    data={props.data ?? undefined}
    provisionalData={props.provisionalData}
    objectSchema={objectSchema}
  >
    <RecordDetailsRenderer schema={schema as any} />
  </RecordContextProvider>
);

/** The empty-value placeholder `DetailSection` draws for a field with no value. */
const emptyPlaceholders = () => screen.queryAllByTitle('No value');
const pending = (container: HTMLElement) => container.querySelectorAll('[data-detail-field-pending]');

beforeEach(() => {
  // `useRecordEditable` asks the explain route through the global fetch when
  // no host supplies one; answer it permissively, as the sibling files do.
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ record: { visible: true } }) })));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('record:details — the list row while the record loads (#42428)', () => {
  it('draws the fields the row carries at once and the others as loading, marked provisional', () => {
    const { container } = render(renderDetails({ provisionalData: listRow }));
    expect(screen.getByText('Manufacturing')).toBeInTheDocument();
    // `stage` and `next_step` are not in the row: loading, not empty, so the
    // all-empty `Plan` section is still drawn with its label.
    expect(pending(container)).toHaveLength(2);
    expect(emptyPlaceholders()).toHaveLength(0);
    expect(screen.getByText('Next Step')).toBeInTheDocument();
    const body = container.querySelector('[data-record-provisional]');
    expect(body).not.toBeNull();
    expect(body!.getAttribute('aria-busy')).toBe('true');
  });

  it('offers no in-place edit on the provisional row', () => {
    const { container } = render(renderDetails({ provisionalData: listRow }));
    expect(container.querySelector('[data-detail-set-field]')).toBeNull();
    expect(screen.queryAllByRole('button', { name: /edit/i })).toHaveLength(0);
  });

  it('the loaded record replaces the row: values, real empties, no provisional mark', () => {
    const { container, rerender } = render(renderDetails({ provisionalData: listRow }));
    rerender(renderDetails({ data: { id: 'O1', name: 'Acme', industry: 'Energy', stage: 'Won' }, provisionalData: null }));
    expect(screen.getByText('Energy')).toBeInTheDocument();
    expect(screen.queryByText('Manufacturing')).toBeNull();
    expect(screen.getByText('Won')).toBeInTheDocument();
    expect(pending(container)).toHaveLength(0);
    expect(container.querySelector('[data-record-provisional]')).toBeNull();
  });

  it('a loaded record wins over a row handed beside it', () => {
    const { container } = render(renderDetails({ data: { id: 'O1', industry: 'Energy' }, provisionalData: listRow }));
    expect(screen.getByText('Energy')).toBeInTheDocument();
    expect(screen.queryByText('Manufacturing')).toBeNull();
    expect(pending(container)).toHaveLength(0);
    expect(container.querySelector('[data-record-provisional]')).toBeNull();
  });

  it('CONTROL: with no row handed over the body waits for the record as before', () => {
    const { container } = render(renderDetails({}));
    expect(screen.queryByText('Manufacturing')).toBeNull();
    expect(pending(container)).toHaveLength(0);
    expect(container.querySelector('[data-record-provisional]')).toBeNull();
  });
});
