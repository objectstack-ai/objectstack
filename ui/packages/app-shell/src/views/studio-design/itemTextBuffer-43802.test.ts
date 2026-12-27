// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43802 — the rules of Studio's Customize editor for the names of
 * an installed app's item: what is shown in the session's language, and which
 * edit becomes a translation. `StudioBundleItemEditor.names-43802` pins the
 * editor's reads and saves around them.
 */

import { describe, it, expect } from 'vitest';
import { textKey, translationNodePath, withTextEdits } from '../itemTextSlots';
import { editShownItem, editStoredItem, readItemTexts, shownItem, type ItemTextState } from './itemTextBuffer';

type Doc = Record<string, unknown>;

const METRICS: Doc = {
  name: 'metrics',
  label: 'Metrics',
  measures: [
    { name: 'count', label: 'Tasks', aggregate: 'count' },
    { name: 'hours', label: 'Hours', aggregate: 'sum' },
  ],
};
const METRICS_ZH: Doc = { ...METRICS, label: '指标', measures: [{ name: 'count', label: '任务数' }, { name: 'hours', label: 'Hours' }] };
const VIEW: Doc = { name: 'task.board', object: 'task', label: 'Board', config: { type: 'kanban', label: 'Board' } };

const read = (type: string, stored: Doc, served: Doc | null, own?: unknown) =>
  readItemTexts(type, { stored, published: stored, served, own });
const edits = (state: ItemTextState) => Object.fromEntries([...state.edits.values()].map(({ path, text }) => [path.join('.'), text]));
/** The author's edit of the document as shown. */
const edit = (type: string, stored: Doc, texts: ItemTextState, change: (shown: Doc) => Doc, translated = true) =>
  editShownItem(type, { stored, texts }, change(shownItem(type, stored, texts)), { translated });
const measures = (doc: Doc) => doc.measures as Doc[];

describe('what is shown', () => {
  it('shows the served names in place of the stored ones, and an edit of anything else stores none of them', () => {
    const texts = read('dataset', METRICS, METRICS_ZH);
    expect(shownItem('dataset', METRICS, texts)).toEqual({
      ...METRICS,
      label: '指标',
      measures: [{ name: 'count', label: '任务数', aggregate: 'count' }, measures(METRICS)[1]],
    });
    const next = edit('dataset', METRICS, texts, (doc) => ({
      ...doc,
      measures: measures(doc).map((m, i) => (i === 0 ? { ...m, aggregate: 'sum' } : m)),
    }));
    expect(next.stored).toEqual({ ...METRICS, measures: [{ name: 'count', label: 'Tasks', aggregate: 'sum' }, measures(METRICS)[1]] });
    expect(edits(next.texts)).toEqual({});
  });

  it('shows a name the draft changed as it stands, unless the customization package translates it', () => {
    const stored = { ...METRICS, label: 'Team metrics' };
    const docs = { stored, published: METRICS, served: METRICS_ZH };
    expect(shownItem('dataset', stored, readItemTexts('dataset', { ...docs, own: undefined })).label).toBe('Team metrics');
    expect(shownItem('dataset', stored, readItemTexts('dataset', { ...docs, own: { label: '团队指标' } })).label).toBe('团队指标');
  });

  it('leaves a name stored as one text per language alone', () => {
    const stored = { ...METRICS, label: { en: 'Metrics', 'zh-CN': '指标' } };
    const texts = read('dataset', stored, { ...stored, label: '别的' });
    expect(shownItem('dataset', stored, texts).label).toEqual(stored.label);
    const next = edit('dataset', stored, texts, (doc) => ({ ...doc, label: { en: 'Metrics', 'zh-CN': '新指标' } }));
    expect(next.stored.label).toEqual({ en: 'Metrics', 'zh-CN': '新指标' });
    expect(edits(next.texts)).toEqual({});
  });
});

