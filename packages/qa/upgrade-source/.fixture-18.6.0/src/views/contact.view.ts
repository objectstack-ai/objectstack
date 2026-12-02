import * as UI from '@objectstack/spec/ui';

/**
 * Contact Views
 */
const contactViews: UI.View = {
  object: 'crm18_contact',
  list: {
    label: 'All Contacts',
    type: 'grid',
    columns: [
      { field: 'name' },
      { field: 'account' },
      { field: 'email' },
      { field: 'status' },
      { field: 'salary' },
    ],
    sort: [{ field: 'name', order: 'asc' }],
    pagination: { pageSize: 25 },
    bulkActions: ['crm18_close_contact', 'crm18_flag_contact'],
  },
};

export default contactViews;
