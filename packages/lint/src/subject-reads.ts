// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a rule reads a stack collection FOR, said at the read, and the recorder
 * that measures it.
 *
 * `os lint --item` judges one metadata item with no app around it. It reports a
 * rule only when the rule's verdict on that item needs nothing else, and it
 * measures that from the top-level stack keys the rule reads. Two reads of the
 * same key mean opposite things there:
 *
 *  - a WALK of `views` to judge each view from its own body has no bearing on
 *    the object being linted: with no view there is nothing to judge;
 *  - a RESOLUTION of a name against `objects` decides the verdict: with no
 *    object every name reads as dead.
 *
 * The value read is the same, so only the rule can say which one it does. It
 * says so by reading a walked collection through {@link subjectCollection}; any
 * other read of the stack (`stack.objects`) counts as a resolution. The default
 * is therefore the refusing side: a rule that says nothing is never credited
 * with a verdict it may not be able to give, and there is no list of rules to
 * keep.
 *
 * ⛔ Read a collection through {@link subjectCollection} only where each entry is
 * judged from its own body. A rule that also looks a name up in the same
 * collection reads it again, plainly, for that; the plain read is what is
 * recorded then. `item-lint.test.ts` in `@objectstack/cli` runs every rule both
 * ways over a small app with faults planted, and a finding only the lone item
 * has is a failure there.
 */

type AnyRec = Record<string, unknown>;

/** Under this key a recording stack hands out its walked-collection reader. */
const SUBJECT_READER = Symbol('subject-reader');

/** The key an enumeration of the stack is recorded under: it reads every key. */
export const EVERY_STACK_KEY = '(every key)';

/**
 * `stack[key]`, read to judge each of its entries from the entry's own body.
 * The value is exactly `stack[key]`; only a recording stack
 * ({@link recordStackReads}) tells the two reads apart.
 */
export function subjectCollection(stack: AnyRec, key: string): unknown {
  const reader = (stack as { [SUBJECT_READER]?: (key: string) => unknown })[SUBJECT_READER];
  return reader ? reader(key) : stack[key];
}

/**
 * The two keys `objectExtensionsByTarget` (`object-graph.ts`) reads an app's
 * object extensions from, read as walked collections: for a rule that judges
 * each extension's own fields or rules, and never folds them onto an object.
 */
export function subjectExtensions(stack: AnyRec): AnyRec {
  return {
    packages: subjectCollection(stack, 'packages'),
    objectExtensions: subjectCollection(stack, 'objectExtensions'),
  };
}

/** A stack that records which of its top-level keys are read, and how. */
export interface RecordingStack {
  /** Hand this to the rule. */
  stack: AnyRec;
  /** Keys read any other way: the rule may resolve against them. */
  resolved: Set<string>;
  /** Keys read through {@link subjectCollection}. */
  walked: Set<string>;
}

/** `stack` behind a proxy that records each top-level key a rule reads. */
export function recordStackReads(stack: AnyRec): RecordingStack {
  const resolved = new Set<string>();
  const walked = new Set<string>();
  const note = (key: string | symbol) => {
    if (typeof key === 'string') resolved.add(key);
  };
  const reader = (key: string): unknown => {
    walked.add(key);
    return stack[key];
  };
  const recording = new Proxy(stack, {
    get(target, key, receiver) {
      if (key === SUBJECT_READER) return reader;
      note(key);
      return Reflect.get(target, key, receiver);
    },
    has(target, key) {
      note(key);
      return Reflect.has(target, key);
    },
    getOwnPropertyDescriptor(target, key) {
      note(key);
      return Reflect.getOwnPropertyDescriptor(target, key);
    },
    // A copy or a walk of the stack sees every key a full stack would carry,
    // and what it reads through the copy is not seen here: every key.
    ownKeys(target) {
      resolved.add(EVERY_STACK_KEY);
      return Reflect.ownKeys(target);
    },
  });
  return { stack: recording, resolved, walked };
}
