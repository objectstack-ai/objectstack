// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { PageSchema } from '@objectstack/spec/ui';
import { describe, expect, it } from 'vitest';
import { runStackExpressionPasses } from './validate-expressions.js';

const objects = [
  { name: 'ticket', fields: { title: { type: 'text' }, owner: { type: 'lookup', reference: 'sys_user' } } },
  { name: 'visit', fields: { owner: { type: 'text' } } },
];
const reason = { name: 'reason', label: 'Reason', type: 'text' };
const note = (keys: Record<string, unknown>) => ({ name: 'note', label: 'Note', type: 'text', ...keys });
const button = (params: unknown[], action: Record<string, unknown> = { name: 'close_ticket' }) => ({
  type: 'element:button',
  properties: { label: 'Close', action: { type: 'api', target: '/api/v1/close', params, ...action } },
});
const page = (component: unknown, more: Record<string, unknown> = {}) => ({
  name: 'desk', label: 'Desk', type: 'app', regions: [{ name: 'main', components: [component] }], ...more,
});

/** The findings of the full check (`os validate`), which the save of a page must give too. */
const judge = (written: Record<string, unknown>) => {
  expect(PageSchema.safeParse(written).error?.issues ?? []).toEqual([]);
  const stack = { objects, pages: [written] };
  const full = runStackExpressionPasses(stack, {});
  expect(runStackExpressionPasses(stack, { runtimeWriteType: 'page' })).toEqual(full);
  return full;
};

describe('the param conditions of an action written inline on a page (#48326)', () => {
  it('refuses a misspelt param name, and names the page, the button and the param', () => {
    for (const key of ['visibleWhen', 'requiredWhen']) {
      const issues = judge(page(button([reason, note({ [key]: "record.reasn == 'x'" })])));
      expect(issues).toHaveLength(1);
      expect(issues[0]).toMatchObject({
        severity: 'error',
        where: `page 'desk'.regions[0].components[0] (element:button) · action 'close_ticket' param 'note' ${key}`,
      });
      expect(issues[0]!.message).toContain('Did you mean `record.reason`?');
    }
  });

  it('takes a condition over the params, and an action with neither key', () => {
    expect(judge(page(button([reason, note({ visibleWhen: "record.reason == 'x'", requiredWhen: 'record.reason != null' })])))).toEqual([]);
    expect(judge(page(button([reason, note({ required: true })])))).toEqual([]);
  });

  it('reads an action row, and each member of a group or a menu', () => {
    const params = [reason, note({ visibleWhen: "record.reasn == 'x'" })];
    const row = { name: 'close_ticket', label: 'Close', type: 'api', target: '/api/v1/close', params };
    for (const type of ['action:button', 'action:icon']) {
      expect(judge(page({ type, properties: row })).map((i) => i.where)).toEqual([
        `page 'desk'.regions[0].components[0] (${type}) · action 'close_ticket' param 'note' visibleWhen`,
      ]);
      expect(judge(page({ type, properties: { ...row, params: { note: 'x' } } }))).toEqual([]);
    }
    for (const type of ['action:group', 'action:menu']) {
      const right = { ...row, name: 'other', params: [reason] };
      expect(judge(page({ type, properties: { label: 'More', actions: [right, row] } })).map((i) => i.where)).toEqual([
        `page 'desk'.regions[0].components[0] (${type}) · actions[1] 'close_ticket' param 'note' visibleWhen`,
      ]);
    }
  });

  it('says what a broken `requiredWhen` does there: the dialog alone judges it, and never requires the param', () => {
    for (const source of ["record.reasn == 'x'", '!record.reason', "features.sso == true"]) {
      const [issue] = judge(page(button([reason, note({ requiredWhen: source })])));
      expect(issue!.message, source).toContain('would never require the param');
      expect(issue!.message, source).not.toContain('every submit would be refused');
    }
  });

  it('reads a button inside a container, in a slot, and one whose action has no name', () => {
    const broken = [reason, note({ visibleWhen: "record.reasn == 'x'" })];
    const nested = judge(page({ type: 'page:card', properties: { title: 'Card', children: [button(broken, {})] } }));
    expect(nested.map((i) => i.where)).toEqual([
      "page 'desk'.regions[0].components[0].properties.children[0] (element:button) · action param 'note' visibleWhen",
    ]);
    const slotted = { name: 'desk', label: 'Desk', type: 'record', object: 'ticket', kind: 'slotted', regions: [], slots: { actions: button(broken) } };
    expect(judge(slotted)).toHaveLength(1);
  });

  it('judges every button, two of one name included', () => {
    const broken = [reason, note({ visibleWhen: "record.reasn == 'x'" })];
    expect(judge(page(button(broken), { regions: [{ name: 'main', components: [button(broken), button(broken)] }] }))).toHaveLength(2);
  });

  it("types a param's field by the page's object, not by the object the component is bound to", () => {
    const params = [{ field: 'owner' }, note({ visibleWhen: "record.owner.name == 'Ada'" })];
    const onRecord = { type: 'record', object: 'ticket' };
    const rebound = { ...button(params), dataSource: { object: 'visit' } };
    for (const written of [page(button(params), onRecord), page(rebound, onRecord)]) {
      const issues = judge(written);
      expect(issues).toHaveLength(1);
      expect(issues[0]!.message).toContain('a picked record is its bare id');
    }
  });

  it('types it by the object an action row names itself, ahead of the page object', () => {
    const params = [{ field: 'owner' }, note({ visibleWhen: "record.owner.name == 'Ada'" })];
    const row = (objectName?: string) => judge(page(
      { type: 'action:button', properties: { name: 'x', label: 'X', type: 'api', target: '/x', params, ...(objectName ? { objectName } : {}) } },
      { type: 'record', object: 'visit' },
    )).filter((i) => i.message.includes('a picked record is its bare id'));
    expect(row('ticket')).toHaveLength(1);
    expect(row()).toEqual([]);
  });

  it('only warns where `visible` reads `record`', () => {
    const issues = judge(page(button([reason, note({ visible: "record.reason == 'x'" })])));
    expect(issues.map((i) => i.severity)).toEqual(['warning']);
  });

  it('is not read on the save of an object', () => {
    const pages = [page(button([reason, note({ visibleWhen: "record.reasn == 'x'" })]))];
    expect(runStackExpressionPasses({ objects, pages }, { runtimeWriteType: 'object' })).toEqual([]);
  });
});
