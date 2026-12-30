// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Read-path credential redaction for a datasource's driver `config` — the ONE
 * definition of "what is a credential key" (#8300, moved here from
 * `@objectstack/service-datasource`'s `datasource-config-redaction.ts`, which
 * PR #8126 built for #8081, the services half of #7990).
 *
 * ## Why this lives in `@objectstack/spec/data`
 *
 * Two packages must agree on the credential-key set: `service-datasource`
 * (the datasource-admin read path, PR #8126) and the metadata read path
 * (#8154's per-type redaction hook, registered through
 * `kernel/metadata-type-redaction.ts`). They share **no** dependency except
 * `@objectstack/spec`, so spec is the only place one definition can live —
 * a second derived copy would duplicate a *security* list across two doors
 * that must agree (#8300 rejected that on measured drift grounds). The
 * derivation is contract-reading, not business logic: it reads the driver
 * schemas that already live beside it.
 *
 * ## What counts as a credential here
 *
 * Three sources, in descending order of authority:
 *
 *  1. **Derived from the driver's own contract** — a config key whose schema is
 *     `z.never()` IS the shape #8078 gave a refused inline credential
 *     (`refusedInlineCredentialKey`), so reading the schema is reading the
 *     refusal list rather than re-typing it. A driver that refuses a new
 *     credential key tomorrow is covered here the day it lands, which a
 *     hand-maintained list in a consumer package would not be.
 *
 *     ⚠️ **One exception, and it is declared on the schema:** a `retiredKey()`
 *     RETIREMENT TOMBSTONE is also a `z.never()`, and it is not a credential
 *     — it is a key that used to exist under another name. Until #15680 no
 *     driver contract carried one, so "never ⇒ credential" held by accident of
 *     population rather than by construction; the duration renames of #14478
 *     put the first one in (`TursoConfig.timeout` → `timeoutMs`) and the
 *     derivation answered that a millisecond budget was a secret. Tombstones
 *     are excluded by the `[REMOVED] ` prefix `retiredKey()` itself stamps on
 *     the description — the producer's own marker, the same one the reference
 *     pages and the authorable-surface ratchet already read.
 *
 *     The exclusion is deliberately NEGATIVE (skip declared tombstones) rather
 *     than POSITIVE (keep only keys marked `format: 'password'`), even though
 *     every credential slot in every builtin contract does carry that marker
 *     today. Under-redacting is the dangerous direction: a future credential
 *     key whose author forgets the marker must still be scrubbed, and only a
 *     key that has explicitly declared itself retired may drop out.
 *  2. **Former alias spellings** ({@link FORMER_CREDENTIAL_ALIASES}) — `passwd`
 *     / `pwd` / `token` / `jwt` / `auth_token` / `authtoken` used to be
 *     `aliases` that the parse RENAMED onto the canonical key; #8078 moved them
 *     to `guidance`, which refuses them. Neither spelling appears in the schema
 *     shape, and a stored row never went through the parse that would have
 *     renamed it — the wizard persists through `metadata.register`, whose
 *     validation is a structural name/label check. So the only place these can
 *     still be found is exactly the place this module reads: a stored row.
 *  3. **Retired credential-shaped keys** ({@link RETIRED_CREDENTIAL_KEYS}) —
 *     today just turso's `encryptionKey`. Source 1 cannot see it: it is a
 *     `retiredKey()` tombstone since #25050, and a tombstone is excluded there
 *     by design. But a stored row written before the retirement may still
 *     carry the value, and that value is still a secret the author typed, so
 *     it stops being served back in cleartext all the same, which is the one
 *     question this module answers.
 *
 * For a driver the platform ships no contract for, source 1 is empty — the
 * registry is saying "nothing to check against", not "nothing to protect". The
 * canonical spellings are therefore redacted by NAME for unknown drivers too,
 * and for a driver whose contract refuses only one of them (`authToken` stored
 * under postgres).
 * That asymmetry with the write gate (which deliberately lets an unknown
 * driver's config through untouched) is intentional: declining to REFUSE an
 * unrecognised key is a boundary choice about authoring, while serving a key
 * literally named `password` back in cleartext is a leak under any boundary.
 *
 * ## URL-embedded credentials
 *
 * A `postgresql://user:pass@host/db` in `config.url` carries the same secret as
 * `config.password`. The WRITE door refuses a URL userinfo password via the
 * shared value-level parse in `driver/common.zod.ts` (`urlUserinfoPassword`,
 * #8082 maintainer-ruled Option A 2026-08-12); this module is the READ half:
 * a scrub that dropped `config.password` and then served the identical
 * credential one key over would be a scrub in name only. So the read path
 * redacts the PASSWORD COMPONENT of a URL's userinfo and leaves everything
 * else, including the username, byte-for-byte — and the redacted shape it
 * serves (`user@host`) is exactly what the write door still accepts, which is
 * what keeps an untouched "Save" on a legacy row working.
 *
 * #8337 extends both doors one syntax further: a credential-bearing QUERY
 * PARAMETER (`libsql://x.turso.io?authToken=eyJ…`, `postgresql://h/db?
 * password=…`) is the third spelling of the same secret. The read half strips
 * the whole `key=value` pair ({@link redactUrlCredentials}) — dropped, not
 * masked, for the same reason the inline keys are dropped — and, like the
 * canonical key names, strips it for EVERY driver: the write door's refusal
 * list is measured per client (`CREDENTIAL_URL_QUERY_PARAMS`), but serving a
 * parameter literally named `password` back in cleartext is a leak under any
 * boundary. The read list is the wider one (`HIDDEN_URL_QUERY_PARAM_NAMES`): it
 * adds the secrets a client reads from the query that have no binder slot, the
 * URL twins of {@link PASSTHROUGH_SECRET_PATHS}. The redacted shape (parameter absent) is again exactly what the
 * write door accepts.
 *
 * ## What stays in `service-datasource`
 *
 * `restoreRedactedConfig` — the write-path inverse that stops a redacted
 * round-trip deleting the stored credential — stays with the admin service
 * whose edit form needs it, importing the key set from here. Redaction is a
 * spec-derived fact; restoration is a service-side write policy.
 */

import {
  CANONICAL_CREDENTIAL_KEYS,
  credentialQueryParamOf,
  FORMER_CREDENTIAL_ALIASES,
  HIDDEN_URL_QUERY_PARAM_NAMES,
  MONGO_OPTIONS_CREDENTIAL_PATHS,
} from './driver/common.zod';
import { getDriverConfigSchema, resolveDriverId } from './driver/config-registry.zod';
import { mongoOptionSpellings } from './driver/mongo-option-name';
import { SSL_SECRET_MEMBERS, sslPairWithoutSecrets, unreadableLoginSpan, urlUserinfoSpan } from './driver/url-boundary';

// The canonical spellings and former aliases MOVED to `driver/common.zod.ts`
// with the nested-position fix: the write door's passthrough walk
// (`credentialFreeMongoOptions`) must judge the same names this read path
// judges, and this module sits above `driver/` in the import graph — a second
// copy down there would be exactly the duplicated security list #8300 rejects.
// The sync pin (every builtin `z.never()` key appears in the canonical list)
// lives unchanged in `datasource-credential-redaction.test.ts`.

/**
 * RETIRED config keys whose stored values are still credential material, so
 * the derivation's tombstone exclusion (source 1) must not let them through.
 *
 * `encryptionKey` (turso) was declared an AES-256 key for the local database
 * file and was honoured in no mode; #25050 retired it (`retiredKey()` on the
 * spec contract), so no door accepts it any more. A row stored before that
 * may still hold the value the author typed as a key, and serving it back in
 * cleartext would be a leak under any boundary, so it stays hidden on read.
 * The D2 conversion `turso-config-encryption-key-removed` strips it from a
 * converted row where it changed nothing; this list is what covers a row read
 * raw, and a local-url row the conversion leaves for the author.
 *
 * It was `STILL_WRITABLE_CREDENTIAL_KEYS` until #25050, when its one member
 * stopped being writable. A credential-shaped key that IS still writable
 * belongs in neither this list nor the derivation; it needs its own decision.
 *
 * Keyed by CANONICAL driver id and looked up through {@link resolveDriverId},
 * exactly like {@link PASSTHROUGH_SECRET_PATHS} below: every spelling the
 * write door judges against a driver's contract is redacted as that driver,
 * and an id that resolves to no builtin indexes nothing (#21955).
 */
const RETIRED_CREDENTIAL_KEYS: Record<string, readonly string[]> = {
  turso: ['encryptionKey'],
};

/** A provider name the client accepts; measured, see {@link PASSTHROUGH_SECRET_PATHS}. */
const KMS_PROVIDER_NAME_RE = /^(?:aws|azure|gcp|kmip|local)(?::[A-Za-z0-9_]+)?$/;

/** The secret leaves of a CSFLE KMS provider, by family; measured, see {@link PASSTHROUGH_SECRET_PATHS}. */
const KMS_PROVIDER_SECRETS: Readonly<Record<string, readonly string[]>> = {
  aws: ['secretAccessKey', 'sessionToken'],
  azure: ['clientSecret', 'accessToken'],
  gcp: ['privateKey', 'accessToken'],
  local: ['key'],
};

/**
 * Secret-bearing paths inside a driver's passthrough `config` slot — the
 * FOURTH spelling of the stored credential (commit 24206416a).
 *
 * Since the nested-position finding this table is a RESIDUE, not the nested
 * judgment: the credential-name scrub runs at every object depth (see
 * {@link redactDatasourceConfig}), so what belongs here is only the
 * CLIENT-MEASURED secret spellings that mirror no top-level key
 * (`proxyPassword`, `key`, `passphrase`, …) — names no schema ships and no
 * shared spelling list can derive, established by measuring the client the
 * driver spreads the slot into, never inferred from documentation. A nested
 * position missing from this table is no longer served cleartext by default;
 * it is cleartext only if it ALSO mirrors no credential spelling, which is
 * exactly the class a measurement must decide.
 *
 * Only mongo declares a passthrough today (`options`, spread verbatim into
 * `MongoClientOptions`); postgres/mysql/turso/sqlite/memory have closed
 * strict-object contracts with no client-bound record slot (measured for
 * commit 24206416a — memory's `initialData` is seed DATA, deliberately not judged here:
 * redacting a seeded row's own `password` FIELD would corrupt data the driver
 * serves, which is not this module's question). Every path is measured against
 * `mongodb@7.5.0`, the client the driver spreads `options` into:
 *
 *  - `options.auth.password` — resolved into `MongoCredentials`; the login
 *    secret itself, and the one path the WRITE door also refuses
 *    (`MONGO_OPTIONS_CREDENTIAL_PATHS` in `driver/common.zod.ts`; commit 90a12fb18
 *    measured a bound secret outranking it at connect). `auth.username` is
 *    deliberately not here — a username is not credential material (commit d634e665b).
 *  - `options.proxyPassword` — SOCKS5 proxy password, honoured
 *    (`c.options.proxyPassword`, measured).
 *  - `options.tlsCertificateKeyFilePassword`, `options.key`,
 *    `options.passphrase`, `options.pfx` — TLS key material and passphrases,
 *    declared in the client's own OPTIONS table (`pfx` measured on
 *    `mongodb@7.10.0`: `new MongoClient(url, { pfx }).options.pfx`, and the
 *    same from a `?pfx=` parameter). Still WRITABLE (the binder has exactly one
 *    secret slot — the login password — so there is no working refusal remedy;
 *    #8081 item 4), but never SERVED back:
 *    redacting on read neither grants nor removes the write capability.
 *  - `options.authMechanismProperties.AWS_SESSION_TOKEN` — under MONGODB-AWS
 *    the v7 client throws on it; under any other mechanism nothing reads it.
 *    Either way a stored copy is a secret served in cleartext, and serving it
 *    back is a leak under any boundary (the same asymmetry with the write
 *    door this module already documents for the inline keys).
 *  - `options.autoEncryption.kmsProviders.{aws.secretAccessKey,
 *    aws.sessionToken, azure.clientSecret, gcp.privateKey, local.key}` —
 *    CSFLE KMS key material, measured both ways the client's OPTIONAL
 *    `mongodb-client-encryption` dependency can go (the answer differs, so
 *    both were run). With it installed (7.2.1, inside the pin's `^7.2.0`
 *    optional-peer range): an instrumented `new MongoClient(url,
 *    { …, ...options })` READS every one of these leaves at construction —
 *    the kmsProviders record is BSON-serialized into the native MongoCrypt —
 *    and `connect()` proceeds into live CSFLE machinery. Without it: the same
 *    construction throws `MongoMissingDependencyError` before reading any of
 *    them. Either way a stored copy is decryption-capable material served in
 *    cleartext (the AWS_SESSION_TOKEN posture: a loud client failure does not
 *    make serving the secret back acceptable). Still WRITABLE — the binder's
 *    one slot is the login password, the proxyPassword posture — but never
 *    SERVED. The same families' identity halves (`aws.accessKeyId`,
 *    `azure.tenantId` / `clientId`, `gcp.email`) are read by the client too
 *    but are not credential material (commit d634e665b's asymmetry), and the unmeasured
 *    neighbours (`kmip.endpoint`, `keyVaultNamespace`, `schemaMap`) mirror no
 *    credential spelling — deliberately not here: entries land on this table
 *    with a measurement quoted, never by name-shape.
 *  - The rest of `autoEncryption`, measured against `mongodb@7.10.0` with
 *    `mongodb-client-encryption@7.2.2`:
 *    - a provider can carry a name, `FAMILY:NAME` (`aws:one`), and is read by
 *      the same leaves as the plain family: the instrumented constructor reads
 *      them for `aws:`, `azure:`, `gcp:` and `local:`. The native parser
 *      (libmongocrypt 1.20.5) takes a non-empty name of letters, digits and `_`
 *      and the family in lower case, and refuses the client for any other:
 *      "Must be of the form `<provider type>:<name>` where `<name>` only contain
 *      characters [a-zA-Z0-9_]". Run for every character up to U+024F
 *      ({@link KMS_PROVIDER_NAME_RE});
 *    - `azure` and `gcp` take an `accessToken` in place of the client secret
 *      and the private key; the same constructor reads it;
 *    - `proxyOptions.proxyPassword`: a key request sends it to the SOCKS5
 *      proxy;
 *    - `tlsOptions.PROVIDER.tlsCertificateKeyFilePassword`: a key request to
 *      that provider reads it as the key's passphrase.
 *    `kmip`, the remaining family, has no secret leaf of its own.
 *
 * A step that ends in `*` stands for the provider names that start with what
 * precedes it ({@link concretePaths}): `aws:*` is every named `aws` provider,
 * `*` every provider. A key the client takes for no provider name is served as
 * stored: nothing reads it, and the client refuses to start on it.
 * The step after `options` is an option name of the client and matches in any
 * letter case, every step below it as written, which is how the client reads
 * them (measured, `driver/mongo-option-name.ts`). An option written twice in two
 * letter cases is hidden under both.
 *
 * Keyed by CANONICAL driver id and looked up through {@link resolveDriverId},
 * so a stored legacy `driver: 'mongo'` row is scrubbed identically to
 * `'mongodb'`.
 */
const PASSTHROUGH_SECRET_PATHS: Readonly<Record<string, readonly (readonly string[])[]>> = {
  mongodb: [
    ['options', 'auth', 'password'],
    ['options', 'proxyPassword'],
    ['options', 'tlsCertificateKeyFilePassword'],
    ['options', 'key'],
    ['options', 'passphrase'],
    ['options', 'pfx'],
    ['options', 'authMechanismProperties', 'AWS_SESSION_TOKEN'],
    ...Object.entries(KMS_PROVIDER_SECRETS).flatMap(([family, leaves]) =>
      [family, `${family}:*`].flatMap((provider) =>
        leaves.map((leaf) => ['options', 'autoEncryption', 'kmsProviders', provider, leaf]))),
    ['options', 'autoEncryption', 'proxyOptions', 'proxyPassword'],
    ['options', 'autoEncryption', 'tlsOptions', '*', 'tlsCertificateKeyFilePassword'],
  ],
};

/**
 * The secret members of an OBJECT in the config-level `ssl` key, for the drivers
 * whose client takes its TLS options there. The key is declared a boolean, so
 * only a row stored before that can hold one, and the driver factory hands it to
 * the client as it stands (`resolveSslOption` in `service-datasource`). The rest
 * of the object (`ca`, `cert`, `rejectUnauthorized`) is public and is served.
 */
const SSL_OBJECT_SECRET_PATHS: readonly (readonly string[])[] = SSL_SECRET_MEMBERS.map((member) => ['ssl', member]);
const SSL_OBJECT_DRIVERS: readonly string[] = ['postgres', 'mysql', 'mssql'];

/**
 * The nested config paths this module hides for `driver` — the passthrough
 * sibling of {@link redactableConfigKeys}. A step that ends in `*` stands for the
 * provider names that start with what precedes it; the paths a given config actually had
 * hidden, each step a real key, are `redactedPaths` of
 * {@link redactDatasourceConfig}, and the write-path inverse
 * (`service-datasource`'s `restoreRedactedConfig`) walks those.
 */
export function passthroughSecretPaths(driver: unknown): readonly (readonly string[])[] {
  const id = resolveDriverId(driver);
  return id ? (PASSTHROUGH_SECRET_PATHS[id] ?? []) : [];
}

/**
 * The config-relative subset of {@link passthroughSecretPaths} the WRITE door
 * also refuses (commit 24206416a) — today `options.auth.password` on mongo, projected
 * from the write door's own closed list (`MONGO_OPTIONS_CREDENTIAL_PATHS`) so
 * the two doors cannot drift. What the credential-migration planner consults:
 * a stored row carrying one of these holds a LIVE login credential the binder
 * substitutes but cannot mechanically extract (dropping the nested leaf would
 * leave an `auth` block the client throws on).
 *
 * With `config`, the same positions as that config spells them: the client reads
 * the option name in any letter case, so `Auth.password` is one of them.
 */
export function refusedPassthroughSecretPaths(
  driver: unknown,
  config?: Record<string, unknown>,
): readonly (readonly string[])[] {
  if (resolveDriverId(driver) !== 'mongodb') return [];
  const paths = MONGO_OPTIONS_CREDENTIAL_PATHS.map((path) => ['options', ...path]);
  return config === undefined ? paths : paths.flatMap((path) => passthroughPathsIn(config, path));
}

/** Unwrap `.optional()` / `.default()` / `.nullable()` down to the base node. */
function baseNodeOf(schema: unknown): any {
  let node: any = schema;
  for (let depth = 0; node && depth < 10; depth += 1) {
    const def = node.def ?? node._def;
    const type: string | undefined = def?.type;
    if (!type) return undefined;
    if (type === 'optional' || type === 'default' || type === 'nullable' || type === 'readonly') {
      node = def.innerType;
      continue;
    }
    return node;
  }
  return undefined;
}

/** Unwrap `.optional()` / `.default()` / `.nullable()` down to the base type. */
function baseTypeOf(schema: unknown): string | undefined {
  const node = baseNodeOf(schema);
  const def = node?.def ?? node?._def;
  return def?.type;
}

/**
 * Is this shape member a `retiredKey()` tombstone rather than a refused
 * credential slot? Both are `z.never()`; only the tombstone carries the
 * `[REMOVED] ` prescription prefix `retiredKey()` stamps on the description.
 *
 * Read from the member AND from its unwrapped base node: `retiredKey()` calls
 * `.describe()` last, so the prefix sits on the outer `.optional()` clone,
 * while a caller that re-wraps a tombstone could leave it further in.
 */
function isRetirementTombstone(member: unknown, node: unknown): boolean {
  const described = (m: unknown): string | undefined => {
    const d = (m as any)?.description;
    if (typeof d === 'string') return d;
    const meta = (m as any)?.meta?.();
    return typeof meta?.description === 'string' ? meta.description : undefined;
  };
  return (described(member) ?? described(node) ?? '').startsWith('[REMOVED] ');
}

/** The `shape` record of an object-typed schema node, or `undefined`. */
function shapeOf(schema: unknown): Record<string, unknown> | undefined {
  const raw = (schema as any)?.shape;
  const shape = typeof raw === 'function' ? raw() : raw;
  return shape && typeof shape === 'object' ? (shape as Record<string, unknown>) : undefined;
}

/**
 * Every path (any depth) in `schema`'s object shape whose leaf is `z.never()`
 * — the nested extension of the {@link refusedCredentialKeys} derivation, so a
 * driver contract that refuses a credential key inside a nested object shape
 * is covered by the read scrub the day it lands, exactly like a top-level one.
 *
 * The walk descends OBJECT members only: a record slot
 * (`z.record(z.string(), z.unknown())`) is the schema saying "untyped from
 * here down", and the untyped region is judged by NAME instead (see the
 * recursion in {@link redactDatasourceConfig}). Depth-capped defensively —
 * driver config shapes are shallow and non-recursive.
 *
 * Exported for the derivation pin: no builtin driver declares a nested
 * `z.never()` today, so the nested branch is provable only against a
 * constructed schema.
 */
export function refusedCredentialPathsOfSchema(schema: unknown): (readonly string[])[] {
  const out: string[][] = [];
  const walk = (shape: Record<string, unknown>, prefix: readonly string[], depth: number): void => {
    if (depth > 8) return;
    for (const [key, member] of Object.entries(shape)) {
      const node = baseNodeOf(member);
      const def = node?.def ?? node?._def;
      const type: string | undefined = def?.type;
      if (type === 'never') {
        // A retirement tombstone is a `z.never()` that is not a credential.
        if (!isRetirementTombstone(member, node)) out.push([...prefix, key]);
        continue;
      }
      if (type === 'object') {
        const inner = shapeOf(node) ?? shapeOf(def);
        if (inner) walk(inner, [...prefix, key], depth + 1);
      }
    }
  };
  const shape = shapeOf(schema);
  if (shape) walk(shape, [], 0);
  return out;
}

/**
 * The refused credential POSITIONS a driver's own contract declares, at any
 * depth — {@link refusedCredentialKeys} is the depth-1 projection of this.
 * Empty for a driver with no shipped contract, like the key derivation.
 */
export function refusedCredentialPaths(driver: unknown): (readonly string[])[] {
  try {
    return refusedCredentialPathsOfSchema(getDriverConfigSchema(driver));
  } catch {
    return [];
  }
}

/**
 * The inline-credential keys a driver's own contract declares unwritable.
 *
 * Empty for a driver with no shipped contract — see the module note on why the
 * canonical spellings are still redacted in that case.
 */
export function refusedCredentialKeys(driver: unknown): string[] {
  let shape: Record<string, unknown> | undefined;
  try {
    const schema: any = getDriverConfigSchema(driver);
    const raw = schema?.shape;
    shape = typeof raw === 'function' ? raw() : raw;
  } catch {
    return [];
  }
  if (!shape) return [];
  return Object.entries(shape)
    .filter(([, member]) => baseTypeOf(member) === 'never'
      && !isRetirementTombstone(member, baseNodeOf(member)))
    .map(([key]) => key);
}

/**
 * Every config key this module hides for `driver`: every canonical credential
 * spelling, what its own contract refuses, every former alias, and the
 * retired-but-secret keys. The canonical spellings are hidden whether or not the
 * driver's contract names them: a row stored before the contracts were closed
 * can hold `authToken` under postgres or `password` under turso.
 */
export function redactableConfigKeys(driver: unknown): string[] {
  const derived = refusedCredentialKeys(driver);
  const id = resolveDriverId(driver);
  const retired = id ? (RETIRED_CREDENTIAL_KEYS[id] ?? []) : [];
  return [...new Set([...CANONICAL_CREDENTIAL_KEYS, ...derived, ...FORMER_CREDENTIAL_ALIASES, ...retired])];
}

/**
 * Strip the password component from a URL's userinfo, preserving the scheme,
 * the username, and everything from the host onward — every other character
 * of the string, the surrounding ones included, byte for byte.
 *
 * The userinfo is located by the write door's own boundary parse
 * (`urlUserinfoSpan` in `driver/url-boundary.ts`, which `urlUserinfoPassword`
 * in `driver/common.zod.ts` reads too), so the read rewrites exactly what the
 * write refuses: the string is judged as a URL parser reads it — trimmed of
 * its leading and trailing C0 control characters and spaces, with every ASCII
 * tab, LF and CR deleted — and rewritten at the matching offsets of the
 * authored string; a scheme-relative `//` authority counts, and a special
 * scheme's (`http`, `https`, `ws`, `wss`, `ftp`) authority starts after
 * however many `/` or `\` follow it, none included; the userinfo ends
 * at the LAST `@` in the authority —
 * a lazier boundary stopping at the first `@` would split
 * `postgres://u:p@ss@host/db` after `p`, leave `ss@host` in place, and publish
 * a fragment of the password while looking redacted (such a URL is malformed —
 * a literal `@` in userinfo must be `%40` — which is precisely why it must not
 * be the case that decides how much leaks); and the password starts after the
 * FIRST `:` in the userinfo. A `:` or `@` in a path or query is never userinfo
 * — `https://host/a:b@c` comes back untouched. The pin keeping the two halves
 * aligned is `datasource-credential-redaction.test.ts`.
 *
 * An address no client can read because its login holds a reserved character as
 * it is (`unreadableLoginSpan`, the same parse the write door refuses it by) has
 * no such boundary. Everything from the first `:` of its user part to the last
 * `@` of the address is left out: `mysql://user:pa/ss@host/db` comes back as
 * `mysql://user@host/db`.
 *
 * Returns the input unchanged when there is nothing to strip, which is what
 * makes "did this value change?" a usable test for whether a credential was
 * present.
 */
export function redactUrlPassword(value: string): string {
  const span = urlUserinfoSpan(value) ?? unreadableLoginSpan(value);
  if (span === undefined || span.colon === -1) return value;
  return `${value.slice(0, span.colon)}${value.slice(span.end)}`;
}

/**
 * Strip every credential-bearing query parameter (#8337) from a URL-ish
 * string, preserving everything else — other parameters, their order, the
 * fragment — byte-for-byte.
 *
 * Pair judgement is delegated to the write door's own
 * `credentialQueryParamOf` (`driver/common.zod.ts`), so the two doors share
 * ONE boundary definition instead of the comment-level alignment the userinfo
 * pair needed while they lived in different packages. Consequences it
 * inherits: every ASCII tab, LF and CR is deleted from a pair before it is
 * read, as a URL parser deletes them; names match case-insensitively on the
 * percent-decoded key; and an EMPTY value carries no secret and is left in
 * place (the query twin of `user:@host`, which `redactUrlPassword` also
 * leaves).
 *
 * The whole pair is removed rather than masked: a masked token would
 * round-trip through the wizard as a literal new credential and then be
 * REFUSED at the write door — the same reasoning as the dropped inline keys.
 * A query left empty takes its `?` with it, so the served shape is exactly
 * what the write door accepts. The one pair that is not removed whole is `ssl`
 * with a JSON object of TLS options: only its secret members go
 * (`sslPairWithoutSecrets`), as from an object in the config-level `ssl` key.
 *
 * `params` defaults to the datasource set; the connector read redactor
 * (`integration/connector-credential-redaction.ts`) passes its own name list
 * through this same function, so the two read paths keep ONE definition of
 * where a query runs and what a pair is.
 */
export function redactUrlCredentialQueryParams(
  value: string,
  params: readonly string[] = HIDDEN_URL_QUERY_PARAM_NAMES,
): string {
  const hashIdx = value.indexOf('#');
  const head = hashIdx === -1 ? value : value.slice(0, hashIdx);
  const fragment = hashIdx === -1 ? '' : value.slice(hashIdx);
  const queryIdx = head.indexOf('?');
  if (queryIdx === -1) return value;
  const kept = head
    .slice(queryIdx + 1)
    .split('&')
    .flatMap((pair) => {
      const name = credentialQueryParamOf(pair, params);
      if (name === undefined) return [pair];
      return (name === 'ssl' ? sslPairWithoutSecrets(pair) : undefined) ?? [];
    });
  const base = head.slice(0, queryIdx);
  return `${kept.length > 0 ? `${base}?${kept.join('&')}` : base}${fragment}`;
}

/**
 * Both URL redactions (#8126 userinfo + #8337 query parameters) in one pass —
 * what the read path ({@link redactDatasourceConfig}) and the write-path
 * inverse (`service-datasource`'s `restoreRedactedConfig`) apply to every
 * string config value. The two must use the SAME composite: the restore
 * compares a patched value against `redact(stored)`, so a redaction the
 * restore side does not mirror would turn every untouched "Save" on an
 * affected legacy row into silent credential deletion.
 *
 * `params` defaults to every hidden name. A caller that asks "does this url
 * bring its own LOGIN?" passes `CREDENTIAL_URL_QUERY_PARAM_NAMES` instead and
 * compares: a proxy password or a key passphrase is hidden, but it is not what
 * a bound secret replaces.
 */
export function redactUrlCredentials(
  value: string,
  params: readonly string[] = HIDDEN_URL_QUERY_PARAM_NAMES,
): string {
  return redactUrlCredentialQueryParams(redactUrlPassword(value), params);
}

/** A driver `config` with its credential material removed, and what was removed. */
export interface RedactedDatasourceConfig {
  config: Record<string, unknown>;
  /**
   * Config keys whose value was removed or rewritten, as dotted paths
   * (`password`, `options.auth.password`), sorted. Serving this alongside the
   * redacted config is the difference between a caller that knows a credential
   * is being withheld and one that infers it from an absence.
   */
  redactedKeys: string[];
  /**
   * The same removals as exact SEGMENT arrays, index-aligned with
   * {@link redactedKeys}. The dotted spelling is ambiguous the moment a stored
   * key carries a literal dot; the write-path inverses restore by walking
   * containers, so they consume this form and cannot mis-split.
   */
  redactedPaths: (readonly string[])[];
}

/**
 * Remove every stored credential from a driver `config` for serving on a read
 * path — at EVERY object depth, not only the top level.
 *
 * Five removal sources, applied in order:
 *
 *  1. The credential-name judgment ({@link redactableConfigKeys}) at every
 *     object depth. It was top-level-only until the nested-position finding:
 *     a credential under the very spelling the top level hides — one object
 *     level down (`options.auth.token`, `tunnel.password`) — was served back
 *     cleartext with `redactedKeys: []`, because the nested side was only the
 *     hand-enumerated path table of source 4. The name set is ONE list for
 *     every depth, and the same list the write door's passthrough walk
 *     refuses, so a nested position is treated identically to the top-level
 *     key it mirrors.
 *  2. The URL composite ({@link redactUrlCredentials}) on every STRING value,
 *     again at every depth — a `postgresql://u:pass@host/db` nested inside a
 *     record slot carries the same secret it carries at the top level.
 *  3. The DERIVED nested refusals ({@link refusedCredentialPaths}) — object
 *     shapes inside a driver contract whose leaf is `z.never()`. None exist
 *     today; the walk is what keeps "reading the schema is reading the
 *     refusal list" true at depth the day one lands.
 *  4. The passthrough spellings (commit 24206416a, {@link passthroughSecretPaths}): the
 *     CLIENT-MEASURED secret names (`proxyPassword`, `key`, `passphrase`, …)
 *     that mirror no top-level key, so neither the schema nor the name set can
 *     derive them. The table is the residue for exactly that class — an entry
 *     whose leaf IS credential-spelled (`options.auth.password`) is already
 *     covered by source 1 and stays listed only because the table doubles as
 *     the write-path inverse's contract.
 *  5. The secret members of an object a stored row holds in the config-level
 *     `ssl` key ({@link SSL_OBJECT_SECRET_PATHS}).
 *
 * Boundary shared by every walker on this surface (the write door's
 * `valueAtPath`, `withoutPath` here): **arrays are off the walk.** An array in
 * driver config is row-shaped data (memory's `initialData` seeds), and
 * redacting a seeded row's own `password` FIELD would corrupt data the driver
 * serves — which is not this module's question. The boundary is structural,
 * so the seed-data carve-out needs no per-driver list, and both doors draw it
 * in the same place.
 *
 * Pure: the input object is never mutated, so a caller holding the stored
 * record (the connect path does) is unaffected.
 */
export function redactDatasourceConfig(
  driver: unknown,
  config: Record<string, unknown> | undefined,
): RedactedDatasourceConfig {
  if (!config || typeof config !== 'object') return { config: {}, redactedKeys: [], redactedPaths: [] };

  const hidden = new Set(redactableConfigKeys(driver));
  const removed: (readonly string[])[] = [];

  const scrub = (node: Record<string, unknown>, prefix: readonly string[]): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(node)) {
      const path = [...prefix, key];
      if (hidden.has(key)) {
        // Dropped, not masked. A mask would round-trip back through the wizard
        // as a literal new password, and post-#8078 the canonical spellings
        // would then be REFUSED at the write door — turning an untouched
        // "Save" into an error the author cannot act on. An absent key is the
        // shape the form already understands from `hasSecret`.
        if (value !== undefined) removed.push(path);
        continue;
      }
      if (typeof value === 'string') {
        const redacted = redactUrlCredentials(value);
        if (redacted !== value) {
          out[key] = redacted;
          removed.push(path);
          continue;
        }
        out[key] = value;
        continue;
      }
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        out[key] = scrub(value as Record<string, unknown>, path);
        continue;
      }
      out[key] = value;
    }
    return out;
  };

  let scrubbed = scrub(config, []);

  // Sources 3, 4 and 5: positional removals. Reported as their exact paths; a
  // path source 1 already emptied is a no-op here (`dropped: false`), so
  // nothing is reported twice.
  const positional = [
    ...refusedCredentialPaths(driver).filter((path) => path.length > 1),
    ...passthroughSecretPaths(driver).flatMap((path) => passthroughPathsIn(scrubbed, path)),
    ...(SSL_OBJECT_DRIVERS.includes(resolveDriverId(driver) ?? '') ? SSL_OBJECT_SECRET_PATHS : []),
  ];
  for (const path of positional) {
    const [next, dropped] = withoutPath(scrubbed, path);
    if (dropped) {
      scrubbed = next;
      removed.push(path);
    }
  }

  removed.sort((a, b) => (a.join('.') < b.join('.') ? -1 : a.join('.') > b.join('.') ? 1 : 0));
  return {
    config: scrubbed,
    redactedKeys: removed.map((path) => path.join('.')),
    redactedPaths: removed,
  };
}

/**
 * A path of {@link PASSTHROUGH_SECRET_PATHS} (`options`, an option name, the
 * names below it) as the paths `config` really has: the option name under every
 * spelling the client reads it by, the names below it as written.
 */
function passthroughPathsIn(config: Record<string, unknown>, path: readonly string[]): (readonly string[])[] {
  const [slot, option, ...inside] = path as [string, string, ...string[]];
  const options = config[slot];
  return mongoOptionSpellings(options, option).flatMap((spelling) =>
    concretePaths((options as Record<string, unknown>)[spelling], inside).map((tail) => [slot, spelling, ...tail]));
}

/**
 * `path` as the paths `container` really has: a step that ends in `*` becomes
 * every provider name there that starts with what precedes it, any other step
 * stays.
 */
function concretePaths(container: unknown, path: readonly string[]): (readonly string[])[] {
  if (path.length === 0) return [[]];
  const [head, ...rest] = path as [string, ...string[]];
  if (!container || typeof container !== 'object' || Array.isArray(container)) return [];
  const node = container as Record<string, unknown>;
  const keys = head.endsWith('*') ? Object.keys(node).filter((key) => KMS_PROVIDER_NAME_RE.test(key) && key.startsWith(head.slice(0, -1))) : [head];
  return keys.flatMap((key) => concretePaths(node[key], rest).map((tail) => [key, ...tail]));
}

/**
 * `container` without the leaf at `path`, copying only the spine — pure, like
 * everything else on this read path. `dropped` is `false` when the walk falls
 * off the shape (a missing or non-record segment) or the leaf is absent, in
 * which case the input is returned untouched so "did anything change?" stays a
 * usable question.
 */
function withoutPath(
  container: Record<string, unknown>,
  path: readonly string[],
): [Record<string, unknown>, boolean] {
  const [head, ...rest] = path as [string, ...string[]];
  const value = container[head];
  if (rest.length === 0) {
    if (value === undefined) return [container, false];
    const { [head]: _dropped, ...kept } = container;
    return [kept, true];
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [container, false];
  const [child, dropped] = withoutPath(value as Record<string, unknown>, rest);
  if (!dropped) return [container, false];
  return [{ ...container, [head]: child }, true];
}
