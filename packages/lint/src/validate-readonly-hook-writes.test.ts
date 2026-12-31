// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Both directions of the #13653 judgement, pinned together on purpose.
//
// The rule's whole risk is that it over-fires. `readonly` + a `beforeInsert`/
// `beforeUpdate` stamp is a CORRECT and widely used pairing (the strip drops
// only caller-supplied values, #5591), so a naive "readonly field appears in a
// write set" rule would fail the correct shape on day one and be switched off
// by the first author who met it. Every RED case below therefore has a GREEN
// twin that differs ONLY in the write channel.
import { describe, expect, it } from 'vitest';

import { HOOK_BODY_WRITE_PATTERNS } from './validate-hook-body-writes.js';
import {
  validateReadonlyHookWrites as validateReadonlyHookWritesUnrecorded,
  HOOK_API_UPDATE_READONLY_FIELD,
  HOOK_API_UPDATE_READONLY_WHEN_FIELD,
  HOOK_API_UPDATE_SUMMARY_FIELD,
  READONLY_HOOK_WRITE_PATTERN_IDS,
  READONLY_HOOK_WRITE_EXCLUSIONS,
  READONLY_HOOK_STRIP_SUBJECT_METHODS,
  READONLY_HOOK_METHOD_EXCLUSIONS,
} from './validate-readonly-hook-writes.js';
import { explainRule } from './rule-explanations.js';

// [#22161] Each finding of the rule ids this file's rule shortened is one
// verdict sentence; the reasoning it used to carry is the id's `os explain`
// entry. Every call below records what it fired, and the last case in this
// file holds each recorded verdict of those ids to one line of at most 200
// characters — so the pin covers every firing variant this suite exercises,
// the lowered-handler suffix included, not a chosen few. Run the whole file:
// that case reads what the cases above fired.
const SHORTENED_RULE_IDS: readonly string[] = [HOOK_API_UPDATE_READONLY_FIELD, HOOK_API_UPDATE_READONLY_WHEN_FIELD];
const firedShortened: Array<{ rule: string; message: string; hint: string }> = [];
const validateReadonlyHookWrites: typeof validateReadonlyHookWritesUnrecorded = (...args) => {
  const findings = validateReadonlyHookWritesUnrecorded(...args);
  for (const f of findings) if (SHORTENED_RULE_IDS.includes(f.rule)) firedShortened.push(f);
  return findings;
};

/**
 * A stack shaped like the reference app's motivating case (#13653): a derived
 * column another object's hook maintains. `last_activity_date` is the field
 * whose `readonly` flag made the churn report count every account as silent.
 *
 * The six motivating fields live in `objectstack-ai/hotcrm`, which this repo's
 * CI cannot reach, so the shape is reproduced here rather than referenced.
 */
const crmStack = (source: string, opts: { hookObject?: string } = {}) => ({
  objects: [
    {
      name: 'crm_account',
      fields: {
        name: { type: 'text', label: 'Name' },
        // The outage field: automation must maintain it, users must not edit it.
        last_activity_date: { type: 'datetime', label: 'Last activity', readonly: true },
        // The CORRECT pairing from the same app: `readonly` + an own-hook stamp.
        name_normalized: { type: 'text', label: 'Normalized', readonly: true },
        // Writable by anyone - the control that proves the rule keys on the
        // declaration and not merely on the channel.
        notes: { type: 'text', label: 'Notes' },
        // Conditionally locked - a different shape with a different verdict.
        credit_hold: { type: 'boolean', label: 'Credit hold', readonlyWhen: 'status == "closed"' },
      },
    },
    {
      name: 'crm_case',
      fields: {
        subject: { type: 'text', label: 'Subject' },
        first_response_date: { type: 'datetime', label: 'First response', readonly: true },
      },
    },
  ],
  hooks: [
    {
      name: 'touch_account',
      object: opts.hookObject ?? 'crm_case',
      events: ['afterInsert'],
      body: { language: 'js', source },
    },
  ],
});

