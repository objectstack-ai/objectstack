/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43809 — a record's header tells its host which entries it draws
 * (`RecordHeaderState.drawnActions`): its buttons, its `⋯` with the host's
 * refresh, in its order, each with the label, icon, verdict, reason and
 * handler of its own control. The console's ⌘K palette lists them, so what is
 * pinned here is that the report says what the header draws, never more.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react';
import { ComponentRegistry } from '@object-ui/core';
import { ActionProvider, RecordContextProvider } from '@object-ui/react';
import '../renderers';
// `page` reaches the react runtime through a dynamic import: pay that load at
// collection, not inside a clocked case.
import '@object-ui/react-runtime';
import {
  RecordHeaderStateContext,
  type RecordHeaderGroupParts,
  type RecordHeaderState,
} from '../renderers/layout/record-header-bar-context';
import type { RecordHeaderDrawnAction, RecordHeaderDrawnActions } from '../renderers/layout/record-header-drawn-actions';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '../ui/dropdown-menu';

function PageHeader({ schema }: { schema: any }) {
  const Component = ComponentRegistry.get('page:header');
  if (!Component) throw new Error('page:header not registered');
  // eslint-disable-next-line react-hooks/static-components -- ComponentRegistry.get returns a registered component (stable), not one created during render
  return <Component schema={schema} />;
}

const LEAD = { id: 'lead-1', name: 'Mira Costa', status: 'contacted' };
const LEAD_SCHEMA = {
  name: 'crm_lead',
  label: 'Lead',
  fields: { name: { type: 'text', label: 'Name' }, status: { type: 'text', label: 'Status' } },
};

const onEdit = vi.fn();
const onDelete = vi.fn();
const HOST_ACTIONS = [
  { name: 'sys_edit', label: 'Edit', icon: 'pencil', order: 100, onClick: onEdit },
  { name: 'sys_delete', label: 'Delete', icon: 'trash-2', order: 120, variant: 'destructive', component: 'action:menu', onClick: onDelete },
];

const declared = (name: string, label: string, extra: Record<string, unknown> = {}) => ({
  name,
  label,
  type: 'url',
  target: `https://example.com/${name}`,
  locations: ['record_page'],
  ...extra,
});

/** Holds what each source last reported, as a host does. */
function recordingSink() {
  const held = new Map<object, readonly RecordHeaderDrawnAction[]>();
  const sink: RecordHeaderDrawnActions = {
    report(source, actions) {
      if (actions) held.set(source, actions);
      else held.delete(source);
    },
  };
  const all = () => Array.from(held.values()).flat();
  return { sink, all, sources: () => held.size, find: (key: string) => all().find((a) => a.key === key) };
}

function header(actions: any[], state: RecordHeaderState | null, hostActions: unknown[] = HOST_ACTIONS, onConfirm?: any) {
  return (
    <ActionProvider onConfirm={onConfirm}>
      <RecordContextProvider
        objectName="crm_lead"
        recordId={LEAD.id}
        data={LEAD}
        objectSchema={LEAD_SCHEMA}
        headerSystemActions={hostActions as never}
      >
        <RecordHeaderStateContext.Provider value={state}>
          <PageHeader schema={{ type: 'page:header', actions }} />
        </RecordHeaderStateContext.Provider>
      </RecordContextProvider>
    </ActionProvider>
  );
}

const moreTrigger = () => screen.getByRole('button', { name: /more/i });
async function openMenuLabels(): Promise<string[]> {
  fireEvent.pointerDown(moreTrigger(), { button: 0, ctrlKey: false, pointerType: 'mouse' });
  return (await screen.findAllByRole('menuitem')).map((item) => item.textContent?.trim() ?? '');
}

beforeEach(() => {
  onEdit.mockClear();
  onDelete.mockClear();
});
afterEach(() => cleanup());

