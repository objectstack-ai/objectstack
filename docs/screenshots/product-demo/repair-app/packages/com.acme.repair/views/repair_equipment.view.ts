import * as UI from '@objectstack/spec/ui';

export const EquipmentViews: UI.View = {
  object: 'repair_equipment',
  list: {
    type: 'grid',
    label: '全部设备',
    data: { provider: 'object', object: 'repair_equipment' },
    columns: [
      { field: 'name' },
      { field: 'location' },
    ],
  },
};
