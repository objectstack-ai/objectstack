// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46635 — a validation rule that is not complete yet lives in the
 * panel alone, while the page says "Your changes are kept here". The menu,
 * another tab of the object, the close button and a reload used to drop it with
 * no question. Each now asks, and staying keeps the rule. So does an edit of a
 * saved state machine that waits for a starting state, and a new action on the
 * Actions tab that waits for its target.
 *
 * The tab state is the object designer's own (`useObjectDesignerTab`), and the
 * link guard, the close button's guard and `beforeunload` are the shell's.
 */

// First loads of the source's dynamic imports, paid here at collection (`check:test-source-alias`).
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@object-ui/core';
import '@object-ui/plugin-editor';
import '@objectstack/spec/kernel';
import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';

import { ObjectActionsPanel } from './ObjectActionsPanel';
import { ObjectValidationsPanel } from './ObjectValidationsPanel';
import { useObjectDesignerTab } from './objectDesignerTabs';
import { confirmUnsavedLeave, registerUnsavedEdits } from '../../chrome/unsavedEdits';
import { registerMetadataDefaultInspector } from '../metadata-admin/default-inspector-registry';
import { t } from '../metadata-admin/i18n';

// The pane with the Delete button is drawn only beside a registered action editor.
registerMetadataDefaultInspector('action', () => null);

const QUESTION = t('engine.edit.unsavedLeaveConfirm', 'en');
const NO_TOOLS: never[] = [];

// This jsdom environment ships no window.confirm — install a mock outright.
let ask: ReturnType<typeof vi.fn>;
beforeEach(() => {
  ask = vi.fn(() => false);
  window.confirm = ask as unknown as typeof window.confirm;
});
afterEach(() => cleanup());

const closed = vi.fn();

/** Saved, and not run on Create: ticking Create makes it owe a starting state. */
const MACHINE = {
  type: 'state_machine',
  name: 'status_flow',
  message: 'Not allowed.',
  field: 'status',
  events: ['update'],
  transitions: { open: ['closed'], closed: [] },
};

function ObjectPage({ validations }: { validations: unknown[] }) {
  const tab = useObjectDesignerTab(NO_TOOLS);
  const [draft, setDraft] = React.useState<Record<string, unknown>>({
    name: 'invoice',
    fields: {
      name: { type: 'text', label: 'Name' },
      amount: { type: 'number', label: 'Amount' },
      status: { type: 'select', label: 'Status', options: [{ value: 'open', label: 'Open' }, { value: 'closed', label: 'Closed' }] },
    },
    validations,
  });
  return (
    <>
      <Link to="/flows">Flows</Link>
      <button type="button" onClick={() => confirmUnsavedLeave(closed)}>Close</button>
      <button type="button" onClick={() => tab.selectView('grid')}>Records</button>
      <button type="button" onClick={() => tab.selectView('rules')}>Validations</button>
      <output data-testid="view">{tab.location.view}</output>
      {tab.location.view === 'rules' && (
        <ObjectValidationsPanel draft={draft} onPatch={(p) => setDraft((d) => ({ ...d, ...p }))} />
      )}
      {tab.location.view === 'actions' && (
        <ObjectActionsPanel draft={draft} onPatch={(p) => setDraft((d) => ({ ...d, ...p }))} />
      )}
    </>
  );
}

function openRules(validations: unknown[] = [], tab = 'validations') {
  window.history.replaceState(null, '', `/object?tab=${tab}`);
  closed.mockClear();
  render(
    <MemoryRouter initialEntries={[`/object?tab=${tab}`]}>
      <Routes>
        <Route path="/object" element={<ObjectPage validations={validations} />} />
        <Route path="/flows" element={<output data-testid="flows-landed" />} />
      </Routes>
    </MemoryRouter>,
  );
}

/** The card's repro: New, "Reject when", and no condition yet. */
function addHalfRule() {
  fireEvent.click(screen.getByTestId('rules-empty-new'));
  fireEvent.click(screen.getByTestId('rule-preset-reject_when'));
  expect(screen.getByTestId('rule-held')).toBeInTheDocument();
}

const reloadAsks = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));

describe('a validation rule that is not complete yet is asked about before it is dropped', () => {
  it('another tab: stays on Cancel with the rule, goes on OK', () => {
    openRules();
    addHalfRule();
    fireEvent.click(screen.getByText('Records'));
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask).toHaveBeenCalledWith(QUESTION);
    expect(screen.getByTestId('rule-held')).toBeInTheDocument();

    ask.mockReturnValueOnce(true);
    fireEvent.click(screen.getByText('Records'));
    expect(screen.getByTestId('view')).toHaveTextContent('grid');
    // The rule is gone, so nothing asks any more.
    expect(reloadAsks()).toBe(false);
  });

  it('a menu entry, the close button and a reload', () => {
    openRules();
    addHalfRule();
    fireEvent.click(screen.getByText('Flows'));
    expect(ask).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('rule-held')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Close'));
    expect(ask).toHaveBeenCalledTimes(2);
    expect(closed).not.toHaveBeenCalled();
    expect(reloadAsks()).toBe(true);
  });

  it('the tab already open asks nothing', () => {
    openRules();
    addHalfRule();
    fireEvent.click(screen.getByText('Validations'));
    expect(ask).not.toHaveBeenCalled();
  });
});

describe('the other edits a tab alone holds are asked about too', () => {
  it('an edit of a saved state machine that waits for a starting state', () => {
    openRules([MACHINE]);
    expect(reloadAsks()).toBe(false);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Create' }));
    expect(screen.getByTestId('rule-held')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Records'));
    expect(ask).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('rule-held')).toBeInTheDocument();
  });

  it('a new action that waits for its target, until it is deleted', () => {
    openRules([], 'actions');
    fireEvent.click(screen.getByTestId('actions-empty-new'));
    fireEvent.click(screen.getByTestId('action-preset-open_url'));
    expect(screen.getByTestId('action-not-saved')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Records'));
    fireEvent.click(screen.getByText('Flows'));
    expect(ask).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('action-not-saved')).toBeInTheDocument();
    expect(reloadAsks()).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(reloadAsks()).toBe(false);
  });
});

describe('a tab switch asks nothing when nothing would be lost', () => {
  it('no rule is waiting', () => {
    openRules();
    fireEvent.click(screen.getByText('Records'));
    expect(ask).not.toHaveBeenCalled();
    expect(screen.getByTestId('view')).toHaveTextContent('grid');
  });

  it('the object holds edits of its own, which its tabs keep', () => {
    openRules();
    const release = registerUnsavedEdits('the object page');
    fireEvent.click(screen.getByText('Records'));
    release();
    expect(ask).not.toHaveBeenCalled();
    expect(screen.getByTestId('view')).toHaveTextContent('grid');
  });
});
