// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Flow reference syntax (`lint-flow-patterns.ts`) ──────────────────────────

/** Where a flow node reads `{{ }}`, shared by the two wrong-syntax entries. */
const FLOW_TEXT_SLOTS =
  'Double-brace `{{ }}` is the template dialect of a flow\'s text slots only: a notify `title` / ' +
  '`message` / `actionUrl` / `dedupKey`, an http `url` and `headers` values, a screen `title` / ' +
  '`description`, an `end` `message`.';

/** The literals and every other config value, shared by the two wrong-syntax entries. */
const FLOW_LITERALS =
  'A node\'s literals (a notify `sourceObject`, `actorId` and `payload`; an http `method`, `durable`, ' +
  '`timeoutMs` and `signingSecret`) and every config value outside the text and value slots are read as ' +
  'written: neither `{var}` nor `{{ }}` resolves there, and nothing evaluates a reference, braced or ' +
  'bare. A brace token in a literal is refused at `objectstack validate` and `registerFlow`, and in ' +
  '`signingSecret`, whose secret the flow credential store may hold, by the executor\'s parse. Write ' +
  'the value itself.';

/** What the spelling on the `fix:` line does not show, shared by the two wrong-syntax entries. */
const FLOW_CEL_CAVEATS =
  'Two CEL facts the spelling does not show. CEL refuses an absent variable or key where the template ' +
  'wrote nothing, so guard one that may be absent with `has()`, a step at a time from `vars`, which ' +
  'holds only the variables the run has bound: `has(vars.a) && has(vars.a.b) ? vars.a.b : null`, which ' +
  'writes (or, to a callee, hands) `null` where the template wrote nothing. And text with holes is one ' +
  'CEL concatenation: wrap a hole that is not a string in `string(…)`, and one that may be null in ' +
  '`coalesce(…, \'\')`, because CEL refuses `+ null`.';

/** A CRUD node's filter operand, shared by the two wrong-syntax entries. */
const FLOW_FILTER_OPERAND =
  'A filter operand envelope is evaluated before the query. One that evaluates to `null` refuses the ' +
  'node, because an absent condition does not narrow a query, it widens it; so where the value may be ' +
  'absent, route around the node with a `decision` rather than guarding it.';

/** Where an envelope at the string's place would not evaluate, shared by the two wrong-syntax entries. */
const FLOW_NO_ENVELOPE_POSITIONS =
  'Where an envelope at the string\'s own place would not evaluate, the `fix:` line names none. A ' +
  'string inside an object or list literal is stored as the object it spells, so compute the whole ' +
  'value as one CEL envelope that builds a CEL map or list literal with this string\'s spelling at its ' +
  'place (wrap each entry in `dyn(…)` where literal and computed values mix). A legacy `assignment` ' +
  'shape (the `assignments: [{ variable, value }]` array, or variables written as the config\'s own ' +
  'keys) evaluates nothing, so move the assignments into the canonical `assignments: { … }` map and ' +
  'write the envelope there.';

export const FLOW_DOUBLE_BRACE_INTERPOLATION_EXPLANATION: RuleExplanation = {
  rule: 'flow-double-brace-interpolation',
  covers: 'where `{{ }}` is a template, and what replaces it',
  paragraphs: [
    FLOW_TEXT_SLOTS + ' Anywhere else in a node\'s config a `{{ }}` renders nothing: the string is stored ' +
      'or sent as the literal text it spells.',
    'A value slot (a record write\'s `fields`, an `assignment` value, a filter operand, a callee\'s ' +
      'input map, a screen\'s prefill or record id, an http `body`) reads a CEL value envelope, ' +
      '`{ dialect: \'cel\', source: \'…\' }`, and no template: the value-slot refusal reads a `{{ }}` ' +
      'string\'s outer braces as literal text, so the build refuses it, and the spelling that refusal ' +
      'gives keeps the braces as text. The `fix:` line names the value-slot judge\'s own spelling of ' +
      'the holes the string means instead: each `{{ x }}` hole is the CEL path `x`.',
    FLOW_NO_ENVELOPE_POSITIONS,
    FLOW_CEL_CAVEATS,
    FLOW_FILTER_OPERAND,
    FLOW_LITERALS,
  ],
};

export const FLOW_BARE_DOLLAR_REFERENCE_EXPLANATION: RuleExplanation = {
  rule: 'flow-bare-dollar-reference',
  covers: 'how a bare `$` reference is written in each slot',
  paragraphs: [
    'A bare `$name.path` in a flow node\'s config is never resolved: it is stored or sent as the ' +
      'literal text it spells. How to write the reference depends on the slot the string sits in.',
    'In a text slot (where `{{ }}` is the template; `os explain flow-double-brace-interpolation` ' +
      'lists them) it becomes a hole, `{{ $error.message }}`, when the flow engine binds its `$` root. ' +
      'A hole over any other `$` name is refused: a variable the flow binds itself (a declared ' +
      'variable, an `assignment` target, an `outputVariable`, a `try_catch` `errorVariable`) is ' +
      'written without the `$`, and any other value is computed into a variable with an `assignment` ' +
      'node and written `{{ v }}`.',
    'In a value slot (a record write\'s `fields`, an `assignment` value, a filter operand, a ' +
      'callee\'s input map, a screen\'s prefill or record id, an http `body`) the reference is the CEL ' +
      'value envelope the spec\'s value-slot judge spells for the `{…}` token it names, and the ' +
      '`fix:` line carries that spelling: a `$` root the engine binds reads as that variable ' +
      '(`$error.message` is `vars["$error"].message`), and any other `$` root names the flow\'s own ' +
      'variable, written without the `$` (`$source.id` is `source.id`).',
    'The run user, `$User.Id`, is `current_user.id`. In a flow that can run without a user (a ' +
      'schedule, or a record change made by a system write) `current_user` is `null` and that read ' +
      'fails the run, so write `current_user != null ? current_user.id : null` there; the guarded form ' +
      'writes `null` where the template wrote nothing, which on `update_record` clears a stored value ' +
      'the template left alone. In a text slot, compute it into a variable with an `assignment` node ' +
      '(`assignments: { v: { dialect: \'cel\', source: \'current_user.id\' } }`) and write `{{ v }}`. ' +
      'Any other `$User` path never resolved: `current_user` carries only `id`, `positions`, ' +
      '`organizationId` and `isPlatformAdmin`, so read the user record by `current_user.id` with a ' +
      '`get_record` node (`objectName: \'sys_user\'`) and read the field off its `outputVariable`.',
    FLOW_NO_ENVELOPE_POSITIONS,
    FLOW_CEL_CAVEATS,
    FLOW_FILTER_OPERAND,
    FLOW_LITERALS,
  ],
};
