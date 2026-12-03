import * as UI from '@objectstack/spec/ui';

/**
 * Mark Active Action — offered on the account list's selection bar through
 * the view's `list.bulkActions` (an 18.x shape).
 */
const markActiveAction: UI.Action = {
  name: 'crm18_mark_active',
  label: 'Mark Active',
  objectName: 'crm18_account',
  operation: 'update',
  params: [{ field: 'status' }],
  locations: ['record_header'],
};

export default markActiveAction;
