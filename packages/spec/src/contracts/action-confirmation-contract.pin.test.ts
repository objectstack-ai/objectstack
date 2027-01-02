// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#16293] The action-confirmation contract, pinned where a grep can find it.
 *
 * The contract landed with no test naming any of its symbols: `git grep -l`
 * over test files returned ZERO for `AI_ACTION_CONFIRMATION_MEMBER`,
 * `AIActionConfirmation`, `ActionConfirmationRequiredDetails` and
 * `ACTION_CONFIRMATION_REQUIRED`, while the same grep over non-test files lit
 * for each of them. A contract nothing asserts is a contract the next edit can
 * change without telling anyone — and this one is a SAFETY contract, so the
 * failure mode is silent.
 *
 * ## What is pinned, and what is deliberately NOT
 *
 * Pinned: that the refusal code is admitted by the closed `ErrorCode` union,
 * that the ledger registers it under the package that owns the action doors
 * and under exactly one second emitter, the MCP `delete_record` tool's gate,
 * that it is not a synonym of a standard-catalog member (which is the whole
 * argument for registering it rather than answering `PRECONDITION_REQUIRED`),
 * and that `ActionConfirmationRequiredDetails.confirmationMember` is typed to
 * the CONSTANT rather than to `string` — the property that lets a client read
 * the member's spelling off a refusal instead of hard-coding it.
 *
 * NOT pinned: any refusal behaviour. The runtime door that performs it lands
 * in #15942 and is not in this tree, so a behavioural assertion here would
 * either be a stub asserting itself or a green test standing in for an absent
 * gate. This file asserts the CONTRACT half, which is the half that exists.
 *
 * ## Why every leg carries a lit control
 *
 * Each assertion below is paired with one that must go the OTHER way on the
 * same call. A zero from `standardSynonymOf` proves nothing unless the same
 * function answers non-undefined for a code that really is a synonym; an
 * `accepts` case proves nothing unless a near-miss of the same string is
 * rejected by the same parser. The `@ts-expect-error` legs are the compile
 * half of that discipline: an unused directive is itself a `tsc` error
 * (TS2578) under `packages/spec`'s test-layer program, so a leg that stops
 * detecting anything turns the type-check red rather than passing quietly.
 */

import { describe, it, expect } from 'vitest';

import {
  ERROR_CODE_LEDGER,
  ErrorCode,
  standardSynonymOf,
} from '../api/error-code-ledger.zod';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ACTION_CONFIRMATION_REFUSAL_REASONS,
  ACTION_CONFIRMATION_SERVICE,
  AI_ACTION_CONFIRMATION_CAPABILITY,
  AI_ACTION_CONFIRMATION_MEMBER,
  SINGLE_DELETE_CONFIRMATION_WINDOW,
  type AIActionConfirmation,
  type ActionConfirmationHandOff,
  type ActionConfirmationPending,
  type ConfirmationHandOff,
  type ActionConfirmationRefusalReason,
  type ActionConfirmationRequiredDetails,
  type IActionConfirmationService,
  type PendingActionRow,
} from './ai-service';

/** The refusal code the contract names. */
const CODE = 'ACTION_CONFIRMATION_REQUIRED';
/** The package that owns both AI-facing action doors, and so owns the code. */
const OWNER = '@objectstack/runtime';
/**
 * The one second EMITTER (provenance, not identity): the MCP `delete_record`
 * tool's gate stamps the same code on a record delete without the member.
 */
const SECOND_EMITTER = '@objectstack/mcp';

/** Identity helpers, so a rejected shape errors on the argument's own line. */
const asDetails = (d: ActionConfirmationRequiredDetails) => d;
const asConfirmation = (c: AIActionConfirmation) => c;

