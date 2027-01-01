/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#47733 — a field of several people holds somebody the picker
 * cannot read: deleted, not readable for this user, or their read failed. A
 * pick adds one person and a removal takes one away; the unread id stays in
 * the value, and the picker's own tray draws it as held, never by its id.
 */
import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PeoplePicker, type PeoplePickerProps } from './PeoplePicker';
import { UserField } from './UserField';

const AMY = { id: 'u1', name: 'Amy Lin' };
const BOB = { id: 'u2', name: 'Bob Wu' };
const PEOPLE = [AMY, BOB];

/** How the read of the held people ends. */
type HeldRead = 'answered' | 'failed' | 'pending';
function backend(held: HeldRead) {
  const find = vi.fn(async (_object: string, params: any) => {
    const ids: string[] | undefined = params?.$filter?.id?.$in;
    if (!ids) return { data: PEOPLE, total: PEOPLE.length };
    if (held === 'pending') return new Promise(() => {});
    if (held === 'failed') throw new Error('The server did not answer');
    const data = PEOPLE.filter((p) => ids.includes(p.id));
    return { data, total: data.length };
  });
  return { find } as any;
}

const onSelect = vi.fn();
const onSelectRecords = vi.fn();

async function open(held: HeldRead, props: Partial<PeoplePickerProps> = {}) {
  const ds = backend(held);
  render(
    <PeoplePicker
      open
      multiple
      objectName="sys_user"
      dataSource={ds}
      value={['u1', 'gone']}
      onOpenChange={vi.fn()}
      onSelect={onSelect}
      onSelectRecords={onSelectRecords}
      {...props}
    />,
  );
  await screen.findByText('Bob Wu');
  const asked = ds.find.mock.calls.findIndex(([, params]: any[]) => params?.$filter?.id?.$in);
  expect(asked).toBeGreaterThanOrEqual(0);
  if (held !== 'pending') await act(async () => { await ds.find.mock.results[asked].value.catch(() => {}); });
}
const row = (name: string) => screen.getAllByTestId('person-row').find((r) => r.textContent?.includes(name))!;
const chips = () => screen.queryAllByTestId('selection-chip').map((c) => within(c).getByRole('button').getAttribute('aria-label'));

beforeEach(() => {
  onSelect.mockClear();
  onSelectRecords.mockClear();
  localStorage.clear();
  Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1280 });
  window.matchMedia = ((query: string) => ({
    matches: false, media: query, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  })) as any;
});

describe('PeoplePicker: a held person it could not read (objectstack#47733)', () => {
  describe.each<[string, Partial<PeoplePickerProps>]>([
    ['a form field', { inline: true, trigger: <button type="button">field</button> }],
    ['a list cell', { inline: true, embedded: true }],
  ])('in %s', (_where, where) => {
    it.each<HeldRead>(['answered', 'failed', 'pending'])('read %s: a pick adds one person', async (held) => {
      await open(held, where);
      fireEvent.click(row('Bob Wu'));
      expect(onSelect.mock.calls).toEqual([[['u1', 'gone', 'u2']]]);
      // The host is handed the records there are, and none made up.
      expect(onSelectRecords.mock.calls).toEqual([[held === 'answered' ? [AMY, BOB] : [BOB]]]);
    });

    it.each<HeldRead>(['answered', 'failed', 'pending'])('read %s: a removal takes one away', async (held) => {
      await open(held, where);
      expect(row('Amy Lin')).toHaveAttribute('aria-pressed', 'true');
      fireEvent.click(row('Amy Lin'));
      expect(onSelect.mock.calls).toEqual([[['gone']]]);
    });
  });

  it('Backspace on the empty search takes the last one, read or not, and no other', async () => {
    await open('answered', { inline: true, embedded: true });
    fireEvent.keyDown(screen.getByTestId('people-picker-search'), { key: 'Backspace' });
    expect(onSelect.mock.calls).toEqual([[['u1']]]);
  });

  it('with a tray: the person is drawn as held, without the id, and Confirm keeps them', async () => {
    await open('answered');
    await waitFor(() => expect(chips()).toEqual(['Remove Amy Lin', 'Remove Restricted record']));
    expect(screen.getByTestId('selection-tray')).toHaveTextContent('2 selected');
    expect(screen.getByTestId('selection-tray')).not.toHaveTextContent('gone');
    fireEvent.click(row('Bob Wu'));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(onSelect.mock.calls).toEqual([[['u1', 'gone', 'u2']]]);
  });

  it('with a tray: a failed read says so and claims nothing about access; each can be taken out', async () => {
    await open('failed', { targetSchema: { label: 'User' } });
    await waitFor(() => expect(chips()).toEqual(Array(2).fill('Remove User · record unavailable')));
    fireEvent.click(within(screen.getAllByTestId('selection-chip')[1]).getByRole('button'));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(onSelect.mock.calls).toEqual([[['u1']]]);
  });

  it('a person who could not be read takes no place among the recent ones', async () => {
    await open('answered');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(JSON.stringify({ ...localStorage })).toContain('u1');
    expect(JSON.stringify({ ...localStorage })).not.toContain('gone');
  });

  it.each<HeldRead>(['answered', 'failed'])('the user field, read %s: two picks in a row keep the unread person', async (held) => {
    const ds = backend(held);
    const seen = vi.fn();
    function Host() {
      const [value, setValue] = useState<any>(['gone', 'gone2']);
      return (
        <UserField
          field={{ name: 'members', label: 'Members', type: 'user', multiple: true } as any}
          value={value}
          onChange={(next: any) => { seen(next); setValue(next); }}
          dataSource={ds}
          {...({} as any)}
        />
      );
    }
    render(<Host />);
    fireEvent.click(await screen.findByTestId('lookup-trigger-members'));
    await screen.findByText('Bob Wu');
    fireEvent.click(row('Bob Wu'));
    fireEvent.click(row('Amy Lin'));
    expect(seen.mock.calls.map(([v]) => v)).toEqual([['gone', 'gone2', 'u2'], ['gone', 'gone2', 'u2', 'u1']]);
  });
});
