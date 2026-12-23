// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { definePage } from '@objectstack/spec/ui';

/**
 * Employees — a list of this app's own over Users, an object the platform owns,
 * with the employee number that src/data/extensions/user.extension.ts adds.
 *
 * It is a list PAGE, not a view: a stack's `views` belong to the objects the
 * stack defines, and `defineStack()` refuses a `list` bound to another owner's
 * object. A page may name any object as its source. Records still open on the
 * platform's user page, which shows the number under Other.
 */
export const EmployeesPage = definePage({
  name: 'showcase_employees',
  label: 'Employees',
  type: 'list',
  object: 'sys_user',
  kind: 'full',
  template: 'default',
  isDefault: false,
  regions: [],
  interfaceConfig: {
    source: 'sys_user',
    columns: ['name', 'showcase_employee_number', 'email', 'manager_id'],
    sort: [{ field: 'name', order: 'asc' }],
    appearance: { allowedVisualizations: ['grid'] },
    userActions: { sort: true, search: true, filter: true, rowHeight: false, addRecordForm: false },
    showRecordCount: true,
  },
});
