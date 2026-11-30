// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #17319 — both directions of the refusal, and both directions of the
// ACCEPTANCE. A rule that only ever fires is indistinguishable from a rule
// that always fires, so every refusal pin below has a correctly-wired twin
// that must stay clean; those twins are the cost-direction half of this file
// and they are the ones that hold the blast radius down when someone
// "strengthens" the rule later.

import { describe, it, expect } from 'vitest';
import {
  validateActionDispatchContract as validateActionDispatchContractUnrecorded,
  ACTION_DISPATCH_CONTRACT_MISMATCH,
} from './validate-action-dispatch-contract.js';
import { explainRule } from './rule-explanations.js';

// [#22161] Each finding is one verdict sentence; the reasoning it used to carry
// is the id's `os explain` entry. Every call below records what it fired, and
// the last cases in this file hold each recorded verdict to one line of at most
// 200 characters — so the pin covers every firing variant this suite exercises,
// not a chosen few. Run the whole file: those cases read what the cases above
// fired.
const fired: Array<{ rule: string; message: string; hint: string }> = [];
const validateActionDispatchContract: typeof validateActionDispatchContractUnrecorded = (...args) => {
  const findings = validateActionDispatchContractUnrecorded(...args);
  fired.push(...findings);
  return findings;
};

/**
 * The showcase's own pair, reduced: two actions against ONE endpoint, written
 * for the two contracts. They exist as two actions precisely because, until
 * #17319, the platform had no way for one action to say which one it was.
 */
const stack = (actions: Record<string, unknown>[], list: Record<string, unknown>) => ({
  objects: [{ name: 'task', fields: { name: { type: 'text' } } }],
  actions,
  views: [{ name: 'task', object: 'task', list }],
});

const PER_RECORD = { name: 'recalc_estimate', label: 'Recalc', type: 'api', execution: 'perRecord' };
const AGGREGATE = { name: 'recalc_selection', label: 'Recalc all', type: 'api', execution: 'aggregate' };
const UNDECLARED = { name: 'mark_done', label: 'Mark done', type: 'script' };
/** The per-row wiring since protocol 19 (objectstack#36496): the action placed at `selection`. */
const placed = (action: Record<string, unknown>) => ({ ...action, locations: ['selection'] });

describe('validateActionDispatchContract — the refusal (both directions)', () => {
  it('refuses an `aggregate`-declared action placed at `selection`', () => {
    const findings = validateActionDispatchContract(stack([placed(AGGREGATE)], {}));
    expect(findings).toHaveLength(1);
    expect(findings[0]!.severity).toBe('error');
    expect(findings[0]!.rule).toBe(ACTION_DISPATCH_CONTRACT_MISMATCH);
    expect(findings[0]!.path).toBe('actions[0].locations[0]');
  });

  it('refuses a `perRecord`-declared action wired through an aggregate def', () => {
    const findings = validateActionDispatchContract(
      stack([PER_RECORD], {
        bulkActionDefs: [{ name: 'recalc_estimate', operation: 'custom', execution: 'aggregate' }],
      }),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]!.severity).toBe('error');
    expect(findings[0]!.path).toBe('views[0].list.bulkActionDefs[0]');
  });

  // The ruling's own words for item 2: the refusal names the action, where it
  // is wired (the view, or the action's own `selection` placement) and BOTH
  // contracts. Asserted as four independent substrings rather than one
  // golden string, so re-wording the prose does not silently drop a name.
  it('names the action, the view and BOTH contracts, in both directions', () => {
    for (const [findings, declared, wired] of [
      [validateActionDispatchContract(stack([placed(AGGREGATE)], {})), 'aggregate', 'perRecord'],
      [
        validateActionDispatchContract(
          stack([PER_RECORD], {
            bulkActionDefs: [{ name: 'recalc_estimate', operation: 'custom', execution: 'aggregate' }],
          }),
        ),
        'perRecord',
        'aggregate',
      ],
    ] as const) {
      const f = findings[0]!;
      const action = declared === 'aggregate' ? 'recalc_selection' : 'recalc_estimate';
      expect(f.message).toContain(`"${action}"`);       // the action
      expect(f.where).toContain(declared === 'aggregate' ? 'locations · selection' : 'view "task"'); // the wiring
      expect(f.message).toContain(`execution: '${declared}'`); // the declared contract
      expect(f.message).toContain(`execution: '${wired}'`);    // the wired contract
      // …and what each one actually delivers, so the reader does not have to
      // already know which key belongs to which.
      expect(f.message).toContain('_selectedIds');
      expect(f.message).toContain('recordId');
    }
  });

  it('offers both ends of the fix, never only one', () => {
    const f = validateActionDispatchContract(stack([placed(AGGREGATE)], {}))[0]!;
    expect(f.hint).toContain("execution: 'perRecord'");   // change the declaration
    expect(f.hint).toContain('bulkActionDefs');           // or change the wiring
  });
});

