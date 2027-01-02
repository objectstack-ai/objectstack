import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import {
  FieldSchema,
  FieldType,
  SelectOptionSchema,
  CurrencyConfigSchema,
  Field,
  BOUNDED_STRING_FIELD_TYPES,
  VALUE_DOMAIN_FIELD_TYPES,
  summaryFunctionReadsField,
  LookupFilterRecordReferenceSchema,
  type SelectOption,
  type CurrencyConfig,
} from './field.zod';
import { fieldForm } from './field.metadata-form';
import { parseFilterAST } from './filter.zod';
import { ObjectSchema } from './object.zod';
import { FormSelectOptionSchema } from '../ui/view.zod';
import { SnakeCaseIdentifierSchema, SystemIdentifierSchema } from '../shared/identifiers.zod';
import { MULTI_CAPABLE_TYPES, MULTI_OPTION_TYPES, isMultiValueField } from './field-value.zod';
import { fieldSchemaAliases } from './field-key-aliases';

describe('FieldType', () => {
  it('should accept valid field types', () => {
    const validTypes = [
      'text', 'textarea', 'email', 'url', 'phone', 'password',
      'markdown', 'html', 'richtext',
      'number', 'currency', 'percent',
      'date', 'datetime', 'time',
      'boolean',
      'select',
      'lookup', 'master_detail',
      'image', 'file', 'avatar',
      'formula', 'summary', 'autonumber',
      'location', 'address', 'code', 'color', 'rating', 'slider', 'signature', 'qrcode', 'vector'
    ];

    validTypes.forEach(type => {
      expect(() => FieldType.parse(type)).not.toThrow();
    });
  });

  it('should reject invalid field types', () => {
    expect(() => FieldType.parse('invalid')).toThrow();
    expect(() => FieldType.parse('text_area')).toThrow();
    expect(() => FieldType.parse('')).toThrow();
  });
});

describe('SelectOptionSchema', () => {
  it('should accept valid select option', () => {
    const validOption: SelectOption = {
      label: 'Active',
      value: 'active',
    };

    expect(() => SelectOptionSchema.parse(validOption)).not.toThrow();
  });

  it('should accept select option with all fields', () => {
    const fullOption: SelectOption = {
      label: 'High Priority',
      value: 'high',
      color: '#FF0000',
      default: true,
    };

    expect(() => SelectOptionSchema.parse(fullOption)).not.toThrow();
  });

  it('should reject option without required fields', () => {
    expect(() => SelectOptionSchema.parse({ label: 'Test' })).toThrow();
    expect(() => SelectOptionSchema.parse({ value: 'test' })).toThrow();
  });
});

describe('CurrencyConfigSchema', () => {
  it('should accept valid currency config with all fields', () => {
    const validConfig: CurrencyConfig = {
      currencyMode: 'dynamic',
      defaultCurrency: 'USD',
    };

    expect(() => CurrencyConfigSchema.parse(validConfig)).not.toThrow();
  });

  it('should apply the mode default — and materialize no decimal-places key and no currency code', () => {
    const config = CurrencyConfigSchema.parse({});

    // Byte-exact: the removed `.overwrite()` used to bake `precision: 2` in
    // front of the keys, and the removed `.default('CNY')` (#27157) a code.
    expect(JSON.stringify(config)).toBe('{"currencyMode":"dynamic"}');
  });

  it('refuses `precision` at EVERY value, in range or not: the key was removed, not re-bounded', () => {
    // Before #19992: 0..10 parsed, and -1 / 11 / 15 / 1.5 were refused by the
    // key's own number bounds (too_small / too_big / invalid_type). Now the
    // key is not on the shape, so every value is refused the same way — as an
    // unrecognized key carrying the removal prescription, never a range error.
    for (const precision of [0, 2, 4, 8, 10, -1, 11, 15, 1.5]) {
      const result = CurrencyConfigSchema.safeParse({ precision });
      expect(result.success, `precision: ${precision}`).toBe(false);
      const issues = result.error!.issues;
      expect(issues).toHaveLength(1);
      expect(issues[0]!.code).toBe('unrecognized_keys');
      expect(issues[0]!.path).toEqual([]);
      expect((issues[0] as { keys?: string[] }).keys).toEqual(['precision']);
      expect(issues[0]!.message).toContain(
        '`currencyConfig.precision` was removed in @objectstack/spec 17.5.0 (ADR-0049 enforce-or-remove)',
      );
    }
  });

  it('should accept both currency modes', () => {
    expect(() => CurrencyConfigSchema.parse({ currencyMode: 'dynamic' })).not.toThrow();
    expect(() => CurrencyConfigSchema.parse({ currencyMode: 'fixed', defaultCurrency: 'USD' })).not.toThrow();
  });

  it('should reject invalid currency modes', () => {
    expect(() => CurrencyConfigSchema.parse({ currencyMode: 'invalid' })).toThrow();
  });

  it('should enforce 3-character currency codes', () => {
    const validCodes = ['USD', 'CNY', 'EUR', 'GBP', 'JPY'];
    
    validCodes.forEach(code => {
      expect(() => CurrencyConfigSchema.parse({ defaultCurrency: code })).not.toThrow();
    });
  });

  it('should reject invalid currency code lengths', () => {
    const invalidCodes = ['US', 'USDD', 'C', ''];
    
    invalidCodes.forEach(code => {
      expect(() => CurrencyConfigSchema.parse({ defaultCurrency: code })).toThrow();
    });
  });
});

// ===========================================================================
// #8163 — field-level `currency` is rejected with no pointer to the
// declarable nested form (`currencyConfig.defaultCurrency`, under
// `currencyMode: 'fixed'` — the only mode that reads it). Same
// `unrecognized_keys`-probing pattern as
// `shared/visible-when-alias-guidance.test.ts`: this is prose (`guidance`),
// not a rename (`aliases`) — the target is a NESTED key a flat rename cannot
// express — and acceptance is byte-identical: `currency` was rejected before
// this card and stays rejected after it.
// ===========================================================================

/** The `unrecognized_keys` message for `value`, or a loud test failure. */
function unrecognizedKeyMessage(value: unknown): string {
  const r = FieldSchema.safeParse(value);
  expect(r.success, `expected REJECTION, got a successful parse of ${JSON.stringify(value)}`).toBe(false);
  const issues = (r as { success: false; error: { issues: Array<{ code?: string; message?: string }> } }).error.issues;
  const hit = issues.find((i) => i.code === 'unrecognized_keys');
  expect(hit, `no \`unrecognized_keys\` issue in ${JSON.stringify(issues)}`).toBeDefined();
  return hit?.message ?? '';
}

describe('FieldSchema — field-level `currency` key guidance, naming `currencyConfig.defaultCurrency`', () => {
  const FIELD = { name: 'amount', label: 'Amount', type: 'currency' } as const;

  it('`currency` stays rejected — a prescription is not an acceptance', () => {
    expect(FieldSchema.safeParse({ ...FIELD, currency: 'JPY' }).success).toBe(false);
  });

  it('names the declarable nested form, `currencyConfig` / `defaultCurrency`', () => {
    const m = unrecognizedKeyMessage({ ...FIELD, currency: 'JPY' });
    expect(m).toContain('`currency` is not a field key');
    expect(m).toContain('currencyConfig');
    expect(m).toContain('defaultCurrency');
    // The claim the prose makes is real — the nested form it names really parses.
    expect(
      FieldSchema.safeParse({
        ...FIELD,
        currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'JPY' },
      }).success,
    ).toBe(true);
  });

  it('is prose, not a rename — no `Did you mean` for `currency` (the target is a nested key)', () => {
    const m = unrecognizedKeyMessage({ ...FIELD, currency: 'JPY' });
    expect(m).not.toContain('Did you mean');
  });

  it('a sibling unknown key does NOT get the currency prescription (anti-vacuity)', () => {
    const m = unrecognizedKeyMessage({ ...FIELD, totallyBogusKey: true });
    expect(m).not.toContain('currencyConfig');
    expect(m).not.toContain('defaultCurrency');
  });
});

// objectstack#36615 — the `tracked` answer names the switch a field's change
// history has today (`fieldHistory`), not `trackHistory: true`, which turns
// nothing on for most field types since field history became on by default.
describe('FieldSchema — field-level `tracked` key guidance, naming `fieldHistory`', () => {
  const FIELD = { name: 'notes', label: 'Notes', type: 'textarea' } as const;

  it('`tracked` stays rejected and names `fieldHistory`, whose off form really parses', () => {
    const m = unrecognizedKeyMessage({ ...FIELD, tracked: true });
    expect(m).toContain('`tracked` is not a field key');
    expect(m).toContain('fieldHistory: false');
    expect(m).not.toContain('trackHistory: true');
    expect(FieldSchema.safeParse({ ...FIELD, fieldHistory: false }).success).toBe(true);
  });

  it('a sibling unknown key does NOT get the field-history prescription (anti-vacuity)', () => {
    const m = unrecognizedKeyMessage({ ...FIELD, totallyBogusKey: true });
    expect(m).not.toContain('fieldHistory');
  });

  // `trackChanges` / `feedTracked` used to rename onto `trackHistory`, whose
  // `false` turns nothing off; they now take `tracked`'s answer.
  for (const key of ['trackChanges', 'feedTracked'] as const) {
    it(`\`${key}\` stays rejected with the \`fieldHistory\` answer, not a rename to \`trackHistory\``, () => {
      const m = unrecognizedKeyMessage({ ...FIELD, [key]: false });
      expect(m).toContain(`\`${key}\` is not a field key`);
      expect(m).toContain('Write `fieldHistory: false` to turn them off for this field');
      expect(m).toContain('`enable.fieldHistory: false` on the object');
      expect(m).not.toContain('trackHistory');
    });

    it(`\`${key}\` is no longer a rename row onto \`trackHistory\``, () => {
      expect(fieldSchemaAliases()).not.toHaveProperty(key);
    });
  }
});

