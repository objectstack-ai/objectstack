// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The field shape of a public share link's answer: which fields of the shared
 * record its holder is served, and which of them masked. Read and applied in
 * ONE place for both mounts of the public share-link routes (`plugin-sharing`'s
 * `registerShareLinkRoutes` and the runtime dispatcher's `/share-links`
 * domain), beside the resolve answer they build (`share-link-resolve-answer.ts`).
 *
 * ## The rule
 *
 * The token admits the row; it confers no field access of its own. A public
 * share link serves no more than its owner may read, shaped for an anonymous
 * reader:
 *
 * 1. **Capped to the owner.** A field the link's owner (`created_by`) may not
 *    read, judged when the link is redeemed, is not served. This holds for
 *    every owner the server finds: an owner who may not read the object may
 *    read none of its fields, so the link then serves no field of the record
 *    (it still answers; it is not invalidated). The owner is judged in the
 *    organization the link belongs to ({@link shareLinkOwnerOf}), the one its
 *    record belongs to: an owner who holds no grant there reads no field there,
 *    whatever they hold in another organization. The owner cap applies the
 *    membership rule a session's organization is held to: the owner is judged
 *    in that organization only while a current membership backs it, and a
 *    link whose owner is no longer a member of its organization serves no
 *    field — whatever the owner may read outside any organization. A link
 *    that carries no organization judges its owner with none.
 * 2. **Shaped for a reader who holds nothing.** The holder is served what a
 *    non-system caller with no permission set and no capability is served:
 *    every field declaring a `maskingRule` is served masked, and every field
 *    gated by `requiredPermissions` that no rule softens is not served —
 *    whatever the owner holds. The owner's own unmask capabilities never pass
 *    to the holder.
 * 3. The link's `redactFields` narrow the answer further
 *    (`redactSharedRecord`); nothing here widens what they strip.
 *
 * A link whose owner cannot be found — no `created_by`, or a user who no
 * longer exists — still serves, with step 2's shape alone.
 *
 * ## Where the verdicts come from
 *
 * Every field verdict is the security service's own (`ISecurityService`), never
 * a second reading of the permission sets: `getReadableFields` for the field
 * universe (system context), for the reader who holds nothing and for the
 * owner; `getQueryableFields` for which of the served fields that reader is
 * served whole; `canReadObject` for whether the owner reads the object at all,
 * asked `byGrant` because no row scope of the owner's is applied to the record.
 * The masked VALUE is the rule's transform (`maskFieldValue`, the one the
 * security plugin's result masker applies). The object's own declarations
 * (`maskingRule`, `requiredPermissions`) are applied as well, so the answer is
 * never wider than they say — that is the whole shape where no security service
 * is registered, or where it has no answer for the object, and then a computed
 * field (one declaring an `expression`) is not served either while any field is
 * masked or withheld, because what it is computed from is not known here. A
 * stored home amount (`currencyConfig.homeAmount.field`) and a stored base
 * quantity (`unitConfig.baseQuantity.field`) are computed from the amount or
 * quantity that declares them, which IS known here: each is not served when
 * that field is masked or withheld, and only then. The rate, the factor, the
 * codes and the date stored beside them keep their own declarations.
 *
 * Each step only removes or masks: no answer here ever serves a field the
 * system-context read did not return.
 */

import type { FieldMaskingRule } from '@objectstack/spec/data';
import type { ISecurityService, SecurityContext } from '@objectstack/spec/contracts';
import { maskFieldValue } from './field-mask-value.js';

/** What the shape reader asks of the security service. */
export type ShareLinkShapeSecurity =
  Pick<ISecurityService, 'getReadableFields'> & Partial<Pick<ISecurityService, 'getQueryableFields' | 'canReadObject'>>;

/** The fields a share link's holder is not served, and the ones served masked, by rule. */
export interface ShareLinkFieldShape {
  readonly withheld: ReadonlySet<string>;
  readonly masked: Readonly<Record<string, FieldMaskingRule>>;
  /**
   * No field of the record is served, named or not: the owner the link is
   * capped to may read none, or the verdicts it is shaped by could not be read.
   */
  readonly servesNoField?: boolean;
}

/**
 * The shape that serves no field of the record. A door that cannot read the
 * verdicts a share link's answer is shaped by answers in it, never in a wider
 * one.
 */
export function shareLinkNoFieldShape(): ShareLinkFieldShape {
  return { withheld: new Set<string>(), masked: {}, servesNoField: true };
}

/**
 * The reader a share link's holder is shaped as: non-system, carrying no
 * principal, no position and no permission set. A fresh object per ask, as a
 * request's own context is, so nothing a reader records on one outlives it.
 */
