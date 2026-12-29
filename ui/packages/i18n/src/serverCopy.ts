/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Copy the SERVER writes: one sentence or label sent in several languages as a
 * map keyed by language code. One reader and one pick for every console surface
 * that draws such a map, so the same answer reads in the same language in the
 * AI banner and under the chat box.
 *
 * For a value an app AUTHOR localized, use `pickLocalized`: that one also takes
 * plain strings, `default` keys and languages outside the platform table.
 *
 * @module serverCopy
 */

import type { PlatformLocaleTag } from '@objectstack/spec/system';
import { resolveBuiltInLanguage } from './locales/registry.js';

/**
 * One text in the languages the server wrote it in, keyed by the platform
 * locale table's tags (`zh-Hans`, never the `zh` or `zh-CN` it may be sent
 * under). English is always there: it is the last fallback.
 */
export type ServerCopy = { en: string } & Partial<Record<PlatformLocaleTag, string>>;

/**
 * The copy, one text per platform language; `null` when `value` has no English.
 * A key is read through the platform's read aliases (`zh`, `zh-CN` → `zh-Hans`,
 * `ja-JP` → `ja`); one that names no platform language, or holds no string, is
 * only absent. Sent under both spellings, the platform's own tag wins.
 */
export function readServerCopy(value: unknown): ServerCopy | null {
  if (!value || typeof value !== 'object') return null;
  const out: Partial<Record<PlatformLocaleTag, string>> = {};
  for (const [key, text] of Object.entries(value)) {
    if (typeof text !== 'string') continue;
    const tag = resolveBuiltInLanguage(key) as PlatformLocaleTag | null;
    if (tag && (key === tag || out[tag] === undefined)) out[tag] = text;
  }
  const { en } = out;
  return en === undefined ? null : { ...out, en };
}

/**
 * The text for `language`, read through the same aliases (`pt` → `pt-BR`).
 * Traditional Chinese with no text of its own reads the Simplified one; any
 * other language the server left out, English.
 */
export function serverCopyFor(copy: ServerCopy, language: string | undefined): string {
  const tag = resolveBuiltInLanguage(language ?? '') as PlatformLocaleTag | null;
  const own = tag ? copy[tag] : undefined;
  return own ?? (tag === 'zh-Hant' ? copy['zh-Hans'] : undefined) ?? copy.en;
}
