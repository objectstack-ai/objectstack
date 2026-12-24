// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';

/**
 * sys_lifecycle_state — the clocks of the platform's periodic passes (ADR-0057).
 *
 * One row per CLOCK, keyed by a well-known id. Two clocks today:
 *
 *  - `lifecycle` — the ObjectQL `LifecycleService` sweep, which the
 *    dangling-reference audit rides. The row holds when that sweep last
 *    COMPLETED on this datastore, so a kernel that reboots onto an existing
 *    store reads one row at the initial delay and skips a sweep the interval
 *    has not yet come due for, instead of re-reading every declared object, the
 *    governance settings and every audited reference within a minute of each
 *    boot.
 *  - `sharing_passed_dates` — plugin-sharing's pass over the people whose unit
 *    membership or position assignment date passed. The row holds the instant
 *    up to which every such date has been applied; a pass reads the dates after
 *    it, so an interval missed while no node ran is caught up.
 *
 * Internal state, not a setting: ⛔ no settings key, no env override, no
 * audit row per pass, no data API (`apiEnabled: false` below). Each row's sole
 * writer and sole reader is the pass it belongs to, under a system context. A
 * pass that failed never moves its row past the work it did not do. A missing
 * row, a missing object (a kernel that does not compose this package) or, for
 * the sweep, a read that fails all mean "do the work": a row can only ever save
 * work, never withhold it.
 *
 * Row identity: one row per clock and datastore. A pass is per store, not per
 * organization — it covers every tenant's rows at once — so the row
 * describes the store it lives in, and carries no tenant column (see
 * `systemFields`).
 *
 * Lifecycle: **no `lifecycle` block on purpose.** The absent block is the
 * back-compat `record` class — never swept. Reaping the row that records the
 * sweep would only make the next boot sweep again.
 *
 * Registered by `PlatformObjectsPlugin` (`../plugin.ts`) beside the other
 * deployment-level plumbing it resembles (`sys_migration`).
 *
 * @namespace sys
 */
export const SysLifecycleState = ObjectSchema.create({
  name: 'sys_lifecycle_state',
  label: 'Lifecycle State',
  pluralLabel: 'Lifecycle States',
  icon: 'timer',
  isSystem: true,
  managedBy: 'engine-owned',
  // [ADR-0131 D7] Deployment-level state: NO tenant column. The writers are
  // the periodic passes, under a system context, and one pass covers every
  // organization's rows at once, so there is no organization to stamp. Who may
  // read is object permission (D7): the platform-only capability below.
  systemFields: { tenant: false },
  requiredPermissions: ['manage_platform_settings'],
  description:
    'Clock state of the periodic passes: up to when each has done its work on this datastore. One row per clock.',
  nameField: 'id', // [ADR-0079] canonical primary-title pointer
  highlightFields: ['id', 'last_swept_at'],

  fields: {
    id: Field.text({
      label: 'Clock ID',
      required: true,
      readonly: true,
      description: 'Well-known clock id: `lifecycle` is the ObjectQL lifecycle sweep, `sharing_passed_dates` the pass that ' +
        'applies unit membership and position assignment dates as they pass. One row per clock.',
    }),

    last_swept_at: Field.datetime({
      label: 'Last Swept At',
      required: true,
      readonly: true,
      description:
        '`lifecycle`: when the sweep last completed with no policy error on this datastore; on a ' +
        'datastore the process created from empty, the time the store was found empty, since no row ' +
        'there can be older. `sharing_passed_dates`: the instant up to which every passed date has ' +
        'been applied.',
    }),

    created_at: Field.datetime({
      label: 'Created At',
      readonly: true,
    }),

    updated_at: Field.datetime({
      label: 'Updated At',
      readonly: true,
    }),
  },

  enable: {
    trackHistory: false,
    fieldHistory: false, // [#36290] keeps this object's "no history": values off in the activity stream
    searchable: false,
    // Internal clock state — no data API at all. The sweeper reads and writes
    // it in process, under a system context.
    apiEnabled: false,
  },
});
