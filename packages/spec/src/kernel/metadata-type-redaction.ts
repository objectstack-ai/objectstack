// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Metadata Type → read-path redactor registry (#8300, the enabling half of
 * #8154's security invariant: stored credentials must never serve cleartext).
 *
 * Same shape and pattern as the two sibling registries in
 * `metadata-type-schemas.ts` (`registerMetadataTypeSchema` /
 * `registerMetadataTypeActions`): a built-in map, a runtime-extensible overlay,
 * one accessor, and a snapshot enumerator. It lives HERE — not in
 * `metadata-protocol` — because the type owners that must register a redactor
 * are service packages (`service-datasource` today, SSO next), and **no
 * service or connector package depends on `@objectstack/metadata-protocol`**
 * (measured in #8300; a registry there would be unreachable from every package
 * that must call it). `@objectstack/spec/kernel` is the seam every type owner
 * already imports.
 *
 * ## Consumer contract (#8154 — the metadata read path)
 *
 * Every metadata read exit that serves a stored body (`getMetaItems`,
 * `getMetaItem`, `getMetaItemLayered` in both layers) should resolve the
 * type's redactor with {@link getMetadataTypeRedactor} and apply it to each
 * item before serving. Two ordering rules the consumer owns, measured on
 * #8154:
 *
 *  - `_diagnostics` MUST be computed on the raw stored body BEFORE redaction —
 *    computing after flips `valid:false` → `valid:true` and destroys the
 *    migration-inventory badge.
 *  - The stored record is never mutated: a redactor is pure, and the connect
 *    path (or any other raw-record consumer) keeps reading cleartext exactly
 *    as before. Redaction is a read-path SERVING act.
 *
 * The write-path carry-forward (a redacted-body PUT must not persist credential
 * deletion) is also #8154's, and lives with the consumer. The one fact about
 * it a redactor states is which withheld positions it must NOT carry forward
 * (`MetadataRedactionResult.notCarriedForwardKeys`, #28640 ②B): the redactor is
 * the only party that knows a position is dead, and the carry-forward reads it
 * off the same result it already re-grafts from.
 *
 * ## Why `datasource` is a BUILT-IN, not a plugin registration
 *
 * The obvious registration site — `DatasourceAdminServicePlugin.init`, where
 * the sibling `registerMetadataTypeActions` call lives — is measured
 * **fail-open** (#8300): that plugin is opt-in, while `sys_metadata` rows and
 * the `/meta` read exits exist without it, so a host storing datasource rows
 * without the plugin would serve cleartext *with the hook installed and
 * looking healthy*. The redaction derivation lives in this same package
 * (`data/datasource-credential-redaction.ts`), so the honest, non-opt-in
 * wiring is a built-in entry: present the moment this module loads, on every
 * composition that can serve a datasource row, with nothing to forget.
 *
 * ## The third resolution: a redactor DERIVED from the type's schema
 *
 * Ruling B+ on #24966 (recorded 6304303975): where the redaction is a function
 * of the declared shape, the fact is declared on the schema and the behaviour
 * is derived once, here. A field marked `.meta({ credential: 'value' })` or
 * `.meta({ credential: 'map' })` on a type's registered schema
 * ({@link getMetadataTypeSchema}) is dropped from every served item and named
 * in `redactedKeys` — `metadata-credential-fields.ts` holds the marker, the
 * walk, the cleared forms and the guard that keeps a forgotten marker from
 * passing silently. `webhook` is the first type served this way: its items
 * reach the meta read doors with or without plugin-webhooks mounted, so a
 * registration from that plugin would be the fail-open shape described above,
 * and the derivation is present from module load on every composition.
 *
 * Precedence: an explicit registration wins, then a built-in, then the
 * derivation. `datasource` (schema-reading plus URL scrubbing), `connector`
 * (positions inside a union and a provider-owned record) and `flow` (nested
 * regions, write-path strip) keep their explicit redactors.
 */

import { redactDatasourceConfig, refusedCredentialKeys } from '../data/datasource-credential-redaction';
import { resolveDriverId } from '../data/driver/config-registry.zod';
import { mongoOptionSpellings } from '../data/driver/mongo-option-name';
import { unreadableLoginSpan } from '../data/driver/url-boundary';
import { redactConnectorItem } from '../integration/connector-credential-redaction';
import { derivedCredentialRedactorFor } from './metadata-credential-fields';
import { redactPackageItem, restorePackageValues } from './package-manifest-redaction';
import {
  getMetadataTypeSchema,
  listMetadataTypeSchemaTypes,
  listUnregisteredKindSchemaTypes,
} from './metadata-type-schemas';
import { pluralToSingular } from '../shared/metadata-collection.zod';
// [#21565] The family set and its predicate: declared in a leaf, re-exported below.
// [#21654] So is the one prescription a refusal of the family's reach ends on.
import {
  STORED_METADATA_BODY_OBJECTS,
  STORED_METADATA_BODY_PRESCRIPTION,
  isStoredMetadataBodyObject,
} from './stored-metadata-body-objects';

/**
 * What a {@link MetadataTypeRedactor} returns: the servable item, what was
 * withheld, and which of the withheld positions a save drops instead of
 * keeping.
 *
 * ## What a caller does with each list
 *
 *  - A READ exit serves `item` and treats `redactedKeys` as the whole answer
 *    to "was anything withheld?" — every withheld position is in it, whichever
 *    class it belongs to, so a reader that knows only `redactedKeys` withholds
 *    and reports exactly what it did before `notCarriedForwardKeys` existed.
 *  - A SAVE's carry-forward (the write-path inverse in
 *    `@objectstack/metadata-protocol`) re-grafts the stored value at each
 *    `redactedKeys` position the incoming body sends back as served — EXCEPT
 *    the positions `notCarriedForwardKeys` names. Those it never re-grafts, so
 *    a save of the served form drops them from the stored row, and the save
 *    names each one it dropped on its answer, so a drop at rest is loud.
 */
export interface MetadataRedactionResult {
  /** The item with credential material removed. A NEW object — never the input mutated. */
  item: Record<string, unknown>;
  /**
   * Dotted item-relative paths whose value was removed or rewritten
   * (e.g. `config.password`), sorted. `[]` means the redactor RAN and found
   * nothing to hide — distinguishable from "no redactor registered", which is
   * {@link getMetadataTypeRedactor} answering `undefined`. Serving this beside
   * the item is the difference between a caller that knows a credential is
   * being withheld and one that infers it from an absence.
   *
   * Names EVERY withheld position, the {@link notCarriedForwardKeys} ones
   * included: an empty list still means "nothing withheld".
   */
  redactedKeys: string[];
  /**
   * [#28640 ②B, ruling 6566912252] The positions among {@link redactedKeys}
   * that are withheld AND NOT CARRIED FORWARD — the same dotted spelling,
   * sorted, each one also in `redactedKeys`. A save of the served form drops
   * the stored value at each of them instead of re-grafting it: the class is
   * for a position nothing reads and no door accepts any more, where keeping
   * the stored value only keeps cleartext at rest (a connector's undeclared
   * `auth` keys, refused at the save door since the instance-auth shapes went
   * strict).
   *
   * Optional, and absent means `[]`: every withheld position is carried
   * forward, which is what every redactor that does not set it — the
   * derivation, the `datasource` built-in, any registered one — has always
   * meant. A redactor sets it only when it names at least one position.
   */
  notCarriedForwardKeys?: string[];
}

/**
 * A per-type read-path redactor: takes a stored metadata item body, returns
 * the servable projection of it. MUST be pure (no mutation of the input, no
 * I/O) — it runs on every read exit, against the raw stored body.
 */
export type MetadataTypeRedactor = (item: Record<string, unknown>) => MetadataRedactionResult;

/**
 * The built-in `datasource` redactor, in two halves:
 *
 *  - the driver `config`, through the one credential-key definition in
 *    `data/datasource-credential-redaction.ts` (derived from each driver's
 *    `z.never()` contract + the pre-#8078 alias list + turso's retired
 *    `encryptionKey`, which a legacy stored row may still carry);
 *  - every OTHER position the datasource schema marks as a credential
 *    (`.meta({ credential: … })`, today `ssl.key`), through the same
 *    derivation the third resolution uses. The built-in wins the lookup, so
 *    without this half a marker on `DatasourceSchema` would never be read.
 *
 * Every other key of the item — `_diagnostics` included — is left
 * byte-for-byte, and an item with nothing to withhold is returned by
 * reference.
 */
function redactDatasourceItem(item: Record<string, unknown>): MetadataRedactionResult {
  let served = item;
  const redactedKeys: string[] = [];

  const config = item.config;
  if (config && typeof config === 'object' && !Array.isArray(config)) {
    const redacted = redactDatasourceConfig(item.driver, config as Record<string, unknown>);
    if (redacted.redactedKeys.length > 0) {
      served = { ...served, config: redacted.config };
      redactedKeys.push(...redacted.redactedKeys.map((key) => `config.${key}`));
    }
  }

  const marked = derivedCredentialRedactorFor(getMetadataTypeSchema('datasource'))?.(served);
  if (marked && marked.redactedKeys.length > 0) {
    served = marked.item;
    redactedKeys.push(...marked.redactedKeys);
  }

  if (redactedKeys.length === 0) return { item, redactedKeys: [] };
  return { item: served, redactedKeys: redactedKeys.sort() };
}

/**
 * Built-in mapping from metadata type identifier → its read-path redactor.
 * A type omitted here serves its stored body unredacted (most types hold no
 * secret). See the module note for why `datasource` is wired here rather than
 * registered from the opt-in admin plugin.
 *
 * `connector` is a built-in for the same reason: its rows reach the metadata
 * save door with or without any connector plugin mounted. Its credential
 * positions sit inside a union (`auth`) and a provider-owned record
 * (`providerConfig`), which the schema derivation does not reach, so the
 * redactor names them (`integration/connector-credential-redaction.ts`).
 *
 * `package` is a container of items, so its redactor asks each item's own
 * redactor through this same lookup (`package-manifest-redaction.ts`): what a
 * type withholds at its own door it withholds inside a package too, a redactor
 * a plugin registers included. It reads the collections `PLURAL_TO_SINGULAR`
 * names; a type collected under another key (`objectExtensions`,
 * `picklistExtensions`) has no redactor today and would need its row there.
 */
const BUILTIN_METADATA_TYPE_REDACTORS: Record<string, MetadataTypeRedactor> = {
  datasource: redactDatasourceItem,
  connector: redactConnectorItem,
  package: (item) => redactPackageItem(item, getMetadataTypeRedactor),
};

/** Runtime-extensible overlay populated via `registerMetadataTypeRedactor`. */
const EXTRA_METADATA_TYPE_REDACTORS = new Map<string, MetadataTypeRedactor>();

/**
 * Look up the read-path redactor for a metadata type.
 *
 * Returns the user-registered override if any, otherwise the built-in
 * redactor, otherwise the redactor DERIVED from the credential markers on the
 * type's registered schema (see the module note). Returns `undefined` for a
 * type with none of the three — which the consumer must treat as "serve
 * as-is", never as an error: absence of a redactor is a fact about the type,
 * not a failure.
 */
export function getMetadataTypeRedactor(type: string): MetadataTypeRedactor | undefined {
  // By OWN key: the table is an ordinary object, so a bare index answers an
  // inherited member for an off-vocabulary type (`constructor` -> the `Object`
  // function), which the caller would then run as the redactor.
  return EXTRA_METADATA_TYPE_REDACTORS.get(type)
    ?? (Object.prototype.hasOwnProperty.call(BUILTIN_METADATA_TYPE_REDACTORS, type)
      ? BUILTIN_METADATA_TYPE_REDACTORS[type]
      : undefined)
    ?? derivedCredentialRedactorFor(getMetadataTypeSchema(type));
}

/**
 * Register (or replace) the read-path redactor for a metadata type.
 *
 * A plugin whose metadata type stores secret material (an SSO seat storing
 * client secrets, a connector storing API keys) should call this from its
 * **`init(ctx)`** — the same site the sibling {@link
 * registerMetadataTypeSchema} documents — so every metadata read exit starts
 * withholding that material. Idempotent; a later registration for the same
 * type replaces the earlier one, built-ins included.
 *
 * ⚠️ Registering from an OPT-IN plugin protects only compositions that install
 * the plugin. If the type's rows can exist in `sys_metadata` without the
 * plugin (the #8300 datasource measurement), the redactor belongs in
 * `BUILTIN_METADATA_TYPE_REDACTORS` in this package instead — a redaction
 * that looks installed but isn't loaded is the worst available outcome,
 * because it reads as protected. When the credentials are declared fields of
 * the type's schema, mark them there (`.meta({ credential: … })`) and write
 * no redactor at all: the derivation covers every composition.
 */
export function registerMetadataTypeRedactor(type: string, redactor: MetadataTypeRedactor): void {
  EXTRA_METADATA_TYPE_REDACTORS.set(type, redactor);
}

/**
 * [ruling record 7416154891, F1 A] A per-type rule naming withheld positions
 * that a save does NOT carry forward because of what the INCOMING body
 * declares, as {@link MetadataRedactionResult.notCarriedForwardKeys} names
 * them from the stored body alone. The positions use the redactor's dotted
 * spelling; a save of the served form drops the stored value at each one,
 * and names the drop on its answer wherever the incoming body leaves the
 * position empty or sends back exactly what the read served there (a URL the
 * read rewrote in place, #39737). Either way the row keeps what the body held
 * there: no key, or the served value (the URL without its password). A value
 * the author changed there is their word: it is stored as sent and named as
 * no drop.
 *
 * [#39737] `stored` is the body at rest the save replaces, handed over when
 * the save has one, so a rule can name what the incoming body CHANGES against
 * it (a datasource's driver). A rule must answer for a call without it as for
 * a first save: nothing to compare against.
 *
 * MUST be pure: no mutation of either input, no I/O.
 */
export type MetadataCarryForwardRetirement = (
  incoming: Record<string, unknown>,
  stored?: Record<string, unknown>,
) => string[];

/**
 * `datasource`: a body that binds `external.credentialsRef` retires the
 * driver's inline credential slot (`refusedCredentialKeys` of the body's
 * driver: `config.password`, turso's `config.authToken`). With a reference
 * bound, the connect path resolves it fail-closed (ADR-0062 D3) and every
 * driver arm prefers the injected secret over that slot ("The resolved secret
 * is injected at connect time and always wins over anything embedded in
 * `config`"), so nothing reads the stored copy, and no door accepts it. The
 * former alias spellings and a URL-embedded password are not that slot: they
 * stay carried forward.
 *
 * One stored address goes with the slot: the one no client can read because its
 * login holds a reserved character as it is (`unreadableLoginSpan`). The refusal
 * of such an address asks for exactly this edit, the address without its login
 * and the secret bound, and the read serves the address in that form already.
 * Put back, it would keep the datasource unreachable beside a working secret.
 * Only on the save that binds the secret, so no other edit moves the address;
 * and only where the served form is certain to name the author's host
 * (`hostIsCertain`): elsewhere the stored address stays until the author writes
 * another.
 */
function datasourceInlineCredentialsRetiredByBinding(
  incoming: Record<string, unknown>,
  stored: Record<string, unknown> | undefined,
): string[] {
  const external = incoming.external;
  if (!external || typeof external !== 'object' || Array.isArray(external)) return [];
  const ref = (external as { credentialsRef?: unknown }).credentialsRef;
  if (typeof ref !== 'string' || ref === '') return [];
  const storedRef = (stored?.external as { credentialsRef?: unknown } | null | undefined)?.credentialsRef;
  const config = ref !== storedRef ? stored?.config : undefined;
  const unreadable = config && typeof config === 'object' && !Array.isArray(config)
    ? Object.entries(config).filter(([, value]) => typeof value === 'string' && unreadableLoginSpan(value)?.hostIsCertain === true)
    : [];
  return [...refusedCredentialKeys(incoming.driver), ...unreadable.map(([key]) => key)].map((key) => `config.${key}`).sort();
}

/**
 * Whether `incoming` names another driver than `stored`: each spelling read
 * through {@link resolveDriverId}, so a legacy alias of the same driver
 * (`postgresql` for `postgres`) is no change, and compared as written when
 * the platform ships no contract for it (a plugin-contributed driver).
 */
function datasourceDriverChanged(incoming: unknown, stored: unknown): boolean {
  return (resolveDriverId(incoming) ?? incoming) !== (resolveDriverId(stored) ?? stored);
}

/**
 * [#39737] `datasource`: a body that names another driver than the stored
 * one retires every withheld position of the stored `config` (the stored
 * driver's credential slots, a password inside a URL). The read withheld them
 * because of the STORED driver, and one driver's credential is not evidence
 * about another's: the Setup door already builds the new driver's pool
 * without them, so re-grafting them would store, for the next restart, a
 * credential the live pool never used. A save of the served form drops each
 * one and names it, a URL sent back as served included; an unchanged driver
 * keeps them all.
 */
function datasourceConfigCredentialsRetiredByDriverChange(
  incoming: Record<string, unknown>,
  stored: Record<string, unknown> | undefined,
): string[] {
  if (!stored || !datasourceDriverChanged(incoming.driver, stored.driver)) return [];
  const config = stored.config;
  if (!config || typeof config !== 'object' || Array.isArray(config)) return [];
  return redactDatasourceConfig(stored.driver, config as Record<string, unknown>).redactedKeys.map((key) => `config.${key}`);
}

/**
 * `datasource`, driver mongodb: a body that writes an option of `config.options`
 * in another letter case than the stored one, and no longer in the stored one,
 * retires the withheld positions of the stored spelling. The client reads both
 * spellings as ONE option (`data/driver/mongo-option-name.ts`), so what the
 * author wrote is that option: the stored value put back beside it would stand
 * twice, and the client would take whichever comes last. A body that keeps the
 * stored spelling, or names the option in none, retires nothing.
 */
function datasourceOptionsRetiredByRespelling(
  incoming: Record<string, unknown>,
  stored: Record<string, unknown> | undefined,
): string[] {
  if (resolveDriverId(incoming.driver) !== 'mongodb' || resolveDriverId(stored?.driver) !== 'mongodb') return [];
  const optionsOf = (item: Record<string, unknown> | undefined): Record<string, unknown> | undefined => {
    const config = item?.config as { options?: unknown } | null | undefined;
    const options = config && typeof config === 'object' ? config.options : undefined;
    return options && typeof options === 'object' && !Array.isArray(options)
      ? (options as Record<string, unknown>)
      : undefined;
  };
  const sent = optionsOf(incoming);
  if (!sent || !optionsOf(stored)) return [];
  return redactDatasourceConfig(stored!.driver, stored!.config as Record<string, unknown>).redactedPaths
    .filter(([slot, option]) => slot === 'options' && option !== undefined && sent[option] === undefined
      && mongoOptionSpellings(sent, option).some((spelling) => sent[spelling] != null))
    .map((path) => `config.${path.join('.')}`);
}

/** `datasource`: the union of the three rules above, sorted, each position once. */
function datasourceCarryForwardRetirement(incoming: Record<string, unknown>, stored?: Record<string, unknown>): string[] {
  return Array.from(new Set([
    ...datasourceInlineCredentialsRetiredByBinding(incoming, stored),
    ...datasourceConfigCredentialsRetiredByDriverChange(incoming, stored),
    ...datasourceOptionsRetiredByRespelling(incoming, stored),
  ])).sort();
}

const BUILTIN_CARRY_FORWARD_RETIREMENTS: Record<string, MetadataCarryForwardRetirement> = {
  datasource: datasourceCarryForwardRetirement,
};

/**
 * The type's {@link MetadataCarryForwardRetirement}, or `undefined` for a type
 * whose withheld positions the incoming body never retires (every type but
 * `datasource` today).
 */
export function getMetadataTypeCarryForwardRetirement(type: string): MetadataCarryForwardRetirement | undefined {
  // By own key, for the reason `getMetadataTypeRedactor` gives.
  return Object.prototype.hasOwnProperty.call(BUILTIN_CARRY_FORWARD_RETIREMENTS, type)
    ? BUILTIN_CARRY_FORWARD_RETIREMENTS[type]
    : undefined;
}

/**
 * What to store when a served package manifest comes back over the same
 * version: `incoming`, with the stored value at every place the read withheld
 * it and the author left as served. `served` is what the read gives this
 * caller for `stored`. The rule, item by item, is `restorePackageValues`'
 * (`package-manifest-redaction.ts`).
 */
export function restoreWithheldPackageValues(
  incoming: Record<string, unknown>,
  stored: Record<string, unknown>,
  served: Record<string, unknown>,
): Record<string, unknown> {
  return restorePackageValues(incoming, stored, served, getMetadataTypeRedactor, getMetadataTypeCarryForwardRetirement);
}

/**
 * Snapshot of every type that currently has a redactor (built-in, extras, and
 * the types whose schema derives one), sorted.
 */
export function listMetadataTypeRedactorTypes(): string[] {
  const types = new Set<string>(Object.keys(BUILTIN_METADATA_TYPE_REDACTORS));
  for (const t of EXTRA_METADATA_TYPE_REDACTORS.keys()) types.add(t);
  for (const t of [...listMetadataTypeSchemaTypes(), ...listUnregisteredKindSchemaTypes()]) {
    if (derivedCredentialRedactorFor(getMetadataTypeSchema(t))) types.add(t);
  }
  return Array.from(types).sort();
}

// ---------------------------------------------------------------------------
// Stored metadata ROWS — the family-wide definition of "this row holds a
// serialized metadata body", and the one redaction of that body (#21120)
// ---------------------------------------------------------------------------

/*
 * [#21120] The family set — `sys_metadata` / `sys_metadata_history`, the tables
 * whose `metadata` column stores one serialized metadata BODY — and its
 * membership predicate are declared in the leaf module
 * `./stored-metadata-body-objects` and re-exported here unchanged, so every
 * importer of this module and of `@objectstack/spec/kernel` receives the very
 * same objects. [#21565] They moved so that `data/hook.zod.ts` can judge a hook
 * target by the predicate without importing this module's closure; the leaf's
 * header says why. ⛔ Never restate the list here. [#21654] The prescription a
 * refusal of the family's reach ends on is re-exported beside them, for the
 * same reason: one sentence, imported wherever it is said.
 */
export { STORED_METADATA_BODY_OBJECTS, STORED_METADATA_BODY_PRESCRIPTION, isStoredMetadataBodyObject };

/** The column holding the serialized body, on every {@link STORED_METADATA_BODY_OBJECTS} member. */
export const STORED_METADATA_BODY_COLUMN = 'metadata';

/** The column naming the body's metadata type — what selects its redactor. */
export const STORED_METADATA_TYPE_COLUMN = 'type';

/**
 * Redact one stored metadata body VALUE (the `metadata` column), choosing the
 * redactor by `type` through {@link getMetadataTypeRedactor} — the single
 * credential definition every read exit shares.
 *
 * Returns the input BY REFERENCE when there is nothing to withhold: no
 * redactor for the type, a non-object body, or a redactor that found nothing.
 * Fails CLOSED on the two shapes it cannot judge, by returning `undefined`
 * (the caller withholds the body): a body whose type has a redactor but that
 * does not parse, and — because the column is serialized JSON (a `textarea`) —
 * a body that is a string naming a redacted type but will not parse. A body
 * whose type registers no redactor is served as stored, parseable or not,
 * because the absence of a redactor is a fact about the type.
 *
 * A string body is re-serialized only when a redaction actually happened, so a
 * clean row's stored bytes reach the caller unchanged.
 *
 * ⛔ A throwing redactor is NOT swallowed here: failing closed is the only
 * defensible answer for a security control, so a `catch` that served the
 * cleartext this function exists to withhold is deliberately absent.
 */
export function redactStoredMetadataBody(
  type: unknown,
  body: unknown,
): { ok: true; body: unknown } | { ok: false } {
  if (body === undefined || body === null) return { ok: true, body };
  if (typeof type !== 'string' || type === '') return { ok: false };
  const redactor = getMetadataTypeRedactor(pluralToSingular(type));
  if (!redactor) return { ok: true, body };

  let parsed: unknown = body;
  if (typeof body === 'string') {
    try {
      parsed = JSON.parse(body);
    } catch {
      return { ok: false };
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ok: true, body };
  const result = redactor(parsed as Record<string, unknown>);
  if (!result || result.redactedKeys.length === 0) return { ok: true, body };
  const served = result.item;
  return { ok: true, body: typeof body === 'string' ? JSON.stringify(served) : served };
}

/**
 * Redact the stored metadata body column of one row of a
 * {@link STORED_METADATA_BODY_OBJECTS} table, in place of serving it raw. Every
 * other column is left as the engine returned it.
 *
 * A row the redactor cannot judge ({@link redactStoredMetadataBody} answering
 * `{ ok: false }`) has its body column OMITTED rather than served. Rows of any
 * object outside the set, and non-object rows, pass through unchanged — so this
 * is safe to call at a generic read exit without first checking the object.
 */
export function redactStoredMetadataRow<T>(object: string, row: T): T {
  if (!isStoredMetadataBodyObject(object) || !row || typeof row !== 'object' || Array.isArray(row)) {
    return row;
  }
  const record = row as Record<string, unknown>;
  if (!(STORED_METADATA_BODY_COLUMN in record)) return row;
  const outcome = redactStoredMetadataBody(record[STORED_METADATA_TYPE_COLUMN], record[STORED_METADATA_BODY_COLUMN]);
  if (outcome.ok) {
    if (outcome.body === record[STORED_METADATA_BODY_COLUMN]) return row;
    return { ...record, [STORED_METADATA_BODY_COLUMN]: outcome.body } as T;
  }
  const { [STORED_METADATA_BODY_COLUMN]: _withheld, ...rest } = record;
  return rest as T;
}

/** {@link redactStoredMetadataRow} over a list. Non-array input passes through. */
export function redactStoredMetadataRows<T>(object: string, rows: T[]): T[] {
  if (!Array.isArray(rows) || !isStoredMetadataBodyObject(object)) return rows;
  return rows.map((row) => redactStoredMetadataRow(object, row));
}
