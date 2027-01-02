// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Every key `FieldSchema` declares, as a zod-free list (#40029), in declaration
 * order: what `Object.keys(FieldSchema.shape)` answers.
 *
 * For a browser consumer that has to tell a declared field key from a legacy or
 * misspelt one on its first load (`@object-ui/core`'s reference-key fold) without
 * the field schema graph. `@objectstack/spec/browser-safe` serves it.
 *
 * ⛔ Not a second declaration of the field contract: `FieldSchema` stays the only
 * place a key is declared, and `field-declared-keys.test.ts` pins this list
 * equal to its shape's keys, so a key added to or removed from `FieldSchema`
 * reds the pin until this list follows it.
 */
export const FIELD_DECLARED_KEYS: readonly string[] = Object.freeze([
  'name', 'label', 'type', 'description', 'format', 'required', 'requiredParts', 'storage', 'searchable',
  'multiple', 'unique', 'defaultValue', 'suggestFrom', 'maxLength', 'minLength', 'valueDomain', 'rows',
  'precision', 'scale', 'min', 'max', 'useGrouping', 'percentDisplay', 'nullLabel', 'accept', 'maxSize',
  'options', 'picklist', 'reference', 'referenceVia', 'referenceDeletedWhen',
  'referenceNameVisible', 'mailAssociation', 'deleteBehavior', 'transferBehavior', 'inlineEdit',
  'inlineTitle', 'inlineColumns', 'inlineAmountField', 'relatedList', 'relatedListTitle',
  'relatedListColumns', 'relatedListFilter', 'displayField', 'descriptionField', 'lookupColumns',
  'lookupPageSize', 'lookupFilters', 'dependsOn', 'allowCreate', 'lookupAutofill', 'expression',
  'returnType', 'summaryOperations', 'language', 'step', 'currencyConfig', 'unitConfig',
  'dimensions', 'trackHistory', 'fieldHistory', 'group', 'visibleWhen', 'readonlyWhen',
  'uiReadonlyWhen', 'requiredWhen', 'dueLike', 'settledWhen', 'conditionalFormatting', 'widget',
  'hidden', 'showOnCreate', 'clone', 'internal', 'readonly', 'uiReadonly', 'requiredPermissions',
  'maskingRule', 'ackPlaintextMasking', 'system', 'sortable', 'inlineHelpText', 'placeholder',
  'autonumberFormat', 'externalId', 'renamedFrom', '_lock', '_lockReason', '_lockSource',
  '_provenance', '_packageId', '_packageVersion', '_lockDocsUrl',
]);
