// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → Notifications → Delivery Log answers "did the approver get the
 * email?" (#39439, item 5).
 *
 * The entry used to open `sys_notification`'s `recent` list: one row per
 * notification EVENT, with a topic and a severity and no recipient, channel or
 * outcome, because the event carries none of them. The per-recipient,
 * per-channel row that does is the delivery outbox, `sys_notification_delivery`
 * (`recipient_user_id`, `recipient_id`, `channel`, `status`, `attempts`,
 * `error`), and the entry now opens that object's own `recent` list, the shape
 * Setup's HTTP Deliveries entry already has (`sys_http_delivery`).
 *
 * Pinned in this package, where both halves are visible: the object's view
 * (here) and the Setup entry `@objectstack/platform-objects` contributes. The
 * entry keeps its gate (`manage_platform_settings`), its label and its place.
 */

import { describe, expect, it } from 'vitest';
import { SETUP_NAV_CONTRIBUTIONS } from '@objectstack/platform-objects/apps';
import { NotificationDelivery } from './notification-delivery.object.js';
import { enObjects } from '../translations/en.objects.generated.js';
import { zhCNObjects } from '../translations/zh-CN.objects.generated.js';
import { jaJPObjects } from '../translations/ja-JP.objects.generated.js';
import { esESObjects } from '../translations/es-ES.objects.generated.js';
import { zhHantObjects } from '../translations/zh-Hant.objects.generated.js';
import { arObjects } from '../translations/ar.objects.generated.js';
import { frObjects } from '../translations/fr.objects.generated.js';
import { ptBRObjects } from '../translations/pt-BR.objects.generated.js';
import { ruObjects } from '../translations/ru.objects.generated.js';
import { deObjects } from '../translations/de.objects.generated.js';
import { koObjects } from '../translations/ko.objects.generated.js';

type AnyRec = Record<string, any>;

const BUNDLES: Record<string, AnyRec> = {
  en: enObjects,
  'zh-CN': zhCNObjects,
  'ja-JP': jaJPObjects,
  'es-ES': esESObjects,
  'zh-Hant': zhHantObjects,
  ar: arObjects,
  fr: frObjects,
  'pt-BR': ptBRObjects,
  ru: ruObjects,
  de: deObjects,
  ko: koObjects,
};

const def = NotificationDelivery as unknown as AnyRec;
const recent = (def.listViews ?? {}).recent as AnyRec | undefined;
const columnNames = (): string[] =>
  ((recent?.columns ?? []) as Array<string | { field: string }>).map((c) => (typeof c === 'string' ? c : c.field));

function deliveryLogEntry(): AnyRec | undefined {
  for (const c of SETUP_NAV_CONTRIBUTIONS as AnyRec[]) {
    if (c.app !== 'setup') continue;
    const hit = (c.items ?? []).find((i: AnyRec) => i.id === 'nav_notifications');
    if (hit) return { ...hit, group: c.group };
  }
  return undefined;
}

describe('sys_notification_delivery: the recent list names who, by which channel, and the outcome', () => {
  it('declares a `recent` grid over this object, newest first', () => {
    expect(recent).toBeDefined();
    expect(recent!.type).toBe('grid');
    expect(recent!.data).toEqual({ provider: 'object', object: 'sys_notification_delivery' });
    expect(recent!.sort).toEqual([{ field: 'created_at', order: 'desc' }]);
  });

  it('lists the recipient (person and address), channel, status and when, plus the topic, attempts and error', () => {
    expect(columnNames()).toEqual(
      expect.arrayContaining(['recipient_user_id', 'recipient_address', 'channel', 'status', 'topic', 'attempts', 'error', 'created_at']),
    );
  });

  it('never lists `recipient_id`, which holds a user\'s raw id beside their name (objectstack#45396)', () => {
    expect(columnNames()).not.toContain('recipient_id');
    expect(def.highlightFields).not.toContain('recipient_id');
  });

  it('declares the faces that name the topic and the channel, over the text each stores (objectstack#47693)', () => {
    const fields = NotificationDelivery.fields as Record<string, { type?: string; widget?: string }>;
    expect(fields.topic).toMatchObject({ type: 'text', widget: 'notification-topic' });
    expect(fields.channel).toMatchObject({ type: 'text', widget: 'notification-channel' });
  });

  it('every column is a field this object declares', () => {
    const fields = Object.keys(def.fields ?? {});
    for (const name of columnNames()) expect(fields, `column ${name}`).toContain(name);
  });

  it.each(Object.keys(BUNDLES))('%s: the view label and its empty state are carried', (locale) => {
    const view = BUNDLES[locale].sys_notification_delivery?._views?.recent as AnyRec | undefined;
    expect(typeof view?.label === 'string' && view.label.trim().length > 0, 'label').toBe(true);
    expect(typeof view?.emptyState?.title === 'string' && view.emptyState.title.trim().length > 0, 'emptyState.title').toBe(true);
    expect(typeof view?.emptyState?.message === 'string' && view.emptyState.message.trim().length > 0, 'emptyState.message').toBe(true);
  });
});

describe('Setup → Delivery Log opens the delivery list', () => {
  it('names sys_notification_delivery and its `recent` view, shown only where the object is registered', () => {
    const entry = deliveryLogEntry();
    expect(entry).toBeDefined();
    expect(entry).toMatchObject({
      type: 'object',
      objectName: 'sys_notification_delivery',
      viewName: 'recent',
      requiresObject: 'sys_notification_delivery',
    });
    // The view it names is one this object declares.
    expect(Object.keys(def.listViews ?? {})).toContain(entry!.viewName);
  });

  it('keeps its label, group and gate', () => {
    expect(deliveryLogEntry()).toMatchObject({
      label: 'Delivery Log',
      group: 'group_notifications',
      requiredPermissions: ['manage_platform_settings'],
    });
  });
});
