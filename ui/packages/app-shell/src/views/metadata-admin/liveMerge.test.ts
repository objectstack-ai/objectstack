// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** [ADR-0171 D5] An edit put together with what went live since its editor was opened. */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import '@object-ui/i18n/namespaces/studio';
import '@objectstack/metadata-core';
import { loadLiveMergeDialog, putTogether, type ClashAnswer, type LiveClash, type LiveDocument } from './liveMerge';
import { t } from './i18n';
import './LiveClashDialog';

const at = (version: string) => ({ ifMatch: version });
const FROM: LiveDocument = { body: { label: '请假', description: '旧', fields: { days: { label: '天数' } } }, pin: at('v1') };
const EDIT = { ...FROM.body, label: '假单' };
/** What the AI published: a description, and a field. */
const LIVE: LiveDocument = { body: { ...FROM.body, description: '新', fields: { days: { label: '天数' }, more: { label: '更多' } } }, pin: at('v2') };

const reading = (now: LiveDocument) => vi.fn(async () => now);
const asking = (answer: ClashAnswer) => vi.fn(async (_clash: LiveClash) => answer);

describe('putTogether', () => {
  it('sends the edit as it is while the version it was made on is live', async () => {
    const ask = asking('ours');
    const put = await putTogether(FROM, EDIT, reading({ body: { label: 'never looked at' }, pin: at('v1') }), ask);
    expect(put).toEqual({ body: EDIT, live: FROM });
    expect(put!.body).toBe(EDIT);
    expect(ask).not.toHaveBeenCalled();
  });

  it('holds what both sides changed in different places, and names the version it holds', async () => {
    const ask = asking('cancel');
    expect(await putTogether(FROM, EDIT, reading(LIVE), ask)).toEqual({
      body: { label: '假单', description: '新', fields: { days: { label: '天数' }, more: { label: '更多' } } },
      live: LIVE,
    });
    expect(ask).not.toHaveBeenCalled();
  });

  it('asks about what both changed only, and takes the side it is told, with the rest of both', async () => {
    const edit = { ...EDIT, description: '我的' };
    for (const [answer, description] of [['ours', '我的'], ['theirs', '新']] as const) {
      const ask = asking(answer);
      const body = { label: '假单', description, fields: LIVE.body.fields };
      expect(await putTogether(FROM, edit, reading(LIVE), ask)).toEqual({ body, live: LIVE });
      expect(ask.mock.calls).toEqual([[{ ours: { ...body, description: '我的' }, theirs: { ...body, description: '新' } }]]);
    }
    expect(await putTogether(FROM, edit, reading(LIVE), asking('cancel'))).toBeNull();
  });

  it('leaves an edit whose item is gone, or served with no version, to the pin it was made on', async () => {
    for (const pin of [null, { ifNoneMatch: '*' as const }]) {
      expect(await putTogether(FROM, EDIT, reading({ body: {}, pin }), asking('cancel'))).toEqual({ body: EDIT, live: FROM });
    }
  });

  it('puts an edit of an item that had no published row together with the first one', async () => {
    const from: LiveDocument = { body: FROM.body, pin: { ifNoneMatch: '*' } };
    expect((await putTogether(from, EDIT, reading(LIVE), asking('cancel')))!.body).toMatchObject({ label: '假单', description: '新' });
  });

  it('a read that fails: the pin judges the edit, and without a pin nothing is sent', async () => {
    const down = new Error('down');
    const failing = () => Promise.reject(down);
    expect(await putTogether(FROM, EDIT, failing, asking('cancel'))).toEqual({ body: EDIT, live: FROM });
    await expect(putTogether({ body: FROM.body, pin: null }, EDIT, failing, asking('cancel'))).rejects.toBe(down);
  });
});

describe('what this file loads later', () => {
  it('names only files beside it', () => {
    const source = readFileSync(path.resolve(__dirname, 'liveMerge.ts'), 'utf8');
    const loaded = [...source.matchAll(/import\('([^']+)'\)/g)].map(([, from]) => from);
    expect(loaded).toEqual(['./mergeRules.js', './LiveClashDialog.js']);
  });

  it('holds the dialog with its words', async () => {
    const dialog = await loadLiveMergeDialog('zh');
    expect(dialog.locale).toBe('zh-CN');
    expect(dialog.sayWhatCameIn).toBeTypeOf('function');
    expect(t('engine.liveMerge.nothing', dialog.locale)).not.toBe(t('engine.liveMerge.nothing', 'en'));
  });
});
