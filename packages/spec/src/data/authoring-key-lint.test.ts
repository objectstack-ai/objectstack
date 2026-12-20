// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Tests for the unknown-authoring-key CORE (#3786): the comparator and the
 * curated guidance tables. The stack walker that applies them across every
 * metadata collection is tested in `kernel/metadata-authoring-lint.test.ts`.
 *
 * The guidance tables are held to the #4045 / #4040 non-rotting discipline — a
 * `to` that names a key the schema no longer declares is advice pointing into a
 * void, which is worse than no advice.
 */

import { describe, it, expect } from 'vitest';

import {
  lintAuthoredRecordKeys,
  formatUnknownAuthoringKey,
  FIELD_KEY_GUIDANCE,
  OBJECT_KEY_GUIDANCE,
  type UnknownAuthoringKeyFinding,
} from './authoring-key-lint';
import { ObjectSchema } from './object.zod';
import { FieldSchema, InlineGridColumnSchema } from './field.zod';

const shapeKeys = (s: unknown) => Object.keys((s as { shape: Record<string, unknown> }).shape);

function runComparator(
  record: Record<string, unknown>,
  declared: readonly string[],
  guidance: Readonly<Record<string, { to?: string; why?: string }>> = {},
): UnknownAuthoringKeyFinding[] {
  const out: UnknownAuthoringKeyFinding[] = [];
  lintAuthoredRecordKeys(record, new Set(declared), guidance, 'field', 'p', out);
  return out;
}

describe('lintAuthoredRecordKeys — an unknown authoring key is reported, not swallowed', () => {
  it('is silent when every key is declared', () => {
    expect(runComparator({ a: 1, b: 2 }, ['a', 'b', 'c'])).toEqual([]);
  });

  it('reports an undeclared key with an edit-distance suggestion for a typo', () => {
    const [f] = runComparator({ requred: true }, ['required', 'label']);
    expect(f).toMatchObject({ path: 'p.requred', key: 'requred', suggestion: 'required' });
  });

  it('a retirement suppresses the edit-distance fallback', () => {
    // `pii` is 3 edits from `min` — "did you mean min?" reads as advice while
    // being nonsense. A `why` with no `to` must yield guidance and NO suggestion.
    const [f] = runComparator({ pii: true }, ['min', 'max'], FIELD_KEY_GUIDANCE);
    expect(f.guidance).toBeTruthy();
    expect(f.suggestion).toBeUndefined();
  });

  it('a rename wins over edit distance', () => {
    const [f] = runComparator({ capabilities: {} }, ['enable', 'label'], OBJECT_KEY_GUIDANCE);
    expect(f.suggestion).toBe('enable');
  });

  it('skips the underscore-prefixed packaging channel', () => {
    expect(runComparator({ _packageId: 'p', _lock: true, _provenance: 'x' }, ['label'])).toEqual([]);
  });

  it('formats guidance over suggestion over bare', () => {
    const base = { path: 'p.k', surface: 'field', key: 'k' } as UnknownAuthoringKeyFinding;
    expect(formatUnknownAuthoringKey({ ...base, guidance: 'gone.' })).toContain('gone.');
    expect(formatUnknownAuthoringKey({ ...base, suggestion: 's' })).toContain("did you mean 's'");
    expect(formatUnknownAuthoringKey(base)).toMatch(/dropped at load\.$/);
  });
});

describe('the guidance tables do not rot', () => {
  it('every FIELD_KEY_GUIDANCE `to` names a key FieldSchema really declares', () => {
    const declared = new Set(shapeKeys(FieldSchema));
    for (const [key, hint] of Object.entries(FIELD_KEY_GUIDANCE)) {
      if (hint.to) expect(declared, `FIELD_KEY_GUIDANCE.${key} → '${hint.to}'`).toContain(hint.to);
    }
  });

  it('every OBJECT_KEY_GUIDANCE `to` names a key ObjectSchema really declares', () => {
    const declared = new Set(shapeKeys(ObjectSchema));
    for (const [key, hint] of Object.entries(OBJECT_KEY_GUIDANCE)) {
      if (hint.to) expect(declared, `OBJECT_KEY_GUIDANCE.${key} → '${hint.to}'`).toContain(hint.to);
    }
  });

  it('no guidance entry names a key the schema now declares itself', () => {
    // If a "retired" key came back, its entry is actively wrong — the lint would
    // be telling an author to delete something the schema accepts.
    const fieldDeclared = new Set(shapeKeys(FieldSchema));
    for (const key of Object.keys(FIELD_KEY_GUIDANCE)) {
      expect(fieldDeclared, `FIELD_KEY_GUIDANCE has an entry for the LIVE key '${key}'`).not.toContain(key);
    }
    const objectDeclared = new Set(shapeKeys(ObjectSchema));
    for (const key of Object.keys(OBJECT_KEY_GUIDANCE)) {
      expect(objectDeclared, `OBJECT_KEY_GUIDANCE has an entry for the LIVE key '${key}'`).not.toContain(key);
    }
  });

  it('every entry carries either a rename target or a reason, and the tables are not empty', () => {
    expect(Object.keys(FIELD_KEY_GUIDANCE).length).toBeGreaterThan(0);
    expect(Object.keys(OBJECT_KEY_GUIDANCE).length).toBeGreaterThan(0);
    for (const [table, name] of [
      [FIELD_KEY_GUIDANCE, 'FIELD_KEY_GUIDANCE'],
      [OBJECT_KEY_GUIDANCE, 'OBJECT_KEY_GUIDANCE'],
    ] as const) {
      for (const [key, hint] of Object.entries(table)) {
        expect(hint.to ?? hint.why, `${name}.${key} needs a 'to' or a 'why'`).toBeTruthy();
        if (hint.why) expect(hint.why.length, `${name}.${key} reason too short`).toBeGreaterThan(30);
      }
    }
  });
});

