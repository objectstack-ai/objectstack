/**
 * objectstack#44164 — the console's menu rows, searchable lists and dialogs follow
 * the reading direction.
 *
 * In Arabic a row reads right to left. An icon spaced with `mr-2` then stands off
 * the row's edge and against its label, a note pushed with `ml-auto` stays beside
 * the label, and a magnifier at `left-3` lies at the far end of its search box.
 * These files name the start and the end instead (`me-*`, `ms-*`, `start-*`), which
 * compute to the same pixels in a left-to-right page.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// @ts-expect-error -- plain-JS shared helper, intentionally untyped (`allowJs: false`)
import { stripComments } from '../../../../scripts/js-comment-mask.mjs';

const SRC = path.resolve(import.meta.dirname, '..');

/** The code without its comments, which may name the old spelling. */
const code = (file: string): string =>
  stripComments(readFileSync(path.join(SRC, file), 'utf-8'));

const MARGIN_PADDING_TEXT = /(?<=[\s"'`:])(?:-?[mp][lr]-(?:\d[\w.]*|auto)|text-(?:left|right))(?=[\s"'`])/g;
/** `left-1/2` centres a box and has no reading direction. */
const POSITION = /(?<=[\s"'`:])-?(?:left|right)-(?!1\/2)\d[\w.]*(?=[\s"'`])/g;

describe('the rows of the console read with the page (objectstack#44164)', () => {
  it.each([
    'chrome/CommandPalette.tsx',
    'chrome/PaletteNavActions.tsx',
    'console/ai/AiChatPage.tsx',
    'console/marketplace/MarketplacePackagePage.tsx',
    'console/organizations/CreateWorkspaceDialog.tsx',
    'console/organizations/manage/InviteMemberDialog.tsx',
    'console/organizations/manage/MembersPage.tsx',
    'console/organizations/manage/SettingsPage.tsx',
    'layout/AppSwitcher.tsx',
    'layout/DesignModeMenu.tsx',
    'layout/SidebarAppMenu.tsx',
    'layout/WorkspaceSwitcher.tsx',
    'preview/CommitTimeline.tsx',
    'views/ActionParamDialog.tsx',
    'views/ChangeOwnerDialog.tsx',
    'views/CreateViewDialog.tsx',
    'views/ListDraftActions.tsx',
    'views/RecordAttachmentsPanel.tsx',
    'views/SearchResultsPage.tsx',
    'views/setup/accessOverview/AccessOverviewPage.tsx',
    'views/setup/permission-sets/PermissionSetPage.tsx',
    'views/setup/permission-sets/exceptions/PersonalExceptionsSection.tsx',
    'views/setup/permission-sets/permissionSetAdjustmentUi.tsx',
    'views/setup/positions/PositionPage.tsx',
    'views/setup/positions/positionsUi.tsx',
  ])('%s', (file) => {
    const src = code(file);
    expect(src.match(MARGIN_PADDING_TEXT) ?? []).toEqual([]);
    expect(src.match(POSITION) ?? []).toEqual([]);
  });

  // A dot on the corner of an icon belongs to the icon, not to a line of text.
  it.each([
    'layout/ActivityFeed.tsx',
    'layout/ChatTitleBarActions.tsx',
    'layout/InboxPopover.tsx',
  ])('%s: every side but the corner of a dot', (file) => {
    const src = code(file);
    expect(src.match(MARGIN_PADDING_TEXT) ?? []).toEqual([]);
    expect((src.match(POSITION) ?? []).filter((side) => !/^-?right-(?:0\.5|1|1\.5)$/.test(side))).toEqual([]);
  });

  // Two left-to-right texts side by side in one line, a record's number and its
  // object's name, are one run in a right-to-left page: the run keeps its order and
  // `ms-*` falls on its outer edge. Isolated, the note is a run of its own, and the
  // gap stands between the two.
  it.each([
    ['layout/InboxPopover.tsx', 1],
    ['console/marketplace/MarketplaceLanguages.tsx', 1],
    ['layout/AiUsageBreakdownDialog.tsx', 1],
    ['views/RecordApprovalsPanel.tsx', 4],
    ['views/approval-decision/ApprovalDecisionPanel.tsx', 3],
    ['views/metadata-admin/ContextPackRelatedEntries.tsx', 3],
    ['views/metadata-admin/PackageRemovalSummary.tsx', 1],
    ['views/metadata-admin/inspectors/OptionValueField.tsx', 1],
    ['views/metadata-admin/previews/DocPreview.tsx', 1],
    ['views/studio-design/HighlightFieldsEditor.tsx', 1],
    ['views/studio-design/RelatedListsEditor.tsx', 9],
    ['views/studio-design/translatedLabel.tsx', 1],
    ['views/sync-wizard/SyncWizard.tsx', 1],
    ['../../fields/src/widgets/VectorField.tsx', 1],
    ['../../plugin-timeline/src/renderer.tsx', 1],
    ['views/setup/accessOverview/AccessOverviewPage.tsx', 4],
    ['views/setup/permission-sets/PermissionSetPage.tsx', 1],
    ['views/setup/permission-sets/exceptions/PersonalExceptionsSection.tsx', 1],
    ['views/setup/permission-sets/permissionSetAdjustmentUi.tsx', 4],
  ])('%s: %i notes in a line of text are runs of their own', (file, count) => {
    expect(code(file).match(/m[se]-[\d.]+ \[unicode-bidi:isolate\]/g)).toHaveLength(count);
  });

  // The one note with more text behind it in its line, the next change: with English copy
  // in an Arabic page the two texts would take the note between them, and its gap to the far side.
  it('views/setup/permission-sets/permissionSetAdjustmentUi.tsx: each change of a log entry is a run of its own', () => {
    expect(code('views/setup/permission-sets/permissionSetAdjustmentUi.tsx')).toContain(
      "<span className={cn('[unicode-bidi:isolate]', change.widened && 'font-semibold')} data-widened",
    );
  });

  // A browser centres a `th` whose row says `text-start`: that is the default value,
  // so nothing is inherited. The heads say it themselves.
  it('views/setup/accessOverview/AccessOverviewPage.tsx: the heads carry their own side', () => {
    const src = code('views/setup/accessOverview/AccessOverviewPage.tsx');
    expect(src).not.toMatch(/<(?:thead|tr) className="[^"]*text-start/);
    expect(src.match(/<th className="[^"]*text-start/g)).toHaveLength(3);
  });
});
