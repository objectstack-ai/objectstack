// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42847] A sharing rule that names something the deployment does not have:
 * an unregistered object, a position, team, business unit or queue nobody
 * defined, a recipient field or a criteria field the object lacks.
 *
 * Such a rule saved as active and shared nothing, and nothing told its author:
 * the silently inert metadata ADR-0078 prohibits. Both `sys_sharing_rule` save
 * doors refuse it with the one verdict {@link ruleReferenceRefusal} gives:
 * `defineRule` (`POST /sharing/rules`) and the `/data` door
 * (`bindRuleReferenceGuard`, `rule-hooks.ts`). A `user` recipient is not judged
 * here: `SharingService.userRecipientRefusal` answers it on both doors.
 *
 * ## What is judged
 *
 * Only what the write changes ({@link ruleReferenceRefusal}'s `stored`): a rule
 * whose team has since been deleted can still be renamed or switched off. A
 * move to another object judges the criteria and a `field` recipient again, and
 * a move to another organization judges the recipient again, because those
 * verdicts depend on where the rule stands.
 *
 * ## Known is what the evaluator would read, never narrower
 *
 * - **object**: the engine's registry holds it.
 * - **position**: the security catalog defines it (switched on or off), or it
 *   is a membership role, or somebody in the rule's organization holds it. A
 *   holder can carry a name no catalog defines, and the rule reaches them.
 * - **team**: a team of the rule's organization, staffed or not, or a team with
 *   a member who belongs to that organization: a team's expansion reads no
 *   organization, so the rule does reach that person.
 * - **business unit** (both kinds): a unit of the rule's organization, active
 *   or not; `BusinessUnitGraphService` reads no other.
 * - **queue**: a declared queue, switched on or off, or one of the rule's
 *   organization. A name two packages declare is known; which one it means is
 *   the resolver's to refuse.
 * - **field**: a field of the object that holds users ({@link fieldHoldsUsers}),
 *   the evaluator's own test.
 * - **field with `expandAs`** ([ADR-0172 D1, D4, D5]): the field names a business unit.
 *   The width belongs to a `field` recipient alone and is one of two words; the field is
 *   one the application declares and holds one unit; and the object and the database can
 *   serve such a rule. The last three are the pass's own verdict
 *   (`SharingRuleService.recordUnitRuleRefusal`).
 * - **criteria**: every key that names a field, by the REST filter door's rules
 *   (`collectFilterFieldKeys`, `@objectstack/metadata-protocol`): the head of a
 *   dotted path, under `$and` / `$or` / `$not`, and never a key inside a
 *   field's own condition, which may belong to a related object.
 *
 * "Unknown" and "of another organization" get the same sentence, so neither
 * door tells a caller what exists in another tenant. Behind an organization
 * wall with no organization known, no recipient is judged: the engine refuses
 * that insert for every recipient alike (ADR-0131 D9).
 *
 * Where the engine cannot say (no schema lookup, a directory table or a
 * security catalog this deployment does not register), the check stands aside.
 * A read that fails throws: the write fails loudly, never unjudged.
 */

import { securityCatalogReaderOf } from '@objectstack/core';
import { BUILTIN_MEMBERSHIP_ROLES } from '@objectstack/spec';
import type { SharingRuleRow } from '@objectstack/spec/contracts';

import { parseCriteria } from './rule-criteria.js';
import { sameCriteria } from './rule-criteria-option-label.js';
// The service imports this module too: safe, because neither calls the other while loading.
import { EXPAND_AS_COLUMN } from './record-unit-rule.js';
import { UNIT_WORDS } from './unit-rule-pass.js';
import { fieldHoldsUsers } from './sharing-rule-service.js';
import type { SharingEngine } from './sharing-service.js';
import { TeamGraphService, probeMembership } from './team-graph.js';

const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] };

