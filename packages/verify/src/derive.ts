// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Metadata-driven proof derivation.
//
// The platform's apps are 100% declarative metadata, so a baseline runtime
// contract can be DERIVED from the metadata itself — no hand-written tests. This
// is the seed of `objectstack verify`: point it at any app (a framework example
// OR a third-party app like hotcrm) and it auto-generates "author this object →
// write it → read it back → assert type fidelity" for every object, then runs
// it against the real in-process stack.
//
// v0 derived per-object CRUD round-trip cases and SKIPPED any object with a
// required relation (lookup / master_detail) — it had no target id to write.
// v1 (ADR-0055 P0) closes that gap with RELATED-RECORD TOPOLOGICAL SYNTHESIS:
// build the object dependency graph from required relational fields, topologically
// order it (targets before dependents), and have the runner thread real ids — so
// relationship-dense objects (the core of real apps) are verified, not skipped.
// What it still can't satisfy (required-reference cycles, external/missing targets)
// is reported `blocked` with a precise reason — the gate stays honest.


import {
  STANDARD_UNITS,
  UNIT_DIMENSION_BASE_CODES,
  isMultiValueField,
  referenceCarrierOf,
  standardUnitOf,
} from '@objectstack/spec/data';
import { SystemObjectName } from '@objectstack/spec/system';
import { evaluateValidationRules } from '@objectstack/objectql';
import { declaredCollection } from './artifact-collections.js';
import type { VerifyStack } from './harness.js';
import { isManagedDatasource } from './managed-datasource-stand-in.js';

const COMPUTED = new Set(['formula', 'summary', 'autonumber', 'rollup', 'vector']);
const RELATIONAL = new Set(['lookup', 'master_detail', 'master-detail', 'masterdetail', 'tree']);
const STRUCTURED = new Set(['composite', 'repeater', 'record', 'location', 'address']);
const MEDIA = new Set(['image', 'file', 'avatar', 'video', 'audio', 'signature', 'qrcode']);
const SYSTEM_NAMES = new Set([
  'id', 'created_at', 'updated_at', 'created_by', 'updated_by', 'owner',
  'space', 'instance_state', 'record_id', 'is_deleted',
]);

/**
 * The object a `user` field references. No app declares it, so no family
 * creates a record of it: a reference to it takes the id of the user a write is
 * signed as ({@link createdIdsFor}), or the one the family names.
 */
export const USER_OBJECT: string = SystemObjectName.USER;

export type AssertKind = 'equal' | 'set' | 'none';
export interface DerivedAssert {
  field: string;
  /**
   * The field's declared type, or {@link UNIT_CODE_ASSERT} for a text field
   * that holds a unit code, or {@link VALUE_DOMAIN_ASSERT} for one that
   * declares a `valueDomain`. A family that picks a plain-text field to
   * overwrite (`rls.ts`'s mutation probe) picks by this, so it never picks a
   * field whose free text the engine refuses: the refusal would read as the
   * access rule holding.
   */
  type: string;
  value: unknown;
  kind: AssertKind;
}
/** A relational field to fill with a real target id at run time (threaded by the runner). */
export interface RelationalRef {
  field: string; // the FK field key on this object
  target: string; // the referenced object name
  required: boolean;
  multiple: boolean; // store as an array of ids
}
export interface CrudCase {
  object: string;
  blocked?: string; // why this object can't be auto-CRUD'd (e.g. required-reference cycle)
  body?: Record<string, unknown>;
  asserts?: DerivedAssert[];
  skippedFields?: Array<{ name: string; type: string; reason: string }>;
  relationalRefs?: RelationalRef[]; // resolved against created-record ids by the runner
}

function clampNum(f: any, fallback: number): number {
  const { min, max, step } = f;
  let v = fallback;
  if (typeof min === 'number' && v < min) v = min;
  if (typeof max === 'number' && v > max) v = max;
  if (typeof step === 'number' && typeof min === 'number') {
    v = min + step * Math.round((v - min) / step);
  }
  return v;
}

/**
 * [#21509] Is this field's value MULTI-VALUED — the one question, asked of the
 * one predicate `@objectstack/spec` publishes (`isMultiValueField`), and the
 * single seam every site in this file goes through: the option arm of
 * {@link synth} and the relational ref in {@link deriveCrudCases}.
 *
 * The engine stores by that predicate (objectql's `declaredMultiValued`, and
 * `driver-sql` and `os generate migration` ask it too), so a sample shaped by
 * any other answer is written in a form the engine never stores and reads back
 * as a fidelity gap the engine does not have. The option arm used to answer
 * per TYPE: a `select` declared `multiple: true` was written as one scalar code
 * and compared `equal`, then read back as `[code]`.
 *
 * ⛔ The predicate is called, never re-spelled. A raw `f.multiple` read, or
 * `MULTI_CAPABLE_TYPES` / `MULTI_OPTION_TYPES` membership written out here,
 * would be a second answer to a question the spec answers once — a raw read
 * says `true` on types the predicate stores as a scalar (`master_detail`,
 * `tree`, `text` …), and `false` on the inherently-multi option types.
 */
