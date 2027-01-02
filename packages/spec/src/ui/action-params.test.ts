// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import {
  validateActionParams,
  ACTION_PARAM_BUILTIN_KEYS,
  ActionSessionSchema,
  type ActionEngineFacade,
  type ActionSession,
  type ResolvedActionParam,
} from './action-params.zod';
import type { FilterCondition } from '../data/filter.zod';
import type { EngineQueryOptions } from '../data/data-engine.zod';

const codes = (issues: ReturnType<typeof validateActionParams>) => issues.map((i) => i.code).sort();

describe('validateActionParams (ADR-0104 D2)', () => {
  it('accepts a conformant bag (no issues)', () => {
    const resolved: ResolvedActionParam[] = [
      { name: 'title', type: 'text', required: true },
      { name: 'amount', type: 'currency' },
      { name: 'assignee', type: 'lookup' },
      { name: 'labels', type: 'multiselect', options: [{ value: 'a' }, { value: 'b' }] },
    ];
    const bag = { title: 'Hi', amount: 12.5, assignee: 'usr_1', labels: ['a', 'b'] };
    expect(validateActionParams(resolved, bag)).toEqual([]);
  });

  it('flags a missing required param', () => {
    const resolved: ResolvedActionParam[] = [{ name: 'title', type: 'text', required: true }];
    const issues = validateActionParams(resolved, {});
    expect(codes(issues)).toEqual(['required']);
    expect(issues[0].param).toBe('title');
  });

  it('a name declared more than once is required only when EVERY declaration is (#28280)', () => {
    const optionalThenRequired: ResolvedActionParam[] = [
      { name: 'email', type: 'email', required: false },
      { name: 'email', type: 'email', required: true },
    ];
    expect(validateActionParams(optionalThenRequired, {})).toEqual([]);
    expect(validateActionParams([...optionalThenRequired].reverse(), {})).toEqual([]);
    const bothRequired: ResolvedActionParam[] = [
      { name: 'email', type: 'email', required: true },
      { name: 'email', type: 'email', required: true },
    ];
    expect(codes(validateActionParams(bothRequired, {}))).toEqual(['required']);
  });

  it('a name declared more than once is judged by the FIRST declaration\'s value shape (#28280)', () => {
    const resolved: ResolvedActionParam[] = [
      { name: 'stage', type: 'select', options: [{ value: 'a' }] },
      { name: 'stage', type: 'text' },
    ];
    expect(codes(validateActionParams(resolved, { stage: 'zzz' }))).toEqual(['invalid_shape']);
    expect(validateActionParams(resolved, { stage: 'a' })).toEqual([]);
  });

  it('does not flag a missing OPTIONAL param', () => {
    const resolved: ResolvedActionParam[] = [{ name: 'note', type: 'text' }];
    expect(validateActionParams(resolved, {})).toEqual([]);
  });

  it('flags a bad option value and a wrong-typed value (invalid_shape)', () => {
    const resolved: ResolvedActionParam[] = [
      { name: 'priority', type: 'select', options: [{ value: 'high' }, { value: 'low' }] },
      { name: 'count', type: 'number' },
    ];
    const issues = validateActionParams(resolved, { priority: 'HIGH', count: 'not-a-number' });
    expect(codes(issues)).toEqual(['invalid_shape', 'invalid_shape']);
  });

  it('enforces reference id shape (expanded object rejected at the stored position)', () => {
    const resolved: ResolvedActionParam[] = [{ name: 'account', type: 'lookup' }];
    const issues = validateActionParams(resolved, { account: { id: 'acc_1', name: 'Acme' } });
    expect(codes(issues)).toEqual(['invalid_shape']);
  });

  it('enforces multiple → array', () => {
    const resolved: ResolvedActionParam[] = [{ name: 'watchers', type: 'user', multiple: true }];
    expect(validateActionParams(resolved, { watchers: ['u1', 'u2'] })).toEqual([]);
    expect(codes(validateActionParams(resolved, { watchers: 'u1' }))).toEqual(['invalid_shape']);
  });

  it('tells a value of the wrong JSON type which list or object to send, on top of the value contract\'s own detail', () => {
    const message = (type: string, value: unknown, multiple?: boolean) => {
      const issues = validateActionParams([{ name: 'p', type, multiple }], { p: value });
      expect(codes(issues)).toEqual(['invalid_shape']);
      return issues[0].message;
    };
    const list = 'Invalid input: expected array, received string';
    // JSON text of the kind the param takes: send the value, not its text.
    expect(message('repeater', '[{"a":1}]')).toBe(`Action param "p" (repeater): ${list}. Send a list of objects: the list itself, not its JSON text`);
    expect(message('vector', ' [1, 2]')).toBe(`Action param "p" (vector): ${list}. Send a list of numbers: the list itself, not its JSON text`);
    expect(message('lookup', '["r1"]', true)).toBe(`Action param "p" (lookup): ${list}. Send a list of record ids: the list itself, not its JSON text`);
    expect(message('file', '["f1"]', true)).toBe(`Action param "p" (file): ${list}. Send a list of file ids: the list itself, not its JSON text`);
    expect(message('multiselect', '["a"]')).toBe(`Action param "p" (multiselect): ${list}. Send a list of option values: the list itself, not its JSON text`);
    expect(message('tags', '["a"]')).toBe(`Action param "p" (tags): ${list}. Send a list of strings: the list itself, not its JSON text`);
    expect(message('composite', '{"a":1}')).toMatch(/\. Send an object: the object itself, not its JSON text$/);
    expect(message('location', '{"lat":1,"lng":2}')).toMatch(/\. Send an object with lat and lng: the object itself, not its JSON text$/);
    // Other text, broken JSON, the text of the other kind, and no text at all: only what to send.
    for (const value of ['r1', '["r1"', '{"id":"r1"}', { id: 'r1' }]) {
      expect(message('lookup', value, true)).toMatch(/\. Send a list of record ids$/);
    }
  });

  it('adds nothing where the kind is right or the param takes one plain value', () => {
    const detail = (type: string, value: unknown) => validateActionParams([{ name: 'p', type }], { p: value })[0].message;
    expect(detail('repeater', ['a'])).not.toContain('Send');
    expect(detail('address', { postal_code: '1' })).not.toContain('Send');
    expect(detail('number', '1')).toBe('Action param "p" (number): Invalid input: expected number, received string');
    expect(detail('lookup', '["r1"]')).not.toContain('Send');
    // An open contract refuses no text: `json` is unchanged.
    expect(validateActionParams([{ name: 'p', type: 'json' }], { p: '[1]' })).toEqual([]);
  });

  it('flags unknown params, but allows the dispatcher built-in keys', () => {
    const resolved: ResolvedActionParam[] = [{ name: 'title', type: 'text' }];
    const issues = validateActionParams(resolved, { title: 'x', bogus: 1, recordId: 'r1', objectName: 'o' });
    // `unknown_param` folded into the catalog's `unknown_field` (ADR-0114 D2) —
    // the `param` key beside it already says what was addressed.
    expect(codes(issues)).toEqual(['unknown_field']);
    expect(issues[0].param).toBe('bogus');
    expect(ACTION_PARAM_BUILTIN_KEYS).toContain('recordId');
    expect(ACTION_PARAM_BUILTIN_KEYS).toContain('objectName');
  });

  it('allows the aggregate-dispatch key _selectedIds on a param-declaring action', () => {
    // The renderer's aggregate bulk dispatch injects `_selectedIds` next to
    // the user-collected params; strict mode must not 400 the whole call for
    // a key the author can never declare.
    const resolved: ResolvedActionParam[] = [{ name: 'format', type: 'text' }];
    const issues = validateActionParams(resolved, {
      format: 'png',
      _selectedIds: ['dev_1', 'dev_2'],
    });
    expect(issues).toEqual([]);
    expect(ACTION_PARAM_BUILTIN_KEYS).toContain('_selectedIds');
  });

  it('leaves the value shape OPEN when the resolved type is unknown (field-backed param whose field is gone)', () => {
    const resolved: ResolvedActionParam[] = [{ name: 'freeform' /* no type */ }];
    expect(validateActionParams(resolved, { freeform: { anything: [1, 2, 3] } })).toEqual([]);
  });

  it('custom builtinKeys override the default allowlist', () => {
    const resolved: ResolvedActionParam[] = [{ name: 'title', type: 'text' }];
    const issues = validateActionParams(resolved, { title: 'x', ctxToken: 'z' }, { builtinKeys: ['ctxToken'] });
    expect(issues).toEqual([]);
  });
});

