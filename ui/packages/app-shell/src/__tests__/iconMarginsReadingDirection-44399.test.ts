/**
 * objectstack#44399 — the gap beside an icon, a count or a note is on the side
 * the row is read from.
 *
 * `mr-2` on an icon in front of its label puts the gap on the icon's outer side
 * in Arabic, so the icon touches the label, and `ml-auto` leaves a count or a
 * button in the middle of its row. The margins of these files name the start and
 * the end.
 *
 * Read from the sources, because most of these places sit in pages that need a
 * server. Files another change held at the time are not listed here.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const UI = path.resolve(import.meta.dirname, '../../../..');

/** A margin on a fixed side, after any variant (`sm:`, `[&>svg]:`) and with any size. */
const PHYSICAL = /(?<![\w-])-?m[lr]-(?:auto|px|[\d.]+|\[[^\]\s]+\])(?![\w-])/g;

/** Directory to the files in it. */
const FILES: Record<string, string> = {
  'apps/console/src/pages': `DocPage.tsx DocShell.tsx SharedRecordPage.tsx`,
  'apps/console/src/pages/auth': `OAuthConsentPage.tsx VerifyEmailPromptPage.tsx`,
  'apps/console/src/pages/developer': `ApiConsolePage.tsx`,
  'apps/console/src/pages/settings': `BrandingLogoUpload.tsx FirstRunChecklist.tsx SettingsPageNotFound.tsx SettingsView.tsx`,
  'apps/console/src/pages/system': `AppManagementPage.tsx ProfilePage.tsx`,
  'packages/app-shell/src/chrome': `PaletteNavEntryText.tsx`,
  'packages/app-shell/src/console': `ConsoleBootShell.tsx`,
  'packages/app-shell/src/console/connect': `ConnectSteps.tsx`,
  'packages/app-shell/src/console/deployment-notice': `DeploymentNotice.tsx`,
  'packages/app-shell/src/console/home': `HomeAppsStrip.tsx HomePage.tsx`,
  'packages/app-shell/src/console/linked-accounts': `LinkedAccountsPage.tsx`,
  'packages/app-shell/src/console/marketplace': `EarlierSampleDataPrompt.tsx MarketplaceEmptyNextStep.tsx MarketplacePage.tsx MarketplaceRowActions.tsx`,
  'packages/app-shell/src/console/notification-settings': `NotificationSettingsPage.tsx`,
  'packages/app-shell/src/console/organizations': `OrganizationsPage.tsx`,
  'packages/app-shell/src/console/organizations/manage': `AcceptInvitationPage.tsx InvitationsPage.tsx`,
  'packages/app-shell/src/console/workbench': `WorkbenchStartWizard.tsx`,
  'packages/app-shell/src/layout': `AiStoppedBanner.tsx AppHeader.tsx DesignModeBar.tsx ShellPageActions.tsx`,
  'packages/app-shell/src/preview': `DraftChangesPanel.tsx DraftPreviewBar.tsx PreviewDraftEmptyState.tsx UnpublishedAppBar.tsx`,
  'packages/app-shell/src/skeletons': `SkeletonGrid.tsx`,
  'packages/app-shell/src/views': `AttachmentUploadRows.tsx DashboardInPageEditor.tsx DashboardView.tsx DeclaredActionsBar.tsx
    MetadataInspector.tsx PageView.tsx RecordFormPage.tsx RecordTabsConfig.tsx RuntimeDraftBar.tsx
    UserAssignedWorkPanel.tsx nav-menu-renderer.tsx objectViewCommentsColumn.tsx objectViewSwitcherMenu.tsx`,
  'packages/app-shell/src/views/approval-progress': `ApprovalActionTimeline.tsx`,
  'packages/app-shell/src/views/inbox': `InboxPageDetail.tsx`,
  'packages/app-shell/src/views/item-tools': `AuditPanel.tsx LayeredDiff.tsx ResourceHistoryPage.tsx`,
  'packages/app-shell/src/views/metadata-admin': `AgentPlanUpgrade.tsx ConditionalFormattingEditor.tsx DiagnosticsPage.tsx DirectoryPage.tsx
    EmbeddedItemEditor.tsx MetadataTypeActions.tsx PackageDependenciesEditor.tsx PageShell.tsx
    PermissionAdvancedFacets.tsx ResourceEditPage.tsx StudioListHeader.tsx ToolBindingFields.tsx
    packageActions.tsx`,
  'packages/app-shell/src/views/metadata-admin/datasource': `DatasourcePackageField.tsx`,
  'packages/app-shell/src/views/metadata-admin/external': `ExternalDatasourcePanel.tsx SchemaBrowser.tsx ValidationPanel.tsx`,
  'packages/app-shell/src/views/metadata-admin/inspectors': `ActionDefaultInspector.tsx CurrencyConfigField.tsx FieldTypePicker.tsx FilterConditionField.tsx
    FlowKeyValueField.tsx FlowObjectListField.tsx FlowRecipientsField.tsx FlowStringListField.tsx
    ObjectPicker.tsx PageBlockInspector.tsx _shared.tsx`,
  'packages/app-shell/src/views/metadata-admin/previews': `ActionPreview.tsx AddWidgetPicker.tsx AgentRunsPanel.tsx AppPreview.tsx BookPreview.tsx
    EmailTemplatePreview.tsx FlowPreview.tsx FlowSimulatorPanel.tsx JobPreview.tsx ObjectFormCanvas.tsx
    PageBlockCanvas.tsx`,
  'packages/app-shell/src/views/setup': `RecycleBinPage.tsx`,
  'packages/app-shell/src/views/setup/permission-sets': `PermissionSetsListPage.tsx`,
  'packages/app-shell/src/views/setup/positions': `PositionSetsTab.tsx PositionWhatTab.tsx PositionsListPage.tsx`,
  'packages/app-shell/src/views/setup/positions/members': `MembersTab.tsx`,
  'packages/components/src/custom': `config-panel-renderer.tsx date-picker.tsx sort-builder.tsx`,
  'packages/components/src/renderers/action': `action-button.tsx`,
  'packages/components/src/renderers/basic': `metadata-viewer.tsx`,
  'packages/components/src/renderers/data-display': `statistic.tsx tree-view.tsx`,
  'packages/components/src/renderers/form': `button.tsx date-picker.tsx form.tsx`,
  'packages/components/src/renderers/navigation': `header-bar.tsx`,
  'packages/fields/src/widgets': `AvatarField.tsx FileField.tsx FilePreviewDialog.tsx GeolocationField.tsx ImageField.tsx
    MasterDetailField.tsx QRCodeField.tsx SignatureField.tsx WorkCalendarWeekField.tsx`,
  'packages/fields/src/widgets/grid-field': `GridFieldWidget.tsx`,
  'packages/layout/src': `NavigationRenderer.tsx PageHeader.tsx SidebarNav.tsx`,
  'packages/plugin-chatbot/src': `AiPendingActionsInbox.tsx`,
  'packages/plugin-chatbot/src/chat': `AnswerRating.tsx composerNotices.tsx toolSummary.tsx`,
  'packages/plugin-chatbot/src/elements': `message.tsx`,
  'packages/plugin-dashboard/src': `DashboardGridLayout.tsx DashboardRenderer.tsx DashboardWithConfig.tsx MetricCard.tsx MetricWidget.tsx
    OpenInListButton.tsx`,
  'packages/plugin-designer/src': `DataModelDesigner.tsx PageDesigner.tsx`,
  'packages/plugin-detail/src': `DetailTabs.tsx EmptySectionsFold.tsx RecordActivityTimeline.tsx`,
  'packages/plugin-detail/src/comments': `ViewCommentsPanel.tsx`,
  'packages/plugin-detail/src/renderers': `record-path.tsx record-quick-actions.tsx`,
  'packages/plugin-form/src': `DrawerForm.tsx ModalForm.tsx`,
  'packages/plugin-grid/src': `objectGridPhoneCardFace.tsx`,
  'packages/plugin-list/src': `ListEmptyState.tsx ListRefreshFailedNotice.tsx`,
  'packages/plugin-list/src/components': `ViewSettingsPopover.tsx`,
  'packages/plugin-report/src': `ReportExport.tsx ReportViewer.tsx`,
  'packages/plugin-timesheet/src': `ObjectTimesheet.tsx`,
  'packages/runner/src': `LayoutRenderer.tsx`,
};

const PATHS = Object.entries(FILES).flatMap(([dir, names]) => names.split(/\s+/).map((name) => `${dir}/${name}`));

describe('margins beside icons, counts and notes name the start and the end (objectstack#44399)', () => {
  it.each(PATHS)('%s', (file) => {
    const src = readFileSync(path.join(UI, file), 'utf-8');
    expect(src).toMatch(/(?<![\w-])-?m[se]-(?:auto|px|[\d.]+|\[)/);
    expect(src.match(PHYSICAL) ?? []).toEqual([]);
  });
});