function declaredMultiValued(type: string, f: any): boolean {
  return isMultiValueField({ type, multiple: f?.multiple === true });
}

/** What {@link DerivedAssert.type} says of a text field that holds a unit code. */
const UNIT_CODE_ASSERT = 'unit-code';

/** What {@link DerivedAssert.type} says of a text field that declares a `valueDomain`. */
const VALUE_DOMAIN_ASSERT = 'value-domain';

/** One member of each `valueDomain`, the values its field admits. */
const VALUE_DOMAIN_SAMPLES: Readonly<Record<string, string>> = {
  iso_4217_currency: 'USD',
  iso_3166_alpha2: 'US',
  iana_time_zone: 'UTC',
};

/** The types {@link synth} answers with free text. */
const FREE_TEXT = new Set(['text', 'textarea', 'string', 'markdown', 'html', 'richtext', 'code']);

/** The standard codes with the piece (`H87`), the count base unit, first. */
const ALL_UNIT_CODES: readonly string[] = [
  UNIT_DIMENSION_BASE_CODES.count,
  ...Object.keys(STANDARD_UNITS).filter((code) => code !== UNIT_DIMENSION_BASE_CODES.count),
];

/**
 * The standard codes that are a unit of every one of `dimensions`, a
 * dimension's base unit first. All of them, `H87` first, when none is
 * declared; empty when two different dimensions are.
 */
function unitCodesOf(dimensions: Iterable<string>): readonly string[] {
  const wanted = new Set(dimensions);
  if (wanted.size === 0) return ALL_UNIT_CODES;
  const codes = ALL_UNIT_CODES.filter((code) => [...wanted].every((d) => standardUnitOf(code)!.dimension === d));
  const bases: readonly string[] = Object.values(UNIT_DIMENSION_BASE_CODES);
  return [...codes.filter((code) => bases.includes(code)), ...codes.filter((code) => !bases.includes(code))];
}

/** A text field that holds a unit code, and the standard codes it admits. */
interface UnitCodeField {
  /** The declared `unitDimension`s, on the field and on every quantity pointing at it. */
  dimensions: Set<string>;
  codes: readonly string[];
}

/** The code field a `record`-mode quantity names, if `def` is one. */
function unitFieldOf(def: any): string | undefined {
  const { unitMode, unitField } = def?.unitConfig ?? {};
  return def?.type === 'number' && unitMode === 'record' && typeof unitField === 'string' && unitField !== ''
    ? unitField
    : undefined;
}

/**
 * [ADR-0158 U4, U5] The fields of one object the engine admits only a unit
 * code in: a `text` field declaring `unitMode: 'code'`, and the field a
 * quantity's `unitMode: 'record'` names in `unitField`. The same two kinds
 * objectql's `unitCodeSources` judges a write by. Read from the whole field
 * map, because the pointing quantity may be declared after its code field.
 */
export function unitCodeFields(fields: Record<string, any>): Map<string, UnitCodeField> {
  const dimensions = new Map<string, Set<string>>();
  for (const [name, def] of Object.entries(fields)) {
    const holder = def?.type === 'text' && def?.unitConfig?.unitMode === 'code' ? name : unitFieldOf(def);
    if (holder === undefined) continue;
    const declared = dimensions.get(holder) ?? new Set<string>();
    dimensions.set(holder, declared);
    const dimension = def.unitConfig.unitDimension;
    if (typeof dimension === 'string' && dimension !== '') declared.add(dimension);
  }
  return new Map([...dimensions].map(([name, declared]) => [name, { dimensions: declared, codes: unitCodesOf(declared) }]));
}

/** Synthesize a valid value for a field type, or null if not synthesizable. */
function synth(type: string, f: any): { value: unknown; kind: AssertKind } | null {
  switch (type) {
    case 'text': case 'textarea': case 'string':
      return { value: VALUE_DOMAIN_SAMPLES[f?.valueDomain] ?? 'verify-sample', kind: 'equal' };
    case 'markdown': case 'html': case 'richtext': case 'code':
      return { value: 'verify-sample', kind: 'equal' };
    case 'email': return { value: 'verify@example.com', kind: 'equal' };
    case 'url': return { value: 'https://example.com', kind: 'equal' };
    case 'phone': return { value: '+14155550100', kind: 'equal' };
    case 'color': return { value: '#3366CC', kind: 'equal' };
    case 'number': return { value: clampNum(f, 7), kind: 'equal' };
    case 'currency': return { value: clampNum(f, 100), kind: 'equal' };
    case 'percent': return { value: clampNum(f, 50), kind: 'equal' };
    case 'rating': return { value: clampNum(f, Math.min(3, f.max ?? 5)), kind: 'equal' };
    case 'slider': case 'progress': return { value: clampNum(f, 25), kind: 'equal' };
    case 'boolean': case 'toggle': return { value: true, kind: 'equal' };
    case 'date': return { value: '2024-03-15', kind: 'equal' };
    case 'datetime': return { value: '2024-03-15T08:30:00.000Z', kind: 'equal' };
    case 'time': return { value: '14:30:00', kind: 'equal' };
    case 'json': return { value: { sample: true }, kind: 'equal' };
    // One declared option code, in the shape the field is STORED in: a list,
    // compared as a set, exactly when {@link declaredMultiValued} says so —
    // always for `multiselect` / `checkboxes`, and for a `select` / `radio`
    // declared `multiple: true`; otherwise the scalar code, compared `equal`.
    case 'select': case 'radio': case 'multiselect': case 'checkboxes': {
      const opt = f.options?.[0]?.value;
      if (opt == null) return null;
      return declaredMultiValued(type, f) ? { value: [opt], kind: 'set' } : { value: opt, kind: 'equal' };
    }
    case 'tags': return { value: ['alpha', 'beta'], kind: 'set' };
    // Opaque-on-read: write a value but don't assert a round-trip (hashed/encrypted).
    case 'password': case 'secret': return { value: 'Sample-Secret-123', kind: 'none' };
    default: return null;
  }
}

