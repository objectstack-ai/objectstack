// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The upgrade impact report's notice (`upgrade-impact-report.ts`), as the
 * administrator reads it: the notification's title and body in the reader's
 * language, listing each affected item itself — what kind, which item, what
 * changed — with the step it suggests, and saying so plainly when nothing in
 * it needs the administrator's action. The server log still carries every
 * finding (`[security] upgrade impact: …`), for the operator; the notice
 * never sends a business administrator there.
 *
 * ## How it is translated
 *
 * Through the messaging service's keyed text (`EmitInput.keyedText`): the
 * title and body are catalog keys of this package's own `messages` group,
 * beside the topic's descriptor texts (`translations/upgrade-report-topics.ts`),
 * rendered per recipient at delivery in that recipient's language. The items
 * ride one list param (`{ list, separator }`), each item its own catalog
 * sentence with its own params; an item's kind is a hole-free catalog word, an
 * object is named by its label in the reader's language (`{ object }`), and
 * every other param is a machine name, which no language translates.
 *
 * The literal `title` / `body` the payload still carries — the text a
 * recipient reads whenever a key cannot be rendered — are the `en` entries
 * interpolated, so the English is one text whichever path delivered it.
 *
 * ## Bounded
 *
 * At most {@link UPGRADE_IMPACT_NOTICE_LISTED_LIMIT} items are listed; past
 * that, one closing item says how many more there are and where the full list
 * is (the notification's event in Setup, whose payload carries every finding).
 */

import type {
  UpgradeImpactLedgerType,
  UpgradeImpactOverlayType,
  UpgradeImpactReport,
} from './upgrade-impact-report.js';
import {
  enUpgradeReportTopicMessages as EN,
  type UpgradeReportTopicMessageId,
} from './translations/upgrade-report-topics.js';

/** The most items the notice lists one by one. */
export const UPGRADE_IMPACT_NOTICE_LISTED_LIMIT = 20;

/** A `{{hole}}` value: a machine name, a catalog word, or an object's label (the messaging service's scalar params). */
type NoticeParam = string | { key: string; fallback: string } | { object: string; fallback: string };

/** One listed item: its sentence, its params, and whether it asks the administrator to act. */
interface NoticeItem {
  id: UpgradeReportTopicMessageId;
  params: Record<string, NoticeParam>;
  needsAction: boolean;
}

/** The notice: the literal English, and the keys the messaging service renders per recipient. */
export interface UpgradeImpactNotice {
  title: string;
  body: string;
  keyedText: {
    titleKey: string;
    bodyKey: string;
    params: {
      findings: {
        list: Array<{ key: string; params: Record<string, NoticeParam>; fallback: string }>;
        separator: { key: string; fallback: string };
      };
    };
  };
}

const KIND: Readonly<Record<UpgradeImpactLedgerType | UpgradeImpactOverlayType, UpgradeReportTopicMessageId>> = {
  flow: 'securityUpgradeImpactKindFlow',
  action: 'securityUpgradeImpactKindAction',
  webhook: 'securityUpgradeImpactKindWebhook',
  view: 'securityUpgradeImpactKindView',
  dashboard: 'securityUpgradeImpactKindDashboard',
  report: 'securityUpgradeImpactKindReport',
  translation: 'securityUpgradeImpactKindTranslation',
  email_template: 'securityUpgradeImpactKindEmailTemplate',
};

const key = (id: UpgradeReportTopicMessageId): string => `messages.${id}`;
const word = (id: UpgradeReportTopicMessageId): NoticeParam => ({ key: key(id), fallback: EN[id] });
const objectLabel = (name: string): NoticeParam => ({ object: name, fallback: name });
const listed = (names: readonly string[]): string => names.join(', ');

/** `{{name}}` interpolation over each param's literal text, as the `II18nService` implementations interpolate. */
function fill(template: string, params: Readonly<Record<string, NoticeParam>>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (hole, name: string) => {
    const param = params[name];
    if (param === undefined) return hole;
    return typeof param === 'string' ? param : param.fallback;
  });
}