describe('FieldSchema', () => {
  describe('Basic Field Properties', () => {
    it('should accept valid field with minimal properties', () => {
      const validField: Field = {
        name: 'first_name',
        label: 'First Name',
        type: 'text',
      };

      const result = FieldSchema.safeParse(validField);
      expect(result.success).toBe(true);
    });

    it('should enforce snake_case for field name', () => {
      const validNames = ['first_name', 'user_id', 'created_at', '_private'];
      validNames.forEach(name => {
        expect(() => FieldSchema.parse({ name, label: 'Test', type: 'text' })).not.toThrow();
      });

      const invalidNames = ['firstName', 'First-Name', '123name', 'name-field'];
      invalidNames.forEach(name => {
        expect(() => FieldSchema.parse({ name, label: 'Test', type: 'text' })).toThrow();
      });
    });

    it('should apply default values correctly', () => {
      const field = {
        name: 'test_field',
        label: 'Test',
        type: 'text' as const,
      };

      const result = FieldSchema.parse(field);
      expect(result.required).toBe(false);
      expect(result.multiple).toBe(false);
      expect(result.unique).toBe(false);
      expect(result.hidden).toBe(false);
      expect(result.readonly).toBe(false);
      expect(result.externalId).toBe(false);
    });
  });

  describe('Text Field Constraints', () => {
    it('should accept text field with length constraints', () => {
      const textField: Field = {
        name: 'username',
        label: 'Username',
        type: 'text',
        maxLength: 50,
        minLength: 3,
      };

      expect(() => FieldSchema.parse(textField)).not.toThrow();
    });
  });

  describe('Number Field Constraints', () => {
    it('should accept number field with precision and scale', () => {
      // `type: 'number'`, as the title says: this fixture spelled `currency`
      // until `scale` was retired from the currency type (refused at parse —
      // pinned in field-currency-scale-refused.test.ts).
      const numberField: Field = {
        name: 'amount',
        label: 'Amount',
        type: 'number',
        precision: 10,
        scale: 2,
        min: 0,
        max: 999999.99,
      };

      expect(() => FieldSchema.parse(numberField)).not.toThrow();
    });

    /**
     * #8321 — `scale`/`precision` are digit COUNTS, so a non-integer or
     * negative declaration has no defined meaning. #7501's write-time
     * enforcement deliberately leaves a malformed declaration UNENFORCED
     * (inventing floor/round semantics would be PD #12 guessing), which made
     * `scale: 2.5` silently inert. The producer now refuses it at parse
     * (ADR-0078 declared=enforced; `z.number().int().min(0)`).
     */
    describe('malformed scale/precision declarations are refused at authoring', () => {
      const cases: Array<[key: 'scale' | 'precision', value: number, code: string]> = [
        ['scale', 2.5, 'invalid_type'], // the issue repro: non-integer count
        ['scale', -1, 'too_small'],
        ['precision', 2.5, 'invalid_type'],
        ['precision', -1, 'too_small'],
      ];
      for (const [key, value, code] of cases) {
        it(`refuses ${key}: ${value} with a ${code} issue at [${key}]`, () => {
          const result = FieldSchema.safeParse({
            name: 'work_hours', label: 'Work Hours', type: 'number', [key]: value,
          });
          expect(result.success).toBe(false);
          if (!result.success) {
            const issue = result.error.issues.find((i) => i.path[0] === key);
            expect(issue?.code).toBe(code);
            // Message substance, not just a throw: the refusal names what a
            // legal value looks like (int / >=0 for `scale`; a positive
            // integer for `precision`, whose lower bound is 1 since #39173),
            // so an AI author can fix it.
            const legalShape = code === 'invalid_type' ? /expected int/ : key === 'precision' ? /positive integer/ : />=0/;
            expect(issue?.message).toMatch(legalShape);
          }
        });
      }

      it('every legal declaration still parses byte-identically (`scale: 0`, positive integers, absent)', () => {
        // `precision: 0` left this list with #39173: a total digit count of 0
        // admits only the value 0, so it is refused (pinned in the #39173
        // describe at the end of this file).
        for (const legal of [
          { scale: 0 },
          { scale: 2 },
          { precision: 18, scale: 2 },
          { precision: 1 },
          {}, // neither declared — no new default appears
        ]) {
          const input = { name: 'amount', label: 'Amount', type: 'number' as const, ...legal };
          const result = FieldSchema.safeParse(input);
          expect(result.success).toBe(true);
          if (result.success) {
            // Byte-identical on this surface: the declared counts round-trip
            // unchanged and absence stays absence.
            expect(result.data.scale).toBe((legal as { scale?: number }).scale);
            expect(result.data.precision).toBe((legal as { precision?: number }).precision);
          }
        }
      });

      it('does NOT reach under currencyConfig — whose decimal-places spellings are refused as unknown keys there', () => {
        // This card judges the FIELD-level digit counts. `currencyConfig` has
        // its own answer, and since #19992 it is a refusal, not a bound: its
        // `precision` was removed and its `scale` / `decimals` spellings (once
        // aliases pointing at it) are refused with the same prescription. A
        // well-formed `10` is refused exactly like a malformed one would be —
        // as an unknown key, never by Field.precision/scale's number contract.
        const cases: Array<[key: 'precision' | 'scale' | 'decimals', lead: string]> = [
          ['precision', '`currencyConfig.precision` was removed in @objectstack/spec 17.5.0'],
          ['scale', '`currencyConfig.scale` is not a currency configuration key'],
          ['decimals', '`currencyConfig.decimals` is not a currency configuration key'],
        ];
        for (const [key, lead] of cases) {
          const result = FieldSchema.safeParse({
            name: 'price', label: 'Price', type: 'currency',
            currencyConfig: { [key]: 10 },
          });
          expect(result.success, key).toBe(false);
          const issues = result.error!.issues;
          expect(issues, key).toHaveLength(1);
          expect(issues[0]!.code).toBe('unrecognized_keys');
          expect(issues[0]!.path).toEqual(['currencyConfig']);
          expect(issues[0]!.message).toContain(lead);
          // No rename is offered: the alias to `precision` went with the key.
          expect(issues[0]!.message).not.toContain('Did you mean');
        }
      });
    });

    /**
     * #18972 (the objectstack half of objectui#9808) — `scale` also needs an
     * UPPER bound, and the number is the PLATFORM's, not a policy.
     *
     * Every renderer turns a declared `scale` into fraction digits through one
     * of two primitives, and both throw `RangeError` above 100:
     * `Number.prototype.toFixed` (objectui's grid `computeRow`) and
     * `Intl.NumberFormat`'s `maximumFractionDigits` (its number cell
     * renderer). So a spec-valid `scale: 101` published clean and arrived as a
     * crash in someone else's repository, with no signal to its author.
     *
     * The refusal is pinned on its SUBSTANCE, not just its code: it has to say
     * WHY (the renderer ceiling), because "too big" alone leaves an author
     * guessing at a cap somebody chose.
     *
     * The malformed-declaration refusals above (`scale: -1`, `scale: 2.5`) are
     * this change's dark control — they are asserted in the #8321 block and
     * their codes and reasons are deliberately untouched here.
     */
    describe('an unrenderable scale is refused at authoring', () => {
      const parseScale = (scale: number) =>
        FieldSchema.safeParse({ name: 'amount', label: 'Amount', type: 'number', scale });

      /** Did `fn` throw a RangeError? (Probing the platform, not the schema.) */
      const throwsRangeError = (fn: () => unknown): boolean => {
        try { fn(); return false; } catch (e) { return e instanceof RangeError; }
      };

      it('accepts the ceiling itself — 100 is renderable and round-trips', () => {
        const result = parseScale(100);
        expect(result.success).toBe(true);
        if (result.success) expect(result.data.scale).toBe(100);
      });

      it('refuses 101 with a too_big issue at [scale]', () => {
        const result = parseScale(101);
        expect(result.success).toBe(false);
        if (!result.success) {
          const issue = result.error.issues.find((i) => i.path[0] === 'scale');
          expect(issue?.code).toBe('too_big');
        }
      });

      it('the refusal says WHY — it names the renderer ceiling, not just the size', () => {
        const result = parseScale(101);
        expect(result.success).toBe(false);
        if (!result.success) {
          const message = result.error.issues.find((i) => i.path[0] === 'scale')?.message ?? '';
          // Both primitives, the failure mode, and the legal maximum: an author
          // can verify the claim without leaving the message.
          expect(message).toMatch(/toFixed/);
          expect(message).toMatch(/maximumFractionDigits/);
          expect(message).toMatch(/RangeError/);
          expect(message).toMatch(/100/);
        }
      });

      it('the bound IS the platform ceiling, measured here rather than asserted', () => {
        // If a future runtime moves either limit, this goes red and the
        // declaration is re-argued — the number is not ours to keep by habit.
        expect(throwsRangeError(() => (1.5).toFixed(100))).toBe(false);
        expect(throwsRangeError(() => (1.5).toFixed(101))).toBe(true);
        expect(throwsRangeError(() => new Intl.NumberFormat(undefined, { maximumFractionDigits: 100 }))).toBe(false);
        expect(throwsRangeError(() => new Intl.NumberFormat(undefined, { maximumFractionDigits: 101 }))).toBe(true);
        // ... and the schema's own accept/refuse boundary sits exactly there.
        expect(parseScale(100).success).toBe(true);
        expect(parseScale(101).success).toBe(false);
      });

      it('leaves the malformed-declaration refusals reading exactly as before', () => {
        // The dark control, in one place: narrowing the top of the range must
        // not restate the bottom of it.
        const negative = parseScale(-1);
        expect(negative.success).toBe(false);
        if (!negative.success) {
          const issue = negative.error.issues.find((i) => i.path[0] === 'scale');
          expect(issue?.code).toBe('too_small');
          expect(issue?.message).toMatch(/>=0/);
        }
        const fractional = FieldSchema.safeParse({
          name: 'amount', label: 'Amount', type: 'number', scale: 2.5,
        });
        expect(fractional.success).toBe(false);
        if (!fractional.success) {
          const issue = fractional.error.issues.find((i) => i.path[0] === 'scale');
          expect(issue?.code).toBe('invalid_type');
          expect(issue?.message).toMatch(/expected int/);
        }
      });

      it('does NOT bound `precision` — a different key this card does not claim', () => {
        // Recorded so the next reader knows the omission was measured, not
        // missed: `precision` is a TOTAL digit count and reaches no `toFixed`
        // / `Intl` argument, so the renderer ceiling argument does not carry
        // to it. Changing it needs its own evidence.
        const result = FieldSchema.safeParse({
          name: 'amount', label: 'Amount', type: 'number', precision: 101,
        });
        expect(result.success).toBe(true);
      });
    });

    /**
     * #11566 (maintainer ruling 2026-08-24) — `maxLength` tightens on both
     * axes. Shape: a character length is a positive integer, so `0` / `-5` /
     * `12.5` are refused at the producer (`z.number().int().min(1)` — the
     * #8321 house pattern one field below; `maxLength: 0` measurably sent
     * schema-drift planning `varchar(0)` DDL, at severity error/destructive,
     * before #11431 taught the consumer to defend itself). Applicability: the
     * key was on the BASE schema — authorable on `boolean`/`lookup`/
     * `autonumber` where nothing bounded is stored — and now converges to the
     * write-time validator's bounded-string types
     * (BOUNDED_STRING_FIELD_TYPES; ten at #11566, `signature`/`qrcode`
     * joined in #11875 when the write seam gained their bound).
     */
    describe('malformed or misplaced maxLength declarations are refused at authoring', () => {
      const shapeCases: Array<[value: number, code: string]> = [
        [0, 'too_small'],     // the issue repro: varchar(0) is not a bound
        [-5, 'too_small'],
        [12.5, 'invalid_type'], // non-integer count — the varchar(12.5) repro
      ];
      for (const [value, code] of shapeCases) {
        it(`refuses maxLength: ${value} on a text field with a ${code} issue at [maxLength]`, () => {
          const result = FieldSchema.safeParse({
            name: 'title', label: 'Title', type: 'text', maxLength: value,
          });
          expect(result.success).toBe(false);
          if (!result.success) {
            const issue = result.error.issues.find((i) => i.path[0] === 'maxLength');
            expect(issue?.code).toBe(code);
            // Message substance, not just a throw: the refusal names what a
            // legal value looks like (int / >=1), so an AI author can fix it.
            expect(issue?.message).toMatch(code === 'invalid_type' ? /expected int/ : />=1/);
          }
        });
      }

      // One representative per family the base-schema placement wrongly
      // accepted: logic, numeric, temporal, selection, relational,
      // runtime-owned, derived, structured — plus `secret` and `color`, the
      // near-misses the #11875 ruling explicitly left OUT of the set (`secret`
      // stores a ciphertext handle per ADR-0100; `color` is short by
      // construction).
      const wrongTypes = [
        'boolean', 'number', 'date', 'select', 'lookup', 'autonumber',
        'formula', 'json', 'secret', 'color',
      ] as const;
      for (const type of wrongTypes) {
        it(`refuses maxLength on type: '${type}' with a custom issue at [maxLength]`, () => {
          const result = FieldSchema.safeParse({
            name: 'f', label: 'F', type, maxLength: 50,
          });
          expect(result.success).toBe(false);
          if (!result.success) {
            const issue = result.error.issues.find((i) => i.path[0] === 'maxLength');
            expect(issue?.code).toBe('custom');
            // The refusal names the legal set and the offending type, so an
            // AI author can fix the declaration without leaving the message.
            expect(issue?.message).toMatch(/bounded string/);
            expect(issue?.message).toContain(`\`${type}\``);
          }
        });
      }

      it('accepts a positive-integer maxLength on every bounded-string type (the validator\'s twelve)', () => {
        // Ten at #11566; `signature` / `qrcode` joined in #11875 (maintainer
        // ruling 2026-08-25, option 1) — the write seam enforces their bound,
        // so the declaration is no longer inert and the authoring seam admits it.
        const twelve = [
          'text', 'textarea', 'email', 'url', 'phone', 'password',
          'markdown', 'html', 'richtext', 'code', 'signature', 'qrcode',
        ] as const;
        for (const type of twelve) {
          const result = FieldSchema.safeParse({
            name: 'f', label: 'F', type, maxLength: 255,
          });
          expect(result.success).toBe(true);
          if (result.success) expect(result.data.maxLength).toBe(255);
        }
      });

      it('absent maxLength stays absent — no default materializes, on any type', () => {
        for (const type of ['text', 'boolean', 'lookup'] as const) {
          // #13632: `lookup` requires a non-empty `reference` at parse — the
          // type stays in this sample set for its key-absence behavior, in
          // legal shape.
          const fixture = type === 'lookup'
            ? { name: 'f', label: 'F', type, reference: 'company' }
            : { name: 'f', label: 'F', type };
          const result = FieldSchema.parse(fixture) as Record<string, unknown>;
          expect('maxLength' in result).toBe(false);
        }
      });
    });

    /**
     * #11949 (maintainer ruling 2026-08-25) — `minLength` converges on the
     * #11566 template above: `maxLength`'s twin defect pair (no shape
     * validation + authorable on every type), the same convergence. The lower
     * bound is deliberately 1: `minLength: 0` is a permanently-true
     * declaration ("no minimum" is expressed by omitting the key), exactly
     * the vacuous noise an AI metadata author mass-produces, so it is
     * refused loudly at authoring rather than parsing cleanly and asserting
     * nothing.
     */
    describe('malformed or misplaced minLength declarations are refused at authoring', () => {
      const shapeCases: Array<[value: number, code: string]> = [
        [0, 'too_small'],     // the ruled fork: a vacuous "no minimum" declaration
        [-5, 'too_small'],
        [12.5, 'invalid_type'], // non-integer count
      ];
      for (const [value, code] of shapeCases) {
        it(`refuses minLength: ${value} on a text field with a ${code} issue at [minLength]`, () => {
          const result = FieldSchema.safeParse({
            name: 'title', label: 'Title', type: 'text', minLength: value,
          });
          expect(result.success).toBe(false);
          if (!result.success) {
            const issue = result.error.issues.find((i) => i.path[0] === 'minLength');
            expect(issue?.code).toBe(code);
            // Message substance, not just a throw: the refusal names what a
            // legal value looks like (int / >=1), so an AI author can fix it.
            expect(issue?.message).toMatch(code === 'invalid_type' ? /expected int/ : />=1/);
          }
        });
      }

      // Same representative families as the maxLength block above — the
      // base-schema placement this key is converging away from — including
      // `secret` and `color`, the near-misses the #11875 ruling explicitly
      // left OUT of the set.
      const wrongTypes = [
        'boolean', 'number', 'date', 'select', 'lookup', 'autonumber',
        'formula', 'json', 'secret', 'color',
      ] as const;
      for (const type of wrongTypes) {
        it(`refuses minLength on type: '${type}' with a custom issue at [minLength]`, () => {
          const result = FieldSchema.safeParse({
            name: 'f', label: 'F', type, minLength: 3,
          });
          expect(result.success).toBe(false);
          if (!result.success) {
            const issue = result.error.issues.find((i) => i.path[0] === 'minLength');
            expect(issue?.code).toBe('custom');
            // The refusal names the legal set and the offending type, so an
            // AI author can fix the declaration without leaving the message.
            expect(issue?.message).toMatch(/bounded string/);
            expect(issue?.message).toContain(`\`${type}\``);
          }
        });
      }

      it('accepts a positive-integer minLength on every bounded-string type, round-tripping byte-identically', () => {
        // Hardcoded on purpose (not iterated off the export) so this test is
        // an independent measurement of the set, not a tautology. Ten at
        // #11566; `signature` / `qrcode` joined in #11875.
        const twelve = [
          'text', 'textarea', 'email', 'url', 'phone', 'password',
          'markdown', 'html', 'richtext', 'code', 'signature', 'qrcode',
        ] as const;
        for (const type of twelve) {
          const result = FieldSchema.safeParse({
            name: 'f', label: 'F', type, minLength: 2,
          });
          expect(result.success).toBe(true);
          if (result.success) expect(result.data.minLength).toBe(2);
        }
      });

      it('accepts minLength: 1 (the lower bound is 1, not 2) and both bounds together', () => {
        const result = FieldSchema.safeParse({
          name: 'f', label: 'F', type: 'text', minLength: 1, maxLength: 255,
        });
        expect(result.success).toBe(true);
        if (result.success) {
          expect(result.data.minLength).toBe(1);
          expect(result.data.maxLength).toBe(255);
        }
      });

      it('absent minLength stays absent — no default materializes, on any type', () => {
        for (const type of ['text', 'boolean', 'lookup'] as const) {
          // #13632: `lookup` requires a non-empty `reference` at parse — the
          // type stays in this sample set for its key-absence behavior, in
          // legal shape.
          const fixture = type === 'lookup'
            ? { name: 'f', label: 'F', type, reference: 'company' }
            : { name: 'f', label: 'F', type };
          const result = FieldSchema.parse(fixture) as Record<string, unknown>;
          expect('minLength' in result).toBe(false);
        }
      });
    });

    /**
     * #14168 (maintainer ruling 2026-09-02, option A) — a field-level
     * `valueDomain` drawn from the settings specifier's closed vocabulary
     * (`shared/value-domain.zod.ts`: `iana_time_zone` / `iso_4217_currency` /
     * `iso_3166_alpha2`; the vocabulary does not widen). Applicability is the
     * #11566 template: authorable on VALUE_DOMAIN_FIELD_TYPES (`text` only —
     * measured NARROWER than the twelve-type `maxLength` family, see the
     * set's docblock) and refused with a located issue elsewhere. Value: a
     * stranger domain is refused by name at the slot's own path.
     */
    describe('valueDomain — the closed standard-domain vocabulary on a text field', () => {
      it('accepts each of the three ruled domains on a text field, and echoes it', () => {
        for (const domain of ['iana_time_zone', 'iso_4217_currency', 'iso_3166_alpha2'] as const) {
          const result = FieldSchema.safeParse({
            name: 'timezone', label: 'Time zone', type: 'text', valueDomain: domain,
          });
          expect(result.success, domain).toBe(true);
          if (result.success) expect(result.data.valueDomain).toBe(domain);
        }
      });

      it('refuses a stranger domain (iso_8601_date) by name, at [valueDomain], with the members listed', () => {
        const result = FieldSchema.safeParse({
          name: 'due', label: 'Due', type: 'text', valueDomain: 'iso_8601_date',
        });
        expect(result.success).toBe(false);
        if (!result.success) {
          const issue = result.error.issues.find((i) => i.path[0] === 'valueDomain');
          expect(issue?.code).toBe('invalid_value');
          expect(issue?.path).toEqual(['valueDomain']);
          // First sentence: zod's own enum refusal names the legal members and
          // the stranger, so an AI author can fix it without leaving the message.
          expect(issue?.message.split(/[.\n]/)[0]).toMatch(/Invalid option/);
          for (const member of ['iana_time_zone', 'iso_4217_currency', 'iso_3166_alpha2']) {
            expect(issue?.message).toContain(member);
          }
        }
      });

      // One representative per family the base-schema placement would wrongly
      // admit — including the eleven OTHER bounded-string types, which the
      // `maxLength` family accepts and this key deliberately does not (a
      // currency code is never an email; a body is not one identifier).
      const wrongTypes = [
        'number', 'boolean', 'date', 'select', 'lookup', 'autonumber', 'formula', 'json',
        'textarea', 'email', 'url', 'phone', 'password', 'markdown', 'html', 'richtext',
        'code', 'signature', 'qrcode',
      ] as const;
      for (const type of wrongTypes) {
        it(`refuses valueDomain on type: '${type}' with a custom issue at [valueDomain]`, () => {
          const fixture = type === 'lookup'
            ? { name: 'f', label: 'F', type, reference: 'company', valueDomain: 'iana_time_zone' }
            : { name: 'f', label: 'F', type, valueDomain: 'iana_time_zone' };
          const result = FieldSchema.safeParse(fixture);
          expect(result.success).toBe(false);
          if (!result.success) {
            const issue = result.error.issues.find((i) => i.path[0] === 'valueDomain');
            expect(issue?.code).toBe('custom');
            // The refusal names the legal set and the offending type.
            expect(issue?.message).toMatch(/single plain string/);
            expect(issue?.message).toContain("'text'");
            expect(issue?.message).toContain(`\`${type}\``);
          }
        });
      }

      it('composes with the bounded-string family — a text field may declare a domain AND a length', () => {
        const result = FieldSchema.safeParse({
          name: 'country', label: 'Country', type: 'text', valueDomain: 'iso_3166_alpha2', maxLength: 2, minLength: 2,
        });
        expect(result.success).toBe(true);
        if (result.success) {
          expect(result.data.valueDomain).toBe('iso_3166_alpha2');
          expect(result.data.maxLength).toBe(2);
        }
      });

      it('absent valueDomain stays absent — no default materializes, on any type (positive control)', () => {
        for (const type of ['text', 'number', 'textarea', 'lookup'] as const) {
          const fixture = type === 'lookup'
            ? { name: 'f', label: 'F', type, reference: 'company' }
            : { name: 'f', label: 'F', type };
          const result = FieldSchema.safeParse(fixture);
          expect(result.success, type).toBe(true);
          if (result.success) expect('valueDomain' in result.data).toBe(false);
        }
      });

      it('the exported applicability set is exactly { text } and is a subset of the bounded-string family', () => {
        expect([...VALUE_DOMAIN_FIELD_TYPES]).toEqual(['text']);
        for (const t of VALUE_DOMAIN_FIELD_TYPES) expect(BOUNDED_STRING_FIELD_TYPES.has(t)).toBe(true);
      });

      it('surfaces in the derived JSON schema as an enum of the three members (Studio / OpenAPI / form-layer path)', () => {
        const json = z.toJSONSchema(FieldSchema, { io: 'input', unrepresentable: 'any' }) as {
          properties?: Record<string, { enum?: string[] }>;
        };
        expect(json.properties?.valueDomain?.enum).toEqual([
          'iana_time_zone', 'iso_4217_currency', 'iso_3166_alpha2',
        ]);
      });
    });
  });

  describe('useGrouping — number-field digit-grouping presentation hint', () => {
    it('accepts an explicit `false` (author opts out of grouping — e.g. a year)', () => {
      const yearField: Field = {
        name: 'founded_year',
        label: 'Founded Year',
        type: 'number',
        scale: 0,
        min: 1900,
        useGrouping: false,
      };
      const result = FieldSchema.parse(yearField);
      expect(result.useGrouping).toBe(false);
    });

    it('accepts an explicit `true` (author pins grouping on)', () => {
      const result = FieldSchema.parse({ type: 'number', useGrouping: true });
      expect(result.useGrouping).toBe(true);
    });

    it('is optional — absent stays absent, no default materializes', () => {
      const result = FieldSchema.parse({ type: 'number' }) as Record<string, unknown>;
      expect(result.useGrouping).toBeUndefined();
      expect('useGrouping' in result).toBe(false);
    });

    it('rejects a non-boolean value', () => {
      expect(() => FieldSchema.parse({ type: 'number', useGrouping: 'true' })).toThrow();
      expect(() => FieldSchema.parse({ type: 'number', useGrouping: 1 })).toThrow();
      expect(() => FieldSchema.parse({ type: 'number', useGrouping: null })).toThrow();
    });

    it('is not type-restricted at the schema level (flat on FieldSchema, like scale/min)', () => {
      // FieldSchema does not discriminate its constraint keys by `type` — same
      // posture as `scale`/`min`, which parse on any field type too. A type-aware
      // "only meaningful on number/currency/percent" restriction is a renderer/lint
      // concern, not a parse-time one.
      expect(() => FieldSchema.parse({ type: 'text', useGrouping: false })).not.toThrow();
    });

    it('does not disturb FieldSchema unknown-key strictness', () => {
      expect(() => FieldSchema.parse({
        type: 'number',
        useGrouping: false,
        totallyBogusKey: true,
      } as unknown as Field)).toThrow(/Unrecognized key/);
    });

    it('Field.number(...) threads useGrouping through like scale/min (no special-casing needed)', () => {
      const f = Field.number({ label: 'Founded Year', scale: 0, min: 1900, useGrouping: false });
      expect(f).toEqual({ type: 'number', label: 'Founded Year', scale: 0, min: 1900, useGrouping: false });
      expect(() => FieldSchema.parse(f)).not.toThrow();
    });

    it('declares a boolean JSON-Schema slot with NO default — absence defers to the renderer', () => {
      const js = z.toJSONSchema(FieldSchema as unknown as z.ZodType, {
        unrepresentable: 'any',
        io: 'input',
      }) as any;
      const prop = js.properties?.useGrouping;
      expect(prop).toBeDefined();
      expect(prop.type).toBe('boolean');
      // Unlike `autonumberFormat`, this key carries no JSON-Schema `default`
      // annotation — there is no renderer-agnostic grouping behavior to declare:
      // an absent key is the renderer's call, and the renderer half (objectui's
      // `shouldGroupDisplayNumber`) keeps the interim heuristic for it.
      expect(prop.default).toBeUndefined();
      expect(js.required ?? []).not.toContain('useGrouping');
    });
  });

  describe('nullLabel: the word an empty value reads (#45528)', () => {
    it.each(['number', 'currency', 'percent', 'formula', 'summary', 'lookup', 'master_detail', 'user', 'tree'])('is accepted on a `%s` field and kept verbatim', (type) => {
      const extra = type === 'formula'
        ? { expression: 'record.a' }
        : type === 'summary'
          ? { summaryOperations: { object: 'child', function: 'count' } }
          : ['lookup', 'master_detail', 'tree'].includes(type) ? { reference: 'task' } : {};
      const result = FieldSchema.safeParse({ type, nullLabel: 'Unlimited', ...extra });
      expect(result.success ? [] : result.error.issues).toEqual([]);
      if (result.success) expect(result.data.nullLabel).toBe('Unlimited');
    });

    it('is refused on every other type, naming the types that take it', () => {
      const accepted = new Set(['number', 'currency', 'percent', 'formula', 'summary', 'lookup', 'master_detail', 'user', 'tree']);
      const others = FieldType.options.filter((type) => !accepted.has(type));
      expect(others.length).toBeGreaterThan(20);
      for (const type of others) {
        const result = FieldSchema.safeParse({ type, nullLabel: 'Unlimited' });
        const issue = result.success ? undefined : result.error.issues.find((i) => i.path.join('.') === 'nullLabel');
        expect(issue?.message, type).toContain("'number', 'currency', 'percent', 'formula', 'summary', 'lookup', 'master_detail', 'user', 'tree'");
      }
    });

    it('is offered in the field form on exactly the types the schema accepts it on', () => {
      const refused = (type: string) => {
        const result = FieldSchema.safeParse({ type, nullLabel: 'Unlimited' });
        return !result.success && result.error.issues.some((i) => i.path.join('.') === 'nullLabel');
      };
      const rows = (fieldForm.sections ?? []).flatMap((s) => s.fields ?? []) as Array<{ field?: string; visibleWhen?: unknown }>;
      const row = rows.find((r) => typeof r === 'object' && r.field === 'nullLabel');
      const list = /data\.type in \[([^\]]*)\]/.exec(JSON.stringify(row?.visibleWhen))?.[1] ?? '';
      const offered = [...list.matchAll(/'([^']+)'/g)].map((m) => m[1]);
      expect(offered.sort()).toEqual(FieldType.options.filter((type) => !refused(type)).sort());
    });

    it('has no default: an unauthored field carries no key', () => {
      expect('nullLabel' in FieldSchema.parse({ type: 'currency' })).toBe(false);
    });
  });

  describe('percentDisplay — percent-field read-only face', () => {
    it('accepts `plain` (a rate or probability: the percentage alone, no bar)', () => {
      const probability: Field = {
        name: 'probability',
        label: 'Probability',
        type: 'percent',
        percentDisplay: 'plain',
      };
      expect(FieldSchema.parse(probability).percentDisplay).toBe('plain');
    });

    it('accepts `bar` (the author pins the progress bar)', () => {
      expect(FieldSchema.parse({ type: 'percent', percentDisplay: 'bar' }).percentDisplay).toBe('bar');
    });

    it('is optional — absent stays absent, no default materializes', () => {
      const result = FieldSchema.parse({ type: 'percent' }) as Record<string, unknown>;
      expect('percentDisplay' in result).toBe(false);
    });

    it('refuses a value outside the closed set, on the key itself', () => {
      for (const value of ['number', 'progress', true, null]) {
        const result = FieldSchema.safeParse({ type: 'percent', percentDisplay: value });
        expect(result.success).toBe(false);
        if (!result.success) {
          expect(result.error.issues.some((i) => i.path.join('.') === 'percentDisplay')).toBe(true);
        }
      }
    });

    it('is a declared key, not stripped or refused as unknown', () => {
      const result = FieldSchema.safeParse({ type: 'percent', percentDisplay: 'plain' });
      expect(result.success).toBe(true);
      if (result.success) expect(result.data).toHaveProperty('percentDisplay', 'plain');
    });

    it('Field.percent(...) threads percentDisplay through', () => {
      const f = Field.percent({ label: 'Probability', percentDisplay: 'plain' });
      expect(f).toEqual({ type: 'percent', label: 'Probability', percentDisplay: 'plain' });
      expect(() => FieldSchema.parse(f)).not.toThrow();
    });

    it('declares a closed enum JSON-Schema slot with NO default — absence defers to the renderer', () => {
      const js = z.toJSONSchema(FieldSchema as unknown as z.ZodType, {
        unrepresentable: 'any',
        io: 'input',
      }) as any;
      const prop = js.properties?.percentDisplay;
      expect(prop).toBeDefined();
      expect(prop.enum).toEqual(['bar', 'plain']);
      expect(prop.default).toBeUndefined();
      expect(js.required ?? []).not.toContain('percentDisplay');
    });
  });

  describe('Select Field', () => {
    it('should accept select field with options', () => {
      const selectField: Field = {
        name: 'status',
        label: 'Status',
        type: 'select',
        options: [
          { label: 'Active', value: 'active', color: '#00FF00', default: true },
          { label: 'Inactive', value: 'inactive', color: '#FF0000' },
        ],
      };

      expect(() => FieldSchema.parse(selectField)).not.toThrow();
    });
  });

  describe('Relationship Fields', () => {
    it('should accept lookup field with reference', () => {
      const lookupField: Field = {
        name: 'account_id',
        label: 'Account',
        type: 'lookup',
        reference: 'account',
      };

      expect(() => FieldSchema.parse(lookupField)).not.toThrow();
    });

    it('should accept master_detail field with delete behavior', () => {
      const masterDetailField: Field = {
        name: 'parent_id',
        label: 'Parent Record',
        type: 'master_detail',
        reference: 'parent_object',
        deleteBehavior: 'cascade',
      };

      const result = FieldSchema.parse(masterDetailField);
      expect(result.deleteBehavior).toBe('cascade');
    });

    it('should default deleteBehavior to set_null', () => {
      const lookupField: Field = {
        name: 'contact_id',
        label: 'Contact',
        type: 'lookup',
        reference: 'contact',
      };

      const result = FieldSchema.parse(lookupField);
      expect(result.deleteBehavior).toBe('set_null');
    });

    // [#9689] (maintainer ruling 2026-08-19, Q1 = A): an AUTHORED
    // `deleteBehavior: 'set_null'` on a `master_detail` is a named parse-time
    // rejection — the engine resolves it to `cascade` (measured and pinned in
    // `engine-cascade-delete.test.ts`), the opposite of what the declaration
    // asks for. The default relocated off the property (`.optional()` +
    // `.meta({default})` + `.overwrite()`, the #7918 Option A shape) so this
    // check can tell authored from defaulted. Second ruling (2026-08-24,
    // idempotent materialization): the `.overwrite()` never materializes a
    // default the schema itself would refuse as authored — a bare
    // `master_detail` parses to output that OMITS `deleteBehavior`, so
    // `parse(parse(x))` holds on the mainline `create()` → `defineStack`
    // path. The reference types that still materialize (`lookup`/`tree`)
    // keep byte-identity with the `.default()` era — that half is pinned
    // here; #9784 (the block below) gates materialization off every
    // NON-reference type.
    describe('deleteBehavior: set_null on master_detail is a parse-time rejection', () => {
      const md = (extra: Record<string, unknown> = {}) => ({
        name: 'parent_id',
        label: 'Parent Record',
        type: 'master_detail',
        reference: 'parent_object',
        ...extra,
      });

      it('rejects an AUTHORED set_null on a master_detail, at path deleteBehavior, with the named message', () => {
        const result = FieldSchema.safeParse(md({ deleteBehavior: 'set_null' }));
        expect(result.success).toBe(false);
        if (result.success) return;
        const issue = result.error.issues.find((i) => i.path.join('.') === 'deleteBehavior');
        expect(issue).toBeDefined();
        // The message head is contract: it must say the declaration is NOT
        // honored and that the children would be DELETED, so an AI author
        // reading the rejection learns the actual outcome, not just "invalid".
        expect(issue?.message).toContain("`deleteBehavior: 'set_null'` is not honored on a `master_detail` field");
        expect(issue?.message).toContain('DELETED');
        // And it must name both legal ways out.
        expect(issue?.message).toContain("'restrict'");
        expect(issue?.message).toContain("'cascade'");
      });

      it('still parses a BARE master_detail — and no longer materializes set_null (2026-08-24 ruling: idempotent materialization)', () => {
        // The schema refuses an AUTHORED `set_null` on this type, and the
        // materialized spelling is indistinguishable from the authored one BY
        // DESIGN — so baking it made parse output self-rejecting on re-parse
        // (measured: 4 bare `master_detail` fields red the showcase build via
        // `create()` → `defineStack`). Absent is what the output must say; the
        // engine treats absent and `set_null` identically on this type (both
        // cascade — `engine-cascade-delete.test.ts`).
        const result = FieldSchema.parse(md());
        expect(result.deleteBehavior).toBeUndefined();
        expect('deleteBehavior' in result).toBe(false);
      });

      it('parse is IDEMPOTENT on a bare master_detail — the mainline create() → defineStack chain re-parses parse output', () => {
        // This is the exact chain that carried the pre-ruling defect: parse #1
        // baked `set_null`, parse #2 rejected it. Both layers pinned green.
        const once = FieldSchema.parse(md());
        expect(FieldSchema.safeParse(once).success).toBe(true);
        const obj = ObjectSchema.create({
          name: 'child_thing',
          label: 'Child Thing',
          fields: { parent: { label: 'Parent', type: 'master_detail', reference: 'parent_thing' } },
        });
        expect(ObjectSchema.safeParse(obj).success).toBe(true);
      });

      it('materializes the default at its SHAPE position on every other type, not appended at the tail (byte-identity with the .default() era)', () => {
        // Serialized parse output is what built app artifacts ship (#4447), so
        // key ORDER is part of the byte-identity contract for the types that
        // still materialize the default. `deleteBehavior` sits between
        // `reference` and `hidden` in the shape; a naive
        // `{ ...field, deleteBehavior }` re-materialization would emit it last.
        const json = JSON.stringify(FieldSchema.parse({
          name: 'account_id', label: 'Account', type: 'lookup', reference: 'account',
        }));
        expect(json).toContain('"reference":"account","deleteBehavior":"set_null","hidden":false');
      });

      it('leaves an authored cascade and restrict on master_detail untouched', () => {
        expect(FieldSchema.parse(md({ deleteBehavior: 'cascade' })).deleteBehavior).toBe('cascade');
        expect(FieldSchema.parse(md({ deleteBehavior: 'restrict' })).deleteBehavior).toBe('restrict');
      });

      it('keeps an authored set_null legal on lookup — required or not', () => {
        const lookup = {
          name: 'account_id', label: 'Account', type: 'lookup',
          reference: 'account', deleteBehavior: 'set_null',
        };
        expect(FieldSchema.parse(lookup).deleteBehavior).toBe('set_null');
        expect(FieldSchema.parse({ ...lookup, required: true }).deleteBehavior).toBe('set_null');
      });

      it('keeps non-reference types ACCEPTING the key (installed-base artifact shape) — materialization moved to the reference-types block below', () => {
        // Verbatim shape from the pre-#9784 examples/app-showcase/dist/
        // objectstack.json — a materialized datetime carrying only FieldSchema
        // defaults. Built artifacts of the materializing era ship this on
        // EVERY field type; it must STAY legal (accept-set unchanged), and the
        // authored value must round-trip verbatim, even though a bare
        // datetime no longer materializes it.
        const showcaseVerbatim = {
          label: 'Created At', type: 'datetime', required: false,
          searchable: false, multiple: false, unique: false,
          deleteBehavior: 'set_null', hidden: false,
          readonly: false, sortable: true, externalId: false,
        };
        expect(() => FieldSchema.parse(showcaseVerbatim)).not.toThrow();
        expect(FieldSchema.parse(showcaseVerbatim).deleteBehavior).toBe('set_null');
      });

      it('keeps FieldSchema.shape enumerable (no pipe degradation from the relocation)', () => {
        // `.overwrite()` rather than `.transform()` is load-bearing: a pipe
        // answers shape introspection with an empty set, and form generators
        // enumerate this shape.
        expect(Object.keys(FieldSchema.shape).length).toBeGreaterThan(50);
        expect(Object.keys(FieldSchema.shape)).toContain('deleteBehavior');
      });
    });

    // [#9784] `deleteBehavior` materializes ONLY on reference types. On every
    // other type the key was inert by construction — the engine's
    // `cascadeDeleteRelations` reads it exclusively behind a
    // `master_detail`/`lookup` + `fdef.reference` guard — yet the materialized
    // default shipped in every built artifact as an apparent explicit
    // declaration (#4447 mechanism) and read as meaningful to AI authors
    // (ADR-0033 direction). The accept-set is UNTOUCHED: authored values on
    // any type round-trip verbatim (the installed-base test above).
    describe('deleteBehavior materializes only on reference types', () => {
      const bare = (type: string) => ({ name: 'f1', label: 'F1', type });

      it('omits deleteBehavior from bare non-reference fields (text/datetime/number)', () => {
        for (const type of ['text', 'datetime', 'number']) {
          const result = FieldSchema.parse(bare(type));
          expect(result.deleteBehavior, `type=${type}`).toBeUndefined();
          expect('deleteBehavior' in result, `type=${type}`).toBe(false);
        }
      });

      it('omits deleteBehavior from bare `user` fields — outside today\'s cascade guard, same as text', () => {
        // `user` is stored identically to `lookup` but the engine's cascade
        // guard admits only `master_detail`/`lookup`, so the key is inert on
        // `user` exactly as on `text`. It takes the non-reference side of the
        // line; an authored value still round-trips (below).
        const result = FieldSchema.parse({ ...bare('user'), reference: 'sys_user' });
        expect('deleteBehavior' in result).toBe(false);
      });

      it('still materializes set_null on bare lookup and tree, at shape position (byte-identity)', () => {
        // Key ORDER is part of the byte-identity contract (#4447):
        // `deleteBehavior` sits between `reference` and `hidden` in the shape.
        const lookupJson = JSON.stringify(FieldSchema.parse({
          name: 'account_id', label: 'Account', type: 'lookup', reference: 'account',
        }));
        expect(lookupJson).toContain('"reference":"account","deleteBehavior":"set_null","hidden":false');
        const treeJson = JSON.stringify(FieldSchema.parse({
          name: 'parent_id', label: 'Parent', type: 'tree', reference: 'category',
        }));
        expect(treeJson).toContain('"reference":"category","deleteBehavior":"set_null","hidden":false');
      });

      it('keeps an AUTHORED deleteBehavior on non-reference types, verbatim (accept-set unchanged)', () => {
        expect(FieldSchema.parse({ ...bare('text'), deleteBehavior: 'cascade' }).deleteBehavior).toBe('cascade');
        expect(FieldSchema.parse({ ...bare('number'), deleteBehavior: 'restrict' }).deleteBehavior).toBe('restrict');
        expect(FieldSchema.parse({ ...bare('datetime'), deleteBehavior: 'set_null' }).deleteBehavior).toBe('set_null');
        expect(FieldSchema.parse({ ...bare('user'), deleteBehavior: 'set_null' }).deleteBehavior).toBe('set_null');
      });

      it('parse(parse(x)) is byte-stable for bare and authored spellings across the type boundary', () => {
        const cases = [
          bare('text'),
          bare('datetime'),
          bare('number'),
          { ...bare('user'), reference: 'sys_user' },
          { name: 'account_id', label: 'Account', type: 'lookup', reference: 'account' },
          { name: 'parent_id', label: 'Parent', type: 'tree', reference: 'category' },
          { ...bare('text'), deleteBehavior: 'cascade' },
          { name: 'account_id', label: 'Account', type: 'lookup', reference: 'account', deleteBehavior: 'restrict' },
        ];
        for (const input of cases) {
          const once = FieldSchema.parse(input);
          const twice = FieldSchema.parse(once);
          expect(JSON.stringify(twice), `type=${(input as { type: string }).type}`).toBe(JSON.stringify(once));
        }
      });
    });

    it('should accept relatedList: false, the one value left (#41413)', () => {
      const field: Field = { name: 'account', label: 'Account', type: 'lookup', reference: 'crm_account', relatedList: false };
      expect(FieldSchema.parse(field).relatedList).toBe(false);
    });

    it('should refuse the retired layout values true and \'primary\' with the prescription, and any other value (#41413)', () => {
      for (const relatedList of [true, 'primary'] as const) {
        const r = FieldSchema.safeParse({ name: 'account', label: 'Account', type: 'lookup', reference: 'crm_account', relatedList });
        expect(r.success).toBe(false);
        expect(r.error!.issues[0]!.path).toEqual(['relatedList']);
        expect(r.error!.issues[0]!.message).toMatch(/^`field\.relatedList: 'primary'` and `field\.relatedList: true` were removed in @objectstack\/spec 19\.1\.0/);
        expect(r.error!.issues[0]!.message).toContain("add `{ key, label, relatedList: '<child object>.<field>' }` to the parent's `fieldGroups`");
      }
      const other = FieldSchema.safeParse({ name: 'account', label: 'Account', type: 'lookup', reference: 'crm_account', relatedList: 'secondary' });
      expect(other.success).toBe(false);
      expect(other.error!.issues[0]!.message).not.toContain('were removed');
    });

    // [#13294, following #11345's browser-verified acceptance run] the
    // derived related list's sort-inheritance rule, pinned as contract text
    // the same way #8704 pinned relatedListFilter below. POSITIVE half (the
    // inheritance statement + wire spelling) and NEGATIVE half (no
    // list-view sort ⇒ no ordering parameter) both live in the same
    // `.describe()`, so this pin asserts both — a one-directional assertion
    // here would leave the other half free to drift silently.
    it('relatedList contract text states DEFAULT-list-view sort inheritance and its wire spelling', () => {
      const description = FieldSchema.shape.relatedList.description ?? '';
      expect(description).toContain('DEFAULT list view sort');
      // Wire shape is the REST shorthand `sort=`, never the OData `$orderby`
      // token — assert the affirmative spelling directly rather than a bare
      // absence check, since the contract text also names `$orderby` (in a
      // "never" clause) to steer authors away from it.
      expect(description).toContain('sort=<field>');
      expect(description).toContain('never $orderby');
    });

    it('relatedList contract text states the negative half: no list-view sort ⇒ no ordering parameter', () => {
      const description = FieldSchema.shape.relatedList.description ?? '';
      expect(description).toContain('no ordering parameter');
      expect(description).toContain('record-id order');
    });

    // [#8704] relatedListFilter — the fourth member of the related-list family.
    it('should accept relatedListFilter (canonical Query-DSL FilterCondition) and round-trip it', () => {
      const field: Field = {
        name: 'account',
        label: 'Account',
        type: 'lookup',
        reference: 'crm_account',
        // The motivating soft-delete case, plus an explicit-operator sibling.
        relatedListFilter: { status: { $ne: 'deleted' }, archived: false },
      };
      const result = FieldSchema.parse(field);
      expect(result.relatedListFilter).toEqual({ status: { $ne: 'deleted' }, archived: false });
    });

    it('relatedListFilter supports the full FilterCondition shape ($and/$or/$not, nested)', () => {
      const result = FieldSchema.parse({
        name: 'project',
        label: 'Project',
        type: 'master_detail',
        reference: 'crm_project',
        relatedListFilter: {
          $and: [{ status: { $nin: ['deleted', 'archived'] } }, { $not: { hidden: true } }],
        },
      });
      expect(result.relatedListFilter).toEqual({
        $and: [{ status: { $nin: ['deleted', 'archived'] } }, { $not: { hidden: true } }],
      });
    });

    // [#8704 ruling condition 1] Reusing FilterConditionSchema — not a new
    // dialect — is what makes the FILTER-axis schema door (#8793 bare preset
    // comparands) cover this position with NO new wiring. This pin measures
    // that the door really reaches the new key.
    it('relatedListFilter is judged by the schema door that refuses a bare date preset as a comparand', () => {
      const r = FieldSchema.safeParse({
        name: 'account',
        label: 'Account',
        type: 'lookup',
        reference: 'crm_account',
        relatedListFilter: { created_at: { $gte: 'last_30_days' } },
      });
      expect(r.success).toBe(false);
      if (!r.success) {
        const issue = r.error.issues.find((i) => i.message.includes('last_30_days'));
        expect(issue, 'the preset refusal must surface through relatedListFilter').toBeTruthy();
        expect(issue!.path).toEqual(['relatedListFilter', 'created_at', '$gte']);
        expect(issue!.message).toContain('Refused at authoring time so the error surfaces where the filter is written.');
      }
    });

    // [#8371 / PR #8936] Dotted filter heads are deliberately NOT judged at
    // this field-agnostic schema door: the field-typed doors own them at query
    // time (ingress `assertFilterFieldsExist` in @objectstack/metadata-protocol,
    // engine `assertFilterIsMaterializable` in @objectstack/objectql, sharing
    // spec's `classifyDottedFilterHead`), and the related-list query composed
    // from this key reaches them like any other `where`. This pin holds the
    // door PLACEMENT — parse-clean here, so a schema-side refusal (which
    // cannot see the CHILD object's field types) does not creep in.
    it('relatedListFilter leaves dotted heads to the field-typed engine doors', () => {
      const r = FieldSchema.safeParse({
        name: 'account',
        label: 'Account',
        type: 'lookup',
        reference: 'crm_account',
        relatedListFilter: { 'project_id.name': 'Acme' },
      });
      expect(r.success).toBe(true);
    });

    it('POSITIVE CONTROL: relatedListFilter with the macro/ISO spellings publishes cleanly', () => {
      for (const relatedListFilter of [
        { created_at: { $gte: '{30_days_ago}' } },
        { created_at: { $gte: '2026-01-15' } },
        { status: { $ne: 'deleted' } },
      ]) {
        const r = FieldSchema.safeParse({
          name: 'account',
          label: 'Account',
          type: 'lookup',
          reference: 'crm_account',
          relatedListFilter,
        });
        expect(r.success, JSON.stringify(relatedListFilter)).toBe(true);
      }
    });

    // [#8704 ruling condition 2] The AND-composition and badge-count-parity
    // clauses are the key's CONTRACT. The auto-derivation that consumes the
    // key lives wholly in objectui (deriveRelatedLists / RecordDetailView —
    // companion card objectui#4664), so the artifact this spec can enforce is
    // the normative contract text every consumer and doc reader is handed.
    // This pin keeps both clauses in the published `.describe()`.
    it('relatedListFilter contract text states AND-composition and badge-count parity', () => {
      const description = FieldSchema.shape.relatedListFilter.description ?? '';
      expect(description).toContain('AND-composed');
      expect(description).toContain('{ [referenceField]: parentId }');
      expect(description).toContain('badge count honors the same composed filter');
      expect(description).toContain('never a user-editable suggestion');
    });

    it('should preserve forward record-picker config (display/columns/filters/depends)', () => {
      const lookupField: Field = {
        name: 'account',
        label: 'Account',
        type: 'lookup',
        reference: 'crm_account',
        displayField: 'name',
        descriptionField: 'industry',
        lookupColumns: ['name', { field: 'annual_revenue', label: 'Revenue', type: 'currency' }],
        lookupPageSize: 20,
        lookupFilters: [{ field: 'status', operator: 'eq', value: 'active' }],
        dependsOn: ['region', { field: 'country', param: 'country_code' }],
        allowCreate: true,
      };

      const result = FieldSchema.parse(lookupField);
      expect(result.displayField).toBe('name');
      expect(result.descriptionField).toBe('industry');
      expect(result.lookupColumns).toHaveLength(2);
      expect(result.lookupPageSize).toBe(20);
      expect(result.lookupFilters?.[0]).toEqual({ field: 'status', operator: 'eq', value: 'active' });
      expect(result.dependsOn).toHaveLength(2);
      expect(result.allowCreate).toBe(true);
    });

    it('builds a lookup with picker config via Field.lookup', () => {
      const f = Field.lookup('crm_account', {
        label: 'Account',
        lookupColumns: ['name', 'industry'],
        lookupFilters: [{ field: 'status', operator: 'eq', value: 'active' }],
      });
      const result = FieldSchema.parse({ name: 'account', ...f });
      expect(result.lookupColumns).toEqual(['name', 'industry']);
      expect(result.lookupFilters?.[0].operator).toBe('eq');
    });
  });

  describe('Calculated Fields', () => {
    it('should accept formula field with expression', () => {
      const formulaField: Field = {
        name: 'full_name',
        label: 'Full Name',
        type: 'formula',
        expression: 'record.first_name + " " + record.last_name',
      };

      expect(() => FieldSchema.parse(formulaField)).not.toThrow();
    });

    it('should accept summary field with operations', () => {
      const summaryField: Field = {
        name: 'total_opportunities',
        label: 'Total Opportunities',
        type: 'summary',
        summaryOperations: {
          object: 'opportunity',
          field: 'amount',
          function: 'sum',
        },
      };

      expect(() => FieldSchema.parse(summaryField)).not.toThrow();
    });

    it('should accept all summary functions', () => {
      const functions = ['count', 'sum', 'min', 'max', 'avg'] as const;

      functions.forEach(fn => {
        const field: Field = {
          name: 'test_summary',
          label: 'Test Summary',
          type: 'summary',
          summaryOperations: {
            object: 'child_object',
            field: 'value',
            function: fn,
          },
        };

        expect(() => FieldSchema.parse(field)).not.toThrow();
      });
    });

    it('should accept a summary field with a filter predicate', () => {
      const field: Field = {
        name: 'received_amount',
        label: 'Received Amount',
        type: 'summary',
        summaryOperations: {
          object: 'procurement_receipt',
          field: 'amount',
          function: 'sum',
          filter: { status: 'received' },
        },
      };

      const parsed = FieldSchema.parse(field);
      expect(parsed.summaryOperations?.filter).toEqual({ status: 'received' });
    });

    it('should accept a filtered count with operator syntax and an explicit relationship field', () => {
      const field: Field = {
        name: 'signup_count',
        label: 'Signups',
        type: 'summary',
        summaryOperations: {
          object: 'engagement',
          field: 'id',
          function: 'count',
          relationshipField: 'publication_id',
          filter: { type: { $in: ['signup', 'trial'] } },
        },
      };

      expect(() => FieldSchema.parse(field)).not.toThrow();
    });

    // [#27462] The describe always said `field` is ignored for count; the
    // schema now agrees: a count may omit it, every other function needs it.
    it('accepts a count with no summaryOperations.field, and parses it unchanged', () => {
      const parsed = FieldSchema.parse({
        name: 'child_count',
        type: 'summary',
        summaryOperations: { object: 'child_object', function: 'count' },
      });
      expect(parsed.summaryOperations).toEqual({ object: 'child_object', function: 'count' });
    });

    it.each(['sum', 'min', 'max', 'avg'] as const)(
      'refuses %s with no summaryOperations.field, at that path, naming the function and the fix',
      (fn) => {
        const result = FieldSchema.safeParse({
          name: 'child_total',
          type: 'summary',
          summaryOperations: { object: 'child_object', function: fn },
        });
        expect(result.success).toBe(false);
        const issues = result.error!.issues;
        expect(issues).toHaveLength(1);
        expect(issues[0]).toMatchObject({ code: 'custom', path: ['summaryOperations', 'field'] });
        expect(issues[0].message).toContain(`\`summaryOperations.function: '${fn}'\` needs \`summaryOperations.field\``);
        expect(issues[0].message).toContain("`function: 'count'`");
      },
    );

    it('summaryFunctionReadsField: only count reads no child field; an unset function still does', () => {
      expect(summaryFunctionReadsField('count')).toBe(false);
      for (const fn of ['sum', 'min', 'max', 'avg']) expect(summaryFunctionReadsField(fn)).toBe(true);
      expect(summaryFunctionReadsField(undefined)).toBe(true);
    });
  });

  describe('Security and Visibility', () => {
    it('should accept hidden and readonly fields', () => {
      const secureField: Field = {
        name: 'secret_key',
        label: 'Secret Key',
        type: 'password',
        hidden: true,
        readonly: true,
      };

      expect(() => FieldSchema.parse(secureField)).not.toThrow();
    });
  });

  describe('Indexing', () => {
    it('should accept indexed fields', () => {
      const indexedField: Field = {
        name: 'email',
        label: 'Email',
        type: 'email',
        unique: true,
        externalId: true,
      };

      expect(() => FieldSchema.parse(indexedField)).not.toThrow();
    });
  });

  describe('Complex Field Examples', () => {
    it('should accept complex field with many properties', () => {
      const complexField: Field = {
        name: 'account_number',
        label: 'Account Number',
        type: 'text',
        description: 'Unique account identifier',
        required: true,
        unique: true,
        maxLength: 20,
        minLength: 10,
        defaultValue: 'ACC-0000',
        externalId: true,
        readonly: false,
        hidden: false,
      };

      expect(() => FieldSchema.parse(complexField)).not.toThrow();
    });
  });
});