/**
 * The spellings `@objectstack/spec` REJECTS for a relationship target.
 *
 * `FieldSchema` declares `reference` and only `reference` (#11567 — "one key,
 * one answer"), answering any of these with `unrecognized_keys` and *"Did you
 * mean `reference_to` → `reference`?"*. They are listed here so this deriver
 * can NAME what an app spelled instead of silently deriving nothing from it.
 */
const REJECTED_REFERENCE_ALIASES = ['reference_to', 'referenceTo'] as const;

/**
 * The target object a relational field references (snake_case object name), or
 * null — read from the CANONICAL `reference` key only.
 *
 * This reader used to accept `reference ?? reference_to ?? referenceTo`, and
 * the alias is genuinely reachable here: `loadConfig()` does not parse, and
 * both a plain-object config and `defineStack(cfg, { strict: false })` carry an
 * unparsed shape straight into `deriveCrudCases`. It was narrowed anyway
 * (maintainer ruling, 2026-08-30), because this consumer's failure mode is a
 * REPORT LINE rather than a refusal: narrowing costs coverage, not
 * availability. (The same alias is deliberately still tolerated by
 * `resolveCbpRelation` in `@objectstack/plugin-security`, where a miss is
 * fail-closed and narrowing would deny access rather than print something —
 * that reader documents the asymmetry at its own site.)
 *
 * ⛔ The narrowing is only safe WITH {@link rejectedReferenceAlias} beside it.
 * A verifier that quietly under-verifies is the defect #5262 was about, and
 * degrading an alias-spelled relation to the generic "has no `reference`
 * target" would have traded one silent seam for another: the operator would
 * read "this object could not be derived" and never learn that the cause was a
 * key the platform refuses. Every call site below therefore asks WHY before it
 * reports THAT.
 */
function relationTarget(f: any): string | null {
  // [#18550] The carrier read through the ONE arbiter, which is the same
  // argument the docblock above makes for {@link rejectedReferenceAlias}, one
  // step further: degrading an UNREADABLE carrier to the generic "has no
  // `reference` target" is the trade this reader already refused to make for a
  // rejected alias. The operator would read "this object could not be derived"
  // and never learn the carrier was the reason. Absence keeps its answer —
  // `undefined` / `null` / `''` all become `null` here, exactly as before, and
  // the report line about an absent target is still a report line.
  // The literal `.reference` read stays in the argument, so this function's
  // subject — WHICH KEY it reads — is still greppable here beside
  // {@link REJECTED_REFERENCE_ALIASES}; only the shape judgment moves out.
  const ref = referenceCarrierOf({ reference: f?.reference }, 'verify deriveCrudCases relationTarget');
  return ref ?? null;
}

/**
 * The rejected alias this field spelled instead of `reference`, or null.
 *
 * Only ever consulted once {@link relationTarget} has already answered null, so
 * a field carrying BOTH a canonical `reference` and a stale alias is derived
 * from the canonical key and reports nothing — the alias is only news when it
 * is the reason nothing was derived.
 */
function rejectedReferenceAlias(f: any): string | null {
  for (const key of REJECTED_REFERENCE_ALIASES) {
    const v = f?.[key];
    if (typeof v === 'string' && v.length > 0) return key;
  }
  return null;
}

/**
 * Whether the field references {@link USER_OBJECT}: a `user` field, whose
 * target the type fixes, or a `lookup` that names it.
 */
function referencesUser(type: string, f: any): boolean {
  return type === 'user' || (type === 'lookup' && relationTarget(f) === USER_OBJECT);
}

// ── Fields required only in one state ───────────────────────────────────────

/** The source text of a field's `requiredWhen`, or undefined when it declares none. */
function requiredWhenSource(def: any): string | undefined {
  const condition = def?.requiredWhen;
  const source = typeof condition === 'string' ? condition : condition?.source;
  return typeof source === 'string' && source !== '' ? source : undefined;
}

