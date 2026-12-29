import * as UI from '@objectstack/spec/ui';

export const PartViews: UI.View = {
  object: 'repair_part',
  list: {
    type: 'grid',
    label: '全部配件',
    data: { provider: 'object', object: 'repair_part' },
    columns: [
      { field: 'name' },
      { field: 'stock' },
    ],
  },
};
