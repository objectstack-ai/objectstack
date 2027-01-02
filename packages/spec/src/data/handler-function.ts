// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The function form of `handler`, shared by the three slots that take it: a
 * hook, an action and a job (#13718, ruling 8026148607).
 *
 * An app names a function that a file in `logic/` exports, and writes what the
 * script may use beside it:
 *
 *   defineHook({ …, handler: keepStock, capabilities: ['api.read'], timeoutMs: 5000 });
 *
 * `os build` bundles the function with its imports into the slot's `body`
 * (`language`, `source`, `capabilities`, `memoryMb`, and `timeoutMs` for a hook
 * or an action) and drops `handler`, `capabilities` and `memoryMb`. A function
 * never reaches an artifact or a stored definition: JSON has no function, and
 * the three keys are gone by then.
 *
 * The mark of the form is one rule for the three slots: a function in
 * `handler` TOGETHER WITH `capabilities`. A definition says it on its own, so
 * a reader that sees no file name (a test that boots the config) reads it too.
 *
 * Not re-exported from the package's entries: internal to the three schemas.
 */

import { z } from 'zod';

import { HookBodyCapability, ScriptBodySchema } from './hook-body.zod';

/** The largest time limit a sandboxed body may state: `ScriptBodySchema.timeoutMs`. */
const BODY_TIMEOUT_MAX_MS = 30_000;

type HandlerFunction = (...args: any[]) => any;

/** A function value, kept by identity: the build finds its file by the value itself. */
export function handlerFunction(message: string) {
  return z.custom<HandlerFunction>((v) => typeof v === 'function', { message });
}

/**
 * The slot of an action, which takes a function and nothing else. A function has
 * no JSON form: a union drops that branch from the published JSON Schema, and a
 * key that is only a function would unpublish the whole definition. So the key
 * publishes as an open value, and {@link refuseHandlerFunctionContradictions}
 * refuses one that is not a function.
 */
export const openHandlerFunction = z.any() as unknown as z.ZodType<HandlerFunction, HandlerFunction>;

/**
 * The memory limit of a {@link handlerFunction}'s script, on the three slots
 * (#45611): `ScriptBodySchema.memoryMb` itself, so the range and the words that
 * refuse a value outside it are the body's own. The build moves it there.
 */
export const handlerScriptMemoryMb = ScriptBodySchema.shape.memoryMb.describe(
  'Memory limit of the function in `handler`, in megabytes (1 to 256; 32 when absent); the build moves it into '
  + '`body.memoryMb`. Refused without a `handler` function that has `capabilities` beside it: a hand-written `body` '
  + 'states its own.');

/** An action's two lists are easy to take for each other: `requiredPermissions` holds capabilities of the caller. */
const WHO_MAY_RUN = '`capabilities` says what the script may use. Who may run the action is `requiredPermissions`.';

/** The `capabilities` of an action. A value that is no token of the sandbox is most likely a permission of the caller. */
export const actionScriptCapabilities = z.array(z.enum(HookBodyCapability.options, {
  error: (issue) => (typeof issue.input === 'string' && issue.input !== 'crypto.hash'
    ? `'${issue.input}' is not something a script can be granted (${HookBodyCapability.options.join(', ')}). ${WHO_MAY_RUN}`
    : HookBodyCapability.def.error?.(issue as never)),
}));

type Slot = 'hook' | 'action' | 'job' | 'upgrade script';

interface HandlerSlots {
  handler?: unknown;
  body?: unknown;
  capabilities?: readonly string[];
  timeoutMs?: number;
  memoryMb?: number;
}

/** `capabilities`, `memoryMb` (and an action's `timeoutMs`) with no function to bundle: where the value goes instead. */
function strayBesideHandler(key: 'capabilities' | 'timeoutMs' | 'memoryMb', slot: Slot, def: HandlerSlots): string {
  const head = `\`${key}\` stands beside a \`handler\` that is an exported function, and this ${slot} has none. `;
  const gate = slot === 'action' && key === 'capabilities' ? ` ${WHO_MAY_RUN}` : '';
  if (def.body !== undefined) return `${head}Its script is in \`body\`: write \`body.${key}\`.${gate}`;
  if (typeof def.handler === 'string') {
    return `${head}A function called by name runs in the server process, not in the sandbox, so there is nothing `
      + `to ${key === 'capabilities' ? 'grant' : 'limit'}. Remove \`${key}\`, or give \`handler\` the function itself.`;
  }
  return `${head}Give \`handler\` a function that a file in \`logic/\` exports, or remove \`${key}\`.${gate}`;
}

/**
 * The object-level check of the form. On an action and a job a function in
 * `handler` is always the form, so `capabilities` is asked for. On a hook a
 * function without `capabilities` was legal before the form existed (it is
 * lowered from its text, with the grant inferred), so nothing here judges it.
 */
export function refuseHandlerFunctionContradictions(slot: Slot) {
  return (def: HandlerSlots, ctx: z.RefinementCtx): void => {
    const isFunction = typeof def.handler === 'function';
    const refuse = (path: (string | number)[], message: string): void => {
      ctx.addIssue({ code: 'custom', path, message });
    };

    if (slot === 'upgrade script' && def.handler !== undefined && !isFunction) {
      refuse(['handler'],
        'The `handler` of an upgrade script is a function that a file in `logic/` exports, not a name.');
      return;
    }
    if (slot === 'action' && def.handler !== undefined && !isFunction) {
      refuse(['handler'],
        'The `handler` of an action is a function that a file in `logic/` exports, not a name. To call a registered '
        + 'function by name, use `target`.');
      return;
    }

    if (!isFunction) {
      if (def.capabilities !== undefined) refuse(['capabilities'], strayBesideHandler('capabilities', slot, def));
      // A hook's and a job's own `timeoutMs` limits every run form; an action's
      // exists for this form only.
      if (slot === 'action' && def.timeoutMs !== undefined) refuse(['timeoutMs'], strayBesideHandler('timeoutMs', slot, def));
      if (def.memoryMb !== undefined) refuse(['memoryMb'], strayBesideHandler('memoryMb', slot, def));
      return;
    }

    if (def.capabilities === undefined) {
      if (slot === 'hook') {
        // Lowered from its text into a body that takes no limit from here.
        if (def.memoryMb !== undefined) {
          refuse(['memoryMb'],
            '`memoryMb` limits the script that `os build` bundles from a `handler` function, and `capabilities` beside '
            + 'the function is what asks for that. Add `capabilities` (`[]` when the script uses nothing), or remove '
            + '`memoryMb`.');
        }
        return;
      }
      refuse(['capabilities'],
        `${slot === 'action' || slot === 'upgrade script' ? 'An' : 'A'} ${slot} whose \`handler\` is a function states what its script may use: add \`capabilities\`, for example `
        + '`capabilities: [\'api.read\']`, or `capabilities: []` when it uses nothing.');
    }
    if (def.body !== undefined) {
      refuse(['handler'],
        `\`handler\` and \`body\` are two ways to give this ${slot} the same script. Keep \`handler\` and remove `
        + '`body`: `os build` writes it.');
    }
    if (slot === 'hook') {
      const mail = def.capabilities?.indexOf('email.send') ?? -1;
      if (mail >= 0) {
        refuse(['capabilities', mail],
          'A hook cannot be granted `email.send`: a message cannot be taken back if the write that runs the hook '
          + 'rolls back. Remove the grant and the `ctx.email.send` call, and send mail on a record change from an '
          + 'action, a job or a flow.');
      }
    }
    if (slot !== 'job' && slot !== 'upgrade script' && def.timeoutMs !== undefined
      && !(Number.isInteger(def.timeoutMs) && def.timeoutMs > 0 && def.timeoutMs <= BODY_TIMEOUT_MAX_MS)) {
      refuse(['timeoutMs'],
        `\`timeoutMs\` beside a \`handler\` function limits a sandboxed script: a whole number of milliseconds from 1 `
        + `to ${BODY_TIMEOUT_MAX_MS}.`);
    }
  };
}
