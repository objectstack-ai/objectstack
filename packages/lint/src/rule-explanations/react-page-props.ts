// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';
import { UNPROVISIONED_ANCHOR_CAUSE, UNPROVISIONED_ANCHOR_REMEDY } from './shared.js';

// ── React page props (`validate-react-page-props.ts`) ───────────────────────
// Two ids forward `@objectstack/spec`'s own refusal of a chart prop. The
// verdict quotes it to its head — the key or value, and the schema's rename
// (`schemaRefusalHead()`); the shape note below is shared, and each entry
// names the keys its schema answers with a prescription instead.

/** How a forwarded chart-prop refusal is quoted — the two `<ObjectChart>` schema ids. */
const CHART_PROP_REFUSAL =
  'The prop is judged by PARSING its `@objectstack/spec/ui` schema, never by a second copy of its rules, ' +
  'so the vocabulary, the refinements and the unknown-key handling all arrive from the spec. Only a ' +
  'fully static literal is judged: a value built at run time is unknowable here, not wrong. The verdict ' +
  'quotes the schema\'s refusal to its verdict — the key or value that is wrong, and the schema\'s ' +
  'rename when it has one — and leaves out the sentence on why the key used to be dropped silently.';

export const REACT_CHART_DRILLDOWN_INVALID_EXPLANATION: RuleExplanation = {
  rule: 'react-chart-drilldown-invalid',
  covers: 'what an ObjectChart drillDown block accepts',
  paragraphs: [
    '`<ObjectChart drillDown={{…}}>` is checked against `ChartDrillDownSchema`, a closed shape. Until it ' +
      'was closed every key inside it, right or wrong, reached the renderer unchecked, and a misspelling ' +
      'was simply ignored at click time.',
    CHART_PROP_REFUSAL,
    'Keys the schema answers with a prescription rather than a rename, because each is real on another ' +
      'surface: `drilldown` (all lowercase) is `ReportSchema.drilldown`, a boolean on a summary or matrix ' +
      'report, while the chart\'s is `drillDown` and takes an object; `mode` is objectui\'s ' +
      '`object-data-table` drill key, and a chart drill is always the filtered-list kind, so delete it; ' +
      '`report` is a metric or pivot widget capability `<ObjectChart>` does not read; `view` and `sort` ' +
      'are declared by objectui\'s renderer-side type and read by no renderer, so delete them.',
  ],
};

export const REACT_CHART_AGGREGATE_INVALID_EXPLANATION: RuleExplanation = {
  rule: 'react-chart-aggregate-invalid',
  covers: 'what an ObjectChart aggregate accepts',
  paragraphs: [
    '`<ObjectChart aggregate={{…}}>` is checked against `ChartAggregateSchema`, a closed shape whose ' +
      '`groupBy` is a bare field name or a closed `{ field, dateGranularity?, alias? }`. Until both were ' +
      'closed an undeclared key was dropped at parse: `groupby` for `groupBy` degraded the chart to a ' +
      'single ungrouped point, `fn` for `function` fell back to the default, and `dateGranularty` for ' +
      '`dateGranularity` cost the date bucketing, all with `build` and `validate` green.',
    CHART_PROP_REFUSAL,
    'When no form of a union matches, the verdict keeps the forms whose complaint is about the value\'s ' +
      'content and drops one whose only complaint is that the whole value is another type — for an object, ' +
      'the bare-field-name form\'s "expected string" — unless every form says only that.',
    'Keys the schema answers with a prescription rather than a rename, because each is real one layer ' +
      'out: on the aggregate, `dateGranularity` and `alias` go inside the structured `groupBy`, `filter` ' +
      'and `objectName` are props of the chart itself, and `measures` is the dataset path\'s (an inline ' +
      'aggregate is one function over one field); inside `groupBy`, `function` belongs on the aggregate ' +
      'and a nested `groupBy` is the one you are already in.',
    'Every refusal the schema, the published react-blocks type and objectui\'s renderer agree on is an ' +
      'error. An absent `groupBy` is a warning, and it is a tolerance, not a supported shape: the ' +
      'aggregate returns one ungrouped row and the chart plots a single point; a single number belongs ' +
      'in an object-metric block. It stays a warning rather than an error only because promoting it is its ' +
      'own step.',
  ],
};

export const REACT_CHART_FIELD_UNPROVISIONED_EXPLANATION: RuleExplanation = {
  rule: 'react-chart-field-unprovisioned',
  covers: 'why a chart over an unprovisioned anchor shows nothing',
  paragraphs: [
    UNPROVISIONED_ANCHOR_CAUSE,
    'An `<ObjectChart>` aggregate whose `field` or `groupBy` names such an anchor reads a column that ' +
      'is empty on every row: grouping by it puts every row into one empty bucket, and aggregating it ' +
      'yields nothing. The query does not fail, so the chart renders and says nothing true.',
    'Only a name that resolved BECAUSE it is injected is judged: an author-declared column of the same ' +
      'name maps a remote column the author vouches for and is never reported. The finding is a warning ' +
      'because the rule cannot see the remote table, only that the platform provisions no storage for ' +
      'the anchor.',
    UNPROVISIONED_ANCHOR_REMEDY,
  ],
};

export const REACT_BLOCK_NEEDS_RECORD_CONTEXT_EXPLANATION: RuleExplanation = {
  rule: 'react-block-needs-record-context',
  covers: 'why a record block renders empty on a react page',
  paragraphs: [
    'The `record:*` blocks — `<RecordDetails>`, `<RecordHighlights>`, `<RecordRelatedList>`, ' +
      '`<RecordActivity>` and the rest, or `<Block type="record:…">` — render the record that a record ' +
      'page puts in context. A `kind:\'react\'` page never mounts that context, so the block renders ' +
      'empty however it is bound: the renderer does not read its `objectName` or `recordId`.',
    'They were withdrawn from the react tier for that reason, and the finding is an error because no ' +
      'binding makes the block render. A component the page declares itself under the same name ' +
      'shadows the injected one and is not judged. The `fix:` line names the block\'s react-tier ' +
      'replacement, or a record page.',
    'On a react page the record is ordinary React state, so the replacement binds it itself: ' +
      '`<ObjectForm>` by its own `objectName` / `recordId` props, `<ListView>` with the parent binding ' +
      'as an ordinary filter, and a strip or a stage bar by reading the record with ' +
      '`useAdapter().findOne` and laying it out in JSX.',
  ],
};

export const REACT_PAGE_SOURCE_UNPARSEABLE_EXPLANATION: RuleExplanation = {
  rule: 'react-page-source-unparseable',
  covers: 'what a react source that does not parse leaves unchecked',
  paragraphs: [
    'A `kind:\'react\'` page\'s source is parsed with TypeScript — never executed — so its component ' +
      'contract can be checked: props, field bindings, chart aggregates. A source with syntax errors is ' +
      'only partially recovered, and the checks read that recovered tree, so a problem in the part the ' +
      'parser could not read is reported by no rule.',
    'It is a warning, not a second syntax verdict. The syntax verdict on a react page is ' +
      '`react-page-syntax`\'s, which transpiles the source with Sucrase, the parser that actually compiles it, ' +
      'and the two parsers accept different sets: an octal literal such as `0755` parses in Sucrase and ' +
      'not in TypeScript, and `with (o) {}` the other way round. Erroring here would fail builds the ' +
      'platform\'s own transpiler accepts.',
  ],
};