describe('Field Factory Helpers', () => {
  describe('Basic Field Types', () => {
    it('should create phone field', () => {
      const phoneField = Field.phone({ label: 'Mobile Phone', required: true });
      
      expect(phoneField.type).toBe('phone');
      expect(phoneField.label).toBe('Mobile Phone');
      expect(phoneField.required).toBe(true);
    });

    it('should create text field', () => {
      const textField = Field.text({ label: 'Name', maxLength: 100 });
      
      expect(textField.type).toBe('text');
      expect(textField.label).toBe('Name');
      expect(textField.maxLength).toBe(100);
    });

    it('should create email field', () => {
      const emailField = Field.email({ label: 'Email Address' });

      expect(emailField.type).toBe('email');
      expect(emailField.label).toBe('Email Address');
    });

    it('should create time field — the same literal shape an author could already write', () => {
      const timeField = Field.time({ label: 'Time' });

      expect(timeField.type).toBe('time');
      expect(timeField.label).toBe('Time');
      expect(() => FieldSchema.parse(timeField)).not.toThrow();
      // Clause-2 pin: the builder must produce exactly the literal form an
      // author could already write today — no accept-set change.
      expect(timeField).toEqual({ type: 'time', label: 'Time' });
    });
  });

  describe('Select Field Factory', () => {
    it('should create select field with string array (old API)', () => {
      const selectField = Field.select(['High', 'Medium', 'Low'], { label: 'Priority' });
      
      expect(selectField.type).toBe('select');
      expect(selectField.label).toBe('Priority');
      expect(selectField.options).toHaveLength(3);
      expect(selectField.options[0]).toEqual({ label: 'High', value: 'high' });
    });

    it('should create select field with SelectOption array in config (new API)', () => {
      const selectField = Field.select({
        label: 'Priority',
        options: [
          { label: 'High Priority', value: 'high', color: '#FF0000' },
          { label: 'Low Priority', value: 'low', color: '#00FF00' },
        ],
      });
      
      expect(selectField.type).toBe('select');
      expect(selectField.label).toBe('Priority');
      expect(selectField.options).toHaveLength(2);
      expect(selectField.options[0].color).toBe('#FF0000');
      expect(selectField.options[1].value).toBe('low');
    });

    it('should create select field with mixed string/object array (new API)', () => {
      const selectField = Field.select({
        label: 'Status',
        options: [
          { label: 'Active', value: 'active', color: '#00AA00' },
          'Inactive',
          'Pending',
        ],
      });
      
      expect(selectField.type).toBe('select');
      expect(selectField.options).toHaveLength(3);
      expect(selectField.options[0]).toEqual({ label: 'Active', value: 'active', color: '#00AA00' });
      expect(selectField.options[1]).toEqual({ label: 'Inactive', value: 'inactive' });
      expect(selectField.options[2]).toEqual({ label: 'Pending', value: 'pending' });
    });

    // #25013 — the shorthand's only transforms are lower-casing and
    // whitespace → `_`. It used to also DELETE every other character, so
    // `'no-overlay'` was declared as `nooverlay`: a value nobody wrote.
    describe('a shorthand string is kept as written beyond the documented transform', () => {
      const issuesOf = (field: unknown) => {
        const result = FieldSchema.safeParse({ name: 'status', ...(field as object) });
        expect(result.success).toBe(false);
        return (result as { error: z.ZodError }).error.issues;
      };

      it('keeps a hyphen, so the value is the one written', () => {
        expect(Field.select(['no-overlay']).options).toEqual([{ label: 'no-overlay', value: 'no-overlay' }]);
        expect(Field.select({ options: ['user-agent-based'] }).options)
          .toEqual([{ label: 'user-agent-based', value: 'user-agent-based' }]);
      });

      it('meets the refusal an explicit `{ value: \'no-overlay\' }` meets — the same issue, the same path', () => {
        const shorthand = issuesOf(Field.select(['open', 'no-overlay']));
        const explicit = issuesOf(Field.select({ options: ['open', { label: 'no-overlay', value: 'no-overlay' }] }));
        expect(shorthand).toEqual(explicit);
        expect(shorthand).toHaveLength(1);
        expect(shorthand[0]).toMatchObject({ code: 'invalid_format', path: ['options', 1, 'value'] });
      });

      it('refuses at module load when an object declares it through `ObjectSchema.create`', () => {
        let thrown: unknown;
        try {
          ObjectSchema.create({ name: 'probe_lock', label: 'Probe', fields: { lock_state: Field.select(['none', 'no-overlay']) } });
        } catch (e) {
          thrown = e;
        }
        expect(thrown).toBeInstanceOf(z.ZodError);
        expect((thrown as z.ZodError).issues.map((i) => [i.code, i.path.join('.')]))
          .toEqual([['invalid_format', 'fields.lock_state.options.1.value']]);
      });

      it('still lower-cases and joins whitespace with `_`, and those values parse', () => {
        const field = Field.select(['In Progress', 'Closed  Won', 'v1.2']);
        expect(field.options.map((o) => o.value)).toEqual(['in_progress', 'closed_won', 'v1.2']);
        expect(FieldSchema.safeParse({ name: 'stage', ...field }).success).toBe(true);
      });
    });
  });

  describe('Lookup and Master-Detail Fields', () => {
    it('should create lookup field', () => {
      const lookupField = Field.lookup('account', { 
        label: 'Account',
      });
      
      expect(lookupField.type).toBe('lookup');
      expect(lookupField.reference).toBe('account');
      expect(lookupField.label).toBe('Account');
    });

    it('should create master_detail field', () => {
      const masterDetailField = Field.masterDetail('parent_object', {
        label: 'Parent',
        deleteBehavior: 'cascade',
      });
      
      expect(masterDetailField.type).toBe('master_detail');
      expect(masterDetailField.reference).toBe('parent_object');
      expect(masterDetailField.deleteBehavior).toBe('cascade');
    });
  });

  describe('Enhanced Field Types', () => {
    it('should accept location field type', () => {
      expect(() => FieldType.parse('location')).not.toThrow();
    });

    it('should accept address field type', () => {
      expect(() => FieldType.parse('address')).not.toThrow();
    });

    it('should accept richtext field type', () => {
      expect(() => FieldType.parse('richtext')).not.toThrow();
    });

    it('should accept code field type', () => {
      expect(() => FieldType.parse('code')).not.toThrow();
    });

    it('should accept color field type', () => {
      expect(() => FieldType.parse('color')).not.toThrow();
    });

    it('should accept rating field type', () => {
      expect(() => FieldType.parse('rating')).not.toThrow();
    });

    it('should accept slider field type', () => {
      expect(() => FieldType.parse('slider')).not.toThrow();
    });

    it('should accept signature field type', () => {
      expect(() => FieldType.parse('signature')).not.toThrow();
    });

    it('should accept qrcode field type', () => {
      expect(() => FieldType.parse('qrcode')).not.toThrow();
    });

    it('should create location field with config', () => {
      const locationField = Field.location({
        label: 'Office Location',
      });

      expect(locationField.type).toBe('location');
      expect(locationField.label).toBe('Office Location');
    });

    it('should create address field with format', () => {
      const addressField = Field.address({
        label: 'Mailing Address',
        required: true,
      });

      expect(addressField.type).toBe('address');
      expect(addressField.required).toBe(true);
    });

    it('should create richtext field', () => {
      const richtextField = Field.richtext({
        label: 'Description',
        maxLength: 5000,
      });
      
      expect(richtextField.type).toBe('richtext');
      expect(richtextField.label).toBe('Description');
    });

    it('should create code field with language', () => {
      const codeField = Field.code('javascript', {
        label: 'Script',
      });

      expect(codeField.type).toBe('code');
      expect(codeField.language).toBe('javascript');
    });

    it('should create color field with format', () => {
      const colorField = Field.color({
        label: 'Brand Color',
      });

      expect(colorField.type).toBe('color');
      expect(colorField.label).toBe('Brand Color');
    });

    it('should create rating field with max rating', () => {
      const ratingField = Field.rating(10, {
        label: 'Customer Satisfaction',
      });

      expect(ratingField.type).toBe('rating');
      // Builder emits the live `max` prop (RatingField reads `max`, not `maxRating`).
      expect(ratingField.max).toBe(10);
    });

    it('should create signature field', () => {
      const signatureField = Field.signature({
        label: 'Customer Signature',
        required: true,
      });
      
      expect(signatureField.type).toBe('signature');
      expect(signatureField.required).toBe(true);
    });

    it('should create slider field with config', () => {
      const sliderField = Field.slider({
        label: 'Volume',
        min: 0,
        max: 100,
        step: 5,
        defaultValue: 50,
      });

      expect(sliderField.type).toBe('slider');
      expect(sliderField.label).toBe('Volume');
      expect(sliderField.min).toBe(0);
      expect(sliderField.max).toBe(100);
      expect(sliderField.step).toBe(5);
    });

    it('should create qrcode field with barcode format', () => {
      const qrcodeField = Field.qrcode({
        label: 'Product Barcode',
      });

      expect(qrcodeField.type).toBe('qrcode');
      expect(qrcodeField.label).toBe('Product Barcode');
    });
  });

  describe('Currency Field Type with Multi-Currency Support', () => {
    it('should create currency field with default config', () => {
      const currencyField = Field.currency({
        name: 'contract_amount',
        label: 'Contract Amount',
      });
      
      expect(currencyField.type).toBe('currency');
      expect(currencyField.name).toBe('contract_amount');
      expect(currencyField.label).toBe('Contract Amount');
    });

    it('should create currency field with dynamic currency mode (default)', () => {
      const currencyField = Field.currency({
        name: 'price',
        label: 'Price',
        currencyConfig: {
          currencyMode: 'dynamic',
          defaultCurrency: 'USD',
        },
      });
      
      expect(currencyField.type).toBe('currency');
      expect(currencyField.currencyConfig?.currencyMode).toBe('dynamic');
      expect(currencyField.currencyConfig?.defaultCurrency).toBe('USD');
    });

    it('should create currency field with fixed currency mode', () => {
      const currencyField = Field.currency({
        name: 'salary',
        label: 'Salary',
        currencyConfig: {
          currencyMode: 'fixed',
          defaultCurrency: 'CNY',
        },
      });
      
      expect(currencyField.type).toBe('currency');
      expect(currencyField.currencyConfig?.currencyMode).toBe('fixed');
      expect(currencyField.currencyConfig?.defaultCurrency).toBe('CNY');
    });

    it('should validate currency field with valid config', () => {
      const validField = {
        name: 'revenue',
        label: 'Revenue',
        type: 'currency' as const,
        currencyConfig: {
          currencyMode: 'dynamic' as const,
          defaultCurrency: 'EUR',
        },
      };

      const result = FieldSchema.safeParse(validField);
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.currencyConfig?.currencyMode).toBe('dynamic');
        expect(result.data.currencyConfig?.defaultCurrency).toBe('EUR');
      }
    });

    it('should apply default values for currency config', () => {
      const field = {
        name: 'amount',
        label: 'Amount',
        type: 'currency' as const,
        currencyConfig: {},
      };

      const result = FieldSchema.parse(field);
      // #19992: no baked `precision: 2` any more; #27157: no baked `'CNY'`.
      expect(result.currencyConfig).toEqual({ currencyMode: 'dynamic' });
    });

    it('refuses a currencyConfig `precision` of any value as an unknown key, not as a bad number', () => {
      // -1 and 11 used to be refused by the key's own 0..10 bounds; 2 used to
      // parse. All three now meet the same refusal: the key is not declared.
      for (const precision of [-1, 11, 2]) {
        const result = FieldSchema.safeParse({
          name: 'amount', label: 'Amount', type: 'currency' as const,
          currencyConfig: { precision },
        });
        expect(result.success, `precision: ${precision}`).toBe(false);
        const issues = result.error!.issues;
        expect(issues).toHaveLength(1);
        expect(issues[0]!.code).toBe('unrecognized_keys');
        expect(issues[0]!.path).toEqual(['currencyConfig']);
        expect(issues[0]!.message).toContain('Delete the key.');
      }
    });

    it('should reject invalid currency codes', () => {
      const invalidField = {
        name: 'price',
        label: 'Price',
        type: 'currency' as const,
        currencyConfig: {
          defaultCurrency: 'US', // Must be 3 characters
        },
      };

      expect(() => FieldSchema.parse(invalidField)).toThrow();

      const tooLongCurrency = {
        name: 'price',
        label: 'Price',
        type: 'currency' as const,
        currencyConfig: {
          defaultCurrency: 'USDD',
        },
      };

      expect(() => FieldSchema.parse(tooLongCurrency)).toThrow();
    });

    it('should accept valid currency modes', () => {
      const dynamicMode = {
        name: 'price1',
        label: 'Price 1',
        type: 'currency' as const,
        currencyConfig: {
          currencyMode: 'dynamic' as const,
        },
      };

      const fixedMode = {
        name: 'price2',
        label: 'Price 2',
        type: 'currency' as const,
        currencyConfig: {
          currencyMode: 'fixed' as const,
          defaultCurrency: 'EUR',
        },
      };

      expect(() => FieldSchema.parse(dynamicMode)).not.toThrow();
      expect(() => FieldSchema.parse(fixedMode)).not.toThrow();
    });

    it('should work with other field properties', () => {
      const currencyField = Field.currency({
        name: 'budget',
        label: 'Project Budget',
        required: true,
        readonly: false,
        description: 'Total budget for the project',
        currencyConfig: {
          currencyMode: 'dynamic',
          defaultCurrency: 'USD',
        },
      });
      
      expect(currencyField.type).toBe('currency');
      expect(currencyField.required).toBe(true);
      expect(currencyField.readonly).toBe(false);
      expect(currencyField.description).toBe('Total budget for the project');
    });

    it('accepts a cryptocurrency code as a fixed currency — with no decimal-places key to declare', () => {
      // Codes are validated by length only, so BTC is legal under `fixed`.
      // Before #19992 this test declared `precision: 8` for the satoshi; that
      // key was never read by any renderer and is now refused. The field
      // parses with exactly the two currency keys.
      const cryptoField = Field.currency({
        name: 'btc_balance',
        label: 'Bitcoin Balance',
        currencyConfig: {
          currencyMode: 'fixed',
          defaultCurrency: 'BTC',
        },
      });
      
      expect(cryptoField.type).toBe('currency');
      const parsed = FieldSchema.parse(cryptoField);
      expect(parsed.currencyConfig).toEqual({ currencyMode: 'fixed', defaultCurrency: 'BTC' });
    });
  });

  describe('Vector Field Type for AI/ML Embeddings', () => {
    it('should accept vector field type', () => {
      expect(() => FieldType.parse('vector')).not.toThrow();
    });

    it('should create vector field with default config', () => {
      const vectorField = Field.vector(1536, {
        name: 'embedding',
        label: 'Text Embedding',
      });
      
      expect(vectorField.type).toBe('vector');
      expect(vectorField.name).toBe('embedding');
      expect(vectorField.label).toBe('Text Embedding');
      // Builder emits the live flat `dimensions` prop (renderer reads it);
      // it no longer synthesizes the dead `vectorConfig` block.
      expect(vectorField.dimensions).toBe(1536);
      expect((vectorField as Record<string, unknown>).vectorConfig).toBeUndefined();
    });

  });
});

