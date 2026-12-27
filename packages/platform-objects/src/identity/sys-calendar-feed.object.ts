// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';

/**
 * sys_calendar_feed — a person's private calendar subscription link for one
 * calendar view (「订阅到日历」).
 *
 * One row is one link: its owner, the calendar view it serves (a package view
 * of an object, or one of the owner's own personal views), and the hash of the
 * secret the link carries. A calendar client (Apple Calendar, Google Calendar,
 * Outlook) cannot sign in, so the link IS the credential: whoever holds it
 * reads the view's records as the owner reads them, row and field rules
 * included, judged again on every refresh.
 *
 * What it is, each on purpose (the 2026-12-06 scope the maintainer confirmed
 * on the card):
 *  - **Personal and private.** A link belongs to one person and reads with that
 *    person's access. There is no team or public link, and nothing here is
 *    designed for one.
 *  - **Never `sys_api_key`.** An API key is the whole account's access and is
 *    read from a header only. A feed token reads ONE view, read-only, and
 *    travels in a URL. It carries its own prefix (`osc_`), which the API-key
 *    door never admits.
 *  - **Only the hash is stored.** The raw link is shown once, when it is
 *    created or reset. `token_hash` is `sha256(raw)`, hidden, internal and
 *    unique across every organization.
 *  - **Revoked as API keys are revoked.** The feed door refuses a link whose
 *    owner no longer exists, is banned (a directory deactivation bans), or is
 *    no longer a member of the link's organization; it is judged when the
 *    link is read, so every removal path is covered. A refused link answers
 *    `404`, never why.
 *
 * Writes: the link is created, reset and deleted only through plugin-auth's
 * calendar feed doors (`calendar-feed-routes.ts`), which pin the owner to the
 * signed-in caller. The data API offers `get` and `list` only, so an owner
 * sees their links on the Account app's Calendar Subscriptions page and
 * nothing can be written around the doors. Each create, reset and delete is a
 * row write, so the audit writers record it.
 *
 * Modelled on `sys_personal_view`: the same owner column, the same owner-only
 * default row scope and the same organization scoping (the table carries the
 * organization column, so the Layer 0 wall bounds it).
 *
 * @namespace sys
 */
