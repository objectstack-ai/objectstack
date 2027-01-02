/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * ActionRunner — resultDialog + target interpolation behaviour.
 *
 * Locks in the contract the metadata layer relies on:
 *   - `resultDialog` SUPPRESSES the success toast and awaits the registered
 *     ResultDialogHandler before resolving.
 *   - When no handler is registered, the action still succeeds (we don't
 *     want a missing UI dependency to roll back a server-side change).
 *   - `target` interpolation handles `${param.X}` and `${ctx.X}`, applies
 *     `encodeURIComponent`, and degrades missing keys to empty string.
 */
import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';
import type { Action as SpecAction } from '@objectstack/spec/ui';
import {
  ActionRunner,
  type ActionDef,
  type ResultDialogFieldSpec,
  type ResultDialogHandler,
  type ToastHandler,
} from '../ActionRunner';

describe('ActionRunner - resultDialog', () => {
  let runner: ActionRunner;
  // Typed with the signature each setter declares, not `ReturnType<typeof
  // vi.fn>` — that resolves to the un-instantiated `Mock<Procedure |
  // Constructable>`, which no handler slot accepts and whose `mock.calls[0]` is
  // the EMPTY tuple, so every `calls[0][0]` assertion below was reading element
  // 0 of an empty tuple as far as the compiler was concerned (objectui#4040).
  let toast: Mock<ToastHandler>;
  let resultDialog: Mock<ResultDialogHandler>;

  beforeEach(() => {
    runner = new ActionRunner({});
    toast = vi.fn();
    resultDialog = vi.fn().mockResolvedValue(undefined);
    runner.setToastHandler(toast);
    runner.setResultDialogHandler(resultDialog);
  });

  it('invokes the result-dialog handler with the action data on success', async () => {
    runner.registerHandler('reveal', () => ({ success: true, data: { secret: 'abc' } }));
    const action: ActionDef = {
      type: 'reveal',
      successMessage: 'should-not-toast',
      resultDialog: {
        title: 'Save this',
        fields: [{ path: 'secret', format: 'secret' }],
      },
    };

    const result = await runner.execute(action);

    expect(result.success).toBe(true);
    expect(resultDialog).toHaveBeenCalledOnce();
    const [spec, data] = resultDialog.mock.calls[0];
    expect(spec.title).toBe('Save this');
    expect(data).toEqual({ secret: 'abc' });
    // The success toast is suppressed when resultDialog is set so the user
    // can't dismiss the reveal accidentally.
    expect(toast).not.toHaveBeenCalled();
  });

  it('still fires the success toast when resultDialog is absent', async () => {
    runner.registerHandler('plain', () => ({ success: true, data: { ok: true } }));
    await runner.execute({ type: 'plain', successMessage: 'done' });
    expect(toast).toHaveBeenCalledWith('done', expect.objectContaining({ type: 'success' }));
    expect(resultDialog).not.toHaveBeenCalled();
  });

  it('skips the result-dialog handler on failure', async () => {
    runner.registerHandler('fail', () => ({ success: false, error: 'nope' }));
    const result = await runner.execute({
      type: 'fail',
      resultDialog: { title: 'never' },
    });
    expect(result.success).toBe(false);
    expect(resultDialog).not.toHaveBeenCalled();
  });

  // The three answers of a flow that did not complete (app-shell
  // `judgeFlowLaunch`): each is a success, and none has a result to show.
  it.each([
    ['ended refused', { success: true, silent: true, handedOff: true, refusal: { message: 'Nothing to do.' } }],
    ['paused at a screen', { success: true, silent: true, handedOff: true, paused: { runId: 'run-1' } }],
    ['waits off screen', { success: true, silent: true, handedOff: true, reload: true }],
  ])('opens no result dialog for a flow that %s, and opens it once the flow completes', async (_what, answer) => {
    const action: ActionDef = {
      type: 'flow',
      target: 'make_timesheets',
      resultDialog: { title: 'Made', fields: [{ path: 'output.made', format: 'text' }] },
    };
    const opened = vi.fn();
    runner.onResultDialogOpen(action, opened);
    runner.registerHandler('flow', async () => answer);
    expect(await runner.execute(action)).toMatchObject(answer);
    expect(resultDialog).not.toHaveBeenCalled();
    expect(opened).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();

    const data = { status: 'completed', output: { made: 'TS-0042' } };
    runner.registerHandler('flow', async () => ({ success: true, data }));
    await runner.execute(action);
    expect(resultDialog).toHaveBeenCalledOnce();
    expect(resultDialog.mock.calls[0][1]).toEqual(data);
  });

  it('says the action\'s own sentence for a flow that waits, which no result dialog replaces', async () => {
    runner.registerHandler('flow', async () => ({ success: true, handedOff: true, reload: true }));
    await runner.execute({
      type: 'flow',
      successMessage: 'Submitted for approval',
      resultDialog: { title: 'Made' },
    });
    expect(resultDialog).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledExactlyOnceWith('Submitted for approval', expect.objectContaining({ type: 'success' }));
  });

  it('still succeeds when no resultDialog handler is registered', async () => {
    const noHandlerRunner = new ActionRunner({});
    noHandlerRunner.registerHandler('reveal', () => ({ success: true, data: { x: 1 } }));
    // Silence the expected console.warn for missing handler.
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const result = await noHandlerRunner.execute({
      type: 'reveal',
      resultDialog: { title: 'oops' },
    });
    expect(result.success).toBe(true);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('treats a rejected resultDialog handler as acknowledged', async () => {
    runner.registerHandler('reveal', () => ({ success: true, data: { x: 1 } }));
    resultDialog.mockRejectedValueOnce(new Error('user closed tab'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const result = await runner.execute({
      type: 'reveal',
      resultDialog: { title: 't' },
    });
    expect(result.success).toBe(true);
    warn.mockRestore();
  });
});

describe('ActionRunner - target interpolation', () => {
  it('substitutes ${param.X} into url targets and URL-encodes the value', async () => {
    const navHandler = vi.fn();
    const runner = new ActionRunner({});
    runner.setNavigationHandler(navHandler);

    // NOTE: We deliberately use a non-`/api/` path here. `executeUrl` short-circuits
    // any URL matching `/api/`, `/_auth/`, or `/_account/` to `window.location.href`
    // so that better-auth's OAuth redirect dance is followed by the browser, not
    // the SPA router. Those paths intentionally bypass `navigationHandler`.
    await runner.execute({
      type: 'url',
      target: '/auth/sign-in/social?provider=${param.provider}&callbackURL=${ctx.origin}/done',
      params: { provider: 'google' },
    });

    expect(navHandler).toHaveBeenCalledOnce();
    const [url] = navHandler.mock.calls[0];
    // `${ctx.origin}` resolves to window.location.origin under happy-dom/node.
    // We don't assert its concrete value, but the provider must land URL-encoded
    // and the rest of the path must survive unchanged.
    expect(url).toContain('provider=google');
    expect(url).toContain('/auth/sign-in/social');
    expect(url).toContain('/done');
  });

  it('bypasses navigationHandler for /api/, /_auth/, /_account/ paths (OAuth redirect dance)', async () => {
    // Lock in the intentional short-circuit added for better-auth's social login
    // flow. Same-origin API calls need to be a full-page navigation so the
    // browser follows the server-issued 302; pushing them through the SPA
    // router lands on a 404 and silently falls back to the home page.
    const navHandler = vi.fn();
    const runner = new ActionRunner({});
    runner.setNavigationHandler(navHandler);

    // Save & stub window.location.href via a settable mock
    const originalLocation = window.location;
    const hrefSetter = vi.fn();
    Object.defineProperty(window, 'location', {
      writable: true,
      value: { ...originalLocation, set href(v: string) { hrefSetter(v); } } as any,
    });

    try {
      const result = await runner.execute({
        type: 'url',
        target: '/api/v1/auth/sign-in/social?provider=${param.provider}',
        params: { provider: 'google' },
      });

      expect(result.success).toBe(true);
      expect(navHandler).not.toHaveBeenCalled();
      expect(hrefSetter).toHaveBeenCalledOnce();
      expect(hrefSetter.mock.calls[0][0]).toContain('/api/v1/auth/sign-in/social');
      expect(hrefSetter.mock.calls[0][0]).toContain('provider=google');
    } finally {
      Object.defineProperty(window, 'location', { writable: true, value: originalLocation });
    }
  });

  it('URL-encodes values with reserved characters', async () => {
    const navHandler = vi.fn();
    const runner = new ActionRunner({});
    runner.setNavigationHandler(navHandler);

    await runner.execute({
      type: 'url',
      target: '/go?q=${param.q}',
      params: { q: 'a b+c/d' },
    });

    const [url] = navHandler.mock.calls[0];
    expect(url).toBe('/go?q=a%20b%2Bc%2Fd');
  });

  it('resolves missing tokens to empty string instead of throwing', async () => {
    const navHandler = vi.fn();
    const runner = new ActionRunner({});
    runner.setNavigationHandler(navHandler);

    await runner.execute({
      type: 'url',
      target: '/x?a=${param.missing}&b=${ctx.nope}',
      params: { other: 1 },
    });

    const [url] = navHandler.mock.calls[0];
    expect(url).toBe('/x?a=&b=');
  });

  it('exposes ctx.user.id from the action context', async () => {
    const navHandler = vi.fn();
    const runner = new ActionRunner({ user: { id: 'u_42' } });
    runner.setNavigationHandler(navHandler);

    await runner.execute({
      type: 'url',
      target: '/u/${ctx.user.id}',
    });

    expect(navHandler.mock.calls[0][0]).toBe('/u/u_42');
  });

  it('exposes ctx.selection.ids / ctx.selection.count from selectedRecords (#3139)', async () => {
    const navHandler = vi.fn();
    const runner = new ActionRunner({
      selectedRecords: [{ id: 'd1' }, { id: 'd2' }, { name: 'no-id' }],
    });
    runner.setNavigationHandler(navHandler);

    await runner.execute({
      type: 'url',
      target: '/qr/zip?ids=${ctx.selection.ids}&n=${ctx.selection.count}',
    });

    // String(array) comma-joins; the comma arrives percent-encoded in query
    // position (standard encodeURIComponent behaviour, servers decode it).
    // Rows without an id are dropped from ids but still counted — count
    // reflects the selection size, ids only the addressable rows.
    expect(navHandler.mock.calls[0][0]).toBe('/qr/zip?ids=d1%2Cd2&n=3');
  });

  it('resolves ctx.selection to empty ids and zero count when nothing is selected', async () => {
    const navHandler = vi.fn();
    const runner = new ActionRunner({});
    runner.setNavigationHandler(navHandler);

    await runner.execute({
      type: 'url',
      target: '/qr/zip?ids=${ctx.selection.ids}&n=${ctx.selection.count}',
    });

    expect(navHandler.mock.calls[0][0]).toBe('/qr/zip?ids=&n=0');
  });

  it('interpolates ${param._selectedIds} injected by an aggregate bulk dispatch', async () => {
    const navHandler = vi.fn();
    const runner = new ActionRunner({});
    runner.setNavigationHandler(navHandler);

    await runner.execute({
      type: 'url',
      target: '/qr/zip?ids=${param._selectedIds}',
      params: { _selectedIds: ['d1', 'd2'] },
    });

    expect(navHandler.mock.calls[0][0]).toBe('/qr/zip?ids=d1%2Cd2');
  });

  it('substitutes ${param.X} into api endpoints (fetch URL)', async () => {
    const fetchSpy = vi
      .spyOn(globalThis as any, 'fetch')
      .mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ ok: true }),
        text: async () => '',
        blob: async () => new Blob(),
      } as any);

    const runner = new ActionRunner({});
    await runner.execute({
      type: 'api',
      target: '/api/echo/${param.id}',
      params: { id: 'abc-1' },
    });

    const calledUrl = fetchSpy.mock.calls[0][0] as string;
    expect(calledUrl).toBe('/api/echo/abc-1');
    fetchSpy.mockRestore();
  });
});

