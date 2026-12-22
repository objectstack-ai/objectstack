// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #42792 — the user record page draws the fields an installed package adds to
 * `sys_user`, after its authored sections, and no other field that is not in
 * one of those sections.
 *
 * The Details tab's `record:details` block ends in `{ group: '*' }`, which
 * draws every field no other section of the block names, so `hideFields` has to
 * name each field of the object that the page leaves out. A field the object
 * gains later and the page does not hide would show up on every deployment.
 *
 * What `'*'` reaches is read as the renderer reads it
 * (`ui/packages/plugin-detail/src/synth/remainderSections.ts`): the shared
 * `deriveFieldGroupLayout`, or, while no field joins a declared group, every
 * visible field but the system ones; less what the other sections name, less
 * `hideFields`.
 */

import { describe, expect, it } from 'vitest';
import { deriveFieldGroupLayout, FIELD_GROUP_SYSTEM_FIELDS, resolveInjectedSystemColumns } from '@objectstack/spec/data';
import { ComponentPropsMap } from '@objectstack/spec/ui';
import { SysUser } from '../identity/sys-user.object.js';
import { detailsWithAddedFields } from './own-fields.js';
import { SysUserDetailPage } from './sys-user.page.js';

type Rec = Record<string, unknown>;
type Block = { hideFields: string[]; sections: Array<{ group?: string; fields?: string[] }> };

const components = (SysUserDetailPage.regions as unknown as Array<{ components: Rec[] }>)[0]!.components;
const strip = components.find((c) => c.type === 'page:tabs')!.properties as { items: Array<{ children: Rec[] }> };
const block = strip.items[0]!.children.find((c) => c.type === 'record:details')!.properties as Block;

/** The fields the authored sections draw. */
const authored = block.sections.flatMap((s) => s.fields ?? []);

/** `sys_user` as a package extending it leaves it. */
const extended = (fields: Rec, fieldGroups?: Rec[]) => ({
  ...SysUser,
  fields: { ...SysUser.fields, ...fields },
  ...(fieldGroups ? { fieldGroups } : {}),
});

/** What the last section draws: `[group key, or undefined for the ungrouped rest, its fields]`. */
function drawnByRest(object: { fields: Rec }, hideFields = block.hideFields): Array<[string | undefined, string[]]> {
  const visible = Object.entries(object.fields)
    .filter(([name, field]) => (field as Rec).hidden !== true && !FIELD_GROUP_SYSTEM_FIELDS.has(name))
    .map(([name]) => name);
  return (deriveFieldGroupLayout(object) ?? [{ key: undefined, fields: visible }])
    .map((s): [string | undefined, string[]] => [
      s.key,
      s.fields.filter((f) => !authored.includes(f) && !hideFields.includes(f)),
    ])
    .filter(([, fields]) => fields.length > 0);
}

describe('sys_user_detail — the fields a package adds', () => {
  it('draws nothing more while no package extends the object', () => {
    // Non-vacuous: without `hideFields` the object's own fields would be drawn.
    expect(drawnByRest(SysUser, []).flatMap(([, fields]) => fields)).toContain('last_login_ip');
    expect(drawnByRest(SysUser)).toEqual([]);
  });

  it('puts every field the object has of its own in a section or in `hideFields`, never both', () => {
    // `hidden` fields too: one that stops being hidden must not appear here.
    // The renderer lets `hideFields` win over a section, hence never both.
    const own = [...new Set([...Object.keys(SysUser.fields), ...resolveInjectedSystemColumns(SysUser).names])];
    expect([...authored, ...block.hideFields].sort()).toEqual(own.sort());
  });

  it('keeps the fields the page leaves out on purpose off it', () => {
    expect(block.hideFields).toEqual(expect.arrayContaining([
      'id', 'email', 'phone_number', 'email_verified', 'role', 'two_factor_enabled', 'primary_business_unit_id',
      'last_login_at', 'last_login_ip', 'failed_login_count', 'locked_until', 'ai_access', 'principal_kind', 'source',
    ]));
  });

  it('draws the added fields after the authored sections, by group once the object has field groups', () => {
    // `Profile` is a display word on this object's fields, not a declared group.
    const fields = { desk: { type: 'text' }, badge_no: { type: 'text', group: 'Profile' } };
    expect(drawnByRest(extended(fields))).toEqual([[undefined, ['desk', 'badge_no']]]);
    // Only a customization writes `fieldGroups` onto this object (ADR-0146 D10); a package's `place` does not apply.
    const grouped = extended({ ...fields, shift: { type: 'text', group: 'hr' } }, [{ key: 'hr', label: 'HR' }]);
    expect(drawnByRest(grouped)).toEqual([['hr', ['shift']], [undefined, ['desk', 'badge_no']]]);
  });

  it('hides a field the object gains later, and one an authored section no longer draws', () => {
    const later = detailsWithAddedFields(extended({ risk_score: { type: 'number' } }), [
      { label: { en: 'Identity' }, fields: ['name'] },
    ]);
    expect(later.hideFields).toEqual(expect.arrayContaining(['risk_score', 'locale']));
    expect(later.hideFields).not.toContain('name');
  });

  it('is accepted by the props door, with the rest as the last section', () => {
    expect(block.sections.at(-1)).toEqual({ group: '*' });
    const parsed = ComponentPropsMap['record:details'].safeParse(block);
    expect(parsed.success, JSON.stringify(parsed.error?.issues ?? [])).toBe(true);
  });
});
