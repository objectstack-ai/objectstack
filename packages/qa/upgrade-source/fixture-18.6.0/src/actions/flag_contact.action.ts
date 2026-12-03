import * as UI from '@objectstack/spec/ui';

/**
 * Flag Contact Action — a row action and a toolbar action.
 */
const flagContactAction: UI.Action = {
  name: 'crm18_flag_contact',
  label: 'Flag Contact',
  objectName: 'crm18_contact',
  operation: 'update',
  params: [{ field: 'flagged' }],
  locations: ['list_item', 'record_header'],
};

export default flagContactAction;
