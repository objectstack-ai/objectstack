// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';
import { UNPROVISIONED_ANCHOR_CAUSE, UNPROVISIONED_ANCHOR_REMEDY } from './shared.js';

// ── A `get_record` node's sort ──────────────────────────────────────────────
// `validate-flow-read-sorts.ts`. The view and page sorts are
// `list-view-sort-search.ts`'s: they go through the REST list door, which a
// flow does not.

/** What the engine answers to a flow's sort, and why that differs from a view's. */
const FLOW_SORT_REACHES_THE_ENGINE =
  'A `get_record` node hands its `sort` to the data engine directly, not through the metadata API whose ' +
  'list door refuses an unknown sort name for a view. The engine refuses a sort by a field computed on ' +
  'read, by an internal field and, when the flow runs as the user, by a secret or password field and by a ' +
  'field that user may not read.';

/** Which entries go unjudged. */
const FLOW_SORT_SKIPS =
  'Not judged, so a miss is never a false finding: a templated object name (resolved from flow variables ' +
  'at run time), an object this stack does not define (it may come from another package) and an object ' +
  'with no authored field map. A field that declares `sortable: false` is not reported either: that key ' +
  'says what the list header, the Sort picker and the Data API offer, and a flow sorts by the stored ' +
  'column as written.';

export const FLOW_READ_SORT_FIELD_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'flow-read-sort-field-unknown',
  covers: 'what a flow does with a sort it cannot apply',
  paragraphs: [
    FLOW_SORT_REACHES_THE_ENGINE,
    'A name the object does not have is not among those, so it is not refused at run time. Measured on a SQL datasource: \'asc\' ' +
      'and \'desc\' return the same rows in the same order, and the run succeeds. A loop then visits the ' +
      'records in an arbitrary order, `limit` keeps an arbitrary few of them, and a read of one record ' +
      'returns an arbitrary one. The rule gates because nothing after the save would say so.',
    'A sort names one field of the object read, so an entry that is not one field name (`account.name`, a ' +
      'blank) is refused before this rule is asked, by the node\'s config contract. To order by a related ' +
      'record\'s value, store it in a field of the object and sort by that.',
    FLOW_SORT_SKIPS,
  ],
};

export const FLOW_READ_SORT_FIELD_UNSORTABLE_EXPLANATION: RuleExplanation = {
  rule: 'flow-read-sort-field-unsortable',
  covers: 'why a formula field cannot order a flow\'s read',
  paragraphs: [
    'A `formula` field\'s value is computed on read and never stored, so there is no column to order by. ' +
      FLOW_SORT_REACHES_THE_ENGINE + ' It refuses a formula field with `INVALID_SORT`, so the step fails and the ' +
      'run with it, on every run that reaches the node.',
    '`summary` and `autonumber` fields are stored and sort normally. A field two packages define at the ' +
      'same priority is not judged here: which definition wins is not stated by the stack.',
    FLOW_SORT_SKIPS,
  ],
};

export const FLOW_READ_SORT_FIELD_UNPROVISIONED_EXPLANATION: RuleExplanation = {
  rule: 'flow-read-sort-field-unprovisioned',
  covers: 'why a flow\'s sort by an unprovisioned anchor is lost',
  paragraphs: [
    UNPROVISIONED_ANCHOR_CAUSE,
    'A sort by such a name is dropped the way an unknown one is: the run succeeds and the records come ' +
      'back in no particular order. The rule is a warning because it cannot see the remote table, only ' +
      'that the platform provisions no storage; an author-declared column of the same name is one the ' +
      'author vouches for and is not reported.',
    UNPROVISIONED_ANCHOR_REMEDY,
  ],
};
