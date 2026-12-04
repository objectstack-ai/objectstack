// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { Doc } from '@objectstack/spec/system';

/**
 * Setup app overview doc (ADR-0046), registered in this package's manifest so
 * it groups under "Setup" in the `/_console/docs` index.
 *
 * Authored inline rather than as a flat `src/docs/*.md` file because this is a
 * TS-first code package built by tsup, not a user app built by `os build` —
 * `defineStack({ docs })` / manifest `docs[]` is the supported path for those
 * (see `DocSchema` in `@objectstack/spec/system`). Plain CommonMark + GFM, no
 * images/MDX, per ADR-0046 §3.4.
 *
 * Principle (from the HotCRM reference docs): document only the *invisible*
 * rules, not what the Setup UI already shows. Deliberately a few short bullets:
 * the Users, Business Units, Position Holders and Permission Set Assignment
 * screens cover the rest, and the three pages this one links to (go-live,
 * access, install and upgrade) carry the detail.
 *
 * The vocabulary is the platform's: permission set = capability, position =
 * who gets which sets (flat, no parent), business unit = the one hierarchy.
 * `manual-claims-docs.test.ts` holds every Setup menu path named here to the
 * app's own labels, in both languages.
 *
 * `translations` carries per-locale variants (ADR-0046 i18n); the REST layer
 * collapses the doc to the request's `Accept-Language` and serves one body.
 */
export const SETUP_OVERVIEW_DOC: Doc = {
  name: 'setup_overview',
  label: 'Setup overview',
  description:
    'The rules behind Setup that its screens do not show: identity vs access, additive permissions, flat positions, and record visibility.',
  content: `# Setup overview

Setup is the administrator app. Its screens mostly explain themselves. These
are the rules behind them that the screens do not show.

- **A user is identity, not access.** A user record lets someone sign in. What
  they can do comes from the positions they hold and the permission sets those
  positions hand out. Banning a user blocks sign-in and moves none of their
  records, so ownership and history survive.
- **Access is additive.** A user's access is the union of every permission set
  they reach: through their positions, through direct grants, and through the
  baseline every member gets. You grant access; nothing subtracts it.
- **Positions are flat. The hierarchy is the business-unit tree.** A position
  is a job function that hands out permission sets. It has no parent and no
  reporting line. Company structure lives in **Setup → Users & Organization →
  Business Units**.
- **"Can't see a record" is usually about which records, not which objects.**
  Object permissions decide which kinds of records a user works with. Which
  records of that kind they reach starts from the object's
  **Who can see which records** setting and is widened by sharing rules and
  record shares.

More in this manual:

- [Going live: first-week setup](./setup_go_live.md)
- [Who can see and do what](./setup_access.md)
- [Installing and upgrading apps](./setup_install_upgrade.md)
`,
  translations: {
    zh: {
      label: '系统设置概览',
      description:
        '系统设置背后、界面上看不到的规则：身份与访问、叠加的权限、扁平的岗位，以及记录可见性。',
      content: `# 系统设置概览

系统设置是管理员应用。它的界面大多一目了然。
下面是界面背后、界面上看不到的规则。

- **用户是身份，不是访问权限。** 用户记录让某人能够登录。他能做什么，取决于他所担任的岗位，以及这些岗位发放的权限集。
  封禁用户会禁止登录，但不会转移他的任何记录，所以所有权和历史都得以保留。
- **访问权限是叠加的。** 用户的访问权限是他能触及的所有权限集的并集：通过岗位、通过直接授权，以及通过每位成员都有的基线。
  你只负责授予访问权限，没有任何东西会减去它。
- **岗位是扁平的，层级是业务单元树。** 岗位是发放权限集的职能。它没有上级，也没有汇报关系。
  公司结构位于**系统设置 → 用户与组织 → 业务单元**。
- **「看不到记录」通常是哪些记录的问题，而不是哪些对象的问题。**
  对象权限决定用户处理哪些种类的记录。他能触及该种类的哪些记录，从该对象的**谁能看到哪些记录**设置开始，并由共享规则和共享明细放宽。

本手册中的更多内容：

- [上线：第一周的设置](./setup_go_live.md)
- [谁能看到什么、做什么](./setup_access.md)
- [安装与升级应用](./setup_install_upgrade.md)
`,
    },
  },
};
