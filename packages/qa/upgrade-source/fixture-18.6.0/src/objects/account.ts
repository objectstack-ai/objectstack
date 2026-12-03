import { ObjectSchema, Field } from '@objectstack/spec/data';

/**
 * Account Object — the master side of the contact master-detail.
 */
export const account = ObjectSchema.create({
  name: 'crm18_account',
  label: 'Account',
  pluralLabel: 'Accounts',

  fieldGroups: [
    { key: 'details', label: 'Details' },
  ],

  fields: {
    name: Field.text({
      label: 'Name',
      required: true,
      maxLength: 255,
      group: 'details',
    }),
    industry: Field.select(['technology', 'finance', 'retail'], {
      label: 'Industry',
      group: 'details',
    }),
    status: Field.select(['active', 'inactive'], {
      label: 'Status',
      defaultValue: 'inactive',
      group: 'details',
    }),
    annual_revenue: Field.number({
      label: 'Annual Revenue',
      group: 'details',
    }),
    notes: Field.textarea({
      label: 'Notes',
      group: 'details',
    }),
  },

  // A validation rule: TRUE means the record is invalid.
  validations: [
    {
      name: 'revenue_not_negative',
      type: 'script',
      condition: 'record.annual_revenue != null && record.annual_revenue < 0',
      message: 'Annual revenue cannot be negative',
    },
  ],

  sharingModel: 'private',
});

export default account;
