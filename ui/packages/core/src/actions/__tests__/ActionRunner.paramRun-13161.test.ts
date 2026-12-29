/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * `ParamCollectionHandler`'s `run` (objectui#13161).
 *
 * The console's param dialog used to resolve its values and close BEFORE the
 * runner dispatched the action, so a server refusal landed on a dialog that no
 * longer existed and only the error toast remained; what the user typed was
 * gone. The runner now hands the handler `run`: the handler dispatches the
 * action itself, learns the outcome, and keeps its dialog open on a refusal.
 *
 * What these pin, at the runner:
 *  - a refused run reaches the handler as its `ActionResult`, with the error
 *    toast it would have had as a lone run, and nothing ends the session;
 *  - a second `run` re-dispatches with the edited values, merged over the
 *    params the action had BEFORE the session, never over the first run's;
 *  - a success's post-execution waits for the handler to settle, and
 *    `execute` answers that run's result;
 *  - cancelling after a refusal is a cancel, and dispatches nothing more;
 *  - a `run` while one is in flight dispatches nothing new;
 *  - a dispatch that throws is a refused run, not a rejection;
 *  - a handler that never calls `run` keeps the old one-dispatch contract.
 */

import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';
import { ActionRunner, type ActionDef, type ActionResult, type ParamCollectionHandler, type ToastHandler } from '../ActionRunner';

const PARAMS = [
  { name: 'email', label: 'Email', type: 'text' },
  { name: 'name', label: 'Name', type: 'text' },
];

const REFUSAL = 'User already exists. Use another email.';

