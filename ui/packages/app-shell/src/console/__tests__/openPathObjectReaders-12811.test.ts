// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectui#12811 — the enumeration of `useMetadata().objects` readers.
 *
 * Reading `objects` loads the whole object registry (`GET /api/v1/meta/object`,
 * 97 objects and 745 KB on the card's backend). A console open of an app's
 * object list now reads the app's object scope instead (`readObjectScope`),
 * so a reader that is mounted on that open and reads `objects` at render
 * brings the whole registry back onto it.
 *
 * This file finds every reader of the whole object list off the metadata
 * context in the packages' and the console's source (a `{ objects }`
 * destructured from `useMetadata()`, `useMetadata().objects`, `.objects` on a
 * binding of `useMetadata()`, `getItemsByType('object')`, which holds the
 * same list as served, or `readObjectsByName(…)`, which reads it once it is
 * loaded), and fails on a reader the table below does not
 * classify, and on a row that names no reader. Each row says where the reader
 * runs:
 *
 *   - `scope`: on the open path, it reads `readObjectScope`, and `objects`
 *     only where no package scopes the read;
 *   - `action`: it reads `objects` only when an action needs it, after
 *     `ensureType('object')`;
 *   - `byName`: it reads the objects it names by name (`readObjectsByName`,
 *     objectstack#29121), and `objects` only once something else loaded it;
 *   - `off`: it is not mounted on an app's object-list open, and keeps the
 *     whole registry (the control: its own pins stay unchanged).
 *
 * Measured once on HotCRM (a Chromium open of `/apps/crm_enterprise/crm_account`
 * with a stack-recording getter, and the request initiators): the readers
 * that touched the whole list were `AppContent`, `useActionModal` and
 * `useNavMemberGates`, and, once those no longer loaded it first,
 * `useServedViewItems` (the header's and the list's view-tab labels) and
 * `useObjectPresence` (the bell's activity feed). The `request` pin
 * beside this file (`AppContent.objectScope-12811.test.tsx`) re-derives the
 * requests; this one re-derives who reads.
 */

import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(HERE, '..', '..', '..', '..', '..');

type Kind = 'scope' | 'action' | 'byName' | 'off';

/** Every reader of `objects` off the metadata context, and where it runs. */
const OBJECTS_READERS: Record<string, { kind: Kind; why: string }> = {
  'packages/app-shell/src/console/AppContent.tsx': {
    kind: 'scope',
    why: 'the route, the chrome and the recent-items tracker read the scope on APP_OBJECT_SCOPE_ROUTES; a record overlay or another route reads objects',
  },
  'packages/app-shell/src/console/appObjectScope.ts': {
    kind: 'scope',
    why: "the record a page embeds (the inbox) and the approval page's child tables: the objects that point at the record, by name (objectstack#42692); objects where no door names them",
  },
  'packages/app-shell/src/hooks/useNavMemberGates.ts': {
    kind: 'scope',
    why: "the capability gate reads the app's scope; outside an app (the home feeds) the app list's required objects by name (objectstack#29121)",
  },
  'packages/app-shell/src/hooks/useServedViewItems.ts': {
    kind: 'scope',
    why: "the served object documents behind the view-tab labels (AppHeader, ObjectView) are the app scope's, until something loads the whole registry",
  },
  'packages/app-shell/src/hooks/useObjectPresence.ts': {
    kind: 'scope',
    why: "an object's presence (the bell's and Home's sys_activity feed) is asked by name, through the app scope inside an app, until something loads the whole registry; it also holds readObjectsByName",
  },
  'packages/app-shell/src/views/appReportIndex.ts': {
    kind: 'scope',
    why: "the report index's section and row labels: the app's package scope plus the grouped objects by name, until something loads the whole registry",
  },
  'packages/app-shell/src/hooks/useActionModal.tsx': {
    kind: 'action',
    why: "an object's form modal: the open waits for the whole list, whose subforms come from every object",
  },
  'packages/app-shell/src/hooks/useConsoleActionRuntime.tsx': { kind: 'off', why: 'read inside action handlers, when an action runs' },
  'packages/plugin-grid/src/ObjectGrid.tsx': { kind: 'off', why: 'read inside an action handler, when an action runs' },
  'packages/app-shell/src/hooks/useNavTargetLabel.ts': {
    kind: 'off',
    why: 'read when a label is resolved for a nav entry without its own label, or a view entry; with { byName: true } (Home, recent rows) the object is read by name',
  },
  'packages/app-shell/src/hooks/useNavTargetIcon.ts': { kind: 'byName', why: "an object nav entry with no icon, its object's icon by name, as the sidebar reads that entry's label (objectstack#30126)" },
  'packages/app-shell/src/hooks/useRecentItemLabel.ts': { kind: 'byName', why: "a recent object or view entry's object, by name (objectstack#29121)" },
  'packages/app-shell/src/layout/ActivityObjectLabel.tsx': { kind: 'byName', why: "the inbox's and the home rail's activity rows, each row's object by name (objectstack#29121)" },
  'packages/app-shell/src/views/UserAssignedWorkPanel.tsx': { kind: 'byName', why: "the ban dialog's assigned-work panel, each counted object by name (objectstack#30205)" },
  'packages/app-shell/src/chrome/CommandPalette.tsx': { kind: 'off', why: "the Studio scope's object list, read while the palette lists Studio entries" },
  'packages/app-shell/src/console/home/HomeLayout.tsx': {
    kind: 'scope',
    why: "Home's command palette, mounted from its first open: the host app's scope over its navigation's objects (objectstack#29121)",
  },
  'packages/app-shell/src/layout/activityLineText.tsx': { kind: 'byName', why: "the activity rows with field changes (Home, the bell's sheet, the full-page inbox, ActivityFeed), each row's object by name for its field labels and types (objectstack#40112, objectstack#40137)" },
  'packages/app-shell/src/console/marketplace/MarketplacePackagePage.tsx': { kind: 'byName', why: "a marketplace install's sample-data note, each object it names by name for its label (objectstack#39802)" },
  'packages/app-shell/src/console/marketplace/UniqueRulesNote.tsx': { kind: 'byName', why: "an install result's note on unique rules not in force, each object it names by name for its label and its field's (objectstack#47640)" },
  'packages/app-shell/src/console/home/HomeRail.tsx': { kind: 'byName', why: "the workbench home's activity rows beside the recent items, each row's object by name for its icon (objectstack#46560)" },
  'packages/app-shell/src/console/home/useHomeRecentRows.ts': { kind: 'byName', why: "Home's recent record rows (the retired home and the workbench home), each row's object by name (objectstack#29121)" },
  'packages/app-shell/src/console/workbench/WorkbenchPeoplePage.tsx': { kind: 'byName', why: "the workbench's People page, sys_task by name: whether the person may open the task form (objectstack#39880)" },
  'packages/app-shell/src/views/RecordAttachmentsPanel.tsx': { kind: 'byName', why: "the attachments list, its record's object by name: whether that object has a discussion (objectstack#46129)" },
  'packages/app-shell/src/views/AttachmentComments.tsx': { kind: 'byName', why: "an attachment's comments, once opened: the two comment objects by name, for the write gates (objectstack#46129)" },
  'packages/app-shell/src/views/DashboardView.tsx': {
    kind: 'scope',
    why: "a dashboard route asks its widgets' objects by name (readDashboardWidgetObjects); a context without readObjectScope reads objects",
  },
  'packages/app-shell/src/views/ReportView.tsx': { kind: 'off', why: "a report route: its columns' objects" },
  'packages/app-shell/src/views/PageView.tsx': {
    kind: 'scope',
    why: 'a page route reads the objects its page binds (objectui#12980), and a block\'s other object by name when it asks; a hand-rolled context reads objects',
  },
  'packages/app-shell/src/views/RecordFormPage.tsx': { kind: 'off', why: 'a record form route' },
  'packages/app-shell/src/views/SearchResultsPage.tsx': { kind: 'off', why: 'the search route: every searchable object' },
  'packages/app-shell/src/views/global-search-renderer.tsx': {
    kind: 'action',
    why: 'the global search block reads every object only once the user types, after ensureType(\'object\') (objectui#12980)',
  },
  'packages/plugin-form/src/RecordPointerPicker.tsx': {
    kind: 'action',
    why: "a record-pointer field's picker reads every object only once the user opens it and types, after ensureType('object'), as the global search block does (objectstack#40890)",
  },
  'packages/app-shell/src/views/InterfaceListPage.tsx': {
    kind: 'scope',
    why: 'the interface page reads its source object by name (objectui#12980); a record overlay reads objects once opened',
  },
  'packages/app-shell/src/views/nav-menu-renderer.tsx': {
    kind: 'scope',
    why: "the nav:menu block's capability gate reads the objects the app's entries require, by name (objectui#12980)",
  },
  'packages/app-shell/src/views/metadata-admin/PositionHoldersSection.tsx': { kind: 'off', why: 'the metadata admin' },
  'packages/app-shell/src/views/metadata-admin/AssignedUsersSection.tsx': { kind: 'off', why: 'the metadata admin' },
  'packages/app-shell/src/views/metadata-admin/ContextPackRelatedEntries.tsx': { kind: 'off', why: "the metadata admin's context-pack related lists (objectstack#37143)" },
  'packages/app-shell/src/views/setup/RecycleBinPage.tsx': { kind: 'off', why: 'Setup → Recycle Bin, not mounted on an app object-list open' },
  'packages/app-shell/src/views/setup/positions/members/MembersTab.tsx': { kind: 'off', why: "Setup → a position's Members tab, not mounted on an app object-list open (objectstack#41278)" },
  'packages/app-shell/src/layout/unheldPositions/UnheldPositionsDialog.tsx': { kind: 'off', why: "the shell's dialog that assigns the open app's unheld positions: mounted when a person presses Assign on its line, never by an app object-list open; it asks what the Members tab asks (objectstack#44221)" },
  'packages/app-shell/src/views/setup/positions/HeldDeleteDialog.tsx': { kind: 'off', why: "Setup → the delete dialog of a position or a permission set, not mounted on an app object-list open (objectstack#43089)" },
  'packages/app-shell/src/views/setup/permission-sets/exceptions/PersonalExceptionsSection.tsx': { kind: 'off', why: "Setup → a permission set's usage tab (personal exceptions), not mounted on an app object-list open (objectstack#41281)" },
  'packages/app-shell/src/views/setup/accessOverview/ExplainAccessDialog.tsx': { kind: 'off', why: "Setup → Access overview's \"check if someone can access\" dialog: the membership organization for its person list, not mounted on an app object-list open (objectstack#41583)" },
  'packages/app-shell/src/views/setup/PublicFormsSetupPage.tsx': { kind: 'off', why: 'Setup → Public forms, not mounted on an app object-list open (objectstack#36444)' },
  'packages/app-shell/src/views/metadata-admin/previews/ScreenPreview.tsx': { kind: 'off', why: "the metadata admin's form-screen preview" },
  'packages/app-shell/src/views/studio-design/studio-object-records-canvas.tsx': { kind: 'off', why: 'Studio' },
  'packages/app-shell/src/views/studio-design/PackageOwdOverviewPanel.tsx': {
    kind: 'byName',
    why: "Studio's record-sharing table: a controlled-by-parent row's master outside the package, its label by name (objectstack#33864)",
  },
  'packages/app-shell/src/views/studio-design/relatedListVocabulary.ts': {
    kind: 'off',
    why: "Studio: an object's inbound relationships, read while its Settings relatedLists editor or a field group's related-table picker is mounted",
  },
  'packages/plugin-designer/src/pages/CreateAppPage.tsx': { kind: 'off', why: "the app designer's object pickers" },
  'packages/plugin-designer/src/pages/EditAppPage.tsx': { kind: 'off', why: "the app designer's object pickers" },
  'apps/console/src/pages/developer/FlowRunsPage.tsx': { kind: 'off', why: 'the flow runs page' },
  'apps/console/src/pages/system/AuditLogPage.tsx': { kind: 'off', why: 'the audit log page' },
};

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist' || name === '__tests__') continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sourceFiles(path, out);
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && !name.endsWith('.d.ts')) out.push(path);
  }
  return out;
}