// ============================================================================
// Protocol Improvement Tests: Field group and conditionalRequired
// ============================================================================

describe('FieldSchema - group property', () => {
  it('should accept a field with group', () => {
    const result = FieldSchema.parse({
      type: 'text',
      group: 'contact_info',
    });
    expect(result.group).toBe('contact_info');
  });

  it('should accept a field without group (optional)', () => {
    const result = FieldSchema.parse({
      type: 'text',
    });
    expect(result.group).toBeUndefined();
  });
});

describe('FieldSchema — the `conditionalRequired` alias is REMOVED', () => {
  // #3754 lowered the alias into `requiredWhen` and dropped it from the output.
  // Protocol 17 removed it from the spec entirely, tombstoned rather than
  // deleted because `FieldSchema` was not `.strict()` then (#3726 / #3733).
  // The field shape is strict now, and the tombstone was a 16.x retirement
  // kit, so it aged out on #25767 (ADR-0087 D2 = A): the key is refused as a
  // strict unknown key, and the refusal's trailing sentence names the
  // protocol upgrade guide, where the `requiredWhen` prescription lives. What
  // these pins keep is the half that matters — never a silent strip.
  it('refuses an authored `conditionalRequired` as a strict unknown key instead of silently stripping it', () => {
    expect(() => FieldSchema.parse({
      type: 'text',
      conditionalRequired: "status = 'closed_won'",
    })).toThrow(/Unrecognized key\(s\) on this field: `conditionalRequired`/);
  });

  it('points the refusal at the upgrade guide, where the prescription now lives', () => {
    let message = '';
    try {
      FieldSchema.parse({ type: 'text', conditionalRequired: 'amount > 1000' });
    } catch (err) {
      message = String(err);
    }
    expect(message).toContain('Keys retired before the previous protocol major are no longer prescribed here');
    expect(message).toContain('https://objectstack.ai/docs/protocol-upgrade');
    expect(message).not.toContain('os migrate meta');
  });

  it('refuses it even when the canonical `requiredWhen` is also present', () => {
    expect(() => FieldSchema.parse({
      type: 'text',
      requiredWhen: "record.status == 'sent'",
      conditionalRequired: 'record.amount > 1000',
    })).toThrow(/Unrecognized key\(s\) on this field: `conditionalRequired`/);
  });

  it('refuses it on the real authoring path — a field nested in an object', () => {
    // The removal has to bite where authors actually write fields, not only in
    // a bare `FieldSchema.parse()`.
    expect(() => ObjectSchema.parse({
      name: 'crm_deal',
      label: 'Deal',
      fields: {
        amount: { type: 'currency', conditionalRequired: "record.stage == 'closing'" },
      },
    })).toThrow(/Unrecognized key\(s\) on this field: `conditionalRequired`/);
  });

  it('accepts the canonical `requiredWhen`, alone or beside `required`', () => {
    const result = FieldSchema.parse({
      type: 'text',
      required: false,
      requiredWhen: 'amount > 1000',
    });
    expect(result.required).toBe(false);
    expect(result.requiredWhen).toEqual({ dialect: 'cel', source: 'amount > 1000' });
    expect('conditionalRequired' in result).toBe(false);
  });

  it('accepts a field that declares neither', () => {
    const result = FieldSchema.parse({ type: 'text' });
    expect(result.requiredWhen).toBeUndefined();
    expect('conditionalRequired' in result).toBe(false);
  });
});

