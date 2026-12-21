// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → upgrade notices (objectstack#41804): the sentence a finding says,
 * built from the copy and the labels the page read. Pure, so each notice
 * class is testable without rendering.
 */

import { permissionSetsCopy } from '../permission-sets/permissionSetsCopy.js';
import type { UpgradeNoticesC } from './upgradeNoticesCopy.js';
import { positionCellOf, setCellOf, type AdjustmentRowRef, type UpgradeFinding } from './upgradeNoticesModel.js';

/** The names the page can put a label on; each answers the name itself when it knows no label. */
export interface NoticeLabels {
  object: (name: string) => string;
  set: (name: string) => string;
  position: (name: string) => string;
  /** The app's installed version, when the door said it. */
  version: (pkg: string) => string | undefined;
}

const SHARING = new Set(['private', 'public_read', 'public_read_write']);

/** A cell value in words: allowed or not, a record scope, an app's visibility, a default visibility. */
export function valueText(value: unknown, c: UpgradeNoticesC, locale: string): string {
  if (value === true) return c('value.allowed');
  if (value === false || value === undefined || value === null) return c('value.notAllowed');
  if (typeof value === 'string') {
    if (SHARING.has(value)) return c(`value.${value}` as 'value.private');
    const sets = permissionSetsCopy(locale) as Record<string, string>;
    return sets[`scope.${value}`] ?? sets[`apps.${value}`] ?? value;
  }
  return String(value);
}

/** A permission-set cell's own name (「删除」, 「可读」), as the set page says it. */
function cellWord(cell: string | undefined, locale: string): string {
  if (!cell) return '';
  const sets = permissionSetsCopy(locale) as Record<string, string>;
  if (cell === 'readable') return sets['obj.fieldReadable'] ?? cell;
  if (cell === 'editable') return sets['obj.fieldEditable'] ?? cell;
  return sets[`obj.${cell}`] ?? cell;
}

/** What the finding is about: the object's default visibility, a set's cell, a position's set, a whole row. */
export function subjectText(f: UpgradeFinding, c: UpgradeNoticesC, locale: string, labels: NoticeLabels): string {
  if (f.type === 'object_extension') return c('subject.visibility', { object: labels.object(f.name) });
  if (f.type === 'position_extension') {
    const cell = positionCellOf(f.cell);
    if (cell) return c('subject.positionSet', { position: labels.position(f.name), set: labels.set(cell.set) });
    return c('subject.position', { position: labels.position(f.name) });
  }
  const address = setCellOf(f.cell);
  if (!address) return c('subject.set', { set: labels.set(f.name) });
  let cell: string;
  switch (address.kind) {
    case 'object':
      cell = c('cell.object', { object: labels.object(address.target), cell: cellWord(address.cell, locale) });
      break;
    case 'field': {
      const [object, field] = address.target.split('.');
      cell = c('cell.field', { field: `${labels.object(object!)}.${field}`, cell: cellWord(address.cell, locale) });
      break;
    }
    case 'systemPermission':
      cell = c('cell.system', { name: address.target });
      break;
    default:
      cell = c('cell.tab', { app: address.target });
  }
  return c('subject.setCell', { set: labels.set(f.name), cell });
}

/** The notice's sentence (the design's, where it gives one). */
export function noticeSentence(f: UpgradeFinding, c: UpgradeNoticesC, locale: string, labels: NoticeLabels): string {
  if (f.class === 'vendor_added_set') {
    return c('sentence.vendorAdded', { position: labels.position(f.name), set: labels.set(f.set ?? '') });
  }
  const subject = subjectText(f, c, locale, labels);
  const positionCell = f.type === 'position_extension' ? positionCellOf(f.cell) : null;
  switch (f.class) {
    case 'in_force_wider_than_app': {
      if (positionCell) return c('sentence.positionAdded', { subject });
      const version = labels.version(f.package);
      const values = { subject, app: valueText(f.appValue, c, locale), mine: valueText(f.value, c, locale) };
      return version ? c('sentence.wider', { ...values, version }) : c('sentence.widerNoVersion', values);
    }
    case 'in_force_narrower_than_app':
      if (positionCell) return c('sentence.positionRemoved', { subject });
      return c('sentence.narrower', { subject, app: valueText(f.appValue, c, locale), mine: valueText(f.value, c, locale) });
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
    default:
      return c('sentence.unreadable', { subject, reason: f.reason ?? '' });
  }
}

/** A whole adjustment row's name (「权限集「X」」, 「岗位「X」」, 「「X」的默认可见范围」): the block 「保持我的设置」 stands on. */
export function rowSubjectText(row: AdjustmentRowRef, c: UpgradeNoticesC, locale: string, labels: NoticeLabels): string {
  return subjectText({ ...row, class: 'equal_to_app', requiresAcknowledgement: false }, c, locale, labels);
}