/**
 * [#5622] A rejected key one leading underscore away from a built-in NAMES
 * that built-in. Message copy only — the verdict does not move.
 *
 * ## What the cost was, and why a message is the whole fix
 *
 * `Unknown action param "selectedIds" — not declared on this action` is a true
 * sentence whose only actionable reading is false: the reader's next step is
 * to declare `selectedIds` on the action, and `_selectedIds` is precisely the
 * key that CANNOT be declared — the aggregate bulk dispatch injects it
 * (objectui#3139). #5568's reporter walked that road to its end, concluded
 * from the dead end that REST carried no legal shape for a selection at all,
 * and opened a platform issue; `params._selectedIds` had been live the whole
 * time. The hint ends that at the first call.
 *
 * ## The pins below assert the MESSAGE, not the failure
 *
 * "Validation failed" is one bit and this defect has two — the key is rejected
 * both before and after this change, so a test asserting only rejection is
 * green on the unfixed validator. Every case therefore pins `code` AND the
 * message content, and the negative case pins the message BYTE FOR BYTE.
 *
 * ## Reverse verification — directions predicted BEFORE running
 *
 *  - Make `builtinNearMissHint` return `''` unconditionally (i.e. restore
 *    today's behaviour) → the three hint cases and the accuracy case go RED on
 *    their message assertions; every `codes(...)` assertion in this file stays
 *    green, which is the point: the verdict never moved.
 *  - ⚠️ HONEST NOTE — "an ordinary typo keeps today's message" is a COMPANION,
 *    not a pin of this change (the #5722 distinction). It asserts the message
 *    the UNFIXED validator already produced, so it is green on both sides of
 *    the revert by construction. It is kept because it is the assertion that
 *    goes red if the hint ever starts firing on distant keys — a fuzzy matcher
 *    creeping in later is exactly the regression it guards, and that one this
 *    file cannot otherwise see.
 *  - Widen the match to fuzzy/Levenshtein → the two "no hint" cases go RED.
 */
