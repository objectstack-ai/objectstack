// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0149 D1] The most characters a dataset member's `description` holds, per
 * locale. Its two readers are `DatasetSchema`, which refuses a longer one, and
 * the dataset translation (`translateDataset`), which leaves a longer
 * translation out. A module of its own, so the translation loads no schema.
 */
export const DATASET_MEMBER_DESCRIPTION_MAX_LENGTH = 500;
