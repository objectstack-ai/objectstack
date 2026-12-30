// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { mongoOptionSpellings } from './mongo-option-name';
import {
  decodeQueryPart,
  sslParamSecretMembers,
  unreadableLoginSpan,
  urlQueryPairs,
  urlUserinfoSpan,
  withoutAsciiTabOrNewline,
} from './url-boundary';

/**
 * Shared building blocks for the per-driver `datasource.config` shapes.
 *
 * Every schema under `data/driver/` describes ONE driver's `config` slot — the
 * keys an author may write and the platform actually reads. They are the
 * enforcement half of the `config` escape hatch `datasource.zod.ts` opens: the
 * slot stays `z.record` at the top of `DatasourceSchema` because a sqlite
 * `filename` and a postgres `host` share no shape, and `DatasourceSchema`'s
 * refinement then parses it against the schema for the declared driver.
 *
 * The rule these files are written to: **a key is declared here only if some
 * code path reads it.** A config key that no driver and no factory consumes is
 * the same silent-strip defect one level down (#4001, ADR-0078), so an unread
 * key is either wired or rejected with a prescription — never left in the
 * contract to look supported.
 */

/**
 * Dev-only, loosen-only schema self-heal (#2186), honoured by the SQL drivers.
 *
 * Read by `createDefaultDatasourceDriverFactory` and passed to
 * `SqlDriver.autoMigrate`; force-disabled under `NODE_ENV=production`. `'safe'`
 * applies only non-destructive alters (relax NOT NULL, widen varchar).
 */
export const SqlAutoMigrateSchema = z.enum(['off', 'safe'])
  .describe('Dev-only non-destructive schema self-heal');

export type SqlAutoMigrate = z.input<typeof SqlAutoMigrateSchema>;

/**
 * `schemaMode` written inside `config`. Shared by every SQL driver: the factory
 * used to look for it there because the datasource-level key was dropped
 * between the record and the connection spec, so the nested copy was the only
 * spelling that reached a driver. #4410 carries the declared key down instead.
 */
export const SCHEMA_MODE_BELONGS_ON_DATASOURCE =
  '`schemaMode` is a datasource-level key, not driver config. Write it next to `driver` '
  + "(`schemaMode: 'external'`) — the connection service now carries it down to the driver, so "
  + 'the copy inside `config` is gone rather than duplicated.';

/**
 * `readOnly` written inside `config`. Shared by every driver.
 *
 * This line used to send authors to `capabilities: { readOnly: true }` — a key
 * #4583 removed because nothing read it, so the advice manufactured exactly the
 * belief it was meant to correct: an author moved the key, the parse went
 * green, and the datasource stayed writable. The prescription now names the one
 * gate that is enforced, and says plainly where it does NOT apply rather than
 * leaving the reader to assume it covers their case (#4584).
 */
export const READ_ONLY_BELONGS_ON_DATASOURCE =
  '`readOnly` is not driver config, and there is no datasource key that makes a connection '
  + 'read-only. For a FEDERATED datasource use `external.allowWrites: false`, which the ObjectQL '
  + 'engine enforces before every write. For a managed (local) datasource the platform offers no '
  + 'read-only gate, by decision: a flag only the application checks cannot stop direct '
  + 'connections, migrations or DDL. Grant the connection SELECT-only at the database instead, '
  + 'which is a real boundary rather than an application-layer flag.';

/**
 * TLS on/off for a SQL driver — the shorthand, and deliberately ONLY the
 * shorthand.
 *
 * Certificates live in the datasource's own `ssl` block (`enabled`,
 * `rejectUnauthorized`, `ca`, `cert`, `key`), which #4410 wired through to the
 * client; before that it was declared, strict, documented and read by nobody,
 * so the only TLS setting that did anything was this per-driver one. Two slots
 * for the same setting is one too many, and this is the one that has to stay
 * narrow: it is what the Studio connection form renders from, and the form
 * turns anything that is not a boolean / enum / number into a TEXT INPUT. A
 * `boolean | object` union here would hand the wizard a text box whose every
 * value the gate then rejects — a form that cannot produce a saveable record.
 */
export const DriverSslToggleSchema = z.boolean()
  .describe('Enable TLS. Certificates go in the datasource-level `ssl` block, as PEM text, not a file path.');
export type DriverSslToggle = z.input<typeof DriverSslToggleSchema>;

/** Where the certificate-bearing form of TLS lives. */
export const SSL_DETAIL_BELONGS_ON_DATASOURCE =
  'Certificates and verification live in the datasource-level `ssl` block, not in driver config: '
  + '`ssl: { enabled: true, rejectUnauthorized: false, ca: … }` next to `driver`. Inside `config`, '
  + '`ssl` is the on/off shorthand only.';

/**
 * The code author's route, one sentence shared by every credential refusal and
 * the two `password` guidance entries on `DatasourceSchema` /
 * `ExternalDatasourceSettingsSchema` (maintainer ruling: a code-defined
 * datasource reads its credential at connect time from a runtime environment
 * variable whose name the platform derives from the datasource name).
 *
 * The two ruled routes the refusals already name are the UI author's: the
 * Setup → Datasources form cannot edit a datasource defined in code, and
 * nothing mints a `sys_secret:` handle for one. This sentence is the route a
 * `defineDatasource` author can follow. It names the derived variable by
 * example, never by a placeholder an author could paste, and the host switch
 * that gates it (off outside the CLI host — the multi-tenant guard).
 * `@objectstack/service-datasource` (`datasource-env-credential.ts`) owns the
 * derivation and the switch; this is their prescription.
 */
export const CODE_DEFINED_CREDENTIAL_ROUTE =
  'A datasource defined in code (`defineDatasource`) leaves the credential out of the '
  + 'declaration: it is read at connect time from the runtime environment variable derived '
  + 'from the datasource name (`OS_DATASOURCE_WAREHOUSE_PASSWORD` for a datasource named '
  + '`warehouse`), which `os serve` / `os start` honour by default '
  + '(`OS_DATASOURCE_ENV_CREDENTIALS=on`).';