describe('FieldSchema - conditional field rules (visibleWhen / readonlyWhen / requiredWhen)', () => {
  it('accepts CEL predicates and normalizes them to the { dialect, source } envelope', () => {
    const result = FieldSchema.parse({
      type: 'currency',
      visibleWhen: "record.type == 'invoice'",
      readonlyWhen: "record.status == 'paid'",
      requiredWhen: "record.status == 'sent'",
    });
    expect(result.visibleWhen).toEqual({ dialect: 'cel', source: "record.type == 'invoice'" });
    expect(result.readonlyWhen).toEqual({ dialect: 'cel', source: "record.status == 'paid'" });
    expect(result.requiredWhen).toEqual({ dialect: 'cel', source: "record.status == 'sent'" });
  });

  it('all three are optional', () => {
    const result = FieldSchema.parse({ type: 'text' });
    expect(result.visibleWhen).toBeUndefined();
    expect(result.readonlyWhen).toBeUndefined();
    expect(result.requiredWhen).toBeUndefined();
  });

  it('requiredWhen has no alias left to coexist with', () => {
    // The original assertion pinned the two keys as coexisting in the output;
    // #3754 inverted it to "canonical wins, alias dropped"; #3855 removes the
    // alias outright, so the pair is now unrepresentable at the input too — the
    // strongest form of the same guarantee. The alias's tombstone aged out at
    // 18 (#25767), so the refusal is the strict unknown-key one, guide link and all.
    expect(() => FieldSchema.parse({
      type: 'text',
      requiredWhen: "record.status == 'sent'",
      conditionalRequired: "record.status == 'closed_won'",
    })).toThrow(/`conditionalRequired`[\s\S]*https:\/\/objectstack\.ai\/docs\/protocol-upgrade/);

    const result = FieldSchema.parse({ type: 'text', requiredWhen: "record.status == 'sent'" });
    expect(result.requiredWhen).toEqual({ dialect: 'cel', source: "record.status == 'sent'" });
    expect('conditionalRequired' in result).toBe(false);
  });
});


describe('ADR-0066 D3 — field-level requiredPermissions', () => {
  it('FieldSchema accepts requiredPermissions', () => {
    const f = FieldSchema.parse({ type: 'number', requiredPermissions: ['view_salary'] });
    expect(f.requiredPermissions).toEqual(['view_salary']);
  });
  it('Field.text passes requiredPermissions through the builder', () => {
    const f: any = Field.text({ label: 'SSN', requiredPermissions: ['view_pii'] });
    expect(f.requiredPermissions).toEqual(['view_pii']);
  });
  it('requiredPermissions is optional (absent ⇒ undefined)', () => {
    const f = FieldSchema.parse({ type: 'text' });
    expect(f.requiredPermissions).toBeUndefined();
  });
});

describe('ADR-0113 — required is a write contract; storage.notNull is the column constraint', () => {
  it('storage.notNull parses and is independent of required', () => {
    // The engine-populated-column posture: storage constraint, no write contract.
    const f = FieldSchema.parse({ type: 'text', storage: { notNull: true } });
    expect(f.storage?.notNull).toBe(true);
    expect(f.required).toBe(false);
  });
  it('required alone declares NO storage constraint', () => {
    const f = FieldSchema.parse({ type: 'text', required: true });
    expect(f.storage).toBeUndefined();
  });
  it('the classic strict posture combines both', () => {
    const f = FieldSchema.parse({ type: 'text', required: true, storage: { notNull: true } });
    expect(f.required).toBe(true);
    expect(f.storage?.notNull).toBe(true);
  });
  it('REJECTS storage.notNull combined with requiredWhen — a conditional contract cannot be an unconditional constraint', () => {
    expect(() => FieldSchema.parse({
      type: 'currency',
      requiredWhen: "record.status == 'sent'",
      storage: { notNull: true },
    })).toThrow(/storage\.notNull.*requiredWhen|requiredWhen.*storage\.notNull/s);
  });
  it('the rejection carries the prescription (both valid alternatives named)', () => {
    let message = '';
    try {
      FieldSchema.parse({ type: 'currency', requiredWhen: 'record.x', storage: { notNull: true } });
    } catch (e) {
      message = String((e as Error).message);
    }
    expect(message).toMatch(/required: true/);
    expect(message).toMatch(/ADR-0113/);
  });
  it('storage is strict — unknown storage keys reject', () => {
    expect(() => FieldSchema.parse({ type: 'text', storage: { collation: 'C' } })).toThrow();
  });
});

