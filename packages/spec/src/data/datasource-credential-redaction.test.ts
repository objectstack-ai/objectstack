// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #8300 — the ONE definition of "what is a credential key", moved here from
 * `service-datasource`'s `datasource-config-redaction.ts` (PR #8126).
 *
 * ## The derivation pin — the security-drift guard
 *
 * The first describe block pins, per driver, the EXACT key set the
 * `service-datasource` original derived on the day of the move (byte-equal
 * arrays, insertion order included). #8300's whole reason to exist is that a
 * credential list duplicated across two doors drifts; the move is only safe if
 * the moved module derives what the original derived. Any change to this set —
 * a driver refusing a new key, an alias added or dropped — must be a
 * deliberate edit to this pin, made in the same PR that changes the
 * derivation's inputs, never an accident this test lets through.
 *
 * ## The write-door alignment pin
 *
 * `redactUrlPassword` (read half) and `urlUserinfoPassword` (write half,
 * `driver/common.zod.ts`, #8082) draw the same RFC 3986 userinfo boundaries by
 * design — the write door must refuse precisely the material the read door
 * redacts. While they lived in different packages that claim was comment-only;
 * now both are here, the property block below holds them aligned.
 */

import { describe, expect, it } from 'vitest';

import { z } from 'zod';

import {
  BUILTIN_DRIVER_IDS,
  CREDENTIAL_KEY_SPELLINGS,
  CREDENTIAL_URL_QUERY_PARAM_NAMES,
  HIDDEN_URL_QUERY_PARAM_NAMES,
  DRIVER_ID_ALIASES,
  getDriverConfigSchema,
  resolveDriverId,
  urlCredentialQueryParams,
  urlUserinfoPassword,
  urlUserinfoUsername,
  validateDriverConfig,
} from './driver/index';
import {
  passthroughSecretPaths,
  redactDatasourceConfig,
  redactUrlCredentialQueryParams,
  redactUrlCredentials,
  redactUrlPassword,
  redactableConfigKeys,
  refusedCredentialKeys,
  refusedCredentialPaths,
  refusedCredentialPathsOfSchema,
  refusedPassthroughSecretPaths,
} from './datasource-credential-redaction';

/** The pre-#8078 alias spellings — the hand-written half of the definition. */
const ALIASES = ['passwd', 'pwd', 'token', 'jwt', 'auth_token', 'authtoken'];

describe('derivation pin: the moved module derives EXACTLY what the service-datasource original derived', () => {
  it('z.never() derivation, per driver with a shipped contract', () => {
    expect(refusedCredentialKeys('postgres')).toEqual(['password']);
    expect(refusedCredentialKeys('mysql')).toEqual(['password']);
    expect(refusedCredentialKeys('mongodb')).toEqual(['password']);
    expect(refusedCredentialKeys('turso')).toEqual(['authToken']);
    // Credential-less drivers declare none, and must not acquire one by accident.
    expect(refusedCredentialKeys('sqlite')).toEqual([]);
    expect(refusedCredentialKeys('sqlite-wasm')).toEqual([]);
    expect(refusedCredentialKeys('memory')).toEqual([]);
    // No contract ⇒ no derived verdict (the fallback below covers the names).
    expect(refusedCredentialKeys('not-a-real-driver')).toEqual([]);
  });

  it('full redactable set, byte-equal per driver (the drift guard on the one credential-key definition)', () => {
    // These literals ARE the pin: they reproduce, key for key and in order,
    // what `service-datasource`'s `redactableConfigKeys` answered on
    // origin/main at the move. Changing them is changing the platform's
    // credential-redaction surface — do it deliberately, with the driver
    // contract change that motivates it, never as clean-up.
    // Every driver hides BOTH canonical spellings by name, whichever of them its
    // contract refuses, and so does a driver that ships no contract at all: the
    // registry is saying "nothing to check against", not "nothing to protect".
    const fallback = ['password', 'authToken', ...ALIASES];
    expect(redactableConfigKeys('postgres')).toEqual(fallback);
    expect(redactableConfigKeys('mysql')).toEqual(fallback);
    expect(redactableConfigKeys('mongodb')).toEqual(fallback);
    expect(redactableConfigKeys('turso')).toEqual([...fallback, 'encryptionKey']);
    expect(redactableConfigKeys('sqlite')).toEqual(fallback);
    expect(redactableConfigKeys('sqlite-wasm')).toEqual(fallback);
    expect(redactableConfigKeys('memory')).toEqual(fallback);
    expect(redactableConfigKeys('not-a-real-driver')).toEqual(fallback);
    // A non-string driver value cannot index the retired table, and
    // must not throw — a stored row's `driver` is whatever was stored.
    expect(redactableConfigKeys(undefined)).toEqual(fallback);
  });

  // #15680 (#14478 ruling B): a `retiredKey()` tombstone is ALSO a `z.never()`,
  // and it is not a credential. Until the duration renames landed, no driver
  // contract carried one, so "never ⇒ credential" held by accident of population
  // rather than by construction — and the first tombstone to arrive
  // (`TursoConfig.timeout` → `timeoutMs`) made the derivation answer that a
  // millisecond budget was a secret, which redacts a duration off the read path
  // and drags a non-credential name into the fallback list every unknown driver
  // is scrubbed by. Excluded by the `[REMOVED] ` prefix `retiredKey()` itself
  // stamps, so nothing here is a maintained list.
  it('a retiredKey() tombstone is NOT derived as a refused credential', () => {
    const tursoShape: any = (getDriverConfigSchema('turso') as any).shape;
    const shape = typeof tursoShape === 'function' ? tursoShape() : tursoShape;
    // The tombstone really is in the shape and really is a `z.never()` — without
    // this leg the assertion below would pass just as well on a key that had
    // been deleted outright, which is the silent strip the tombstone prevents.
    expect(Object.keys(shape)).toContain('timeout');
    expect(String(shape.timeout.description)).toMatch(/^\[REMOVED\] /);
    expect(refusedCredentialKeys('turso')).not.toContain('timeout');
    expect(redactableConfigKeys('turso')).not.toContain('timeout');
    // The credential beside it is untouched — the narrowing must not cost a
    // single real refusal, which is the only direction that could leak.
    expect(refusedCredentialKeys('turso')).toContain('authToken');
  });

  // #25050 — the one tombstone that IS a credential's value. `encryptionKey`
  // retired, so the derivation excludes it like `timeout`; a row stored before
  // the retirement may still hold the key the author typed, and the retired
  // list keeps it off the read path. Without that list this test goes red on
  // the last two assertions: nothing else names the key for turso.
  it('a RETIRED credential tombstone (turso encryptionKey) is excluded from the derivation, yet still redacted', () => {
    const tursoShape: any = (getDriverConfigSchema('turso') as any).shape;
    const shape = typeof tursoShape === 'function' ? tursoShape() : tursoShape;
    expect(String(shape.encryptionKey.description)).toMatch(/^\[REMOVED\] /);
    expect(refusedCredentialKeys('turso')).not.toContain('encryptionKey');
    expect(redactableConfigKeys('turso')).toContain('encryptionKey');
    expect(redactableConfigKeys('libsql')).toContain('encryptionKey');

    const stored = { url: 'libsql://db.turso.io', encryptionKey: 'stored-retired-key-25050', concurrency: 4 };
    const { config, redactedKeys } = redactDatasourceConfig('turso', stored);
    expect(config).toEqual({ url: 'libsql://db.turso.io', concurrency: 4 });
    expect(redactedKeys).toEqual(['encryptionKey']);
    expect(JSON.stringify(config)).not.toContain('stored-retired-key-25050');
  });

  it('the exclusion is negative, so an UNMARKED z.never() is still a credential', () => {
    // Fail-safe direction. A future credential slot whose author forgets
    // `refusedInlineCredentialKey`'s marker must still be scrubbed; only a key
    // that has explicitly declared itself retired may drop out. Constructed,
    // because no builtin driver ships a bare `z.never()` today.
    const unmarked = z.object({ apiSecret: z.never().optional(), url: z.string() });
    expect(refusedCredentialPathsOfSchema(unmarked)).toEqual([['apiSecret']]);

    const tombstoned = z.object({
      legacyKey: z.never().optional().describe('[REMOVED] `legacyKey` was renamed to `legacyKeyMs`.'),
      url: z.string(),
    });
    expect(refusedCredentialPathsOfSchema(tombstoned)).toEqual([]);
  });

  it('every z.never() key across every builtin driver is covered by the unknown-driver fallback', () => {
    // Guards the one hand-written canonical list: if a driver refuses a NEW
    // credential key, the fallback used for contract-less drivers must learn
    // it too, or an unknown driver's config would serve that spelling in
    // cleartext. Same invariant the service-datasource suite pins through the
    // re-export — held here at the source as well, so it cannot be lost to a
    // consumer-side test reshuffle.
    const declared = new Set<string>();
    for (const id of BUILTIN_DRIVER_IDS as readonly string[]) {
      for (const key of refusedCredentialKeys(id)) declared.add(key);
    }
    expect(declared.size).toBeGreaterThan(0);
    const fallback = new Set(redactableConfigKeys('a-driver-with-no-contract'));
    for (const key of declared) expect(fallback.has(key)).toBe(true);
  });
});

describe('redactDatasourceConfig — the read-path scrub, at its new home', () => {
  it('drops stored credential keys and rewrites URL-embedded passwords, naming both', () => {
    const { config, redactedKeys } = redactDatasourceConfig('postgres', {
      host: 'db.internal',
      database: 'app',
      username: 'admin',
      password: 'hunter2',
      url: 'postgresql://admin:hunter2@db.internal:5432/app',
    });
    expect(config).toEqual({
      host: 'db.internal',
      database: 'app',
      username: 'admin',
      url: 'postgresql://admin@db.internal:5432/app',
    });
    expect(redactedKeys).toEqual(['password', 'url']);
  });

  it('is pure — the stored record object is never mutated', () => {
    const stored = { host: 'h', password: 'hunter2' };
    const { config } = redactDatasourceConfig('postgres', stored);
    expect(stored).toEqual({ host: 'h', password: 'hunter2' });
    expect(config).not.toBe(stored);
  });

  it('a clean config answers redactedKeys: [] — "ran, nothing to hide", not an absence', () => {
    const { config, redactedKeys } = redactDatasourceConfig('postgres', {
      host: 'h',
      database: 'd',
    });
    expect(config).toEqual({ host: 'h', database: 'd' });
    expect(redactedKeys).toEqual([]);
  });

  it('a driver with no shipped contract still has its canonical credentials hidden', () => {
    expect(getDriverConfigSchema('not-a-real-driver')).toBeUndefined();
    const { config, redactedKeys } = redactDatasourceConfig('not-a-real-driver', {
      host: 'h',
      password: 'hunter2',
      authToken: 'jwt',
    });
    expect(config).toEqual({ host: 'h' });
    expect(redactedKeys).toEqual(['authToken', 'password']);
  });
});

describe('write-door alignment: redactUrlPassword removes exactly what urlUserinfoPassword refuses', () => {
  const CARRYING = [
    'postgresql://admin:hunter2@db:5432/app',
    'mongodb://u:p@a.example.com:27017/db?replicaSet=rs0',
    'postgres://u:p@ss@host/db', // malformed literal `@` — judged whole on both sides
    'mysql://u:p@h1:3306,h2:3306/db', // multi-host DSN WHATWG parsing mangles
  ];
  const CREDENTIAL_FREE = [
    'postgresql://admin@db:5432/app',
    'postgresql://db:5432/app',
    'libsql://my-db.turso.io',
    'file:./data/objectstack.db',
    ':memory:',
    'https://host/a:b@c',
    'a:b@c',
  ];

  it('the redacted form of a credential-carrying URL is exactly what the write door accepts', () => {
    for (const url of CARRYING) {
      expect(urlUserinfoPassword(url)).toBeDefined();
      const redacted = redactUrlPassword(url);
      expect(redacted).not.toBe(url);
      // The property #8126 depends on for the legacy-row round trip: the READ
      // door's output must pass the WRITE door, or every untouched "Save"
      // on a legacy row 400s.
      expect(urlUserinfoPassword(redacted)).toBeUndefined();
    }
  });

  it('a URL the write door accepts comes back from the read door byte-for-byte', () => {
    for (const url of CREDENTIAL_FREE) {
      expect(urlUserinfoPassword(url)).toBeUndefined();
      expect(redactUrlPassword(url)).toBe(url);
    }
  });

  it('redaction preserves the USERNAME byte-for-byte — the username half of the same alignment', () => {
    // `urlUserinfoUsername` shares the password half's boundary parse by
    // construction; this pins the redactor to the same grammar from the other
    // side: stripping the password must never move or rewrite the username the
    // commit 90a12fb18's injection path will read off the redacted/stored row.
    for (const url of [...CARRYING, ...CREDENTIAL_FREE]) {
      expect(urlUserinfoUsername(redactUrlPassword(url)), url).toBe(urlUserinfoUsername(url));
    }
  });
});

describe('the datasource read rewrites a URL\'s userinfo password exactly where the write door judges it', () => {
  const TAB = String.fromCharCode(0x09);
  const LF = String.fromCharCode(0x0a);
  const CR = String.fromCharCode(0x0d);
  const NUL = String.fromCharCode(0x00);

  // [stored, served]: the URL is judged trimmed of its leading and trailing C0
  // control characters and spaces, as a URL parser reads it, and the password
  // is removed at that trimmed position — every other character, the
  // surrounding ones included, is served byte for byte.
  const TRIMMED: Array<[string, string]> = [
    [' mysql://svc:hunter2@db:3306/app', ' mysql://svc@db:3306/app'],
    [`${TAB}postgresql://svc:hunter2@db:5432/app`, `${TAB}postgresql://svc@db:5432/app`],
    [`${NUL}mongodb://svc:hunter2@db:27017/app${LF}`, `${NUL}mongodb://svc@db:27017/app${LF}`],
    [` postgres://svc:p@ss@host/db${CR}`, ` postgres://svc@host/db${CR}`],
  ];
  // [stored, served]: the write door's own userinfo boundaries — a
  // scheme-relative authority, and a userinfo that ends at the LAST `@` of the
  // authority whatever precedes its first `:`.
  const BOUNDARIES: Array<[string, string]> = [
    ['//svc:hunter2@db:5432/app', '//svc@db:5432/app'],
    [' //svc:hunter2@db:5432/app', ' //svc@db:5432/app'],
    ['postgres://svc@corp:hunter2@db:5432/app', 'postgres://svc@corp@db:5432/app'],
  ];

  it.each([...TRIMMED, ...BOUNDARIES])('%j is served as %j, which the write door accepts', (stored, served) => {
    expect(urlUserinfoPassword(stored), 'the write door refuses the stored URL').toBeDefined();
    expect(redactUrlPassword(stored)).toBe(served);
    expect(urlUserinfoPassword(served), 'the served URL passes the write door').toBeUndefined();
    expect(urlUserinfoUsername(served), 'the username is kept').toBe(urlUserinfoUsername(stored));
  });

  it.each([
    ' mysql://svc@db:3306/app',
    `${TAB}postgresql://db:5432/app${LF}`,
    ' //svc@db/app',
    ' a:b@c ',
    ` https://host/a:b@c${CR}`,
  ])('CONTROL: %j holds no password, passes the write door, and is served byte for byte', (url) => {
    expect(urlUserinfoPassword(url)).toBeUndefined();
    expect(redactUrlPassword(url)).toBe(url);
  });

  // [stored, served]: every ASCII tab, LF and CR is deleted before the URL is
  // judged, as a URL parser deletes them; the password is removed at the
  // matching offsets of the authored string, and every other character —
  // the deleted ones outside the password included — is served as stored.
  const CLEANED: Array<[string, string]> = [
    [`postgre${TAB}sql://svc:hunter2@db:5432/app`, `postgre${TAB}sql://svc@db:5432/app`],
    [`postgresql:/${LF}/svc:hunter2@db:5432/app`, `postgresql:/${LF}/svc@db:5432/app`],
    [`postgresql://s${CR}vc:hun${TAB}ter2@db:5432/app`, `postgresql://s${CR}vc@db:5432/app`],
  ];

  it.each(CLEANED)('%j is served as %j, which the write door accepts', (stored, served) => {
    expect(urlUserinfoPassword(stored), 'the write door refuses the stored URL').toBeDefined();
    expect(redactUrlPassword(stored)).toBe(served);
    expect(urlUserinfoPassword(served), 'the served URL passes the write door').toBeUndefined();
    expect(urlUserinfoUsername(served), 'the username is kept').toBe(urlUserinfoUsername(stored));
  });

  it('a credential query parameter whose name holds a tab or newline is removed whole, the rest of the query as stored', () => {
    for (const char of [TAB, LF, CR]) {
      const stored = `postgresql://svc@db:5432/app?sslmode=require&pass${char}word=hunter2&connect_timeout=10`;
      expect(urlCredentialQueryParams(stored, CREDENTIAL_URL_QUERY_PARAM_NAMES)).toEqual(['password']);
      const served = redactUrlCredentials(stored);
      expect(served).toBe('postgresql://svc@db:5432/app?sslmode=require&connect_timeout=10');
      expect(urlCredentialQueryParams(served, CREDENTIAL_URL_QUERY_PARAM_NAMES)).toEqual([]);
    }
  });

  it.each([
    `postgre${TAB}sql://svc@db:5432/app`,
    `postgresql://svc:${TAB}@db:5432/app?ssl${LF}mode=require`,
  ])('CONTROL: %j holds no credential once cleaned and keeps its query', (url) => {
    expect(urlUserinfoPassword(url)).toBeUndefined();
    expect(urlCredentialQueryParams(url, CREDENTIAL_URL_QUERY_PARAM_NAMES)).toEqual([]);
    expect(redactUrlCredentialQueryParams(url)).toBe(url);
  });

  it('redactDatasourceConfig serves a stored URL behind surrounding whitespace with its password removed, naming `url`', () => {
    const { config, redactedKeys } = redactDatasourceConfig('mysql', { url: ' mysql://svc:hunter2@db:3306/app' });
    expect(config).toEqual({ url: ' mysql://svc@db:3306/app' });
    expect(redactedKeys).toEqual(['url']);
  });
});

describe('redactUrlCredentialQueryParams — the read half: a credential query parameter is never served back', () => {
  it('strips the credential pair whole and serves the parameter-absent shape', () => {
    expect(redactUrlCredentialQueryParams('libsql://x.turso.io?authToken=eyJhbGci.x.y'))
      .toBe('libsql://x.turso.io');
    expect(redactUrlCredentialQueryParams('postgresql://svc@db:5432/app?password=hunter2'))
      .toBe('postgresql://svc@db:5432/app');
  });

  it('preserves benign parameters, their order, and the fragment byte-for-byte', () => {
    expect(redactUrlCredentialQueryParams('libsql://h?tls=1&authToken=x&a=b%20c#frag'))
      .toBe('libsql://h?tls=1&a=b%20c#frag');
    expect(redactUrlCredentialQueryParams('postgresql://db/app?sslmode=require&password=x&connect_timeout=10'))
      .toBe('postgresql://db/app?sslmode=require&connect_timeout=10');
  });

  it('strips the spellings the write door refuses: percent-encoded and case variants', () => {
    expect(redactUrlCredentialQueryParams('libsql://h?auth%54oken=x')).toBe('libsql://h');
    expect(redactUrlCredentialQueryParams('libsql://h?AUTHTOKEN=x')).toBe('libsql://h');
  });

  it('an empty value carries no secret and is left in place — the query twin of `user:@host`', () => {
    for (const url of ['libsql://h?authToken=', 'libsql://h?authToken', 'libsql://h?tls=1', 'libsql://h', ':memory:']) {
      expect(redactUrlCredentialQueryParams(url)).toBe(url);
    }
  });

  it('is name-based and driver-independent — a `?password=` in ANY served string is a leak', () => {
    // The write door refuses only what a measured client reads (mongodb has no
    // `password` option), but the read door strips it anyway: the same
    // asymmetry the module documents for unknown drivers' inline keys.
    expect(redactUrlCredentialQueryParams('mongodb://svc@db:27017/app?password=x'))
      .toBe('mongodb://svc@db:27017/app');
  });

  it.each([
    ['mysql', 'password'], ['mysql', 'password1'], ['mysql', 'passwordSha1'], ['mysql', 'password2'], ['mysql', 'password3'],
    ['mongodb', 'proxyPassword'], ['mongodb', 'tlsCertificateKeyFilePassword'], ['mongodb', 'key'], ['mongodb', 'passphrase'],
    ['mongodb', 'pfx'],
  ])('%s: a stored `?%s=` is not served, in any letter case, and the rest of the query is', (driver, param) => {
    for (const name of [param, param.toLowerCase()]) {
      expect(redactDatasourceConfig(driver, { url: `${driver}://svc@db/app?a=1&${name}=x&b=2` }))
        .toEqual({ config: { url: `${driver}://svc@db/app?a=1&b=2` }, redactedKeys: ['url'], redactedPaths: [['url']] });
    }
  });

  it('mongodb: `authMechanismProperties` is hidden when its list holds the session token, and served otherwise', () => {
    const url = (list: string) => `mongodb://svc@db/app?authMechanismProperties=${list}&w=1`;
    for (const list of ['AWS_SESSION_TOKEN:x', 'SERVICE_NAME:s,AWS_SESSION_TOKEN:x', 'SERVICE_NAME%3As%2CAWS_SESSION_TOKEN%3Ax']) {
      expect(redactUrlCredentials(url(list)), list).toBe('mongodb://svc@db/app?w=1');
    }
    expect(redactUrlCredentials(url('SERVICE_NAME:mongodb'))).toBe(url('SERVICE_NAME:mongodb'));
  });

  it('a name hidden on read only is not one of the refused names, which other lists build on', () => {
    const readOnly = HIDDEN_URL_QUERY_PARAM_NAMES.filter((name) => !CREDENTIAL_URL_QUERY_PARAM_NAMES.includes(name));
    expect(readOnly.sort()).toEqual([
      'authMechanismProperties', 'key', 'passphrase', 'password2', 'password3', 'pfx', 'proxyPassword', 'ssl',
      'tlsCertificateKeyFilePassword',
    ]);
  });
});

describe('write-door alignment, query half: redactUrlCredentials removes exactly what the doors refuse', () => {
  const QUERY_CARRYING = [
    'libsql://x.turso.io?authToken=eyJhbGci.x.y',
    'libsql://x.turso.io?tls=1&authToken=x',
    'file:./data/db.sqlite?authToken=x',
    'postgresql://svc:hunter2@db:5432/app?password=also', // both syntaxes at once
  ];

  it('the redacted form of a query-carrying URL is exactly what the write door accepts', () => {
    for (const url of QUERY_CARRYING) {
      const redacted = redactUrlCredentials(url);
      expect(redacted).not.toBe(url);
      // Neither door finds anything left: userinfo …
      expect(urlUserinfoPassword(redacted)).toBeUndefined();
      // … and the query half, judged with the same union list the redactor uses.
      expect(urlCredentialQueryParams(redacted, CREDENTIAL_URL_QUERY_PARAM_NAMES)).toEqual([]);
    }
  });

  it('redactDatasourceConfig serves a stored `?authToken=` row parameter-free, naming `url` (the served-back-cleartext regression)', () => {
    const { config, redactedKeys } = redactDatasourceConfig('turso', {
      url: 'libsql://x.turso.io?authToken=eyJhbGci.x.y',
      syncUrl: 'libsql://x.turso.io?tls=1&authToken=eyJhbGci.x.y',
    });
    expect(config).toEqual({
      url: 'libsql://x.turso.io',
      syncUrl: 'libsql://x.turso.io?tls=1',
    });
    expect(redactedKeys).toEqual(['syncUrl', 'url']);
  });

  it('a driver with no shipped contract still has query-embedded credentials stripped', () => {
    const { config, redactedKeys } = redactDatasourceConfig('not-a-real-driver', {
      url: 'someproto://h/db?password=x&keep=1',
    });
    expect(config).toEqual({ url: 'someproto://h/db?keep=1' });
    expect(redactedKeys).toEqual(['url']);
  });
});

describe('passthrough secret redaction — the nested spellings the key-name scrub cannot see', () => {
  const STORED = {
    url: 'mongodb://app@mongo.internal:27017/events',
    options: {
      replicaSet: 'rs0',
      tls: true,
      connectTimeoutMS: 5000,
      auth: { username: 'app', password: 'PLAINTEXT-IN-METADATA' },
    },
  };

  it('drops `options.auth.password`, keeps the username and every benign option, names the dotted path', () => {
    const { config, redactedKeys } = redactDatasourceConfig('mongodb', STORED);
    expect(config).toEqual({
      url: 'mongodb://app@mongo.internal:27017/events',
      options: { replicaSet: 'rs0', tls: true, connectTimeoutMS: 5000, auth: { username: 'app' } },
    });
    expect(redactedKeys).toEqual(['options.auth.password']);
  });

  it('scrubs a stored legacy `driver: "mongo"` row identically — aliases resolve', () => {
    const { redactedKeys } = redactDatasourceConfig('mongo', STORED);
    expect(redactedKeys).toEqual(['options.auth.password']);
  });

  it('is pure — the stored input is never mutated', () => {
    const input = JSON.parse(JSON.stringify(STORED));
    redactDatasourceConfig('mongodb', input);
    expect(input).toEqual(STORED);
  });

  it('drops the binder-slotless client secrets too — proxy, TLS key material, AWS session token', () => {
    // Still WRITABLE (the binder has exactly one secret slot), but never
    // SERVED: each is honoured (or, for
    // AWS_SESSION_TOKEN, refused loudly) by mongodb@7.5.0, so serving it back
    // is a leak under any boundary.
    const { config, redactedKeys } = redactDatasourceConfig('mongodb', {
      options: {
        replicaSet: 'rs0',
        proxyHost: 'proxy.internal',
        proxyUsername: 'svc',
        proxyPassword: 'sekret',
        tlsCertificateKeyFilePassword: 'passphrase',
        key: '-----BEGIN PRIVATE KEY-----',
        passphrase: 'p',
        authMechanismProperties: { AWS_SESSION_TOKEN: 'tok', SERVICE_NAME: 'mongodb' },
      },
    });
    expect(config).toEqual({
      options: {
        replicaSet: 'rs0',
        proxyHost: 'proxy.internal',
        proxyUsername: 'svc',
        authMechanismProperties: { SERVICE_NAME: 'mongodb' },
      },
    });
    expect(redactedKeys).toEqual([
      'options.authMechanismProperties.AWS_SESSION_TOKEN',
      'options.key',
      'options.passphrase',
      'options.proxyPassword',
      'options.tlsCertificateKeyFilePassword',
    ]);
  });

  it('drops CSFLE `kmsProviders` key material in every family, keeps the identity halves', () => {
    // Measured against mongodb@7.5.0 BOTH ways the optional
    // `mongodb-client-encryption` dependency can go: with it installed (7.2.1,
    // inside the pin's ^7.2.0 optional-peer range) an instrumented constructor
    // reads every one of these leaves (BSON-serialized into the native
    // MongoCrypt); without it the same construction throws
    // MongoMissingDependencyError before reading any of them. Either way a
    // stored copy is decryption-capable material served in cleartext — the
    // AWS_SESSION_TOKEN posture.
    const { config, redactedKeys } = redactDatasourceConfig('mongodb', {
      url: 'mongodb://app@mongo.internal:27017/events',
      options: {
        replicaSet: 'rs0',
        autoEncryption: {
          keyVaultNamespace: 'encryption.__keyVault',
          kmsProviders: {
            aws: { accessKeyId: 'AKIAFAKEFAKEFAKEFAKE', secretAccessKey: 'AWS-SECRET', sessionToken: 'AWS-SESSION' },
            azure: { tenantId: 'tenant-id', clientId: 'client-id', clientSecret: 'AZURE-SECRET' },
            gcp: { email: 'svc@example.iam.gserviceaccount.com', privateKey: 'R0NQLUtFWQ==' },
            local: { key: 'TE9DQUwtS0VZ' },
          },
        },
      },
    });
    expect(config).toEqual({
      url: 'mongodb://app@mongo.internal:27017/events',
      options: {
        replicaSet: 'rs0',
        autoEncryption: {
          keyVaultNamespace: 'encryption.__keyVault',
          kmsProviders: {
            // The identity halves the client also reads are NOT credential
            // material (commit d634e665b's asymmetry) and stay served.
            aws: { accessKeyId: 'AKIAFAKEFAKEFAKEFAKE' },
            azure: { tenantId: 'tenant-id', clientId: 'client-id' },
            gcp: { email: 'svc@example.iam.gserviceaccount.com' },
            local: {},
          },
        },
      },
    });
    expect(redactedKeys).toEqual([
      'options.autoEncryption.kmsProviders.aws.secretAccessKey',
      'options.autoEncryption.kmsProviders.aws.sessionToken',
      'options.autoEncryption.kmsProviders.azure.clientSecret',
      'options.autoEncryption.kmsProviders.gcp.privateKey',
      'options.autoEncryption.kmsProviders.local.key',
    ]);
  });

  it('unmeasured `autoEncryption` neighbours stay served — the table is measurement-only', () => {
    // Negative control for the CSFLE rows: positions the measurement did NOT
    // establish as secret material (`kmip.endpoint`, `keyVaultNamespace`,
    // `schemaMap`, `bypassAutoEncryption`) are not on the table, mirror no
    // credential spelling, and come back byte-identical — the discipline that
    // entries land only with a measurement quoted, never by name-shape.
    const table = passthroughSecretPaths('mongodb').map((p) => p.join('.'));
    expect(table).not.toContain('options.autoEncryption.kmsProviders.kmip.endpoint');
    expect(table).not.toContain('options.autoEncryption.keyVaultNamespace');
    const stored = {
      options: {
        autoEncryption: {
          keyVaultNamespace: 'encryption.__keyVault',
          bypassAutoEncryption: false,
          schemaMap: { 'appdb.people': { bsonType: 'object' } },
          kmsProviders: { kmip: { endpoint: 'kmip.internal:5696' } },
        },
      },
    };
    const { config, redactedKeys } = redactDatasourceConfig('mongodb', stored);
    expect(config).toEqual(stored);
    expect(redactedKeys).toEqual([]);
  });

  it('a config without the passthrough — or with a malformed one — is untouched', () => {
    expect(redactDatasourceConfig('mongodb', { database: 'events' }).redactedKeys).toEqual([]);
    // Off-shape walks fall off silently rather than throwing on a stored row.
    expect(redactDatasourceConfig('mongodb', { options: 'not-a-record' }).redactedKeys).toEqual([]);
    expect(redactDatasourceConfig('mongodb', { options: { auth: 'not-a-record' } }).redactedKeys)
      .toEqual([]);
  });

  it('other drivers have no passthrough today — measured, not assumed', () => {
    // postgres/mysql/turso/sqlite/memory ship closed strict-object contracts
    // with no client-bound record slot; a nested `password` there is an
    // unknown key the write door refuses, not a served secret.
    for (const driver of ['postgres', 'mysql', 'turso', 'sqlite', 'sqlite-wasm', 'memory']) {
      expect(passthroughSecretPaths(driver), driver).toEqual([]);
    }
    expect(passthroughSecretPaths('mongodb').length).toBeGreaterThan(0);
    expect(passthroughSecretPaths('not-a-real-driver')).toEqual([]);
  });

  it('the write-door subset projects the refusal list — the two doors cannot drift', () => {
    expect(refusedPassthroughSecretPaths('mongodb')).toEqual([['options', 'auth', 'password']]);
    expect(refusedPassthroughSecretPaths('mongo')).toEqual([['options', 'auth', 'password']]);
    expect(refusedPassthroughSecretPaths('postgres')).toEqual([]);
    // Every write-door-refused path must be read-door-redacted: a refusal the
    // scrub does not mirror would serve back the very material the write door
    // calls a secret.
    const redacted = new Set(passthroughSecretPaths('mongodb').map((p) => p.join('.')));
    for (const path of refusedPassthroughSecretPaths('mongodb')) {
      expect(redacted.has(path.join('.'))).toBe(true);
    }
  });
});

/**
 * The nested-position class — the finding this suite exists to hold closed.
 *
 * Before the fix, the credential-name judgment ran at the TOP level only and
 * the nested side was ONLY the hand-enumerated `passthroughSecretPaths` table:
 * a credential under the very spelling the top level hides, one object level
 * down, was served back cleartext with `redactedKeys: []` (measured on the
 * pre-fix build: `options.auth.token`, `options.pool.password`,
 * `tunnel.password` on a contract-less driver, and a nested URL userinfo
 * password all leaked). Every case below is a position deliberately ABSENT
 * from that table — the mandated non-empty control: regression cases against
 * table paths were already green and prove nothing about this class.
 */
describe('nested credential positions OFF the passthrough table — the class control', () => {
  it('mongodb: drops a nested credential SPELLING the table does not list (`options.auth.token`)', () => {
    expect(passthroughSecretPaths('mongodb').map((p) => p.join('.')))
      .not.toContain('options.auth.token');
    const { config, redactedKeys } = redactDatasourceConfig('mongodb', {
      database: 'app',
      options: { auth: { username: 'svc', token: 'eyJhbGci.x.y' }, replicaSet: 'rs0' },
    });
    expect(config).toEqual({
      database: 'app',
      options: { auth: { username: 'svc' }, replicaSet: 'rs0' },
    });
    expect(redactedKeys).toEqual(['options.auth.token']);
  });

  it('mongodb: drops a credential spelling nested one level deeper than the table knows', () => {
    expect(passthroughSecretPaths('mongodb').map((p) => p.join('.')))
      .not.toContain('options.pool.password');
    const { config, redactedKeys } = redactDatasourceConfig('mongodb', {
      database: 'app',
      options: { pool: { password: 'hunter2', min: 1 } },
    });
    expect(config).toEqual({ database: 'app', options: { pool: { min: 1 } } });
    expect(redactedKeys).toEqual(['options.pool.password']);
  });

  it('a contract-less driver has nested credential spellings hidden too — no table row exists at all', () => {
    expect(passthroughSecretPaths('com.vendor.custom')).toEqual([]);
    const { config, redactedKeys } = redactDatasourceConfig('com.vendor.custom', {
      endpoint: 'x',
      tunnel: { password: 'hunter2', host: 'bastion' },
    });
    expect(config).toEqual({ endpoint: 'x', tunnel: { host: 'bastion' } });
    expect(redactedKeys).toEqual(['tunnel.password']);
  });

  it('a NESTED string value gets the same URL composite the top level gets', () => {
    const { config, redactedKeys } = redactDatasourceConfig('com.vendor.custom', {
      replication: { url: 'postgresql://svc:hunter2@replica/db', lag: 5 },
    });
    expect(config).toEqual({
      replication: { url: 'postgresql://svc@replica/db', lag: 5 },
    });
    expect(redactedKeys).toEqual(['replication.url']);
  });

  it('`redactedPaths` carries the same removals as exact segments, index-aligned', () => {
    const { redactedKeys, redactedPaths } = redactDatasourceConfig('mongodb', {
      password: 'top',
      options: { auth: { token: 'nested' } },
    });
    expect(redactedKeys).toEqual(['options.auth.token', 'password']);
    expect(redactedPaths).toEqual([['options', 'auth', 'token'], ['password']]);
  });

  it('is pure at depth — the nested containers of the stored input are never mutated', () => {
    const stored = {
      options: { auth: { username: 'svc', token: 'eyJ' }, pool: { password: 'x' } },
    };
    const snapshot = JSON.parse(JSON.stringify(stored));
    redactDatasourceConfig('mongodb', stored);
    expect(stored).toEqual(snapshot);
  });

  it('arrays are OFF the walk — row-shaped data keeps its own `password` FIELD (the seed carve-out, structurally)', () => {
    // memory's `initialData` holds rows the driver SERVES; a scrub that
    // reached into them would corrupt data, which is not this module's
    // question. The boundary is structural (arrays end the walk — the same
    // line the write door's `valueAtPath` draws), so it needs no per-driver
    // exclusion list.
    const stored = {
      initialData: { users: [{ name: 'u1', password: 'seed-row-value' }] },
    };
    const { config, redactedKeys } = redactDatasourceConfig('memory', stored);
    expect(config).toEqual(stored);
    expect(redactedKeys).toEqual([]);
  });
});

/**
 * The DERIVED nested refusals — "reading the schema is reading the refusal
 * list", extended below the top level. No builtin driver declares a nested
 * `z.never()` today (pinned per driver below, measured not assumed), so the
 * nested branch is proved against a constructed schema.
 */
describe('refusedCredentialPaths — the schema derivation, walked at depth', () => {
  it('finds a nested z.never() leaf in an object shape, at its exact path', () => {
    const schema = z.object({
      host: z.string(),
      proxy: z.object({
        host: z.string(),
        secretToken: z.never().optional(),
      }).optional(),
    });
    expect(refusedCredentialPathsOfSchema(schema)).toEqual([['proxy', 'secretToken']]);
  });

  it('depth-1 projection equals refusedCredentialKeys for every builtin driver — and no driver declares deeper refusals today', () => {
    for (const id of BUILTIN_DRIVER_IDS as readonly string[]) {
      const paths = refusedCredentialPaths(id);
      expect(paths.map((p) => p.join('.')), id).toEqual(refusedCredentialKeys(id));
      expect(paths.every((p) => p.length === 1), id).toBe(true);
    }
    expect(refusedCredentialPaths('not-a-real-driver')).toEqual([]);
  });

  it('the ONE spelling list both doors consume covers canonical + aliases, and the read fallback carries all of it', () => {
    // `CREDENTIAL_KEY_SPELLINGS` (driver/common.zod.ts) is what the write
    // door's passthrough walk refuses; the read path's name set must hide at
    // least those spellings at every depth, or the doors disagree about a
    // nested position — the drift #8300 exists to prevent.
    const fallback = new Set(redactableConfigKeys('a-driver-with-no-contract'));
    for (const name of CREDENTIAL_KEY_SPELLINGS) {
      expect(fallback.has(name), name).toBe(true);
    }
  });
});

// The per-driver half of `redactableConfigKeys` resolves a driver's identity
// through `resolveDriverId`, the resolver its sibling helper
// `passthroughSecretPaths` and the write door's contract lookup already use
// (#21955). Every spelling below is DERIVED from the alias table and the
// resolver's own folding (trim + lower-case), never listed by hand, so a
// spelling added to the vocabulary is pinned the day it lands.
describe('driver identity: every accepted spelling of a builtin driver is redacted as that driver', () => {
  /** The spellings the resolver folds onto one alias: as-is, upper, capitalised, padded. */
  const variantsOf = (spelling: string): string[] => [
    spelling,
    spelling.toUpperCase(),
    `${spelling.charAt(0).toUpperCase()}${spelling.slice(1)}`,
    ` ${spelling} `,
  ];
  const ACCEPTED = Object.entries(DRIVER_ID_ALIASES).flatMap(([spelling, id]) =>
    variantsOf(spelling).map((variant) => [variant, id] as const),
  );
  /** The driver-specific keys beyond the contract derivation and the contract-less fallback. */
  const stillWritableOf = (id: string): string[] => {
    const fallback = new Set(redactableConfigKeys('a-driver-with-no-contract'));
    const refused = new Set(refusedCredentialKeys(id));
    return redactableConfigKeys(id).filter((key) => !fallback.has(key) && !refused.has(key));
  };

  it('each accepted spelling is judged by the write door against its builtin driver contract', () => {
    // The premise of the pins below: the write door does not treat these as
    // unknown plugin drivers, so the read door must not either.
    expect(ACCEPTED.length).toBe(Object.keys(DRIVER_ID_ALIASES).length * 4);
    for (const [variant, id] of ACCEPTED) {
      expect(resolveDriverId(variant), JSON.stringify(variant)).toBe(id);
      expect(validateDriverConfig(variant, {}).known, JSON.stringify(variant)).toBe(true);
    }
  });

  it('each accepted spelling answers its canonical driver\'s redactable set, byte-equal', () => {
    for (const [variant, id] of ACCEPTED) {
      expect(redactableConfigKeys(variant), JSON.stringify(variant)).toEqual(redactableConfigKeys(id));
    }
  });

  it('the retired credential key is withheld under each accepted spelling and named as withheld', () => {
    let judged = 0;
    for (const [variant, id] of ACCEPTED) {
      for (const key of stillWritableOf(id)) {
        const stored = { url: 'file:./fixture.db', [key]: 'fixture-secret' };
        const { config, redactedKeys } = redactDatasourceConfig(variant, stored);
        expect(config, JSON.stringify(variant)).toEqual({ url: 'file:./fixture.db' });
        expect(redactedKeys, JSON.stringify(variant)).toEqual([key]);
        judged += 1;
      }
    }
    // Population floor: the retired class is not empty today, so a
    // derivation that silently found nothing would fail here instead of
    // passing over zero spellings.
    expect(judged).toBeGreaterThan(0);
  });

  it('control: a canonical spelling withholds the retired credential key exactly as before', () => {
    let judged = 0;
    for (const id of BUILTIN_DRIVER_IDS as readonly string[]) {
      for (const key of stillWritableOf(id)) {
        const { config, redactedKeys } = redactDatasourceConfig(id, { url: 'file:./fixture.db', [key]: 'fixture-secret' });
        expect(config, id).toEqual({ url: 'file:./fixture.db' });
        expect(redactedKeys, id).toEqual([key]);
        judged += 1;
      }
    }
    expect(judged).toBeGreaterThan(0);
  });

  it('a crafted driver id answers as a driver with no shipped contract: credentials withheld, never a throw', () => {
    // Every name an object literal inherits. None is a builtin spelling, so
    // each must resolve to no driver and take the contract-less fallback, not
    // index an inherited member of the retired table.
    const crafted = Object.getOwnPropertyNames(Object.prototype);
    expect(crafted.length).toBeGreaterThan(0);
    const fallback = redactableConfigKeys('a-driver-with-no-contract');
    for (const name of crafted) {
      expect(resolveDriverId(name), name).toBeUndefined();
      expect(() => redactableConfigKeys(name), name).not.toThrow();
      expect(redactableConfigKeys(name), name).toEqual(fallback);
      const { config, redactedKeys } = redactDatasourceConfig(name, { host: 'fixture-host', password: 'fixture-secret' });
      expect(config, name).toEqual({ host: 'fixture-host' });
      expect(redactedKeys, name).toEqual(['password']);
    }
  });
});

// A URL with a special scheme — `http`, `https`, `ws`, `wss`, `ftp`, in any
// letter case — is read for a password the way a URL parser reads it, however
// many `/` or `\` follow the scheme (none included); the datasource read
// removes the password exactly where the write door judges it, at every
// URL-bearing driver key, turso `syncUrl` included.
describe('the datasource read rewrites a special-scheme URL\'s password where the write door judges it, however many slashes follow the scheme', () => {
  const BS = String.fromCharCode(0x5c);
  const KEYS: Array<[name: string, driver: string, key: string, make: (url: string) => Record<string, unknown>]> = [
    ['postgres url', 'postgres', 'url', (url) => ({ url })],
    ['mysql url', 'mysql', 'url', (url) => ({ url })],
    ['mongodb url', 'mongodb', 'url', (url) => ({ url })],
    ['turso url', 'turso', 'url', (url) => ({ url })],
    ['turso syncUrl', 'turso', 'syncUrl', (syncUrl) => ({ url: 'file:./data/replica.db', syncUrl })],
  ];
  const FORMS: Array<[string, (s: string) => string]> = [
    ['no slash', (s) => `${s}:`],
    ['one slash', (s) => `${s}:/`],
    ['a backslash', (s) => `${s}:${BS}`],
    ['three slashes', (s) => `${s}:///`],
    ['an uppercase scheme and no slash', (s) => `${s.toUpperCase()}:`],
  ];
  const leadsOf = (schemes: readonly string[]) =>
    schemes.flatMap((scheme) => FORMS.map(([form, lead]) => [`\`${scheme}:\` with ${form}`, lead(scheme)] as [string, string]));
  const SPECIAL = leadsOf(['http', 'https', 'ws', 'wss', 'ftp']);
  const NO_AUTHORITY = leadsOf(['file', 'postgresql', 'libsql']).filter(([, lead]) => !lead.endsWith('///'));

  /** Whether the write door refuses `config` for a password in the userinfo at `key`. */
  const writeRefuses = (driver: string, key: string, config: Record<string, unknown>): boolean => {
    const result = getDriverConfigSchema(driver)!.safeParse(config);
    return !result.success && result.error.issues.some(
      (i) => i.path.join('.') === key && i.message.includes('embeds a password in its userinfo'),
    );
  };

  describe.each(KEYS)('%s', (_name, driver, key, make) => {
    it.each(SPECIAL)('after %s: refused at the write door, served with the password removed, and the served form passes', (_label, lead) => {
      const stored = make(`${lead}svc:hunter2@db.example.com/prod`);
      expect(writeRefuses(driver, key, stored), 'the write door refuses the stored URL').toBe(true);
      const { config, redactedKeys } = redactDatasourceConfig(driver, stored);
      expect(config[key]).toBe(`${lead}svc@db.example.com/prod`);
      expect(redactedKeys).toContain(key);
      expect(writeRefuses(driver, key, config), 'the served URL passes the write door').toBe(false);
    });

    it.each([...SPECIAL, ...NO_AUTHORITY])('refused ⇔ rewritten after %s', (_label, lead) => {
      for (const url of [`${lead}svc:hunter2@db.example.com/prod`, `${lead}svc@db.example.com/prod`, `${lead}db.example.com/prod`]) {
        const config = make(url);
        const rewritten = redactDatasourceConfig(driver, config).redactedKeys.includes(key);
        expect(writeRefuses(driver, key, config), 'refused ⇔ rewritten').toBe(rewritten);
      }
    });

    it.each(NO_AUTHORITY)('CONTROL: after %s there is no authority, so the URL is served as stored', (_label, lead) => {
      const stored = make(`${lead}svc:hunter2@db.example.com/prod`);
      expect(redactDatasourceConfig(driver, stored).config[key]).toBe(stored[key]);
    });
  });
});

describe('mysql `?ssl=`: the secret members of its TLS options are hidden, the rest is served', () => {
  const address = (value: string) => `mysql://svc@db:3306/app?charset=utf8mb4&ssl=${value}&connectTimeout=10`;
  const NO_PAIR = 'mysql://svc@db:3306/app?charset=utf8mb4&connectTimeout=10';
  const encoded = (options: unknown) => encodeURIComponent(JSON.stringify(options));
  const forms = (options: unknown): string[] => {
    const text = JSON.stringify(options);
    return [text, encodeURIComponent(text), encodeURIComponent(text).replace(/%[0-9A-F]{2}/g, (run) => run.toLowerCase())];
  };
  const expectServed = (stored: string, served: string) => {
    expect(redactDatasourceConfig('mysql', { url: stored }), stored)
      .toEqual({ config: { url: served }, redactedKeys: ['url'], redactedPaths: [['url']] });
    expect(redactUrlCredentials(served), 'the served form is stable').toBe(served);
  };

  it.each([
    [{ key: 'fixture-key' }, {}],
    [{ KEY: 'fixture-key' }, {}],
    [{ passphrase: 'fixture-passphrase', ca: 'fixture-ca' }, { ca: 'fixture-ca' }],
    [{ pfx: 'fixture-bundle', rejectUnauthorized: true }, { rejectUnauthorized: true }],
    [
      { rejectUnauthorized: false, ca: 'fixture-ca', cert: 'fixture-cert', key: 'fixture-key', passphrase: '' },
      { rejectUnauthorized: false, ca: 'fixture-ca', cert: 'fixture-cert' },
    ],
  ])('%j is served as %j, plain and percent-encoded, and the rest of the query as stored', (options, rest) => {
    for (const value of forms(options)) expectServed(address(value), address(encoded(rest)));
  });

  // What `URLSearchParams` makes of the pair, which is how the client reads it.
  it.each([
    ['an invalid byte beside the quote', 'ssl=%7B%22key%22%3A%22%FF%5Cnfixture-key%22%2C%22ca%22%3A%22c%22%7D', 'ssl='],
    ['a truncated multi-byte escape', 'ssl=%7B%22key%22%3A%22%E4%B8%5Cnfixture-key%22%2C%22ca%22%3A%22c%22%7D', 'ssl='],
    ['a tab in the member name', 'ssl={"k\tey":"fixture-key","ca":"c"}', 'ssl='],
    ['a tab in the parameter name', 's\tsl={"key":"fixture-key","ca":"c"}', 's\tsl='],
  ])('%s', (_case, pair, name) => {
    const read = Object.fromEntries(new URL(`mysql://db/app?${pair}`).searchParams);
    expect(JSON.parse(read.ssl!).key).toContain('fixture-key');
    expectServed(`mysql://svc@db/app?${pair}`, `mysql://svc@db/app?${name}${encoded({ ca: 'c' })}`);
  });

  it.each([
    '{"key":"fixture-key"', '{"key":"fixture-key",}',
    encodeURIComponent(JSON.stringify('{"key":"fixture-key"}')),
  ])('%s is no object of TLS options but names key material: the whole parameter is hidden', (value) => {
    expectServed(address(value), NO_PAIR);
  });

  it('an array is TLS without options to the client: one that names key material is served as `{}`', () => {
    for (const value of forms([{ key: 'fixture-key', ca: 'fixture-ca' }])) expectServed(address(value), address(encoded({})));
  });

  it.each([
    'Amazon%20RDS', 'true', 'false', '', '{}', 'null', '1', '["key"]',
    ...forms({ rejectUnauthorized: false }),
    ...forms({ ca: 'fixture-ca', cert: 'fixture-cert' }),
    ...forms({ key: '', passphrase: null }),
    ...forms({ ca: 'the word key', servername: 'pfx' }),
  ])('CONTROL: `?ssl=%s` is served byte for byte', (value) => {
    expect(redactDatasourceConfig('mysql', { url: address(value) }))
      .toEqual({ config: { url: address(value) }, redactedKeys: [], redactedPaths: [] });
  });
});

describe('mongodb `options`: every secret the client reads there is hidden, and only that', () => {
  const at = (path: readonly string[], value: unknown): Record<string, unknown> =>
    path.reduceRight<unknown>((child, step) => ({ [step]: child }), value) as Record<string, unknown>;
  const KMS = ['options', 'autoEncryption', 'kmsProviders'];

  it.each([
    [[...KMS, 'aws:one', 'secretAccessKey']],
    [[...KMS, 'aws:one', 'sessionToken']],
    [[...KMS, 'azure:x', 'clientSecret']],
    [[...KMS, 'azure:x', 'accessToken']],
    [[...KMS, 'gcp:x', 'privateKey']],
    [[...KMS, 'gcp:x', 'accessToken']],
    [[...KMS, 'local:x', 'key']],
    [[...KMS, 'azure', 'accessToken']],
    [[...KMS, 'gcp', 'accessToken']],
    [['options', 'autoEncryption', 'proxyOptions', 'proxyPassword']],
    [['options', 'autoEncryption', 'tlsOptions', 'aws', 'tlsCertificateKeyFilePassword']],
    [['options', 'autoEncryption', 'tlsOptions', 'kmip:a', 'tlsCertificateKeyFilePassword']],
    [['options', 'pfx']],
  ])('%j is hidden and named by its exact path', (path) => {
    const { config, redactedKeys, redactedPaths } = redactDatasourceConfig('mongodb', at(path, 'fixture-secret'));
    expect(config).toEqual(at(path.slice(0, -1), {}));
    expect(redactedKeys).toEqual([path.join('.')]);
    expect(redactedPaths).toEqual([path]);
  });

  it('two named providers of one family are both hidden', () => {
    const { config, redactedPaths } = redactDatasourceConfig('mongodb', at(KMS, {
      'aws:one': { accessKeyId: 'a', secretAccessKey: 'fixture-secret' },
      'aws:o_n': { accessKeyId: 'b', secretAccessKey: 'fixture-secret' },
    }));
    expect(config).toEqual(at(KMS, { 'aws:one': { accessKeyId: 'a' }, 'aws:o_n': { accessKeyId: 'b' } }));
    expect(redactedPaths).toEqual([[...KMS, 'aws:o_n', 'secretAccessKey'], [...KMS, 'aws:one', 'secretAccessKey']]);
  });

  it('CONTROL: what is no secret there is served as stored', () => {
    const stored = {
      options: {
        autoEncryption: {
          keyVaultNamespace: 'encryption.__keyVault',
          kmsProviders: {
            'aws:one': { accessKeyId: 'a' }, 'azure:x': { tenantId: 't', clientId: 'c' }, 'gcp:x': { email: 'e' },
            'kmip:k': { endpoint: 'kmip.internal:5696' }, awsome: { secretAccessKey: 'no provider of any family' },
          },
          proxyOptions: { proxyHost: 'proxy.internal', proxyPort: 1080, proxyUsername: 'svc' },
          tlsOptions: { aws: { tlsCAFile: '/etc/ca.pem', tlsCertificateKeyFile: '/etc/key.pem' } },
        },
      },
    };
    expect(redactDatasourceConfig('mongodb', stored)).toEqual({ config: stored, redactedKeys: [], redactedPaths: [] });
  });
});

describe('mongodb `autoEncryption`: the table expands over provider names and objects only', () => {
  it.each([
    // Refused by the client's own parser: a name is letters, digits and `_`.
    [{ kmsProviders: { 'aws:a.b': { secretAccessKey: 'fixture' } } }],
    [{ kmsProviders: { 'aws:': { secretAccessKey: 'fixture' }, 'local:a:b': { key: 'fixture' }, 'gcp:a-b': { privateKey: 'fixture' } } }],
    [{ tlsOptions: { 'x.y': { tlsCertificateKeyFilePassword: 'fixture' }, 'aws:a.b': { tlsCertificateKeyFilePassword: 'fixture' } } }],
    [{ kmsProviders: [{ secretAccessKey: 'fixture', key: 'fixture' }], tlsOptions: [{ tlsCertificateKeyFilePassword: 'fixture' }] }],
    [{ kmsProviders: { 'local:x': [{ key: 'fixture' }] }, tlsOptions: { aws: [{ tlsCertificateKeyFilePassword: 'fixture' }] } }],
  ])('%j', (autoEncryption) => {
    const config = { options: { autoEncryption } };
    expect(redactDatasourceConfig('mongodb', config)).toEqual({ config, redactedKeys: [], redactedPaths: [] });
  });
});

describe('an address no client can read is served without its login', () => {
  // [stored, served]: from the first `:` of the user part to the last `@`.
  const UNREADABLE: Array<[string, string]> = [
    ['mysql://svc:pa/ss@db:3306/app', 'mysql://svc@db:3306/app'],
    ['mysql://svc:pa#ss@db:3306/app', 'mysql://svc@db:3306/app'],
    ['mysql://svc:pa?ss@db:3306/app', 'mysql://svc@db:3306/app'],
    ['mongodb://svc:pa/ss@h1:27017,h2:27017/app?w=1', 'mongodb://svc@h1:27017,h2:27017/app?w=1'],
    ['libsql://svc:pa/ss@x.turso.io', 'libsql://svc@x.turso.io'],
    ['postgresql://svc:pa/ss@db/app', 'postgresql://svc@db/app'],
    ['https://svc:pa/ss@db/app', 'https://svc@db/app'],
    ['mysql://svc:p:a/s@s@db/app', 'mysql://svc@db/app'],
    ['mysql://svc:3306x/ss@db/app', 'mysql://svc@db/app'],
    ['mysql://svc:123456/ss@db/app', 'mysql://svc@db/app'],
    ['mysql://svc:12,ab/ss@db/app', 'mysql://svc@db/app'],
    ['mysql://:pa/ss@db/app', 'mysql://@db/app'],
    ['//svc:pa/ss@db/app', '//svc@db/app'],
    [' mysql://svc:pa/ss@db/app ', ' mysql://svc@db/app '],
  ];

  it.each(UNREADABLE)('%j is served as %j for every driver, at every string position', (stored, served) => {
    for (const driver of [...BUILTIN_DRIVER_IDS, 'com.vendor.custom']) {
      expect(redactDatasourceConfig(driver, { url: stored, syncUrl: stored, nested: { url: stored } }), driver).toEqual({
        config: { url: served, syncUrl: served, nested: { url: served } },
        redactedKeys: ['nested.url', 'syncUrl', 'url'],
        redactedPaths: [['nested', 'url'], ['syncUrl'], ['url']],
      });
    }
    expect(redactUrlCredentials(served), 'the served form is stable').toBe(served);
  });

  it.each([
    'https://host/a:b@c',
    'mysql://db:3306/a:b@c',
    'mysql://db/app?x=a:b@c',
    'mysql://db:/app?x=a@b',
    'mongodb://h1:27017,h2:27017/d?x=a@b',
    'mongodb://h1,h2:27017/d?x=a@b',
    'mysql://[::1]:3306/app?x=a@b',
    'mysql://[2001:db8::1]/app?x=a@b',
    'mysql://svc@db:3306/app?x=a@b',
    'mysql://svc:/app',
    'mysql://db:port/app',
    'file:./data/a:b/c@d.db',
    'file:///data/a:b/c@d.db',
    'file://a:b/c@d.db',
    ':memory:',
    'a:b@c',
    'svc:pa/ss@db',
  ])('CONTROL: %j is served byte for byte', (url) => {
    for (const driver of [...BUILTIN_DRIVER_IDS, 'com.vendor.custom']) {
      expect(redactDatasourceConfig(driver, { url }), driver).toEqual({ config: { url }, redactedKeys: [], redactedPaths: [] });
    }
  });
});

describe('every driver hides every credential name, also the ones its own contract does not list', () => {
  it.each([...BUILTIN_DRIVER_IDS, 'com.vendor.custom'])('%s', (driver) => {
    for (const key of CREDENTIAL_KEY_SPELLINGS) {
      expect(redactDatasourceConfig(driver, { host: 'db', [key]: 'fixture-secret' }), key)
        .toEqual({ config: { host: 'db' }, redactedKeys: [key], redactedPaths: [[key]] });
    }
  });
});

describe('mongodb `options`: an option name is read in any letter case, a name below it as written', () => {
  const paths = (options: unknown) => {
    const { config, redactedPaths } = redactDatasourceConfig('mongodb', { options });
    return { served: config.options, redactedPaths };
  };

  it.each([
    [{ PROXYPASSWORD: 'fixture-secret' }, {}, ['PROXYPASSWORD']],
    [{ TlsCertificateKeyFilePassword: 'fixture-secret' }, {}, ['TlsCertificateKeyFilePassword']],
    [{ KEY: 'fixture-secret' }, {}, ['KEY']],
    [{ PassPhrase: 'fixture-secret' }, {}, ['PassPhrase']],
    [{ PFX: 'fixture-secret' }, {}, ['PFX']],
    [{ Auth: { username: 'svc', password: 'fixture-secret' } }, { Auth: { username: 'svc' } }, ['Auth', 'password']],
    [
      { authmechanismproperties: { AWS_SESSION_TOKEN: 'fixture-secret' } }, { authmechanismproperties: {} },
      ['authmechanismproperties', 'AWS_SESSION_TOKEN'],
    ],
    [
      { AUTOENCRYPTION: { kmsProviders: { 'local:x': { key: 'fixture-secret' } } } },
      { AUTOENCRYPTION: { kmsProviders: { 'local:x': {} } } },
      ['AUTOENCRYPTION', 'kmsProviders', 'local:x', 'key'],
    ],
  ])('%j is hidden and named as the author spelled it', (options, served, path) => {
    expect(paths(options)).toEqual({ served, redactedPaths: [['options', ...path]] });
    expect(redactDatasourceConfig('mongodb', { options }).redactedKeys).toEqual([['options', ...path].join('.')]);
  });

  it('one option in two spellings is hidden under both', () => {
    expect(paths({ proxyPassword: 'fixture-secret', PROXYPASSWORD: 'fixture-secret', proxyHost: 'p' })).toEqual({
      served: { proxyHost: 'p' },
      redactedPaths: [['options', 'PROXYPASSWORD'], ['options', 'proxyPassword']],
    });
  });

  it.each([
    [{ authMechanismProperties: { aws_session_token: 'fixture' } }],
    [{ autoEncryption: { KmsProviders: { local: { key: 'fixture' } } } }],
    [{ autoEncryption: { kmsProviders: { LOCAL: { key: 'fixture' }, local: { KEY: 'fixture' } } } }],
    [{ autoEncryption: { proxyOptions: { ProxyPassword: 'fixture' } } }],
  ])('CONTROL: a name below the option in another case is no name of the client, and %j is served as stored', (options) => {
    expect(paths(options)).toEqual({ served: options, redactedPaths: [] });
  });

  it('CONTROL: the option names of mongodb say nothing about another driver', () => {
    const config = { options: { PROXYPASSWORD: 'fixture', key: 'fixture' } };
    expect(redactDatasourceConfig('com.vendor.custom', config)).toEqual({ config, redactedKeys: [], redactedPaths: [] });
  });

  it('the refused position is found in a config under the spelling it has there', () => {
    const at = (options: unknown) => refusedPassthroughSecretPaths('mongodb', { options });
    expect(at({ AUTH: { password: 'x' } })).toEqual([['options', 'AUTH', 'password']]);
    expect(at({ auth: { password: 'x' }, Auth: { password: 'y' } }))
      .toEqual([['options', 'auth', 'password'], ['options', 'Auth', 'password']]);
    expect(at({ replicaSet: 'rs0' })).toEqual([]);
    expect(refusedPassthroughSecretPaths('mongodb', {})).toEqual([]);
    expect(refusedPassthroughSecretPaths('postgres', { options: { auth: { password: 'x' } } })).toEqual([]);
  });
});

describe('a stored object in the config-level `ssl` key', () => {
  const PUBLIC = { ca: 'fixture-ca', cert: 'fixture-cert', rejectUnauthorized: false, servername: 'db' };

  it.each(['mysql', 'postgres', 'postgresql', 'mssql'])('%s: its secret members are hidden, the rest is served', (driver) => {
    const ssl = { ...PUBLIC, key: 'fixture-key', passphrase: 'fixture-passphrase', pfx: 'fixture-bundle' };
    expect(redactDatasourceConfig(driver, { host: 'db', ssl })).toEqual({
      config: { host: 'db', ssl: PUBLIC },
      redactedKeys: ['ssl.key', 'ssl.passphrase', 'ssl.pfx'],
      redactedPaths: [['ssl', 'key'], ['ssl', 'passphrase'], ['ssl', 'pfx']],
    });
  });

  it.each(['mysql', 'postgres', 'mssql'])('CONTROL %s: the switch, and an object with no secret member, are served as stored', (driver) => {
    for (const ssl of [true, false, PUBLIC, {}]) {
      expect(redactDatasourceConfig(driver, { host: 'db', ssl }))
        .toEqual({ config: { host: 'db', ssl }, redactedKeys: [], redactedPaths: [] });
    }
  });
});
