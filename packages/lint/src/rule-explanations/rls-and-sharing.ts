// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Row-level security and sharing rules (the two enforceability rules) ─────
// Two security surfaces are compiled to a row filter rather than interpreted:
// an RLS policy's `using` / `check` (`validate-rls-predicate-enforceability.ts`)
// and a declared sharing rule's `condition`
// (`validate-sharing-rule-enforceability.ts`). Both rules ask the runtime's own
// compiler whether a predicate lowers, and both judge a lowered field-to-field
// comparison by the declared field map, so the reasoning they share is written
// ONCE below and every entry it explains references it. The rule files share
// their verdict clauses the same way.

/** How the runtime treats an RLS predicate it cannot compile — every id that drops a policy. */
const RLS_UNCOMPILABLE_DROP =
  '`RLSCompiler` compiles every RLS predicate to a row filter at request time and DROPS a policy whose ' +
  'predicate it cannot compile. One WARN line — "has an uncompilable predicate … and was DROPPED (no ' +
  'enforcement)" — is the only signal, and nothing else reports it at authoring time. The runtime fails ' +
  'CLOSED, which is why such a policy is survivable; it reads as an authorization and behaves as a refusal.';

/**
 * What a dropped `using` does, for both sources a policy has: a permission
 * set's `rowLevelSecurity[]` and an object's `defaultRowScope` (#24452), which
 * the security plugin's row-policy collection applies alone, only when the
 * held sets carry no row policy for the object and operation. The INSERT
 * half: the ADR-0058 D4 write check takes its set from `writeCheckPolicies`,
 * so when no applicable policy for the insert declares a `check`, every
 * applicable policy's `using` is compiled as its check. Measured through the real `SecurityPlugin` on an `insert` and an
 * `all` policy, for all three kinds of drop (an unlowerable shape, an
 * unresolved `current_user.*`, an undeclared column): with nothing else
 * compiling in that set, every single-record insert is refused (403); with
 * another applicable policy's `using` compiling, that one alone decides; with a
 * declared `check` beside it, the declared check alone decides.
 */
const RLS_DROPPED_USING =
  'A dropped `using`: when it is the only applicable policy for that object and operation, `compileFilter` ' +
  'returns the `RLS_DENY_FILTER` sentinel instead, which is AND-ed onto the where clause, so every select / ' +
  'update / delete on the object matches ZERO rows and the object disappears for every holder of the ' +
  'permission set that carries the policy. An object\'s `defaultRowScope` is applied only when the caller\'s ' +
  'permission sets carry no row policy for that object and operation, so it is always the only applicable ' +
  'policy: a dropped default makes the object disappear for every caller it applies to, and a caller whose ' +
  'permission set carries its own row policy for the object is not affected. When other policies also apply, ' +
  'which only a permission set\'s policy can meet, this one just vanishes from the OR and grants none of the ' +
  'access it appears to. ' +
  'On an `insert` or `all` policy the same `using` is also the single-record INSERT check ' +
  'whenever no applicable policy for the insert declares a `check` (ADR-0058 D4): when nothing else in that set ' +
  'compiles, every single-record insert it governs fails with `PermissionDeniedError`; when another policy\'s ' +
  '`using` compiles, that one alone decides the insert.';

/**
 * What a dropped `check` does. The write check OR-combines the declared checks
 * of all the applicable policies for the operation, so a dropped `check` is a
 * blanket refusal only when no other declared `check` in that set compiles
 * (measured: beside a compiling declared `check`, that one alone decided;
 * beside a USING-only sibling, every single-record insert was refused, because
 * a USING-only sibling takes no part once any policy declares a `check`).
 */
const RLS_DROPPED_CHECK =
  'A dropped `check`: on the ADR-0058 D4 write path it leaves the post-image `check` as the `RLS_DENY_FILTER` ' +
  'sentinel, which no record can satisfy, so every single-record insert and by-id update the policy governs ' +
  'fails with `PermissionDeniedError`: the policy reads as a write rule and behaves as a blanket refusal. That ' +
  'holds when no other applicable policy for the operation declares a `check` that compiles; when one does, ' +
  'that `check` alone decides and this one contributes nothing.';

/** A comparison with a column that holds a list or an object — both rules' list-holding arm. */
const LIST_HOLDING_COMPARISON =
  'A column that holds a list or an object — one declared with a structured JSON type such as `json` or ' +
  '`address`, or a multi-value field such as `multiselect`, `tags` or a lookup flagged `multiple: true` — is ' +
  'not one comparable value, on either side of a field-to-field comparison, so the platform refuses the ' +
  'comparison instead of evaluating it. The compiler accepts it, because it knows the predicate\'s text and not ' +
  'the object\'s field types; the rule judges it by the declared type, as driver-sql does.';

/** A comparison across comparison classes — both rules' cross-class arm. */
const CROSS_CLASS_COMPARISON =
  'Two columns are compared only within one comparison class — the class decides how their stored values ' +
  'order and equal, and across classes SQL and the in-memory evaluator answer differently — and a file field ' +
  'or a formula field has no class at all: no row filter can compare a file field with another column, and a ' +
  'formula field has no stored column a row filter can read. So the platform defines no comparison between ' +
  'such columns. The classification is the spec\'s (`crossFieldComparisonVerdict`), the one driver-sql applies.';

