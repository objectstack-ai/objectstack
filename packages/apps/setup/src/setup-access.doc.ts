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

> **Editions.** Everything on this page is the same on every edition. That
> includes the record scopes that go by business unit or by manager (read scope
> "unit" and the other hierarchy scopes).

## Access adds up

A person's access is the union of three sources:

- the permission sets handed out by each **position** they hold
  (**Setup → Access & Sharing → Positions**, on the position's **Members** tab);
- the permission sets granted to them directly
  (**Setup → Access & Sharing → Permission Sets**, on the set's **Usage** tab,
  where a personal grant asks for an expiry and a reason);
- the baseline permission sets every signed-in member gets.

No permission set takes access away. To restrict someone, do not grant.
A position has no access of its own: it only names the permission sets its
holders receive. A position or permission set that is switched off grants
nothing.

## Three separate questions

**1. May this person use this object at all?** Create, read, edit and delete
on an object come from a permission set.

**2. Which records of it do they reach?** That starts from two settings of the
object in App Studio: **Who can see its records** and **Who can edit them**,
each *Only the owner* (the default), *Own company* or *Everyone*. An object can
also follow its parent record. *Own company* is for a group with several
companies: the people of the company a record belongs to. With one company it
means everyone. From there access is only widened:

- **Sharing rules** (**Setup → Access & Sharing → Sharing Rules**) and **sharing
  details** (**Setup → Audit & Data → Sharing Details**) give more people *read*, or *read and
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
which records** page; **Setup → Access & Sharing → Permission Sets** opens
permission sets there. Explaining another user needs the \`manage_users\`
capability, or a delegated administration scope that covers that user.

Then check the cases a permission cannot fix:

- **An approval is in progress.** An approval can lock the record it is
  deciding. While it does, the record and the lines under it refuse edits
  until the approval is complete.
- **The record's status locks it.** An object can lock its records in some
  statuses, such as a paid invoice. In that status the record and its lines
  cannot be edited or deleted, and no permission opens it.
- **A field is missing.** Field security hides it (question 3 above).
- **A new user sees almost nothing.** They hold no position yet.
- **Access disappeared after a move.** Access shared with a business unit
  follows membership: a person who leaves the unit loses it.
`,
  translations: {
    zh: {
      label: '谁能看到什么、做什么',
      description:
        '访问权限如何叠加，对象权限与记录可见性有何区别，以及如何查明某人为什么看不到或改不了某条记录。',
      content: `# 谁能看到什么、做什么

> **版本说明。** 本页内容在所有版本中都一样，包括按业务单元或按上下级决定的记录范围（读取范围「unit」及其他层级范围）。

## 访问权限是叠加的

一个人的访问权限是三个来源的并集：

- 他所担任的每个**岗位**所发放的权限集
  （**系统设置 → 访问与共享 → 岗位**，在岗位的**成员**标签页）；
- 直接授予他的权限集
  （**系统设置 → 访问与共享 → 权限集**，在权限集的**使用情况**标签页，个人授权需要填写到期日和原因）；
- 每位已登录成员都有的基线权限集。

没有任何权限集会收回访问权限。要限制某人，就不要授予。
岗位本身没有任何访问权限：它只是列出其成员会获得的权限集。
已停用的岗位或权限集不授予任何权限。

## 三个相互独立的问题

**1. 这个人能不能使用这个对象？** 对象的创建、读取、编辑和删除权限来自权限集。

**2. 他能触及该对象的哪些记录？** 这从应用搭建中该对象的两个设置开始：**谁能看它的记录**和**谁能改**，每个都可以选*只有负责人*（默认）、*本公司*或*所有人*。对象也可以跟随所属的主记录。
*本公司*用于有多家公司的集团，指记录所属公司的人。只有一家公司时，它等于所有人。
在此基础上，访问范围只会被放宽：

- **共享规则**（**系统设置 → 访问与共享 → 共享规则**）和**共享明细**（**系统设置 → 审计与数据 → 共享明细**）让更多人获得*读取*权限，或*读取和编辑*权限。它们从不授予删除或更改负责人的权限。
- 权限集上的**查看所有记录**和**修改所有记录**会跳过该对象的所有权检查和共享检查。

**3. 他能读取和编辑哪些字段？** 被字段安全隐藏的字段，会从提供给该用户的内容中移除，所以看起来是不存在，而不是被锁定。字段规则会在一个人的多个权限集之间叠加，取最宽松的一条。
**查看所有记录**和**修改所有记录**能触及每一条记录，但不会打开被隐藏的字段。

## 「我看不到」或「我改不了」

**先问平台。** **解释访问权限**会运行与平台实际执行完全相同的评估，并报告每一步的贡献：哪个权限集授予了权限，通过哪个岗位，哪条共享规则放宽了范围。
给它一条记录，它会告诉你这条记录是否可见，以及由哪一步决定。
它位于应用搭建中，在权限集的页面上，也在软件包的**谁能看到哪些记录**页面上；**系统设置 → 访问与共享 → 权限集**会在那里打开权限集。
解释其他用户需要 \`manage_users\` 能力，或覆盖该用户的委托管理范围。

然后检查权限无法解决的情况：

- **审批正在进行。** 审批可以锁定它正在裁决的记录。在此期间，该记录及其下的明细行都拒绝编辑，直到审批完成。
- **记录被它的状态锁定。** 对象可以让记录在某些状态下锁定，例如已付款的发票。在这种状态下，记录和它的明细行不能被编辑或删除，任何权限都无法打开它。
- **字段缺失。** 字段安全把它隐藏了（见上面的问题 3）。
- **新用户几乎什么都看不到。** 他们还没有担任任何岗位。
- **调动后访问权限消失。** 共享给业务单元的访问权限跟随成员关系：离开该单元的人会失去它。
`,
    },
  },
};
