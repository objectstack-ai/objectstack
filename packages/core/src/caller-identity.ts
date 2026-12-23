// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The caller's own identity facts (#38363), resolved by one function that
 * every door asking "who is the caller" calls: the `/mcp` door's
 * `get_current_user` (`@objectstack/runtime`) and the knowledge service's
 * affinity ordering (`@objectstack/service-knowledge`). Moved here from the
 * runtime's MCP domain unchanged, so the knowledge service, which does not
 * depend on the runtime, can call it.
 */

/**
 * [#38363] The most business units {@link resolveCallerIdentity} reads up a
 * parent chain: the primary unit and at most this many minus one above it. A
 * real org tree is far shallower; the cap bounds the reads a broken tree (a
 * parent link that loops past the cycle check, or a runaway import) can cost.
 */
export const CALLER_UNIT_CHAIN_MAX_DEPTH = 32;

/** [#38363] One business unit of {@link CallerIdentity}: the fields of its row the caller read. */
export interface CallerBusinessUnit {
  id: string;
  name?: string;
  kind?: string;
}

/**
 * [#40165] Where the caller's business unit is, as {@link resolveCallerIdentity}
 * resolved it: the `location` text an administrator wrote (province and city,
 * such as 浙江省绍兴市), and where it came from.
 *
 * - `own_unit` — the caller's primary unit carries it;
 * - `parent_unit` — the nearest unit above it that carries one, named in
 *   `businessUnit`;
 * - `company_settings` — no unit on the chain carries one and no
 *   `kind = company` unit sits on the chain, so Company Settings' `state` and
 *   `city` stand in.
 */
export interface CallerLocation {
  value: string;
  source: 'own_unit' | 'parent_unit' | 'company_settings';
  /** The unit the value was read from, for the two unit sources. */
  businessUnit?: { id: string; name?: string };
}

/**
 * [#40165] Company Settings' `state` and `city` for the caller's organization,
 * read by the host through the trusted in-process settings read (the
 * namespace's `setup.access` read permission would hide it from an ordinary
 * member, so a read as the caller would silently never apply). `undefined`
 * when the host has no settings service or nothing is recorded.
 */
export type CallerCompanyAddressReader = () => Promise<{ state?: unknown; city?: unknown } | undefined>;

/**
 * [#40165] Whether the caller may read `sys_business_unit.location` at all,
 * answered from schema and permissions, never from a row (the security
 * service's `getReadableFields`). `false` is a real field-level mask, and a
 * check that throws counts as one; `true` or `undefined` (nothing to ask: no
 * security service, or no schema for the object) is not. Asked only when a unit row comes
 * back without a `location` key, because a driver may omit a key whose value
 * is null — every unit saved before the column existed — and that must read
 * as "no value", not as a mask.
 */
export type CallerLocationReadable = () => Promise<boolean | undefined>;

/** [#40165] The most characters of a location {@link resolveCallerIdentity} answers: `sys_business_unit.location`'s `maxLength`. */
export const CALLER_LOCATION_MAX_LENGTH = 80;

/**
 * [#38363] Who is signed in, as the caller may read it about themselves. The
 * structural twin of `McpCurrentUser` (`@objectstack/mcp`), which the
 * `get_current_user` tool renders.
 */
export interface CallerIdentity {
  user?: { id: string; name?: string };
  organization?: { id: string; name?: string };
  businessUnits?: CallerBusinessUnit[];
  businessUnitNote?: string;
  /** [#40165] Where the caller's unit is; absent when nothing on the resolution order answers. */
  location?: CallerLocation;
}

/**
 * [#38363] Read one record by id AS the caller: the row with the fields the
 * caller may read, or `undefined` when there is none they may read. A refusal
 * may also arrive as a throw: {@link resolveCallerIdentity} reads a `401`,
 * `403` or `404` throw as "not readable" for the fact it was reading, and
 * lets every other throw through.
 */
export type CallerRecordReader = (
  object: string,
  id: string,
  fields: readonly string[],
) => Promise<Record<string, unknown> | undefined>;

/** A non-empty string value of `row[key]`, or `undefined`. */
function textOf(row: Record<string, unknown> | undefined, key: string): string | undefined {
  const v = row?.[key];
  return typeof v === 'string' && v.trim() !== '' ? v : undefined;
}

/** [#40165] A location value trimmed and cut to {@link CALLER_LOCATION_MAX_LENGTH}, or `undefined` when empty. */
function locationText(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const t = v.trim();
  return t === '' ? undefined : t.slice(0, CALLER_LOCATION_MAX_LENGTH);
}

/**
 * [#40165] Company Settings' address as one location line: state then city,
 * joined with nothing when both are written in CJK (浙江省 + 绍兴市 →
 * 浙江省绍兴市) and with a comma otherwise (Shaoxing, Zhejiang).
 */
function companyAddressText(state: unknown, city: unknown): string | undefined {
  const s = locationText(state);
  const c = locationText(city);
  if (!s && !c) return undefined;
  if (s && c) {
    const cjk = /[\u3000-\u9fff\uac00-\ud7af]$/u;
    return locationText(cjk.test(s) && cjk.test(c) ? `${s}${c}` : `${c}, ${s}`);
  }
  return s ?? c;
}

