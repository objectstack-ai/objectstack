/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { EXPORT_MAX_ROWS } from '@objectstack/spec/browser-safe';
import { exportedFewerText, exportRowLimit } from '../export-count.js';

const t = (key: string, { held, total }: Record<string, string>) => `${key} ${held} ${total}`;

afterEach(() => vi.restoreAllMocks());

describe('exportRowLimit', () => {
  it('is the view’s own wish, up to what the door writes', () => {
    expect(exportRowLimit(undefined)).toBe(EXPORT_MAX_ROWS);
    expect(exportRowLimit(0)).toBe(EXPORT_MAX_ROWS);
    expect(exportRowLimit(100)).toBe(100);
    expect(exportRowLimit(EXPORT_MAX_ROWS + 1)).toBe(EXPORT_MAX_ROWS);
  });
});

describe('exportedFewerText', () => {
  it('says both numbers, written as the reader writes them', async () => {
    const count = async () => ({ total: 1_200_000 });
    expect(await exportedFewerText(1_000_000, count, t, 'en')).toBe('view.exportFewerRecords 1,000,000 1,200,000');
    expect(await exportedFewerText(1_000_000, count, t, 'de')).toBe('view.exportFewerRecords 1.000.000 1.200.000');
  });

  it('says nothing of a file that can hold them all', async () => {
    expect(await exportedFewerText(1_000_000, async () => ({ total: 1_000_000 }), t, 'en')).toBe('');
  });

  it('says nothing when no count is answered', async () => {
    expect(await exportedFewerText(10, async () => ({}), t, 'en')).toBe('');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await exportedFewerText(10, async () => { throw new Error('offline'); }, t, 'en')).toBe('');
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
