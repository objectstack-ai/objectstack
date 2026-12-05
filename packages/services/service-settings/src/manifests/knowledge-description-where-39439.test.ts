// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → Knowledge says where the rest of the knowledge setup lives (#39439,
 * item 1).
 *
 * The page holds the indexing defaults only. Its description used to call it
 * the vector-store backend for knowledge sources, so an administrator setting
 * up a knowledge base looked here for the embedding provider and for the
 * sources, and found neither. The provider is chosen on the AI Model Service
 * page, in its Embedder group; the sources are created in App Studio, under AI.
 * The settings page has no link mechanism (an `action_button` handler's
 * `navigate` kind is declared in the spec, but the console posts every action
 * to the server), so the description names both places in plain text.
 *
 * Each place is named the way that locale names it: the AI page's title and its
 * Embedder group's title are read from the same settings pack, and App Studio's
 * name and its AI group from the Setup and Studio app bundle. A later rename of
 * either page reds this test until the description follows it.
 */

import { describe, expect, it } from 'vitest';
import { SetupAppTranslations } from '@objectstack/platform-objects';
import { knowledgeSettingsManifest } from './knowledge.manifest.js';
import { settingsBuiltinTranslations } from '../translations/index.js';

type AnyRec = Record<string, any>;

const LOCALES = ['en', 'zh-CN', 'zh-Hant', 'ja-JP', 'ko', 'es-ES', 'fr', 'pt-BR', 'ru', 'de', 'ar'] as const;

function settingsPack(locale: string): AnyRec {
  return (settingsBuiltinTranslations as AnyRec)[locale].settings;
}

function placeNames(locale: string): string[] {
  const settings = settingsPack(locale);
  const studio = (SetupAppTranslations as AnyRec)[locale].apps.studio;
  return [
    settings.ai.title,
    settings.ai.groups.embedder.title,
    studio.label,
    studio.navigation.group_ai.label,
  ];
}

describe('Setup → Knowledge names where the embedding provider is set and where sources are created', () => {
  it.each(LOCALES)('%s: the description names the AI Model Service page, its Embedder group, App Studio and its AI group', (locale) => {
    const description: unknown = settingsPack(locale).knowledge.description;
    expect(typeof description).toBe('string');
    const names = placeNames(locale);
    // Control: every name is read, so a missing key cannot pass as "contained".
    for (const name of names) expect(typeof name === 'string' && name.length > 0, `${locale}: a place name is missing`).toBe(true);
    for (const name of names) expect(description as string, `${locale}: names "${name}"`).toContain(name);
  });

  it('the manifest literal is the English pack’s description, so a deployment without the bundle reads the same sentence', () => {
    expect(knowledgeSettingsManifest.description).toBe(settingsPack('en').knowledge.description);
  });
});