const isObjectTypeArg = (node: ts.CallExpression): boolean =>
  node.arguments.length === 1 && ts.isStringLiteral(node.arguments[0]) && node.arguments[0].text === 'object';

const isUseMetadataCall = (node: ts.Node | undefined): boolean =>
  !!node && ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'useMetadata';

/** Whether the module reads `objects` off the metadata context, by any of the three spellings. */
function readsObjects(path: string): boolean {
  const source = readFileSync(path, 'utf8');
  if (!source.includes('useMetadata(') && !source.includes('readObjectsByName(')) return false;
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const bindings = new Set<string>();
  let found = false;
  const collect = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && isUseMetadataCall(node.initializer)) {
      if (ts.isIdentifier(node.name)) bindings.add(node.name.text);
      else if (ts.isObjectBindingPattern(node.name)) {
        for (const el of node.name.elements) {
          const key = el.propertyName ?? el.name;
          if (ts.isIdentifier(key) && key.text === 'objects') found = true;
          if (ts.isIdentifier(key) && key.text === 'getItemsByType' && ts.isIdentifier(el.name)) bindings.add(`fn:${el.name.text}`);
        }
      }
    }
    ts.forEachChild(node, collect);
  };
  collect(file);
  const access = (node: ts.Node) => {
    if (ts.isPropertyAccessExpression(node) && node.name.text === 'objects') {
      const target = node.expression;
      if (isUseMetadataCall(target) || (ts.isIdentifier(target) && bindings.has(target.text))) found = true;
    }
    // `getItemsByType('object')`, called on a binding of `useMetadata()` or destructured from it.
    if (ts.isCallExpression(node) && isObjectTypeArg(node)) {
      const callee = node.expression;
      if (
        (ts.isPropertyAccessExpression(callee) && callee.name.text === 'getItemsByType' &&
          (isUseMetadataCall(callee.expression) || (ts.isIdentifier(callee.expression) && bindings.has(callee.expression.text)))) ||
        (ts.isIdentifier(callee) && bindings.has(`fn:${callee.text}`))
      ) found = true;
    }
    // objectstack#29121 — `readObjectsByName(…)` reads the whole list once it is loaded.
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'readObjectsByName') found = true;
    ts.forEachChild(node, access);
  };
  access(file);
  return found;
}