/** The references of one rule. A member left `undefined` is not judged. */
export interface RuleReferences {
  readonly object?: unknown;
  readonly recipientType?: unknown;
  readonly recipientId?: unknown;
  /** The width of a rule that takes its business unit from a field of the record (`record-unit-rule.ts`). */
  readonly expandAs?: unknown;
  readonly criteria?: unknown;
  /** The organization the write leaves the rule in, or `null` when none is known. */
  readonly organizationId: string | null;
}

/** Why a rule is refused, under the `sys_sharing_rule` column it is about. */
export interface RuleReferenceRefusal {
  readonly field: 'object_name' | 'recipient_id' | 'criteria_json' | typeof EXPAND_AS_COLUMN;
  readonly message: string;
}

export interface RuleReferenceSources {
  readonly engine: SharingEngine;
  /** Is the deployment walled by organization (`SharingService.organizationScopeRequired`)? */
  readonly walled: boolean;
  /** Why a rule that takes its unit from the record would share nothing here, or `null` (`SharingRuleService.recordUnitRuleRefusal`). */
  readonly recordUnitRefusal: (rule: Pick<SharingRuleRow, 'object_name' | 'recipient_type' | 'recipient_id' | 'recipient_expand_as'>) => string | null;
}

/** What a stored `sys_sharing_rule` row names. */
export function storedRuleReferences(row: Record<string, unknown>): RuleReferences {
  return {
    object: row.object_name,
    recipientType: row.recipient_type,
    recipientId: row.recipient_id,
    expandAs: row[EXPAND_AS_COLUMN],
    criteria: row.criteria_json,
    organizationId: text(row.organization_id),
  };
}

/**
 * The first reference of `next` that names nothing, or `null`. `stored` is the
 * rule as it stands before the write, absent for a new rule; what it already
 * holds is not judged again (module doc).
 */
export async function ruleReferenceRefusal(
  sources: RuleReferenceSources,
  next: RuleReferences,
  stored?: RuleReferences,
): Promise<RuleReferenceRefusal | null> {
  const { engine } = sources;
  const object = text(next.object);
  const objectMoved = !stored || (object !== null && object !== stored.object);
  const fields = object === null ? undefined : fieldsOf(engine, object);
  if (object !== null && objectMoved && fields === null) {
    return {
      field: 'object_name',
      message: `object ${JSON.stringify(object)} is not an object of this environment, `
        + 'so the rule would share nothing. Name an existing object by its API name.',
    };
  }

  const type = text(next.recipientType);
  const recipient = text(next.recipientId);
  // An empty column says no more than a missing one.
  const expandAs = next.expandAs || null;
  const sameWidth = stored !== undefined && (stored.expandAs || null) === expandAs;
  if (expandAs !== null && (objectMoved || !sameWidth || stored!.recipientType !== type || stored!.recipientId !== recipient)) {
    const refusal = recordUnitRecipientRefusal(sources, object, type, recipient, expandAs);
    if (refusal) return refusal;
  }
  if (type !== null && recipient !== null && expandAs === null) {
    const kept = sameWidth && stored!.recipientType === type && stored!.recipientId === recipient;
    const moved = type === 'field'
      ? objectMoved
      : stored !== undefined && next.organizationId !== null && next.organizationId !== stored.organizationId;
    if (!kept || moved) {
      const message = type === 'field'
        ? fieldRecipientRefusal(sources, object, fields, recipient)
        : await principalRecipientRefusal(sources, type, recipient, next.organizationId);
      if (message) return { field: 'recipient_id', message };
    }
  }

  if (object !== null && fields && next.criteria !== undefined
    && (objectMoved || !sameCriteria(stored?.criteria, next.criteria))) {
    const unknown = [...new Set(criteriaFieldNames(parseCriteria(next.criteria)))].filter((name) => !fields.has(name));
    if (unknown.length > 0) {
      const names = unknown.map((name) => JSON.stringify(name)).join(', ');
      return {
        field: 'criteria_json',
        message: `criteria names ${unknown.length === 1 ? 'a field' : 'fields'} object ${JSON.stringify(object)} does not have: `
          + `${names}. No record can match, so the rule would not share what it says. Name existing fields of the object.`,
      };
    }
  }
  return null;
}

