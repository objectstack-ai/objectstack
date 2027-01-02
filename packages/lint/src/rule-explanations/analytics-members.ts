// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Dataset and cube members the analytics doors refuse ─────────────────────
// `validate-dataset-measure-aggregates.ts`: two ids on one walk. What a
// JSON-stored column is, the cube leg and the shared skips are written ONCE.

/** What "JSON-stored" means — both ids. Held to the spec's three type sets by the rule's test. */
const JSON_STORED_COLUMN =
  'A JSON-stored column is a structured-JSON type — json, composite, repeater, record, location, ' +
  'address, vector — or a multi-value field: an inherently multi option type (multiselect, checkboxes, ' +
  'tags), or a multi-capable type (select, radio, lookup, user, file, image) flagged `multiple: true`. ' +
  'The same multi-capable type without the flag stores one value.';

/** Where the rule reads its columns, and what it never judges — both ids. */
const ANALYTICS_MEMBER_WALK =
  'Dataset measures and dimensions name their column with `field`; authored cubes (`analyticsCubes`) ' +
  'name it with a member\'s `sql`, resolved the way the analytics door resolves it — a hop the cube ' +
  'declares a join for reaches that join\'s object, any other hop is walked on the object graph ' +
  '("joined object" in the verdict), and the row wildcard `\'*\'` names no column. Never judged: an ' +
  'object this stack does not define or that has no readable field map, a path that does not resolve ' +
  '(`dataset-field-unknown` reports it), a leaf with no declared type, and, for a measure, an aggregate ' +
  'outside the table\'s vocabulary. At the runtime publish gate a `dataset` write carries no `analyticsCubes`, so ' +
  'the cube leg speaks on the CLI doors.';

export const MEASURE_AGGREGATE_FIELD_TYPE_REFUSED_EXPLANATION: RuleExplanation = {
  rule: 'measure-aggregate-field-type-refused',
  covers: 'which aggregates each field type accepts',
  paragraphs: [
    'A measure pairs an aggregate with a column, and the aggregate × field-type compatibility table ' +
      '(`AGGREGATE_FIELD_TYPE_COMPATIBILITY`, `@objectstack/spec/data`) decides which pairs are coherent. ' +
      'For a refused pair the number a backend returns is a property of the SQL dialect rather than of the ' +
      'data: SQLite coerces a `datetime` column\'s stored text by its leading digits, so `avg` over it ' +
      'returns the average YEAR with no error and no log, while another backend has no such function and ' +
      'fails at query time.',
    // Held equal to `AGGREGATE_FIELD_TYPE_COMPATIBILITY` by `validate-dataset-measure-aggregates.test.ts`.
    'The table\'s rows: `count` accepts every type, because it reads no value; `count_distinct` every ' +
      'type but the JSON-stored ones; `sum`: number, currency, rating, slider, progress, summary, ' +
      'boolean, toggle; `avg`: number, currency, percent, rating, slider, progress, summary, boolean, ' +
      'toggle; `min` and `max`: number, currency, percent, rating, slider, progress, summary, date, ' +
      'datetime, time, boolean, toggle.',
    'So the fix is a field of an accepted type, or an aggregate the field\'s declaration accepts. A ' +
      'quantity that must be added up or averaged has to be STORED as a numeric field and aggregated as ' +
      'one. The time BETWEEN two `datetime` fields of a record is not an aggregate over either one: it is ' +
      'a `duration: { from, to, unit }` measure (`measure-duration-field-type-refused`).',
    // Held equal to `VIRTUAL_FIELD_AGGREGATE_REMEDY` (`@objectstack/spec/data`) — the `fix:` line, and
    // the compile leg's remedy, for this pair — by `validate-dataset-measure-aggregates.test.ts`.
    'A `formula` field stores no value, whatever its `returnType` says, so `sum`, `avg`, `min` and `max` ' +
      'over one have no column to read, and a count substituted for the total is a plausible wrong ' +
      'number. A field of the formula\'s return type (`number` for a day count) carrying the same ' +
      '`expression` is stored: the engine computes it from the row every write stores and stores the ' +
      'result, so it aggregates like any field of that type. Two limits: rows stored before the field ' +
      'gained its `expression` hold no value until each is written again or `os migrate stored-expressions ' +
      '--apply` fills them, so a total over them reads low; and the expression is evaluated at the write, ' +
      'so one reading the clock or the current user keeps the value it had then. Its fix line reads: ' +
      'Computed on read, the field stores no value: make it a field of its return type with the same ' +
      '`expression` (computed and stored on write) and aggregate that. Counting records is a different ' +
      'question.',
    JSON_STORED_COLUMN,
    'The per-type row cannot see `multiple: true`, so `count_distinct` over a multi-capable field ' +
      'flagged that way is refused by the declaration: the value is a list stored as JSON, and ' +
      '`count_distinct` compares values for equality, which no two backends do alike for JSON — one ' +
      'counts every row apart, one compares the serialized text, another has no equality for the type ' +
      'and fails at query time.',
    'The same pair is refused later by the doors the member reaches: a dataset\'s by its compile ' +
      '(`400 DATASET_INVALID`), a cube\'s by the analytics door when a query names the measure ' +
      '(`400 INVALID_FIELD`). This rule makes the same refusal where the author is standing. A dotted ' +
      'path is judged on the leaf\'s own declaration, which the compile leg cannot see.',
    ANALYTICS_MEMBER_WALK,
    'Its advisory neighbour `measure-aggregate-incoherent` judges whether a number MEANS anything, so ' +
      '`sum` over a `percent` field is reported by both: an advisory about meaning, and this refusal ' +
      'about the contract.',
  ],
};

