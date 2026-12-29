// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { REFERENCE_VALUE_TYPES } from '@objectstack/spec/browser-safe';
import type { DatasetDimensionInfo } from '../previews/useDatasetCatalog.js';

/**
 * The dimensions a report's reader filter (`userFilters.dimensions`) can name:
 * the ones that read a field pointing to records, which is what
 * `@objectstack/lint` asks of the key. A dimension whose field type is not
 * known (the object's fields have not answered, or do not list it) stays on
 * offer; the record's own `id` points to no other record.
 *
 * The one rule both report editors offer by: the inspector panel
 * (`ReportDefaultInspector`) and the report builder (`ReportBuilderHost`,
 * objectstack#46552).
 */
export function readerFilterDimensions(dimensions: DatasetDimensionInfo[]): DatasetDimensionInfo[] {
  return dimensions.filter((d) =>
    d.fieldType ? REFERENCE_VALUE_TYPES.has(d.fieldType) : d.field?.split('.').pop() !== 'id');
}
