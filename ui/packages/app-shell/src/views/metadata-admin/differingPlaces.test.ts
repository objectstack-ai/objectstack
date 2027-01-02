// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D5] The places where two versions of a definition differ, in the
 * words of its editor.
 */

import { beforeAll, describe, expect, it } from 'vitest';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
import { differingPlaces } from './differingPlaces';

type Doc = Record<string, any>;
const ZH = 'zh-CN';
beforeAll(() => loadStudioCatalogue(ZH));

const changed = (doc: Doc, by: (copy: Doc) => void): Doc => {
  const copy = JSON.parse(JSON.stringify(doc)) as Doc;
  by(copy);
  return copy;
};
const places = (type: string, a: Doc, by: (copy: Doc) => void, locale = ZH) => differingPlaces(type, a, changed(a, by), locale);

const OBJECT: Doc = {
  name: 'leave',
  label: '请假单',
  fields: { days: { type: 'number', label: '天数', min: 0 }, note: { type: 'text', label: { 'zh-CN': '说明', en: 'Note' } } },
  listViews: { all: { columns: [{ field: 'days' }] }, mine: { columns: [{ field: 'note' }] } },
};

describe('differingPlaces', () => {
  it('names a property by the label of its form, and a field by its own label', () => {
    expect(places('object', OBJECT, (o) => { o.label = '假单'; })).toEqual([{ where: '显示名称', a: '请假单', b: '假单' }]);
    expect(places('object', OBJECT, (o) => { o.fields.days.min = 1; })).toEqual([{ where: '字段 · 天数 · 最小值', a: 0, b: 1 }]);
    expect(places('object', OBJECT, (o) => { o.fields.days.min = 1; }, 'en-US')[0].where).toBe('Fields · 天数 · Min');
    // A label kept in several languages is said in the reader's.
    expect(places('object', OBJECT, (o) => { o.fields.note.required = true; })[0].where).toMatch(/^字段 · 说明 · /);
  });

  it('takes a field that one side has for one place, and a renamed field by its new label', () => {
    expect(places('object', OBJECT, (o) => { o.fields.more = { type: 'text', label: '更多' }; })).toEqual([{ where: '字段 · 更多', a: undefined, b: { type: 'text', label: '更多' } }]);
    expect(places('object', OBJECT, (o) => { delete o.fields.days; })).toEqual([{ where: '字段 · 天数', a: OBJECT.fields.days, b: undefined }]);
    expect(places('object', OBJECT, (o) => { o.fields.days.label = '几天'; })).toEqual([{ where: '字段 · 几天 · 显示名称', a: '天数', b: '几天' }]);
  });

  it('says the order of fields, list views and the elements of a list, and of nothing else', () => {
    const turned = (map: Doc) => Object.fromEntries(Object.entries(map).reverse());
    expect(places('object', OBJECT, (o) => { o.fields = turned(o.fields); })).toEqual([{ where: '字段 · 顺序', a: ['days', 'note'], b: ['note', 'days'] }]);
    expect(places('object', OBJECT, (o) => { o.listViews = turned(o.listViews); })).toEqual([{ where: 'listViews · 顺序', a: ['all', 'mine'], b: ['mine', 'all'] }]);
    expect(places('app', { navigation: [{ id: 'a' }, { id: 'b' }] }, (o) => { o.navigation.reverse(); })).toEqual([{ where: '导航 · 顺序', a: ['a', 'b'], b: ['b', 'a'] }]);
    expect(places('object', OBJECT, (o) => { o.fields.days = turned(o.fields.days); })).toEqual([]);
    expect(differingPlaces('object', OBJECT, turned(OBJECT), ZH)).toEqual([]);
    // A list whose elements have no name is one value, compared by what it says.
    expect(places('hook', { rules: [{ x: 1, y: 2 }] }, (o) => { o.rules = [turned(o.rules[0])]; })).toEqual([]);
    expect(places('hook', { events: ['beforeInsert'] }, (o) => { o.events.push('afterInsert'); })).toEqual([{ where: '事件', a: ['beforeInsert'], b: ['beforeInsert', 'afterInsert'] }]);
  });

  it('names the elements of a list by their label, else by what the list names them by', () => {
    const flow: Doc = { nodes: [{ id: 'a', type: 'start', label: '开始' }, { id: 'b', type: 'notify', label: '通知', config: { to: 'x' } }], edges: [{ id: 'e1', source: 'a', target: 'b' }] };
    expect(places('flow', flow, (f) => { f.nodes[1].config.to = 'y'; })).toEqual([{ where: '节点 · 通知 · 配置 · to', a: 'x', b: 'y' }]);
    expect(places('flow', flow, (f) => { f.nodes.push({ id: 'c', label: '结束' }); f.edges.push({ id: 'e2' }); }).map((p) => p.where)).toEqual(['节点 · 结束', '连线 · e2']);
    expect(places('dashboard', { widgets: [{ id: 'w1', title: '总数' }] }, (d) => { d.widgets[0].title = '合计'; })[0].where).toMatch(/^组件 · 合计 · /);
  });

  it('takes a value that became another kind of thing for one place', () => {
    expect(places('hook', { x: { a: 1 } }, (o) => { o.x = ['a']; })).toEqual([{ where: 'x', a: { a: 1 }, b: ['a'] }]);
    expect(places('hook', { x: {} }, (o) => { o.x = []; })).toEqual([{ where: 'x', a: {}, b: [] }]);
    expect(places('hook', { x: 1 }, (o) => { delete o.x; })).toEqual([{ where: 'x', a: 1, b: undefined }]);
  });
});
