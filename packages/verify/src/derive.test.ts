// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { Field, FieldType, STANDARD_UNITS, UNIT_DIMENSIONS, isMultiValueField, standardUnitOf } from '@objectstack/spec/data';
// `.js` extension, deliberately: under `moduleResolution: NodeNext` a relative
// import without it does not RESOLVE, so every symbol it names becomes `any` —
// and the type-layer ratchet reads this file (`TEST_DEBT`, via the package's
// tsconfig with the test exclusion lifted). The bare specifier here was
// costing 1 × TS2835 plus one TS7006 per callback parameter in the file.
import { deriveCrudCases, fillRelationalRefs, fixtureBody, laterBy, uniqueFields, vary } from './derive.js';

// Verify writes only to its ephemeral store: an object on an external
// datasource is blocked whatever its write gate says, and the reason names the
// gate's state. The boot-level proof that no write reaches such a datasource is
// `verify.external-datasource-no-writes.test.ts`.
describe('deriveCrudCases — objects on an external datasource are not exercised (ADR-0015)', () => {
  const external = (dsExternal: Record<string, unknown>, objExternal: Record<string, unknown> | undefined) => ({
    datasources: [{ name: 'wh', schemaMode: 'external', external: dsExternal }],
    objects: [
      {
        name: 'wh_order',
        datasource: 'wh',
        ...(objExternal ? { external: objExternal } : {}),
        fields: { amount: { type: 'number' } },
      },
    ],
  });
  const caseOf = (config: any) => deriveCrudCases(config).find((x) => x.object === 'wh_order');

  it('blocks a read-only external object and names it read-only', () => {
    const c = caseOf(external({ allowWrites: false }, { remoteName: 'orders' }));
    expect(c?.blocked).toContain('external datasource "wh" (read-only): not exercised');
    expect(c?.body).toBeUndefined();
  });

  it('blocks when the object opts in but the datasource does not, and names it read-only', () => {
    const c = caseOf(external({ allowWrites: false }, { remoteName: 'orders', writable: true }));
    expect(c?.blocked).toContain('(read-only): not exercised');
  });

  it('blocks a fully write-opted-in external object (datasource + object) and names its gate open', () => {
    const c = caseOf(external({ allowWrites: true }, { remoteName: 'orders', writable: true }));
    expect(c?.blocked).toContain('external datasource "wh" (writes allowed): not exercised');
    expect(c?.body).toBeUndefined();
  });

  it('blocks an object bound to an external datasource by its schemaMode alone', () => {
    const c = caseOf(external({ allowWrites: true }, undefined));
    expect(c?.blocked).toContain('external datasource "wh" (read-only): not exercised');
  });

  // One reader with verify's driver factory (`isManagedDatasource`): a mode
  // spelled only inside `config` or `external` gets the real driver at boot, so
  // derive must withhold its objects too, or verify's rows reach that database.
  it.each([
    ['config', { driver: 'postgres', config: { host: 'wh.internal', schemaMode: 'external' } }],
    ['external', { driver: 'postgres', config: { host: 'wh.internal' }, external: { schemaMode: 'validate-only' } }],
  ])('withholds an object whose datasource spells schemaMode only inside `%s`', (_where, ds) => {
    const c = deriveCrudCases({
      datasources: [{ name: 'wh', ...ds }],
      objects: [{ name: 'wh_order', datasource: 'wh', fields: { amount: { type: 'number' } } }],
    }).find((x) => x.object === 'wh_order');
    expect(c?.blocked).toContain('external datasource "wh" (read-only): not exercised');
    expect(c?.body).toBeUndefined();
  });

  it('a required relation to an external object is blocked too, so nothing is written for it', () => {
    const config = external({ allowWrites: true }, { remoteName: 'orders', writable: true });
    config.objects.push({
      name: 'wh_note',
      fields: { order: { type: 'lookup', reference: 'wh_order', required: true } },
    } as any);
    expect(deriveCrudCases(config).find((x) => x.object === 'wh_note')?.blocked).toContain(
      'required relational target "wh_order"',
    );
  });

  it('a managed object requiring a withheld target says it was withheld on purpose, and why', () => {
    const config = external({ allowWrites: false }, { remoteName: 'orders' });
    config.objects.push(
      { name: 'wh_note', fields: { order: { type: 'lookup', reference: 'wh_order', required: true } } } as any,
      { name: 'wh_reply', fields: { note: { type: 'lookup', reference: 'wh_note', required: true } } } as any,
    );
    const cases = deriveCrudCases(config);
    const note = cases.find((x) => x.object === 'wh_note')?.blocked;
    expect(note).toBe(
      'required relational target "wh_order" is withheld on purpose — external datasource "wh" (read-only): ' +
        'not exercised — verify writes only to its ephemeral store',
    );
    expect(note).not.toContain('not synthesizable');
    // Transitively too: the dependent of a dependent is not called unsynthesizable.
    const reply = cases.find((x) => x.object === 'wh_reply')?.blocked;
    expect(reply).toContain('required relational target "wh_note" is withheld on purpose');
    expect(reply).not.toContain('not synthesizable');
  });

  it('a required target blocked for a field shape keeps the generic sentence', () => {
    const cases = deriveCrudCases({
      objects: [
        { name: 'p', fields: { blob: { type: 'composite', required: true } } },
        { name: 'c', fields: { parent: { type: 'lookup', reference: 'p', required: true } } },
      ],
    });
    expect(cases.find((x) => x.object === 'c')?.blocked).toBe('required relational target "p" is not synthesizable');
  });

  it('leaves managed objects unaffected, including one on a declared managed datasource', () => {
    const config = {
      datasources: [{ name: 'side', schemaMode: 'managed' }],
      objects: [
        { name: 'task', fields: { title: { type: 'text' } } },
        { name: 'side_task', datasource: 'side', fields: { title: { type: 'text' } } },
      ],
    };
    const cases = deriveCrudCases(config);
    expect(cases.find((x) => x.object === 'task')?.blocked).toBeFalsy();
    expect(cases.find((x) => x.object === 'side_task')?.blocked).toBeFalsy();
  });

  // Every managed datasource on an engine the platform ships runs on verify's
  // stand-in, `mongodb` included, so its objects are exercised
  // (`verify.managed-datasource-stand-in.test.ts`), and so is an object that
  // requires one. A managed datasource on a plugin's driver id never reaches
  // derive in a run: `bootStack` refuses that boot before it composes, so
  // derive carries no second gate for it.
  it('exercises objects on managed datasources of every shipped engine, mongodb included', () => {
    const config = {
      datasources: [
        { name: 'pg', driver: 'postgres', schemaMode: 'managed' },
        { name: 'docs', driver: 'mongodb' },
        { name: 'plug', driver: 'acme-plugin-driver', schemaMode: 'managed' },
      ],
      objects: [
        { name: 'pg_task', datasource: 'pg', fields: { title: { type: 'text' } } },
        { name: 'doc_task', datasource: 'docs', fields: { title: { type: 'text' } } },
        { name: 'plug_task', datasource: 'plug', fields: { title: { type: 'text' } } },
        { name: 'doc_note', fields: { doc: { type: 'lookup', reference: 'doc_task', required: true } } },
      ],
    };
    const cases = deriveCrudCases(config);
    for (const object of ['pg_task', 'doc_task', 'plug_task', 'doc_note']) {
      const c = cases.find((x) => x.object === object);
      expect(c?.blocked, object).toBeFalsy();
    }
    expect(cases.find((x) => x.object === 'doc_task')?.body).toHaveProperty('title');
    // The required target is created first and its id threaded in.
    expect(cases.findIndex((x) => x.object === 'doc_task')).toBeLessThan(
      cases.findIndex((x) => x.object === 'doc_note'),
    );
  });
});