/**
 * The comparison classes with the declared types each holds — both rules'
 * cross-class arm, which used to print this listing on its `fix:` line.
 * `validate-rls-predicate-enforceability.test.ts` holds it to
 * `CROSS_FIELD_CLASS_LISTING`, which the rule reads off the spec's class table.
 */
const CROSS_CLASS_LISTING =
  'Compare a field only with a field of the same comparison class: a number only with a number (`number`, ' +
  '`currency`, `percent`, `rating`, `slider`, `progress`, `summary`); text only with text (`text`, `textarea`, ' +
  '`email`, `url`, `phone`, `password`, `secret`, `markdown`, `html`, `richtext`, `code`, `color`, `signature`, ' +
  '`qrcode`, `autonumber`, `select`, `radio`, `lookup`, `master_detail`, `user`, `tree`); a boolean only with a ' +
  'boolean (`boolean`, `toggle`); a date only with a date (`date`); a datetime only with a datetime ' +
  '(`datetime`); a time of day only with a time of day (`time`). A file field and a formula field cannot be ' +
  'compared with another column at all. If the two columns do hold comparable values, one of them is declared ' +
  'with the wrong type: fix the declaration, not the predicate.';

export const RLS_PREDICATE_UNPARSEABLE_EXPLANATION: RuleExplanation = {
  rule: 'rls-predicate-unparseable',
  covers: 'why a predicate that does not parse is dropped',
  paragraphs: [
    'An RLS predicate is CEL (ADR-0058 D1). Before parsing, a legacy SQL bridge rewrites the historic subset ' +
      'it covers — a bare `=` to `==` and `IN` to `in`, never inside a quoted literal — and everything else must ' +
      'already be CEL: SQL `AND` / `OR` / `LIKE`, a subquery or a stray operator does not parse.',
    'So combine with `&&` / `||` rather than SQL `AND` / `OR`, negate with `!`, and use `startsWith` / ' +
      '`endsWith` / `contains` rather than `LIKE`. A subquery has no CEL spelling at all: RLS cannot join ' +
      '(ADR-0055), so pre-resolve the set into a membership key the runtime exposes ' +
      '(`FIELD in current_user.KEY`, ADR-0105 D11) or denormalise the value onto this object.',
    RLS_UNCOMPILABLE_DROP,
    RLS_DROPPED_USING,
    RLS_DROPPED_CHECK,
    'A predicate that is flawless CEL but too large for a platform parse bound is `rls-predicate-over-budget` ' +
      'instead: the runtime refuses both the same way, and the fix differs.',
  ],
};

export const RLS_PREDICATE_OVER_BUDGET_EXPLANATION: RuleExplanation = {
  rule: 'rls-predicate-over-budget',
  covers: 'why an oversized predicate is dropped',
  paragraphs: [
    'The compiler parses a predicate under the platform\'s CEL bounds (`maxAstNodes` 256, `maxDepth` 32, ' +
      '`maxListElements` 64 and the rest) and refuses one that overruns a bound exactly as it refuses a syntax ' +
      'error — on purpose, because the runtime\'s only decision is whether to drop the policy. This rule tells ' +
      'the two apart because the fix differs: there is no syntax or dialect error to correct, so the predicate ' +
      'must get smaller. The finding names the bound and its value; its `path` locates the predicate.',
    'So make it smaller, or move the work off the predicate. (1) Collapse a long `field == a || field == b || …` ' +
      'chain into a single `field in [a, b, …]`, which is far fewer AST nodes (`maxListElements` is 64, so a very ' +
      'large set needs option 2). (2) Pre-resolve the set into a membership key the runtime exposes and test ' +
      '`field in current_user.<key>` (ADR-0105 D11) — one comparison whatever the set size. (3) Denormalise a ' +
      'repeated sub-expression onto this object as a formula/rollup field and test that single column. (4) Split ' +
      'a TOP-LEVEL `||` across several `rowLevelSecurity` policies: applicable policies are OR-ed, so that is ' +
      'equivalent — but never split a top-level `&&` this way, which would WIDEN access rather than preserve it. ' +
      'Logic genuinely this large is not a row filter: move it to a hook or action body ' +
      '(`ScriptBody { language: \'js\' }`, the L2 sandboxed surface).',
    RLS_UNCOMPILABLE_DROP,
    RLS_DROPPED_USING,
    RLS_DROPPED_CHECK,
  ],
};

