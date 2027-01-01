/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { useState } from 'react';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Dialog, DialogContent, DialogTitle } from '@object-ui/components';
import { PeoplePicker, type PeoplePickerProps } from './PeoplePicker';
import { UserField } from './UserField';
import { soleFit } from './soleFit';
import { pushRecentLookupId } from './recentLookups';

const users = [
  { id: 'u1', name: 'Amy Lin', email: 'amy@x.io', primary_business_unit_id: { name: 'Sales' } },
  { id: 'u2', name: 'Bob Wu', email: 'bob@x.io' },
  { id: 'u3', name: 'Cara Xu', email: 'cara@x.io' },
];

function makeDataSource() {
  const find = vi.fn(async (_obj: string, params: any) => {
    const idIn = params?.$filter?.id?.$in as any[] | undefined;
    if (idIn) {
      const set = new Set(idIn.map(String));
      const data = users.filter(u => set.has(String(u.id)));
      return { data, total: data.length };
    }
    const search: string | undefined = params?.$search;
    const data = search
      ? users.filter(u => u.name.toLowerCase().includes(search.toLowerCase()))
      : users;
    return { data, total: data.length };
  });
  return { find } as any;
}

const baseProps = {
  open: true,
  objectName: 'sys_user',
  subtitleFields: ['primary_business_unit_id.name', 'email'],
};