export const DIMENSION_JSON_STORED_FIELD_REFUSED_EXPLANATION: RuleExplanation = {
  rule: 'dimension-json-stored-field-refused',
  covers: 'why analytics does not group by a JSON-stored column',
  paragraphs: [
    'A dimension is a GROUP KEY: a dataset dimension compiles to a cube dimension whose `sql` is its ' +
      '`field`, and a query that selects it groups by that column. The analytics door refuses a grouped ' +
      'member whose column is JSON-stored with `400 INVALID_FIELD`, before any SQL is built, because a ' +
      'JSON value is no group key the SQL dialects share: one groups each serialized value apart, another ' +
      'refuses the statement. Every report, dashboard or query that selects the dimension gets that ' +
      'refusal instead of an answer, and no selection of it is served as a group.',
    'For a structured-JSON column, store the part of the document you group on in a field of its own ' +
      'and point the dimension at that field. For a multi-value field, filter by one member instead of ' +
      'grouping: a record query on the field\'s object with `where { FIELD: { $contains: VALUE } }` ' +
      'counts or lists the records that hold VALUE, one query per member.',
    JSON_STORED_COLUMN,
    ANALYTICS_MEMBER_WALK,
  ],
};

export const DIMENSION_VIRTUAL_FIELD_REFUSED_EXPLANATION: RuleExplanation = {
  rule: 'dimension-virtual-field-refused',
  covers: 'why analytics does not group by a formula field',
  paragraphs: [
    'A dimension is a GROUP KEY: a dataset dimension compiles to a cube dimension whose `sql` is its ' +
      '`field`, and a query that selects it groups (or date-buckets) by that column. A virtual field, a ' +
      '`formula`, is computed on read and never stored, whatever its `returnType`: no driver materialises ' +
      'a column for it, so there is nothing to group by. Every analytics face refuses such a group with ' +
      '`400 INVALID_FIELD` at `groupBy.N`, and the dataset compile refuses a dataset declaring one over its ' +
      'own object with `400 DATASET_INVALID`, so no report, dashboard or query is ever served from it. ' +
      'Before those refusals the group key reached the driver as a column that does not exist, or an ' +
      'engine that aggregates in memory put every row into one null group while the answer looked served.',
    'Denormalise the value: make it a stored field of its own on the object, of the formula\'s ' +
      '`returnType` (`number`, `text`, `boolean`, `date`, `currency` or `percent`) and carrying the same ' +
      '`expression`, which the engine computes and stores on every write, and point the dimension at that ' +
      'stored field. ' +
      'This rule makes the same ' +
      'refusal where the author is standing. A dotted path is judged on the leaf\'s own declaration.',
    ANALYTICS_MEMBER_WALK,
  ],
};

