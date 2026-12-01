// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Metadata-form predicate paths (`validate-predicate-path-refs.ts`) ───────
// A metadata-editing form's `visibleWhen` predicate, judged against the schema
// of the metadata type the form edits; the three ids share the scope.

/** Which predicates the three ids judge, and the oracle they ask (all three). */
const PREDICATE_FORM_SCOPE =
  'Judged: the `visibleWhen` predicates on a metadata-editing form — a `views[]` ' +
  'form, its default `form` or a `formViews` entry whose data source is `{ provider: \'schema\', ' +
  'schemaId }` — on its sections and fields, nested repeater rows included, where `data` is rebound ' +
  'to the ROW. A path is resolved against the Zod schema of the metadata type the form edits ' +
  '(`getMetadataTypeSchema(schemaId)`, the entry `saveMetaItem` validates the saved row against), ' +
  'never asked of CEL. A form bound to an ObjectQL object (`record.*`) is not judged: lookup ' +
  'traversal, injected columns and formula outputs leave that set open, and an error-level gate ' +
  'over an open set refuses good metadata.';

/** What a predicate that resolves to nothing does in the console (the two resolution ids). */
const PREDICATE_FAIL_OPEN =
  'A reference that resolves to nothing makes the predicate unevaluable, and the console\'s ' +
  'evaluator then fails OPEN — its settled behaviour: the element renders unconditionally, ' +
  'pixel-identical to one carrying no predicate at all, so nothing tells the author the condition ' +
  'is dead.';

export const PREDICATE_PATH_UNRESOLVED_EXPLANATION: RuleExplanation = {
  rule: 'predicate-path-unresolved',
  covers: 'how a predicate path is resolved, and where it stops',
  paragraphs: [
    PREDICATE_FAIL_OPEN,
    'Every reference must resolve against the schema the form edits. A `data.`-rooted path is walked ' +
      'segment by segment through that schema; the first segment it does not declare at that point is the ' +
      'verdict, and the `fix:` line names the nearest declared key, or up to twelve of the keys declared ' +
      'there. The syntax rules cannot see this: `data.tpye == \'formula\'` parses, is rooted, and is ' +
      'rooted on the right root.',
    PREDICATE_FORM_SCOPE,
    'Where the walk stops — a missed catch, never a false error: a scope that is not key-bearing (a ' +
      'record map\'s values, `unknown`, `any`, an array reached by `.`), below which nothing is ' +
      'judged; a record map\'s KEY segment (`data.fields.acme` accepts any `acme`); index access ' +
      '(`data.x[\'y\']`); a predicate that does not parse (`visibility-predicate-syntax` reports it); ' +
      'and a `schemaId` that resolves to no schema.',
  ],
};

export const PREDICATE_PATH_UNROOTED_EXPLANATION: RuleExplanation = {
  rule: 'predicate-path-unrooted',
  covers: 'why a bare schema key in a form predicate never matches',
  paragraphs: [
    'A metadata-editing form binds the row under edit as `data`, at every depth — inside a repeater ' +
      '`data` is the ROW, still spelled `data`: there is no implicit row scope — and never flattens its ' +
      'values to top level. A bare identifier that IS a key of the edited schema is that key with its ' +
      'root dropped: it resolves to nothing.',
    PREDICATE_FAIL_OPEN,
    'Narrower than `visibility-bare-identifier` on purpose: the schema-key membership makes the ' +
      'verdict unambiguous, and it reaches an identifier CEL itself declares, such as `type`, which ' +
      'the strict CEL checker reports as an overload rather than an unknown variable. Not reported: a ' +
      'comprehension-macro variable (`data.tags.all(t, …)`), and a word used only as the bare right ' +
      'operand of `==` / `!=`, which is `predicate-rhs-path-shaped`\'s literal slot.',
    PREDICATE_FORM_SCOPE,
  ],
};

export const PREDICATE_RHS_PATH_SHAPED_EXPLANATION: RuleExplanation = {
  rule: 'predicate-rhs-path-shaped',
  covers: 'why the right side of == or != is a literal',
  paragraphs: [
    'The metadata-admin evaluator resolves the LEFT side of `==` / `!=` as a path and hands the RIGHT ' +
      'side to its literal parser, which returns anything it does not recognise as a literal ' +
      'verbatim. So `data.a == data.b` compares `data.a` against the string "data.b": it is FALSE ' +
      'however equal the two values are — an `==` written this way hides the element on every row — ' +
      'and `data.a != data.b` is correspondingly TRUE. The supported subset is `path == \'literal\'` ' +
      'and `path != \'literal\'`, nothing wider, and the evaluator says so only in a development build.',
    'Two severities under one id. A dotted chain is an error: nobody writes one meaning its text, so ' +
      'there is no reading under which it worked. A bare word (`status == active`) is a warning: it ' +
      'compares as the text today, which is usually what was meant, but it is outside the subset and ' +
      'breaks when this surface moves to the real CEL evaluator, where a bare `active` is an ' +
      'undeclared reference.',
    'The bare word also reads as a `data.` root someone dropped, so the finding carries both ' +
      'readings and the `fix:` line names both spellings: quote the word (`== \'active\'`), which is ' +
      'what the surface renders today and so changes no behaviour, or move the field to the LEFT with a ' +
      'literal on the right (`data.active == \'yes\'`). Adding the root in place (`== data.active`) ' +
      'is not one of them: it is a path on the right, this id\'s error arm, parsed as the literal string ' +
      '"data.active" and so FALSE on every row. There is no spelling that compares two paths here. For ' +
      'that one position `visibility-bare-identifier` and `predicate-path-unrooted` stand down, so the ' +
      'author gets one prescription rather than three contradicting ones.',
    'The right-hand grammar is the console\'s own path-shaped-literal pattern, so the producer and the ' +
      'renderer refuse and warn about the same set; `true`, `false`, `null`, numbers and quoted strings ' +
      'are literals and never reported. The check asks about a POSITION, not a resolution, so it runs ' +
      'even where the form\'s schema is unknown.',
  ],
};
