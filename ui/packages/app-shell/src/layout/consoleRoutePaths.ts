// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which console routes change the chrome's shape: read by `ConsoleLayout` and
 * by the boot frame (`ConsoleBootShell`, objectstack#35981), which must draw
 * the shape the chrome will have, and is kept free of the layout's imports so
 * the boot path does not load the whole chrome to ask.
 */

/**
 * Is `pathname` a record page, the console route `RecordDetailView` draws:
 * `/apps/APP/OBJECT/record/ID`, or the same record on a named record page
 * (`.../page/PAGE`)? The record's edit form (`.../edit`) is not one.
 */
export function isRecordPagePath(pathname: string): boolean {
  return /^\/apps\/[^/]+\/[^/]+\/record\/[^/]+(?:\/page\/[^/]+)?\/?$/.test(pathname);
}

/**
 * Is `pathname` one of an app's documentation pages, `/apps/APP/docs` and
 * everything under it (objectstack#35424)? A reader there has one navigation,
 * the docs' own, so the app's menu is not drawn beside it: from 768 px up the
 * shell sidebar's body carries the docs' navigation instead
 * (objectstack#37150); on a phone the page keeps its own column and the app
 * bar.
 */
export function isAppDocsPath(pathname: string): boolean {
  return /^\/apps\/[^/]+\/docs(?:\/|$)/.test(pathname);
}

/**
 * Is `pathname` an app's AI inquiry page, the `ai:chat` component route
 * `/apps/APP/component/ai/chat` (ui ADR-0057 Amendment A4)? While it is the
 * active route the assistant drawer stays closed and its triggers are hidden
 * or inert, so one screen never holds two `ask` conversations. The segments
 * are `AI_CHAT_COMPONENT_REF` (`@objectstack/spec/ui`) through
 * `componentRefToUrlSegments`, spelled here so the boot path imports neither;
 * a test holds the two equal.
 */
export function isAppAskPagePath(pathname: string): boolean {
  return /^\/apps\/[^/]+\/component\/ai\/chat\/?$/.test(pathname);
}

/**
 * Is `pathname` a page of the app that is code and no designable item? In
 * Design mode such a page is held whole (objectstack#46474, #46519):
 *
 * - a component page (`/apps/APP/component/NS/NAME`). As the router ranks them,
 *   `.../component/view/ID` and `.../component/record/ID` are the pages of an
 *   object named `component`, so neither they nor its one-segment pages
 *   (`/new`, `/data`) are code;
 * - the shell's own pages that save: approvals, one settings group, app
 *   management, the profile, the marketplace, the API console, flow runs,
 *   integrations, the app wizard and the datasources. The settings' first page
 *   and the audit log save nothing, so they stay live, and every other
 *   metadata address opens Studio, which ends the mode.
 */
export function isCodePagePath(pathname: string): boolean {
  return CODE_PAGE_PATH.test(pathname);
}

const CODE_PAGE_PATH = new RegExp(
  `^/apps/[^/]+/(?:${[
    'component/(?!(?:view|record)/)[^/]+/[^/].*',
    'system/(?:approvals|ai-approvals|apps|profile|settings/[^/]+|marketplace(?:/[^/]+)?)/?',
    'developer/(?:api-console|flow-runs|integrations)/?',
    '(?:create-app|edit-app/[^/]+)/?',
    'metadata/datasource(?:/.*)?',
  ].join('|')})$`,
);
