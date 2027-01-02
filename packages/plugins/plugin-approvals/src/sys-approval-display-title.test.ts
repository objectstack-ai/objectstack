// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The record title of the three approval objects that used to point
 * `nameField` at `id` (#20015).
 *
 * ADR-0079 resolves a record's title as `nameField ?? displayNameField ??
 * derivation`, and an explicit `nameField` takes precedence over the
 * render-only `titleFormat`. A renderer that honours that order therefore
 * showed the raw id as the record page's H1 for `sys_approval_action`,
 * `sys_approval_approver` and `sys_approval_request`, because each of them
 * declared `nameField: 'id'` beside a composite `titleFormat`.
 *
 * `sys_approval_action` and `sys_approval_approver` point at `display_title`,
 * a text formula. The approver's reads the template's columns. The action's
 * reads the action by its option label in the reader's language and the step by
 * its stored label, where the template drew the two stored names. This file asserts, per object, through
 * the real engine:
 *
 *  1. the title field ADR-0079's order resolves is not `id`;
 *  2. a seeded row read back through `findOne` carries the H1 the
 *     `titleFormat` intended, and that H1 is not the row's id;
 *  3. the server-side title accessor (`resolveRecordTitle`) agrees;
 *  4. a formula title adds no stored column.
 *
 * Where a source column is nullable, a row without it is titled by the other
 * column rather than failing to evaluate.
 *
 * `sys_approval_request` points at `process_label`, the flow's label, a
 * STORED column: the approvals get serves no formula value, so a formula
 * pointer left the request page with no title and the page drew `titleFormat`
 * (#24665). Its title names no subject record. `titleFormat` is
 * `{process_name}`, the fallback a renderer draws where no label is stored,
 * and `display_title` (kept declared) computes the same text on every row: the
 * label where one is stored, else `process_name`. So for that object point 2
 * is asserted on a row with a label (the pointer's value) and on a row
 * without one (the template's), and neither carries the record id.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectQL, resolveRecordTitle, servedRecordTitle } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { resolveDisplayField, type EngineQueryOptions } from '@objectstack/spec/data';
import { SysApprovalAction } from './sys-approval-action.object.js';
import { SysApprovalApprover } from './sys-approval-approver.object.js';
import { SysApprovalRequest } from './sys-approval-request.object.js';
import { ApprovalsTranslations } from './translations/index.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

/**
 * The `titleFormat` template each object declared before the ruling of record
 * on #29007 (6574393684, letter B) retired it: an object definition that
 * declares one is refused at the metadata save gate and by `os validate`, so
 * the object no longer carries it. Kept here as the reference text the title
 * has to reproduce — the text the template drew — not as a title resolver.
 */
const RETIRED_TITLE_TEMPLATES: Readonly<Record<string, string>> = {
  sys_approval_request: '{process_name}',
  sys_approval_approver: '{approver} · {request_id}',
};

/** The zh-CN label this package ships for an action kind. */
const zhAction = (kind: string): string => {
  const label = (ApprovalsTranslations as any)['zh-CN'].objects.sys_approval_action.fields.action.options[kind];
  expect(label, kind).toMatch(/\p{Script=Han}/u);
  return label;
};

const SYS = { context: { isSystem: true } } as any;

/**
 * The H1 a `titleFormat`-first renderer draws: each `{field}` placeholder
 * substituted with the row's value. It is the reference the formula has to
 * reproduce, not a second title resolver. The parsed schema carries
 * `titleFormat` as a `{ dialect: 'template', source }` envelope.
 */
function renderTitleFormat(titleFormat: unknown, row: Record<string, unknown>): string {
  const source = typeof titleFormat === 'string' ? titleFormat : (titleFormat as { source?: unknown })?.source;
  if (typeof source !== 'string') throw new Error(`titleFormat carries no template source: ${JSON.stringify(titleFormat)}`);
  return source.replace(/\{\{?\s*([a-zA-Z0-9_.]+)\s*\}?\}/g, (_m, key: string) => String(row[key] ?? ''));
}

/** The H1 under ADR-0079's order: the value at the resolved title field. */
function h1Of(schema: unknown, row: Record<string, unknown>): unknown {
  const field = resolveDisplayField(schema as any);
  return field === undefined ? undefined : row[field];
}

/** The stored row as a hook body holds it: no formula value on it. */
function storedOnly(row: Record<string, unknown>): Record<string, unknown> {
  const { display_title: _omit, ...rest } = row;
  return rest;
}

describe('[#20015] approval objects resolve a real record title under ADR-0079 order', () => {
  let engine: ObjectQL;
  let driver: SqlDriver;

  beforeAll(async () => {
    engine = new ObjectQL();
    driver = new SqlDriver({
      client: 'better-sqlite3',
      connection: { filename: ':memory:' },
      useNullAsDefault: true,
    });
    engine.registerDriver(driver, true);
    await engine.init();
    for (const o of [SysApprovalRequest, SysApprovalAction, SysApprovalApprover]) {
      engine.registry.registerObject(o as any, 'com.objectstack.test.20015');
    }
    await engine.syncSchemas();
    // A real `single` install's Default Organization: the system writes below
    // derive it (ADR-0131 D9), as a fresh NOT NULL tenant column requires (D1).
    await installDefaultOrganization(engine);
    // The packs this package ships, through the service shape the engine reads.
    const packs = ApprovalsTranslations as unknown as Record<string, Record<string, unknown>>;
    engine.setI18nService({
      t: (key: string) => key,
      getLocales: () => Object.keys(packs),
      getTranslations: (locale: string) => packs[locale] ?? {},
      getFallbackLocale: () => 'en',
      getDefaultLocale: () => 'en',
    } as any);
  });

  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  it('points sys_approval_request at process_label, a stored text column, and the other two at display_title, a text formula', () => {
    expect(resolveDisplayField(SysApprovalRequest as any)).toBe('process_label');
    expect(SysApprovalRequest.displayNameField).toBe('process_label');
    expect((SysApprovalRequest.fields as Record<string, any>).process_label?.type).toBe('text');
    for (const schema of [SysApprovalAction, SysApprovalApprover]) {
      expect(resolveDisplayField(schema as any)).toBe('display_title');
    }
    for (const schema of [SysApprovalRequest, SysApprovalAction, SysApprovalApprover]) {
      const field = (schema.fields as Record<string, any>).display_title;
      expect(field?.type).toBe('formula');
      expect(field?.returnType).toBe('text');
    }
  });

  it('sys_approval_request: with a flow label stored, the H1 is the label alone, never the record id', async () => {
    // An authored label that is not the humanized machine name ("Deal Desk"),
    // so the title can only have come from the stored label.
    const created = await engine.insert('sys_approval_request', {
      process_name: 'flow:deal_desk', process_label: 'Discount Sign-off',
      object_name: 'opportunity', record_id: 'opp_45', status: 'pending',
    }, SYS);
    // `display_title` computes the same text (read-your-write).
    expect(created.display_title).toBe('Discount Sign-off');
    const row = await engine.findOne('sys_approval_request', { where: { id: created.id } }, SYS);
    expect(row).not.toBeNull();

    expect(h1Of(SysApprovalRequest, row!)).toBe('Discount Sign-off');
    expect(h1Of(SysApprovalRequest, row!)).not.toBe(row!.id);
    expect(String(h1Of(SysApprovalRequest, row!))).not.toContain('opp_45');
    expect(row!.display_title).toBe('Discount Sign-off');
    expect(resolveRecordTitle(SysApprovalRequest, storedOnly(row!))).toBe('Discount Sign-off');
    // The pairing, restated: `titleFormat` keeps the machine source, and a
    // renderer reaches it only where the pointer's value is empty — not here.
    expect(renderTitleFormat(RETIRED_TITLE_TEMPLATES[SysApprovalRequest.name], row!)).toBe('flow:deal_desk');
  });

  it('sys_approval_request: with no flow label stored, the H1 is the template\'s "{process_name}", which display_title matches, never "null" and never the record id', async () => {
    const created = await engine.insert('sys_approval_request', {
      process_name: 'flow:deal_desk', object_name: 'opportunity', record_id: 'opp_42',
      status: 'pending',
    }, SYS);
    // The write response carries the computed text too (read-your-write).
    expect(created.display_title).toBe('flow:deal_desk');
    const row = await engine.findOne('sys_approval_request', { where: { id: created.id } }, SYS);
    expect(row).not.toBeNull();
    expect(row!.process_label ?? null).toBeNull();

    // The pointer's value is empty, so ADR-0079's order falls through: to the
    // retired template once, to the derived `display_title` now — the machine
    // source either way, the same text the formula draws.
    expect(h1Of(SysApprovalRequest, row!) ?? null).toBeNull();
    const fallback = renderTitleFormat(RETIRED_TITLE_TEMPLATES[SysApprovalRequest.name], row!);
    expect(fallback).toBe('flow:deal_desk');
    expect(fallback).not.toContain('opp_42');
    expect(fallback).not.toContain('null');
    expect(row!.display_title).toBe(fallback);
    // The server-side accessor reads the pointer and never invents a title:
    // no label stored, no title (the boot fill labels such a row).
    expect(resolveRecordTitle(SysApprovalRequest, storedOnly(row!))).toBeUndefined();
  });

  it('sys_approval_action: the H1 names the action by its label in the reader\'s language and the step by its stored label', async () => {
    const request = await engine.insert('sys_approval_request', {
      process_name: 'flow:deal_desk', object_name: 'opportunity', record_id: 'opp_43',
      status: 'pending',
    }, SYS);
    const titles = async (data: Record<string, unknown>): Promise<unknown[]> => {
      const { id } = await engine.insert('sys_approval_action', { request_id: request.id, ...data }, SYS);
      const read = async (locale?: string) => {
        const row = await engine.findOne('sys_approval_action', {
          where: { id }, context: { isSystem: true, positions: [], permissions: [], ...(locale ? { locale } : {}) },
        } satisfies EngineQueryOptions);
        expect(row!.action).toBe(data.action);
        expect(servedRecordTitle(SysApprovalAction, row)).toBe(h1Of(SysApprovalAction, row!));
        return h1Of(SysApprovalAction, row!);
      };
      return [await read(), await read('en'), await read('zh-CN')];
    };

    const labelled = { action: 'ooo_substitute', step_name: 'dual_signoff', step_label: 'Finance + Legal Sign-off' };
    expect(await titles(labelled)).toEqual([
      'Out-of-Office Substitution · Finance + Legal Sign-off',
      'Out-of-Office Substitution · Finance + Legal Sign-off',
      `${zhAction('ooo_substitute')} · Finance + Legal Sign-off`,
    ]);
    // No label stored: the step's machine name, as before.
    for (const step_label of [undefined, null, '']) {
      expect(await titles({ action: 'approve', step_name: 'manager_review', step_label })).toEqual([
        'Approve · manager_review', 'Approve · manager_review', `${zhAction('approve')} · manager_review`,
      ]);
    }
    // No step at all: the action alone.
    expect(await titles({ action: 'submit' })).toEqual(['Submit', 'Submit', zhAction('submit')]);
  });

  it('sys_approval_approver: the H1 is "{approver} · {request_id}", not the id', async () => {
    const request = await engine.insert('sys_approval_request', {
      process_name: 'flow:deal_desk', object_name: 'opportunity', record_id: 'opp_44',
      status: 'pending',
    }, SYS);
    const created = await engine.insert('sys_approval_approver', {
      request_id: request.id, approver: 'role:finance',
    }, SYS);
    const row = await engine.findOne('sys_approval_approver', { where: { id: created.id } }, SYS);

    expect(h1Of(SysApprovalApprover, row!)).toBe(`role:finance · ${request.id}`);
    expect(h1Of(SysApprovalApprover, row!)).not.toBe(row!.id);
    expect(h1Of(SysApprovalApprover, row!)).toBe(renderTitleFormat(RETIRED_TITLE_TEMPLATES[SysApprovalApprover.name], row!));
    expect(resolveRecordTitle(SysApprovalApprover, storedOnly(row!))).toBe(`role:finance · ${request.id}`);
  });

  it('adds no stored column: the formula is computed on read', async () => {
    for (const [object, sourceColumn] of [
      ['sys_approval_request', 'process_name'],
      ['sys_approval_action', 'step_name'],
      ['sys_approval_approver', 'approver'],
    ] as const) {
      const columns = Object.keys(await driver.getKnex()(object).columnInfo());
      expect(columns).toContain(sourceColumn);
      expect(columns).not.toContain('display_title');
    }
  });
});