/**
 * objectstack#33187 — `ResultDialogFieldSpec.columns` is DERIVED from the
 * contract's answer-field row, like `label` and `format` beside it, so the
 * console's `table` renderer reads `columns` off the runner's own type and no
 * caller re-declares it. These are TYPES: `tsconfig.test.json` (chained off
 * this package's `type-check`) compiles this file, so dropping the member, or
 * restating it as a hand-written shape that drifts from the spec, is a compile
 * error. The runtime `expect` only makes the case visible to vitest.
 */
type Assert<T extends true> = T;
type IsAny<T> = 0 extends 1 & T ? true : false;
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type SpecAnswerField = NonNullable<NonNullable<SpecAction['resultDialog']>['fields']>[number];

describe('ResultDialogFieldSpec carries the contract\'s `columns`', () => {
  it('is pinned at compile time', () => {
    type _SpecNotAny = Assert<Equal<IsAny<SpecAnswerField['columns']>, false>>;
    type _IsTheSpecColumns = Assert<Equal<ResultDialogFieldSpec['columns'], SpecAnswerField['columns']>>;
    type _Optional = Assert<Equal<undefined extends ResultDialogFieldSpec['columns'] ? true : false, true>>;
    const field: ResultDialogFieldSpec = {
      path: 'rows',
      format: 'table',
      columns: [{ path: 'email', label: 'Email' }, { path: 'notApplied', format: 'code-list' }],
    };
    expect(field.columns?.map((column) => column.path)).toEqual(['email', 'notApplied']);
  });
});