const text = (value: unknown): string | null => (typeof value === 'string' && value.length > 0 ? value : null);

/** Columns every object answers a filter on, declared or not (the REST filter door's list). */
const IMPLICIT_FIELDS = ['id', 'created_at', 'updated_at'] as const;

/**
 * The fields a filter on `object` may name, each with its definition: `null`
 * for an object the engine does not have, `undefined` when it cannot say.
 */
function fieldsOf(engine: SharingEngine, object: string): ReadonlyMap<string, unknown> | null | undefined {
  const schema = engine.getSchema?.(object);
  if (!schema) {
    // Only a registry can say the object does not exist, as at the data door
    // (`assertObjectRegistered`, `@objectstack/metadata-protocol`).
    const { registry } = engine as { registry?: { getObject?: unknown } };
    return typeof registry?.getObject === 'function' ? null : undefined;
  }
  const declared = schema.fields;
  if (!declared || typeof declared !== 'object' || Array.isArray(declared)) return undefined;
  const entries = Object.entries(declared as Record<string, unknown>);
  if (entries.length === 0) return undefined;
  return new Map([...IMPLICIT_FIELDS.map((name) => [name, undefined] as const), ...entries]);
}

/** Every field of the rule's object that `node` names, a dotted path by its head. */
function criteriaFieldNames(node: unknown, depth = 0): string[] {
  if (depth > 32 || !node || typeof node !== 'object') return [];
  if (Array.isArray(node)) return node.flatMap((child) => criteriaFieldNames(child, depth + 1));
  return Object.entries(node).flatMap(([key, value]) => {
    if (key === '$and' || key === '$or' || key === '$not') return criteriaFieldNames(value, depth + 1);
    return key.startsWith('$') ? [] : [key.split('.')[0]!];
  });
}

/** [ADR-0172 D1, D4, D5] Why a rule with the width `expandAs` is refused, or `null`. */
function recordUnitRecipientRefusal(
  { recordUnitRefusal }: RuleReferenceSources,
  object: string | null,
  type: string | null,
  recipient: string | null,
  expandAs: unknown,
): RuleReferenceRefusal | null {
  if (type !== 'field') {
    return {
      field: EXPAND_AS_COLUMN,
      message: `expandAs belongs to a rule whose recipient type is 'field' alone (got ${JSON.stringify(type)}): it says that the field `
        + 'named as the recipient holds a business unit. Clear it, or name a field of the record that holds one.',
    };
  }
  if (typeof expandAs !== 'string' || !UNIT_WORDS.includes(expandAs)) {
    return {
      field: EXPAND_AS_COLUMN,
      message: `expandAs ${JSON.stringify(expandAs)} is not a reach this version knows, so the rule would share nothing. `
        + `Write one of: ${UNIT_WORDS.map((word) => JSON.stringify(word)).join(', ')}.`,
    };
  }
  if (object === null || recipient === null) return null;
  const message = recordUnitRefusal({ object_name: object, recipient_type: type, recipient_id: recipient, recipient_expand_as: expandAs });
  return message === null ? null : { field: 'recipient_id', message };
}

function fieldRecipientRefusal(
  { recordUnitRefusal }: RuleReferenceSources,
  object: string | null,
  fields: ReadonlyMap<string, unknown> | null | undefined,
  field: string,
): string | null {
  if (object === null || !fields || fieldHoldsUsers(fields.get(field))) return null;
  const holdsUnit = UNIT_WORDS.some((word) => recordUnitRefusal(
    { object_name: object, recipient_type: 'field', recipient_id: field, recipient_expand_as: word },
  ) === null);
  return `recipientId ${JSON.stringify(field)} does not name a field of object ${JSON.stringify(object)} that holds users, `
    + 'so the rule would grant no one access. Name a user field, or a lookup to the user object'
    + `${holdsUnit ? `, or share with the business unit this field holds: add expandAs, ${UNIT_WORDS.map((word) => JSON.stringify(word)).join(' or ')}` : ''}.`;
}