export function shareLinkHolderContext(): SecurityContext {
  return { isSystem: false, positions: [], permissions: [] };
}

const systemContext = (): SecurityContext => ({ isSystem: true });

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isMaskingRule(value: unknown): value is FieldMaskingRule {
  if (typeof value === 'string') return value.length > 0;
  return isPlainObject(value) && typeof value.keepHead === 'number' && typeof value.keepTail === 'number';
}

function declaresExpression(def: Record<string, unknown>): boolean {
  const expression = def.expression;
  return expression !== undefined && expression !== null && expression !== '';
}

/** The object's field declarations, by name; empty for a schema the engine cannot return. */
function declaredFields(schema: unknown): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {};
  if (!isPlainObject(schema) || !isPlainObject(schema.fields)) return out;
  for (const [name, def] of Object.entries(schema.fields)) if (isPlainObject(def)) out[name] = def;
  return out;
}

/** Step 2 from the declarations alone: a `maskingRule` masks, an unsoftened `requiredPermissions` withholds. */
function declaredShape(fields: Record<string, Record<string, unknown>>): { withheld: Set<string>; masked: Record<string, FieldMaskingRule> } {
  const withheld = new Set<string>();
  const masked: Record<string, FieldMaskingRule> = {};
  for (const [name, def] of Object.entries(fields)) {
    if (def.maskingRule !== undefined && def.maskingRule !== null) {
      // A rule that is not one is no rule to serve a value by: withheld.
      if (isMaskingRule(def.maskingRule)) masked[name] = def.maskingRule;
      else withheld.add(name);
    } else if (Array.isArray(def.requiredPermissions) && def.requiredPermissions.length > 0) {
      withheld.add(name);
    }
  }
  return { withheld, masked };
}

const hasOwn = (map: object, key: string): boolean => Object.prototype.hasOwnProperty.call(map, key);

/**
 * The field a `record`-mode amount or quantity has the engine store its
 * conversion in: `currencyConfig.homeAmount.field` of a `currency` field
 * (ADR-0144 D5), `unitConfig.baseQuantity.field` of a `number` field
 * (ADR-0158 U7). A declaration outside `record` mode converts nothing. The
 * same reading as the security plugin's `readComputedFieldInputs`.
 */
function convertedResultFieldOf(def: Record<string, unknown>): string | undefined {
  const pointerOf = (config: unknown, mode: string, key: string): string | undefined => {
    if (!isPlainObject(config) || config[mode] !== 'record') return undefined;
    const declared = config[key];
    const field = isPlainObject(declared) ? declared.field : undefined;
    return typeof field === 'string' && field !== '' ? field : undefined;
  };
  if (def.type === 'currency') return pointerOf(def.currencyConfig, 'currencyMode', 'homeAmount');
  if (def.type === 'number') return pointerOf(def.unitConfig, 'unitMode', 'baseQuantity');
  return undefined;
}

/**
 * Withhold what is computed from a field the shape does not serve whole.
 *
 * What an `expression` reads is not known here, so every field declaring one
 * is withheld while any field is masked or withheld. A stored home amount or
 * base quantity is computed from the amount or quantity that declares it,
 * which is known: it is withheld when that field is withheld or masked, and
 * only then. A result is a source in turn (a chain of conversions, or a
 * source that is itself computed), so the pass repeats until nothing is added,
 * whatever the order of the fields. A pointer that names no field of the
 * object, or the declaring field itself, converts nothing.
 */
function withholdComputed(fields: Record<string, Record<string, unknown>>, shape: { withheld: Set<string>; masked: Record<string, FieldMaskingRule> }): void {
  if (shape.withheld.size === 0 && Object.keys(shape.masked).length === 0) return;
  for (const [name, def] of Object.entries(fields)) if (declaresExpression(def)) shape.withheld.add(name);
  const conversions = Object.entries(fields).flatMap(([source, def]): Array<[string, string]> => {
    const result = convertedResultFieldOf(def);
    return result !== undefined && result !== source && hasOwn(fields, result) ? [[source, result]] : [];
  });
  for (let grew = true; grew;) {
    grew = false;
    for (const [source, result] of conversions) {
      if (shape.withheld.has(result)) continue;
      if (!shape.withheld.has(source) && !hasOwn(shape.masked, source)) continue;
      shape.withheld.add(result);
      grew = true;
    }
  }
}

/**
 * The shape from the object's declarations alone — what
 * {@link readShareLinkFieldShape} answers with no security service, and what
 * {@link buildShareLinkResolveAnswer} applies when handed no shape.
 */
export function declaredShareLinkFieldShape(schema: unknown): ShareLinkFieldShape {
  const fields = declaredFields(schema);
  const shape = declaredShape(fields);
  withholdComputed(fields, shape);
  return shape;
}

