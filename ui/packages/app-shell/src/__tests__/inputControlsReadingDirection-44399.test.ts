/**
 * objectstack#44399 — what is drawn inside an input box keeps clear of its text.
 *
 * An input's text starts on the side the page is read from. A control at the end
 * of the box (`right-*`) and the room kept for it (`pr-*`) stand over the first
 * letters in Arabic; a magnifier at `left-*` stands at the far end. Control and
 * padding name the start and the end, always as a pair.
 *
 * Read from the sources, because most of the boxes sit in pages that need a
 * server. Boxes another change held at the time are not listed here.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const UI = path.resolve(import.meta.dirname, '../../../..');

/** Lines whose fixed side is right in every language: bars drawn from edge to edge, a badge. */
const FIXED_ON_PURPOSE = /inset-y-0 left-0 w-|absolute left-0 right-0|bg-red-600/;

const PHYSICAL = /(?<![\w-])(?:sm:|max-sm:)?(?:(?:left|right)-\d[\d.]*(?![\w/%])|p[lr]-(?:[6-9]|\d\d)(?!\d))/g;

const FILES = [
  'apps/console/src/pages/DocsIndex.tsx',
  'apps/console/src/pages/DocsNav.tsx',
  'apps/console/src/pages/developer/ApiConsolePage.tsx',
  'apps/console/src/pages/system/AppManagementPage.tsx',
  'packages/app-shell/src/console/ai/ConversationsSidebar.tsx',
  'packages/app-shell/src/console/organizations/OrganizationsPage.tsx',
  'packages/app-shell/src/views/AppReportIndexView.tsx',
  'packages/app-shell/src/views/global-search-renderer.tsx',
  'packages/app-shell/src/views/metadata-admin/DirectoryPage.tsx',
  'packages/app-shell/src/views/metadata-admin/RelatedPanel.tsx',
  'packages/app-shell/src/views/metadata-admin/external/SchemaBrowser.tsx',
  'packages/app-shell/src/views/metadata-admin/inspectors/ObjectPicker.tsx',
  'packages/app-shell/src/views/metadata-admin/inspectors/VariableTextInput.tsx',
  'packages/app-shell/src/views/metadata-admin/previews/ActionPreview.tsx',
  'packages/app-shell/src/views/metadata-admin/previews/FieldStub.tsx',
  'packages/app-shell/src/views/setup/permission-sets/PermissionSetsListPage.tsx',
  'packages/app-shell/src/views/setup/positions/PositionsListPage.tsx',
  'packages/auth/src/LoginForm.tsx',
  'packages/components/src/custom/fullscreen-editor.tsx',
  'packages/components/src/renderers/form/form.tsx',
  'packages/components/src/renderers/navigation/header-bar.tsx',
  'packages/fields/src/widgets/CurrencyField.tsx',
  'packages/fields/src/widgets/PasswordField.tsx',
  'packages/fields/src/widgets/PercentField.tsx',
  'packages/fields/src/widgets/RichTextField.tsx',
  'packages/fields/src/widgets/TextAreaField.tsx',
  'packages/fields/src/widgets/adornmentInset.ts',
  'packages/fields/src/widgets/date-picker/DatePickerField.tsx',
  'packages/fields/src/widgets/date-picker/TimePickerField.tsx',
  'packages/fields/src/widgets/grid-field/GridFieldWidget.tsx',
  'packages/fields/src/widgets/rich-text-editor/RichTextEditor.tsx',
  'packages/layout/src/SidebarNav.tsx',
  'packages/plugin-designer/src/AppCreationWizard.tsx',
  'packages/plugin-designer/src/BrandingEditor.tsx',
  'packages/plugin-detail/src/RecordComments.tsx',
];

describe('controls inside an input box and the room kept for them name the start and the end (objectstack#44399)', () => {
  it.each(FILES)('%s', (file) => {
    const src = readFileSync(path.join(UI, file), 'utf-8');
    expect(src).toMatch(/(?<![\w-])(?:start|end|ps|pe)-\d/);
    const fixed = src
      .split('\n')
      .filter((line) => !FIXED_ON_PURPOSE.test(line))
      .flatMap((line) => line.match(PHYSICAL) ?? []);
    expect(fixed).toEqual([]);
  });

  // objectstack#44676 — these files draw more than their search box, so only the magnifier is read.
  it.each([
    'packages/app-shell/src/console/marketplace/MarketplacePage.tsx',
    'packages/app-shell/src/views/metadata-admin/previews/ViewColumnPanes.tsx',
    'packages/app-shell/src/views/studio-design/StudioRail.tsx',
    'packages/app-shell/src/views/sync-wizard/SyncWizard.tsx',
    'packages/plugin-list/src/conditions/FieldList.tsx',
  ])('the magnifier of %s stands at the start', (file) => {
    const magnifiers = readFileSync(path.join(UI, file), 'utf-8').match(/<Search\b[^>]*\babsolute\b[^>]*>/g) ?? [];
    expect(magnifiers.length).toBeGreaterThan(0);
    for (const tag of magnifiers) expect(tag).toMatch(/ start-\d/);
  });
});
