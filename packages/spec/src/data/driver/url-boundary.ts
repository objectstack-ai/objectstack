// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A URL-ish authored string as a URL parser reads it, and where its userinfo
 * sits — the boundary parse every URL-credential judge in this package reads.
 * Internal: imported by the datasource write door's userinfo accessors and
 * query-pair judgement (`./common.zod.ts`), the datasource read redactor
 * (`../datasource-credential-redaction.ts`) and the connector URL judge
 * (`../../integration/connector-url-credentials.ts`), never re-exported.
 *
 * ## The string a URL parser reads
 *
 * A URL parser (the WHATWG URL Standard, which `fetch`, `new URL()` and the
 * clients built on them follow) cleans a string before it reads it: it trims
 * the leading and trailing C0 control characters and spaces — U+0000 to
 * U+0020 — and deletes every ASCII tab, LF and CR anywhere in what is left.
 * So a URL is judged as the parser reads it: on the cleaned string
 * ({@link urlAsParsed}). A judge that read the authored string as written
 * would answer for a value no client ever opens.
 *
 * The cleaned string carries a map back to the authored one, so a read
 * redactor rewrites the credential part at the position the write door
 * judged — in the authored string — and leaves every other character, the
 * surrounding and deleted ones included, byte for byte.
 */

/** U+0000 to U+0020: the C0 control characters and space a URL parser trims from both ends. */
function isC0ControlOrSpace(code: number): boolean {
  return code <= 0x20;
}

/** ASCII tab, LF and CR: what a URL parser deletes from anywhere in a URL. */
function isAsciiTabOrNewline(code: number): boolean {
  return code === 0x09 || code === 0x0a || code === 0x0d;
}

/**
 * `value` with every ASCII tab, LF and CR deleted — the parser's deletion
 * applied to a piece of a URL (a query pair), where the trim of the whole
 * string does not reach. The input itself when it holds none.
 */
export function withoutAsciiTabOrNewline(value: string): string {
  let out = '';
  let changed = false;
  for (let i = 0; i < value.length; i += 1) {
    if (isAsciiTabOrNewline(value.charCodeAt(i))) changed = true;
    else out += value[i];
  }
  return changed ? out : value;
}

/** A string as a URL parser reads it, mapped back to the authored string. */
export interface UrlAsParsed {
  /** The cleaned string: trimmed, and with every ASCII tab, LF and CR deleted. */
  readonly text: string;
  /**
   * For each index of {@link UrlAsParsed.text}, the offset in the authored
   * string the character came from; one more entry, at `text.length`, is the
   * authored offset where the trimmed span ends.
   */
  readonly rawOffsets: readonly number[];
}

/** `value` cleaned as a URL parser cleans it (module note), with the offset map back to `value`. */
export function urlAsParsed(value: string): UrlAsParsed {
  let start = 0;
  let end = value.length;
  while (start < end && isC0ControlOrSpace(value.charCodeAt(start))) start += 1;
  while (end > start && isC0ControlOrSpace(value.charCodeAt(end - 1))) end -= 1;
  let text = '';
  const rawOffsets: number[] = [];
  for (let i = start; i < end; i += 1) {
    if (isAsciiTabOrNewline(value.charCodeAt(i))) continue;
    text += value[i];
    rawOffsets.push(i);
  }
  rawOffsets.push(end);
  return { text, rawOffsets };
}

/** `scheme://` or a scheme-relative `//`: where an authority starts. */
const AUTHORITY_START_RE = /^(?:[a-z][a-z0-9+.-]*:)?\/\//i;

/** A leading `scheme:`, the scheme captured. */
const SCHEME_RE = /^([a-z][a-z0-9+.-]*):/i;

/**
 * The special schemes (WHATWG URL Standard) after which a URL parser starts
 * the authority, and so reads a userinfo, past however many `/` or `\`
 * follow the scheme — none included. `file`, the remaining special scheme,
 * carries no userinfo.
 */
const AUTHORITY_SPECIAL_SCHEMES: ReadonlySet<string> = new Set(['ftp', 'http', 'https', 'ws', 'wss']);

