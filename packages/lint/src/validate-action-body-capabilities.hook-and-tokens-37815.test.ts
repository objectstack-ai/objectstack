// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [#37815] items (a) and (b): the capability judgement over hook bodies, and
// over every token the sandbox gates besides `api.write`.

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { HookBodyCapability } from '@objectstack/spec/data';

import {
  ACTION_BODY_CAPABILITY_UNDECLARED,
  ACTION_BODY_WRITE_CAPABILITY_UNDECLARED,
  HOOK_BODY_CAPABILITY_UNDECLARED,
  SANDBOX_API_READ_METHODS,
  SANDBOX_CAPABILITY_GATES,
  SANDBOX_LOG_LEVELS,
  bodyGatedCalls,
  isLoweredHandlerBody,
  isLoweredTargetBody,
  validateActionBodyCapabilities,
} from './validate-action-body-capabilities.js';
import { runAuthoringRules } from './authoring-rules.js';
import { runRuntimeAuthoringRules, runtimeAuthoringRulesFor } from './runtime-gate.js';
import { explainRule } from './rule-explanations.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const RUNNER = resolve(HERE, '../../runtime/src/sandbox/quickjs-runner.ts');

const TICKET = {
  name: 'cb_ticket',
  label: 'Ticket',
  sharingModel: 'private',
  fields: { name: { type: 'text', label: 'Name' }, done: { type: 'boolean', label: 'Done' } },
};

const hook = (source: string, capabilities?: string[], extra: Record<string, unknown> = {}) => ({
  name: 'cb_stamp',
  object: 'cb_ticket',
  events: ['beforeUpdate'],
  body: { language: 'js', source, ...(capabilities ? { capabilities } : {}) },
  ...extra,
});

const action = (source: string, capabilities?: string[]) => ({
  name: 'cb_close',
  label: 'Close',
  objectName: 'cb_ticket',
  type: 'script',
  locations: ['record_page'],
  body: { language: 'js', source, ...(capabilities ? { capabilities } : {}) },
});

const ofRule = <T extends { rule: string }>(fs: readonly T[], rule: string): T[] => fs.filter((f) => f.rule === rule);

