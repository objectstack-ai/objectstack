/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#42944 — the edit state of a section with many fields.
 *
 *   - Pressing Edit keeps every field the read state drew in its cell: they are
 *     drawn first, in their order and in the read state's column count, and
 *     the empty fields it did not draw follow in authored order. The split is
 *     held for the whole edit, so no value typed or cleared moves a field.
 *   - Each row draws its label above the input, spaced as the record form
 *     spaces its rows. The read state's look is unchanged.
 *   - An empty file field is one button in one cell, not a dropzone.
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { InlineEditProvider, RecordContextProvider, useInlineEdit } from '@object-ui/react';
import type { DetailViewSection } from '@object-ui/types';
import { DetailSection } from '../DetailSection';
import { InlineEditSaveBar } from '../InlineEditSaveBar';
import { DefaultRecordPageContext, DetailsColumnCapContext } from '../defaultRecordPage';
import { createEmptyFieldTally, RecordFieldListContext } from '../recordFieldList';

const objectSchema = {
  name: 'invoice',
  fields: {
    number: { type: 'text', label: 'Number' },
    po: { type: 'text', label: 'PO' },
    account: { type: 'text', label: 'Account' },
    files: { type: 'file', label: 'Files', multiple: true },
    code: { type: 'auto_number', label: 'Code' },
    terms: { type: 'text', label: 'Terms' },
    center: { type: 'text', label: 'Center', required: true },
    region: { type: 'text', label: 'Region' },
    contract: { type: 'text', label: 'Contract' },
    remarks: { type: 'textarea', label: 'Remarks' },
    rep: { type: 'text', label: 'Rep' },
  },
};
const AUTHORED = Object.keys(objectSchema.fields);
/** The fields the read state draws, and the ones it leaves out as empty. */
const FILLED = ['number', 'account', 'code', 'terms', 'region', 'contract', 'rep'];
const EMPTY = ['po', 'files', 'center', 'remarks'];
const section = {
  title: 'Invoice',
  fields: Object.entries(objectSchema.fields).map(([name, f]) => ({ name, label: f.label, type: f.type })),
} as unknown as DetailViewSection;
const data: Record<string, unknown> = Object.fromEntries([
  ...FILLED.map((name) => [name, `${name} value`]),
  ...EMPTY.map((name) => [name, null]),
]);

interface FaceProps {
  children: React.ReactNode;
  cap?: 1 | 3;
  showEmpty?: boolean;
}
/** The default record page's frameless face, with the page's one field list. */
function Page({ children, cap = 3, showEmpty = false }: FaceProps) {
  const [list] = React.useState(() => ({ toggleShowEmpty: vi.fn(), emptyFields: createEmptyFieldTally() }));
  return (
    <DefaultRecordPageContext.Provider value>
      <DetailsColumnCapContext.Provider value={cap}>
        <RecordFieldListContext.Provider value={{ ...list, showEmpty }}>{children}</RecordFieldListContext.Provider>
      </DetailsColumnCapContext.Provider>
    </DefaultRecordPageContext.Provider>
  );
}

const drawn = (root: ParentNode = document) =>
  Array.from(root.querySelectorAll('[data-detail-field]')).map((row) => row.getAttribute('data-detail-field'));
const row = (name: string) => document.querySelector(`[data-detail-field="${name}"]`) as HTMLElement;
const classes = (el: Element | null) => (el?.className ?? '').split(/\s+/);
const grid = () => row('number').parentElement as HTMLElement;

let innerWidth: number;
const setWidth = (value: number) => Object.defineProperty(window, 'innerWidth', { configurable: true, value });
beforeEach(() => {
  innerWidth = window.innerWidth;
  setWidth(1280);
});
afterEach(() => {
  cleanup();
  setWidth(innerWidth);
});

