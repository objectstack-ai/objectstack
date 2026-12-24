// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The expense app of the English overview film: what an expense holds, who sees it and who approves it. The film
// shows lines of this file and photographs the app it runs as. ../zh holds the same app in Chinese.

import { cel, defineAction, defineFlow, definePermissionSet, defineView, P } from '@objectstack/spec';
import { Field, ObjectSchema } from '@objectstack/spec/data';
import { App, Dashboard, defineDataset } from '@objectstack/spec/ui';

const USD = { currencyMode: 'fixed' as const, defaultCurrency: 'USD' };
const CATEGORIES = [
  { label: 'Travel', value: 'travel', color: 'blue' },
  { label: 'Meals', value: 'client', color: 'orange' },
  { label: 'Office', value: 'office', color: 'purple' },
  { label: 'Training', value: 'training', color: 'green' },
];

// What to fill in
export const Expense = ObjectSchema.create({
  name: 'bx_expense',
  label: 'Expense',
  pluralLabel: 'Expenses',
  icon: 'receipt',
  nameField: 'title',
  sharingModel: 'private', // by default, only its owner sees it
  fields: {
    owner_id: Field.lookup('sys_user', { label: 'Employee', system: true, readonly: false }),
    title: Field.text({ label: 'Purpose', required: true }),
    category: Field.select({ label: 'Category', required: true, options: CATEGORIES }),
    amount: Field.currency({ label: 'Amount', required: true, currencyConfig: USD }),
    spent_on: Field.date({ label: 'Date', required: true }),
    status: Field.select({
      label: 'Status',
      uiReadonly: true,
      options: [
        { label: 'Draft', value: 'draft', color: 'gray', default: true },
        { label: 'In approval', value: 'submitted', color: 'orange' },
        { label: 'Approved', value: 'approved', color: 'green' },
        { label: 'Rejected', value: 'rejected', color: 'red' },
      ],
    }),
  },
  validations: [
    {
      name: 'expense_status',
      type: 'state_machine',
      field: 'status',
      message: 'An expense is submitted first and decided by its approvers. It cannot be set to approved directly.',
      initialStates: ['draft'],
      transitions: { draft: ['submitted'], submitted: ['approved', 'rejected'], approved: [], rejected: ['submitted'] },
    },
  ],
});

export const Submit = defineAction({
  name: 'bx_submit',
  label: 'Submit for approval',
  icon: 'send',
  objectName: 'bx_expense',
  type: 'script',
  body: {
    language: 'js',
    source: "await ctx.api.object('bx_expense').update({ id: ctx.recordId, status: 'submitted' });",
    capabilities: ['api.write'],
  },
  locations: ['record_page'],
  variant: 'primary',
  visible: P`record.status == "draft" && record.owner_id == current_user.id`,
  successMessage: 'Submitted. Waiting for your manager.',
  refreshAfter: true,
});

/** An approval by whoever holds `position`. */
const reviewedBy = (position: string) => ({
  approvers: [{ type: 'position' as const, value: position }],
  behavior: 'first_response' as const,
  lockRecord: true,
});

// Who approves it
export const Approval = defineFlow({
  name: 'bx_expense_approval',
  label: 'Expense approval',
  type: 'record_change',
  status: 'active',
  runAs: 'system',
  nodes: [
    {
      id: 'start',
      type: 'start',
      label: 'Expense submitted',
      config: {
        objectName: 'bx_expense',
        triggerType: 'record-after-update',
        condition: P`record.status == "submitted" && previous.status != "submitted"`,
      },
    },
    { id: 'manager', type: 'approval', label: 'Manager approval', config: reviewedBy('bx_manager') },
    { id: 'large', type: 'decision', label: 'Large amount?' },
    { id: 'finance', type: 'approval', label: 'Finance approval', config: reviewedBy('bx_finance') },
    {
      id: 'approved',
      type: 'update_record',
      label: 'Mark as approved',
      config: { objectName: 'bx_expense', filter: { id: cel`record.id` }, fields: { status: 'approved' } },
    },
    {
      id: 'rejected',
      type: 'update_record',
      label: 'Mark as rejected',
      config: { objectName: 'bx_expense', filter: { id: cel`record.id` }, fields: { status: 'rejected' } },
    },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'manager' },
    { id: 'e2', source: 'manager', target: 'large', label: 'approve' },
    { id: 'e3', source: 'manager', target: 'rejected', label: 'reject' },
    {
      id: 'e4', source: 'large', target: 'finance', type: 'conditional',
      label: 'Large', condition: 'record.amount >= 2000',
    },
    { id: 'e5', source: 'large', target: 'approved', isDefault: true },
    { id: 'e6', source: 'finance', target: 'approved', label: 'approve' },
    { id: 'e7', source: 'finance', target: 'rejected', label: 'reject' },
    { id: 'e8', source: 'approved', target: 'end' },
    { id: 'e9', source: 'rejected', target: 'end' },
  ],
});