describe('refuseJsonText: the text of a list or an object on a `json` param', () => {
  const json = [{ name: 'payload', type: 'json' }];
  const issuesOf = (payload: unknown, refuseJsonText?: boolean) =>
    validateActionParams(json, { payload }, refuseJsonText === undefined ? undefined : { refuseJsonText });

  it.each([
    ['a list', '[{"a":1}]', 'expected array, received string. Send the list itself, not its JSON text'],
    ['an empty list, with space around it', ' [] ', 'expected array, received string. Send the list itself, not its JSON text'],
    ['an object', '{"a":1}', 'expected object, received string. Send the object itself, not its JSON text'],
  ])('refuses the text of %s with the issue the list and object params have', (_what, text, detail) => {
    expect(issuesOf(text, true)).toEqual([
      { param: 'payload', code: 'invalid_shape', message: `Action param "payload" (json): Invalid input: ${detail}` },
    ]);
  });

  it.each([
    ['a sentence', 'hello'], ['the text of a number', '12'], ['of a boolean', 'true'], ['of null', 'null'],
    ['of a string', '"a"'], ['what only starts like a list', '[draft] order'], ['like an object', '{name}'],
    ['a list', [{ a: 1 }]], ['an object', { a: 1 }], ['a number', 12],
  ])('accepts %s', (_what, value) => {
    expect(issuesOf(value, true)).toEqual([]);
  });

  it('is off unless asked for, and says nothing about a param of another type', () => {
    for (const off of [undefined, false]) expect(issuesOf('[1]', off)).toEqual([]);
    const text = [{ name: 'note', type: 'textarea' }, { name: 'open', type: undefined }];
    expect(validateActionParams(text, { note: '[1]', open: '{"a":1}' }, { refuseJsonText: true })).toEqual([]);
  });
});

describe('the verdict of a param condition, judged by the caller (#47671)', () => {
  const when = "record.reason == 'duplicate'";

  it('refuses a value for a param that is not asked for, and asks nothing else of it', () => {
    const declared: ResolvedActionParam[] = [{ name: 'n', type: 'number', required: false, condition: { notAskedFor: when } }];
    for (const sent of [7, 'not a number']) {
      expect(validateActionParams(declared, { n: sent })).toEqual([{
        param: 'n', code: 'invalid_value',
        message: `Action param "n" is asked for only when \`${when}\`, and the other params sent do not meet that. Leave it out, or change them`,
      }]);
    }
  });

  it('takes what an untouched control holds: no value, a switch that is off, nothing picked', () => {
    const declared: ResolvedActionParam[] = [{ name: 'p', type: 'boolean', condition: { notAskedFor: when } }];
    for (const bag of [{}, { p: null }, { p: '' }, { p: false }, { p: [] }]) {
      expect(validateActionParams(declared, bag)).toEqual([]);
    }
    expect(validateActionParams(declared, { p: true })).toHaveLength(1);
    expect(validateActionParams(declared, { p: 0 })).toHaveLength(1);
  });

  it('says why a value is required', () => {
    const declared: ResolvedActionParam[] = [{ name: 'p', required: true, condition: { requiredBecause: when } }];
    expect(validateActionParams(declared, {})).toEqual([
      { param: 'p', code: 'required', message: `Action param "p" is required when \`${when}\`` },
    ]);
    expect(validateActionParams(declared, { p: 'x' })).toEqual([]);
  });

  it('refuses a call whose `requiredWhen` could not be evaluated, with a value sent or not', () => {
    const declared: ResolvedActionParam[] = [{ name: 'p', condition: { unjudged: { source: 'record.n > 3', reason: 'no such overload' } } }];
    for (const bag of [{}, { p: 'x' }]) {
      expect(validateActionParams(declared, bag)).toEqual([{
        param: 'p', code: 'rule_violation',
        message: 'Whether action param "p" is required could not be checked: its condition `record.n > 3` cannot be evaluated with these values (no such overload)',
      }]);
    }
  });
});

