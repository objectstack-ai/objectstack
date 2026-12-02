import { definePermissionSet } from '@objectstack/spec/security';

/**
 * Auditor Permission Set — View All and Modify All on contacts, and the set's
 * own field row hiding `salary`. On 18 the two "all" bits re-open the field;
 * on 19 the set's own row is its whole say on that field (the ruled
 * record-axis / field-axis split).
 */
const auditorPermissionSet = definePermissionSet({
  name: 'crm18_auditor',
  label: 'Auditor',

  objects: {
    'crm18_account': {
      allowRead: true,
      allowCreate: false,
      allowEdit: false,
      allowDelete: false,
      viewAllRecords: true,
    },
    'crm18_contact': {
      allowRead: true,
      allowCreate: false,
      allowEdit: true,
      allowDelete: true,
      viewAllRecords: true,
      modifyAllRecords: true,
    },
  },

  fields: {
    'crm18_contact.salary': { readable: false, editable: false },
  },
});

export default auditorPermissionSet;
