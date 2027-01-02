// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';
import { UNPROVISIONED_ANCHOR_REMEDY } from './shared.js';

// ── Record writes (the body, flow-node and readonly write rules) ────────────
// Three surfaces write a record's fields by name: an L2 (`language: 'js'`)
// hook body, an L2 action body, and the `fields` map of a flow
// `create_record` / `update_record` node. Three families of rules ask the same
// questions of all three — does the field exist (`validate-hook-body-writes.ts`,
// `validate-action-body-writes.ts`, `validate-flow-node-writes.ts`), does it
// have storage, and is it writable through this channel
// (`validate-readonly-{flow,hook,action}-writes.ts`) — so the reasoning they
// share is written ONCE, as the constants below that every entry it explains
// references, and the families cannot drift apart. The rule files share their
// verdict clauses the same way.

/** Why the engine refuses a write that names an undeclared field — the three undeclared-field ids. */
const DECLARED_FIELD_DOOR =
  'The engine\'s declared-field door judges every caller-supplied write payload against the object\'s ' +
  'declared fields and refuses a key the object does not declare: INVALID_FIELD / 400, identically on ' +
  'every driver, before any statement is built. The whole payload is refused, so the correctly named ' +
  'fields beside the bad key never land either. The refusal arrives at run time, on whichever record ' +
  'first exercises the write and far from the line that made the mistake, which is why the rule ' +
  'reports it at author time, naming the field, the object and the write. Declared includes every field ' +
  'an `objectExtensions` entry of the same artifact adds to the object, which the registry serves.';

/** The cause and the consequence of writing an unprovisioned anchor — the three anchor ids. */
const UNPROVISIONED_ANCHOR_WRITE: readonly string[] = [
  'The registry injects system columns — the ownership anchors `owner_id` and `organization_id`, the ' +
    'audit family — into every object. On an ADR-0015 external object the remote database owns the ' +
    'schema, so the platform registers these anchors without provisioning a column: the name resolves, ' +
    'but no storage stands behind it.',
  'A write naming such an anchor can never land. The anchor exists only in the registered schema, which ' +
    'is what carries it PAST the write-path validator that refuses an undeclared name outright ' +
    '(INVALID_FIELD); the remote database is what rejects it. On a SQL remote that is an untyped driver ' +
    'error (`no such column`) that aborts the whole statement, so the correctly named fields of the same ' +
    'payload never land either; on a schemaless remote the key is persisted into a column no read ' +
    'surface returns.',
  'Only a name that resolved BECAUSE it is injected is judged: an author-declared column of the same ' +
    'name maps a remote column the author vouches for and is never reported. The finding is a warning ' +
    'because the rule cannot see the remote table, only that the platform provisions no storage for the ' +
    'anchor.',
];

/** What a body that does not parse leaves unchecked — the two body-source ids. */
const BODY_PARSE_FAILURE: readonly string[] = [
  'The body is parsed — never executed, never type-checked — so its writes can be checked. A body with ' +
    'a syntax error is only partially recovered by the parser, so the write set the checks read comes ' +
    'from that recovered tree: a write in the part the parser could not read is judged by no rule.',
  'It is reported rather than skipped because the body would otherwise come back with nothing to ' +
    'report — the same silence the undeclared write itself has at run time, this time wearing the ' +
    'checker\'s badge. It is a warning: it says what the checker could read, not a second syntax verdict.',
];

/** The static `readonly` strip — the flow and hook static-readonly ids. */
const READONLY_STATIC_STRIP =
  'The engine strips every static `readonly: true` field from a caller-supplied write payload, on ' +
  'UPDATE and on INSERT alike, unless the write runs in a system context. The strip is silent: the call ' +
  'or step still reports success, the rest of the payload lands, and on INSERT the column falls back to ' +
  'the field\'s `defaultValue`; only a run-time warning naming the dropped field records it. `readonly` ' +
  'governs the end-user and API surface, not trusted system writers, so a system context is the ' +
  'intended channel for maintaining such a field.';

/** The conditional `readonlyWhen` strip — the three readonlyWhen ids. */
const READONLY_WHEN_STRIP: readonly string[] = [
  'A `readonlyWhen` field is locked per record. On an UPDATE the engine strips it from the ' +
    'caller-supplied payload wherever its predicate is TRUE for the record being written over, and a ' +
    'bulk update strips it from every matched row once any one of them is locked. The strip is silent, ' +
    'so whether the write lands depends on the record\'s state, which is why the finding is a warning.',
  'Unlike the static `readonly` strip, the conditional lock is NOT waived by a system context, so ' +
    'elevation is no workaround. A value a `beforeUpdate` hook derives is not caller-supplied and does ' +
    'land, even on a locked record. An INSERT is never judged: there is no prior record for the ' +
    'predicate to read, and the engine runs no conditional strip there.',
];

/** How a flow CRUD node's `fields` map reaches the engine — the two flow readonly ids. */
const FLOW_FIELDS_CALLER_PAYLOAD =
  'A `create_record` or `update_record` node hands its `fields` map to the engine as a caller-supplied ' +
  'payload, under the flow\'s run identity: `runAs`, which defaults to \'user\'.';

/** How a hook body's `ctx.api` write reaches the engine — the two hook readonly ids. */
const HOOK_API_CALLER_PAYLOAD =
  'A hook\'s `ctx.api` is a scoped handle over the TRIGGERING operation\'s context, so on every ' +
  'non-system trigger a `ctx.api.object(NAME).update / updateById / insert(…)` payload is an ordinary ' +
  'caller-supplied one.';

export const HOOK_BODY_WRITE_UNKNOWN_FIELD_EXPLANATION: RuleExplanation = {
  rule: 'hook-body-write-unknown-field',
  covers: 'why an undeclared field write is refused',
  paragraphs: [
    'A hook body writes a record\'s fields through two channels, and both reach the same door. A ' +
      '`ctx.input.NAME = …` write mutates the triggering record: the sandboxed script runs clean, the ' +
      'value is copied back onto the record payload unfiltered, and the declared-field door runs a ' +
      'second time over the payload the `before*` hooks produced. A ' +
      '`ctx.api.object(NAME).insert / update / updateById(…)` write is a second, nested engine call: ' +
      '`ctx.api` is a scoped handle on the running engine, so its payload arrives as an ordinary CALLER ' +
      'write.',
    DECLARED_FIELD_DOOR,
    'What fails depends on the channel. A `ctx.input` write takes the triggering record write down with ' +
      'it: the record is never written, and the refusal names the field far from the body that wrote it. ' +
      'A `ctx.api` write lands nothing, and its refusal escapes the body and fails the operation that ' +
      'triggered the hook.',
    'A `ctx.input` write is judged against the hook\'s target objects, and a multi-target hook is ' +
      'reported only when the field is missing on every one of them: the body may branch per object. ' +
      'What the parser cannot pin down is skipped silently — a dynamic object name, an `object: \'*\'` ' +
      'hook\'s input, a target another package declares — because a false positive costs an advisory ' +
      'rule more than a miss. The rule stays a warning: it reads the body through a parser, never by ' +
      'running it.',
    'Only the literal write shapes in `HOOK_BODY_WRITE_PATTERNS` are checked: a computed key, a spread ' +
      'and an aliased `ctx.input` are not, so a clean run does not prove every write lands. The warning ' +
      'never blocks a build. The `fix:` line suggests the nearest declared or system column when one is ' +
      'close.',
  ],
};

export const HOOK_BODY_WRITE_UNPROVISIONED_ANCHOR_EXPLANATION: RuleExplanation = {
  rule: 'hook-body-write-unprovisioned-anchor',
  covers: 'why a write to an unprovisioned anchor never lands',
  paragraphs: [
    ...UNPROVISIONED_ANCHOR_WRITE,
    'On a hook body both write channels are judged. A `ctx.input` write is judged against the hook\'s ' +
      'target objects, and a multi-target hook is reported only when the anchor is unprovisioned on ' +
      'every one of them: the body may branch per object, so an anchor that is real on one target is a ' +
      'legitimate write there. A `ctx.api.object(NAME)` write is judged against the object it names.',
    UNPROVISIONED_ANCHOR_REMEDY,
  ],
};