/**
 * [#13250] `reference_to` / `referenceTo` are REJECTED aliases of `reference`
 * (#11567 — "one key, one answer"), and this deriver used to read them as
 * accepted fallbacks. It was narrowed (maintainer ruling, 2026-08-30) because
 * its failure mode is a report line rather than a refusal — but the narrowing
 * is only safe if the report says WHY.
 *
 * ## What each half of this suite is for
 *
 * The NARROWING alone would be indistinguishable from a bug: an alias-spelled
 * required relation would become `blocked` with the same generic "has no
 * `reference` target" sentence an object with no relationship metadata at all
 * gets. The operator would read "this object could not be derived" and never
 * learn the cause was a key the platform refuses — one silent seam traded for
 * another (#5262's defect). So every test that pins the narrowing has a
 * partner pinning the REASON, and the reason assertions are written against
 * the sentence's meaning (it names the alias, and names `reference` as what to
 * write instead), not against its punctuation.
 *
 * The alias is genuinely reachable here — `loadConfig()` does not parse, and
 * both a plain-object config and `defineStack(cfg, { strict: false })` carry an
 * unparsed shape into `deriveCrudCases` — so these are not hypothetical
 * fixtures.
 */
describe('deriveCrudCases — rejected `reference` aliases are narrowed AND named (#13250)', () => {
  const withRef = (fieldDef: Record<string, unknown>) => ({
    objects: [
      { name: 'company', fields: { title: { type: 'text' } } },
      { name: 'contact', fields: { company_id: fieldDef } },
    ],
  });

  it('a REQUIRED alias-spelled relation is blocked — the alias no longer derives a target', () => {
    const c = deriveCrudCases(
      withRef({ type: 'lookup', required: true, reference_to: 'company' }),
    ).find((x) => x.object === 'contact');
    expect(c?.blocked).toBeTruthy();
    // ⛔ NOT a relationalRef: the whole point of the narrowing is that the
    // alias stops resolving a target here.
    expect(c?.relationalRefs).toBeUndefined();
  });

  it('…and the block says WHY — it names the alias and names `reference` as the fix', () => {
    const c = deriveCrudCases(
      withRef({ type: 'lookup', required: true, reference_to: 'company' }),
    ).find((x) => x.object === 'contact');
    expect(c?.blocked).toContain('reference_to');
    expect(c?.blocked).toMatch(/rejected alias/i);
    expect(c?.blocked).toContain('company_id');
    // The target the app MEANT is echoed, so the reader can see the rename is
    // mechanical rather than a metadata investigation.
    expect(c?.blocked).toContain('company');
    // ⛔ The load-bearing NEGATIVE: it must not degrade to the generic sentence
    // an object with no relationship metadata at all receives. Without this,
    // narrowing to the generic message would pass every assertion above.
    expect(c?.blocked).not.toMatch(/has no `reference` target/);
  });

  it('`referenceTo` is named too — the alias list is not just the snake_case one', () => {
    const c = deriveCrudCases(
      withRef({ type: 'master_detail', required: true, referenceTo: 'company' }),
    ).find((x) => x.object === 'contact');
    expect(c?.blocked).toContain('referenceTo');
    expect(c?.blocked).toMatch(/rejected alias/i);
  });

  it('an OPTIONAL alias-spelled relation is skipped under its OWN reason, not the generic one', () => {
    const c = deriveCrudCases(
      withRef({ type: 'lookup', reference_to: 'company' }),
    ).find((x) => x.object === 'contact');
    expect(c?.blocked).toBeFalsy();
    const reasons = (c?.skippedFields ?? []).map((s) => s.reason);
    expect(reasons).toContain('relation-rejected-reference-alias:reference_to');
    expect(reasons).not.toContain('relation-missing-reference');
  });

  it('a relation with NO target at all keeps the generic reason — the two findings stay distinct', () => {
    const blocked = deriveCrudCases(
      withRef({ type: 'lookup', required: true }),
    ).find((x) => x.object === 'contact');
    expect(blocked?.blocked).toMatch(/has no `reference` target/);
    expect(blocked?.blocked).not.toMatch(/rejected alias/i);

    const skipped = deriveCrudCases(
      withRef({ type: 'lookup' }),
    ).find((x) => x.object === 'contact');
    expect((skipped?.skippedFields ?? []).map((s) => s.reason)).toContain('relation-missing-reference');
  });

  it('the canonical `reference` still derives a target — the narrowing did not break the live path', () => {
    const c = deriveCrudCases(
      withRef({ type: 'lookup', required: true, reference: 'company' }),
    ).find((x) => x.object === 'contact');
    expect(c?.blocked).toBeFalsy();
    expect(c?.relationalRefs).toEqual([
      { field: 'company_id', target: 'company', required: true, multiple: false },
    ]);
  });

  it('canonical WINS over a stale alias on the same field, and reports nothing', () => {
    const c = deriveCrudCases(
      withRef({ type: 'lookup', required: true, reference: 'company', reference_to: 'stale_legacy' }),
    ).find((x) => x.object === 'contact');
    expect(c?.blocked).toBeFalsy();
    expect(c?.relationalRefs?.[0]?.target).toBe('company');
  });

  it('an EMPTY alias value is not a finding — there is no spelling to rename', () => {
    const c = deriveCrudCases(
      withRef({ type: 'lookup', required: true, reference_to: '' }),
    ).find((x) => x.object === 'contact');
    expect(c?.blocked).toMatch(/has no `reference` target/);
    expect(c?.blocked).not.toMatch(/rejected alias/i);
  });
});

