/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46050 — a refused action's toast stays until the person closes
 * it, and the next run of the same action on the same record takes it away.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { ActionRunner, type ToastHandler } from '../ActionRunner';
import { closeStandingRefusals } from '../standingRefusals';
import type { ActionContext } from '@object-ui/types';

/** A toast host that hands back a closer, as the console's does: `open` is what is on screen. */
let open: string[];
let durations: Array<number | undefined>;
const host: ToastHandler = (message, options) => {
  open.push(message);
  durations.push(options?.duration);
  return () => { open = open.filter((m) => m !== message); };
};

type Answer = { success: boolean; error?: string; silent?: boolean };

function runnerOn(record: { id: string }, answers: Record<string, Answer[]>, toastHandler: ToastHandler = host) {
  const runner = new ActionRunner({ objectName: 'receipt', record } as ActionContext);
  runner.setToastHandler(toastHandler);
  runner.registerHandler('script', async (action) => answers[String(action.name)].shift()!);
  return runner;
}

const run = (name: string, extra: Record<string, unknown> = {}) =>
  ({ type: 'script', name, target: name, successMessage: `${name} done`, ...extra });
const refused = (error: string): Answer => ({ success: false, error });

let seq = 0;
let record: { id: string };
beforeEach(() => {
  open = [];
  durations = [];
  // The refusals on screen outlive a runner, so each case has a record of its own.
  record = { id: `r-${++seq}` };
});

describe('a refused action stays on screen (objectstack#46050)', () => {
  it('has no end of its own; a success keeps the host`s time', async () => {
    const runner = runnerOn(record, { post: [refused('Short by 2.'), { success: true }] });
    await runner.execute(run('post'));
    await runner.execute(run('post'));
    expect(durations).toEqual([Infinity, undefined]);
  });

  it('lasts as long as the action itself says', async () => {
    const runner = runnerOn(record, { post: [refused('Short by 2.')] });
    await runner.execute(run('post', { toast: { duration: 9000 } }));
    expect(durations).toEqual([9000]);
  });
});

describe('the next run of the same action takes its refusal away (objectstack#46050)', () => {
  it('refused again: the new refusal replaces the old one', async () => {
    const runner = runnerOn(record, { post: [refused('Short by 2.'), refused('Short by 1.')] });
    await runner.execute(run('post'));
    await runner.execute(run('post'));
    expect(open).toEqual(['Short by 1.']);
  });

  it('gone through: the success stands alone, also from a runner built since', async () => {
    await runnerOn(record, { post: [refused('Short by 2.')] }).execute(run('post'));
    await runnerOn(record, { post: [{ success: true }] }).execute(run('post'));
    expect(open).toEqual(['post done']);
  });

  it('gone through without a toast of its own: nothing is left', async () => {
    const runner = runnerOn(record, { post: [refused('Short by 2.'), { success: true, silent: true }] });
    await runner.execute(run('post'));
    await runner.execute(run('post'));
    expect(open).toEqual([]);
  });

  it('another action, or another record, leaves it alone', async () => {
    const runner = runnerOn(record, { post: [refused('Short by 2.')], print: [{ success: true }] });
    await runner.execute(run('post'));
    await runner.execute(run('print'));
    await runnerOn({ id: `${record.id}-b` }, { post: [refused('Closed.')] }).execute(run('post'));
    expect(open).toEqual(['Short by 2.', 'print done', 'Closed.']);
  });

  it('two rows of a list are two records', async () => {
    const runner = runnerOn(record, { post: [refused('Row 1.'), refused('Row 2.')] });
    await runner.execute(run('post', { params: { _rowRecord: { id: `${record.id}-1` } } }));
    await runner.execute(run('post', { params: { _rowRecord: { id: `${record.id}-2` } } }));
    expect(open).toEqual(['Row 1.', 'Row 2.']);
  });

  it('a parallel chain keeps every refusal it raised', async () => {
    const runner = runnerOn(record, { post: [refused('A.')], bill: [refused('B.')], print: [{ success: true }] });
    await runner.executeChain([run('post'), run('bill'), run('print')], 'parallel');
    expect([...open].sort()).toEqual(['A.', 'B.', 'print done']);
  });

  it('a cancelled second press keeps the refusal', async () => {
    const runner = runnerOn(record, { post: [refused('Short by 2.')] });
    await runner.execute(run('post'));
    runner.setConfirmHandler(async () => false);
    await runner.execute(run('post', { confirmText: 'Post it?' }));
    expect(open).toEqual(['Short by 2.']);
  });

  it('a host whose handler returns something else is left as it was', async () => {
    const seen: string[] = [];
    const runner = runnerOn(record, { post: [refused('Short by 2.'), refused('Short by 1.')] }, (m) => seen.push(m));
    await runner.execute(run('post'));
    await runner.execute(run('post'));
    expect(seen).toEqual(['Short by 2.', 'Short by 1.']);
  });

  it('a host whose signed-in person changes takes all of them away', async () => {
    const runner = runnerOn(record, { post: [refused('A.')], bill: [refused('B.')] });
    await runner.execute(run('post'));
    await runner.execute(run('bill'));
    closeStandingRefusals();
    expect(open).toEqual([]);
  });

  it('an action known only by its label is still one action', async () => {
    const runner = runnerOn(record, { undefined: [refused('Short by 2.'), refused('Short by 1.')] });
    const labelled = run('', { name: undefined, target: undefined, label: 'Post' });
    await runner.execute(labelled);
    await runner.execute(labelled);
    expect(open).toEqual(['Short by 1.']);
  });

  it('an action nothing identifies keeps each refusal until the signed-in person changes', async () => {
    const runner = runnerOn(record, { undefined: [refused('A.'), refused('B.')] });
    const nameless = run('', { name: undefined, target: undefined });
    await runner.execute(nameless);
    await runner.execute(nameless);
    expect(open).toEqual(['A.', 'B.']);
    closeStandingRefusals();
    expect(open).toEqual([]);
  });

  it('a closer that throws does not stop the run', async () => {
    const answers = { post: [refused('Short by 2.'), { success: true }] };
    const runner = runnerOn(record, answers, () => () => { throw new Error('gone'); });
    await runner.execute(run('post'));
    expect(await runner.execute(run('post'))).toMatchObject({ success: true });
  });
});