/** Each finding as one listed item, in the report's own order. */
function noticeItems(report: UpgradeImpactReport): NoticeItem[] {
  const items: NoticeItem[] = [];
  const add = (id: UpgradeReportTopicMessageId, params: Record<string, NoticeParam>, needsAction = true): void => {
    items.push({ id, params, needsAction });
  };
  for (const r of report.reEnablements) {
    add('securityUpgradeImpactItemReEnablement', {
      kind: word(KIND[r.type]), name: r.name, package: r.packageId, candidates: listed(r.candidates),
    });
  }
  // An orphan a re-enablement already names is that item, said once.
  for (const o of report.orphans) {
    if (report.reEnablements.some((r) => r.type === o.type && r.name === o.name)) continue;
    if (o.switchedOff) add('securityUpgradeImpactItemOrphanSwitchedOff', { kind: word(KIND[o.type]), name: o.name });
    else add('securityUpgradeImpactItemOrphanNoEffect', { kind: word(KIND[o.type]), name: o.name }, false);
  }
  for (const s of report.sharedActionSwitches) {
    add(s.onNoObject ? 'securityUpgradeImpactItemSharedActionSwitchNoObject' : 'securityUpgradeImpactItemSharedActionSwitch',
      { name: s.name, objects: listed(s.objects) });
  }
  for (const f of report.shadowedFlows) {
    add('securityUpgradeImpactItemShadowedFlow', { name: f.name, package: f.packageId });
  }
  for (const w of report.withheldWebhooks) {
    add(w.packageDisabled ? 'securityUpgradeImpactItemWithheldWebhookDisabled' : 'securityUpgradeImpactItemWithheldWebhook',
      { name: w.name, package: w.packageId });
  }
  for (const o of report.overlayOrphans) {
    add('securityUpgradeImpactItemOverlayOrphan', {
      kind: word(KIND[o.type]), name: o.member ? `${o.name} (${o.member})` : o.name, package: o.packageId,
    });
  }
  for (const c of report.fieldCollisions) {
    const packages = c.declaredBy.map((d) => d.packageId).filter((p): p is string => !!p);
    add('securityUpgradeImpactItemFieldCollision', { field: c.field, object: objectLabel(c.object), packages: listed(packages) });
  }
  for (const r of report.refusedObjectRows) {
    add('securityUpgradeImpactItemRefusedObjectRow', { object: objectLabel(r.name), package: r.packageId, owner: r.ownerPackageId });
  }
  for (const n of report.relocatedNavContributions) {
    add('securityUpgradeImpactItemRelocatedNav', { app: n.app, group: n.group, items: listed(n.relocated) });
  }
  for (const s of report.settingOrphans) {
    add('securityUpgradeImpactItemSettingOrphan', { setting: `${s.namespace}.${s.name}` });
  }
  return items;
}

/** The notice for `report`: one item per finding, and the body that says whether any of them asks for action. */
export function upgradeImpactNotice(report: UpgradeImpactReport): UpgradeImpactNotice {
  const all = noticeItems(report);
  const shown = all.slice(0, UPGRADE_IMPACT_NOTICE_LISTED_LIMIT);
  if (all.length > shown.length) {
    shown.push({ id: 'securityUpgradeImpactItemMore', params: { count: String(all.length - shown.length) }, needsAction: false });
  }
  const bodyId: UpgradeReportTopicMessageId = all.some((item) => item.needsAction)
    ? 'securityUpgradeImpactNoticeBody'
    : 'securityUpgradeImpactNoticeBodyNoAction';
  const list = shown.map((item) => ({ key: key(item.id), params: item.params, fallback: fill(EN[item.id], item.params) }));
  const separator = { key: key('securityUpgradeImpactNoticeItemSeparator'), fallback: EN.securityUpgradeImpactNoticeItemSeparator };
  return {
    title: EN.securityUpgradeImpactNoticeTitle,
    body: fill(EN[bodyId], { findings: list.map((item) => item.fallback).join(separator.fallback) }),
    keyedText: {
      titleKey: key('securityUpgradeImpactNoticeTitle'),
      bodyKey: key(bodyId),
      params: { findings: { list, separator } },
    },
  };
}