/**
 * The fields whose `requiredWhen` holds on a create of `body` and that `body`
 * leaves empty: the ones the engine would refuse it for. The engine's own judge
 * answers (`evaluateValidationRules`, the function its insert calls), ⛔ never a
 * second reading of the condition here.
 *
 * What the engine adds before it judges and this can know is added too: an
 * absent field's literal `defaultValue`. A field with any `defaultValue` is
 * never in the answer, because the engine fills it. A condition that cannot be
 * decided on the record alone (it reads `parent`, the master record) is not in
 * the answer either: the insert decides it, and a refusal names the field and
 * the condition ({@link requiredWhenNote}).
 */
function requiredWhenMissing(fields: Record<string, any>, body: Record<string, unknown>): string[] {
  const candidates = new Set(
    Object.keys(fields).filter((name) => requiredWhenSource(fields[name]) && fields[name].defaultValue == null),
  );
  if (candidates.size === 0) return [];
  const record: Record<string, unknown> = { ...body };
  for (const [name, def] of Object.entries(fields)) {
    if (record[name] === undefined && def?.defaultValue != null && typeof def.defaultValue !== 'object') record[name] = def.defaultValue;
  }
  try {
    evaluateValidationRules({ fields }, record, 'insert');
    return [];
  } catch (e) {
    return refusedFields(e).filter((f) => f.code === 'required' && candidates.has(f.field)).map((f) => f.field); // adr0112-ok: D6 a field-addressed validator code in the refusal's fields[], not an error.code
  }
}

interface RefusedField { field: string; code?: string; constraint?: { rule?: unknown } }

/** The `fields[]` of a validation refusal: the engine's own error, or the REST answer's body as text. */
function refusedFields(refusal: unknown): RefusedField[] {
  let answer = refusal;
  if (typeof refusal === 'string') {
    try {
      answer = JSON.parse(refusal);
    } catch {
      return [];
    }
  }
  const fields = (answer as { fields?: unknown } | null | undefined)?.fields;
  return Array.isArray(fields) ? fields.filter((f) => typeof f?.field === 'string') : [];
}

/**
 * What a refused create of `objectDef` says about its `requiredWhen` fields,
 * naming each field and its condition, or undefined when the refusal is about
 * none of them. `refusal` is the engine's error, or the REST answer's text.
 */
export function requiredWhenNote(objectDef: any, refusal: unknown): string | undefined {
  const notes = refusedFields(refusal).flatMap((f) => {
    const def = objectDef?.fields?.[f.field];
    const condition = requiredWhenSource(def);
    if (condition === undefined) return [];
    if (f.code === 'required') return [`${def.type} field "${f.field}" is required when \`${condition}\`, and the sample record holds no value for it`]; // adr0112-ok: D6 a field-addressed validator code in the refusal's fields[], not an error.code
    return f.constraint?.rule === 'requiredWhen'
      ? [`whether ${def.type} field "${f.field}" is required could not be decided: \`${condition}\` failed to evaluate`]
      : [];
  });
  return notes.length > 0 ? notes.join('; ') : undefined;
}

interface Draft {
  name: string;
  body: Record<string, unknown>;
  asserts: DerivedAssert[];
  skippedFields: Array<{ name: string; type: string; reason: string }>;
  relationalRefs: RelationalRef[];
  /** Optional references to a user that declare a `requiredWhen`: filled only when it holds. */
  conditionalUsers: RelationalRef[];
  requiredTargets: string[]; // referenced objects that MUST exist + be ordered-before
  blocked?: string;
  /** Blocked on purpose: verify withholds writes from it (or from a required target of it). */
  withheld?: boolean;
}

/**
 * Derive one CRUD round-trip case per authorable object, in DEPENDENCY ORDER.
 *
 * Required relational fields no longer block the object outright: the referenced
 * target is created first (topological order) and the runner threads its real id
 * in. Only genuinely unsatisfiable shapes are `blocked`:
 *  - an object on an external datasource (never written: verify writes only to
 *    its ephemeral store), or
 *  - a required relation whose target is missing from the app config (external), or
 *  - a required-reference cycle (incl. a required self-reference), or
 *  - a required relation whose target is itself blocked (cascade), or
 *  - a required non-relational field that can't be synthesized (unchanged from v0), or
 *  - a required unit code field whose declared `unitDimension`s no one code
 *    satisfies, or a required quantity pointing at such a field.
 *
 * A required reference to a user (a `user` field, or a `lookup` to `sys_user`)
 * is a relational ref to {@link USER_OBJECT}, which each family fills with the
 * user its writes are signed as. An optional one is left out, and so is every
 * optional reference no earlier record fills, unless its `requiredWhen` holds
 * on the sample: then it counts as required, and its target is created first.
 */