export const RLS_PREDICATE_UNENFORCEABLE_EXPLANATION: RuleExplanation = {
  rule: 'rls-predicate-unenforceable',
  covers: 'what a predicate the runtime cannot enforce does',
  paragraphs: [
    'An RLS predicate is compiled to a row filter (ADR-0056 D4), so only the pushdown subset lowers. A ' +
      'function call (`size(…)`, `has(…)`), arithmetic, a ternary, a related-record path, a list literal under ' +
      '`==` / `!=` or the bare `current_user` root used as a value is outside it, and the compiler refuses it. ' +
      'The finding quotes the verdict half of the compiler\'s own refusal. It judges both places a row policy ' +
      'is declared, which the runtime compiles alike: a permission set\'s `rowLevelSecurity` entry and an ' +
      'object\'s `defaultRowScope`, whose `path` starts at `objects[N].defaultRowScope`. It judges a ' +
      'membership key\'s `filter` the same way (`objects[N].membershipKeys.KEY.filter`), with the declaring ' +
      'object as its target: see `os explain rls-predicate-membership-key-target` for what a membership key is.',
    'The lowerable subset is: `==` `!=` `>` `<` `>=` `<=`, `in`, `&&` `||` `!`, `== null` / `!= null`, and the ' +
      'string methods `startsWith` / `endsWith` / `contains` — over SINGLE-column field paths (ADR-0058 D2), ' +
      'compared against a literal or a `current_user.*` value. A yes/no field may also stand alone: `active` is ' +
      '`active == true` and `!active` is `active == false`, so a record with no value there matches neither. A field ' +
      'of any other type, and a field of an object that is not in this project, is refused there. Three traps in particular: (1) a function call — ' +
      '`size(record.tags) > 0`, `has(record.x)` — is correct in an object VALIDATION rule, which is INTERPRETED, ' +
      'and wrong here, where the predicate is COMPILED to a filter; write the null test as `field != null`. ' +
      '(2) A related-record path (`record.account.region`) is a join, which the compiler refuses by design ' +
      '(ADR-0055) — denormalise the value onto this object (a formula/rollup field) and test that column. ' +
      '(3) Arithmetic on a column (`amount * 2 > 100`) never lowers — precompute it into a field, or compare the ' +
      'column against the literal directly.',
    RLS_UNCOMPILABLE_DROP,
    // The two key lists are held equal to the rule's per-key probe types by the rule's test.
    'A predicate can pass that shape check and still be refused for the TYPE of the value a `current_user` ' +
      'reference holds on every request. The kernel resolves the membership sets `accessible_org_ids`, ' +
      '`org_user_ids`, `positions` and `queues` as LISTS and `email`, `id` and ' +
      '`organization_id` as one value each, and `current_user` alone is the whole caller context object. A ' +
      'list under `==` / `!=` or handed to a string method, one value on the right of `in`, or the whole ' +
      'context object where one value or one set belongs is refused on EVERY request, so `RLSCompiler` drops ' +
      'the policy on every request. The ' +
      'shape check passes, so the "uncompilable predicate" WARN is never logged; the only signal is a ' +
      'per-request "DENY (fail closed)" WARN, emitted only when nothing else applicable compiles. A refusal that ' +
      'depends on WHICH caller asks — a constant comparison such as `current_user.email == \'ops@acme.com\'` — is ' +
      'not reported: no single probe can stand for every request.',
    'Each holding breaks one rule. `==` / `!=` compare ONE value and a string method takes ONE string, so a ' +
      'membership set is tested with `in` — "one of these" is `x in set`, "none of these" is `!(x in set)`. `in` ' +
      'tests membership in a SET, so one value is compared with `==` / `!=`. And `current_user` is the caller ' +
      'context, not a value: name the key that holds what you mean. The `fix:` line rewrites the first site the ' +
      'fault lands on and counts the rest; every site admits the same rewrite. A site also admits a second one: a ' +
      'string method can be passed ONE of the one-value keys above instead of a set, and a set is named by one of ' +
      'the membership keys above, or by an app-staged §7.3.1 set (`field in current_user.<key>`).',
    'The same per-request drop, with the same signal, follows a lowered comparand the platform\'s shared filter ' +
      'check refuses — a `null` list member or a `null` ordering bound, which no two backends agree on: ' +
      '`RLSCompiler` runs that check on every compiled policy filter before any backend sees it.',
    '`null` has no place inside a list or opposite an ordering operator — the platform refuses both in every ' +
      'filter it is sent, because no two backends agree on what they match. Test for no value with `== null` and ' +
      'for a value with `!= null`. A list that keeps other members either keeps matching a missing value ' +
      '(`(field in [...] || field == null)`, the `fix:` line\'s rewrite) or drops the `null` member; an ordering ' +
      'bound of `null` becomes `!= null` (has a value) or `== null` (has none), or a real bound.',
    RLS_DROPPED_USING,
    RLS_DROPPED_CHECK,
    LIST_HOLDING_COMPARISON,
    'A row filter compares one value with one value, so it cannot test membership in a list another column ' +
      'holds: compare with a single-valued column, or with a literal or a `current_user` value — "one of these ' +
      'values" is `record.status in [\'open\', \'pending\']` or `record.owner in current_user.org_user_ids` — or ' +
      'move the condition into a validation rule or a hook.',
    CROSS_CLASS_COMPARISON,
    CROSS_CLASS_LISTING,
    'To keep the rule without a second column, compare with a literal or a `current_user` value, test a file ' +
      'field with `!= null`, or store the value you mean in a field of the right type and compare that — or move ' +
      'the condition into a validation rule or a hook.',
    'Such a comparison is not dropped; it is refused where it runs. On a `using`, every read the policy scopes ' +
      'is refused on the SQL drivers (`INVALID_FILTER` / 400: driver-sql refuses the comparison by the columns\' ' +
      'declared types), and every by-id update or delete it scopes fails closed (`PERMISSION_DENIED` / 403). On ' +
      'a `check` — and on the `using` of an `insert`, `update` or `all` policy whenever no applicable policy for ' +
      'that operation declares a `check` (ADR-0058 D4), where the `using` is the write check — the in-process ' +
      'write check refuses the comparison too (`INVALID_FILTER` / 400) and stores nothing: against a list-holding ' +
      'column every single-record insert and by-id update whose record holds a list or an object there, across ' +
      'two classes every insert or update it judges.',
    'Last, the `using` of a `select` or `all` policy — the object\'s row-level READ SCOPE — is judged by the ' +
      'engine\'s own filter admission, which reads what the object\'s fields ARE: a text operator aimed at a ' +
      'number field, a date field compared with a value its storage cannot read, a filter on a formula field or ' +
      'a `{placeholder}` string (judged with no caller, so it never resolves) is refused there. The finding ' +
      'quotes the engine\'s verdict with its code and status. The analytics face hands the read scope to this ' +
      'same admission before it runs a query, so every analytics query over the object that this policy scopes ' +
      'is refused. Each clause earns one finding: the engine judges only a clause every earlier check left clean.',
    'What the engine refuses, it refuses for a reason the `fix:` line names in one line: a text operator ' +
      '(`startsWith` / `endsWith` / `contains`) runs only on a field that holds a string, and a date or datetime ' +
      'field only against a value its storage can read. A `{…}` placeholder is saved-filter syntax, and an RLS ' +
      'predicate does not use it: the predicate is CEL, and the caller\'s values are the `current_user` keys ' +
      '(accessible_org_ids, email, id, org_user_ids, organization_id, positions, queues).',
  ],
};

