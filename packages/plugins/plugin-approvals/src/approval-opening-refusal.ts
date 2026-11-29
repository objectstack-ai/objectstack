/**
 * The sentence an approval's first request is refused with when the opening
 * check (ADR-0162 Execution item 7, #37766 slice B) finds a gap: one lead
 * naming the record, then one sentence per gap naming the flow, step, object,
 * field and what is missing — in the run's locale, from the plugin's own
 * catalog (`translations/messages.ts`), falling back to `en`. The same
 * sentences report the gaps where a flow or an object is published (#37766,
 * N45), under a lead that names the published item.
 */

import { interpolate } from './approval-notification-text.js';
import type { OpeningGap } from './approval-opening-check.js';
import { approvalMessages, type ApprovalMessageId } from './translations/messages.js';

type Pack = (typeof approvalMessages)[keyof typeof approvalMessages];

const GAP_SENTENCE: Readonly<Record<OpeningGap['kind'], ApprovalMessageId>> = {
  no_pending_option: 'approvalOpeningNoPendingOption',
  closes_in_flight: 'approvalOpeningClosesInFlight',
  state_machine_no_pending: 'approvalOpeningStateMachine',
  readonly_when: 'approvalOpeningReadonlyWhen',
  option_visible_when: 'approvalOpeningOptionVisibleWhen',
  other_field: 'approvalOpeningOtherField',
  no_field: 'approvalOpeningNoField',
  pause_between_steps: 'approvalOpeningPause',
  map_with_approval: 'approvalOpeningMapApproval',
  unreadable_flow: 'approvalOpeningUnreadableFlow',
  no_job_service: 'approvalOpeningNoJobService',
};

/**
 * The catalog pack for `locale`: the exact tag; else `zh-Hant` for a
 * Traditional Chinese tag (`zh-TW`, `zh-HK`, `zh-MO`); else the first pack of
 * the same language; else `en`.
 */
export function openingRefusalPack(locale: string | undefined): Pack {
  const packs = approvalMessages as Readonly<Record<string, Pack>>;
  if (!locale) return approvalMessages.en;
  const wanted = locale.replace(/_/g, '-').toLowerCase();
  const tags = Object.keys(packs);
  const exact = tags.find((t) => t.toLowerCase() === wanted);
  if (exact) return packs[exact]!;
  if (/^zh-(hant|tw|hk|mo)\b/.test(wanted) && packs['zh-Hant']) return packs['zh-Hant']!;
  const language = wanted.split('-')[0];
  const same = tags.find((t) => t.toLowerCase().split('-')[0] === language);
  return same ? packs[same]! : approvalMessages.en;
}

/** One sentence per gap, in `pack`. */
function gapSentences(gaps: readonly OpeningGap[], pack: Pack): string[] {
  return gaps.map((gap) => {
    const { kind, ...params } = gap;
    return interpolate(pack[GAP_SENTENCE[kind]], params as Record<string, string>);
  });
}

/** The refusal text for `gaps`, on the record `subject`, in `locale`. */
export function openingRefusalText(
  gaps: readonly OpeningGap[],
  subject: { object: string; record: string },
  locale?: string,
): string {
  const pack = openingRefusalPack(locale);
  const lead = interpolate(pack.approvalOpeningRefusedLead, { object: subject.object, record: subject.record });
  return [lead, ...gapSentences(gaps, pack)].join(' ');
}

/**
 * [#37766, N45] The refusal text for `gaps` found where the metadata item
 * `subject` is published: a lead naming the item, then the same sentence per
 * gap as {@link openingRefusalText}, in `locale`.
 */
export function publishRefusalText(
  gaps: readonly OpeningGap[],
  subject: { type: string; name: string },
  locale?: string,
): string {
  const pack = openingRefusalPack(locale);
  const lead = interpolate(pack.approvalPublishRefusedLead, { type: subject.type, name: subject.name });
  return [lead, ...gapSentences(gaps, pack)].join(' ');
}