/** The inputs of {@link readShareLinkFieldShape}. */
export interface ShareLinkFieldShapeInput {
  /** The shared object's name. */
  object: string;
  /** Its schema, as the engine answers it (`engine.getSchema(object)`). */
  schema: unknown;
  /** The request's security service; absent where none is registered. */
  security?: ShareLinkShapeSecurity | null;
  /**
   * Resolves the link owner's context when the link is redeemed
   * ({@link shareLinkOwnerOf} names whom); answers `null` only when the owner
   * cannot be found — the link names none, or names a user who no longer
   * exists. An owner who is found answers a context, whatever it holds. Asked
   * only when a security service can judge the owner's fields.
   */
  owner: () => Promise<SecurityContext | null>;
  /**
   * The organization the link belongs to ({@link shareLinkOwnerOf}'s
   * `tenantId`), the one `owner` is asked to be judged in. A found owner whose
   * context does not come back in it — no current membership there — is no
   * member of the link's organization, and the link serves no field. Omitted
   * for a link that carries no organization.
   */
  organization?: string;
}

/**
 * Whom a share link's answer is capped to — its owner (`created_by`) — and
 * the organization the link belongs to, which the owner is resolved in.
 * `null` when the link names no owner.
 */
export function shareLinkOwnerOf(link: unknown): { userId: string; tenantId?: string } | null {
  if (!isPlainObject(link)) return null;
  const userId = link.created_by;
  if (typeof userId !== 'string' || userId.length === 0) return null;
  const tenantId = link.organization_id;
  return typeof tenantId === 'string' && tenantId.length > 0 ? { userId, tenantId } : { userId };
}

/**
 * The field shape of a share link's answer for `object` — see the module
 * header. A security service that throws is not an answer: the throw
 * propagates and the route refuses, never serving a wider shape.
 */
export async function readShareLinkFieldShape(input: ShareLinkFieldShapeInput): Promise<ShareLinkFieldShape> {
  const fields = declaredFields(input.schema);
  const shape = declaredShape(fields);
  const security = input.security;
  if (!security || typeof security.getReadableFields !== 'function') {
    withholdComputed(fields, shape);
    return shape;
  }

  const universe = await security.getReadableFields(input.object, systemContext());
  const holderContext = shareLinkHolderContext();
  const holder = await security.getReadableFields(input.object, holderContext);
  if (!universe || !holder) {
    withholdComputed(fields, shape);
  } else {
    const served = new Set(holder);
    for (const name of universe) if (!served.has(name)) shape.withheld.add(name);
    const whole = typeof security.getQueryableFields === 'function'
      ? await security.getQueryableFields(input.object, holderContext)
      : undefined;
    if (whole) {
      // Served but not whole is served masked; one whose rule this reading
      // does not hold is withheld rather than served as stored.
      const servedWhole = new Set(whole);
      for (const name of holder) if (!servedWhole.has(name) && !(name in shape.masked)) shape.withheld.add(name);
    }
  }

  // Step 1, for every owner who is found: one who may not read the object, or
  // whose readable fields the service does not answer, may read no field.
  const owner = universe ? await input.owner() : null;
  if (owner && universe) {
    // An owner no longer a member of the link's organization reads no field
    // there, whatever the sets held outside any organization read.
    if (input.organization && owner.tenantId !== input.organization) return shareLinkNoFieldShape();
    const ownerReadsObject = typeof security.canReadObject === 'function'
      ? await security.canReadObject(input.object, owner, { byGrant: true })
      : true;
    const ownerFields = ownerReadsObject ? await security.getReadableFields(input.object, owner) : undefined;
    if (!ownerFields) return shareLinkNoFieldShape();
    const readable = new Set(ownerFields);
    for (const name of universe) if (!readable.has(name)) shape.withheld.add(name);
  }
  return shape;
}

/**
 * `record` in `shape`: withheld fields removed, masked fields replaced by their
 * masked value; no field at all in a shape that serves none. A top-level array
 * is shaped row by row.
 */
export function shapeSharedRecord(record: unknown, shape: ShareLinkFieldShape): unknown {
  if (Array.isArray(record)) return record.map((row) => shapeSharedRecord(row, shape));
  if (!isPlainObject(record)) return record;
  const out: Record<string, unknown> = {};
  if (shape.servesNoField) return out;
  for (const [key, value] of Object.entries(record)) {
    if (shape.withheld.has(key)) continue;
    const rule = Object.prototype.hasOwnProperty.call(shape.masked, key) ? shape.masked[key] : undefined;
    out[key] = rule !== undefined ? maskFieldValue(value, rule) : value;
  }
  return out;
}
