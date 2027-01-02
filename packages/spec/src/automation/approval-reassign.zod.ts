// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The `approval_reassign` flow step: an app hands a waiting approval to
 * somebody else (#47724).
 *
 * The approvers of a request are fixed when it opens. When the record names
 * another approver later, a record-change flow with this step moves the
 * request, with the checks, the history row and the notices of the *Reassign*
 * action: the step calls the same service method.
 *
 * Like `approval` and `approval_revise` it is registered by `plugin-approvals`
 * and its contract is declared here. Unlike them it never pauses the run.
 */

import { z } from 'zod';
import { lazySchema } from '../shared/lazy-schema';
import { dependentRequired } from '../shared/refinement-projection';
import { strictObject } from '../shared/strict-object';
import { AssignmentExpressionValueSchema, VALUE_ENVELOPE_REFUSAL } from './builtin-node-config.zod';
import { isExpressionEnvelopeShaped } from './flow-node-expression-paths';
import { valueSlotTemplateRefusals } from './flow-value-slot-template';

/** Registry node type of the step that hands a waiting approval to somebody else. */
export const APPROVAL_REASSIGN_NODE_TYPE = 'approval_reassign' as const;

/**
 * Why an `approval_reassign` step moved nothing. Closed: a step that moved
 * nothing for any other reason failed.
 *
 *  - `no_pending_request`: no request of that record waits for a decision, or
 *    none that the run can reach;
 *  - `from_not_waiting`: `from` has no value, or whom it names is not (or no
 *    longer) waiting on the request;
 *  - `same_approver`: `to` is who already holds the slot.
 */
export const ApprovalReassignSkipReason = z.enum(['no_pending_request', 'from_not_waiting', 'same_approver']);
export type ApprovalReassignSkipReason = z.input<typeof ApprovalReassignSkipReason>;

/**
 * A text or a CEL value envelope. Built eagerly: `.meta()` registers by schema
 * identity, and the `xExpression` marker is what the expression ledger's
 * reconciliation ratchet reads.
 */
function textValueSlot(key: string, description: string) {
  return z.union([z.string().min(1), AssignmentExpressionValueSchema], {
    error: (issue) => {
      const input = (issue as { input?: unknown }).input;
      if (!isExpressionEnvelopeShaped(input)) {
        return `\`${key}\` takes a non-empty text or a CEL value envelope such as `
          + "`{ dialect: 'cel', source: 'record.approver' }`.";
      }
      const result = AssignmentExpressionValueSchema.safeParse(input);
      const details = result.success
        ? []
        : result.error.issues.map((i) => `${i.path.length > 0 ? `\`${i.path.map(String).join('.')}\`: ` : ''}${i.message}`);
      return [VALUE_ENVELOPE_REFUSAL, ...details].join(' ');
    },
  })
    .superRefine((value, ctx) => {
      if (typeof value !== 'string') return;
      for (const refusal of valueSlotTemplateRefusals(value)) {
        ctx.addIssue({ code: 'custom', path: [...refusal.path], message: refusal.message });
      }
    })
    .meta({ description, xExpression: 'value' });
}

const ToSlotSchema = textValueSlot(
  'to',
  'Who takes over: a user id, an email or `position:<name>`, as text or as a CEL value envelope '
  + '`{ dialect: \'cel\', source: \'record.approver\' }`. Somebody the Reassign action refuses is refused here too',
);
const FromSlotSchema = textValueSlot(
  'from',
  'Whose place is handed over: a user id or an email, whichever of the two the request holds, or `position:<name>`, '
  + 'as text or as a CEL value envelope (`previous.approver`). Left out, the one person waiting; with several waiting the '
  + 'step fails and asks for it. When nobody by that name is waiting, nothing moves',
);
const RecordIdSlotSchema = textValueSlot(
  'recordId',
  'The id of the record whose waiting approval moves, as text or as a CEL value envelope. Left out, the record the '
  + 'flow runs on',
);
const CommentSlotSchema = textValueSlot(
  'comment',
  'A note for the history of the request, as text or as a CEL value envelope',
);

/**
 * `approval_reassign` node config. Every key but `objectName` is a VALUE slot:
 * a CEL value envelope evaluated in the run's scope, or a literal.
 */
export const ApprovalReassignNodeConfigSchema = lazySchema(() => strictObject({
  surface: 'this approval_reassign node config',
  aliases: {
    approver: 'to',
    assignee: 'to',
    newApprover: 'to',
    target: 'to',
    oldApprover: 'from',
    object: 'objectName',
    record: 'recordId',
    note: 'comment',
    message: 'comment',
  },
  history: 'This step refuses a key it does not declare.',
}, {
  to: ToSlotSchema,
  from: FromSlotSchema.optional(),
  objectName: z.string().min(1).optional()
    .describe('The object of the record named in `recordId`. Left out, the object the flow runs on'),
  recordId: RecordIdSlotSchema.optional(),
  comment: CommentSlotSchema.optional(),
}).refine(dependentRequired({ objectName: ['recordId'] }), {
  message: '`objectName` names the object of the record in `recordId`, so give `recordId` too, or leave both out to '
    + 'use the record the flow runs on.',
  path: ['recordId'],
}));

export type ApprovalReassignNodeConfig = z.input<typeof ApprovalReassignNodeConfigSchema>;
/** Post-parse shape of {@link ApprovalReassignNodeConfig} (ADR-0122). */
export type ApprovalReassignNodeConfigParsed = z.infer<typeof ApprovalReassignNodeConfigSchema>;
