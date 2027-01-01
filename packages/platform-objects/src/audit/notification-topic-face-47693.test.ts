// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { ObjectSchema } from '@objectstack/spec/data';
import { SysNotification } from './sys-notification.object.js';
import { SysKnowledgeSyncState } from '../system/sys-knowledge-sync-state.object.js';
import { SysSearchTerm } from '../system/sys-search-term.object.js';
import * as bundles from '../apps/translations/index.js';

/**
 * #47693: a notification event's topic declares the console's topic face,
 * which draws the sender's name for it; the stored topic and the field's type
 * stay as they are.
 */
describe('#47693: the topic of a notification event declares the topic face', () => {
  it('a text field with the face, on an object that still parses', () => {
    expect((SysNotification.fields as Record<string, unknown>).topic).toMatchObject({ type: 'text', widget: 'notification-topic' });
    expect(ObjectSchema.safeParse(SysNotification).success).toBe(true);
  });
});

/**
 * #47693: the help of a field that takes a knowledge source's name says where
 * the name is shown, never how a package's source is spelled.
 */
describe('#47693: the help about a knowledge source says where its name is read', () => {
  it('no spelling rule in the objects or in any language of the bundles', () => {
    for (const text of [SysKnowledgeSyncState, SysSearchTerm, bundles].map((it) => JSON.stringify(it))) {
      expect(text.length).toBeGreaterThan(100);
      expect(text).not.toContain('NAMESPACE-NAME');
    }
  });
});
