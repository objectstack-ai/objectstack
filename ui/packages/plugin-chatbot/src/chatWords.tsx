/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * What the assistant panel says around a turn (objectstack#44828): the
 * `chatWords.*` keys of the lazy `@object-ui/i18n/namespaces/block-words`
 * namespace, read through {@link useChatWordsTranslation} only.
 */
import * as React from 'react';
import { createSafeTranslation } from '@object-ui/i18n';
import { useBlockWordsNamespace } from '@object-ui/i18n/namespaces/block-words';
import type { ToolDecisionSentence, ToolDecisionState } from './chat/types';

/**
 * The namespace's English, for a host without an `I18nProvider` and for a page
 * whose catalogues could not be fetched. Byte-identical to
 * `namespaces/block-words/en.ts`; `check:i18n-keys` holds the two together.
 */
const CHAT_WORDS_DEFAULTS: Record<string, string> = {
  'chatWords.responding': 'Assistant is responding',
  'chatWords.receiving': 'Receiving from server',
  'chatWords.elapsed': '{{state}} · {{elapsed}} elapsed',
  'chatWords.quiet': '{{state}} ({{seconds}}s with no response) · {{elapsed}} elapsed',
  'chatWords.sourcesUsed': 'Used {{count}} sources',
  'chatWords.sourcesUsed_one': 'Used {{count}} source',
  'chatWords.sourcesUsed_other': 'Used {{count}} sources',
  'chatWords.parameters': 'Parameters',
  'chatWords.notSentInPreview': 'Messages are sent only on the real page, not in this preview.',
  'chatWords.notSentInDesignMode': 'Messages aren’t sent in Design mode.',
  'chatWords.decision.submitting': 'Submitting decision…',
  'chatWords.decision.approving': 'Approving…',
  'chatWords.decision.rejecting': 'Rejecting…',
  'chatWords.decision.executed': 'Approved — action executed.',
  'chatWords.decision.rejected': 'Rejected.',
  'chatWords.decision.rejectedReason': 'Rejected: {{reason}}',
  'chatWords.decision.executionFailed': 'Action approved but execution failed.',
  'chatWords.decision.approvalFailed': 'Approval failed: HTTP {{status}}',
  'chatWords.decision.rejectionFailed': 'Rejection failed: HTTP {{status}}',
  'chatWords.decision.unexpectedStatus':
    'The server answered an unexpected status: {{status}}. Check the item before deciding again.',
  'chatWords.decision.noPendingAction': 'This call has no action waiting for a decision.',
  'chatWords.decision.failed': 'Decision failed.',
};

const useWordsTranslation = createSafeTranslation(CHAT_WORDS_DEFAULTS, 'chatWords.responding');

type Translate = ReturnType<typeof useWordsTranslation>['t'];

const unsaid: Translate = () => '';

/**
 * The panel's translator. Every word is empty until the page's language has
 * arrived, so a translated page never shows English for a moment; where the
 * language cannot be fetched the words are the English above.
 *
 * ⛔ The namespace hook runs first: it puts the words into the translator the
 * second one reads.
 */
export function useChatWordsTranslation(): { t: Translate } {
  const namespace = useBlockWordsNamespace();
  const { t } = useWordsTranslation();
  return { t: namespace.status === 'loading' ? unsaid : t };
}

/** The heading over a tool card's payload. */
export function ParametersHeading() {
  const { t } = useChatWordsTranslation();
  return <>{t('chatWords.parameters')}</>;
}

/** How many sources an answer used. */
export function SourcesUsed({ count }: { count: number }) {
  const { t } = useChatWordsTranslation();
  return <>{t('chatWords.sourcesUsed', { count })}</>;
}

/**
 * The sentence a decision draws: the one `useHitlInChat` names, else, for a
 * host that hands in a bare state, the one the state and the button say.
 * `undefined` where the decision carries words of its own.
 */
function sentenceOf(decision: ToolDecisionState): ToolDecisionSentence | undefined {
  if ('sentence' in decision && decision.sentence) return decision.sentence;
  if (decision.message) return undefined;
  switch (decision.state) {
    case 'pending':
      if (!decision.decision) return { say: 'submitting' };
      return { say: decision.decision === 'approved' ? 'approving' : 'rejecting' };
    case 'success':
      return { say: decision.decision === 'rejected' ? 'rejected' : 'executed' };
    default:
      return { say: 'failed' };
  }
}

/** The line a person's decision on a waiting action draws. */
export function DecisionWords({ decision }: { decision: ToolDecisionState }) {
  const { t } = useChatWordsTranslation();
  const sentence = sentenceOf(decision);
  if (!sentence) return <>{decision.message}</>;
  switch (sentence.say) {
    case 'submitting':
      return <>{t('chatWords.decision.submitting')}</>;
    case 'approving':
      return <>{t('chatWords.decision.approving')}</>;
    case 'rejecting':
      return <>{t('chatWords.decision.rejecting')}</>;
    case 'executed':
      return <>{t('chatWords.decision.executed')}</>;
    case 'rejected':
      return sentence.reason ? (
        <>{t('chatWords.decision.rejectedReason', { reason: sentence.reason })}</>
      ) : (
        <>{t('chatWords.decision.rejected')}</>
      );
    case 'executionFailed':
      return <>{t('chatWords.decision.executionFailed')}</>;
    case 'approvalFailed':
      return <>{t('chatWords.decision.approvalFailed', { status: sentence.status })}</>;
    case 'rejectionFailed':
      return <>{t('chatWords.decision.rejectionFailed', { status: sentence.status })}</>;
    case 'unexpectedStatus':
      return <>{t('chatWords.decision.unexpectedStatus', { status: sentence.status })}</>;
    case 'noPendingAction':
      return <>{t('chatWords.decision.noPendingAction')}</>;
    case 'failed':
      return <>{t('chatWords.decision.failed')}</>;
  }
}
