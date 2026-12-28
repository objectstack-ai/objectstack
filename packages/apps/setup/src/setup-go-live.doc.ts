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
> not offered. The community edition allows one company in an organization's
> tree of business units; more need an Enterprise licence. What
> counts is in the administrator guide, under "Several companies".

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
   grants is listed in **Setup → Access & Sharing → Positions** and **Setup →
   Access & Sharing → Permission Sets**.
4. **People.** Invite from **Setup → Users & Organization → Invitations**, then
   give each person a position in **Setup → Access & Sharing → Positions**, on
   the position's **Members** tab. Check **Setup → Notifications → Email Channel** before the first
   invitation: on a server that delivers no mail, no email goes out, and only
   an invitee whose social or SSO sign-in verifies their address can accept.
   For anyone else who signed up through a copied invite link, a platform
   administrator opens the invitation and chooses **Add to Organization
   Directly**, and they sign in again. Otherwise a platform administrator
   creates the account with **Create User**.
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
  expired. Anyone who opens the link can use the invitation, so share it
  only with the person you invited. It stops working once the invitation is
  accepted, declined, canceled or expired. On a server that sends no mail, the
  person cannot verify their address after signing up through it: a platform
  administrator then chooses **Add to Organization Directly** on the
  invitation.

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
  credentials they created. An administrator resumes each of those accounts
  on its own record with **Resume AI Service Account**.
- An AI service account whose owner has left or stays banned cannot be resumed
  yet. An administrator first names an active member of its organization with
  **Set Accountable Owner** on the account's record, then resumes it.
- Only platform administrators are offered **Ban User**. An organization
  administrator does not see it.
`,
  translations: {
    zh: {
      label: '上线：第一周的设置',
      description:
        '新组织的设置顺序，新用户为什么几乎什么都看不到，待处理邀请是什么，以及封禁能做什么、不能做什么。',
      content: `# 上线：第一周的设置

> **版本说明。** 各步骤在所有版本中都一样，只有两处差异。
> 在由 ObjectOS Cloud 托管的环境中，人员来自托管组织的身份提供方，因此不提供**邀请用户**和**创建用户**。
> 社区版的一个组织，在业务单元树里只能有一家公司，多于一家需要企业版许可。哪些单元算在内，见管理员指南的「Several companies」一节。

## 按此顺序设置

每一步都会被后面的步骤用到。

1. **公司与区域。** 填写**系统设置 → 用户与组织 → 公司信息**，然后填写**系统设置 → 公司设置 → 语言与区域**。
   那里的默认时区决定公式中「今天」的含义、报表如何按日期分组，以及日期和时间如何显示，所以请在大家录入数据之前设置好。
2. **业务单元。** 在**系统设置 → 用户与组织 → 业务单元**中建立树状结构。
   共享规则可以把记录共享给某个单元，或某个单元及其下级单元：其成员获得这些访问权限，离开该单元时即失去。
   仍有下级单元的单元不能删除。
3. **应用与岗位。** 在邀请任何人之前，先安装你要用的应用：应用会带来它自己的岗位和权限集
   （[安装与升级应用](./setup_install_upgrade.md)）。
   每个岗位和权限集授予了什么，列在**系统设置 → 访问与共享 → 岗位**和**系统设置 → 访问与共享 → 权限集**中。
4. **人员。** 在**系统设置 → 用户与组织 → 邀请**中发出邀请，然后在**系统设置 → 访问与共享 → 岗位**中，在岗位的**成员**标签页为每个人指定岗位。
   第一次发出邀请前，请检查**系统设置 → 消息通知 → 邮件通道**：在不投递邮件的服务器上，不会发出任何邮件，只有通过社交或 SSO 登录且地址已被验证的受邀人才能接受邀请。
   对通过复制的邀请链接注册的人，由平台管理员打开这份邀请，点**直接加入组织**，对方重新登录即可；否则由平台管理员用**创建用户**创建账号。
5. **登录规则。** **系统设置 → 登录与安全 → 登录方式**适用于整个部署，并且只向平台管理员显示。
   以上步骤都不必等它：默认情况下，人们用邮箱和密码登录，没有邀请任何人都不能注册。
   同一分组中的**访问策略**属于某一个组织，并且只能在部署级策略之上增加限制，绝不会放宽。

## 新用户几乎什么都看不到

这是基线在正常工作，不是故障。

- 刚加入的人只拥有每位成员都有的权限集。要获得某个应用中记录的访问权限，需要你给他指定岗位。
- 你在邀请中选择的**角色**是组织成员级别（所有者、管理员、成员等），不是岗位。
  成员凭其权限集给予的访问权限在应用中工作；管理员还可以管理成员、邀请、团队和组织设置。
- 已停用的岗位或权限集不会给担任该岗位或持有该权限集的人授予任何权限。

## 尚未被接受的邀请

- 这个人还不是成员。他在接受邀请时，以你选择的角色加入。
- 邀请会一直留在**待处理**下，直到被接受、拒绝或取消，或者过期。
- **重新发送邀请**会让有效期重新开始计算。已经过期的邀请会被一份新邀请取代。
- 对尚未过期的待处理邀请，会提供**复制邀请链接**。任何打开该链接的人都可以使用这份邀请，所以只把它分享给你邀请的人。
  邀请被接受、拒绝、取消或过期后，链接就会失效。在不发送邮件的服务器上，对方通过链接注册后无法验证邮箱：此时由平台管理员在这份邀请上点**直接加入组织**。

## 有人离开时：封禁，不要删除

- **封禁用户**会让此人登出并禁止登录。封禁期间，其 API 密钥、OAuth 访问令牌和令牌续期都会被拒绝。
- 封禁不会转移任何记录。此人拥有的一切仍归其所有，直到你更改负责人。
- 一旦被封禁，此人就不能被设为记录的负责人或经办人。已经指定了他的记录仍然可以编辑。
- **解除封禁**会恢复登录和 API 密钥。封禁同时停用的三样东西不会恢复：此人所负责的 AI 服务账号、他注册的 OAuth 应用，以及他创建的 SCIM 凭据。这些 AI 服务账号由管理员在各自的记录上点**恢复 AI 服务账号**逐个恢复。
- 责任人已离开或仍被封禁的 AI 服务账号暂时不能恢复。管理员先在该账号的记录上用**设置责任人**指定所属组织中的一位有效成员，再恢复它。
- 只有平台管理员才能使用**封禁用户**。组织管理员看不到它。
`,
    },
  },
};
