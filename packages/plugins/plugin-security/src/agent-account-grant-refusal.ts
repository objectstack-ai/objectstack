// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0151 D3] An AI service account is never assigned a permission set that
 * breaches the agent ceiling: the write-path refusal for a
 * `sys_user_permission_set` or `sys_user_position` row whose holder is an
 * account and whose set — or a set its position binds — carries View All,
 * Modify All, the destructive class, a system permission or an admin scope.
 *
 * ## Why a refusal, when the clamp already holds
 *
 * The guarantee is the clamp at evaluation (`agent-ceiling-clamp.ts`): every
 * set an agent principal holds is read under the ceiling, so a set edited
 * after it was assigned still grants nothing above it. This is the loud,
 * early answer ADR-0151 D3 asks for besides: the administrator who assigns
 * such a set learns, by the set's name and the bits that breach, that the
 * account will never receive them — instead of an assignment that silently
 * grants less than it says.
 *
 * ## Which rows it judges
 *
 * - `sys_user_permission_set`: the set the row holds AFTER the write (the
 *   payload's `permission_set`, else the stored one), read the way every
 *   by-name grant reader reads it (`grantSetNameOf`), at the package the row
 *   stores (`permission_set_package`, ADR-0150 D8 R1);
 * - `sys_user_position`: every set the position the row holds after the
 *   write binds in its catalog definition, each read from that position
 *   (ADR-0150 D3), as the authorization resolver reads it.
 *
 * [#32164] A set read the rule refuses (two holders, none placed) fails
 * closed: every holder of the name the catalog serves is judged, and a breach
 * of any refuses the write.
 *
 * [#32600] A disabled package's set or position is judged too. The catalog
 * serves none of a disabled package's items, so its answer for one is
 * "not found" — read alone, that let an UPDATE move a person's grant of such a
 * set, or their assignment of such a position, onto an account unjudged (a
 * fresh grant naming it is already refused by the grant-name refusal). The
 * disable is reversible, so the account would hold the set the day the package
 * comes back. The same holds for a SERVED position binding a disabled
 * package's set: the set read answered "not found", so before this an
 * INSERT of such an assignment for an account was admitted too. Where the
 * catalog answers nothing, a disabled package's items are read from both of
 * the catalog's readers — the engine registry (`includeDisabledPackages`, as
 * the position rename carry reads it) and the kernel's metadata service — each
 * owned by a package the registry reports disabled. Every definition such a
 * package keeps under the name is judged, whatever order a reader lists them
 * in: for a grant, the sets of the package its column names when that package
 * holds it, else of every disabled holder of the name; for a position, the
 * disabled package's position and every set it binds, each read from that
 * position. A refused read is judged over the disabled holders as well as the
 * served ones. A registry without those reads (a test stand-in) has no
 * disabled holder to show, and the write proceeds unjudged as before: the
 * clamp still holds. A catalog read that could not be read whole (one that
 * throws, or a list that reports it lost a loader) leaves what was read to
 * be judged, on every path that reads a disabled holder: where the name could
 * not be placed, every definition either reader gives under it, served or
 * disabled, is judged [#41026], a breach in any of them refuses, and only
 * where nothing read breaches is it the catalog read that throws, below. The
 * metadata service is listed once per type per write, and a list of it that
 * throws or lost a loader still leaves what it gave to be judged. These fault
 * arms judge more than a read made whole does, so while one fails a write the
 * healthy read admits may be refused.
 *
 * For an INSERT (one dispatch per row) and an UPDATE (one dispatch per
 * matched row, with that row's stored image as `previous`). The holder is the
 * row's `user_id` after the write; only a holder whose `sys_user` row reads
 * `principal_kind = agent` is judged. A person's grant is never judged here,
 * so no existing write is narrowed. A DELETE is never judged.
 *
 * It stands down on every `isSystem` write, the stand-down its sibling
 * refusals on these tables take; on a value no holder, served or disabled,
 * holds (the catalog refusals answer that); in a composition with no `sys_user`
 * object; and on a holder the caller's own read door does not return. That
 * last one is the membership refusal's discipline: the engine's reference
 * check answers an unreadable holder as one that does not exist, and a
 * refusal naming its kind would tell the caller what it cannot read. The
 * clamp at evaluation still holds for such a row.
 *
 * ## Reads, and what a failed one does
 *
 * First the caller's own read of the holder, projected to its id — the read
 * the membership refusal asks, memoised per write, so a row both judge pays
 * it once (`callerReadsGrantHolder`). Then, for a holder the caller reads,
 * one `sys_user` read by id under the system context in the writer's
 * transaction; a read that throws propagates, as the membership refusal's
 * does. The set and position definitions come from the security
 * catalog bound to the engine (`securityCatalogReaderOf`, the reader every
 * grant refusal asks). A catalog read that throws is reported at `warn` and
 * the write proceeds unjudged: the clamp still holds.
 *
 * ## Where it runs
 *
 * As `beforeInsert` / `beforeUpdate` engine hooks, inside the security
 * middleware, at priority 45: after the agent ceiling set refusal (35) and
 * the holder's membership (40), so a row refused for those is refused for
 * them first.
 *
 * ## The envelope
 *
 * `400 VALIDATION_FAILED` (`validationFailure`) with one `fields[]` entry,
 * `code: 'invalid_value'`, at `permission_set` or `position`. No new error
 * code (ADR-0112).
 */

import {
  isAgentAccountRow,
  resolveCatalogReference,
  declaredPositionSetNames,
  positionGrantedSets,
  securityCatalogReaderOf,
  storedPermissionSetScope,
  type SecurityCatalogEntry,
  type SecurityCatalogReader,
  type SecurityCatalogReferenceScope,
  type SecurityCatalogResolution,
} from '@objectstack/core';
import type { FieldErrorCode } from '@objectstack/spec/api';
import { classifyFilterToken, isPlainRecord } from '@objectstack/spec/data';
import { validationFailure } from '@objectstack/types';
import { agentCeilingBreaches } from './agent-ceiling-clamp.js';
import { callerReadsGrantHolder } from './grant-holder-membership-refusal.js';
import { GRANT_OBJECT, GRANT_SET_NAME_FIELD, grantSetNameOf } from './grant-permission-set-name.js';
import { POSITION_ASSIGNMENT_OBJECT, POSITION_FIELD } from './position-catalog-refusal.js';
import { SysUserPermissionSet } from './objects/sys-user-permission-set.object.js';
import { SysUserPosition } from './objects/sys-user-position.object.js';

/** The `packageId` both hooks register under, so they bind (and re-bind) as one. */
export const AGENT_ACCOUNT_GRANT_HOOK_PACKAGE = 'plugin-security:agent-account-grant';

/** See the module note, "Where it runs". */
const HOOK_PRIORITY = 45;

const HOLDER_FIELD = 'user_id';
/** [ADR-0150 D8 R1] The grant's package column, which the resolver reads the set by. */
const GRANT_PACKAGE_FIELD = 'permission_set_package';
const USER_OBJECT = 'sys_user';

/** The grant objects judged, each with the column its refusal is at. */
const JUDGED_OBJECTS: readonly string[] = [GRANT_OBJECT, POSITION_ASSIGNMENT_OBJECT];

function labelOf(schema: unknown, field: string, fallback: string): string {
  const def = (schema as any)?.fields?.[field];
  return typeof def?.label === 'string' ? def.label : fallback;
}

const SET_LABEL = labelOf(SysUserPermissionSet, GRANT_SET_NAME_FIELD, 'Permission Set');
const POSITION_LABEL = labelOf(SysUserPosition, POSITION_FIELD, 'Position');

/** One set that breaches the ceiling, with what in it does. */
export interface AgentAccountBreachingSet {
  name: string;
  breaches: string[];
}

/** One `fields[]` entry of the refusal, typed to the closed ADR-0114 catalog. */
interface AgentAccountFieldError {
  field: string;
  code: FieldErrorCode;
  message: string;
  label: string;
  value: string;
  constraint: { principalKind: 'agent' };
}

const describe = (sets: readonly AgentAccountBreachingSet[]): string =>
  sets.map((s) => `'${s.name}' (${s.breaches.join(', ')})`).join('; ');

/** The sentence an administrator reads for a direct set grant. */
export function agentAccountSetGrantMessage(setName: string, userId: string, breaches: readonly string[]): string {
  return (
    `${SET_LABEL}: '${setName}' cannot be assigned to '${userId}', an AI service account. An AI service account ` +
      `never holds View All, Modify All, transfer, restore or purge, a system permission or an admin scope, ` +
      `whatever its permission sets say, and '${setName}' carries ${breaches.join(', ')}. Choose a permission set ` +
      `without them, or remove them from '${setName}' first.`
  );
}

/** The sentence an administrator reads for a position assignment. */
export function agentAccountPositionGrantMessage(
  position: string,
  userId: string,
  sets: readonly AgentAccountBreachingSet[],
): string {
  return (
    `${POSITION_LABEL}: '${position}' cannot be assigned to '${userId}', an AI service account. An AI service ` +
      `account never holds View All, Modify All, transfer, restore or purge, a system permission or an admin ` +
      `scope, whatever its permission sets say, and position '${position}' grants ${describe(sets)}. Choose a ` +
      `position without them, or assign the account the permission sets it needs directly.`
  );
}

/** The refusal of a direct set grant: `invalid_value` at `permission_set`. */
export function agentAccountSetGrantError(setName: string, userId: string, breaches: readonly string[]): Error {
  const message = agentAccountSetGrantMessage(setName, userId, breaches);
  const entry: AgentAccountFieldError = {
    field: GRANT_SET_NAME_FIELD,
    code: 'invalid_value',
    message,
    label: SET_LABEL,
    value: setName,
    constraint: { principalKind: 'agent' },
  };
  return validationFailure(message, [entry]);
}

/** The refusal of a position assignment: `invalid_value` at `position`. */
export function agentAccountPositionGrantError(
  position: string,
  userId: string,
  sets: readonly AgentAccountBreachingSet[],
): Error {
  const message = agentAccountPositionGrantMessage(position, userId, sets);
  const entry: AgentAccountFieldError = {
    field: POSITION_FIELD,
    code: 'invalid_value',
    message,
    label: POSITION_LABEL,
    value: position,
    constraint: { principalKind: 'agent' },
  };
  return validationFailure(message, [entry]);
}

interface AgentAccountGrantEngine {
  registerHook?: (
    event: string,
    handler: (ctx: any) => void | Promise<void>,
    options?: { object?: string | string[]; priority?: number; packageId?: string },
  ) => void;
  unregisterHooksByPackage?: (packageId: string) => number;
  find?: (object: string, query: any) => Promise<any[]>;
  getSchema?: (object: string) => unknown;
  /** [#32600] The registry, read for a disabled package's items (ObjectQL's `SchemaRegistry` answers both). */
  registry?: DisabledHolderRegistry;
}

/** [#32600] The registry reads a disabled package's items come from. */
interface DisabledHolderRegistry {
  listItems?(type: string, packageId?: string, options?: { includeDisabledPackages?: boolean }): readonly unknown[];
  isPackageDisabled?(packageId?: string): boolean;
}

/**
 * [#32600] The kernel's metadata service, as the catalog lists it: every item
 * it keeps, a disabled package's included. `listDiagnosed`, when present, is
 * read instead of `list`, so a list that lost a loader is told from a whole one.
 */
interface DisabledHolderMetadata {
  list?(type: string): unknown;
  listDiagnosed?(type: string): Promise<{ items?: readonly unknown[]; degraded?: boolean; errors?: readonly string[] }>;
}

/** [#32600] The metadata service, read when a write is judged (the plugin binds it at `start()`). */
type MetadataOf = (() => DisabledHolderMetadata | null | undefined) | undefined;

/** [#32600] Where a disabled package's items are read from: the catalog's two readers. */
interface DisabledHolderSources {
  registry?: DisabledHolderRegistry;
  metadata?: DisabledHolderMetadata | null;
  /** Set when a catalog read made here threw or could not read every loader: why. */
  degraded?: string;
  /** [#41026] The metadata service's list per type, read once per write and shared by every read here. */
  metadataLists?: Map<string, Promise<readonly unknown[]>>;
}

/** [#41026] One definition of `(type, name)` a catalog reader gives, with the reader it came from. */
interface HolderInHand {
  definition: Record<string, unknown>;
  source: 'registry' | 'metadata';
}

/** One item of `(type, name)` a disabled package holds, with that package. */
interface DisabledHolderItem {
  packageId: string;
  definition: Record<string, unknown>;
  /** The reader the item came from, as the catalog's own entry for it would say. */
  source: 'registry' | 'metadata';
}

type Logger = { warn?: (msg: string, meta?: any) => void } | undefined;

/**
 * [#32600] A catalog read that could not be read whole: noted on `sources`, so
 * what was read is still judged, and the loss matters only where it shows no
 * breach (`judge`).
 */
function noteDegraded(sources: DisabledHolderSources, error: unknown): void {
  sources.degraded ??= error instanceof Error ? error.message : String(error);
}

const hasOwn = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

function idOf(value: unknown): string | undefined {
  let key: string | undefined;
  if (typeof value === 'string') key = value;
  else if (typeof value === 'number' && Number.isFinite(value)) key = String(value);
  if (key === undefined || key.trim() === '') return undefined;
  return key;
}

function nameOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

/** Is `userId` an AI service account? One `sys_user` read by id, in the writer's transaction. Throws when it fails. */
async function isAgentAccount(engine: AgentAccountGrantEngine, userId: string, transaction: unknown): Promise<boolean> {
  if (typeof engine.find !== 'function') return false;
  // A composition with no user object holds no account to judge.
  if (typeof engine.getSchema === 'function' && !engine.getSchema(USER_OBJECT)) return false;
  const context: Record<string, unknown> = { isSystem: true };
  if (transaction !== undefined) context.transaction = transaction;
  // A placeholder-shaped id is compared literally, as the membership refusal compares it.
  const literal = classifyFilterToken(userId) === null ? userId : { $startsWith: userId.charAt(0) };
  const rows = await engine.find(USER_OBJECT, { where: { id: literal }, limit: 2, context });
  return Array.isArray(rows) && rows.some((r: any) => String(r?.id) === userId && isAgentAccountRow(r));
}

/**
 * [#41026] Every item the metadata service lists for `type`, read once per
 * write (`sources.metadataLists`). A list that throws gives nothing, and one
 * that says it lost a loader gives what it read; either marks
 * `sources.degraded`, so what was read is judged and the loss matters only
 * where nothing read breaches.
 */
function metadataItems(sources: DisabledHolderSources, type: 'permission' | 'position'): Promise<readonly unknown[]> {
  const memo = (sources.metadataLists ??= new Map());
  let read = memo.get(type);
  if (read === undefined) {
    read = readMetadataList(sources, type);
    memo.set(type, read);
  }
  return read;
}

async function readMetadataList(sources: DisabledHolderSources, type: 'permission' | 'position'): Promise<readonly unknown[]> {
  const { metadata } = sources;
  // A list that lost a loader is a partial catalog presented as a whole one,
  // and one that throws gives nothing: either way what was read is judged, and
  // the loss matters only where nothing breaches.
  try {
    if (typeof metadata?.listDiagnosed === 'function') {
      const diagnosed = await metadata.listDiagnosed(type);
      if (diagnosed?.degraded === true) {
        const errors = Array.isArray(diagnosed.errors) ? diagnosed.errors.join('; ') : '';
        noteDegraded(sources, `metadata list of '${type}' could not read every loader${errors ? `: ${errors}` : ''}`);
      }
      return Array.isArray(diagnosed?.items) ? diagnosed.items : [];
    }
    if (typeof metadata?.list === 'function') {
      const items = await metadata.list(type);
      return Array.isArray(items) ? items : [];
    }
  } catch (error) {
    noteDegraded(sources, error);
  }
  return [];
}

/**
 * [#32600] The items of `(type, name)` disabled packages hold — what the
 * served catalog never answers — from both of the catalog's readers: every
 * item the registry lists with `includeDisabledPackages`, then the metadata
 * service's for a package the registry gave none, as the catalog reads them.
 * "Disabled" is the registry's `isPackageDisabled`, the predicate the catalog
 * withholds by. `[]` without a registry that answers both reads. The
 * metadata service is read through `metadataItems`: a list that throws, or
 * says it lost a loader, marks `sources.degraded`; the items read are still
 * given.
 */
async function disabledHolderItems(
  sources: DisabledHolderSources,
  type: 'permission' | 'position',
  name: string,
): Promise<DisabledHolderItem[]> {
  const { registry } = sources;
  if (typeof registry?.listItems !== 'function' || typeof registry.isPackageDisabled !== 'function') return [];
  const out: DisabledHolderItem[] = [];
  // Owners the registry answered: the metadata service is read only for the
  // others, as the catalog reads it. Within one reader every item is kept.
  const fromRegistry = new Set<string>();
  const take = (items: unknown, source: DisabledHolderItem['source']): void => {
    for (const item of Array.isArray(items) ? items : []) {
      if (!isPlainRecord(item) || item.name !== name) continue;
      const owner = typeof item._packageId === 'string' && item._packageId !== '' ? item._packageId : undefined;
      if (owner === undefined || !registry.isPackageDisabled!(owner)) continue;
      if (source === 'metadata' && fromRegistry.has(owner)) continue;
      out.push({ packageId: owner, definition: item as Record<string, unknown>, source });
    }
  };
  take(registry.listItems(type, undefined, { includeDisabledPackages: true }), 'registry');
  for (const item of out) fromRegistry.add(item.packageId);
  take(await metadataItems(sources, type), 'metadata');
  return out;
}

/**
 * [#32600, #41026] Every definition of `(type, name)` either of the catalog's
 * readers gives, served or disabled: every item the registry lists (with
 * `includeDisabledPackages`), then every item the metadata service lists
 * (the one list per write `metadataItems` reads). Where a catalog read could
 * not place the name, each is judged, so a breach in any definition either
 * reader gives refuses the write.
 */
async function holdersInHand(
  sources: DisabledHolderSources,
  type: 'permission' | 'position',
  name: string,
): Promise<HolderInHand[]> {
  const out: HolderInHand[] = [];
  const seen = new Set<unknown>();
  const take = (items: unknown, source: HolderInHand['source']): void => {
    for (const item of Array.isArray(items) ? items : []) {
      if (!isPlainRecord(item) || item.name !== name || seen.has(item)) continue;
      seen.add(item);
      out.push({ definition: item as Record<string, unknown>, source });
    }
  };
  take(
    typeof sources.registry?.listItems === 'function'
      ? sources.registry.listItems(type, undefined, { includeDisabledPackages: true })
      : [],
    'registry',
  );
  take(await metadataItems(sources, type), 'metadata');
  return out;
}

/**
 * The ceiling breaches of the set `name`, read the way the authorization
 * resolver reads the reference (`scope`: a grant's stored package column, or
 * the position that binds it — ADR-0150 D3/D8), per its catalog definition.
 *
 * [#32164] A read the rule refuses (two holders, none named) places no set,
 * so it fails CLOSED: every holder of the name the catalog serves is judged,
 * and a breach of any refuses the write. Before #32164 the bare name was read,
 * and a refused read answered no breach.
 *
 * [#32600] A disabled package's set is judged on its definition (module
 * note): where the catalog answers "not found", the set of the package the
 * reference names when that package holds it disabled, else every disabled
 * holder of the name; a refused read adds every disabled holder to the served
 * ones. `[]` when the set judged is within the ceiling, or when no holder,
 * served or disabled, holds the name.
 */
async function setBreaches(
  catalog: SecurityCatalogReader,
  name: string,
  scope: SecurityCatalogReferenceScope | undefined,
  sources: DisabledHolderSources,
): Promise<string[]> {
  let answer: SecurityCatalogResolution | undefined;
  try {
    answer = await resolveCatalogReference(catalog, 'permission', name, scope);
  } catch (error) {
    // An unread reference: judged below over every holder in hand, served or disabled.
    noteDegraded(sources, error);
  }
  if (answer?.status === 'resolved') return agentCeilingBreaches(answer.entry.definition);
  const disabled = await disabledHolderItems(sources, 'permission', name);
  const breaches = new Set<string>();
  const take = (definition: Readonly<Record<string, unknown>>): void => {
    for (const breach of agentCeilingBreaches(definition)) breaches.add(breach);
  };
  if (answer?.status === 'not-found') {
    const named = typeof scope?.packageId === 'string' ? disabled.filter((h) => h.packageId === scope.packageId) : [];
    for (const holder of named.length > 0 ? named : disabled) take(holder.definition);
    return [...breaches];
  }
  for (const holder of disabled) take(holder.definition);
  if (answer === undefined) {
    // The reference could not be read: every holder either reader gives, served or disabled.
    for (const holder of await holdersInHand(sources, 'permission', name)) take(holder.definition);
    return [...breaches];
  }
  try {
    for (const entry of await catalog.list('permission')) {
      if (entry.name === name) take(entry.definition);
    }
  } catch (error) {
    // The served holders could not be listed: every holder either reader gives, served or disabled.
    noteDegraded(sources, error);
    for (const holder of await holdersInHand(sources, 'permission', name)) take(holder.definition);
  }
  return [...breaches];
}

/**
 * The sets the position `name` binds that breach the ceiling, each read from
 * the position (ADR-0150 D3), per the catalog definitions. [#32600] A position
 * the catalog does not serve is read from the disabled package that holds it
 * (module note), so its bindings are judged as the served position's are.
 */
async function positionBreachingSets(
  catalog: SecurityCatalogReader,
  name: string,
  sources: DisabledHolderSources,
): Promise<AgentAccountBreachingSet[]> {
  let served: SecurityCatalogEntry | undefined;
  let unread = false;
  try {
    served = await catalog.resolve('position', name);
  } catch (error) {
    // An unread position: every position in hand, served or disabled, is judged.
    noteDegraded(sources, error);
    unread = true;
  }
  const entries: SecurityCatalogEntry[] = served
    ? [served]
    : (await disabledHolderItems(sources, 'position', name)).map(
        (h): SecurityCatalogEntry => ({
          type: 'position', name, definition: h.definition, source: h.source, packageId: h.packageId,
        }),
      );
  if (unread) {
    // Every position either reader gives under the name, served or disabled.
    const inHand = new Set(entries.map((e) => e.definition));
    for (const { definition, source } of await holdersInHand(sources, 'position', name)) {
      if (inHand.has(definition)) continue;
      const owner = typeof definition._packageId === 'string' && definition._packageId !== ''
        ? definition._packageId
        : undefined;
      entries.push({
        type: 'position', name, definition, source, ...(owner !== undefined ? { packageId: owner } : {}),
      });
    }
  }
  const out = new Map<string, Set<string>>();
  for (const entry of entries) {
    // [#41796, ADR-0168 D3.2] The served position grants its definition's sets
    // as its app pair's `position_extension` adjusts them, each read where the
    // resolver reads it; a disabled holder's definition is read as declared.
    const bound: Array<{ name: string; scope: SecurityCatalogReferenceScope }> = entry === served
      ? (await positionGrantedSets(catalog, entry)).sets.map((set) => ({ name: set.name, scope: set.scope }))
      : declaredPositionSetNames(entry.definition).map((setName) => ({ name: setName, scope: { position: entry } }));
    for (const { name: setName, scope } of bound) {
      const breaches = await setBreaches(catalog, setName, scope, sources);
      if (breaches.length === 0) continue;
      const held = out.get(setName) ?? new Set<string>();
      for (const breach of breaches) held.add(breach);
      out.set(setName, held);
    }
  }
  return [...out].map(([setName, breaches]) => ({ name: setName, breaches: [...breaches] }));
}

/** Judge one row image: the holder and the value it holds after the write. */
async function judge(
  engine: AgentAccountGrantEngine,
  ctx: any,
  image: Record<string, unknown>,
  logger: Logger,
  metadataOf: MetadataOf,
): Promise<void> {
  const userId = idOf(image[HOLDER_FIELD]);
  if (userId === undefined) return;
  const isGrant = ctx.object === GRANT_OBJECT;
  // [#32164] The grant is read by the package it stores, as the resolver reads it.
  const scope = isGrant ? storedPermissionSetScope(image[GRANT_PACKAGE_FIELD]) : undefined;
  const value = isGrant ? grantSetNameOf(image) : nameOf(image[POSITION_FIELD]);
  if (value === undefined) return;
  const catalog = securityCatalogReaderOf(engine);
  if (!catalog) return;
  // A holder the caller's own door does not read is never read here: the
  // engine's reference check (or the stored row) answers it, and an answer
  // naming the holder's kind would tell the caller what it cannot read.
  if ((await callerReadsGrantHolder(ctx, image[HOLDER_FIELD], userId)) === false) return;
  if (!(await isAgentAccount(engine, userId, ctx?.transaction))) return;
  let breaching: AgentAccountBreachingSet[];
  try {
    const sources: DisabledHolderSources = { registry: engine.registry, metadata: metadataOf?.() };
    breaching = isGrant
      ? [{ name: value, breaches: await setBreaches(catalog, value, scope, sources) }].filter((s) => s.breaches.length > 0)
      : await positionBreachingSets(catalog, value, sources);
    // A breach in what was read refuses below; a reader that could not be
    // read whole matters only where what was read shows none.
    if (breaching.length === 0 && sources.degraded !== undefined) throw new Error(sources.degraded);
  } catch (e) {
    logger?.warn?.(
      `[security] the security catalog could not be read, so a ${ctx.object} write for an AI service account was ` +
        'NOT checked against the agent ceiling — it proceeds; the ceiling is still held when its sets are evaluated',
      { object: ctx.object, error: (e as Error)?.message ?? String(e) },
    );
    return;
  }
  if (breaching.length === 0) return;
  if (isGrant) throw agentAccountSetGrantError(value, userId, breaching[0]!.breaches);
  throw agentAccountPositionGrantError(value, userId, breaching);
}

/** `beforeInsert`: one dispatch per row, handed the caller's row as sent. */
async function onInsert(engine: AgentAccountGrantEngine, ctx: any, logger: Logger, metadataOf: MetadataOf): Promise<void> {
  if (!JUDGED_OBJECTS.includes(ctx?.object) || ctx?.session?.isSystem === true) return;
  const row = ctx?.input?.data;
  if (!isPlainRecord(row)) return;
  await judge(engine, ctx, row as Record<string, unknown>, logger, metadataOf);
}

/** `beforeUpdate`: one dispatch per matched row, `previous` bound on both dispatch paths. */
async function onUpdate(engine: AgentAccountGrantEngine, ctx: any, logger: Logger, metadataOf: MetadataOf): Promise<void> {
  if (!JUDGED_OBJECTS.includes(ctx?.object) || ctx?.session?.isSystem === true) return;
  const data = ctx?.input?.data;
  if (!isPlainRecord(data)) return;
  const previous = isPlainRecord(ctx?.previous) ? (ctx.previous as Record<string, unknown>) : {};
  const valueField = ctx.object === GRANT_OBJECT ? GRANT_SET_NAME_FIELD : POSITION_FIELD;
  const image: Record<string, unknown> = {
    [HOLDER_FIELD]: hasOwn(data, HOLDER_FIELD) ? (data as any)[HOLDER_FIELD] : previous[HOLDER_FIELD],
    [valueField]: hasOwn(data, valueField) ? (data as any)[valueField] : previous[valueField],
  };
  if (ctx.object === GRANT_OBJECT) {
    // [#32164] The package the row stores after the write: a re-name's, which
    // the package stamp (priority 40) has written by now; otherwise the stored
    // one — a caller's own value of the readonly column is stripped.
    const renamed = hasOwn(data, valueField) && (data as any)[valueField] !== previous[valueField];
    image[GRANT_PACKAGE_FIELD] = renamed ? (data as any)[GRANT_PACKAGE_FIELD] : previous[GRANT_PACKAGE_FIELD];
  }
  await judge(engine, ctx, image, logger, metadataOf);
}

/**
 * Bind both hooks on the engine — idempotently: a re-run of the plugin's
 * `start()` on the same engine replaces the binding instead of doubling it.
 * Returns `false`, after saying so at `warn`, when the engine exposes no hook
 * registry (a test double): the refusal is then not in force, and the clamp
 * at evaluation still is.
 *
 * [#32600] `metadataOf` hands the kernel's metadata service, read at each
 * write, so a disabled package's set or position is judged from both of the
 * catalog's readers (module note). Without it only the registry is read.
 */
export function registerAgentAccountGrantRefusal(
  engine: AgentAccountGrantEngine | null | undefined,
  logger?: Logger,
  metadataOf?: MetadataOf,
): boolean {
  if (!engine || typeof engine.registerHook !== 'function') {
    logger?.warn?.(
      `[security] the ObjectQL engine exposes no hook registry — a ${JUDGED_OBJECTS.join(' / ')} write giving an ` +
        'AI service account a set above the agent ceiling is NOT refused (the ceiling is still held at evaluation)',
    );
    return false;
  }
  engine.unregisterHooksByPackage?.(AGENT_ACCOUNT_GRANT_HOOK_PACKAGE);
  const object = [...JUDGED_OBJECTS];
  engine.registerHook('beforeInsert', (ctx: any) => onInsert(engine, ctx, logger, metadataOf), {
    object,
    priority: HOOK_PRIORITY,
    packageId: AGENT_ACCOUNT_GRANT_HOOK_PACKAGE,
  });
  engine.registerHook('beforeUpdate', (ctx: any) => onUpdate(engine, ctx, logger, metadataOf), {
    object,
    priority: HOOK_PRIORITY,
    packageId: AGENT_ACCOUNT_GRANT_HOOK_PACKAGE,
  });
  return true;
}