export function deriveCrudCases(config: any): CrudCase[] {
  // ADR-0130 D4 (#15229): the flattened top level answers first and
  // `packages[]` supplies only what it lacks, so a multi-package app under
  // option B derives its cases instead of deriving NONE and passing. Both reads
  // go through the same resolver — `objects` alone would leave the external
  // branch below judging against an empty datasource map, which misses an
  // object bound to an external datasource by `schemaMode` alone and names a
  // write-opted-in external object read-only.
  const objects: any[] = declaredCollection(config, 'objects');
  const byName = new Map<string, any>();
  for (const o of objects) if (o?.name) byName.set(o.name, o);
  const dsByName = new Map<string, any>();
  for (const ds of declaredCollection(config, 'datasources')) if (ds?.name) dsByName.set(ds.name, ds);

  const drafts = new Map<string, Draft>();

  // ── Pass 1: per-object field classification ───────────────────────────────
  for (const obj of objects) {
    if (!obj?.name) continue;
    const fields: Record<string, any> = obj?.fields ?? {};
    const unitCodes = unitCodeFields(fields);
    const d: Draft = {
      name: obj.name, body: {}, asserts: [], skippedFields: [], relationalRefs: [], conditionalUsers: [], requiredTargets: [],
    };

    // An object on an external (federated, ADR-0015) datasource is never
    // written by verify. The boot connects every datasource the app declares,
    // the way `os dev` does (ADR-0062 D1/D2), so a probe insert would go to the
    // real database behind it whenever its write gate is open: BOTH the
    // datasource's `external.allowWrites` and the object's `external.writable`.
    // Every write family (CRUD, RLS, reference shapes, delete behaviours,
    // unique scopes, parent write reach, dashboard windows) builds its records
    // from this case, so one blocked case keeps all of them off the object.
    // Two triggers count the object as external. A datasource that is not
    // managed is the half the engine's write gate reads too — read here by
    // `isManagedDatasource`, the same reader verify's driver factory decides
    // stand-in-or-real on, so a datasource the boot connects for real is never
    // one whose objects verify writes (`./managed-datasource-stand-in.ts`).
    // That reader also takes a `schemaMode` spelled inside `external` or
    // `config`, which the engine's gate does not read. An object carrying an
    // `external` block is verify's own trigger: the engine does not gate on
    // it, verify withholds the object anyway. The reason names the gate's
    // state, so the report says when a write was possible and was withheld.
    const ds = obj.datasource ? dsByName.get(obj.datasource) : undefined;
    if (obj.external || (ds && !isManagedDatasource(ds))) {
      const writable = ds?.external?.allowWrites === true && obj.external?.writable === true;
      d.blocked =
        `external datasource "${obj.datasource ?? 'default'}" (${writable ? 'writes allowed' : 'read-only'}): ` +
        'not exercised — verify writes only to its ephemeral store';
      d.withheld = true;
      drafts.set(obj.name, d);
      continue;
    }

    // An object on a declared MANAGED datasource runs on the ephemeral store
    // verify builds in that datasource's place (`./managed-datasource-stand-in.ts`)
    // and is exercised like any other: every engine the platform ships has a
    // stand-in, and a boot declaring a managed datasource on a plugin's driver
    // id is refused before it composes. `default` is verify's own store
    // whatever the app declares under that name.

    for (const [name, f] of Object.entries(fields)) {
      const type = String((f as any)?.type ?? '').toLowerCase();
      const isRequired = !!(f as any)?.required;
      const toUser = referencesUser(type, f) && !(type === 'lookup' && byName.has(USER_OBJECT));
      const conditional = requiredWhenSource(f) !== undefined;
      // `owner` is on the list as a column the platform may own. A reference to
      // a user the app itself requires is the app's: nothing else fills it.
      const ownField = name === 'owner' && toUser && (isRequired || conditional);
      if ((SYSTEM_NAMES.has(name) && !ownField) || (f as any)?.system || (f as any)?.readonly) continue;
      if (COMPUTED.has(type)) continue;

      if (toUser) {
        const ref: RelationalRef = { field: name, target: USER_OBJECT, required: isRequired, multiple: declaredMultiValued(type, f) };
        if (isRequired) {
          d.relationalRefs.push(ref);
          continue;
        }
        d.skippedFields.push({ name, type, reason: type === 'user' ? 'no-synth' : `relation-target-external:${USER_OBJECT}` });
        if (conditional) d.conditionalUsers.push(ref);
        continue;
      }

      if (RELATIONAL.has(type)) {
        const target = relationTarget(f);
        if (!target) {
          // NAME the cause. `alias` non-null means the app spelled a key
          // `@objectstack/spec` refuses, which is a different finding from "no
          // target was declared at all" and needs a different sentence: one is
          // a rename, the other is missing metadata.
          const alias = rejectedReferenceAlias(f);
          if (isRequired) {
            d.blocked = alias
              ? `required ${type} field "${name}" spells the rejected alias \`${alias}\` instead of ` +
                `\`reference\` — \`reference\` is the only relationship spelling @objectstack/spec ` +
                `declares, so this app's target "${f[alias]}" was not derived; rename the key`
              : `required ${type} field "${name}" has no \`reference\` target`;
            break;
          }
          d.skippedFields.push({
            name,
            type,
            reason: alias ? `relation-rejected-reference-alias:${alias}` : 'relation-missing-reference',
          });
          continue;
        }
        if (!byName.has(target)) {
          // External / cross-app target — we can't synthesize a record for it.
          if (isRequired) { d.blocked = `required ${type} field "${name}" → target "${target}" not in app config`; break; }
          d.skippedFields.push({ name, type, reason: `relation-target-external:${target}` });
          continue;
        }
        d.relationalRefs.push({ field: name, target, required: isRequired, multiple: declaredMultiValued(type, f) });
        if (isRequired) d.requiredTargets.push(target);
        continue;
      }

      if (STRUCTURED.has(type) || MEDIA.has(type)) {
        if (isRequired) { d.blocked = `required ${type} field "${name}" (needs structured/media value)`; break; }
        d.skippedFields.push({ name, type, reason: 'unsynthesizable-optional' });
        continue;
      }

      // [ADR-0158 U5] No standard code is a unit of two dimensions, so a field
      // two are declared for takes no value, and neither does a quantity
      // pointing at it: a quantity beside a blank code is refused. The spec's
      // object parse refuses that declaration; an app that skips the parse
      // (`strict: false`) reaches here, and the cause is the declaration, so it
      // is named instead of a code one of the two would refuse.
      const holder = unitCodes.has(name) ? name : unitFieldOf(f);
      const unit = holder === undefined ? undefined : unitCodes.get(holder);
      if (unit && unit.codes.length === 0) {
        const declared = [...unit.dimensions].join(', ');
        if (isRequired) {
          d.blocked = `required field "${name}": no standard unit code satisfies the \`unitDimension\` declared for "${holder}" (${declared})`;
          break;
        }
        d.skippedFields.push({ name, type, reason: `unit-code-unsatisfiable-dimension:${declared}` });
        continue;
      }
      if (unit && holder === name && FREE_TEXT.has(type)) {
        d.body[name] = unit.codes[0];
        d.asserts.push({ field: name, type: UNIT_CODE_ASSERT, value: unit.codes[0], kind: 'equal' });
        continue;
      }

      const s = synth(type, f);
      if (!s) {
        if (isRequired) { d.blocked = `required field "${name}" of type "${type}" is not synthesizable`; break; }
        d.skippedFields.push({ name, type, reason: 'no-synth' });
        continue;
      }
      d.body[name] = s.value;
      const assertAs = FREE_TEXT.has(type) && s.value !== 'verify-sample' ? VALUE_DOMAIN_ASSERT : type;
      if (s.kind !== 'none') d.asserts.push({ field: name, type: assertAs, value: s.value, kind: s.kind });
    }

    drafts.set(obj.name, d);
  }

  // ── Pass 2: cascade-block on missing/blocked required targets (to fixpoint) ─
  let changed = true;
  while (changed) {
    changed = false;
    for (const d of drafts.values()) {
      if (d.blocked) continue;
      for (const t of d.requiredTargets) {
        const td = drafts.get(t);
        if (td?.withheld) {
          // Say the target was left out on purpose, and why: "not
          // synthesizable" would send the reader after a field shape.
          d.blocked = `required relational target "${t}" is withheld on purpose — ${td.blocked}`;
          d.withheld = true;
          changed = true;
          break;
        }
        if (!td || td.blocked) {
          d.blocked = `required relational target "${t}" is ${!td ? 'missing' : 'not synthesizable'}`;
          changed = true;
          break;
        }
      }
    }
  }

  // ── Pass 3: topological order (targets before dependents) over required edges ─
  const live = [...drafts.values()].filter((d) => !d.blocked).map((d) => d.name);
  const ordered = (): string[] => {
    const emitted = new Set<string>();
    let progress = true;
    while (progress) {
      progress = false;
      for (const name of live) {
        if (emitted.has(name)) continue;
        if (drafts.get(name)!.requiredTargets.every((t) => emitted.has(t))) {
          emitted.add(name);
          progress = true;
        }
      }
    }
    return [...emitted];
  };
  let order = ordered();
  // Residue = a required-reference cycle (incl. required self-reference).
  for (const name of live) {
    if (!order.includes(name)) drafts.get(name)!.blocked = 'unsatisfiable required-reference cycle';
  }

  // ── Pass 4: optional references whose `requiredWhen` holds on the sample ───
  // Judged on the record as it will be written, so once more whenever one is
  // added or the order moves. A target that cannot come first (blocked, or
  // itself waiting for this object) leaves the reference optional: it adds no
  // block, and the insert answers.
  const waitsFor = (from: string, to: string): boolean =>
    from === to || drafts.get(from)!.requiredTargets.some((t) => waitsFor(t, to));
  for (let moved = true; moved; ) {
    moved = false;
    for (const name of order) {
      const d = drafts.get(name)!;
      const fields: Record<string, any> = byName.get(name)?.fields ?? {};
      const pending = [
        ...d.relationalRefs.filter((r) => !r.required && requiredWhenSource(fields[r.field])),
        ...d.conditionalUsers,
      ];
      if (pending.length === 0) continue;
      const before = order.slice(0, order.indexOf(name));
      const filled = d.relationalRefs.filter((r) => r.required || (!pending.includes(r) && before.includes(r.target)));
      const record = { ...d.body, ...Object.fromEntries(filled.map((r) => [r.field, r.multiple ? ['id'] : 'id'])) };
      const wanted = new Set(requiredWhenMissing(fields, record));
      for (const ref of pending) {
        if (!wanted.has(ref.field)) continue;
        if (ref.target === USER_OBJECT) {
          d.relationalRefs.push({ ...ref, required: true });
          d.conditionalUsers = d.conditionalUsers.filter((r) => r !== ref);
          d.skippedFields = d.skippedFields.filter((s) => s.name !== ref.field);
        } else {
          if (!order.includes(ref.target) || waitsFor(ref.target, name)) continue;
          ref.required = true;
          d.requiredTargets.push(ref.target);
        }
        moved = true;
      }
    }
    if (moved) order = ordered();
  }

  // ── Assemble: ordered live cases first, then blocked ones ──────────────────
  const cases: CrudCase[] = [];
  for (const name of order) {
    const d = drafts.get(name)!;
    cases.push({
      object: d.name,
      body: d.body,
      asserts: d.asserts,
      skippedFields: d.skippedFields,
      ...(d.relationalRefs.length ? { relationalRefs: d.relationalRefs } : {}),
    });
  }
  for (const d of drafts.values()) {
    if (d.blocked) cases.push({ object: d.name, blocked: d.blocked });
  }
  return cases;
}

