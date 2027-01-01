// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The faces of the columns Setup's logs store for a machine: the topic and the
 * channel of a notification (`widget: 'notification-topic'`,
 * `'notification-channel'`), and the note of an approval action
 * (`widget: 'approval-note'`).
 *
 * Each reads only. What it names is looked up when the row is drawn, so a
 * person renamed after the row was written reads by today's name, and the
 * stored value stays what a filter, a search and an export take. A topic's or
 * a channel's stored value is in its tooltip, for whoever follows the row into
 * a log or a template; a note's is there where its sentence leaves part of it
 * out.
 *
 * Loaded lazily by `./widget-ref-cell-renderers.tsx`; `./refLabelDirectory.ts`
 * says where the names come from.
 */

import * as React from 'react';
import { TextCellRenderer, UnresolvedReferenceMark, coerceToSafeValue, type CellRendererProps } from '@object-ui/fields';
import { EmptyValue } from '@object-ui/components';
import { isEmptyValue } from '@object-ui/core';
import { useObjectTranslation } from '@object-ui/i18n';
import {
  parseEscalationNote,
  parseOooSubstituteNote,
  type EscalationNote,
  type OooSubstituteNote,
} from '../approval-progress/approvalNotes.js';
import { LongTextCell } from './LongTextCell.js';
import { SetupAccessInlineFrame, useSetupAccessWords } from '../setup/positions/setupAccessWords.js';
import { useNotificationTopicLabel, useRecipientLabel, type RefLabel } from './refLabelDirectory.js';

/** The stored value that stands for every topic, or every channel, in a preference. */
const WILDCARD = '*';

const Named = ({ text, stored }: { text: string; stored: string }) => (
  <span className="block max-w-full truncate" title={`${text} (${stored})`}>
    {text}
  </span>
);

/**
 * `notification-topic`: the name the feature that sends the topic gives it. A
 * topic no feature names, such as one a removed app sent, draws the stored
 * topic, muted.
 */
export function NotificationTopicCellFace({ value, field }: CellRendererProps) {
  const ref = useNotificationTopicLabel(value === WILDCARD ? '' : value);
  const { t } = useObjectTranslation();
  const safe = coerceToSafeValue(value);
  if (isEmptyValue(safe)) return <EmptyValue />;
  const stored = String(safe);
  if (stored === WILDCARD) return <span>{t('fields.preferenceOption.allTopics', { value: stored })}</span>;
  if (ref.state === 'resolved') return <Named text={ref.label} stored={stored} />;
  if (ref.state === 'unresolved') return <UnresolvedReferenceMark raw={stored} hint={stored} />;
  return <TextCellRenderer value={value} field={field} />;
}

/**
 * `notification-channel`: the channel's name in the reader's language. One the
 * platform does not ship, such as a plugin's own, draws its stored id.
 */
export function NotificationChannelCellFace({ value, field }: CellRendererProps) {
  const { t } = useObjectTranslation();
  const safe = coerceToSafeValue(value);
  if (isEmptyValue(safe)) return <EmptyValue />;
  const stored = String(safe);
  if (stored === WILDCARD) return <span>{t('fields.preferenceOption.allChannels', { value: stored })}</span>;
  const name = t(`notificationChannels.${stored}`, { defaultValue: stored });
  if (!name || name === stored) return <TextCellRenderer value={value} field={field} />;
  return <Named text={name} stored={stored} />;
}

const USER = Object.freeze({ recipient_type: 'user' });
const POSITION = Object.freeze({ recipient_type: 'position' });
const POSITION_PREFIX = 'position:';

/**
 * A reference as the note's sentence shows it: its name, `null` where the
 * read answered without one, `undefined` while it is being read or where
 * nothing can read it. A record whose label is its own id has no name the
 * reader may read.
 */
function nameOf(ref: RefLabel, id: string): string | null | undefined {
  if (ref.state === 'resolved') return ref.label && ref.label !== id ? ref.label : null;
  return ref.state === 'unresolved' ? null : undefined;
}

/** The name of the user `id`. */
function usePersonName(id: string): string | null | undefined {
  return nameOf(useRecipientLabel(id, USER), id);
}

/**
 * Whom an escalation names, in the order the service resolves it: a position,
 * then a user. An email names its reader already.
 */
function useEscalationTargetName(target: string): string | null | undefined {
  const isEmail = target.includes('@');
  const prefixed = target.startsWith(POSITION_PREFIX);
  const positionName = isEmail ? '' : prefixed ? target.slice(POSITION_PREFIX.length) : target;
  const position = useRecipientLabel(positionName, POSITION);
  const noPosition = position.state === 'unresolved' || position.state === 'unasked';
  const user = usePersonName(!isEmail && !prefixed && noPosition ? target : '');
  if (isEmail) return target;
  // A position without a label of its own reads by its name, as its page does.
  if (position.state === 'resolved') return position.label || positionName;
  if (prefixed) return position.state === 'unresolved' ? null : undefined;
  return user;
}