/** A deferred the test settles by hand, to hold a run in flight. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

describe('ActionRunner — the param-collection session (`run`, objectui#13161)', () => {
  let runner: ActionRunner;
  let toast: Mock<ToastHandler>;

  beforeEach(() => {
    runner = new ActionRunner({});
    toast = vi.fn<ToastHandler>();
    runner.setToastHandler(toast);
  });

  it('a refused run reaches the handler as its result, toasted as a lone run is, and the session stays open', async () => {
    const api = vi.fn(async (): Promise<ActionResult> => ({ success: false, error: REFUSAL }));
    runner.registerHandler('api', api);

    let seen: ActionResult | undefined;
    let finish!: (v: Record<string, any> | null) => void;
    const handler: ParamCollectionHandler = (_params, _action, _interpolate, run) =>
      new Promise((resolve) => {
        finish = resolve;
        void run!({ email: 'ada@example.com', name: 'Ada' }).then((r) => { seen = r; });
      });
    runner.setParamCollectionHandler(handler);

    const pending = runner.execute({ type: 'api', name: 'create_user', params: PARAMS });
    await vi.waitFor(() => expect(seen).toBeDefined());

    expect(seen).toEqual({ success: false, error: REFUSAL });
    expect(api).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith(REFUSAL, expect.objectContaining({ type: 'error' }));

    // The session is still open: `execute` has not answered.
    let answered = false;
    void pending.then(() => { answered = true; });
    await Promise.resolve();
    expect(answered).toBe(false);

    finish(null);
    await expect(pending).resolves.toEqual({ success: false, error: 'Action cancelled by user (params)' });
  });

  it('a second `run` re-dispatches with the edited values over the pre-session params, and the success ends the session', async () => {
    const sent: Array<Record<string, any>> = [];
    const api = vi.fn(async (action: any): Promise<ActionResult> => {
      sent.push({ ...action.params });
      return action.params.email === 'taken@example.com'
        ? { success: false, error: REFUSAL }
        : { success: true, data: { id: 'u1' } };
    });
    runner.registerHandler('api', api);

    const handler: ParamCollectionHandler = async (_params, _action, _interpolate, run) => {
      const first = await run!({ email: 'taken@example.com', name: 'Ada', stale_key: 'from-run-1' });
      expect(first.success).toBe(false);
      const second = await run!({ email: 'ada@example.com', name: 'Ada' });
      expect(second.success).toBe(true);
      // No success toast yet: a success's post-execution waits for the
      // handler, so its dialog is closed before the toast shows.
      expect(toast.mock.calls.filter(([, o]) => o?.type === 'success')).toHaveLength(0);
      return { email: 'ada@example.com', name: 'Ada' };
    };
    runner.setParamCollectionHandler(handler);

    const result = await runner.execute({ type: 'api', name: 'create_user', params: PARAMS });

    expect(result).toEqual({ success: true, data: { id: 'u1' } });
    expect(api).toHaveBeenCalledTimes(2);
    expect(sent[0]).toEqual({ email: 'taken@example.com', name: 'Ada', stale_key: 'from-run-1' });
    // The second run does not inherit the first run's keys.
    expect(sent[1]).toEqual({ email: 'ada@example.com', name: 'Ada' });
    expect(toast.mock.calls.map(([, o]) => o?.type)).toEqual(['error', 'success']);
  });

  it('keeps a row stash (`_rowRecord`) on every run of the session', async () => {
    const sent: Array<Record<string, any>> = [];
    runner.registerHandler('api', async (action: any) => {
      sent.push({ ...action.params });
      return sent.length === 1 ? { success: false, error: REFUSAL } : { success: true };
    });
    runner.setParamCollectionHandler(async (_p, _a, _i, run) => {
      await run!({ email: 'a@x.io' });
      await run!({ email: 'b@x.io' });
      return { email: 'b@x.io' };
    });

    const row = { id: 'row-1' };
    await runner.execute({
      type: 'api',
      name: 'invite',
      actionParams: PARAMS,
      params: { _rowRecord: row },
    } as any);

    expect(sent).toEqual([
      { _rowRecord: row, email: 'a@x.io' },
      { _rowRecord: row, email: 'b@x.io' },
    ]);
  });

  it('cancelling after a refusal is a cancel, and dispatches nothing more (control for H4)', async () => {
    const api = vi.fn(async (): Promise<ActionResult> => ({ success: false, error: REFUSAL }));
    runner.registerHandler('api', api);
    runner.setParamCollectionHandler(async (_p, _a, _i, run) => {
      await run!({ email: 'ada@example.com' });
      return null;
    });

    const result = await runner.execute({ type: 'api', name: 'create_user', params: PARAMS });

    expect(result).toEqual({ success: false, error: 'Action cancelled by user (params)' });
    expect(api).toHaveBeenCalledTimes(1);
    // The refusal's own toast, and no second one for the cancel.
    expect(toast).toHaveBeenCalledTimes(1);
  });

  it('a `run` while one is in flight dispatches nothing new', async () => {
    const gate = deferred<ActionResult>();
    const api = vi.fn(() => gate.promise);
    runner.registerHandler('api', api);
    runner.setParamCollectionHandler(async (_p, _a, _i, run) => {
      const a = run!({ email: 'one@x.io' });
      const b = run!({ email: 'two@x.io' });
      expect(b).toBe(a);
      gate.resolve({ success: true });
      await a;
      return { email: 'one@x.io' };
    });

    const result = await runner.execute({ type: 'api', name: 'create_user', params: PARAMS });

    expect(api).toHaveBeenCalledTimes(1);
    expect(result.success).toBe(true);
  });

  it('a dispatch that throws is a refused run, not a rejection', async () => {
    runner.registerHandler('api', async () => { throw new Error('socket hang up'); });
    let seen: ActionResult | undefined;
    runner.setParamCollectionHandler(async (_p, _a, _i, run) => {
      seen = await run!({ email: 'ada@example.com' });
      return null;
    });

    await runner.execute({ type: 'api', name: 'create_user', params: PARAMS });

    expect(seen).toEqual({ success: false, error: 'socket hang up' });
    expect(toast).toHaveBeenCalledWith('socket hang up', expect.objectContaining({ type: 'error' }));
  });

  it('control — a handler that never calls `run` still gets exactly one dispatch with the values it resolves', async () => {
    const api = vi.fn(async (): Promise<ActionResult> => ({ success: false, error: REFUSAL }));
    runner.registerHandler('api', api);
    const handler = vi.fn(async () => ({ email: 'ada@example.com' }));
    runner.setParamCollectionHandler(handler);

    const result = await runner.execute({ type: 'api', name: 'create_user', params: PARAMS });

    expect(handler).toHaveBeenCalledTimes(1);
    expect(typeof (handler.mock.calls[0] as unknown[])[3]).toBe('function');
    expect(api).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ success: false, error: REFUSAL });
    expect(toast).toHaveBeenCalledTimes(1);
  });
});

/**
 * `ActionRunner.onParamDialog`: a surface that draws a busy face across
 * `execute` hears when its param dialog waits on the person (`true`) and when
 * the collected values go out (`false`), so the face is drawn only while they
 * are out (Setup › API keys › Create key asks for a name and an expiry first).
 * Each row records what the listener had said by the time the request was
 * sent, which pins the order, not just the calls.
 */
