// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The expense app of the Chinese overview film: what an expense holds, who sees it and who approves it. The film
// shows lines of this file and photographs the app it runs as, so its labels and comments are Chinese.
// ../en holds the same app in English.

import { cel, defineAction, defineFlow, definePermissionSet, defineView, P } from '@objectstack/spec';
import { Field, ObjectSchema } from '@objectstack/spec/data';
import { App, Dashboard, defineDataset } from '@objectstack/spec/ui';

const CNY = { currencyMode: 'fixed' as const, defaultCurrency: 'CNY' };
const CATEGORIES = [
  { label: '差旅', value: 'travel', color: 'blue' },
  { label: '招待', value: 'client', color: 'orange' },
  { label: '办公', value: 'office', color: 'purple' },
  { label: '培训', value: 'training', color: 'green' },
];

// 填什么
export const Expense = ObjectSchema.create({
  name: 'bx_expense',
  label: '报销单',
  pluralLabel: '报销单',
  icon: 'receipt',
  nameField: 'title',
  sharingModel: 'private', // 默认只有本人看得到
  fields: {
    owner_id: Field.lookup('sys_user', { label: '报销人', system: true, readonly: false }),
    title: Field.text({ label: '事由', required: true }),
    category: Field.select({ label: '类别', required: true, options: CATEGORIES }),
    amount: Field.currency({ label: '金额', required: true, currencyConfig: CNY }),
    spent_on: Field.date({ label: '日期', required: true }),
    status: Field.select({
      label: '状态',
      uiReadonly: true,
      options: [
        { label: '草稿', value: 'draft', color: 'gray', default: true },
        { label: '审批中', value: 'submitted', color: 'orange' },
        { label: '已批准', value: 'approved', color: 'green' },
        { label: '已驳回', value: 'rejected', color: 'red' },
      ],
    }),
  },
  validations: [
    {
      name: 'expense_status',
      type: 'state_machine',
      field: 'status',
      message: '报销单要先提交，由审批人决定，不能直接改成已批准。',
      initialStates: ['draft'],
      transitions: { draft: ['submitted'], submitted: ['approved', 'rejected'], approved: [], rejected: ['submitted'] },
    },
  ],
});

export const Submit = defineAction({
  name: 'bx_submit',
  label: '提交审批',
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
  successMessage: '已提交，等待主管审批',
  refreshAfter: true,
});

/** An approval by whoever holds `position`. */
const reviewedBy = (position: string) => ({
  approvers: [{ type: 'position' as const, value: position }],
  behavior: 'first_response' as const,
  lockRecord: true,
});

// 谁来批
export const Approval = defineFlow({
  name: 'bx_expense_approval',
  label: '报销审批',
  type: 'record_change',
  status: 'active',
  runAs: 'system',
  nodes: [
    {
      id: 'start',
      type: 'start',
      label: '提交报销',
      config: {
        objectName: 'bx_expense',
        triggerType: 'record-after-update',
        condition: P`record.status == "submitted" && previous.status != "submitted"`,
      },
    },
    { id: 'manager', type: 'approval', label: '主管审批', config: reviewedBy('bx_manager') },
    { id: 'large', type: 'decision', label: '金额够大吗？' },
    { id: 'finance', type: 'approval', label: '财务审批', config: reviewedBy('bx_finance') },
    {
      id: 'approved',
      type: 'update_record',
      label: '标记为已批准',
      config: { objectName: 'bx_expense', filter: { id: cel`record.id` }, fields: { status: 'approved' } },
    },
    {
      id: 'rejected',
      type: 'update_record',
      label: '标记为已驳回',
      config: { objectName: 'bx_expense', filter: { id: cel`record.id` }, fields: { status: 'rejected' } },
    },
    { id: 'end', type: 'end', label: '结束' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'manager' },
    { id: 'e2', source: 'manager', target: 'large', label: 'approve' },
    { id: 'e3', source: 'manager', target: 'rejected', label: 'reject' },
    {
      id: 'e4', source: 'large', target: 'finance', type: 'conditional',
      label: '大额', condition: 'record.amount >= 2000',
    },
    { id: 'e5', source: 'large', target: 'approved', isDefault: true },
    { id: 'e6', source: 'finance', target: 'approved', label: 'approve' },
    { id: 'e7', source: 'finance', target: 'rejected', label: 'reject' },
    { id: 'e8', source: 'approved', target: 'end' },
    { id: 'e9', source: 'rejected', target: 'end' },
  ],
});

