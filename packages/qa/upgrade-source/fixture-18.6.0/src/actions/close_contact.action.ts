import * as UI from '@objectstack/spec/ui';

/**
 * Close Contact Action — offered on the contact list's selection bar through
 * the view's `list.bulkActions` (an 18.x shape).
 */
const closeContactAction: UI.Action = {
  name: 'crm18_close_contact',
  label: 'Close Contact',
  objectName: 'crm18_contact',
  operation: 'update',
  params: [{ field: 'status' }],
  locations: ['record_header'],
};

export default closeContactAction;
