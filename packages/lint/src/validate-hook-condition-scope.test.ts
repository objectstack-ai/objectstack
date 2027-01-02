// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#33529] A hook `condition` is judged against the names its gate binds:
 * `record` and `previous`, with `previous` null on an insert event. A root the
 * gate does not bind (the acting user under any spelling, `vars`, …) and an
 * unguarded `previous` read on an insert event fault at run time and abort
 * the operation (#4775), so both are refused at authoring.
 */

import { describe, expect, it } from 'vitest';
import { ExpressionEngine } from '@objectstack/formula';
import { HookEvent } from '@objectstack/spec/data';

import { runAuthoringRules } from './authoring-rules.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';
import { validateStackExpressions } from './validate-expressions.js';
import { HOOK_CONDITION_UNBOUND_ROOTS, INSERT_HOOK_EVENTS } from './validate-hook-condition-scope.js';

const task = {
  name: 'crm_task',
  label: 'Task',
  fields: {
    status: { type: 'text', label: 'Status' },
    title: { type: 'text', label: 'Title', required: true },
    amount: { type: 'number', label: 'Amount' },
    tags: { type: 'multiselect', label: 'Tags', options: [{ label: 'A', value: 'a' }] },
  },
};
const caseObject = { name: 'crm_case', label: 'Case', fields: { status: { type: 'text', label: 'Status' } } };

const hookWith = (events: string[], condition: unknown, object: unknown = 'crm_task') => ({
  name: 'gate',
  object,
  events,
  condition,
  body: { language: 'js', source: 'return;' },
});

const allFindings = (hook: Record<string, unknown>) =>
  validateStackExpressions({ objects: [task, caseObject], hooks: [hook] });
const rootFindings = (hook: Record<string, unknown>) =>
  allFindings(hook).filter((i) => i.message.includes('a hook condition binds only'));
const insertFindings = (hook: Record<string, unknown>) =>
  allFindings(hook).filter((i) => i.message.includes('an insert event, where `previous` is null'));

describe('[#33529] the event sets the pass reads', () => {
  it('INSERT_HOOK_EVENTS is every `HookEvent` that inserts or restores a record', () => {
    expect(HookEvent.options.filter((e) => /(Insert|Restore)$/.test(e))).toEqual([...INSERT_HOOK_EVENTS]);
  });

  it('the unbound roots are the baseline roots minus `record` and `previous`, the acting user\'s spellings among them', () => {
    expect(HOOK_CONDITION_UNBOUND_ROOTS.has('record')).toBe(false);
    expect(HOOK_CONDITION_UNBOUND_ROOTS.has('previous')).toBe(false);
    for (const root of ['current_user', 'user', 'ctx', 'os', 'vars', 'input']) {
      expect(HOOK_CONDITION_UNBOUND_ROOTS.has(root)).toBe(true);
    }
  });
});

describe('[#33529] a hook condition reading a root its gate does not bind', () => {
  const refused: Array<[string, string[], unknown, string]> = [
    ['`current_user` on `beforeInsert`', ['beforeInsert'], "current_user.id == 'u1'", 'current_user'],
    ['`user` on `beforeUpdate`', ['beforeUpdate'], "user.id == 'u1'", 'user'],
    ['`ctx.user` on `afterUpdate`', ['afterUpdate'], "ctx.user.id == 'u1'", 'ctx'],
    ['`os.user` on `beforeDelete`', ['beforeDelete'], "os.user.id == 'u1'", 'os'],
    ['`vars` on `afterInsert`', ['afterInsert'], 'vars.x == 1', 'vars'],
    ['`input` on `beforeUpdate`', ['beforeUpdate'], "input.status == 'x'", 'input'],
    ['the user beside a record read', ['afterUpdate'], 'record.status == \'x\' && current_user.id == \'u1\'', 'current_user'],
    ['the user on a read event', ['beforeFind'], "current_user.id == 'u1'", 'current_user'],
    ['the `{ dialect, source }` envelope', ['beforeInsert'], { dialect: 'cel', source: "current_user.id == 'u1'" }, 'current_user'],
  ];
  for (const [title, events, condition, root] of refused) {
    it(`refuses ${title}, naming the hook and the root`, () => {
      const found = rootFindings(hookWith(events, condition));
      expect(found).toHaveLength(1);
      expect(found[0]).toMatchObject({ severity: 'error', where: "hook 'gate' (crm_task) condition", path: 'hooks[0].condition' });
      expect(found[0].message).toContain(`\`${root}\``);
      expect(found[0].message).toContain(`Unknown variable: ${root}`);
    });
  }

  it('a user root is told to decide on `ctx.user` in the hook body; another root to rewrite over the two bindings', () => {
    expect(rootFindings(hookWith(['beforeInsert'], "current_user.id == 'u1'"))[0].message).toContain('`ctx.user`');
    const vars = rootFindings(hookWith(['beforeInsert'], 'vars.x == 1'))[0].message;
    expect(vars).not.toContain('`ctx.user`');
    expect(vars).toContain('Rewrite the condition over `record` and `previous`');
  });

  it('two roots earn one finding naming both', () => {
    const found = rootFindings(hookWith(['beforeUpdate'], "user.id == 'u1' || vars.x == 1"));
    expect(found).toHaveLength(1);
    expect(found[0].message).toContain('the condition reads `user`, `vars`, but');
  });

  for (const [title, object, where] of [
    ['on several declared objects', ['crm_task', 'crm_case'], "hook 'gate' condition"],
    ['on every object (`*`)', '*', "hook 'gate' condition"],
    ['on an object the stack does not declare', 'crm_elsewhere', "hook 'gate' (crm_elsewhere) condition"],
  ] as const) {
    it(`is refused once whatever the target gives the walk: ${title}`, () => {
      const found = rootFindings(hookWith(['beforeUpdate'], "current_user.id == 'u1'", object));
      expect(found).toHaveLength(1);
      expect(found[0].where).toBe(where);
    });
  }

  it('`os validate` refuses it through the authoring registry, as the publish door does', () => {
    const stack = { objects: [task], hooks: [hookWith(['beforeInsert'], "current_user.id == 'u1'")] };
    const found = runAuthoringRules('validate', { normalized: stack }).filter((f) => f.message.includes('a hook condition binds only'));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ severity: 'error', rule: 'expression-invalid' });
  });

  const accepted: Array<[string, unknown]> = [
    ['`record` and `previous` alone', "record.status != previous.status"],
    ['a name a comprehension binds (`user` as the element)', "record.tags.exists(user, user == 'a')"],
    ['a name `cel.bind` binds', "cel.bind(vars, record.status, vars == 'x')"],
    ['a source that does not parse (the syntax check owns it)', 'current_user.id =='],
  ];
  for (const [title, condition] of accepted) {
    it(`CONTROL: ${title} earns no root finding`, () => {
      expect(rootFindings(hookWith(['beforeUpdate'], condition))).toEqual([]);
    });
  }

  it('CONTROL: a bare name outside the baseline is left to the bare-reference check', () => {
    const found = allFindings(hookWith(['beforeUpdate'], 'foo == 1'));
    expect(found).toHaveLength(1);
    expect(found[0].message.startsWith('bare reference `foo`')).toBe(true);
  });
});