/** A recipient kind that names a row or a definition, and how it is worded. */
interface PrincipalKind {
  readonly noun: string;
  readonly remedy: string;
  readonly known: (engine: SharingEngine, recipient: string, organizationId: string | null) => Promise<boolean>;
}

const PRINCIPALS: ReadonlyMap<string, PrincipalKind> = new Map(Object.entries<PrincipalKind>({
  position: { noun: 'a position', remedy: 'an existing position by its machine name', known: positionKnown },
  team: { noun: 'a team', remedy: 'an existing team by its id', known: teamKnown },
  business_unit: { noun: 'a business unit', remedy: 'an existing business unit by its id', known: unitKnown },
  unit_and_subordinates: { noun: 'a business unit', remedy: 'an existing business unit by its id', known: unitKnown },
  queue: { noun: 'a queue', remedy: 'an existing queue by its machine name', known: queueKnown },
}));

async function principalRecipientRefusal(
  { engine, walled }: RuleReferenceSources,
  type: string,
  recipient: string,
  organizationId: string | null,
): Promise<string | null> {
  const kind = PRINCIPALS.get(type);
  if (!kind || (walled && organizationId === null)) return null;
  if (await kind.known(engine, recipient, organizationId)) return null;
  return `recipientId ${JSON.stringify(recipient)} does not name ${kind.noun} this rule can share with, `
    + `so the rule would grant no one access. Name ${kind.remedy} `
    + "(on a multi-organization deployment, one of the rule's organization).";
}

/** Does this deployment register the table a recipient of the kind is a row of? */
function registers(engine: SharingEngine, table: string): boolean {
  return typeof engine.getSchema === 'function' && Boolean(engine.getSchema(table));
}

async function rowExists(engine: SharingEngine, table: string, where: Record<string, unknown>, organizationId: string | null): Promise<boolean> {
  const rows = await engine.find(table, {
    where: organizationId === null ? where : { ...where, organization_id: organizationId },
    fields: ['id'],
    limit: 1,
    context: SYSTEM_CTX,
  });
  return Array.isArray(rows) && rows.length > 0;
}

async function positionKnown(engine: SharingEngine, name: string, organizationId: string | null): Promise<boolean> {
  const catalog = securityCatalogReaderOf(engine);
  if (!catalog || (BUILTIN_MEMBERSHIP_ROLES as readonly string[]).includes(name)) return true;
  if (await catalog.resolve('position', name)) return true;
  // An assignment outside its validity window still names a real position.
  const assigned = await probeMembership(engine, {
    object: 'sys_user_position',
    filter: { position: name, ...(organizationId === null ? {} : { organization_id: organizationId }) },
    fields: ['id'],
    subject: `the assignments of position '${name}'`,
  });
  if (assigned.length > 0) return true;
  return (await new TeamGraphService({ engine, organizationId }).expandRoleUsers(name)).length > 0;
}

async function teamKnown(engine: SharingEngine, id: string, organizationId: string | null): Promise<boolean> {
  if (!registers(engine, 'sys_team')) return true;
  if (await rowExists(engine, 'sys_team', { id }, organizationId)) return true;
  if (organizationId === null || !registers(engine, 'sys_member')) return false;
  const members = await new TeamGraphService({ engine, organizationId }).expandUsers(id);
  return members.length > 0 && rowExists(engine, 'sys_member', { user_id: { $in: members } }, organizationId);
}

async function unitKnown(engine: SharingEngine, id: string, organizationId: string | null): Promise<boolean> {
  return !registers(engine, 'sys_business_unit') || rowExists(engine, 'sys_business_unit', { id }, organizationId);
}

async function queueKnown(engine: SharingEngine, name: string, organizationId: string | null): Promise<boolean> {
  const registry = (engine as { registry?: { listItems?: (type: string) => unknown } }).registry;
  const declared = registry?.listItems?.('queue');
  if (Array.isArray(declared) && declared.some((queue) => queue?.name === name)) return true;
  return !registers(engine, 'sys_queue') || rowExists(engine, 'sys_queue', { name }, organizationId);
}
