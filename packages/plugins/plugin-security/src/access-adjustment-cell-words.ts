// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42617] An access adjustment's cell and its values in the access
 * vocabulary's words (`translations/access-vocabulary.ts`), as the access
 * upgrade notice's params, composed per recipient by the messaging service.
 *
 * A finding names its cell by address (`objects.crm_deal.allowCreate`,
 * `fields.crm_deal.amount.readable`, `addSets.auditor`, `sharingModel`, …) and
 * its values as stored (`true`, `public_read`, `org`). The notice line says
 * neither: the cell is a catalog sentence of its kind (`{{object}} ×
 * {{operation}}`), filled with the object's or field's label param and an
 * operation word, and a value is the word Setup says it with (Allowed, Only
 * the owner, Whole organization). Both are keyed params
 * (`NotificationSentenceParam`, `{ key, fallback }`), so each recipient reads
 * them in their language; the English entry is the literal fallback.
 *
 * A cell address or a value the vocabulary has no word for (a stored value
 * that is not one the cell takes) stays as it is: the line names what is
 * there, it never guesses a word for it.
 */

import type { AccessAdjustmentFinding } from '@objectstack/core';
import {
  enAccessVocabularyMessages as VOCAB,
  type AccessVocabularyMessageId,
} from './translations/access-vocabulary.js';

/** A param that fills a hole by itself: text, a catalog word, or a typed label param of the messaging service. */
export type AccessWordParam =
  | string
  | { key: string; fallback: string }
  | { object: string; fallback: string }
  | { permissionSet: string; fallback: string }
  | { object: string; field: string; fallback: string };

/** A catalog sentence with its own params (the messaging service's `NotificationSentenceParam`). */
export interface AccessSentenceParam {
  key: string;
  params: Record<string, AccessWordParam>;
  fallback: string;
}

/** The labels the notice read for the items a cell names (`AccessAdjustmentLabels`'s members it uses). */
export interface AccessCellLabels {
  object_extension?: Record<string, string>;
  permission_extension?: Record<string, string>;
  field?: Record<string, string>;
}

/** A name the messaging service's typed label params take: it refuses any other shape at emit. */
const NAME_SEGMENT = /^[A-Za-z0-9_-]+$/;

const OPERATION: Readonly<Record<string, AccessVocabularyMessageId>> = {
  allowRead: 'securityAccessOperationAllowRead',
  allowCreate: 'securityAccessOperationAllowCreate',
  allowEdit: 'securityAccessOperationAllowEdit',
  allowDelete: 'securityAccessOperationAllowDelete',
  allowDeleteOwn: 'securityAccessOperationAllowDeleteOwn',
  readScope: 'securityAccessOperationReadScope',
  writeScope: 'securityAccessOperationWriteScope',
  allowExport: 'securityAccessOperationAllowExport',
  allowTransfer: 'securityAccessOperationAllowTransfer',
  viewAllRecords: 'securityAccessOperationViewAllRecords',
  modifyAllRecords: 'securityAccessOperationModifyAllRecords',
  allowRestoreOwnDeleted: 'securityAccessOperationAllowRestoreOwnDeleted',
  manageRecycleBin: 'securityAccessOperationManageRecycleBin',
  viewAllFields: 'securityAccessOperationViewAllFields',
};

const FIELD_OPERATION: Readonly<Record<string, AccessVocabularyMessageId>> = {
  readable: 'securityAccessOperationFieldReadable',
  editable: 'securityAccessOperationFieldEditable',
};

const SCOPE: Readonly<Record<string, AccessVocabularyMessageId>> = {
  own: 'securityAccessValueScopeOwn',
  own_and_reports: 'securityAccessValueScopeOwnAndReports',
  unit: 'securityAccessValueScopeUnit',
  unit_and_below: 'securityAccessValueScopeUnitAndBelow',
  company: 'securityAccessValueScopeCompany',
  org: 'securityAccessValueScopeOrg',
};

const APP_VISIBILITY: Readonly<Record<string, AccessVocabularyMessageId>> = {
  hidden: 'securityAccessValueAppHidden',
  visible: 'securityAccessValueAppVisible',
  default_on: 'securityAccessValueAppDefaultOn',
  default_off: 'securityAccessValueAppDefaultOff',
};

const DEFAULT_VISIBILITY: Readonly<Record<string, AccessVocabularyMessageId>> = {
  private: 'securityAccessVisibilityPrivate',
  public_read: 'securityAccessVisibilityPublicRead',
  public_read_write: 'securityAccessVisibilityPublicReadWrite',
  company_read: 'securityAccessVisibilityCompanyRead',
  company_read_write: 'securityAccessVisibilityCompanyReadWrite',
  public_read_company_write: 'securityAccessVisibilityPublicReadCompanyWrite',
};