// This text was rewritten once, and why it was wrong is worth keeping: it said
// the field half had TWO directions — fail-closed in the leading position
// `extractTargetField` recognises, fail-OPEN everywhere else — and credited the
// WRITE leg's fail-closed to that same safety net. The runtime now judges
// column existence on the COMPILED predicate, inside `RLSCompiler.compileFilter`,
// which the read layer and the ADR-0058 D4 write gate both pass through, so a
// miss fails CLOSED everywhere, on both clauses; and `computeWriteCheckFilter`
// never had an `extractTargetField` net — which is why a negated `check` miss
// PERMITTED the write until the compiler-side guard landed.
export const RLS_PREDICATE_UNKNOWN_FIELD_EXPLANATION: RuleExplanation = {
  rule: 'rls-predicate-unknown-field',
  covers: 'what a policy naming a missing column does',
  paragraphs: [
    'The predicate lowers, but a column it names is not declared on the policy\'s object — most often what a ' +
      'column RENAME leaves behind. `RLSCompiler` judges column existence on the COMPILED predicate, so the ' +
      'position and the polarity it is written in make no difference: a leading `field ==`, a negation ' +
      '(`field != x`, `!(field == x)`, `!(field in [...])`) and any arm after the first all lower to the same ' +
      'tree and all DROP the policy at request time.',
    // Measured through the real `SecurityPlugin` on twelve predicate shapes, on
    // a `using` and on a `check`, alone and beside a policy that compiles.
    'The signal is this rule\'s error, at `os validate` and `os build`: a running server may log nothing. ' +
      'When another applicable policy compiles, the drop is not logged, whatever the shape. When none does, a ' +
      'read under a predicate that starts with `field ==` or `field in` on the missing column returns no rows ' +
      'and logs nothing. So an empty log does not mean that every policy names real columns.',
    RLS_DROPPED_USING,
    'The object then disappears not because its readers were denied, but because the narrowing they were ' +
      'granted names a column that is not there.',
    RLS_DROPPED_CHECK,
    'On a runtime older than that compiled-predicate guard a `check` miss failed OPEN rather than closed: the ' +
      'write path had no field-existence check at all, so a negated miss was satisfied VACUOUSLY by the ' +
      'post-image and PERMITTED exactly the writes the policy was written to refuse, on every driver. Fix the ' +
      'name rather than relying on either behaviour.',
    'So point the predicate at a column the object really declares — the verdict\'s "Did you mean" names the ' +
      'nearest one — or delete the policy if the narrowing is gone: a policy naming a column that does not exist ' +
      'is not protection. If the field was RENAMED, this policy has been wrong since that rename, so check which ' +
      'runtime it ran on before you judge the blast radius. If the value was meant to live on another object, ' +
      'RLS cannot join to it (ADR-0055) — denormalise it onto the policy\'s object (a formula/rollup field) and ' +
      'test that column instead.',
  ],
};

