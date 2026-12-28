// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0117 D6] The company-coverage door's request — what
 * `POST /api/v1/security/company-coverage` takes. It answers
 * `CompanyCoverageAnswer` (`@objectstack/spec/contracts`).
 *
 * A screen that shows many posts asks for all of them at once: by business
 * unit for a post held at one, and by person for a post held without a unit
 * and for a permission set given directly, which count where the person
 * belongs. The door writes nothing, and no access is allowed or refused by its
 * answer.
 */

import { z } from 'zod';
import { lazySchema } from '../shared/lazy-schema';
import { COMPANY_COVERAGE_MAX_IDS } from './company-coverage-limit';

// [#40029] Declared in the zod-free `./company-coverage-limit`, so a browser's first load reads it without this module.
export { COMPANY_COVERAGE_MAX_IDS } from './company-coverage-limit';

const ids = () => z.array(z.string().min(1)).max(COMPANY_COVERAGE_MAX_IDS).optional();

/** What a company-coverage request names: units, people, or both. */
export const CompanyCoverageRequestSchema = lazySchema(() => z.strictObject({
  unitIds: ids().describe(
    'Business units (at most 200): which companies does a post held at each of them cover?',
  ),
  userIds: ids().describe(
    'People (at most 200): which companies does a right of theirs cover that names no business unit, such as a '
    + 'position assigned without one or a permission set given directly? It counts in each business unit the person belongs to.',
  ),
}));
export type CompanyCoverageRequest = z.input<typeof CompanyCoverageRequestSchema>;
