// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#40228 — a page address (`?runAction=NAME`) opens the page's
 * button whose inline action is named NAME once the page has drawn it: its
 * param dialog or its confirmation. The address opens, it never runs: an
 * action that would not ask first answers nothing. The request belongs to the
 * address: each navigation that is not a replace carries its own, a claim
 * strips only the request claimed, and Back / a re-render / a reload do not
 * reopen it. Unknown, hidden or disabled buttons open nothing and leave the
 * address as it was.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useEffect, type ReactElement } from 'react';

import { PageActionAddressContext } from '@object-ui/components';
import { ActionProvider, PredicateScopeProvider, SchemaRenderer } from '@object-ui/react';
import { usePageActionAddress } from '../pageActionAddress';

const collect = vi.fn(async () => null);
const confirm = vi.fn(async () => false);
const apiRun = vi.fn(async () => ({ success: true }));

type Extra = { disabled?: boolean; visibleWhen?: string; action?: Record<string, unknown> };

function button(name: string | undefined, extra: Extra = {}) {
  return {
    type: 'element:button',
    ...(extra.visibleWhen ? { visibleWhen: extra.visibleWhen } : {}),
    properties: {
      label: `Button ${name ?? 'unnamed'}`,
      ...(extra.disabled ? { disabled: true } : {}),
      action: {
        type: 'api',
        ...(name ? { name } : {}),
        label: 'Create organization',
        target: '/api/v1/example/create',
        method: 'POST',
        params: [{ name: 'name', label: 'Name', type: 'text', required: true }],
        ...extra.action,
      },
    },
  };
}

let navigateRef: ReturnType<typeof useNavigate> | null = null;

function Probe() {
  const location = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    navigateRef = navigate;
  }, [navigate]);
  return <div data-testid="location">{`${location.pathname}${location.search}`}</div>;
}

type Nodes = Array<Record<string, unknown>>;

/** One `PageView`-like element for every `/page/:name`, as the console's page route reuses one. */
function Page({ nodesFor, provide = true }: { nodesFor: (page: string) => Nodes; provide?: boolean }) {
  const { name = '' } = useParams<{ name: string }>();
  const address = usePageActionAddress();
  const body = (
    <PredicateScopeProvider scope={{ user: { id: 'u1', role: 'member' } }}>
      <ActionProvider onParamCollection={collect} onConfirm={confirm} handlers={{ api: apiRun }}>
        {nodesFor(name).map((node, i) => (
          <SchemaRenderer key={`${name}-${i}`} schema={node as never} />
        ))}
      </ActionProvider>
    </PredicateScopeProvider>
  );
  return provide ? <PageActionAddressContext.Provider value={address}>{body}</PageActionAddressContext.Provider> : body;
}

function renderAt(entries: string[], nodes: Nodes | ((page: string) => Nodes), provide = true, extra?: ReactElement) {
  const nodesFor = typeof nodes === 'function' ? nodes : () => nodes;
  return render(
    <MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
      <Routes>
        <Route path="/page/:name" element={<Page nodesFor={nodesFor} provide={provide} />} />
        <Route path="*" element={null} />
      </Routes>
      {extra}
      <Probe />
    </MemoryRouter>,
  );
}

const settle = () => act(() => new Promise((r) => setTimeout(r, 30)));
const locationText = () => screen.getByTestId('location').textContent;

beforeEach(() => {
  collect.mockClear();
  confirm.mockClear();
  apiRun.mockClear();
  navigateRef = null;
});