describe('the gate census is the sandbox runner’s, exactly (#37815)', () => {
  const runner = readFileSync(RUNNER, 'utf8');
  const tokens = new Set(SANDBOX_CAPABILITY_GATES.map((g) => g.token));

  it('every token the runner gates, and no other', () => {
    const literal = [...runner.matchAll(/caps\.has\('([^']+)'\)/g)].map((m) => m[1]);
    const viaApiMethod = [...runner.matchAll(/installApiMethod\([^)]*caps, '([^']+)'/g)].map((m) => m[1]);
    const viaDoor = [...runner.matchAll(/installDoor\('[^']+', '[^']+', '([^']+)'\)/g)].map((m) => m[1]);
    expect([...new Set([...literal, ...viaApiMethod, ...viaDoor])].sort()).toEqual([...tokens].sort());
    // Two gates take their token as a parameter: `installApiMethod`'s `required`
    // and `installDoor`'s `token`. A third such gate is a token this census cannot
    // read, so it turns this red until the census learns it.
    const dynamic = [...runner.matchAll(/caps\.has\(([A-Za-z_$][\w$]*)\)/g)].map((m) => m[1]).sort();
    expect(dynamic).toEqual(['required', 'token']);
  });

  it('every token the spec declares is a gate the runner holds', () => {
    expect([...HookBodyCapability.options].sort()).toEqual([...tokens].sort());
  });

  it('the read leaves, the log levels and the two doors', () => {
    const read = /const READ = \[([^\]]*)\] as const;/.exec(runner);
    expect(read, 'the runner no longer declares `const READ = [...]`').not.toBeNull();
    expect([...SANDBOX_API_READ_METHODS].sort()).toEqual([...read![1].matchAll(/'([^']+)'/g)].map((x) => x[1]).sort());

    const levels = /for \(const level of \[([^\]]*)\] as const\)/.exec(runner);
    expect(levels, 'the runner no longer loops `for (const level of [...] as const)`').not.toBeNull();
    expect([...SANDBOX_LOG_LEVELS]).toEqual([...levels![1].matchAll(/'([^']+)'/g)].map((x) => x[1]));

    const doors = [...runner.matchAll(/installDoor\('([^']+)', '([^']+)', '([^']+)'\)/g)].map((m) => `${m[1]}.${m[2]}:${m[3]}`);
    const declared = SANDBOX_CAPABILITY_GATES.filter((g) => g.member === 'email' || g.member === 'activity').map(
      (g) => `${g.member}.${g.leaves.join('|')}:${g.token}`,
    );
    expect(declared.sort()).toEqual(doors.sort());
  });

  it('api.transaction gates ctx.api.transaction, crypto.uuid gates randomUUID, and ctx.title(FIELD) gates api.read', () => {
    expect(runner).toContain('__ctx.api.transaction = async function (fn)');
    expect(runner).toMatch(/const fn = vm\.newFunction\(name, \(\) => \{\s*if \(!caps\.has\('api\.transaction'\)\)/);
    expect(runner).toMatch(/newFunction\('randomUUID', \(\) => \{\s*if \(!caps\.has\('crypto\.uuid'\)\)/);
    expect(runner).toContain("if (fieldName !== undefined && !caps.has('api.read'))");
  });
});

describe('arm (a): a hook body is judged like an action body (#37815)', () => {
  const WRITE = "await ctx.api.object('cb_ticket').update({ id: ctx.input.id, done: true });";

  it('refuses a hook body that writes through ctx.api with no api.write grant', () => {
    const fs = validateActionBodyCapabilities({ hooks: [hook(WRITE, ['api.read'])] });
    expect(fs.map((f) => [f.rule, f.severity, f.where, f.path])).toEqual([
      [HOOK_BODY_CAPABILITY_UNDECLARED, 'error', 'hook "cb_stamp" › body', 'hooks[0].body.capabilities'],
    ]);
    expect(fs[0].message).toContain("'api.write'");
    expect(fs[0].hint).toContain("Add 'api.write' to the hook's body.capabilities");
  });

  it('passes the same hook body once api.write is granted', () => {
    expect(validateActionBodyCapabilities({ hooks: [hook(WRITE, ['api.write'])] })).toEqual([]);
  });

  it('stays quiet on a hook body that calls nothing gated', () => {
    const source = "var t = await ctx.title(); ctx.input.name = String(t || ''); if (ctx.previous) return;";
    expect(validateActionBodyCapabilities({ hooks: [hook(source)] })).toEqual([]);
  });

  it('reads a name-keyed hooks map, and leaves a non-js hook alone', () => {
    const fs = validateActionBodyCapabilities({
      hooks: {
        cb_stamp: { object: 'cb_ticket', events: ['beforeUpdate'], body: { language: 'js', source: WRITE } },
        cb_expr: { object: 'cb_ticket', events: ['beforeUpdate'], body: { language: 'expression', source: WRITE } },
      },
    });
    expect(fs.map((f) => f.path)).toEqual(['hooks[0].body.capabilities']);
  });

  it('the save door refuses a hook write whose body writes ungranted, and admits it granted', () => {
    expect(runtimeAuthoringRulesFor('hook').map((r) => r.name)).toContain('validateActionBodyCapabilities');
    const refused = runRuntimeAuthoringRules({ type: 'hook', item: hook(WRITE, []), context: { objects: [TICKET] } });
    expect(ofRule(refused.errors, HOOK_BODY_CAPABILITY_UNDECLARED).map((e) => [e.severity, e.path])).toEqual([
      ['error', 'hooks[0].body.capabilities'],
    ]);
    const granted = runRuntimeAuthoringRules({ type: 'hook', item: hook(WRITE, ['api.write']), context: { objects: [TICKET] } });
    expect(ofRule(granted.errors, HOOK_BODY_CAPABILITY_UNDECLARED)).toEqual([]);
    expect(granted.rulesRun).toContain('validateActionBodyCapabilities');
  });

  it('os validate, os build and os lint refuse it the same way', () => {
    const stack = { objects: [TICKET], hooks: [hook(WRITE, [])] };
    for (const command of ['validate', 'build', 'lint'] as const) {
      const fs = ofRule(runAuthoringRules(command, { normalized: stack, parsed: stack }), HOOK_BODY_CAPABILITY_UNDECLARED);
      expect(fs.map((f) => [f.severity, f.path]), command).toEqual([['error', 'hooks[0].body.capabilities']]);
    }
  });

  describe('authored hook bodies only: a body lowered from a handler is not judged (#37815 route C)', () => {
    // A read through a bound handle: a shape the build's inference does not read (#38653).
    const READ = "const repo = ctx.api.object('cb_ticket');\nreturn repo.findOne({});";
    const lowered = { ...hook(READ, []), handler: 'cb_stamp_fn' };

    it('an authored body with the call is refused', () => {
      const fs = validateActionBodyCapabilities({ hooks: [hook(READ, [])] }, { loweredHookRefs: new Set(['cb_stamp_fn']) });
      expect(fs.map((f) => [f.rule, f.path])).toEqual([[HOOK_BODY_CAPABILITY_UNDECLARED, 'hooks[0].body.capabilities']]);
      expect(fs[0].message).toContain("'api.read'");
    });

    it('the same body lowered by os build / os validate / os verify is not judged', () => {
      expect(isLoweredHandlerBody(lowered, { loweredHookRefs: new Set(['cb_stamp_fn']) })).toBe(true);
      expect(validateActionBodyCapabilities({ hooks: [lowered] }, { loweredHookRefs: new Set(['cb_stamp_fn']) })).toEqual([]);
      const stack = { objects: [TICKET], hooks: [lowered] };
      for (const command of ['validate', 'build', 'lint'] as const) {
        const run = { normalized: stack, parsed: stack, loweredHookRefs: new Set(['cb_stamp_fn']) };
        expect(ofRule(runAuthoringRules(command, run), HOOK_BODY_CAPABILITY_UNDECLARED), command).toEqual([]);
      }
    });

    it('a string handler the build did not lower leaves the authored body judged', () => {
      const fs = validateActionBodyCapabilities({ hooks: [lowered] }, { loweredHookRefs: new Set(['other_fn']) });
      expect(fs.map((f) => f.path)).toEqual(['hooks[0].body.capabilities']);
    });

    it('the save door, which hands no lowered refs, does not judge a build artifact’s lowered body', () => {
      const artifact = runRuntimeAuthoringRules({ type: 'hook', item: lowered, context: { objects: [TICKET] } });
      expect(ofRule(artifact.errors, HOOK_BODY_CAPABILITY_UNDECLARED)).toEqual([]);
      const authored = runRuntimeAuthoringRules({ type: 'hook', item: hook(READ, []), context: { objects: [TICKET] } });
      expect(ofRule(authored.errors, HOOK_BODY_CAPABILITY_UNDECLARED).map((e) => e.path)).toEqual([
        'hooks[0].body.capabilities',
      ]);
    });
  });

  it('a hook body’s ctx.email.send is refused with the remedy that works: no grant can fix it', () => {
    const fs = validateActionBodyCapabilities({ hooks: [hook("await ctx.email.send({ to: ['a@b.c'] });", [])] });
    expect(fs.map((f) => f.rule)).toEqual([HOOK_BODY_CAPABILITY_UNDECLARED]);
    expect(fs[0].message).toContain("never granted 'email.send'");
    expect(fs[0].hint).toContain('send mail on a record change from an action, a job or a flow');
    expect(fs[0].hint).not.toContain('Add ');
  });

  it('a hook body’s ctx.title(FIELD) needs api.read; ctx.title() needs nothing', () => {
    const related = "var t = await ctx.title('account_id'); ctx.input.name = t;";
    expect(validateActionBodyCapabilities({ hooks: [hook(related, [])] }).map((f) => f.message)).toEqual([
      expect.stringContaining("ctx.title(FIELD) but its capabilities do not grant 'api.read'"),
    ]);
    expect(validateActionBodyCapabilities({ hooks: [hook(related, ['api.read'])] })).toEqual([]);
  });

  it('os explain has a page for the hook id', () => {
    expect(explainRule(HOOK_BODY_CAPABILITY_UNDECLARED)?.paragraphs.join('\n')).toContain('body.capabilities');
  });
});

describe('arm (b): the tokens besides api.write (#37815)', () => {
  it.each([
    ['api.transaction', 'await ctx.api.transaction(async () => { return 1; });'],
    ['email.send', "await ctx.email.send({ to: ['a@b.c'], subject: 's', text: 't' });"],
    ['activity.append', "await ctx.activity.append({ object: 'cb_ticket', recordId: ctx.recordId, text: 'x' });"],
    ['log', "ctx.log.info('closing');"],
    ['crypto.uuid', 'var id = ctx.crypto.randomUUID();'],
    ['api.read', "var n = await ctx.api.object('cb_ticket').count({});"],
  ])('an action body calling the %s gate is refused without it and passes with it', (token, source) => {
    const refused = validateActionBodyCapabilities({ actions: [action(source, [])] });
    expect(refused.map((f) => [f.rule, f.severity, f.path])).toEqual([
      [ACTION_BODY_CAPABILITY_UNDECLARED, 'error', 'actions[0].body.capabilities'],
    ]);
    expect(refused[0].message).toContain(`'${token}'`);
    expect(refused[0].hint).toBe(`Add '${token}' to the action's body.capabilities, or remove the call.`);
    expect(validateActionBodyCapabilities({ actions: [action(source, [token])] })).toEqual([]);
  });

  it('the same call on a hook body is refused under the hook id', () => {
    const fs = validateActionBodyCapabilities({ hooks: [hook('await ctx.api.transaction(async () => {});', ['api.write'])] });
    expect(fs.map((f) => [f.rule, f.path])).toEqual([[HOOK_BODY_CAPABILITY_UNDECLARED, 'hooks[0].body.capabilities']]);
    expect(fs[0].message).toContain("'api.transaction'");
  });

  it('one finding per missing token; a write keeps its own id and words', () => {
    const source = "await ctx.api.transaction(async () => { await ctx.api.object('cb_ticket').insert({ name: 'x' }); }); ctx.log.warn('w');";
    const fs = validateActionBodyCapabilities({ actions: [action(source, ['log'])] });
    expect(fs.map((f) => f.rule)).toEqual([ACTION_BODY_WRITE_CAPABILITY_UNDECLARED, ACTION_BODY_CAPABILITY_UNDECLARED]);
    expect(fs[0].message).toContain("ctx.api.object(…).insert(…) but its capabilities do not grant 'api.write'");
    expect(fs[1].message).toContain("ctx.api.transaction(…) but its capabilities do not grant 'api.transaction'");
  });

  it('stays quiet on calls no token gates', () => {
    const source =
      "var r = ctx.record; var i = ctx.input; var t = ctx.title ? 1 : 0; var h = ctx.api.object('cb_ticket'); return { r, i, t, h };";
    expect(validateActionBodyCapabilities({ actions: [action(source, [])] })).toEqual([]);
  });

  it('the save door refuses an action write over a door call, and admits it granted', () => {
    const source = "await ctx.activity.append({ object: 'cb_ticket', recordId: ctx.recordId, text: 'x' });";
    const refused = runRuntimeAuthoringRules({ type: 'action', item: action(source, []), context: { objects: [TICKET] } });
    expect(ofRule(refused.errors, ACTION_BODY_CAPABILITY_UNDECLARED).map((e) => e.path)).toEqual(['actions[0].body.capabilities']);
    const granted = runRuntimeAuthoringRules({ type: 'action', item: action(source, ['activity.append']), context: { objects: [TICKET] } });
    expect(ofRule(granted.errors, ACTION_BODY_CAPABILITY_UNDECLARED)).toEqual([]);
  });

  describe('authored action bodies only past the writes: a body lowered from a target is judged for api.write alone (#37815 M1)', () => {
    // A transaction the build's inference does not read (#38653): the extractor grants the write only.
    const TX = "await ctx.api.transaction(async () => { await ctx.api.object('cb_ticket').insert({ name: 'x' }); });";
    const authored = action(TX, ['api.write']);
    const lowered = { ...authored, target: 'cb_ticket_cb_close' };

    it('an authored body with the call is refused', () => {
      expect(isLoweredTargetBody(authored)).toBe(false);
      const fs = validateActionBodyCapabilities({ actions: [authored] });
      expect(fs.map((f) => [f.rule, f.path])).toEqual([[ACTION_BODY_CAPABILITY_UNDECLARED, 'actions[0].body.capabilities']]);
      expect(fs[0].message).toContain("'api.transaction'");
    });

    it('the same body lowered from a target is not judged by os validate / build / lint, top level or inline', () => {
      expect(isLoweredTargetBody(lowered)).toBe(true);
      expect(validateActionBodyCapabilities({ actions: [lowered] })).toEqual([]);
      const top = { objects: [TICKET], actions: [lowered] };
      const inline = { objects: [{ ...TICKET, actions: [lowered] }] };
      for (const stack of [top, inline]) {
        for (const command of ['validate', 'build', 'lint'] as const) {
          const fs = runAuthoringRules(command, { normalized: stack, parsed: stack, loweredHookRefs: new Set<string>() });
          expect(ofRule(fs, ACTION_BODY_CAPABILITY_UNDECLARED), command).toEqual([]);
        }
      }
      const fs = validateActionBodyCapabilities({ objects: [{ ...TICKET, actions: [authored] }] });
      expect(fs.map((f) => f.path)).toEqual(['objects[0].actions[0].body.capabilities']);
    });

    it('the action and object doors do not judge it either, and do judge the authored body', () => {
      const door = runRuntimeAuthoringRules({ type: 'action', item: lowered, context: { objects: [TICKET] } });
      expect(ofRule(door.errors, ACTION_BODY_CAPABILITY_UNDECLARED)).toEqual([]);
      const objectDoor = runRuntimeAuthoringRules({ type: 'object', item: { ...TICKET, actions: [lowered] }, context: { objects: [] } });
      expect(ofRule(objectDoor.errors, ACTION_BODY_CAPABILITY_UNDECLARED)).toEqual([]);
      const refused = runRuntimeAuthoringRules({ type: 'action', item: authored, context: { objects: [TICKET] } });
      expect(ofRule(refused.errors, ACTION_BODY_CAPABILITY_UNDECLARED).map((e) => e.path)).toEqual(['actions[0].body.capabilities']);
      const objectRefused = runRuntimeAuthoringRules({ type: 'object', item: { ...TICKET, actions: [authored] }, context: { objects: [] } });
      expect(ofRule(objectRefused.errors, ACTION_BODY_CAPABILITY_UNDECLARED)).toHaveLength(1);
    });

    it('a lowered body still answers for its writes, under the write id and words', () => {
      const fs = validateActionBodyCapabilities({ actions: [{ ...lowered, body: { ...lowered.body, capabilities: [] } }] });
      expect(fs.map((f) => f.rule)).toEqual([ACTION_BODY_WRITE_CAPABILITY_UNDECLARED]);
    });
  });

  it('os explain has a page for the action id', () => {
    expect(explainRule(ACTION_BODY_CAPABILITY_UNDECLARED)?.paragraphs.join('\n')).toContain('api.transaction');
  });

  describe('which calls are read', () => {
    it.each([
      ['a transaction', 'await ctx.api.transaction(async () => {});', 'action', [['api.transaction', ['ctx.api.transaction(…)']]]],
      ['a transaction on an alias', 'const api = ctx.api; await api.transaction(async () => {});', 'action', [['api.transaction', ['ctx.api.transaction(…)']]]],
      ['every log level', "ctx.log.debug('a'); ctx.log.error('b');", 'action', [['log', ['ctx.log.debug(…)', 'ctx.log.error(…)']]]],
      ['a destructured log', "const { log } = ctx; log.warn('a');", 'hook', [['log', ['ctx.log.warn(…)']]]],
      ['an optional call', "ctx.log?.info?.('a');", 'action', [['log', ['ctx.log.info(…)']]]],
      ['a read through a handle', "const repo = ctx.api.object('a');\nawait repo.findOne({});", 'hook', [['api.read', ['ctx.api.object(…).findOne(…)']]]],
      ['ctx.title on an action body', "await ctx.title('account_id');", 'action', []],
      ['ctx.title(FIELD) on a hook body', "await ctx.title('account_id');", 'hook', [['api.read', ['ctx.title(FIELD)']]]],
      ['ctx.title() on a hook body', 'await ctx.title();', 'hook', []],
      ['a door spelled in a string', "return 'ctx.email.send(x)';", 'action', []],
      ['a door in a comment', '// ctx.activity.append({})\nreturn 1;', 'action', []],
      ['another receiver', "other.log.info('a'); other.api.transaction(f);", 'action', []],
      ['a reassigned alias', "let log = ctx.log; log = other; log.info('a');", 'action', []],
      ['a member read, not called', 'var l = ctx.log; var c = ctx.crypto;', 'action', []],
    ])('%s', (_label, source, kind, expected) => {
      expect(bodyGatedCalls(source, kind as 'action' | 'hook').map((g) => [g.token, g.calls])).toEqual(expected);
    });
  });
});