/**
 * [#18550] `relationTarget` must refuse a `reference` carrier it cannot read,
 * rather than degrading it to the generic "has no `reference` target".
 *
 * One of the measured residue sites of ruling letter E item 2 on #18095, and
 * the same argument the #13250 suite above makes for a rejected ALIAS, one step
 * further. That narrowing was only safe because the report says WHY; an
 * UNREADABLE carrier had no such partner, so it fell into the generic sentence
 * an object with no relationship metadata at all receives. The operator would
 * read "this object could not be derived" and never learn the carrier was the
 * reason — one silent seam traded for another (#5262's defect).
 *
 * Absence keeps its answer, and keeps it as a REPORT LINE: `undefined`, `null`
 * and `''` all still derive `null` and still produce the generic reason, which
 * is the thing this deriver is for.
 */
describe('deriveCrudCases — an UNREADABLE `reference` carrier is refused (#18550)', () => {
  const withRef = (fieldDef: Record<string, unknown>) => ({
    objects: [
      { name: 'company', fields: { title: { type: 'text' } } },
      { name: 'contact', fields: { company_id: fieldDef } },
    ],
  });

  it('control: the canonical STRING carrier still derives its target', () => {
    const c = deriveCrudCases(
      withRef({ type: 'lookup', required: true, reference: 'company' }),
    ).find((x) => x.object === 'contact');
    expect(c?.blocked).toBeFalsy();
  });

  it('an OBJECT-valued carrier REFUSES — ⛔ not a generic "has no `reference` target" block', () => {
    const run = () => deriveCrudCases(withRef({ type: 'lookup', required: true, reference: { object: 'company' } }));
    expect(run).toThrow(TypeError);
    expect(run).toThrow(/verify deriveCrudCases relationTarget/);
    expect(run).toThrow(/`reference` is an object/);
    expect(run).toThrow(/FieldSchema declares it as an optional STRING/);
  });

  it('an ARRAY-valued carrier refuses too, naming the shape it found', () => {
    expect(() => deriveCrudCases(withRef({ type: 'lookup', required: true, reference: ['company', 'firm'] })))
      .toThrow(/`reference` is an array \(length 2\)/);
  });

  it.each([
    ['undefined (the key omitted)', {}],
    ['null (`StrictField` declares it nullable)', { reference: null }],
    ["'' (names no object)", { reference: '' }],
  ])('absence stays a REPORT LINE, never a throw: %s', (_label, carrier) => {
    const blocked = deriveCrudCases(
      withRef({ type: 'lookup', required: true, ...carrier }),
    ).find((x) => x.object === 'contact');
    expect(blocked?.blocked).toMatch(/has no `reference` target/);
    expect(blocked?.blocked).not.toMatch(/rejected alias/i);
  });
});

