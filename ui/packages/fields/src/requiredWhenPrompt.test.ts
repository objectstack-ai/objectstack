/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The pre-evaluation half of objectui#4254, pinned directly (moved here from
 * `@object-ui/plugin-kanban` by objectstack#35956, when the list cell and the
 * record page started asking too).
 *
 * The board-level test (`ObjectKanban.requiredWhenPrompt.test.tsx`) drives the
 * whole flow through a real drop; this file pins the SET the flow is built on,
 * because several of its exclusions are decisions rather than mechanics and two
 * of them (`visibleWhen` FALSE, `readonlyWhen` TRUE) cannot be told apart from
 * "no dialog appeared" through the DOM.
 *
 * Every case here is GREEN only with the module present — the module is the
 * change — so the direction that matters is the reverse verification recorded
 * in the PR: deleting the `requiredWhen` limb turns the board test red.
 */

import { describe, it, expect } from 'vitest';
import { collectRequiredWhenPromptFields, requiredWhenPromptAsksOn, requiredWhenPromptReads } from './requiredWhenPrompt';

/** The card's own predicate: `has()` + `==` + `&&`. */
const WHEN_WON = 'has(record.stage) && record.stage == "closed_won"';

const record = { id: 'o1', stage: 'negotiation', win_reason: null };

function fields(winReason: Record<string, unknown>) {
  return {
    stage: { type: 'picklist', label: 'Stage' },
    win_reason: { type: 'text', label: 'Win Reason', ...winReason },
  };
}

describe('collectRequiredWhenPromptFields (#4254)', () => {
  it('collects a field the target value makes required while empty', () => {
    const out = collectRequiredWhenPromptFields(
      fields({ requiredWhen: WHEN_WON }),
      record,
      { stage: 'closed_won' },
    );
    expect(out.map((f) => f.name)).toEqual(['win_reason']);
    // The definition travels with it so the dialog can render the right widget.
    expect(out[0].def).toMatchObject({ name: 'win_reason', type: 'text' });
  });

  it('collects nothing when the target value leaves the predicate FALSE', () => {
    expect(
      collectRequiredWhenPromptFields(
        fields({ requiredWhen: WHEN_WON }),
        { ...record, stage: 'closed_won' },
        { stage: 'negotiation' },
      ),
    ).toEqual([]);
  });

  it('skips a required field that already has a value', () => {
    expect(
      collectRequiredWhenPromptFields(
        fields({ requiredWhen: WHEN_WON }),
        { ...record, win_reason: 'Better price' },
        { stage: 'closed_won' },
      ),
    ).toEqual([]);
  });

  it('treats false and 0 as VALUES, not absences', () => {
    // The presence contract core/objectql share — a required checkbox whose
    // answer is "no" is answered, and zero hours logged is data.
    for (const value of [false, 0]) {
      expect(
        collectRequiredWhenPromptFields(
          { stage: {}, flag: { type: 'boolean', requiredWhen: WHEN_WON } },
          { stage: 'negotiation', flag: value },
          { stage: 'closed_won' },
        ),
      ).toEqual([]);
    }
  });

  it('skips a field the record form would not show (visibleWhen FALSE)', () => {
    expect(
      collectRequiredWhenPromptFields(
        fields({ requiredWhen: WHEN_WON, visibleWhen: 'false' }),
        record,
        { stage: 'closed_won' },
      ),
    ).toEqual([]);
  });

  it('skips a readonly field — there is nothing the user could author', () => {
    expect(
      collectRequiredWhenPromptFields(
        fields({ requiredWhen: WHEN_WON, readonlyWhen: 'true' }),
        record,
        { stage: 'closed_won' },
      ),
    ).toEqual([]);
  });

  it('skips a type with no edit widget, leaving the server refusal to speak', () => {
    expect(
      collectRequiredWhenPromptFields(
        fields({ type: 'file', requiredWhen: WHEN_WON }),
        record,
        { stage: 'closed_won' },
      ),
    ).toEqual([]);
  });

  it('never prompts for a field the change itself writes — the change IS its value', () => {
    expect(
      collectRequiredWhenPromptFields(
        { stage: { type: 'picklist', requiredWhen: WHEN_WON } },
        { stage: null },
        { stage: 'closed_won' },
      ),
    ).toEqual([]);
  });

  it('ignores fields with no requiredWhen predicate at all', () => {
    expect(
      collectRequiredWhenPromptFields(
        { stage: {}, note: { type: 'text', required: true } },
        { stage: 'negotiation', note: null },
        { stage: 'closed_won' },
      ),
    ).toEqual([]);
  });

  it('returns [] rather than throwing on absent metadata or record', () => {
    expect(collectRequiredWhenPromptFields(undefined, record, { stage: 'x' })).toEqual([]);
    expect(collectRequiredWhenPromptFields(fields({}), undefined, { stage: 'x' })).toEqual([]);
  });

  it('keeps the object’s declared field order', () => {
    const out = collectRequiredWhenPromptFields(
      {
        stage: {},
        b_field: { type: 'text', requiredWhen: WHEN_WON },
        a_field: { type: 'text', requiredWhen: WHEN_WON },
      },
      { stage: 'negotiation', a_field: null, b_field: null },
      { stage: 'closed_won' },
    );
    expect(out.map((f) => f.name)).toEqual(['b_field', 'a_field']);
  });

  it('fails OPEN on a broken predicate — a typo must not block the move', () => {
    // Same direction as the record form: an unevaluable predicate resolves to
    // the safe default (not required), so a metadata typo cannot wedge a board.
    expect(
      collectRequiredWhenPromptFields(
        fields({ requiredWhen: 'this is not ( valid CEL' }),
        record,
        { stage: 'closed_won' },
      ),
    ).toEqual([]);
  });
});