describe('page:header reports the entries it draws (objectstack#43809)', () => {
  const MANY = [
    declared('convert', 'Convert', { variant: 'primary', icon: 'repeat' }),
    declared('log_call', 'Log call'),
    declared('send_email', 'Send email'),
    declared('merge', 'Merge'),
    declared('assign', 'Assign'),
  ];

  it('lists every button, then every ⋯ item, in the order they are drawn', async () => {
    const { sink, all } = recordingSink();
    render(header(MANY, { drawnActions: sink }));
    const buttons = screen.getAllByRole('button')
      .map((b) => b.textContent?.trim() ?? '')
      .filter((text) => all().some((a) => a.label === text));
    const items = await openMenuLabels();
    expect(buttons.length).toBeGreaterThan(0);
    expect(items.length).toBeGreaterThan(1);
    expect(all().map((a) => a.label)).toEqual([...buttons, ...items]);
    expect(all().map((a) => a.key).sort()).toEqual(
      ['assign', 'convert', 'log_call', 'merge', 'send_email', 'sys_delete', 'sys_edit'],
    );
  });

  it('carries each control\'s icon and its destructive face', () => {
    const { sink, find } = recordingSink();
    render(header(MANY, { drawnActions: sink }));
    expect(find('convert')?.icon).toBe('repeat');
    expect(find('log_call')?.icon).toBeUndefined();
    expect(find('sys_delete')).toMatchObject({ icon: 'trash-2', destructive: true });
    expect(find('sys_edit')?.destructive).toBeFalsy();
  });

  it('runs the control\'s own handler, its confirmation first', async () => {
    const { sink, find } = recordingSink();
    const onConfirm = vi.fn(async () => false);
    render(header(
      [declared('archive', 'Archive', { confirmText: 'Archive this lead?' })],
      { drawnActions: sink },
      HOST_ACTIONS,
      onConfirm,
    ));
    act(() => find('sys_edit')!.run());
    expect(onEdit).toHaveBeenCalledTimes(1);
    act(() => find('archive')!.run());
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    expect(JSON.stringify(onConfirm.mock.calls[0])).toContain('Archive this lead?');
  });

  it('an action the header draws off is reported off, with the reason it shows', () => {
    const { sink, find } = recordingSink();
    render(header([], { drawnActions: sink }, [
      { ...HOST_ACTIONS[0], disabled: true, disabledReason: 'Closed leads cannot be edited' },
    ]));
    expect((screen.getByRole('button', { name: 'Edit' }) as HTMLButtonElement).disabled).toBe(true);
    expect(find('sys_edit')).toMatchObject({ disabled: true, disabledReason: 'Closed leads cannot be edited' });
  });

  it('an action the header hides is not reported', () => {
    const { sink, all } = recordingSink();
    render(header(
      [
        declared('convert', 'Convert', { visible: "record.status == 'new'" }),
        declared('log_call', 'Log call', { visible: "record.status == 'contacted'" }),
        declared('from_list', 'From list', { locations: ['list_item'] }),
      ],
      { drawnActions: sink },
    ));
    expect(screen.queryByText('Convert')).toBeNull();
    expect(all().map((a) => a.key)).toEqual(['log_call', 'sys_edit', 'sys_delete']);
  });

  it('withdraws its report when it leaves the page; without a sink nothing is told', () => {
    const { sink, all, sources } = recordingSink();
    const view = render(header(MANY, { drawnActions: sink }));
    expect(all().length).toBeGreaterThan(0);
    view.unmount();
    expect(sources()).toBe(0);
    render(header(MANY, {}));
    expect(sources()).toBe(0);
  });
});

describe('under a state\'s group (objectstack#35593)', () => {
  const ACTIONS = [declared('log_call', 'Log call'), declared('convert', 'Convert', { variant: 'primary' })];
  const labels = (actions: readonly RecordHeaderDrawnAction[]) => actions.map((a) => a.label);

  it('a group that draws the record\'s row reports the row\'s order', async () => {
    const plain = recordingSink();
    const first = render(header(ACTIONS, { drawnActions: plain.sink }));
    const rowOrder = labels(plain.all());
    first.unmount();

    const { sink, all } = recordingSink();
    render(header(ACTIONS, { drawnActions: sink, group: (parts: RecordHeaderGroupParts) => <>{parts.recordRow}</> }));
    await waitFor(() => expect(labels(all())).toEqual(rowOrder));
  });

  it('a group that folds the record\'s actions into its own menu reports that menu\'s order', async () => {
    const { sink, all } = recordingSink();
    render(header(ACTIONS, {
      drawnActions: sink,
      group: (parts: RecordHeaderGroupParts) => <MenuHost items={parts.recordMenuItems} />,
    }));
    const items = await openMenuLabels();
    expect(items).toEqual(expect.arrayContaining(['Edit', 'Log call', 'Convert', 'Delete']));
    expect(labels(all())).toEqual(items);
  });
});

/** A state's own `⋯`, holding the record's items. */
function MenuHost({ items }: { items: React.ReactNode }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger aria-label="More">…</DropdownMenuTrigger>
      <DropdownMenuContent>{items}</DropdownMenuContent>
    </DropdownMenu>
  );
}