/**
 * [#21509] A sample is written in the shape the field is STORED in, and that
 * shape has exactly one answer: `@objectstack/spec`'s `isMultiValueField`, the
 * predicate the engine, `driver-sql` and `os generate migration` all store by.
 *
 * The `select` / `radio` arm used to write one scalar option code and compare
 * it `equal` whatever the field declared. A `select` declared `multiple: true`
 * is stored and served as a LIST, so it read back `[code]` and `os verify`
 * reported a fidelity gap the engine does not have — the shipped
 * `examples/app-todo` (`todo_task.tags`) failed on exactly that.
 */
describe('deriveCrudCases — a sample takes the shape the field is STORED in (#21509)', () => {
  const OPTIONS = [
    { label: 'Important', value: 'important' },
    { label: 'Quick Win', value: 'quick_win' },
  ];
  const caseFor = (field: Record<string, unknown>) =>
    deriveCrudCases({
      objects: [
        { name: 'company', fields: { title: { type: 'text' } } },
        { name: 'probe', fields: { f: field } },
      ],
    }).find((x) => x.object === 'probe');

  it('a `select` declared `multiple: true` is written as a list and compared as a set', () => {
    // Built with the spec's own builder — the way `examples/app-todo` authors
    // `todo_task.tags` — rather than a hand-written literal.
    const c = caseFor(Field.select({ label: 'Tags', multiple: true, options: OPTIONS }));
    expect(c?.body?.f).toEqual(['important']);
    expect(c?.asserts).toEqual([{ field: 'f', type: 'select', value: ['important'], kind: 'set' }]);
  });

  it.each([
    ['omitted', {}],
    ['false', { multiple: false }],
  ])('control: a single-valued `select` (`multiple` %s) keeps one scalar code and `equal`', (_label, flag) => {
    const c = caseFor(Field.select({ label: 'Priority', options: OPTIONS, ...flag }));
    expect(c?.body?.f).toBe('important');
    expect(c?.asserts).toEqual([{ field: 'f', type: 'select', value: 'important', kind: 'equal' }]);
  });

  /**
   * The claim's enumeration, made mechanical: over EVERY `FieldType` the spec
   * declares, with the flag and without it, whatever the derivation writes is
   * a list exactly when `isMultiValueField` says the field is stored as one —
   * scalar samples and relational refs alike. The loop is driven by the spec's
   * own enum, so a type added there is judged here without an edit.
   */
  it('over every FieldType × `multiple`, the written shape IS `isMultiValueField`', () => {
    const judged: string[] = [];
    const listWritten = new Set<string>();
    for (const type of FieldType.options) {
      for (const multiple of [true, false]) {
        const at = `${type} multiple=${multiple}`;
        const stored = isMultiValueField({ type, multiple });
        const c = caseFor({ type, multiple, options: OPTIONS, reference: 'company' });
        expect(c?.blocked, at).toBeFalsy();

        const ref = c?.relationalRefs?.find((r) => r.field === 'f');
        if (ref) {
          expect(ref.multiple, at).toBe(stored);
        } else if (c?.body && 'f' in c.body) {
          expect(Array.isArray(c.body.f), at).toBe(stored);
          const a = c.asserts?.find((x) => x.field === 'f');
          if (a) expect(a.kind === 'set', at).toBe(stored);
        } else {
          continue; // not written at all (computed / structured / media / no synth) — no shape to judge
        }
        judged.push(at);
        if (stored) listWritten.add(type);
      }
    }
    // Non-vacuity: the loop must actually have judged the multi-valued writers,
    // or every assertion above could pass over a derivation that writes nothing.
    expect([...listWritten]).toEqual(
      expect.arrayContaining(['select', 'radio', 'multiselect', 'checkboxes', 'tags', 'lookup']),
    );
    // …and the single-valued side: a flag the predicate does not honour (a
    // `text`, a `master_detail`) is judged as the scalar it is stored as.
    expect(judged).toEqual(
      expect.arrayContaining(['select multiple=false', 'text multiple=true', 'master_detail multiple=true']),
    );
  });
});

