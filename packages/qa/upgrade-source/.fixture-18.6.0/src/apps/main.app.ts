import * as UI from '@objectstack/spec/ui';
import { Note } from '../objects/note.object.js';

/**
 * Main App
 */
// This project's app: what the Console lists beside the platform's own apps,
// and what puts an object in the Console's navigation. An object no app lists
// is still served over REST and MCP, but the Console has no route to it.
// Written by `objectstack generate app main --object note`. A package whose
// manifest type is 'app' holds at most one app, so this is the one: to put
// another object in the Console, add a navigation entry for it below (a
// 'group' entry with children nests them) rather than a second app, and give
// it a list view — `objectstack generate view OBJECT` writes one.
//
// The sample object is referenced as `Note.name`, never as a typed-out string:
// scaffolding renamed it to carry this project's namespace. When you delete
// the sample `note` object, delete its entry below too.
const mainApp: UI.App = {
  name: 'crm18_main_app',
  label: 'Main',
  navigation: [
    {
      id: `${Note.name}_nav`,
      type: 'object',
      label: 'Notes',
      objectName: Note.name,
    },
    { id: 'crm18_account_nav', type: 'object', label: 'Accounts', objectName: 'crm18_account' },
    { id: 'crm18_contact_nav', type: 'object', label: 'Contacts', objectName: 'crm18_contact' },
    { id: 'crm18_overview_dashboard_nav', type: 'dashboard', dashboardName: 'crm18_overview_dashboard', label: 'Overview' },
  ],
};

export default mainApp;
