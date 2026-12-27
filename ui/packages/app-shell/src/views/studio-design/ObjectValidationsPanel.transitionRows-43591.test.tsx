// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43591 — a State machine rule's transitions are edited as rows.
 *
 * The editor used to show the stored map itself, keyed by the source state, so
 * a row whose typed text equalled another row's for one keystroke replaced it
 * and its targets were gone. States were typed by hand even where the status
 * field declares options, and one the field does not have was stored silently.
 *
 * The harness feeds every `onPatch` back into `draft`, as the Data pillar does.
 */

// The panel reaches a dynamic `import()` of each module below: its first load
// is paid here, at collection, never inside a case's clocked window
// (`check:test-source-alias`).
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@object-ui/core';
import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { act, render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ValidationRuleSchema } from '@objectstack/spec/data';

import { ObjectValidationsPanel } from './ObjectValidationsPanel';
import { t } from '../metadata-admin/i18n';

beforeAll(() => {
  // Radix Select probes pointer-capture and scroll APIs the test DOM lacks.
  Object.assign(Element.prototype, { hasPointerCapture: () => false, setPointerCapture: () => {}, releasePointerCapture: () => {}, scrollIntoView: () => {} });
});
afterEach(() => cleanup());

const words = (key: string) => t(key, 'en-US');

/** `status` declares its options; `phase` is a text field, so its states are typed. */
function mount(field: 'status' | 'phase', transitions: Record<string, string[]>, extra: Record<string, unknown>[] = []) {
  let draft: Record<string, unknown> = {
    name: 'ticket',
    label: 'Ticket',
    fields: {
      status: {
        type: 'select',
        label: 'Status',
        options: [
          { value: 'open', label: 'Open' },
          { value: 'wip', label: 'In progress' },
          { value: 'done', label: 'Closed' },
        ],
      },
      phase: { type: 'text', label: 'Phase' },
    },
    validations: [
      { type: 'state_machine', name: 'flow', message: 'Bad move', field, initialStates: ['open'], transitions },
      ...extra,
    ],
  };
  let setDraft!: (next: Record<string, unknown>) => void;
  function Host() {
    const [d, set] = React.useState(draft);
    setDraft = (next) => {
      draft = next;
      set(next);
    };
    return <ObjectValidationsPanel draft={d} onPatch={(p) => setDraft({ ...draft, ...p })} />;
  }
  render(<Host />);
  const rules = () => draft.validations as Array<Record<string, unknown>>;
  return {
    rules,
    transitions: () => {
      expect(ValidationRuleSchema.safeParse(rules()[0]).success).toBe(true);
      return rules()[0].transitions;
    },
    /** The rule changed by someone other than this editor (a discard, a reload). */
    setTransitions: (next: Record<string, string[]>) =>
      act(() => setDraft({ ...draft, validations: [{ ...rules()[0], transitions: next }, ...rules().slice(1)] })),
  };
}

const rows = () => screen.queryAllByTestId('transition-row');
const add = () => fireEvent.click(screen.getByRole('button', { name: words('engine.studio.rules.addTransition') }));
const from = (i: number) => within(rows()[i]).getByPlaceholderText(words('engine.studio.rules.transitionFrom'));
const to = (i: number) => within(rows()[i]).getByPlaceholderText(words('engine.studio.rules.transitionTo'));

/** Type `text` one key at a time, as a browser delivers it. */
function type(box: () => HTMLElement, text: string) {
  for (const ch of text) fireEvent.change(box(), { target: { value: (box() as HTMLInputElement).value + ch } });
}

async function pickFrom(i: number, option: RegExp) {
  const user = userEvent.setup();
  await user.click(within(rows()[i]).getByTestId('transition-from'));
  await user.click(screen.getByRole('option', { name: option }));
}
async function pickTo(i: number, ...picks: RegExp[]) {
  const user = userEvent.setup();
  await user.click(within(rows()[i]).getByTestId('transition-to'));
  for (const option of picks) await user.click(screen.getByRole('menuitemcheckbox', { name: option }));
  await user.keyboard('{Escape}');
}