/**
 * The gap every other test in this file leaves open (#16632).
 *
 * The tests above prove the table is CONSISTENT — every `to` names a live key,
 * no entry names a key the schema declares. None of them proves an entry is
 * ever CONSULTED, so a row filed under a spelling nobody writes passes all of
 * them: an assertion that cannot fail and an assertion that passed look
 * identical from the outside.
 *
 * These read the channel that actually answers an authored field key today.
 * `FieldSchema` is a `strictObject` and pulls this table in through
 * `fieldKeyGuidanceAsStrictOptions()`, so the PARSE is loud first and the
 * walker stays silent on the field surface by its own posture rule
 * (`kernel/metadata-authoring-lint.ts`: `strict` → silent). Reaching for the
 * lint to prove reachability here would prove nothing — it never fires.
 */
describe('the `id_field` retirement is reached, not merely declared', () => {
  const authored = { name: 'account_id', type: 'lookup', reference: 'crm_account' } as const;
  const unrecognizedKeyMessage = (value: unknown): string => {
    const r = FieldSchema.safeParse(value);
    expect(r.success).toBe(false);
    if (r.success) throw new Error('unreachable');
    const issue = r.error.issues.find((i) => i.code === 'unrecognized_keys');
    expect(issue, 'the field parse did not refuse the unknown key at all').toBeTruthy();
    return issue!.message;
  };

  it('an authored `id_field` is answered with THIS table\'s sentence, verbatim', () => {
    // The load-bearing assertion: the prescription reaches the author. Change
    // the entry's key face to `idField` and this goes red, which is the whole
    // point — the guidance channel is an exact, case-sensitive match.
    const why = FIELD_KEY_GUIDANCE.id_field?.why;
    expect(why, 'FIELD_KEY_GUIDANCE has no `id_field` entry').toBeTruthy();
    expect(unrecognizedKeyMessage({ ...authored, id_field: 'name' })).toContain(why!);
  });

  it('the retirement suppresses the rename channel — no "did you mean"', () => {
    // A `why` row with no `to` must not also offer an edit-distance guess: the
    // `pii` → `min` failure class this table exists to suppress.
    expect(unrecognizedKeyMessage({ ...authored, id_field: 'name' })).not.toContain('Did you mean');
  });

  it('the same-named GridColumn key is a different schema and stays live', () => {
    // `git grep idField packages/spec/src/data/field.zod.ts` reads as "the
    // target already exists" — but the hit belongs to the inline grid column
    // mirror, and `GridField` (a path in a comment) contains the substring
    // `idField` besides. Both facts are pinned so nobody "unifies" the two.
    expect(InlineGridColumnSchema.safeParse({ name: 'account_id', idField: 'id' }).success).toBe(true);
    expect(shapeKeys(FieldSchema)).not.toContain('idField');
    expect(shapeKeys(InlineGridColumnSchema)).toContain('idField');
  });
});

/**
 * An object-level `composite` / `repeater` is untyped JSON by ruling
 * 6386744473, and a typed list is a child object. The parse already refused
 * these keys before the rows existed; what the rows add is the ROUTE, so that
 * is what is pinned — on the same channel as the `id_field` block above.
 */