export const HOOK_BODY_SOURCE_UNPARSEABLE_EXPLANATION: RuleExplanation = {
  rule: 'hook-body-source-unparseable',
  covers: 'what an unparseable body leaves unchecked',
  paragraphs: [
    ...BODY_PARSE_FAILURE,
    'The gating readonly rule on the same body (`hook-api-update-readonly-field`) skips an unparseable ' +
      'body rather than guess at what the unread part wrote, so this finding is the one that describes ' +
      'the problem.',
  ],
};

export const ACTION_BODY_WRITE_UNKNOWN_FIELD_EXPLANATION: RuleExplanation = {
  rule: 'action-body-write-unknown-field',
  covers: 'why an undeclared field write is refused',
  paragraphs: [
    'An action body persists records only through `ctx.api`: ' +
      '`ctx.api.object(NAME).insert({ … })`, `.update({ id, … })` or `.updateById(id, { … })` for one record, ' +
      'or `.update({ … }, { where, multi: true })` for every record a filter matches. `ctx.api` is a scoped handle on ' +
      'the running engine, so the payload arrives as an ordinary CALLER write. An action\'s `ctx.input` ' +
      'is its params bag, validated against the action\'s own `params`, so it is never resolved against ' +
      'fields.',
    DECLARED_FIELD_DOOR,
    'The nested write lands nothing, and its refusal escapes the body and fails the action. Hook bodies ' +
      'get the same check (`hook-body-write-unknown-field`) through the same extractor, so the two rules ' +
      'judge the same write shape the same way.',
    'Only the literal write shapes in `ACTION_BODY_WRITE_PATTERNS` are checked — today the ' +
      '`ctx.api.object(NAME)` call with a literal payload — so a clean run does not prove every write ' +
      'lands, and the `ctx.input` shapes are excluded because an action\'s input is its params bag. The ' +
      'warning never blocks a build. The `fix:` line suggests the nearest declared or system column when ' +
      'one is close.',
  ],
};

export const ACTION_RECORD_WRITE_DISCARDED_EXPLANATION: RuleExplanation = {
  rule: 'action-record-write-discarded',
  covers: 'why an assignment to the record snapshot is discarded',
  paragraphs: [
    'The runtime hands an action body a plain snapshot of the record as `ctx.record` and never writes it ' +
      'back: the handler returns the body\'s value and applies nothing to the record. So ' +
      '`ctx.record.NAME = …` changes a copy that dies with the sandbox, whether or not NAME is a declared ' +
      'field, and the action still returns success. The snapshot stays read-only by design: an action\'s ' +
      'write channel is `ctx.api`.',
    'This is its own rule id rather than a case of `action-body-write-unknown-field` on purpose: ' +
      'reporting only the undeclared half would imply that a write to a declared field persists, the ' +
      'false completion the rule exists to stop.',
    'It is reported only when the write is provably dead: `ctx.record` never leaves the body as a ' +
      'value. Handed to anything — an argument, an assignment, a spread, a return — the snapshot may be ' +
      'a payload under construction, so every write in that body is skipped. An alias ' +
      '(`const r = ctx.record`) counts as an escape; a property read does not. The warning never blocks ' +
      'a build.',
  ],
};

export const ACTION_BODY_SOURCE_UNPARSEABLE_EXPLANATION: RuleExplanation = {
  rule: 'action-body-source-unparseable',
  covers: 'what an unparseable body leaves unchecked',
  paragraphs: [
    ...BODY_PARSE_FAILURE,
    'The readonly rule on the same body (`action-api-update-readonly-when-field`) skips an unparseable ' +
      'body rather than guess at what the unread part wrote, so this finding is the one that describes ' +
      'the problem.',
  ],
};

export const ACTION_BODY_DOES_NOT_COMPILE_EXPLANATION: RuleExplanation = {
  rule: 'action-body-does-not-compile',
  covers: 'the wrapper an action body is compiled in',
  paragraphs: [
    'An action body is not a script of its own. The runtime pastes `body.source` into the body of ' +
      '`(async (input, ctx) => { … })` and calls it with the action\'s params and its context, so the ' +
      'statements share a scope with two parameters the author never wrote. A source that is valid on its ' +
      'own can fail to compile there, and then every run of the action fails, on every door, before any ' +
      'statement runs.',
    'The common case is declaring a parameter again: `const input = ctx.input || {}` or `let ctx = …` is a ' +
      'redeclaration, a SyntaxError. Read the params as `input` (they are also `ctx.input`), or give the ' +
      'local another name. `var input = …` is not a redeclaration and compiles.',
    'The rule compiles the body inside the same expression the runtime builds, from the same function, ' +
      'with this host\'s JavaScript engine and without running it. The runtime\'s engine is QuickJS. ' +
      'The two agree on redeclarations, grammar and strict-mode errors, and on almost every ' +
      'regular-expression pattern: an unterminated group, nothing to repeat, a class range out of order, ' +
      'a back-reference to a group the pattern does not name, a Unicode property name neither knows and an ' +
      'incomplete quantifier are refused by both, so they are refused here like any other compile error. ' +
      'Measured against Node 22\'s V8, the two differ on two pattern constructs, duplicate named capture ' +
      'groups and modifier groups (`(?i:…)`), and on three Unicode property names, `IDS_Unary_Operator`, ' +
      '`Modifier_Combining_Mark` and the script `Katakana_Or_Hiragana` (with their aliases): Node 22 ' +
      'refuses them and QuickJS runs them, so such a pattern is reported as a warning rather than refused (a ' +
      'later Node that accepts them reports nothing). A property name is judged by this host\'s Unicode ' +
      'tables; on a host whose tables are older than the measured Unicode 17.0, every property name it ' +
      'refuses is a warning. A literal that never closes on its line, or whose flags ' +
      'are not a flag set, is refused: QuickJS refuses it too. Syntax the host accepts and QuickJS does ' +
      'not is not caught here; at run time such an action answers a 500 that names the action and the ' +
      'compile error.',
  ],
};

export const ACTION_BODY_WRITE_CAPABILITY_UNDECLARED_EXPLANATION: RuleExplanation = {
  rule: 'action-body-write-capability-undeclared',
  covers: 'the grant a script action body\'s writes need',
  paragraphs: [
    'A script action body runs in the QuickJS sandbox with only the capabilities its `body.capabilities` ' +
      'lists (none by default). The sandbox installs the `ctx.api` write leaves (`insert`, `update`, ' +
      '`updateById`, `updateEach`, `delete`) behind `api.write`, and a call the ' +
      'body was not granted throws at the call site: the action answers `403 INSUFFICIENT_PRIVILEGES` ' +
      'every time it reaches the call, and nothing is written.',
    'A `find` or `findOne` with `lockRows: true` holds its records against other writers, so the sandbox asks for ' +
      '`api.write` on it too. That finding is a warning and does not block a build: the rule reads ' +
      '`lockRows: true` anywhere in the body\'s code and does not trace it to the call.',
    'The rule reads the body\'s source with comments, strings, template literals and regular expressions blanked, and finds ' +
      'a write leaf called through `ctx.api` (with `?.` allowed), through a local bound once to `ctx.api` ' +
      '(`const api = ctx.api`, or `api` destructured from `ctx`), or through a handle bound once to ' +
      '`.object(…)` (`const repo = ctx.api.object(\'x\'); repo.update(…)`). Each of those is also read ' +
      'off a local bound once to `ctx` itself (`const c = ctx; c.api.object(…)`). It does not parse or run ' +
      'the body: the runtime save door may load no parser. A write spelled another way is not found, ' +
      'which leaves the author where the sandbox would.',
    'To fix it, add `\'api.write\'` to the action\'s `body.capabilities` (Studio\'s action inspector ' +
      'draws the list), or remove the write. A body `os build` lowers from a handler gets the grant ' +
      'inferred from the same shapes, so a handler is not refused by its own build.',
  ],
};