/**
 * objectstack#30220 — the drop is judged as the engine judges the write: a
 * TRANSITION gate. objectql refuses an update only when the merged record
 * violates `requiredWhen` AND the stored row complied (ADR-0113
 * non-regression), so a record already inside the gate without the value
 * moves between columns of an unrelated grouping, and the board must not ask.
 * The verdict is `resolveFieldRuleState`'s `requiredWhenAtRest`, read through
 * the stored column `name` this module hands it — never a second rule here.
 */
describe('collectRequiredWhenPromptFields judges the transition gate (objectstack#30220)', () => {
  const SIGNED_WHEN_ACTIVATED = 'record.status == "activated"';
  const contractFields = {
    priority: { type: 'picklist', label: 'Priority' },
    status: { type: 'picklist', label: 'Status' },
    signed_copy: { type: 'text', label: 'Signed Copy', requiredWhen: SIGNED_WHEN_ACTIVATED },
  };

  it('asks for nothing when the stored record already rests inside the gate without the value', () => {
    // An activated contract with no signed copy, regrouped by priority: the
    // engine lets this PATCH through, so a prompt would only block the move.
    expect(
      collectRequiredWhenPromptFields(
        contractFields,
        { id: 'c1', priority: 'low', status: 'activated', signed_copy: null },
        { priority: 'high' },
      ),
    ).toEqual([]);
  });

  it('CONTROL: still asks when the drop moves a compliant record INTO the gate', () => {
    // The stored row complied (a draft needs no signed copy) and the drop
    // makes it violate: the engine refuses, so the board collects the value.
    const out = collectRequiredWhenPromptFields(
      contractFields,
      { id: 'c2', priority: 'low', status: 'draft', signed_copy: null },
      { status: 'activated' },
    );
    expect(out.map((f) => f.name)).toEqual(['signed_copy']);
  });
});

/**
 * objectstack#35956 — the generalised shape: a change of any keys, an
 * `exclude` set that lets a dialog re-ask with what was typed into it, and the
 * host's own `fillable` question.
 */
describe('collectRequiredWhenPromptFields over a change of several keys (objectstack#35956)', () => {
  it('judges every key of the change, and skips each of them', () => {
    const out = collectRequiredWhenPromptFields(
      {
        stage: { type: 'picklist', requiredWhen: 'record.amount > 10' },
        amount: { type: 'number' },
        win_reason: { type: 'text', requiredWhen: WHEN_WON },
      },
      { stage: 'negotiation', amount: 1, win_reason: null },
      { stage: 'closed_won', amount: 50 },
    );
    expect(out.map((f) => f.name)).toEqual(['win_reason']);
  });

  it('chains: a value typed into the dialog can make one more field required', () => {
    const objectFields = {
      stage: { type: 'picklist' },
      win_reason: { type: 'text', requiredWhen: WHEN_WON },
      competitor: { type: 'text', requiredWhen: 'record.win_reason == "price"' },
    };
    const stored = { stage: 'negotiation', win_reason: null, competitor: null };
    const change = { stage: 'closed_won' };
    // CONTROL: before anything is typed, only the first field is asked.
    expect(
      collectRequiredWhenPromptFields(objectFields, stored, { ...change }, { exclude: Object.keys(change) })
        .map((f) => f.name),
    ).toEqual(['win_reason']);
    // The typed value keeps its row (the stored record still lacks it) and
    // brings the field it makes required.
    expect(
      collectRequiredWhenPromptFields(
        objectFields,
        stored,
        { ...change, win_reason: 'price' },
        { exclude: Object.keys(change) },
      ).map((f) => f.name),
    ).toEqual(['win_reason', 'competitor']);
  });

  it('asks the host whether each field is fillable', () => {
    const out = collectRequiredWhenPromptFields(
      fields({ requiredWhen: WHEN_WON }),
      record,
      { stage: 'closed_won' },
      { fillable: (name) => name !== 'win_reason' },
    );
    expect(out).toEqual([]);
  });
});