describe('page action address — opens once', () => {
  it('opens the named button once and removes the name from the address', async () => {
    renderAt(['/page/a?runAction=create_organization&keep=1'], [button('create_organization')]);
    await waitFor(() => expect(collect).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(locationText()).toBe('/page/a?keep=1'));
    await settle();
    expect(collect).toHaveBeenCalledTimes(1);
    expect(apiRun).not.toHaveBeenCalled();
  });

  it('opens the confirmation of a param-less action that declares confirmText, and runs nothing when it is cancelled', async () => {
    renderAt(['/page/a?runAction=archive'], [button('archive', { action: { params: undefined, confirmText: 'Archive it?' } })]);
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    await settle();
    expect(apiRun).not.toHaveBeenCalled();
    expect(locationText()).toBe('/page/a');
  });

  it('two buttons of the same name: only one opens', async () => {
    renderAt(['/page/a?runAction=create_organization'], [button('create_organization'), button('create_organization')]);
    await waitFor(() => expect(collect).toHaveBeenCalledTimes(1));
    await settle();
    expect(collect).toHaveBeenCalledTimes(1);
  });

  it('Back and forward again do not reopen it', async () => {
    renderAt(['/before', '/page/a?runAction=create_organization'], [button('create_organization')]);
    await waitFor(() => expect(collect).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(locationText()).toBe('/page/a'));
    act(() => navigateRef!(-1));
    await waitFor(() => expect(locationText()).toBe('/before'));
    act(() => navigateRef!(1));
    await waitFor(() => expect(locationText()).toBe('/page/a'));
    await settle();
    expect(collect).toHaveBeenCalledTimes(1);
  });

  it('strips the claimed name again when a replace from an older address brings it back', async () => {
    function Rewriter() {
      const navigate = useNavigate();
      // The shell's alias-to-one-address hop writes the search it arrived with.
      useEffect(() => {
        navigate('/page/a?runAction=create_organization', { replace: true });
      }, [navigate]);
      return null;
    }
    renderAt(['/page/a?runAction=create_organization'], [button('create_organization')], true, <Rewriter />);
    await waitFor(() => expect(collect).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(locationText()).toBe('/page/a'));
    await settle();
    expect(collect).toHaveBeenCalledTimes(1);
  });
});

describe('page action address — the request belongs to the address', () => {
  it('an in-app push to another page with a request opens it there (one page element reused)', async () => {
    renderAt(['/page/a'], (page) => (page === 'b' ? [button('x')] : [button('create_organization')]));
    await settle();
    expect(collect).not.toHaveBeenCalled();
    act(() => navigateRef!('/page/b?runAction=x'));
    await waitFor(() => expect(collect).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(locationText()).toBe('/page/b'));
  });

  it('a second request after one claim opens again, and only the claimed request is stripped', async () => {
    renderAt(['/page/a?runAction=create_organization'], [button('create_organization')]);
    await waitFor(() => expect(collect).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(locationText()).toBe('/page/a'));
    act(() => navigateRef!('/page/a?runAction=create_organization&second=1'));
    await waitFor(() => expect(collect).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(locationText()).toBe('/page/a?second=1'));
    await settle();
    expect(collect).toHaveBeenCalledTimes(2);
  });

  it("an unanswered request on one page is dropped by a push: the next page's button of that name does not open", async () => {
    renderAt(['/page/a?runAction=x'], (page) => (page === 'b' ? [button('x')] : [button('other')]));
    await settle();
    expect(collect).not.toHaveBeenCalled();
    expect(locationText()).toBe('/page/a?runAction=x');
    act(() => navigateRef!('/page/b'));
    await waitFor(() => expect(locationText()).toBe('/page/b'));
    await settle();
    expect(collect).not.toHaveBeenCalled();
  });
});

describe('page action address — a replace keeps the request only while the address carries it', () => {
  it('an unanswered request is not answered after a replace to an address that names nothing', async () => {
    renderAt(['/page/a?runAction=x'], (page) => (page === 'b' ? [button('x')] : [button('other')]));
    await settle();
    act(() => navigateRef!('/page/b', { replace: true }));
    await waitFor(() => expect(locationText()).toBe('/page/b'));
    await settle();
    expect(collect).not.toHaveBeenCalled();
  });

  it('a name a replace introduces never opens and is never stripped', async () => {
    renderAt(['/page/a'], [button('x')]);
    await settle();
    act(() => navigateRef!('/page/a?runAction=x', { replace: true }));
    await waitFor(() => expect(locationText()).toBe('/page/a?runAction=x'));
    await settle();
    expect(collect).not.toHaveBeenCalled();
    expect(locationText()).toBe('/page/a?runAction=x');
  });
});