/**
 * [#37815] The two ids beside `action-body-write-capability-undeclared`: every
 * other sandbox gate on an action body, and every gate on a hook body. One
 * paragraph set, worded per kind.
 */
const BODY_GATES_PARAGRAPH =
  'The sandbox gates these calls, each behind its own token: the `ctx.api.object(…)` read leaves (`find`, ' +
  '`findOne`, `count`, `aggregate`) behind `api.read`, the write leaves behind `api.write`, ' +
  '`ctx.api.transaction(…)` behind `api.transaction`, `ctx.log.debug|info|warn|error(…)` behind `log`, ' +
  '`ctx.crypto.randomUUID()` behind `crypto.uuid`, `ctx.email.send(…)` behind `email.send`, ' +
  '`ctx.activity.append(…)` behind `activity.append`, `ctx.workCalendar.workingDays(…)` behind `calendar.read` and ' +
  '`ctx.notification.send(…)` behind `notification.send`. A `find` or `findOne` with `lockRows: true` holds its ' +
  'records against other writers, so it needs `api.write` beside `api.read`; without it a hook body is warned about ' +
  'under this id, and an action body under `action-body-write-capability-undeclared`. A ' +
  'call the body was not granted throws at the call site with `403 INSUFFICIENT_PRIVILEGES`.';
const BODY_GATES_READING =
  'The rule reads the body\'s source with comments, strings, template literals and regular expressions blanked, and finds a gated ' +
  'call on the `ctx` member itself (with `?.` allowed), on a local bound once to it (`const log = ctx.log`, or ' +
  '`log` destructured from `ctx`), or, for the `ctx.api.object(…)` leaves, on a handle bound once to ' +
  '`.object(…)`; each of those also off a local bound once to `ctx` itself (`const c = ctx; c.log.info(…)`). ' +
  'It does not parse or run the body: the runtime save door may load no parser. A call spelled ' +
  'another way is not found, which leaves the author where the sandbox would.';

export const ACTION_BODY_CAPABILITY_UNDECLARED_EXPLANATION: RuleExplanation = {
  rule: 'action-body-capability-undeclared',
  covers: 'the grant an action body\'s other gated calls need',
  paragraphs: [
    'A script action body runs in the QuickJS sandbox with only the capabilities its `body.capabilities` ' +
      'lists (none by default). ' + BODY_GATES_PARAGRAPH + ' The action answers that refusal every time it ' +
      'reaches the call. A write without `api.write` has its own id, `action-body-write-capability-undeclared`.',
    BODY_GATES_READING,
    'To fix it, add the token the message names to the action\'s `body.capabilities` (Studio\'s action ' +
      'inspector draws the list), or remove the call. An action body the build lowered from an inline ' +
      '`target` function is judged the same way: its grant is the one the build inferred from its calls.',
  ],
};

export const HOOK_BODY_CAPABILITY_UNDECLARED_EXPLANATION: RuleExplanation = {
  rule: 'hook-body-capability-undeclared',
  covers: 'the grant a hook body\'s gated calls need',
  paragraphs: [
    'A hook body runs in the same QuickJS sandbox as an action body, with only the capabilities its ' +
      '`body.capabilities` lists (none by default). ' + BODY_GATES_PARAGRAPH + ' A hook body also has ' +
      '`ctx.title(FIELD)`, which reads the related record and needs `api.read`; `ctx.title()` with no argument ' +
      'needs no token. Under the hook\'s default `onError: \'abort\'` the refusal aborts the write that ran it.',
    BODY_GATES_READING,
    'To fix it, add the token the message names to the hook\'s `body.capabilities`, or remove the call. A hook ' +
      'body is never granted `email.send`, because a message cannot be taken back if the write that runs the ' +
      'hook rolls back: remove the `ctx.email.send` call and send the mail from an action, a job or a flow. ' +
      'A hook body the build lowered from an inline `handler` is judged the same way: its grant is the one the ' +
      'build inferred from its calls.',
  ],
};

export const BODY_UPDATE_FIELDS_AS_OPTIONS_EXPLANATION: RuleExplanation = {
  rule: 'body-update-fields-as-options',
  covers: 'which argument of update holds the fields',
  paragraphs: [
    '`ctx.api.object(NAME).update` takes `(data, options)`. One record is updated by naming its id among the ' +
      'fields, `update({ id, status: \'won\' })`; the second argument is the options bag (`where`, `multi` and ' +
      'the rest). A body that writes `update(id, { status: \'won\' })` hands the engine a bare id as the data and ' +
      'the fields as options. The engine refuses an option it does not execute, so the call throws and nothing is ' +
      'written: an action fails on every use, and a hook, under its default `onError: \'abort\'`, fails the write ' +
      'that ran it.',
    'A call is reported when it can never write, which is why the finding is an error. The engine lets an ' +
      'unknown option pass when its value is null, so a call is reported when one of the misplaced keys holds a ' +
      'value that cannot be null (a literal, an object, a list, `new Date().toISOString()`), or when the first ' +
      'argument is a record id and the second has neither `where` nor `multi`, because a bare id is refused as ' +
      'data too. A path is taken for a record id when its last name says so (`ctx.recordId`, `row.id`). A plain ' +
      'name (`id`, `leave_id`) is too, unless the body binds it to an object or to anything else that does not ' +
      'read as an id. A second argument that is a variable, or that holds a spread, a computed key or a method, ' +
      'is not judged.',
    BODY_GATES_READING,
    'To fix it, move the id and the fields into the first argument, `update({ id, status: \'won\' })`, or call ' +
      '`updateById(id, { status: \'won\' })`. To write every row a filter matches, call ' +
      '`update({ status: \'won\' }, { where: { … }, multi: true })`.',
  ],
};

export const BODY_DELETE_OPTIONS_INVALID_EXPLANATION: RuleExplanation = {
  rule: 'body-delete-options-invalid',
  covers: 'what the argument of delete must be',
  paragraphs: [
    '`ctx.api.object(NAME).delete` takes one argument, its options, and the record is named inside `where`: ' +
      '`delete({ where: { id } })`. A body that writes `delete(id)`, `delete(id, { … })` or `delete({ id })` gives ' +
      'the engine no `where`, and options it does not know. The engine refuses the call, so it throws and nothing ' +
      'is deleted: an action fails on every use, and a hook, under its default `onError: \'abort\'`, fails the ' +
      'write that ran it.',
    'A call is reported when it can never delete, which is why the finding is an error: the argument is missing, ' +
      'is a record id or a list, is an object with neither `where` nor `multi`, holds a key that is not an option ' +
      'with a value that cannot be null, or has a `where` with no `id` and no `multi` beside it. A plain name ' +
      '(`id`, `leave_id`) is taken for a record id unless the body binds it to anything that does not read as one, ' +
      'and so is a path by its last name (`ctx.recordId`, `row.leave_id`) unless the body puts something else in a ' +
      'member of that name. A path that ends in `id` or `_id` (`row.id`) is always taken for one. An argument in ' +
      'any other variable, a loop variable included, and an object with a spread, a computed key or a method are ' +
      'not judged.',
    BODY_GATES_READING,
    'To fix it, write `delete({ where: { id } })` for one record, or `delete({ where: { id: { $in: ids } }, multi: ' +
      'true })` for a list of ids. `multi: true` with any other filter deletes every record the filter matches, ' +
      'and with no filter every record in scope. If the call passes whole options held in a member whose name reads ' +
      'as a record id (`filters.id`, `ctx.input.byId`), give the member another name or write the options in the ' +
      'call.',
  ],
};