describe('requiredWhenPromptReads — the keys the judgment reads (objectstack#35956, L1 M1)', () => {
  const fields = {
    name: { type: 'text' },
    stage: { type: 'select' },
    segment: { type: 'text' },
    owner: { type: 'text' },
    win_reason: {
      type: 'text',
      requiredWhen: 'record.segment == "enterprise" && record.stage == "won"',
      visibleWhen: 'previous.owner != ""',
    },
    memo: { type: 'richtext', requiredWhen: 'record.name == "x"' },
    locked: { type: 'text', requiredWhen: 'record.stage == "won"' },
    typo: { type: 'text', requiredWhen: 'record.no_such_field == 1' },
  };

  it('names each askable field and the declared fields its predicates read, record. and previous. alike', () => {
    expect(requiredWhenPromptReads(fields, { fillable: (name) => name !== 'locked' }))
      .toEqual(['win_reason', 'segment', 'stage', 'owner', 'typo']);
  });

  it('reads nothing for an object with nothing to ask', () => {
    expect(requiredWhenPromptReads({ name: { type: 'text' } })).toEqual([]);
    expect(requiredWhenPromptReads(undefined)).toEqual([]);
  });
});

describe('requiredWhenPromptAsksOn — whether a write can ask at all, before any read (objectstack#36025)', () => {
  const objectFields = (winReason: Record<string, unknown>) => ({
    name: { type: 'text' },
    stage: { type: 'select' },
    segment: { type: 'text' },
    win_reason: { type: 'text', ...winReason },
  });
  const stored = { id: 'o1', name: 'alpha', stage: 'new', segment: 'enterprise', win_reason: null };

  it('a write to a key no askable predicate reads cannot ask: no read, and the collector agrees', () => {
    const defs = objectFields({ requiredWhen: 'record.segment == "enterprise" && record.stage == "won"' });
    expect(requiredWhenPromptAsksOn(defs, ['name'])).toBe(false);
    // The premise the skipped read rests on: whatever the record holds, the
    // collector asks for nothing on such a write.
    for (const segment of ['enterprise', 'smb']) {
      for (const stage of ['new', 'won']) {
        expect(collectRequiredWhenPromptFields(defs, { ...stored, segment, stage }, { name: 'beta' })).toEqual([]);
      }
    }
  });

  it('a write to an operand can ask, as record. and previous. alike', () => {
    expect(requiredWhenPromptAsksOn(objectFields({ requiredWhen: 'record.stage == "won"' }), ['stage'])).toBe(true);
    expect(requiredWhenPromptAsksOn(objectFields({ requiredWhen: 'previous.segment != record.stage' }), ['segment'])).toBe(true);
    expect(requiredWhenPromptAsksOn(objectFields({ requiredWhen: { dialect: 'cel', source: 'record.?stage.orValue("") == "won"' } }), ['stage']))
      .toBe(true);
  });

  it('a predicate that reads the clock or the acting user keeps the read for every key', () => {
    for (const requiredWhen of [
      'record.stage == "won" && now() > timestamp("2000-01-01T00:00:00Z")',
      'today() > daysAgo(1)',
      'record.stage == "won" && daysFromNow(1) > today()',
      'current_user.id != ""',
      'user.id != ""',
      'os.user.id != ""',
      'ctx.user.id != ""',
    ]) {
      expect(requiredWhenPromptAsksOn(objectFields({ requiredWhen }), ['name']), requiredWhen).toBe(true);
    }
  });

  it('a predicate whose operands cannot all be named keeps the read: the record as a whole, a parse failure, another dialect', () => {
    for (const requiredWhen of [
      'record["stage"] == "won"',
      'size(record) > 3',
      'record.stage ==',
      { dialect: 'formula', source: 'stage = "won"' },
    ]) {
      expect(requiredWhenPromptAsksOn(objectFields({ requiredWhen }), ['name']), JSON.stringify(requiredWhen)).toBe(true);
    }
  });

  it('a statically required field asks on any write while it is empty, so the read stays', () => {
    const defs = objectFields({ required: true, requiredWhen: 'record.stage == "won"' });
    expect(requiredWhenPromptAsksOn(defs, ['name'])).toBe(true);
    expect(collectRequiredWhenPromptFields(defs, stored, { name: 'beta' }).map((f) => f.name)).toEqual(['win_reason']);
  });

  it('only askable fields count: no in-place editor, not fillable, or the field being written itself', () => {
    expect(requiredWhenPromptAsksOn(objectFields({ type: 'richtext', requiredWhen: 'now() > today()' }), ['name'])).toBe(false);
    expect(requiredWhenPromptAsksOn(objectFields({ requiredWhen: 'now() > today()' }), ['name'], {
      fillable: (name) => name !== 'win_reason',
    })).toBe(false);
    expect(requiredWhenPromptAsksOn(objectFields({ requiredWhen: 'record.win_reason == ""' }), ['win_reason'])).toBe(false);
    expect(requiredWhenPromptAsksOn(objectFields({}), ['stage'])).toBe(false);
    expect(requiredWhenPromptAsksOn(undefined, ['stage'])).toBe(false);
  });

  it('a record field named like a session root is an operand, not the acting user', () => {
    const defs = { ...objectFields({ requiredWhen: 'record.user == "x"' }), user: { type: 'text' } };
    expect(requiredWhenPromptAsksOn(defs, ['name'])).toBe(false);
    expect(requiredWhenPromptAsksOn(defs, ['user'])).toBe(true);
  });
});