// Who can see it
export const Employee = definePermissionSet({
  name: 'bx_employee',
  label: 'Employee',
  isDefault: true,
  objects: { bx_expense: { allowRead: true, allowCreate: true, allowEdit: true } }, // their own
});
export const Reviewer = definePermissionSet({
  name: 'bx_reviewer',
  label: 'Manager and finance',
  objects: { bx_expense: { allowRead: true, viewAllRecords: true } }, // everyone's
});
export const positions = [
  { name: 'bx_manager', label: 'Manager', permissionSets: ['bx_reviewer'] },
  { name: 'bx_finance', label: 'Finance', permissionSets: ['bx_reviewer'] },
];

// How it is shown
const data = { provider: 'object' as const, object: 'bx_expense' };
export const Views = defineView({
  list: {
    label: 'All expenses',
    type: 'grid',
    data,
    columns: [
      { field: 'title', width: 260, link: true },
      { field: 'owner_id', width: 150 },
      { field: 'category', width: 120 },
      { field: 'amount', width: 150, align: 'right', summary: 'sum' },
      { field: 'spent_on', width: 150 },
      { field: 'status', width: 130 },
    ],
    sort: [{ field: 'spent_on', order: 'desc' }],
  },
  listViews: {
    board: {
      label: 'By status',
      type: 'kanban',
      data,
      columns: ['title', 'owner_id', 'amount', 'category'],
      kanban: { groupByField: 'status', summarizeField: 'amount', columns: ['owner_id', 'amount', 'category'] },
    },
    calendar: {
      label: 'By date',
      type: 'calendar',
      data,
      columns: ['title', 'amount', 'status'],
      calendar: { startDateField: 'spent_on', titleField: 'title', colorField: 'category' },
    },
  },
});

export const Numbers = defineDataset({
  name: 'bx_expense_numbers',
  label: 'Expense numbers',
  object: 'bx_expense',
  dimensions: [
    { name: 'category', label: 'Category', field: 'category', type: 'string' },
    { name: 'status', label: 'Status', field: 'status', type: 'string' },
  ],
  measures: [
    { name: 'total', label: 'Expense amount', aggregate: 'sum', field: 'amount' },
    { name: 'count', label: 'Expenses', aggregate: 'count' },
  ],
});
const numbers = { dataset: 'bx_expense_numbers' };
const waiting = { ...numbers, filter: { status: 'submitted' } };
const byCategory = { ...numbers, dimensions: ['category'] };
const byStatus = { ...numbers, dimensions: ['status'] };
export const Overview = Dashboard.create({
  name: 'bx_overview',
  label: 'Expense overview',
  columns: 12,
  widgets: [
    { ...numbers, id: 'total', type: 'metric', title: 'Total expenses', values: ['total'], layout: { x: 0, y: 0, w: 4, h: 2 } },
    { ...numbers, id: 'count', type: 'metric', title: 'Expenses', values: ['count'], layout: { x: 4, y: 0, w: 4, h: 2 } },
    { ...waiting, id: 'waiting', type: 'metric', title: 'Amount in approval', values: ['total'], layout: { x: 8, y: 0, w: 4, h: 2 } },
    { ...byCategory, id: 'by_category', type: 'bar', title: 'By category', values: ['total'], layout: { x: 0, y: 2, w: 7, h: 4 } },
    { ...byStatus, id: 'by_status', type: 'donut', title: 'By status', values: ['total'], layout: { x: 7, y: 2, w: 5, h: 4 } },
  ],
});
export const Menu = App.create({
  name: 'bx_app',
  label: 'Expenses',
  icon: 'receipt',
  branding: { primaryColor: '#4F46E5' },
  navigation: [
    { id: 'all', type: 'object', objectName: 'bx_expense', label: 'All expenses', icon: 'list' },
    { id: 'board', type: 'object', objectName: 'bx_expense', viewName: 'board', label: 'By status', icon: 'square-kanban' },
    { id: 'calendar', type: 'object', objectName: 'bx_expense', viewName: 'calendar', label: 'By date', icon: 'calendar-days' },
    { id: 'numbers', type: 'dashboard', dashboardName: 'bx_overview', label: 'Expense overview', icon: 'chart-column' },
    { id: 'inbox', type: 'component', componentRef: 'approvals:inbox', label: 'My approvals', icon: 'inbox' },
  ],
});
