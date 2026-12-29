import { ObjectSchema, Field } from '@objectstack/spec/data';

export const Ticket = ObjectSchema.create({
  name: 'repair_ticket',
  label: '报修单',
  pluralLabel: '报修单',
  icon: 'wrench',
  sharingModel: 'public_read_write',
  fields: {
    name: Field.text({ label: '问题', required: true }),
    equipment: Field.lookup('repair_equipment', { label: '设备' }),
    status: Field.select({
      label: '状态',
      options: [
        { label: '待处理', value: 'open' },
        { label: '维修中', value: 'working' },
        { label: '已完成', value: 'done' },
      ],
    }),
    reported_on: Field.date({ label: '报修日期' }),
    // 半小时记为 0.5
    hours: Field.number({ label: '工时', scale: 1 }),
  },
});
