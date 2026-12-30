// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── A read hook that limits filters (`validate-after-find-relation-cap.ts`) ──

export const HOOK_AFTER_FIND_RELATION_CAP_EXPLANATION: RuleExplanation = {
  rule: 'hook-after-find-relation-cap',
  covers: 'why an `afterFind` hook limits filters through its object',
  paragraphs: [
    'A list or a report can be filtered by a field of a related object, such as order lines by the status of ' +
      'their order. The database answers that in one statement, however many orders match. When an `afterFind` ' +
      'hook of the order runs on the read of the matching orders, the server reads their ids first, runs the hook ' +
      'on them, and matches the lines against what is left. It does so for at most 1,000 orders. When more match, ' +
      'the filter is refused with INVALID_FILTER / 400, because a list cut off at 1,000 would drop lines.',
    'A hook with no `condition` runs on every read, and so does one whose condition is `true`. Such a filter then ' +
      'works until the object has its 1,001st matching record, which tests with a few records never show.',
    'If the hook only fills in a value, give it a condition so that it runs only where that value is asked for. ' +
      'With a field `margin`, write: condition: P`!has(record.ast.fields) || \'margin\' in record.ast.fields`. The ' +
      'read of the ids asks for no such field, so the hook does not run on it and the limit does not apply. A list ' +
      'or a page that shows the field runs the hook as before. Every `afterFind` hook of the object needs such a ' +
      'condition: one hook without it is enough for the limit. ' +
      'Give no such condition to a hook that hides records or values: it has to run on every read. ' +
      'The other way out is to keep the value on an object of its own that no field points at.',
    'Reported for a hook on an object that a `lookup`, `master_detail`, `user` or `tree` field of the app ' +
      'points at, the columns the platform adds (`owner_id`, `created_by` and the like) included. A hook on ' +
      '`object: \'*\'` is reported once. A condition other than `true` is not judged: whether it holds is decided ' +
      'on each read, and where it holds on the read of the ids the limit applies.',
    'Not reported, because the ids are read there with or without a hook: a field that holds several records, an ' +
      '`external` object at either end, and two objects that declare different datasources. A field in another ' +
      'package that points at the object is not seen, and neither is a hook that a plugin registers in code.',
    'It is a warning: the hook works, and the app may never have that many records.',
  ],
};