export const BODY_UNRUNNABLE_WRITE_EXPLANATION: RuleExplanation = {
  rule: 'body-unrunnable-write',
  covers: 'which write methods a script can run',
  paragraphs: [
    'On `ctx.api.object(NAME)` a script writes with `insert`, `update`, `updateById`, `updateEach` and `delete`. It ' +
      'cannot run `upsert`, `updateMany`, `deleteMany` or `deleteById`: a call throws and does nothing, whatever it is ' +
      'given. An action fails on every use, and a hook, under its default `onError: \'abort\'`, fails the write that ' +
      'ran it. Granting `api.write` changes nothing.',
    '`ctx.api` itself has no write. `ctx.api.update(…)`, `ctx.api.delete(…)` and every other write called there is "not a ' +
      'function", so name the object first: `ctx.api.object(NAME).update({ id, … })`. An `insert` there is reported as ' +
      '`body-unrunnable-read`, with the reads.',
    'The method alone decides it, which is why the finding is an error. A body is reported once for each such method it ' +
      'calls on `ctx.api`, and once for each it calls on the object, also where the call is caught, guarded or never reached. A method of the same name on anything else, a `Map` ' +
      'or an object of your own, is not judged. Neither is a write on `ctx.api` in a script that writes to `ctx.api` or to a ' +
      'handle, or hands one of them or the whole `ctx` on: it may have put a method of its own there.',
    BODY_GATES_READING,
    'For many records, write `update({ status: \'won\' }, { where: { … }, multi: true })` or `delete({ where: { … }, ' +
      'multi: true })`: each reaches every record the filter matches. For one record, write `delete({ where: { id } })`. ' +
      'For `upsert`, read the record with `findOne({ where: { … } })`, which needs the `api.read` capability, then call ' +
      '`update({ id, … })` when there is one or `insert({ … })` when there is none, and declare the field you match on ' +
      '`unique: true` so that two runs at once cannot insert it twice.',
  ],
};

export const UPGRADE_SCRIPT_UNKNOWN_FIELD_EXPLANATION: RuleExplanation = {
  rule: 'upgrade-script-unknown-field',
  covers: 'why a field stays declared while an upgrade script names it',
  paragraphs: [
    'An upgrade script corrects the rows an earlier version of the package wrote, and it runs on the version that ' +
      'carries it. A field it reads or writes that this version does not declare is refused, so the run stops in every ' +
      'organization of every customer, after the upgrade. That is why the finding is an error.',
    'A field is not free to go one release after the script that emptied it. A customer on 7.2 may upgrade to 7.4 ' +
      'directly, and then the script of 7.3 runs on 7.4. Keep the field declared for as long as the package carries a ' +
      'script that names it.',
    'The script is parsed, never run. Names written out in `where`, `fields`, `orderBy`, `groupBy`, `expand` and in the data of ' +
      'a write are read, also through a variable bound once. A computed name, a condition on a related record and an ' +
      'object of another package are not judged; such a name fails the first batch that reaches it.',
  ],
};

export const UPGRADE_SCRIPT_UNLISTED_OBJECT_EXPLANATION: RuleExplanation = {
  rule: 'upgrade-script-unlisted-object',
  covers: 'why an upgrade script lists the objects it writes',
  paragraphs: [
    'The `objects` of an upgrade script are what an administrator sees before the upgrade, and the platform holds the ' +
      'script to them: a write to any other object fails the batch. Reads are not limited and are not listed.',
    'Only a write whose object name is written out is found here. A computed name is judged when the script runs.',
  ],
};

export const UPGRADE_SCRIPT_SOURCE_UNPARSEABLE_EXPLANATION: RuleExplanation = {
  rule: 'upgrade-script-source-unparseable',
  covers: 'what an unparseable upgrade script means',
  paragraphs: [
    'The `body.source` of the script is not JavaScript, so no batch of it can run and its fields cannot be checked. ' +
      'A body that `os build` writes from a function in `handler` always parses; this finding is about one written by hand.',
  ],
};

export const BODY_UNRUNNABLE_READ_EXPLANATION: RuleExplanation = {
  rule: 'body-unrunnable-read',
  covers: 'which reads a script can run',
  paragraphs: [
    'A script reads with `find`, `findOne`, `count` and `aggregate` on `ctx.api.object(NAME)`. `ctx.api` itself has no ' +
      'read, so `ctx.api.findOne(…)` is "not a function", and so are `get`, `findById`, `list` and `first` on the ' +
      'object. A query key the method does not take is refused: a condition on a field belongs inside `where`, ' +
      '`sort` is `orderBy`, `select` is `fields`, `take` is `limit`, a `page` is an `offset` of (page - 1) * limit, and ' +
      '`count` and `aggregate` take no sort, projection or limit. So is a non-empty text, or a list with a written-out ' +
      'item, in place of the query: `find(\'abc\')`, `count([\'A\'])`. A ' +
      '`findOne` that names no record is refused too: `findOne()`, `findOne({})`, `findOne({ id })`, or an empty ' +
      '`where` with no `orderBy` and no `search`; and so is one whose query is a text, a number or a list.',
    'Each of these throws whatever the data is, which is why the finding is an error: an action fails on every use, ' +
      'and a hook, under its default `onError: \'abort\'`, fails the write that ran it. A read that throws only ' +
      'sometimes is not reported. `find({ id })` is one: it throws when `id` has a value, and when `id` is empty it ' +
      'answers every record, so write the `where` there as well. Neither is a query held in a variable, or one with ' +
      'a spread. A name that the script also uses for a parameter or a function is not followed. A script that writes to ' +
      '`ctx.api` or to a handle, or hands one of them or the whole `ctx` on, is not checked: it may have put a method of its ' +
      'own there (`repo.get = …`, `Object.assign(repo, …)`).',
    'The rule does not ask whether the script reaches the call or hears it fail. A call that is caught or guarded ' +
      '(`try`, `.catch`, `if (repo.get)`), one on a path that never runs, a query that is not awaited, and a call in a hook ' +
      'with `onError: \'log\'` are refused too, also where the script or the write completes today. So is a call of a method ' +
      'the script puts there without naming `ctx.api` or the handle (through `{ ...ctx }`, a prototype or `eval`): write ' +
      '`ctx.api.findOne = …`, or call the function by its own name. Text in a template literal nested inside another is read ' +
      'as code.',
    BODY_GATES_READING,
    'For one record, write `ctx.api.object(NAME).findOne({ where: { id } })`; it answers the record or `null`. For ' +
      'many, write `find({ where: { … }, orderBy: [{ field, order: \'desc\' }], limit: 20 })`. For the newest one, ' +
      'write `findOne({ orderBy: [{ field: \'created_at\', order: \'desc\' }] })`. For a number, write `count({ where: ' +
      '{ … } })`. Each needs the `api.read` capability.',
  ],
};

export const HOOK_ASYNC_RESULT_WRITE_EXPLANATION: RuleExplanation = {
  rule: 'hook-async-result-write',
  covers: 'why an async hook cannot change the result',
  paragraphs: [
    'On an `after*` event a hook may change `ctx.result`: set or remove a key, drop a row, assign another list. What ' +
      'it leaves there reaches the caller. An `async: true` hook is not waited for, so the answer has left by the ' +
      'time the hook is done, and its change to `ctx.result` is not used. Nothing fails, and the hook\'s other work ' +
      'still happens.',
    'The body is read, never run. A change is recognised on `ctx.result` itself, on a name bound to it or to one of ' +
      'its records, on the variable of a `for … of` over it, and on the parameter of a callback such as `forEach`. A ' +
      'change made through a function the record is handed to is not seen here; the runtime logs one warning per hook ' +
      'when a run did change the result.',
    'To fix it, drop `async: true` when the hook is there to change the result. When it only does work beside the ' +
      'answer, drop the change, and keep a value you compute in a variable of your own.',
  ],
};

