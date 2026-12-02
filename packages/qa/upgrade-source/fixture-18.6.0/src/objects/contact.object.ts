import { ObjectSchema, Field } from '@objectstack/spec/data';

/**
 * Contact Object — the detail side of the account master-detail, with a
 * second, plain lookup to the account that referred it.
 */
export const contact = ObjectSchema.create({
  name: 'crm18_contact',
  label: 'Contact',
  pluralLabel: 'Contacts',

  fieldGroups: [
    { key: 'details', label: 'Details' },
    { key: 'hr', label: 'HR' },
  ],

  fields: {
    name: Field.text({
      label: 'Name',
      required: true,
      maxLength: 255,
      group: 'details',
    }),
    account: Field.masterDetail('crm18_account', {
      label: 'Account',
      required: true,
      group: 'details',
    }),
    referred_by: Field.lookup('crm18_account', {
      label: 'Referred By',
      group: 'details',
    }),
    email: Field.email({
      label: 'Email',
      group: 'details',
    }),
    status: Field.select(['open', 'closed'], {
      label: 'Status',
      defaultValue: 'open',
      group: 'details',
    }),
    flagged: Field.boolean({
      label: 'Flagged',
      defaultValue: false,
      group: 'details',
    }),
    salary: Field.number({
      label: 'Salary',
      group: 'hr',
    }),
  },

  sharingModel: 'private',
});

export default contact;