/**
 * Refusal prescription for an inline credential written into driver config
 * (#7990, maintainer-ruled Option A 2026-08-12: per-artefact contract closure).
 *
 * Why the KEY is refused, not just discouraged: a datasource artefact is
 * persisted whole into `sys_metadata`, and `sys_metadata` declares
 * `apiMethods: ['get','list']` — so an inline credential is cleartext at rest,
 * readable through the ordinary data API. The two mechanisms this prescription
 * names are the ones that already exist and already win over an inline value
 * at connect time (`DatasourceConnectionService` resolves
 * `external.credentialsRef` and injects the secret into the driver factory).
 *
 * Used both as the `z.never` error of a {@link refusedInlineCredentialKey}
 * (the declared key) and as the `guidance` entry for the key's former alias
 * spellings (`passwd`/`pwd`/`token`/`jwt`) — an alias row pointing at an
 * unwritable key would be the `triggerPhrase → triggerPhrases` two-step
 * rejection `shared/strict-object.ts` documents.
 */
export const INLINE_CREDENTIAL_REFUSED = (key: string): string =>
  `\`${key}\` is a credential and is not accepted inline in driver config: the `
  + 'datasource is persisted whole into `sys_metadata`, which is served back by the ordinary '
  + 'data API, so an inline credential lands in cleartext at rest. Bind the secret instead: '
  + "the Setup → Datasources connection form's secret field hands it to the datasource secret "
  + 'binder, which encrypts it into `sys_secret` and stores only an opaque handle at '
  + '`external.credentialsRef` — or reference the secrets store directly with '
  + '`external.credentialsRef`. The resolved secret is injected at connect time and always '
  + 'wins over anything embedded in `config`. '
  + CODE_DEFINED_CREDENTIAL_ROUTE;

/**
 * Refusal prescription for a credential embedded in an authored URL's userinfo
 * (#8082, maintainer-ruled Option A 2026-08-12 — the same per-artefact contract
 * closure as #7990, applied to the one-syntax-over workaround it left open).
 *
 * #7990 refused the inline credential KEYS (`config.password` /
 * `config.authToken`) and #8078 measured, and pinned as a fact, that
 * `config.url` still admitted `postgresql://user:password@host/db` on every
 * driver that declares a `url` — the identical secret, in the identical
 * `sys_metadata` cleartext sink, one syntax over. Worse, the refusal itself
 * steered authors there: an author (very often an AI) refused on
 * `config.password` "fixes" the error by moving the secret into the URL, and
 * the parse goes green. This message closes that door loudly.
 *
 * Wording constraints, all measured rather than stylistic:
 *
 *  - It must NOT recommend `${…}` placeholders: #8078 measured that authored-
 *    metadata placeholders are resolved by nothing and reach the client
 *    verbatim, so "put a placeholder in the URL" is a broken escape that
 *    recreates the masked-failure shape (#8082's ruling names this binding).
 *    Since #8336 the message no longer merely warns: placeholder syntax in
 *    connection-material keys is itself refused at publish (maintainer-ruled
 *    direction 2, 2026-08-13), so the sentence now points at that refusal.
 *  - It must state the runtime-DSN carve-out explicitly (maintainer ruling):
 *    a DSN that arrives via the RUNTIME ENVIRONMENT (`OS_DATABASE_URL` and
 *    friends) is translated into a driver config by the boot hosts and handed
 *    to the driver factory directly — it never passes through this authoring
 *    schema, so it is unaffected by construction.
 *  - A bare username in userinfo (`postgres://svc@host/db`) stays accepted,
 *    matching #7990's posture: `username` is a writable inline key; only the
 *    secret is refused.
 */
export const URL_EMBEDDED_CREDENTIAL_REFUSED = (key: string): string =>
  `this \`${key}\` embeds a password in its userinfo (\`user:password@host\`) and is not `
  + 'accepted at publish: the datasource is persisted whole into `sys_metadata`, which '
  + 'is served back by the ordinary data API, so a URL-embedded credential lands in cleartext '
  + 'at rest exactly like an inline `password`. Keep the authored URL credential-free '
  + '(a bare username, `user@host`, is fine) and bind the secret instead: the Setup → '
  + "Datasources connection form's secret field hands it to the datasource secret binder, "
  + 'which encrypts it into `sys_secret` and stores only an opaque handle at '
  + '`external.credentialsRef` — or reference the secrets store directly with '
  + '`external.credentialsRef`. The resolved secret is injected at connect time and wins over '
  + 'anything embedded in the URL. Do NOT substitute a `${…}` placeholder into the URL: '
  + 'placeholders in authored metadata are resolved by nothing and reach the database client '
  + 'verbatim (measured), and are themselves refused at publish. '
  + 'Runtime-environment DSNs (`OS_DATABASE_URL` and friends) do '
  + 'not pass through this publish door and are unaffected. '
  + CODE_DEFINED_CREDENTIAL_ROUTE;

/**
 * Refusal prescription for an address no database client can read because its
 * login holds a reserved character as it is (`unreadableLoginSpan`,
 * `./url-boundary.ts`). It says why the address is unreadable and where the
 * login belongs. ⛔ The address is not echoed.
 */
const URL_UNREADABLE_LOGIN_REFUSED = (key: string): string =>
  `this \`${key}\` is not an address a database client can read: what follows the \`:\` before its `
  + 'first `/`, `?` or `#` is not a port number, and an `@` stands further on. An address reads that way '
  + 'when a password is written into it with a reserved character as it is: `/`, `?`, `#`, `@` and `:` of '
  + 'a user name or password must be percent-encoded (`%2F`, `%3F`, `%23`, `%40`, `%3A`). A password does '
  + 'not belong in the address at all, encoded or not. Write the address without it (a bare username, '
  + '`user@host`, is fine) and bind the secret instead: the Setup → Datasources connection form\'s '
  + 'secret field hands it to the datasource secret binder, which encrypts it into `sys_secret` and '
  + 'stores only an opaque handle at `external.credentialsRef` — or reference the secrets store directly '
  + 'with `external.credentialsRef`. A stored address of this kind is shown up to its first `:` and from '
  + 'its last `@` on: check the host before you save it. '
  + CODE_DEFINED_CREDENTIAL_ROUTE;

