// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Workbench App — the platform's built-in everyday app (工作台).
 *
 * The first app a new person lands in: the basic capabilities every employee
 * uses, built into every environment the way a phone ships its built-in apps.
 * A package of its own (`@objectstack/workbench`, id
 * `com.objectstack.workbench`, ADR-0048), registered at boot beside Setup and
 * Account, and drawn by the existing app shell — the same sidebar, tokens and
 * header as every app, no bespoke frame.
 *
 * Unlike Account it is NOT a kernel package and carries no protection lock: an
 * ordinary platform app an environment receives by default. Its package is
 * project-scoped, so the ADR-0146 ensure door gives it a `.custom` pair and an
 * administrator may customize this app there (a kernel package gets no pair,
 * ruling record 6691217245). It is not uninstallable — no booted code package
 * is (ADR-0070 `isWritablePackage`) — but nothing promises that either.
 *
 * Menu: 首页 · 审批 · 任务 · 备忘 · 通讯录 — approvals first after the home, as
 * the maintainer asked.
 *   - From 1024 px up the Console supplies 首页, 通知 and 审批 itself, first
 *     and in that order, and draws this menu's 首页 and 审批 once, as those
 *     (objectstack#46560). The two stay declared for a narrower window.
 *   - Not 通知: the Console's own entry, and below that width the bell.
 *   - Not an AI conversation entry: AI lives in the 「问 AI」 drawer only.
 *
 * No `requiredPermissions`: every signed-in person may enter it. Unlike a
 * gate, a permission set's `tabPermissions: { workbench: 'hidden' }` takes it
 * out of that person's launchers (`/me/apps`) and takes 任务, 备忘 and 通讯录
 * out of their home menu. The home itself, 通知, 审批 and the apps stay: the
 * workbench is everybody's home and cannot be switched off
 * (objectstack#46560). Hiding is UI visibility, not access: the entries keep
 * opening from a direct URL.
 */

import type { App } from '@objectstack/spec/ui';

export const WORKBENCH_APP: App = {
  name: 'workbench',
  label: 'Workbench',
  description: 'Your everyday work: tasks, notes and approvals',
  icon: 'layout-dashboard',
  active: true,
  isDefault: false,
  // No ADR-0010 `protection` block: an administrator may customize this app
  // through its `.custom` pair (see the module note).
  // No `branding.primaryColor`: the home is the product's own first screen, so
  // it draws the theme's primary, the same blue as the sign-in page. A colour
  // declared here would be lifted for the dark theme by the shell's rule for
  // app colours and come out as a different blue there (objectstack#46788).
  navigation: [
    // 首页 — the workbench home, a console component registered under the
    // `workbench:home` registry key. The ref is the component-registry KEY,
    // never a console path (objectui#2763), so the home can be rebuilt
    // without touching this declaration.
    {
      id: 'nav_workbench_home',
      type: 'component',
      label: 'Home',
      componentRef: 'workbench:home',
      icon: 'home',
    },
    // 审批 — the platform's one Approvals menu entry (the Account app has none
    // since objectstack#39886). The Approvals Inbox component, not the raw
    // `sys_approval_request` grid: every decision action on that object is
    // gated on the served `record.viewer` block, which only the approvals REST
    // path attaches (`attachViewers()`), never the generic data API, so the
    // object route could only list rows an approver cannot act on (#7234;
    // pinned by `approvals-nav-entry.test.ts`). The ref is the component
    // registry KEY, never a console path (objectui#2763). Gated on the
    // approvals SERVICE, which also mounts the route the inbox reads; without
    // it the entry is dropped server-side (`filterAppForUser`, ADR-0057 D10).
    {
      id: 'nav_workbench_approvals',
      type: 'component',
      label: 'Approvals',
      componentRef: 'approvals:inbox',
      icon: 'check-circle',
      requiresService: 'approvals',
    },
    // 任务 — the platform task object. Opens on the person's own tasks; the
    // object page offers its other list views (`created_by_me`, `all`) as
    // tabs (`work/sys-task.object.ts`).
    {
      id: 'nav_workbench_tasks',
      type: 'object',
      label: 'Tasks',
      objectName: 'sys_task',
      viewName: 'assigned_to_me',
      icon: 'square-check',
      requiresObject: 'sys_task',
    },
    // 备忘 — the platform note object, personal by default (`mine`), with
    // `all` offered beside it (`work/sys-note.object.ts`).
    {
      id: 'nav_workbench_notes',
      type: 'object',
      label: 'Notes',
      objectName: 'sys_note',
      viewName: 'mine',
      icon: 'notebook-pen',
      requiresObject: 'sys_note',
    },
    // 通讯录 — the people directory, a console component: colleagues found by
    // name, department or address. Hidden from an external user (a customer or
    // a supplier), who holds `org_external`: they are not offered the
    // organization's people. That is a menu rule only; what a caller may read
    // of `sys_user` is the server's own row scope, and an external user is
    // served no colleague from it.
    {
      id: 'nav_workbench_people',
      type: 'component',
      label: 'People',
      componentRef: 'workbench:people',
      icon: 'contact',
      visible: "!('org_external' in current_user.positions)",
    },
  ],
};