export const HOOK_INSERT_RESULT_NOT_RECORD_EXPLANATION: RuleExplanation = {
  rule: 'hook-insert-result-not-record',
  covers: 'why an insert always answers a record',
  paragraphs: [
    'An insert answers the record it stored, as the hooks on `afterInsert` left it. When they leave a value on ' +
      '`ctx.result` that is no record (`null`, `undefined`, a text, a number, a boolean, a list), the caller gets the ' +
      'stored record all the same, and the server logs one warning. So `ctx.result = null` hides nothing.',
    'The body is read, never run. Only a value written out in the assignment is judged, not a name or the answer of a ' +
      'call. A hook that also runs on another event is not reported where that event can be answered with the value ' +
      'and the body looks at `ctx.event`, at `ctx.previous` or at the shape of the result. A value that a later line of ' +
      'the same block always replaces is not reported either.',
    'To hide a field from the caller, remove it from the record: `delete ctx.result.field`. To answer other content, ' +
      'assign a record: `ctx.result = { ...ctx.result, title }`. To refuse the insert, throw in a `beforeInsert` hook.',
  ],
};

export const SEED_RECORD_UNKNOWN_FIELD_EXPLANATION: RuleExplanation = {
  rule: 'seed-record-unknown-field',
  covers: 'which keys a seed record may carry',
  paragraphs: [
    'The seed load writes each record through the engine\'s insert, keys as authored. The insert door ' +
      'refuses a key the object does not declare, and the load runs in partial mode, so that record is ' +
      'dropped while the rest land: the build and the publish read as passed, and the first sign is a ' +
      '`[Seeder] … dropped record(s)` line at boot.',
    'A key is accepted when the engine\'s door accepts it: a field of the object as served (fields an ' +
      'object extension adds count), a system column the platform injects on that object (the owner, ' +
      'tenant and audit columns, unless the object opts out), or one of the columns every table carries ' +
      '(`id`, `created_at`, `updated_at`). A seed `columns` key that names none of them is refused too: ' +
      'its policy governs nothing, and the column it was meant for keeps the `always` default. A dataset ' +
      'whose object is not known, or whose object has no field map, is not judged.',
    'To fix it, spell the key as the field it means, declare the field on the object, or remove the ' +
      'key. `defineSeed` refuses such a key when it runs; this rule asks the same of a plain ' +
      '`data: [{ object, records }]` entry and of a seed saved at the runtime save door.',
  ],
};

export const SEED_NEEDED_ROW_NAMES_SAMPLE_EXPLANATION: RuleExplanation = {
  rule: 'seed-needed-row-names-sample',
  covers: 'why a seed row the app needs should not link to a sample row',
  paragraphs: [
    'A dataset with `sample: false` holds rows the app needs on every installation. Every other dataset is ' +
      'sample data: a company purges it, and an install can leave it out. A needed row that names a sample row ' +
      'in a reference field then has nothing to link to. The load leaves an optional link empty and refuses a ' +
      'row whose link is required.',
    'To fix it, move the row it names to a dataset with `sample: false`, or take the link out. An optional ' +
      'link that may be empty can stay: this is a warning.',
  ],
};

export const SEED_NEEDED_OBJECT_NOT_OWN_EXPLANATION: RuleExplanation = {
  rule: 'seed-needed-object-not-own',
  covers: 'why `sample: false` is for the objects of the package itself',
  paragraphs: [
    'A dataset with `sample: false` holds rows that come with the app on every installation, also where nobody ' +
      'asked for sample data. A package marks as needed only data of its own objects: an object it defines, not a ' +
      'platform object, one of another package, or one it only extends. `os validate`, `os lint` and `os build` ' +
      'refuse any other dataset with the key, and the install does too.',
    'To fix it, leave the key away. The rows then load as sample data.',
  ],
};

export const SEED_RECORD_KEY_REPEATED_EXPLANATION: RuleExplanation = {
  rule: 'seed-record-key-repeated',
  covers: 'why an upsert or update seed record needs a key of its own',
  paragraphs: [
    'An `upsert` or `update` seed load matches each record to the row an earlier load wrote by the dataset\'s ' +
      '`externalId` (`name` when it names none) and writes that row. It reads the object\'s rows once, before the ' +
      'dataset\'s first record, so two `upsert` records with the same key both found nothing on the first load ' +
      'and both were inserted: two rows for one key, reported as a success. Every later load found the one row ' +
      'the key reads and wrote both records over it in turn, so its values flipped and no replay was ever a ' +
      'no-op. An `update` load wrote both over that row every time.',
    'In those two modes the load now keeps the first record of a key and refuses each later one, naming both. ' +
      'This rule refuses the dataset before it loads: at `os validate`, `os build` and `os lint`, and when a ' +
      'seed is published at the runtime door. It compares each key field\'s literal value as text, so `1` and ' +
      '`\'1\'` are one key. A record that leaves a key field blank, or whose key holds an expression or a file ' +
      'reference, is left to the load, which judges it once the value is known. An `ignore` dataset (the ' +
      'default mode) is not judged: it never writes a row it matched, so its records keep loading as before.',
    'Two datasets of one object in one package can do the same across datasets. When both write (`upsert` or ' +
      '`update`), name the same key and set a column both name to different values, every load wrote the row ' +
      'once per dataset, the later value won, and the row was rewritten on every boot, install, upgrade and ' +
      'publish. The load now refuses the later record, naming both datasets, both record indexes, the key and the ' +
      'column. This rule judges the datasets of one package at `os validate`, `os build`, `os verify` and ' +
      '`os lint`, alike: on a stack composed of several packages it judges each package on its own, naming the ' +
      "dataset by its index in that package's `data`. Where " +
      'the stack also carries `data` at its top level beside `packages[]` (the additive shape), a top-level ' +
      "dataset that is a copy of a package's dataset is judged with that package only, and the top-level " +
      'datasets no package carries are judged together, named by their index in the top-level `data`. ' +
      'Publishing one seed item at the runtime door cannot see the other dataset, so there the load is what ' +
      'refuses it. ' +
      'Two packages are judged as well: when two packages\' writing datasets name one key and set a ' +
      'column both name to different values, the record of the package that stands later in the environment\'s ' +
      'load order (the configured apps in their order, then the installed packages) is refused, naming both ' +
      'packages, and the earlier package\'s value stays; a restart or a configuration reorder that puts the two ' +
      'the other way round keeps the other value once. Every door refuses it: the boot of each app, the ' +
      'per-organization replay, hot reload, install, upgrade, reseed and draft publish. ' +
      'At author time the union run of a composed stack judges its package bodies in the load ' +
      'order (dependency order, then `packages[]`), naming both packages, and no package\'s own run does. A ' +
      'masked column (`secret`, `password`) that two packages both set on one key is refused without ' +
      'comparing the values, and named by its column alone. ' +
      'Datasets that set ' +
      'different columns, or values the load stores as one, settle after the first load and stay legal, as does ' +
      'any pair with an `ignore` side or with `env` or `locale` lists that never load together. Only fields the ' +
      'object declares are compared, only where the two values are of one type or one is null, and never ' +
      '`id`, a ' +
      'reference or pointer (a text field with `referenceVia`) column, a roll-up, ' +
      'a masked field (`secret`, `password`) inside one package, or a date or time field (the load compares ' +
      'those in stored form); ' +
      'on a number or boolean field a whitespace-only value is a blank, as the write door stores it. Never ' +
      'compared is not settled: two datasets naming two different targets in one reference or pointer column, ' +
      'or two datasets of one package setting a ' +
      'masked field to two values or blanking it in one, still rewrite the row on every load.',
    'To fix it, remove one of the two records, or give the later one a key value of its own. When the records ' +
      'are meant to be different rows, key the dataset on a field, or a list of fields, whose values differ. ' +
      'When two datasets clash, keep the column in one of them only, or give it the same value in both. The same ' +
      'value does not settle a masked column (`secret`, `password`) that two packages both set, which is refused ' +
      'whatever the two values are: one of the two packages stops setting it, or makes its dataset `ignore`.',
  ],
};