describe('a typed list declared on an embedded-JSON field is refused with the child-object route', () => {
  const unrecognized = (value: unknown) => {
    const r = FieldSchema.safeParse(value);
    expect(r.success).toBe(false);
    if (r.success) throw new Error('unreachable');
    const issue = r.error.issues.find((i) => i.code === 'unrecognized_keys');
    expect(issue, 'the field parse did not refuse the unknown key at all').toBeTruthy();
    return issue!;
  };
  const SUB_ROWS = [{ name: 'item', label: 'Item', type: 'text' }];
  const CASES: Array<[string, unknown]> = [
    ['fields', SUB_ROWS],
    ['subFields', SUB_ROWS],
    ['columns', ['item', 'score']],
  ];

  for (const type of ['repeater', 'composite'] as const) {
    for (const [key, value] of CASES) {
      it(`${type} + \`${key}\`: refused by name, answered with this table's sentence`, () => {
        const issue = unrecognized({ name: 'checklist', label: 'Checklist', type, [key]: value });
        expect((issue as { keys?: string[] }).keys).toEqual([key]);
        expect(issue.message).toContain(FIELD_KEY_GUIDANCE[key]!.why!);
        expect(issue.message).toContain('`master_detail`');
        expect(issue.message).not.toContain('Did you mean');
      });
    }
  }

  it('the field itself, with no sub-field key, still parses — the type is untyped, not refused', () => {
    for (const type of ['repeater', 'composite'] as const) {
      expect(FieldSchema.safeParse({ name: 'checklist', label: 'Checklist', type }).success).toBe(true);
    }
  });

  it('`columns` names the one live field column key, really declared, and the parent\'s list and group column keys', () => {
    const why = FIELD_KEY_GUIDANCE.columns!.why!;
    expect(why).toContain('`lookupColumns`');
    expect(shapeKeys(FieldSchema)).toContain('lookupColumns');
    // #41414: the entry grid's columns left the field for the placing group;
    // #41415: so did the related list's, for the parent's entry and group.
    for (const parentKey of ['`formColumns`', '`tableColumns`', '`relatedLists`']) expect(why).toContain(parentKey);
    for (const retired of ['`inlineColumns`', '`relatedListColumns`']) expect(why).not.toContain(retired);
  });
});

/**
 * The authoring-key lint (read by `defineStack` and the CLI) answers an unknown
 * key with the package's ONE rename rule (`shared/rename-guess.ts`). It used to
 * pass a flat distance of 3 to `findClosestMatches`, so a four-letter key was
 * offered any declared key three edits away, and the budget did not grow or
 * shrink with the key.
 */
describe('lintAuthoredRecordKeys — an unknown key gets the shared rename rule', () => {
  const declared = ['description', 'label', 'required', 'areas', 'defaultValue'];

  it('a short key two unrelated edits from a declared key gets no rename', () => {
    // `aria` → `areas` is one substitution and one insertion: inside the old
    // flat 3, outside the one-edit screen a short key gets.
    const [f] = runComparator({ aria: 'x' }, declared);
    expect(f).toMatchObject({ path: 'p.aria', key: 'aria' });
    expect(f.suggestion).toBeUndefined();
    expect(formatUnknownAuthoringKey(f)).not.toContain('did you mean');
  });

  it('a one-edit or adjacent-swap slip on a short key is still answered', () => {
    expect(runComparator({ lable: 'x' }, declared)[0]?.suggestion).toBe('label');
    expect(runComparator({ lbael: 'x' }, declared)[0]?.suggestion).toBe('label');
  });

  it('the budget is length-relative: three edits are too many at eight characters, enough at nine', () => {
    // Both are three edits from their declared key. `descrptn` (8 characters)
    // gets a budget of 2; `dfltValue` (9 characters) gets 3.
    expect(runComparator({ descrptn: 'x' }, declared)[0]?.suggestion).toBeUndefined();
    expect(runComparator({ dfltValue: 'x' }, declared)[0]?.suggestion).toBe('defaultValue');
  });
});

describe('the retired `audit` / `auditTrail` field keys prescribe the field-history model that runs', () => {
  // A field's change values show by default and its off switch is its own
  // `fieldHistory: false` (`resolveFieldHistory`). `trackHistory` on a field
  // only opts a media or JSON type in, so the refusal never names it.
  for (const key of ['audit', 'auditTrail'] as const) {
    const message = (): string => {
      const r = FieldSchema.safeParse({ name: 'amount', type: 'number', [key]: true });
      expect(r.success, `\`${key}\` was not refused`).toBe(false);
      if (r.success) throw new Error('unreachable');
      const issue = r.error.issues.find((i) => i.code === 'unrecognized_keys');
      expect(issue, `\`${key}\` was not refused as an unknown key`).toBeTruthy();
      return issue!.message;
    };

    it(`\`${key}\`: values already show by default, and the field's off switch is named`, () => {
      const m = message();
      expect(m).toContain(
        'Delete the key: a changed field\'s old → new values already show on the record activity timeline by default',
      );
      expect(m).toContain('`fieldHistory: false` is this field\'s off switch');
      expect(m).toContain('`fieldHistory: true` opts a media or structured-JSON field in');
    });

    it(`\`${key}\`: never sends the author to \`trackHistory\``, () => {
      expect(message()).not.toContain('trackHistory');
    });
  }
});