describe('action-confirmation contract — an unconfirmed gated action is refused', () => {
  it('the refusal code is ADMITTED by the closed `ErrorCode` union', () => {
    expect(ErrorCode.parse(CODE)).toBe(CODE);
    // Control: the union is closed, so a one-character near-miss is refused.
    // Without this, `parse` returning the input proves only that it is a
    // string.
    expect(ErrorCode.safeParse('ACTION_CONFIRMATION_REQUIRE').success).toBe(false);
  });

  it('the ledger registers it under the package that owns the action doors, and under its one second emitter', () => {
    expect(ERROR_CODE_LEDGER[OWNER]).toContain(CODE);
    // Control: the row is not merely somewhere in the ledger. If the code
    // moved owners, the assertion above would still pass under a `flat()`.
    // The one other package listing it is the MCP `delete_record` gate's; a
    // further emitter is a new door, and moving this pin is how it says so.
    const otherOwners = Object.entries(ERROR_CODE_LEDGER)
      .filter(([pkg]) => pkg !== OWNER)
      .filter(([, codes]) => (codes as readonly string[]).includes(CODE))
      .map(([pkg]) => pkg);
    expect(otherOwners).toEqual([SECOND_EMITTER]);
  });

  it('it is NOT a synonym of a standard-catalog member', () => {
    // The argument for registering a code instead of answering the standard
    // `PRECONDITION_REQUIRED`: this one says WHICH precondition. If the
    // detector ever reads it as a synonym, the row needs a recorded waiver
    // and the ledger's own admission test goes red — this states the intent.
    expect(standardSynonymOf(CODE)).toBeUndefined();
    // Controls: the same detector, lit, on codes that ARE synonyms.
    expect(standardSynonymOf('CONFLICT')).toBe('RESOURCE_CONFLICT');
    expect(standardSynonymOf('FORBIDDEN')).toBe('PERMISSION_DENIED');
  });

  it('the member spelling is one exported constant, not a per-door string', () => {
    expect(AI_ACTION_CONFIRMATION_MEMBER).toBe('confirm');
  });

  it('`confirmationMember` is typed to the CONSTANT, not to `string`', () => {
    // The refusal echoes the member so a client builds the retry off the
    // response. Typed as `string` that echo is unverifiable; typed as
    // `typeof AI_ACTION_CONFIRMATION_MEMBER` a refusal that names anything
    // else does not compile.
    const details = asDetails({
      actionName: 'archive_account',
      objectName: 'account',
      confirmationMember: AI_ACTION_CONFIRMATION_MEMBER,
    });
    expect(details.confirmationMember).toBe(AI_ACTION_CONFIRMATION_MEMBER);

    const mismatched = asDetails({
      actionName: 'archive_account',
      // @ts-expect-error — the member is pinned to the constant's literal type; a
      // plausible near-miss is a compile error, which is the point of the type.
      confirmationMember: 'confirmed',
    });
    expect(String(mismatched.confirmationMember)).toBe('confirmed');
  });

  it('the confirmation member is a BOOLEAN — a truthy string is not an attestation', () => {
    expect(asConfirmation({ confirm: true }).confirm).toBe(true);
    // Absent is legal: the member is required only on declared-gated actions.
    expect(asConfirmation({}).confirm).toBeUndefined();

    const stringy = asConfirmation({
      // @ts-expect-error — a transport artefact, not a decision; the contract
      // admits only the boolean.
      confirm: 'true',
    });
    expect(String(stringy.confirm)).toBe('true');
  });
});

/**
 * The amended contract: a person confirms a declared-gated action, through
 * MCP elicitation when the client can be asked and through a hand-off to the
 * host's pending-confirmation service otherwise, refused only when the host
 * has none; the caller's own `confirm` never counts (ruling
 * 「3826 照建议（征询版）」, objectstack-ai/cloud#3826 item 6, as amended on
 * the card).
 *
 * Pinned here: the capability's spelling, the service slot the hand-off seam
 * is registered under, the CLOSED refusal-reason set (a
 * hand-off is not in it), that `details.reason` is typed to it and stays
 * optional while the member gates still answer without it, the pending
 * answer's discriminant and the hand-off seam's shape (a `resume_run` call
 * carries its run), that the amendment adds
 * no second refusal code, and that the contract's own text names every reason,
 * every answer and the three steps, so the types and the prose cannot drift
 * apart. Also pinned: that the rule binds every AI door, the in-app assistant
 * included, which keeps its own channel under the same three points (who
 * decides, which credential, as whom it runs; #33689 Q1 ruled B). NOT pinned: any door behaviour, which the implementing change lands
 * and pins.
 */
