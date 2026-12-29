// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { SysMetadataObject } from './sys-metadata.object.js';
import { SysMetadataHistoryObject } from './sys-metadata-history.object.js';

/**
 * A text field that declares no more than 16,383 characters is `TEXT` on MySQL,
 * 64 KB, and a larger metadata item could not be saved there. A save writes
 * both columns.
 */
describe('the stored metadata body declares more than MySQL TEXT holds', () => {
  it.each([['sys_metadata', SysMetadataObject], ['sys_metadata_history', SysMetadataHistoryObject]])('%s.metadata', (_name, object) => {
    expect((object.fields.metadata as { maxLength?: number }).maxLength).toBeGreaterThan(16_383);
  });
});
