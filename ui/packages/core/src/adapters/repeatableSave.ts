/**
 * ObjectUI — a save that may be sent twice
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * What a form and its data source share about a save whose answer can be lost
 * (objectstack#44545): the handle that names it, and the two ways it can end
 * besides stored and refused.
 */

import type { RepeatableSave } from '@object-ui/types';

/** A random key. `randomUUID` exists on https and localhost only. */
function newKey(): string {
  if (typeof crypto !== 'undefined') {
    if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    if (typeof crypto.getRandomValues === 'function') {
      return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
    }
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
}

/** A save nobody has sent yet. */
export function newRepeatableSave(): RepeatableSave {
  return { key: newKey(), unconfirmed: [] };
}

/** `save` is over: what is sent with it next is another save. */
export function renewRepeatableSave(save: RepeatableSave): void {
  save.key = newKey();
  save.unconfirmed = [];
}

/**
 * The answer was lost, and asking again gave none either: the save may or may
 * not be stored. The same {@link RepeatableSave} can be sent again, any number
 * of times, unless `canAskAgain` is `false`.
 */
export class SaveNotConfirmedError extends Error {
  /** The last answer, or the failure to get one. */
  readonly cause: unknown;
  /** `false`: the server stopped storing one save per key, so sending again can no longer tell. */
  readonly canAskAgain: boolean;
  constructor(cause?: unknown, { canAskAgain = true }: { canAskAgain?: boolean } = {}) {
    super('The connection was lost, and it is not known whether this was saved.');
    this.name = 'SaveNotConfirmedError';
    this.cause = cause;
    this.canAskAgain = canAskAgain;
  }
}

/**
 * An earlier attempt of this save is stored, with other content than what was
 * sent now. Nothing of the present content was written.
 */
export class SaveAlreadyStoredError extends Error {
  /** The records that attempt stored, index-aligned with its operations. */
  readonly results: any[] | undefined;
  constructor(results?: any[]) {
    super('This was already saved, before the latest changes.');
    this.name = 'SaveAlreadyStoredError';
    this.results = results;
  }
}

// By name: a host can load two copies of this module.
export const isSaveNotConfirmed = (err: unknown): err is SaveNotConfirmedError =>
  (err as { name?: unknown } | null | undefined)?.name === 'SaveNotConfirmedError';

export const isSaveAlreadyStored = (err: unknown): err is SaveAlreadyStoredError =>
  (err as { name?: unknown } | null | undefined)?.name === 'SaveAlreadyStoredError';