/**
 * [#41999] The CEL forms that bind a name `bindingScope` does not know:
 * `optMap` / `optFlatMap` and the two-variable comprehensions. The engine the
 * hook condition gate compiles with has none of them, so each is refused at
 * both doors whatever the binder is named, and there is no binding to respect.
 *
 * ⛔ A red `the engine refuses` pin means the engine now runs that form (a
 * cel-js upgrade, or a registration of ours): teach `bindingScope` /
 * `COMPREHENSION_MACROS` its binder and move the form to the CONTROLs, or a
 * binder named `user` is refused as an unbound root though it is bound.
 */
describe('[#41999] a hook condition using a binding form the CEL engine does not have', () => {
  const forms: Array<[string, (binder: string) => string]> = [
    ['optMap', (b) => `record.?status.optMap(${b}, ${b} == 'x').orValue(false)`],
    ['optFlatMap', (b) => `record.?status.optFlatMap(${b}, optional.of(${b} == 'x')).orValue(false)`],
    ['all', (b) => `record.tags.all(i, ${b}, ${b} != 'z')`],
    ['exists', (b) => `record.tags.exists(i, ${b}, ${b} == 'a')`],
    ['exists', (b) => `{'a': 1}.exists(k, ${b}, ${b} == 1)`],
    ['exists_one', (b) => `record.tags.exists_one(i, ${b}, ${b} == 'a')`],
    ['existsOne', (b) => `record.tags.existsOne(i, ${b}, ${b} == 'a')`],
    ['transformList', (b) => `record.tags.transformList(i, ${b}, ${b}).size() > 0`],
    ['transformList', (b) => `record.tags.transformList(i, ${b}, i > 0, ${b}).size() > 0`],
    ['transformMap', (b) => `{'a': 1}.transformMap(k, ${b}, ${b}).size() > 0`],
    ['transformMapEntry', (b) => `{'a': 1}.transformMapEntry(k, ${b}, {k: ${b}}).size() > 0`],
  ];
  // `user` is a root the gate does not bind; `el` is no root at all.
  const BINDERS = ['user', 'el'] as const;

  const engineVerdict = (source: string) => ExpressionEngine.compile({ dialect: 'cel', source });
  const buildDoor = (source: string) =>
    runAuthoringRules('validate', { normalized: { objects: [task], hooks: [hookWith(['beforeUpdate'], source)] } })
      .filter((f) => f.severity === 'error' && f.rule === 'expression-invalid');
  const publishDoor = (source: string) => {
    const gate = runRuntimeAuthoringRules({ type: 'hook', item: hookWith(['beforeUpdate'], source), context: { objects: [task] } });
    expect(gate.rulesRun.length).toBeGreaterThan(0);
    return gate.errors;
  };

  for (const [macro, form] of forms) {
    for (const binder of BINDERS) {
      const source = form(binder);
      it(`the engine refuses \`${source}\` at compile, and so do both doors`, () => {
        const verdict = engineVerdict(source);
        expect(verdict.ok).toBe(false);
        if (verdict.ok) return;
        expect(verdict.error.kind).toBe('type');
        // The refusal is of this form, not of something else in the source.
        expect(verdict.error.message).toContain(`.${macro}(`);

        for (const found of [buildDoor(source), publishDoor(source)]) {
          expect(found.length).toBeGreaterThan(0);
          expect(found.every((f) => f.rule === 'expression-invalid')).toBe(true);
          expect(found.some((f) => f.message.includes(`.${macro}(`))).toBe(true);
        }
      });
    }
  }

  for (const [title, source] of [
    ['a one-variable `exists`', "record.tags.exists(user, user == 'a')"],
    ['a one-variable `all`', "record.tags.all(user, user != 'z')"],
    ['a one-variable `exists_one`', "record.tags.exists_one(user, user == 'a')"],
    ['`filter`', "record.tags.filter(user, user == 'a').size() > 0"],
    ['`map` with a transform', 'record.tags.map(user, user).size() > 0'],
    ['`map` with a filter and a transform', "record.tags.map(user, user == 'a', user).size() > 0"],
    ['`cel.bind`', "cel.bind(user, record.status, user == 'x')"],
  ] as const) {
    it(`CONTROL: ${title} binding \`user\` compiles, runs and is accepted at both doors`, () => {
      expect(engineVerdict(source).ok).toBe(true);
      expect(ExpressionEngine.evaluate({ dialect: 'cel', source }, { record: { status: 'x', tags: ['a'] } }))
        .toEqual({ ok: true, value: true });
      expect(buildDoor(source)).toEqual([]);
      expect(publishDoor(source)).toEqual([]);
    });
  }

  it('CONTROL: the three-argument `map` binds its first name alone, so `user` as the second is the unbound root', () => {
    const source = "record.tags.map(i, user, user == 'a').size() > 0";
    expect(engineVerdict(source).ok).toBe(true);
    expect(ExpressionEngine.evaluate({ dialect: 'cel', source }, { record: { status: 'x', tags: ['a'] } }).ok).toBe(false);
    for (const found of [buildDoor(source), publishDoor(source)]) {
      expect(found).toHaveLength(1);
      expect(found[0]!.message).toContain('Unknown variable: user');
    }
  });
});

