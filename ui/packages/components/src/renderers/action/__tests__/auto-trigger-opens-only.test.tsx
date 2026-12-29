/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * `autoTrigger` opens, it never runs (`../auto-trigger`, "It opens, it never
 * runs"). The flag stands for an address (the console's list deep link,
 * `?runAction=`), and an address follows the page-address rule
 * (objectstack#40228): it opens a dialog or a confirmation, never runs an
 * action directly.
 *
 * Every row is driven through each renderer that consumes the flag:
 * `action:button` and `action:icon` inline, `action:menu` for a member it
 * receives. What is judged is the payload the renderer would hand to
 * `execute` (`addressOpens` in `../auto-trigger`, over `asksBeforeRunning`
 * from `@object-ui/core`), so one row pins a declaration that looks like it
 * asks but whose payload does not. The param dialog counts only where the
 * runner has a param collection handler to show it.
 */

import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { ComponentRegistry } from '@object-ui/core';
import type { ActionContext, ActionDef, ActionResult, ParamCollectionHandler } from '@object-ui/core';
import { ActionProvider } from '@object-ui/react';
// Module-scope side-effect imports: `action:bar` resolves its members through
// the ComponentRegistry at render time, and the light `dom` project does not
// load the `@object-ui/components` graph.
import '../action-bar';
import '../action-button';
import '../action-icon';
import '../action-menu';
import { toast } from '../../../ui/sonner';

type Handler = Mock<(action: ActionDef, ctx: ActionContext) => Promise<ActionResult>>;
type Member = Record<string, unknown>;

/** The three renderers that receive a flagged `action:bar` member. */
const RENDERERS = ['action:button', 'action:icon', 'action:menu'] as const;
type Renderer = (typeof RENDERERS)[number];

const NEVER = '1 == 2';

let api: Handler;
let onConfirm: Mock<(message: string) => Promise<boolean>>;
let onParamCollection: Mock<ParamCollectionHandler>;

beforeEach(() => {
  api = vi.fn(async () => ({ success: true }));
  onConfirm = vi.fn(async () => true);
  onParamCollection = vi.fn(async () => ({ title: 'collected' }));
});

afterEach(() => {
  vi.restoreAllMocks();
});

const flush = () => new Promise((r) => setTimeout(r, 0));

/** A flagged member, placed on `renderer` (the bar's default member is `action:button`). */
function member(renderer: Renderer, extra: Member = {}): Member {
  return {
    name: 'go',
    label: 'Go',
    type: 'api',
    icon: 'plus',
    locations: ['list'],
    ...(renderer === 'action:button' ? {} : { component: renderer }),
    autoTrigger: true,
    ...extra,
  };
}

function Bar({ actions }: { actions: Member[] }) {
  const C = ComponentRegistry.get('action:bar');
  if (!C) throw new Error('action:bar is not registered');
  return (
    // eslint-disable-next-line react-hooks/static-components -- ComponentRegistry.get returns a registered renderer (stable reference), not a component created during render
    <C schema={{ type: 'action:bar', location: 'list', maxVisible: 10, mobileMaxVisible: 10, actions }} />
  );
}

function tree(actions: Member[], { collects = true }: { collects?: boolean } = {}) {
  return (
    <ActionProvider
      handlers={{ api }}
      onToast={vi.fn()}
      onConfirm={onConfirm}
      onParamCollection={collects ? onParamCollection : undefined}
    >
      <Bar actions={actions} />
    </ActionProvider>
  );
}

describe.each(RENDERERS)('%s: an address opens, it never runs', (renderer) => {
  it('an action with no params and no confirmText is not run, and nothing opens', async () => {
    render(tree([member(renderer)]));
    await flush();
    await flush();
    expect(api).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onParamCollection).not.toHaveBeenCalled();
  });

  it('a host onClick callback is not called', async () => {
    const onClick = vi.fn(async () => {});
    render(tree([member(renderer, { onClick })]));
    await flush();
    await flush();
    expect(onClick).not.toHaveBeenCalled();
    expect(api).not.toHaveBeenCalled();
  });

  it('an action with confirmText opens the confirmation and runs only once it is confirmed', async () => {
    let answer: (yes: boolean) => void = () => {};
    onConfirm.mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          answer = resolve;
        }),
    );
    render(tree([member(renderer, { confirmText: 'Really go?' })]));

    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    expect(onConfirm.mock.calls[0][0]).toBe('Really go?');
    await flush();
    expect(api).not.toHaveBeenCalled();

    answer(true);
    await waitFor(() => expect(api).toHaveBeenCalledTimes(1));
  });

  it('a declined confirmation runs nothing', async () => {
    onConfirm.mockImplementation(async () => false);
    render(tree([member(renderer, { confirmText: 'Really go?' })]));
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    await flush();
    expect(api).not.toHaveBeenCalled();
  });

  it('an action with params opens the param dialog', async () => {
    onParamCollection.mockImplementation(async () => null);
    render(tree([member(renderer, { params: [{ name: 'title', type: 'text', label: 'Title' }] })]));
    await waitFor(() => expect(onParamCollection).toHaveBeenCalledTimes(1));
    expect((onParamCollection.mock.calls[0][0] as Array<{ name: string }>)[0].name).toBe('title');
    await flush();
    // Cancelled dialog: nothing ran.
    expect(api).not.toHaveBeenCalled();
  });

  it('without a param collection handler, an action with params opens nothing and is not run', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    render(tree([member(renderer, { params: [{ name: 'title', type: 'text', label: 'Title' }] })], { collects: false }));
    await flush();
    await flush();
    expect(onParamCollection).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(api).not.toHaveBeenCalled();
    expect(warn.mock.calls.some(([m]) => String(m).includes('runAction "go" opens nothing'))).toBe(true);
  });

  it('without a param collection handler, an action with params and confirmText opens the confirmation', async () => {
    onConfirm.mockImplementation(async () => false);
    render(
      tree([member(renderer, { confirmText: 'Really go?', params: [{ name: 'title', type: 'text', label: 'Title' }] })], {
        collects: false,
      }),
    );
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    await flush();
    expect(api).not.toHaveBeenCalled();
  });

  it('an action that asks nothing says so on the console in a development build', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    render(tree([member(renderer)]));
    await flush();
    await flush();
    expect(warn.mock.calls.some(([m]) => String(m).includes('runAction "go" opens nothing: the action has no params or confirmation'))).toBe(true);
  });

  it('a disabled action opens nothing', async () => {
    render(tree([member(renderer, { confirmText: 'Really go?', disabled: true })]));
    await flush();
    await flush();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(api).not.toHaveBeenCalled();
  });

  it('a hidden action opens nothing', async () => {
    vi.spyOn(toast, 'warning').mockImplementation(() => 'id');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    render(tree([member(renderer, { confirmText: 'Really go?', visible: NEVER })]));
    await flush();
    await flush();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(api).not.toHaveBeenCalled();
  });

  it('judges the payload execute receives, not the declaration: an input list the renderer does not forward asks nothing', async () => {
    // `actionParams` on the declaration would answer "asks" if the gate read
    // the action it was handed; no renderer forwards that key, so the payload
    // `execute` would receive carries no input list and asks nothing.
    render(tree([member(renderer, { actionParams: [{ name: 'title', type: 'text', label: 'Title' }] })]));
    await flush();
    await flush();
    expect(onParamCollection).not.toHaveBeenCalled();
    expect(api).not.toHaveBeenCalled();
  });
});

describe('a click is unchanged', () => {
  it('clicking an action that asks nothing still runs it', async () => {
    render(tree([{ name: 'go', label: 'Go', type: 'api', locations: ['list'] }]));
    screen.getByRole('button', { name: 'Go' }).click();
    await waitFor(() => expect(api).toHaveBeenCalledTimes(1));
  });
});
