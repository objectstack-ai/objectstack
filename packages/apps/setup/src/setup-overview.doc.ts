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
  // zh below is still the text from before this page was corrected: the
  // translation of the corrected English is pending.
  translations: {
    zh: {
      label: 'Setup 概览',
      description: 'Setup 背后看不见的几条规则:身份≠权限、权限叠加、记录可见性。',
      content: `# Setup 概览

Setup 是管理员应用。它的界面大多一目了然——下面这几条是界面背后、UI 没有明说的
规则。其余内容见 <https://objectstack.ai>。

- **用户是身份,不是权限。** 创建一条 \`sys_user\` 只是让人能登录;他*能做什么*
  完全由你随后分配的角色和权限集决定。停用用户会收回登录权,但不删除其记录,
  归属与历史因此得以保留。
- **权限是叠加的。** 用户的最终权限是其所有权限集的*并集*——你是在授予能力,
  从不做减法。
- **"看不到某条记录"几乎总是共享问题,不是权限问题。** 对象级权限决定用户能碰
  *哪类*记录;共享决定*哪些行*。可见性从组织级默认出发,只会被角色层级和共享规则
  *放宽*,绝不会被悄悄收窄。

完整安全模型见 <https://objectstack.ai>。
`,
    },
  },
};
