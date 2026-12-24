// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44310 — a record that its status locks is not called "closed".
 *
 * An app may lock a document in any status (ADR-0162), a confirmed order for
 * one, and there "closed" may be another status or none at all. The record
 * page's label and its tooltip, and the reason a list cell gives, say that the
 * record is locked and that its current status is why.
 */
import { describe, expect, it } from 'vitest';
import { builtInLocales } from '../locales';

type Tag = keyof typeof builtInLocales;

/** Per language: its words for "closed", and its word for the status. */
const WORDS: Record<Tag, { closed: RegExp; status: RegExp }> = {
  en: { closed: /closed/iu, status: /current status/u },
  'zh-Hans': { closed: /关闭|关账|结案/u, status: /当前状态/u },
  'zh-Hant': { closed: /關閉|關帳|結案/u, status: /當前狀態/u },
  ja: { closed: /クローズ|締め|終了/u, status: /現在のステータス/u },
  ko: { closed: /마감|종료|닫/u, status: /현재 상태/u },
  de: { closed: /abgeschlossen|geschlossen/iu, status: /aktuellen Status/u },
  fr: { closed: /cl[ôo]tur|ferm[ée]/iu, status: /statut actuel/u },
  es: { closed: /cerrad/iu, status: /estado actual/u },
  'pt-BR': { closed: /fechad|encerrad/iu, status: /status atual/u },
  ru: { closed: /закры/iu, status: /текущем статусе/u },
  ar: { closed: /مغلق/u, status: /حالته الحالية/u },
};

describe.each(Object.keys(builtInLocales) as Tag[])('%s — a record locked by its status', (tag) => {
  const pack = builtInLocales[tag];
  const label = pack.detail.lockedClosed;
  const tooltip = pack.detail.lockedClosedTooltip;
  const cellReason = pack.grid.readOnlyReason.closedLocked;

  it('is not called closed, on the record page or in a list', () => {
    for (const text of [label, tooltip, cellReason]) expect(text).not.toMatch(WORDS[tag].closed);
  });

  it('gives the current status as the reason, in the same words in both places', () => {
    expect(tooltip).toMatch(WORDS[tag].status);
    expect(cellReason).toBe(tooltip);
  });
});
