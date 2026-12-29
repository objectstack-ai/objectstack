/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The `url` field's two client-side rules (objectstack#40630), both read from
 * `@objectstack/spec/data` so the Console and the server cannot drift:
 *
 * - {@link urlFieldLinkHref}: where a read-only url value links to. The value
 *   goes through the spec's bare-domain rule (`acme.example` →
 *   `https://acme.example`), and links only http(s) values and same-origin
 *   root-relative paths (`/api/v1/storage/files/ID`: a leading `/` not
 *   followed by another `/`). Every other scheme renders as plain text.
 *   `UrlField` (read-only) and the url cell renderer (list and detail views)
 *   both ask it.
 * - {@link URL_FIELD_CLIENT_PATTERN}: the pattern the record form and the
 *   inline grid check a written url value against — the server's accept set
 *   after the rule, not a narrower `http(s)` copy of it.
 */
import { normalizeUrlFieldValue, URL_FIELD_ACCEPTED_VALUE_RE } from '@objectstack/spec/browser-safe';

// http(s), or a same-origin root-relative path. `//host` is protocol-relative
// (another origin) and does not qualify; nor does `/\host`, which browsers
// read as `//host`, nor a path carrying whitespace or a control character
// (browsers drop tab and newline, so `/` TAB `/host` would become `//host`).
// eslint-disable-next-line no-control-regex -- C0 controls and DEL are the characters rejected
const LINKABLE_RE = /^(?:https?:\/\/|\/(?![/\\])[^\s\x00-\x1f\x7f]*$)/i;

/**
 * The link target for a read-only url value, or `undefined` when the value
 * must render as plain text. Links only http(s) values and same-origin
 * root-relative paths.
 */
export function urlFieldLinkHref(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const href = normalizeUrlFieldValue(value);
  return LINKABLE_RE.test(href) ? href : undefined;
}

/**
 * The client-side url check: the server's accept set after the bare-domain
 * rule (`acme.example`, `ftp://x`, `/api/v1/storage/files/1` and `data:…` are
 * accepted; `not a url` is refused).
 */
export const URL_FIELD_CLIENT_PATTERN: RegExp = URL_FIELD_ACCEPTED_VALUE_RE;