/** The words of a note, then whatever the server wrote after them; `stored` where the words leave part of it out. */
function NoteText({ cell, text, after, stored }: { cell: CellRendererProps; text: string; after: string | null; stored?: string }) {
  const said = after ? `${text} — ${after}` : text;
  const title = stored ? `${said} (${stored})` : said;
  if (cell.wholeText) {
    return (
      <div title={stored ? title : undefined} data-slot="approval-note">
        <LongTextCell {...cell} value={said} />
      </div>
    );
  }
  return (
    <span className="block max-w-full truncate" title={title} data-slot="approval-note">
      {said}
    </span>
  );
}

interface NoteProps<N> {
  note: N;
  stored: string;
  cell: CellRendererProps;
  /** The stored note as the column's text, while a name is being read or where none can be. */
  asStored: React.ReactElement;
}

function OooNote({ note, stored, cell, asStored }: NoteProps<OooSubstituteNote>) {
  const from = usePersonName(note.from);
  const to = usePersonName(note.to);
  const { t } = useObjectTranslation();
  const { say } = useSetupAccessWords('approvalNote');
  if (from === undefined || to === undefined) return asStored;
  const unknown = say('unknownPerson');
  const text = t('approvalsInbox.reassignFromTo', { from: from ?? unknown, to: to ?? unknown });
  return <NoteText cell={cell} text={text} after={note.reason} stored={from && to ? undefined : stored} />;
}

/** What an escalation's note says, and whether that leaves part of the stored one out; `undefined` while a name is being read. */
function useEscalationWords(note: EscalationNote): { text: string; whole: boolean } | undefined {
  // An automatic decision is made by nobody, so a target the step also names takes no part in it.
  const named = note.does === 'reassign' || note.does === 'notify' ? note.target : null;
  const name = useEscalationTargetName(named ?? '');
  const { say } = useSetupAccessWords('approvalNote');
  if (named !== null && name === undefined) return undefined;
  const to = name ?? say('unknownTarget');
  const text = note.does === 'auto_approve' ? say('autoApprove')
    : note.does === 'auto_reject' ? say('autoReject')
    // A hand-over with nobody to hand to notifies the approvers.
    : named === null ? say('notify')
    : say(note.does === 'reassign' ? 'handOver' : 'notifyWith', { to });
  return { text, whole: note.target === null || (named !== null && Boolean(name)) };
}

function EscalateNote({ note, stored, cell, asStored }: NoteProps<EscalationNote>) {
  const words = useEscalationWords(note);
  return words ? <NoteText cell={cell} text={words.text} after={note.detail} stored={words.whole ? undefined : stored} /> : asStored;
}

function EscalationLines({ note, stored, asStored }: Omit<NoteProps<EscalationNote>, 'cell'>) {
  const words = useEscalationWords(note);
  if (!words) return asStored;
  return (
    <>
      <div className="text-muted-foreground mt-0.5" title={words.whole ? undefined : stored} data-testid="escalation-does">
        {words.text}
      </div>
      {note.detail && <div className="text-muted-foreground italic mt-0.5">"{note.detail}"</div>}
    </>
  );
}

/** An escalation's note as a row of a request's timeline draws one: what it does, then the server's sentence as the row's note. */
export function EscalationTimelineNote(props: Omit<NoteProps<EscalationNote>, 'cell'>) {
  return (
    <SetupAccessInlineFrame fallback={props.asStored}>
      <EscalationLines {...props} />
    </SetupAccessInlineFrame>
  );
}

/**
 * `approval-note`: the note of an approval action. An out-of-office hand-over
 * and an SLA escalation store ids and machine words, and read here as a
 * sentence with the people's names; a person the reader cannot be told of is
 * "unknown person". Every other kind's note is what someone wrote, and draws
 * as written. Which kind it is is the row's `action`, so the face reads
 * `dependentValues`; without them it draws the stored text. On a record page
 * (`wholeText`) every note is there in full, line breaks included.
 */
export function ApprovalNoteCellFace(props: CellRendererProps) {
  const { value, dependentValues } = props;
  const asStored = <LongTextCell {...props} />;
  if (typeof value !== 'string') return asStored;
  const row = { action: String(dependentValues?.action ?? ''), comment: value } as Parameters<typeof parseOooSubstituteNote>[0];
  const ooo = parseOooSubstituteNote(row);
  const escalation = ooo ? null : parseEscalationNote(row);
  if (!ooo && !escalation) return asStored;
  return (
    <SetupAccessInlineFrame fallback={asStored}>
      {ooo ? <OooNote note={ooo} stored={value} cell={props} asStored={asStored} /> : null}
      {escalation ? <EscalateNote note={escalation} stored={value} cell={props} asStored={asStored} /> : null}
    </SetupAccessInlineFrame>
  );
}
