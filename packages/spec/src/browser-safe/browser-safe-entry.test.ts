// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `@objectstack/spec/browser-safe` re-exports, it never declares (#40029).
 *
 * Every value the entry serves must be the SAME object its home subpath serves,
 * so a consumer that switches an import from `@objectstack/spec/ui` (or
 * `/data`, `/system`, …) to `@objectstack/spec/browser-safe` gets an identical
 * binding: same function, same frozen list, same map. A second declaration
 * would be a second source of truth that drifts — and `check:dual-source-exports`
 * would read it as two declarations sharing a name.
 *
 * The zod-free half of the contract is not asserted here: it is a property of
 * the BUILT graph, which `check:browser-reachable-entries` reads
 * (`browser-reachable-entries.json`, `externals: []`).
 */

import { describe, expect, it } from 'vitest';

import * as BrowserSafe from './index';
import * as Ai from '../ai/index';
import * as Api from '../api/index';
import * as Automation from '../automation/index';
import * as Data from '../data/index';
import * as Identity from '../identity/index';
import * as Kernel from '../kernel/index';
import * as MetaSpelling from '../meta-spelling/index';
import * as Security from '../security/index';
import * as Shared from '../shared/index';
import * as System from '../system/index';
import * as Ui from '../ui/index';

const HOMES: Readonly<Record<string, Record<string, unknown>>> = {
  '@objectstack/spec/ai': Ai,
  '@objectstack/spec/api': Api,
  '@objectstack/spec/automation': Automation,
  '@objectstack/spec/data': Data,
  '@objectstack/spec/identity': Identity,
  '@objectstack/spec/kernel': Kernel,
  '@objectstack/spec/meta-spelling': MetaSpelling,
  '@objectstack/spec/security': Security,
  '@objectstack/spec/shared': Shared,
  '@objectstack/spec/system': System,
  '@objectstack/spec/ui': Ui,
};

const names = Object.keys(BrowserSafe).sort();