/**
 * The offset in `text` (a cleaned string, {@link urlAsParsed}) where its
 * authority starts, or `undefined` when it has none: after a special scheme
 * ({@link AUTHORITY_SPECIAL_SCHEMES}, in any letter case) and the whole run of
 * `/` and `\` that follows it, however long, as a URL parser reads it;
 * otherwise after `scheme://` or a scheme-relative `//`.
 */
function authorityStart(text: string): number | undefined {
  const scheme = SCHEME_RE.exec(text);
  if (scheme && AUTHORITY_SPECIAL_SCHEMES.has(scheme[1]!.toLowerCase())) {
    let start = scheme[0].length;
    while (start < text.length && (text[start] === '/' || text[start] === '\\')) start += 1;
    return start;
  }
  return AUTHORITY_START_RE.exec(text)?.[0].length;
}

/** Where the userinfo of an authored string sits, and what a URL parser reads there. */
export interface UrlUserinfoSpan {
  /** Offset in the authored string where the userinfo starts. */
  start: number;
  /** Offset in the authored string of the `@` that ends the userinfo. */
  end: number;
  /** The userinfo as a URL parser reads it (cleaned; percent-encoding preserved). */
  userinfo: string;
  /** Offset in the authored string of the userinfo's FIRST `:`, or `-1` when it has none. */
  colon: number;
}

/**
 * The userinfo of `value`, or `undefined` when it carries none — the ONE
 * userinfo boundary parse of both metadata doors that judge a URL credential:
 * the datasource write door's accessors (`urlUserinfoPassword`,
 * `urlUserinfoUsername`) read {@link UrlUserinfoSpan.userinfo}, the datasource
 * read redactor (`redactUrlPassword`) rewrites the password at the offsets,
 * and the connector entry judges and rewrites the whole userinfo at them — so
 * each read rewrites exactly what its write refuses.
 *
 * Deliberately NOT `new URL()`: real DSNs take forms WHATWG parsing rejects or
 * mangles (postgres/mongo multi-host `user:pass@h1:5432,h2:5432/db` throws
 * `ERR_INVALID_URL`, bare `:memory:`, `file:` paths), and a parse that throws
 * on the exact inputs it must judge would fail open. The boundaries are read
 * on the cleaned string ({@link urlAsParsed}):
 *
 *  - for a special scheme — `http`, `https`, `ws`, `wss`, `ftp`, in any letter
 *    case — the authority starts where a URL parser starts it: after the whole
 *    run of `/` and `\` that follows the scheme, however long, none included
 *    (`https:host`, `https:/host`, `https:\host` and `https:///host` each have
 *    the authority `host`);
 *  - for any other scheme, and with no scheme, the authority is RFC 3986's:
 *    what follows `scheme://` or a scheme-relative `//`;
 *  - either way the authority runs up to the first `/`, `?` or `#` — a `:` or
 *    `@` in a path or query is never userinfo. A `\` does not end it: a URL
 *    parser ends a special scheme's authority there, an RFC 3986 parser (the
 *    libsql client's) does not, and the longer authority holds every userinfo
 *    either reads;
 *  - userinfo ends at the LAST `@` in the authority (a malformed literal `@`
 *    inside a password must not decide how much of it goes unjudged).
 *
 * A string with no authority — a non-special scheme with no `//` (sqlite/turso
 * `file:` paths, `libsql:host`), `:memory:` — answers `undefined`.
 */
