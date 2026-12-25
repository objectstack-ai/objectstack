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
 * server. Files another change held at the time are not listed here;
 * objectstack#44676 added the ones it changed.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const UI = path.resolve(import.meta.dirname, '../../../..');

/** A margin on a fixed side, after any variant (`sm:`, `[&>svg]:`) and with any size. */
const PHYSICAL = /(?<![\w-])-?m[lr]-(?:auto|px|[\d.]+|\[[^\]\s]+\])(?![\w-])/g;

/** Directory to the files in it. */
const FILES: Record<string, string> = {
  'apps/console/src/components': `FormPage.tsx`,
  'apps/console/src/pages': `DocPage.tsx DocShell.tsx SharedRecordPage.tsx`,
  'apps/console/src/pages/auth': `OAuthConsentPage.tsx VerifyEmailPromptPage.tsx`,
  'apps/console/src/pages/developer': `ApiConsolePage.tsx`,
  'apps/console/src/pages/settings': `BrandingLogoUpload.tsx FirstRunChecklist.tsx SettingsField.tsx SettingsPageNotFound.tsx
    SettingsView.tsx`,
  'apps/console/src/pages/system': `AppManagementPage.tsx ProfilePage.tsx`,
  'packages/app-shell/src/chrome': `PaletteNavEntryText.tsx`,
  'packages/app-shell/src/console': `ConsoleBootShell.tsx`,
  'packages/app-shell/src/console/blocks': `productBlocks.tsx`,
  'packages/app-shell/src/console/connect': `ConnectSteps.tsx connectPieces.tsx`,
  'packages/app-shell/src/console/deployment-notice': `DeploymentNotice.tsx`,
  'packages/app-shell/src/console/home': `HomeAppsStrip.tsx HomePage.tsx`,
  'packages/app-shell/src/console/linked-accounts': `LinkedAccountsPage.tsx`,
  'packages/app-shell/src/console/marketplace': `EarlierSampleDataPrompt.tsx MarkdownText.tsx MarketplaceEmptyNextStep.tsx
    MarketplaceFacetFilters.tsx MarketplaceLanguages.tsx MarketplacePage.tsx MarketplaceRowActions.tsx`,
  'packages/app-shell/src/console/mobile-app': `MobileAppPage.tsx`,
  'packages/app-shell/src/console/notification-settings': `NotificationSettingsPage.tsx`,
  'packages/app-shell/src/console/organizations': `OrganizationsPage.tsx`,
  'packages/app-shell/src/console/organizations/manage': `AcceptInvitationPage.tsx InvitationsPage.tsx`,
  'packages/app-shell/src/console/workbench': `WorkbenchStartWizard.tsx`,
  'packages/app-shell/src/layout': `AiStoppedBanner.tsx AiUsageBreakdownDialog.tsx AppHeader.tsx CurrentOrganizationIndicator.tsx
    DesignModeBar.tsx LanguageOptions.tsx PhoneAppNavBar.tsx ShellPageActions.tsx`,
  'packages/app-shell/src/layout/unheldPositions': `UnheldPositionsNotice.tsx`,
  'packages/app-shell/src/preview': `DraftChangesPanel.tsx DraftPreviewBar.tsx PreviewDraftEmptyState.tsx UnpublishedAppBar.tsx`,
  'packages/app-shell/src/skeletons': `SkeletonGrid.tsx`,
  'packages/app-shell/src/views': `AttachmentUploadRows.tsx DashboardInPageEditor.tsx DashboardView.tsx DeclaredActionsBar.tsx
    MetadataInspector.tsx PageView.tsx RecordApprovalsPanel.tsx RecordFormPage.tsx RecordTabsConfig.tsx
    RuntimeDraftBar.tsx StudioReturnButton.tsx UserAssignedWorkPanel.tsx nav-menu-renderer.tsx
    objectViewCommentsColumn.tsx objectViewSwitcherMenu.tsx`,
  'packages/app-shell/src/views/approval-decision': `ApprovalDecisionPanel.tsx approvalQueueAdvance.tsx`,
  'packages/app-shell/src/views/approval-progress': `ApprovalActionTimeline.tsx`,
  'packages/app-shell/src/views/inbox': `InboxPage.tsx InboxPageDetail.tsx InboxPageList.tsx`,
  'packages/app-shell/src/views/item-tools': `AuditPanel.tsx ItemToolTabs.tsx LayeredDiff.tsx ResourceHistoryPage.tsx`,
  'packages/app-shell/src/views/metadata-admin': `AgentPlanUpgrade.tsx ConditionalFormattingEditor.tsx ContextPackRelatedEntries.tsx
    DiagnosticsPage.tsx DirectoryPage.tsx EmbeddedItemEditor.tsx MetadataListCreateDialog.tsx
    MetadataTypeActions.tsx PackageDependenciesEditor.tsx PackageRemovalSummary.tsx PageShell.tsx
    PermissionAdvancedFacets.tsx ResourceEditPage.tsx ResourceListPage.tsx StudioListHeader.tsx
    ToolBindingFields.tsx packageAccessCensus.tsx packageActions.tsx`,
  'packages/app-shell/src/views/metadata-admin/datasource': `DatasourcePackageField.tsx`,
  'packages/app-shell/src/views/metadata-admin/external': `ExternalDatasourcePanel.tsx SchemaBrowser.tsx ValidationPanel.tsx`,
  'packages/app-shell/src/views/metadata-admin/inspectors': `ActionDefaultInspector.tsx CurrencyConfigField.tsx FieldTypePicker.tsx FilterConditionField.tsx
    FlowKeyValueField.tsx FlowObjectListField.tsx FlowRecipientsField.tsx FlowStringListField.tsx
    ObjectPicker.tsx OptionValueField.tsx PageBlockInspector.tsx _shared.tsx`,
  'packages/app-shell/src/views/metadata-admin/previews': `ActionPreview.tsx AddWidgetPicker.tsx AgentRunsPanel.tsx AppPreview.tsx BookPreview.tsx
    DocPreview.tsx EmailTemplatePreview.tsx FlowPreview.tsx FlowRunsPanel.tsx FlowSimulatorPanel.tsx
    JobPreview.tsx ObjectFormCanvas.tsx PageBlockCanvas.tsx ToolPreview.tsx`,
  'packages/app-shell/src/views/setup': `PublicFormsSetupPage.tsx RecycleBinPage.tsx`,
  'packages/app-shell/src/views/setup/permission-sets': `PermissionSetsListPage.tsx`,
  'packages/app-shell/src/views/setup/positions': `PositionSetsTab.tsx PositionWhatTab.tsx PositionsListPage.tsx`,
  'packages/app-shell/src/views/setup/positions/members': `MembersTab.tsx`,
  'packages/app-shell/src/views/studio-design': `AutomationsPillar.tsx HighlightFieldsEditor.tsx ObjectActionsPanel.tsx ObjectFormDesigner.tsx
    ObjectHooksPanel.tsx ObjectValidationsPanel.tsx RelatedListsEditor.tsx StudioAiDraftNotice.tsx
    StudioItemDraftStrip.tsx StudioPackageSwitcher.tsx StudioRail.tsx StudioRailCustomizations.tsx
    translatedLabel.tsx`,
  'packages/app-shell/src/views/studio-design/publicForm': `PublicFormsDesigner.tsx`,
  'packages/app-shell/src/views/sync-wizard': `SyncRunsPanel.tsx SyncWizard.tsx`,
  'packages/auth/src': `SocialSignInButtons.tsx`,
  'packages/components/src/custom': `config-panel-renderer.tsx date-picker.tsx field.tsx record-top-bar.tsx sort-builder.tsx`,
  'packages/components/src/dev': `DebugPanel.tsx`,
  'packages/components/src/notifications': `NotificationInline.tsx`,
  'packages/components/src/renderers/action': `action-button.tsx`,
  'packages/components/src/renderers/basic': `button-group.tsx metadata-viewer.tsx text-input.tsx`,
  'packages/components/src/renderers/data-display': `list.tsx statistic.tsx tree-view.tsx`,
  'packages/components/src/renderers/form': `button.tsx checkbox.tsx date-picker.tsx form.tsx input.tsx select.tsx textarea.tsx`,
  'packages/components/src/renderers/layout': `containers.tsx`,
  'packages/components/src/renderers/navigation': `header-bar.tsx`,
  'packages/components/src/ui': `carousel.tsx navigation-menu.tsx sidebar.tsx`,
  'packages/fields/src': `RequiredFieldsDialog.tsx`,
  'packages/fields/src/widgets': `AvatarField.tsx FileField.tsx FilePreviewDialog.tsx GeolocationField.tsx ImageField.tsx
    MasterDetailField.tsx QRCodeField.tsx RatingField.tsx SignatureField.tsx TagsField.tsx
    VectorField.tsx WorkCalendarWeekField.tsx`,
  'packages/fields/src/widgets/grid-field': `GridFieldWidget.tsx`,
  'packages/layout/src': `AppSchemaRenderer.tsx NavigationRenderer.tsx PageHeader.tsx SidebarNav.tsx`,
  'packages/plugin-charts/src': `ObjectChart.tsx`,
  'packages/plugin-chatbot/src': `AiPendingActionsInbox.tsx ChatbotEnhanced.tsx FloatingChatbotPanel.tsx`,
  'packages/plugin-chatbot/src/chat': `AnswerRating.tsx composerNotices.tsx toolSummary.tsx`,
  'packages/plugin-chatbot/src/elements': `code-block.tsx message.tsx`,
  'packages/plugin-chatbot/src/elements/ui': `input-group.tsx`,
  'packages/plugin-dashboard/src': `DashboardGridLayout.tsx DashboardRenderer.tsx DashboardWithConfig.tsx MetricCard.tsx
    MetricWidget.tsx OpenInListButton.tsx`,
  'packages/plugin-designer/src': `BrandingEditor.tsx DataModelDesigner.tsx PageDesigner.tsx`,
  'packages/plugin-detail/src': `DetailSection.tsx DetailTabs.tsx DetailView.tsx EmptySectionsFold.tsx HeaderHighlight.tsx
    InlineEditSaveBar.tsx RecordActivityTimeline.tsx RelatedList.tsx ThreadedReplies.tsx`,
  'packages/plugin-detail/src/comments': `CommentText.tsx CommentThread.tsx ViewCommentsPanel.tsx`,
  'packages/plugin-detail/src/renderers': `record-path.tsx record-quick-actions.tsx`,
  'packages/plugin-form/src': `DrawerForm.tsx EmbeddableForm.tsx LineItemsPanel.tsx ModalForm.tsx`,
  'packages/plugin-grid/src': `InlineEditing.tsx objectGridGenerateColumns.tsx objectGridPhoneCardFace.tsx`,
  'packages/plugin-grid/src/components': `BulkActionDialog.tsx`,
  'packages/plugin-list/src': `ListEmptyState.tsx ListRefreshFailedNotice.tsx listToolbarRow.ts`,
  'packages/plugin-list/src/components': `ViewSettingsPopover.tsx`,
  'packages/plugin-list/src/conditions': `FieldList.tsx FilterValuePanel.tsx ListConditionControls.tsx`,
  'packages/plugin-map/src': `ObjectMap.tsx`,
  'packages/plugin-report/src': `ReportExport.tsx ReportViewer.tsx`,
  'packages/plugin-report/src/builder': `ReportBuilder.tsx`,
  'packages/plugin-timeline/src': `index.tsx renderer.tsx`,
  'packages/plugin-timesheet/src': `ObjectTimesheet.tsx`,
  'packages/plugin-view/src': `ViewTabBar.tsx`,
  'packages/runner/src': `App.tsx LayoutRenderer.tsx`,
};

const PATHS = Object.entries(FILES).flatMap(([dir, names]) => names.split(/\s+/).map((name) => `${dir}/${name}`));

describe('margins beside icons, counts and notes name the start and the end (objectstack#44399)', () => {
  it.each(PATHS)('%s', (file) => {
    const src = readFileSync(path.join(UI, file), 'utf-8');
    expect(src).toMatch(/(?<![\w-])-?m[se]-(?:auto|px|[\d.]+|\[)/);
    expect(src.match(PHYSICAL) ?? []).toEqual([]);
  });
});