export const RLS_PREDICATE_UNKNOWN_USER_VARIABLE_EXPLANATION: RuleExplanation = {
  rule: 'rls-predicate-unknown-user-variable',
  covers: 'which current_user values a predicate can read',
  paragraphs: [
    // Held equal to `RESERVED_RLS_MEMBERSHIP_KEYS` by the rule's test.
    'The kernel-resolved `current_user` keys are exactly accessible_org_ids, email, id, org_user_ids, ' +
      'organization_id, positions, queues. The only other keys that can EVER appear are §7.3.1 membership sets, which ' +
      'the runtime stages as ARRAYS and which are therefore usable only as `field in current_user.KEY`. A key ' +
      'outside that list in a scalar position — compared with `==` / `!=` / `<` / `>` or handed to a string ' +
      'method — can therefore never be supplied by any request.',
    'Of the kernel keys, `current_user.organization_id` is the tenant, `current_user.id` the acting user ' +
      'and `current_user.email` their unique address. A key meant as an app-resolved set is either declared ' +
      'on its roster object (`membershipKeys`) or staged into `ExecutionContext.rlsMembership` by an ' +
      '`IRlsMembershipResolver` that DECLARES it in its `keys`, and can then only be tested with `in` ' +
      '(`FIELD in current_user.KEY`), never compared with `==`: the runtime stages membership sets as arrays ' +
      'and never as scalars. A declared key compared with `==` is `rls-predicate-unenforceable`, as a kernel ' +
      'list key is: the rule knows it holds a list.',
    'The compiler answers `unresolved-variable` for it in EVERY position — including under `!` and in a ' +
      'trailing `||` arm — so `RLSCompiler` DROPS the policy at request time. A "DENY (fail closed)" WARN is ' +
      'emitted only when nothing else applicable compiles; when another policy compiles, the drop is not logged.',
    RLS_DROPPED_USING,
    'The object then disappears not because its readers were denied, but because the narrowing they were ' +
      'granted resolves to nothing.',
    RLS_DROPPED_CHECK,
    'An unknown key in a membership position (`field in current_user.KEY`) is not reported by `os validate`, ' +
      '`os build` or `os lint`: there it is indistinguishable from a key a self-hosted resolver the CLI cannot ' +
      'see owns. The runtime publish gate (the Studio, REST and MCP save door) knows the deployment\'s ' +
      'registered resolver and every object\'s `membershipKeys`, so there such a key is reported when no ' +
      'kernel key, declaration or resolver owns it: nothing can stage it, and every policy reading it drops.',
    'A membership key\'s `filter` may not read any `current_user` value at all. The security plugin resolves ' +
      'the key with no caller values bound, so a filter reading one never compiles, the key never resolves, ' +
      'and every policy reading the key matches no rows. Keeping the filter to the roster object\'s own ' +
      'columns is also what keeps one key from being built from another.',
  ],
};

/** What a declared membership key is and how it resolves — the opening of every membership-key entry. */
const MEMBERSHIP_KEY_RESOLUTION =
  'A membership key (`ObjectSchema.membershipKeys`) is declared on a roster object X: `current_user.KEY` is ' +
  'the distinct values of its `valueField` (F) on the rows of X whose `userField` (U) is the signed-in user ' +
  'and on which its optional `filter` holds, read once per request by the platform itself, inside the ' +
  'caller\'s organization wall. A policy then tests a record against the set: `supplier in ' +
  'current_user.portal_supplier_ids`. Every miss fails closed: the key stays unresolved, every policy ' +
  'reading it is dropped, and the records it was meant to grant are not readable.';

export const MEMBERSHIP_KEY_USER_FIELD_INVALID_EXPLANATION: RuleExplanation = {
  rule: 'membership-key-user-field-invalid',
  covers: 'which column a membership key matches the user on',
  paragraphs: [
    MEMBERSHIP_KEY_RESOLUTION,
    'The read matches U against ONE user id, the caller\'s. So U must be a column of X that holds one user: ' +
      'a `user` field, or a `lookup` or `master_detail` field to `sys_user`, not flagged `multiple: true`. A ' +
      'column X does not have makes the read fail; a text column, or a reference to another object, holds ' +
      'values that are not user ids, so the key resolves to the wrong rows or none; a multi-user column ' +
      'cannot equal one id. A column the platform injects (`owner_id`, `created_by`) is a column of X and is ' +
      'judged by its injected definition.',
    'U is judged on the object as it runs: an `objectExtensions` entry that replaces the column is folded in ' +
      'first, by the registry\'s own merge order. A column two packages write at the same deciding priority is ' +
      'not judged, because registration order picks the winner.',
  ],
};

export const MEMBERSHIP_KEY_VALUE_FIELD_INVALID_EXPLANATION: RuleExplanation = {
  rule: 'membership-key-value-field-invalid',
  covers: 'which column a membership key collects',
  paragraphs: [
    MEMBERSHIP_KEY_RESOLUTION,
    'The set holds F\'s values, and a policy compares it with a column that references the same object, or ' +
      'with `id` on that object. So F must be a reference column of X: `lookup`, `master_detail` or `user`. A ' +
      'multi-valued one is allowed, and its values are flattened. F may also be `id`, X\'s own primary key: the ' +
      'set is then the caller\'s own rows of X, "the records I am" (an `employee` roster\'s ' +
      '`my_employee_ids`), compared with a column that references X, such as a leave request\'s `employee`. A ' +
      'column X does not have makes the read fail; any other type holds values no policy can compare with a ' +
      'record. F may not be U\'s column: the schema refuses that, because the set would hold only the ' +
      'caller\'s own user id.',
    'F is judged on the object as it runs, an `objectExtensions` entry that replaces it folded in first.',
  ],
};

export const MEMBERSHIP_KEY_DECLARED_TWICE_EXPLANATION: RuleExplanation = {
  rule: 'membership-key-declared-twice',
  covers: 'why one membership key has one roster object',
  paragraphs: [
    MEMBERSHIP_KEY_RESOLUTION,
    'Key names share one namespace across the deployment. When two objects declare the same key, the ' +
      'platform cannot tell which roster defines it, so neither declaration resolves and the request that ' +
      'meets it logs an error. `defineStack` and `composeStacks` refuse the pair inside one stack; the ' +
      'runtime save door also sees the objects already deployed, so it refuses a declaration of a key a live ' +
      'object declares. Rename one of the keys, or remove one declaration.',
  ],
};

