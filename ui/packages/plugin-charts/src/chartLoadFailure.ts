/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { classifyLoadError } from '@object-ui/react';

/**
 * What a chart whose data read FAILED tells its reader.
 *
 * ⛔ The failure box never renders the thrown error's `message`: it is written
 * for a developer (API paths, source files, the filter the request carried)
 * and is English in every locale. The box says one short localized sentence
 * per kind; the full error stays in the browser console (`ObjectChart`'s
 * `console.error`), where the person debugging it looks.
 *
 *  - `config` — the request will never succeed as authored: the server (or the
 *    client's own pre-flight) refused it as malformed, the object is not
 *    exposed through the API, or the dataset / object it names does not exist.
 *    Retrying sends the same request, so the sentence sends the reader to an
 *    administrator instead.
 *  - `forbidden` / `unauthorized` — the read was refused for this session; the
 *    list view's sentences for those two verdicts are reused, so the chart
 *    never tells a refused reader the data is merely "unavailable".
 *  - `unavailable` — everything else (a 5xx, a dropped connection): try later.
 *
 * Classification rides on the shared `classifyLoadError` (status / code), plus
 * the codes the analytics transport throws for a dataset read that is wrong as
 * authored, which carry no 400 status for it to see.
 */
export type ChartLoadFailureKind = 'config' | 'forbidden' | 'unauthorized' | 'unavailable';

/** Analytics transport codes for a dataset read that is wrong as authored. */
const CONFIG_CODES = new Set([
  'ANALYTICS_DATASET_NOT_FOUND',
  'ANALYTICS_QUERY_REJECTED',
  'ANALYTICS_RESULT_SHAPE_INVALID',
  'ANALYTICS_NOT_INSTALLED',
  'OBJECT_NOT_FOUND',
]);

export function chartLoadFailureKind(err: unknown): ChartLoadFailureKind {
  const kind = classifyLoadError(err);
  if (kind === 'forbidden' || kind === 'unauthorized') return kind;
  if (kind === 'rejected' || kind === 'api-disabled') return 'config';
  const e = err as Record<string, unknown> | null | undefined;
  const code = typeof e?.code === 'string' ? e.code.toUpperCase() : '';
  const status = [e?.httpStatus, e?.status, e?.statusCode].find((s): s is number => typeof s === 'number');
  if (CONFIG_CODES.has(code) || status === 404) return 'config';
  return 'unavailable';
}

/**
 * The sentence under the failure title, per kind. Literal `t` calls, so the
 * i18n key gates see every key this file reads.
 */
export function chartLoadFailureMessage(kind: ChartLoadFailureKind, t: (key: string) => string): string {
  switch (kind) {
    case 'config':
      return t('chart.loadFailedConfig');
    case 'forbidden':
      return t('list.loadErrorForbiddenMessage');
    case 'unauthorized':
      return t('list.loadErrorUnauthorizedMessage');
    case 'unavailable':
      return t('chart.loadFailedUnavailable');
  }
}
