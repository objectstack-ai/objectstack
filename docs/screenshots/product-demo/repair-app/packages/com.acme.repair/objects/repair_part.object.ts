import { ObjectSchema, Field } from '@objectstack/spec/data';

export const Part = ObjectSchema.create({
  name: 'repair_part',
  label: '配件',
  pluralLabel: '配件',
  icon: 'package',
  sharingModel: 'public_read_write',
  fields: {
    name: Field.text({ label: '配件名称', required: true }),
    stock: Field.number({ label: '库存', scale: 0 }),
  },
});