export const MEMBERSHIP_KEY_RESOLVER_COLLISION_EXPLANATION: RuleExplanation = {
  rule: 'membership-key-resolver-collision',
  covers: 'why a declared key may not be a resolver key',
  paragraphs: [
    MEMBERSHIP_KEY_RESOLUTION,
    'A deployment can also register a code resolver (`IRlsMembershipResolver`, ADR-0105 D11) that stages ' +
      'the keys it lists in `keys`. One key has one owner: when a declaration and the resolver both claim it, ' +
      'the platform takes neither value, every policy reading the key matches no rows, and the boot logs an ' +
      'error naming both owners. Only the runtime save door knows the registered resolver, so `os validate`, ' +
      '`os build` and `os lint` do not judge this. Rename the declared key, or drop it from the resolver.',
  ],
};

export const RLS_PREDICATE_MEMBERSHIP_KEY_TARGET_EXPLANATION: RuleExplanation = {
  rule: 'rls-predicate-membership-key-target',
  covers: 'what a membership key can be compared with',
  paragraphs: [
    MEMBERSHIP_KEY_RESOLUTION,
    'The set holds ids of the object F references; call it T (`sys_user` for a `user` field, and the ' +
      'declaring object X itself when F is `id`, the caller\'s own rows of X). A policy can ' +
      'only find those ids in a column that references T, or in the `id` of T itself. Tested against a ' +
      'reference to another object, against a column that is not a reference, or against the `id` of another ' +
      'object, the set never matches: `x in KEY` matches no row, and `!(x in KEY)` matches every row. Neither ' +
      'is the policy that was written. The compiler accepts the comparison, because it knows the predicate ' +
      'and not what the declaration collects; the rule reads the declaration.',
    'So test the key against the column that references T — on a purchase order whose `supplier` is a lookup ' +
      'to the supplier object, `supplier in current_user.portal_supplier_ids`; on a leave request whose ' +
      '`employee` is a lookup to an employee roster declaring `my_employee_ids` with `valueField: \'id\'`, ' +
      '`employee in current_user.my_employee_ids` — or against `id` when the policy is on T itself. A key ' +
      'whose declaring object is not in the stack, or that two objects declare, ' +
      'is not judged here.',
  ],
};

/** What happens to a declared sharing rule whose `condition` does not lower — the two condition ids. */
const SHARING_RULE_SKIPPED =
  'A declared sharing rule\'s `condition` is compiled where enforcement reads the rule from the registry: ' +
  '`createDeclaredSharingRuleSource` lowers it to a static `criteria` filter with no variables bound. A ' +
  'condition that does not lower is not degraded, partially applied or deferred — the rule is SKIPPED: ' +
  'enforcement never serves it, no `sys_record_share` grant is ever materialised, and the only signal is one ' +
  'WARN line in the log, once per process. An unlowerable condition is never served as a permissive match-all ' +
  '(ADR-0049), so the rule is declared and grants nothing.';

/** Why a grant on the rule's anchor object can be refused outright — the two anchor ids. */
const SHARING_INERT_GRANT =
  '`SharingRuleService.reconcile` hands each matched record to `SharingService.grant`, whose ' +
  '`assertNotInertGrant` pre-flight (ADR-0111 D7) refuses, with SHARING_NOT_ENABLED, a grant no access gate ' +
  'would ever consult. The refusal fails the rule\'s boot backfill and no `sys_record_share` row is ever ' +
  'written. The boot WARN it leaves appears only for a rule whose criteria matched at least one record, so a ' +
  'rule that matches nothing is just as dead and says nothing — which is why the anchor is judged here, on ' +
  'the declaration.';

export const SHARING_RULE_UNLOWERABLE_CONDITION_EXPLANATION: RuleExplanation = {
  rule: 'sharing-rule-unlowerable-condition',
  covers: 'why a condition the runtime cannot evaluate grants nothing',
  paragraphs: [
    'A `condition` outside the pushdown subset — a function call such as `has(…)` (correct in an object ' +
      'validation, which is interpreted, and wrong here, where the condition is compiled), arithmetic, a ' +
      'ternary or a related-record path — does not lower. The finding quotes the compiler\'s own refusal.',
    'The lowerable subset is: `==` `!=` `>` `<` `>=` `<=`, `in`, `&&` `||` `!`, `== null` / `!= null`, and the ' +
      'string methods `startsWith` / `endsWith` / `contains` — over SINGLE-column `record.<field>` paths ' +
      '(ADR-0058 D2). A yes/no field may also stand alone: `record.active` is `record.active == true` and ' +
      '`!record.active` is `record.active == false`, so a record with no value there matches neither. A field of any ' +
      'other type, and a field of an object that is not in this project, is refused there. Two traps in particular: `has(record.x)` is correct in an object VALIDATION rule, which is ' +
      'INTERPRETED, and wrong here, where the condition is COMPILED — write the null test as ' +
      '`record.x != null`; and a related-record path (`record.account.region`) is a join, which the compiler ' +
      'refuses by design (ADR-0055) — denormalise the value onto this object (a formula/rollup field) and test ' +
      'that column, or share the related object instead.',
    SHARING_RULE_SKIPPED,
    LIST_HOLDING_COMPARISON,
    'A row filter compares one value with one value, so it cannot test membership in a list another column ' +
      'holds: compare with a single-valued column, or with a literal — "one of these values" is ' +
      '`record.status in [\'open\', \'pending\']` — or keep the value the rule keys on in a single-valued ' +
      'field and compare with that.',
    CROSS_CLASS_COMPARISON,
    CROSS_CLASS_LISTING,
    'To keep the rule without a second column, compare with a literal — "one of these values" is ' +
      '`record.status in [\'open\', \'pending\']` — or test a file field with `!= null`.',
    'Such a comparison lowers, so the rule IS served to enforcement, but every criteria query it runs ' +
      'is refused on the SQL drivers (`INVALID_FILTER` / 400: driver-sql refuses the comparison by the ' +
      'columns\' declared types), and `SharingRuleService` reads a refused query as matching no record. No ' +
      '`sys_record_share` grant is ever materialised, at boot or on any later write, and the only signal is a ' +
      'WARN line in the server log. The rule is declared and grants nothing.',
    'A condition that does not parse is not reported here: the expression rule gates the same field with a ' +
      'message written about syntax.',
  ],
};

