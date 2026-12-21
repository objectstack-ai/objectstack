// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An agent's write-back target as the agent's page reads it, and how its
 * fields are named in a sentence (#41535, ADR-0164 D6 and its Note of
 * 2026-12-16). Shared by the Test run and Background panels; kept apart from
 * either so neither lazily loaded panel pulls in the other.
 */

import { isZhLocale } from '../schema-field-label.js';

export interface AgentWriteBack {
  object: string;
  /** The first write-back field (the run record's `field`). */
  field: string;
  /**
   * Every write-back field, in the definition's order
   * (`agentWriteBackTargets`), when the target names several; absent reads
   * as `[field]`.
   */
  fields?: readonly string[];
}

/** The write-back fields of `writeBack`: `fields`, or the one `field`. */
export function writeBackFieldNames(writeBack: Pick<AgentWriteBack, 'field' | 'fields'>): readonly string[] {
  return writeBack.fields && writeBack.fields.length > 0 ? writeBack.fields : [writeBack.field];
}

/** Several field names as a sentence quotes them: “a”, “b” (「a」「b」 in a Chinese UI). */
export function quotedFieldList(fields: readonly string[], locale?: string): string {
  return isZhLocale(locale) ? fields.map((f) => `「${f}」`).join('') : fields.map((f) => `“${f}”`).join(', ');
}
