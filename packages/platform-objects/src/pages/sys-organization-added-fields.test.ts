// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #42792 — the organization record page draws the fields an installed package
 * adds to `sys_organization`, and none of the object's own.
 *
 * The page's one `record:details` block holds `{ group: '*' }`, which draws
 * every field its block does not name, so `hideFields` has to name each field
 * the object has of its own. A field the object gains later and the page does
 * not hide would show up on every deployment, under a heading nobody chose.
 *
 * What `'*'` reaches is read through `deriveFieldGroupLayout`, the derivation
 * the renderer draws from (`ui/packages/plugin-detail/src/synth`), then cut by
 * the block's `hideFields`, as the renderer cuts it.
 */

import { describe, expect, it } from 'vitest';
import { deriveFieldGroupLayout, resolveInjectedSystemColumns } from '@objectstack/spec/data';
import { ComponentPropsMap } from '@objectstack/spec/ui';
import { SysOrganization } from '../identity/sys-organization.object.js';
import { SysOrganizationDetailPage } from './sys-organization.page.js';

type Rec = Record<string, unknown>;

const components = (SysOrganizationDetailPage.regions as unknown as Array<{ components: Rec[] }>)[0]!.components;
const block = components.find((c) => c.type === 'record:details')!.properties as { hideFields: string[]; sections: Rec[] };

/** `[group key, or undefined for the ungrouped rest, its drawn fields]`, sections with no field left out. */
function drawn(object: unknown): Array<[string | undefined, string[]]> {
  return (deriveFieldGroupLayout(object) ?? [])
    .map((s): [string | undefined, string[]] => [s.key, s.fields.filter((f) => !block.hideFields.includes(f))])
    .filter(([, fields]) => fields.length > 0);
}

describe('sys_organization_detail — the block of added fields', () => {
  it('draws nothing while no package extends the object', () => {
    // Non-vacuous: without `hideFields` the object's own groups would be drawn.
    expect(deriveFieldGroupLayout(SysOrganization)!.length).toBeGreaterThan(1);
    expect(drawn(SysOrganization)).toEqual([]);
  });

  it('hides every field the object has of its own, hidden and platform-added ones included', () => {
    // `hidden` fields too: one that stops being hidden must not appear here.
    const own = [...Object.keys(SysOrganization.fields), ...resolveInjectedSystemColumns(SysOrganization).names];
    expect(own.filter((name) => !block.hideFields.includes(name))).toEqual([]);
  });

  it('draws an added field under the group it is placed in, and an unplaced one after the last group', () => {
    const extended = {
      ...SysOrganization,
      fields: {
        ...SysOrganization.fields,
        cost_centre: { type: 'text', label: 'Cost centre' },
        region: { type: 'text', label: 'Region', group: 'identity' },
      },
    };
    expect(drawn(extended)).toEqual([['identity', ['region']], [undefined, ['cost_centre']]]);
  });

  it('is the one remainder section, accepted by the props door', () => {
    expect(block.sections).toEqual([{ group: '*' }]);
    const parsed = ComponentPropsMap['record:details'].safeParse(block);
    expect(parsed.success, JSON.stringify(parsed.error?.issues ?? [])).toBe(true);
  });

  it('stands between the highlight strip and the tab strip, whose first tab is Members (ADR-0133)', () => {
    expect(components.map((c) => c.type)).toEqual([
      'page:header', 'record:highlights', 'record:details', 'page:tabs', 'record:discussion',
    ]);
    const tabs = (components[3]!.properties as { items: Array<{ children: Array<{ properties: Rec }> }> }).items;
    expect(tabs[0]!.children[0]!.properties.objectName).toBe('sys_member');
  });
});
