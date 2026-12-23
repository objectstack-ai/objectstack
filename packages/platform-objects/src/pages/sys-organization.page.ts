// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { resolveInjectedSystemColumns } from '@objectstack/spec/data';
import type { Page } from '@objectstack/spec/ui';

import { SysOrganization } from '../identity/sys-organization.object.js';

/**
 * Every field `sys_organization` has with no package extending it: the ones the
 * object declares, and the ones the platform adds when it registers the object
 * (the same plan the registry injects from; today that is `id` alone, because
 * the object is `managedBy: 'better-auth'`).
 *
 * Read off the object, not listed by hand: a field this object gains later is
 * hidden here too, so it reaches this page only by an edit to the page.
 */
const ORGANIZATION_OWN_FIELDS: string[] = [
  ...new Set<string>([
    ...Object.keys(SysOrganization.fields),
    ...resolveInjectedSystemColumns(SysOrganization).names,
  ]),
];

/**
 * sys_organization — Record Detail Page (`kind: 'full'`)
 *
 * Adds Members / Invitations / Teams tabs to the organization detail
 * page so an admin can manage the membership graph from a single place
 * instead of switching between three separate Setup list views.
 *
 * The page is `kind: 'full'`: it owns its own tab strip, so it is drawn as
 * authored at every width. It was a `kind: 'slotted'` page overriding only
 * the `tabs` slot until that slot retired (#27053 — the record page now
 * composes its strip from the object's roles and relationship flags, and a
 * page that needs its own strip is `kind: 'full'`). The rebuild is faithful
 * to what the slotted page rendered — the synthesized default with the strip
 * swapped in — node for node:
 *
 *  - `page:header` with `placedActions: true` (#29951): every action placed on
 *    `sys_organization` at `record` / `record_page`, read live (Set
 *    Active, Invite User, Leave Organization, Rename Organization — Edit and
 *    Delete are row actions only — and any an installed package places
 *    there), the set the synthesized header carried. A full page renders
 *    exactly the nodes it declares, so the header node is spelled out.
 *  - `record:highlights` over the object's `highlightFields` minus the title
 *    field (`slug`; `name` is the page H1).
 *  - `record:details` for the fields an installed package adds to the object
 *    (#42792), and only those: `{ group: '*' }` draws every field, and
 *    `hideFields` names each one the object has of its own. An added field
 *    placed in a group (`place`) shows under that group's heading, one with no
 *    place after the last group. With no such field the block takes no space,
 *    so the page is what it was before the block. It stands above the strip
 *    because these are fields of the organization itself, where a field on any
 *    other record page is read first, and because the strip keeps Members as
 *    its first and open tab (ADR-0133): a Details tab would be there on every
 *    deployment, empty on the ones no package extends.
 *  - the Members / Invitations / Teams strip, unchanged, Members at index 0
 *    (ADR-0133).
 *  - `record:discussion`, the synthesized discussion footer.
 *
 * Each tab is a `record:related_list` over a child object that already
 * has `organization_id` as a `Field.lookup('sys_organization')` — the
 * renderer scopes the list to the current organization automatically
 * (the related-list runtime uses the parent record id from the page
 * context as the filter value for `relationshipField`). The per-row
 * actions defined on each child object (invite_user, cancel_invitation,
 * remove_member, transfer_ownership, create_team, …) are inherited
 * unchanged — no admin endpoint has to be re-declared here.
 *
 * Notable omissions:
 *  - **OAuth Apps**: `sys_oauth_application` is owned by `user_id`, not
 *    `organization_id`. They surface on the user's Account → Developer
 *    section instead of the org detail.
 *  - **SSO**: no `sys_sso*` object exists yet. When the SSO plugin lands,
 *    add a fourth tab here.
 */
