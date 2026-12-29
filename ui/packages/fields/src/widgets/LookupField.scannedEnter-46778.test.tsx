/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * An Enter pressed before the search has answered is kept for that answer
 * (objectstack#46778).
 *
 * A scanner sends its Enter a few milliseconds after the last letter. It used
 * to be dropped, so the list stayed open and the field empty. The answer to
 * that very text now takes the record, when one record fits or one has the text
 * as its whole name or code. What matters as much is every case that must take
 * nothing: a wrong record is never chosen.
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor, act, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import { LookupField } from './LookupField';
import { pushRecentLookupId } from './recentLookups';

type Row = Record<string, unknown>;
interface Answer { data: Row[]; total?: number }

const shelf = (code: string, name = `Shelf ${code}`, more: Row = {}): Row => ({ id: `id-${code}`, name, code, ...more });

const CODE_UNIQUE = {
  name: 'erp_shelf',
  nameField: 'name',
  fields: { name: { type: 'text' }, code: { type: 'text', unique: true }, zone: { type: 'text' } },
};

/** A backend that holds each search until the test answers it, by its text. */
function makeBackend(schema: unknown = CODE_UNIQUE, readSchema: () => Promise<unknown> = async () => schema) {
  const held = new Map<string, { resolve: (a: Answer) => void; reject: (e: Error) => void }>();
  const find = vi.fn((_object: string, params?: { $search?: string }) => {
    const term = params?.$search;
    if (!term) return Promise.resolve({ data: [shelf('Z9')], total: 1 });
    return new Promise<Answer>((resolve, reject) => held.set(term, { resolve, reject }));
  });
  const asked = (term: string) => waitFor(() => expect(held.has(term)).toBe(true), { timeout: 2000 });
  return {
    ds: { find, findOne: vi.fn(async () => null), getObjectSchema: vi.fn(readSchema) },
    asked,
    answer: async (term: string, data: Row[], total = data.length) => {
      await asked(term);
      await act(async () => held.get(term)!.resolve({ data, total }));
    },
    fail: async (term: string) => {
      await asked(term);
      await act(async () => held.get(term)!.reject(new Error('search failed')));
    },
  };
}

const onChange = vi.fn();

let setProps: (props: Record<string, unknown>) => void;

async function open(ds: unknown, props: Record<string, unknown> = {}, field: Row = {}) {
  function Host() {
    const [later, setLater] = React.useState<Record<string, unknown>>({});
    setProps = setLater;
    const [value, setValue] = React.useState<unknown>(props.value ?? null);
    return (
      <>
        <LookupField
          {...props}
          {...later}
          value={value}
          onChange={(v: unknown) => { onChange(v); setValue(v); }}
          dataSource={ds as never}
          field={{ name: 'shelf', reference: 'erp_shelf', label: 'Shelf', ...field } as never}
        />
        <button type="button">elsewhere</button>
      </>
    );
  }
  render(<Host />);
  if (!props.inCell) await act(async () => { fireEvent.click(screen.getByTestId('lookup-trigger-shelf')); });
  await waitFor(() => expect(options()).toEqual(['Shelf Z9']));
}

const searchBox = () => document.querySelector<HTMLInputElement>('input[aria-autocomplete="list"]')!;
const options = () => screen.queryAllByRole('option').map((o) => o.getAttribute('title'));
const type = (text: string) => fireEvent.change(searchBox(), { target: { value: text } });
const press = (key: string, init: Record<string, unknown> = {}) => fireEvent.keyDown(searchBox(), { key, ...init });
const scan = (text: string) => { type(text); press('Enter'); };

/** The answer is drawn, the list is open, and nothing was chosen. */
async function staysOpen(titles: string[]) {
  await waitFor(() => expect(options()).toEqual(titles));
  expect(onChange).not.toHaveBeenCalled();
}

afterEach(() => {
  cleanup();
  onChange.mockClear();
  try { localStorage.clear(); } catch { /* no storage in this environment */ }
});

describe('LookupField: an Enter pressed before the answer (objectstack#46778)', () => {
  describe('chooses', () => {
    it('the one record that fits', async () => {
      const b = makeBackend();
      await open(b.ds);
      scan('B1');
      expect(onChange).not.toHaveBeenCalled();
      await b.answer('B1', [shelf('B1')]);
      await waitFor(() => expect(onChange.mock.calls).toEqual([['id-B1']]));
      await waitFor(() => expect(options()).toEqual([]));
      // As after a choice by hand, the field's trigger has the focus.
      await waitFor(() => expect(screen.getByTestId('lookup-trigger-shelf')).toHaveFocus());
    });

    it.each([
      ['code', 'b1', [shelf('B10'), shelf('B1'), shelf('B11')]],
      ['name', 'shelf b1', [shelf('B10'), shelf('B1'), shelf('B11')]],
    ])('the one record with the text as its whole %s, in any case', async (_what, text, rows) => {
      const b = makeBackend();
      await open(b.ds);
      scan(text);
      await b.answer(text, rows);
      await waitFor(() => expect(onChange.mock.calls).toEqual([['id-B1']]));
    });

    it('an autonumber read as the code', async () => {
      const b = makeBackend({ ...CODE_UNIQUE, fields: { name: { type: 'text' }, code: { type: 'autonumber' } } });
      await open(b.ds);
      scan('B1');
      await b.answer('B1', [shelf('B10'), shelf('B1')]);
      await waitFor(() => expect(onChange.mock.calls).toEqual([['id-B1']]));
    });

    it('a unique code spelled exactly, though the answer holds only its first page', async () => {
      const b = makeBackend();
      await open(b.ds);
      scan('B1');
      await b.answer('B1', [shelf('B10'), shelf('B1')], 120);
      await waitFor(() => expect(onChange.mock.calls).toEqual([['id-B1']]));
    });

    it('in a list cell, which does not commit its old value on that key', async () => {
      const b = makeBackend();
      const onCommit = vi.fn();
      const cellKey = vi.fn();
      function Cell() {
        return (
          <div onKeyDown={cellKey}>
            <LookupField inCell onCommit={onCommit} value={null} onChange={onChange} dataSource={b.ds as never}
              field={{ name: 'shelf', reference: 'erp_shelf', label: 'Shelf' } as never} />
          </div>
        );
      }
      render(<Cell />);
      await waitFor(() => expect(options()).toEqual(['Shelf Z9']));
      scan('B1');
      expect(cellKey).not.toHaveBeenCalled();
      await b.answer('B1', [shelf('B1')]);
      await waitFor(() => expect(onCommit).toHaveBeenCalledTimes(1));
      expect(onChange.mock.calls).toEqual([['id-B1']]);
    });
  });

  it('waits for the definition that names the codes, then judges by it', async () => {
    let define!: (schema: unknown) => void;
    const b = makeBackend(undefined, () => new Promise((resolve) => { define = resolve; }));
    await open(b.ds);
    scan('B1');
    await b.answer('B1', [shelf('C7', 'B1'), shelf('B1')]);
    await staysOpen(['B1', 'Shelf B1']);
    await act(async () => define(CODE_UNIQUE));
    // One by its name and another by its code: the user has to look.
    await staysOpen(['B1', 'Shelf B1']);
    cleanup();

    const again = makeBackend(undefined, () => new Promise((resolve) => { define = resolve; }));
    await open(again.ds);
    scan('B1');
    await again.answer('B1', [shelf('B10'), shelf('B1')]);
    await staysOpen(['Shelf B10', 'Shelf B1']);
    await act(async () => define(CODE_UNIQUE));
    await waitFor(() => expect(onChange.mock.calls).toEqual([['id-B1']]));
  });

  it('a second Enter pressed out of habit does not take the record out of a multi-select field', async () => {
    const b = makeBackend();
    await open(b.ds, { value: ['x'] }, { multiple: true });
    scan('B1');
    await b.answer('B1', [shelf('B1')]);
    await waitFor(() => expect(onChange.mock.calls).toEqual([[['x', 'id-B1']]]));
    press('Enter');
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  describe('leaves the list open', () => {
    it.each([
      ['no record fits', 'B1', [], undefined],
      ['several fit and none is the whole text', 'B', [shelf('B1'), shelf('B2')], undefined],
      ['two have the text as their whole name', 'Rack', [shelf('B1', 'Rack'), shelf('B2', 'rack')], undefined],
      ['one has it as its name and another as its code', 'B1', [shelf('B1'), shelf('C7', 'B1')], undefined],
      ['only a field that is no code reads the text', 'B1', [shelf('C7', 'Left', { zone: 'B1' }), shelf('B10')], undefined],
      ['the answer says there are more records, and one is drawn', 'B1', [shelf('B10')], 2],
      ['the answer says there are more records, and a name reads the text', 'Rack', [shelf('B1', 'Rack'), shelf('B2')], 60],
      ['the answer says there are more records, and the code differs in case', 'b1', [shelf('B1'), shelf('B10')], 60],
    ])('when %s', async (_why, text, rows, total) => {
      const b = makeBackend();
      await open(b.ds);
      scan(text);
      await b.answer(text, rows, total);
      await staysOpen(rows.map((r) => String(r.name)));
    });

    it('when a full page comes without a word on what is behind it', async () => {
      const b = makeBackend();
      await open(b.ds);
      const rows = [shelf('X', 'Rack'), ...Array.from({ length: 49 }, (_, i) => shelf(`Rack ${i}`))];
      scan('Rack');
      await b.answer('Rack', rows);
      await staysOpen(rows.map((r) => String(r.name)));
    });

    it('when a code is unique within a company only and there are more records', async () => {
      const b = makeBackend({ ...CODE_UNIQUE, fields: { name: { type: 'text' }, code: { type: 'text', unique: 'company' } } });
      await open(b.ds);
      scan('B1');
      await b.answer('B1', [shelf('B1'), shelf('B10')], 60);
      await staysOpen(['Shelf B1', 'Shelf B10']);
    });

    it('when the text was changed after the Enter, for the old answer and for the new one', async () => {
      const b = makeBackend();
      await open(b.ds);
      scan('B1');
      await b.asked('B1');
      type('B12');
      await b.answer('B1', [shelf('B1')]);
      expect(onChange).not.toHaveBeenCalled();
      await b.answer('B12', [shelf('B12')]);
      await staysOpen(['Shelf B12']);
    });

    it('when an older text is answered late: only the text of the Enter counts', async () => {
      const b = makeBackend();
      await open(b.ds);
      type('A');
      await b.asked('A');
      scan('B1');
      await b.answer('A', [shelf('A')]);
      expect(onChange).not.toHaveBeenCalled();
      await b.answer('B1', [shelf('B1')]);
      await waitFor(() => expect(onChange.mock.calls).toEqual([['id-B1']]));
    });

    it('when the text was changed and changed back', async () => {
      const b = makeBackend();
      await open(b.ds);
      scan('B1');
      type('B12');
      type('B1');
      await b.answer('B1', [shelf('B1')]);
      await staysOpen(['Shelf B1']);
    });

    it.each(['Tab', 'ArrowDown'])('when %s was pressed after the Enter', async (key) => {
      const b = makeBackend();
      await open(b.ds);
      scan('B1');
      press(key);
      await b.answer('B1', [shelf('B1')]);
      await staysOpen(['Shelf B1']);
    });

    it('when the box was left after the Enter', async () => {
      const b = makeBackend();
      await open(b.ds);
      scan('B1');
      fireEvent.blur(searchBox());
      await b.answer('B1', [shelf('B1')]);
      await staysOpen(['Shelf B1']);
    });

    it('when the Enter ended a composition', async () => {
      const b = makeBackend();
      await open(b.ds);
      type('货架');
      press('Enter', { isComposing: true, keyCode: 229 });
      await b.answer('货架', [shelf('B1', '货架')]);
      await staysOpen(['货架']);
    });

    it('when the search failed, and after its retry', async () => {
      const b = makeBackend();
      await open(b.ds);
      scan('B1');
      await b.fail('B1');
      const retry = await screen.findByRole('button', { name: /retry/i });
      await act(async () => { fireEvent.click(retry); });
      await b.answer('B1', [shelf('B1')]);
      await staysOpen(['Shelf B1']);
    });

    it('when a multi-select field already holds the record: neither this Enter nor a second one takes it out', async () => {
      const b = makeBackend();
      await open(b.ds, { value: ['id-B1'] }, { multiple: true });
      scan('B1');
      await b.answer('B1', [shelf('B1')]);
      await staysOpen(['Shelf B1']);
      press('Enter');
      expect(onChange).not.toHaveBeenCalled();
    });

    it.each(['readonly', 'disabled'])('when the field became %s while the Enter waited', async (prop) => {
      const b = makeBackend();
      await open(b.ds);
      scan('B1');
      await b.asked('B1');
      await act(async () => setProps({ [prop]: true }));
      await b.answer('B1', [shelf('B1')]);
      await act(async () => setProps({}));
      expect(onChange).not.toHaveBeenCalled();
    });

    it('when the parent field was emptied while the Enter waited: a recent record is no answer', async () => {
      pushRecentLookupId('erp_shelf', 'id-Z9');
      const b = makeBackend();
      await open(b.ds, { dependentValues: { site: 's1' } }, { dependsOn: ['site'] });
      type('A');
      await b.answer('A', []);
      await waitFor(() => expect(options()).toEqual([]));
      scan('B1');
      await b.asked('B1');
      await act(async () => setProps({ dependentValues: { site: null } }));
      await b.answer('B1', [shelf('B1')]);
      expect(onChange).not.toHaveBeenCalled();
    });

    it('when the definition cannot be read and more than one record fits', async () => {
      const b = makeBackend(undefined, async () => { throw new Error('no definition'); });
      await open(b.ds);
      scan('B1');
      await b.answer('B1', [shelf('C7', 'B1'), shelf('B1')]);
      await staysOpen(['B1', 'Shelf B1']);
    });

    it('when an autonumber is declared not unique', async () => {
      const b = makeBackend({ ...CODE_UNIQUE, fields: { name: { type: 'text' }, code: { type: 'autonumber', unique: false } } });
      await open(b.ds);
      scan('B1');
      await b.answer('B1', [shelf('B10'), shelf('B1')]);
      await staysOpen(['Shelf B10', 'Shelf B1']);
    });
  });

  it.each([
    ['Escape', () => fireEvent.keyDown(searchBox(), { key: 'Escape' })],
    ['a click elsewhere', () => {
      const other = screen.getByText('elsewhere');
      fireEvent.pointerDown(other);
      fireEvent.mouseDown(other);
      fireEvent.click(other);
    }],
  ])('a list closed by %s takes nothing, and nor does the next time it opens', async (_how, close) => {
    // The one recently used record is no answer to the Enter either.
    pushRecentLookupId('erp_shelf', 'id-Z9');
    const b = makeBackend();
    await open(b.ds);
    scan('B1');
    await b.asked('B1');
    await act(async () => { close(); });
    await waitFor(() => expect(options()).toEqual([]));
    await b.answer('B1', [shelf('B1')]);
    await act(async () => { fireEvent.click(screen.getByTestId('lookup-trigger-shelf')); });
    await waitFor(() => expect(options()).toEqual(['Shelf Z9']));
    expect(onChange).not.toHaveBeenCalled();
  });
});
