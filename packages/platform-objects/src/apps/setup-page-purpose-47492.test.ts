// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A Setup page of what the system keeps says when it is needed, and the words
 * point at things by the names the reader sees (objectstack#47492).
 *
 * Two things nothing else holds: a view declared only to carry an empty state
 * keeps the columns the list drew before, and a sentence that names a button or
 * another page uses that button's or page's own name in every language.
 */

import { describe, expect, it } from 'vitest';
import { SysNotification } from '../audit/index.js';
import { SysScimConnectionCredential } from '../identity/index.js';
import {
  SysExchangeRate,
  SysKnowledgeSyncState,
  SysSearchTerm,
  SysStandardUnitSetting,
  SysUnit,
  SysWorkCalendar,
  SysWorkCalendarException,
} from '../system/index.js';
import { SetupAppTranslations } from './translations/index.js';

type View = { columns?: unknown; emptyState?: { title?: string; message?: string } };
type Obj = { name: string; description?: string; highlightFields?: string[]; listViews?: Record<string, View> };
type Bundle = {
  apps?: { setup?: { navigation?: Record<string, { label?: string }> } };
  objects?: Record<string, {
    description?: string;
    _views?: Record<string, { emptyState?: { title?: string; message?: string } }>;
    _actions?: Record<string, { label?: string }>;
  }>;
};

const PAGES = [
  SysSearchTerm, SysKnowledgeSyncState, SysExchangeRate, SysUnit, SysStandardUnitSetting,
  SysWorkCalendar, SysWorkCalendarException, SysNotification, SysScimConnectionCredential,
] as unknown as Obj[];

const LOCALES = Object.entries(SetupAppTranslations) as Array<[string, Bundle]>;

/** The view a menu entry that names none opens: the first one declared. */
const opened = (object: Obj): [string, View] => Object.entries(object.listViews ?? {})[0]!;

describe('Setup pages of what the system keeps', () => {
  it.each(PAGES.map((p) => [p.name, p] as const))('%s: has a description, and its page says when it is needed', (name, object) => {
    expect(object.description).toBeTruthy();
    const [viewName, view] = opened(object);
    expect(view.emptyState?.title).toBeTruthy();
    expect(view.emptyState?.message).toBeTruthy();
    for (const [locale, bundle] of LOCALES) {
      const words = bundle.objects?.[name];
      expect(words?.description, locale).toBeTruthy();
      expect(words?._views?.[viewName]?.emptyState?.title, locale).toBeTruthy();
      expect(words?._views?.[viewName]?.emptyState?.message, locale).toBeTruthy();
    }
  });

  it.each([SysSearchTerm, SysKnowledgeSyncState].map((o) => [o.name, o as unknown as Obj] as const))(
    '%s: the view declared for its empty state keeps the columns the list drew without it',
    (_name, object) => {
      expect(opened(object)[1].columns).toEqual(object.highlightFields);
    },
  );

  it.each(LOCALES)('%s: a sentence that names a button or a page uses its own name', (_locale, bundle) => {
    const event = bundle.objects!.sys_notification!;
    const scim = bundle.objects!.sys_scim_connection_credential!;
    expect(event.description).toContain(bundle.apps!.setup!.navigation!.nav_notifications!.label);
    expect(event._views!.recent!.emptyState!.message).toContain(event._actions!.send_in_app_message!.label);
    expect(scim._views!.all!.emptyState!.message).toContain(scim._actions!.mint_scim_credential!.label);
  });
});