export const LIST_VIEW_KANBAN_GROUP_FIELD_UNCATEGORICAL_EXPLANATION: RuleExplanation = {
  rule: 'list-view-kanban-group-field-uncategorical',
  covers: 'which fields a kanban board can draw its lanes from',
  paragraphs: [
    'A kanban board draws its lanes from the options of the field named by `groupByField`. A field with no ' +
      'options gets lanes from the values on the cards the board has loaded instead: a lookup gets one lane ' +
      'per record it names, a boolean gets two. For a text, number or date field that means one lane per ' +
      'distinct value, often one per card, no lane for a value no loaded card holds (so no card can be ' +
      'dragged there), and no lanes at all while the list is empty. A multi-valued field (`multiselect`, ' +
      '`checkboxes`, `tags`, or a `multiple` select or reference) puts a card holding several values in one ' +
      'lane named by all of them together.',
    'A warning: every card still renders and a drag still writes the lane\'s value, so the board groups, but ' +
      'not into lanes anyone chose. Judged on a list view whose `type` is `kanban`, against the group field\'s ' +
      'declaration. Not judged: a dotted `groupByField`, one that names no field (`list-view-field-unknown`), ' +
      'and a field whose type is not readable.',
    'To fix it, group the board by a single-valued `select` field (one lane per option), a boolean or a ' +
      'lookup; or show the field in a grid instead of board lanes. A stored, single-valued field (text, ' +
      'number, date) can be a grid grouping. A multi-valued field, a JSON-stored field (`json`, `address`, ' +
      '`composite` and the like) or a `formula` field can only be a grid column: the engine refuses to group ' +
      'a list by one (`400 INVALID_FIELD`), so a grid grouping on it opens on an error.',
  ],
};

export const LIST_VIEW_FILTER_FIELD_VIRTUAL_EXPLANATION: RuleExplanation = {
  rule: 'list-view-filter-field-virtual',
  covers: 'why a list view cannot filter on a formula field',
  paragraphs: [
    'A `formula` field is computed when a record is read and has no stored column. The engine therefore ' +
      'refuses every query whose filter names one (`400 INVALID_FIELD`), rather than answering with no ' +
      'records in both directions. A list view whose own `filter`, or a `userFilters.tabs[]` preset, keys on ' +
      'a formula sends that query on every open: the view shows the error and no records.',
    'An error, so the publish is refused and `os validate` and `os build` fail. Judged at an undotted filter ' +
      'key that resolves on the bound object; a dotted key whose head is a formula is `list-view-field-dotted`. ' +
      'The filter bar\'s field list (`userFilters.fields`) is not judged: it offers a field, it does not filter.',
    'To fix it, filter on the stored fields the formula reads, or keep the value in a stored field written ' +
      'when its sources change and filter on that; or remove the condition.',
  ],
};

export const DASHBOARD_WITHOUT_WIDGETS_EXPLANATION: RuleExplanation = {
  rule: 'dashboard-without-widgets',
  covers: 'why a dashboard needs a widget',
  paragraphs: [
    'A dashboard with `widgets: []` parses and publishes, and opens on its header over an empty canvas: the ' +
      'renderer draws no empty state for it, so a user reaching it from navigation sees nothing and is told ' +
      'nothing.',
    'A warning at every door (`os validate`, `os lint`, `os build` and the runtime publish door): the shape ' +
      'breaks no request, and the platform\'s own create steps write `widgets: []` and fill it afterwards ' +
      '(Studio, the spec\'s dashboard create seed, and `os generate dashboard`).',
    'To fix it, add a widget bound to a dataset, or remove the dashboard and any navigation entry that ' +
      'opens it.',
  ],
};

export const APP_NAVIGATION_EMPTY_EXPLANATION: RuleExplanation = {
  rule: 'app-navigation-empty',
  covers: 'why an app needs a navigation entry',
  paragraphs: [
    'The console opens an app on its first navigation entry. An app with no entry, in `navigation` or in any ' +
      '`areas[].navigation` (a `separator`, or a `group` with nothing under it, counts as nothing), opens on ' +
      'the "no access" empty state, for every member and for its author.',
    'A warning: Studio may save a new app before its first entry, and another package may contribute the ' +
      'entries (`navigationContributions`). Contributions this stack makes into the app are counted. Runs on ' +
      'the runtime `app` door as on `os validate`, `os lint` and `os build`.',
    'To fix it, add an entry that opens an object, a page, a dashboard or a report, or remove the app.',
  ],
};

export const OBJECT_UNREACHABLE_FROM_NAVIGATION_EXPLANATION: RuleExplanation = {
  rule: 'object-unreachable-from-navigation',
  covers: 'when an object is reachable from the app shell',
  paragraphs: [
    'An object is reachable when some app\'s navigation, or navigation the stack contributes into another ' +
      'package\'s app, names it in a `type: \'object\'` entry. The finding says only that no navigation ' +
      'entry opens the object\'s list; it does not say no user can reach a record some other way.',
    'A warning, on `os validate`, `os lint` and `os build` only: the verdict reads every app and object of ' +
      'the stack, which the runtime door\'s per-write snapshot does not carry. Not judged: a stack with no ' +
      'app and no contributed navigation; an object with a `master_detail` field, or one another object ' +
      'names in `relatedLists` (it shows on its parent\'s record page); an object a page names when a ' +
      '`type: \'page\'` entry opens that page; and an object whose `enable.apiEnabled` is `false`.',
    'To fix it, add a `type: \'object\'` entry for it to an app\'s navigation, or name it in its parent ' +
      'object\'s `relatedLists`.',
  ],
};

export const OBJECT_WITHOUT_VIEW_EXPLANATION: RuleExplanation = {
  rule: 'object-without-view',
  covers: 'what an object opened from navigation shows with no view',
  paragraphs: [
    'An object a navigation entry opens as a list (an entry with no `recordId`), with no `listViews` entry ' +
      'and no `views` item bound to it, ' +
      'opens on an "All records" tab the console builds itself: the name field followed by `highlightFields`, ' +
      'or by the first five fields in declared order, with no filter, sort or grouping and no other tab.',
    'A warning, on `os validate`, `os lint` and `os build` only, for the reason `object-unreachable-from-' +
      'navigation` gives. Judged only for objects navigation opens, the one place that list is shown.',
    'To fix it, declare the list users should see: a `listViews` entry on the object, or a `views` entry ' +
      'bound to it.',
  ],
};

/** Shared by the hook and job compile rules: the two bodies run in one wrapper. */
const CTX_BODY_COMPILE: readonly string[] = [
  'The rule compiles the body inside the same expression the runtime builds, from the same function, ' +
    'with this host\'s JavaScript engine and without running it, and reads the failure the way ' +
    '`action-body-does-not-compile` does: a regular-expression pattern Node 22 refuses as a duplicate ' +
    'named capture group, a modifier group or a Unicode property name only QuickJS knows ' +
    '(`IDS_Unary_Operator`, `Modifier_Combining_Mark`, `Katakana_Or_Hiragana`) is a warning, because the ' +
    'runtime\'s QuickJS runs it; ' +
    'every other compile failure, every other pattern failure and a literal that never closes or whose ' +
    'flags are not a flag set included, is refused. Syntax the host accepts and QuickJS does not is not ' +
    'caught here; at run time such a body fails with a sentence that names it and the compile error.',
];

