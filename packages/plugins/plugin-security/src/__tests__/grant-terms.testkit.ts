// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The end date and reason a direct `sys_user_permission_set` grant must state
 * when a non-system writer creates it (`../grant-exception-terms.ts`), for the
 * suites whose subject is another rule of the table. Far enough ahead that no
 * suite's clock reaches it.
 */
export const GRANT_TERMS = { valid_until: '2099-01-01T00:00:00.000Z', reason: 'QA fixture grant' } as const;