export const SysOrganizationDetailPage: Page = {
  name: 'sys_organization_detail',
  label: 'Organization',
  type: 'record',
  object: 'sys_organization',
  template: 'default',
  kind: 'full',
  isDefault: true,
  regions: [
    {
      name: 'main',
      width: 'full',
      components: [
        // The synthesized header's action set, read live: every action placed
        // on `sys_organization` at `record` or `record_page`, in
        // declaration order, including one another package places there (a
        // frozen id list dropped those, #29951). The host appends its own
        // system actions after these.
        {
          type: 'page:header',
          properties: {
            placedActions: true,
          },
        },
        { type: 'record:highlights', properties: { fields: ['slug'] } },
        { type: 'record:details', properties: { hideFields: ORGANIZATION_OWN_FIELDS, sections: [{ group: '*' }] } },
        {
          type: 'page:tabs',
          properties: {
            // `tabStyle`, not `type` (#6776): the node's own dispatch key is
            // already `type`, so the old spelling was unauthorable in the flat and
            // JSX carriers and unvalidated everywhere.
            tabStyle: 'line',
            position: 'top',
            items: [
              {
                label: { en: 'Members', 'zh-CN': '成员', 'ja-JP': 'メンバー', 'es-ES': 'Miembros', 'zh-Hant': '成員', ar: 'الأعضاء', fr: 'Membres', 'pt-BR': 'Membros', ru: 'Участники', de: 'Mitglieder', ko: '구성원' },
                icon: 'users',
                children: [
                  {
                    type: 'record:related_list',
                    properties: {
                      objectName: 'sys_member',
                      relationshipField: 'organization_id',
                      columns: ['user_id', 'role', 'created_at'],
                      sort: [{ field: 'created_at', order: 'desc' }],
                      limit: 25,
                      showViewAll: true,
                      title: { en: 'Members', 'zh-CN': '成员', 'ja-JP': 'メンバー', 'es-ES': 'Miembros', 'zh-Hant': '成員', ar: 'الأعضاء', fr: 'Membres', 'pt-BR': 'Membros', ru: 'Участники', de: 'Mitglieder', ko: '구성원' },
                    },
                  },
                ],
              },
              {
                label: { en: 'Invitations', 'zh-CN': '邀请', 'ja-JP': '招待', 'es-ES': 'Invitaciones', 'zh-Hant': '邀請', ar: 'الدعوات', fr: 'Invitations', 'pt-BR': 'Convites', ru: 'Приглашения', de: 'Einladungen', ko: '초대' },
                icon: 'mail',
                children: [
                  {
                    type: 'record:related_list',
                    properties: {
                      objectName: 'sys_invitation',
                      relationshipField: 'organization_id',
                      columns: ['email', 'role', 'status', 'expires_at', 'inviter_id'],
                      sort: [{ field: 'created_at', order: 'desc' }],
                      limit: 25,
                      showViewAll: true,
                      title: { en: 'Invitations', 'zh-CN': '邀请', 'ja-JP': '招待', 'es-ES': 'Invitaciones', 'zh-Hant': '邀請', ar: 'الدعوات', fr: 'Invitations', 'pt-BR': 'Convites', ru: 'Приглашения', de: 'Einladungen', ko: '초대' },
                    },
                  },
                ],
              },
              {
                label: { en: 'Teams', 'zh-CN': '团队', 'ja-JP': 'チーム', 'es-ES': 'Equipos', 'zh-Hant': '團隊', ar: 'الفرق', fr: 'Équipes', 'pt-BR': 'Equipes', ru: 'Команды', de: 'Teams', ko: '팀' },
                icon: 'users-round',
                children: [
                  {
                    type: 'record:related_list',
                    properties: {
                      objectName: 'sys_team',
                      relationshipField: 'organization_id',
                      columns: ['name', 'created_at', 'updated_at'],
                      sort: [{ field: 'name', order: 'asc' }],
                      limit: 25,
                      showViewAll: true,
                      title: { en: 'Teams', 'zh-CN': '团队', 'ja-JP': 'チーム', 'es-ES': 'Equipos', 'zh-Hant': '團隊', ar: 'الفرق', fr: 'Équipes', 'pt-BR': 'Equipes', ru: 'Команды', de: 'Teams', ko: '팀' },
                    },
                  },
                ],
              },
            ],
          },
        },
        { type: 'record:discussion' },
      ],
    },
  ],
};
