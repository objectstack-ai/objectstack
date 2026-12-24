// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The D3 entry for #43735 (ruling 7986059903): a sort on a single-choice field
// follows the declared order of its options. No D2 conversion: the sort is
// spelled as before, and only its author can say whether the order of the
// stored codes was what they meant.
export const entry: SemanticMigration = {
  id: 'option-field-sorts-in-declared-order',
  surface:
    'An orderBy that names a select or radio field holding one value, with its own options or a shared picklist: the '
    + 'sort of a list view, a Data API or MCP read, a flow or hook that calls find or findOne, and the order that '
    + 'picks each group\'s row in a latest-per read',
  replacement:
    'Nothing to rewrite where the list should follow the dropdown: ascending is the order the options are declared in, '
    + 'and descending its reverse. To change the order, reorder the options. To page such a sort, use limit and '
    + 'offset, not a where that seeks past the last value: $gt and $lt go on comparing the stored code. A datasource '
    + 'served by a plugin driver, OData among them, follows the declared order with schemaMode external',
  reason:
    'The database stores an option\'s code, so a priority sorted high, low, normal: the alphabet of the codes, which '
    + 'no reader sees. Every read on a built-in driver now answers in one order, and so does a plugin driver\'s '
    + 'datasource with schemaMode external, whose rows the platform orders. A value the options no longer list comes '
    + 'after every listed one, and an empty value after those, in both directions. The database sorts by a '
    + 'computed position, which an index on the field does not serve. A sort by a multi-value choice field, a '
    + 'dashboard\'s sortBy, and the order of an aggregation are unchanged. With schemaMode managed, the '
    + 'default, the platform does not order a plugin driver\'s rows: the OData driver answers INVALID_SORT, because the '
    + 'service can only sort by a stored property, and a driver that does not know the declared order keeps the order '
    + 'of the stored codes.',
  acceptanceCriteria:
    'Find the views, flows, hooks and API clients that sort by a select or radio field. Confirm that each field '
    + 'declares its options in the order people should read, and reorder them where it does not. Look first at a read '
    + 'that takes only the first rows of such a sort, which may now take other records, and at a descending priority '
    + 'or stage list, whose first page changes. Replace a client\'s "where the field is greater than the last value" '
    + 'paging on such a field with limit and offset. For a datasource served by a plugin driver, read its '
    + 'schemaMode: set external where a sort by an option field answers INVALID_SORT or keeps the old order.',
};
