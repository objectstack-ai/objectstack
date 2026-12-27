// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The number an author writes in `body.memoryMb` covers all the memory the body
// keeps. A semantic entry and not a conversion: the key, its range and its
// default parse as they did, and how much a script needs, or how it reads less
// at a time, is for its author to decide.
export const entry: SemanticMigration = {
  id: 'body-memory-limit-covers-what-it-keeps',
  surface:
    'hooks[].body.memoryMb, actions[].body.memoryMb (an action an object carries inline included) and '
    + 'jobs[].body.memoryMb, and the default of 32 MB where a body states none: a body whose language is js that keeps '
    + 'more memory than that number in one run. What counts is everything the body builds and keeps and what is handed '
    + 'to it: ctx.input, ctx.previous, ctx.records, ctx.result and the answer of every ctx.api read. Most often it is a '
    + 'body that reads or writes many records in one call: under the default, 10,000 records of twenty short fields '
    + 'pass and 15,000 do not',
  replacement:
    'Read a page at a time (`limit`, then the next page) and keep only what the next step needs, select only the '
    + '`fields` the body uses, write in batches, or raise `body.memoryMb` on that hook, action or job, at most 256',
  reason:
    '`memoryMb` is the author\'s statement of how much memory a script may use, and it means the whole of what the body '
    + 'keeps. A run that keeps more ends with `InternalError: out of memory`, and catching the error does not let the '
    + 'body go on: no ctx call goes out after it, and a transaction the body left open is rolled back. Memory the body '
    + 'lets go of is free to use again. A value takes several times the size of its JSON while it crosses into or out '
    + 'of the body',
  acceptanceCriteria:
    'Run each hook, action and job that reads or writes many records in one call on the largest set of records it '
    + 'meets: the server log, and a job\'s run history, hold no line that names the script with '
    + '`InternalError: out of memory (its memory limit is N MB)`.',
  relevantWhen: { kind: 'stack-declares', keys: ['hooks', 'actions', 'objects', 'jobs'] },
};
