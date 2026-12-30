// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * MySQL / MariaDB driver configuration — the `config` slot of a `datasource`
 * whose `driver` resolves to `mysql` (`mysql2`).
 *
 * The driver id was offered by the connection form and buildable by the shared
 * factory long before #4410, but had no config shape at all in `packages/spec`
 * — postgres, mongo and memory each had one and mysql did not, so its `config`
 * was the one slot with neither a gate nor a documented shape.
 *
 * Every key here is read by `createDefaultDatasourceDriverFactory`
 * (→ `SqlDriver`, knex `mysql2`). Postgres-only knobs are deliberately absent:
 * `mysql2` has no `application_name` and no `statement_timeout`, so declaring
 * them would advertise settings the client drops.
 */

import { z } from 'zod';

import { lazySchema } from '../../shared/lazy-schema';
import { strictObject } from '../../shared/strict-object';
import {
  CREDENTIAL_URL_QUERY_PARAMS,
  credentialFreeUrl,
  driverConfigJsonSchema,
  DriverSslToggleSchema,
  INLINE_CREDENTIAL_REFUSED,
  placeholderFree,
  READ_ONLY_BELONGS_ON_DATASOURCE,
  refusedInlineCredentialKey,
  SCHEMA_MODE_BELONGS_ON_DATASOURCE,
  SqlAutoMigrateSchema,
  SSL_DETAIL_BELONGS_ON_DATASOURCE,
} from './common.zod';
import { urlSslSecretMembers } from './url-boundary';

/**
 * Refusal prescription for a private key inside the address's `ssl` parameter,
 * which `mysql2` reads as a JSON object of TLS options. It names the one slot a
 * private key has, `ssl.key` of the datasource. `passphrase` and `pfx` have no
 * slot, so an object holding only those stays writable, like the other
 * parameters `HIDDEN_URL_QUERY_PARAM_NAMES` hides on read. ⛔ The value is not
 * echoed.
 */
const URL_SSL_KEY_REFUSED =
  'the `ssl` parameter of this `url` holds a TLS private key (`key`). An address is stored as it is '
  + "written, so the key does not belong there: the datasource's own `ssl` block holds it. Leave the "
  + '`ssl` parameter out of the address and move its settings next to `driver`: '
  + '`ssl: { enabled: true, rejectUnauthorized: true, ca: …, cert: …, key: … }`, each certificate and the '
  + 'key as PEM text. The block has no slot for a `passphrase` or a `pfx` bundle: write the key without a '
  + 'passphrase, as PEM text. The Setup → Datasources form does not take a private key, so declare the '
  + "block in the datasource's definition. A profile name (`?ssl=Amazon%20RDS`) and an object without key "
  + 'material stay accepted in the address.';

