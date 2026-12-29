import * as UI from '@objectstack/spec/ui';

export const TicketViews: UI.View = {
  object: 'repair_ticket',
  list: {
    type: 'grid',
    label: '全部报修单',
    data: { provider: 'object', object: 'repair_ticket' },
    columns: [
      { field: 'name', width: 260 },
      { field: 'equipment' },
      { field: 'status' },
      { field: 'reported_on' },
      { field: 'hours' },
    ],
  },
};
