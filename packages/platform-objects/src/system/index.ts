// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * platform-objects/system — Platform System Objects
 *
 * Cross-cutting system-level objects that don't belong to identity,
 * security, audit, or integration. Hosts the generic settings K/V store
 * backing ADR-0007 (Settings Manifest + K/V Store + Resolver), the
 * deployment-level data-migration flags (#3617), the packaged-metadata
 * activation ledger (ADR-0126 §4), and the environment's trusted plugin-publisher
 * keys (ADR-0025 §3.5 M1).
 */

export { SysSetting } from './sys-setting.object.js';
// [ADR-0131 D7] The settings cascade's global rung, tenant-less.
export { SysPlatformSetting } from './sys-platform-setting.object.js';
export { SysSecret } from './sys-secret.object.js';
// [ADR-0025 §3.5 M1] Trusted plugin-publisher public keys, tenant-less.
export { SysTrustedKey } from './sys-trusted-key.object.js';
export { SysMetadataActivation } from './sys-metadata-activation.object.js';
export { SysSettingAudit } from './sys-setting-audit.object.js';
// [ADR-0131 D7] The settings audit trail's global rung, tenant-less.
export { SysPlatformSettingAudit } from './sys-platform-setting-audit.object.js';
export { SysMigration } from './sys-migration.object.js';
export { SysMigrationJournal } from './sys-migration-journal.object.js';
// [ADR-0057] The lifecycle sweeper's clock state, tenant-less.
export { SysLifecycleState } from './sys-lifecycle-state.object.js';
// [ADR-0161] One row per knowledge source: its last build and failed syncs,
// tenant-less. Registered by the knowledge service, not by this package.
export { SysKnowledgeSyncState } from './sys-knowledge-sync-state.object.js';
// [objectstack#38710] 检索词条: the administrator's search words, one set per
// deployment, tenant-less. Registered by the segmenter service, which reads
// the platform words from here.
export { SysSearchTerm, PLATFORM_SEARCH_WORDS } from './sys-search-term.object.js';
// [ADR-0148, #30237] The recycle bin: one entry per delete operation.
export { SysRecycleBin } from './sys-recycle-bin.object.js';
// [#31021] Which declared seed rows landed in an organization.
export { SysSeedLandedKey } from './sys-seed-landed-key.object.js';
export { SysWriteReceipt } from './sys-write-receipt.object.js';
// Multi-currency M1-1 (epic #8345): the dated rate table the write-time
// home-currency projection reads.
export {
  SysExchangeRate,
  EXCHANGE_RATE_DIRECTION,
  EXCHANGE_RATE_SCALE,
  EXCHANGE_RATE_PRECISION,
} from './sys-exchange-rate.object.js';
// [ADR-0158 U3; Open items 2 and 11] The organization's own units of measure,
// beside the standard unit table in the spec. Zero platform rows.
export {
  SysUnit,
  UNIT_RATIO_DIRECTION,
  UNIT_RATIO_EDIT_NOTICE,
  UNIT_RATIO_SCALE,
  UNIT_RATIO_PRECISION,
  UNIT_DECIMAL_PLACES_MAX,
} from './sys-unit.object.js';
// [ADR-0158 U6; Open item 10, option A] An organization's display decimal
// places for a standard unit code. Zero platform rows.
export {
  SysStandardUnitSetting,
  STANDARD_UNIT_SETTING_CODES,
  STANDARD_UNIT_SETTING_CODE_PATTERN,
} from './sys-standard-unit-setting.object.js';
// [ADR-0157 D1] Working calendars and their dated exceptions, read by the
// calendar service (`@objectstack/objectql`).
export {
  SysWorkCalendar,
  WORK_CALENDAR_PERIODS_HELP,
} from './sys-work-calendar.object.js';
export { SysWorkCalendarException } from './sys-work-calendar-exception.object.js';
export {
  readDataMigrationFlag,
  isDataMigrationVerified,
  mayActIrreversibly,
  recordDataMigrationRun,
  // [#15989] The column-move stamp — its own act, written by the step that
  // moves the columns, never implied by a backfill re-run.
  recordFileColumnMove,
  attestFreshDatastore,
  CREATION_ATTESTATION_DETAIL,
  type MigrationFlagEngine,
  type DataMigrationRunOutcome,
  type AttestationLogger,
} from './migration-flag.js';