export const MEASURE_DURATION_FIELD_TYPE_REFUSED_EXPLANATION: RuleExplanation = {
  rule: 'measure-duration-field-type-refused',
  covers: 'which fields a duration measure measures between',
  paragraphs: [
    'A duration measure, `duration: { from, to, unit }` on a dataset measure, aggregates the time from one ' +
      'field to another on the same record: `avg`, `min`, `max` or `sum` of `to` minus `from`, as a number ' +
      'of `unit`s (seconds, minutes, hours or days). The time between two INSTANTS is the same number on ' +
      'every backend, so both fields must be declared `datetime`. A `date` is a calendar day and a `time` ' +
      'a wall clock, neither one an instant; a `text` holding ISO strings or a number holding epoch values ' +
      'is no instant the database knows, and each SQL family would read it its own way.',
    'So the fix is a `datetime` field of the dataset\'s own object in each slot, by its bare name. A ' +
      'record missing either instant takes no part in the aggregate, and a `to` earlier than its `from` ' +
      'counts as a negative duration.',
    'The dataset compile refuses the same column later, with `400 DATASET_INVALID` when a query is built. ' +
      'This rule makes the same refusal where the author is standing. A name the object does not declare ' +
      'is `dataset-field-unknown`\'s finding, and a field with no declared type is not judged.',
  ],
};

export const MEASURE_RECORD_MODE_UNGROUPED_REFUSED_EXPLANATION: RuleExplanation = {
  rule: 'measure-record-mode-ungrouped-refused',
  covers: 'a total over a per-record currency amount or unit quantity',
  paragraphs: [
    'An amount declared `currencyConfig: { currencyMode: \'record\', currencyField }` is a bare number whose ' +
      'currency lives in another field, one per record; a quantity declared `unitConfig: { unitMode: ' +
      '\'record\', unitField }` is the same with a unit. A `sum`, `avg`, `min` or `max` over it that does not ' +
      'group by that field adds numbers in different currencies or units (100 USD and 100 EUR summed to 200), ' +
      'so every query of such a measure must group by the code or unit field, and a query can only group by a ' +
      'dimension the dataset declares.',
    'So a dataset measure like that is refused unless the dataset declares a dimension over the code or unit ' +
      'field; the query then selects it with the measure and answers one row per currency or unit. For one ' +
      'total in the home currency, point the measure at the amount\'s home field ' +
      '(`currencyConfig.homeAmount.field`) instead. An amount whose currency follows its parent (`currencyField` ' +
      'is a path to the parent\'s code) has no grouping remedy: a dimension over that path groups by the ' +
      'parent\'s column, so only the home field gives one total.',
    'The dataset compile refuses the same dataset with `400 DATASET_INVALID`, and then the whole dataset, its ' +
      'other measures included, stops answering. This rule makes the same refusal where the author is standing. ' +
      'A measure along an `include` path is judged on the object the path reaches: a sum of `order.amount` needs ' +
      'a dimension over `order.currency_code`, and a dimension over the base object\'s own code does not group it.',
    'A react page\'s `<ObjectChart objectName aggregate={{…}}>` asks the server for the same total with no dataset ' +
      'between, and the query is refused with `400 INVALID_FIELD`, so the chart fails when the page is opened. ' +
      '`os validate`, `os lint` and `os build` refuse it under this id too, when `aggregate.groupBy` is not the code ' +
      'or unit field. To keep another category, such as a status, aggregate the amount\'s home field, or chart a ' +
      'dataset with a dimension over the code and one over the category. Not judged: an aggregate the page computes ' +
      'when it runs, a chart with a `{...spread}`, `data` or a `dataset`, a field reached by a path, and an object ' +
      'another package defines. A page saved on a server is not judged for it.',
    'A page\'s `object-chart`, `object-metric` and `element:number` blocks send the same query, so they are refused ' +
      'the same way, by the three commands and when the page is saved or published. An `object-metric` and an ' +
      '`element:number` draw one figure, so for one total aggregate the home field, and for one per currency use an ' +
      '`object-chart` grouped by the code. Not judged: a chart with a `dataset` or rows of its own, a field reached ' +
      'by a path, and an object another package defines.',
    'A formula field is computed on read and no server totals it, grouped or not: store the amount first.',
  ],
};

export const MEASURE_DERIVED_UNIT_MIXED_REFUSED_EXPLANATION: RuleExplanation = {
  rule: 'measure-derived-unit-mixed-refused',
  covers: 'adding a per-record-unit quantity to a value in another unit',
  paragraphs: [
    'A derived measure computes on the numbers its operands answer, with no units: a `sum` or `difference` ' +
      'of a quantity whose unit is per record (`unitMode: \'record\'`) and a measure in another unit field, a ' +
      '`fixed` unit or no declared unit adds kilograms to pounds or to plain counts, a number in no unit.',
    'So such a derived measure is refused. Derive it from measures over the same unit field, or drop the other ' +
      'operand. A `ratio` or `product` is not judged (a quantity per item is a real ratio), and neither is a ' +
      '`count` operand. The dataset compile refuses the same dataset with `400 DATASET_INVALID`.',
  ],
};