describe('pressing Edit moves no field the read state drew (objectstack#42944)', () => {
  const faces: Array<[string, (isEditing: boolean, row?: Record<string, unknown>) => React.ReactElement]> = [
    ['the default record page, three columns', (isEditing, record = data) => (
      <Page><DetailSection section={section} data={record} objectSchema={objectSchema} isEditing={isEditing} /></Page>
    )],
    ['the default record page, one column', (isEditing, record = data) => (
      <Page cap={1}><DetailSection section={section} data={record} objectSchema={objectSchema} isEditing={isEditing} /></Page>
    )],
    ['the card face', (isEditing, record = data) => (
      <DetailSection section={section} data={record} objectSchema={objectSchema} isEditing={isEditing} />
    )],
  ];

  it.each(faces)('%s: the read rows come first, the empty ones after them, in the same columns', (_face, face) => {
    const { rerender } = render(face(false));
    expect(drawn()).toEqual(FILLED);
    const readColumns = classes(grid()).filter((c) => c.includes('grid-cols-'));
    const readSpans = FILLED.map((name) => classes(row(name)).filter((c) => c.includes('col-span-')));

    rerender(face(true));
    expect(drawn()).toEqual([...FILLED, ...EMPTY]);
    expect(classes(grid()).filter((c) => c.includes('grid-cols-'))).toEqual(readColumns);
    expect(FILLED.map((name) => classes(row(name)).filter((c) => c.includes('col-span-')))).toEqual(readSpans);

    // Back in the read state the page is what it was.
    rerender(face(false));
    expect(drawn()).toEqual(FILLED);
  });

  it.each(faces)('%s: a value cleared or typed during the edit moves nothing', (_face, face) => {
    const { rerender } = render(face(false));
    rerender(face(true));
    rerender(face(true, { ...data, account: null, center: 'typed' }));
    expect(drawn()).toEqual([...FILLED, ...EMPTY]);
    rerender(face(true, { ...data, account: '', center: 'typed', po: 'typed too' }));
    expect(drawn()).toEqual([...FILLED, ...EMPTY]);
  });

  it('a new edit reads the saved row again', () => {
    const [, face] = faces[0];
    const { rerender } = render(face(true));
    const saved = { ...data, account: null, center: 'saved' };
    rerender(face(false, saved));
    rerender(face(true, saved));
    expect(drawn()).toEqual([
      ...AUTHORED.filter((name) => (FILLED.includes(name) && name !== 'account') || name === 'center'),
      'po', 'account', 'files', 'remarks',
    ]);
  });

  it('with the empty fields shown, the read state is in authored order and so is the edit state', () => {
    const face = (isEditing: boolean) => (
      <Page showEmpty><DetailSection section={section} data={data} objectSchema={objectSchema} isEditing={isEditing} /></Page>
    );
    const { rerender } = render(face(false));
    expect(drawn()).toEqual(AUTHORED);
    rerender(face(true));
    expect(drawn()).toEqual(AUTHORED);
  });

  it('a section the read state left out whole draws its fields in authored order', () => {
    render(
      <Page><DetailSection section={section} data={{}} objectSchema={objectSchema} isEditing /></Page>,
    );
    expect(drawn()).toEqual(AUTHORED);
  });

  it('one read row does not hold the fields after it to one column', () => {
    render(
      <Page><DetailSection section={section} data={{ number: 'N-1' }} objectSchema={objectSchema} isEditing /></Page>,
    );
    expect(drawn()[0]).toBe('number');
    expect(grid().className).toContain('grid-cols-3');
  });

  it('a section mounted again during the edit reads the saved row, not the draft', () => {
    // As a tab switch does: the draft fills an empty field and clears a filled one.
    render(
      <RecordContextProvider objectName="invoice" recordId="i1" data={data} objectSchema={objectSchema}>
        <Page>
          <DetailSection
            section={section}
            data={{ ...data, po: 'typed', account: null }}
            objectName="invoice"
            objectSchema={objectSchema}
            isEditing
          />
        </Page>
      </RecordContextProvider>,
    );
    expect(drawn()).toEqual([...FILLED, ...EMPTY]);
  });

  it('a required empty field that refuses the save is named by the bar and marked where it is drawn', async () => {
    const refusal = Object.assign(new Error('refused'), {
      code: 'VALIDATION_FAILED',
      status: 400,
      details: { fields: [{ field: 'center', code: 'required', message: 'Center is required' }] },
      fields: [{ field: 'center', code: 'required', message: 'Center is required' }],
    });
    const update = vi.fn().mockRejectedValue(refusal);
    function Body() {
      const inline = useInlineEdit()!;
      return (
        <>
          <button onClick={() => inline.enter('number')}>start</button>
          <button onClick={() => inline.setField('number', 'N-2')}>type</button>
          <DetailSection
            section={section}
            data={{ ...data, ...inline.draft }}
            objectSchema={objectSchema}
            isEditing={inline.editing}
            onFieldChange={inline.setField}
          />
          <InlineEditSaveBar
            dataSource={{ update }}
            objectName="invoice"
            recordId="i1"
            data={data}
            refresh={vi.fn()}
            fieldLabelFor={(name) => objectSchema.fields[name as keyof typeof objectSchema.fields]?.label}
          />
        </>
      );
    }
    render(<InlineEditProvider canEdit><Page><Body /></Page></InlineEditProvider>);
    expect(row('center')).toBeNull();
    fireEvent.click(screen.getByText('start'));
    fireEvent.click(screen.getByText('type'));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(document.querySelector('[data-inline-field-error="center"]')?.textContent).toContain('Center'));
    const center = row('center');
    expect(center.querySelector('[data-inline-field-hint="center"]')?.textContent).toBe('Center is required');
    const input = center.querySelector('input') as HTMLInputElement;
    expect(input.getAttribute('aria-invalid')).toBe('true');
    // Reachable: a live input, after the read rows, and typing in it stays put.
    input.focus();
    expect(document.activeElement).toBe(input);
    fireEvent.change(input, { target: { value: 'CC-9' } });
    expect(drawn()).toEqual([...FILLED, ...EMPTY]);
    expect(row('center').querySelector('input')).toBe(input);
  });
});