/**
 * The userinfo component of a URL-ish string, or `undefined` when the string
 * carries none — what both userinfo accessors ({@link urlUserinfoPassword},
 * {@link urlUserinfoUsername}) split, deliberately unexported so no caller can
 * depend on a third reading of the grammar.
 *
 * The boundaries are `urlUserinfoSpan`'s (`./url-boundary.ts`), the ONE
 * userinfo boundary parse the read-path redactor (`redactUrlPassword` in this
 * package's `data/datasource-credential-redaction.ts`) rewrites at too, so the
 * write door refuses precisely the material the read door redacts: RFC 3986's
 * authority and last-`@` boundaries, read on the string as a URL parser reads
 * it — trimmed of its leading and trailing C0 control characters and spaces,
 * with every ASCII tab, LF and CR deleted — and the userinfo answered is that
 * cleaned text (why WHATWG parsing itself is refused is on that parse).
 *
 * A special scheme (`http`, `https`, `ws`, `wss`, `ftp`, any letter case)
 * starts the authority after however many `/` or `\` follow it, none
 * included, as a URL parser does; any other string with no `//`
 * (sqlite/turso `file:` paths, `:memory:`) has no authority and answers
 * `undefined`. The FIRST `:` inside the returned userinfo splits username
 * from password; that split belongs to the two accessors, not here.
 */
function urlUserinfo(value: string): string | undefined {
  return urlUserinfoSpan(value)?.userinfo;
}

/**
 * The password component of a URL-ish string's userinfo, or `undefined` when
 * the string carries none — the shared value-level parse behind
 * {@link credentialFreeUrl} (#8082).
 *
 * Boundaries are {@link urlUserinfo}'s (RFC 3986, aligned with the read-path
 * redactor — see that parse for why WHATWG parsing is refused here); on top of
 * them:
 *
 *  - the password starts after the FIRST `:` in userinfo, and only a NON-EMPTY
 *    password is credential material (`user@host` and `user:@host` carry no
 *    secret; both stay accepted, and the second is what the read-path redaction
 *    of a legacy row round-trips as).
 */
export function urlUserinfoPassword(value: string): string | undefined {
  const userinfo = urlUserinfo(value);
  if (userinfo === undefined) return undefined;
  const colon = userinfo.indexOf(':');
  if (colon === -1) return undefined;
  const password = userinfo.slice(colon + 1);
  return password.length > 0 ? password : undefined;
}

/**
 * The username component of a URL-ish string's userinfo, or `undefined` when
 * the string carries no userinfo at all — the other half of the grammar behind
 * {@link urlUserinfoPassword}, sharing {@link urlUserinfo}'s boundary parse so
 * the two halves cannot drift (commit d634e665b; the #8082 ruling names a single
 * value-level parse precisely so no second copy exists to disagree with this
 * one).
 *
 * The consumer this exists for is credential *injection*, not refusal: a
 * driver arm that binds a secret via `external.credentialsRef` against a DSN
 * (`MongoConfigSchema.url`'s declared contract) must hand its client the
 * username the URL already names — and reading it needs this grammar, because
 * `new URL()` rejects the multi-host DSN form outright (commit 90a12fb18). Hence two
 * deliberate asymmetries with the password half:
 *
 *  - a `user:password@` URL is REFUSED at publish ({@link credentialFreeUrl})
 *    but parsed correctly here — stored legacy rows still carry that shape,
 *    and an accessor that went blind on exactly those rows would misread the
 *    inputs the migration path (#8155) must judge;
 *  - an EMPTY username inside present userinfo answers `''`, distinct from
 *    the `undefined` of no userinfo — `:pass@host` and `host` are different
 *    facts, and the caller deciding whether an empty username is usable must
 *    be able to tell them apart. Only a non-empty PASSWORD was credential
 *    material; the username is not credential material, so no such collapse
 *    applies.
 *
 * The value is the RAW component, percent-encoding preserved — the same
 * convention as the password half and the byte-level alignment pin
 * (`datasource-credential-redaction.test.ts`). A client that expects a
 * decoded value (`mongodb`'s `auth.username` does) decodes at the point of
 * use; decoding is value interpretation, not boundary grammar, so it stays
 * with the caller.
 */
export function urlUserinfoUsername(value: string): string | undefined {
  const userinfo = urlUserinfo(value);
  if (userinfo === undefined) return undefined;
  const colon = userinfo.indexOf(':');
  return colon === -1 ? userinfo : userinfo.slice(0, colon);
}

/**
 * Per-driver credential-bearing URL QUERY PARAMETER names (#8337) — the third
 * spelling of the same secret, one syntax over from userinfo (#8082), which was
 * itself one syntax over from the inline key (#7990).
 *
 * Every entry is MEASURED against the client the driver actually hands the URL
 * to, in the versions pinned by this tree — never inferred from documentation:
 *
 *  - `turso: ['authToken']` — `@libsql/core@0.18.0` `expandConfig` reads
 *    `?authToken=` from the parsed URL and assigns it OVER the config-level
 *    `authToken`, so a query-embedded token does not merely authenticate: it
 *    silently overrides the secret the datasource binder injects at connect.
 *    Keys are matched after percent-decoding (`auth%54oken` is `authToken`),
 *    exact-case; any other spelling throws `URL_PARAM_NOT_SUPPORTED`.
 *  - `postgres: ['password']` — `pg-connection-string@2.14.0` copies EVERY
 *    query parameter into the client config first and only then applies the
 *    userinfo password as a fallback (`config.password = config.password ||
 *    …`), so `?password=` is honoured and even wins over userinfo.
 *  - `mysql: ['password', 'password1', 'passwordSha1']` — the spellings of the
 *    login secret. The SQL driver hands every mysql url to `mysql2@3.26.1` as
 *    `{ uri }`, whose `parseUrl` copies each query name it did not already take
 *    from the url itself; `ConnectionConfig` then reads `password || password1`,
 *    and `passwordSha1`. `password` is the exception to "a client
 *    reads it": it is seeded from userinfo, so the query copy is dropped and
 *    logs nobody in. It is refused all the same, because the spelling is
 *    unambiguous, the value would only sit in cleartext, and the bound secret
 *    is the working remedy.
 *
 * Deliberately absent, measured as NOT read: mongo — the `mongodb` driver takes
 * the login password from userinfo only; `password` is not a connection-string
 * option.
 *
 * A query parameter that carries some OTHER secret than the login one is not
 * here but in {@link READ_HIDDEN_URL_QUERY_PARAMS}: hidden on read, writable.
 *
 * The refusal (and the read-path redactor via
 * {@link HIDDEN_URL_QUERY_PARAM_NAMES}) matches these names
 * CASE-INSENSITIVELY on the decoded key: no client reads a case variant — so
 * no working configuration is refused — but the at-rest half is
 * case-independent: `?AUTHTOKEN=eyJ…` persists the same JWT cleartext into
 * `sys_metadata` as the exact spelling does.
 */