/**
 * Commit 0ee32edef — the flattened column-constraint spellings must not be renamed onto
 * `required`.
 *
 * The defect these pin against was not a silent one: the refusal fired, loudly,
 * and then prescribed `required` — the one key ADR-0113 exists to say is NOT the
 * column constraint. The author complied and got a nullable column plus a write
 * gate, with nothing downstream to refuse it. So the assertions come in pairs:
 * the ADR-0113 sentence is PRESENT, and the rename to `required` is ABSENT.
 * Asserting only the first would pass on a message that carried both.
 *
 * `not_null` is pinned separately from `notNull` on purpose. The two channels
 * fold differently — `aliases` is indexed by `aliasProbe` (case and `_`/`-`
 * folded), exact `guidance` is not — so a repair that moved the entry between
 * them without a pattern would keep `notNull` green while `not_null` fell
 * through to the edit-distance fallback, and no single-spelling pin would see it.
 */
describe('ADR-0113 — flat `notNull` spellings prescribe `storage.notNull`, never `required`', () => {
  const refusalMessage = (field: Record<string, unknown>): string => {
    const r = FieldSchema.safeParse({ type: 'text', label: 'F', ...field });
    expect(r.success).toBe(false);
    if (r.success) throw new Error('unreachable — the key was ADMITTED, not refused');
    const issue = r.error.issues.find((i) => i.code === 'unrecognized_keys');
    expect(issue, 'the key must be refused as unrecognized, not accepted').toBeDefined();
    return String(issue!.message);
  };

  // The three flattened spellings an author actually reaches for. `notNull` and
  // `not_null` are what the card measured being renamed onto `required`;
  // `storageNotNull` already carried the sentence and must keep it.
  for (const spelling of ['notNull', 'not_null', 'storageNotNull']) {
    it(`\`${spelling}\` is refused WITH the ADR-0113 sentence and WITHOUT a rename to \`required\``, () => {
      const message = refusalMessage({ [spelling]: true });

      // Lit: the correct target is named, nested spelling and all.
      expect(message).toContain('storage: { notNull: true }');
      expect(message).toContain('ADR-0113');

      // Dark: the rename channel did not answer. `Did you mean` is the rename
      // channel's own template (`suggestions.zod.ts`), so its absence is what
      // proves the alias row is gone rather than merely outvoted.
      expect(message).not.toMatch(/Did you mean/);
      expect(message).not.toMatch(/→ `required`/);
    });
  }

  it('names the write contract too, so an author who meant `required` is not sent the other way', () => {
    // The defect is that the author cannot tell which of the two axes they are
    // getting. A prescription naming only the column half would fix the
    // measured direction and open the mirror-image one.
    const message = refusalMessage({ notNull: true });
    expect(message).toContain('`required`');
    expect(message).toMatch(/WRITE contract/);
  });

  it('the genuine write-contract synonyms still RENAME onto `required` (the set is anchored)', () => {
    // Guards the blast radius of the pattern: ADR-0113 moved neither of these,
    // and `/^(?:storage[_-]?)?not[_-]?null$/i` must not reach them.
    for (const spelling of ['isRequired', 'mandatory']) {
      const message = refusalMessage({ [spelling]: true });
      expect(message).toMatch(/Did you mean/);
      expect(message).toContain('`required`');
      expect(message).not.toContain('ADR-0113');
    }
  });

  it('clause \u2461 — both spellings are REFUSED, before and after; only the sentence moved', () => {
    // A `guidance` / `guidanceSets` table decorates a rejection and never
    // admits a key (`strict-object.ts`: it "runs only from the
    // `unrecognized_keys` path"). This pin is what would go red if a future
    // edit turned either spelling into an accepted key.
    for (const spelling of ['notNull', 'not_null', 'storageNotNull']) {
      const r = FieldSchema.safeParse({ type: 'text', label: 'F', [spelling]: true });
      expect(r.success, `\`${spelling}\` must stay REFUSED — it is not an authorable key`).toBe(false);
    }
  });

  it('the instrument can still say "fine" — the real keys parse', () => {
    // Negative controls, so a pin above cannot pass by refusing everything.
    expect(FieldSchema.parse({ type: 'text', label: 'F' }).storage).toBeUndefined();
    expect(FieldSchema.parse({ type: 'text', label: 'F', storage: { notNull: true } }).storage?.notNull)
      .toBe(true);
  });
});

describe('FieldSchema — authored `radio` + `multiple: true` is REFUSED (ruled: at the entrance, never rendered as checkboxes)', () => {
  // Option C rejects the contradiction at the entrance: the data layer
  // honoured the flag while the widget rendered a single-value radio group —
  // declared multi, rendered single, zero diagnostics. The other half of the
  // same ruling is that the field-value.zod.ts sets stay UNTOUCHED (at-rest
  // data keeps its read path); the last pin below trips a future "cleanup".

  it('REJECTS radio + multiple: true, naming the field and the illegal pair on the `multiple` path', () => {
    const r = FieldSchema.safeParse({ name: 'severity', type: 'radio', multiple: true });
    expect(r.success).toBe(false);
    if (!r.success) {
      const issue = r.error.issues.find((i) => i.path.join('.') === 'multiple');
      expect(issue).toBeDefined();
      expect(issue!.message).toMatch(/"severity"/);
      expect(issue!.message).toMatch(/'radio'/);
      expect(issue!.message).toMatch(/multiple: true/);
    }
  });

  it('the rejection carries the prescription — all three correctly-named multi-choice types', () => {
    const r = FieldSchema.safeParse({ name: 'labels', type: 'radio', multiple: true });
    expect(r.success).toBe(false);
    if (!r.success) {
      const message = r.error.issues.map((i) => i.message).join('\n');
      expect(message).toMatch(/`checkboxes`/);
      expect(message).toMatch(/`multiselect`/);
      expect(message).toMatch(/`tags`/);
    }
  });

  it('fires through ObjectSchema too — the publish path an object document crosses', () => {
    const r = ObjectSchema.safeParse({
      name: 'crm_lead',
      label: 'Lead',
      fields: {
        severity: { type: 'radio', multiple: true, options: [{ label: 'Low', value: 'low' }, { label: 'High', value: 'high' }] },
      },
    });
    expect(r.success).toBe(false);
    if (!r.success) {
      const messages = r.error.issues.map((i) => i.message).join('\n');
      expect(messages).toMatch(/`checkboxes`/);
    }
  });

  it('radio WITHOUT `multiple` stays accepted — and the key materializes its usual `false`', () => {
    const f = FieldSchema.parse({ name: 'severity', type: 'radio', options: [{ label: 'Low', value: 'low' }, { label: 'High', value: 'high' }] });
    expect(f.multiple).toBe(false);
  });

  it('radio + authored `multiple: false` stays accepted — the refusal reads only the authored `true`', () => {
    const f = FieldSchema.parse({ name: 'severity', type: 'radio', multiple: false, options: [{ label: 'Low', value: 'low' }] });
    expect(f.multiple).toBe(false);
  });

  it('parse(parse(x)) is stable — the materialized `multiple: false` re-parses cleanly', () => {
    const once = FieldSchema.parse({ name: 'severity', label: 'Severity', type: 'radio', options: [{ label: 'Low', value: 'low' }, { label: 'High', value: 'high' }] });
    const twice = FieldSchema.parse(once);
    expect(twice).toEqual(once);
  });

  it('the prescribed multi-choice types all still parse — with and without the redundant flag', () => {
    for (const type of ['checkboxes', 'multiselect', 'tags']) {
      expect(() => FieldSchema.parse({ name: 'labels', type, options: [{ label: 'Alpha', value: 'alpha' }, { label: 'Beta', value: 'beta' }] })).not.toThrow();
      // Inherently-multi types tolerated a redundant `multiple: true` before
      // this refusal and still do — the refusal is radio-scoped.
      expect(() => FieldSchema.parse({ name: 'labels', type, options: [{ label: 'Alpha', value: 'alpha' }, { label: 'Beta', value: 'beta' }], multiple: true })).not.toThrow();
    }
  });

  it('`select` + multiple: true — the multi-capable sibling on the same parse branch — stays accepted', () => {
    const f = FieldSchema.parse({ name: 'labels', type: 'select', options: [{ label: 'Alpha', value: 'alpha' }, { label: 'Beta', value: 'beta' }], multiple: true });
    expect(f.multiple).toBe(true);
  });

  it('UNTOUCHED-HALF PIN — `radio` stays in MULTI_CAPABLE_TYPES and isMultiValueField still promotes it', () => {
    // The ruling's other half: at-rest data written under the old contract
    // keeps its read path. A "cleanup" that drops `radio` from the set is
    // Option B (spec-set narrowing + stored-shape migration), explicitly NOT
    // taken — this pin makes that cleanup trip a test instead of landing
    // silently.
    expect(MULTI_CAPABLE_TYPES.has('radio')).toBe(true);
    expect(isMultiValueField({ type: 'radio', multiple: true })).toBe(true);
  });
});

describe('FieldSchema — authored `multiple: true` on a NON-MULTI-CAPABLE type is REFUSED (ruled: one definition of multi-value, the radio rule generalised)', () => {
  // The #11437 radio rule generalised. `multiple` used to parse cleanly on
  // every type: the UI rendered a single value, driver-sql built a JSON ARRAY
  // column (`isJsonField`'s `|| !!field.multiple` clause), and `isMultiValueField`
  // answered "not multi-value" for the same field — so a consumer that shaped
  // its query from the spec predicate composed `=` against a JSON column and
  // the driver answered 400. One definition of multi-valued, enforced here.

  const NON_DECLARABLE = ['text', 'textarea', 'number', 'boolean', 'date', 'datetime',
    'master_detail', 'tree', 'json', 'avatar', 'video', 'audio', 'formula', 'signature'] as const;

  it('REJECTS every non-declarable type, naming the field, the type and the illegal pair on the `multiple` path', () => {
    for (const type of NON_DECLARABLE) {
      const def: Record<string, unknown> = { name: 'several', type, multiple: true };
      if (type === 'master_detail' || type === 'tree') def.reference = 'account';
      const r = FieldSchema.safeParse(def);
      expect(r.success, `\`${type}\` + multiple: true must be REFUSED`).toBe(false);
      if (!r.success) {
        const issue = r.error.issues.find((i) => i.path.join('.') === 'multiple');
        expect(issue, `\`${type}\` must raise its issue on the \`multiple\` path`).toBeDefined();
        expect(issue!.message).toMatch(/"several"/);
        expect(issue!.message).toContain(`'${type}'`);
        expect(issue!.message).toMatch(/multiple: true/);
      }
    }
  });

  it('the rejection carries a remedy naming a multi-capable alternative (the ruling\'s own prescription)', () => {
    const text = FieldSchema.safeParse({ name: 'labels', type: 'text', multiple: true });
    expect(text.success).toBe(false);
    if (!text.success) {
      const message = text.error.issues.map((i) => i.message).join('\n');
      expect(message).toMatch(/`multiselect`/);
      expect(message).toMatch(/`checkboxes`/);
      expect(message).toMatch(/`tags`/);
      expect(message).toMatch(/`lookup`/);
    }
    // A reference type gets the reference-shaped remedy instead of the option list.
    for (const type of ['master_detail', 'tree']) {
      const r = FieldSchema.safeParse({ name: 'parents', type, reference: 'account', multiple: true });
      expect(r.success).toBe(false);
      if (!r.success) {
        const message = r.error.issues.map((i) => i.message).join('\n');
        expect(message).toMatch(/`lookup`/);
      }
    }
    // A media type gets the media-shaped remedy.
    const avatar = FieldSchema.safeParse({ name: 'faces', type: 'avatar', multiple: true });
    expect(avatar.success).toBe(false);
    if (!avatar.success) {
      const message = avatar.error.issues.map((i) => i.message).join('\n');
      expect(message).toMatch(/`file`/);
      expect(message).toMatch(/`image`/);
    }
  });

  it('the remedy enumeration is DERIVED from the two sets, and never offers `radio` (which its own rule refuses)', () => {
    // #12017 two-copies failure shape: a hand-written enumeration goes stale.
    const r = FieldSchema.safeParse({ name: 'labels', type: 'text', multiple: true });
    expect(r.success).toBe(false);
    if (!r.success) {
      const message = r.error.issues.find((i) => i.path.join('.') === 'multiple')!.message;
      for (const t of [...MULTI_CAPABLE_TYPES, ...MULTI_OPTION_TYPES]) {
        if (t === 'radio') continue;
        expect(message, `the remedy list must name \`${t}\``).toContain(`\`${t}\``);
      }
      // `radio` + `multiple: true` is refused by #11437, so offering it would
      // send the author from one refusal straight into another.
      expect(message).not.toContain('`radio`');
    }
  });

  it('every DECLARABLE type still accepts `multiple: true` — the negative control', () => {
    for (const type of [...MULTI_CAPABLE_TYPES, ...MULTI_OPTION_TYPES]) {
      if (type === 'radio') continue; // its own #11437 refusal, pinned above
      const def: Record<string, unknown> = { name: 'several', type, multiple: true };
      if (type === 'lookup') def.reference = 'account';
      if (['select', 'multiselect', 'checkboxes'].includes(type)) {
        def.options = [{ label: 'Alpha', value: 'alpha' }, { label: 'Beta', value: 'beta' }];
      }
      const r = FieldSchema.safeParse(def);
      expect(r.success, `\`${type}\` + multiple: true must stay ACCEPTED`).toBe(true);
    }
  });

  it('`multiple: false` and an absent `multiple` stay accepted on a non-declarable type', () => {
    // The refusal reads only the AUTHORED `true`; `multiple` materializes
    // `.default(false)`, so this check can never fire on a defaulted value.
    expect(FieldSchema.parse({ name: 'body', type: 'text' }).multiple).toBe(false);
    expect(FieldSchema.parse({ name: 'body', type: 'text', multiple: false }).multiple).toBe(false);
  });

  it('parse(parse(x)) is stable on a non-declarable type — the materialized `false` re-parses cleanly', () => {
    const once = FieldSchema.parse({ name: 'body', label: 'Body', type: 'text' });
    expect(FieldSchema.parse(once)).toEqual(once);
  });

  it('fires through ObjectSchema too — the publish path an object document crosses', () => {
    const r = ObjectSchema.safeParse({
      name: 'crm_lead',
      label: 'Lead',
      fields: { notes: { type: 'text', label: 'Notes', multiple: true } },
    });
    expect(r.success).toBe(false);
    if (!r.success) {
      expect(r.error.issues.map((i) => i.message).join('\n')).toMatch(/multiple: true/);
    }
  });

  it('`radio` keeps its OWN narrower message — the two refusals never double-fire', () => {
    const r = FieldSchema.safeParse({ name: 'severity', type: 'radio', multiple: true });
    expect(r.success).toBe(false);
    if (!r.success) {
      const onMultiple = r.error.issues.filter((i) => i.path.join('.') === 'multiple');
      expect(onMultiple).toHaveLength(1);
      expect(onMultiple[0].message).toMatch(/a radio group is single-choice by definition/);
    }
  });

  it('UNTOUCHED-HALF PIN — the ruling leaves `MULTI_CAPABLE_TYPES` and `isMultiValueField` alone', () => {
    // Item 1 of the ruling states both are untouched: at-rest data keeps its
    // read path, and the entrance is where the shape is refused. A "cleanup"
    // that widens either to match the old driver behaviour trips this.
    expect([...MULTI_CAPABLE_TYPES].sort()).toEqual(['file', 'image', 'lookup', 'radio', 'select', 'user']);
    expect(isMultiValueField({ type: 'text', multiple: true })).toBe(false);
    expect(isMultiValueField({ type: 'master_detail', multiple: true })).toBe(false);
    expect(isMultiValueField({ type: 'tree', multiple: true })).toBe(false);
  });
});
describe('FieldSchema — `placeholder` is a DECLARED key (ruled: the renderers already apply it)', () => {
  // The reverse of the pre-#9019 posture: `placeholder` used to be refused by
  // name via FIELD_KEY_GUIDANCE ("never a FieldSchema key. Author hint text
  // through `inlineHelpText` or `description`."). The 2026-08-16 maintainer
  // ruling flipped the producer: four shipped objectui render surfaces apply
  // an object-field-level placeholder at render time (plugin-form,
  // plugin-detail, app-shell resolveActionParams, apps/console FormPage), so
  // the declaration was the missing half. These are the accept-side pins.

  it('parses and round-trips on a minimal field', () => {
    const f = FieldSchema.parse({ name: 'nickname', label: 'Nickname', type: 'text', placeholder: 'Enter a nickname' });
    expect(f.placeholder).toBe('Enter a nickname');
  });

  it('coexists with BOTH hint siblings — three distinct surfaces, none aliased onto another', () => {
    const f = FieldSchema.parse({
      type: 'text',
      placeholder: 'in-input hint',
      inlineHelpText: 'always-visible help under the input',
      description: 'tooltip/developer documentation',
    });
    expect(f.placeholder).toBe('in-input hint');
    expect(f.inlineHelpText).toBe('always-visible help under the input');
    expect(f.description).toBe('tooltip/developer documentation');
  });

  it('is optional — absence stays absent (no default materializes)', () => {
    const f = FieldSchema.parse({ type: 'text' });
    expect('placeholder' in f).toBe(false);
  });

  it('rejects a non-string value', () => {
    expect(() => FieldSchema.parse({ type: 'text', placeholder: 123 })).toThrow();
    expect(() => FieldSchema.parse({ type: 'text', placeholder: { en: 'x' } })).toThrow();
  });

  it('is not type-restricted at the schema level (flat on FieldSchema, like scale/min)', () => {
    expect(() => FieldSchema.parse({ type: 'textarea', placeholder: 'x' })).not.toThrow();
    expect(() => FieldSchema.parse({ type: 'number', placeholder: 'x' })).not.toThrow();
  });

  it('does not disturb FieldSchema unknown-key strictness', () => {
    expect(() => FieldSchema.parse({
      type: 'text',
      placeholder: 'x',
      totallyBogusKey: true,
    } as unknown as Field)).toThrow(/Unrecognized key/);
  });

  it('the `.describe()` prose carries the three-way distinction (feeds the generated reference page)', () => {
    const js = z.toJSONSchema(FieldSchema as unknown as z.ZodType, {
      unrepresentable: 'any',
      io: 'input',
    }) as { properties?: Record<string, { type?: string; description?: string }> };
    const prop = js.properties?.placeholder;
    expect(prop).toBeDefined();
    expect(prop!.type).toBe('string');
    expect(prop!.description).toMatch(/inlineHelpText/);
    expect(prop!.description).toMatch(/description/);
  });

  it('parses inside an object document — the PUT /meta authoring shape that used to 422', () => {
    const obj = ObjectSchema.parse({
      name: 'crm_lead',
      label: 'Lead',
      fields: {
        nickname: { type: 'text', label: 'Nickname', placeholder: 'e.g. Jay' },
      },
    });
    expect((obj.fields as Record<string, { placeholder?: string }>).nickname.placeholder).toBe('e.g. Jay');
  });
});

