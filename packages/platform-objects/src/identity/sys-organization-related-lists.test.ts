// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #43287: the organization record opens with Members, Invitations and Teams on
 * a phone and in the side preview too.
 *
 * Those surfaces draw the standard page (#36150), whose tabs are the object's
 * `relatedLists`; the desktop full page is the authored
 * `SysOrganizationDetailPage`. The two are written apart, so this holds the
 * declaration to the page: the same lists, in the same order, with the same
 * columns.
 */

import { describe, expect, it } from 'vitest';
import { SysInvitation } from './sys-invitation.object.js';
import { SysMember } from './sys-member.object.js';
import { SysOrganization } from './sys-organization.object.js';
import { SysTeam } from './sys-team.object.js';
import { SysOrganizationDetailPage } from '../pages/sys-organization.page.js';

type RelatedListProps = { objectName: string; relationshipField: string; columns: string[] };

/** Every `record:related_list` the authored page draws, in page order. */
function authoredLists(): RelatedListProps[] {
  const out: RelatedListProps[] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== 'object') return;
    const n = node as { type?: string; properties?: RelatedListProps };
    if (n.type === 'record:related_list' && n.properties) out.push(n.properties);
    Object.values(node).forEach(walk);
  };
  walk(SysOrganizationDetailPage.regions);
  return out;
}

const entries = (SysOrganization.relatedLists ?? []) as unknown[];

describe("sys_organization's relatedLists (#43287)", () => {
  it('opens with the lists of the authored page, in its order and with its columns', () => {
    const authored = authoredLists();
    expect(authored.map((l) => l.objectName)).toEqual(['sys_member', 'sys_invitation', 'sys_team']);
    expect(entries.slice(0, authored.length)).toEqual(
      authored.map(({ objectName, columns }) => ({ list: objectName, columns })),
    );
  });

  it("ends with '*', so every other list keeps its tab", () => {
    expect(entries.slice(3)).toEqual(['*']);
  });

  // A bare object name is one list only while the object has one relationship to
  // the organization; a second one would make the entry ambiguous.
  it.each([
    ['sys_member', SysMember],
    ['sys_invitation', SysInvitation],
    ['sys_team', SysTeam],
  ])('%s reaches the organization through organization_id alone', (_name, object) => {
    const fields = object.fields as Record<string, { type?: string; reference?: string; relatedList?: unknown }>;
    const keys = Object.entries(fields)
      .filter(([, f]) => f.reference === 'sys_organization')
      .map(([name]) => name);
    expect(keys).toEqual(['organization_id']);
    expect(fields.organization_id!.relatedList).not.toBe(false);
  });
});
