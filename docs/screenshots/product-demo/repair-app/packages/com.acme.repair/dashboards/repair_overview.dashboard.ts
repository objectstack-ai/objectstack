import * as UI from '@objectstack/spec/ui';

export const RepairOverviewDashboard: UI.Dashboard = {
  name: 'repair_overview',
  label: '维修概览',
  columns: 12,
  widgets: [
    { id: 'all', title: '全部报修', type: 'metric', dataset: 'ticket_numbers', values: ['tickets'], layout: { x: 0, y: 0, w: 4, h: 2 } },
    { id: 'open', title: '待处理', type: 'metric', dataset: 'ticket_numbers', values: ['tickets'], filter: { status: 'open' }, colorVariant: 'warning', layout: { x: 4, y: 0, w: 4, h: 2 } },
    { id: 'by_status', title: '按状态', type: 'column', dataset: 'ticket_numbers', dimensions: ['status'], values: ['tickets'], layout: { x: 0, y: 2, w: 6, h: 3 } },
    { id: 'by_equipment', title: '各设备工时', type: 'bar', dataset: 'ticket_numbers', dimensions: ['equipment'], values: ['hours'], layout: { x: 6, y: 2, w: 6, h: 3 } },
  ],
};