export const HOOK_BODY_DOES_NOT_COMPILE_EXPLANATION: RuleExplanation = {
  rule: 'hook-body-does-not-compile',
  covers: 'the wrapper a hook body is compiled in',
  paragraphs: [
    'A hook body is not a script of its own. The runtime pastes `body.source` into the body of ' +
      '`(async (ctx) => { … })` and calls it with the hook\'s context, so the statements share a scope with ' +
      'a parameter the author never wrote. A source that is valid on its own can fail to compile there, and ' +
      'then every run of the hook fails before any statement runs.',
    'The common cases are declaring the parameter again (`const ctx = …`, `let ctx`), declaring any name ' +
      'twice with `let` / `const`, and grammar errors. Use `ctx` as it is, or give the local another name ' +
      '(`const input = ctx.input || {}`).',
    ...CTX_BODY_COMPILE,
    'The parse check on the same body (`hook-body-source-unparseable`) uses a parser, which reports no ' +
      'redeclaration and no other early error, so it passes most bodies this rule refuses.',
  ],
};

export const JOB_BODY_DOES_NOT_COMPILE_EXPLANATION: RuleExplanation = {
  rule: 'job-body-does-not-compile',
  covers: 'the wrapper a job body is compiled in',
  paragraphs: [
    'A job body runs in the hook\'s wrapper, `(async (ctx) => { … })`: a job has no input to hand in, so ' +
      '`ctx` is its whole surface. A source that is valid on its own can fail to compile there, and then ' +
      'every scheduled run of the job fails before any statement runs.',
    'The common cases are declaring the parameter again (`const ctx = …`, `let ctx`), declaring any name ' +
      'twice with `let` / `const`, and grammar errors. Use `ctx` as it is, or give the local another name ' +
      '(`const api = ctx.api`).',
    ...CTX_BODY_COMPILE,
  ],
};

export const FLOW_SCRIPT_BODY_DOES_NOT_COMPILE_EXPLANATION: RuleExplanation = {
  rule: 'flow-script-body-does-not-compile',
  covers: 'the wrapper the script of a flow step is compiled in',
  paragraphs: [
    'The `body` of a flow\'s `script` step runs in the hook\'s wrapper, `(async (ctx) => { … })`, and reads the ' +
      'values of the step\'s `inputs` as `ctx.input`. A source that is valid on its own can fail to compile ' +
      'there, and then every run that reaches the step fails before any statement runs.',
    'The common cases are declaring the parameter again (`const ctx = …`, `let ctx`), declaring any name ' +
      'twice with `let` / `const`, and grammar errors. Use `ctx` as it is, or give the local another name ' +
      '(`const input = ctx.input`).',
    ...CTX_BODY_COMPILE,
  ],
};

export const FLOW_SCRIPT_CAPABILITY_UNDECLARED_EXPLANATION: RuleExplanation = {
  rule: 'flow-script-capability-undeclared',
  covers: 'what the script of a flow step may call',
  paragraphs: [
    'A `script` step computes a value and returns it. Its `body` may write to the log (`log`) and make an id ' +
      '(`crypto.uuid`), each named in `body.capabilities`; the sandbox refuses a call that is not named there, ' +
      'at every run that reaches it, and the step fails.',
    'The step has no access to records, mail, activity, notifications or the working calendar, so naming `api.read`, `api.write`, ' +
      '`email.send`, `activity.append`, `calendar.read` or `notification.send` is refused as well. The other steps of the flow do that work: read a record with ' +
      '`get_record` before the script and pass its value in `inputs`, write the returned value with ' +
      '`create_record` or `update_record`, and send a message with `notify`.',
  ],
};

export const ACTION_BODY_WRITE_UNPROVISIONED_ANCHOR_EXPLANATION: RuleExplanation = {
  rule: 'action-body-write-unprovisioned-anchor',
  covers: 'why a write to an unprovisioned anchor never lands',
  paragraphs: [
    ...UNPROVISIONED_ANCHOR_WRITE,
    'On an action body only the `ctx.api.object(NAME)` write is judged: an action\'s `ctx.input` is its ' +
      'params bag, not a record, and its `ctx.record` is a snapshot the runtime never writes back ' +
      '(`action-record-write-discarded`).',
    UNPROVISIONED_ANCHOR_REMEDY,
  ],
};

export const FLOW_NODE_WRITE_UNKNOWN_FIELD_EXPLANATION: RuleExplanation = {
  rule: 'flow-node-write-unknown-field',
  covers: 'why an undeclared field write is refused',
  paragraphs: [
    'A `create_record` or `update_record` node hands its `fields` map to the data engine directly — the ' +
      'flow executor calls the engine\'s insert or update, not the metadata API — so the map arrives as an ' +
      'ordinary caller payload.',
    DECLARED_FIELD_DOOR,
    'The node folds the refusal into a step failure, so the run fails. On `create_record` the row is ' +
      'never created at all, so every later node that expected the new record\'s id is working from a ' +
      'record that does not exist.',
    'This rule gates where the hook and action body rules advise: nothing here is parsed — the key and ' +
      'the object name are both literal metadata — so a finding is a certainty. Not judged: a templated ' +
      'object name (resolved from flow variables at run time), a non-literal `fields` map, a dotted key ' +
      '(a nested path the document drivers forward verbatim) and an object another package declares. ' +
      '`runAs` is not consulted: no run identity conjures a column.',
  ],
};

export const FLOW_NODE_WRITE_UNPROVISIONED_ANCHOR_EXPLANATION: RuleExplanation = {
  rule: 'flow-node-write-unprovisioned-anchor',
  covers: 'why a write to an unprovisioned anchor never lands',
  paragraphs: [
    ...UNPROVISIONED_ANCHOR_WRITE,
    'On a flow the `fields` map of a `create_record` or `update_record` node is judged against the ' +
      'node\'s literal object name. This finding is a warning where the node\'s undeclared-field finding ' +
      'is an error: that one is a certainty about this stack, this one is a claim about a remote schema ' +
      'the build cannot see.',
    UNPROVISIONED_ANCHOR_REMEDY,
  ],
};

export const FLOW_UPDATE_READONLY_FIELD_EXPLANATION: RuleExplanation = {
  rule: 'flow-update-readonly-field',
  covers: 'why a readonly field write is silently dropped',
  paragraphs: [
    FLOW_FIELDS_CALLER_PAYLOAD,
    READONLY_STATIC_STRIP,
    'A `runAs: \'system\'` flow bypasses the static strip and legitimately maintains readonly fields ' +
      '(users cannot edit them, automation does), so it is never reported here; the same flow is still ' +
      'judged for `readonlyWhen` fields, whose lock elevation does not waive. A `create_record` on a ' +
      'platform-internal object (an engine-owned, append-only or better-auth bucket, or a `sys_` name) ' +
      'is not judged: the engine runs no create-side strip there. The rule gates because a literal ' +
      'field name against a declared `readonly: true` is a certain no-op.',
    'So if automation is meant to maintain the field, declare the flow `runAs: \'system\'`; otherwise ' +
      'remove the field from the node. Seeding a readonly column at create time is a SYSTEM act, so a ' +
      '`create_record` has a third route: stamp the value in a `beforeInsert` hook on the object, because a ' +
      'hook-assigned key is the hook\'s write, not a caller-supplied one, and survives the strip.',
    'Elevation has one limit where a person starts the flow. A button, an action, an endpoint or the ' +
      'trigger route does not let a user start an `autolaunched`, `record_change` or `schedule` flow ' +
      'declared `runAs: \'system\'`: it answers 403 `PERMISSION_DENIED`, because those types start on ' +
      'their own trigger or from a parent flow\'s `subflow` node. So for a flow a user starts from a ' +
      'button, the elevated routes are a `screen` or `api` flow declared `runAs: \'system\'` (it admits ' +
      'whoever holds the capabilities its `requiredPermissions` names), or a user-run flow whose ' +
      '`subflow` node calls the elevated flow, which then writes as the system.',
  ],
};

