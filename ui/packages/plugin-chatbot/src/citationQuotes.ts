/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */
import type { RecordCitationParsed } from '@objectstack/spec/ai';

/** The quotes of `citations` that cite the same record as `citation`, other than its own. */
export function siblingQuotesOf(citations: readonly RecordCitationParsed[], citation: RecordCitationParsed): string[] {
  return citations
    .filter((c) => c !== citation && c.object === citation.object && c.id === citation.id && c.quote !== citation.quote)
    .map((c) => c.quote);
}