export const SHARING_RULE_RUNTIME_VARIABLE_CONDITION_EXPLANATION: RuleExplanation = {
  rule: 'sharing-rule-runtime-variable-condition',
  covers: 'why a sharing condition cannot read current_user',
  paragraphs: [
    'A criteria sharing rule is MATERIALISED: its registry read compiles one static `criteria` filter per rule and the ' +
      'evaluator writes `sys_record_share` rows from it, so there is no "current user" at compile time and the ' +
      'compiler refuses a `current_user.*` read.',
    SHARING_RULE_SKIPPED,
    'The fix is a different mechanism, not a different spelling, and which one depends on the anchor object\'s ' +
      '`sharingModel`, because the security layers are AND-composed (`getReadFilter` = RLS AND ' +
      'controlled-by-parent AND sharing) and an AND term can only REMOVE rows — it can never add one back.',
    'On `public_read` / `public_read_write` the sharing layer imposes nothing on reads (`buildReadFilter` ' +
      'constrains `private` only), so an RLS policy on a permission set (`rowLevelSecurity[].using`, where ' +
      '`current_user.*` IS resolved) is the right mechanism there: it NARROWS an open baseline, the direction ' +
      'AND can express.',
    'On `private` — including a CUSTOM object that declares no `sharingModel`, which resolves to `private` ' +
      '(ADR-0090 D1) — that same policy CANNOT work: the sharing layer has already withheld the row, and AND-ing ' +
      'a predicate onto it can only withhold more, so the policy lints clean, passes every gate and grants ' +
      'nothing.',
    'The two doors that widen a `private` object for a non-admin principal both key on WHO OWNS the row or on ' +
      'an explicit share row, never on a property of the record: the ADR-0057 D1 depth scopes (`readScope` / ' +
      '`writeScope` on the object permission — `own` | `own_and_reports` | `unit` | `unit_and_below` | `company` | `org`), ' +
      'which widen the owner-match to `owner_id IN (…)`, or with `company` reach the records of a company; and a `sys_record_share` row, which on this path only a ' +
      'criteria sharing rule writes — this rule. So keep the rule for the part of the predicate that is a ' +
      'property of the RECORD (e.g. `record.stage == \'closed_won\'`) and name the audience through ' +
      '`sharedWith`, which is what the `fix:` line says.',
    'If a field of the record names the audience, name that field: `sharedWith: { type: \'field\' }` takes the ' +
      'user a field holds ("this record\'s approver"), and with `expandAs` the business unit it holds.',
    'If the record names its audience only through another record ("the owner\'s manager"), no ' +
      'mechanism expresses it today: the other recipients resolve tenant-wide, so reaching for `position` ' +
      'shares every matched row with EVERY holder of that position (the skip-level, the manager two teams over) ' +
      '— an over-broad grant, not the narrower one you meant. That is a known gap in the platform, not ' +
      'something a different spelling of this rule can close: leave the grant unauthored rather than widening ' +
      'it, and ask for record-relative sharing recipients.',
  ],
};