describe('FieldSchema — `maskingRule` is a DECLARED key (ruled: partial masking, enforced at runtime)', () => {
  // Re-introduction of the key pruned 2026-06 as dead-in-both-layers — this
  // time landing in the same PR as its runtime consumer (plugin-security's
  // FieldMasker partial masking), the enforce side of ADR-0049. These are the
  // accept-side pins; the enforcement pins live in
  // packages/plugins/plugin-security/src/field-masking-rule.test.ts.

  it('parses every closed preset', () => {
    for (const preset of ['phone', 'id_card', 'bank_account', 'email', 'name']) {
      const f = FieldSchema.parse({ type: 'text', maskingRule: preset });
      expect(f.maskingRule).toBe(preset);
    }
  });

  it('parses the keepHead/keepTail escape hatch', () => {
    const f = FieldSchema.parse({ type: 'text', maskingRule: { keepHead: 2, keepTail: 3 } });
    expect(f.maskingRule).toEqual({ keepHead: 2, keepTail: 3 });
  });

  it('rejects a free-form format string — the enum is CLOSED (the ruling: no format strings)', () => {
    expect(() => FieldSchema.parse({ type: 'text', maskingRule: 'ssn' })).toThrow();
    expect(() => FieldSchema.parse({ type: 'text', maskingRule: '***-##' })).toThrow();
  });

  it('rejects a malformed keep form (negative, non-integer, missing or unknown keys)', () => {
    expect(() => FieldSchema.parse({ type: 'text', maskingRule: { keepHead: -1, keepTail: 0 } })).toThrow();
    expect(() => FieldSchema.parse({ type: 'text', maskingRule: { keepHead: 1.5, keepTail: 0 } })).toThrow();
    expect(() => FieldSchema.parse({ type: 'text', maskingRule: { keepHead: 1 } })).toThrow();
    expect(() => FieldSchema.parse({ type: 'text', maskingRule: { keepHead: 1, keepTail: 1, format: 'x' } })).toThrow();
  });

  it('accepts { keepHead: 0, keepTail: 0 } — an explicit full mask is legal', () => {
    const f = FieldSchema.parse({ type: 'text', maskingRule: { keepHead: 0, keepTail: 0 } });
    expect(f.maskingRule).toEqual({ keepHead: 0, keepTail: 0 });
  });

  it('is optional — absence stays absent', () => {
    const f = FieldSchema.parse({ type: 'text' });
    expect('maskingRule' in f).toBe(false);
  });

  it('coexists with requiredPermissions — the unmask gate is the SAME ADR-0066 D3 evaluation', () => {
    const f = FieldSchema.parse({
      type: 'text',
      maskingRule: 'phone',
      requiredPermissions: ['view_full_pii'],
    });
    expect(f.maskingRule).toBe('phone');
    expect(f.requiredPermissions).toEqual(['view_full_pii']);
  });

  it('does not disturb FieldSchema unknown-key strictness', () => {
    expect(() => FieldSchema.parse({
      type: 'text',
      maskingRule: 'phone',
      totallyBogusKey: true,
    } as unknown as Field)).toThrow(/Unrecognized key/);
  });

  it('parses inside an object document — the PUT /meta authoring shape', () => {
    const obj = ObjectSchema.parse({
      name: 'crm_contact',
      label: 'Contact',
      fields: {
        phone: { type: 'phone', label: 'Phone', maskingRule: 'phone', requiredPermissions: ['view_full_pii'] },
      },
    });
    expect((obj.fields as Record<string, { maskingRule?: unknown }>).phone.maskingRule).toBe('phone');
  });

  it('the `.describe()` prose names the presets and the single-channel contract (feeds the reference page)', () => {
    const js = z.toJSONSchema(FieldSchema as unknown as z.ZodType, {
      unrepresentable: 'any',
      io: 'input',
    }) as { properties?: Record<string, { description?: string }> };
    const prop = js.properties?.maskingRule;
    expect(prop).toBeDefined();
    expect(prop!.description).toMatch(/phone/);
    expect(prop!.description).toMatch(/keepHead/);
    expect(prop!.description).toMatch(/FieldMasker/);
  });
});

describe('Polymorphic pointer pair — referenceVia names the sibling column that holds the object (ADR-0052 §5)', () => {
  it('accepts referenceVia on a text field (the ActivityPointer id half)', () => {
    const field: Field = {
      name: 'record_id',
      label: 'Record ID',
      type: 'text',
      referenceVia: 'object_name',
    };
    const result = FieldSchema.parse(field);
    expect(result.referenceVia).toBe('object_name');
  });

  it('rejects referenceVia on a non-text field, naming the fix', () => {
    const result = FieldSchema.safeParse({
      name: 'record_id',
      label: 'Record ID',
      type: 'lookup',
      referenceVia: 'object_name',
    });
    expect(result.success).toBe(false);
    const issue = result.error!.issues.find((i) => i.path.join('.') === 'referenceVia');
    expect(issue).toBeDefined();
    expect(issue!.message).toMatch(/text/);
    expect(issue!.message).toMatch(/lookup/);
  });

  it('rejects referenceVia combined with reference — a static and a per-row target contradict', () => {
    const result = FieldSchema.safeParse({
      name: 'record_id',
      label: 'Record ID',
      type: 'text',
      reference: 'crm_lead',
      referenceVia: 'object_name',
    });
    expect(result.success).toBe(false);
    const issue = result.error!.issues.find((i) => i.path.join('.') === 'referenceVia');
    expect(issue).toBeDefined();
    expect(issue!.message).toMatch(/reference/);
  });

  it('rejects a non-machine-name sibling spelling', () => {
    const result = FieldSchema.safeParse({
      name: 'record_id',
      label: 'Record ID',
      type: 'text',
      referenceVia: 'Object Name',
    });
    expect(result.success).toBe(false);
  });

  it('ObjectSchema.create refuses a referenceVia whose sibling is not declared, listing the declared fields', () => {
    expect(() =>
      ObjectSchema.create({
        name: 'sys_pointer_test',
        fields: {
          summary: { type: 'text', label: 'Summary' },
          record_id: { type: 'text', label: 'Record ID', referenceVia: 'object_name' },
        },
      }),
    ).toThrow(/no field named "object_name"/);
  });

  it('ObjectSchema.create refuses a referenceVia pointing at itself', () => {
    expect(() =>
      ObjectSchema.create({
        name: 'sys_pointer_test',
        fields: {
          record_id: { type: 'text', label: 'Record ID', referenceVia: 'record_id' },
        },
      }),
    ).toThrow(/ITSELF/);
  });

  it('ObjectSchema.create accepts the canonical declared pair', () => {
    const obj = ObjectSchema.create({
      name: 'sys_pointer_test',
      fields: {
        object_name: { type: 'text', label: 'Object' },
        record_id: { type: 'text', label: 'Record ID', referenceVia: 'object_name' },
      },
    });
    expect((obj.fields as Record<string, { referenceVia?: unknown }>).record_id.referenceVia).toBe('object_name');
  });

  it('the `.describe()` prose states the seed-time contract and the non-goals (feeds the reference page)', () => {
    const js = z.toJSONSchema(FieldSchema as unknown as z.ZodType, {
      unrepresentable: 'any',
      io: 'input',
    }) as { properties?: Record<string, { description?: string }> };
    const prop = js.properties?.referenceVia;
    expect(prop).toBeDefined();
    expect(prop!.description).toMatch(/sibling/i);
    expect(prop!.description).toMatch(/seed/i);
    expect(prop!.description).toMatch(/referential integrity/);
  });
});

describe('Relationship target — `reference` required on lookup/master_detail (ADR-0049 declared = enforced)', () => {
  // The key's own TSDoc has always called `reference` required on these two
  // types; the schema now enforces it. A missing key and the empty string are
  // the SAME hole (both were measured as accepted before the check landed),
  // so each gets its own pin per type.

  it.each(['lookup', 'master_detail'] as const)(
    'refuses a %s with no reference, prescribing the key on the `reference` path',
    (type) => {
      const result = FieldSchema.safeParse({ name: 'company_id', label: 'Company', type });
      expect(result.success).toBe(false);
      const issue = result.error!.issues.find((i) => i.path.join('.') === 'reference');
      expect(issue).toBeDefined();
      expect(issue!.message).toContain(`\`${type}\``);
      expect(issue!.message).toMatch(/non-empty `reference`/);
      expect(issue!.message).toMatch(/target object/);
    },
  );

  it.each(['lookup', 'master_detail'] as const)(
    'refuses a %s with an empty-string reference — a spelled-out missing target',
    (type) => {
      const result = FieldSchema.safeParse({
        name: 'company_id',
        label: 'Company',
        type,
        reference: '',
      });
      expect(result.success).toBe(false);
      const issue = result.error!.issues.find((i) => i.path.join('.') === 'reference');
      expect(issue).toBeDefined();
      expect(issue!.message).toMatch(/non-empty `reference`/);
    },
  );

  // [commit 859ded3ec] A whitespace-only target is the same hole a third way: it names
  // no object either (no whitespace-bearing string can match the declared
  // object-name grammar), and it is what a cleared target picker emits when
  // the value round-trips through an input. The notion of blank is `.trim()`,
  // the same one `EvaluatedExpressionSchema` applies to `source`.

  it.each(['lookup', 'master_detail'] as const)(
    'refuses a %s whose reference is whitespace-only — same issue, same path, same message as `\'\'`',
    (type) => {
      const result = FieldSchema.safeParse({
        name: 'company_id',
        label: 'Company',
        type,
        reference: '   ',
      });
      expect(result.success).toBe(false);
      const issue = result.error!.issues.find((i) => i.path.join('.') === 'reference');
      expect(issue).toBeDefined();
      expect(issue!.code).toBe('custom');
      expect(issue!.message).toMatch(/non-empty `reference`/);
      expect(issue!.message).toMatch(/target object/);
    },
  );

  it.each(['\t', '\n', ' \t\n '] as const)(
    'refuses a lookup whose reference is only whitespace (%j) — not just the space character',
    (reference) => {
      const result = FieldSchema.safeParse({
        name: 'company_id', label: 'Company', type: 'lookup', reference,
      });
      expect(result.success).toBe(false);
      expect(
        result.error!.issues.find((i) => i.path.join('.') === 'reference')?.code,
      ).toBe('custom');
    },
  );

  it('refuses a whitespace-only reference at the DOCUMENT level too, located at the field', () => {
    const result = ObjectSchema.safeParse({
      name: 'acct_note',
      label: 'Note',
      fields: { rel: { name: 'rel', label: 'Rel', type: 'lookup', reference: '   ' } },
    });
    expect(result.success).toBe(false);
    const issue = result.error!.issues.find(
      (i) => i.path.join('.') === 'fields.rel.reference',
    );
    expect(issue).toBeDefined();
    expect(issue!.code).toBe('custom');
  });

  it.each([42, null, {}] as const)(
    'keeps a non-string reference (%j) answering `invalid_type`, not the custom message',
    (reference) => {
      const result = FieldSchema.safeParse({
        name: 'company_id', label: 'Company', type: 'lookup', reference,
      });
      expect(result.success).toBe(false);
      const issue = result.error!.issues.find((i) => i.path.join('.') === 'reference');
      expect(issue!.code).toBe('invalid_type');
      expect(issue!.message).not.toMatch(/non-empty `reference`/);
    },
  );

  it('trims only to TEST — a name with surrounding whitespace is authored and is stored as written', () => {
    const result = FieldSchema.safeParse({
      name: 'company_id', label: 'Company', type: 'lookup', reference: ' company ',
    });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.reference).toBe(' company ');
  });

  it.each(['lookup', 'master_detail'] as const)(
    'accepts a %s with a non-empty reference (positive control: the check refuses only the hole)',
    (type) => {
      const result = FieldSchema.safeParse({
        name: 'company_id',
        label: 'Company',
        type,
        reference: 'company',
      });
      expect(result.success).toBe(true);
      if (result.success) expect(result.data.reference).toBe('company');
    },
  );

  it('leaves non-relationship types alone — a bare text field parses with no reference', () => {
    const result = FieldSchema.safeParse({ name: 'title', label: 'Title', type: 'text' });
    expect(result.success).toBe(true);
  });

  it('helper builders emit the target as `reference`, so helper-authored fields pass', () => {
    const viaLookup = FieldSchema.safeParse({
      name: 'account',
      ...Field.lookup('crm_account', { label: 'Account' }),
    });
    expect(viaLookup.success).toBe(true);
    const viaMasterDetail = FieldSchema.safeParse({
      name: 'order',
      ...Field.masterDetail('crm_order', { label: 'Order' }),
    });
    expect(viaMasterDetail.success).toBe(true);
  });
});

describe('Choice source — a `select` / `radio` needs `options` or `picklist` (ADR-0078 rule at the door)', () => {
  // The `reference` precedent applied to the single-choice types: a choice with
  // no option source parses nowhere. A missing key and `options: []` are the
  // SAME hole (the completeness predicate the door applies reads "no entries"),
  // so each gets its own pin per type; a `picklist` reference IS a source.
  const ONE_OPTION = [{ label: 'Open', value: 'open' }];
  const choiceIssue = (input: Record<string, unknown>) => {
    const result = FieldSchema.safeParse(input);
    expect(result.success).toBe(false);
    return result.error!.issues.find((i) => i.path.join('.') === 'options');
  };

  it.each(['select', 'radio'] as const)(
    'refuses a %s with neither key, prescribing both on the `options` path',
    (type) => {
      const issue = choiceIssue({ name: 'status', label: 'Status', type });
      expect(issue).toBeDefined();
      expect(issue!.code).toBe('custom');
      expect(issue!.message).toContain(`\`${type}\``);
      expect(issue!.message).toMatch(/non-empty `options` list/);
      expect(issue!.message).toMatch(/`picklist: '<name>'`/);
    },
  );

  it.each(['select', 'radio'] as const)(
    'refuses a %s with an empty `options: []` — a spelled-out missing list, same issue and message',
    (type) => {
      const issue = choiceIssue({ name: 'status', label: 'Status', type, options: [] });
      expect(issue).toBeDefined();
      expect(issue!.code).toBe('custom');
      expect(issue!.message).toMatch(/non-empty `options` list/);
    },
  );

  it.each(['select', 'radio'] as const)('accepts a %s with one option (positive control)', (type) => {
    const result = FieldSchema.safeParse({ name: 'status', label: 'Status', type, options: ONE_OPTION });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.options).toEqual(ONE_OPTION);
  });

  it.each(['select', 'radio'] as const)('accepts a %s with a `picklist` and no `options` (positive control)', (type) => {
    const result = FieldSchema.safeParse({ name: 'industry', label: 'Industry', type, picklist: 'industry' });
    expect(result.success).toBe(true);
  });

  it.each(['multiselect', 'checkboxes', 'tags'] as const)(
    'leaves the multi-option type %s parsing with neither key — free-form or a warning, never this refusal',
    (type) => {
      expect(FieldSchema.safeParse({ name: 'labels', label: 'Labels', type }).success).toBe(true);
      expect(FieldSchema.safeParse({ name: 'labels', label: 'Labels', type, options: [] }).success).toBe(true);
    },
  );

  it('refuses at the DOCUMENT level too, located at the field', () => {
    const result = ObjectSchema.safeParse({
      name: 'crm_ticket',
      label: 'Ticket',
      fields: { status: { name: 'status', label: 'Status', type: 'select' } },
    });
    expect(result.success).toBe(false);
    const issue = result.error!.issues.find((i) => i.path.join('.') === 'fields.status.options');
    expect(issue).toBeDefined();
    expect(issue!.code).toBe('custom');
  });

  it('helper builders that carry options pass; `Field.select([])` emits `options: []` and reaches the refusal', () => {
    expect(FieldSchema.safeParse({ name: 'status', ...Field.select({ options: ONE_OPTION, label: 'Status' }) }).success)
      .toBe(true);
    expect(FieldSchema.safeParse({ name: 'status', ...Field.select(['Open', 'Closed'], { label: 'Status' }) }).success)
      .toBe(true);
    const empty = Field.select([], { label: 'Status' });
    expect(empty.options).toEqual([]);
    expect(choiceIssue({ name: 'status', ...empty })?.code).toBe('custom');
  });
});

