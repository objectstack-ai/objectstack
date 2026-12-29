// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { expect, it } from 'vitest';
import { SysActivity } from './sys-activity.object.js';

/**
 * A text field that declares no more than 16,383 characters is `TEXT` on MySQL,
 * 64 KB. An activity row holds a record's old and new values, so the row of a
 * larger record was refused there while the record was stored.
 */
it('sys_activity.metadata declares more than MySQL TEXT holds', () => {
  expect((SysActivity.fields.metadata as { maxLength?: number }).maxLength).toBeGreaterThan(16_383);
});
