/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The arms of the product-page blocks: `hero`, `stat`, `usage-bar`,
 * `checklist` and `tile-grid` (objectui#12197), `row-table` (#31856) and
 * `avatar-stack`, registered by `@object-ui/app-shell`.
 *
 * Each arm accepts the node a product page authors — props in `properties`,
 * copy as a string or an inline translation map, the spec's API binding as
 * `dataSource`, and a whole-string `${…}` hole where a value may come from the
 * bound response — and refuses what its renderer would not honour.
 */

import { describe, expect, it } from 'vitest';

import { StrictAnyComponentSchema, safeValidateSchema } from '../zod/index.zod.js';
import { RowTableColumnSchema, RowTableRowActionSchema } from '../zod/product-blocks.zod.js';

const BINDING = { provider: 'api', read: { url: '/api/v1/cloud/home' }, path: 'data' };

/** The documents a product's welcome page writes, one per block. */
const FIXTURES = {
  hero: {
    type: 'hero',
    dataSource: BINDING,
    properties: {
      title: { en: 'Your workspace', 'zh-CN': '你的工作区' },
      avatar: { name: '${data.organization.name}', src: '${data.organization.logo}' },
      subtitle: 'Production environment',
      meta: '${data.environments[0].hostname}',
      status: 'Active',
      statusTone: 'success',
      primary: { type: 'element:button', properties: { label: 'Open', variant: 'primary' } },
      secondary: { type: 'element:button', properties: { label: 'Install app', variant: 'secondary' } },
    },
  },
  stat: { type: 'stat', dataSource: BINDING, properties: { label: 'Members', value: '${data.members.count}', hint: 'of 5 seats' } },
  'usage-bar': {
    type: 'usage-bar',
    dataSource: BINDING,
    properties: { label: 'Storage', used: '${data.storage.usedMb}', limit: 1024, unit: 'MB' },
  },
  checklist: {
    type: 'checklist',
    dataSource: BINDING,
    properties: {
      collapsedWhenDone: true,
      items: [
        { label: 'Create an environment', done: '${data.checklist.environment}' },
        { label: 'Invite a teammate', done: false, action: { type: 'element:button', properties: { label: 'Invite' } } },
      ],
    },
  },
  'tile-grid': {
    type: 'tile-grid',
    properties: {
      items: [{ label: 'CRM', href: '/apps/crm', icon: 'briefcase', caption: 'Sales' }],
      addTile: { label: 'Add app', href: '/marketplace' },
      columns: { xs: 3, md: 4 },
      fallback: 'letter',
      empty: { type: 'element:text', properties: { content: 'No apps yet' } },
    },
  },
  'row-table': {
    type: 'row-table',
    dataSource: BINDING,
    properties: {
      rows: '${data.actors}',
      columns: [
        { path: 'name', label: { en: 'Name', 'zh-CN': '名称' } },
        { path: 'lastRun.at', label: 'Last run', format: 'datetime' },
        { path: 'status', label: 'Status', format: 'enum', enum: { active: 'Active', paused: { en: 'Paused' } } },
      ],
      emptyLabel: { en: 'No agents yet' },
    },
  },
  'avatar-stack': {
    type: 'avatar-stack',
    dataSource: BINDING,
    properties: {
      items: '${data.members.first}',
      maxVisible: 4,
      total: '${data.members.count}',
      label: { en: 'Members', 'zh-CN': '成员' },
    },
  },
} as const;

describe('product-page block arms (objectui#12197)', () => {
  for (const [type, node] of Object.entries(FIXTURES)) {
    it(`accepts the \`${type}\` node a product page authors, on both faces`, () => {
      const loose = safeValidateSchema(node);
      expect(loose.success, JSON.stringify(loose.success ? null : loose.error.issues)).toBe(true);
      expect(StrictAnyComponentSchema.safeParse(node).success).toBe(true);
    });

    it(`refuses both content channels on \`${type}\``, () => {
      expect(safeValidateSchema({ ...node, children: [{ type: 'text', content: 'x' }] }).success).toBe(false);
      expect(safeValidateSchema({ ...node, body: 'x' }).success).toBe(false);
    });

    it(`refuses an undeclared prop on \`${type}\``, () => {
      expect(safeValidateSchema({ ...node, properties: { ...node.properties, colour: 'red' } }).success).toBe(false);
    });
  }

  it('accepts a bound tile list as one whole hole', () => {
    expect(safeValidateSchema({ type: 'tile-grid', dataSource: BINDING, properties: { items: '${data.apps}' } }).success).toBe(true);
  });

  it('refuses a hole that is not the whole value where the value is typed', () => {
    const node = { type: 'usage-bar', properties: { label: 'Storage', used: 'used: ${data.used}' } };
    const result = safeValidateSchema(node);
    expect(result.success).toBe(false);
  });

  it('refuses a cross-origin API binding at the arm, with the spec\'s own message', () => {
    const node = { ...FIXTURES.stat, dataSource: { provider: 'api', read: { url: 'https://evil.example/x' } } };
    const result = StrictAnyComponentSchema.safeParse(node);
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toContain('same-origin');
  });

  it('refuses an object binding on a product block, which reads none', () => {
    expect(safeValidateSchema({ ...FIXTURES.stat, dataSource: { object: 'account' } }).success).toBe(false);
  });

  it('refuses a checklist with no steps', () => {
    expect(safeValidateSchema({ type: 'checklist', properties: { items: [] } }).success).toBe(false);
  });

  describe('row-table (#31856)', () => {
    const column = (extra: Record<string, unknown>) => ({
      type: 'row-table',
      properties: { rows: [{ name: 'a' }], columns: [{ path: 'name', label: 'Name', ...extra }] },
    });

    it('accepts literal rows', () => {
      expect(safeValidateSchema(column({})).success).toBe(true);
    });

    it('refuses a format it does not draw', () => {
      expect(safeValidateSchema(column({ format: 'currency' })).success).toBe(false);
    });

    it('refuses an enum column with no label map, and a label map on a column that is not enum', () => {
      expect(safeValidateSchema(column({ format: 'enum' })).success).toBe(false);
      expect(safeValidateSchema(column({ format: 'text', enum: { a: 'A' } })).success).toBe(false);
    });

    it('refuses a column path that is not a dotted path', () => {
      expect(safeValidateSchema(column({ path: '${data.name}' })).success).toBe(false);
      expect(safeValidateSchema(column({ path: 'owner[0]' })).success).toBe(false);
    });

    it('refuses an undeclared column key, such as the prose word `header`', () => {
      expect(safeValidateSchema(column({ header: 'Name' })).success).toBe(false);
    });

    it('refuses a table with no columns, and rows that are a partial hole', () => {
      expect(safeValidateSchema({ type: 'row-table', properties: { rows: [], columns: [] } }).success).toBe(false);
      const partial = { type: 'row-table', properties: { rows: 'rows: ${data.actors}', columns: [{ path: 'a', label: 'A' }] } };
      expect(safeValidateSchema(partial).success).toBe(false);
    });
  });

  describe('row-table badge column (#41439)', () => {
    const column = (extra: Record<string, unknown>) => ({
      type: 'row-table',
      properties: { rows: [{ status: 'a' }], columns: [{ path: 'status', label: 'Status', ...extra }] },
    });

    it('accepts a badge column with tones, an enum label map, or neither', () => {
      expect(safeValidateSchema(column({ format: 'badge', tones: { active: 'success', paused: 'warning' } })).success).toBe(true);
      expect(safeValidateSchema(column({ format: 'badge', enum: { active: { en: 'Active' } }, tones: { active: 'info' } })).success).toBe(true);
      expect(safeValidateSchema(column({ format: 'badge' })).success).toBe(true);
    });

    it('accepts each of the five tones and refuses any other word, the alert severity `error` included', () => {
      const tones = (tone: string) => RowTableColumnSchema.safeParse({ path: 's', label: 'S', format: 'badge', tones: { a: tone } });
      for (const tone of ['neutral', 'info', 'success', 'warning', 'danger']) expect(tones(tone).success, tone).toBe(true);
      for (const tone of ['error', 'destructive', 'green', '']) {
        const result = tones(tone);
        expect(result.success, tone).toBe(false);
        expect(result.error?.issues.map((issue) => issue.path.join('.')), tone).toEqual(['tones.a']);
      }
    });

    it('refuses `tones` on a column that is not badge, naming the key as read only there', () => {
      for (const extra of [{}, { format: 'enum', enum: { a: 'A' } }]) {
        const result = RowTableColumnSchema.safeParse({ path: 's', label: 'S', ...extra, tones: { a: 'success' } });
        expect(result.success).toBe(false);
        expect(result.error?.issues.map((issue) => [issue.code, issue.path.join('.')])).toEqual([['custom', 'tones']]);
      }
    });
  });

  describe('row-table date column and success toast (objectstack#41403)', () => {
    it('accepts `date` on a column and on a second-line part, with no enum map or tones beside it', () => {
      const column = { path: 'sentOn', label: 'Sent', format: 'date', secondary: [{ path: 'expiresOn', format: 'date' }] };
      expect(RowTableColumnSchema.safeParse(column).success).toBe(true);
      const mapped = RowTableColumnSchema.safeParse({ path: 'sentOn', label: 'Sent', format: 'date', enum: { a: 'A' } });
      expect(mapped.error?.issues.map((issue) => issue.path.join('.'))).toEqual(['enum']);
    });

    const invite = (extra: Record<string, unknown>) =>
      RowTableRowActionSchema.safeParse({ name: 'invite', label: 'Invite again', type: 'api', target: '/api/v1/x', ...extra });

    it('accepts a success message as a string or a locale map, holes over the row and the answer included', () => {
      expect(invite({ successMessage: 'Invitation sent to {{ record.email }}' }).success).toBe(true);
      expect(invite({ successMessage: { en: 'Sent to {{ result.email }}', 'zh-CN': '邀请已发送' } }).success).toBe(true);
    });

    it.each([
      ['blank', { successMessage: ' ' }],
      ['blank in one language', { successMessage: { en: 'Sent', 'zh-CN': ' ' } }],
      ["spelled with `target`'s token", { successMessage: 'Sent to ${ctx.record.email}' }],
      ['on a url action, which toasts nothing', { type: 'url', target: '/x', successMessage: 'Opened' }],
    ])('refuses a success message %s, at the key', (_what, extra) => {
      expect(invite(extra).error?.issues.map((issue) => issue.path.join('.'))).toEqual(['successMessage']);
    });
  });

  describe('row-table message from the answer (objectstack#41478)', () => {
    const demote = (extra: Record<string, unknown>) =>
      RowTableRowActionSchema.safeParse({ name: 'demote', label: 'Make member', type: 'api', target: '/api/v1/x', ...extra });

    it('accepts a dotted path, alone or beside a success message', () => {
      expect(demote({ resultMessage: 'adminAccessNote' }).success).toBe(true);
      expect(demote({ resultMessage: 'access.note', successMessage: 'Now a member' }).success).toBe(true);
    });

    it.each([
      ['a sentence', { resultMessage: 'Now a member' }],
      ['a hole', { resultMessage: '{{ result.note }}' }],
      ['blank', { resultMessage: '' }],
      ['not a string', { resultMessage: { en: 'note' } }],
      ['on a url action, which toasts nothing', { type: 'url', target: '/x', resultMessage: 'note' }],
    ])('refuses %s, at the key', (_what, extra) => {
      expect(demote(extra).error?.issues.map((issue) => issue.path.join('.'))).toEqual(['resultMessage']);
    });
  });

  describe('row-table constant body fields (objectstack#41479)', () => {
    const setRole = (extra: Record<string, unknown>) =>
      RowTableRowActionSchema.safeParse({
        name: 'make_admin', label: 'Make admin', type: 'api', target: '/api/v1/x', values: { memberId: 'id' }, ...extra,
      });
    const REASON = { name: 'reason', label: 'Reason', type: 'text' };

    it('accepts constants of any JSON kind beside row values and inputs', () => {
      const bodyExtra = { role: 'admin', notify: false, level: 2, tags: ['a'], scope: { all: true }, note: null };
      expect(setRole({ bodyExtra, params: [REASON] }).success).toBe(true);
    });

    it.each([
      ['that a row value fills too', { bodyExtra: { role: 'admin', memberId: 'm1' } }, 'bodyExtra.memberId'],
      ['that an input fills too', { bodyExtra: { reason: 'x' }, params: [REASON] }, 'bodyExtra.reason'],
      ['the runner keeps (recordId)', { bodyExtra: { recordId: 'x' } }, 'bodyExtra.recordId'],
      ['the runner keeps (_…)', { bodyExtra: { _rowRecord: {} } }, 'bodyExtra._rowRecord'],
      ['holding a row token', { bodyExtra: { owner: '${ctx.record.owner}' } }, 'bodyExtra.owner'],
      ['holding a row token deeper in', { bodyExtra: { filter: { owner: ['${ctx.record.owner}'] } } }, 'bodyExtra.filter'],
      ['on a url action, which sends no body', { type: 'url', target: '/x', values: undefined, bodyExtra: { role: 'admin' } }, 'bodyExtra'],
    ])('refuses a constant %s, at the key', (_what, extra, path) => {
      expect(setRole(extra).error?.issues.map((issue) => issue.path.join('.'))).toEqual([path]);
    });
  });

  describe('row-table object action (objectstack#41401)', () => {
    const copy = (extra: Record<string, unknown> = {}) =>
      RowTableRowActionSchema.safeParse({
        name: 'copy_link', type: 'object_action', object: 'sys_invitation', action: 'copy_invitation_link', recordId: 'id', ...extra,
      });

    it('accepts the declared action by name, with or without a label and a row predicate', () => {
      expect(copy().success).toBe(true);
      expect(copy({ recordId: 'invitation.id', label: { en: 'Copy link' }, visible: "record.status == 'pending'" }).success).toBe(true);
    });

    it.each([
      ['no object', { object: undefined }, ['object']],
      ['no action', { action: undefined }, ['action']],
      ['no record id', { recordId: undefined }, ['recordId']],
      ['a record id that is a token', { recordId: '${ctx.record.id}' }, ['recordId']],
      ['a blank label', { label: ' ' }, ['label']],
      ['a blank predicate', { visible: ' ' }, ['visible']],
    ])('refuses %s, at the key', (_what, extra, paths) => {
      expect(copy(extra).error?.issues.map((issue) => issue.path.join('.'))).toEqual(paths);
    });

    it.each(['target', 'values', 'bodyExtra', 'confirmText', 'successMessage', 'resultMessage', 'variant', 'params'])(
      'refuses `%s`, which the declared action says',
      (key) => {
        const issues = copy({ [key]: 'x' }).error?.issues ?? [];
        expect(issues.map((issue) => [issue.code, (issue as { keys?: string[] }).keys])).toEqual([['unrecognized_keys', [key]]]);
      },
    );

    it('refuses the object keys on an `api` action, and an action type it does not run', () => {
      const api = { name: 'a', label: 'A', type: 'api', target: '/api/v1/x', object: 'sys_invitation' };
      expect(RowTableRowActionSchema.safeParse(api).success).toBe(false);
      expect(copy({ type: 'script' }).success).toBe(false);
    });
  });

  describe('tile-grid columns, fallback and empty slot', () => {
    const grid = (extra: Record<string, unknown>) => ({
      type: 'tile-grid',
      properties: { items: [{ label: 'CRM', href: '/apps/crm' }], ...extra },
    });

    it('accepts a bare count and a breakpoint object of counts from 1 to 6', () => {
      expect(safeValidateSchema(grid({ columns: 4 })).success).toBe(true);
      expect(safeValidateSchema(grid({ columns: { xs: 3, md: 4, '2xl': 6 } })).success).toBe(true);
    });

    it('refuses a count it maps no column class for, and a key outside the breakpoints', () => {
      expect(safeValidateSchema(grid({ columns: 7 })).success).toBe(false);
      expect(safeValidateSchema(grid({ columns: 0 })).success).toBe(false);
      expect(safeValidateSchema(grid({ columns: { md: 12 } })).success).toBe(false);
      expect(safeValidateSchema(grid({ columns: { phone: 3 } })).success).toBe(false);
    });

    it('refuses a fallback it does not draw', () => {
      expect(safeValidateSchema(grid({ fallback: 'initials' })).success).toBe(false);
    });

    it('accepts a plain string as the empty slot, which the block draws as one line', () => {
      expect(safeValidateSchema(grid({ empty: 'No apps yet' })).success).toBe(true);
    });
  });

  describe('avatar-stack and hero avatar', () => {
    it('accepts literal avatars, a picture included', () => {
      const node = { type: 'avatar-stack', properties: { items: [{ name: 'Ada Lovelace', src: '/avatars/ada.png' }, { name: 'Alan Turing' }] } };
      expect(safeValidateSchema(node).success).toBe(true);
    });

    it('refuses an avatar with no name, an undeclared avatar key and a partial hole for the list', () => {
      expect(safeValidateSchema({ type: 'avatar-stack', properties: { items: [{ src: '/a.png' }] } }).success).toBe(false);
      expect(safeValidateSchema({ type: 'avatar-stack', properties: { items: [{ name: 'Ada', image: '/a.png' }] } }).success).toBe(false);
      expect(safeValidateSchema({ type: 'avatar-stack', properties: { items: 'members: ${data.members}' } }).success).toBe(false);
    });

    it('refuses a maxVisible below 1 or not whole, and a negative total', () => {
      const stack = (extra: Record<string, unknown>) => ({ type: 'avatar-stack', properties: { items: [{ name: 'Ada' }], ...extra } });
      expect(safeValidateSchema(stack({ maxVisible: 0 })).success).toBe(false);
      expect(safeValidateSchema(stack({ maxVisible: 2.5 })).success).toBe(false);
      expect(safeValidateSchema(stack({ total: -1 })).success).toBe(false);
    });

    it('refuses a hero avatar with no name, or written as a bare string', () => {
      expect(safeValidateSchema({ type: 'hero', properties: { title: 'Acme', avatar: {} } }).success).toBe(false);
      expect(safeValidateSchema({ type: 'hero', properties: { title: 'Acme', avatar: 'A' } }).success).toBe(false);
    });

    it('takes a circle or square shape on a hero avatar, and on no stack avatar', () => {
      const hero = (avatar: Record<string, unknown>) => ({ type: 'hero', properties: { title: 'Acme', avatar: { name: 'Acme', ...avatar } } });
      expect(safeValidateSchema(hero({ shape: 'square', src: '/logo.png' })).success).toBe(true);
      expect(safeValidateSchema(hero({ shape: 'circle' })).success).toBe(true);
      expect(safeValidateSchema(hero({ shape: 'round' })).success).toBe(false);
      expect(safeValidateSchema(hero({ image: '/logo.png' })).success).toBe(false);
      expect(safeValidateSchema({ type: 'avatar-stack', properties: { items: [{ name: 'Ada', shape: 'square' }] } }).success).toBe(false);
    });
  });
});