describe('typed states (a status field with no options)', () => {
  it('three rows whose source states share a prefix all keep their targets', () => {
    const { transitions } = mount('phase', {});
    for (const [i, state, next] of [[0, 'open', 'done'], [1, 'opened', 'closed'], [2, 'opened_late', 'late, closed']] as const) {
      add();
      type(() => from(i), state);
      type(() => to(i), next);
    }
    expect(transitions()).toEqual({ open: ['done'], opened: ['closed'], opened_late: ['late', 'closed'] });
    expect(rows()).toHaveLength(3);
  });

  it('renaming a state through another row\'s state keeps both rows', () => {
    const { transitions } = mount('phase', { a: ['x'], ab: ['y'] });
    type(() => from(0), 'bc');
    expect(rows()).toHaveLength(2);
    expect(transitions()).toEqual({ abc: ['x'], ab: ['y'] });
    // Emptied, the row is unfinished: on screen with its targets, not stored.
    fireEvent.change(from(0), { target: { value: '' } });
    expect(transitions()).toEqual({ ab: ['y'] });
    expect(to(0)).toHaveValue('x');
  });

  it('a change from outside replaces the stored rows and leaves an unfinished one, and typed text, alone', () => {
    const { transitions, setTransitions } = mount('phase', { a: ['x'] });
    add();
    type(() => to(1), 'soon');
    type(() => to(0), ', ');
    setTransitions({ a: ['x'], b: ['y'] });
    expect(rows()).toHaveLength(3);
    expect(to(0)).toHaveValue('x, ');
    expect(from(1)).toHaveValue('b');
    expect(from(2)).toHaveValue('');
    expect(to(2)).toHaveValue('soon');
    setTransitions({ a: ['z'] });
    expect(rows()).toHaveLength(2);
    expect(to(0)).toHaveValue('z');
    expect(transitions()).toEqual({ a: ['z'] });
  });

  it('a stored entry under the empty state is kept by another row\'s edit', () => {
    const { transitions } = mount('phase', { '': ['open'], a: ['x'] });
    type(() => to(1), 'y');
    expect(transitions()).toEqual({ '': ['open'], a: ['xy'] });
  });
});

describe('states picked from the status field\'s options', () => {
  it('both ends are picked by label and stored by value, and neither can be typed', async () => {
    const { transitions } = mount('status', {});
    add();
    expect(transitions()).toEqual({});
    expect(within(rows()[0]).queryByRole('textbox')).toBeNull();
    // Next states first: the row is not stored until it has a source state.
    await pickTo(0, /In progress/, /Closed/);
    expect(transitions()).toEqual({});
    await pickFrom(0, /Open/);
    expect(transitions()).toEqual({ open: ['wip', 'done'] });
    expect(within(rows()[0]).getByTestId('transition-from')).toHaveTextContent('Open');
    expect(within(rows()[0]).getByTestId('transition-to')).toHaveTextContent('In progress, Closed');
    expect(screen.queryByTestId('transition-state-notice')).toBeNull();
  });

  it('two rows with the same source state allow the targets of both', async () => {
    const { transitions } = mount('status', { open: ['wip', ''], wip: ['done'] });
    add();
    await pickTo(2, /Closed/);
    await pickFrom(2, /Open/);
    expect(transitions()).toEqual({ open: ['wip', 'done', ''], wip: ['done'] });
    expect(rows()).toHaveLength(3);
    // Each row still says only its own part, so removing one takes that part back.
    fireEvent.click(within(rows()[2]).getByRole('button', { name: words('engine.studio.rules.delete') }));
    expect(transitions()).toEqual({ open: ['wip', ''], wip: ['done'] });
  });

  it('a stored state that is no option is shown, pointed out, and kept until the author changes it', async () => {
    const { transitions } = mount('status', { open: ['Closed', 'gone'], legacy: ['open'] });
    expect(within(rows()[1]).getByTestId('transition-from')).toHaveTextContent('legacy');
    const notices = screen.getAllByTestId('transition-state-notice');
    expect(notices).toHaveLength(3);
    await pickTo(0, /In progress/);
    expect(transitions()).toEqual({ open: ['Closed', 'gone', 'wip'], legacy: ['open'] });
    // `Closed` is an option's label: one click stores the value it stands for.
    fireEvent.click(within(rows()[0]).getByRole('button', { name: 'Use done' }));
    expect(transitions()).toEqual({ open: ['done', 'gone', 'wip'], legacy: ['open'] });
    await pickFrom(1, /In progress/);
    expect(transitions()).toEqual({ open: ['done', 'gone', 'wip'], wip: ['open'] });
  });

  it('picking another status field keeps the rows and points out the states it lacks', async () => {
    const { rules } = mount('phase', { open: ['wip'], paused: ['open'] });
    fireEvent.keyDown(screen.getByTestId('rule-field'), { key: 'ArrowDown' });
    fireEvent.click(within(await screen.findByRole('listbox')).getByRole('option', { name: 'Status (status)' }));
    expect(rules()[0]).toMatchObject({ field: 'status', transitions: { open: ['wip'], paused: ['open'] } });
    expect(within(rows()[0]).getByTestId('transition-from')).toHaveTextContent('Open');
    expect(screen.getAllByTestId('transition-state-notice')).toHaveLength(1);
    expect(within(rows()[1]).getByTestId('transition-state-notice')).toBeInTheDocument();
  });
});

describe('an unfinished row and the rule it belongs to', () => {
  it('stays through a rename of the rule, and does not follow the author to another rule', () => {
    mount('status', { open: ['wip'] }, [
      { type: 'state_machine', name: 'other', message: 'No', field: 'status', initialStates: ['open'], transitions: { open: ['wip'] } },
    ]);
    add();
    expect(rows()).toHaveLength(2);
    fireEvent.change(screen.getByDisplayValue('flow'), { target: { value: 'flow_2' } });
    expect(rows()).toHaveLength(2);
    fireEvent.click(screen.getByText('other'));
    expect(rows()).toHaveLength(1);
  });
});