const word = (id: AccessVocabularyMessageId): { key: string; fallback: string } => ({ key: `messages.${id}`, fallback: VOCAB[id] });

const fallbackOf = (param: AccessWordParam): string => (typeof param === 'string' ? param : param.fallback);

/** `{{name}}` interpolation over each param's literal text, as the `II18nService` implementations interpolate. */
function sentence(id: AccessVocabularyMessageId, params: Record<string, AccessWordParam>): AccessSentenceParam {
  const fallback = VOCAB[id].replace(/\{\{(\w+)\}\}/g, (hole, name: string) => (params[name] === undefined ? hole : fallbackOf(params[name])));
  return { key: `messages.${id}`, params, fallback };
}

const objectParam = (object: string, labels: AccessCellLabels): AccessWordParam => {
  const fallback = labels.object_extension?.[object] ?? object;
  return NAME_SEGMENT.test(object) ? { object, fallback } : fallback;
};

/** The stored value as text, the way the line said it before it had words. */
export const rawValueText = (value: unknown): string => (value === undefined ? '' : typeof value === 'string' ? value : JSON.stringify(value));

/**
 * `{{cell}}` of an adjustment line: the sentence of the cell's kind, its
 * object or field by label param and its operation by a catalog word; a
 * position's set by its label param; an object's default visibility by its
 * word. An address of no kind the vocabulary has, or an operation it has no
 * word for, is said as stored.
 */
export function accessCellParam(f: AccessAdjustmentFinding, labels: AccessCellLabels): AccessWordParam | AccessSentenceParam {
  const cell = f.cell;
  if (cell === undefined) return '';
  if (cell === 'sharingModel') return word('securityAccessCellDefaultVisibility');
  const [head, ...rest] = cell.split('.');
  if (head === 'objects' && rest.length === 2) {
    const operation = OPERATION[rest[1]!];
    return sentence('securityAccessCellObject', {
      object: objectParam(rest[0]!, labels),
      operation: operation !== undefined ? word(operation) : rest[1]!,
    });
  }
  if (head === 'fields' && rest.length === 3) {
    const [object, field, bit] = rest as [string, string, string];
    const operation = FIELD_OPERATION[bit];
    const fieldFallback = labels.field?.[`${object}.${field}`] ?? field;
    return sentence('securityAccessCellField', {
      object: objectParam(object, labels),
      field: NAME_SEGMENT.test(object) && NAME_SEGMENT.test(field) ? { object, field, fallback: fieldFallback } : fieldFallback,
      operation: operation !== undefined ? word(operation) : bit,
    });
  }
  if (head === 'systemPermissions' && rest.length > 0) return sentence('securityAccessCellSystemPermission', { name: rest.join('.') });
  if (head === 'tabPermissions' && rest.length > 0) return sentence('securityAccessCellApp', { app: rest.join('.') });
  if ((head === 'addSets' || head === 'removeSets') && rest.length > 0) {
    const set = rest.join('.');
    const fallback = labels.permission_extension?.[set] ?? set;
    return sentence('securityAccessCellPositionSet', { set: NAME_SEGMENT.test(set) ? { permissionSet: set, fallback } : fallback });
  }
  return cell;
}

/**
 * `{{value}}` / `{{appValue}}` of an adjustment line: the word Setup says the
 * cell's value with. A default visibility, a record scope and an app's
 * visibility by their words; any other cell's `true` / `false` as allowed or
 * not. A value the cell does not take is said as stored.
 */
export function accessValueParam(f: AccessAdjustmentFinding, value: unknown): AccessWordParam {
  if (value === undefined) return '';
  const cell = f.cell ?? '';
  const [head, ...rest] = cell.split('.');
  const table = cell === 'sharingModel' || f.type === 'object_extension' ? DEFAULT_VISIBILITY
    : head === 'objects' && (rest[1] === 'readScope' || rest[1] === 'writeScope') ? SCOPE
      : head === 'tabPermissions' ? APP_VISIBILITY
        : undefined;
  if (table !== undefined) {
    const id = typeof value === 'string' && Object.prototype.hasOwnProperty.call(table, value) ? table[value] : undefined;
    return id !== undefined ? word(id) : rawValueText(value);
  }
  if (value === true) return word('securityAccessValueAllowed');
  if (value === false) return word('securityAccessValueNotAllowed');
  return rawValueText(value);
}
