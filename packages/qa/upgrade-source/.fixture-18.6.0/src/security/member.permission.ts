import { definePermissionSet } from '@objectstack/spec/security';

/**
 * Member Permission Set — works its own contacts; the account notes are hidden.
 */
const memberPermissionSet = definePermissionSet({
  name: 'crm18_member',
  label: 'Member',

  objects: {
    'crm18_account': {
      allowRead: true,
      allowCreate: false,
      allowEdit: false,
      allowDelete: false,
      readScope: 'org',
    },
    'crm18_contact': {
      allowRead: true,
      allowCreate: true,
      allowEdit: true,
      allowDelete: false,
      readScope: 'own',
    },
  },

  fields: {
    'crm18_account.notes': { readable: false, editable: false },
  },
});

export default memberPermissionSet;
