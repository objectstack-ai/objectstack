// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → upgrade notices (objectstack#41804): the sentence a finding says,
 * built from the copy and the labels the page read. Pure, so each notice
 * class is testable without rendering.
 */

import { isAccessWordKey } from '../accessVocabularyWords.js';
import type { UpgradeNoticesC } from './upgradeNoticesCopy.js';
import { positionCellOf, setCellOf, type AdjustmentRowRef, type SetCellAddress, type UpgradeFinding } from './upgradeNoticesModel.js';

/** The names the page can put a label on; each answers the name itself when it knows no label. */
export interface NoticeLabels {
  object: (name: string) => string;
  set: (name: string) => string;
  position: (name: string) => string;
  /** The app's installed version, when the door said it. */
  version: (pkg: string) => string | undefined;
}

const SHARING = new Set(['private', 'public_read', 'public_read_write']);

/**
 * A cell value in words: allowed or not, a record scope, an app's visibility,
 * a default visibility, from the access vocabulary; a value it has no word for
 * is said as stored.
 */
export function valueText(value: unknown, c: UpgradeNoticesC): string {
  if (value === true) return c('value.allowed');
  if (value === false || value === undefined || value === null) return c('value.notAllowed');
  if (typeof value === 'string') {
    if (SHARING.has(value)) return c(`value.${value}` as 'value.private');
    const scope = `scope.${value}`;
    if (isAccessWordKey(scope)) return c(scope);
    const app = `apps.${value}`;
    if (isAccessWordKey(app)) return c(app);
    return value;
  }
  return String(value);
}

/** A permission-set cell's operation word (「删除」, 「可读」), the access vocabulary's; else its name. */
function cellWord(cell: string | undefined, c: UpgradeNoticesC): string {
  if (!cell) return '';
  const key = cell === 'readable' ? 'obj.fieldReadable' : cell === 'editable' ? 'obj.fieldEditable' : `obj.${cell}`;
  return isAccessWordKey(key) ? c(key) : cell;
}

/** A permission set's cell: 「客户 × 导出」, a field's cell, a system function, an app's visibility. */
export function setCellText(address: SetCellAddress, c: UpgradeNoticesC, labels: NoticeLabels): string {
  switch (address.kind) {
    case 'object':
      return c('cell.object', { object: labels.object(address.target), operation: cellWord(address.cell, c) });
    case 'field': {
      const [object, field] = address.target.split('.');
      return c('cell.field', { object: labels.object(object!), field: field ?? '', operation: cellWord(address.cell, c) });
    }
    case 'systemPermission':
      return c('cell.system', { name: address.target });
    default:
      return c('cell.tab', { app: address.target });
  }
}

/** What the finding is about: the object's default visibility, a set's cell, a position's set, a whole row. */
export function subjectText(f: UpgradeFinding, c: UpgradeNoticesC, labels: NoticeLabels): string {
  if (f.type === 'object_extension') return c('subject.visibility', { object: labels.object(f.name) });
  if (f.type === 'position_extension') {
    const cell = positionCellOf(f.cell);
    if (cell) return c('subject.positionSet', { position: labels.position(f.name), set: labels.set(cell.set) });
    return c('subject.position', { position: labels.position(f.name) });
  }
  const address = setCellOf(f.cell);
  if (!address) return c('subject.set', { set: labels.set(f.name) });
  return c('subject.setCell', { set: labels.set(f.name), cell: setCellText(address, c, labels) });
}

/** What follows from an adjustment that cannot be applied, by what it adjusts. */
const UNREADABLE_SENTENCE = {
  permission_extension: 'sentence.unreadableSet',
  position_extension: 'sentence.unreadablePosition',
  object_extension: 'sentence.unreadableObject',
} as const;

/** The notice's sentence (the design's, where it gives one). */
export function noticeSentence(f: UpgradeFinding, c: UpgradeNoticesC, labels: NoticeLabels): string {
  if (f.class === 'vendor_added_set') {
    return c('sentence.vendorAdded', { position: labels.position(f.name), set: labels.set(f.set ?? '') });
  }
  const subject = subjectText(f, c, labels);
  const positionCell = f.type === 'position_extension' ? positionCellOf(f.cell) : null;
  switch (f.class) {
    case 'in_force_wider_than_app': {
      if (positionCell) return c('sentence.positionAdded', { subject });
      const version = labels.version(f.package);
      const values = { subject, app: valueText(f.appValue, c), mine: valueText(f.value, c) };
      return version ? c('sentence.wider', { ...values, version }) : c('sentence.widerNoVersion', values);
    }
    case 'in_force_narrower_than_app':
      if (positionCell) return c('sentence.positionRemoved', { subject });
      return c('sentence.narrower', { subject, app: valueText(f.appValue, c), mine: valueText(f.value, c) });
    case 'equal_to_app':
      return c('sentence.equal', { subject });
    case 'orphan_harmless':
      return c('sentence.harmless', { subject });
    case 'orphan_tightening_lost': {
      const lost = c('sentence.lost', { subject });
      return f.renamedTo && f.type === 'position_extension'
        ? `${lost} ${c('sentence.renamed', { name: labels.position(f.renamedTo) })}`
        : lost;
    }
    case 'unreadable':
      return c(UNREADABLE_SENTENCE[f.type], { subject, reason: f.reason ?? '' });
    default:
      // A class this page has no sentence for: name the setting, claim nothing about it.
      return subject;
  }
}

/** A whole adjustment row's name (「权限集「X」」, 「岗位「X」」, 「「X」的默认可见范围」): the block 「保持我的设置」 stands on. */
export function rowSubjectText(row: AdjustmentRowRef, c: UpgradeNoticesC, labels: NoticeLabels): string {
  return subjectText({ ...row, class: 'equal_to_app', requiresAcknowledgement: false }, c, labels);
}