describe('validateActionDispatchContract — the cost direction (must stay clean)', () => {
  it('accepts a `perRecord`-declared action placed at `selection`', () => {
    expect(validateActionDispatchContract(stack([placed(PER_RECORD)], {}))).toEqual([]);
  });

  it('accepts an `aggregate`-declared action wired through an aggregate def', () => {
    expect(
      validateActionDispatchContract(
        stack([AGGREGATE], {
          bulkActionDefs: [{ name: 'recalc_selection', operation: 'custom', execution: 'aggregate' }],
        }),
      ),
    ).toEqual([]);
  });

  it('accepts the showcase shape: both actions, both wirings, in ONE list view', () => {
    expect(
      validateActionDispatchContract(
        stack([placed(PER_RECORD), AGGREGATE, placed(UNDECLARED)], {
          bulkActionDefs: [{ name: 'recalc_selection', operation: 'custom', execution: 'aggregate' }],
        }),
      ),
    ).toEqual([]);
  });

  // ⛔ No silent default (the ruling's 「创业阶段不渐进」). An undeclared action
  // is undeclared, not per-record-until-proven-otherwise — including when it is
  // wired BOTH ways, which is the case the ADR-0087 semantic migration entry
  // hands back as a structured TODO rather than deciding.
  it('says nothing about an UNDECLARED action, even wired both ways', () => {
    expect(
      validateActionDispatchContract(
        stack([placed(UNDECLARED)], {
          bulkActionDefs: [{ name: 'mark_done', operation: 'custom', execution: 'aggregate' }],
        }),
      ),
    ).toEqual([]);
  });

  it('leaves a data-plane def alone even when its button id matches a declared action', () => {
    // `operation: 'update'` dispatches no action at all — its `name` is a
    // button id. Judging it would refuse a def that never reaches the body.
    expect(
      validateActionDispatchContract(
        stack([AGGREGATE], {
          bulkActionDefs: [{ name: 'recalc_selection', operation: 'update', patch: { done: true } }],
        }),
      ),
    ).toEqual([]);
  });

  it('skips a def carrying an inlined `actionDef` — it brings its own dispatcher', () => {
    expect(
      validateActionDispatchContract(
        stack([PER_RECORD], {
          bulkActionDefs: [
            { name: 'recalc_estimate', operation: 'custom', execution: 'aggregate', actionDef: { type: 'api' } },
          ],
        }),
      ),
    ).toEqual([]);
  });

  it("stays silent when two declarations of one name disagree — that is not the view's defect", () => {
    const findings = validateActionDispatchContract({
      objects: [{ name: 'task', actions: [{ name: 'recalc', type: 'api', execution: 'aggregate' }] }],
      actions: [{ name: 'recalc', type: 'api', execution: 'perRecord', locations: ['selection'] }],
    });
    expect(findings).toEqual([]);
  });

  it('returns nothing at all for a stack that declares no contract anywhere', () => {
    expect(
      validateActionDispatchContract(stack([placed(UNDECLARED)], {})),
    ).toEqual([]);
    expect(validateActionDispatchContract({})).toEqual([]);
  });
});

describe('validateActionDispatchContract — every list tier', () => {
  it('judges `listViews.<key>` on a view', () => {
    const findings = validateActionDispatchContract({
      objects: [{ name: 'task' }],
      actions: [PER_RECORD],
      views: [
        {
          name: 'task',
          object: 'task',
          listViews: {
            bulk: { bulkActionDefs: [{ name: 'recalc_estimate', operation: 'custom', execution: 'aggregate' }] },
          },
        },
      ],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0]!.path).toBe('views[0].listViews.bulk.bulkActionDefs[0]');
    expect(findings[0]!.where).toContain('listViews.bulk');
  });

  it("judges an OBJECT-embedded action placed at `selection`", () => {
    const findings = validateActionDispatchContract({
      objects: [{ name: 'task', actions: [{ name: 'noop', type: 'script' }, placed(AGGREGATE)] }],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0]!.path).toBe('objects[0].actions[1].locations[0]');
    expect(findings[0]!.where).toContain('object "task"');
  });

  it("judges an OBJECT's own `listViews` — the tier an object-embedded action is wired from", () => {
    const findings = validateActionDispatchContract({
      objects: [
        {
          name: 'task',
          actions: [PER_RECORD],
          listViews: {
            all: {
              bulkActionDefs: [{ name: 'recalc_estimate', operation: 'custom', execution: 'aggregate' }],
            },
          },
        },
      ],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0]!.path).toBe('objects[0].listViews.all.bulkActionDefs[0]');
    expect(findings[0]!.where).toContain('object "task"');
  });
});