describe('near-miss built-in hint on unknown_field', () => {
  const declaresFormat: ResolvedActionParam[] = [{ name: 'format', type: 'text' }];

  it('names `_selectedIds` when the caller sent `selectedIds` — the declared channel for a selection', () => {
    const issues = validateActionParams(declaresFormat, { format: 'png', selectedIds: ['dev_1', 'dev_2'] });

    expect(issues).toHaveLength(1);
    expect(issues[0].code).toBe('unknown_field');
    expect(issues[0].param).toBe('selectedIds');
    expect(issues[0].message).toContain('Unknown action param "selectedIds" — not declared on this action');
    expect(issues[0].message).toContain('Did you mean the built-in "_selectedIds"?');
    // The mechanism half — what makes the hint actionable rather than a
    // spelling suggestion: it says the key is never declared, and where the
    // value comes from instead.
    expect(issues[0].message).toContain('Built-in params are never declared on an action');
    expect(issues[0].message).toContain('aggregate bulk dispatch');
    expect(issues[0].message).toContain('ctx.params._selectedIds');
  });

  it('names `recordId` when the caller sent `_recordId` (the reverse direction)', () => {
    const issues = validateActionParams(declaresFormat, { format: 'png', _recordId: 'rec_1' });

    expect(issues).toHaveLength(1);
    expect(issues[0].code).toBe('unknown_field');
    expect(issues[0].param).toBe('_recordId');
    expect(issues[0].message).toContain('Did you mean the built-in "recordId"?');
    expect(issues[0].message).toContain('ctx.params.recordId');
  });

  it('gives each of the THREE built-ins its own true origin sentence', () => {
    // The issue proposed one sentence — "injected by an aggregate bulk
    // dispatch" — which is true of `_selectedIds` and false of the other two:
    // those are merged in SERVER-side by the dispatcher. Wrong-mechanism copy
    // is worse than none, so the sentence is per-key.
    const messageFor = (key: string) => {
      const issues = validateActionParams(declaresFormat, { format: 'png', [key]: 'v' });
      expect(issues).toHaveLength(1);
      return issues[0].message;
    };

    expect(messageFor('_recordId')).toContain('the dispatcher merges it in from the record-scoped route');
    expect(messageFor('_objectName')).toContain('the dispatcher merges in the name of the object the action dispatched on');
    expect(messageFor('selectedIds')).toContain('injects every selected record id under it');

    // ...and no message claims another key's mechanism.
    expect(messageFor('_recordId')).not.toContain('aggregate bulk dispatch');
    expect(messageFor('selectedIds')).not.toContain('record-scoped route');
  });

  it('leaves an ordinary unknown key\'s message EXACTLY as it is today', () => {
    const issues = validateActionParams(declaresFormat, { format: 'png', bogus: 1 });

    expect(issues).toHaveLength(1);
    expect(issues[0].code).toBe('unknown_field');
    // Byte for byte — a hint that leaks onto keys nowhere near a built-in is
    // noise, and noise is how a reader learns to skip the line that mattered.
    expect(issues[0].message).toBe('Unknown action param "bogus" — not declared on this action');
    expect(issues[0].message).not.toContain('Did you mean');
  });

  it('does NOT fire on keys that are merely NEARBY — the match is one leading underscore, not a similarity score', () => {
    for (const key of ['selected_ids', 'selectedIDs', 'selectedId', 'recordID', 'record_id', 'objectname']) {
      const issues = validateActionParams(declaresFormat, { format: 'png', [key]: 'v' });
      expect(issues).toHaveLength(1);
      expect(issues[0].code).toBe('unknown_field');
      expect(issues[0].message).toBe(`Unknown action param "${key}" — not declared on this action`);
    }
  });

  it('hints a custom `builtinKeys` entry with the GENERIC origin, never another key\'s mechanism', () => {
    // The override's members are built-ins by the option's own definition, so
    // the "never declared" half holds; their producer is unknown to this
    // module, so the sentence claims nothing more than that.
    const issues = validateActionParams(
      declaresFormat,
      { format: 'png', _ctxToken: 'z' },
      { builtinKeys: ['ctxToken'] },
    );

    expect(issues).toHaveLength(1);
    expect(issues[0].code).toBe('unknown_field');
    expect(issues[0].message).toContain('Did you mean the built-in "ctxToken"?');
    expect(issues[0].message).toContain('the dispatcher supplies it.');
    expect(issues[0].message).not.toContain('ctx.params');
  });

  it('moves the ACCEPTED SET by nothing — the near-miss is still rejected, the built-in still accepted', () => {
    // The ruling that scopes this change: a hint, not a second channel. If
    // `selectedIds` ever starts being accepted, the platform grows a synonym
    // for a contract that has exactly one spelling.
    expect(validateActionParams(declaresFormat, { format: 'png', _selectedIds: ['a', 'b'] })).toEqual([]);
    expect(codes(validateActionParams(declaresFormat, { format: 'png', selectedIds: ['a', 'b'] })))
      .toEqual(['unknown_field']);

    // And the built-ins themselves are still allowed under their own names —
    // the hint reads the same `allow` set the verdict does, so a bug there
    // would show up as a built-in being flagged.
    expect(validateActionParams(declaresFormat, { format: 'png', recordId: 'r1', objectName: 'o' })).toEqual([]);
    expect(ACTION_PARAM_BUILTIN_KEYS).toEqual(['recordId', 'objectName', '_selectedIds']);
  });
});

