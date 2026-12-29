import * as UI from '@objectstack/spec/ui';

export const TicketNumbersDataset: UI.Dataset = {
  name: 'ticket_numbers',
  label: '报修数据',
  object: 'repair_ticket',
  include: ['equipment'],
  dimensions: [
    { name: 'status', label: '状态', field: 'status' },
    { name: 'equipment', label: '设备', field: 'equipment.name' },
  ],
  measures: [
    { name: 'tickets', label: '报修数', aggregate: 'count' },
    { name: 'hours', label: '工时', aggregate: 'sum', field: 'hours' },
  ],
};