describe('@objectstack/spec/browser-safe', () => {
  it('serves the names the console first load reads (positive control: the list is not empty)', () => {
    // A barrel that silently exported nothing would pass the identity loop
    // below vacuously; these are names the card names.
    for (const name of ['resolveI18nLabel', 'normalizeFilterOperator', 'VIEW_FILTER_OPERATORS', 'PLATFORM_LOCALE_TAGS', 'expandServedViewContainer', 'isViewFilterOrGroup', 'isDateMacroToken', 'isContextToken', 'isMultiValueField', 'parseFilterAST', 'isFilterAST', 'FIELD_TYPES', 'ACTION_LOCATIONS', 'DATA_EVENT_TYPES', 'customizationPackageId', 'validateObjectNamespacePrefix', 'objectPermissionGrants', 'isValueDomainMember', 'PAGE_TEMPLATE_SLOTS', 'expressionBindableTextKeysFor', 'createEvalUser', 'isCustomizationPackage', 'BOOLEAN_VALUE_TYPES', 'compileListViewGroupRowsQuery', 'matchesLikePattern', 'FILTER_OPERATORS', 'resolveObjectPermissionVerb', 'RECORD_LOCKS_MAX_RECORD_IDS', 'isPackageSlottedMetaType', 'RECORD_TIMELINE_FOLDED_ACTIVITY_TYPES', 'emptyGroupValueFor', 'controlledByParentMasterOf', 'provisionPrimary', 'EXTENSION_FIELD_SUFFIX', 'readFieldGroupMembership', 'isVirtualSearchField', 'fieldValuePlainText', 'readCommentBlocks', 'commentLine', 'resolveCrudAffordances', 'relatedListsRemainderIndex', 'isFileRefusedValueShape', 'FIELD_DECLARED_KEYS', 'headingsOf', 'canServeApiOperation', 'resolveInjectedSystemColumns', 'resolveUserActionTransfer', 'isInlineRowFormOffered', 'EXPLAIN_BATCH_MAX_RECORD_IDS', 'COMPANY_COVERAGE_MAX_IDS', 'isSnakeCaseIdentifier', 'bulkConfirmTemplateRoots', 'LIST_VIEW_DECLARED_KEYS', 'LIST_VIEW_DEFAULT_PAGE_SIZE', 'SECTION_HEADING_COUNT_HOLE', 'isSectionGroupsRemainder', 'RECORD_QUICK_ACTIONS_LOCATIONS', 'expandViewContainer', 'deriveColumnSummary', 'IMPORT_REQUIRED_HEADER_MARK']) {
      expect(names).toContain(name);
    }
    expect(names.length).toBeGreaterThanOrEqual(217);
  });

  it.each(names)('%s is the same object its home subpath serves', (name) => {
    const value = (BrowserSafe as Record<string, unknown>)[name];
    expect(value).toBeDefined();
    const homes = Object.entries(HOMES).filter(([, mod]) => Object.prototype.hasOwnProperty.call(mod, name));
    expect(homes.map(([sub]) => sub), `${name} is served by no home subpath`).not.toEqual([]);
    for (const [sub, mod] of homes) {
      expect(mod[name], `${name} via ${sub}`).toBe(value);
    }
  });

  it('each enum twin is the array its enum is built from: same values, same order, and the enum still refuses as before', () => {
    // One declaration of the values: the schema's `options` read back the array,
    // so a value added to the array is a value the schema accepts, and nothing else.
    const twins: ReadonlyArray<readonly [string, readonly string[], readonly string[]]> = [
      ['FIELD_TYPES', BrowserSafe.FIELD_TYPES, Data.FieldType.options],
      ['FEED_ITEM_TYPES', BrowserSafe.FEED_ITEM_TYPES, Data.FeedItemType.options],
      ['FEED_FILTER_MODES', BrowserSafe.FEED_FILTER_MODES, Data.FeedFilterMode.options],
      ['DROPPED_FIELDS_REASONS', BrowserSafe.DROPPED_FIELDS_REASONS, Data.DroppedFieldsEventSchema.shape.reason.options],
      ['DATA_EVENT_TYPES', BrowserSafe.DATA_EVENT_TYPES, Api.DataEventType.options],
      ['BULK_DATA_EVENT_TYPES', BrowserSafe.BULK_DATA_EVENT_TYPES, Api.BulkDataEventType.options],
      ['STANDARD_ERROR_CODES', BrowserSafe.STANDARD_ERROR_CODES, Api.StandardErrorCode.options],
      ['ACTION_LOCATIONS', BrowserSafe.ACTION_LOCATIONS, Ui.ActionLocationSchema.options],
      ['PAGE_COMPONENT_ACTION_LOCATIONS', BrowserSafe.PAGE_COMPONENT_ACTION_LOCATIONS, Ui.PageComponentActionLocationSchema.options],
      ['RECORD_QUICK_ACTIONS_LOCATIONS', BrowserSafe.RECORD_QUICK_ACTIONS_LOCATIONS, Ui.RecordQuickActionsLocationSchema.options],
      ['INSTALL_MODES', BrowserSafe.INSTALL_MODES, Kernel.InstallModeSchema.options],
    ];
    for (const [name, twin, options] of twins) {
      expect(twin.length, name).toBeGreaterThan(0);
      expect([...options], name).toEqual([...twin]);
    }
    // The page-component set is the shared set less `selection`, filtered, not copied.
    expect(BrowserSafe.PAGE_COMPONENT_ACTION_LOCATIONS).toEqual(BrowserSafe.ACTION_LOCATIONS.filter((l) => l !== 'selection'));
    expect(Object.isFrozen(BrowserSafe.PAGE_COMPONENT_ACTION_LOCATIONS)).toBe(true);
    // The error maps the enums carried before are still theirs.
    const selection = Ui.PageComponentActionLocationSchema.safeParse('selection');
    expect(selection.success).toBe(false);
    expect(selection.error?.issues[0]?.message).toMatch(/`selection` is not a location an action written on a page component takes/);
    const retired = Ui.PageComponentActionLocationSchema.safeParse('list_toolbar');
    expect(retired.error?.issues[0]?.message).toMatch(/`list_toolbar` became `list`/);
    expect(Ui.ActionLocationSchema.safeParse('global_nav').error?.issues[0]?.message).toMatch(/`global_nav` was removed/);
    expect(Api.StandardErrorCode.safeParse('CONCURRENT_LIMIT_EXCEEDED').error?.issues[0]?.message).toMatch(/RATE_LIMIT_EXCEEDED/);
    expect(Api.StandardErrorCode.enum.INVALID_FILTER).toBe('INVALID_FILTER');
  });

  it('a moved default is the value its schema supplies: one declaration, read by the parse', () => {
    // `dateRange.defaultRange`: an authored date range that names no preset parses to the constant.
    expect(Ui.DashboardSchema.shape.dateRange.parse({})?.defaultRange).toBe(BrowserSafe.DASHBOARD_DATE_RANGE_DEFAULT_RANGE);
    expect(Ui.DashboardSchema.shape.dateRange.parse({ field: 'signed_at' })?.defaultRange).toBe('this_month');
    expect(Ui.DATE_RANGE_DEFAULT_RANGES).toContain(BrowserSafe.DASHBOARD_DATE_RANGE_DEFAULT_RANGE);
    // `pagination.pageSize`: a pagination block that names no size parses to the constant.
    expect(Ui.PaginationConfigSchema.parse({}).pageSize).toBe(BrowserSafe.LIST_VIEW_DEFAULT_PAGE_SIZE);
    expect(BrowserSafe.LIST_VIEW_DEFAULT_PAGE_SIZE).toBe(50);
  });

  it('the moved view filter-operator vocabulary still answers through ./ui unchanged', () => {
    expect(Ui.normalizeFilterOperator('notIn')).toBe('not_in');
    expect(Ui.normalizeFilterOperator('constructor')).toBe('constructor');
    expect(Ui.VIEW_FILTER_LIST_VALUE_OPERATORS).toEqual(['in', 'not_in']);
    expect(Ui.VIEW_FILTER_PAIR_VALUE_OPERATORS).toEqual(['between']);
    // The schema still folds through the moved function: an alias parses to canonical.
    expect(Ui.ViewFilterRuleSchema.parse({ field: 'status', operator: 'eq', value: 'open' }).operator).toBe('equals');
  });

  it('the moved view helpers still answer through ./ui, and the schemas that use them still parse', () => {
    // `expandServedViewContainer`: a stored old-shape container's form members are expanded, then dropped.
    const served = Ui.expandServedViewContainer('task', { list: { type: 'grid', columns: ['name'] }, form: { type: 'simple' } });
    expect(served.map((item) => [item.name, item.viewKind, item.isDefault])).toEqual([['task.default', 'list', true]]);
    expect(Ui.expandViewContainer('task', { list: { type: 'grid', columns: ['name'] }, form: { type: 'simple' } }).map((item) => item.viewKind)).toEqual(['list', 'form']);
    // `isViewFilterOrGroup`, and the schema that routes on the same key.
    expect(Ui.isViewFilterOrGroup({ or: [] })).toBe(true);
    expect(Ui.isViewFilterOrGroup({ field: 'status', operator: 'equals', value: 'open' })).toBe(false);
    // `thankYouRecordFieldNames`: each field once, title then message.
    expect(Ui.thankYouRecordFieldNames({ kind: 'thank-you', title: 'Case {{record.case_number}}', message: '{{record.case_number}} / {{record.owner}}' }))
      .toEqual(['case_number', 'owner']);
    expect(Ui.thankYouRecordFieldNames({ kind: 'redirect', url: '/x' })).toEqual([]);
    expect(Object.keys(Ui.VIEW_CONSOLE_ROUND_TRIP_KEYS)).toContain('isDefault');
  });

  it('the moved data helpers still answer through ./data, and the schemas over them still parse', () => {
    // field-value type classes and predicates.
    expect(Data.isMultiValueField({ type: 'multiselect' })).toBe(true);
    expect(Data.isMultiValueField({ type: 'lookup', multiple: true })).toBe(true);
    expect(Data.isMultiValueField({ type: 'text' })).toBe(false);
    expect(Data.NUMERIC_VALUE_TYPES.has('currency')).toBe(true);
    expect(Data.referenceTargetOf({ type: 'lookup', reference: 'account' })).toBe('account');
    // `expandEmptyOperator` now reads the type classes from the zod-free module.
    expect(Data.expandEmptyOperator).toBe(BrowserSafe.expandEmptyOperator);
    // date macros and context tokens, and the zod schemas left over them.
    expect(Data.isDateMacroToken('today')).toBe(true);
    expect(Data.isDateMacroToken('30_days_ago')).toBe(true);
    expect(Data.DateMacroPlaceholderSchema.safeParse('{today}').success).toBe(true);
    expect(Data.DateMacroPlaceholderSchema.safeParse('{tomorrowish}').success).toBe(false);
    expect(Data.isContextToken('current_user_id')).toBe(true);
    expect(Data.ContextTokenPlaceholderSchema.safeParse('{current_user_id}').success).toBe(true);
    expect(Data.ContextTokenSchema.safeParse('nobody').success).toBe(false);
  });

  it('the moved filter AST helpers still answer through ./data, and the schema over the vocabulary still parses', () => {
    expect(Data.isFilterAST(['and', ['a', '=', 1], ['b', '>', 2]])).toBe(true);
    expect(Data.isFilterAST([1, 2, 3])).toBe(false);
    expect(Data.parseFilterAST(['and', ['priority', '=', 'high'], ['status', 'is_empty', true]])).toEqual({
      $and: [{ priority: 'high' }, { status: { $empty: true } }],
    });
    expect(Data.parseFilterAST({ status: 'active' })).toEqual({ status: 'active' });
    expect(Data.canonicalAstOperator('greater_than')).toBe('>');
    // The shape door still refuses through the moved lowering.
    expect(() => Data.parseFilterAST(['stage', 'in', 'open'])).toThrow();
    // `FilterArraySchema` keeps reading the vocabulary from the zod-free module.
    expect(Data.FilterArraySchema.safeParse(['amount', 'gte', 5]).success).toBe(true);
    expect(Data.FilterArraySchema.safeParse(['amount', 'roughly', 5]).success).toBe(false);
  });
});
