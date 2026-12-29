/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * `PreviewModeProvider` holds every action below it (objectstack#46307),
 * whichever way a block gets its runner, and nothing around it.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import type { ActionDef } from '@object-ui/core';
import { ActionProvider, useAction } from '../ActionContext';
import { PreviewModeProvider } from '../PreviewModeContext';
import { useActionEngine } from '../../hooks/useActionEngine';
import { useActionRunner } from '../../hooks/useActionRunner';

afterEach(cleanup);

const SEND: ActionDef = { name: 'send', type: 'api', target: '/api/v1/send', locations: ['record_page'] };
const sent = vi.fn(async () => ({ success: true }));
const said = vi.fn();
afterEach(() => { sent.mockClear(); said.mockClear(); });

const press = (run: () => unknown) => <button type="button" onClick={() => { void run(); }}>Send</button>;

function ByAction() {
  const { execute } = useAction();
  return press(() => execute(SEND));
}
function ByRunner() {
  const { runner } = useAction();
  return press(() => runner.execute(SEND));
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
  ['useAction().execute', ByAction],
  ['useAction().runner', ByRunner],
  ['useActionEngine', ByEngine],
  ['an ActionProvider of its own', ByOwnProvider],
  ['useActionRunner', ByOwnRunner],
];

const shell = (children: React.ReactNode, language = 'en') => render(
  <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
    <ActionProvider onToast={said} handlers={{ api: sent }}>{children}</ActionProvider>
  </I18nProvider>,
);
const click = () => act(async () => { fireEvent.click(screen.getByRole('button')); });

describe('an action pressed below PreviewModeProvider (objectstack#46307)', () => {
  it.each(BLOCKS)('by %s: does not run, and the person is told', async (_way, Block) => {
    shell(<PreviewModeProvider><Block /></PreviewModeProvider>);
    await click();
    expect(sent).not.toHaveBeenCalled();
    expect(said.mock.calls).toEqual([['Actions run only on the real page, not in this preview.', { type: 'info' }]]);
  });

  it.each(BLOCKS)('by %s: the same block outside a preview runs', async (_way, Block) => {
    shell(<Block />);
    await click();
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it('the editor around the preview runs its own actions', async () => {
    shell(<><PreviewModeProvider><span>drawn</span></PreviewModeProvider><ByAction /></>);
    await click();
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it('`value={false}` is no preview', async () => {
    shell(<PreviewModeProvider value={false}><ByAction /></PreviewModeProvider>);
    await click();
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it('says it in the language of the session', async () => {
    shell(<PreviewModeProvider><ByAction /></PreviewModeProvider>, 'zh');
    await click();
    expect(said).toHaveBeenCalledWith('这里是预览，操作只会在真实页面上执行。', { type: 'info' });
  });
});
