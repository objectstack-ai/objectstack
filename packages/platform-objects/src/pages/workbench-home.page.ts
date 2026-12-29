// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { Page } from '@objectstack/spec/ui';

/**
 * workbench_home — the workbench's home, declared as a page of registered
 * blocks (`kind: 'full'`).
 *
 * The workbench app's 首页 / Home menu entry mounts the console's home
 * component (`workbench:home`), and that component draws THIS page: each block
 * below is a section of the home, registered in the console under its type,
 * and the home draws them in the order written here. This document is the
 * default arrangement, the one every environment gets; an enterprise overrides
 * it in the workbench's paired `.custom` package (ADR-0146) to reorder, leave
 * out or gate blocks — a component's `visibleWhen` (`'sales_rep' in
 * current_user.positions`) draws it for some people only (objectstack#39891).
 *
 * Two regions, the two the home draws:
 *
 *  - `header` — the greeting and the line summing up what is waiting, the
 *    ask-AI box, and the person's apps (one row of product apps, then 「All
 *    apps」). On a phone the console moves the apps up, right under the
 *    greeting, as a grid: the same blocks, rearranged for a narrow screen.
 *    From 1024 px up the home's left menu lists the apps and the console
 *    draws no apps block (objectstack#46560).
 *  - `main` — one column the full width of the page: 「Today」 (awaiting
 *    approval, notifications), 「Recent」 (on a phone; from 1024 px
 *    up it moves to the right of the activity feed, and between the two the
 *    sidebar lists the same rows), the 「Add app」 start wizard, the
 *    builder's pending drafts, the activity feed, and the connect-an-AI-
 *    assistant card. Each block draws nothing for a caller who may not read
 *    its source.
 *
 * One more block is registered and left out here: `workbench:tasks`, the open
 * tasks assigned to the person. An override that names it gets the card, and the
 * greeting then counts the tasks (objectstack#46560).
 *
 * The block types live in the `workbench:` namespace, which the spec's own
 * component vocabulary does not claim (`component-type-vocabulary.ts`), the
 * way `mcp:connect-agent` is a console-registered widget on the MCP plugin's
 * `connect_agent` page. No block takes properties.
 *
 * Registered by the workbench package (`@objectstack/workbench`), beside the
 * app it belongs to.
 */
export const WorkbenchHomePage: Page = {
  name: 'workbench_home',
  label: 'Home',
  type: 'home',
  template: 'default',
  kind: 'full',
  isDefault: false,
  regions: [
    {
      name: 'header',
      components: [
        { type: 'workbench:greeting', properties: {} },
        { type: 'workbench:ask', properties: {} },
        { type: 'workbench:apps', properties: {} },
      ],
    },
    {
      name: 'main',
      width: 'full',
      components: [
        { type: 'workbench:today', properties: {} },
        { type: 'workbench:recent', properties: {} },
        { type: 'workbench:start', properties: {} },
        { type: 'workbench:drafts', properties: {} },
        { type: 'workbench:activity', properties: {} },
        { type: 'workbench:connect-assistant', properties: {} },
      ],
    },
  ],
};
