// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the platform says of an action whose own body crashed: whose fault it
 * is, whether anything was saved, and what helps. Never a word of the crash.
 */

import { boundedDeclaredUserMessage } from './data-error-classification.js';

/**
 * The mark the sandbox puts on such an error (`action-crash-mark.ts`,
 * `@objectstack/runtime`): the same registered symbol. It is set by the runner
 * alone, for a body a door called, so nothing a body threw or declared can be
 * taken for it, and it speaks for everything that call ran.
 */
const ACTION_BODY_CRASH = Symbol.for('objectstack.actionBodyCrash');

/**
 * The two sentences for the crash marked on `err`, or `undefined` when `err`
 * carries no mark: a crash of the platform, of a hook or of an in-process
 * handler, or of an action that one of those ran.
 *
 * `message` is for the developer or the agent that called the action, which
 * named it already. `userMessage` is for the person, in their language, and is
 * the runtime's (`actionCrashMessage`, `action-timeout-message.ts`).
 */
export function actionBodyCrashSentences(err: unknown): { message: string; userMessage?: string } | undefined {
  const crash = typeof err === 'object' && err !== null
    ? (err as Record<symbol, { action?: unknown; mayBeStored?: unknown } | undefined>)[ACTION_BODY_CRASH]
    : undefined;
  if (typeof crash !== 'object' || crash === null || typeof crash.action !== 'string') return undefined;
  const userMessage = boundedDeclaredUserMessage(crash);
  return {
    message: `Action '${crash.action}' did not finish: an error in its own code stopped it. `
      // Only the runner's certain "no" says that nothing is stored.
      + (crash.mayBeStored === false
        ? 'Nothing it wrote was saved. '
        : 'What it wrote before the error may be stored, so look at the record. ')
      // A field, a parameter or a record the call left out ends here as well as a mistake in the code.
      + 'Do not send the same call again. Check the record and the parameters it gave: the action may need one that was missing or empty. '
      + 'If nothing is missing, the action itself needs a fix. The error is in the server log.',
    ...(userMessage !== undefined ? { userMessage } : {}),
  };
}
