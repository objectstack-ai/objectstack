// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the app's own hooks do to a sample record on insert (#45083): refuse it
 * with a refusal they declare, or change a value before it is stored. Both are
 * the app at work, not a fault of it, and both are read from what the app
 * DECLARES together with what the run MEASURED, never from one of the two.
 */

import { declaredCollection } from './artifact-collections.js';
import { answerField } from './create-closure.js';
import type { VerifyStack } from './harness.js';

/** The hooks the app declares that run on an insert of `object`, before it or after it. */
function insertHooks(config: any, object: string, events: readonly string[]): any[] {
  return declaredCollection(config, 'hooks').filter((hook) => {
    const on = Array.isArray(hook?.object) ? hook.object : [hook?.object];
    return (on.includes(object) || on.includes('*')) && events.some((event) => (hook.events ?? []).includes(event));
  });
}

/**
 * The declared refusal (`refusals` of a hook on this object) a refused insert
 * is, as a sentence naming the hook and the code, or undefined when it is none.
 *
 * Read from `declaredCode`, the one place an app's own code reaches the wire. A
 * catalogue entry spelled as one of the platform's registered codes travels as
 * `code`, where nothing tells it from the platform's own refusal, so it is not
 * read and the refusal stays a failure.
 */
export function declaredRefusalNote(config: any, object: string, status: number, text: string): string | undefined {
  if (status < 400 || status >= 500) return undefined;
  const code = answerField(text, 'declaredCode');
  if (code === undefined) return undefined;
  const hook = insertHooks(config, object, ['beforeInsert', 'afterInsert'])
    .find((h) => Object.prototype.hasOwnProperty.call(h.refusals ?? {}, code));
  return hook && `hook "${hook.name}" refused it with its declared refusal ${code}: ${answerField(text, 'error') ?? ''}`;
}

/** The hook registration of the ObjectQL engine, as this module uses it. */
interface HookHost {
  registerHook(
    event: string,
    handler: (ctx: { input?: { data?: unknown } }) => Promise<void>,
    options: { object: string; priority: number; packageId: string },
  ): void;
  unregisterHooksByPackage(packageId: string): number;
}

const OBSERVER = 'objectstack.verify.insert-observer';

/**
 * Run `insert`, one insert of `object`, and answer with the record the last
 * `beforeInsert` hook left, or undefined when it was not seen. Only an object
 * the app declares such a hook on is observed: on any other, a value that comes
 * back changed was changed by the platform.
 *
 * The engine hands every handler of one insert the same context, so the first
 * handler marks the insert that was asked for, and the last reads that one. A
 * hook that inserts another record of the same object is not mistaken for it.
 */
export async function observeInsert<T>(
  stack: Pick<VerifyStack, 'kernel'>,
  config: any,
  object: string,
  insert: () => Promise<T>,
): Promise<{ answer: T; left?: Record<string, unknown> }> {
  if (insertHooks(config, object, ['beforeInsert']).length === 0) return { answer: await insert() };
  let engine: HookHost;
  try {
    engine = await stack.kernel.getServiceAsync<HookHost>('objectql');
  } catch {
    return { answer: await insert() };
  }
  let asked: unknown;
  let left: Record<string, unknown> | undefined;
  engine.registerHook('beforeInsert', async (ctx) => { asked ??= ctx; }, { object, priority: Number.MIN_SAFE_INTEGER, packageId: OBSERVER });
  engine.registerHook('beforeInsert', async (ctx) => {
    if (ctx === asked) left = { ...(ctx.input?.data as Record<string, unknown>) };
  }, { object, priority: Number.MAX_SAFE_INTEGER, packageId: OBSERVER });
  try {
    return { answer: await insert(), left };
  } finally {
    engine.unregisterHooksByPackage(OBSERVER);
  }
}
