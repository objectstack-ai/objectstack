// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47393] What a failed connection says about itself: which of five common
 * failures it is, at which host and port, and the driver's own text with
 * nothing secret in it. `connection-test-copy.ts` writes the sentence.
 *
 * The kind is read from the error's structured `code`, on the error or on what
 * it wraps. One failure has none: node-postgres reports its connect timeout as
 * a plain `Error('timeout expired')`.
 *
 * The host and port are read as host and port only. A connection string is
 * parsed for those two and dropped, and an address that is not plainly a host
 * is left out. The address the error names stands in only where the settings
 * give none, never for one that cannot be read. So no sentence can carry a user
 * name, a password or the string.
 */

import { redactDatasourceConfig, redactUrlCredentials } from '@objectstack/spec/data';

export type ConnectionFailureKind = 'timeout' | 'refused' | 'host_not_found' | 'sign_in' | 'database_missing';

/** Where a connection was going. */
export interface ConnectionPlace {
  host?: string;
  port?: number;
}

/** A recognised failure, with the address the error itself names, if any. */
export interface ConnectionFailure extends ConnectionPlace {
  kind: ConnectionFailureKind;
}

const KIND_BY_CODE: Readonly<Record<string, ConnectionFailureKind>> = {
  // Node's sockets and resolver, which every networked client reports through.
  ETIMEDOUT: 'timeout',
  ECONNREFUSED: 'refused',
  ENOTFOUND: 'host_not_found',
  EAI_AGAIN: 'host_not_found',
  // PostgreSQL SQLSTATEs.
  '28P01': 'sign_in',
  '28000': 'sign_in',
  '3D000': 'database_missing',
  // mysql2.
  ER_ACCESS_DENIED_ERROR: 'sign_in',
  ER_BAD_DB_ERROR: 'database_missing',
  // SQL Server (tedious). Its `ELOGIN` covers a refused login and a missing
  // database alike, so it is left to the server's own text.
  ETIMEOUT: 'timeout',
  // Oracle (oracledb). `NJS-503` says only that the connection was not made.
  'NJS-510': 'timeout',
  'ORA-01017': 'sign_in',
};

/** MongoDB's `AuthenticationFailed`. */
const MONGO_AUTHENTICATION_FAILED = 18;

/** How deep a wrapped error is looked into. */
const MAX_DEPTH = 5;

type ErrorShape = Record<'code' | 'name' | 'message' | 'hostname' | 'address' | 'port' | 'cause' | 'originalError', unknown> & {
  errors?: unknown;
};

function kindOf(err: ErrorShape): ConnectionFailureKind | undefined {
  if (typeof err.code === 'string' && Object.prototype.hasOwnProperty.call(KIND_BY_CODE, err.code)) return KIND_BY_CODE[err.code];
  if (err.code === MONGO_AUTHENTICATION_FAILED && typeof err.name === 'string' && err.name.startsWith('Mongo')) return 'sign_in';
  if (err.code === undefined && err.message === 'timeout expired') return 'timeout';
  return undefined;
}

/** The failure `error` is, or `undefined` for one that is none of the five. */
export function connectionFailureOf(error: unknown, depth = 0): ConnectionFailure | undefined {
  if (typeof error !== 'object' || error === null || depth > MAX_DEPTH) return undefined;
  const err = error as ErrorShape;
  const first = Array.isArray(err.errors) ? err.errors[0] : undefined;
  const wrapped = [err.cause, err.originalError, first]
    .map((inner) => connectionFailureOf(inner, depth + 1))
    .find((found) => found !== undefined);
  const kind = kindOf(err);
  if (kind === undefined) return wrapped;
  const place = placeFrom(err.hostname ?? err.address, err.port);
  return { kind, ...(place.host === undefined && wrapped?.kind === kind ? placeFrom(wrapped.host, wrapped.port) : place) };
}

/** A host name or an address and nothing else: no login, path, option or space. */
const PLAIN_HOST = /^[\p{L}\p{N}._:-]+$/u;

function placeFrom(host: unknown, port: unknown): ConnectionPlace {
  const bare = typeof host === 'string' ? host.trim().replace(/^\[(.*)\]$/, '$1') : '';
  if (!PLAIN_HOST.test(bare)) return {};
  const number = typeof port === 'number' ? port : typeof port === 'string' && /^\d+$/.test(port) ? Number(port) : undefined;
  return { host: bare, ...(number !== undefined && number > 0 && number <= 65535 ? { port: number } : {}) };
}

const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;