describe('the edit state draws its rows as the record form does (objectstack#42944)', () => {
  it.each([1, 3] as const)('label above the value, a gap between rows, no hairline (cap %i)', (cap) => {
    const face = (isEditing: boolean) => (
      <Page cap={cap}><DetailSection section={section} data={data} objectSchema={objectSchema} isEditing={isEditing} /></Page>
    );
    const { rerender } = render(face(false));
    // The read state: the label left of the value, rows packed.
    expect(classes(row('number'))).not.toContain('flex-col');
    expect(classes(row('number').querySelector('[data-detail-field-label]'))).toContain('w-28');
    expect(classes(grid())).toContain('gap-y-0');

    rerender(face(true));
    expect(classes(grid())).toContain('gap-y-4');
    // `code` is read-only: it follows the same shape as the inputs beside it.
    for (const name of ['number', 'code', 'center']) {
      expect(classes(row(name))).toContain('flex-col');
      expect(classes(row(name))).not.toContain('border-b');
      expect(classes(row(name).querySelector('[data-detail-field-label]'))).not.toContain('w-28');
    }
  });

  it('on a phone the card face spaces the editors too', () => {
    setWidth(375);
    const { container } = render(<DetailSection section={section} data={data} objectSchema={objectSchema} isEditing />);
    expect(container.querySelector('.divide-y')).toBeNull();
    expect(classes(grid())).toContain('gap-3');
  });

  it('the plain text input is a 44 px target below `sm`', () => {
    render(<Page><DetailSection section={section} data={data} objectSchema={objectSchema} isEditing /></Page>);
    expect(classes(row('number').querySelector('input'))).toContain('min-h-[44px]');
  });
});

describe('a file field in the edit state (objectstack#42944)', () => {
  it('empty, it is one button in one cell', () => {
    render(<Page><DetailSection section={section} data={data} objectSchema={objectSchema} isEditing /></Page>);
    const files = row('files');
    expect(files.className).not.toContain('col-span');
    expect(files.querySelectorAll('button')).toHaveLength(1);
    expect(files.querySelector('[data-testid="file-field-compact-button"]')?.textContent).toBe('Upload');
    expect(files.querySelector('[role="button"]')).toBeNull();
    // The long text beside it keeps the whole row.
    expect(row('remarks').className).toContain('col-span-3');
  });

  it('filled, it keeps the width the read state gave its names', () => {
    const filled = { ...data, files: [{ id: 'f1', name: 'a.pdf' }] };
    const face = (isEditing: boolean) => (
      <Page><DetailSection section={section} data={filled} objectSchema={objectSchema} isEditing={isEditing} /></Page>
    );
    const spans = () => classes(row('files')).filter((c) => c.includes('col-span-'));
    const { rerender } = render(face(false));
    const readSpans = spans();
    expect(readSpans).not.toEqual([]);
    rerender(face(true));
    expect(spans()).toEqual(readSpans);
  });
});
