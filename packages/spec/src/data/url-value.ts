// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The `url` field's bare-domain rule — the ONE normalisation a `url` field's
 * value goes through on its way to storage, shared by the server's write doors
 * (`@objectstack/objectql`'s write-door rewrite) and the Console's `UrlField`
 * (on blur, and for the read-only link), so client and server cannot drift.
 *
 * ## The rule
 *
 * A string that, trimmed, is HOST-SHAPED and carries no scheme is stored as
 * `https://` + the trimmed value:
 *
 * | Written | Stored |
 * |---|---|
 * | `acme.example` | `https://acme.example` |
 * | `www.acme.example/path?q=1` | `https://www.acme.example/path?q=1` |
 * | `acme.example:8080` | `https://acme.example:8080` |
 * | `https://acme.example`, `ftp://x`, `/api/v1/storage/files/1`, `data:…`, `blob:…` | unchanged |
 * | `  https://acme.example  `, ` /api/v1/storage/files/1` (surrounding whitespace) | trimmed: `https://acme.example`, `/api/v1/storage/files/1` |
 * | `not a url`, `javascript:alert(1)`, `notaurl`, `3.14`, `bob@acme.example` | unchanged (the validator refuses them, `invalid_url`) |
 *
 * Host-shaped means: no whitespace; a host of at least two dot-separated
 * labels, none containing `/ ? # : @` or whitespace; the last label carries a
 * letter (a TLD — so a decimal like `3.14` is not a host), or the host is a
 * dotted-quad IPv4 address; then an optional `:port` (digits) and an optional
 * path, query or fragment starting `/`, `?` or `#`.
 *
 * ## Why it can never touch a value the validator already accepts
 *
 * The record validator's `url` pattern accepts `scheme://…`, `/…`, `data:…`
 * and `blob:…`. None of them is host-shaped: a leading `/` is not a label
 * character; in `scheme://…`, `data:…` and `blob:…` the first `:` comes before
 * any dot-separated host could end, and the only `:` a host-shaped value may
 * carry is followed by port digits and then nothing, `/`, `?` or `#` — never
 * `//` after a dot-less first label. `javascript:alert(1)` fails for the same
 * reason, so it is never turned into a link.
 *
 * Surrounding whitespace is trimmed from a value that, trimmed, is a stored
 * value (a pasted `  https://acme.example  `). No value the validator accepts
 * carries surrounding whitespace, so this too reaches only values it refused;
 * whitespace inside a value is never touched, and such a value stays refused.
 *
 * `https://` and not `http://`: the maintainer's ruling (option A) — the
 * store-normalised side, with `https://`.
 *
 * Pure: a value that does not match comes back exactly as it was, so a caller
 * can compare with `!==` to learn whether anything changed.
 */

/**
 * The scheme a bare domain is stored with on a `url` field.
 */
export const URL_FIELD_DEFAULT_SCHEME = 'https://';

// One label: anything but whitespace and the characters that end or split a
// host (`/ ? # : @ .`). Unicode labels (IDN) are admitted as typed.
const LABEL = String.raw`[^\s/?#:@.]+`;
const IPV4 = String.raw`\d{1,3}(?:\.\d{1,3}){3}`;
// A host whose LAST label carries a letter (so `3.14` is not a host), or an IPv4.
const HOST = String.raw`(?:(?:${LABEL}\.)+(?=[^\s/?#:@.]*[^\d\s/?#:@.])${LABEL}|${IPV4})`;

// The record validator's `url` pattern, as alternatives: `scheme://…`, a
// same-origin `/…` path (the storage service's file URLs), `data:…` and
// `blob:…`. Written once here so the server's pattern and the client's
// accept rule are built from the same text.
const STORED_URL = String.raw`[a-z][a-z0-9+.\-]*:\/\/[^\s]+|\/[^\s]*|data:[^\s]+|blob:[^\s]+`;
const BARE_DOMAIN = String.raw`${HOST}(?::\d{1,5})?(?:[/?#]\S*)?`;
// No `u` flag here or on the accepted pattern: under `iu`, `[a-z]` case-folds
// U+212A (Kelvin sign) and U+017F (long s), which the stored-value pattern
// (`i` only) refuses — the two would disagree on `\u212A://x`.
const HOST_SHAPED_RE = new RegExp(String.raw`^${BARE_DOMAIN}$`);

/**
 * The pattern a `url` field's STORED value must match — what the record
 * validator accepts after the write doors have applied
 * {@link normalizeUrlFieldValue}, and refuses with `invalid_url` otherwise.
 * A scheme-less string with no leading `/` (`notaurl`) does not match.
 */
export const URL_FIELD_STORED_VALUE_RE = new RegExp(String.raw`^(?:${STORED_URL})$`, 'i');

/**
 * The pattern a `url` field's WRITTEN value must match for the server to
 * accept it: a stored-value match ({@link URL_FIELD_STORED_VALUE_RE}), or a
 * value {@link normalizeUrlFieldValue} turns into one (a bare domain, or
 * either of those with surrounding whitespace). Exactly
 * `URL_FIELD_STORED_VALUE_RE.test(normalizeUrlFieldValue(v))`, as one RegExp
 * so a client form rule can carry it.
 */
export const URL_FIELD_ACCEPTED_VALUE_RE = new RegExp(
  String.raw`^\s*(?:${BARE_DOMAIN}|${STORED_URL})\s*$`,
  'i',
);

/**
 * Whether a trimmed string is a scheme-less, host-shaped URL — the values
 * {@link normalizeUrlFieldValue} prefixes. See the module header for the shape.
 */
export function isBareDomainUrl(value: string): boolean {
  return HOST_SHAPED_RE.test(value);
}

/**
 * A `url` field's value as it is stored: a scheme-less host-shaped string
 * (after trimming) gets {@link URL_FIELD_DEFAULT_SCHEME}; a stored value with
 * surrounding whitespace comes back trimmed; anything else comes back
 * unchanged, for the record validator to judge as it always has.
 */
export function normalizeUrlFieldValue(value: string): string {
  const trimmed = value.trim();
  if (isBareDomainUrl(trimmed)) return URL_FIELD_DEFAULT_SCHEME + trimmed;
  if (trimmed !== value && URL_FIELD_STORED_VALUE_RE.test(trimmed)) return trimmed;
  return value;
}
