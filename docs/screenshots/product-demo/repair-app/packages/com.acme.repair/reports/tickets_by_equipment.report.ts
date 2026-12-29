import * as UI from '@objectstack/spec/ui';

export const TicketsByEquipmentReport: UI.Report = {
  name: 'tickets_by_equipment',
  label: '按设备统计',
  type: 'summary',
  dataset: 'ticket_numbers',
  rows: ['equipment'],
  values: ['tickets', 'hours'],
};