/** The statuses a read refuses with when the caller may not read the row or the object. */
const CALLER_READ_REFUSAL_STATUSES: ReadonlySet<number> = new Set([401, 403, 404]);

/**
 * {@link CallerRecordReader}, with a refusal read as "not readable". Only a
 * refusal: a throw carrying any other status, or none (a driver fault, an
 * outage), is rethrown, so the tool answers the coded failure instead of
 * telling the model that its caller's permissions hide a unit they may well
 * read.
 */
async function readOrUndefined(
  read: CallerRecordReader,
  object: string,
  id: string,
  fields: readonly string[],
): Promise<Record<string, unknown> | undefined> {
  try {
    return await read(object, id, fields);
  } catch (err) {
    const e = err as { status?: unknown; statusCode?: unknown } | null;
    const status = typeof e?.status === 'number' ? e.status : e?.statusCode;
    if (typeof status === 'number' && CALLER_READ_REFUSAL_STATUSES.has(status)) return undefined;
    throw err;
  }
}

/**
 * [#38363] The ONE resolver of the caller's own identity facts, for any door
 * that tells a model who is asking (`get_current_user` on `/mcp`) and for the
 * knowledge service, which orders a source's hits by a declared `affinity`
 * against the same answer (ADR-0161, the dated note of 2026-11-29 under K1).
 * It lives here, below both the runtime and the knowledge service, so both
 * call this one function. It takes the
 * caller's `ExecutionContext` and a reader that runs AS that caller, and
 * never reads with a system or elevated context, so it can answer only what
 * the caller could read for themselves through the data API:
 *
 * - **user** — `ec.userId`, and the `name` of their `sys_user` row;
 * - **organization** — `ec.tenantId` (the session's active organization), and
 *   the `name` of its `sys_organization` row;
 * - **businessUnits** — the unit their `sys_user.primary_business_unit_id`
 *   names (the projection of the `is_primary` membership plugin-sharing keeps,
 *   ADR-0057 addendum D12, which the sharing rules keyed on the primary unit
 *   read too), then each `parent_business_unit_id` up to the root. The
 *   `IBusinessUnitGraphService` contract walks descendants only, so the walk
 *   is here, one gated read per unit, cycle-safe and capped at
 *   {@link CALLER_UNIT_CHAIN_MAX_DEPTH};
 * - **location** (#40165) — the `location` read on that same walk, resolved
 *   as {@link unitChainLocation} orders it, with Company Settings' `state` and
 *   `city` as the last stand-in through `options.companyAddress`, which the
 *   host reads trusted (the one read here not made as the caller, limited to
 *   those two keys of the caller's own organization).
 *
 * A unit the caller may not read is left out, never named, and the chain ends
 * below it; `businessUnitNote` says so, and says when no unit is recorded or
 * the primary unit field is not readable, so a missing unit never reads as
 * "no unit". A deployment with no business units answers the user and the
 * organization, with the note that no unit is recorded. Nothing about any
 * other user is read, and nothing is written.
 */
