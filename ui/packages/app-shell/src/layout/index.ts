export { ConsoleLayout } from './ConsoleLayout.js';
export { ConsoleNotificationBanners } from './ConsoleNotificationBanners.js';
export { ImpersonationBanner } from './ImpersonationBanner.js';
export { ScreenWatermark } from './ScreenWatermark.js';
export { ReadRateBanner, type ReadRateBannerProps } from './ReadRateBanner.js';
export { StorageUsageBanner, type StorageUsageBannerProps } from './StorageUsageBanner.js';
export { AppHeader } from './AppHeader.js';
export { UnifiedSidebar } from './UnifiedSidebar.js';
export { AppSwitcher } from './AppSwitcher.js';
export { ConnectionStatus } from './ConnectionStatus.js';
export { ActivityFeed } from './ActivityFeed.js';
export type { ActivityItem } from './ActivityFeed.js';
export { LocaleSwitcher } from './LocaleSwitcher.js';
export { LanguageOptions, useLanguageOptions, orderLanguages, englishLanguageName } from './LanguageOptions.js';
export type { LanguageOptionsProps, LanguageOptionsState, LanguageLeadingOption } from './LanguageOptions.js';
export { LanguageDialog } from './LanguageDialog.js';
export type { LanguageDialogProps } from './LanguageDialog.js';
export { NotificationPreferencesMenu } from './NotificationPreferencesMenu.js';
export { ModeToggle } from './ModeToggle.js';
export { PreviewBadge } from './PreviewBadge.js';
export type { PreviewBadgeProps } from './PreviewBadge.js';
export { AuthPageLayout } from './AuthPageLayout.js';
export { PageHeader } from './PageHeader.js';
// The package root publishes the console page header under this name
// (objectui#12526), not as `PageHeader`: `@object-ui/layout` exports a
// different component by that name.
export { PageHeader as ConsolePageHeader } from './PageHeader.js';
export type { ConsolePageHeaderProps } from './PageHeader.js';
// The frame of a hand-built column page — a settings or landing page with no
// page metadata (ADR-0167 D1 / D3 / D7, objectstack#41436).
export { ColumnPage as ConsoleColumnPage } from './ColumnPage.js';
export type { ColumnPageProps as ConsoleColumnPageProps, ColumnPageWidth as ConsoleColumnPageWidth } from './ColumnPage.js';