describe('[#33529] a hook condition reading `previous` unguarded on an insert event', () => {
  const refused: Array<[string, string[], string, string]> = [
    ['`==` on `beforeInsert`', ['beforeInsert'], "previous.status == 'x'", '`previous.status`'],
    ['`!=` on `afterInsert`', ['afterInsert'], "previous.status != 'x'", '`previous.status`'],
    ['`in` on `beforeInsert`', ['beforeInsert'], "previous.status in ['a', 'b']", '`previous.status`'],
    ['an index read', ['beforeInsert'], "previous['status'] == 'x'", '`previous.status`'],
    ['a transition test on insert AND update', ['beforeInsert', 'beforeUpdate'], 'previous.status != record.status', '`previous.status`'],
    ['a guard that reads through the null itself', ['beforeInsert', 'beforeUpdate'], "previous.status != null && previous.status == 'x'", '`previous.status`'],
    ['a guard in the other arm of `||`', ['afterInsert', 'afterUpdate'], "previous != null || previous.status == 'x'", '`previous.status`'],
    ['a read in the wrong branch of `?:`', ['beforeInsert', 'beforeUpdate'], "previous == null ? previous.status == 'x' : true", '`previous.status`'],
  ];
  for (const [title, events, condition, read] of refused) {
    it(`refuses ${title}, naming the hook, the insert event and the read`, () => {
      const found = insertFindings(hookWith(events, condition));
      expect(found).toHaveLength(1);
      expect(found[0]).toMatchObject({ severity: 'error', where: "hook 'gate' (crm_task) condition", path: 'hooks[0].condition' });
      expect(found[0].message).toContain(read);
      expect(found[0].message).toContain(`\`${events[0]}\``);
    });
  }

  it('on insert AND update the fix is a guard; on insert alone it is to drop the read', () => {
    const mixed = insertFindings(hookWith(['beforeInsert', 'beforeUpdate'], "previous.status == 'x'"))[0].message;
    expect(mixed).toContain('`previous != null && previous.status …`');
    expect(mixed).toContain('`coalesce(previous.?status.orValue(null), <default>)`');
    // [#47965] No next check refuses it, in an ordering of a field that can be empty either.
    for (const accepted of ["coalesce(previous.?status.orValue(null), 'x') == 'x'", "coalesce(previous.?status.orValue(null), 'x') > 'a'"]) {
      expect(allFindings(hookWith(['beforeInsert', 'beforeUpdate'], accepted)), accepted).toEqual([]);
    }
    const insertOnly = insertFindings(hookWith(['afterInsert'], "previous.status == 'x'"))[0].message;
    expect(insertOnly).toContain('`previous` is always null');
    expect(insertOnly).not.toContain('previous != null &&');
  });

  it('[#45882] on a restore event it is refused too, in the restore\'s own words; the guarded read is not', () => {
    const at = (events: string[], condition: string) =>
      allFindings(hookWith(events, condition)).filter((i) => i.message.includes('where `previous` is null'));
    for (const events of [['beforeRestore'], ['afterRestore'], ['beforeRestore', 'beforeUpdate']]) {
      const found = at(events, "previous.status == 'x'");
      expect(found).toHaveLength(1);
      expect(found[0]).toMatchObject({ severity: 'error', path: 'hooks[0].condition' });
      expect(found[0].message).toContain(`\`${events[0]}\``);
      expect(found[0].message).toContain('aborts the restore');
      expect(found[0].message).not.toContain('insert');
    }
    expect(at(['beforeInsert', 'beforeRestore'], "previous.status == 'x'")[0].message).toContain('an insert or restore event');
    expect(at(['beforeInsert', 'beforeRestore'], "previous == null && record.status == 'x'")).toEqual([]);
  });

  it('reads of several members earn one finding naming each', () => {
    const found = insertFindings(hookWith(['beforeInsert', 'beforeUpdate'], "previous.status == 'x' && previous.title != record.title"));
    expect(found).toHaveLength(1);
    expect(found[0].message).toContain('the condition reads `previous.status`, `previous.title`, but');
  });

  it('on `object: \'*\'` it is refused too', () => {
    expect(insertFindings(hookWith(['beforeInsert'], "previous.status == 'x'", '*'))).toHaveLength(1);
  });

  it('`os validate` refuses it through the authoring registry, as the publish door does', () => {
    const stack = { objects: [task], hooks: [hookWith(['beforeInsert', 'beforeUpdate'], "previous.status == 'x'")] };
    const found = runAuthoringRules('validate', { normalized: stack }).filter((f) => f.message.includes('an insert event'));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ severity: 'error', rule: 'expression-invalid' });
  });

  it('a nullable column ordered off `previous` earns the null guard\'s finding alone, which names the insert guard', () => {
    for (const condition of ['previous.amount > 5', 'previous.amount + 1 > 5', '-previous.amount < 0']) {
      const found = allFindings(hookWith(['beforeInsert', 'beforeUpdate'], condition));
      expect(found, condition).toHaveLength(1);
      expect(found[0].message, condition).toContain('previous != null && previous.amount != null');
    }
  });

  it('⭐ LIT [#41996]: a required column ordered off `previous` on an insert is refused here, once', () => {
    for (const condition of ["previous.title > 'x'", "previous.title + 'a' == 'b'", "record.title < previous.title"]) {
      for (const events of [['beforeInsert'], ['afterInsert'], ['beforeInsert', 'beforeUpdate']]) {
        const found = allFindings(hookWith(events, condition));
        expect(found, `${events}: ${condition}`).toHaveLength(1);
        expect(found[0]!.message, `${events}: ${condition}`).toContain('the condition reads `previous.title`, but the hook runs on');
        expect(found[0], `${events}: ${condition}`).toMatchObject({ severity: 'error', path: 'hooks[0].condition' });
      }
    }
  });

  for (const [title, object] of [
    ["on every object (`object: '*'`)", '*'],
    ['on an object the stack does not declare', 'crm_elsewhere'],
  ] as const) {
    it(`⭐ LIT [#41996]: an ordering operand of \`previous\` the null guard has no column index for is refused here, once: ${title}`, () => {
      for (const condition of ['previous.amount > 5', "previous.title > 'x'", '-previous.amount < 0']) {
        const found = allFindings(hookWith(['beforeInsert', 'beforeUpdate'], condition, object));
        const insert = found.filter((i) => i.message.includes('an insert event, where `previous` is null'));
        expect(insert, `${String(object)}: ${condition}`).toHaveLength(1);
        expect(found.filter((i) => i.message.includes('declares as nullable')), `${String(object)}: ${condition}`).toEqual([]);
      }
    });
  }

  it('a nullable column on one target keeps the null guard\'s single finding, whatever another target declares', () => {
    const found = allFindings(hookWith(['beforeInsert', 'beforeUpdate'], 'previous.amount > 5', ['crm_task', 'crm_case']));
    expect(found.filter((i) => i.message.includes('an insert event, where `previous` is null'))).toEqual([]);
    expect(found.filter((i) => i.message.includes('previous != null && previous.amount != null'))).toHaveLength(1);
  });

  it('[#47965] a read in brackets in an ordering is left to the null guard, as the dot read is: one finding', () => {
    const found = allFindings(hookWith(['beforeInsert', 'beforeUpdate'], "previous['amount'] > 5"));
    expect(found).toHaveLength(1);
    expect(found[0]!.message).toContain('previous != null && previous.amount != null');
  });

  for (const [title, events, condition] of [
    ['`previous != null &&` before a required ordering', ['beforeInsert', 'beforeUpdate'], "previous != null && previous.title > 'x'"],
    ['`previous == null ||` before a required ordering', ['afterInsert', 'afterUpdate'], "previous == null || previous.title > 'x'"],
    ['a required ordering under the guarded branch of `?:`', ['beforeInsert', 'beforeUpdate'], "previous != null ? previous.title > 'x' : true"],
    ['a required ordering on update alone', ['beforeUpdate', 'afterUpdate'], "previous.title > 'x'"],
    ['a required ordering on delete', ['beforeDelete'], "previous.title > 'x'"],
    ["a guarded ordering on `object: '*'`", ['beforeInsert', 'beforeUpdate'], 'previous != null && previous.amount > 5'],
    ['an ordering over `record` alone', ['beforeInsert'], "record.title > 'x'"],
  ] as const) {
    it(`CONTROL [#41996]: ${title} earns no finding`, () => {
      const object = title.includes("'*'") ? '*' : 'crm_task';
      expect(allFindings(hookWith([...events], condition, object))).toEqual([]);
    });
  }

  it('the ordering the null guard reports is left to it, an equality beside it is still judged here', () => {
    const condition = "previous.status == 'x' && previous.amount > 5";
    const found = insertFindings(hookWith(['beforeInsert', 'beforeUpdate'], condition));
    expect(found).toHaveLength(1);
    expect(found[0].message).toContain('the condition reads `previous.status`, but');
    expect(allFindings(hookWith(['beforeInsert', 'beforeUpdate'], condition)).filter((i) => i.message.includes('previous != null && previous.amount != null'))).toHaveLength(1);
  });

  it('[#41996] an ordering the null guard does not report joins the equality beside it in one finding', () => {
    const found = allFindings(hookWith(['beforeInsert', 'beforeUpdate'], "previous.status == 'x' && previous.title > 'a'"));
    expect(found).toHaveLength(1);
    expect(found[0].message).toContain('the condition reads `previous.status`, `previous.title`, but');
  });

  it('a guard that reads through the null (`previous.amount != null`) is refused here and quiets the null guard', () => {
    const found = allFindings(hookWith(['beforeInsert', 'beforeUpdate'], 'previous.amount != null && previous.amount > 5'));
    expect(found).toHaveLength(1);
    expect(found[0].message).toContain('the condition reads `previous.amount`, but the hook runs on `beforeInsert`');
  });

  const accepted: Array<[string, string[], string]> = [
    ['`previous == null ||` first', ['beforeInsert', 'beforeUpdate'], "previous == null || previous.status == 'x'"],
    ['`previous == null` as the second arm of `||`', ['beforeInsert', 'beforeUpdate'], "previous.status == 'x' || previous == null"],
    ['`previous != null &&` first', ['beforeInsert', 'beforeUpdate'], "previous != null && previous.status == 'x'"],
    ['`previous != null` as the second operand of `&&`', ['beforeInsert', 'beforeUpdate'], "previous.status == 'x' && previous != null"],
    ['a guard deeper in the `&&` chain', ['beforeInsert', 'beforeUpdate'], "record.status == 'a' && previous != null && previous.status == 'b'"],
    ['the guarded branch of `?:`', ['beforeInsert', 'beforeUpdate'], "previous != null ? previous.status == 'x' : true"],
    ['the false branch under `previous == null ?`', ['beforeInsert', 'beforeUpdate'], "previous == null ? true : previous.status == 'x'"],
    ['a `has()` test', ['beforeInsert', 'beforeUpdate'], 'has(previous.status)'],
    ['a `has()` guard', ['beforeInsert', 'beforeUpdate'], "has(previous.status) && previous.status == 'x'"],
    ['a `!has()` guard', ['beforeInsert', 'beforeUpdate'], "!has(previous.status) || previous.status == 'x'"],
    ['an optional read', ['beforeInsert'], "previous.?status.orValue('x') == 'x'"],
    ['an optional index read', ['beforeInsert'], "previous[?'status'].orValue('x') == 'x'"],
    ['a test of `previous` itself', ['beforeInsert'], 'previous == null'],
    ['the read on update alone', ['beforeUpdate', 'afterUpdate'], "previous.status == 'x'"],
    ['the read on delete', ['beforeDelete', 'afterDelete'], "previous.status == 'x'"],
    ['a comprehension that binds `previous` as its element', ['beforeInsert'], "record.tags.exists(previous, previous.size() > 0)"],
  ];
  for (const [title, events, condition] of accepted) {
    it(`CONTROL: ${title} earns no insert finding`, () => {
      expect(insertFindings(hookWith(events, condition))).toEqual([]);
    });
  }

  it('CONTROL: on an insert AND a read event the read-event finding alone refuses the `previous` read', () => {
    const found = allFindings(hookWith(['beforeFind', 'beforeInsert'], "previous.status == 'x'"));
    expect(found).toHaveLength(1);
    expect(found[0].message).toContain('a read event');
  });
});
