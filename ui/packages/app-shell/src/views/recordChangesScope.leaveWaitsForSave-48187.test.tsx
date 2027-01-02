// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#48187 — a way out of a record over a save whose answer is not
 * known yet waits for it. A value the server refuses then is asked about while
 * its field is still on the screen, and one that lands lets the way out go on.
 * And a way out of the panel asks about the panel's own value, whatever the
 * page under it holds.
 */

import * as React from 'react';
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BrowserRouter, Link, MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import '@testing-library/jest-dom';
// Reached through a dynamic import: pay its load at collection, never inside a
// case's clocked window (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import '@objectstack/metadata-core';
import '@object-ui/i18n/namespaces/studio';
import { useReportRecordChanges } from '@object-ui/react';

import { RecordChangesScope } from './RecordChangesScope';
import { RecordDrawerContext } from './recordDrawerContext';
import { RecordPageDrawerHost, leaveRecordPage } from './recordDrawerStack';

const OBJECTS = [{ name: 'crm_lead', label: 'Lead' }, { name: 'crm_task', label: 'Task' }];
const ask = vi.fn(() => false);

beforeEach(() => {
  vi.useFakeTimers();
  ask.mockReset();
  ask.mockReturnValue(false);
  vi.stubGlobal('confirm', ask);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const pass = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

/** A field edited in place: what it holds follows the buttons that stand for the user and the server. */
function Field({ name }: { name: string }) {
  const [state, setState] = React.useState<'stored' | 'unsaved' | 'saving'>('stored');
  useReportRecordChanges({ unsaved: state !== 'stored', saving: state === 'saving' });
  const drawer = React.useContext(RecordDrawerContext);
  return (
    <div data-testid={`record ${name}`}>
      <button type="button" onClick={() => setState('unsaved')}>{`type in ${name}`}</button>
      <button type="button" onClick={() => setState('saving')}>{`send ${name}`}</button>
      <button type="button" onClick={() => setState('unsaved')}>{`refuse ${name}`}</button>
      <button type="button" onClick={() => setState('stored')}>{`accept ${name}`}</button>
      <button type="button" onClick={() => drawer?.open('crm_task', `${name}-T`)}>{`task of ${name}`}</button>
    </div>
  );
}

function PageOut() {
  const navigate = useNavigate();
  return (
    <>
      <button type="button" onClick={() => leaveRecordPage(() => navigate('/list'), '/list')}>leave the page</button>
      <Link to="/elsewhere" state={{ via: 'link' }}>elsewhere</Link>
      <Link to="/record/L1">to the record</Link>
      <Link to="/record/L1?tab=notes">same page, another tab</Link>
      <output data-testid="address">{useLocation().pathname}</output>
    </>
  );
}

const record = (name: string) => (
  <RecordChangesScope unsavedMessage={`Leave ${name}?`}><Field name={name} /></RecordChangesScope>
);

const InMemory = ({ children }: { children?: React.ReactNode }) => (
  <MemoryRouter initialEntries={['/record/L1']}>{children}</MemoryRouter>
);

function openPage(Router: React.ComponentType<{ children?: React.ReactNode }> = InMemory) {
  render(
    <Router>
      <RecordPageDrawerHost
        appName="crm"
        objects={OBJECTS}
        pageObjectName="crm_lead"
        pageRecordId="L1"
        pageTitle="Mira"
        renderRecord={(level) => record(level.recordId)}
      >
        {record('L1')}
      </RecordPageDrawerHost>
      <PageOut />
    </Router>,
  );
}
const press = (name: string) => fireEvent.click(screen.getByText(name));
const address = () => screen.getByTestId('address').textContent;
const pane = () => screen.queryByTestId('record L1-T');
const closePane = () => fireEvent.click(screen.getAllByRole('button', { name: 'Close' })[0]);

async function openPane() {
  openPage();
  press('task of L1');
  await pass();
  expect(pane()).toBeInTheDocument();
}

describe('objectstack#48187 — the panel, over a save under way', () => {
  it('stays until the refusal is there, then asks: Cancel keeps the value, OK closes', async () => {
    await openPane();
    press('send L1-T');
    closePane();
    await pass(500);
    expect(pane()).toBeInTheDocument();
    expect(ask).not.toHaveBeenCalled();

    press('refuse L1-T');
    await pass();
    expect(ask.mock.calls).toEqual([['Leave L1-T?']]);
    expect(pane()).toBeInTheDocument();

    ask.mockReturnValue(true);
    closePane();
    await pass();
    expect(pane()).toBeNull();
  });

  it('closes without a question once the save has landed', async () => {
    await openPane();
    press('send L1-T');
    closePane();
    press('accept L1-T');
    await pass();
    expect(ask).not.toHaveBeenCalled();
    expect(pane()).toBeNull();
  });

  it('asks when the save does not answer', async () => {
    await openPane();
    press('send L1-T');
    closePane();
    await pass(10_000);
    expect(ask.mock.calls).toEqual([['Leave L1-T?']]);
    expect(pane()).toBeInTheDocument();
  });

  it('does not wait for a save of the page under it, which stays', async () => {
    await openPane();
    press('send L1');
    closePane();
    await pass();
    expect(pane()).toBeNull();
  });
});

describe('objectstack#48187 — the full record page, over a save under way', () => {
  it('stays on a refusal and asks, and goes once the save has landed', async () => {
    openPage();
    press('send L1');
    press('leave the page');
    press('refuse L1');
    await pass();
    expect(ask.mock.calls).toEqual([['Leave L1?']]);
    expect(address()).toBe('/record/L1');

    press('send L1');
    press('leave the page');
    press('accept L1');
    await pass();
    expect(ask).toHaveBeenCalledTimes(1);
    expect(address()).toBe('/list');
  });

  it('goes nowhere once the user has left for another address meanwhile', async () => {
    window.history.replaceState(null, '', '/record/L1');
    openPage(BrowserRouter);
    press('send L1');
    press('leave the page');
    press('elsewhere');
    press('accept L1');
    await pass();
    expect(address()).toBe('/elsewhere');
    window.history.replaceState(null, '', '/');
  });
});

describe('objectstack#48187 — unsaved values in the page and in the panel over it', () => {
  it("asks about the panel's own value, and keeps both on Cancel", async () => {
    openPage();
    press('type in L1');
    press('task of L1');
    await pass();
    press('type in L1-T');
    closePane();
    await pass();
    expect(ask.mock.calls).toEqual([['Leave L1-T?']]);
    expect(pane()).toBeInTheDocument();
  });

  it("asks nothing about the page's value, also one typed after the panel opened", async () => {
    await openPane();
    press('type in L1');
    closePane();
    await pass();
    expect(ask).not.toHaveBeenCalled();
    expect(pane()).toBeNull();
  });
});

/**
 * objectstack#48452 — the same page, left by a plain link and by the browser's
 * own Back and Forward. Real timers: jsdom moves the history in a task.
 */
describe('objectstack#48452 — a plain link, Back and Forward over a save under way', () => {
  const at = (path: string) => waitFor(() => expect(address()).toBe(path));
  const asked = (times: number) => waitFor(() => expect(ask).toHaveBeenCalledTimes(times));
  /** The document was sent `steps` back to the page's entry, and is there. */
  const held = (go: { mock: { calls: unknown[][] } }, steps: number) => waitFor(() => {
    expect(go.mock.calls.at(-1)).toEqual([steps]);
    expect(window.location.pathname).toBe('/record/L1');
  });

  async function openOverList() {
    vi.useRealTimers();
    window.history.replaceState(null, '', '/list');
    openPage(BrowserRouter);
    press('to the record');
    await at('/record/L1');
    return vi.spyOn(window.history, 'go');
  }
  afterEach(() => {
    vi.restoreAllMocks();
    window.history.replaceState(null, '', '/');
  });

  it('holds a link until the refusal is there, then asks: Cancel stays, OK follows it once', async () => {
    await openOverList();
    press('send L1');
    press('elsewhere');
    expect(address()).toBe('/record/L1');
    expect(ask).not.toHaveBeenCalled();
    press('refuse L1');
    await asked(1);
    expect(ask).toHaveBeenCalledWith('Leave L1?');
    expect(address()).toBe('/record/L1');

    ask.mockReturnValue(true);
    press('send L1');
    press('elsewhere');
    press('refuse L1');
    await at('/elsewhere');
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("follows the link without a question once the save has landed, with the link's own state", async () => {
    await openOverList();
    press('send L1');
    press('elsewhere');
    expect(address()).toBe('/record/L1');
    press('accept L1');
    await at('/elsewhere');
    expect(ask).not.toHaveBeenCalled();
    expect(window.history.state.usr).toEqual({ via: 'link' });
  });

  it('holds Back until the refusal is there, then asks: Cancel stays, OK goes back', async () => {
    const go = await openOverList();
    const entry = window.history.state;
    press('send L1');
    window.history.back();
    await held(go, 1);
    expect(window.history.state).toEqual(entry);
    expect(address()).toBe('/record/L1');
    expect(ask).not.toHaveBeenCalled();
    press('refuse L1');
    await asked(1);
    expect(ask).toHaveBeenCalledWith('Leave L1?');
    expect(go).toHaveBeenCalledTimes(1);
    expect(address()).toBe('/record/L1');

    ask.mockReturnValue(true);
    press('send L1');
    window.history.back();
    await waitFor(() => expect(go).toHaveBeenCalledTimes(2));
    await held(go, 1);
    press('refuse L1');
    await at('/list');
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('goes back without a question once the save has landed', async () => {
    const go = await openOverList();
    press('send L1');
    window.history.back();
    await held(go, 1);
    press('accept L1');
    await at('/list');
    expect(ask).not.toHaveBeenCalled();
  });

  it('holds Forward the same way, and the last one pressed is the one that goes on', async () => {
    const go = await openOverList();
    press('elsewhere');
    window.history.back();
    await at('/record/L1');
    press('send L1');
    window.history.forward();
    await held(go, -1);
    window.history.back();
    await held(go, 1);
    expect(address()).toBe('/record/L1');
    press('accept L1');
    await at('/list');
  });

  it('lets a link to the page shown through, and a Back once the save is over', async () => {
    const go = await openOverList();
    press('send L1');
    press('same page, another tab');
    expect(window.location.search).toBe('?tab=notes');
    press('accept L1');
    window.history.back();
    await waitFor(() => expect(window.location.search).toBe(''));
    window.history.back();
    await at('/list');
    expect(go).not.toHaveBeenCalled();
  });
});
