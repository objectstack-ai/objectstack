// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { Doc } from '@objectstack/spec/system';

/**
 * Setup manual, "Who can see and do what" (ADR-0046): how access adds up,
 * object permission against record visibility against field security, and
 * how to find out why someone cannot see or edit a record.
 *
 * Same authoring rule as `setup-overview.doc.ts`. Read off: the grant
 * resolver (`resolveUserAuthzGrants`, `@objectstack/core`), the explain
 * engine and field masking in `@objectstack/plugin-security`, the sharing
 * rule's access levels in `@objectstack/plugin-sharing`, the pending-approval
 * lock in `@objectstack/plugin-approvals`, and the closed-state lock in
 * `@objectstack/objectql`. `manual-claims-docs.test.ts` pins the menu paths.
 */
export const SETUP_ACCESS_DOC: Doc = {
  name: 'setup_access',
  label: 'Who can see and do what',
  description:
    'How access adds up, the difference between object permission and record visibility, and how to find out why someone cannot see or edit a record.',
  order: 2,
  content: `# Who can see and do what

> **Editions.** Letting a permission set reach records by business unit (read
> scope "unit" and the other hierarchy scopes) needs the enterprise edition. On
> the open edition, business units still decide who a sharing rule reaches.
> Everything else on this page is the same on every edition.

## Access adds up

A person's access is the union of three sources:

- the permission sets handed out by each **position** they hold
  (**Setup → Access & Sharing → Position Holders**);
- the permission sets granted to them directly
  (**Setup → Access & Sharing → Permission Set Assignment**);
- the baseline permission sets every signed-in member gets.

No permission set takes access away. To restrict someone, do not grant.
A position has no access of its own: it only names the permission sets its
holders receive. A position or permission set that is switched off grants
nothing.

## Three separate questions

**1. May this person use this object at all?** Create, read, edit and delete
on an object come from a permission set.

**2. Which records of it do they reach?** That starts from the object's
**Who can see which records** setting in App Studio: *Only the owner can see* (the
default), *Everyone can see*, *Everyone can see and edit*, or *Follows its
parent record*. From there access is only widened:

- **Sharing rules** and **record shares** (**Setup → Access & Sharing →
  Sharing Rules** and **Record Shares**) give more people *read*, or *read and
  edit*. They never give delete or change of owner.
- **View All** and **Modify All** on a permission set skip the ownership and
  sharing checks for that object.

**3. Which fields do they read and edit?** A field hidden by field security is
removed from what the person is served, so it looks absent, not locked. Field
rules add up across a person's permission sets, and the most permissive one
wins. **View All** and **Modify All** reach every record but do not open a
hidden field.

## "I can't see it" or "I can't edit it"

**Ask the platform first.** **Explain access** runs the same evaluation the
platform enforces and reports what each step contributed: which permission set
granted, through which position, and which sharing rule widened. Give it a
record and it says whether that record is visible and which step decided.
It is in App Studio, on a permission set's page and on a package's **Who can see
which records** page; **Setup → Access & Sharing → Positions and Permissions**
opens permission sets there. Explaining another user needs the \`manage_users\`
capability, or a delegated administration scope that covers that user.

Then check the cases a permission cannot fix:

- **An approval is in progress.** An approval can lock the record it is
  deciding. While it does, the record and the lines under it refuse edits
  until the approval is complete.
- **The record is closed.** A record in one of its object's closed states is
  final. It and its lines cannot be edited or deleted, and no permission opens
  it.
- **A field is missing.** Field security hides it (question 3 above).
- **A new user sees almost nothing.** They hold no position yet.
- **Access disappeared after a move.** Access shared with a business unit
  follows membership: a person who leaves the unit loses it.
`,
};