function placeFromUrl(value: unknown): ConnectionPlace {
  if (typeof value !== 'string') return {};
  const text = value.trim();
  const scheme = SCHEME.exec(text)?.[0];
  if (scheme === undefined) return {};
  const afterAuthority = text.slice(scheme.length).replace(/^[^/?#]*/, '');
  // An unescaped `/`, `?` or `#` in the password ends the authority early, and
  // the login would then be read as the host. The `@` left behind shows it.
  if (afterAuthority.includes('@')) return {};
  try {
    const url = new URL(text);
    return placeFrom(url.hostname, url.port);
  } catch {
    return {};
  }
}

const isGiven = (value: unknown): boolean => value !== undefined && value !== null && !(typeof value === 'string' && value.trim() === '');

/**
 * The host and port a datasource's settings point at: `{}` where they give an
 * address that cannot be read safely, `undefined` where they give none.
 *
 * The first address given decides, a connection string before the separate
 * fields, as in the drivers. An unreadable one is never passed over for the
 * next: the driver would still use it.
 */
export function connectionPlaceOf(config: Record<string, unknown> | undefined, secret?: string): ConnectionPlace | undefined {
  // A secret is most often a password alone, which is no address.
  if (secret !== undefined && SCHEME.test(secret.trim())) return placeFromUrl(secret);
  // `connectString` is Oracle's.
  for (const address of [config?.url, config?.connectString]) {
    if (isGiven(address)) return placeFromUrl(address);
  }
  return isGiven(config?.host) ? placeFrom(config?.host, config?.port) : undefined;
}

/** Where `failure` happened, as far as it may be said: the settings' address, or the error's own where they give none. */
export function connectionFailurePlace(failure: ConnectionFailure, { config, secret }: ConnectionSettings): ConnectionPlace {
  const configured = connectionPlaceOf(config, secret);
  if (configured === undefined) return { host: failure.host, port: failure.port };
  if (configured.host === undefined) return {};
  return { host: configured.host, port: configured.port ?? failure.port };
}

/** `host:port`, the host alone when no port is known, or `undefined`. */
export function connectionPlaceText(place: ConnectionPlace): string | undefined {
  if (place.host === undefined) return undefined;
  if (place.port === undefined) return place.host;
  return `${place.host.includes(':') ? `[${place.host}]` : place.host}:${place.port}`;
}

const MASK = '***';

/** The settings a failed connection was made with. */
export interface ConnectionSettings {
  driver?: string;
  config?: Record<string, unknown>;
  secret?: string;
}

/** The password inside a connection string, as written and as the server receives it. */
function urlPasswords(value: string): string[] {
  const login = SCHEME.test(value) ? /^[^:]+:\/\/[^:@]*:(.*)@/.exec(value)?.[1] : undefined;
  if (!login) return [];
  try {
    return [login, decodeURIComponent(login)];
  } catch {
    return [login];
  }
}

/** Every secret string of `settings`, longest first, so one that contains another is masked whole. */
function secretsOf({ driver, config, secret }: ConnectionSettings): string[] {
  const found: string[] = [];
  const add = (value: unknown): void => {
    if (typeof value === 'string') found.push(value, ...urlPasswords(value));
  };
  add(secret);
  if (config) {
    for (const path of redactDatasourceConfig(driver, config).redactedPaths) {
      add(path.reduce<unknown>((at, key) => (at as Record<string, unknown> | undefined)?.[key], config));
    }
  }
  const spellings = found.flatMap((value) => [value, encodeURIComponent(value)]);
  return [...new Set(spellings)].filter((value) => value.trim() !== '').sort((a, b) => b.length - a.length);
}

/** Below this length a secret is masked only where it stands alone, so `a` does not blank every `a`. */
const MASKED_ANYWHERE_FROM = 6;

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** `password=x`, `password = x` or `password: x`; the value may be quoted and hold spaces. An unclosed quote runs to the end. */
const PASSWORD_OPTION = /\b((?:password|passwd|pwd)["']?\s*[=:]\s*)(?:'(?:\\.|''|[^'\\])*(?:'|$)|"(?:\\.|""|[^"\\])*(?:"|$)|[^\s;,&]+)/gi;

/**
 * `text`, a driver's own words, without the secrets of `settings` and without
 * the password (and the user it belongs to) or the secret options of any
 * connection string it quotes.
 */
export function withoutConnectionSecrets(text: string, settings: ConnectionSettings): string {
  let safe = text;
  for (const secret of secretsOf(settings)) {
    const literal = escapeRegExp(secret);
    safe = safe.replace(
      new RegExp(secret.length < MASKED_ANYWHERE_FROM ? `(?<![\\p{L}\\p{N}])${literal}(?![\\p{L}\\p{N}])` : literal, 'gu'),
      MASK,
    );
  }
  return safe
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s:/?#@]*:\S*@/gi, `$1${MASK}@`)
    .replace(/[a-z][a-z0-9+.-]*:\/\/[^\s'"`]+/gi, (url) => redactUrlCredentials(url))
    .replace(PASSWORD_OPTION, `$1${MASK}`);
}