describe('page action address — opens nothing', () => {
  it.each([
    ['an unknown name', [button('create_organization')], '?runAction=delete_everything'],
    ['a name in another case', [button('create_organization')], '?runAction=Create_Organization'],
    ['an unnamed action', [button(undefined)], '?runAction=create_organization'],
    ['a button hidden by a literal predicate', [button('create_organization', { visibleWhen: 'false' })], '?runAction=create_organization'],
    [
      'a button hidden by a predicate on the signed-in user',
      [button('create_organization', { visibleWhen: "current_user.role == 'admin'" })],
      '?runAction=create_organization',
    ],
    ['a disabled button', [button('create_organization', { disabled: true })], '?runAction=create_organization'],
  ])('%s: nothing opens and the address is left as it was', async (label, nodes, search) => {
    renderAt([`/page/a${search}`], nodes as Nodes);
    await settle();
    expect(collect).not.toHaveBeenCalled();
    expect(apiRun).not.toHaveBeenCalled();
    expect(locationText()).toBe(`/page/a${search}`);
    expect(screen.queryByRole('alert')).toBeNull();
    // A hidden button is not drawn at all: that is why it cannot answer.
    if (String(label).startsWith('a button hidden')) expect(screen.queryByRole('button')).toBeNull();
  });

  it('positive control: the same user predicate, admitting the member, opens the dialog', async () => {
    renderAt(['/page/a?runAction=create_organization'], [button('create_organization', { visibleWhen: "current_user.role == 'member'" })]);
    await waitFor(() => expect(collect).toHaveBeenCalledTimes(1));
  });

  it('the address opens, it never runs: a param-less, confirm-less action answers nothing', async () => {
    renderAt(['/page/a?runAction=sync_now'], [button('sync_now', { action: { params: undefined } })]);
    await settle();
    expect(apiRun).not.toHaveBeenCalled();
    expect(collect).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
    expect(locationText()).toBe('/page/a?runAction=sync_now');
    // The button itself still runs when pressed.
    act(() => screen.getByRole('button', { name: 'Button sync_now' }).click());
    await waitFor(() => expect(apiRun).toHaveBeenCalledTimes(1));
  });

  it('a confirmation whose locale map resolves to empty text asks nothing, so it answers nothing', async () => {
    renderAt(['/page/a?runAction=archive'], [button('archive', { action: { params: undefined, confirmText: { en: '' } } })]);
    await settle();
    expect(confirm).not.toHaveBeenCalled();
    expect(apiRun).not.toHaveBeenCalled();
    expect(locationText()).toBe('/page/a?runAction=archive');
  });

  it('an action whose param list is only under actionParams answers nothing: the button does not forward it, so execute would ask nothing', async () => {
    renderAt(['/page/a?runAction=sync_now'], [
      button('sync_now', { action: { params: undefined, actionParams: [{ name: 'name', label: 'Name', type: 'text' }] } }),
    ]);
    await settle();
    expect(collect).not.toHaveBeenCalled();
    expect(apiRun).not.toHaveBeenCalled();
    expect(locationText()).toBe('/page/a?runAction=sync_now');
  });

  it('a page address without the key opens nothing', async () => {
    renderAt(['/page/a'], [button('create_organization')]);
    await settle();
    expect(collect).not.toHaveBeenCalled();
  });

  it('a button outside a page route does not read the address', async () => {
    renderAt(['/page/a?runAction=create_organization'], [button('create_organization')], false);
    await settle();
    expect(collect).not.toHaveBeenCalled();
  });
});