export const SysCalendarFeed = ObjectSchema.create({
  name: 'sys_calendar_feed',
  label: 'Calendar Subscription',
  pluralLabel: 'Calendar Subscriptions',
  icon: 'calendar-sync',
  isSystem: true,
  // [ADR-0103] Platform-defined schema whose rows are a person's own data, as
  // `sys_personal_view`'s are. The bucket default (full CRUD) is narrowed by
  // `enable.apiMethods` below: the rows are written by the doors only.
  managedBy: 'system-data',
  description:
    'Private calendar subscription links. Each link shows one calendar view in a calendar app, with its owner\'s access.',
  nameField: 'label',
  highlightFields: ['object_name', 'token_prefix', 'last_used_at'],

  // [ADR-0066 D2] `private`: reached only through the explicit grant the
  // platform baseline names, as `sys_personal_view` is.
  access: { default: 'private' },

  // [ADR-0095 D1] Owner-only, for every operation.
  defaultRowScope: {
    name: 'sys_calendar_feed_self',
    operation: 'all',
    using: 'user_id == current_user.id',
  },

  actions: [
    {
      name: 'reset_calendar_feed',
      label: 'Reset Link',
      icon: 'refresh-cw',
      variant: 'secondary',
      mode: 'custom',
      locations: ['record'],
      type: 'api',
      method: 'POST',
      target: '/api/v1/calendar-feeds/{id}/reset',
      confirmText:
        'Reset this calendar link? The old link stops working at once, and every calendar app subscribed with it stops updating until you subscribe again with the new link.',
      refreshAfter: true,
      resultDialog: {
        title: 'New calendar link',
        description:
          'Copy the new link now: it is shown only once. Anyone who has the link can see these events, so do not forward it.',
        acknowledge: 'I have copied the link',
        fields: [{ path: 'url', label: 'Calendar link', format: 'secret' }],
      },
    },
    {
      name: 'delete_calendar_feed',
      label: 'Delete Link',
      icon: 'trash-2',
      variant: 'danger',
      mode: 'custom',
      locations: ['record'],
      type: 'api',
      method: 'DELETE',
      target: '/api/v1/calendar-feeds/{id}',
      confirmText:
        'Delete this calendar link? Calendar apps subscribed with it stop updating at once.',
      successMessage: 'Calendar link deleted',
      refreshAfter: true,
    },
  ],

  listViews: {
    mine: {
      type: 'grid',
      name: 'mine',
      label: 'My Calendar Subscriptions',
      data: { provider: 'object', object: 'sys_calendar_feed' },
      columns: ['label', 'object_name', 'token_prefix', 'created_at', 'last_used_at'],
      filter: [{ field: 'user_id', operator: 'equals', value: '{current_user_id}' }],
      sort: [{ field: 'created_at', order: 'desc' }],
      pagination: { pageSize: 50 },
      emptyState: {
        title: 'You have no calendar subscriptions',
        message: 'Open a calendar view and choose Subscribe to calendar to get a private link for your calendar app.',
      },
    },
  },

  fields: {
    id: Field.text({
      label: 'Calendar Subscription ID',
      required: true,
      readonly: true,
    }),

    created_at: Field.datetime({
      label: 'Created At',
      defaultValue: 'NOW()',
      readonly: true,
    }),

    updated_at: Field.datetime({
      label: 'Updated At',
      defaultValue: 'NOW()',
      readonly: true,
    }),

    user_id: Field.lookup('sys_user', {
      label: 'Owner',
      required: true,
      readonly: true,
      description: 'The person this link belongs to. The link reads with this person\'s access.',
    }),

    label: Field.text({
      label: 'Name',
      required: true,
      readonly: true,
      maxLength: 255,
      description: 'The calendar view\'s name in the language of the person this link belongs to; calendar apps show it as the calendar\'s name.',
    }),

    object_name: Field.text({
      label: 'Object',
      required: true,
      readonly: true,
      maxLength: 255,
      description: 'The object the calendar view lists (its machine name).',
    }),

    view_source: Field.select({
      label: 'View Source',
      required: true,
      readonly: true,
      options: [
        { label: 'Calendar view', value: 'package' },
        { label: 'My view', value: 'personal' },
      ],
      description: 'Whether the link serves a calendar view of the object or one of the owner\'s own views.',
    }),

    view_name: Field.text({
      label: 'View',
      required: true,
      readonly: true,
      maxLength: 255,
      description: 'The calendar view the link serves: the view\'s name for a calendar view, the view\'s id for one of My views.',
    }),

    record_url_base: Field.text({
      label: 'Record Address',
      readonly: true,
      maxLength: 1000,
      description: 'The console address each event\'s "Open in the platform" link starts from, captured when the link was made.',
    }),

    token_prefix: Field.text({
      label: 'Link Prefix',
      required: true,
      readonly: true,
      maxLength: 16,
      description: 'The start of the link\'s secret, to tell links apart. The rest of the secret is never stored.',
    }),

    token_hash: Field.text({
      label: 'Hashed Link Secret',
      required: true,
      maxLength: 64,
      hidden: true,
      readonly: true,
      internal: true,
      description: 'Hash of the link\'s secret — never exposed to clients.',
    }),

    last_used_at: Field.datetime({
      label: 'Last Used At',
      required: false,
      readonly: true,
      description: 'When a calendar app last read this link, recorded at most once an hour.',
    }),
  },

  indexes: [
    { fields: ['token_hash'], unique: 'global' },
    { fields: ['user_id', 'object_name'], unique: false },
  ],

  enable: {
    trackHistory: true,
    fieldHistory: false,
    searchable: false,
    apiEnabled: true,
    // Written by plugin-auth's calendar feed doors only.
    apiMethods: ['get', 'list'],
  },
});