export const FLOW_UPDATE_READONLY_WHEN_FIELD_EXPLANATION: RuleExplanation = {
  rule: 'flow-update-readonly-when-field',
  covers: 'why a readonlyWhen field write may not land',
  paragraphs: [
    FLOW_FIELDS_CALLER_PAYLOAD,
    ...READONLY_WHEN_STRIP,
    'So a `runAs: \'system\'` flow is judged here like any other, and the verdict names the run ' +
      'identity it was judged under. Only `update_record` is judged.',
    'To fix it, derive the value in a `beforeUpdate` hook on the record\'s own object, or make sure the ' +
      'node only targets records whose `readonlyWhen` predicate is FALSE; otherwise remove the field from ' +
      'the `update_record` node. The warning never blocks a build.',
  ],
};

export const FLOW_UPDATE_SUMMARY_FIELD_EXPLANATION: RuleExplanation = {
  rule: 'flow-update-summary-field',
  covers: 'why a roll-up summary field write is dropped',
  paragraphs: [
    FLOW_FIELDS_CALLER_PAYLOAD,
    'A roll-up `summary` field is computed by the engine from its child records, so the engine treats it ' +
      'as `readonly: true` on create and on update whether or not the field declares it. A value a ' +
      'flow\'s update sends for it is dropped whatever the flow runs as, `runAs: \'system\'` included, ' +
      'and so is the value a `runAs: \'user\'` create sends; the rest of the write lands, the step still reports ' +
      'success and the drop is reported as `readonly`; under `strictReadonlyWrites` the whole write is ' +
      'refused. A created record starts the column as if no child record existed: `0` for `count` and ' +
      '`sum`, empty for `min`, `max` and `avg`.',
    'Reported as a warning, so it never blocks a build. A roll-up that declares `readonly: true` is ' +
      'reported as `flow-update-readonly-field` instead, which does, when the flow is not ' +
      '`runAs: \'system\'`. A `runAs: \'system\'` create stores the value and is not reported, and neither is ' +
      'a create on a platform object, which the create-side strip does not judge.',
    'To fix it, remove the field from the node: the engine recomputes the value whenever a child record ' +
      'is created, changed or deleted. For another number, a total with tax for example, declare a field of ' +
      'its own with an `expression` that reads the roll-up. To change what it adds up, change the child records or the ' +
      'roll-up\'s `summaryOperations`.',
  ],
};

export const HOOK_API_UPDATE_READONLY_FIELD_EXPLANATION: RuleExplanation = {
  rule: 'hook-api-update-readonly-field',
  covers: 'why a readonly field write is silently dropped',
  paragraphs: [
    HOOK_API_CALLER_PAYLOAD,
    READONLY_STATIC_STRIP,
    'Never reported, because it never reaches the strip: a hook that declares `runAs: \'system\'` (its ' +
      '`ctx.api` gets a system context, so the write lands and the triggering user is still stamped on ' +
      'the record), and a `ctx.input.NAME = …` stamp in the record\'s own `beforeInsert` / `beforeUpdate` ' +
      'hook, a server value rather than a caller\'s, which survives the strip. The rule keys on the write ' +
      'channel, not the field, so that correct stamp is never touched. `ctx.api.sudo()` is no way out ' +
      'from a body: `sudo()` lives on the in-process scoped context and is not marshalled into the ' +
      'sandbox, so calling it is a TypeError at run time.',
    'Seeding a readonly column at create time is a SYSTEM act, so the two routes are the remedy whichever ' +
      'verb the body calls: `runAs: \'system\'` on this hook, or the own-hook stamp — on an update the ' +
      'recommended shape, since a value automation maintains belongs on the record\'s own hook. Otherwise drop ' +
      'the field from the payload, or drop `readonly: true` from the field.',
    'The rule gates because both halves are declared in this stack: the field\'s `readonly` and the ' +
      'body\'s literal `ctx.api` write. `id` in an update payload is the write\'s address, not a field ' +
      'write, and is not judged; a body that does not parse is skipped, and its ' +
      '`hook-body-source-unparseable` finding describes the problem.',
  ],
};

export const HOOK_API_UPDATE_READONLY_WHEN_FIELD_EXPLANATION: RuleExplanation = {
  rule: 'hook-api-update-readonly-when-field',
  covers: 'why a readonlyWhen field write may not land',
  paragraphs: [
    HOOK_API_CALLER_PAYLOAD,
    ...READONLY_WHEN_STRIP,
    'Neither `runAs: \'system\'` nor `ctx.api.sudo()` helps: a system context does not waive the ' +
      'conditional lock, and `sudo()` is not marshalled into the sandbox in any case (calling it from a ' +
      'body is a TypeError at run time).',
    'So derive the value in a `beforeUpdate` hook on the record\'s own object, or make sure the call only ' +
      'targets records whose `readonlyWhen` predicate is FALSE; otherwise drop the field from the ' +
      'payload. The warning never blocks a build.',
  ],
};

export const ACTION_API_UPDATE_READONLY_WHEN_FIELD_EXPLANATION: RuleExplanation = {
  rule: 'action-api-update-readonly-when-field',
  covers: 'why a readonlyWhen field write may not land',
  paragraphs: [
    'An action body\'s `ctx.api` runs elevated by design, in a system context. That exempts its writes ' +
      'from the STATIC `readonly` strip — a `readonly: true` field written there lands, so this surface ' +
      'has no static-readonly rule (a roll-up is the exception, `action-api-update-summary-field`) — but NOT from the conditional one.',
    ...READONLY_WHEN_STRIP,
    'Only `ctx.api.object(NAME).update / updateById(…)` is judged. `ctx.record` is not a write surface ' +
      '(`action-record-write-discarded` owns that shape), and `id` in an update payload is the write\'s ' +
      'address, not a field write.',
    'Elevation is no way out here: the body already runs system-elevated and the lock still applies, so ' +
      '`ctx.api.sudo()` changes nothing. So derive the value in a `beforeUpdate` hook on the record\'s own ' +
      'object, or make sure the call only targets records whose `readonlyWhen` predicate is FALSE; ' +
      'otherwise drop the field from the payload. The warning never blocks a build.',
  ],
};

/** What the hook and the action half say alike about a roll-up written through `ctx.api`. */
const API_UPDATE_SUMMARY = (body: string, elevation: string): readonly string[] => [
  'A roll-up `summary` field is computed by the engine from its child records. On an update of a stored record ' +
    `no application code writes one: the value ${body} sends for it is dropped, ${elevation}. The rest of ` +
    'the write lands, the call still returns success, and the drop is reported as `readonly`; under ' +
    '`strictReadonlyWrites` the whole write is refused.',
  'Only `ctx.api.object(NAME).update / updateById(…)` with a literal object and a literal payload is judged. A ' +
    'create is not: a system context stores the value a record is created with, and the next change of a child ' +
    'record replaces it.',
  'To fix it, drop the field from the payload: the engine recomputes the value whenever a child record is ' +
    'created, changed or deleted. For another number, a total with tax for example, declare a field of its own ' +
    'with an `expression` that reads the roll-up. The warning never blocks a build.',
];

export const HOOK_API_UPDATE_SUMMARY_FIELD_EXPLANATION: RuleExplanation = {
  rule: 'hook-api-update-summary-field',
  covers: 'why a roll-up summary field write is dropped',
  paragraphs: API_UPDATE_SUMMARY('a hook body', 'whatever the hook runs as and whoever triggers it, `runAs: \'system\'` included'),
};

export const ACTION_API_UPDATE_SUMMARY_FIELD_EXPLANATION: RuleExplanation = {
  rule: 'action-api-update-summary-field',
  covers: 'why a roll-up summary field write is dropped',
  paragraphs: API_UPDATE_SUMMARY('an action body', 'though the body runs elevated, in a system context'),
};
