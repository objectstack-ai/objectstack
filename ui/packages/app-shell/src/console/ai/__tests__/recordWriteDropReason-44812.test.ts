/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44812 — a known drop reason on the record-write card reads in
 * the interface language in every shipped locale; an unknown one has no text
 * here, so the card falls back to the server's.
 */
import { describe, expect, it } from 'vitest';
import { builtInLocales } from '@object-ui/i18n';
import { RECORD_WRITE_DROP_REASONS, recordWriteDropReasonText } from '../recordWriteDropReason';

const packText = (pack: unknown) => (key: string) =>
  key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], pack) as string;

describe('recordWriteDropReasonText (objectstack#44812)', () => {
  const en = packText(builtInLocales.en);

  it.each(Object.entries(builtInLocales))('%s has a text of its own for every known code', (locale, pack) => {
    for (const reason of RECORD_WRITE_DROP_REASONS) {
      const text = recordWriteDropReasonText(packText(pack), reason);
      expect(text, reason).toBeTruthy();
      expect(text, reason).not.toContain('_');
      if (!locale.startsWith('en')) expect(text, reason).not.toBe(recordWriteDropReasonText(en, reason));
    }
  });

  it('has no text for a code it does not know', () => {
    expect(recordWriteDropReasonText(en, 'some_new_code')).toBeUndefined();
    expect(recordWriteDropReasonText(en, 'constructor')).toBeUndefined();
  });
});
