// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The build half of a refusal the runtime publish gate already gives: `os build`
// now judges `created_at` / `updated_at` at every flow and hook condition site, as
// the `flow-hook-condition-injected-column-null-guard-at-build` entry made it judge
// the other injected columns. Notice only: the publish gate refused these
// conditions before and still does, so nothing stored changes; no D2 conversion
// exists — see `replacement`.
export const entry: SemanticMigration = {
  id: 'flow-hook-condition-stamped-column-null-guard-at-build',
  surface:
    'automation.Flow start node config.condition, edges[].condition and decision branch expression of a '
    + 'record-triggered flow, and data.Hook condition on any event (afterInsert, afterUpdate, afterDelete, '
    + 'beforeUpdate, beforeDelete, and a hook that also lists a read event): *, /, % or a unary minus on '
    + 'record.created_at or record.updated_at, or an ordering or arithmetic operator on previous.created_at or '
    + 'previous.updated_at, with no != null guard, on an object that does not declare the column itself. Now '
    + 'refused by os validate / lint / compile / build as the runtime publish gate already refused it. An '
    + 'ordering comparison (<, <=, >, >=) over the current row\'s record.created_at / record.updated_at stays '
    + 'accepted where every event reads a stamped row, and so is a binary + or - (now() - record.created_at > '
    + 'duration(\'1h\')), which the publish gate refused before. Subtracting one column from the other is refused '
    + 'for its type: see injected-column-field-type-judged',
  replacement:
    'Guard each operand in the same branch: '
    + 'previous != null && previous.created_at != null && previous.created_at > …. A start condition\'s guard '
    + 'holds at every edge and branch of the flow. has() is no guard. For *, /, % or a unary minus on '
    + 'record.created_at or record.updated_at a guard repairs nothing: the runtime holds the column as text, so they '
    + 'fault on every row. Measure a span (now() - record.created_at) or convert with datetime() instead.',
  reason:
    'The publish gate judges a flow or hook condition over the object as served, where created_at and '
    + 'updated_at are declared nullable fields, and leaves out only an ordering, a + or a - over the current '
    + 'row\'s column, which a stored row never holds null in; previous is null on an '
    + 'insert. os build read the object as authored and judged the two columns only at a hook whose events '
    + 'include beforeInsert, so an author whose build was clean was refused at publish for the same condition. '
    + 'Both now give the same verdict. There is no mechanical rewrite: whether a null value should pass or fail '
    + 'the condition is the author\'s call.',
  acceptanceCriteria:
    'os build and os validate report no expression-invalid null-guard error naming record.created_at, '
    + 'record.updated_at, previous.created_at or previous.updated_at on the flow or hook condition; '
    + 'POST /api/v1/packages/PKG/publish-drafts publishes the flow or hook.',
  relevantWhen: { kind: 'stack-declares', keys: ['hooks', 'flows'] },
};