export async function resolveCallerIdentity(
  ec: { userId?: unknown; tenantId?: unknown } | undefined,
  read: CallerRecordReader,
  options: { companyAddress?: CallerCompanyAddressReader; locationReadable?: CallerLocationReadable } = {},
): Promise<CallerIdentity> {
  const userId = typeof ec?.userId === 'string' && ec.userId !== '' ? ec.userId : undefined;
  if (!userId) {
    return { businessUnitNote: 'This connection is not signed in as a user, so it has no user or business unit.' };
  }
  const out: CallerIdentity = {};

  const userRow = await readOrUndefined(read, 'sys_user', userId, ['id', 'name', 'primary_business_unit_id']);
  const userName = textOf(userRow, 'name');
  out.user = { id: userId, ...(userName ? { name: userName } : {}) };

  const orgId = typeof ec?.tenantId === 'string' && ec.tenantId !== '' ? ec.tenantId : undefined;
  if (orgId) {
    const orgName = textOf(await readOrUndefined(read, 'sys_organization', orgId, ['id', 'name']), 'name');
    out.organization = { id: orgId, ...(orgName ? { name: orgName } : {}) };
  }

  // A field the caller may not read is masked off the row (absent), while
  // one with no value is present and empty: the two answer differently.
  if (!userRow || !Object.prototype.hasOwnProperty.call(userRow, 'primary_business_unit_id')) {
    out.businessUnitNote = 'Your primary business unit is not readable with your permissions.';
    return out;
  }
  const primary = userRow.primary_business_unit_id;
  let nextId = typeof primary === 'string' && primary !== '' ? primary : undefined;
  if (!nextId) {
    out.businessUnitNote = 'No primary business unit is recorded for you.';
    // No unit to carry a location, and none of a company kind between the
    // caller and the root: Company Settings answers (#40165).
    const fallback = await companySettingsLocation(options.companyAddress);
    if (fallback) out.location = fallback;
    return out;
  }

  const units: CallerBusinessUnit[] = [];
  // [#40165] Each unit's `location` as read on the same walk: a string when
  // written, `null` when empty, `undefined` when field-level security masks
  // it. A row with no `location` key is masked when
  // `options.locationReadable` answers `false` or throws; otherwise the key is
  // absent because the value is null (a driver may omit null keys, and every
  // unit saved before the column existed has none), which is "no value".
  const locations: Array<string | null | undefined> = [];
  let locationMasked: Promise<boolean> | undefined;
  const isLocationMasked = (): Promise<boolean> => {
    locationMasked ??= (async () => {
      if (!options.locationReadable) return false;
      try {
        return (await options.locationReadable()) === false;
      } catch {
        // A check that failed did not say the caller may read the field, so
        // the field counts as masked and the walk gives no location.
        return true;
      }
    })();
    return locationMasked;
  };
  const seen = new Set<string>();
  let note: string | undefined;
  while (nextId) {
    if (seen.has(nextId)) {
      note = 'The parent units loop back on themselves, so the chain ends at the last unit before the loop.';
      break;
    }
    if (units.length >= CALLER_UNIT_CHAIN_MAX_DEPTH) {
      note = `The chain is cut at ${CALLER_UNIT_CHAIN_MAX_DEPTH} units; the units above them are not listed.`;
      break;
    }
    seen.add(nextId);
    const row = await readOrUndefined(read, 'sys_business_unit', nextId, ['id', 'name', 'kind', 'parent_business_unit_id', 'location']);
    if (!row) {
      note = units.length === 0
        ? 'Your primary business unit is not readable with your permissions.'
        : 'The chain ends here: the next unit up is not readable with your permissions.';
      break;
    }
    const name = textOf(row, 'name');
    const kind = textOf(row, 'kind');
    units.push({ id: nextId, ...(name ? { name } : {}), ...(kind ? { kind } : {}) });
    locations.push(
      Object.prototype.hasOwnProperty.call(row, 'location')
        ? (locationText(row.location) ?? null)
        : ((await isLocationMasked()) ? undefined : null),
    );
    // As for the primary unit: a parent link masked off the row (absent)
    // is not readable, while one present and empty is the top of the tree.
    if (!Object.prototype.hasOwnProperty.call(row, 'parent_business_unit_id')) {
      note = 'The chain ends here: the next unit up is not readable with your permissions.';
      break;
    }
    const parent = row.parent_business_unit_id;
    nextId = typeof parent === 'string' && parent !== '' ? parent : undefined;
  }
  if (units.length > 0) out.businessUnits = units;
  if (note) out.businessUnitNote = note;
  const location = await unitChainLocation(units, locations, note === undefined, options.companyAddress);
  if (location) out.location = location;
  return out;
}

/**
 * [#40165] The caller's location from the unit chain the walk read, in the
 * maintainer's order (ruling 7486249942 on the card):
 *
 * 1. the primary unit's own `location`;
 * 2. the nearest unit above it that carries one;
 * 3. Company Settings' `state` + `city` — only when the walk reached the top
 *    of the tree and passed no `kind = company` unit;
 * 4. nothing.
 *
 * It stops, answering nothing, at the first unit that leaves the order
 * unanswerable: a `kind = company` unit with no location (one group-level
 * address could name the wrong province for a subsidiary, and silence is
 * safer than a wrong tier), a `location` field-level security masks from the
 * caller, or whose readability could not be read (a unit may well carry one
 * they may not read), and a chain that ended
 * before the top (unreadable, looping or cut: a company unit may sit above).
 */
async function unitChainLocation(
  units: readonly CallerBusinessUnit[],
  locations: ReadonlyArray<string | null | undefined>,
  reachedTop: boolean,
  companyAddress: CallerCompanyAddressReader | undefined,
): Promise<CallerLocation | undefined> {
  for (let i = 0; i < units.length; i++) {
    const unit = units[i]!;
    const value = locations[i];
    if (value === undefined) return undefined;
    if (value !== null) {
      return {
        value,
        source: i === 0 ? 'own_unit' : 'parent_unit',
        businessUnit: { id: unit.id, ...(unit.name ? { name: unit.name } : {}) },
      };
    }
    if (unit.kind === 'company') return undefined;
  }
  if (!reachedTop || units.length === 0) return undefined;
  return companySettingsLocation(companyAddress);
}

/** [#40165] Company Settings' address as a {@link CallerLocation}; a failed read answers nothing, as an unrecorded one does. */
async function companySettingsLocation(
  companyAddress: CallerCompanyAddressReader | undefined,
): Promise<CallerLocation | undefined> {
  if (!companyAddress) return undefined;
  let address: { state?: unknown; city?: unknown } | undefined;
  try {
    address = await companyAddress();
  } catch {
    return undefined;
  }
  const value = companyAddressText(address?.state, address?.city);
  return value ? { value, source: 'company_settings' } : undefined;
}
