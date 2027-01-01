// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46635 — a validation rule that is not complete yet lives in the
 * panel alone, while the page says "Your changes are kept here". The menu,
 * another tab of the object, the close button and a reload used to drop it with
 * no question. Each now asks, and staying keeps the rule.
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

import { ObjectValidationsPanel } from './ObjectValidationsPanel';
import { useObjectDesignerTab } from './objectDesignerTabs';
import { confirmUnsavedLeave, registerUnsavedEdits } from '../../chrome/unsavedEdits';
import { t } from '../metadata-admin/i18n';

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

function ObjectPage() {
  const tab = useObjectDesignerTab(NO_TOOLS);
  const [draft, setDraft] = React.useState<Record<string, unknown>>({
    name: 'invoice',
    fields: { name: { type: 'text', label: 'Name' }, amount: { type: 'number', label: 'Amount' } },
    validations: [],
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
    </>
  );
}

function openRules() {
  window.history.replaceState(null, '', '/object');
  closed.mockClear();
  render(
    <MemoryRouter initialEntries={['/object?tab=validations']}>
      <Routes>
        <Route path="/object" element={<ObjectPage />} />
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