export const CREDENTIAL_URL_QUERY_PARAMS: Readonly<Record<string, readonly string[]>> = {
  turso: ['authToken'],
  postgres: ['password'],
  mysql: ['password', 'password1', 'passwordSha1'],
};

/**
 * Union of every REFUSED query parameter name — the spellings of a login
 * credential, whichever driver reads them. What asks "does this url bring its
 * own login?" judges by it: the credential-migration planner and the runtime's
 * environment-credential slot. The connector URL list
 * (`integration/connector-url-credentials.ts`) builds on it too, and refuses —
 * so a name that is only hidden on read never belongs here.
 */
export const CREDENTIAL_URL_QUERY_PARAM_NAMES: readonly string[] =
  [...new Set(Object.values(CREDENTIAL_URL_QUERY_PARAMS).flat())];

/**
 * Per-driver query parameters that carry a secret the write door does NOT
 * refuse: the client reads them, but the binder has one slot and that slot is
 * the login password, so a refusal would name a remedy that does not exist (the
 * posture {@link MONGO_OPTIONS_CREDENTIAL_PATHS} documents for the same names
 * inside `options`). Hidden on read, writable. Measured like the table above:
 *
 *  - mysql, `mysql2@3.26.1` — `password2` / `password3`, the second and third
 *    authentication factors.
 *  - mysql — `ssl`, whose value `mysql2`'s `parseUrl` reads as JSON: an object
 *    is the TLS options themselves. The pair is judged by the object's members
 *    (`sslParamSecretMembers`, `./url-boundary.ts`), so a profile name
 *    (`Amazon RDS`), a boolean and an object without key material are served
 *    as stored, and an object with some is served without those members. The
 *    private key (`key`) has a slot, `key` of the datasource-level `ssl` block,
 *    so the mysql contract refuses it (`mysql.zod.ts`); `passphrase` and `pfx`
 *    have none.
 *  - mongodb, `mongodb@7.10.0` — `proxyPassword`,
 *    `tlsCertificateKeyFilePassword`, `key`, `passphrase`, `pfx`:
 *    connection-string options too, in any letter case.
 *  - mongodb — `authMechanismProperties`, a comma-separated list of which only
 *    `AWS_SESSION_TOKEN` is a secret. The pair is judged by that property
 *    ({@link AUTH_MECHANISM_SECRET_RE}), so a list without it
 *    (`SERVICE_NAME:…`) is served as stored.
 */
const READ_HIDDEN_URL_QUERY_PARAMS: Readonly<Record<string, readonly string[]>> = {
  mysql: ['password2', 'password3', 'ssl'],
  mongodb: ['proxyPassword', 'tlsCertificateKeyFilePassword', 'key', 'passphrase', 'pfx', 'authMechanismProperties'],
};

/** The one secret an `authMechanismProperties` list can hold. */
const AUTH_MECHANISM_SECRET_RE = /(?:^|,)\s*AWS_SESSION_TOKEN\s*:/i;

/**
 * Every query parameter name the read path hides
 * (`data/datasource-credential-redaction.ts`): the refused names and the
 * read-only ones, driver-independently. Declining to REFUSE an unknown
 * driver's config is a boundary choice about authoring, but serving a query
 * parameter literally named `password` back in cleartext is a leak under any
 * boundary (the same asymmetry that module already documents for the inline
 * keys).
 */
export const HIDDEN_URL_QUERY_PARAM_NAMES: readonly string[] =
  [...new Set([...CREDENTIAL_URL_QUERY_PARAM_NAMES, ...Object.values(READ_HIDDEN_URL_QUERY_PARAMS).flat()])];

/**
 * Refusal prescription for a credential embedded in an authored URL's query
 * string (#8337 — the #8082 refusal template, one query-parameter over).
 *
 * Same wording constraints as {@link URL_EMBEDDED_CREDENTIAL_REFUSED}, plus
 * one the userinfo message must NOT be copied on: that message promises the
 * bound secret "wins over anything embedded in the URL", which is TRUE for
 * userinfo but FALSE for turso's query form — `@libsql/core` assigns the URL's
 * `?authToken=` over the config-level token (measured, see
 * {@link CREDENTIAL_URL_QUERY_PARAMS}), so a query-embedded token silently
 * defeats the binder. The message states that inversion instead of inheriting
 * the false reassurance.
 */
export const URL_CREDENTIAL_QUERY_PARAM_REFUSED = (key: string, param: string): string =>
  `this \`${key}\` carries \`?${param}=\` in its query string — credential material that is not `
  + 'accepted at publish: the datasource is persisted whole into `sys_metadata`, which '
  + 'is served back by the ordinary data API, so a query-embedded credential lands in cleartext '
  + 'at rest exactly like a userinfo password or an inline key — and at connect '
  + 'it can silently override the secret the binder injects. Remove the parameter and bind the '
  + "secret instead: the Setup → Datasources connection form's secret field hands it to the "
  + 'datasource secret binder, which encrypts it into `sys_secret` and stores only an opaque '
  + 'handle at `external.credentialsRef` — or reference the secrets store directly with '
  + '`external.credentialsRef`. The resolved secret is injected at connect time. Do NOT '
  + 'substitute a `${…}` placeholder into the URL: placeholders in authored metadata are '
  + 'resolved by nothing and reach the database client verbatim (measured), and are '
  + 'themselves refused at publish. Runtime-environment DSNs (`OS_DATABASE_URL` and '
  + 'friends) do not pass through this publish door and are unaffected. '
  + CODE_DEFINED_CREDENTIAL_ROUTE;

/**
 * Refusal prescription for a credential written into the MongoClient
 * passthrough (`config.options.auth.password`) — the FOURTH spelling of the
 * same inline secret (commit 24206416a): #7990 refused the top-level key, #8082 the URL
 * userinfo, #8337 the URL query parameter, and the `options` passthrough was
 * the next syntax over from all three, exactly as #8337 was one syntax over
 * from #8082.
 *
 * Same wording constraints as the sibling messages, plus one this message may
 * state that #8337's must not: the bound secret genuinely WINS over a
 * passthrough `auth` block at connect — measured by commit 90a12fb18's pin
 * (`bound-secret-dsn-branches.test.ts`), which asserts the injected
 * `external.credentialsRef` secret outranks `options.auth`. So the "wins over"
 * reassurance is true here, unlike turso's query form where the URL token
 * defeats the binder.
 */
