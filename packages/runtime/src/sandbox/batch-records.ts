// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `ctx.records` of a hook body with `batch: true` (#46004): the records of one
 * insert handed into ONE sandbox run, and the change to each carried back.
 *
 * What a record is, and what it refuses, is what the in-process one of
 * `packages/objectql/src/batch-hooks.ts` is; one handler source must answer the
 * same on both. The write recorder is per record, for the reason the one of
 * `ctx.input` exists (`quickjs-runner.ts`): only the keys the body wrote go
 * back, so a hook that sets one field of one record has written nothing else.
 *
 * ⛔ Nothing of another package is imported here but types: a job body's worker
 * thread loads this file with the runner, at the start of every run.
 */

import type { QuickJSContext } from 'quickjs-emscripten';

/** One record as it crosses into the sandbox. */
export interface ScriptBatchRecord {
  index: number;
  input: Record<string, unknown>;
  /** The stored record; on `afterInsert` only. */
  result?: unknown;
}

/** What the body did to the `input` of one record. */
export interface ScriptBatchRecordWrite {
  input: Record<string, unknown>;
  /** The keys it assigned, defined or deleted. */
  keys: string[];
}

/** The two globals the install reads and removes: the records, and the refusals of the members `ctx` does not have. */
export const batchGlobals = (records: readonly ScriptBatchRecord[], refusals: Readonly<Record<string, string>> = {}): Record<string, unknown> => ({
  __batchRecords: records,
  __batchRefusals: refusals,
});

/**
 * Puts `records` on `__ctx`. `__batchCalls` holds the host's `title` and
 * `notice`, each taking the position of the record as its last argument. No
 * caller data is in the text: it crossed as the globals.
 */
export const INSTALL_BATCH_RECORDS = `(function () {
  var given = globalThis.__batchRecords, refusals = globalThis.__batchRefusals, calls = globalThis.__batchCalls;
  delete globalThis.__batchRecords; delete globalThis.__batchRefusals; delete globalThis.__batchCalls;
  var after = __ctx.event === 'afterInsert';
  var readOnly = function (value, what) {
    var refuse = function () {
      throw new TypeError('\`' + what + '\` is read-only in a hook with \`batch: true\`: the records are stored already. '
        + 'To change what is stored, set the field in a \`beforeInsert\` hook.');
    };
    var views = new WeakMap();
    var view = function (member) {
      if (typeof member !== 'object' || member === null) return member;
      if (!views.has(member)) {
        views.set(member, new Proxy(member, {
          get: function (t, k, r) { return view(Reflect.get(t, k, r)); },
          set: refuse, defineProperty: refuse, deleteProperty: refuse, setPrototypeOf: refuse,
        }));
      }
      return views.get(member);
    };
    return view(value);
  };
  var recorded = function (target, keys) {
    var note = function (ok, k) {
      if (ok && typeof k !== 'symbol' && keys.indexOf(k) < 0) keys.push(k);
      return ok;
    };
    return new Proxy(target, {
      set: function (t, k, v) { return note(Reflect.set(t, k, v), k); },
      defineProperty: function (t, k, d) { return note(Reflect.defineProperty(t, k, d), k); },
      deleteProperty: function (t, k) { return note(Reflect.deleteProperty(t, k), k); },
    });
  };
  var writes = [];
  var records = given.map(function (one, at) {
    var keys = [];
    writes.push({ input: one.input, keys: keys });
    var refuse = function (_t, k) {
      k = String(k);
      throw new TypeError('Cannot set \`record.' + k + '\` in a hook with \`batch: true\`: the fields of a record are in its \`input\`. '
        + (k === 'input' ? 'Set them one by one, \`record.input.<field> = …\`.' : 'Write \`record.input.' + k + ' = …\`.'));
    };
    return new Proxy({
      index: one.index,
      input: after ? readOnly(one.input, 'record.input') : recorded(one.input, keys),
      result: after ? readOnly(one.result, 'record.result') : undefined,
      title: function (field) { return calls.title(field, at); },
      notice: function (message) { calls.notice(message, at); },
    }, { set: refuse, defineProperty: refuse, deleteProperty: refuse });
  });
  Object.defineProperty(__ctx, 'records', { value: Object.freeze(records), enumerable: true, writable: false, configurable: false });
  Object.keys(refusals).forEach(function (member) {
    var refuse = function () { throw new TypeError(refusals[member]); };
    Object.defineProperty(__ctx, member, { get: refuse, set: refuse, enumerable: false, configurable: false });
  });
  Object.defineProperty(globalThis, '__batchWrites', { value: function () { return JSON.stringify(writes); } });
})();`;

/**
 * What the body did to each record, in the order they were handed in. Throws
 * when it cannot be read: the change to a record is never dropped in silence.
 */
export function readBatchWrites(vm: QuickJSContext, count: number, unreadable: () => Error): ScriptBatchRecordWrite[] {
  const read = vm.evalCode('globalThis.__batchWrites()');
  if (read.error) {
    read.error.dispose();
    throw unreadable();
  }
  const text: unknown = vm.dump(read.value);
  read.value.dispose();
  let writes: unknown;
  try {
    writes = JSON.parse(String(text));
  } catch {
    throw unreadable();
  }
  if (!Array.isArray(writes) || writes.length !== count) throw unreadable();
  return writes as ScriptBatchRecordWrite[];
}
