// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#48028 — the panel a related record opens over a record page, and
 * a lookup chip that swaps the record of the panel beside a list: a value that
 * is still unsaved when the press has ended is asked about once, and Cancel
 * keeps the panel on its record. What the page under the panel holds is not
 * lost by closing the panel, so it is not asked about.
 */

import * as React from 'react';
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import '@testing-library/jest-dom';
// Reached through a dynamic import: pay its load at collection, never inside a
// case's clocked window (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import '@objectstack/metadata-core';
import '@object-ui/i18n/namespaces/studio';

import { RecordPageDrawerHost } from './recordDrawerStack';
import { RecordDrawerContext } from './recordDrawerContext';
import { useObjectViewRecordNavigation } from './objectViewRecordNavigation';
import { registerUnsavedEdits } from '../chrome/unsavedEdits';

const OBJECTS = [{ name: 'crm_lead', label: 'Lead' }, { name: 'crm_task', label: 'Task' }];
const ask = vi.fn(() => false);
let releases: Array<() => void> = [];
const hold = (message: string, inPane = true) => {
  releases.push(registerUnsavedEdits(message, { inPane }));
};

beforeEach(() => {
  ask.mockReset();
  ask.mockReturnValue(false);
  vi.stubGlobal('confirm', ask);
});
afterEach(() => {
  cleanup();
  for (const release of releases) release();
  releases = [];
  vi.unstubAllGlobals();
});

/** The one macrotask a way out waits for. */
const pressEnded = () => act(async () => {
  // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- yields the one macrotask the question waits for
  await new Promise((settle) => setTimeout(settle, 0));
});

/** A record: it opens a task as its related list does. */
function Body({ name }: { name: string }) {
  const drawer = React.useContext(RecordDrawerContext);
  return <button type="button" onClick={() => drawer?.open('crm_task', `${name}-T`)}>{`task of ${name}`}</button>;
}

function Address() {
  return <output data-testid="address">{useLocation().pathname}</output>;
}

async function openPanel(pageHoldsEdits = false) {
  render(
    <MemoryRouter initialEntries={['/apps/crm/crm_lead/record/L1']}>
      <RecordPageDrawerHost
        appName="crm"
        objects={OBJECTS}
        pageObjectName="crm_lead"
        pageRecordId="L1"
        pageTitle="Mira"
        renderRecord={(level) => <Body name={level.recordId} />}
      >
        <Body name="L1" />
      </RecordPageDrawerHost>
      <Address />
    </MemoryRouter>,
  );
  if (pageHoldsEdits) hold('the page', false);
  fireEvent.click(screen.getByText('task of L1'));
  await waitFor(() => expect(screen.getByText('task of L1-T')).toBeInTheDocument());
  expect(ask).not.toHaveBeenCalled();
}
const closeButton = () => screen.getAllByRole('button', { name: 'Close' })[0];

describe('objectstack#48028 — the panel over a record page', () => {
  it('✕ asks about what the panel still holds: Cancel keeps it, OK closes it', async () => {
    await openPanel();
    hold('the panel');
    fireEvent.click(closeButton());
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
    expect(screen.getByText('task of L1-T')).toBeInTheDocument();

    ask.mockReturnValue(true);
    fireEvent.click(closeButton());
    await waitFor(() => expect(screen.queryByText('task of L1-T')).toBeNull());
  });

  it('a record opened one level down asks too, and Cancel keeps the level', async () => {
    await openPanel();
    hold('the panel');
    fireEvent.click(screen.getByText('task of L1-T'));
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('task of L1-T-T')).toBeNull();
    expect(screen.getByText('task of L1-T')).toBeInTheDocument();
  });

  it('✕ asks nothing about the edits of the page under it, which stay', async () => {
    await openPanel(true);
    fireEvent.click(closeButton());
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- the press must be over to prove that nothing was asked
    await pressEnded();
    expect(ask).not.toHaveBeenCalled();
    expect(screen.queryByText('task of L1-T')).toBeNull();
  });

  it('Open as full page leaves that page too, so it asks about its edits', async () => {
    await openPanel(true);
    const openAsPage = () => fireEvent.click(screen.getByRole('button', { name: 'Open as full page' }));
    openAsPage();
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('address').textContent).toBe('/apps/crm/crm_lead/record/L1');
    expect(screen.getByText('task of L1-T')).toBeInTheDocument();

    ask.mockReturnValue(true);
    openAsPage();
    await waitFor(() => expect(screen.getByTestId('address').textContent).toBe('/apps/crm/crm_task/record/L1-T'));
    expect(ask).toHaveBeenCalledTimes(2);
  });
});

describe('objectstack#48028 — a lookup chip while the panel is open', () => {
  function useList() {
    const [searchParams, setSearchParams] = useSearchParams();
    const location = useLocation();
    const navigate = useNavigate();
    const nav = useObjectViewRecordNavigation({
      activeView: { id: 'all', name: 'all', label: 'All leads' } as never,
      objectDef: { name: 'crm_lead', label: 'Lead', fields: {} } as never,
      objects: OBJECTS as never,
      appName: 'crm',
      viewId: undefined,
      searchParams,
      setSearchParams,
      location,
      navigate,
      routerRootHref: '/',
      servedViews: { views: [], objects: [] } as never,
      viewLabel: (_object: string, _view: string, fallback: string) => fallback,
      unlabelledViewText: 'Untitled view',
      language: 'en',
      phone: false,
    });
    return { nav, search: location.search };
  }

  it.each([
    ['crm_task', 't7', '?recordId=t7&recordObject=crm_task'],
    ['crm_lead', 'r2', '?recordId=r2'],
  ])('a %s: Cancel keeps the record shown, OK swaps it', async (object, id, swapped) => {
    const { result } = renderHook(useList, {
      wrapper: ({ children }: { children: React.ReactNode }) => <MemoryRouter initialEntries={['/apps/crm/crm_lead?recordId=r1']}>{children}</MemoryRouter>,
    });
    hold('the panel');
    act(() => result.current.nav.handleOpenReferencedRecord(object, id));
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
    expect(result.current.search).toBe('?recordId=r1');

    ask.mockReturnValue(true);
    act(() => result.current.nav.handleOpenReferencedRecord(object, id));
    await waitFor(() => expect(result.current.search).toBe(swapped));
  });

  it("a click on the chip's link, answered with OK, asks no second time", async () => {
    ask.mockReturnValue(true);
    function Chip() {
      const { nav, search } = useList();
      return (
        <>
          <a
            href={nav.listRecordActions.recordHref?.('crm_task', 't7') ?? undefined}
            onClick={(e) => {
              e.preventDefault();
              nav.handleOpenReferencedRecord('crm_task', 't7');
            }}
          >
            chip
          </a>
          <output data-testid="search">{search}</output>
        </>
      );
    }
    render(<MemoryRouter initialEntries={['/apps/crm/crm_lead?recordId=r1']}><Chip /></MemoryRouter>);
    hold('the panel');
    fireEvent.click(screen.getByText('chip'));
    await waitFor(() => expect(screen.getByTestId('search').textContent).toBe('?recordId=t7&recordObject=crm_task'));
    expect(ask).toHaveBeenCalledTimes(1);
  });
});
