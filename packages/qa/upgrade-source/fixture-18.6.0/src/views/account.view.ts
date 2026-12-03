import * as UI from '@objectstack/spec/ui';

/**
 * Account Views
 */
const accountViews: UI.View = {
  object: 'crm18_account',
  list: {
    label: 'All Accounts',
    type: 'grid',
    columns: [
      { field: 'name' },
      { field: 'industry' },
      { field: 'status' },
      { field: 'annual_revenue' },
    ],
    sort: [{ field: 'name', order: 'asc' }],
    pagination: { pageSize: 25 },
    bulkActions: ['crm18_mark_active'],
  },
};

export default accountViews;