// ABSENCE COUNTS AS DISAGREEMENT — the disarm `collectDeclaredContracts`
// states in its docblock. Action names are one flat namespace (global and
// object-embedded, pooled), so ONE same-named action that declares no
// `execution`, anywhere in the stack, turns the rule off for that name. That is
// deliberate: zero false positives, and undeclared is not defaulted. It is
// pinned here because nothing else holds it: with the `'none'` arm deleted,
// every other test in this package stays green.
//
// A zero is a reading only when a control fires beside it, so every disarm
// below runs the SAME stack twice: without the sibling (exactly one finding)
// and with it (none). The agreeing-sibling control narrows the cause further:
// a sibling that DECLARES the same contract leaves the finding standing, so it
// is the sibling's silence that disarms the name, not its mere presence.
describe('validateActionDispatchContract — absence counts as disagreement (the disarm)', () => {
  type Findings = ReturnType<typeof validateActionDispatchContract>;

  const RECALC_PER_RECORD = { name: 'recalc', type: 'api', execution: 'perRecord' };
  const RECALC_UNDECLARED = { name: 'recalc', type: 'api' };

  /**
   * One view on `task`, wiring `recalc` through an aggregate def. `invoice`
   * is an object the view never resolves through.
   */
  const disarmStack = (at: {
    global?: Record<string, unknown>[];
    task?: Record<string, unknown>[];
    invoice?: Record<string, unknown>[];
  }) => ({
    objects: [
      { name: 'task', actions: at.task ?? [] },
      { name: 'invoice', actions: at.invoice ?? [] },
    ],
    actions: at.global ?? [],
    views: [
      {
        name: 'task',
        object: 'task',
        list: { bulkActionDefs: [{ name: 'recalc', operation: 'custom', execution: 'aggregate' }] },
      },
    ],
  });

  const expectOneMismatch = (findings: Findings) => {
    expect(findings).toHaveLength(1);
    expect(findings[0]!.rule).toBe(ACTION_DISPATCH_CONTRACT_MISMATCH);
    expect(findings[0]!.path).toBe('views[0].list.bulkActionDefs[0]');
  };

  it('CONTROL: a global `recalc` declared `perRecord`, wired through an aggregate def, is refused', () => {
    expectOneMismatch(validateActionDispatchContract(disarmStack({ global: [RECALC_PER_RECORD] })));
  });

  it('CONTROL: a same-named sibling that DECLARES the same contract leaves the finding standing', () => {
    expectOneMismatch(
      validateActionDispatchContract(disarmStack({ global: [RECALC_PER_RECORD], task: [RECALC_PER_RECORD] })),
    );
    expectOneMismatch(
      validateActionDispatchContract(disarmStack({ global: [RECALC_PER_RECORD], invoice: [RECALC_PER_RECORD] })),
    );
  });

  it("an undeclared sibling embedded in the view's own object disarms the name", () => {
    expectOneMismatch(validateActionDispatchContract(disarmStack({ global: [RECALC_PER_RECORD] })));
    expect(
      validateActionDispatchContract(disarmStack({ global: [RECALC_PER_RECORD], task: [RECALC_UNDECLARED] })),
    ).toEqual([]);
  });

  it('an undeclared sibling on an UNRELATED object disarms the name too — declarations are not scoped by the view', () => {
    expectOneMismatch(validateActionDispatchContract(disarmStack({ global: [RECALC_PER_RECORD] })));
    expect(
      validateActionDispatchContract(disarmStack({ global: [RECALC_PER_RECORD], invoice: [RECALC_UNDECLARED] })),
    ).toEqual([]);
  });

  it('an undeclared GLOBAL sibling disarms an object-embedded declaration', () => {
    expectOneMismatch(validateActionDispatchContract(disarmStack({ task: [RECALC_PER_RECORD] })));
    expect(
      validateActionDispatchContract(disarmStack({ task: [RECALC_PER_RECORD], global: [RECALC_UNDECLARED] })),
    ).toEqual([]);
  });
});

