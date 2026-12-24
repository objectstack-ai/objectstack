// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { defineStack } from '@objectstack/spec';
import { Approval, Employee, Expense, Menu, Numbers, Overview, positions, Reviewer, Submit, Views } from './expense.js';

export default defineStack({
  manifest: { id: 'com.example.expense', namespace: 'bx', version: '1.0.0', type: 'app', name: '费用报销', engines: { protocol: '^19' } },
  requires: ['automation', 'triggers', 'approvals', 'sharing'],
  objects: [Expense],
  views: [Views],
  actions: [Submit],
  flows: [Approval],
  permissions: [Employee, Reviewer],
  positions,
  datasets: [Numbers],
  dashboards: [Overview],
  apps: [Menu],
  i18n: { defaultLocale: 'zh-Hans', supportedLocales: ['zh-Hans'], sourceLocale: 'zh-Hans' },
});