/**
 * Resolve a case's relational fields against the registry of already-created
 * record ids, returning the body to POST. When a REQUIRED target has no created
 * record (its own creation failed at run time), returns a `missing` reason so the
 * caller can skip rather than POST an invalid body.
 */
export function fillRelationalRefs(
  c: CrudCase,
  created: Map<string, string>,
): { body: Record<string, unknown>; missing?: string } {
  const body: Record<string, unknown> = { ...(c.body ?? {}) };
  for (const ref of c.relationalRefs ?? []) {
    const id = created.get(ref.target);
    if (id == null) {
      if (ref.required) return { body, missing: `required relation "${ref.field}" → no created "${ref.target}" record` };
      continue; // optional: leave unset
    }
    body[ref.field] = ref.multiple ? [id] : id;
  }
  return { body };
}

/**
 * A registry of created record ids to fill relational fields from, holding from
 * the start the one record every run has: the user `token` is signed in as.
 * That is the user a reference to a user takes. The writer is always a user it
 * may itself reference, and in the access-rule proofs it is never the persona
 * the row is probed with. A token that resolves to no user leaves the registry
 * empty, and an object that requires a user is then reported with that reason.
 */
export async function createdIdsFor(stack: Pick<VerifyStack, 'contextFor'>, token: string): Promise<Map<string, string>> {
  try {
    const { userId } = await stack.contextFor(token);
    return new Map(userId ? [[USER_OBJECT, String(userId)]] : []);
  } catch {
    return new Map();
  }
}