describe('ActionRunner.onResultDialogOpen — the request has answered, acknowledgement still pending', () => {
  let runner: ActionRunner;
  let acknowledge: () => void;
  let resultDialog: Mock<ResultDialogHandler>;

  beforeEach(() => {
    runner = new ActionRunner({});
    resultDialog = vi.fn<ResultDialogHandler>(() => new Promise<void>((resolve) => { acknowledge = resolve; }));
    runner.setResultDialogHandler(resultDialog);
    runner.registerHandler('reveal', () => ({ success: true, data: { secret: 'abc' } }));
  });

  const reveal = (extra: Partial<ActionDef> = {}): ActionDef => ({
    type: 'reveal',
    resultDialog: { title: 'Save this', fields: [{ path: 'secret' }] },
    ...extra,
  });

  it('fires when the dialog opens, while refreshAfter and the chain still wait for acknowledgement', async () => {
    const chained = vi.fn(() => ({ success: true }));
    runner.registerHandler('after', chained);
    const action = reveal({ refreshAfter: true, chain: [{ type: 'after' }] });
    const opened = vi.fn();
    runner.onResultDialogOpen(action, opened);

    let settled = false;
    const run = runner.execute(action).then((r) => { settled = true; return r; });

    await vi.waitFor(() => expect(resultDialog).toHaveBeenCalledTimes(1));
    expect(opened).toHaveBeenCalledTimes(1);
    expect(chained).not.toHaveBeenCalled();
    expect(settled).toBe(false);

    acknowledge();
    const result = await run;
    expect(chained).toHaveBeenCalledTimes(1);
    expect(result.reload).toBe(true);
    expect(opened).toHaveBeenCalledTimes(1);
  });

  it('reaches a dispatch made with a call context (a scoped runner)', async () => {
    const action = reveal();
    const opened = vi.fn();
    runner.onResultDialogOpen(action, opened);
    const run = runner.execute(action, { objectName: 'sys_api_key' });
    await vi.waitFor(() => expect(opened).toHaveBeenCalledTimes(1));
    acknowledge();
    await run;
  });

  it('never fires for a run that opens no result dialog, nor once released', async () => {
    const plain: ActionDef = { type: 'reveal' };
    const onPlain = vi.fn();
    runner.onResultDialogOpen(plain, onPlain);
    await runner.execute(plain);
    expect(onPlain).not.toHaveBeenCalled();

    const action = reveal();
    const released = vi.fn();
    runner.onResultDialogOpen(action, released)();
    const run = runner.execute(action);
    await vi.waitFor(() => expect(resultDialog).toHaveBeenCalledTimes(1));
    acknowledge();
    await run;
    expect(released).not.toHaveBeenCalled();
  });

  // The param-collected path (Setup › API keys asks for a name and an expiry
  // before the request): the runner writes the collected values onto the def
  // in place, so the listener keyed by that def still fires. Both ways a
  // collection hands its values back are read: returned from the handler, and
  // through the handler-driven session's `run` (objectui#13161).
  it.each(['returned', 'session run'] as const)(
    'fires for a param-collected dispatch of the same def (values %s)',
    async (mode) => {
      const seen = vi.fn();
      runner.registerHandler('collected', (def) => { seen(def.params); return { success: true, data: { secret: 'abc' } }; });
      const action: ActionDef = {
        type: 'collected',
        actionParams: [{ name: 'name', label: 'Name', type: 'text', required: true }],
        resultDialog: { title: 'Save this', fields: [{ path: 'secret' }] },
      };
      runner.setParamCollectionHandler(async (_params, _action, _interpolate, run) => {
        if (mode === 'returned') return { name: 'ci' };
        await run!({ name: 'ci' });
        return { name: 'ci' };
      });
      const opened = vi.fn();
      runner.onResultDialogOpen(action, opened);

      const run = runner.execute(action);
      await vi.waitFor(() => expect(resultDialog).toHaveBeenCalledTimes(1));
      // Positive control: the values were collected and dispatched.
      expect(seen).toHaveBeenCalledWith(expect.objectContaining({ name: 'ci' }));
      expect(opened).toHaveBeenCalledTimes(1);
      acknowledge();
      await run;
      expect(opened).toHaveBeenCalledTimes(1);
    },
  );
});
