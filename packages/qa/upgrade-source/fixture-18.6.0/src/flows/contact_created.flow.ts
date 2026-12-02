import * as Automation from '@objectstack/spec/automation';

/**
 * Contact Created Flow
 *
 * Starts when a record changes, so the stack that carries it must declare
 * requires: ['automation', 'triggers']. The 'triggers' capability
 * fires the flow and 'automation' runs it: without either one the config does
 * not load.
 */
const contactCreatedFlow: Automation.Flow = {
  name: 'crm18_contact_created_flow',
  label: 'Contact Created Flow',
  type: 'record_change',
  // Armed: the trigger below fires it. Set 'obsolete' to switch it off.
  status: 'active',
  nodes: [
    {
      id: 'start',
      type: 'start',
      label: 'Start',
      // A record-change flow binds its trigger HERE, on the START node's
      // config — there is no top-level `trigger` key.
      //   objectName  the object whose writes fire this flow
      //   triggerType one record-{before,after}-{create,update,delete,write}
      //               token ('write' is create OR update, in one flow)
      //   condition   optional bare-CEL gate, e.g. 'record.amount >= 500'
      config: {
        objectName: 'crm18_contact',
        triggerType: 'record-after-write',
      },
    },
    {
      id: 'end',
      type: 'end',
      label: 'End',
    },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'end', type: 'default' },
  ],
};

export default contactCreatedFlow;