beforeEach(() => {
  // jsdom has no matchMedia; useIsMobile needs it. Default to desktop width.
  Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1280 });
  window.matchMedia = ((query: string) => ({
    matches: window.innerWidth < 768,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as any;
  try {
    window.localStorage.clear();
  } catch {
    /* ignore */
  }
});

describe('PeoplePicker', () => {
  it('lists candidate rows on open and filters by $search', async () => {
    const ds = makeDataSource();
    render(
      <PeoplePicker
        {...baseProps}
        dataSource={ds}
        onOpenChange={vi.fn()}
        onSelect={vi.fn()}
      />,
    );

    await waitFor(() => expect(screen.getByText('Amy Lin')).toBeTruthy());
    expect(screen.getByText('Sales · amy@x.io')).toBeTruthy();
    expect(screen.getAllByTestId('person-row')).toHaveLength(3);

    fireEvent.change(screen.getByTestId('people-picker-search'), { target: { value: 'amy' } });
    await waitFor(() => expect(screen.getAllByTestId('person-row')).toHaveLength(1));
    // Relation subtitle (primary_business_unit_id.name) auto-adds $expand.
    expect(ds.find).toHaveBeenLastCalledWith('sys_user', {
      $top: 25,
      $search: 'amy',
      $expand: ['primary_business_unit_id'],
    });
  });

  it('applies base candidate filters (banned != true)', async () => {
    const ds = makeDataSource();
    render(
      <PeoplePicker
        {...baseProps}
        dataSource={ds}
        lookupFilters={[{ field: 'banned', operator: 'ne', value: true }]}
        onOpenChange={vi.fn()}
        onSelect={vi.fn()}
      />,
    );
    await waitFor(() =>
      expect(ds.find).toHaveBeenCalledWith('sys_user', {
        $top: 25,
        $filter: { banned: { $ne: true } },
        $expand: ['primary_business_unit_id'],
      }),
    );
  });

  it('single-select commits immediately and closes', async () => {
    const ds = makeDataSource();
    const onSelect = vi.fn();
    const onSelectRecords = vi.fn();
    const onOpenChange = vi.fn();
    render(
      <PeoplePicker
        {...baseProps}
        dataSource={ds}
        onSelect={onSelect}
        onSelectRecords={onSelectRecords}
        onOpenChange={onOpenChange}
      />,
    );
    await waitFor(() => expect(screen.getByText('Amy Lin')).toBeTruthy());

    fireEvent.click(screen.getByText('Amy Lin'));
    expect(onSelect).toHaveBeenCalledWith('u1');
    expect(onSelectRecords).toHaveBeenCalledWith([users[0]]);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('multi-select echoes chips and confirms ids + records', async () => {
    const ds = makeDataSource();
    const onSelect = vi.fn();
    const onSelectRecords = vi.fn();
    render(
      <PeoplePicker
        {...baseProps}
        multiple
        dataSource={ds}
        onSelect={onSelect}
        onSelectRecords={onSelectRecords}
        onOpenChange={vi.fn()}
      />,
    );
    await waitFor(() => expect(screen.getByText('Amy Lin')).toBeTruthy());

    fireEvent.click(screen.getByText('Amy Lin'));
    fireEvent.click(screen.getByText('Bob Wu'));
    await waitFor(() => expect(screen.getAllByTestId('selection-chip')).toHaveLength(2));

    fireEvent.click(screen.getByText('Confirm'));
    expect(onSelect).toHaveBeenCalledWith(['u1', 'u2']);
    expect(onSelectRecords).toHaveBeenCalledWith([users[0], users[1]]);
  });

  it('surfaces recent contacts in their own section when idle', async () => {
    pushRecentLookupId('sys_user', 'u3');
    const ds = makeDataSource();
    render(
      <PeoplePicker
        {...baseProps}
        dataSource={ds}
        onOpenChange={vi.fn()}
        onSelect={vi.fn()}
      />,
    );
    await waitFor(() => expect(screen.getByText('Recently used')).toBeTruthy());
    // Cara appears under "Recently used" and is de-duped out of the main list.
    expect(screen.getByText('Cara Xu')).toBeTruthy();
    expect(screen.getByText('All results')).toBeTruthy();
  });

  it('keyboard: ArrowDown then Enter commits the active row (single)', async () => {
    const ds = makeDataSource();
    const onSelect = vi.fn();
    render(
      <PeoplePicker {...baseProps} dataSource={ds} onSelect={onSelect} onSelectRecords={vi.fn()} onOpenChange={vi.fn()} />,
    );
    await waitFor(() => expect(screen.getByText('Amy Lin')).toBeTruthy());
    const search = screen.getByTestId('people-picker-search');
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    // Wait for the cursor to actually land on the first row before committing —
    // guards against a late background re-render swallowing the keypress (the
    // old identity-keyed cursor reset made this flaky on slow CI).
    await waitFor(() =>
      expect(screen.getAllByTestId('person-row')[0].getAttribute('data-active')).toBe('true'),
    );
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledWith('u1');
  });

  it('keyboard: cursor resets when the results are replaced by a search', async () => {
    // Pins the semantics the render-phase reset must preserve: a NEW result
    // set does not inherit the previous set's cursor. (The reset moved out of
    // an effect into the render phase so it can never land AFTER a subsequent
    // ArrowDown — the CI flake on the test above.)
    const ds = makeDataSource();
    render(
      <PeoplePicker {...baseProps} dataSource={ds} onSelect={vi.fn()} onSelectRecords={vi.fn()} onOpenChange={vi.fn()} />,
    );
    await waitFor(() => expect(screen.getByText('Amy Lin')).toBeTruthy());
    const search = screen.getByTestId('people-picker-search');
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    await waitFor(() =>
      expect(screen.getAllByTestId('person-row')[0].getAttribute('data-active')).toBe('true'),
    );
    fireEvent.change(search, { target: { value: 'bob' } });
    await waitFor(() => expect(screen.getAllByTestId('person-row')).toHaveLength(1));
    expect(screen.getAllByTestId('person-row')[0].getAttribute('data-active')).not.toBe('true');
  });

  it('keyboard: Backspace on empty search removes the last chip (multi)', async () => {
    const ds = makeDataSource();
    render(
      <PeoplePicker {...baseProps} multiple dataSource={ds} onSelect={vi.fn()} onSelectRecords={vi.fn()} onOpenChange={vi.fn()} />,
    );
    await waitFor(() => expect(screen.getByText('Amy Lin')).toBeTruthy());
    fireEvent.click(screen.getByText('Amy Lin'));
    fireEvent.click(screen.getByText('Bob Wu'));
    await waitFor(() => expect(screen.getAllByTestId('selection-chip')).toHaveLength(2));
    fireEvent.keyDown(screen.getByTestId('people-picker-search'), { key: 'Backspace' });
    await waitFor(() => expect(screen.getAllByTestId('selection-chip')).toHaveLength(1));
  });

  it('multi: Clear all empties the tray', async () => {
    const ds = makeDataSource();
    render(
      <PeoplePicker {...baseProps} multiple dataSource={ds} onSelect={vi.fn()} onSelectRecords={vi.fn()} onOpenChange={vi.fn()} />,
    );
    await waitFor(() => expect(screen.getByText('Amy Lin')).toBeTruthy());
    fireEvent.click(screen.getByText('Amy Lin'));
    fireEvent.click(screen.getByText('Bob Wu'));
    await waitFor(() => expect(screen.getAllByTestId('selection-chip')).toHaveLength(2));
    fireEvent.click(screen.getByTestId('selection-clear'));
    await waitFor(() => expect(screen.queryAllByTestId('selection-chip')).toHaveLength(0));
  });

  it('highlights the matched term in rows while searching', async () => {
    const ds = makeDataSource();
    // Dialog content portals onto document.body, so query the document, not the
    // render container.
    render(<PeoplePicker {...baseProps} dataSource={ds} onSelect={vi.fn()} onOpenChange={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('Amy Lin')).toBeTruthy());
    fireEvent.change(screen.getByTestId('people-picker-search'), { target: { value: 'amy' } });
    await waitFor(() => expect(document.querySelector('mark')).toBeTruthy());
    expect(document.querySelector('mark')?.textContent?.toLowerCase()).toContain('am');
  });

  it('shows an error with a retry that refetches', async () => {
    let calls = 0;
    const ds = {
      find: vi.fn(async () => {
        calls += 1;
        if (calls === 1) throw new Error('boom');
        return { data: [users[0]], total: 1 };
      }),
    } as any;
    render(
      <PeoplePicker {...baseProps} dataSource={ds} onSelect={vi.fn()} onOpenChange={vi.fn()} />,
    );
    await waitFor(() => expect(screen.getByText('boom')).toBeTruthy());
    fireEvent.click(screen.getByText('Retry'));
    await waitFor(() => expect(screen.getByText('Amy Lin')).toBeTruthy());
  });

  it('renders a Dialog on desktop and a bottom Sheet on mobile', async () => {
    const ds = makeDataSource();
    const { unmount } = render(
      <PeoplePicker {...baseProps} dataSource={ds} onSelect={vi.fn()} onOpenChange={vi.fn()} />,
    );
    await waitFor(() => expect(screen.getByTestId('people-picker-dialog')).toBeTruthy());
    expect(screen.queryByTestId('people-picker-sheet')).toBeNull();
    unmount();

    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 375 });
    render(<PeoplePicker {...baseProps} dataSource={ds} onSelect={vi.fn()} onOpenChange={vi.fn()} />);
    await waitFor(() => expect(screen.getByTestId('people-picker-sheet')).toBeTruthy());
    expect(screen.queryByTestId('people-picker-dialog')).toBeNull();
  });

  it('seeds the tray from an existing multi value (edit mode)', async () => {
    const ds = makeDataSource();
    render(
      <PeoplePicker
        {...baseProps}
        multiple
        dataSource={ds}
        value={['u1']}
        onSelect={vi.fn()}
        onSelectRecords={vi.fn()}
        onOpenChange={vi.fn()}
      />,
    );
    await waitFor(() => expect(screen.getAllByTestId('selection-chip')).toHaveLength(1));
    expect(screen.getByTestId('selection-tray').textContent).toContain('Amy Lin');
  });

  it('inline: renders an anchored popover, not a modal dialog', async () => {
    const ds = makeDataSource();
    render(
      <PeoplePicker
        {...baseProps}
        inline
        trigger={<button data-testid="inline-trigger">open</button>}
        dataSource={ds}
        onOpenChange={vi.fn()}
        onSelect={vi.fn()}
      />,
    );
    await waitFor(() => expect(screen.getByTestId('people-picker-inline')).toBeTruthy());
    expect(screen.queryByTestId('people-picker-dialog')).toBeNull();
    expect(screen.getByTestId('inline-trigger')).toBeTruthy();
  });

  it('inline multi: toggling a row commits live, with no confirm button', async () => {
    const ds = makeDataSource();
    const onSelect = vi.fn();
    render(
      <PeoplePicker
        {...baseProps}
        inline
        multiple
        value={[]}
        dataSource={ds}
        trigger={<button data-testid="inline-trigger" />}
        onOpenChange={vi.fn()}
        onSelect={onSelect}
        onSelectRecords={vi.fn()}
      />,
    );
    await waitFor(() => expect(screen.getByText('Amy Lin')).toBeTruthy());
    // Inline has no staging tray / confirm — selection lives in the field chips.
    expect(screen.queryByText('Confirm')).toBeNull();
    fireEvent.click(screen.getByText('Amy Lin'));
    expect(onSelect).toHaveBeenLastCalledWith(['u1']);
    fireEvent.click(screen.getByText('Bob Wu'));
    expect(onSelect).toHaveBeenLastCalledWith(['u1', 'u2']);
  });

  it('inline single: clicking a row commits and closes', async () => {
    const ds = makeDataSource();
    const onSelect = vi.fn();
    const onOpenChange = vi.fn();
    render(
      <PeoplePicker
        {...baseProps}
        inline
        dataSource={ds}
        trigger={<button data-testid="inline-trigger" />}
        onOpenChange={onOpenChange}
        onSelect={onSelect}
        onSelectRecords={vi.fn()}
      />,
    );
    await waitFor(() => expect(screen.getByText('Amy Lin')).toBeTruthy());
    fireEvent.click(screen.getByText('Amy Lin'));
    expect(onSelect).toHaveBeenCalledWith('u1');
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

/**
 * The inline popover inside a dialog (objectstack#36852). Radix Dialog's
 * scroll lock treats the dialog content as its only shard; the popover is
 * portalled to the body, outside it, so a non-modal popover gets every wheel
 * and touch move cancelled. `modal` makes the popover its own, topmost lock
 * layer. A second cause sat under it: the popover is capped by `max-h-*`
 * only, so the list area's viewport (`h-full`) took its content height and
 * the list was clipped, not scrolled; the list area is a flex column so the
 * viewport shrinks to the room it is given.
 *
 * jsdom does no layout or scrolling, so the pins read the observable half of
 * `modal` (while the popover is open the dialog behind it is hidden from
 * assistive technology) and the list area's flex column; the wheel and touch
 * readings are on the pull request.
 */
describe('PeoplePicker inline popover inside a dialog', () => {
  function renderInDialog(open: boolean) {
    render(
      <Dialog open onOpenChange={vi.fn()}>
        <DialogContent data-testid="host-dialog">
          <DialogTitle>Form</DialogTitle>
          <PeoplePicker
            {...baseProps}
            open={open}
            inline
            trigger={<button data-testid="inline-trigger">open</button>}
            dataSource={makeDataSource()}
            onOpenChange={vi.fn()}
            onSelect={vi.fn()}
          />
        </DialogContent>
      </Dialog>,
    );
  }

  it('while the popover is open, the dialog behind it is hidden (the popover is modal)', async () => {
    renderInDialog(true);
    const popover = await screen.findByTestId('people-picker-inline');
    await waitFor(() => expect(screen.getByText('Amy Lin')).toBeTruthy());
    expect(screen.getByTestId('host-dialog').closest('[aria-hidden="true"]')).not.toBeNull();
    expect(popover.closest('[aria-hidden="true"]')).toBeNull();
  });

  it('the list area is a flex column, so its viewport shrinks to the popover and scrolls', async () => {
    renderInDialog(true);
    await waitFor(() => expect(screen.getByText('Amy Lin')).toBeTruthy());
    expect(screen.getByTestId('people-picker-list')).toHaveClass('flex', 'flex-col', 'min-h-0', 'flex-1');
  });

  it('CONTROL: with the popover closed, the dialog is not hidden', async () => {
    renderInDialog(false);
    const dialog = await screen.findByTestId('host-dialog');
    expect(screen.queryByTestId('people-picker-inline')).toBeNull();
    expect(dialog.closest('[aria-hidden="true"]')).toBeNull();
  });
});

/**
 * Enter on a typed text, with no row active (objectstack#46837): it takes the
 * one person the text settles on, by the lookup's rule (`soleFit`), whether it
 * comes before the answer or after it. In every other case nobody is chosen.
 */
describe('PeoplePicker: Enter on a typed text', () => {
  const ADA = 'ada@x.io';
  const ada = { id: 'ada', name: 'Ada Wu', email: ADA };
  const kada = { id: 'kada', name: 'Kada Wu', email: 'kada@x.io' };
  const nada = { id: 'nada', name: 'Nada Wu', email: 'nada@x.io' };
  /** `sys_user` declares its email as a code by an index, not on the field. */
  const SYS_USER = {
    name: 'sys_user',
    fields: { name: { type: 'text' }, email: { type: 'email' } },
    indexes: [{ fields: ['email'], unique: 'global' }],
  };
  type Answer = { data: unknown[]; total?: number };

  /** A backend that holds each search until the test answers it, by its text. */
  function heldBackend(people: Array<{ id: string }> = [nada], schema: () => Promise<unknown> = async () => SYS_USER) {
    const held = new Map<string, { resolve: (a: Answer) => void; reject: (e: Error) => void }>();
    const find = vi.fn((_object: string, params: any) => {
      const ids = params?.$filter?.id?.$in as string[] | undefined;
      if (ids) return Promise.resolve({ data: people.filter((p) => ids.includes(p.id)) });
      if (!params?.$search) return Promise.resolve({ data: people });
      return new Promise<Answer>((resolve, reject) => held.set(params.$search, { resolve, reject }));
    });
    const asked = (text: string) => waitFor(() => expect(held.has(text)).toBe(true), { timeout: 2000 });
    return {
      ds: { find, getObjectSchema: vi.fn(schema) } as any,
      asked,
      answer: async (text: string, data: unknown[], total?: number) => {
        await asked(text);
        await act(async () => held.get(text)!.resolve({ data, total }));
      },
      fail: async (text: string) => {
        await asked(text);
        await act(async () => held.get(text)!.reject(new Error('search failed')));
      },
    };
  }

  const onSelect = vi.fn();
  const onOpenChange = vi.fn();
  const cellKey = vi.fn();
  beforeEach(() => [onSelect, onOpenChange, cellKey].forEach((f) => f.mockClear()));

  let setProps: (props: Partial<PeoplePickerProps>) => void;
  async function open(ds: any, props: Partial<PeoplePickerProps> = {}) {
    function Host() {
      const [value, setValue] = useState<unknown>(props.value);
      const [later, setLater] = useState<Partial<PeoplePickerProps>>({});
      setProps = setLater;
      return (
        <div onKeyDown={cellKey}>
          <PeoplePicker
            {...baseProps}
            inline
            embedded
            dataSource={ds}
            targetSchema={SYS_USER}
            onOpenChange={onOpenChange}
            {...props}
            {...later}
            value={value}
            onSelect={(v) => { onSelect(v); setValue(v); }}
          />
        </div>
      );
    }
    render(<Host />);
    await waitFor(() => expect(rows()).toBeGreaterThan(0));
  }

  const box = () => screen.getByTestId('people-picker-search');
  const rows = () => screen.queryAllByTestId('person-row').length;
  const type = (text: string) => fireEvent.change(box(), { target: { value: text } });
  const press = (key: string, init = {}) => fireEvent.keyDown(box(), { key, ...init });

  /** Enter before the answer, or once its rows are drawn. */
  const WHEN = ['before', 'after'] as const;
  async function enter(b: ReturnType<typeof heldBackend>, when: (typeof WHEN)[number], text: string, data: unknown[], total?: number) {
    type(text);
    if (when === 'before') press('Enter');
    await b.answer(text, data, total);
    await waitFor(() => expect(rows()).toBe(data.length));
    if (when === 'after') press('Enter');
  }

  describe.each(WHEN)('pressed %s the answer', (when) => {
    it('chooses the only person found, and the list cell does not see the key', async () => {
      const b = heldBackend();
      await open(b.ds);
      await enter(b, when, ADA, [ada]);
      expect(onSelect.mock.calls).toEqual([['ada']]);
      expect(onOpenChange).toHaveBeenCalledWith(false);
      expect(cellKey).not.toHaveBeenCalled();
    });

    it.each([
      ['email', ADA],
      ['email in another case, with a space pasted along', ` ${ADA.toUpperCase()} `],
      ['name', 'ada wu'],
    ])('chooses the one person with the text as their whole %s', async (_what, text) => {
      const b = heldBackend();
      await open(b.ds);
      type(text);
      if (when === 'before') press('Enter');
      await b.answer(text.trim(), [kada, ada]);
      await waitFor(() => expect(rows()).toBe(2));
      if (when === 'after') press('Enter');
      expect(onSelect.mock.calls).toEqual([['ada']]);
    });

    it.each([
      ['nobody is found', 'zed', [], undefined],
      ['two people share the name', 'Ada Wu', [ada, { ...kada, name: 'Ada Wu' }], undefined],
      ['several are found and none is the whole text', 'ada', [ada, kada], undefined],
      ['there are more people than the answer holds, and a name reads the text', 'Ada Wu', [ada, kada], 60],
    ])('chooses nobody when %s, and the list cell stays open', async (_why, text, data, total) => {
      const b = heldBackend();
      await open(b.ds);
      await enter(b, when, text, data, total);
      expect(onSelect).not.toHaveBeenCalled();
      expect(onOpenChange).not.toHaveBeenCalled();
      expect(cellKey).not.toHaveBeenCalled();
    });

    it('with several people: adds the person, and a second Enter does not take them out', async () => {
      const b = heldBackend([nada, kada]);
      await open(b.ds, { multiple: true, value: ['nada', 'kada'] });
      await enter(b, when, ADA, [ada]);
      await waitFor(() => expect(onSelect.mock.calls).toEqual([[['nada', 'kada', 'ada']]]));
      press('Enter');
      expect(onSelect).toHaveBeenCalledTimes(1);
    });
  });

  it('with several people: waits until the held people are read, so none of them is lost', async () => {
    const b = heldBackend([nada]);
    const find = b.ds.find;
    let readHeld!: () => void;
    b.ds.find = (object: string, params: any) =>
      params?.$filter?.id?.$in
        ? new Promise((resolve) => { readHeld = () => resolve({ data: [kada] }); })
        : find(object, params);
    await open(b.ds, { multiple: true, value: ['kada'] });
    await enter(b, 'after', ADA, [ada]);
    expect(onSelect).not.toHaveBeenCalled();
    await act(async () => readHeld());
    expect(onSelect.mock.calls).toEqual([[['kada', 'ada']]]);
  });

  it('a row moved to with an arrow key wins', async () => {
    const b = heldBackend();
    await open(b.ds);
    type(ADA);
    await b.answer(ADA, [kada, ada]);
    await waitFor(() => expect(rows()).toBe(2));
    press('ArrowDown');
    press('Enter');
    expect(onSelect.mock.calls).toEqual([['kada']]);
  });

  it('with an empty box the key is left to the list cell', async () => {
    const b = heldBackend();
    await open(b.ds);
    press('Enter');
    expect(onSelect).not.toHaveBeenCalled();
    expect(cellKey).toHaveBeenCalledTimes(1);
  });

  it.each<[string, () => unknown]>([
    ['the text was changed and changed back', () => { type('a'); type(ADA); }],
    ['another key was pressed', () => press('ArrowDown')],
    ['the box was left', () => fireEvent.blur(box())],
    ['the field was disabled', () => act(async () => { setProps({ disabled: true }); })],
  ])('an Enter that waits is dropped when %s', async (_what, next) => {
    const b = heldBackend();
    await open(b.ds);
    type(ADA);
    press('Enter');
    await next();
    await b.answer(ADA, [ada]);
    await waitFor(() => expect(screen.getByText('Ada Wu')).toBeTruthy());
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('an Enter that ends a composition is not ours', async () => {
    const b = heldBackend();
    await open(b.ds);
    type('阿达');
    press('Enter', { isComposing: true, keyCode: 229 });
    await b.answer('阿达', [ada]);
    await waitFor(() => expect(screen.getByText('Ada Wu')).toBeTruthy());
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('a failed search drops it, also for the retry', async () => {
    const b = heldBackend();
    await open(b.ds);
    type(ADA);
    press('Enter');
    await b.fail(ADA);
    fireEvent.click(await screen.findByText('Retry'));
    await b.answer(ADA, [ada]);
    await waitFor(() => expect(screen.getByText('Ada Wu')).toBeTruthy());
    expect(onSelect).not.toHaveBeenCalled();
  });

  it.each([1280, 375])('the user field at %i px reads the email as a code, and waits for the definition that says so', async (width) => {
    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: width });
    let define!: (schema: unknown) => void;
    const b = heldBackend([nada], () => new Promise((resolve) => { define = resolve; }));
    render(<UserField value={null} onChange={onSelect} dataSource={b.ds} field={{ name: 'assignee', type: 'user', label: 'Assignee' } as never} {...({} as any)} />);
    fireEvent.click(screen.getByTestId('lookup-trigger-assignee'));
    await waitFor(() => expect(rows()).toBe(1));
    await enter(b, 'before', ADA, [kada, ada]);
    expect(onSelect).not.toHaveBeenCalled();
    await act(async () => define(SYS_USER));
    expect(onSelect.mock.calls).toEqual([['ada']]);
  });
});

/** The rule both pickers ask, where an index declares the code (the lookup's own file pins the rest). */
describe('soleFit: a code declared by an index', () => {
  const people = [{ name: 'B10', code: 'B10' }, { name: 'Shelf', code: 'B1' }];
  const fit = (index: unknown, text = 'B1', wholeAnswer = true) =>
    soleFit(text, people, { name: (p) => p.name, row: (p) => p }, { fields: {}, indexes: [index] }, wholeAnswer)?.name;

  it('is the one field of a unique index, and no part of a longer one', () => {
    expect(fit({ fields: ['code'], unique: 'global' })).toBe('Shelf');
    expect(fit({ fields: ['code', 'name'], unique: 'global' })).toBeUndefined();
    expect(fit({ fields: ['code'], unique: false })).toBeUndefined();
  });

  it('settles an answer that holds only its first page when spelled exactly, unless it is unique in a company only', () => {
    expect(fit({ fields: ['code'], unique: 'global' }, 'B1', false)).toBe('Shelf');
    expect(fit({ fields: ['code'], unique: 'global' }, 'b1', false)).toBeUndefined();
    expect(fit({ fields: ['code'], unique: 'company' }, 'B1', false)).toBeUndefined();
  });
});