function discoveredReaders(): string[] {
  const roots = [
    ...readdirSync(join(REPO_ROOT, 'packages')).map((pkg) => join(REPO_ROOT, 'packages', pkg, 'src')),
    join(REPO_ROOT, 'apps', 'console', 'src'),
  ].filter((dir) => {
    try {
      return statSync(dir).isDirectory();
    } catch {
      return false;
    }
  });
  return roots
    .flatMap((dir) => sourceFiles(dir))
    .filter(readsObjects)
    .map((path) => relative(REPO_ROOT, path).split('\\').join('/'))
    .sort();
}

describe('the readers of `useMetadata().objects`, each classified (objectui#12811)', () => {
  const found = discoveredReaders();

  it('finds the readers it knows are there (the census reads source)', () => {
    expect(found).toContain('packages/app-shell/src/console/AppContent.tsx');
    expect(found).toContain('packages/plugin-designer/src/pages/CreateAppPage.tsx');
  });

  it('classifies every reader, and every row names a reader', () => {
    expect(found).toEqual(Object.keys(OBJECTS_READERS).sort());
  });

  it('an open-path reader reads the scope, an action-time reader waits for the list, and a by-name reader reads by name', () => {
    for (const [path, { kind }] of Object.entries(OBJECTS_READERS)) {
      const source = readFileSync(join(REPO_ROOT, path), 'utf8');
      if (kind === 'scope') expect(source, path).toContain('readObjectScope');
      if (kind === 'action') expect(source, path).toContain("ensureType('object')");
      if (kind === 'byName') expect(source, path).toContain('readObjectsByName');
    }
  });
});
