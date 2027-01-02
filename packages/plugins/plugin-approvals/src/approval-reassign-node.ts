// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47724] `approval_reassign`: a flow step that hands a waiting approval to
 * somebody else, for an app whose record names another approver while the
 * request waits.
 *
 * It evaluates its config in the run's scope and calls
 * `ApprovalService.reassignWaiting` as the identity the run's data steps act
 * under, so it may do what that identity may do at the *Reassign* door and no
 * more: a `runAs: 'system'` run moves any place on a request it can reach, a `runAs: 'user'` run what
 * that user may move. It never pauses the run.
 *
 * Output: `{ reassigned: true, requestId }`, or `{ reassigned: false, reason }`
 * with one of `ApprovalReassignSkipReason` when there was nothing to move. A
 * refusal of the door fails the step, and a `fault` edge can take it.
 */

import {
  APPROVAL_REASSIGN_NODE_TYPE,
  ApprovalReassignNodeConfigSchema,
  defineActionDescriptor,
  isExpressionEnvelopeShaped,
  type ApprovalReassignNodeConfigParsed,
} from '@objectstack/spec/automation';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { ApprovalAutomationSurface } from './approval-node.js';
import type { StepReassignInput, StepReassignOutcome } from './approval-service/step-reassign.js';

export interface ApprovalStepReassigner {
  reassignWaiting(input: StepReassignInput, context: ExecutionContext): Promise<StepReassignOutcome>;
}

type Slot = 'to' | 'from' | 'recordId' | 'comment';

export function registerApprovalReassignNode(
  automation: ApprovalAutomationSurface, service: ApprovalStepReassigner,
): void {
  automation.registerNodeExecutor({
    type: APPROVAL_REASSIGN_NODE_TYPE,
    descriptor: defineActionDescriptor({
      type: APPROVAL_REASSIGN_NODE_TYPE,
      version: '1.0.0',
      name: 'Reassign approval',
      description: 'Hand a waiting approval to somebody else, for example when the record names another approver. '
        + 'The previous approver can no longer decide it, and the new one is told.',
      icon: 'user-check',
      category: 'human',
      paradigms: ['flow'],
      source: 'plugin',
      // The texts of the Studio form. The contract is the spec's
      // (`ApprovalReassignNodeConfigSchema`), which also takes a CEL value
      // envelope in every slot but `objectName`.
      configSchema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          to: { type: 'string', title: 'New approver', description: 'Who takes over: a user id, an email or position:<name>, as text or as an expression such as record.approver' },
          from: {
            type: 'string', title: 'Replaces',
            description: 'Whose place is handed over. Needed when several people are waiting. A text, or an expression such as previous.approver',
          },
          objectName: { type: 'string', title: 'Object', description: 'The object of the record below. Empty: the object the flow runs on' },
          recordId: { type: 'string', title: 'Record', description: 'The record whose approval moves. A text or an expression. Empty: the record the flow runs on' },
          comment: { type: 'string', title: 'Comment', description: 'A note for the history of the request: a text or an expression' },
        },
        required: ['to'],
      },
    }),
    async execute(node, variables, context) {
      const where = `approval_reassign '${node.id}'`;
      const parsed = ApprovalReassignNodeConfigSchema.safeParse(node.config ?? {});
      if (!parsed.success) {
        const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
        return { success: false, error: `${where} has an invalid config: ${issues}`, errorClass: 'guard' };
      }
      const config: ApprovalReassignNodeConfigParsed = parsed.data;
      if (!automation.dataContextOf || !automation.evaluateValueEnvelope) {
        return { success: false, error: `${where}: this automation engine does not say which identity a run acts under.` };
      }
      // Throws for a run that names nobody, as every data step does.
      const identity = automation.dataContextOf(context) as ExecutionContext | undefined;
      if (!identity) return { success: false, error: `${where}: the run acts under no identity.` };

      /** A slot's text; `null` when it is set and came out empty; `undefined` when it is left out. */
      const read = (slot: Slot): string | null | undefined => {
        const authored = config[slot];
        if (authored === undefined) return undefined;
        const value = isExpressionEnvelopeShaped(authored)
          ? automation.evaluateValueEnvelope!(authored, variables, `${where} config.${slot}`, context)
          : authored;
        if (value == null || value === '') return null;
        if (typeof value !== 'string') {
          throw new Error(`\`${slot}\` must give a text, and it gave ${Array.isArray(value) ? 'a list' : `a value of type ${typeof value}`}.`);
        }
        return value.trim() === '' ? null : value;
      };

      try {
        const to = read('to');
        if (!to) throw new Error('`to` came out empty, so there is nobody to hand the approval to. Nothing was reassigned.');
        const record = (variables.get('$record') ?? context?.record) as { id?: unknown } | undefined;
        const recordId = config.recordId === undefined ? record?.id : read('recordId');
        const object = config.objectName ?? context?.object;
        if (!object || recordId == null || recordId === '') {
          throw new Error('there is no record to look for a waiting approval on. Set `objectName` and `recordId`.');
        }
        const outcome = await service.reassignWaiting({
          object: String(object), recordId: String(recordId), to, from: read('from'), comment: read('comment') ?? undefined,
        }, identity);
        return { success: true, output: { ...outcome } };
      } catch (err) {
        return { success: false, error: `${where}: ${(err as Error)?.message ?? String(err)}` };
      }
    },
  });
}