// [#34009] A lookupFilters value that reads the record being edited
// (`{ $record }`), and `orEmpty`. The picker that resolves both is a ui-lane
// follow-up and the by-name server refusal a server-lane one; this suite pins
// the contract both will be written against.
describe('FieldSchema.lookupFilters — { $record } comparand and orEmpty', () => {
  const priceBookLookup = (lookupFilters: unknown[]) => FieldSchema.safeParse({
    name: 'price_book', label: 'Price Book', type: 'lookup', reference: 'crm_price_book', lookupFilters,
  });
  const issuesOf = (r: ReturnType<typeof priceBookLookup>) =>
    r.success ? [] : r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));

  /** The downstream CRM's ruling, as the card writes it. */
  const CARD_EXAMPLE = [
    { field: 'is_active', operator: 'eq', value: true },
    { field: 'valid_from', operator: 'lte', value: { $record: 'date' }, orEmpty: true },
    { field: 'valid_to', operator: 'gte', value: { $record: 'date' }, orEmpty: true },
    { field: 'cb_market', operator: 'eq', value: { $record: 'account.cb_market' }, orEmpty: true },
  ];

  it("parses the card's four-entry example, every key kept", () => {
    const r = priceBookLookup(CARD_EXAMPLE);
    expect(issuesOf(r)).toEqual([]);
    expect(r.success && r.data.lookupFilters).toEqual(CARD_EXAMPLE);
  });

  it('keeps every comparand that parsed before: a bare literal, a list, a date placeholder, a $now anchor, a $field reference', () => {
    const r = priceBookLookup([
      { field: 'status', operator: 'eq', value: 'active' },
      { field: 'region', operator: 'in', value: ['north', 'south'] },
      { field: 'valid_to', operator: 'gte', value: '{today}' },
      { field: 'valid_from', operator: 'lte', value: { $now: true, addDays: 0 } },
      { field: 'list_price', operator: 'gt', value: { $field: 'floor_price' } },
      { field: 'owner', operator: 'eq', value: '{current_user_id}' },
    ]);
    expect(issuesOf(r)).toEqual([]);
  });

  it('refuses a $record path with two lookup hops, at the path', () => {
    const r = priceBookLookup([{ field: 'cb_market', operator: 'eq', value: { $record: 'account.parent.cb_market' } }]);
    expect(issuesOf(r).map((i) => i.path)).toEqual(['lookupFilters.0.value.$record']);
    expect(issuesOf(r)[0].message).toMatch(/one lookup hop/);
  });

  it('refuses a $record path that is not snake_case machine names', () => {
    for (const path of ['', 'Account.Market', 'account..cb_market', 'account.cb_market.', 1]) {
      const r = priceBookLookup([{ field: 'cb_market', operator: 'eq', value: { $record: path } }]);
      expect(issuesOf(r).map((i) => i.path)).toEqual(['lookupFilters.0.value.$record']);
    }
  });

  it('refuses a $record value under in or contains, at the value', () => {
    for (const operator of ['in', 'contains']) {
      const r = priceBookLookup([{ field: 'cb_market', operator, value: { $record: 'account.cb_market' } }]);
      expect(issuesOf(r).map((i) => i.path)).toEqual(['lookupFilters.0.value']);
      expect(issuesOf(r)[0].message).toContain(`not with "${operator}"`);
    }
  });

  // [#42083] The parse sees no object, so whether the path names a list is
  // lint's question (`object-field-ref-unknown`).
  it('accepts a $record value under notIn, a field or one hop, and still holds the path grammar there', () => {
    for (const path of ['excluded_books', 'account.markets']) {
      const entries = [{ field: 'id', operator: 'notIn', value: { $record: path } }];
      const r = priceBookLookup(entries);
      expect(issuesOf(r)).toEqual([]);
      expect(r.success && r.data.lookupFilters).toEqual(entries);
    }
    const twoHops = priceBookLookup([{ field: 'id', operator: 'notIn', value: { $record: 'a.b.c' } }]);
    expect(issuesOf(twoHops).map((i) => i.path)).toEqual(['lookupFilters.0.value.$record']);
    const besideKey = priceBookLookup([{ field: 'id', operator: 'notIn', value: { $record: 'a', addDays: 1 } }]);
    expect(besideKey.success).toBe(false);
  });

  it('refuses a { $record } as a member of an in or notIn list, at that member', () => {
    for (const operator of ['in', 'notIn']) {
      const r = priceBookLookup([{ field: 'cb_market', operator, value: ['domestic', { $record: 'account.cb_market' }] }]);
      expect(issuesOf(r).map((i) => i.path)).toEqual(['lookupFilters.0.value.1']);
      expect(issuesOf(r)[0].message).toContain('never a member of a list');
    }
  });

  it('refuses orEmpty on in, notIn or contains, at orEmpty, and accepts it on the six comparisons', () => {
    for (const operator of ['in', 'notIn', 'contains']) {
      const value = operator === 'contains' ? 'gold' : ['gold'];
      const r = priceBookLookup([{ field: 'tier', operator, value, orEmpty: true }]);
      expect(issuesOf(r).map((i) => i.path)).toEqual(['lookupFilters.0.orEmpty']);
    }
    for (const operator of ['eq', 'ne', 'gt', 'lt', 'gte', 'lte']) {
      expect(issuesOf(priceBookLookup([{ field: 'tier', operator, value: 2, orEmpty: true }]))).toEqual([]);
    }
  });

  it('refuses a key beside $record with the strict-object guidance text', () => {
    const r = priceBookLookup([{ field: 'valid_to', operator: 'gte', value: { $record: 'date', addDays: 30 } }]);
    const issues = issuesOf(r);
    expect(issues.map((i) => i.path)).toEqual(['lookupFilters.0.value']);
    expect(issues[0].message).toContain('this lookupFilters record reference');
    expect(issues[0].message).toContain('carries no offset');
  });

  it("names orEmpty for a near-miss spelling of it, through the entry's strict-object aliases", () => {
    const r = priceBookLookup([{ field: 'valid_to', operator: 'gte', value: '{today}', orNull: true }]);
    expect(issuesOf(r)).toHaveLength(1);
    expect(issuesOf(r)[0].message).toContain('orEmpty');
  });

  it('keeps { $field } and { $record } apart: the reference schema refuses a $field-only object', () => {
    expect(LookupFilterRecordReferenceSchema.safeParse({ $record: 'account.cb_market' }).success).toBe(true);
    expect(LookupFilterRecordReferenceSchema.safeParse({ $field: 'cb_market' }).success).toBe(false);
  });

  it('is refused by the shared filter door as an operator comparand when it reaches a server unresolved', () => {
    // What today's picker sends for an unresolved ordering entry. The shared
    // door refuses it in the INVALID_FILTER envelope, so a picker that does
    // not resolve { $record } can never answer rows with it.
    for (const operator of ['$eq', '$ne', '$gt', '$lt', '$gte', '$lte']) {
      let envelope: unknown;
      try { parseFilterAST({ valid_from: { [operator]: { $record: 'date' } } }); } catch (e) { envelope = e; }
      expect(envelope).toMatchObject({ code: 'INVALID_FILTER', status: 400 });
    }
  });

  it('lets the eq shorthand the picker sends through the shared door unchanged (refused later, by the engine\'s token pass)', () => {
    // The card's market entry: the picker lowers `eq` to the shorthand
    // { field: value }, so an unresolved { $record } arrives as
    // { cb_market: { $record } }. The door reads that object as filter
    // structure and passes it through as it is; the engine's token pass
    // (`resolveFilterTokens`, `@objectstack/core`) then refuses it by name,
    // INVALID_FILTER / 400 naming the field and the path, before any driver
    // is asked (pinned in `packages/core/src/utils/filter-tokens.test.ts`).
    const shorthand = { cb_market: { $record: 'account.cb_market' } };
    expect(parseFilterAST(shorthand)).toEqual(shorthand);
  });

  /**
   * The acceptance scenario: a quote dated 2027-01-05 for an export customer
   * must not be offered the 2026 Q4 book. The fixture writes out what the
   * picker is told to send — each { $record } replaced by the edited record's
   * value, each orEmpty entry widened to "or the column is null" — and runs
   * it over four books with a test-local evaluator of that flat shape.
   */
  describe('the 2027-01-05 quote vs the 2026 Q4 book', () => {
    const quote = { date: '2027-01-05', account: { cb_market: 'export' } };
    const books = [
      { name: '2026 Q4', is_active: true, valid_from: '2026-10-01', valid_to: '2026-12-31', cb_market: 'export' },
      { name: '2027 export', is_active: true, valid_from: '2027-01-01', valid_to: null, cb_market: 'export' },
      { name: '2027 domestic', is_active: true, valid_from: '2027-01-01', valid_to: null, cb_market: 'domestic' },
      { name: 'generic', is_active: true, valid_from: null, valid_to: null, cb_market: null },
    ];
    type Entry = { field: string; operator: string; value: unknown; orEmpty?: boolean };
    const readPath = (record: Record<string, any>, path: string) =>
      path.split('.').reduce<any>((v, k) => (v == null ? undefined : v[k]), record);
    const OPS: Record<string, (a: any, b: any) => boolean> = {
      eq: (a, b) => a === b, ne: (a, b) => a !== b, gt: (a, b) => a != null && a > b,
      lt: (a, b) => a != null && a < b, gte: (a, b) => a != null && a >= b, lte: (a, b) => a != null && a <= b,
    };
    /** What the picker sends: entries with their $record replaced, empty ones left out. */
    const resolveForPicker = (entries: Entry[], record: Record<string, any>): Entry[] =>
      entries.flatMap((e) => {
        const ref = e.value && typeof e.value === 'object' && '$record' in (e.value as object)
          ? readPath(record, (e.value as { $record: string }).$record) : e.value;
        return ref == null || ref === '' ? [] : [{ ...e, value: ref }];
      });
    const offered = (entries: Entry[]) => books
      .filter((b) => entries.every((e) => OPS[e.operator]((b as any)[e.field], e.value)
        || (e.orEmpty === true && (b as any)[e.field] == null)))
      .map((b) => b.name);

    it('offers the export and generic books, never the 2026 Q4 one', () => {
      const parsed = priceBookLookup(CARD_EXAMPLE);
      expect(parsed.success).toBe(true);
      const sent = resolveForPicker(CARD_EXAMPLE as Entry[], quote);
      expect(sent.map((e) => e.value)).toEqual([true, '2027-01-05', '2027-01-05', 'export']);
      expect(offered(sent)).toEqual(['2027 export', 'generic']);
    });

    it('leaves an entry out while its value is empty — the account has no market yet', () => {
      const sent = resolveForPicker(CARD_EXAMPLE as Entry[], { date: '2027-01-05', account: { cb_market: null } });
      expect(sent.map((e) => e.field)).toEqual(['is_active', 'valid_from', 'valid_to']);
      expect(offered(sent)).toEqual(['2027 export', '2027 domestic', 'generic']);
    });
  });
});

/**
 * A select option's `value` may be ONE character (grade `a` / `b` / `c`): the
 * option value keeps the system-identifier character rule with a floor of 1.
 * Only this surface widened — object, field and other machine names keep the
 * two-character floor of `SystemIdentifierSchema` / `SnakeCaseIdentifierSchema`.
 */
describe('select option value: one character is enough', () => {
  const GRADES = [{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }, { label: 'C', value: 'c' }];
  const issueAt = (r: { success: boolean; error?: { issues: Array<{ path: PropertyKey[]; code: string }> } }, path: string) =>
    r.success ? undefined : r.error!.issues.find((i) => i.path.join('.') === path)?.code;

  it('a select with options `a`, `b`, `c` parses — option, field and object', () => {
    for (const o of GRADES) expect(SelectOptionSchema.safeParse(o).success).toBe(true);
    expect(FieldSchema.safeParse({ name: 'grade', label: 'Grade', type: 'select', options: GRADES }).success).toBe(true);
    const obj = ObjectSchema.safeParse({
      name: 'customer',
      label: 'Customer',
      sharingModel: 'private',
      fields: { grade: { label: 'Grade', type: 'select', options: GRADES } },
    });
    expect(obj.success, JSON.stringify(obj.error?.issues)).toBe(true);
  });

  it('the `Field.select` shorthand `[\'A\', \'B\', \'C\']` yields `a`, `b`, `c` and parses', () => {
    const field = Field.select(['A', 'B', 'C'], { label: 'Grade' });
    expect(field.options?.map((o) => o.value)).toEqual(['a', 'b', 'c']);
    expect(FieldSchema.safeParse({ name: 'grade', ...field }).success).toBe(true);
  });

  it('the form-view option face takes the same floor', () => {
    expect(FormSelectOptionSchema.safeParse({ label: 'A', value: 'a' }).success).toBe(true);
  });

  it.each([
    ['an empty value', '', 'too_small'],
    ['an uppercase value', 'A', 'invalid_format'],
    ['a value with a leading digit', '1', 'invalid_format'],
  ])('still refuses %s', (_label, value, code) => {
    expect(issueAt(SelectOptionSchema.safeParse({ label: 'X', value }), 'value')).toBe(code);
    expect(issueAt(FormSelectOptionSchema.safeParse({ label: 'X', value }), 'value')).toBe(code);
    expect(
      issueAt(FieldSchema.safeParse({ name: 'grade', label: 'Grade', type: 'select', options: [{ label: 'X', value }] }), 'options.0.value'),
    ).toBe(code);
  });

  it('no other identifier floor moved: the machine-name schemas still need two characters', () => {
    expect(issueAt(SystemIdentifierSchema.safeParse('a'), '')).toBe('too_small');
    expect(issueAt(SnakeCaseIdentifierSchema.safeParse('a'), '')).toBe('too_small');
  });
});

/**
 * #39173 — `precision` is the TOTAL digit count (the `p` of a DECIMAL(p, s)),
 * enforced on writes as `max_precision`. `precision: 0` therefore admits only
 * the value 0: measured once in an acceptance run, an in-app build agent saved
 * `{ type: 'number', min: 0, precision: 0 }`, the draft save and the publish
 * both answered clean, and 7 of 8 seed rows were then refused ("at most 0
 * digits in total"). The author meant zero DECIMAL places, which is `scale`.
 * The producer now refuses the one value that is never usable, with a sentence
 * that names `scale`, so the save door and the publish (which both run this
 * parse) refuse it loudly instead of every later write.
 */
describe('FieldSchema — `precision: 0` is refused at authoring, naming `scale` (#39173)', () => {
  const PRECISION_TYPES = ['number', 'currency', 'percent', 'rating', 'slider'] as const;

  const precisionIssue = (result: ReturnType<typeof FieldSchema.safeParse>) =>
    result.success ? undefined : result.error.issues.find((i) => i.path.join('.') === 'precision');

  it('refuses the measured body `{ type: number, min: 0, precision: 0 }` with a too_small issue at [precision] whose message names `scale`', () => {
    const issue = precisionIssue(FieldSchema.safeParse({ name: 'employees', label: 'Employees', type: 'number', min: 0, precision: 0 }));
    expect(issue?.code).toBe('too_small');
    // The sentence is the author's prescription: it says what `precision`
    // counts and sends decimal places to `scale`.
    expect(issue?.message).toMatch(/total digit count/);
    expect(issue?.message).toContain('`scale: 0`');
  });

  for (const type of PRECISION_TYPES) {
    it(`refuses \`precision: 0\` on a \`${type}\` field`, () => {
      expect(precisionIssue(FieldSchema.safeParse({ name: 'amount', label: 'Amount', type, precision: 0 }))?.code).toBe('too_small');
    });
  }

  it('on a `currency` field the sentence sends the author to delete `precision`, since `scale` is refused there too', () => {
    const issue = precisionIssue(FieldSchema.safeParse({ name: 'amount', label: 'Amount', type: 'currency', precision: 0 }));
    expect(issue?.code).toBe('too_small');
    expect(issue?.message).toContain('on a `currency` field they are the currency\'s own and `scale` is refused there, so delete `precision`');
    // The prescription holds on that type: without `precision` the field parses.
    expect(FieldSchema.safeParse({ name: 'amount', label: 'Amount', type: 'currency' }).success).toBe(true);
    expect(FieldSchema.safeParse({ name: 'amount', label: 'Amount', type: 'currency', precision: 12 }).success).toBe(true);
  });

  it('the object parse (what the save door and the publish run) refuses it at fields.FIELD.precision', () => {
    const result = ObjectSchema.safeParse({
      name: 'hr_department',
      label: 'Department',
      fields: { employees: { type: 'number', label: 'Employees', min: 0, precision: 0 } },
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      const issue = result.error.issues.find((i) => i.path.join('.') === 'fields.employees.precision');
      expect(issue?.code).toBe('too_small');
      expect(issue?.message).toContain('`scale: 0`');
    }
  });

  it('an authored `precision >= 1` parses byte-identically to before; `scale: 0` alone stays the whole-number spelling', () => {
    for (const legal of [
      { precision: 1 },
      { precision: 1, scale: 2 },
      { precision: 18, scale: 2 },
      { precision: 10, scale: 0 },
      { scale: 0 },
    ]) {
      const input = { name: 'amount', label: 'Amount', type: 'number' as const, min: 0, ...legal };
      const result = FieldSchema.safeParse(input);
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.precision).toBe((legal as { precision?: number }).precision);
        expect(result.data.scale).toBe((legal as { scale?: number }).scale);
      }
    }
  });
});