/**
 * The fixture helpers four proof families share (delete-behavior,
 * unique-scope, parent-write-reach, dashboard-window). Each family used to
 * carry a private copy; one implementation now serves all four, so these pins
 * hold the values a family writes, not only that the helpers run.
 */
describe('the fixture helpers the proof families share', () => {
  it('laterBy moves a date or a datetime by days, in the spelling it came in, and leaves anything else alone', () => {
    expect(laterBy('2026-10-13', 2)).toBe('2026-10-15');
    expect(laterBy('2026-02-28', 1)).toBe('2026-03-01');
    expect(laterBy('2026-10-13T12:00:00.000Z', 1)).toBe('2026-10-14T12:00:00.000Z');
    expect(laterBy('2026-10-13T23:59:59Z', 1)).toBe('2026-10-14T23:59:59.000Z');
    expect(laterBy('2026-10-13', 0)).toBe('2026-10-13');
    expect(laterBy('not a date', 3)).toBe('not a date');
    for (const v of [null, undefined, 42, true]) expect(laterBy(v, 3)).toBe(v);
  });

  it("vary marks a string with the family's own tag, so each family keeps the values it writes", () => {
    expect(vary('Acme', 3, 'u')).toBe('Acme-u3');
    expect(vary('Acme', 3, 'p')).toBe('Acme-p3');
    expect(vary('Acme', 3, 'w')).toBe('Acme-w3');
    expect(vary('ada@example.com', 2, 'u')).toBe('ada-u2@example.com');
    expect(vary('ada@example.com', 2, 'w')).toBe('ada-w2@example.com');
    expect(vary('https://example.com/', 1, 'p')).toBe('https://example.com/p1');
    expect(vary('https://example.com', 1, 'w')).toBe('https://example.com/w1');
    // A number, a date and a phone number take `k` alone, whatever the tag.
    expect(vary(10, 3, 'u')).toBe(13);
    expect(vary('2026-10-13', 2, 'p')).toBe('2026-10-15');
    expect(vary('+15551234', 4, 'w')).toBe('+155512344');
  });

  it('uniqueFields names every field a unique scope or a unique index covers, and nothing else', () => {
    const def = {
      fields: {
        code: { type: 'text', unique: true },
        email: { type: 'email', unique: 'organization' },
        nick: { type: 'text', unique: false },
        plain: { type: 'text' },
      },
      indexes: [{ fields: ['region', 'number'], unique: true }, { fields: ['plain'] }],
    };
    expect([...uniqueFields(def)]).toEqual(['code', 'email', 'region', 'number']);
    expect([...uniqueFields({})]).toEqual([]);
    expect([...uniqueFields(undefined)]).toEqual([]);
  });

  it('fixtureBody keeps the required fields, staggers the dates and varies the unique values with the tag', () => {
    const def = {
      fields: {
        name: { type: 'text', required: true, unique: true },
        starts_on: { type: 'date', required: true },
        ends_at: { type: 'datetime', required: true },
        email: { type: 'email', required: true, unique: 'organization' },
        note: { type: 'text' },
        missing: { type: 'text', required: true },
      },
    };
    const body = { name: 'Acme', starts_on: '2026-10-13', ends_at: '2026-10-13T12:00:00.000Z', email: 'ada@example.com', note: 'n' };
    expect(fixtureBody(body, def, 4, 'u')).toEqual({
      name: 'Acme-u4',
      starts_on: '2026-10-13',
      ends_at: '2026-10-14T12:00:00.000Z',
      email: 'ada-u4@example.com',
    });
    expect(fixtureBody(body, def, 4, 'w', true)).toEqual({
      name: 'Acme-w4',
      starts_on: '2026-10-13',
      ends_at: '2026-10-14T12:00:00.000Z',
      email: 'ada-w4@example.com',
      note: 'n',
    });
  });
});