export const SHARING_RULE_OBJECT_NOT_SHAREABLE_EXPLANATION: RuleExplanation = {
  rule: 'sharing-rule-object-not-shareable',
  covers: 'why a rule on a public object reaches externals only',
  paragraphs: [
    'Sharing only ever WIDENS an organization-wide default (OWD) baseline, and for the people who work in the ' +
      'organization a public baseline has nothing left to widen. An object\'s effective sharing model is ' +
      '`public` when it declares `sharingModel: \'public_read_write\'`, or when it declares none and is a ' +
      'system object (`isSystem: true` or a `sys_` name), which ADR-0090 D1 resolves to public. A custom object ' +
      'with no `sharingModel` resolves to private and is not reported.',
    'An EXTERNAL member of the organization (`sys_member.role` exactly `external`: a supplier\'s or a ' +
      'customer\'s portal user) is different. Its baseline on every object is the rows it owns, so a share is ' +
      'how it reaches a record of a public object. `SharingService.grant` therefore admits a grant on such an ' +
      'object for a recipient who is an external member of the record\'s organization, and its ' +
      '`assertNotInertGrant` pre-flight (ADR-0111 D7) refuses everyone else with SHARING_NOT_ENABLED: "\'OBJECT\' ' +
      'has a public sharing model, so a share row on it is consulted only for an external member". The rule\'s ' +
      'pass writes rows for the external recipients it expands to, skips the internal ones, and says so in one ' +
      'line (`note` on the evaluate result, and one log line per pass).',
    'Measured for an internal reader: `buildReadFilter` returns `null` on such an object — NO record-level ' +
      'filter at all — so every member already reads every row, and for them the rule advertises a restriction ' +
      'that does not exist. That is why this is advice and not an error: it is right when the rule\'s audience ' +
      'is external, and only half of what it says when the audience includes staff.',
    'To act on it, decide which half is wrong. If the audience is external — the rule hands a supplier the ' +
      'records it should see — keep it. If the ACCESS is right for staff and the rule names staff, the staff ' +
      'half is dead metadata: narrow the recipients (ADR-0049 enforce-or-remove). If only the named audience ' +
      'should reach these records, staff included, the object\'s OWD is the defect: set ' +
      '`sharingModel: \'private\'` (the owner plus explicit shares) or `\'public_read\'`, and the rule enforces ' +
      'for everyone. Do not re-home the rule onto another public object; that moves the inertness instead of ' +
      'removing it.',
  ],
};

export const SHARING_RULE_UNIT_FIELD_INVALID_EXPLANATION: RuleExplanation = {
  rule: 'sharing-rule-unit-field-invalid',
  covers: 'which field a rule may take a business unit from',
  paragraphs: [
    'A sharing rule with `sharedWith: { type: \'field\', value: \'FIELD\', expandAs: \'business_unit\' }` shares each ' +
      'record with the business unit that FIELD holds on that record (`unit_and_subordinates`: and with every unit ' +
      'below it). Whoever may write FIELD therefore chooses who sees the record (ADR-0172 D4).',
    'So the field has to be the application\'s own, and hold exactly one unit. It is a `lookup` or `master_detail` ' +
      'whose `reference` is `sys_business_unit` and that is not `multiple`; it is declared on an object of the ' +
      'application, not on a platform object (`isSystem: true` or a `sys_` name); and it is no column the platform ' +
      'provides, such as `owning_company_id`: the application cannot fill such a column, so a rule that names one ' +
      'would share by a value nobody chose. A field of the application\'s under a name the platform keeps is accepted ' +
      'as long as it is not marked `system: true`.',
    'The sharing service asks the same verdict when a rule is stored and before it writes a grant: a rule this ' +
      'check refuses is refused there, and a declared one shares nothing.',
    'What this check cannot know is the database. Such a rule needs one grant row per business unit, which a ' +
      'deployment stores on PostgreSQL, on MySQL 8.0.1 or later, and on SQLite in a local file. Elsewhere the rule ' +
      'is refused, or, when an app declares it, shares with nobody, and the server says so when it starts.',
  ],
};

export const SHARING_RULE_OBJECT_WITHOUT_COMPANY_EXPLANATION: RuleExplanation = {
  rule: 'sharing-rule-object-without-company',
  covers: 'why sharing within a company needs records that have one',
  paragraphs: [
    '`sharedWith.withinRecordCompany: true` on a position recipient shares each matched record only with the ' +
      'holders whose post covers the company the record is marked with (`owning_company_id`): a post in that ' +
      'company or one of its departments, or above it, and not a post in a company nested below it. A record ' +
      'marked with no company goes to the holders at the top of the group.',
    'The platform marks the records of an object that has an owning person: `ownership: \'user\'`, or no ' +
      '`ownership` at all. An object of another `ownership`, a `sys_` object and a platform-managed one carry no ' +
      'such column, so each of its records counts as one without a company. Once the organization has two ' +
      'companies, the rule then shares every matched record with the people at the top of the group and with ' +
      'nobody else. With fewer than two companies the option changes nothing.',
    'To act on it, decide what the rule is for. If every holder of the position should have these records, ' +
      'whichever company they work in, remove the option. If each company should have its own, the records need ' +
      'a company: give the object an owning person. If only the top of the group should have them, the rule does ' +
      'what you want; sharing with a business unit says the same more plainly.',
  ],
};

export const SHARING_RULE_OBJECT_CONTROLLED_BY_PARENT_EXPLANATION: RuleExplanation = {
  rule: 'sharing-rule-object-controlled-by-parent',
  covers: 'why a rule on a detail object grants nothing',
  paragraphs: [
    'A master-detail DETAIL (`sharingModel: \'controlled_by_parent\'`) has no record-level access of its own: ' +
      'its visibility is DERIVED from its master (ADR-0055), so it holds no shares to widen.',
    SHARING_INERT_GRANT,
    'Here the refusal reads "\'OBJECT\' is controlled by its parent (master-detail); share the master record ' +
      'instead", and the recipients the rule names get whatever the MASTER grants them — which may be nothing. ' +
      'The grant is declared and does not exist.',
    'To fix it, move the rule onto the MASTER object (the one the detail\'s master_detail field names) and ' +
      'share that: the detail rows follow. If the detail is meant to carry a record-level baseline of its ' +
      'own, that is a different decision: change its `sharingModel` to \'private\' (the owner plus explicit ' +
      'shares) or \'public_read\', and the rule becomes enforceable where it stands.',
  ],
};