// ── Fixture helpers the proof families share ────────────────────────────────
//
// The delete-behavior, unique-scope, parent-write-reach and dashboard-window
// families write fixture rows from the body a CRUD case synthesizes, and these
// are the pieces they have in common. They are exported from this module for
// those families only, ⛔ never from `index.ts`: they are not part of the
// package's public surface.

const DAY_MS = 86_400_000;

/** A `date` / `datetime` value moved `days` later, in the same spelling. Any other value comes back as it is. */
export function laterBy(value: string, days: number): string;
export function laterBy(value: unknown, days: number): unknown;
export function laterBy(value: unknown, days: number): unknown {
  if (typeof value !== 'string' || days === 0) return value;
  const at = Date.parse(value);
  if (Number.isNaN(at)) return value;
  const moved = new Date(at + days * DAY_MS).toISOString();
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? moved.slice(0, 10) : moved;
}

/**
 * The `k`-th distinct value of a sample `base`. A number moves by `k`, a date
 * by `k` days, and a phone number gains `k`'s digits. Any other string takes
 * `tag`, the calling family's own letter, beside `k`: `Acme-u3`,
 * `ada-u3@example.com`, `https://example.com/u3`. Each family passes its own
 * letter, so the values it writes are the ones it has always written.
 * Never called on a unit code: a tagged one is no unit
 * ({@link fixtureUnitCodes}).
 */
