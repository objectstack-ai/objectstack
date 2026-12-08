// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#40228 — a page address (`?runAction=NAME`) opens the page's
 * button whose inline action is named NAME once the page has drawn it, as a
 * press would (here: the param dialog of an `api` action with params); the
 * name leaves the address, so Back and a re-render do not open it again; an
 * unknown, hidden or disabled button opens nothing and the address is left
 * as it was.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation, useNavigate } from 'react-router-dom';
import { useEffect } from 'react';

import { PageActionAddressContext } from '@object-ui/components';
import { ActionProvider, SchemaRenderer } from '@object-ui/react';
import { usePageActionAddress } from '../pageActionAddress';

const collect = vi.fn(async () => null);

function button(name: string | undefined, extra: Record<string, unknown> = {}) {
  return {
    type: 'element:button',
    ...extra,
    properties: {
      label: 'Create organization',
      ...(extra.disabled ? { disabled: true } : {}),
      action: {
        type: 'api',
        ...(name ? { name } : {}),
        label: 'Create organization',
        target: '/api/v1/example/create',
        method: 'POST',
        params: [{ name: 'name', label: 'Name', type: 'text', required: true }],
      },
    },
  };
}

let navigateRef: ReturnType<typeof useNavigate> | null = null;

function Probe() {
  const location = useLocation();
  navigateRef = useNavigate();
  return <div data-testid="location">{`${location.pathname}${location.search}`}</div>;
}

function Page({ nodes, provide = true }: { nodes: Array<Record<string, unknown>>; provide?: boolean }) {
  const address = usePageActionAddress();
  const body = (
    <ActionProvider onParamCollection={collect}>
      {nodes.map((node, i) => (
        <SchemaRenderer key={i} schema={node as never} />
      ))}
    </ActionProvider>
  );
  return provide ? <PageActionAddressContext.Provider value={address}>{body}</PageActionAddressContext.Provider> : body;
}

function renderAt(entries: string[], nodes: Array<Record<string, unknown>>, provide = true) {
  return render(
    <MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
      <Routes>
        <Route path="/page" element={<Page nodes={nodes} provide={provide} />} />
        <Route path="*" element={null} />
      </Routes>
      <Probe />
    </MemoryRouter>,
  );
}

const settle = () => act(() => new Promise((r) => setTimeout(r, 30)));

beforeEach(() => {
  collect.mockClear();
  navigateRef = null;
});

describe('page action address — opens once', () => {
  it('opens the named button once and removes the name from the address', async () => {
    renderAt(['/page?runAction=create_organization&keep=1'], [button('create_organization')]);
    await waitFor(() => expect(collect).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/page?keep=1'));
    await settle();
    expect(collect).toHaveBeenCalledTimes(1);
  });

  it('two buttons of the same name: only one opens', async () => {
    renderAt(['/page?runAction=create_organization'], [button('create_organization'), button('create_organization')]);
    await waitFor(() => expect(collect).toHaveBeenCalledTimes(1));
    await settle();
    expect(collect).toHaveBeenCalledTimes(1);
  });

  it('Back and forward again do not reopen it', async () => {
    renderAt(['/before', '/page?runAction=create_organization'], [button('create_organization')]);
    await waitFor(() => expect(collect).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/page'));
    act(() => navigateRef!(-1));
    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/before'));
    act(() => navigateRef!(1));
    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/page'));
    await settle();
    expect(collect).toHaveBeenCalledTimes(1);
  });

  it('strips the name again when a navigation from an older address brings it back', async () => {
    function Rewriter() {
      const navigate = useNavigate();
      // The shell's alias-to-one-address hop writes the search it arrived with.
      useEffect(() => {
        navigate('/page?runAction=create_organization', { replace: true });
      }, [navigate]);
      return null;
    }
    render(
      <MemoryRouter initialEntries={['/page?runAction=create_organization']}>
        <Routes>
          <Route path="/page" element={<Page nodes={[button('create_organization')]} />} />
        </Routes>
        <Rewriter />
        <Probe />
      </MemoryRouter>,
    );
    await waitFor(() => expect(collect).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/page'));
    await settle();
    expect(collect).toHaveBeenCalledTimes(1);
  });
});

describe('page action address — opens nothing', () => {
  it.each([
    ['an unknown name', [button('create_organization')], '?runAction=delete_everything'],
    ['an unnamed action', [button(undefined)], '?runAction=create_organization'],
    ['a hidden button', [button('create_organization', { visibleWhen: 'false' })], '?runAction=create_organization'],
    ['a disabled button', [button('create_organization', { disabled: true })], '?runAction=create_organization'],
  ])('%s: nothing opens and the address is left as it was', async (_label, nodes, search) => {
    renderAt([`/page${search}`], nodes as Array<Record<string, unknown>>);
    await settle();
    expect(collect).not.toHaveBeenCalled();
    expect(screen.getByTestId('location').textContent).toBe(`/page${search}`);
    expect(screen.queryByRole('alert')).toBeNull();
    // The hidden button is not drawn at all: that is why it cannot answer.
    if (_label === 'a hidden button') expect(screen.queryByRole('button')).toBeNull();
  });

  it('a page address without the key opens nothing', async () => {
    renderAt(['/page'], [button('create_organization')]);
    await settle();
    expect(collect).not.toHaveBeenCalled();
  });

  it('a button outside a page route does not read the address', async () => {
    renderAt(['/page?runAction=create_organization'], [button('create_organization')], false);
    await settle();
    expect(collect).not.toHaveBeenCalled();
  });
});
