import { ObjectSchema, Field } from '@objectstack/spec/data';

export const Equipment = ObjectSchema.create({
  name: 'repair_equipment',
  label: '设备',
  pluralLabel: '设备',
  icon: 'cog',
  sharingModel: 'public_read_write',
  fields: {
    name: Field.text({ label: '设备名称', required: true }),
    location: Field.text({ label: '位置' }),
  },
});