export const MysqlConfigSchema = lazySchema(() => strictObject(
  {
    surface: "this mysql datasource's config",
    aliases: {
      hostname: 'host',
      server: 'host',
      dbname: 'database',
      db: 'database',
      schema: 'database',
      user: 'username',
      connectionstring: 'url',
      dsn: 'url',
      uri: 'url',
      sslmode: 'ssl',
      tls: 'ssl',
      usessl: 'ssl',
    },
    guidance: {
      // #7990 — former aliases of the now-unwritable `password` key; the
      // refusal is carried directly (see postgres.zod.ts for the reasoning).
      passwd: INLINE_CREDENTIAL_REFUSED('passwd'),
      pwd: INLINE_CREDENTIAL_REFUSED('pwd'),
      pool:
        '`pool` is not driver config — connection pooling is configured once for every driver in '
        + "the datasource's own `pool` block. Move it next to `driver`.",
      schemaMode: SCHEMA_MODE_BELONGS_ON_DATASOURCE,
      readOnly: READ_ONLY_BELONGS_ON_DATASOURCE,
      ca: SSL_DETAIL_BELONGS_ON_DATASOURCE,
      cert: SSL_DETAIL_BELONGS_ON_DATASOURCE,
      key: SSL_DETAIL_BELONGS_ON_DATASOURCE,
      rejectUnauthorized: SSL_DETAIL_BELONGS_ON_DATASOURCE,
      charset:
        '`charset` is not honoured: the factory builds the mysql2 connection from the keys listed '
        + 'here only. Put it in the `url` as a query parameter (`?charset=utf8mb4`) so the client '
        + 'actually receives it.',
    },
    history:
      'Until this shape was closed, nothing validated `datasource.config` at all — an unrecognised connection key '
      + 'was accepted in silence and the datasource then connected on the client defaults '
      + '(localhost:3306) rather than failing.',
  },
  {
  /**
   * Connection URI, passed to `mysql2` as-is when present. Credential-free by
   * contract since #8082: a `user:password@` userinfo is refused at publish
   * exactly like an inline `password` (#7990) — bind the secret
   * (`external.credentialsRef` / the connection form's secret field) and it is
   * injected at connect time. A bare username (`user@host`) stays writable.
   * The same closure covers the query string: `?password=`, `?password1=` and
   * `?passwordSha1=` are refused (see `CREDENTIAL_URL_QUERY_PARAMS` in
   * common.zod.ts); other parameters (`?charset=` and friends) stay writable.
   * `?ssl=` is judged by its value: a private key inside it is refused
   * ({@link URL_SSL_KEY_REFUSED}), everything else stays writable.
   * Placeholder-free since #8336: a `${…}` span anywhere in the value is
   * refused — placeholders in authored metadata are resolved by nothing.
   * Runtime-environment DSNs (`OS_DATABASE_URL`) never pass through this
   * schema and are unaffected.
   * Format: `mysql://[user@][host][:port]/[dbname][?params]`
   */
  url: placeholderFree(credentialFreeUrl(z.string(), 'url', CREDENTIAL_URL_QUERY_PARAMS.mysql), 'url')
    .superRefine((value, ctx) => {
      if (typeof value !== 'string' || !urlSslSecretMembers(value).includes('key')) return;
      ctx.addIssue({ code: 'custom', message: URL_SSL_KEY_REFUSED });
    })
    .optional()
    .describe('Connection URI (supersedes the discrete fields; must not embed a password — bind the secret instead)')
    .meta({ title: 'Connection URL' }),

  /** Hostname or IP address. Placeholder-free since #8336. */
  host: placeholderFree(z.string(), 'host').default('localhost')
    .describe('Host address').meta({ title: 'Host' }),

  /** Port number. */
  port: z.number().int().min(1).max(65535).default(3306).describe('Port number').meta({ title: 'Port' }),

  /** Database (schema) name. Required unless `url` carries it. Placeholder-free since #8336. */
  database: placeholderFree(z.string(), 'database').optional()
    .describe('Database name').meta({ title: 'Database' }),

  /** Authentication user. Passed to `mysql2` as `user`. Placeholder-free since #8336. */
  username: placeholderFree(z.string(), 'username').optional()
    .describe('Authentication user').meta({ title: 'User' }),

  /**
   * Authentication password — REFUSED inline since #7990 (see postgres.zod.ts:
   * declared-unwritable so `tsc`, the parse and the connection form's secret
   * input all stay wired to the secret binder / `external.credentialsRef`).
   */
  password: refusedInlineCredentialKey('password', 'Password'),

  /**
   * TLS on/off. `true` reaches `mysql2` as its own default TLS options
   * (`rejectUnauthorized: true`), not the bare boolean — mysql2 rejects a
   * boolean outright (commit d70428ae7). Certificates and verification live in the
   * datasource-level `ssl` block.
   */
  ssl: DriverSslToggleSchema.optional().meta({ title: 'Use SSL/TLS' }),

  /**
   * Lets `mysql2` ask the server for its public key when the connection has no
   * TLS, which a `caching_sha2_password` user (the default since MySQL 8) needs
   * there. Off unless declared: nothing proves that the key is the server's.
   */
  allowPublicKeyRetrieval: z.boolean().optional()
    .describe(
      'Let a `caching_sha2_password` user (the MySQL 8 default) sign in without TLS. '
      + 'Anyone on the network path can then read the password: prefer `ssl`.',
    )
    .meta({ title: 'Allow public key retrieval' }),

  /** Dev-only, loosen-only schema self-heal (#2186). */
  autoMigrate: SqlAutoMigrateSchema.optional().meta({ title: 'Auto-migrate schema' }),
})
  .describe('MySQL / MariaDB connection configuration')
  .superRefine((cfg, ctx) => {
    if (!cfg.url && !cfg.database) {
      ctx.addIssue({
        code: 'custom',
        path: ['database'],
        message:
          'A mysql datasource needs a connection target: set `database` (with `host`/`port`) or '
          + 'a full `url`. Neither was given, so the connection would fall back to the client '
          + 'defaults and silently open a different database than the one intended.',
      });
    }
  }));

export type MysqlConfig = z.input<typeof MysqlConfigSchema>;
/** Post-parse shape of {@link MysqlConfig} — defaults applied, transforms run (ADR-0122). */
export type MysqlConfigParsed = z.infer<typeof MysqlConfigSchema>;

/** JSON-Schema projection of {@link MysqlConfigSchema}, memoized. */
export const getMysqlConfigJsonSchema = driverConfigJsonSchema(MysqlConfigSchema);