/**
 * [#5779] `ActionSession` gains the canonical `positions` key and demotes
 * `roles` to a deprecated alias — the SPEC half of #5613 phase 2, under the
 * maintainer's "C skeleton + A semantics" ruling.
 *
 * Phase 1 (#5697) declared the shape the runtime already built and explicitly
 * withheld `positions` ("do NOT add a `positions` key here ahead of it"). That
 * prohibition is lifted by this change and rewritten, which is why the pins
 * below assert the NEW wording rather than merely the new key: a rename whose
 * deprecation notice does not survive the next edit is a rename that silently
 * becomes two permanent spellings.
 *
 * ## What the key-preservation assertions are actually guarding
 *
 * `ActionSessionSchema` is deliberately NOT strict (a runtime shape handed to
 * a body — see the schema's docblock). So `safeParse().success` is worthless
 * here: an UNDECLARED key parses "successfully" and is silently stripped. The
 * load-bearing fact is therefore that a parse PRESERVES the key. This is the
 * key-reachability question, not a value-verdict question — the schema judges
 * no `positions` VALUE beyond `string[]`, so demanding anything more than
 * preservation would pin something the contract does not claim.
 *
 * ## Reverse verification — directions predicted BEFORE running
 *
 *  - Delete the `positions` declaration from `action-params.zod.ts` → the two
 *    preservation tests go RED (a non-strict parse strips it), the describe
 *    pin goes RED (there is no `shape.positions` to read a description off),
 *    and `pnpm --filter @objectstack/spec typecheck` reports an excess-property
 *    error on the typed dual-emit literal. Measured: that is what happens.
 *  - Restore the phase-1 `roles` describe → the alias-wording pin goes RED on
 *    every clause (`deprecated alias`, the migration id, the #3290 path).
 *  - Delete the ADR-0087 entry → the registry pin goes RED.
 *
 * ## What does NOT move, and why that is the point
 *
 * `packages/runtime/src/action-session-shape-contract.test.ts` — which pins
 * `parse(built)` deep-equal `built` and the exact built key set — stays GREEN
 * across this change, predicted before it was run. Adding an OPTIONAL key can
 * neither reject a previously valid object nor materialise itself in the parse
 * output of an input that lacks it, and the producer (still emitting only
 * `roles` until #5613's runtime half) is untouched. That suite going red would
 * have meant the contract had led its producer into a break, which is exactly
 * what a deprecation window exists to prevent.
 */
