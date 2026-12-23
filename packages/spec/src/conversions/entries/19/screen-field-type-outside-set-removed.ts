// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { SCREEN_FIELD_RECORD_LINK_TYPE } from '../../../automation/screen-field-record-link-type.js';
import { SCREEN_FIELD_TYPES } from '../../../automation/screen-field-types.js';
import type { MetadataConversion } from '../../types.js';
import { mapCollection, mapFlowNodeList } from '../../walk.js';
import { isDict, type Dict } from '../shared.js';

/**
 * A screen field's `type` is a closed set (protocol 19, #43580): the types a
 * screen has a control for, `SCREEN_FIELD_TYPES`.
 *
 * The key was an open string, so any word was stored and published (`文本`,
 * `textt`, `rating`). The console drew every word it did not know as the plain
 * text input it draws for a field with no `type`, and the resume enforced no
 * value domain on it. A stored flow carrying such a word keeps running: this
 * entry writes down what that field already was.
 *
 * Per `screen` node, at any region depth, per `config.fields[]` entry whose
 * `type` is a string outside the set:
 *
 * - **A case variant of a member** (`Number`, `Select`) is lowercased. The
 *   console lowercases the word before it picks a control, so the field drew
 *   that member's control already. The resume reads the exact word, so the
 *   member's value check starts to apply; the control submits what it admits.
 * - **Anything else is deleted.** An absent `type` draws the same control the
 *   unknown word drew (a text input, or a picker where the field lists
 *   `options`) and accepts the same values. ⛔ Not rewritten to `'text'`: that
 *   member has a value domain on resume, so a caller that answers the field
 *   with a number today would start to be refused.
 *
 * Two case variants are deleted rather than lowercased, because they drew the
 * plain text input too: `record_link`, which the console and the resume match
 * exactly, and `lookup` on a field that names no `reference`.
 *
 * ⛔ It does not guess the type a word meant (`文本` → `text`, `rating` →
 * `number`): what the author wanted is theirs to pick, and a guess would change
 * the control the field draws. Each edit is reported with the word, the field,
 * the screen and the flow, and the D3 entry `screen-field-type-closed` hands the
 * choice to the author.
 *
 * Idempotent by construction: a member or an absent `type` is left alone.
 * Retired from the load path: an author is refused at parse with the list of
 * types; a stored flow (`applyConversionsToStoredItem`, the engine's flow
 * rehydration), a built artifact and `os migrate meta` replay it.
 */
const MEMBERS: ReadonlySet<string> = new Set(SCREEN_FIELD_TYPES);

/** The member `written` already drew, or `undefined` when it drew a field with no `type`. */
function memberDrawnFor(written: string, field: Dict): string | undefined {
  const member = written.toLowerCase();
  if (!MEMBERS.has(member) || member === SCREEN_FIELD_RECORD_LINK_TYPE) return undefined;
  if (member === 'lookup' && !(typeof field.reference === 'string' && field.reference.length > 0)) return undefined;
  return member;
}

const screenFieldTypeOutsideSetRemoved: MetadataConversion = {
  id: 'screen-field-type-outside-set-removed',
  toMajor: 19,
  retiredFromLoadPath: true,
  retiredAfter: '19.0.0',
  surface: 'flow.node.screen.config.fields[].type',
  summary:
    "a screen field's 'type' takes only the types a screen can render: a case variant of one is lowercased, and any "
    + 'other word is deleted, which leaves the plain input that word already drew',
  apply(stack, emit) {
    return mapCollection(stack, 'flows', (flow, flowPath) => {
      if (!Array.isArray(flow.nodes)) return flow;
      const nodes = mapFlowNodeList(flow.nodes, `${flowPath}.nodes`, (node, path) => {
        if (node.type !== 'screen' || !isDict(node.config) || !Array.isArray(node.config.fields)) return node;
        let changed = false;
        const fields = node.config.fields.map((field: unknown, i: number) => {
          if (!isDict(field) || typeof field.type !== 'string' || MEMBERS.has(field.type)) return field;
          const { type: written, ...rest } = field;
          const member = memberDrawnFor(field.type, field);
          changed = true;
          emit({
            // The names, beside the path's indexes: the word is gone after this
            // pass, so the notice is where its author finds which field it was.
            from: `type ${JSON.stringify(written)} on field '${String(field.name)}' of screen '${String(node.id)}' in flow '${String(flow.name)}'`,
            to: member ?? '(removed)',
            path: `${path}.config.fields[${i}].type`,
          });
          return member === undefined ? rest : { ...field, type: member };
        });
        return changed ? { ...node, config: { ...node.config, fields } } : node;
      });
      return nodes === flow.nodes ? flow : { ...flow, nodes };
    });
  },
  fixture: {
    before: {
      flows: [
        {
          name: 'request_budget',
          nodes: [
            { id: 'start', type: 'start' },
            {
              id: 'ask',
              type: 'screen',
              config: {
                fields: [
                  // A display label typed as the type: deleted.
                  { name: 'purpose', label: '用途', type: '文本' },
                  // An object field type no screen draws: deleted, its options stay and draw a picker.
                  { name: 'tags', type: 'multiselect', options: [{ value: 'a', label: 'A' }] },
                  // Case variants of a member: lowercased.
                  { name: 'amount', type: 'Number' },
                  { name: 'owner', type: 'Lookup', reference: 'sys_user' },
                  // Case variants that drew a text input: deleted.
                  { name: 'account', type: 'Lookup' },
                  { name: 'created', type: 'Record_Link' },
                  // Already canonical: ride through untouched.
                  { name: 'agreed', type: 'checkbox' },
                  { name: 'note' },
                ],
              },
            },
            {
              // Inside a region: reached the same way.
              id: 'each',
              type: 'loop',
              config: {
                collection: '{rows}',
                body: { nodes: [{ id: 'confirm', type: 'screen', config: { fields: [{ name: 'ok', type: 'textt' }] } }] },
              },
            },
          ],
        },
      ],
    },
    after: {
      flows: [
        {
          name: 'request_budget',
          nodes: [
            { id: 'start', type: 'start' },
            {
              id: 'ask',
              type: 'screen',
              config: {
                fields: [
                  { name: 'purpose', label: '用途' },
                  { name: 'tags', options: [{ value: 'a', label: 'A' }] },
                  { name: 'amount', type: 'number' },
                  { name: 'owner', type: 'lookup', reference: 'sys_user' },
                  { name: 'account' },
                  { name: 'created' },
                  { name: 'agreed', type: 'checkbox' },
                  { name: 'note' },
                ],
              },
            },
            {
              id: 'each',
              type: 'loop',
              config: {
                collection: '{rows}',
                body: { nodes: [{ id: 'confirm', type: 'screen', config: { fields: [{ name: 'ok' }] } }] },
              },
            },
          ],
        },
      ],
    },
    // The six rewritten fields of `ask`, and the one inside the loop body.
    expectedNotices: 7,
  },
};

export { screenFieldTypeOutsideSetRemoved };
