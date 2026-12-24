// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * One colleague's card in the people directory: a floating drawer beside the
 * list, the whole screen on a phone.
 *
 * It shows what the directory may show of a person (`peopleDirectory.ts`):
 * picture, name, department, address, manager and direct reports. The manager
 * and each report open their own card in its place. Two things to do from it:
 * assign the person a task, through the platform's own task form with the
 * person filled in, and write them an email.
 *
 * The list stays live behind the drawer: another row swaps the card.
 *
 * @module
 */

import { useEffect, useState, type ReactNode } from 'react';
import { ArrowLeft, Check, ChevronRight, ClipboardPlus, Copy, Mail, UserX, X } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  Avatar,
  AvatarFallback,
  AvatarImage,
  Button,
  Empty,
  EmptyDescription,
  EmptyTitle,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  Skeleton,
  cn,
} from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { getPersonInitials } from '@object-ui/types';
import { usePhoneViewport } from '../../hooks/usePhoneViewport.js';
import { unitPath, type DirectoryPerson, type PersonRef } from './peopleDirectory.js';
import { usePeople, usePerson, type Directory } from './useWorkbenchPeople.js';

/** A person's picture, or their initials. */
export function PersonFace({ person, large = false }: { person: PersonRef; large?: boolean }) {
  return (
    <Avatar className={cn('shrink-0', large ? 'size-14' : 'size-8')}>
      {/* The name is always written beside it, so the picture is decoration. */}
      {person.image && <AvatarImage src={person.image} alt="" />}
      <AvatarFallback className={cn(large ? 'text-base' : 'text-xs', 'group-data-[state=selected]:bg-background')}>
        {getPersonInitials(person.name)}
      </AvatarFallback>
    </Avatar>
  );
}

function CopyEmail({ email }: { email: string }) {
  const { t } = useObjectTranslation();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(id);
  }, [copied]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(email);
      setCopied(true);
    } catch {
      // Clipboard permission denied: the address stays on screen to copy by hand.
    }
  };
  return (
    <Button
      variant="ghost"
      size="icon"
      className="size-7 shrink-0 text-muted-foreground max-sm:size-11"
      onClick={() => void copy()}
      aria-label={t('detail.copyEmail', { defaultValue: 'Copy email' })}
    >
      {copied ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
    </Button>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid min-h-10 grid-cols-[6rem_1fr] items-center gap-3 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0">{children ?? <span className="text-muted-foreground">—</span>}</dd>
    </div>
  );
}

function PersonLine({ person, note, onOpen }: { person: PersonRef; note?: string; onOpen: (id: string) => void }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(person.id)}
      data-testid="workbench-person-link"
      className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-2.5 rounded-md px-2 py-1 text-start text-sm hover:bg-accent focus-visible:bg-accent focus-visible:outline-none max-sm:min-h-11"
    >
      <PersonFace person={person} />
      <span className="truncate">{person.name}</span>
      {note && <span className="truncate text-xs text-muted-foreground">{note}</span>}
      <ChevronRight className="ms-auto size-4 shrink-0 text-muted-foreground rtl:rotate-180" aria-hidden />
    </button>
  );
}

function DirectReports({
  directory,
  managerId,
  unitName,
  onOpen,
}: {
  directory: Directory;
  managerId: string;
  unitName: (id?: string) => string | undefined;
  onOpen: (id: string) => void;
}) {
  const { t } = useObjectTranslation();
  const reports = usePeople(directory, { managerId });
  if (reports.status === 'loading') return null;
  if (reports.status === 'ready' && reports.people.length === 0) return null;
  return (
    <section className="mt-3 border-t pt-4" data-testid="workbench-person-reports">
      <h3 className="mb-1.5 flex items-center gap-2 text-sm font-medium">
        {t('workbench.people.directReports', { defaultValue: 'Direct reports' })}
        {reports.status === 'ready' && (
          <span className="rounded-full bg-muted px-1.5 text-xs tabular-nums text-muted-foreground">
            {reports.total}
          </span>
        )}
      </h3>
      {reports.people.map((person) => (
        <PersonLine key={person.id} person={person} note={unitName(person.unitId)} onOpen={onOpen} />
      ))}
      {(reports.status === 'error' || reports.moreFailed) && (
        <p className="text-sm text-muted-foreground" role="alert">
          {t('workbench.people.reportsFailed', { defaultValue: 'The direct reports could not be loaded.' })}
        </p>
      )}
      {(reports.hasMore || reports.status === 'error') && (
        <Button
          variant="ghost"
          size="sm"
          className="mt-1 max-sm:h-11"
          disabled={reports.loadingMore}
          onClick={reports.status === 'error' ? reports.retry : reports.loadMore}
        >
          {reports.status === 'error'
            ? t('common.retry', { defaultValue: 'Retry' })
            : t('detail.loadMore', { defaultValue: 'Load more' })}
        </Button>
      )}
    </section>
  );
}