describe('ActionSession `positions` canonical + `roles` deprecated alias', () => {
  it('PRESERVES `positions` through a parse instead of stripping it', () => {
    const parsed = ActionSessionSchema.parse({
      userId: 'usr_1',
      organizationId: 'org_acme',
      positions: ['sales_rep', 'org_admin'],
    });

    expect(parsed).toHaveProperty('positions');
    expect(parsed.positions).toEqual(['sales_rep', 'org_admin']);
  });

  it('accepts the DUAL-EMIT shape the runtime emits through the rename window — both keys, one value', () => {
    // The window's defining property: same array under both spellings, so a
    // reader migrates by changing the key it reads and nothing else. Pinned
    // here on the contract side BEFORE the producer exists, because that
    // ordering (contract first, producer second) is the ruling.
    const positions = ['sales_rep', 'org_admin'];
    const built = { userId: 'usr_1', organizationId: 'org_acme', positions, roles: positions };

    const parsed = ActionSessionSchema.parse(built);
    expect(parsed).toEqual(built);
    expect(parsed.positions).toEqual(parsed.roles);
  });

  it('still parses a session carrying ONLY `roles` — the alias keeps working through the window', () => {
    // What `buildActionSession()` builds TODAY. A deprecation that broke this
    // would not be a deprecation; it would be the removal, shipped early.
    const built = { userId: 'usr_1', roles: ['sales_rep'] };

    const parsed = ActionSessionSchema.parse(built);
    expect(parsed).toEqual(built);
    expect(parsed).not.toHaveProperty('positions');
  });

  it('keeps BOTH keys optional', () => {
    // ⚠️ HONEST NOTE — a COMPANION, not a pin (the #5722 distinction). It
    // asserts absence, and absence is also what an undeclared/stripped key
    // produces, so it stayed green under the reverse verification while its
    // siblings went red. It is kept because "declaring `positions` did not
    // make it required" is a real regression it catches (drop `.optional()`
    // and it turns red) — but it is not evidence the declaration exists.
    const parsed = ActionSessionSchema.parse({ userId: 'usr_1' });
    expect(parsed.positions).toBeUndefined();
    expect(parsed.roles).toBeUndefined();
  });

  it('types the dual-emit window on the `ActionSession` face (the tsc channel)', () => {
    // `z.infer` must admit both keys at once, or #5613's runtime half cannot
    // annotate `buildActionSession()`'s return with this type while emitting
    // both — the type face is a precondition of the producer change, not a
    // consequence of it. Explicitly annotated so a narrowed or renamed
    // declaration fails here rather than being absorbed by inference.
    const dualEmitted: ActionSession = {
      userId: 'usr_1',
      organizationId: 'org_acme',
      positions: ['sales_rep'],
      roles: ['sales_rep'],
    };
    const canonicalRead: string[] | undefined = dualEmitted.positions;
    const aliasRead: string[] | undefined = dualEmitted.roles;

    expect(canonicalRead).toEqual(aliasRead);
  });

  it('pins `positions` as CANONICAL and carries the ADR-0095 privilege boundary', () => {
    // A `.describe()` reaches the generated reference page and every
    // schema-driven surface, so the vocabulary claim and the security caution
    // are load-bearing text, not decoration. The caution belongs to the VALUE,
    // which is why it had to survive the rename verbatim.
    const doc = ActionSessionSchema.shape.positions.description ?? '';

    expect(doc).toMatch(/CANONICAL/);
    expect(doc).toMatch(/ADR-0090 D3/);
    expect(doc).toMatch(/ExecutionContext\.positions/);
    expect(doc).toMatch(/security service/i);
    expect(doc).toMatch(/ADR-0095/);
  });

  it('pins `roles` as a DEPRECATED ALIAS naming its replacement, migration and removal path', () => {
    // The four things a reader needs and cannot infer from the key name: that
    // it is deprecated, what replaces it, where the prescription lives, and
    // that removal is scheduled rather than hypothetical.
    const doc = ActionSessionSchema.shape.roles.description ?? '';

    expect(doc).toMatch(/DEPRECATED alias of `positions`/);
    expect(doc).toMatch(/action-session-roles-to-positions/);
    expect(doc).toMatch(/v16 session-alias removal path/);
    expect(doc).toMatch(/security service/i);

    // ...and that phase 1's now-obsolete prohibition is GONE. Leaving it would
    // tell the next reader that `positions` must not exist, on the very schema
    // where it now does.
    expect(doc).not.toMatch(/deliberately NO `positions` key/);
  });

});

// ---------------------------------------------------------------------------
// #15124 — `ActionEngineFacade.find` takes the engine's QUERY ENVELOPE
// (#14175's bare-filter parameter shape is withdrawn)
// ---------------------------------------------------------------------------

type Eq< A, B > = (< T >() => T extends A ? 1 : 2) extends (< T >() => T extends B ? 1 : 2) ? true : false;
type Assert< T extends true > = T;

// The declared slot, read off the interface — not a retyped copy of it, so a
// re-widening back to an open record, a re-narrowing back to the bare filter,
// or a rename of the type behind it, fails HERE rather than in the first
// consumer to notice.
type FindQuery = Parameters<ActionEngineFacade['find']>[1];

// The type-level pin (the tsc channel, `tsc -p tsconfig.test.json`). `Eq` is
// the strict mutual-assignability test, so neither `Record<string, unknown>`
// nor `FilterCondition` — the type this slot carried between #14175 and
// #15124, and the one it must not drift back to — satisfies it. Reading the
// engine's published type BY REFERENCE is the whole point of the ruling ("one
// platform, one query shape"): a structural copy of the envelope would pass a
// weaker pin and then drift the moment the engine's own options grow a key.
// Exported, as the sibling pins are, so `noUnusedLocals` does not read a type
// that exists only to be checked as one that is never used.
//
// #19237 subtracts exactly ONE key from that reference. The pin is written as
// `Omit<EngineQueryOptions, 'context'>` rather than a spelled-out key list for
// the same reason the slot is: the envelope's OTHER keys stay by reference, so
// a key the engine grows tomorrow is reachable from a handler on the same day
// without touching this line, and the only thing this file asserts about the
// envelope's content is the subtraction itself.
export type FindQueryIsEngineQueryOptionsWithoutContext =
  Assert< Eq< FindQuery, Omit< EngineQueryOptions, 'context' > > >;

