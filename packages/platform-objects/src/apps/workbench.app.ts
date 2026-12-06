// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Workbench App — the platform's built-in everyday app (工作台).
 *
 * The first app a new person lands in: the basic capabilities every employee
 * uses, built into every environment the way a phone ships its built-in apps.
 * Declared like the Account app (`account.app.ts`): a package of its own
 * (`@objectstack/workbench`, id `com.objectstack.workbench`, ADR-0048),
 * `scope: 'system'`, `protection.lock: 'full'`, and drawn by the existing app
 * shell — the same sidebar, tokens and header as every app, no bespoke frame.
 *
 * Phase-1 menu: 首页 · 任务 · 备忘 · 审批.
 *   - Not 通知: the sidebar bell and its 「查看全部」 own notifications.
 *   - Not an AI conversation entry: AI lives in the 「问 AI」 drawer only.
 *
 * No `requiredPermissions`: every signed-in person may enter it. Unlike a
 * gate, a permission set's `tabPermissions: { workbench: 'hidden' }` takes it
 * out of that person's launchers (`/me/apps`) like any app: visible to
 * everyone by default, hideable by an administrator for some. Hiding is UI
 * visibility, not access: the app keeps opening from a direct URL.
 */

import type { App } from '@objectstack/spec/ui';

export const WORKBENCH_APP: App = {
  name: 'workbench',
  label: 'Workbench',
  description: 'Your everyday work: tasks, notes and approvals',
  icon: 'layout-dashboard',
  active: true,
  isDefault: false,
  // ADR-0010 §3.7 — author-facing protection block; the loader translates it
  // into the `_lock` envelope at registration time. The package is
  // `scope: 'system'` as well, so it can be neither uninstalled nor disabled
  // (ADR-0070 `isWritablePackage`), and a lock this full refuses a Studio
  // edit of the app itself.
  protection: {
    lock: 'full',
    reason: 'Built-in everyday app shipped by @objectstack/platform-objects — see ADR-0010.',
    docsUrl: 'https://objectstack.ai/docs/permissions/locked-items',
  },
  branding: {
    primaryColor: '#6366f1', // indigo-500 — distinct from Setup and Account
  },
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
    // 审批 — the Approvals Inbox component, not the raw
    // `sys_approval_request` grid: only the approvals REST path attaches the
    // viewer block the decision actions read (see Account's
    // `nav_account_approvals` for the full argument). Gated on the approvals
    // SERVICE, which also mounts the route the inbox reads; without it the
    // entry is dropped server-side (`filterAppForUser`, ADR-0057 D10).
    {
      id: 'nav_workbench_approvals',
      type: 'component',
      label: 'Approvals',
      componentRef: 'approvals:inbox',
      icon: 'check-circle',
      requiresService: 'approvals',
    },
  ],
};
