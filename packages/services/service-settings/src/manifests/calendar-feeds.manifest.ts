// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SettingsManifest } from '@objectstack/spec/system';

/**
 * Calendar subscriptions — an organization's switch for its members' private
 * calendar subscription links (#39920, the maintainer's 2026-12-06 scope:
 * "an organization setting, allow calendar subscriptions, on by default").
 *
 * The reader is plugin-auth's calendar feed doors (`calendar-feed-routes.ts`),
 * which read `enabled` for the link's organization on EVERY request: making a
 * link, resetting it, and every read of its feed. Switched off, no link of the
 * organization serves (each feed answers `404`, exactly as a deleted link
 * does) and no new link can be made; switched back on, the links that were
 * not deleted serve again. Nothing is deleted by the switch.
 *
 * Scope `tenant`: each organization decides for itself, and an organization
 * administrator writes it (`setup.write`).
 */
export const calendarFeedsSettingsManifest: SettingsManifest = {
  namespace: 'calendar_feeds',
  version: 1,
  label: 'Calendar subscriptions',
  icon: 'CalendarSync',
  description:
    'Whether members of this organization may subscribe to calendar views from Apple Calendar, Google Calendar or Outlook through a private link.',
  scope: 'tenant',
  readPermission: 'setup.access',
  writePermission: 'setup.write',
  category: 'Security',
  order: 17,
  specifiers: [
    {
      type: 'toggle',
      key: 'enabled',
      label: 'Allow calendar subscriptions',
      required: false,
      default: true,
      description:
        'When on, a member can make a private link to a calendar view and add it to their own calendar app; the app reads only what that member can see. Turning it off stops every link of this organization at once, and no new link can be made. Turning it back on restores the links that were not deleted.',
    },
  ],
};