// The subtraction, stated as its own fact rather than inferred from the `Eq`
// above — because the two fail differently and a reader needs to know WHICH
// moved. `Eq` reds for any drift at all (a re-widening, a re-narrowing, a
// rename of the type behind the slot); this one reds only when `context`
// becomes writable again, which is the ADR-0049 regression #19237 closed.
//
// ⚠️ This is a TYPE-level pin, deliberately, and not a runtime one. The card's
// remedy is a pure narrowing of a declaration: the runtime's behaviour is
// UNCHANGED (`buildActionEngineFacade` still spreads its own context last, and
// its `assertActionEngineFindEnvelope` still reads `context` off
// `EngineQueryOptionsSchema` as a legal key for the untyped channel). A
// runtime pin here would assert a refusal that does not exist and must not:
// adding one is a runtime permission change, which is not this card's to make.
// The runtime side of the contract keeps its own pin, unchanged, in
// `packages/runtime/src/action-engine-facade-find-envelope.test.ts`.
export type FindQueryCarriesNoContextKey =
  Assert< Eq< 'context' extends keyof FindQuery ? true : false, false > >;

describe('ActionEngineFacade.find takes the engine query envelope, never a bare filter', () => {
  it('types the second parameter as the published `EngineQueryOptions` (the tsc channel)', () => {
    // The value-level half of `FindQueryIsEngineQueryOptionsWithoutContext`
    // above: a literal
    // annotated with the slot type, so the runtime run exercises the same
    // declaration the type pin reads.
    const query: FindQuery = { where: { position_code: 'qa_lead', active: true } };
    expect(Object.keys(query)).toEqual(['where']);
  });

  it('positive control — the envelope spellings a handler passes compile, the unfiltered read included', () => {
    const implicitEquality: FindQuery = { where: { status: 'completed' } };
    const explicitOperator: FindQuery = { where: { position_code: { $in: ['qa_lead', 'qa_manager'] }, active: true } };
    const logical: FindQuery = {
      where: {
        $and: [{ active: true }, { $or: [{ tier: 'a' }, { tier: 'b' }] }],
        $not: { archived: true },
      },
    };
    // The rest of the envelope is reachable from a handler for the first time:
    // under the bare-filter shape a handler could not project, sort or page at
    // all, because the parameter had nowhere to carry those keys.
    const projected: FindQuery = { where: { status: 'completed' }, fields: ['id', 'subject'], limit: 50 };
    const sorted: FindQuery = { orderBy: [{ field: 'due_date', order: 'asc' }], offset: 20 };
    // The unfiltered read — `{}` was the one call that worked under EITHER
    // reading before this card, and it still means "every row".
    const unfiltered: FindQuery = {};

    expect([implicitEquality, explicitOperator, logical, projected, sorted, unfiltered]
      .every((q) => typeof q === 'object')).toBe(true);
  });

  it('REFUSAL PIN — the bare filter the facade was first typed with no longer type-checks (the trap is inverted, not narrowed)', () => {
    // This is the pin #14175 recorded as a MEASURED GAP, flipped. The envelope
    // that returned `[]` in silence in the reporting app is now the RIGHT
    // spelling (the positive controls above), and the bare filter that used to
    // be right is the one tsc refuses. Each `@ts-expect-error` is itself
    // checked: if the slot ever re-admits one of these, the directive goes
    // unused and `tsc -p tsconfig.test.json` reds.
    //
    // The refusal is the object-literal excess-property check, which is what
    // makes it LOUD at the call site an author actually writes: a field name is
    // not an envelope key, so `{ status: … }` has nowhere to land.
    // @ts-expect-error — `status` is a field name, not an envelope key; write `{ where: { status } }`.
    const bareImplicitEquality: FindQuery = { status: 'completed' };
    // @ts-expect-error — the same for an explicit operator: it belongs under `where`.
    const bareExplicitOperator: FindQuery = { position_code: { $in: ['qa_lead'] } };
    // @ts-expect-error — `$and` is a FILTER operator; at envelope level it is an unknown key.
    const bareLogical: FindQuery = { $and: [{ active: true }] };
    // @ts-expect-error — an envelope is an object; a bare string is not one.
    const primitive: FindQuery = 'position_code = qa_lead';

    expect([bareImplicitEquality, bareExplicitOperator, bareLogical, primitive]).toHaveLength(4);
  });

  it('refuses a mistyped envelope key — the keys are the engine\'s, and they are typed', () => {
    // @ts-expect-error — `where` is a `FilterCondition`; a bare string is refused.
    const whereNotFilter: FindQuery = { where: 'status = completed' };
    // @ts-expect-error — `fields` is an array of field nodes; a comma string is refused.
    const fieldsNotArray: FindQuery = { fields: 'id,subject' };
    // @ts-expect-error — `limit` is a number.
    const limitNotNumber: FindQuery = { limit: '50' };

    expect([whereNotFilter, fieldsNotArray, limitNotNumber]).toHaveLength(3);
  });

  it('REFUSAL PIN — `context` is not an envelope key on THIS facade (ADR-0049 remove arm)', () => {
    // The key the engine honours and this facade does not. It was declared
    // here and unenforced between #15124 and #19237: the write below
    // type-checked, and the runtime stamped the facade's own elevated context
    // over it with no signal — so an author who wrote `context: { tenantId }`
    // believing they had NARROWED the read got a broader one.
    //
    // `@ts-expect-error` is the whole assertion: if the slot ever re-admits
    // the key, the directive goes unused and `tsc -p tsconfig.test.json` reds.
    // @ts-expect-error — `context` is subtracted from this parameter; the facade mints its own and a caller-supplied one is never honoured.
    const narrowingAttempt: FindQuery = { where: { status: 'open' }, context: { tenantId: 'org_acme' } };
    // @ts-expect-error — the same on its own, with no other key to carry the literal.
    const contextAlone: FindQuery = { context: { isSystem: true } };

    // POSITIVE CONTROL, in the same test: the rest of the envelope is
    // untouched by the subtraction. Without this, a pin that "passes" because
    // the whole parameter degenerated to `never` would read exactly the same.
    const rest: FindQuery = { where: { status: 'open' }, fields: ['id'], orderBy: [{ field: 'id', order: 'asc' }], limit: 5, offset: 0 };

    expect([narrowingAttempt, contextAlone]).toHaveLength(2);
    expect(Object.keys(rest)).toEqual(['where', 'fields', 'orderBy', 'limit', 'offset']);
  });

  it('the refusal survives the VARIABLE path too — not just the object-literal check', () => {
    // The obvious worry about narrowing an all-optional target is that only
    // FRESH object literals get the excess-property check, so a filter reaching
    // the call through a variable would slide in structurally and fail at
    // runtime instead. MEASURED: it does not. `EngineQueryOptions` is a weak
    // type (every key optional), and a `FilterCondition` holding field names
    // has no property in common with it, so tsc answers TS2559 — "has no
    // properties in common with" — on the assignment itself. `FilterCondition`'s
    // string index signature does not rescue it.
    //
    // Pinned because it is the half a reader assumes is open: the member doc
    // says the old spelling fails at COMPILE time, and this is the leg of that
    // claim the literal pin above does not cover.
    const held: FilterCondition = { status: 'completed' };
    // @ts-expect-error — TS2559: a bare filter has no property in common with the envelope.
    const viaVariable: FindQuery = held;

    expect(Object.keys(viaVariable)).toEqual(['status']);
  });
});