describe('which edit is a translation', () => {
  it('a name typed in another language keeps the stored one, at every level', () => {
    const next = edit('dataset', METRICS, read('dataset', METRICS, METRICS_ZH), (doc) => ({
      ...doc,
      description: '看板用',
      measures: measures(doc).map((m, i) => (i === 1 ? { ...m, label: '工时' } : m)),
    }));
    expect(next.stored).toEqual(METRICS);
    expect(edits(next.texts)).toEqual({ description: '看板用', 'measures.hours.label': '工时' });
    expect(shownItem('dataset', next.stored, next.texts)).toMatchObject({ label: '指标', description: '看板用' });
  });

  it('CONTROL: typed in the source language, with no translation shown, it is the name itself', () => {
    const next = edit('dataset', METRICS, read('dataset', METRICS, METRICS), (doc) => ({ ...doc, label: 'KPIs' }), false);
    expect(next.stored.label).toBe('KPIs');
    expect(edits(next.texts)).toEqual({});
  });

  it('over a translation the author was shown, it is one in the source language too', () => {
    const next = edit('dataset', METRICS, read('dataset', METRICS, { ...METRICS, label: 'The metrics' }), (doc) => ({ ...doc, label: 'KPIs' }), false);
    expect(next.stored.label).toBe('Metrics');
    expect(edits(next.texts)).toEqual({ label: 'KPIs' });
  });

  it('an emptied box stays empty, drops the translation and keeps the stored name', () => {
    const next = edit('dataset', METRICS, read('dataset', METRICS, METRICS_ZH), (doc) => ({ ...doc, label: '' }));
    expect(next.stored.label).toBe('Metrics');
    expect(edits(next.texts)).toEqual({ label: null });
    expect(shownItem('dataset', next.stored, next.texts).label).toBe('');
  });

  it('a part added in the edit is stored as typed', () => {
    const next = edit('dataset', METRICS, read('dataset', METRICS, METRICS_ZH), (doc) => ({
      ...doc,
      measures: [...measures(doc), { name: 'late', label: '逾期' }],
    }));
    expect(measures(next.stored)).toEqual([...measures(METRICS), { name: 'late', label: '逾期' }]);
    expect(edits(next.texts)).toEqual({});
  });

  it('a part given another key keeps its stored name, and its translation follows it', () => {
    const next = edit('dataset', METRICS, read('dataset', METRICS, METRICS_ZH), (doc) => ({
      ...doc,
      measures: measures(doc).map((m, i) => (i === 0 ? { ...m, name: 'total' } : m)),
    }));
    expect(measures(next.stored)[0]).toEqual({ name: 'total', label: 'Tasks', aggregate: 'count' });
    expect(edits(next.texts)).toEqual({ 'measures.count.label': null, 'measures.total.label': '任务数' });
  });

  it('a view’s settings keep the stored name beside the stored label', () => {
    const next = edit('view', VIEW, read('view', VIEW, { ...VIEW, label: '看板' }), (doc) => ({
      ...doc,
      label: '大看板',
      config: { ...(doc.config as Doc), label: '大看板' },
    }));
    expect(next.stored).toEqual(VIEW);
    expect(edits(next.texts)).toEqual({ label: '大看板' });
  });

  it('a view’s emptied name stays empty in the settings too, and the next one typed starts from nothing', () => {
    /** As the designer's Name box reads it (`ViewVariantInspector`) and writes it. */
    const box = (doc: Doc) => doc.label || (doc.config as Doc).label || '';
    const typed = (label: string) => (doc: Doc) => ({ ...doc, label, config: { ...(doc.config as Doc), label } });
    const texts = read('view', VIEW, { ...VIEW, label: '看板' });
    expect(shownItem('view', VIEW, texts)).toEqual({ ...VIEW, label: '看板', config: { type: 'kanban', label: '看板' } });
    const emptied = edit('view', VIEW, texts, typed(''));
    expect(emptied.stored).toEqual(VIEW);
    expect(edits(emptied.texts)).toEqual({ label: null });
    expect(box(shownItem('view', VIEW, emptied.texts))).toBe('');
    const next = edit('view', VIEW, emptied.texts, typed('新'));
    expect(next.stored).toEqual(VIEW);
    expect(box(shownItem('view', VIEW, next.texts))).toBe('新');
    // The stored text itself typed as this language's name.
    const same = edit('view', VIEW, texts, typed('Board'));
    expect(same.stored).toEqual(VIEW);
    expect(edits(same.texts)).toEqual({ label: 'Board' });
  });

  it('an edit of a view’s settings alone stores no shown name in them', () => {
    const next = edit('view', VIEW, read('view', VIEW, { ...VIEW, label: '看板' }), (doc) => ({
      ...doc,
      config: { ...(doc.config as Doc), type: 'grid' },
    }));
    expect(next.stored).toEqual({ ...VIEW, config: { type: 'grid', label: 'Board' } });
    expect(edits(next.texts)).toEqual({});
  });

  it('CONTROL: a type whose names have no such translation is edited as it stands', () => {
    const flow = { name: 'escalate', label: 'Escalate' };
    const next = edit('flow', flow, read('flow', flow, { ...flow, label: '升级' }), (doc) => ({ ...doc, label: '上报' }));
    expect(next.stored.label).toBe('上报');
    expect(edits(next.texts)).toEqual({});
  });
});

describe('an edit of the stored document itself', () => {
  it('shows the changed name as written, and one the customization package translates in its translation', () => {
    const shipped = read('dataset', METRICS, METRICS_ZH);
    const changed = { ...METRICS, label: 'KPIs' };
    expect(shownItem('dataset', changed, editStoredItem('dataset', { stored: METRICS, texts: shipped }, changed).texts)).toMatchObject({
      label: 'KPIs',
      measures: [{ label: '任务数' }, { label: 'Hours' }],
    });
    const own = read('dataset', METRICS, METRICS_ZH, { label: '指标' });
    expect(shownItem('dataset', changed, editStoredItem('dataset', { stored: METRICS, texts: own }, changed).texts).label).toBe('指标');
  });
});

describe('the translation item', () => {
  it('finds a view’s names under its object, by the view’s own key', () => {
    expect(translationNodePath('view', 'task.board', VIEW)).toEqual(['objects', 'task', '_views', 'board']);
    expect(translationNodePath('view', 'board', { object: 'task' })).toEqual(['objects', 'task', '_views', 'board']);
    expect(translationNodePath('view', 'board', {})).toBeNull();
    expect(translationNodePath('page', 'home', {})).toEqual(['pages', 'home']);
  });

  it('sets and drops texts, keeps the others, and answers null for no change', () => {
    const stored = { datasets: { metrics: { label: '指标', measures: { count: { label: '数' } } } } };
    const node = ['datasets', 'metrics'];
    expect(withTextEdits(stored, node, [[['measures', 'count', 'label'], null], [['description'], '说明']])).toEqual({
      datasets: { metrics: { label: '指标', description: '说明' } },
    });
    expect(withTextEdits(stored, node, [[['label'], '指标']])).toBeNull();
    expect(withTextEdits({}, node, [[['label'], null]])).toBeNull();
    expect(textKey(['a', 'b'])).not.toBe(textKey(['a.b']));
  });
});