describe('action-confirmation contract, as amended: a person confirms, elicited or handed off', () => {
  const HERE = dirname(fileURLToPath(import.meta.url));
  const CONTRACT_SOURCE = join(HERE, 'ai-service.ts');

  /** The capability constant's docblock, comment gutters folded into spaces. */
  /** The pending-confirmation service's docblock, comment gutters folded into spaces. */
  function serviceProse(): string {
    const source = readFileSync(CONTRACT_SOURCE, 'utf8');
    const at = source.indexOf('export interface IActionConfirmationService {');
    expect(at, '`IActionConfirmationService` moved — re-anchor this pin').toBeGreaterThan(-1);
    const open = source.lastIndexOf('/**', at);
    return source.slice(open, at).replace(/\n\s*\*\s?/g, ' ').replace(/\s+/g, ' ');
  }

  function capabilityProse(): string {
    const source = readFileSync(CONTRACT_SOURCE, 'utf8');
    const at = source.indexOf('export const AI_ACTION_CONFIRMATION_CAPABILITY');
    expect(at, '`AI_ACTION_CONFIRMATION_CAPABILITY` moved — re-anchor this pin').toBeGreaterThan(-1);
    const open = source.lastIndexOf('/**', at);
    return source.slice(open, at).replace(/\n\s*\*\s?/g, ' ').replace(/\s+/g, ' ');
  }

  it('the capability is MCP\'s own spelling, one exported constant', () => {
    expect(AI_ACTION_CONFIRMATION_CAPABILITY).toBe('elicitation');
    // Control: it is not the member; the two travel on different channels.
    expect(AI_ACTION_CONFIRMATION_CAPABILITY).not.toBe(AI_ACTION_CONFIRMATION_MEMBER);
  });

  it('the hand-off seam has ONE service slot a door and a host agree on', () => {
    expect(ACTION_CONFIRMATION_SERVICE).toBe('ai.actionConfirmation');
    // Step 3 turns on that slot, by name, and on nothing else.
    expect(capabilityProse()).toContain(
      '**Refuse**, only when the host registers no service under {@link ACTION_CONFIRMATION_SERVICE}',
    );
  });

  it('the refusal reasons are a CLOSED set of exactly five', () => {
    expect([...ACTION_CONFIRMATION_REFUSAL_REASONS]).toEqual([
      'declined',
      'cancelled',
      'timed_out',
      'no_confirmation_service',
      'service_account',
    ]);
    // Controls: an accepted elicitation and a hand-off are not refusals, and a
    // client that cannot elicit is handed off rather than refused for that.
    const reasons = ACTION_CONFIRMATION_REFUSAL_REASONS as readonly string[];
    for (const notARefusal of ['accepted', 'pending_confirmation', 'elicitation_unsupported']) {
      expect(reasons.includes(notARefusal), `${notARefusal} must not be a refusal reason`).toBe(false);
    }
  });

  it('`details.reason` is typed to the closed set, and optional', () => {
    const declined = asDetails({
      actionName: 'archive_account',
      objectName: 'account',
      confirmationMember: AI_ACTION_CONFIRMATION_MEMBER,
      reason: 'declined',
    });
    expect(declined.reason).toBe('declined');
    // Optional: a member gate (the MCP delete tools, a door before the
    // implementing change) still answers without it.
    const memberGate = asDetails({ actionName: 'delete_record', confirmationMember: AI_ACTION_CONFIRMATION_MEMBER });
    expect(memberGate.reason).toBeUndefined();

    const nearMiss = asDetails({
      actionName: 'archive_account',
      confirmationMember: AI_ACTION_CONFIRMATION_MEMBER,
      // @ts-expect-error — not a reason the contract names; the set is closed.
      reason: 'denied',
    });
    expect(String(nearMiss.reason)).toBe('denied');
    const reason: ActionConfirmationRefusalReason = 'timed_out';
    expect(ACTION_CONFIRMATION_REFUSAL_REASONS).toContain(reason);
  });

  it('a hand-off answers with the pending discriminant, through an optional host seam', async () => {
    const pending: ActionConfirmationPending = {
      status: 'pending_confirmation',
      pendingId: 'pc_1',
      message: 'A confirmation was sent to you.',
      actionName: 'archive_account',
      objectName: 'account',
    };
    expect(pending.status).toBe('pending_confirmation');
    const wrongStatus: ActionConfirmationPending = {
      // @ts-expect-error — the discriminant is one literal; the in-app door's
      // retired `pending_approval` answer is not this answer.
      status: 'pending_approval',
      pendingId: 'pc_1',
      message: 'm',
      actionName: 'archive_account',
    };
    expect(String(wrongStatus.status)).toBe('pending_approval');

    const handOff: ActionConfirmationHandOff = {
      actionName: 'archive_account', objectName: 'account', recordId: 'a1', params: {}, door: 'mcp',
    };
    // A `resume_run` hand-off carries the parked run and the screen's values,
    // so approving it resumes THAT run rather than starting a new one.
    const resumeHandOff: ActionConfirmationHandOff = {
      actionName: 'approve_discount', params: {}, door: 'mcp',
      // The screen and its one showing bind the approval; both are optional.
      run: { runId: 'run_7', values: { discount: 12 }, screenNodeId: 'screen_1', screenVisitId: '9f2c' },
    };
    const unboundHandOff: ActionConfirmationHandOff = {
      actionName: 'approve_discount', params: {}, door: 'mcp', run: { runId: 'run_7', values: {} },
    };
    expect([resumeHandOff.run?.screenVisitId, unboundHandOff.run?.screenVisitId]).toEqual(['9f2c', undefined]);
    const runWithoutValues: ActionConfirmationHandOff = {
      actionName: 'approve_discount', params: {}, door: 'mcp',
      // @ts-expect-error — the run leg carries the values it resumes with.
      run: { runId: 'run_7' },
    };
    expect(runWithoutValues.run?.runId).toBe('run_7');
    const service: IActionConfirmationService = {
      submit: async (h) => ({ pendingId: h.kind === 'record_delete' ? 'pd' : h.run ? `pc_resume_${h.run.runId}` : `pc_${h.actionName}` }),
      list: async () => [],
      get: async () => null,
      approve: async () => ({ status: 'executed' }),
      reject: async () => undefined,
    };
    await expect(service.submit(handOff, {} as never)).resolves.toEqual({ pendingId: 'pc_archive_account' });
    // How an MCP hand-off becomes the row `list` and `get` answer: the door's
    // own tool, its input as JSON, and the empty string for an object-less
    // action. The row's required members always have a value.
    const objectLess: ActionConfirmationHandOff = { actionName: 'rebuild_index', params: {}, door: 'mcp' };
    const row: PendingActionRow = {
      id: 'pc_rebuild_index',
      object_name: objectLess.objectName ?? '',
      action_name: objectLess.actionName,
      tool_name: objectLess.run ? 'resume_run' : 'run_action',
      tool_input: JSON.stringify({ actionName: objectLess.actionName, params: objectLess.params }),
      status: 'pending',
      proposed_at: '2026-11-28T00:00:00Z',
    };
    expect([row.tool_name, row.object_name]).toEqual(['run_action', '']);
    const mapping = serviceProse();
    expect(mapping, 'the contract no longer says what an MCP item names as its tool').toMatch(
      /on an MCP item the door's own tool, `run_action`, or `resume_run` when the hand-off carries a run/,
    );
    expect(mapping, 'the contract no longer says where the record and the run go').toMatch(
      /So the record, the namespace and the run ride in `tool_input`, and the row has no column of its own for them/,
    );
    expect(mapping, 'the contract no longer says which run members a `resume_run` item stores').toMatch(
      /on a `resume_run` item the run's `runId`, `values`, `screenNodeId` and `screenVisitId`/,
    );
    expect(mapping, 'the contract no longer tells the host to pass back the screen and its showing').toMatch(
      /`run\.screenNodeId`, as `screenNodeId`, and `run\.screenVisitId`, as `screenVisitId`/,
    );
    expect(mapping, 'the contract no longer says what an object-less action stores as its object').toMatch(
      /and the empty string for an action that runs on no object/,
    );
    await expect(service.submit(resumeHandOff, {} as never)).resolves.toEqual({ pendingId: 'pc_resume_run_7' });
  });

  it('[#48181] the hand-off takes a record delete, and a service says that it does', () => {
    const records = [{ id: 'r1', version: '2027-01-02T03:04:05.678Z', name: 'Acme' }, { id: 'r2' }];
    const handOff: ConfirmationHandOff = { kind: 'record_delete', toolName: 'delete_records', objectName: 'crm_account', records, more: true, matched: 250, permanent: false, door: 'mcp' };
    // The arms tell themselves apart by `kind`; an action's may leave it out, as every hand-off did.
    const action: ConfirmationHandOff = { actionName: 'close', params: {}, door: 'mcp' } as ActionConfirmationHandOff;
    expect([handOff, action].map((h) => (h.kind === 'record_delete' ? h.records.length : h.actionName))).toEqual([2, 'close']);

    const submit: IActionConfirmationService['submit'] = async () => ({ pendingId: 'p' });
    const before: Pick<IActionConfirmationService, 'submit' | 'accepts'> = { submit };
    const after: Pick<IActionConfirmationService, 'submit' | 'accepts'> = { submit, accepts: ['record_delete'] };
    expect([before.accepts?.includes('record_delete') ?? false, after.accepts?.includes('record_delete')]).toEqual([false, true]);
    // @ts-expect-error every service takes actions: `action` is no value here.
    const wrong: IActionConfirmationService['accepts'] = ['action'];
    expect(wrong).toHaveLength(1);

    expect(SINGLE_DELETE_CONFIRMATION_WINDOW).toEqual({ deletes: 5, minutes: 10 });
  });

  it('the amendment keeps ONE refusal code: no second code is registered for it', () => {
    const all = Object.values(ERROR_CODE_LEDGER).flat() as string[];
    expect(all).toContain(CODE);
    // Every reason rides `details.reason` under the one registered code.
    expect(all.filter((code) => /ELICIT|CONFIRMATION_(DECLINED|CANCELLED|TIMED_OUT|UNSUPPORTED)/.test(code))).toEqual([]);
  });

  it('the contract text names every reason and every elicitation answer', () => {
    const prose = capabilityProse();
    expect(prose.length, 'the capability docblock read empty').toBeGreaterThan(3000);
    for (const reason of ACTION_CONFIRMATION_REFUSAL_REASONS) {
      expect(prose, `the contract no longer states the \`${reason}\` case`).toContain(`\`${reason}\``);
    }
    for (const answer of ['`accept`', '`decline`', '`cancel`', 'timed out', 'then approved in the app', 'then rejected in the app']) {
      expect(prose, `the contract no longer says what ${answer} does`).toContain(answer);
    }
    for (const step of ['**Elicit**', '**Hand off**', '**Refuse**, only when the host registers no service']) {
      expect(prose, `the contract dropped the step ${step}`).toContain(step);
    }
    expect(prose, 'the approve and reject doors no longer take only a person\'s signed-in session').toMatch(
      /approve and reject doors of the pending-confirmation service take a person's signed-in session to the app and nothing else/,
    );
    expect(prose, 'the contract dropped the AI-identity refusal on the approve and reject doors').toMatch(/They refuse an AI identity/);
    expect(prose, 'the approve and reject doors no longer refuse a credential that resolves to the person').toMatch(
      /also refuse an API key, a delegated or OAuth token and any other service credential, whoever it resolves to/,
    );
    expect(prose, 'the contract no longer says who decides a pending item').toMatch(
      /The person who approves or rejects is the person the call ran as .*and nobody else/,
    );
    expect(prose, 'the contract no longer leaves lapse and outcome delivery to the host').toMatch(
      /When a pending item lapses, and how the caller learns its outcome, are the host's to define and outside this contract/,
    );
    expect(prose, 'approving a handed-off resume_run no longer resumes the parked run').toMatch(
      /approving it resumes THAT parked run with the values the call carried, as the approver, who must be the run's owner as today; it never starts a new run/,
    );
    expect(prose, 'the contract dropped the re-check at approval').toMatch(/every gate and permission re-checked/);
    expect(prose, 'the contract dropped the trust bound of an elicited answer').toMatch(/proves that the CLIENT answered, not that a person did/);
    expect(prose, 'the contract dropped the trust bound of an approved hand-off').toMatch(
      /An approval of a hand-off proves that a signed-in session to the app answered, not that a person did/,
    );
    expect(prose, 'the contract claims a hand-off proves a person again').not.toMatch(/is the stronger of the two/);
    expect(prose, 'the contract claims a refused call read nothing again').not.toMatch(/no record was read/);
    expect(prose, 'the contract dropped "the caller\'s `confirm` never counts"').toMatch(/The caller's `confirm` never counts/);
    expect(prose, 'the contract dropped the unchanged AI service account rule').toMatch(
      /An AI service account: unchanged\*\* \(ADR-0151 D3 rule 3\)/,
    );
    expect(prose, 'the refusal for a host without the pending-confirmation service no longer names the remedy').toMatch(
      /use a client that supports confirmation, or to perform the action in the app/,
    );
  });

  it('the rule binds EVERY AI door, the in-app assistant included, through the one channel', () => {
    // #33689 Q1, ruled B (record 6893484458, 「B 同一规则，两套流程暂留」): one
    // rule for every AI door. #33806, ruled A (record 7237978621): the in-app
    // queue is merged into the pending-confirmation service.
    const prose = capabilityProse();
    expect(prose, 'rule 1 no longer covers every AI door').toMatch(
      /through EVERY AI door that starts one: the MCP `run_action` tool, the MCP `resume_run` tool for the candidate action it would run, and the in-app assistant's action tools/,
    );
    // Control: the MCP-only reading of rule 1 is gone, not merely joined.
    expect(prose, 'rule 1 reads as MCP-only again').not.toMatch(
      /through an AI door: the MCP `run_action` tool, and the MCP `resume_run` tool for the candidate action it would run\. Every caller/,
    );
    expect(prose, 'the in-app door lost its section').toContain('## The in-app assistant door: the same rule, the same channel');
    expect(prose, 'the in-app door no longer hands off to the one service').toMatch(
      /The in-app assistant asks through that service: the call is handed off \(\{@link IActionConfirmationService\.submit\}, with `door: 'assistant'`/,
    );
    expect(prose, 'the in-app door no longer answers the one pending literal').toMatch(
      /the tool answers the model \{@link ActionConfirmationPending\} \(`pending_confirmation` and the item's `pendingId`\)/,
    );
    expect(prose, 'the in-app door no longer withholds a declared-gated action when its channel is not wired').toMatch(
      /When that channel is not wired .* the door does not offer a declared-gated action as a tool at all/,
    );
    expect(prose, 'the in-app door no longer limits the decision to the person the call ran as').toMatch(
      /\*\*Who decides\.\*\* Only the person the call ran as .* approves or rejects the item\. Holding `ai:approve`, or any other permission, does not let another user decide it\./,
    );
    expect(prose, 'the second-person path is no longer the existing held outcome').toMatch(
      /A host that wants a second person to approve the write uses the existing `held` outcome/,
    );
    expect(prose, 'the in-app deciding doors no longer take only a signed-in session').toMatch(
      /\*\*Which credential\.\*\* The approve and reject doors take a person's signed-in session to the app and nothing else/,
    );
    expect(prose, 'the in-app deciding doors no longer refuse a credential or an AI identity').toMatch(
      /an API key, a delegated or OAuth token and any other service credential are refused, whoever it resolves to, and so is an AI identity/,
    );
    expect(prose, 'an approved in-app item no longer runs as the person with every gate re-checked').toMatch(
      /\*\*As whom it runs\.\*\* An approved item runs as that person, never as a synthetic AI principal, through the same admitted sequence as any action call, every gate and permission re-checked/,
    );
    expect(prose, 'the in-app door no longer says the model\'s own confirmation does not count').toMatch(
      /Neither the model's own confirmation nor the caller's `confirm` counts/,
    );
    expect(prose, 'the three points no longer bind every in-app queued item, whichever trigger queued it').toMatch(
      /The three points bind EVERY item the in-app door hands off, whichever trigger gated it: an action declaring `ai\.requiresConfirmation: true`, or one the destructive heuristic gates/,
    );
    expect(prose, 'the contract no longer says why the service has one decider rule').toMatch(
      /A pending item does not record why it was gated, and the service has one decider rule/,
    );
    // Control: the MCP doors' reach is still the DECLARED flag alone; the
    // in-app queue's wider reach must not leak into rule 1.
    expect(prose, 'rule 1 lost its DECLARED-flag predicate').toMatch(
      /`ai\.requiresConfirmation: true` \(the DECLARED flag, never the listing heuristic;/,
    );
    expect(prose, 'rule 1 sends the in-app door down its own channel again').toMatch(
      /Every door hands off to the same pending-confirmation service: rules 2 to 4 below are how the MCP doors ask, and the in-app door never elicits/,
    );
    // Control: the two-channel sentence of rule 1 is gone, not merely joined.
    expect(prose, 'rule 1 still says the in-app door asks through its own channel').not.toMatch(/asks through its own channel/);
    expect(prose, 'the bounds no longer name one service for every AI door').toMatch(
      /Every AI door hands off to one pending-confirmation service/,
    );
    // Control: the two-seam reading is gone, not merely joined.
    expect(prose, 'the contract claims two seams again').not.toMatch(/stay two seams/);
    expect(prose, 'a stored pending_approval answer is no longer read by the one recogniser').toMatch(
      /reads it through the SAME recogniser that reads \{@link ActionConfirmationPending\}, taking `pendingActionId` as the `pendingId`; ⛔ there is no second reader of the retired literal/,
    );
    expect(prose, 'the merge no longer states its FROM half').toMatch(
      /A host whose in-app door still records on its own queue and answers `pending_approval` runs the FROM half of that breaking note/,
    );
    expect(prose, 'the FROM half of the in-app door is no longer stated').toMatch(
      /The in-app door likewise runs ADR-0011's queue as documented until its implementing change ships: any holder of `ai:approve` may decide an item/,
    );
  });
});