// ---------------------------------------------------------------------------
// #15117 — `ActionEngineFacade.delete` takes ONE id, or an ARRAY of ids
// ---------------------------------------------------------------------------

// The declared slot, read off the interface — not a retyped copy of it, so a
// re-narrowing back to the single-id `string` this card retired fails HERE,
// rather than in the first handler that hands the facade a list.
type DeleteIds = Parameters<ActionEngineFacade['delete']>[1];

// The type-level pin (the tsc channel, `tsc -p tsconfig.test.json`). `Eq` is
// the strict mutual-assignability test, so the pre-#15117 declaration
// (`string` alone) does not satisfy it — neither does a slot widened all the
// way to `unknown`. Exported for the same reason the sibling pins are.
export type DeleteIdsAcceptsOneOrMany = Assert< Eq< DeleteIds, string | string[] > >;

describe('ActionEngineFacade.delete accepts one id or an array, both as contract', () => {
  it('types the second parameter as `string | string[]` (the tsc channel)', () => {
    // The value-level half of `DeleteIdsAcceptsOneOrMany` above: literals
    // annotated with the slot type, so the runtime run exercises the same
    // declaration the type pin reads.
    const one: DeleteIds = 'tsk_0001';
    const many: DeleteIds = ['tsk_0001', 'tsk_0002'];

    expect([typeof one, Array.isArray(many)]).toEqual(['string', true]);
  });

  it('positive control — both handler conventions compile, and so does the empty set', () => {
    // The single-id convention (the CRM handler suites).
    const singleId: DeleteIds = 'tsk_0001';
    // The array convention (`examples/app-todo`'s `deleteCompletedTasks`),
    // which before this card was reachable only through a hand-rolled copy of
    // `ActionEngineFacade` — the workaround the widening retired.
    const idArray: DeleteIds = ['tsk_0001', 'tsk_0002', 'tsk_0003'];
    // An empty list deletes nothing and resolves; the member doc says so.
    const empty: DeleteIds = [];

    expect([singleId, idArray, empty].length).toBe(3);
  });

  it('refuses at compile time what neither convention admits', () => {
    // Each `@ts-expect-error` is itself checked: if the slot ever ADMITS one
    // of these, the directive goes unused and `tsc -p tsconfig.test.json` reds.
    // @ts-expect-error — an id is a string; a number is not an id under either convention.
    const numericId: DeleteIds = 42;
    // @ts-expect-error — the array form is an array of ids, not of numbers.
    const numericIds: DeleteIds = [1, 2];
    // @ts-expect-error — one level of array, never a nested one.
    const nestedIds: DeleteIds = [['tsk_0001']];
    // @ts-expect-error — "delete nothing" is the EMPTY ARRAY, never a null id.
    const nullId: DeleteIds = null;

    expect([numericId, numericIds, nestedIds, nullId]).toHaveLength(4);
  });
});