export const PASSTHROUGH_INLINE_CREDENTIAL_REFUSED = (path: string): string =>
  `\`${path}\` is a credential and is not accepted in the driver-options passthrough: `
  + 'the datasource is persisted whole into `sys_metadata`, which is served back by the '
  + 'ordinary data API, so a passthrough credential lands in cleartext at rest exactly like an '
  + 'inline `password`, a URL userinfo password or a credential query '
  + 'parameter. Remove the `auth` block\'s password and bind the secret instead: the '
  + "Setup → Datasources connection form's secret field hands it to the datasource secret "
  + 'binder, which encrypts it into `sys_secret` and stores only an opaque handle at '
  + '`external.credentialsRef` — or reference the secrets store directly with '
  + '`external.credentialsRef`. The resolved secret is injected at connect time and wins over '
  + 'an `auth` block embedded in the passthrough (measured). Placeholders are no '
  + 'escape either: a `${…}` span anywhere in `options` is itself refused at publish. '
  + CODE_DEFINED_CREDENTIAL_ROUTE;

/**
 * The paths inside mongo's `options` passthrough that resolve into a login
 * credential the client honours AND the secret binder can replace — the CLOSED
 * refusal list behind {@link credentialFreeMongoOptions} (commit 24206416a).
 *
 * Every entry is MEASURED against `mongodb@7.5.0`, the client
 * `@objectstack/driver-mongodb` pins and spreads `config.options` into
 * (`new MongoClient(url, { …, ...config.options })`) — never inferred from
 * documentation:
 *
 *  - `auth.password` — `OPTIONS.auth` transforms `{ username, password }` into
 *    `MongoCredentials`, so the passthrough password IS the login credential
 *    (measured: `c.options.credentials.password` carries it verbatim). The
 *    binder replaces it exactly: commit 90a12fb18's pin measures a bound
 *    `external.credentialsRef` secret outranking this block at connect. Only a
 *    NON-EMPTY STRING is refused — `auth.username` alone is not credential
 *    material (commit d634e665b's asymmetry, restated for this syntax), an empty password
 *    is the passthrough twin of `user:@host` (accepted, #8082), and a
 *    non-string value is not a secret the client accepts (its
 *    `MongoCredentials` validation fails loudly at construction).
 *
 * Deliberately absent, each measured (refusing them would be the speculative
 * widening #8337 forbids, or a refusal pointing at a remedy that cannot work):
 *
 *  - `authMechanismProperties.AWS_SESSION_TOKEN` — under `authMechanism:
 *    'MONGODB-AWS'` the client itself THROWS on it (`MongoAPIError:
 *    AWS_SESSION_TOKEN cannot be provided…`, measured — driver v7 requires AWS
 *    SDK-sourced credentials); under any other mechanism nothing reads it. An
 *    author who writes it gets a loud client failure, not a silent workaround.
 *    The read path still redacts it ("leak under any boundary").
 *  - `proxyPassword`, `tlsCertificateKeyFilePassword`, `key`, `passphrase` —
 *    honoured by the client (SOCKS5 proxy auth; TLS key material), but the
 *    secret binder injects exactly ONE secret and that slot is the login
 *    password, so a refusal here would name a remedy that does not exist and
 *    remove the only way to configure an authenticated proxy / passphrase-
 *    protected key (the binder-slot question is #8081 item 4's, not this
 *    refusal's). They are redacted on read instead
 *    (`data/datasource-credential-redaction.ts`).
 */
export const MONGO_OPTIONS_CREDENTIAL_PATHS: readonly (readonly string[])[] = [
  ['auth', 'password'],
];

/**
 * Canonical inline-credential spellings — the key names the shipped driver
 * contracts declare unwritable (`z.never()`), spelled out for the two places
 * that must judge a key by NAME because no schema types the position: a driver
 * the platform ships no contract for, and the interior of a passthrough
 * `config` slot (`z.record(z.string(), z.unknown())` — the schema itself says
 * "untyped from here down").
 *
 * Lived in `data/datasource-credential-redaction.ts` (read side only) until
 * the nested-position finding: a credential-spelled key one level DOWN from the
 * top-level key it mirrors was accepted at publish and served back cleartext,
 * because the read side's list could not be reached from this module (import
 * direction) and the write side had no list at all. This module is the bottom
 * of the driver-schema import graph, so the ONE spelling list lives here and
 * both doors read it — the #8300 posture (never two copies of a security
 * list), applied to the list itself.
 *
 * Kept in sync with the schemas by `datasource-credential-redaction.test.ts`,
 * which asserts every `z.never()` key across every builtin driver appears
 * here — so a driver refusing a new credential key cannot land without this
 * list learning it.
 */
export const CANONICAL_CREDENTIAL_KEYS = ['password', 'authToken'] as const;

/**
 * Pre-#8078 alias spellings of the keys above. They used to be `aliases` that
 * the parse RENAMED onto the canonical key; #8078 moved them to `guidance`,
 * which refuses them at the top level. A stored row written through a door
 * that does not parse (the wizard persists through `metadata.register`, whose
 * validation is a structural name/label check) can hold them verbatim — at the
 * top level or nested — which is why the read path judges these names at
 * every depth.
 */
export const FORMER_CREDENTIAL_ALIASES = [
  'passwd',
  'pwd',
  'token',
  'jwt',
  'auth_token',
  'authtoken',
] as const;

/**
 * Every credential KEY SPELLING the platform judges by name — canonical plus
 * former aliases. The one list behind the nested halves of both doors: the
 * write door's passthrough walk ({@link credentialFreeMongoOptions}) refuses a
 * non-empty string under any of these names at any depth, and the read
 * redactor (`data/datasource-credential-redaction.ts`) hides the same names at
 * the same depths, so publish-time refusal and read-time redaction treat a
 * nested position identically to the top-level key it mirrors.
 */
export const CREDENTIAL_KEY_SPELLINGS: readonly string[] = [
  ...CANONICAL_CREDENTIAL_KEYS,
  ...FORMER_CREDENTIAL_ALIASES,
];

