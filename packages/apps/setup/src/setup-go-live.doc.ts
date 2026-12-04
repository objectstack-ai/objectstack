// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { Doc } from '@objectstack/spec/system';

/**
 * Setup manual, "Going live" (ADR-0046): the order a new organization is set
 * up in and why, why a new user sees almost nothing, what a pending
 * invitation is, and what a ban does and does not do.
 *
 * Same authoring rule as `setup-overview.doc.ts`: only what the screens do not
 * show, and every statement read off the code that enforces it —
 * `setup-nav.contributions.ts` (the menu paths), the `auth`, `access_policy`
 * and `localization` settings manifests in `@objectstack/service-settings`,
 * and `sys_invitation` / `sys_user` / `sys_business_unit` in
 * `@objectstack/platform-objects`. `manual-claims-docs.test.ts` pins the menu
 * paths and the action and status names against those declarations.
 */
export const SETUP_GO_LIVE_DOC: Doc = {
  name: 'setup_go_live',
  label: 'Going live: first-week setup',
  description:
    'The order to set up a new organization in, why a new user sees almost nothing, what a pending invitation is, and what a ban does and does not do.',
  order: 1,
  content: `# Going live: first-week setup

> **Editions.** The steps are the same on every edition, with two differences.
> On an environment managed by ObjectOS Cloud, people come from the hosting
> organization's identity provider, so **Invite User** and **Create User** are
> not offered. Letting a permission set read every record of a business unit
> needs the enterprise edition; on the open edition a business unit still
> drives sharing rules.

## Set up in this order

Each step is used by the one after it.

1. **Company and region.** Fill in **Setup → Users & Organization → Company
   Information**, then **Setup → Company Settings → Language & Region**. The
   default timezone there decides what "today" means in formulas, how reports
   group dates, and how dates and times are shown, so set it before people
   enter data.
2. **Business units.** Build the tree in **Setup → Users & Organization →
   Business Units**. Sharing rules can share records with a unit, or with a
   unit and the units under it: its members get that access, and lose it when
   they leave the unit. A unit that still has units under it cannot be deleted.
3. **Apps and positions.** Install the apps you will use before you invite
   anyone: an app brings its own positions and permission sets
   ([Installing and upgrading apps](./setup_install_upgrade.md)). What each one
   grants is listed in **Setup → Access & Sharing → Positions and Permissions**.
4. **People.** Invite from **Setup → Users & Organization → Invitations**, then
   give each person a position in **Setup → Access & Sharing → Position
   Holders**. Check **Setup → Notifications → Email Channel** before the first
   invitation: on a server that delivers no mail, no email goes out, and only
   an invitee whose social or SSO sign-in verifies their address can accept.
   For anyone else, a platform administrator creates the account with
   **Create User**.
5. **Sign-in rules.** **Setup → Login & Security → Sign-in Methods** applies to
   the whole deployment and is shown to platform administrators only. Nothing
   above waits on it: by default people sign in with email and password, and
   nobody can register without an invitation. **Access policy**, in the same
   group, belongs to one organization and can only add restrictions to the
   deployment's; it never loosens them.

## A new user sees almost nothing

That is the baseline working, not a fault.

- A person who has just joined holds only the permission sets every member
  gets. Access to an app's records arrives when you give them a position.
- The **Role** you choose in the invitation is the organization membership
  level (owner, admin, member and so on). It is not a position. A member works
  in the apps with the access their permission sets give; an admin also
  manages members, invitations, teams and organization settings.
- A position or permission set that is switched off grants nothing to the
  people who hold it.

## An invitation that has not been accepted

- The person is not a member yet. They join, with the role you chose, when
  they accept.
- The invitation stays under **Pending** until it is accepted, declined or
  canceled, or until it expires.
- **Resend Invitation** starts the expiry date over. An invitation that has
  already expired is replaced by a new one.
- **Copy Invite Link** is offered on a pending invitation that has not
  expired. Anyone who opens the link can accept the invitation, so share it
  only with the person you invited. It stops working once the invitation is
  accepted, declined, canceled or expired.

## When someone leaves: ban, do not delete

- **Ban User** signs the person out and blocks sign-in. Their API keys, OAuth
  access tokens and token refreshes are refused while the ban holds.
- A ban moves no records. Everything the person owns stays theirs until you
  change the owner.
- Once banned, the person cannot be set as the owner or assignee of a record.
  Records that already name them stay editable.
- **Unban User** restores sign-in and API keys. It does not restore three
  things the ban also switched off: the AI service accounts the person is
  accountable for, the OAuth applications they registered, and the SCIM
  credentials they created.
- Only platform administrators are offered **Ban User**. An organization
  administrator does not see it.
`,
};
