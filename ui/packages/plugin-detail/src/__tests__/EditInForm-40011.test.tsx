/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40011 item 5 — a credential or a container the reader may change,
 * which the record page cannot edit in place, offers "Edit in form": the host's
 * record form, opened at that field (`RecordFormOpenerContext`). No editor opens
 * on the page, and the edit state still draws no input for these types (the
 * `inlineCredentialGate` pins). Types the form does not edit either (`vector`)
 * and computed types offer nothing.
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import type { DetailViewSection } from '@object-ui/types';
import { InlineEditProvider, RecordContextProvider } from '@object-ui/react';
import { DetailSection } from '../DetailSection';
import { DefaultRecordPageContext, DetailsColumnCapContext } from '../defaultRecordPage';
import { createEmptyFieldTally, RecordFieldListContext } from '../recordFieldList';
import { RecordFormOpenerContext, type RecordFormOpener } from '../recordFormOpener';
import { isEditInFormDetailFieldType } from '../fieldEnrichment';

afterEach(cleanup);

const OBJECT = 'zoo';
const FIELDS: Record<string, Record<string, unknown>> = {
  name: { type: 'text', label: 'Name' },
  f_password: { type: 'password', label: 'Password' },
  f_secret: { type: 'secret', label: 'Secret' },
  f_object: { type: 'object', label: 'Object' },
  f_composite: { type: 'composite', label: 'Composite' },
  f_repeater: { type: 'repeater', label: 'Repeater' },
  f_vector: { type: 'vector', label: 'Vector' },
  f_formula: { type: 'formula', label: 'Formula', expression: '1' },
  f_auto: { type: 'auto_number', label: 'Auto' },
  f_locked: { type: 'password', label: 'Locked', readonly: true },
};
const objectSchema = { name: OBJECT, fields: FIELDS };
const record = {
  id: 'r1',
  name: 'Specimen',
  f_password: '••••••',
  f_secret: '••••••',
  f_object: { a: 1 },
  f_composite: { b: 2 },
  f_repeater: [{ c: 3 }],
  f_vector: [0.1, 0.2],
  f_formula: 1,
  f_auto: 'A-1',
  f_locked: '••••••',
};
const section = {
  title: 'All',
  fields: Object.keys(FIELDS).map((name) => ({ name })),
} as unknown as DetailViewSection;

function mount(opts: { opener?: RecordFormOpener | null; frameless?: boolean; isEditing?: boolean; viewTypes?: Record<string, string> } = {}) {
  const open = vi.fn();
  const opener = opts.opener === undefined ? { objectName: OBJECT, recordId: 'r1', open } : opts.opener;
  const sec = opts.viewTypes
    ? ({ ...section, fields: Object.keys(FIELDS).map((name) => ({ name, ...(opts.viewTypes![name] ? { type: opts.viewTypes![name] } : {}) })) } as unknown as DetailViewSection)
    : section;
  const body = (
    <DetailSection
      section={sec}
      data={record}
      objectSchema={objectSchema}
      objectName={OBJECT}
      isEditing={opts.isEditing ?? false}
      onEnterInlineEdit={vi.fn()}
    />
  );
  render(
    <RecordContextProvider objectName={OBJECT} recordId="r1" data={record} objectSchema={objectSchema as any} dataSource={{ update: vi.fn() } as any}>
      <InlineEditProvider canEdit>
        <RecordFormOpenerContext.Provider value={opener}>
          {opts.frameless === false ? (
            body
          ) : (
            <DefaultRecordPageContext.Provider value>
              <DetailsColumnCapContext.Provider value={1}>
                <RecordFieldListContext.Provider value={{ showEmpty: true, toggleShowEmpty: vi.fn(), emptyFields: createEmptyFieldTally() }}>
                  {body}
                </RecordFieldListContext.Provider>
              </DetailsColumnCapContext.Provider>
            </DefaultRecordPageContext.Provider>
          )}
        </RecordFormOpenerContext.Provider>
      </InlineEditProvider>
    </RecordContextProvider>,
  );
  return { open };
}

const rowOf = (name: string) => document.querySelector(`[data-detail-field="${name}"]`) as HTMLElement;
const editInFormOf = (name: string) => rowOf(name)?.querySelector('[data-detail-edit-in-form]') as HTMLElement | null;

const OFFERED = ['f_password', 'f_secret', 'f_object', 'f_composite', 'f_repeater'];
const NOT_OFFERED = ['name', 'f_vector', 'f_formula', 'f_auto', 'f_locked'];

describe('"Edit in form" on the record page (objectstack#40011 item 5)', () => {
  it.each(OFFERED)('%s offers it, named "Edit in form", and its click opens the form at that field', (name) => {
    const { open } = mount();
    const button = editInFormOf(name);
    expect(button).not.toBeNull();
    expect(button!.getAttribute('aria-label')).toBe('Edit in form');
    fireEvent.click(button!);
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith(name);
    // No editor opens on the page.
    expect(document.querySelector('[data-field-in-place-editor]')).toBeNull();
  });

  it.each(NOT_OFFERED)('%s offers none', (name) => {
    mount();
    expect(rowOf(name)).not.toBeNull();
    expect(editInFormOf(name)).toBeNull();
  });

  it('a click on the value of a credential row opens nothing', () => {
    const { open } = mount();
    fireEvent.click(rowOf('f_password').querySelector('[data-detail-field-label]')!.nextElementSibling as HTMLElement);
    expect(open).not.toHaveBeenCalled();
    expect(document.querySelector('[data-field-in-place-editor]')).toBeNull();
  });

  it('is offered on the classic face too', () => {
    mount({ frameless: false });
    for (const name of OFFERED) expect(editInFormOf(name)).not.toBeNull();
  });

  it('is not offered without a host form, nor for another record than the host form opens for', () => {
    mount({ opener: null });
    for (const name of OFFERED) expect(editInFormOf(name)).toBeNull();
    cleanup();
    mount({ opener: { objectName: OBJECT, recordId: 'other', open: vi.fn() } });
    for (const name of OFFERED) expect(editInFormOf(name)).toBeNull();
    cleanup();
    mount({ opener: { objectName: 'other_object', recordId: 'r1', open: vi.fn() } });
    for (const name of OFFERED) expect(editInFormOf(name)).toBeNull();
  });

  it('is not offered in the edit state, which still draws no input for these rows', () => {
    mount({ isEditing: true });
    for (const name of OFFERED) {
      expect(editInFormOf(name)).toBeNull();
      expect(rowOf(name).querySelector('input, textarea')).toBeNull();
    }
  });

  it('keeps the way to the form when a view authors a display type over a secret column', () => {
    mount({ viewTypes: { f_secret: 'text' } });
    expect(editInFormOf('f_secret')).not.toBeNull();
  });
});

describe('isEditInFormDetailFieldType', () => {
  it.each([
    ['password', true],
    ['secret', true],
    ['object', true],
    ['grid', true],
    ['composite', true],
    ['record', true],
    ['repeater', true],
    ['json', false],
    ['vector', false],
    ['formula', false],
    ['auto_number', false],
    ['markdown', false],
    ['image', false],
    ['text', false],
  ])('%s → %s', (type, expected) => {
    expect(isEditInFormDetailFieldType(type, undefined)).toBe(expected);
  });

  it('reads the union: a view type over an object secret keeps it, and never adds one', () => {
    expect(isEditInFormDetailFieldType('text', 'secret')).toBe(true);
    expect(isEditInFormDetailFieldType('password', 'text')).toBe(true);
    expect(isEditInFormDetailFieldType('text', 'text')).toBe(false);
  });
});
