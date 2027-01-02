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

  it('names the page by the words of its Setup menu entry, in every language', () => {
    const languages = Object.entries(bundles).filter(([, b]) => (b as { apps?: unknown }).apps !== undefined);
    expect(languages.length).toBe(11);
    for (const [language, bundle] of languages) {
      const { apps, objects } = bundle as unknown as {
        apps: { setup: { navigation: Record<string, { label: string }> } };
        objects: Record<string, { fields: Record<string, { help?: string }>; _actions: Record<string, { params: Record<string, { helpText?: string }> }> }>;
      };
      const entry = apps.setup.navigation.nav_knowledge_sync_states.label;
      const terms = objects.sys_search_term;
      expect(terms.fields.knowledge_source.help, language).toContain(entry);
      expect(terms._actions.preview_terms.params.knowledge_source.helpText, language).toContain(entry);
    }
  });
});