export function vary(base: string | number, k: number, tag: string): string | number {
  if (typeof base === 'number') return base + k;
  if (/^\d{4}-\d{2}-\d{2}/.test(base)) return laterBy(base, k);
  const at = base.indexOf('@');
  if (at > 0) return `${base.slice(0, at)}-${tag}${k}${base.slice(at)}`;
  if (/^https?:\/\//.test(base)) return `${base.replace(/\/$/, '')}/${tag}${k}`;
  if (/^\+\d+$/.test(base)) return `${base}${k}`;
  return `${base}-${tag}${k}`;
}

/**
 * The fields of `objectDef` a uniqueness constraint covers: a field declaring a
 * `unique` scope, and every field of a unique `indexes[]` entry.
 */
export function uniqueFields(objectDef: any): Set<string> {
  const out = new Set<string>();
  for (const [name, def] of Object.entries<any>(objectDef?.fields ?? {})) {
    if (def?.unique !== undefined && def?.unique !== false) out.add(name);
  }
  for (const index of Array.isArray(objectDef?.indexes) ? objectDef.indexes : []) {
    if (index?.unique) for (const f of Array.isArray(index.fields) ? index.fields : []) out.add(String(f));
  }
  return out;
}

/**
 * The unit code fields a record of `objectDef` built from `body` carries, each
 * with its value: the required ones, and one a required quantity points at,
 * required or not, because the engine refuses a quantity beside a blank code
 * (ADR-0158 U5); with `full`, every one the case synthesized, or every one it
 * names. A
 * unique-constrained field takes the `n`-th code it admits, around again past
 * the end of that closed list; any other keeps the case's code.
 */
export function fixtureUnitCodes(
  body: Record<string, unknown>,
  objectDef: any,
  n: number,
  full: boolean | ReadonlySet<string> = false,
): Map<string, unknown> {
  const unique = uniqueFields(objectDef);
  const fields: Record<string, any> = objectDef?.fields ?? {};
  const asked = (name: string): boolean => fields[name]?.required === true || (typeof full !== 'boolean' && full.has(name));
  const pointedAt = new Set(
    Object.entries(fields).flatMap(([name, def]) => (asked(name) && name in body ? unitFieldOf(def) ?? [] : [])),
  );
  const out = new Map<string, unknown>();
  for (const [name, { codes }] of unitCodeFields(fields)) {
    if (!(name in body) || (full !== true && !asked(name) && !pointedAt.has(name))) continue;
    out.set(name, unique.has(name) && codes.length > 0 ? codes[n % codes.length] : body[name]);
  }
  return out;
}

/**
 * The smallest record `build` makes that no `requiredWhen` refuses. `build` is
 * handed the fields to carry beside the ones the object requires: none at
 * first, then each field whose condition holds on the record it built and that
 * `body` has a value for.
 */
export function withRequiredWhen(
  body: Record<string, unknown>,
  objectDef: any,
  build: (also: ReadonlySet<string>) => Record<string, unknown>,
): Record<string, unknown> {
  const also = new Set<string>();
  for (;;) {
    const record = build(also);
    const more = requiredWhenMissing(objectDef?.fields ?? {}, record).filter((name) => name in body && !also.has(name));
    if (more.length === 0) return record;
    for (const name of more) also.add(name);
  }
}

/**
 * A record of `objectDef` built from the `body` a CRUD case synthesized (its
 * required relations already filled). By default it is the smallest: the
 * values for the fields the object REQUIRES, always or in the state this record
 * is in ({@link withRequiredWhen}), so every other field takes the app's own
 * default. With `full` it carries every field the case synthesized,
 * which is what an app rule that requires a field only in some state asks for.
 * Each `date` / `datetime` value is one day after the one declared before it,
 * so a "starts before it ends" rule holds. Each unique-constrained value is
 * made distinct by `n` through {@link vary}, with the family's `tag`, so a
 * fixture collides with nothing but the value a probe writes on purpose. Unit
 * codes are {@link fixtureUnitCodes}'s.
 */
export function fixtureBody(
  body: Record<string, unknown>,
  objectDef: any,
  n: number,
  tag: string,
  full = false,
): Record<string, unknown> {
  if (!full) return withRequiredWhen(body, objectDef, (also) => fixtureRow(body, objectDef, n, tag, also));
  return fixtureRow(body, objectDef, n, tag, true);
}

/** {@link fixtureBody}'s record of the required fields and `also`, or of every field when `also` is `true`. */
function fixtureRow(
  body: Record<string, unknown>,
  objectDef: any,
  n: number,
  tag: string,
  also: true | ReadonlySet<string>,
): Record<string, unknown> {
  const unique = uniqueFields(objectDef);
  const unitCodes = fixtureUnitCodes(body, objectDef, n, also);
  const out: Record<string, unknown> = {};
  let dates = 0;
  for (const [name, def] of Object.entries<any>(objectDef?.fields ?? {})) {
    if (unitCodes.has(name)) {
      out[name] = unitCodes.get(name);
      continue;
    }
    if ((also !== true && def?.required !== true && !also.has(name)) || !(name in body)) continue;
    let value = body[name];
    if ((def?.type === 'date' || def?.type === 'datetime') && typeof value === 'string') value = laterBy(value, dates++);
    if (unique.has(name) && (typeof value === 'string' || typeof value === 'number')) value = vary(value, n, tag);
    out[name] = value;
  }
  return out;
}