describe('[#22161] one-line verdicts — action-dispatch-contract-mismatch', () => {
  it('every verdict the cases above fired is one line of at most 200 characters', () => {
    // The coverage control first: the id fired, so the shape assertion below
    // cannot pass over an empty record.
    expect([...new Set(fired.map((f) => f.rule))]).toEqual([ACTION_DISPATCH_CONTRACT_MISMATCH]);
    for (const f of fired) {
      expect(f.message, f.rule).not.toContain('\n');
      expect(f.message.length, `${f.rule}: ${f.message}`).toBeLessThanOrEqual(200);
    }
  });

  it('reads as one sentence in both directions', () => {
    const [toPerRow] = validateActionDispatchContract(stack([placed(AGGREGATE)], {}));
    expect(toPerRow!.message).toBe(
      'action "recalc_selection" declares execution: \'aggregate\', wired as execution: \'perRecord\' ' +
        '(one call per row: `recordId`, no `_selectedIds`), so its body takes its single-record branch',
    );
    const [toAggregate] = validateActionDispatchContract(
      stack([PER_RECORD], {
        bulkActionDefs: [{ name: 'recalc_estimate', operation: 'custom', execution: 'aggregate' }],
      }),
    );
    expect(toAggregate!.message).toBe(
      'action "recalc_estimate" declares execution: \'perRecord\', wired as execution: \'aggregate\' ' +
        '(one call: `_selectedIds`, no `recordId`), so its body finds no `recordId` and throws',
    );
  });

  it('`os explain` carries what the verdict no longer says', () => {
    const entry = explainRule(ACTION_DISPATCH_CONTRACT_MISMATCH);
    expect(entry, 'no `os explain action-dispatch-contract-mismatch` entry').toBeDefined();
    const text = entry!.paragraphs.join('\n');
    for (const fact of [
      'ONCE PER selected row',
      '`params._selectedIds`',
      '"nothing selected"',
      'ADR-0104',
      'strict params gate',
      'action-bulk-dispatch-contract-undeclared',
      '`action-name-undefined`',
    ]) {
      expect(text, `explanation names ${fact}`).toContain(fact);
    }
  });
});

// [#22161] Slice 13: the `fix:` line names both ends in one line: the
// declaration to match the wiring, or the wiring to match the declaration.
// Which one to pick, and why two wanted wirings are two actions, are the
// explanation's.
describe('[#22161] one-line fixes — action-dispatch-contract-mismatch', () => {
  it('every `fix:` line the cases above fired is one line of at most 200 characters', () => {
    // Coverage control: both directions fired (each names the other contract).
    for (const declare of ["Declare `execution: 'perRecord'`", "Declare `execution: 'aggregate'`"]) {
      expect(fired.some((f) => f.hint.startsWith(declare)), declare).toBe(true);
    }
    for (const f of fired) {
      expect(f.hint, f.rule).not.toContain('\n');
      expect(f.hint.length, `${f.rule}: ${f.hint}`).toBeLessThanOrEqual(200);
    }
  });

  it('names both ends of the fix in both directions', () => {
    const [toPerRow] = validateActionDispatchContract(stack([placed(AGGREGATE)], {}));
    expect(toPerRow!.hint).toBe(
      "Declare `execution: 'perRecord'` on the action, or move it from `selection` to " +
        "`bulkActionDefs: [{ name: 'recalc_selection', operation: 'custom', execution: 'aggregate' }]`",
    );
    const [toAggregate] = validateActionDispatchContract(
      stack([PER_RECORD], {
        bulkActionDefs: [{ name: 'recalc_estimate', operation: 'custom', execution: 'aggregate' }],
      }),
    );
    expect(toAggregate!.hint).toBe(
      "Declare `execution: 'aggregate'` on the action, or drop the def and add `'selection'` to the " +
        "action's `locations`",
    );
  });

  it('`os explain` carries what the `fix:` line no longer says', () => {
    const text = explainRule(ACTION_DISPATCH_CONTRACT_MISMATCH)!.paragraphs.join('\n');
    expect(text).toContain('pick the contract the body is actually written for');
    expect(text).toContain('they are two actions');
    expect(text).toContain('will not silently unify them');
  });
});