// 谁能看
export const Employee = definePermissionSet({
  name: 'bx_employee',
  label: '员工',
  isDefault: true,
  objects: { bx_expense: { allowRead: true, allowCreate: true, allowEdit: true } }, // 自己的
});
export const Reviewer = definePermissionSet({
  name: 'bx_reviewer',
  label: '主管和财务',
  objects: { bx_expense: { allowRead: true, viewAllRecords: true } }, // 所有人的
});
export const positions = [
  { name: 'bx_manager', label: '主管', permissionSets: ['bx_reviewer'] },
  { name: 'bx_finance', label: '财务', permissionSets: ['bx_reviewer'] },
];

// 怎么看
const data = { provider: 'object' as const, object: 'bx_expense' };
export const Views = defineView({
  list: {
    label: '全部报销单',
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
      label: '按状态看',
      type: 'kanban',
      data,
      columns: ['title', 'owner_id', 'amount', 'category'],
      kanban: { groupByField: 'status', summarizeField: 'amount', columns: ['owner_id', 'amount', 'category'] },
    },
    calendar: {
      label: '按日期看',
      type: 'calendar',
      data,
      columns: ['title', 'amount', 'status'],
      calendar: { startDateField: 'spent_on', titleField: 'title', colorField: 'category' },
    },
  },
});

export const Numbers = defineDataset({
  name: 'bx_expense_numbers',
  label: '报销数据',
  object: 'bx_expense',
  dimensions: [
    { name: 'category', label: '类别', field: 'category', type: 'string' },
    { name: 'status', label: '状态', field: 'status', type: 'string' },
  ],
  measures: [
    { name: 'total', label: '报销金额', aggregate: 'sum', field: 'amount' },
    { name: 'count', label: '报销单数', aggregate: 'count' },
  ],
});
const numbers = { dataset: 'bx_expense_numbers' };
const waiting = { ...numbers, filter: { status: 'submitted' } };
const byCategory = { ...numbers, dimensions: ['category'] };
const byStatus = { ...numbers, dimensions: ['status'] };
export const Overview = Dashboard.create({
  name: 'bx_overview',
  label: '费用概览',
  columns: 12,
  widgets: [
    { ...numbers, id: 'total', type: 'metric', title: '报销总额', values: ['total'], layout: { x: 0, y: 0, w: 4, h: 2 } },
    { ...numbers, id: 'count', type: 'metric', title: '报销单数', values: ['count'], layout: { x: 4, y: 0, w: 4, h: 2 } },
    { ...waiting, id: 'waiting', type: 'metric', title: '审批中的金额', values: ['total'], layout: { x: 8, y: 0, w: 4, h: 2 } },
    { ...byCategory, id: 'by_category', type: 'bar', title: '按类别', values: ['total'], layout: { x: 0, y: 2, w: 7, h: 4 } },
    { ...byStatus, id: 'by_status', type: 'donut', title: '按状态', values: ['total'], layout: { x: 7, y: 2, w: 5, h: 4 } },
  ],
});
export const Menu = App.create({
  name: 'bx_app',
  label: '费用报销',
  icon: 'receipt',
  branding: { primaryColor: '#4F46E5' },
  navigation: [
    { id: 'all', type: 'object', objectName: 'bx_expense', label: '全部报销单', icon: 'list' },
    { id: 'board', type: 'object', objectName: 'bx_expense', viewName: 'board', label: '按状态看', icon: 'square-kanban' },
    { id: 'calendar', type: 'object', objectName: 'bx_expense', viewName: 'calendar', label: '按日期看', icon: 'calendar-days' },
    { id: 'numbers', type: 'dashboard', dashboardName: 'bx_overview', label: '费用概览', icon: 'chart-column' },
    { id: 'inbox', type: 'component', componentRef: 'approvals:inbox', label: '待我审批', icon: 'inbox' },
  ],
});
