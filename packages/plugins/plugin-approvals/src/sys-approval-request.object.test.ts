// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Contract test for the server-declared decision actions on
 * `sys_approval_request` (objectui#2678 P2-4 / retire-hardcoded-buttons).
 *
 * The console's generic action runtime renders + executes these wherever the
 * object is surfaced (the approvals inbox included), so the inbox no longer
 * hand-writes a button per capability. That only holds if the declared set
 * stays faithful to the REST routes it targets and to the who-can-act gating.
 * This pins both:
 *
 *   • every `type:'api'` target resolves `{id}` and points at a route that the
 *     REST server actually registers (approve/reject/reassign/recall/remind/
 *     request-info/revise/resubmit/comment) — a typo'd verb would 404 silently
 *     in the UI;
 *   • submitter levers (remind/recall/resubmit) gate on the server-computed
 *     `record.viewer.is_submitter`, so a plain non-submitter never sees them.
 *     `recall` additionally ORs in the #3424 admin override (#12716) — an
 *     override admin is therefore the one non-submitter who does see it, and
 *     is a caller `ApprovalService.recall` already authorises.
 */

import { describe, it, expect } from 'vitest';
import { templateSlotSource } from '@objectstack/spec/automation';
import { isAiReadExposed } from '@objectstack/spec/data';
import { ActionParamSchema, validateActionParams, type ResolvedActionParam } from '@objectstack/spec/ui';
import { SysApprovalRequest } from './sys-approval-request.object.js';
import { SysApprovalAction } from './sys-approval-action.object.js';

const actions = (SysApprovalRequest as any).actions as any[];
const byName = (n: string) => actions.find((a) => a.name === n);
/** `ObjectSchema.create` normalizes `visible` strings into a
 *  `{ dialect: 'cel', source }` envelope — read the source for substring asserts. */
const vis = (n: string): string => {
  const v = byName(n).visible;
  return typeof v === 'string' ? v : String(v?.source ?? '');
};

/** Verbs the REST server registers under `/api/v1/approvals/requests/:id/*`. */
const ROUTE_VERBS = new Set([
  'approve', 'reject', 'reassign', 'recall', 'remind', 'request-info', 'revise', 'resubmit', 'comment',
]);

describe('sys_approval_request declared actions', () => {
  it('declares the full decision + continuity set, and the thread reply', () => {
    expect(actions.map((a) => a.name).sort()).toEqual(
      [
        'approval_approve',
        'approval_comment',
        'approval_recall',
        'approval_reassign',
        'approval_reject',
        'approval_remind',
        'approval_request_info',
        'approval_resubmit',
        'approval_send_back',
      ].sort(),
    );
  });

  it('every api target points at a registered approvals route verb and injects {id}', () => {
    for (const a of actions) {
      expect(a.type).toBe('api');
      expect(a.method).toBe('POST');
      const m = /^\/api\/v1\/approvals\/requests\/\{id\}\/([a-z-]+)$/.exec(a.target);
      expect(m, `${a.name} target ${a.target}`).not.toBeNull();
      expect(ROUTE_VERBS.has(m![1]), `${a.name} → ${m![1]}`).toBe(true);
      expect(a.refreshAfter).toBe(true);
    }
  });

  it('gates on the server-computed viewer block (#3310): approver actions on can_act, submitter levers on is_submitter', () => {
    for (const name of ['approval_remind', 'approval_recall', 'approval_resubmit']) {
      expect(vis(name)).toContain('record.viewer.is_submitter');
      expect(vis(name)).not.toContain('can_act');
    }
    for (const name of ['approval_approve', 'approval_reject', 'approval_request_info', 'approval_reassign']) {
      expect(vis(name)).toContain('record.viewer.can_act');
      // who-can-act is server-derived, never a client identity guess
      expect(vis(name)).not.toContain('ctx.user.id');
      expect(vis(name)).not.toContain('is_submitter');
    }
    // [#42272] Send back reads `can_send_back`: `can_act` on a step whose flow
    // the send-back door accepts, computed by the server like `can_act`.
    expect(vis('approval_send_back')).toContain('record.viewer.can_send_back');
    expect(vis('approval_send_back')).not.toContain('ctx.user.id');
    expect(vis('approval_send_back')).not.toContain('is_submitter');
  });

  it('the levers the admin override covers OR it in (#3424, +recall #12716) so a stuck request is recoverable', () => {
    // approve / reject / reassign / recall additionally show for a
    // platform/tenant admin (`record.viewer.can_override`) so an approval routed
    // to an unstaffed position — otherwise undecidable, locking the record
    // forever — can be rescued in-product. Recall joined the set in #12716: the
    // service has admitted the override caller on that endpoint since #3424
    // (`isOverrideActor`'s doc block names recall as one of the four levers),
    // and it is the only one that RELEASES the record without recording a
    // decision on someone else's behalf. The secondary approver levers and the
    // remaining submitter levers stay slot-only.
    for (const name of ['approval_approve', 'approval_reject', 'approval_reassign', 'approval_recall']) {
      expect(vis(name)).toContain('record.viewer.can_override');
    }
    for (const name of ['approval_send_back', 'approval_request_info', 'approval_remind', 'approval_resubmit', 'approval_comment']) {
      expect(vis(name)).not.toContain('can_override');
    }

    // Exhaustive, so a FIFTH lever cannot quietly join the override set without
    // this pin moving: the two loops above only constrain the names they name.
    expect(
      actions.filter((a) => vis(a.name).includes('can_override')).map((a) => a.name).sort(),
      'exactly these levers OR in the #3424 override',
    ).toEqual(['approval_approve', 'approval_reassign', 'approval_recall', 'approval_reject']);

    // ONE spelling of the arm, not three. This file has a spelling-drift history,
    // and another wording of the same idea is its own defect — `toContain` on
    // the whole arm (leading ` || ` included) is what makes drift fail here
    // rather than in review.
    const OVERRIDE_ARM =
      ' || has(record.viewer) && has(record.viewer.can_override) && record.viewer.can_override == true';
    for (const name of ['approval_reject', 'approval_reassign', 'approval_recall']) {
      expect(vis(name), `${name} must spell the override arm exactly as its siblings do`)
        .toContain(OVERRIDE_ARM);
    }
    // [Maintainer ruling 2026-11-17, option B] Approve's override arm reads the
    // flag that excludes the viewer's own request, which the override never
    // approves, and never the bare `can_override`.
    expect(vis('approval_approve')).toContain(
      ' || has(record.viewer) && has(record.viewer.can_override_approve) && record.viewer.can_override_approve == true',
    );
    expect(vis('approval_approve')).not.toContain(OVERRIDE_ARM);
  });

  it('recall stays available while a returned request is still the submitter\'s to abandon', () => {
    expect(vis('approval_recall')).toContain('record.status == "returned"');
  });

  // ── One decision, one dialog (#7278) ──────────────────────────────
  // The console action runner chains confirm THEN param collection, both
  // awaited, so an action declaring `confirmText` *and* `params` shows two
  // sequential dialogs for a single decision — and the first one already reads
  // as "the action ran". The maintainer's 2026-08-10 ruling on #7278: carry the
  // confirm question in the action's top-level `description` (#7367), which the
  // param dialog renders under its title, and drop `confirmText`. Nothing is
  // sent until that one dialog's own Confirm.
  //
  // These pin the WORDING, not just the shape: the previous round rejected
  // dropping `confirmText` outright precisely because it would have deleted the
  // finality warning from the most irreversible surface in the product.
  it('the confirm question rides `description`, not `confirmText`, so one decision opens one dialog (#7278)', () => {
    const reject = byName('approval_reject');
    expect(reject.confirmText).toBeUndefined();
    // `description` is a `template` slot (#27948): the parsed value is the
    // envelope, so the sentence is read through the slot's one reader.
    const rejectText = templateSlotSource(reject.description);
    expect(rejectText).toBe(
      'Reject this request? A rejection is final for every approver.',
    );
    // the finality warning is the half that must survive the move
    expect(rejectText).toContain('final for every approver');

    const recall = byName('approval_recall');
    expect(recall.confirmText).toBeUndefined();
    const recallText = templateSlotSource(recall.description);
    expect(recallText).toBe(
      'Recall this request? Approvers can no longer act on it and the record is unlocked. The record may go back to the values it had before the request.',
    );
    expect(recallText).toContain('can no longer act on it');
  });

  it('no declared action pairs `confirmText` with `params` (#7278 ruling, object-wide)', () => {
    const doubled = actions
      .filter((a) => a.confirmText && Array.isArray(a.params) && a.params.length > 0)
      .map((a) => a.name);
    expect(
      doubled,
      'these actions would open a confirm dialog and then a param dialog for one decision — '
        + 'move the question to the action\'s top-level `description` (#7278). '
        + 'NB: the top-level key, never `ai.description` (the LLM-facing tool contract).',
    ).toEqual([]);
  });

  it('the confirm question is human dialog copy, never armed as an AI tool description', () => {
    // `ActionAiSchema.description` is the LLM-facing contract (min 40 chars,
    // required when `ai.exposed`) — the same name one level down. Putting the
    // question there would arm a tool description while the dialog fell back to
    // its generic line. `approval_reject` is exposed to AI since #32442 and
    // `approval_recall` since #32993, so each has a tool description — and it
    // must be its own text, never the question.
    for (const name of ['approval_reject', 'approval_recall']) {
      const a = byName(name);
      const question = templateSlotSource(a.description);
      expect(question, `${name}.description`).toMatch(/\?/);
      expect(a.ai?.description, `${name}.ai.description`).toEqual(expect.any(String));
      expect(a.ai.description, `${name}.ai.description`).not.toContain(question);
    }
  });

  it('reassign collects the new approver via a field-backed sys_user picker keyed as `to`', () => {
    const toParam = byName('approval_reassign').params.find((p: any) => p.name === 'to');
    expect(toParam).toMatchObject({ field: 'submitter_id', name: 'to', required: true });
  });

  it('request-info requires a comment; other params stay optional', () => {
    const ri = byName('approval_request_info').params.find((p: any) => p.name === 'comment');
    expect(ri.required).toBe(true);
    for (const name of ['approval_send_back', 'approval_remind', 'approval_recall', 'approval_resubmit']) {
      const c = byName(name).params.find((p: any) => p.name === 'comment');
      expect(c.required ?? false).toBe(false);
    }
  });

  it('approve/reject collect optional multi-file decision attachments', () => {
    for (const name of ['approval_approve', 'approval_reject']) {
      const att = byName(name).params.find((p: any) => p.name === 'attachments');
      expect(att, `${name}.attachments`).toMatchObject({ type: 'file', multiple: true });
      expect(att.required ?? false).toBe(false);
    }
  });

  // ── The thread reply (objectui#12045 ruling 乙) ─────────────────────
  // The reply the console drawer used to post by hand, declared so the
  // request page's decision panel carries it through the same param dialog as
  // every other lever. Its admission is pinned against the REAL service in
  // `approval-service.test.ts` ("its visible gate is the comment route's
  // admission"); this block pins the declaration itself.
  it('approval_comment posts a required comment and optional multi-file attachments to the comment route', () => {
    const reply = byName('approval_comment');
    expect(reply).toMatchObject({
      type: 'api',
      method: 'POST',
      target: '/api/v1/approvals/requests/{id}/comment',
      locations: ['record_section'],
      refreshAfter: true,
    });
    expect(reply.params.map((p: any) => [p.name, p.type, p.multiple ?? false, p.required ?? false])).toEqual([
      ['comment', 'textarea', false, true],
      ['attachments', 'file', true, false],
    ]);
  });

  it('approval_comment shows for a pending approver or for the submitter of a pending request, and no one else', () => {
    // The two admissions `ApprovalService.comment` grants: a slot holder
    // (`can_act`, pending-scoped where it is computed) or the submitter on a
    // request still pending (`is_submitter` carries no status, so the
    // predicate states it). No override arm — the route grants none.
    expect(vis('approval_comment')).toBe(
      'has(record.viewer) && has(record.viewer.can_act) && record.viewer.can_act == true'
        + ' || has(record.status) && record.status == "pending"'
        + ' && has(record.viewer) && has(record.viewer.is_submitter) && record.viewer.is_submitter == true',
    );
  });
});

/**
 * [#32442, ruling A] An approver's agent decides over MCP through the request's
 * own decide actions. The four decisions are exposed (`ai.exposed`, ADR-0011)
 * with `requiresConfirmation: true` (bucket C); every other action on the
 * object stays off the AI surface. Who may decide is not declared here: each
 * exposed action forwards to its approvals route, whose service admits only a
 * current approver, so the pin also holds that no exposed action targets
 * anything but its own decision route.
 */
describe('sys_approval_request AI exposure (#32442)', () => {
  const DECISIONS: Record<string, string> = {
    approval_approve: 'approve',
    approval_reject: 'reject',
    approval_reassign: 'reassign',
    approval_send_back: 'revise',
  };
  // [#32993] The submitter's side of the same process.
  const SUBMITTER_LEVERS: Record<string, string> = {
    approval_recall: 'recall',
    approval_resubmit: 'resubmit',
  };

  it('exposes exactly the four approver decisions and the submitter\'s recall and resubmit to AI', () => {
    const exposed = actions.filter((a) => a.ai?.exposed === true).map((a) => a.name).sort();
    expect(exposed).toEqual([...Object.keys(DECISIONS), ...Object.keys(SUBMITTER_LEVERS)].sort());
  });

  it('every exposed decision asks for the human\'s confirmation and carries its own tool description', () => {
    for (const name of Object.keys(DECISIONS)) {
      const ai = byName(name).ai;
      expect(ai.requiresConfirmation, `${name}.ai.requiresConfirmation`).toBe(true);
      expect(typeof ai.description).toBe('string');
      expect(ai.description.length, `${name}.ai.description length`).toBeGreaterThanOrEqual(40);
      expect(ai.description).toMatch(/current approver/);
      expect(ai.description).toMatch(/confirm/);
    }
  });

  it('every exposed decision forwards to its own same-origin decision route, so the service decides who may act', () => {
    for (const [name, verb] of Object.entries(DECISIONS)) {
      const a = byName(name);
      expect(a.type).toBe('api');
      expect(a.method).toBe('POST');
      expect(a.target).toBe(`/api/v1/approvals/requests/{id}/${verb}`);
    }
  });

  it('[#32993] recall and resubmit ask for the human\'s confirmation, name the submitter, and forward to their own routes', () => {
    for (const [name, verb] of Object.entries(SUBMITTER_LEVERS)) {
      const a = byName(name);
      expect(a.ai.requiresConfirmation, `${name}.ai.requiresConfirmation`).toBe(true);
      expect(a.ai.description.length, `${name}.ai.description length`).toBeGreaterThanOrEqual(40);
      expect(a.ai.description).toMatch(/submitter/);
      expect(a.ai.description).toMatch(/confirm/);
      expect(a.type).toBe('api');
      expect(a.method).toBe('POST');
      expect(a.target).toBe(`/api/v1/approvals/requests/{id}/${verb}`);
    }
  });

  it('reassign tells the agent what `to` is', () => {
    expect(byName('approval_reassign').ai.paramHints?.to?.description).toMatch(/user id/);
  });
});

describe('[#32442, ruling A] the AI read declaration', () => {
  it('sys_approval_request opts its records into the AI read tools, and the decision trail does not', () => {
    expect(SysApprovalRequest.enable?.aiReadable).toBe(true);
    expect(isAiReadExposed(SysApprovalRequest)).toBe(true);
    // Read only: the generic write methods stay closed, decisions go through
    // the decide actions.
    expect(SysApprovalRequest.enable?.apiMethods).toEqual(['get', 'list']);
    expect(isAiReadExposed(SysApprovalAction)).toBe(false);
  });
});

/**
 * A reject through `approval_reject` always carries its reason. It declares its
 * `comment` required, and the declared param contract (ADR-0104 D2) is what
 * every action door judges a call by before the target route runs: the REST
 * action door, MCP `run_action` and the console's param dialog. This runs the
 * spec's own validator over the declaration, resolved the way the runtime
 * resolves an inline param, so a missing, empty or whitespace-only reason is
 * the `required` refusal and a reason passes.
 */
describe('approval_reject requires a reason', () => {
  const resolved = (name: string): ResolvedActionParam[] =>
    byName(name).params.map((p: any) => ({
      name: p.name, type: p.type, multiple: p.multiple, required: Boolean(p.required ?? false), options: p.options,
    }));

  it('refuses a reject with no comment, an empty one or a whitespace-only one', () => {
    for (const bag of [{}, { comment: '' }, { comment: '  \n\t ' }, { comment: null }]) {
      const issues = validateActionParams(resolved('approval_reject'), bag);
      expect(issues.map((i) => [i.param, i.code]), JSON.stringify(bag)).toEqual([['comment', 'required']]);
    }
  });

  it('CONTROL: a reject with a reason passes, with or without attachments', () => {
    expect(validateActionParams(resolved('approval_reject'), { comment: 'Over budget.' })).toEqual([]);
    expect(validateActionParams(resolved('approval_reject'), { comment: 'Over budget.', attachments: ['file_a'] })).toEqual([]);
  });

  it('CONTROL: approve keeps its comment optional', () => {
    expect(validateActionParams(resolved('approval_approve'), {})).toEqual([]);
  });
});

// [Maintainer ruling 7722908200, 「D 服务端给出「不能转给谁」」] The Reassign
// picker filters on the served `viewer.reassign_refused_user_ids`: the param
// names it through `{ $record }`, the object declares the leaf it names, and
// the param parses under the spec's own param schema.
describe('approval_reassign — the picker leaves out whom the door refuses', () => {
  const reassign = () => (SysApprovalRequest.actions ?? []).find((a: any) => a.name === 'approval_reassign') as any;
  const toParam = () => (reassign()?.params ?? []).find((p: any) => p.name === 'to');

  it('the `to` param filters `id notIn` the served list, in one entry on `id`', () => {
    expect(toParam()?.lookupFilters).toEqual([
      { field: 'id', operator: 'notIn', value: { $record: 'viewer.reassign_refused_user_ids' } },
    ]);
  });

  it('the path names a leaf the object declares, as a list, on its read attachment', () => {
    const path = String(toParam()?.lookupFilters?.[0]?.value?.$record ?? '');
    const [block, leaf] = path.split('.');
    expect((SysApprovalRequest.attachedOnRead as any)?.[block]?.[leaf]).toBe('tags');
  });

  it('the param parses under ActionParamSchema, filters kept', () => {
    const r = ActionParamSchema.safeParse(toParam());
    expect(r.success, JSON.stringify((r as { error?: unknown }).error)).toBe(true);
    if (r.success) expect(r.data.lookupFilters).toEqual(toParam().lookupFilters);
  });
});