/** The value at `path` inside a record-ish value, or `undefined` off the walk. */
function valueAtPath(value: unknown, path: readonly string[]): unknown {
  let node: unknown = value;
  for (const segment of path) {
    if (!node || typeof node !== 'object' || Array.isArray(node)) return undefined;
    node = (node as Record<string, unknown>)[segment];
  }
  return node;
}

/**
 * Refusal prescription for a credential-SPELLED key at an arbitrary nested
 * position inside the driver-options passthrough — the nested mirror of the
 * top-level inline refusal, for positions the measured list above does not
 * name.
 *
 * Wording constraints, inherited and one added:
 *
 *  - No `${…}` placeholder advice (measured broken escape, #8078/#8336) —
 *    same as every sibling message.
 *  - It must NOT promise the bound secret "wins over" this value: that claim
 *    is measured for `auth.password` only (commit 90a12fb18). For any other nested
 *    position nothing is measured to read the value at all — which is the
 *    point the message makes instead: the value performs no function the
 *    author can observe, while sitting cleartext at rest.
 */
export const PASSTHROUGH_NESTED_CREDENTIAL_REFUSED = (path: string): string =>
  `\`${path}\` is spelled like a credential and is not accepted in the driver-options `
  + 'passthrough: the datasource is persisted whole into `sys_metadata`, which is served back '
  + 'by the ordinary data API, so a nested credential lands in cleartext at rest exactly like '
  + 'an inline `password` one level up — and unlike `auth.password`, no measured client '
  + 'behaviour reads this position, so the value buys nothing for what it leaks. Remove it; if '
  + "a real secret needs to reach the connection, bind it instead: the Setup → Datasources "
  + "connection form's secret field hands it to the datasource secret binder, which encrypts "
  + 'it into `sys_secret` and stores only an opaque handle at `external.credentialsRef`. '
  + 'Placeholders are no escape either: a `${…}` span anywhere in `options` is itself refused '
  + 'at publish. ' + CODE_DEFINED_CREDENTIAL_ROUTE;

/**
 * Attach commit 24206416a's passthrough-credential refusal to mongo's `options` slot.
 *
 * Composes with `placeholderFreeDeep` the same way `credentialFreeUrl`
 * composes with `placeholderFree` on the URL keys: both checks are
 * `superRefine`s judging the same value independently, an input violating both
 * reports both, and neither changes the other's semantics. Each finding is
 * reported at its own path so the author is pointed at the exact entry.
 *
 * Two refusal sources, disjoint by construction:
 *
 *  1. The MEASURED paths ({@link MONGO_OPTIONS_CREDENTIAL_PATHS}) — positions
 *     the client resolves into a login credential the binder substitutes
 *     (commit 24206416a's original walk, message unchanged). The option name is
 *     matched as the client matches it, in any letter case
 *     ({@link mongoOptionSpellings}).
 *  2. The nested NAME judgment — a non-empty string under a key spelled like
 *     a credential ({@link CREDENTIAL_KEY_SPELLINGS}), at ANY object depth of
 *     the passthrough. Before this walk, `options.auth.password` was refused
 *     while the byte-identical secret at `options.auth.token` or
 *     `options.pool.password` was accepted in silence and sat cleartext in
 *     `sys_metadata` — the nested twin of the top-level key refusal, judged
 *     from the same one spelling list the read-path redactor consumes.
 *
 * Boundaries the walk shares with every other walker on this surface: arrays
 *  are off the walk ({@link valueAtPath} posture), only a NON-EMPTY STRING is
 * refused (`auth.password`'s own boundary — an empty string is the passthrough
 * twin of `user:@host`, and a non-string is not a secret a client accepts),
 * and a path already refused by source 1 is not reported twice.
 */
export function credentialFreeMongoOptions<S extends z.ZodType>(schema: S, key: string) {
  return schema.superRefine((value, ctx) => {
    const reported = new Set<string>();
    for (const [option, ...inside] of MONGO_OPTIONS_CREDENTIAL_PATHS) {
      // The client reads the option name in any letter case; the refusal names
      // the author's own spelling.
      for (const spelling of mongoOptionSpellings(value, option!)) {
        const path = [spelling, ...inside];
        const leaf = valueAtPath(value, path);
        if (typeof leaf === 'string' && leaf.length > 0) {
          reported.add(path.join('.'));
          ctx.addIssue({
            code: 'custom',
            path,
            message: PASSTHROUGH_INLINE_CREDENTIAL_REFUSED([key, ...path].join('.')),
          });
        }
      }
    }
    const walk = (node: unknown, prefix: readonly string[]): void => {
      if (!node || typeof node !== 'object' || Array.isArray(node)) return;
      for (const [name, child] of Object.entries(node as Record<string, unknown>)) {
        const path = [...prefix, name];
        if (
          CREDENTIAL_KEY_SPELLINGS.includes(name)
          && typeof child === 'string'
          && child.length > 0
          && !reported.has(path.join('.'))
        ) {
          ctx.addIssue({
            code: 'custom',
            path,
            message: PASSTHROUGH_NESTED_CREDENTIAL_REFUSED([key, ...path].join('.')),
          });
          continue;
        }
        walk(child, path);
      }
    };
    // The judgment applies from the record's own top level down: every key
    // under `options` is already one level below the config keys the driver
    // schema types, so `options.password` mirrors the refused top-level
    // `password` exactly as `options.auth.password` does (no measured client
    // option carries any of these spellings at any depth).
    walk(value, []);
  });
}

/**
 * The declared credential name a single raw `key=value` query pair carries, or
 * `undefined` — the ONE boundary definition behind both doors: the write-path
 * refusal ({@link urlCredentialQueryParams}) and the read-path redactor
 * (`redactUrlCredentials` in `data/datasource-credential-redaction.ts`) judge
 * pairs through this same function, so the two cannot drift.
 *
 * Boundaries, matching the measured clients (`@libsql/core` splits on `&`,
 * key before the FIRST `=`, percent + `+` decoding; WHATWG
 * `URLSearchParams` — what `pg-connection-string` reads — draws the same
 * lines):
 *
 *  - every ASCII tab, LF and CR is deleted from the pair before it is read,
 *    as a URL parser deletes them from the whole URL (`url-boundary.ts`), so a
 *    name is judged as the client reads it;
 *  - a pair with no `=`, or an empty value, carries NO secret (`?authToken=`
 *    is the query twin of `user:@host`, which #8082 accepts);
 *  - the key is percent-decoded before matching (`auth%54oken` IS `authToken`
 *    to the client — encoding is not absence);
 *  - names match case-insensitively (rationale on
 *    {@link CREDENTIAL_URL_QUERY_PARAMS});
 *  - `authMechanismProperties` counts only when its list holds the one secret
 *    property ({@link AUTH_MECHANISM_SECRET_RE}), and `ssl` only when its value
 *    holds key material (`sslParamSecretMembers`, `./url-boundary.ts`).
 */