// The engine admits a standard unit code, or the organization's own unit, and
// nothing else in two kinds of text field (ADR-0158 U4, U5). The proof that it
// admits what is derived here is `verify.unit-code.test.ts`.
describe('deriveCrudCases: a text field that holds a unit code takes a standard code (ADR-0158 U5)', () => {
  const caseOf = (fields: Record<string, unknown>) => deriveCrudCases({ objects: [{ name: 'uc_row', fields }] })[0]!;
  const code = (more: Record<string, unknown> = {}, unitDimension?: string) => ({
    type: 'text', ...more, unitConfig: { unitMode: 'code', ...(unitDimension ? { unitDimension } : {}) },
  });
  const quantity = (unitField: string, unitDimension?: string, more: Record<string, unknown> = {}) => ({
    type: 'number', ...more, unitConfig: { unitMode: 'record', unitField, ...(unitDimension ? { unitDimension } : {}) },
  });
  const skips = (fields: Record<string, unknown>) => Object.fromEntries(caseOf(fields).skippedFields!.map((s) => [s.name, s.reason]));

  it('writes the piece into both kinds of field when no dimension is declared, and leaves other text alone', () => {
    expect(caseOf({ unit: code() }).body).toEqual({ unit: 'H87' });
    expect(caseOf({ qty: quantity('uom'), uom: { type: 'text' }, note: { type: 'text' } }).body)
      .toEqual({ qty: 7, uom: 'H87', note: 'verify-sample' });
    // A `fixed` quantity names no field.
    expect(caseOf({ qty: { type: 'number', unitConfig: { unitMode: 'fixed', unit: 'KGM' } }, uom: { type: 'text' } }).body)
      .toEqual({ qty: 7, uom: 'verify-sample' });
  });

  it.each(UNIT_DIMENSIONS)('writes a %s unit when that dimension is declared on either kind', (dimension) => {
    const onField = caseOf({ unit: code({}, dimension) }).body!.unit;
    const onQuantity = caseOf({ uom: { type: 'text' }, qty: quantity('uom', dimension) }).body!.uom;
    expect(standardUnitOf(onField)?.dimension).toBe(dimension);
    expect(onQuantity).toBe(onField);
  });

  it('the declaration order decides nothing, and one dimensioned quantity among several is enough', () => {
    const uom = { type: 'text', required: true };
    expect(caseOf({ uom, qty: quantity('uom', 'mass') }).body).toEqual({ uom: 'KGM', qty: 7 });
    expect(caseOf({ qty: quantity('uom', 'mass'), uom }).body).toEqual({ uom: 'KGM', qty: 7 });
    expect(caseOf({ gross: quantity('uom'), uom, net: quantity('uom', 'mass') }).body).toEqual({ gross: 7, uom: 'KGM', net: 7 });
  });

  it('two dimensions for one field: blocked when the field or a quantity is required, and the reason names both', () => {
    const dims = { weight: quantity('uom', 'mass'), size: quantity('uom', 'length') };
    expect(caseOf({ uom: { type: 'text', required: true }, ...dims }).blocked).toBe(
      'required field "uom": no standard unit code satisfies the `unitDimension` declared for "uom" (mass, length)',
    );
    expect(caseOf({ uom: { type: 'text' }, ...dims, count: quantity('uom', undefined, { required: true }) }).blocked).toBe(
      'required field "count": no standard unit code satisfies the `unitDimension` declared for "uom" (mass, length)',
    );
  });

  it('…and skipped when all are optional: the quantities too, since a quantity beside a blank code is refused', () => {
    const fields = { uom: { type: 'text' }, weight: quantity('uom', 'mass'), size: quantity('uom', 'length'), note: { type: 'text' } };
    expect(caseOf(fields).body).toEqual({ note: 'verify-sample' });
    const reason = 'unit-code-unsatisfiable-dimension:mass, length';
    expect(skips(fields)).toEqual({ uom: reason, weight: reason, size: reason });
    // A dimension the standard table does not know is satisfied by no code either.
    expect(skips({ unit: code({}, 'luminance') })).toEqual({ unit: 'unit-code-unsatisfiable-dimension:luminance' });
  });

  it('the assert does not call the field plain text, so no family picks it to overwrite', () => {
    expect(caseOf({ unit: code(), note: { type: 'text' } }).asserts).toEqual([
      { field: 'unit', type: 'unit-code', value: 'H87', kind: 'equal' },
      { field: 'note', type: 'text', value: 'verify-sample', kind: 'equal' },
    ]);
  });

  it('fixtureBody gives a unique unit code distinct codes of its own dimension, whichever kind it is', () => {
    const of = (fields: Record<string, any>, n: number) => fixtureBody(caseOf(fields).body!, { fields }, n, 'u');
    const spread = (fields: Record<string, any>, name: string, count: number) =>
      new Set(Array.from({ length: count }, (_, n) => of(fields, n + 1)[name]));
    const all = Object.keys(STANDARD_UNITS);
    expect(spread({ unit: code({ required: true, unique: true }) }, 'unit', all.length)).toEqual(new Set(all));
    // `count` holds the piece too: its codes are read from the field, not from the sample.
    const pieces = new Set(all.filter((c) => standardUnitOf(c)!.dimension === 'count'));
    expect(spread({ unit: code({ required: true, unique: true }, 'count') }, 'unit', 12)).toEqual(pieces);
    expect(spread({ uom: { type: 'text', required: true, unique: true }, qty: quantity('uom', 'count') }, 'uom', 12)).toEqual(pieces);
  });

  it('fixtureBody keeps an optional unit code beside the required quantity that points at it', () => {
    const fields = { uom: { type: 'text' }, qty: quantity('uom', 'mass', { required: true }), note: { type: 'text' } };
    expect(fixtureBody(caseOf(fields).body!, { fields }, 1, 'u')).toEqual({ uom: 'KGM', qty: 7 });
    const optional = { ...fields, qty: quantity('uom', 'mass') };
    expect(fixtureBody(caseOf(optional).body!, { fields: optional }, 1, 'u')).toEqual({});
  });
});