export function urlUserinfoSpan(value: string): UrlUserinfoSpan | undefined {
  const { text, rawOffsets } = urlAsParsed(value);
  const userinfoStart = authorityStart(text);
  if (userinfoStart === undefined) return undefined;
  const rest = text.slice(userinfoStart);
  const authorityEnd = rest.search(/[/?#]/);
  const authority = authorityEnd === -1 ? rest : rest.slice(0, authorityEnd);
  const at = authority.lastIndexOf('@');
  if (at === -1) return undefined;
  const userinfo = authority.slice(0, at);
  const colon = userinfo.indexOf(':');
  return {
    start: rawOffsets[userinfoStart]!,
    end: rawOffsets[userinfoStart + at]!,
    userinfo,
    colon: colon === -1 ? -1 : rawOffsets[userinfoStart + colon]!,
  };
}

/** Is what follows a host's `:` a port number, or absent? A bracketed IPv6 address keeps its own colons. */
function hasPortOrNone(host: string): boolean {
  const rest = host.startsWith('[') ? host.slice(host.indexOf(']') + 1) : host;
  const colon = rest.indexOf(':');
  if (colon === -1) return true;
  const port = rest.slice(colon + 1);
  return port === '' || (/^[0-9]+$/.test(port) && Number(port) <= 65535);
}

/**
 * The one scheme whose client takes a comma-separated host list
 * (`mongodb://h1:27017,h2:27017`). `pg`, `mysql2` and the libsql client refuse
 * one, so under their schemes the text after the `:` is judged whole.
 */
const HOST_LIST_SCHEME_RE = /^mongodb(?:\+srv)?:/i;

/** Where the login of an address no client can read sits ({@link unreadableLoginSpan}). */
export interface UnreadableLoginSpan {
  /** Offset in the authored string of the FIRST `:` of the authority. */
  colon: number;
  /** Offset in the authored string of the LAST `@` of the whole address. */
  end: number;
  /**
   * Is it certain that a login was written and that `end` is where the host
   * starts? Then the address without the span is the address its author meant.
   * It is not certain with a second `@`, or where the text reads as well as an
   * address with no login: a host list, an IPv6 host or a number after the `:`,
   * a `?name=value` before the `@`, or something else than a host after it. (A
   * word for a port and an `@` in the path read like a login too; no address with
   * such a port ever connected.)
   */
  hostIsCertain: boolean;
}

/** `host`, `host:port` or a comma list of them, up to the path, query, fragment or the end. */
const HOSTS_THEN_END_RE = /^(?:\[[0-9a-f:.]+\]|[a-z0-9._-]+)(?::[0-9]+)?(?:,[a-z0-9._-]+(?::[0-9]+)?)*(?=[/?#]|$)/i;

/**
 * The login of an address no database client can read, or `undefined` for every
 * other string: the authority holds no `@`, what follows a `:` in it is not a
 * port number, and an `@` stands further on. An address reads that way when a
 * reserved character of its password (`/`, `?` or `#`) is written as it is
 * instead of percent-encoded (`mysql://user:pa/ss@host/db`): the character ends
 * the authority inside the password.
 *
 * The datasource write door refuses such an address and the datasource read
 * leaves out everything from the `:` to the last `@`, judged here once for both.
 * It is a function beside {@link urlUserinfoSpan}: that one reads what a client
 * reads, this one an address no client reads.
 *
 * A readable address stays what it is, whatever its path or query holds: a host
 * with no port (`https://host/a:b@c`), a mongodb host list
 * (`mongodb://h1:27017,h2:27017/db?x=a@b`), a bracketed IPv6 host.
 * A `file:` url names a path and has no login.
 */
export function unreadableLoginSpan(value: string): UnreadableLoginSpan | undefined {
  const { text, rawOffsets } = urlAsParsed(value);
  const start = authorityStart(text);
  if (start === undefined || /^file:/i.test(text)) return undefined;
  const length = text.slice(start).search(/[/?#]/);
  if (length === -1) return undefined;
  const authority = text.slice(start, start + length);
  const at = text.lastIndexOf('@');
  const hosts = HOST_LIST_SCHEME_RE.test(text) ? authority.split(',') : [authority];
  if (authority.includes('@') || at < start || hosts.every(hasPortOrNone)) return undefined;
  const login = text.slice(start, at);
  const hostIsCertain = !login.includes('@')
    && !/^\[|^[^/?#]*,|^[^:]*:[0-9]+[/?#]|\?[^=]*=/.test(login)
    && HOSTS_THEN_END_RE.test(text.slice(at + 1));
  return { colon: rawOffsets[start + authority.indexOf(':')]!, end: rawOffsets[at]!, hostIsCertain };
}

/**
 * A query key or value (one side of a pair already split at `&` and its first
 * `=`) as `URLSearchParams` reads it, which is what `mysql2`, `pg` and `mongodb`
 * read a query through: `+` is a space, `%XX` is a byte, and the bytes are read
 * as UTF-8 with U+FFFD where they are none. A `%` with no two hex digits after
 * it stays as it is. The libsql client throws on what is no UTF-8. Nothing
 * throws here.
 */
export function decodeQueryPart(raw: string): string {
  return new URLSearchParams(`x=${raw}`).get('x') ?? '';
}

/** The raw `key=value` pairs of a URL-ish string's query: from the first `?` to the `#`, split on `&`. */
export function urlQueryPairs(value: string): string[] {
  const hashIdx = value.indexOf('#');
  const head = hashIdx === -1 ? value : value.slice(0, hashIdx);
  const queryIdx = head.indexOf('?');
  return queryIdx === -1 ? [] : head.slice(queryIdx + 1).split('&');
}

/**
 * The secret members of the TLS options object a client takes. `mysql2@3.26.1`
 * hands `ca`, `cert`, `ciphers`, `crl`, `ecdhCurve`, `key`, `maxVersion`,
 * `minVersion`, `passphrase`, `pfx`, `secureOptions` and `sigalgs` to
 * `tls.createSecureContext` (`lib/tls_secure_context.js`); these three are the
 * secret ones, the rest is public.
 */
export const SSL_SECRET_MEMBERS: readonly string[] = ['key', 'passphrase', 'pfx'];

/**
 * The text of an `ssl` query parameter as the client reads it, and the TLS
 * options object it holds, if it holds one. An array is an object to the client
 * and opens TLS, but none of its members is an option: `options` is `{}`.
 */
function sslParam(rawValue: string): { text: string; options?: Record<string, unknown>; isArray?: true } {
  const text = decodeQueryPart(withoutAsciiTabOrNewline(rawValue));
  try {
    const parsed: unknown = JSON.parse(text);
    if (Array.isArray(parsed)) return { text, options: {}, isArray: true };
    if (parsed && typeof parsed === 'object') return { text, options: parsed as Record<string, unknown> };
  } catch {
    // No JSON: a profile name, or nothing the client reads.
  }
  return { text };
}

/**
 * The {@link SSL_SECRET_MEMBERS} the raw value of an `ssl` query parameter
 * holds: the members of the JSON object it decodes to, in any letter case, with
 * a non-empty value. A value that is no JSON object gives the client no TLS
 * options; it is judged by the member names it spells (`"key":`).
 */
export function sslParamSecretMembers(rawValue: string): string[] {
  const { text, options, isArray } = sslParam(rawValue);
  const named = options && !isArray
    ? Object.entries(options).filter(([, member]) => Boolean(member)).map(([name]) => name.toLowerCase())
    : [...text.matchAll(/"([^"\\]*)\\*"\s*:/g)].map((match) => match[1]!.toLowerCase());
  return SSL_SECRET_MEMBERS.filter((member) => named.includes(member));
}

/**
 * An `ssl` pair that holds a secret member, as the read serves it: the same
 * parameter with the rest of its TLS options, percent-encoded, so an edit of
 * another part of the address keeps `ca`, `cert` and `rejectUnauthorized`. An
 * object with nothing left, and an array, is served as `{}`, for which the
 * client still opens TLS. `undefined`, the pair left out whole, when the value
 * is neither: the client refuses such a value.
 */
export function sslPairWithoutSecrets(rawPair: string): string | undefined {
  const splitIdx = rawPair.indexOf('=');
  const { options } = sslParam(rawPair.slice(splitIdx + 1));
  if (!options) return undefined;
  const rest = Object.entries(options).filter(([name]) => !SSL_SECRET_MEMBERS.includes(name.toLowerCase()));
  return `${rawPair.slice(0, splitIdx + 1)}${encodeURIComponent(JSON.stringify(Object.fromEntries(rest)))}`;
}

/** {@link sslParamSecretMembers} over every `ssl` parameter of a URL's query, named in any letter case. */
export function urlSslSecretMembers(value: string): string[] {
  const found = urlQueryPairs(value).flatMap((rawPair) => {
    const pair = withoutAsciiTabOrNewline(rawPair);
    const splitIdx = pair.indexOf('=');
    if (splitIdx === -1 || decodeQueryPart(pair.slice(0, splitIdx)).toLowerCase() !== 'ssl') return [];
    return sslParamSecretMembers(pair.slice(splitIdx + 1));
  });
  return SSL_SECRET_MEMBERS.filter((member) => found.includes(member));
}
