// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// Two flow-condition shapes that published and failed every run are now
// refused (#38959): a date-text fault hidden behind a text or boolean type
// mismatch graded a warning, and a text or boolean type mismatch spelled
// through an index read, record['FIELD'] / previous['FIELD']. A structured
// TODO, not a D2 conversion: what the author meant by the comparison or the
// span is not recorded, and the platform does not guess.
export const entry: SemanticMigration = {
  id: 'flow-condition-mismatch-warning-and-index-mismatch-refused',
  surface:
    'automation.Flow conditions (a start node config.condition, edges[].condition, a decision node\'s '
    + 'config.conditions[].expression) over the object the flow is typed against, and every record-scoped expression '
    + 'site that declares no fault outcome: a formula field expression, a field visibleWhen / settledWhen / '
    + 'uiReadonlyWhen, a field conditionalFormatting[].condition, a field group visibleWhen, an action visible / '
    + 'disabled / pressed, a sharing rule condition, the object uiReadonlyWhen. Not a flow value envelope (an '
    + 'assignment value, a create_record / update_record fields.* value): its verdict is unchanged. (1) A source that '
    + 'carries both a text or boolean type mismatch graded a warning (a flow that is not record-triggered, a bare name '
    + 'a node can rebind, a record-scoped site with no fault outcome) and a date-text fault: due_date - borrow_date > '
    + 'duration("1h") && record.title > 5, record.active > 5 && isoDate(picked_up_at) == "x". Before, the mismatch '
    + 'warning was the only finding; now the date-text verdict is the finding, an error: date-text-arithmetic-run-may-fail '
    + 'or date-text-call-run-may-fail on a flow that is not record-triggered; under bareNamesUnproven '
    + 'date-text-arithmetic-run-fails or date-text-call-run-fails over a record.FIELD read and the -run-may-fail codes '
    + 'over a bare one; date-text-arithmetic or date-text-call at a record-scoped site. Where the mismatch was an error '
    + 'already (a record-triggered flow, a sweep of the typed object, a site with a declared fault outcome) it keeps its '
    + 'code. (2) A text or boolean field read by index, record[\'FIELD\'] or previous["FIELD"], used with an arithmetic '
    + 'or ordering operator the run has no overload for, so it faults on every row: against a number '
    + '(record[\'title\'] > 5, record[\'active\'] + 1 > 3, previous[\'title\'] > 5) or against a boolean '
    + '(record[\'title\'] > record[\'active\']), also with a member read beside it, record[\'title\'] > 5 && '
    + 'record.status == "open" (before: the warning under bareNamesUnproven, and no field or the wrong one named). It '
    + 'now takes the type-mismatch verdict its member spelling takes (type-mismatch-run-fails, -sweep-run-fails, or the '
    + '-run-may-fail warning), named as its member spelling is: the field read inside the faulting operation first '
    + '(previous.notes > 5 && record[\'title\'] == "x" names previous.notes, #39105), else the first field of the '
    + 'faulting type in the field table the source reads in either spelling; the optional spellings record[?\'FIELD\'] '
    + 'and record.?FIELD read the field the same way and take the same verdict. Not the shape: an index '
    + 'read\'s date arithmetic against a number and its date-text verdicts, which keep their date-text codes; an '
    + 'ordering of a date read against a text field (which the run answers) with either side read by index, which '
    + 'keeps the verdict it had: unjudged where no member read is in the source (record[\'due_date\'] > '
    + 'record[\'title\']), otherwise the mismatch kept as before, named only by a member read, so under '
    + 'bareNamesUnproven it stays the warning (record.due_date > record[\'title\'], record[\'due_date\'] > '
    + 'record[\'title\'] && record.status == "open", record.due_date > title && record[\'notes\'] == "n"); an '
    + 'operand the field table does not type',
  replacement:
    'Compare like with like: a number field, text compared with text, or an explicit conversion (size(record.title) '
    + 'for the length, double(record.title) for the value, which itself faults on text that is not a number); a '
    + 'boolean compared with true or false. For a date: daysBetween(a, b) for the span in whole days, addDays(d, n) / '
    + 'addMonths(d, n) / daysFromNow(n) to shift it, date(...) before a timestamp-only call, and for a span in hours '
    + '(datetime(b) - datetime(a)).getHours()',
  reason:
    'A flow condition that faults fails the run (ADR-0032 section 1c). The authoring type check reported one finding '
    + 'per source and asked the text or boolean mismatch first; the date-text family was asked only when that answered '
    + 'nothing, so a mismatch graded a warning stood an every-run date-text fault in the same source down to that '
    + 'warning, and the source published. The more severe verdict now wins: over a warning the date-text family is '
    + 'asked, with the date fields alone typed where the mismatch met first would mask it. Separately, the record-root '
    + 'pass of the mismatch check was gated on the member spelling, so record[\'title\'] > 5 faulted every run and '
    + 'passed; an index read now opens it for the text and boolean mismatch. The date-text verdicts the index read '
    + 'took before keep their codes, and an index read beside a member read is found and named too, except as the '
    + 'name of a kept ordering of a date against a text field, which the run answers. In the same '
    + 'change a macro variable ordered against a text literal ([due_date, record.borrow_date].exists(d, d > '
    + '"2026-01-01"), which the runtime answers) is typed as an element of its list and no longer refused, in a '
    + 'condition and at a record-scoped site; a flow value envelope\'s date-text check, which stands down on a '
    + 'mismatch, keeps the macro typing it had, so no value that registered before is refused (that envelope shape '
    + 'is carried by its own card). There is no mechanical rewrite: what the comparison or the span meant is a '
    + 'judgement about the condition. ADR-0032 / ADR-0087.',
  acceptanceCriteria:
    'os validate and os build report no date-text-arithmetic, date-text-call or type-mismatch error on a flow '
    + 'condition or record-scoped expression carrying either shape; POST /api/v1/packages/PKG/publish-drafts publishes '
    + 'the flow; a run passes the condition instead of failing there. A stored flow carrying the shape in a condition '
    + 'still registers (registerFlow logs it as an advisory) and keeps failing at that condition on every run until it '
    + 'is rewritten and published; no flow value envelope verdict changes, so registerFlow refuses no stored flow it '
    + 'registered before.',
};