describe('ActionRunner.onParamDialog — the param dialog waits on the person, the values go out', () => {
  let runner: ActionRunner;
  let said: boolean[];
  let saidAtDispatch: boolean[][];
  const listener = (open: boolean) => { said.push(open); };
  const action = (): ActionDef => ({ type: 'api', name: 'create_api_key', actionParams: PARAMS });

  beforeEach(() => {
    runner = new ActionRunner({});
    runner.setToastHandler(vi.fn<ToastHandler>());
    said = [];
    saidAtDispatch = [];
    runner.registerHandler('api', async (def): Promise<ActionResult> => {
      saidAtDispatch.push([...said]);
      return def.params?.email === 'taken@example.com' ? { success: false, error: REFUSAL } : { success: true };
    });
  });

  it('opens before the dialog is asked, and closes before the returned values are sent', async () => {
    const dialog = deferred<Record<string, any> | null>();
    let saidWhenAsked: boolean[] = [];
    runner.setParamCollectionHandler(() => { saidWhenAsked = [...said]; return dialog.promise; });
    const def = action();
    runner.onParamDialog(def, listener);

    const pending = runner.execute(def);
    await vi.waitFor(() => expect(saidWhenAsked).toEqual([true]));
    expect(saidAtDispatch).toEqual([]);

    dialog.resolve({ email: 'ada@example.com' });
    await expect(pending).resolves.toMatchObject({ success: true });
    expect(saidAtDispatch).toEqual([[true, false]]);
    expect(said).toEqual([true, false]);
  });

  it('a cancelled dialog says nothing after it opened, and nothing is sent', async () => {
    runner.setParamCollectionHandler(async () => null);
    const def = action();
    runner.onParamDialog(def, listener);

    await runner.execute(def);
    expect(said).toEqual([true]);
    expect(saidAtDispatch).toEqual([]);
  });

  it('session run: each run closes it before its request, and a refusal opens it again', async () => {
    runner.setParamCollectionHandler(async (_p, _a, _i, run) => {
      expect((await run!({ email: 'taken@example.com' })).success).toBe(false);
      expect(said).toEqual([true, false, true]);
      expect((await run!({ email: 'ada@example.com' })).success).toBe(true);
      return { email: 'ada@example.com' };
    });
    const def = action();
    runner.onParamDialog(def, listener);

    await expect(runner.execute(def)).resolves.toMatchObject({ success: true });
    expect(saidAtDispatch).toEqual([[true, false], [true, false, true, false]]);
    expect(said).toEqual([true, false, true, false]);
  });

  it('reaches a dispatch made with a call context (a scoped runner); silent once released, or with no param dialog', async () => {
    runner.setParamCollectionHandler(async () => ({ email: 'ada@example.com' }));
    const def = action();
    const release = runner.onParamDialog(def, listener);
    await runner.execute(def, { objectName: 'sys_api_key' });
    expect(said).toEqual([true, false]);

    release();
    await runner.execute(def);
    expect(said).toEqual([true, false]);

    const plain: ActionDef = { type: 'api', name: 'ping' };
    const onPlain = vi.fn();
    runner.onParamDialog(plain, onPlain);
    await runner.execute(plain);
    expect(saidAtDispatch).toHaveLength(3);
    expect(onPlain).not.toHaveBeenCalled();
  });
});
