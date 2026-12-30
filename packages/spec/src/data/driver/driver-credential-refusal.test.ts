// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #7990 — inline credentials are refused across the driver-config family
 * (maintainer-ruled Option A, 2026-08-12: per-artefact contract closure).
 * #8082 — the same closure for URL-embedded credentials (`user:password@host`
 * in `config.url`), the one-syntax-over workaround #8078 measured and pinned
 * as a fact; that acceptance pin is INVERTED below, per the 2026-08-12 ruling.
 *
 * `sys_metadata.metadata` is reachable through the ordinary data API, and a
 * datasource is persisted whole — so a credential the schema ACCEPTS inline is
 * a credential stored in cleartext. Every pin here asserts BOTH directions the
 * ruling names:
 *
 *   1. the inline form is refused LOUDLY, with guidance naming the mechanisms
 *      that already exist (`sys_secret` via the datasource secret binder;
 *      `external.credentialsRef`) — never a bare `unrecognized_keys`;
 *   2. the ref-based and credential-free forms keep parsing BYTE-IDENTICALLY.
 *
 * Plus the projection contract that makes the refusal safe to ship: the Studio
 * connection form renders its SECRET input from the `format: 'password'`
 * marker in the driver's JSON-Schema projection and routes the value to the
 * top-level `secret` (the binder's door). The refused key must keep that
 * marker, or the wizard loses the very input the refusal diverts authors to.
 */

import { describe, expect, it } from 'vitest';

import { DatasourceSchema } from '../datasource.zod';
import {
  PASSTHROUGH_INLINE_CREDENTIAL_REFUSED,
  CREDENTIAL_URL_QUERY_PARAMS,
  urlCredentialQueryParams,
  urlUserinfoPassword,
  urlUserinfoUsername,
} from './common.zod';
import {
  getMongoConfigJsonSchema,
  MongoConfigSchema,
} from './mongo.zod';
import { getMysqlConfigJsonSchema, MysqlConfigSchema } from './mysql.zod';
import { getPostgresConfigJsonSchema, PostgresConfigSchema } from './postgres.zod';
import { getTursoConfigJsonSchema, TursoConfigSchema } from './turso.zod';

/** The family under the ruling: schema, its credential key, a minimal valid config. */
const FAMILY = [
  {
    driver: 'postgres',
    key: 'password',
    schema: PostgresConfigSchema,
    jsonSchema: getPostgresConfigJsonSchema,
    valid: { database: 'prod', host: 'db.internal', username: 'app' },
    formerAliases: ['passwd', 'pwd'],
  },
  {
    driver: 'mysql',
    key: 'password',
    schema: MysqlConfigSchema,
    jsonSchema: getMysqlConfigJsonSchema,
    valid: { database: 'prod', host: 'db.internal', username: 'app' },
    formerAliases: ['passwd', 'pwd'],
  },
  {
    driver: 'mongo',
    key: 'password',
    schema: MongoConfigSchema,
    jsonSchema: getMongoConfigJsonSchema,
    valid: { database: 'events', host: 'mongo.internal', username: 'svc' },
    formerAliases: ['passwd', 'pwd'],
  },
  {
    driver: 'turso',
    key: 'authToken',
    schema: TursoConfigSchema,
    jsonSchema: getTursoConfigJsonSchema,
    valid: { url: 'libsql://x.turso.io' },
    formerAliases: ['token', 'jwt', 'auth_token', 'authtoken'],
  },
] as const;

describe.each(FAMILY)('$driver — inline credential refusal', (f) => {
  it(`refuses an inline \`${f.key}\`, naming the key's replacement mechanisms`, () => {
    const result = f.schema.safeParse({ ...f.valid, [f.key]: 'hunter2' });
    expect(result.success).toBe(false);
    const issue = result.error!.issues.find((i) => i.path.join('.') === f.key);
    expect(issue, `refusal must be pathed at \`${f.key}\``).toBeDefined();
    // The ADR-named mechanisms, BY NAME — the message is the migration doc for
    // whoever hits it (very often an AI author).
    expect(issue!.message).toContain(`\`${f.key}\``);
    expect(issue!.message).toContain('external.credentialsRef');
    expect(issue!.message).toContain('sys_secret');
    expect(issue!.message).toContain('secret binder');
  });

  it('refuses a placeholder value exactly like a real one — the KEY is the sink', () => {
    // `${…}` placeholders are resolved by nothing (measured, #7990 census):
    // they were stored verbatim in `sys_metadata` and connected verbatim.
    const result = f.schema.safeParse({ ...f.valid, [f.key]: '${DB_PASSWORD}' });
    expect(result.success).toBe(false);
  });

  it.each([...f.formerAliases])(
    'former alias spelling `%s` carries the refusal directly (no two-step rename)',
    (alias) => {
      const result = f.schema.safeParse({ ...f.valid, [alias]: 'hunter2' });
      expect(result.success).toBe(false);
      const text = JSON.stringify(result.error!.issues);
      expect(text).toContain('external.credentialsRef');
      expect(text).toContain('sys_secret');
      // Never a rename hint onto the unwritable key — that is the
      // `triggerPhrase → triggerPhrases` two-step rejection.
      expect(text).not.toContain('Did you mean');
    },
  );

  it('accepts the credential-free config byte-identically (pin)', () => {
    const before = f.schema.safeParse(f.valid);
    expect(before.success, JSON.stringify(before.error?.issues)).toBe(true);
    // Parse twice — the output is a pure function of the input, and the parsed
    // value must carry no trace of the refused key.
    const again = f.schema.parse(f.valid);
    expect(again).toEqual(before.data);
    expect(Object.keys(again)).not.toContain(f.key);
  });

  it("keeps the connection form's secret input renderable: `format: 'password'` survives", () => {
    const json = f.jsonSchema() as {
      properties?: Record<string, { format?: string; not?: object }>;
    };
    const prop = json.properties?.[f.key];
    expect(prop, `projection must still declare \`${f.key}\``).toBeDefined();
    // Both halves of the dual role, pinned together: the wizard's marker …
    expect(prop!.format).toBe('password');
    // … and the refusal (z.never emits `{ not: {} }` — also what flags the key
    // `[RETIRED]` in the authorable-surface ratchet).
    expect(prop!.not).toEqual({});
  });
});

describe('DatasourceSchema — the refusal reaches the authored artefact', () => {
  it('re-paths the refusal under `config.<key>` for the author', () => {
    const result = DatasourceSchema.safeParse({
      name: 'prod',
      driver: 'postgres',
      config: { database: 'prod', password: 'hunter2' },
    });
    expect(result.success).toBe(false);
    const issue = result.error!.issues.find((i) => i.path.join('.') === 'config.password');
    expect(issue, 'issue must be re-pathed under config.password').toBeDefined();
    expect(issue!.message).toContain('external.credentialsRef');
  });

  it('still accepts the ref-based form byte-identically (pin)', () => {
    // The shape the refusal diverts to: secret in the store, opaque handle at
    // `external.credentialsRef` — exactly what the datasource secret binder
    // writes (`sys_secret:<id>`), on a federated datasource.
    const refBased = {
      name: 'warehouse',
      driver: 'postgres',
      schemaMode: 'external',
      config: { database: 'analytics', host: 'wh.internal', username: 'readonly' },
      external: {
        allowWrites: false,
        credentialsRef: 'sys_secret:01J9ZK4T2N',
      },
    } as const;
    const result = DatasourceSchema.safeParse(refBased);
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
    expect(result.data!.external?.credentialsRef).toBe('sys_secret:01J9ZK4T2N');
    // Byte-identical across parses — the refusal changed nothing on this path.
    expect(DatasourceSchema.parse(refBased)).toEqual(result.data);
  });

  it('query-parameter credentials are REFUSED at `config.url` too — at the authored artefact door', () => {
    // Same envelope note as the #8082 pin below: the zod issue's `code` and
    // re-pathed location are the whole envelope at this layer; the publish
    // door wraps every schema refusal uniformly (`422 INVALID_METADATA`).
    const result = DatasourceSchema.safeParse({
      name: 'turso-db',
      driver: 'turso',
      config: { url: 'libsql://x.turso.io?authToken=eyJhbGciOiJFZERTQSJ9.x.y' },
    });
    expect(result.success).toBe(false);
    const issue = result.error!.issues.find((i) => i.path.join('.') === 'config.url');
    expect(issue, 'refusal must be re-pathed at `config.url`').toBeDefined();
    expect(issue!.code).toBe('custom');
    expect(issue!.message).toContain('?authToken=');
    expect(issue!.message).toContain('external.credentialsRef');
  });

  it('embedded-in-URL credentials are REFUSED at `config.url` — the pin that once recorded them as accepted, inverted', () => {
    // This test used to pin the ACCEPTANCE of exactly this input as a measured
    // fact (#7990 open question). The 2026-08-12 #8082 ruling (Option A)
    // closed the door, so the pin inverts rather than disappears: same input,
    // opposite verdict, and the verdict's envelope is asserted as far as the
    // schema layer carries one — the zod issue's `code` and its re-pathed
    // location. (`status` does not exist at this layer: every schema refusal
    // is wrapped uniformly by the publish door — metadata-protocol's
    // `422 INVALID_METADATA`, whose `issues[]` carry these zod codes verbatim.)
    const result = DatasourceSchema.safeParse({
      name: 'legacy',
      driver: 'postgres',
      config: { url: 'postgresql://user:pass@db.example.com:5432/production' },
    });
    expect(result.success).toBe(false);
    const issue = result.error!.issues.find((i) => i.path.join('.') === 'config.url');
    expect(issue, 'refusal must be re-pathed at `config.url`').toBeDefined();
    expect(issue!.code).toBe('custom');
    // The migration doc for whoever hits it: the working mechanisms BY NAME …
    expect(issue!.message).toContain('external.credentialsRef');
    expect(issue!.message).toContain('sys_secret');
    expect(issue!.message).toContain('secret binder');
    // … the explicit runtime-DSN carve-out (maintainer ruling: say it, don't
    // imply it) …
    expect(issue!.message).toContain('OS_DATABASE_URL');
    expect(issue!.message).toContain('unaffected');
    // … and NO steering toward the broken `${…}` escape: the message may only
    // mention placeholders to say they do not work (#8078, measured).
    expect(issue!.message).toContain('resolved by nothing');
  });
});

/** The URL-bearing keys under the #8082 ruling: every driver with a `url`, plus turso's `syncUrl`. */
const URL_FAMILY = [
  {
    name: 'postgres url',
    schema: PostgresConfigSchema,
    key: 'url',
    make: (url: string) => ({ url }),
    sample: (userinfo: string) => `postgresql://${userinfo}db.example.com:5432/prod`,
  },
  {
    name: 'mysql url',
    schema: MysqlConfigSchema,
    key: 'url',
    make: (url: string) => ({ url }),
    sample: (userinfo: string) => `mysql://${userinfo}db.example.com:3306/prod`,
  },
  {
    name: 'mongo url',
    schema: MongoConfigSchema,
    key: 'url',
    make: (url: string) => ({ url }),
    sample: (userinfo: string) => `mongodb://${userinfo}mongo.example.com:27017/events`,
  },
  {
    name: 'turso url',
    schema: TursoConfigSchema,
    key: 'url',
    make: (url: string) => ({ url }),
    sample: (userinfo: string) => `libsql://${userinfo}x.turso.io`,
  },
  {
    name: 'turso syncUrl',
    schema: TursoConfigSchema,
    key: 'syncUrl',
    make: (syncUrl: string) => ({ url: 'file:./data/replica.db', syncUrl }),
    sample: (userinfo: string) => `libsql://${userinfo}x.turso.io`,
  },
] as const;

describe.each(URL_FAMILY)('$name — URL-embedded credential refusal', (f) => {
  const refusalAt = (config: Record<string, unknown>) => {
    const result = f.schema.safeParse(config);
    if (result.success) return undefined;
    return result.error.issues.find((i) => i.path.join('.') === f.key);
  };

  it('refuses `user:password@host`, naming the replacement mechanisms and the carve-out', () => {
    const issue = refusalAt(f.make(f.sample('svc:hunter2@')));
    expect(issue, `refusal must be pathed at \`${f.key}\``).toBeDefined();
    expect(issue!.code).toBe('custom');
    expect(issue!.message).toContain(`\`${f.key}\``);
    expect(issue!.message).toContain('external.credentialsRef');
    expect(issue!.message).toContain('sys_secret');
    expect(issue!.message).toContain('secret binder');
    // The refusal must not recommend the `${…}` placeholder escape — #8078
    // measured it resolves to nothing — and must state the runtime-DSN
    // carve-out rather than leaving it implied (both binding, #8082 ruling).
    expect(issue!.message).toContain('resolved by nothing');
    expect(issue!.message).toContain('OS_DATABASE_URL');
  });

  it('refuses a `${…}` placeholder password exactly like a real one — placeholders resolve to nothing', () => {
    expect(refusalAt(f.make(f.sample('svc:${DB_PASSWORD}@')))).toBeDefined();
  });

  it('refuses a percent-encoded password — encoding is not absence', () => {
    expect(refusalAt(f.make(f.sample('svc:p%40ssw%3Ard@')))).toBeDefined();
  });

  it('refuses a malformed double-`@` password WHOLE (the read-path redactor boundary, RFC 3986)', () => {
    expect(refusalAt(f.make(f.sample('svc:p@ss@')))).toBeDefined();
  });

  it('refuses userinfo in front of an IPv6 host, and accepts the same IPv6 host without one', () => {
    const scheme = f.sample('').split('://')[0];
    expect(refusalAt(f.make(`${scheme}://svc:hunter2@[2001:db8::1]:6543/prod`))).toBeDefined();
    // The bracket colons are host syntax, not a password boundary.
    expect(refusalAt(f.make(`${scheme}://[2001:db8::1]:6543/prod`))).toBeUndefined();
  });

  it('accepts a bare username (`user@host`) — `username` is a writable key, only the secret is refused', () => {
    const config = f.make(f.sample('svc@'));
    expect(refusalAt(config)).toBeUndefined();
    const parsed = f.schema.safeParse(config);
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
  });

  it('accepts the credential-free URL byte-identically (pin) — including the redacted round-trip shape', () => {
    // `user@host` is exactly what the #8126 read path serves for a legacy
    // stored `user:pass@host` row, and what the Studio edit form PUTs back:
    // this acceptance is what keeps "Save" on an untouched legacy row working.
    for (const userinfo of ['', 'svc@']) {
      const config = f.make(f.sample(userinfo));
      const before = f.schema.safeParse(config);
      expect(before.success, JSON.stringify(before.error?.issues)).toBe(true);
      expect(f.schema.parse(config)).toEqual(before.data);
    }
  });

  describe('a URL is judged after trimming its leading and trailing C0 control characters and spaces', () => {
    /** The userinfo refusal at `f.key` — other refusals at the same key (a driver's own URL grammar) are not this rule's. */
    const userinfoRefusalAt = (config: Record<string, unknown>) => {
      const result = f.schema.safeParse(config);
      if (result.success) return undefined;
      return result.error.issues.find(
        (i) => i.path.join('.') === f.key && i.message.includes('embeds a password in its userinfo'),
      );
    };
    const SURROUNDINGS: Array<[label: string, lead: string, trail: string]> = [
      ['a leading space', ' ', ''],
      ['a leading tab', String.fromCharCode(0x09), ''],
      ['a leading NUL', String.fromCharCode(0x00), ''],
      ['a trailing newline', '', String.fromCharCode(0x0a)],
      ['a leading space and a trailing carriage return', ' ', String.fromCharCode(0x0d)],
    ];

    it.each(SURROUNDINGS)('refuses `user:password@host` behind %s', (_label, lead, trail) => {
      expect(userinfoRefusalAt(f.make(`${lead}${f.sample('svc:hunter2@')}${trail}`))).toBeDefined();
    });

    it.each(SURROUNDINGS)('CONTROL: a bare username (`user@host`) behind %s carries no password and is not refused for one', (_label, lead, trail) => {
      expect(userinfoRefusalAt(f.make(`${lead}${f.sample('svc@')}${trail}`))).toBeUndefined();
    });

    // A URL parser also deletes every ASCII tab, LF and CR anywhere in it.
    const INSIDE: Array<[label: string, char: string]> = [
      ['a tab', String.fromCharCode(0x09)],
      ['a newline', String.fromCharCode(0x0a)],
      ['a carriage return', String.fromCharCode(0x0d)],
    ];
    /** `url` with `char` inserted after its scheme's first letter. */
    const insideScheme = (url: string, char: string) => `${url.slice(0, 1)}${char}${url.slice(1)}`;

    it.each(INSIDE)('refuses `user:password@host` with %s inside its scheme, and inside its password', (_label, char) => {
      expect(userinfoRefusalAt(f.make(insideScheme(f.sample('svc:hunter2@'), char)))).toBeDefined();
      expect(userinfoRefusalAt(f.make(f.sample(`svc:hun${char}ter2@`)))).toBeDefined();
    });

    it.each(INSIDE)('CONTROL: a bare username with %s inside the scheme, and a password of only that character, carry no password', (_label, char) => {
      expect(userinfoRefusalAt(f.make(insideScheme(f.sample('svc@'), char)))).toBeUndefined();
      expect(userinfoRefusalAt(f.make(f.sample(`svc:${char}@`)))).toBeUndefined();
    });
  });
});

/**
 * The query-parameter spelling of the same secret (#8337) — refused only where
 * a MEASURED client reads it: turso `url`/`syncUrl` `?authToken=`
 * (`@libsql/core@0.18.0` assigns it OVER the binder-injected token) and
 * postgres `url` `?password=` (`pg-connection-string@2.14.0` copies every
 * query parameter into the client config, winning over userinfo) and mysql
 * `url` `?password1=` / `?passwordSha1=`, with `?password=` as the plain
 * spelling of the same secret (what the client makes of each is pinned in
 * service-datasource's `mysql-url-query-credentials.test.ts`).
 */
const QUERY_FAMILY = [
  {
    name: 'turso url ?authToken=',
    schema: TursoConfigSchema,
    key: 'url',
    param: 'authToken',
    make: (url: string) => ({ url }),
    sample: (query: string) => `libsql://x.turso.io${query}`,
    benign: '?tls=1',
  },
  {
    name: 'turso syncUrl ?authToken=',
    schema: TursoConfigSchema,
    key: 'syncUrl',
    param: 'authToken',
    make: (syncUrl: string) => ({ url: 'file:./data/replica.db', syncUrl }),
    sample: (query: string) => `libsql://x.turso.io${query}`,
    benign: '?tls=1',
  },
  {
    name: 'postgres url ?password=',
    schema: PostgresConfigSchema,
    key: 'url',
    param: 'password',
    make: (url: string) => ({ url }),
    sample: (query: string) => `postgresql://svc@db.example.com:5432/prod${query}`,
    benign: '?sslmode=require&connect_timeout=10',
  },
  ...(['password', 'password1', 'passwordSha1'] as const).map((param) => ({
    name: `mysql url ?${param}=`,
    schema: MysqlConfigSchema,
    key: 'url',
    param,
    make: (url: string) => ({ url }),
    sample: (query: string) => `mysql://svc@db.example.com:3306/prod${query}`,
    benign: '?charset=utf8mb4&connectTimeout=10000',
  })),
] as const;

describe.each(QUERY_FAMILY)('$name — URL query-parameter credential refusal', (f) => {
  const refusalAt = (config: Record<string, unknown>) => {
    const result = f.schema.safeParse(config);
    if (result.success) return undefined;
    return result.error.issues.find((i) => i.path.join('.') === f.key);
  };

  it(`refuses \`?${f.param}=\`, naming the parameter, the mechanisms and the carve-out`, () => {
    const issue = refusalAt(f.make(f.sample(`?${f.param}=hunter2`)));
    expect(issue, `refusal must be pathed at \`${f.key}\``).toBeDefined();
    expect(issue!.code).toBe('custom');
    expect(issue!.message).toContain(`\`${f.key}\``);
    expect(issue!.message).toContain(`?${f.param}=`);
    expect(issue!.message).toContain('external.credentialsRef');
    expect(issue!.message).toContain('sys_secret');
    expect(issue!.message).toContain('secret binder');
    // Same binding constraints as the userinfo message (#8082 ruling): no
    // steering toward the broken `${…}` escape, and the runtime-DSN carve-out
    // stated rather than implied.
    expect(issue!.message).toContain('resolved by nothing');
    expect(issue!.message).toContain('OS_DATABASE_URL');
    expect(issue!.message).toContain('unaffected');
    // What the userinfo message must NOT be copied on: for the query form the
    // bound secret does not reliably win at connect (libsql assigns the URL
    // token over it, measured), so the message must not promise it does.
    expect(issue!.message).not.toContain('wins over');
  });

  it('refuses the parameter wherever it sits among benign ones', () => {
    expect(refusalAt(f.make(f.sample(`${f.benign}&${f.param}=hunter2`)))).toBeDefined();
    expect(refusalAt(f.make(f.sample(`?${f.param}=hunter2&${f.benign.slice(1)}`)))).toBeDefined();
  });

  it('refuses a percent-encoded spelling of the parameter name — encoding is not absence', () => {
    // `@libsql/core` percent-decodes query keys before matching (measured), so
    // an encoded spelling authenticates exactly like the plain one.
    const encoded = `%${f.param.charCodeAt(0).toString(16)}${f.param.slice(1)}`;
    expect(refusalAt(f.make(f.sample(`?${encoded}=hunter2`)))).toBeDefined();
  });

  it('refuses a case-variant spelling — the at-rest half is case-independent', () => {
    // No measured client reads the variant (libsql throws URL_PARAM_NOT_
    // SUPPORTED, pg leaves it an unread config key), so nothing that works is
    // refused — but the secret still landed cleartext in `sys_metadata`.
    expect(refusalAt(f.make(f.sample(`?${f.param.toUpperCase()}=hunter2`)))).toBeDefined();
  });

  it('refuses a `${…}` placeholder value exactly like a real one — placeholders resolve to nothing', () => {
    expect(refusalAt(f.make(f.sample(`?${f.param}=\${DB_TOKEN}`)))).toBeDefined();
  });

  it('refuses the parameter whose name holds a tab, newline or carriage return — a URL parser deletes them', () => {
    for (const code of [0x09, 0x0a, 0x0d]) {
      const char = String.fromCharCode(code);
      const name = `${f.param.slice(0, 2)}${char}${f.param.slice(2)}`;
      expect(refusalAt(f.make(f.sample(`?${name}=hunter2`))), JSON.stringify(name)).toBeDefined();
    }
  });

  it('CONTROL: a value of only tab and newline characters is empty once a URL parser deletes them', () => {
    expect(refusalAt(f.make(f.sample(`?${f.param}=${String.fromCharCode(0x09)}${String.fromCharCode(0x0a)}`)))).toBeUndefined();
  });

  it('accepts an EMPTY value — the query twin of `user:@host` carries no secret', () => {
    expect(refusalAt(f.make(f.sample(`?${f.param}=`)))).toBeUndefined();
  });

  it('accepts benign query parameters byte-identically (pin) — including the redacted round-trip shape', () => {
    // The parameter-absent URL is exactly what the #8337 read path serves for
    // a legacy stored `?authToken=` row, and what the Studio edit form PUTs
    // back: this acceptance keeps "Save" on an untouched legacy row working.
    for (const query of ['', f.benign]) {
      const config = f.make(f.sample(query));
      const before = f.schema.safeParse(config);
      expect(before.success, JSON.stringify(before.error?.issues)).toBe(true);
      expect(f.schema.parse(config)).toEqual(before.data);
    }
  });

  it('a fragment is not a query — `#…` content is read by nothing', () => {
    expect(refusalAt(f.make(f.sample(`#${f.param}=hunter2`)))).toBeUndefined();
  });
});

describe('the deliberately-absent entries — measured as NOT read, so not refused', () => {
  it('mongo `?password=` stays accepted: the mongodb driver takes credentials from userinfo only', () => {
    const result = MongoConfigSchema.safeParse({ url: 'mongodb://svc@mongo.example.com:27017/events?password=x' });
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
  });
});

describe('a secret with no binder slot is not refused — the refusal would name a remedy that does not exist', () => {
  it.each(['password2', 'password3'])('mysql `?%s=` stays accepted', (param) => {
    const result = MysqlConfigSchema.safeParse({ url: `mysql://svc@db.example.com:3306/prod?${param}=x` });
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
  });

  it.each([
    'proxyPassword=x', 'tlsCertificateKeyFilePassword=x', 'key=x', 'passphrase=x', 'pfx=x',
    'authMechanismProperties=AWS_SESSION_TOKEN:x',
  ])('mongodb `?%s` stays accepted', (pair) => {
    const result = MongoConfigSchema.safeParse({ url: `mongodb://svc@mongo.example.com:27017/events?${pair}` });
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
  });
});

describe('urlCredentialQueryParams — the shared value-level parse', () => {
  const TURSO = CREDENTIAL_URL_QUERY_PARAMS.turso;

  it('finds the declared parameter with a non-empty value, at any position, once', () => {
    expect(urlCredentialQueryParams('libsql://h?authToken=x', TURSO)).toEqual(['authToken']);
    expect(urlCredentialQueryParams('libsql://h?tls=1&authToken=x&a=1', TURSO)).toEqual(['authToken']);
    expect(urlCredentialQueryParams('libsql://h?authToken=x&authToken=y', TURSO)).toEqual(['authToken']);
    expect(urlCredentialQueryParams('libsql://h?tls=1', TURSO)).toEqual([]);
  });

  it('no `=`, or an empty value, carries no secret', () => {
    expect(urlCredentialQueryParams('libsql://h?authToken', TURSO)).toEqual([]);
    expect(urlCredentialQueryParams('libsql://h?authToken=', TURSO)).toEqual([]);
    expect(urlCredentialQueryParams('libsql://h?authToken=&tls=1', TURSO)).toEqual([]);
  });

  it('the key boundary is the FIRST `=` — a value containing `=` is still the same key', () => {
    expect(urlCredentialQueryParams('libsql://h?authToken=a=b', TURSO)).toEqual(['authToken']);
  });

  it('keys are percent-decoded and `+`-decoded before matching, as the measured clients decode them', () => {
    expect(urlCredentialQueryParams('libsql://h?auth%54oken=x', TURSO)).toEqual(['authToken']);
    // `auth+Token` decodes to `auth Token` — a different name, no match.
    expect(urlCredentialQueryParams('libsql://h?auth+Token=x', TURSO)).toEqual([]);
    // Malformed percent-encoding must not throw inside a parse; the raw
    // spelling cannot name the parameter, and the client throws on it anyway.
    expect(urlCredentialQueryParams('libsql://h?auth%zzoken=x', TURSO)).toEqual([]);
  });

  it('a pair is read with every ASCII tab, LF and CR deleted, as a URL parser deletes them — before percent-decoding', () => {
    const TAB = String.fromCharCode(0x09);
    const LF = String.fromCharCode(0x0a);
    const CR = String.fromCharCode(0x0d);
    expect(urlCredentialQueryParams(`libsql://h?auth${TAB}Token=x`, TURSO)).toEqual(['authToken']);
    expect(urlCredentialQueryParams(`libsql://h?tls=1&a${LF}uthToken=x`, TURSO)).toEqual(['authToken']);
    expect(urlCredentialQueryParams(`libsql://h?auth%5${CR}4oken=x`, TURSO)).toEqual(['authToken']);
    // CONTROL: a value of only such characters is empty once they are deleted.
    expect(urlCredentialQueryParams(`libsql://h?authToken=${TAB}${CR}${LF}`, TURSO)).toEqual([]);
  });

  it('names match case-insensitively (the at-rest rationale on CREDENTIAL_URL_QUERY_PARAMS)', () => {
    expect(urlCredentialQueryParams('libsql://h?AUTHTOKEN=x', TURSO)).toEqual(['authToken']);
    expect(urlCredentialQueryParams('libsql://h?authtoken=x', TURSO)).toEqual(['authToken']);
  });

  it('the query ends at the fragment, and a fragment-only `?` is fragment text', () => {
    expect(urlCredentialQueryParams('libsql://h?tls=1#authToken=x', TURSO)).toEqual([]);
    expect(urlCredentialQueryParams('libsql://h#f?authToken=x', TURSO)).toEqual([]);
    expect(urlCredentialQueryParams('libsql://h?authToken=x#frag', TURSO)).toEqual(['authToken']);
  });

  it('no authority required — libSQL `file:` URLs carry query parameters too', () => {
    expect(urlCredentialQueryParams('file:./data/db.sqlite?authToken=x', TURSO)).toEqual(['authToken']);
    expect(urlCredentialQueryParams(':memory:', TURSO)).toEqual([]);
  });

  it('an empty declared list judges nothing — a driver with no entry', () => {
    expect(urlCredentialQueryParams('mysql://h/db?password=x', [])).toEqual([]);
  });
});

describe('urlUserinfoPassword — the shared value-level parse', () => {
  it('judges the DSN forms real drivers take, which `new URL()` rejects or mangles', () => {
    // postgres/mongo multi-host DSNs are not WHATWG URLs; the detector must
    // judge them rather than fail open on a parse error.
    expect(urlUserinfoPassword('postgresql://u:p@h1:5432,h2:5432/db')).toBe('p');
    expect(urlUserinfoPassword('mongodb://u:p@a.example.com:27017,b.example.com:27017/db?replicaSet=rs0')).toBe('p');
    expect(urlUserinfoPassword('postgresql://h1:5432,h2:5432/db')).toBeUndefined();
  });

  it('scheme-relative URLs are judged too — the authority is the authority, named scheme or not', () => {
    expect(urlUserinfoPassword('//u:p@h/db')).toBe('p');
    expect(urlUserinfoPassword('//u@h/db')).toBeUndefined();
  });

  it('a URL is judged trimmed of its leading and trailing C0 control characters and spaces, as a URL parser reads it', () => {
    const TAB = String.fromCharCode(0x09);
    const LF = String.fromCharCode(0x0a);
    const NUL = String.fromCharCode(0x00);
    expect(urlUserinfoPassword(' mysql://u:p@h:3306/db')).toBe('p');
    expect(urlUserinfoPassword(`${TAB}postgresql://u:p@h/db`)).toBe('p');
    expect(urlUserinfoPassword(`${NUL}mongodb://u:p@h/db${LF}`)).toBe('p');
    expect(urlUserinfoPassword(' //u:p@h/db ')).toBe('p');
    // CONTROL: the same strings with no password, and a bare word, carry none.
    expect(urlUserinfoPassword(' mysql://u@h:3306/db')).toBeUndefined();
    expect(urlUserinfoPassword(`${TAB}postgresql://h/db${LF}`)).toBeUndefined();
    expect(urlUserinfoPassword(' a:b@c ')).toBeUndefined();
  });

  it('a URL is judged with every ASCII tab, LF and CR deleted, as a URL parser deletes them', () => {
    const TAB = String.fromCharCode(0x09);
    const LF = String.fromCharCode(0x0a);
    const CR = String.fromCharCode(0x0d);
    expect(urlUserinfoPassword(`postgre${TAB}sql://u:p@h/db`)).toBe('p');
    expect(urlUserinfoPassword(`postgresql:/${LF}/u:p@h/db`)).toBe('p');
    expect(urlUserinfoPassword(`postgresql://u:p${CR}w@h/db`)).toBe('pw');
    expect(urlUserinfoUsername(`mongodb://a${TAB}pp@h/db`)).toBe('app');
    // CONTROL: a password of only such characters is empty, and a bare username carries none.
    expect(urlUserinfoPassword(`postgresql://u:${TAB}@h/db`)).toBeUndefined();
    expect(urlUserinfoPassword(`postgre${TAB}sql://u@h/db`)).toBeUndefined();
  });

  it('userinfo ends at the LAST `@`, so a malformed literal-`@` password is caught whole', () => {
    // Mirrors the read-path redactor's boundary (`redactUrlPassword`, now in
    // this package's `data/datasource-credential-redaction.ts` — #8300): a URL
    // malformed in exactly the way that hides part of a password must not be
    // the case that goes unjudged.
    expect(urlUserinfoPassword('postgres://u:p@ss@host/db')).toBe('p@ss');
  });

  it('a colon or `@` in a path, query or fragment is never userinfo', () => {
    expect(urlUserinfoPassword('https://host/a:b@c')).toBeUndefined();
    expect(urlUserinfoPassword('https://host/p?to=a:b@c')).toBeUndefined();
    expect(urlUserinfoPassword('https://host/p#a:b@c')).toBeUndefined();
  });

  it('non-authority strings carry no userinfo: file paths, :memory:, bare words', () => {
    for (const value of ['file:./data/objectstack.db', ':memory:', 'public', 'a:b@c']) {
      expect(urlUserinfoPassword(value), value).toBeUndefined();
    }
  });

  it('only a NON-EMPTY password is credential material — `user@` and `user:@` carry no secret', () => {
    expect(urlUserinfoPassword('postgres://u@h/db')).toBeUndefined();
    expect(urlUserinfoPassword('postgres://u:@h/db')).toBeUndefined();
    expect(urlUserinfoPassword('postgres://:p@h/db')).toBe('p');
  });
});

describe('urlUserinfoUsername — the username half of the same grammar', () => {
  it('judges the multi-host DSN forms `new URL()` rejects — the reason this helper exists', () => {
    // `new URL('mongodb://app@h1:27017,h2:27017/app')` throws ERR_INVALID_URL
    // (measured in the filing); the accessor must judge it, not fail open.
    expect(urlUserinfoUsername('mongodb://app@h1:27017,h2:27017/app')).toBe('app');
    expect(urlUserinfoUsername('postgresql://u:p@h1:5432,h2:5432/db')).toBe('u');
  });

  it('a `user:pass@` URL is refused at publish but PARSED correctly here — stored legacy rows carry it', () => {
    // The publish door (`credentialFreeUrl`) refuses this shape; the accessor
    // still reads it, because #8155's URL-bearing legacy rows are exactly the
    // inputs the migration path must judge.
    expect(urlUserinfoPassword('mongodb://app:hunter2@h/db')).toBe('hunter2');
    expect(urlUserinfoUsername('mongodb://app:hunter2@h/db')).toBe('app');
  });

  it('an EMPTY username inside present userinfo is `""`, distinct from the `undefined` of no userinfo', () => {
    expect(urlUserinfoUsername('mongodb://:p@h/db')).toBe('');
    expect(urlUserinfoUsername('mongodb://h:27017/db')).toBeUndefined();
    expect(urlUserinfoUsername('postgres://:@h/db')).toBe('');
  });

  it('a bare username and a trailing-colon username both answer the username', () => {
    expect(urlUserinfoUsername('postgres://svc@h/db')).toBe('svc');
    // `user:@host` — what the read-path redaction of a legacy row round-trips as.
    expect(urlUserinfoUsername('postgres://svc:@h/db')).toBe('svc');
  });

  it('returns the RAW component — percent-encoding preserved for the caller to decode at use', () => {
    expect(urlUserinfoUsername('mongodb://app%40corp:x@h/db')).toBe('app%40corp');
    expect(urlUserinfoUsername('mongodb://app%40corp@h/db')).toBe('app%40corp');
  });

  it('username ends at the FIRST `:`; userinfo ends at the LAST `@` — same boundaries as the password half', () => {
    // Malformed literal `@` in the password must not change how much of the
    // userinfo is judged, on either half.
    expect(urlUserinfoUsername('postgres://u:p@ss@host/db')).toBe('u');
    // A `:` inside the password does not move the username split.
    expect(urlUserinfoUsername('postgres://u:p:q@h/db')).toBe('u');
  });

  it('a colon or `@` in a path, query or fragment is never userinfo', () => {
    expect(urlUserinfoUsername('https://host/a:b@c')).toBeUndefined();
    expect(urlUserinfoUsername('https://host/p?to=a:b@c')).toBeUndefined();
    expect(urlUserinfoUsername('https://host/p#a:b@c')).toBeUndefined();
  });

  it('non-authority strings carry no userinfo: file paths, :memory:, bare words', () => {
    for (const value of ['file:./data/objectstack.db', ':memory:', 'public', 'a:b@c']) {
      expect(urlUserinfoUsername(value), value).toBeUndefined();
    }
  });

  it('scheme-relative URLs are judged too', () => {
    expect(urlUserinfoUsername('//u:p@h/db')).toBe('u');
    expect(urlUserinfoUsername('//h/db')).toBeUndefined();
  });
});

/**
 * The passthrough spelling of the same secret (commit 24206416a) — the FOURTH: #7990
 * refused the top-level key, #8082 the URL userinfo, #8337 the URL query
 * parameter, and `options.auth.password` was the next syntax over. Measured on
 * mongodb@7.5.0 (the client `@objectstack/driver-mongodb` spreads
 * `config.options` into): the block is transformed into `MongoCredentials`, so
 * the passthrough password authenticated for real while sitting cleartext in
 * `sys_metadata`.
 *
 * Envelope note (same as the #8082 pin above): the zod issue's `code` and its
 * pathed location are the whole envelope at this layer — every schema refusal
 * is wrapped uniformly by the publish door (metadata-protocol's
 * `422 INVALID_METADATA`, whose `issues[]` carry these codes verbatim).
 */
describe('mongo options passthrough — credential refusal', () => {
  const VALID = { database: 'events', host: 'mongo.internal', username: 'svc' } as const;
  const refusalAt = (options: Record<string, unknown>) => {
    const result = MongoConfigSchema.safeParse({ ...VALID, options });
    if (result.success) return undefined;
    return result.error.issues.find((i) => i.path.join('.') === 'options.auth.password');
  };

  it('refuses a non-empty `auth.password`, naming the mechanisms — and the true precedence', () => {
    const issue = refusalAt({ auth: { username: 'app', password: 'hunter2' } });
    expect(issue, 'refusal must be pathed at `options.auth.password`').toBeDefined();
    expect(issue!.code).toBe('custom');
    expect(issue!.message).toContain('`options.auth.password`');
    expect(issue!.message).toContain('external.credentialsRef');
    expect(issue!.message).toContain('sys_secret');
    expect(issue!.message).toContain('secret binder');
    // Unlike #8337's query form, the "wins over" reassurance is TRUE here and
    // load-bearing: commit 90a12fb18's pin measures the bound secret outranking a
    // passthrough `auth` block at connect.
    expect(issue!.message).toContain('wins over');
  });

  it('refuses a `${…}` placeholder password exactly like a real one — and both doors report', () => {
    // A placeholder is a non-empty string, so the credential refusal fires;
    // `placeholderFreeDeep` (#8336) judges the same value independently. The
    // two `superRefine`s compose without changing each other's semantics —
    // the PM-mechanism assumption this pin verifies.
    const result = MongoConfigSchema.safeParse({
      ...VALID,
      options: { auth: { username: 'app', password: '${DB_PASSWORD}' } },
    });
    expect(result.success).toBe(false);
    const at = result.error!.issues.filter((i) => i.path.join('.') === 'options.auth.password');
    expect(at.length).toBe(2);
    const texts = at.map((i) => i.message).join('\n');
    // Pinned on what each refusal SAYS, not on a tracker id: the ids were
    // stripped from customer-facing refusal prose, so a text pin on them would
    // pin the thing that must not be there.
    expect(texts).toContain('is a credential and is not accepted in the driver-options passthrough');
    expect(texts).toContain('placeholder');
    expect(texts).not.toMatch(/#\d{3,5}\b/);
  });

  it('re-paths the refusal under `config.options.auth.password` on the authored artefact', () => {
    const result = DatasourceSchema.safeParse({
      name: 'events',
      driver: 'mongodb',
      config: { database: 'events', options: { auth: { username: 'app', password: 'hunter2' } } },
    });
    expect(result.success).toBe(false);
    const issue = result.error!.issues.find(
      (i) => i.path.join('.') === 'config.options.auth.password',
    );
    expect(issue, 'issue must be re-pathed under config.options.auth.password').toBeDefined();
    expect(issue!.message).toContain('external.credentialsRef');
  });

  it('`auth.username` alone is NOT credential material — stays accepted', () => {
    // The schema's question is "is a secret being persisted?", and a username
    // is not one. (The client separately refuses a username-only `auth` block
    // at construction — `credentials must be an object with 'username' and
    // 'password' properties`, measured — a loud connect-time failure that is
    // the client's own contract to enforce, not this door's.)
    expect(refusalAt({ auth: { username: 'app' } })).toBeUndefined();
  });

  it('an EMPTY `auth.password` carries no secret — the passthrough twin of `user:@host`', () => {
    expect(refusalAt({ auth: { username: 'app', password: '' } })).toBeUndefined();
  });

  it('a non-string `auth.password` is not a secret the client accepts — left to its loud validation', () => {
    // MongoCredentials validation refuses a non-string password at
    // construction (measured); refusing it here as credential material would
    // claim a secret where the client sees a type error.
    expect(refusalAt({ auth: { username: 'app', password: 42 } })).toBeUndefined();
  });

  it('accepts the legitimate passthrough byte-identically (pin) — replicaSet, tls, timeouts', () => {
    // The dispatch fence: the refusal must not break what the passthrough is
    // FOR. Includes the redacted round-trip shape (`auth` with only a
    // username) — what commit 24206416a's read path serves for an affected legacy row,
    // and what the Studio edit form PUTs back on an untouched "Save".
    for (const options of [
      { replicaSet: 'rs0', tls: true, connectTimeoutMS: 5000, serverSelectionTimeoutMS: 3000 },
      { auth: { username: 'app' }, replicaSet: 'rs0' },
    ]) {
      const config = { ...VALID, options };
      const before = MongoConfigSchema.safeParse(config);
      expect(before.success, JSON.stringify(before.error?.issues)).toBe(true);
      expect(MongoConfigSchema.parse(config)).toEqual(before.data);
      expect(before.data!.options).toEqual(options);
    }
  });
});

/**
 * The nested NAME mirror of the refusal above — the class the nested-position
 * finding closed. `options.auth.password` was refused while the byte-identical
 * secret one spelling over (`options.auth.token`) or one level over
 * (`options.pool.password`) was accepted in silence and sat cleartext in
 * `sys_metadata`. The walk now judges every credential SPELLING
 * (`CREDENTIAL_KEY_SPELLINGS` — the same one list the read redactor hides) at
 * every object depth of the passthrough, so publish-time refusal treats a
 * nested position identically to the top-level key it mirrors.
 *
 * Envelope note (same as the sibling pins): the zod issue's `code` and its
 * pathed location are the whole envelope at this layer.
 */
describe('mongo options passthrough — nested credential-SPELLED keys refused at any depth', () => {
  const VALID = { database: 'events', host: 'mongo.internal', username: 'svc' } as const;
  const refusalAt = (options: Record<string, unknown>, dotted: string) => {
    const result = MongoConfigSchema.safeParse({ ...VALID, options });
    if (result.success) return undefined;
    return result.error.issues.find((i) => i.path.join('.') === dotted);
  };

  it('refuses `auth.token` — the off-table position the read door also served cleartext', () => {
    const issue = refusalAt({ auth: { username: 'app', token: 'eyJhbGci.x.y' } }, 'options.auth.token');
    expect(issue, 'refusal must be pathed at `options.auth.token`').toBeDefined();
    expect(issue!.code).toBe('custom');
    expect(issue!.message).toContain('`options.auth.token`');
    expect(issue!.message).toContain('cleartext at rest');
    expect(issue!.message).toContain('external.credentialsRef');
    // The "wins over" reassurance is measured for `auth.password` ONLY (commit 90a12fb18)
    // — this message must not inherit it for a position nothing reads.
    expect(issue!.message).not.toContain('wins over');
  });

  it('refuses a credential spelling nested one level deeper than the measured table knows', () => {
    const issue = refusalAt({ pool: { password: 'hunter2' } }, 'options.pool.password');
    expect(issue).toBeDefined();
    expect(issue!.message).toContain('`options.pool.password`');
  });

  it('refuses a credential spelling at the record top level too — `options.password` mirrors `password`', () => {
    const issue = refusalAt({ password: 'hunter2' }, 'options.password');
    expect(issue).toBeDefined();
  });

  it('reports `auth.password` ONCE, with the measured message — the two walks do not double-report', () => {
    const result = MongoConfigSchema.safeParse({
      ...VALID,
      options: { auth: { username: 'app', password: 'hunter2' } },
    });
    expect(result.success).toBe(false);
    const at = result.error!.issues.filter((i) => i.path.join('.') === 'options.auth.password');
    expect(at.length).toBe(1);
    // The measured path keeps its own prescription — including the "wins over"
    // reassurance that is TRUE for this position (commit 90a12fb18).
    expect(at[0]!.message).toContain('wins over');
  });

  it("shares `auth.password`'s value boundaries: empty and non-string are not refused", () => {
    expect(refusalAt({ auth: { token: '' } }, 'options.auth.token')).toBeUndefined();
    expect(refusalAt({ auth: { token: 42 } }, 'options.auth.token')).toBeUndefined();
    // A name-hit OBJECT is a container, not a secret — its interior is walked.
    const inner = refusalAt({ token: { password: 'x' } }, 'options.token.password');
    expect(inner).toBeDefined();
  });

  it('does not refuse benign nested names, and arrays are off the walk (the shared boundary)', () => {
    for (const options of [
      { auth: { username: 'app' }, replicaSet: 'rs0' },
      { authMechanismProperties: { SERVICE_NAME: 'mongodb' } },
      // An object inside an ARRAY is off every walker on this surface — the
      // same structural line `valueAtPath`/`withoutPath` draw, which is what
      // keeps row-shaped data out of a config judgment.
      { hosts: [{ password: 'this-is-row-shaped-data-not-config' }] },
    ]) {
      const result = MongoConfigSchema.safeParse({ ...VALID, options });
      expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
    }
  });
});

/**
 * The contradictory pair "`external.credentialsRef` bound + a mongo
 * `config.url` naming no user" is refused at the datasource level (commit d491625c1) —
 * the "absence must be loud" half of commit 90a12fb18's injection. The binding is a silent
 * no-op at connect (`buildMongoAuth` injects only when the URL's userinfo
 * names a user, because `MongoClient` credentials need a username the URL must
 * supply and fabricating an empty one is a measured handshake failure), so the
 * config cannot work as written and the authoring door — the one place both
 * halves are visible at once — says so.
 *
 * Envelope note (same as the #8082 / commit 24206416a pins above): the zod issue's `code`
 * and its pathed location are the whole envelope at this layer — every schema
 * refusal is wrapped uniformly by the publish door (metadata-protocol's
 * `422 INVALID_METADATA`, whose `issues[]` carry these codes verbatim).
 */
describe('datasource — bound credentialsRef + user-less mongo url refused', () => {
  const BOUND = { credentialsRef: 'sys_secret:01J9ZK4T2N' } as const;
  const parse = (ds: Record<string, unknown>) => DatasourceSchema.safeParse(ds);
  const refusalOf = (ds: Record<string, unknown>) => {
    const result = parse(ds);
    if (result.success) return undefined;
    return result.error.issues.find(
      (i) => i.path.join('.') === 'config.url' && i.message.includes("the URL's own userinfo"),
    );
  };

  it('refuses the pair, pathed at `config.url`, naming BOTH fixes and prescribing neither', () => {
    const issue = refusalOf({
      name: 'events',
      driver: 'mongodb',
      config: { url: 'mongodb://db.internal:27017/app' },
      external: BOUND,
    });
    expect(issue, 'refusal must be pathed at `config.url`').toBeDefined();
    expect(issue!.code).toBe('custom');
    // Fence ③ — both valid authoring fixes are named, neither prescribed:
    // add the username to the URL, or drop the binding.
    expect(issue!.message).toContain('add the username');
    expect(issue!.message).toContain('mongodb://user@host/db');
    expect(issue!.message).toContain('remove the `external.credentialsRef` binding');
    // And the mechanism, so the author is told WHY the pair cannot work.
    expect(issue!.message).toContain('silent no-op');
  });

  it('judges a legacy `driver: mongo` row identically (alias-resolved, like the passthrough read-path redaction)', () => {
    const issue = refusalOf({
      name: 'events',
      driver: 'mongo',
      config: { url: 'mongodb://db.internal:27017/app' },
      external: BOUND,
    });
    expect(issue).toBeDefined();
  });

  it('a `mongodb+srv://` URL naming no user is the same silent no-op — refused', () => {
    const issue = refusalOf({
      name: 'events',
      driver: 'mongodb',
      config: { url: 'mongodb+srv://c0.example.net/app' },
      external: BOUND,
    });
    expect(issue).toBeDefined();
  });

  it('accepts the blessed shape byte-identically: bare-username URL + bound secret, what the stored-credential remedy prescribes', () => {
    const ds = {
      name: 'events',
      driver: 'mongodb',
      config: { url: 'mongodb://app@db.internal:27017/app' },
      external: { ...BOUND },
    };
    const result = parse(ds);
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
    expect(result.data!.config).toEqual(ds.config);
    expect(result.data!.external!.credentialsRef).toBe(BOUND.credentialsRef);
    // Multi-host too — the form `new URL()` cannot even parse (commit 90a12fb18).
    const multi = parse({
      ...ds,
      config: { url: 'mongodb://app@h1:27017,h2:27017/app' },
    });
    expect(multi.success, JSON.stringify(multi.error?.issues)).toBe(true);
  });

  it('accepts a user-less URL with NO binding — anonymous connect is a legal intent', () => {
    const result = parse({
      name: 'events',
      driver: 'mongodb',
      config: { url: 'mongodb://db.internal:27017/app' },
    });
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
  });

  it('fence ② — present-but-EMPTY userinfo is NOT this refusal (the client refuses those itself)', () => {
    // `urlUserinfoUsername` answers `''` (userinfo present), not `undefined`:
    // `MongoClient` throws `MongoParseError: URI contained empty userinfo
    // section` on these forms with or without a bound secret (measured on the
    // card), so the silent-no-op refusal deliberately does not claim them.
    for (const url of ['mongodb://@db.internal:27017/app', 'mongodb://:p@db.internal:27017/app']) {
      expect(urlUserinfoUsername(url)).toBe('');
      expect(refusalOf({
        name: 'events',
        driver: 'mongodb',
        config: { url },
        external: { ...BOUND },
      })).toBeUndefined();
    }
  });

  it('the COMPOSED branch belongs to the no-username arm, never this one — a composed config reports neither the user-less URL refusal nor a `config.url` path', () => {
    // With no `url` the discrete `username` is live and the factory
    // interpolates the bound secret into the URI it composes (the branch
    // beside commit 90a12fb18's DSN one), so a composed config that NAMES a
    // user has no contradictory pair at all …
    const named = parse({
      name: 'events',
      driver: 'mongodb',
      config: { database: 'events', host: 'mongo.internal', username: 'svc' },
      external: { ...BOUND },
    });
    expect(named.success, JSON.stringify(named.error?.issues)).toBe(true);
    // … and one that does not is judged by #9147's own message, with commit d491625c1's
    // URL prescription (which would name a fix this branch cannot take) kept
    // out. The two arms partition the input; they never both fire.
    const unnamed = parse({
      name: 'events',
      driver: 'mongodb',
      config: { database: 'events', host: 'mongo.internal' },
      external: { ...BOUND },
    });
    expect(unnamed.success).toBe(false);
    expect(unnamed.error!.issues.some((i) => i.message.includes("the URL's own userinfo"))).toBe(false);
    expect(unnamed.error!.issues.some((i) => i.path.join('.') === 'config.url')).toBe(false);
  });

  it('an empty-string `credentialsRef` is not a binding — mirrors the connect path\'s truthy check', () => {
    expect(refusalOf({
      name: 'events',
      driver: 'mongodb',
      config: { url: 'mongodb://db.internal:27017/app' },
      external: { credentialsRef: '' },
    })).toBeUndefined();
  });

  it('fence ① — the postgres arm is NOT assumed: a user-less pg DSN + binding stays accepted', () => {
    // Commit 096106522 measured pg injecting on a user-less DSN (`pg` sends a password
    // only when the server asks), so the mongo mechanism does not transfer;
    // the postgres equivalent is re-judged after commit 096106522, never inherited.
    const result = parse({
      name: 'warehouse',
      driver: 'postgres',
      config: { url: 'postgresql://db.internal:5432/analytics' },
      schemaMode: 'external',
      external: { ...BOUND },
    });
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
  });

  it('a non-string `url` is the config gate\'s finding, not this one', () => {
    const result = parse({
      name: 'events',
      driver: 'mongodb',
      config: { url: 42 },
      external: { ...BOUND },
    });
    expect(result.success).toBe(false);
    // The driver-config parse reports the type error at the same path; the
    // commit d491625c1's refusal stays silent rather than judging a value that has no
    // userinfo to read.
    expect(result.error!.issues.some((i) => i.message.includes("the URL's own userinfo"))).toBe(false);
  });

  it('composes with the options-passthrough credential refusal — one artefact, both findings, own paths', () => {
    // The PM-mechanism composition pin: the datasource-level commit d491625c1 refinement
    // and the config-level commit 24206416a `credentialFreeMongoOptions` judge the same
    // artefact independently — an input violating both reports both.
    const result = parse({
      name: 'events',
      driver: 'mongodb',
      config: {
        url: 'mongodb://db.internal:27017/app',
        options: { auth: { username: 'app', password: 'hunter2' } },
      },
      external: { ...BOUND },
    });
    expect(result.success).toBe(false);
    const paths = result.error!.issues.map((i) => i.path.join('.'));
    expect(paths).toContain('config.url');
    expect(paths).toContain('config.options.auth.password');
    expect(result.error!.issues.some((i) => i.message.includes("the URL's own userinfo"))).toBe(true);
    expect(result.error!.issues.some((i) => i.message.includes('not accepted in the driver-options passthrough'))).toBe(true);
  });

  it('an empty `config.url` is the COMPOSED branch, not this one — a live discrete username is not refused', () => {
    // The over-refusal #9147 corrected while redrawing this boundary. At
    // connect `buildMongoUrl` opens `if (explicit) return explicit;`, so an
    // empty `url` falls through and composes from the discrete fields — where
    // `username: 'svc'` makes the bound secret live. Judging it as a "url
    // naming no user" rejected, at publish, a datasource that connects
    // authenticated. The arms split on truthiness, as the factory does.
    const result = parse({
      name: 'events',
      driver: 'mongodb',
      config: { url: '', database: 'events', host: 'mongo.internal', username: 'svc' },
      external: { ...BOUND },
    });
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
  });

  it('composes with the URL userinfo refusal the other way: a password-bearing URL has a USER', () => {
    // `user:password@host` violates #8082, but its userinfo NAMES a user — so
    // this refusal correctly stays out and the author gets exactly the #8082
    // prescription (bind the secret), not a contradictory second message.
    const result = parse({
      name: 'events',
      driver: 'mongodb',
      config: { url: 'mongodb://app:hunter2@db.internal:27017/app' },
      external: { ...BOUND },
    });
    expect(result.success).toBe(false);
    expect(result.error!.issues.some((i) => i.message.includes('embeds a password in its userinfo'))).toBe(true);
    expect(result.error!.issues.some((i) => i.message.includes("the URL's own userinfo"))).toBe(false);
  });
});

/**
 * The COMPOSED-branch twin of the pair above (#9147) — `external.credentialsRef`
 * bound while the mongo `config` authors no `url` and names no `username`.
 *
 * Same silent discard, one branch over, and the branches were measured to agree
 * on this input before either was refused — so this inherits commit d491625c1's ruling
 * rather than re-opening it. What does NOT carry over is the remedy: with no
 * `url` the discrete `config.username` is the live field, so the fix is
 * `config.username`, and commit d491625c1's "add the username to the URL's userinfo" would
 * name a fix this branch cannot take.
 *
 * The mechanism, measured against `default-datasource-driver-factory.ts`: with
 * no `url`, `buildMongoUrl` composes the URI and the bound secret's only route
 * into it is the userinfo written beside a username (`const auth = user ? … :
 * ''`); `buildMongoAuth`, the DSN branch's route, returns early on `!url`. So a
 * falsy `username` leaves the secret with nowhere to go.
 *
 * Envelope note (same as the #8082 / commit 24206416a / commit d491625c1 pins above): the zod issue's
 * `code` and its pathed location are the whole envelope at this layer — every
 * schema refusal is wrapped uniformly by the publish door (metadata-protocol's
 * `422 INVALID_METADATA`, whose `issues[]` carry these codes verbatim).
 */
describe('datasource — bound credentialsRef + composed mongo config naming no username refused', () => {
  const BOUND = { credentialsRef: 'sys_secret:01J9ZK4T2N' } as const;
  /** The composed branch's minimum viable target — no `url`, so the URI is built. */
  const COMPOSED = { database: 'events', host: 'mongo.internal' } as const;
  const parse = (ds: Record<string, unknown>) => DatasourceSchema.safeParse(ds);
  const refusalOf = (ds: Record<string, unknown>) => {
    const result = parse(ds);
    if (result.success) return undefined;
    return result.error.issues.find(
      (i) => i.path.join('.') === 'config.username' && i.message.includes("add `username` to `config`"),
    );
  };

  // ── the newly-refused conjunction ─────────────────────────────────────────

  it('refuses the pair, pathed at `config.username`, naming BOTH fixes and prescribing neither', () => {
    const issue = refusalOf({
      name: 'events',
      driver: 'mongodb',
      config: { ...COMPOSED },
      external: { ...BOUND },
    });
    expect(issue, 'refusal must be pathed at `config.username`').toBeDefined();
    expect(issue!.code).toBe('custom');
    // Both valid authoring fixes named, neither prescribed.
    expect(issue!.message).toContain('add `username` to `config`');
    expect(issue!.message).toContain('remove the `external.credentialsRef` binding');
    // And the mechanism, so the author is told WHY the pair cannot work.
    expect(issue!.message).toContain('silent no-op');
    // The remedy that does NOT apply here must not be copied in: on this branch
    // there is no URL to put a userinfo in, and a refusal naming an
    // inapplicable fix is worse than no refusal (the pre-#4410
    // `belongsInConfig` defect, documented in datasource.zod.ts).
    expect(issue!.message).not.toContain('mongodb://user@host/db');
    expect(issue!.message).not.toContain('add the username to the URL');
  });

  it('judges a legacy `driver: mongo` row identically (alias-resolved, like the user-less URL arm and the passthrough read path)', () => {
    expect(refusalOf({
      name: 'events',
      driver: 'mongo',
      config: { ...COMPOSED },
      external: { ...BOUND },
    })).toBeDefined();
  });

  it('an EMPTY-STRING `username` is refused too — it is the same silent no-op, and the prescription must land somewhere enforced', () => {
    // Deliberate asymmetry with commit d491625c1's present-but-empty carve-out: there
    // `MongoClient` throws on the empty userinfo forms, so the shape is
    // already loud. Here nothing throws — `username: ''` is falsy at
    // `buildMongoUrl`'s `user ?` test, composes the same userinfo-free URI and
    // connects anonymously. Accepting it would leave this refusal prescribing
    // `config.username` while the platform still accepted the one spelling of
    // `config.username` that keeps the binding silent.
    expect(refusalOf({
      name: 'events',
      driver: 'mongodb',
      config: { ...COMPOSED, username: '' },
      external: { ...BOUND },
    })).toBeDefined();
  });

  it('an empty `config.url` routes HERE, not to the user-less URL arm — the arms split on the factory\'s own branch test', () => {
    const result = parse({
      name: 'events',
      driver: 'mongodb',
      config: { url: '', ...COMPOSED },
      external: { ...BOUND },
    });
    expect(result.success).toBe(false);
    expect(result.error!.issues.some((i) => i.message.includes("add `username` to `config`"))).toBe(true);
    expect(result.error!.issues.some((i) => i.message.includes("the URL's own userinfo"))).toBe(false);
  });

  // ── the fence: each single condition absent is still ACCEPTED ─────────────

  it('near-miss ① `url` present (naming a user) — the discrete `username` is superseded, nothing to refuse', () => {
    const ds = {
      name: 'events',
      driver: 'mongodb',
      config: { url: 'mongodb://app@db.internal:27017/app' },
      external: { ...BOUND },
    };
    const result = parse(ds);
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
    // Byte-identical across parses — this refusal changed nothing on this path.
    expect(DatasourceSchema.parse(ds)).toEqual(result.data);
  });

  it('near-miss ① `url` present naming NO user — exactly ONE refusal fires, and it is the user-less URL arm\'s', () => {
    // The arms partition the input: the author must never receive two messages
    // prescribing different fixes for one datasource.
    const result = parse({
      name: 'events',
      driver: 'mongodb',
      config: { url: 'mongodb://db.internal:27017/app' },
      external: { ...BOUND },
    });
    expect(result.success).toBe(false);
    expect(result.error!.issues.some((i) => i.message.includes("the URL's own userinfo"))).toBe(true);
    expect(result.error!.issues.some((i) => i.message.includes("add `username` to `config`"))).toBe(false);
  });

  it('near-miss ② a discrete `username` present — the branch where the bound secret is LIVE', () => {
    const ds = {
      name: 'events',
      driver: 'mongodb',
      config: { ...COMPOSED, username: 'svc' },
      external: { ...BOUND },
    };
    const result = parse(ds);
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
    expect(result.data!.config).toEqual(ds.config);
    expect(DatasourceSchema.parse(ds)).toEqual(result.data);
  });

  it('near-miss ③ no binding — a composed anonymous datasource is a legal intent', () => {
    const ds = { name: 'events', driver: 'mongodb', config: { ...COMPOSED } };
    const result = parse(ds);
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
    expect(DatasourceSchema.parse(ds)).toEqual(result.data);
  });

  it('near-miss ③ an empty-string `credentialsRef` is not a binding — mirrors the connect path\'s truthy check', () => {
    // `DatasourceConnectionService` resolves the ref under `if (credentialsRef)`,
    // so an empty ref binds nothing there and is not a binding here either.
    expect(refusalOf({
      name: 'events',
      driver: 'mongodb',
      config: { ...COMPOSED },
      external: { credentialsRef: '' },
    })).toBeUndefined();
  });

  it('fence — the postgres arm is NOT widened to: a composed pg config with no username + binding stays accepted', () => {
    // Commit 096106522 measured `pg` receiving the bound password regardless of the DSN
    // naming a user, so the mongo mechanism does not transfer to it on this
    // branch any more than it did on the URL branch.
    const result = parse({
      name: 'warehouse',
      driver: 'postgres',
      schemaMode: 'external',
      config: { database: 'analytics', host: 'wh.internal' },
      external: { ...BOUND, allowWrites: false },
    });
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
  });

  it('a non-string `username` is the config gate\'s finding, not this one', () => {
    const result = parse({
      name: 'events',
      driver: 'mongodb',
      config: { ...COMPOSED, username: 42 },
      external: { ...BOUND },
    });
    expect(result.success).toBe(false);
    // The driver-config parse reports the type error at the same path; this
    // refusal stays silent rather than judging a value with no branch to predict.
    expect(result.error!.issues.some((i) => i.path.join('.') === 'config.username')).toBe(true);
    expect(result.error!.issues.some((i) => i.message.includes("add `username` to `config`"))).toBe(false);
  });

  it('composes with the options-passthrough credential refusal — one artefact, both findings, own paths', () => {
    const result = parse({
      name: 'events',
      driver: 'mongodb',
      config: { ...COMPOSED, options: { auth: { username: 'app', password: 'hunter2' } } },
      external: { ...BOUND },
    });
    expect(result.success).toBe(false);
    const paths = result.error!.issues.map((i) => i.path.join('.'));
    expect(paths).toContain('config.username');
    expect(paths).toContain('config.options.auth.password');
    expect(result.error!.issues.some((i) => i.message.includes("add `username` to `config`"))).toBe(true);
    expect(result.error!.issues.some((i) => i.message.includes('not accepted in the driver-options passthrough'))).toBe(true);
  });
});

// A URL with a special scheme — `http`, `https`, `ws`, `wss`, `ftp`, in any
// letter case — is read for a password the way a URL parser reads it: its
// authority starts after the whole run of `/` and `\` that follows the scheme,
// however long, none included. Every other scheme keeps `scheme://` (or a
// scheme-relative `//`), and `file:` carries no userinfo. Judged at every
// URL-bearing driver key, turso `syncUrl` included.
const BS = String.fromCharCode(0x5c);
/** [form, the scheme and the run after it] — `s` is the scheme. */
const SPECIAL_SCHEME_FORMS: Array<[string, (s: string) => string]> = [
  ['no slash', (s) => `${s}:`],
  ['one slash', (s) => `${s}:/`],
  ['a backslash', (s) => `${s}:${BS}`],
  ['three slashes', (s) => `${s}:///`],
  ['a run of slashes and backslashes', (s) => `${s}:/${BS}/`],
  ['an uppercase scheme and no slash', (s) => `${s.toUpperCase()}:`],
  ['an uppercase scheme and three slashes', (s) => `${s.toUpperCase()}:///`],
];
const schemeLeadsOf = (schemes: readonly string[]) =>
  schemes.flatMap((scheme) => SPECIAL_SCHEME_FORMS.map(([form, lead]) => [`\`${scheme}:\` with ${form}`, lead(scheme)] as [string, string]));
const SPECIAL_SCHEME_LEADS = schemeLeadsOf(['http', 'https', 'ws', 'wss', 'ftp']);
const NO_AUTHORITY_LEADS = schemeLeadsOf(['file', 'postgresql', 'mysql', 'mongodb', 'libsql']).filter(([, lead]) => !lead.endsWith('///'));

describe.each(URL_FAMILY)('$name — a URL with a special scheme is read for a password the way a URL parser reads it, however many slashes follow the scheme', (f) => {
  /** The userinfo refusal at `f.key` — other refusals at the same key (a driver's own URL grammar) are not this rule's. */
  const userinfoRefusalAt = (config: Record<string, unknown>) => {
    const result = f.schema.safeParse(config);
    if (result.success) return undefined;
    return result.error.issues.find(
      (i) => i.path.join('.') === f.key && i.message.includes('embeds a password in its userinfo'),
    );
  };

  it.each(SPECIAL_SCHEME_LEADS)('refuses `user:password@host` after %s', (_label, lead) => {
    const issue = userinfoRefusalAt(f.make(`${lead}svc:hunter2@db.example.com/prod`));
    expect(issue, `refusal must be pathed at \`${f.key}\``).toBeDefined();
    expect(issue!.code).toBe('custom');
    expect(issue!.message).toContain('external.credentialsRef');
  });

  it.each(SPECIAL_SCHEME_LEADS)('CONTROL: a bare username after %s carries no password and is not refused for one', (_label, lead) => {
    expect(userinfoRefusalAt(f.make(`${lead}svc@db.example.com/prod`))).toBeUndefined();
    expect(userinfoRefusalAt(f.make(`${lead}db.example.com/prod/a:b@c`))).toBeUndefined();
  });

  it.each(NO_AUTHORITY_LEADS)('CONTROL: no authority without `//` after a scheme that is not special, or `file:` — %s', (_label, lead) => {
    expect(userinfoRefusalAt(f.make(`${lead}svc:hunter2@db.example.com/prod`))).toBeUndefined();
  });

  it('CONTROL: the `//` forms keep their reading — a password after `scheme://` or `//` is refused, an empty `scheme:///` authority holds none', () => {
    expect(userinfoRefusalAt(f.make(f.sample('svc:hunter2@')))).toBeDefined();
    expect(userinfoRefusalAt(f.make('//svc:hunter2@db.example.com/prod'))).toBeDefined();
    for (const scheme of ['file', 'postgresql', 'libsql']) {
      expect(userinfoRefusalAt(f.make(`${scheme}:///svc:hunter2@db.example.com/prod`)), scheme).toBeUndefined();
    }
  });
});

describe('the shared userinfo parse reads a special scheme\'s authority however many slashes follow the scheme', () => {
  it.each(SPECIAL_SCHEME_LEADS)('after %s: the password and the username are read', (_label, lead) => {
    expect(urlUserinfoPassword(`${lead}u:p@h/db`)).toBe('p');
    expect(urlUserinfoUsername(`${lead}u:p@h/db`)).toBe('u');
    expect(urlUserinfoUsername(`${lead}u@h/db`)).toBe('u');
    // CONTROL: no userinfo, and an `@` in the path, carry none.
    expect(urlUserinfoUsername(`${lead}h/db`)).toBeUndefined();
    expect(urlUserinfoUsername(`${lead}h/a:b@c`)).toBeUndefined();
  });

  it('after a special scheme the authority is read on the cleaned string, tab and newline characters deleted', () => {
    const TAB = String.fromCharCode(0x09);
    const LF = String.fromCharCode(0x0a);
    expect(urlUserinfoPassword(`ht${TAB}tps:u:p@h/db`)).toBe('p');
    expect(urlUserinfoPassword(` https:/${LF}/${BS}u:p@h/db`)).toBe('p');
  });

  it.each(NO_AUTHORITY_LEADS)('CONTROL: after %s there is no authority, so no userinfo', (_label, lead) => {
    expect(urlUserinfoUsername(`${lead}u:p@h/db`)).toBeUndefined();
  });
});

describe('mysql `?ssl=` — a private key in it is refused, the datasource `ssl` block is its slot', () => {
  const issuesOf = (value: string) => {
    const result = MysqlConfigSchema.safeParse({ url: `mysql://svc@db.example.com:3306/prod?charset=utf8mb4&ssl=${value}` });
    return result.success ? [] : result.error.issues;
  };
  const forms = (options: unknown): string[] => [JSON.stringify(options), encodeURIComponent(JSON.stringify(options))];

  it.each([
    [{ key: 'fixture-key' }],
    [{ KEY: 'fixture-key' }],
    [{ rejectUnauthorized: false, ca: 'fixture-ca', cert: 'fixture-cert', key: 'fixture-key' }],
    [{ key: 'fixture-key', passphrase: 'fixture-passphrase' }],
  ])('%j is refused at `url`, plain and percent-encoded, and the message names the block', (options) => {
    for (const value of forms(options)) {
      const issues = issuesOf(value);
      expect(issues.map((i) => [i.code, i.path.join('.')]), value).toEqual([['custom', 'url']]);
      expect(issues[0]!.message).toContain('`ssl: { enabled: true');
      expect(issues[0]!.message, 'the value is not echoed').not.toContain('fixture-');
    }
  });

  it('the value is read as the client reads it: an invalid or a truncated escape in it, a tab in the member name', () => {
    for (const value of [
      '%7B%22key%22%3A%22%FF%5Cnfixture-key%22%7D', '%7B%22key%22%3A%22%E4%B8%5Cnfixture-key%22%7D', '{"k\tey":"fixture-key"}',
      '[{"key":"fixture-key"}]',
    ]) {
      expect(issuesOf(value).map((i) => i.path.join('.')), value).toEqual(['url']);
    }
  });

  it('the parameter name is judged like every other one: any letter case, percent-encoded, at any position', () => {
    for (const name of ['SSL', '%73sl', 's\tsl']) {
      const url = `mysql://svc@db.example.com/prod?a=1&${name}={"key":"fixture-key"}&b=2`;
      expect(MysqlConfigSchema.safeParse({ url }).success, name).toBe(false);
    }
  });

  it.each([
    'Amazon%20RDS', 'true', 'false', '', '{}',
    ...forms({ rejectUnauthorized: false }),
    ...forms({ ca: 'fixture-ca', cert: 'fixture-cert' }),
    ...forms({ key: '' }),
    // The block has no slot for these two, so there is no place to send them to.
    ...forms({ passphrase: 'fixture-passphrase' }),
    ...forms({ pfx: 'fixture-bundle' }),
  ])('CONTROL: `?ssl=%s` stays accepted', (value) => {
    expect(issuesOf(value)).toEqual([]);
  });

  it('the block the message names is accepted beside the address', () => {
    const result = DatasourceSchema.safeParse({
      name: 'orders', driver: 'mysql', config: { url: 'mysql://svc@db.example.com:3306/prod' },
      ssl: { enabled: true, rejectUnauthorized: true, ca: PEM('CERTIFICATE'), cert: PEM('CERTIFICATE'), key: PEM('PRIVATE KEY') },
    });
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
  });
});

const PEM = (label: string) => `-----BEGIN ${label}-----\nZml4dHVyZQ==\n-----END ${label}-----\n`;

describe('an address no client can read because its login holds a reserved character as it is — refused on every driver', () => {
  const POSITIONS = [
    { name: 'postgres url', schema: PostgresConfigSchema, key: 'url', scheme: 'postgresql', make: (url: string) => ({ url }) },
    { name: 'mysql url', schema: MysqlConfigSchema, key: 'url', scheme: 'mysql', make: (url: string) => ({ url }) },
    { name: 'mongodb url', schema: MongoConfigSchema, key: 'url', scheme: 'mongodb', make: (url: string) => ({ url }) },
    { name: 'turso url', schema: TursoConfigSchema, key: 'url', scheme: 'libsql', make: (url: string) => ({ url }) },
    { name: 'turso syncUrl', schema: TursoConfigSchema, key: 'syncUrl', scheme: 'libsql', make: (url: string) => ({ url: 'file:./replica.db', syncUrl: url }) },
  ] as const;

  describe.each(POSITIONS)('$name', ({ schema, key, scheme, make }) => {
    const refusalsOf = (url: string) => {
      const result = schema.safeParse(make(url));
      return result.success ? [] : result.error.issues.filter((i) => i.path.join('.') === key);
    };

    it.each(['u:pa/ss@h/d', 'u:pa#ss@h/d', 'u:pa?ss@h/d', 'u:p:a/s@s@h/d'])('refuses `SCHEME://%s`', (tail) => {
      const refusal = refusalsOf(`${scheme}://${tail}`).find((i) => i.message.includes('percent-encoded'));
      expect(refusal?.code).toBe('custom');
      expect(refusal!.message).toContain('external.credentialsRef');
      expect(refusal!.message, 'the address is not echoed').not.toContain(tail);
    });

    it.each([
      'h/a:b@c', 'h:1234/a:b@c', 'h/d?x=a:b@c', '[::1]:1234/d?x=a@b', 'h', 'h/d', 'u@h/d',
    ])('CONTROL: `SCHEME://%s` is not refused as unreadable', (tail) => {
      expect(refusalsOf(`${scheme}://${tail}`).filter((i) => i.message.includes('percent-encoded'))).toEqual([]);
    });
  });

  it.each([
    [MysqlConfigSchema, 'mysql://h/a:b@c'],
    [MysqlConfigSchema, 'mysql://[::1]:3306/d?x=a@b'],
    [MongoConfigSchema, 'mongodb://h1:27017,h2:27017/d?x=a@b'],
    [TursoConfigSchema, 'https://host/a:b@c'],
    [TursoConfigSchema, 'file:./data/a:b/c@d.db'],
    [TursoConfigSchema, ':memory:'],
  ] as const)('CONTROL: a readable address parses to itself (%#)', (schema, url) => {
    expect((schema.parse({ url }) as { url: string }).url).toBe(url);
  });
});

describe('mongodb `options` — a secret with no binder slot stays writable', () => {
  it.each([
    [{ pfx: 'fixture-secret' }],
    [{ autoEncryption: { kmsProviders: { 'aws:one': { accessKeyId: 'a', secretAccessKey: 'fixture-secret' } } } }],
    [{ autoEncryption: { kmsProviders: { azure: { accessToken: 'fixture-secret' }, gcp: { accessToken: 'fixture-secret' } } } }],
    [{ autoEncryption: { proxyOptions: { proxyPassword: 'fixture-secret' } } }],
    [{ autoEncryption: { tlsOptions: { aws: { tlsCertificateKeyFilePassword: 'fixture-secret' } } } }],
  ])('%j', (options) => {
    const result = MongoConfigSchema.safeParse({ url: 'mongodb://svc@mongo.example.com:27017/events', options });
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
  });
});

describe('mongodb `options.auth.password` — the option name is judged in any letter case, as the client reads it', () => {
  const issuesOf = (options: unknown) =>
    MongoConfigSchema.safeParse({ url: 'mongodb://svc@mongo.example.com:27017/events', options }).error?.issues ?? [];
  const refusal = (at: string) => PASSTHROUGH_INLINE_CREDENTIAL_REFUSED(at);

  it.each(['auth', 'Auth', 'AUTH'])('`%s` is refused at the author\'s spelling, with the refusal of the position', (name) => {
    expect(issuesOf({ [name]: { username: 'svc', password: 'fixture-secret' } })
      .map((issue) => [issue.path, issue.message]))
      .toEqual([[['options', name, 'password'], refusal(`options.${name}.password`)]]);
  });

  it('one option in two spellings is refused at each', () => {
    expect(issuesOf({ auth: { password: 'fixture-secret' }, AUTH: { password: 'fixture-secret' } }).map((issue) => issue.path))
      .toEqual([['options', 'auth', 'password'], ['options', 'AUTH', 'password']]);
  });

  it('CONTROL: a username alone, and an option with no slot in another case, stay writable', () => {
    expect(issuesOf({ AUTH: { username: 'svc' } })).toEqual([]);
    expect(issuesOf({ PROXYPASSWORD: 'fixture-secret', AutoEncryption: { kmsProviders: { local: { key: 'fixture-secret' } } } }))
      .toEqual([]);
  });
});