// The proof that the engine admits what is derived here is
// `verify.required-user-field-44232.test.ts`.
describe('deriveCrudCases: a reference to a user, and a field required only in one state (#44232)', () => {
  const OPEN = "record.status == 'open'";
  const status = { type: 'select', required: true, options: [{ label: 'Open', value: 'open' }, { label: 'Closed', value: 'closed' }] };
  const title = { type: 'text' };
  const derive = (objects: Record<string, Record<string, unknown>>) =>
    deriveCrudCases({ objects: Object.entries(objects).map(([name, fields]) => ({ name, fields })) });
  const caseOf = (fields: Record<string, unknown>) => derive({ rq_row: fields })[0]!;
  const toUser = (field: string, multiple = false) => ({ field, target: 'sys_user', required: true, multiple });

  it.each([
    ['a user', { type: 'user', required: true }, false],
    ['several users', { type: 'user', required: true, multiple: true }, true],
    ['a lookup to sys_user', { type: 'lookup', required: true, reference: 'sys_user' }, false],
  ])('%s, required, is a reference the caller fills, and blocks nothing', (_what, field, multiple) => {
    const c = caseOf({ title, holder: field });
    expect(c.blocked).toBeUndefined();
    expect(c.relationalRefs).toEqual([toUser('holder', multiple)]);
    expect(fillRelationalRefs(c, new Map([['sys_user', 'u1']])).body).toEqual({ title: 'verify-sample', holder: multiple ? ['u1'] : 'u1' });
    expect(fillRelationalRefs(c, new Map()).missing).toContain('sys_user');
  });

  it('the field is filled when it is named `owner`, and a column the platform owns is not', () => {
    expect(caseOf({ title, owner: { type: 'user', required: true } }).relationalRefs).toEqual([toUser('owner')]);
    expect(caseOf({ title, created_by: { type: 'user', required: true } }).relationalRefs).toBeUndefined();
    expect(caseOf({ title, owner: { type: 'user', required: true, readonly: true } }).relationalRefs).toBeUndefined();
  });

  it('an object that requires one that requires a user is derived after it', () => {
    const cases = derive({
      rq_note: { task: { type: 'lookup', required: true, reference: 'rq_task' } },
      rq_task: { holder: { type: 'user', required: true } },
    });
    expect(cases.map((c) => [c.object, c.blocked])).toEqual([['rq_task', undefined], ['rq_note', undefined]]);
  });

  it('an optional user is left out, and said to be', () => {
    const c = caseOf({ title, holder: { type: 'user' }, host: { type: 'lookup', reference: 'sys_user' } });
    expect(c.relationalRefs).toBeUndefined();
    expect(c.skippedFields?.map((s) => [s.name, s.reason])).toEqual([['holder', 'no-synth'], ['host', 'relation-target-external:sys_user']]);
  });

  it("a user whose requiredWhen holds on the sample is required, one whose condition does not is left out", () => {
    const c = caseOf({ status, a: { type: 'user', requiredWhen: OPEN }, b: { type: 'user', requiredWhen: "record.status == 'closed'" } });
    expect(c.relationalRefs).toEqual([toUser('a')]);
    expect(c.skippedFields?.map((s) => s.name)).toEqual(['b']);
  });

  it('a condition is judged with the fields other conditions filled, and with the literal defaults the engine adds', () => {
    expect(caseOf({ status, a: { type: 'user', requiredWhen: OPEN }, b: { type: 'user', requiredWhen: 'record.a != null' } }).relationalRefs)
      .toEqual([toUser('a'), toUser('b')]);
    const byDefault = { photo_kind: { type: 'image', defaultValue: 'x' }, a: { type: 'user', requiredWhen: "record.photo_kind == 'x'" } };
    expect(caseOf(byDefault).relationalRefs).toEqual([toUser('a')]);
    // The engine fills this one itself.
    expect(caseOf({ status, a: { type: 'user', requiredWhen: OPEN, defaultValue: 'u9' } }).relationalRefs).toBeUndefined();
  });

  it('a lookup whose requiredWhen holds puts its target first; one that cannot come first stays optional and blocks nothing', () => {
    const zone = (more: Record<string, unknown> = {}) => ({ type: 'lookup', reference: 'rq_zone', requiredWhen: OPEN, ...more });
    const order = (objects: Record<string, Record<string, unknown>>) =>
      derive(objects).map((c) => [c.object, c.blocked, (c.relationalRefs ?? []).map((r) => r.required)]);
    expect(order({ rq_claim: { status, zone: zone() }, rq_zone: { title } }))
      .toEqual([['rq_zone', undefined, []], ['rq_claim', undefined, [true]]]);
    // The target waits for this object, or is this object.
    expect(order({ rq_claim: { status, zone: zone() }, rq_zone: { claim: { type: 'lookup', reference: 'rq_claim', required: true } } }))
      .toEqual([['rq_claim', undefined, [false]], ['rq_zone', undefined, [true]]]);
    expect(order({ rq_zone: { status, zone: zone() } })).toEqual([['rq_zone', undefined, [false]]]);
    // The target cannot be created at all.
    expect(order({ rq_claim: { status, zone: zone() }, rq_zone: { photo: { type: 'image', required: true } } })[0])
      .toEqual(['rq_claim', undefined, [false]]);
  });

  it('a field of a declared value domain holds one of its members, and is not called plain text', () => {
    const of = (valueDomain: string) => caseOf({ code: { type: 'text', valueDomain } });
    expect(of('iso_4217_currency').body).toEqual({ code: 'USD' });
    expect(of('iso_3166_alpha2').body).toEqual({ code: 'US' });
    expect(of('iana_time_zone').body).toEqual({ code: 'UTC' });
    expect(of('iso_4217_currency').asserts).toEqual([{ field: 'code', type: 'value-domain', value: 'USD', kind: 'equal' }]);
    expect(caseOf({ code: { type: 'text' } }).asserts).toEqual([{ field: 'code', type: 'text', value: 'verify-sample', kind: 'equal' }]);
  });

  it('the smallest record carries a field whose condition holds on it, and no other optional field', () => {
    const fields = { status, note: { type: 'text', requiredWhen: OPEN }, other: { type: 'text', requiredWhen: "record.status == 'closed'" }, more: title };
    expect(fixtureBody(caseOf(fields).body!, { fields }, 1, 'u')).toEqual({ status: 'open', note: 'verify-sample' });
    // A condition that reads a field the smallest record does not hold is judged on that record.
    const unheld = { more: title, note: { type: 'text', requiredWhen: "record.more == 'verify-sample'" } };
    expect(fixtureBody(caseOf(unheld).body!, { fields: unheld }, 1, 'u')).toEqual({});
  });

  it('…and the unit code beside a quantity it carries for that reason', () => {
    const fields = {
      status, uom: { type: 'text' },
      weight: { type: 'number', requiredWhen: OPEN, unitConfig: { unitMode: 'record', unitField: 'uom', unitDimension: 'mass' } },
    };
    expect(fixtureBody(caseOf(fields).body!, { fields }, 1, 'u')).toEqual({ status: 'open', uom: 'KGM', weight: 7 });
  });
});
