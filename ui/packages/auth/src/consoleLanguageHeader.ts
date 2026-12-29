/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/** Whether `url` is one of the platform's API paths. */
export function isApiPath(url: string): boolean {
  return /\/api\//i.test(url);
}

/**
 * State the console's language on a request to an API path, so the server
 * words its labels and refusals in the language the person chose, not the
 * browser's. The one rule of this package's two fetch wrappers,
 * `createAuthenticatedFetch` and the auth client's bearer fetch.
 *
 * The language is `<html lang>`, which the i18n provider keeps in sync with the
 * language switcher; it is read on every call, so the first request after a
 * switch already carries the new one. An `Accept-Language` the caller set
 * stays, a document that names no language adds nothing, and neither does a URL
 * outside the API.
 *
 * For a console whose API is on another origin, a language tag is a
 * CORS-safelisted `Accept-Language` value: the header needs no entry in the
 * server's `Access-Control-Allow-Headers` and causes no preflight of its own.
 */
export function stateConsoleLanguage(headers: Headers, url: string): void {
  if (!isApiPath(url) || headers.has('Accept-Language') || typeof document === 'undefined') return;
  const lang = document.documentElement.lang;
  if (lang) headers.set('Accept-Language', lang);
}
