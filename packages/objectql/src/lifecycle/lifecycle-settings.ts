// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SettingsManifest } from '@objectstack/spec/system';

/**
 * `lifecycle` settings namespace (ADR-0057 P4 — governance).
 *
 * Registered by ObjectQLPlugin at kernel:ready when a SettingsService is
 * present. Every value follows the standard cascade (OS_LIFECYCLE_* env >
 * global > tenant > default), which is exactly ADR-0057 §3.2's "regulated
 * tenants set years; dev sets days — the same knob at different settings":
 * `retention_overrides` is tenant-scoped, so one deployment can carry both.
 *
 * The three maps are `map` specifiers (#30208, ADR-0007 as amended 2026-11-08):
 * a key column, then typed value columns. Their stored shapes are the ones the
 * sweep has always read (`Record<object, { maxAge?, expireAfter? }>`,
 * `Record<object, number>`, `Record<class, number>`), unchanged. The keys each
 * admits are served at run time (`lifecycle-key-options.ts`), never listed here.
 */
export const lifecycleSettingsManifest = {
  namespace: 'lifecycle',
  version: 1,
  label: 'Data Lifecycle',
  icon: 'Timer',
  description:
    'How long system records are kept, and when a growing table is reported. The platform ' +
    'applies these settings each time its cleanup runs.',
  scope: 'global',
  readPermission: 'manage_platform_settings',
  writePermission: 'manage_platform_settings',
  category: 'Infrastructure',
  order: 40,
  specifiers: [
    {
      type: 'toggle',
      key: 'enabled',
      label: 'Clean up expired records',
      required: false,
      default: true,
      description:
        'When this is off, the cleanup does not run: no record is erased or archived, and the tables keep growing.',
    },
    {
      type: 'map',
      key: 'retention_overrides',
      label: 'Custom retention',
      required: false,
      scope: 'tenant',
      default: {},
      keyColumn: { label: 'Object' },
      columns: [
        { name: 'maxAge', label: 'Keep for, from creation', kind: 'duration' },
        { name: 'expireAfter', label: 'Keep for, from another date', kind: 'duration' },
      ],
      description:
        'How long the records of one object are kept, in place of its default. An object with no row here keeps its default. ' +
        'Records past the period are erased for good, or moved to the archive where the object has one. ' +
        'Set per organization, so a regulated organization can keep years while a development one keeps days. ' +
        'A period shorter than the minimum a platform feature needs (for example, the job queue\'s duplicate check) ' +
        'is not applied, and the default stays in force.',
    },
    {
      type: 'map',
      key: 'quotas',
      label: 'Record limits',
      required: false,
      default: {},
      keyColumn: { label: 'Object' },
      columns: [{ name: 'max_rows', label: 'Max records', kind: 'positive_integer' }],
      description:
        'The most records an object should hold. Going over it writes a warning to the server log and erases nothing.',
    },
    {
      type: 'map',
      key: 'quota_defaults',
      label: 'Default record limits',
      required: false,
      default: {},
      keyColumn: { label: 'Kind of data' },
      columns: [{ name: 'max_rows', label: 'Max records', kind: 'positive_integer' }],
      description:
        'The limit for objects with no row above, by the kind of data they hold.',
    },
    {
      type: 'number',
      key: 'growth_alert_rows',
      label: 'Growth warning (new records between cleanups)',
      required: false,
      default: 0,
      description:
        'Writes a warning to the server log when a table gains more than this many records between two cleanups. 0 turns it off.',
    },
  ],
} as unknown as SettingsManifest;