describe('validateReadonlyHookWrites - RED: a ctx.api write to a readonly field', () => {
  it('flags ctx.api.object(...).update() writing a static-readonly field', () => {
    const findings = validateReadonlyHookWrites(
      crmStack("await ctx.api.object('crm_account').update({ id: accountId, last_activity_date: now });"),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(HOOK_API_UPDATE_READONLY_FIELD);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].where).toBe('hook "touch_account" > body');
    expect(findings[0].path).toBe('hooks[0].body.source');
    expect(findings[0].message).toContain("'last_activity_date'");
    expect(findings[0].message).toContain('crm_account');
    // [#14010] The remedy is the own-hook stamp, and the hint must say so.
    expect(findings[0].hint).toContain('ctx.input.last_activity_date');
    // ...and it must NOT prescribe sudo. This rule reads L2 body sources, which
    // run in QuickJS, whose ctx.api has no `sudo` - so the hint used to point
    // 100% of its population at a TypeError (aborting the triggering write,
    // under the default onError:'abort'). Substring-matching 'sudo' is not
    // enough to tell "offers it" from "warns against it": the corrected hint
    // still contains the word. Pin the DIRECTION.
    // [#22161] The one-line `fix:` keeps the direction; the explanation says why.
    expect(findings[0].hint).toMatch(/sudo\(\) is no option from a body/);
    expect(explainRule(HOOK_API_UPDATE_READONLY_FIELD)?.paragraphs.join('\n')).toContain('not marshalled into the sandbox');
    expect(findings[0].hint).not.toMatch(/make the elevation explicit|write it through ctx\.api\.sudo/);
  });

  it('flags updateById, whose payload is argument 1', () => {
    const findings = validateReadonlyHookWrites(
      crmStack("await ctx.api.object('crm_account').updateById(accountId, { last_activity_date: now });"),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(HOOK_API_UPDATE_READONLY_FIELD);
    expect(findings[0].severity).toBe('error');
  });

  it('flags a write to the hook OWN object, not just another object', () => {
    // The card's motivating shape is "another object's hook", but the engine
    // does not care whose object it is: a fresh ctx.api operation is a fresh
    // non-elevated caller either way.
    const findings = validateReadonlyHookWrites(
      crmStack(
        "await ctx.api.object('crm_case').update({ id: ctx.recordId, first_response_date: now });",
        { hookObject: 'crm_case' },
      ),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain("'first_response_date'");
  });

  it('flags each distinct readonly field once, however many times it is written', () => {
    const findings = validateReadonlyHookWrites(
      crmStack(
        "await ctx.api.object('crm_account').update({ last_activity_date: a }); " +
          "await ctx.api.object('crm_account').update({ last_activity_date: b });",
      ),
    );
    expect(findings).toHaveLength(1);
  });

  it('reads the array `fields` authoring shape as well as the map shape', () => {
    const findings = validateReadonlyHookWrites({
      objects: [
        {
          name: 'crm_account',
          fields: [
            { name: 'name', type: 'text' },
            { name: 'last_activity_date', type: 'datetime', readonly: true },
          ],
        },
      ],
      hooks: [
        {
          name: 'touch',
          object: 'crm_case',
          events: ['afterInsert'],
          body: {
            language: 'js',
            source: "await ctx.api.object('crm_account').update({ last_activity_date: now });",
          },
        },
      ],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(HOOK_API_UPDATE_READONLY_FIELD);
  });
});

describe('validateReadonlyHookWrites - GREEN: the correct readonly + before-hook pairing', () => {
  // THE case this rule exists not to break. Zone 1 of the dispatch order and
  // the card both single it out: a blanket write-set rule turns these into a
  // noise gate on day one.
  it('never flags a ctx.input stamp of a readonly field', () => {
    expect(
      validateReadonlyHookWrites(
        crmStack("ctx.input.name_normalized = ctx.input.name.toLowerCase();", {
          hookObject: 'crm_account',
        }),
      ),
    ).toEqual([]);
  });

  it('never flags a ctx.input stamp written through element access or a compound operator', () => {
    expect(
      validateReadonlyHookWrites(
        crmStack(
          "ctx.input['last_activity_date'] = now; ctx.input.name_normalized ??= 'x';",
          { hookObject: 'crm_account' },
        ),
      ),
    ).toEqual([]);
  });

  it('never flags Object.assign(ctx.input, ...) stamping readonly fields', () => {
    expect(
      validateReadonlyHookWrites(
        crmStack("Object.assign(ctx.input, { last_activity_date: now, name_normalized: n });", {
          hookObject: 'crm_account',
        }),
      ),
    ).toEqual([]);
  });

  it('stays silent on a body that mixes a correct stamp with an unrelated api read', () => {
    expect(
      validateReadonlyHookWrites(
        crmStack(
          "const rows = await ctx.api.object('crm_account').find({}); " +
            "ctx.input.name_normalized = rows.length;",
          { hookObject: 'crm_account' },
        ),
      ),
    ).toEqual([]);
  });
});

describe('validateReadonlyHookWrites - GREEN: the elevated channel', () => {
  // `ScopedContext.sudo()` sets isSystem, which the strip skips entirely - the
  // hook-side analogue of a flow's runAs:'system'. The extractor's
  // `api-crud-literal` matcher requires a literal `ctx.api` receiver, so a
  // sudo chain yields no write at all. This test is what turns that from a
  // reading of the extractor into a measured guarantee: if a future extractor
  // change starts seeing through `.sudo()`, this rule would begin gating the
  // one channel the platform recommends, and this case fails first.
  it('never flags ctx.api.sudo().object(...).update()', () => {
    expect(
      validateReadonlyHookWrites(
        crmStack("await ctx.api.sudo().object('crm_account').update({ last_activity_date: now });"),
      ),
    ).toEqual([]);
  });
});

describe('validateReadonlyHookWrites - #22212: a local bound to ctx.api is the same channel', () => {
  // An app whose conventions mandate `const api = ctx.api as HookApi |
  // undefined` (the reporting app had 25 such declarations, 73 `api.object(`
  // writes and no direct `ctx.api.object(` call) had every hook write outside
  // this rule: `os lint --strict` exited 0 on a readonly write the byte-identical
  // `ctx.api.object(…)` statement failed. The firing control stays beside every
  // probe, so a green probe can never be a broken fixture.
  const WRITE = "object('crm_account').update({ id: accountId, last_activity_date: now });";
  const control = validateReadonlyHookWrites(crmStack(`await ctx.api.${WRITE}`));

  it('the firing control: the ctx.api spelling fails the build', () => {
    expect(control).toHaveLength(1);
    expect(control[0].rule).toBe(HOOK_API_UPDATE_READONLY_FIELD);
    expect(control[0].severity).toBe('error');
  });

  it.each([
    ['const api = ctx.api', `const api = ctx.api;\nawait api.${WRITE}`],
    [
      'const api = ctx.api as HookApi | undefined (the mandated spelling)',
      `const api = ctx.api as HookApi | undefined;\nif (!api) return;\nawait api.${WRITE}`,
    ],
    ['const api = ctx.api!', `const api = ctx.api!;\nawait api.${WRITE}`],
    ['an optional call api?.object(…)', `const api = ctx.api;\nawait api?.${WRITE}`],
    ['a non-null receiver api!.object(…)', `const api = ctx.api as HookApi | undefined;\nawait api!.${WRITE}`],
    ['const { api } = ctx', `const { api } = ctx;\nawait api.${WRITE}`],
    ['const { api: db } = ctx', `const { api: db } = ctx;\nawait db.${WRITE}`],
    ['var api = ctx.api, used in a nested block', `var api = ctx.api;\nif (ok) { await api.${WRITE} }`],
  ])('fires exactly as the control does through %s', (_label, source) => {
    expect(validateReadonlyHookWrites(crmStack(source))).toEqual(control);
  });

  it.each([
    ['a reassigned alias', `let api = ctx.api;\napi = ctx.other;\nawait api.${WRITE}`],
    ['an alias shadowed by a nested parameter', `const api = ctx.api;\nconst f = (api) => api.${WRITE}`],
    ['an alias declared twice', `const api = ctx.api;\nif (ok) { const api = elsewhere; await api.${WRITE} }`],
    ['a reference outside the declaring block', `if (ok) { const api = ctx.api; }\nawait api.${WRITE}`],
    ['a non-alias initializer (ctx.api ?? fallback)', `const api = ctx.api ?? fallback;\nawait api.${WRITE}`],
    ['an alias of an alias', `const a = ctx.api;\nconst api = a;\nawait api.${WRITE}`],
    ['a destructure with a default', `const { api = fallback } = ctx;\nawait api.${WRITE}`],
  ])('leaves %s opaque — not provably ctx.api, so not judged', (_label, source) => {
    expect(validateReadonlyHookWrites(crmStack(source))).toEqual([]);
  });

  // The elevated channel stays invisible through an alias too: a body binding
  // `ctx.api.sudo()` is not binding `ctx.api`, so the one shape the platform
  // recommends for an elevated write is never gated by accident.
  it('never flags an alias bound to ctx.api.sudo()', () => {
    expect(validateReadonlyHookWrites(crmStack(`const api = ctx.api.sudo();\nawait api.${WRITE}`))).toEqual([]);
  });
});

describe('validateReadonlyHookWrites - RED: insert() of a static-readonly field is the same certain no-op (#15394)', () => {
  // This block used to be titled "INSERT is engine-exempt" and rested on
  // exactly that sentence ("a create may legitimately seed read-only columns",
  // #3043/#3413); after #14147 it was a GREEN control that named itself a scan
  // gap. The maintainer ruling of 2026-09-03 (option C) put the static-
  // `readonly` strip inside `engine.insert` for a non-system caller,
  // `isSystem`-gated, exactly as `engine.update` runs it — and a hook body's
  // `ctx.api` under a non-system trigger IS such a caller. So the `insert()`
  // case FLIPS to red here, at the severity the static shape carries on
  // `update()`. Two things stay green, each for its own measured reason:
  //   - the CONDITIONAL lock has no prior record to evaluate on a create and
  //     the engine runs no `readonlyWhen` strip on INSERT ("INSERT stays
  //     exempt"), so `hook-api-update-readonly-when-field` stays silent;
  //   - `create()` is not a subject: the QuickJS `ctx.api.object()` installs no
  //     `create` leaf, so a body's `.create()` is a TypeError on its first run
  //     — loud, not silent — and a "silently dropped" finding would be false.
  it('flags insert() writing a static-readonly field — flipped from the #15394 GREEN control', () => {
    const findings = validateReadonlyHookWrites(
      crmStack("await ctx.api.object('crm_account').insert({ last_activity_date: now });"),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(HOOK_API_UPDATE_READONLY_FIELD);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].where).toBe('hook "touch_account" > body');
    expect(findings[0].path).toBe('hooks[0].body.source');
    expect(findings[0].message).toContain("'last_activity_date'");
    expect(findings[0].message).toContain("ctx.api.object('crm_account').insert(...)");
    // The message says what actually happens to a create — the row is made
    // without the column — and names the verb; it is not the update sentence.
    // [#22161] That the strip runs on INSERT as on UPDATE is
    // `os explain hook-api-update-readonly-field`.
    expect(explainRule(HOOK_API_UPDATE_READONLY_FIELD)?.paragraphs.join('\n')).toContain('on UPDATE and on INSERT alike');
    expect(findings[0].message).toContain('created WITHOUT this column');
    // The remedy names the declared elevation knob and the own-object
    // beforeInsert stamp, and keeps refusing sudo() for the #14010 reason.
    expect(findings[0].hint).toContain("runAs: 'system'");
    expect(findings[0].hint).toContain('beforeInsert');
    expect(findings[0].hint).toContain('ctx.input.last_activity_date');
    // [#22161] The one-line `fix:` keeps the direction; the explanation says why.
    expect(findings[0].hint).toMatch(/sudo\(\) is no option from a body/);
    expect(explainRule(HOOK_API_UPDATE_READONLY_FIELD)?.paragraphs.join('\n')).toContain('not marshalled into the sandbox');
    expect(findings[0].hint).not.toMatch(/make the elevation explicit|write it through ctx\.api\.sudo/);
  });

  it('flags each distinct readonly field once across insert() and update() of the same object', () => {
    const findings = validateReadonlyHookWrites(
      crmStack(
        "await ctx.api.object('crm_account').insert({ last_activity_date: now }); " +
          "await ctx.api.object('crm_account').update({ id: accountId, last_activity_date: now });",
      ),
    );
    expect(findings).toHaveLength(1);
  });

  it('reports a field carrying BOTH flags as the certain (static readonly) finding on insert()', () => {
    const findings = validateReadonlyHookWrites({
      objects: [
        { name: 'crm_account', fields: { locked: { type: 'boolean', readonly: true, readonlyWhen: 'status == "closed"' } } },
      ],
      hooks: [
        {
          name: 'touch',
          object: 'crm_case',
          events: ['afterInsert'],
          body: { language: 'js', source: "await ctx.api.object('crm_account').insert({ locked: true });" },
        },
      ],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(HOOK_API_UPDATE_READONLY_FIELD);
    expect(findings[0].severity).toBe('error');
  });

  // `id` is excluded as the row ADDRESS only on the payload-addressed UPDATE
  // (#8141). On an insert the payload has no address, so a caller-supplied `id`
  // is a field write like any other — judged on the object's own declaration,
  // which the reference stack does not make, so it goes to the unknown-field
  // rule; this pins that the address exclusion did not widen to insert.
  it('does not treat `id` in an insert payload as an address — it is judged like any field', () => {
    const stack = {
      objects: [{ name: 'crm_account', fields: { id: { type: 'text', readonly: true }, name: { type: 'text' } } }],
      hooks: [
        {
          name: 'touch',
          object: 'crm_case',
          events: ['afterInsert'],
          body: { language: 'js', source: "await ctx.api.object('crm_account').insert({ id: 'x', name: 'n' });" },
        },
      ],
    };
    const findings = validateReadonlyHookWrites(stack);
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain("'id'");
    // The control: the same key on an update() IS the address, and stays silent.
    const update = { ...stack, hooks: [{ ...stack.hooks[0], body: { language: 'js', source: "await ctx.api.object('crm_account').update({ id: 'x', name: 'n' });" } }] };
    expect(validateReadonlyHookWrites(update)).toEqual([]);
  });

  it("skips a hook that declares runAs: 'system' on insert() — seeding a readonly column at create is a SYSTEM act", () => {
    const stack = crmStack("await ctx.api.object('crm_account').insert({ last_activity_date: now });");
    const elevated = { ...stack, hooks: (stack.hooks as any[]).map((h) => ({ ...h, runAs: 'system' })) };
    expect(validateReadonlyHookWrites(elevated)).toEqual([]);
    // ...and the control, so the skip is attributable to the declaration alone.
    expect(validateReadonlyHookWrites(stack)).toHaveLength(1);
  });
});

describe('validateReadonlyHookWrites - GREEN: what a create is NOT judged on', () => {
  // ⛔ No conditional finding on an insert: `stripReadonlyWhenFields` needs the
  // record being written over, and engine.ts says "INSERT stays exempt" at that
  // strip. A warning here would state something false about a write that
  // lands. The control is the same payload through update(), which does warn.
  it('never warns on insert() of a readonlyWhen field — INSERT stays exempt from the conditional strip', () => {
    expect(
      validateReadonlyHookWrites(crmStack("await ctx.api.object('crm_account').insert({ credit_hold: true });")),
    ).toEqual([]);
    const control = validateReadonlyHookWrites(
      crmStack("await ctx.api.object('crm_account').update({ credit_hold: true });"),
    );
    expect(control).toHaveLength(1);
    expect(control[0].rule).toBe(HOOK_API_UPDATE_READONLY_WHEN_FIELD);
  });

  // `create()` exists on the HOST ObjectRepository as an alias of insert(), but
  // this rule reads L2 bodies, which run in QuickJS, and the VM-side
  // `ctx.api.object()` installs exactly insert / update / delete / updateMany /
  // deleteMany / upsert (`installCtx`, runtime/src/sandbox/quickjs-runner.ts;
  // the runner's test pins its ctx.api surface exhaustively). A body calling
  // `.create()` therefore throws `TypeError: not a function` on its first run —
  // a loud failure, not the silent no-op this rule reports — so a finding would
  // be false in exactly the way the sudo() hint used to be (#14010). Since
  // #16249 the shape does not arrive at all: the ledger no longer advertises it
  // and the build refuses `.create(` at lowering.
  // The engine's create-side strip does not judge a PLATFORM-INTERNAL object at
  // all (`staticReadonlyInsertSubject`: a `sys_` name, or one of the three
  // `managedBy` buckets whose own 403 write guard governs it); the UPDATE path
  // applies no such exclusion. Pinned in both directions per object shape.
  it.each([
    ['a sys_ object', { name: 'sys_activity', fields: { verdict: { type: 'text', readonly: true } } }],
    ['an append-only object', { name: 'activity', managedBy: 'append-only', fields: { verdict: { type: 'text', readonly: true } } }],
    ['an engine-owned object', { name: 'run_row', managedBy: 'engine-owned', fields: { verdict: { type: 'text', readonly: true } } }],
    ['a better-auth object', { name: 'identity_row', managedBy: 'better-auth', fields: { verdict: { type: 'text', readonly: true } } }],
  ])('never flags insert() into %s — outside the create-side strip; the same update() is still flagged', (_label, platformObject) => {
    const hook = (source: string) => ({
      objects: [platformObject],
      hooks: [{ name: 'log', object: 'crm_case', events: ['afterInsert'], body: { language: 'js', source } }],
    });
    expect(validateReadonlyHookWrites(hook(`await ctx.api.object('${platformObject.name}').insert({ verdict: 'ok' });`))).toEqual([]);
    const control = validateReadonlyHookWrites(hook(`await ctx.api.object('${platformObject.name}').update({ id: x, verdict: 'ok' });`));
    expect(control).toHaveLength(1);
    expect(control[0].rule).toBe(HOOK_API_UPDATE_READONLY_FIELD);
  });

  // [#15719] The other half: a USER-WRITABLE bucket on an app-authored name is
  // judged on create now, so the insert() write is a real finding.
  it.each([['platform'], ['config'], ['system-data']])(
    'DOES flag insert() into a `managedBy: %s` object — the strip reaches it',
    (bucket) => {
      const userWritable = { name: 'deal_row', managedBy: bucket, fields: { verdict: { type: 'text', readonly: true } } };
      const findings = validateReadonlyHookWrites({
        objects: [userWritable],
        hooks: [{
          name: 'log', object: 'crm_case', events: ['afterInsert'],
          body: { language: 'js', source: "await ctx.api.object('deal_row').insert({ verdict: 'ok' });" },
        }],
      });
      expect(findings).toHaveLength(1);
      expect(findings[0].rule).toBe(HOOK_API_UPDATE_READONLY_FIELD);
    },
  );

  it('never flags create() — the shape cannot reach this rule at all since #16249', () => {
    expect(
      validateReadonlyHookWrites(
        crmStack("await ctx.api.object('crm_account').create({ last_activity_date: now });"),
      ),
    ).toEqual([]);
  });

  // ⭐ [#16249] The exclusion's REASON changed and the exclusion did not, so the
  // prose is pinned on the NEW fact ("it can no longer get here") and on the
  // one it replaced NOT coming back. The old reason — "it throws, so reporting
  // a silent drop would be false" — described a shape that reached this rule
  // because the ledger advertised it; that route is closed. The sandbox reading
  // stays in the text as the WHY BEHIND the refusal, so the entry still explains
  // itself to someone who never reads the CLI.
  it('records the create() exclusion on its POST-#16249 reason — never as "INSERT is exempt"', () => {
    expect(READONLY_HOOK_METHOD_EXCLUSIONS.map((e) => e.method)).toEqual(['create']);
    const [create] = READONLY_HOOK_METHOD_EXCLUSIONS;
    // The new primary reason: the build refuses the shape before it can become
    // a body this rule parses.
    expect(create.reason).toMatch(/can no longer reach this rule/);
    expect(create.reason).toMatch(/refuses `\.create\(` at lowering/);
    expect(create.reason).toMatch(/never becomes a body\.source/);
    // The sandbox fact behind the refusal is kept, not replaced.
    expect(create.reason).toMatch(/QuickJS/);
    expect(create.reason).toMatch(/TypeError: not a function/);
    expect(create.reason).not.toMatch(/INSERT is exempt|engine exempts INSERT/i);
  });

  // ⭐ [#16249] This case is the ledger-side pin: a re-added `create` entry in
  // `HOOK_BODY_WRITE_PATTERNS`' advertised syntax reddens HERE, on the first
  // assertion, before anything else in the tree notices. Both directions are
  // held — the ledger's verbs, and the fact that `create` is no longer one of
  // them while its exclusion record survives.
  it('partitions the extractor\'s ctx.api write verbs exactly — every ledger verb is a subject (#16249)', () => {
    // The extractor's `API_WRITE_METHODS` is module-local, so its verbs are
    // read off the shared ledger's declared `syntax` line for the shape
    // ("ctx.api.object('<object>').insert({…}) | .update({…}) | …") instead of
    // being restated here — a verb added there fails this case until it is
    // classified.
    const apiPattern = HOOK_BODY_WRITE_PATTERNS.find((p) => p.id === 'api-crud-literal')!;
    const verbs = [...apiPattern.syntax.matchAll(/\.(\w+)\(/g)].map((m) => m[1]).filter((v) => v !== 'object').sort();
    expect(verbs).toEqual(['insert', 'update', 'updateById']);
    // The withdrawal itself, stated as its own assertion so the failure names
    // it: re-advertising `.create({…})` in the ledger reddens this line.
    expect(verbs).not.toContain('create');
    // Every verb the ledger still carries is a subject of this rule.
    expect([...READONLY_HOOK_STRIP_SUBJECT_METHODS].sort()).toEqual(verbs);
    // And the one method exclusion is a verb the ledger no longer carries — the
    // record of the withdrawal, kept on purpose (see the exclusion's comment).
    expect(READONLY_HOOK_METHOD_EXCLUSIONS.map((e) => e.method)).toEqual(['create']);
    expect(READONLY_HOOK_STRIP_SUBJECT_METHODS.filter((m) => READONLY_HOOK_METHOD_EXCLUSIONS.some((e) => e.method === m))).toEqual([]);
  });
});

describe('validateReadonlyHookWrites - GREEN: nothing statically knowable is guessed', () => {
  it('skips a dynamic object name', () => {
    expect(
      validateReadonlyHookWrites(
        crmStack("await ctx.api.object(target).update({ last_activity_date: now });"),
      ),
    ).toEqual([]);
  });

  it('skips an object this stack does not declare', () => {
    expect(
      validateReadonlyHookWrites(
        crmStack("await ctx.api.object('other_pkg_object').update({ last_activity_date: now });"),
      ),
    ).toEqual([]);
  });

  it('skips an object that declares no fields at all (external / introspected)', () => {
    // An empty field map answers has(anything) === false, which would read as
    // "no such field" for every key - the #4383 false-positive generator.
    expect(
      validateReadonlyHookWrites({
        objects: [{ name: 'ext_account', fields: {} }],
        hooks: [
          {
            name: 'touch',
            object: 'crm_case',
            events: ['afterInsert'],
            body: {
              language: 'js',
              source: "await ctx.api.object('ext_account').update({ last_activity_date: now });",
            },
          },
        ],
      }),
    ).toEqual([]);
  });

  it('leaves a field the object does not declare to the unknown-field rule', () => {
    expect(
      validateReadonlyHookWrites(
        crmStack("await ctx.api.object('crm_account').update({ no_such_column: 1 });"),
      ),
    ).toEqual([]);
  });

  it('never flags a writable field', () => {
    expect(
      validateReadonlyHookWrites(crmStack("await ctx.api.object('crm_account').update({ notes: 'x' });")),
    ).toEqual([]);
  });

  it("treats `id` in an update payload as the row ADDRESS, not a field write (#8141)", () => {
    // The engine strips the address key and then deliberately does NOT log it:
    // the caller did not forge it and lost nothing. Reporting it here would
    // restate exactly the claim #8141 removed.
    expect(
      validateReadonlyHookWrites({
        objects: [{ name: 'crm_account', fields: { id: { type: 'text', readonly: true }, name: { type: 'text' } } }],
        hooks: [
          {
            name: 'touch',
            object: 'crm_case',
            events: ['afterInsert'],
            body: { language: 'js', source: "await ctx.api.object('crm_account').update({ id: accountId });" },
          },
        ],
      }),
    ).toEqual([]);
  });

  it('stays silent on an unparseable body, leaving it to hook-body-source-unparseable', () => {
    // A gating rule must not break a build off a partially recovered tree.
    expect(
      validateReadonlyHookWrites(
        crmStack("await ctx.api.object('crm_account').update({ last_activity_date: now }); if ("),
      ),
    ).toEqual([]);
  });

  it('ignores an L1 handler hook and a non-js body', () => {
    expect(
      validateReadonlyHookWrites({
        objects: [{ name: 'crm_account', fields: { last_activity_date: { type: 'datetime', readonly: true } } }],
        hooks: [
          { name: 'l1', object: 'crm_case', events: ['afterInsert'] },
          {
            name: 'other_lang',
            object: 'crm_case',
            events: ['afterInsert'],
            body: { language: 'cel', source: "ctx.api.object('crm_account').update({ last_activity_date: 1 })" },
          },
        ],
      }),
    ).toEqual([]);
  });

  it('returns nothing for a stack with no hooks', () => {
    expect(validateReadonlyHookWrites({ objects: [] })).toEqual([]);
    expect(validateReadonlyHookWrites({})).toEqual([]);
  });
});

describe('validateReadonlyHookWrites - readonlyWhen is a SECOND shape, not the same verdict', () => {
  // [#14010] A hook that DECLARES elevation is not the shape this rule judges:
  // `runAs: 'system'` gives its `ctx.api` a system context, and the static
  // strip skips a system context, so the write lands. Gating a build over
  // working code is the mirror of the defect the hint fix above closed.
  it("skips a hook that declares runAs: 'system' — its write is not stripped", () => {
    const stack = crmStack("await ctx.api.object('crm_account').update({ last_activity_date: now });");
    const elevated = {
      ...stack,
      hooks: (stack.hooks as any[]).map((h) => ({ ...h, runAs: 'system' })),
    };
    expect(validateReadonlyHookWrites(elevated)).toHaveLength(0);
    // …and the control, so the skip is attributable to the declaration alone:
    // the SAME body without it is still the gating error.
    expect(validateReadonlyHookWrites(stack)).toHaveLength(1);
  });

  it.each(['user', 'inherit'])(
    "still flags a hook that declares runAs: '%s' — neither reaches the strip elevated",
    (runAs) => {
      const stack = crmStack("await ctx.api.object('crm_account').update({ last_activity_date: now });");
      const declared = {
        ...stack,
        hooks: (stack.hooks as any[]).map((h) => ({ ...h, runAs })),
      };
      expect(validateReadonlyHookWrites(declared)).toHaveLength(1);
    },
  );

  // readonlyWhen strips per record STATE, so the write is conditional, not
  // certain - warning, exactly as the flow sibling grades it.
  it('grades a readonlyWhen field as an advisory warning, not an error', () => {
    const findings = validateReadonlyHookWrites(
      crmStack("await ctx.api.object('crm_account').update({ credit_hold: true });"),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(HOOK_API_UPDATE_READONLY_WHEN_FIELD);
    expect(findings[0].severity).toBe('warning');
  });

  // The hint is the WHOLE product of an advisory rule - the finding blocks
  // nothing, so the sentence is all the author acts on. Both remedies it names
  // are pinned against the engine, and the one it refuses to name is the one
  // that would cost the author a privilege widening for no behaviour change.
  it('offers the beforeUpdate-derived stamp as the remedy, and does NOT offer elevation', () => {
    const [finding] = validateReadonlyHookWrites(
      crmStack("await ctx.api.object('crm_account').update({ credit_hold: true });"),
    );

    // Remedy (1): the record states on which the write is safe.
    expect(finding.hint).toContain('readonlyWhen predicate is FALSE');

    // Remedy (2). #9107 made the conditional strip judge the CALLER's entry
    // snapshot, so a hook-DERIVED value survives on a locked record - pinned in
    // `engine-readonly-when-derived-writes.test.ts` as "THE REPORT: a
    // hook-derived value on a TRUE readonlyWhen field now LANDS". The hint used
    // to assert the opposite and thereby rule out the one remedy that works.
    expect(finding.hint).toContain('beforeUpdate hook');
    // [#22161] Why it lands is the explanation's, one line away.
    const why = explainRule(HOOK_API_UPDATE_READONLY_WHEN_FIELD)!.paragraphs.join('\n');
    expect(why).toContain('does land, even on a locked record');
    expect(finding.hint).not.toMatch(/strips even a beforeUpdate-derived value/);
    // [#14010] The conditional lock is the one place elevation genuinely does
    // NOT help, so the hint must keep saying so now that the platform HAS a
    // declared elevation knob — an author who just learned `runAs: 'system'`
    // from the static-readonly hint would otherwise reach for it here.
    expect(finding.hint).toContain("runAs: 'system'");
    expect(finding.hint).not.toMatch(/own-hook stamp is NOT a workaround/);

    // NOT elevation, for two independent reasons, both stated. `sudo()` is
    // unreachable from a body ([#14010] - QuickJS `ctx.api` carries no `sudo`),
    // AND a system context does not waive the conditional lock anyway ("LOCK 2 -
    // isSystem does NOT exempt a caller-supplied value"). The second reason is
    // what makes this hint's refusal survive if the first is ever fixed.
    // [#22161] The `fix:` line refuses both in one clause; the two reasons are
    // the explanation's.
    expect(finding.hint).toContain("runAs: 'system' and sudo() do not waive this lock");
    expect(why).toContain('elevation is no workaround');
    expect(why).toContain('not marshalled into the sandbox');
    expect(why).toContain('does not waive the conditional lock');
    expect(finding.hint).not.toMatch(/write it through ctx\.api\.sudo/);
  });

  it('reports a field carrying BOTH flags as the certain (static readonly) finding', () => {
    const findings = validateReadonlyHookWrites({
      objects: [
        {
          name: 'crm_account',
          fields: { locked: { type: 'boolean', readonly: true, readonlyWhen: 'status == "closed"' } },
        },
      ],
      hooks: [
        {
          name: 'touch',
          object: 'crm_case',
          events: ['afterInsert'],
          body: { language: 'js', source: "await ctx.api.object('crm_account').update({ locked: true });" },
        },
      ],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(HOOK_API_UPDATE_READONLY_FIELD);
    expect(findings[0].severity).toBe('error');
  });
});

describe('READONLY_HOOK_WRITE_PATTERN_IDS - ledger partition', () => {
  // The declared answer to "which shared hook write shapes does this rule
  // judge?". Their union must BE the shared ledger, so a fifth pattern landing
  // on the hook side fails here until someone classifies it - rather than
  // being silently assumed into (or out of) a gating rule.
  it('partitions the shared hook ledger exactly - no phantom, no unclassified id', () => {
    const shared = HOOK_BODY_WRITE_PATTERNS.map((p) => p.id).sort();
    const classified = [
      ...READONLY_HOOK_WRITE_PATTERN_IDS,
      ...READONLY_HOOK_WRITE_EXCLUSIONS.map((e) => e.id),
    ].sort();
    expect(classified).toEqual(shared);
  });

  it('assigns each ledger shape to exactly one side', () => {
    const excluded = READONLY_HOOK_WRITE_EXCLUSIONS.map((e) => e.id);
    expect(READONLY_HOOK_WRITE_PATTERN_IDS.filter((id) => excluded.includes(id))).toEqual([]);
  });

  it('gives every exclusion a non-empty reason', () => {
    for (const exclusion of READONLY_HOOK_WRITE_EXCLUSIONS) {
      expect(exclusion.reason.length, `exclusion '${exclusion.id}' carries no reason`).toBeGreaterThan(0);
    }
  });

  it('consumes only the ctx.api shape - every excluded shape stays green on a readonly field', () => {
    // Drives the exclusion ledger rather than restating it: each excluded
    // pattern's own canonical example is run against a stack where every field
    // it writes is declared readonly. A rule that started consuming one of them
    // would light up here.
    for (const pattern of HOOK_BODY_WRITE_PATTERNS) {
      if (READONLY_HOOK_WRITE_PATTERN_IDS.includes(pattern.id)) continue;
      const fields = Object.fromEntries(
        pattern.example.writes.map((w) => [w.field, { type: 'text', readonly: true }]),
      );
      const objectNames = [
        ...new Set(pattern.example.writes.map((w) => w.object).filter((o): o is string => typeof o === 'string')),
      ];
      const findings = validateReadonlyHookWrites({
        objects: [
          { name: 'crm_case', fields },
          ...objectNames.map((name) => ({ name, fields })),
        ],
        hooks: [
          {
            name: 'probe',
            object: 'crm_case',
            events: ['beforeUpdate'],
            body: { language: 'js', source: pattern.example.source },
          },
        ],
      });
      expect(findings, `excluded pattern '${pattern.id}' produced a finding`).toEqual([]);
    }
  });
});

// [#16546] `hooks[i].body.source` names a key the author never wrote when the
// body was minted by `lowerCallables` from an inline `handler` function — this
// rule redirects `path` (plus a message suffix) to `hooks[i].handler`, the key
// that replaced it, when `ctx.loweredHookRefs` names this hook's ref.
describe('validateReadonlyHookWrites - #16546: path redirect for a lowered hook', () => {
  const loweredStack = () =>
    crmStack("await ctx.api.object('crm_account').update({ id: accountId, last_activity_date: now });");

  it('reports `hooks[i].handler` plus the suffix when this hook’s ref is in ctx.loweredHookRefs', () => {
    const stack = loweredStack();
    // The lowered shape: `handler` is the ref string `lowerCallables` minted,
    // beside the `body` it extracted from the function it replaced.
    (stack.hooks[0] as Record<string, unknown>).handler = 'touch_account';
    const findings = validateReadonlyHookWrites(stack, { loweredHookRefs: new Set(['touch_account']) });
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe('hooks[0].handler');
    expect(findings[0].message).toContain('(judged on the metadata body lowered from the inline handler)');
    // [3] Only the location and the wording move — the verdict does not.
    expect(findings[0].rule).toBe(HOOK_API_UPDATE_READONLY_FIELD);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].where).toBe('hook "touch_account" > body');
  });

  it('CONTROL — the identical hook keeps `hooks[i].body.source` when ctx is absent (author-written body)', () => {
    // [4] Non-regression control: same stack, no `ctx` at all — the standing
    // shape every OTHER test in this file exercises. Path must not move.
    const findings = validateReadonlyHookWrites(loweredStack());
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe('hooks[0].body.source');
    expect(findings[0].message).not.toContain('lowered from the inline handler');
  });

  it('CONTROL — a `handler` ref NOT named in ctx.loweredHookRefs keeps `hooks[i].body.source`', () => {
    // A hook can carry a string `handler` (a bundle reference, #16095) without
    // its `body` having been minted from a function THIS run lowered — e.g. a
    // second `runAuthoringRules` call over an already-lowered stack. Only
    // membership in the set redirects the path, never `handler`'s mere presence.
    const stack = loweredStack();
    (stack.hooks[0] as Record<string, unknown>).handler = 'touch_account';
    const findings = validateReadonlyHookWrites(stack, { loweredHookRefs: new Set(['some_other_hook']) });
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe('hooks[0].body.source');
  });
});

describe('[#22161] one-line verdicts — the rule ids this file shortened', () => {
  it('every verdict the cases above fired for those ids is one line of at most 200 characters', () => {
    // The coverage control first: each shortened id fired at least once, so
    // the shape assertion below cannot pass over an empty record.
    expect([...new Set(firedShortened.map((f) => f.rule))].sort()).toEqual([...SHORTENED_RULE_IDS].sort());
    // ...and the lowered-handler variant is among them: its location suffix
    // rides the same message, so it is held to the same bound.
    expect(firedShortened.some((f) => f.message.includes('lowered from the inline handler'))).toBe(true);
    for (const f of firedShortened) {
      expect(f.message, f.rule).not.toContain('\n');
      expect(f.message.length, `${f.rule}: ${f.message}`).toBeLessThanOrEqual(200);
    }
  });

  // What each verdict stopped saying, which `os explain RULE_ID` now prints.
  const MOVED: Record<string, readonly string[]> = {
    [HOOK_API_UPDATE_READONLY_FIELD]: ['TRIGGERING operation', 'still reports success', 'defaultValue', "runAs: 'system'", 'not marshalled into the sandbox'],
    [HOOK_API_UPDATE_READONLY_WHEN_FIELD]: ['TRIGGERING operation', 'NOT waived by a system context', 'beforeUpdate', 'not marshalled into the sandbox'],
  };

  it('covers exactly the shortened ids', () => {
    expect(Object.keys(MOVED).sort()).toEqual([...SHORTENED_RULE_IDS].sort());
  });

  it.each([...SHORTENED_RULE_IDS])('`os explain %s` carries what its verdict no longer says', (rule) => {
    const explanation = explainRule(rule);
    expect(explanation, `no \`os explain ${rule}\` entry`).toBeDefined();
    const text = explanation!.paragraphs.join('\n');
    for (const fact of MOVED[rule]) expect(text, `${rule} explanation names ${fact}`).toContain(fact);
  });
});

// [#22161] Slice 11: the `fix:` line. `hook-api-update-readonly-field` names
// its two routes and the sudo() refusal in one line per verb; the reasoning and
// the drop-the-field alternatives are its explanation's.
// (`hook-api-update-readonly-when-field` is slice 12's, in the block below.)
describe('[#22161] one-line fixes — hook-api-update-readonly-field', () => {
  it('every `fix:` line of the id the cases above fired is one line of at most 200 characters', () => {
    const converted = firedShortened.filter((f) => f.rule === HOOK_API_UPDATE_READONLY_FIELD);
    // Coverage control: the update and the create arm both fired.
    expect(converted.some((f) => f.hint.startsWith('Stamp it on the record'))).toBe(true);
    expect(converted.some((f) => f.hint.startsWith("Declare runAs: 'system'"))).toBe(true);
    for (const f of converted) {
      expect(f.hint, f.rule).not.toContain('\n');
      expect(f.hint.length, `${f.rule}: ${f.hint}`).toBeLessThanOrEqual(200);
    }
  });

  it('`os explain` carries the alternatives the `fix:` line no longer lists', () => {
    const text = explainRule(HOOK_API_UPDATE_READONLY_FIELD)!.paragraphs.join('\n');
    expect(text).toContain('Seeding a readonly column at create time is a SYSTEM act');
    expect(text).toContain('drop `readonly: true` from the field');
  });
});

// [#22161] Slice 12: the `fix:` line of `hook-api-update-readonly-when-field`:
// the two routes and the refusal of elevation, in one line. The reasons and the
// drop-the-field alternative are its explanation's.
describe('[#22161] one-line fixes — hook-api-update-readonly-when-field', () => {
  it('every `fix:` line of the id the cases above fired is one line of at most 200 characters', () => {
    const converted = firedShortened.filter((f) => f.rule === HOOK_API_UPDATE_READONLY_WHEN_FIELD);
    // Coverage control: the id fired.
    expect(converted.some((f) => f.hint.startsWith('Derive '))).toBe(true);
    for (const f of converted) {
      expect(f.hint, f.rule).not.toContain('\n');
      expect(f.hint.length, `${f.rule}: ${f.hint}`).toBeLessThanOrEqual(200);
    }
  });

  it('`os explain` carries the alternative the `fix:` line no longer lists', () => {
    const text = explainRule(HOOK_API_UPDATE_READONLY_WHEN_FIELD)!.paragraphs.join('\n');
    expect(text).toContain('otherwise drop the field from the payload');
    expect(text).toContain('The warning never blocks a build');
    expect(text).toContain('a TypeError at run time');
  });
});

// [#47162] The engine takes a roll-up from a hook's update whatever the hook runs as.
describe('[#47162] a hook body that updates a roll-up summary field', () => {
  const objects = [{
    name: 'shelf',
    fields: {
      note: { type: 'text' },
      code: { type: 'text', readonly: true },
      total: { type: 'summary', summaryOperations: { object: 'line', field: 'amount', function: 'sum' } },
      lines: { type: 'summary', readonly: true, summaryOperations: { object: 'line', function: 'count' } },
    },
  }];
  const judge = (source: string, runAs?: string) => validateReadonlyHookWritesUnrecorded({
    objects,
    hooks: [{ name: 'own_total', object: 'line', events: ['afterUpdate'], ...(runAs ? { runAs } : {}), body: { language: 'js', source, capabilities: ['api.write'] } }],
  });

  it.each([undefined, 'user', 'inherit', 'system'])('runAs %s: one warning at its own id, on `update` and on `updateById`', (runAs) => {
    for (const call of ["update({ id: 's1', note: 'x', total: 5 })", "updateById('s1', { total: 5 })"]) {
      const findings = judge(`await ctx.api.object('shelf').${call};`, runAs);
      expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([[HOOK_API_UPDATE_SUMMARY_FIELD, 'warning', 'hooks[0].body.source']]);
      expect(findings[0].message).toContain("roll-up summary field 'total'");
      expect(findings[0].message.length).toBeLessThanOrEqual(200);
      expect(findings[0].hint).not.toContain('runAs');
      expect(findings[0].hint.length).toBeLessThanOrEqual(200);
    }
  });

  it('a roll-up declared readonly: the static error, whose fix is not elevation, and under runAs system the warning', () => {
    const source = "await ctx.api.object('shelf').update({ id: 's1', lines: 5 });";
    const [error, ...rest] = judge(source);
    expect(rest).toEqual([]);
    expect(error).toMatchObject({ rule: HOOK_API_UPDATE_READONLY_FIELD, severity: 'error' });
    expect(error.hint).not.toContain('runAs');
    expect(judge(source, 'system').map((f) => f.rule)).toEqual([HOOK_API_UPDATE_SUMMARY_FIELD]);
  });

  it('control: an insert of one, and an elevated write of any other readonly field, draw nothing', () => {
    expect(judge("await ctx.api.object('shelf').insert({ total: 5 });", 'system')).toEqual([]);
    expect(judge("await ctx.api.object('shelf').update({ id: 's1', code: 'x' });", 'system')).toEqual([]);
  });

  it('`os explain` names the replacement and that it never blocks a build', () => {
    const text = explainRule(HOOK_API_UPDATE_SUMMARY_FIELD)!.paragraphs.join('\n');
    expect(text).toContain('`expression`');
    expect(text).toContain('never blocks a build');
  });
});