export function credentialQueryParamOf(
  rawPair: string,
  params: readonly string[],
): string | undefined {
  const pair = withoutAsciiTabOrNewline(rawPair);
  const splitIdx = pair.indexOf('=');
  if (splitIdx < 0 || splitIdx === pair.length - 1) return undefined;
  const key = decodeQueryPart(pair.slice(0, splitIdx)).toLowerCase();
  const name = params.find((param) => param.toLowerCase() === key);
  if (name === 'authMechanismProperties' && !AUTH_MECHANISM_SECRET_RE.test(decodeQueryPart(pair.slice(splitIdx + 1)))) {
    return undefined;
  }
  if (name === 'ssl' && sslParamSecretMembers(pair.slice(splitIdx + 1)).length === 0) return undefined;
  return name;
}

/**
 * The declared credential-bearing query parameters an authored URL-ish string
 * carries with a non-empty value — the query-string sibling of
 * {@link urlUserinfoPassword} (#8337).
 *
 * Deliberately NOT `new URL()`, for #8082's reason: real DSNs take forms
 * WHATWG parsing rejects, and a detector that throws on the exact inputs it
 * must judge fails open. The boundaries are RFC 3986's: the query runs from
 * the first `?` to the `#` that starts the fragment (a `?authToken=` inside a
 * fragment is fragment text, read by nothing); pairs split on `&`. No
 * authority is required — libSQL `file:` URLs carry query parameters too.
 */
export function urlCredentialQueryParams(
  value: string,
  params: readonly string[],
): string[] {
  if (params.length === 0) return [];
  const found: string[] = [];
  for (const pair of urlQueryPairs(value)) {
    const match = credentialQueryParamOf(pair, params);
    if (match !== undefined && !found.includes(match)) found.push(match);
  }
  return found;
}

/**
 * Attach the #8082 URL-userinfo credential refusal to a driver-config URL key —
 * and, for drivers whose client reads credential material out of the query
 * string, the #8337 query-parameter refusal beside it.
 *
 * One shared check for every URL-bearing key on the four driver schemas
 * (postgres/mysql/mongo `url`, turso `url` + `syncUrl`), so the policy cannot
 * drift per driver — the maintainer's ruling names a single value-level parse
 * as the mechanism, precisely so no second copy exists to disagree with this
 * one (the rejected Option C shape). `credentialQueryParams` is the driver's
 * entry in {@link CREDENTIAL_URL_QUERY_PARAMS}; a key with none declared is
 * judged exactly as before.
 *
 * An address no client can read because its login holds a reserved character as
 * it is (`unreadableLoginSpan`) is refused here too, for every driver, with its
 * own message.
 */
export function credentialFreeUrl<S extends z.ZodString>(
  schema: S,
  key: string,
  credentialQueryParams: readonly string[] = [],
) {
  return schema.superRefine((value, ctx) => {
    if (typeof value !== 'string') return;
    if (urlUserinfoPassword(value) !== undefined) {
      ctx.addIssue({ code: 'custom', message: URL_EMBEDDED_CREDENTIAL_REFUSED(key) });
    }
    if (unreadableLoginSpan(value) !== undefined) {
      ctx.addIssue({ code: 'custom', message: URL_UNREADABLE_LOGIN_REFUSED(key) });
    }
    for (const param of urlCredentialQueryParams(value, credentialQueryParams)) {
      ctx.addIssue({ code: 'custom', message: URL_CREDENTIAL_QUERY_PARAM_REFUSED(key, param) });
    }
  });
}

/**
 * Refusal prescription for a `${…}` placeholder written into a
 * connection-material driver-config value (#8336, maintainer-ruled direction 2
 * 2026-08-13 — refuse loudly at publish rather than implement resolution).
 *
 * The defect this closes (#7990 census, measured during #8078): a placeholder
 * such as `config.url: 'postgresql://${DB_HOST}/db'` is resolved by NOTHING —
 * it is stored verbatim in `sys_metadata` and handed verbatim to the database
 * client at connect. The author believes environment substitution happens; the
 * connection then fails (or connects somewhere unintended) with no error
 * naming the unresolved placeholder — the masked-failure shape. Until #8336
 * the syntax looked supported: it parsed green, stored fine, and failed at a
 * distance. Two shipped refusals (#8078's inline-credential message, #8082's
 * URL-userinfo message) had to warn AROUND the broken escape instead of
 * pointing through it; this refusal makes the non-capability explicit
 * (declared = enforced), and implementing real resolution — a capability with
 * an env-exfiltration security surface and no measured pull — was explicitly
 * rejected for now.
 *
 * The message names every working escape so it can serve as the migration doc
 * for whoever hits it (very often an AI author):
 *
 *  - the literal value, for non-secret connection material;
 *  - the datasource secret binder / `external.credentialsRef`, for secret
 *    material (the #7990/#8082 family's mechanisms, injected at connect time);
 *  - the runtime environment itself (`OS_DATABASE_URL` and friends) for
 *    environment-driven deployments — those DSNs are translated into driver
 *    config by the boot hosts and never pass through this authoring schema,
 *    so they are unaffected by construction (the same carve-out #8082 states).
 */
export const UNRESOLVED_PLACEHOLDER_REFUSED = (key: string): string =>
  `this \`${key}\` contains a \`\${…}\` placeholder, and placeholders are not resolved here `
  + 'at all: nothing in the platform substitutes `${…}` in authored datasource config — '
  + 'placeholders in authored metadata are resolved by nothing, are stored verbatim in '
  + '`sys_metadata`, and reach the database client verbatim (measured), so the '
  + 'connection fails (or connects somewhere unintended) with no error naming the unresolved '
  + 'placeholder. Write the literal value instead. For secret material, bind it: the Setup → '
  + "Datasources connection form's secret field hands it to the datasource secret binder, "
  + 'which encrypts it into `sys_secret` and stores only an opaque handle at '
  + '`external.credentialsRef` — the resolved secret is injected at connect time. For '
  + 'environment-driven connections, configure the runtime environment itself: '
  + '`OS_DATABASE_URL` and friends are translated into driver config by the boot hosts and '
  + 'never pass through this publish door, so they are unaffected.';