function PersonDetails({
  directory,
  person,
  onOpen,
  onAssignTask,
}: {
  directory: Directory;
  person: DirectoryPerson;
  onOpen: (id: string) => void;
  onAssignTask?: (id: string) => void;
}) {
  const { t } = useObjectTranslation();
  const unitName = (id?: string) => directory.units.find((unit) => unit.id === id)?.name;
  const path = person.unitId ? unitPath(directory.units, person.unitId) : [];
  return (
    <>
      <div className="flex items-center gap-4">
        <PersonFace person={person} large />
        <div className="min-w-0">
          <h2 className="truncate text-base font-semibold" data-testid="workbench-person-name">
            {person.name}
          </h2>
          {path.length > 0 && <p className="truncate text-sm text-muted-foreground">{path[path.length - 1]}</p>}
        </div>
      </div>
      {(onAssignTask || person.email) && (
        <div className="mt-5 flex gap-2">
          {onAssignTask && (
            <Button
              size="sm"
              className="max-sm:h-11 max-sm:flex-1"
              onClick={() => onAssignTask(person.id)}
              data-testid="workbench-person-assign"
            >
              <ClipboardPlus className="size-4" aria-hidden />
              {t('workbench.people.assignTask', { defaultValue: 'Assign a task' })}
            </Button>
          )}
          {person.email && (
            <Button size="sm" variant="outline" className="max-sm:h-11 max-sm:flex-1" asChild>
              <a href={`mailto:${person.email}`} data-testid="workbench-person-email">
                <Mail className="size-4" aria-hidden />
                {t('workbench.people.sendEmail', { defaultValue: 'Send an email' })}
              </a>
            </Button>
          )}
        </div>
      )}
      <dl className="mt-5 border-t pt-3">
        <Fact label={t('workbench.people.unit', { defaultValue: 'Department' })}>
          {path.length > 0 ? path.join(' / ') : null}
        </Fact>
        <Fact label={t('workbench.people.email', { defaultValue: 'Email' })}>
          {person.email ? (
            <span className="flex items-center gap-1">
              <span className="truncate">{person.email}</span>
              <CopyEmail email={person.email} />
            </span>
          ) : null}
        </Fact>
        <Fact label={t('workbench.people.manager', { defaultValue: 'Manager' })}>
          {person.manager ? <PersonLine person={person.manager} onOpen={onOpen} /> : null}
        </Fact>
      </dl>
      {!directory.withheld.has('manager_id') && (
        <DirectReports
          key={person.id}
          directory={directory}
          managerId={person.id}
          unitName={unitName}
          onOpen={onOpen}
        />
      )}
    </>
  );
}

export function WorkbenchPersonCard({
  directory,
  personId,
  listed,
  onOpen,
  onClose,
  onClosed,
  onAssignTask,
}: {
  directory: Directory;
  /** The person on show; none closes the drawer. */
  personId: string | undefined;
  /** What the list already knows of them, drawn until their own read answers. */
  listed?: DirectoryPerson;
  onOpen: (id: string) => void;
  onClose: () => void;
  /** The drawer has closed: focus goes back to the list. */
  onClosed: () => void;
  /** Absent when this reader may not create tasks. */
  onAssignTask?: (id: string) => void;
}) {
  const { t } = useObjectTranslation();
  const phone = usePhoneViewport();
  const { person: read, failed } = usePerson(directory, personId);
  const person = read === undefined ? listed : read;
  const title = t('workbench.people.cardTitle', { defaultValue: 'Colleague' });
  return (
    <Sheet open={!!personId} modal={false} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side="right"
        hideOverlay
        onInteractOutside={(event) => event.preventDefault()}
        // Focus lands on the card itself, so a screen reader reads it from the top.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement).focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onClosed();
        }}
        data-testid="workbench-person-card"
        className={cn(
          'flex flex-col gap-0 overflow-hidden p-0 focus:outline-none [&>button:last-of-type]:hidden',
          phone
            ? 'w-screen max-w-none border-0 sm:max-w-none'
            : 'inset-y-2 right-2 h-auto w-[400px] max-w-[400px] rounded-xl border shadow-2xl sm:max-w-[400px]',
        )}
      >
        <SheetTitle className="sr-only">{person?.name ?? title}</SheetTitle>
        <SheetDescription className="sr-only">{title}</SheetDescription>
        <div className="flex h-12 shrink-0 items-center border-b px-3">
          {phone && (
            <Button
              variant="ghost"
              size="icon"
              className="size-11"
              onClick={onClose}
              aria-label={t('common.back', { defaultValue: 'Back' })}
            >
              <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />
            </Button>
          )}
          <span className="px-1 text-sm font-medium">{title}</span>
          {!phone && (
            <Button
              variant="ghost"
              size="icon"
              className="ms-auto size-7"
              onClick={onClose}
              aria-label={t('common.close', { defaultValue: 'Close' })}
              data-testid="workbench-person-close"
            >
              <X className="size-4" aria-hidden />
            </Button>
          )}
        </div>
        <div className="flex-1 overflow-y-auto p-5">
          {person ? (
            <PersonDetails directory={directory} person={person} onOpen={onOpen} onAssignTask={onAssignTask} />
          ) : failed ? (
            <Alert variant="destructive">
              <AlertDescription>
                {t('workbench.people.loadFailed', { defaultValue: 'The directory could not be loaded.' })}
              </AlertDescription>
            </Alert>
          ) : person === null ? (
            <Empty className="gap-2">
              <UserX className="mx-auto mb-3 size-10 text-muted-foreground/60" aria-hidden />
              <EmptyTitle className="text-base">
                {t('workbench.people.notListed', { defaultValue: 'Not in the directory' })}
              </EmptyTitle>
              <EmptyDescription>
                {t('workbench.people.notListedHint', {
                  defaultValue: 'This person has left, or is not a colleague in this organization.',
                })}
              </EmptyDescription>
            </Empty>
          ) : (
            <div className="flex items-center gap-4" role="status">
              <Skeleton className="size-14 rounded-full" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-4 w-32" />
                <Skeleton className="h-4 w-24" />
              </div>
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
