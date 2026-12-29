/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * `DesignModeActions` holds every action below it while the app is in Design
 * mode (objectstack#46438), whichever way a block gets its runner, and lets
 * them go when the mode is left.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import type { ActionDef, ActionRunner } from '@object-ui/core';
import { ActionProvider, useAction } from '../ActionContext';
import { DesignModeActions } from '../DesignModeActions';
import { useActionEngine } from '../../hooks/useActionEngine';
import { useActionRunner } from '../../hooks/useActionRunner';

const SEND: ActionDef = { name: 'send', type: 'api', target: '/api/v1/send', locations: ['record_page'] };
const sent = vi.fn(async () => ({ success: true }));
const said = vi.fn();
const mounts = vi.fn();
let runners: ActionRunner[] = [];
afterEach(() => { cleanup(); sent.mockClear(); said.mockClear(); mounts.mockClear(); runners = []; });

const press = (run: () => unknown) => <button type="button" onClick={() => { void run(); }}>Send</button>;

function ByAction() {
  const { execute, runner } = useAction();
  React.useEffect(() => { mounts(); }, []);
  React.useEffect(() => { runners.push(runner); });
  return press(() => execute(SEND));
}
function ByEngine() {
  const { executeAction } = useActionEngine({ actions: [SEND], context: { record: { id: 'v1' } } });
  return press(() => executeAction('send'));
}
function ByOwnProvider() {
  return <ActionProvider onToast={said} handlers={{ api: sent }}><ByAction /></ActionProvider>;
}
function ByOwnRunner() {
  const { execute, runner } = useActionRunner({ context: {}, onToast: said });
  runner.registerHandler('api', sent);
  return press(() => execute(SEND));
}

const BLOCKS: Array<[string, React.ComponentType]> = [
  ['the shell\'s runner', ByAction],
  ['useActionEngine', ByEngine],
  ['an ActionProvider of its own', ByOwnProvider],
  ['useActionRunner', ByOwnRunner],
];

const app = (active: boolean, Block: React.ComponentType, language = 'en') => (
  <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
    <ActionProvider onToast={said} handlers={{ api: sent }}>
      <DesignModeActions active={active}><Block /></DesignModeActions>
    </ActionProvider>
  </I18nProvider>
);
const click = () => act(async () => { fireEvent.click(screen.getByRole('button')); });

describe('an action pressed in an app in Design mode (objectstack#46438)', () => {
  it.each(BLOCKS)('by %s: does not run, and the person is told', async (_way, Block) => {
    render(app(true, Block));
    await click();
    expect(sent).not.toHaveBeenCalled();
    expect(said.mock.calls).toEqual([['This action doesn’t run in Design mode.', { type: 'info' }]]);
  });

  it.each(BLOCKS)('by %s: runs outside the mode, and again once it is left', async (_way, Block) => {
    const { rerender } = render(app(false, Block));
    await click();
    expect(sent).toHaveBeenCalledTimes(1);
    rerender(app(true, Block));
    await click();
    expect(sent).toHaveBeenCalledTimes(1);
    rerender(app(false, Block));
    await click();
    expect(sent).toHaveBeenCalledTimes(2);
  });

  it('the page keeps its runner and is not drawn anew as the mode goes on and off', async () => {
    const { rerender } = render(app(false, ByOwnProvider));
    rerender(app(true, ByOwnProvider));
    rerender(app(false, ByOwnProvider));
    expect(mounts).toHaveBeenCalledTimes(1);
    expect(new Set(runners).size).toBe(1);
  });

  it('says it in the language of the session', async () => {
    render(app(true, ByAction, 'zh'));
    await click();
    expect(said).toHaveBeenCalledWith('设计模式下不会执行这个操作。', { type: 'info' });
  });
});