/**
 * Does this authored string contain a complete `${…}` placeholder span?
 *
 * The boundary is placeholder-by-INTENT for the one convention the census
 * measured (`${NAME}` — shell/compose-style interpolation), judged as a
 * complete span rather than a token grammar:
 *
 *  - `${anything}` matches, whatever is inside the braces — a placeholder
 *    carrying a non-word character is still a placeholder attempt, and letting
 *    it through as "not a placeholder" is the `context-tokens.zod.ts` #5586
 *    lesson one surface over;
 *  - a bare `$VAR`, a brace pair without the dollar (`{name}`), and an
 *    unclosed `${` do NOT match — none of them is the convention authors were
 *    measured writing, and widening the refusal past the measured defect would
 *    trade a masked failure for false rejections of legitimate literals.
 */
export function containsUnresolvedPlaceholder(value: string): boolean {
  return /\$\{[^}]*\}/.test(value);
}

/**
 * Attach the #8336 placeholder refusal to a connection-material driver-config
 * string key.
 *
 * One shared check for every connection-material string key on the driver
 * schemas — the same single-mechanism construction as {@link credentialFreeUrl}
 * (#8082), so the policy cannot drift per driver or per key. Composes with
 * that check on the URL-bearing keys: `placeholderFree(credentialFreeUrl(…))`
 * judges both facts, and an input violating both reports both.
 */
export function placeholderFree<S extends z.ZodString>(schema: S, key: string) {
  return schema.superRefine((value, ctx) => {
    if (typeof value !== 'string') return;
    if (containsUnresolvedPlaceholder(value)) {
      ctx.addIssue({ code: 'custom', message: UNRESOLVED_PLACEHOLDER_REFUSED(key) });
    }
  });
}

/**
 * The #8336 placeholder refusal for a connection-material PASSTHROUGH slot —
 * mongo's `options`, a record handed to the MongoDB client verbatim.
 *
 * The deep walk exists because the passthrough is exactly where the refusal
 * would otherwise steer authors: refuse `${RS_NAME}` at `config.url` and the
 * green escape becomes `options: { replicaSet: '${RS_NAME}' }` — the same
 * one-syntax-over displacement #8078 measured for credentials. Every string
 * value in the record (nested objects and arrays included) reaches the client,
 * so every one is judged; non-string values carry no placeholder and pass
 * untouched. Each finding is reported at its own path so the author is pointed
 * at the exact entry, not at the record as a whole.
 */
export function placeholderFreeDeep<S extends z.ZodType>(schema: S, key: string) {
  return schema.superRefine((value, ctx) => {
    for (const path of unresolvedPlaceholderPaths(value)) {
      ctx.addIssue({
        code: 'custom',
        path,
        message: UNRESOLVED_PLACEHOLDER_REFUSED([key, ...path].join('.')),
      });
    }
  });
}

/** Paths of every string value under `value` carrying a `${…}` span. */
function unresolvedPlaceholderPaths(
  value: unknown,
  path: readonly (string | number)[] = [],
): (string | number)[][] {
  if (typeof value === 'string') {
    return containsUnresolvedPlaceholder(value) ? [[...path]] : [];
  }
  if (Array.isArray(value)) {
    return value.flatMap((entry, index) => unresolvedPlaceholderPaths(entry, [...path, index]));
  }
  if (value !== null && typeof value === 'object') {
    return Object.entries(value).flatMap(([k, v]) => unresolvedPlaceholderPaths(v, [...path, k]));
  }
  return [];
}

/**
 * A driver-config credential key, declared but UNWRITABLE (#7990).
 *
 * Same construction as `shared/retired-key.ts`'s `retiredKey()` — `z.never()`
 * emits as `{ "not": {} }`, so the authorable-surface ratchet reads the key as
 * `[RETIRED]` and `tsc` types it `never` — but hand-rolled here for the one
 * thing `retiredKey()` cannot carry: the `.meta({ format: 'password' })`
 * projection. The Studio connection form (objectui
 * `DatasourceResourcePage.tsx`) renders its SECRET input from exactly that
 * marker and routes the value to the top-level `secret` — the datasource
 * secret binder's door, not `config` — so the marker must survive the
 * refusal or the wizard loses the very input the refusal diverts authors to.
 * The parse and the form cannot disagree: they read one schema.
 */
export function refusedInlineCredentialKey(key: string, formTitle: string) {
  return z.never({ error: () => INLINE_CREDENTIAL_REFUSED(key) }).optional()
    .describe(
      "Set through the connection form's secret field or `external.credentialsRef` — "
      + 'encrypted into `sys_secret`, never stored in `config`. '
      + CODE_DEFINED_CREDENTIAL_ROUTE,
    )
    .meta({ title: formTitle, format: 'password' });
}

/** Options every driver-config JSON-Schema projection is built with. */
const TO_JSON_SCHEMA = {
  target: 'draft-2020-12',
  // The AUTHOR-facing shape: a key with a `.default()` is optional to write.
  io: 'input',
  // The memory driver's `persistence` accepts a custom adapter — an object of
  // functions, which has no JSON-Schema form. Emitting `{}` for it keeps the
  // connection form renderable instead of throwing at boot (#3746 hazard).
  unrepresentable: 'any',
} as const;

/**
 * Memoized JSON-Schema projection of a driver-config schema.
 *
 * One projection per schema, computed on first use and cached: this is what
 * `DriverDefinitionSchema.configSchema` publishes and what the Studio
 * connection form renders, so the form and the parse gate cannot describe
 * different shapes — they are the same zod object seen twice.
 */
export function driverConfigJsonSchema(schema: z.ZodType): () => Record<string, unknown> {
  let cached: Record<string, unknown> | undefined;
  return () => {
    if (cached === undefined) {
      cached = z.toJSONSchema(schema, TO_JSON_SCHEMA) as Record<string, unknown>;
    }
    return cached;
  };
}
