// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Studio's `form` editor (objectstack#36444, objectstack#37087, ADR-0159 D9):
 * the page a `form` item opens on, and the page its list's New opens. Pick a
 * form's fields (fillable ones only), drag them into order, mark them required
 * and group them into named sections; set its title, description, after-submit
 * message and address; see it live as it is edited. A new form is made here
 * too, and a form of a writable package deleted.
 *
 * The editor reads and writes the `form` item, whose body sits at the top
 * level (ADR-0159 ruled question 5). Saves go through Studio's draft → publish
 * path: Save draft writes the form's draft where it is edited (its package, or
 * on an installed app its customization package, as a declared override of a
 * form the app ships), and Publish puts it live.
 *
 * The editor has no switch: switching a form on or off is Setup's (Setup →
 * Public forms). Its save is a whole-document override at the address Setup's
 * switch-only override sits at (ADR-0159 D4), so every save and publish writes
 * `sharing.enabled` and `sharing.allowAnonymous` as they are stored at that
 * moment, read again then: a publish from here never opens a form Setup
 * switched off. Beside the title it says whether the published form takes
 * submissions now, with the link to that switch (objectstack#47493).
 *
 * The rules (fillable fields, object-required fields, the address) are
 * `publicFormDesign.ts`'s.
 */

import * as React from 'react';
import { Link, useHref, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { ArrowDown, ArrowUp, ArrowUpRight, GripVertical, Loader2, Plus, Trash2, X } from 'lucide-react';
import type { MetadataClient } from '@object-ui/data-objectstack';
import { ObjectForm } from '@object-ui/plugin-form';
import { SchemaRendererProvider, useAdapter, useMetadata } from '@object-ui/react';
import { pickLocalized, useObjectTranslation } from '@object-ui/i18n';
import { emitMetadataRefresh } from '../../../assistant/assistantBus.js';
import { useDiscardQuestion } from '../../../chrome/DiscardQuestion.js';
import { useRegisterUnsavedEdits } from '../../../chrome/unsavedEdits.js';
import { usePublicFormLiveQuestion } from '../../../preview/PublicFormLiveQuestion.js';
import { isDraftVersionConflict, loadDraftPinSchemas, publishedPinOf } from '../../metadata-admin/draftVersionGuard.js';
import { t, tFormat, translateMetadataType, useMetadataLocale } from '../../metadata-admin/i18n.js';
import { sayWhatCameIn, useLiveClash } from '../../metadata-admin/LiveClashDialog.js';
import { putTogether, refusedTogether, type LiveDocument } from '../../metadata-admin/liveMerge.js';
import { useMetadataClient } from '../../metadata-admin/useMetadata.js';
import { useMetadataAreaHost } from '../../metadata-admin/metadataAreaHost.js';
import { declaredOverrideOf, overrideDraftBody } from '../customizeOverride.js';
import { formPreviewSource } from '../DataPillarHelpers.js';
import { useWhenRomanizerLands } from '../../metadata-admin/romanizeHan.js';
import { authorableForm } from '../../setup/publicForms.js';
import type { ListedPackageSummary } from '../packages-io.js';
import { fetchListedPackageSummaries } from '../packageSummaryRead.js';
import { setupCounterpartPath } from '../setupCounterpart.js';
import { useMetadataRefreshNonce } from '../useMetadataRefreshNonce.js';
import { useStudioEntryPermissions } from '../studioEntryPermissions.js';
import type { StudioBaseCustomization, StudioSavedDraft } from '../StudioPillarKit.js';
import { formListState } from './formListColumns.js';
import {
  addressHolderShownName,
  addressProblem,
  type AddressHolder,
  fieldsNotServedOn,
  fillableFields,
  missingRequiredFields,
  newPublicFormModel,
  newPublicFormName,
  offerableFields,
  previewSectionsOf,
  publicFormItemOf,
  publicFormModelOf,
  publicFormShownName,
  removeFieldRefusal,
  requiredOnForm,
  slugFromTitle,
  withAddress,
  takenAddresses,
  withField,
  withFieldMoved,
  withoutField,
  withoutSection,
  withRequired,
  withSection,
  withSectionLabel,
  withSectionMoved,
  type PublicFormModel,
} from './publicFormDesign.js';

type FormDoc = Record<string, any>;

const isDoc = (v: unknown): v is FormDoc => !!v && typeof v === 'object' && !Array.isArray(v);

/** The `form` metadata type (ADR-0159). */
const FORM_TYPE = 'form';

/** The open form: what was read, and the buffer being edited. */
interface OpenForm {
  name: string;
  /** The stored document the buffer started from (`null`: a new form). */
  base: FormDoc | null;
  /** The package whose row serves the form, or `null` for a new or draft-only one. */
  owner: string | null;
  /** A draft of it is pending where it is saved. */
  hasDraft: boolean;
  /** Where its draft is read and written: a package id, or `null` before the ensure door names the pair. */
  at: string | null;
  /**
   * [ADR-0171 D5] The published form, as the editor would write it, that the
   * buffer holds everything of: what goes live after it comes in at a save and
   * at a publish. `null` for a new form, and for an installed app's.
   */
  live: LiveDocument | null;
  model: PublicFormModel;
  dirty: boolean;
}

/** An object a new form can submit into. */
export interface FormEditorObject {
  name: string;
  label: string;
}

export interface FormItemEditorProps {
  /** The form to open, or `null` to make a new one. */
  name: string | null;
  client: MetadataClient;
  /** The package the editor is open on, or `null` where none is (the cross-package leg). */
  packageId: string | null;
  /** The open package is read-only (an installed app). */
  readOnly: boolean;
  /** On a read-only base, its customization package. */
  customization: StudioBaseCustomization | null;
  publishNonce?: number;
  onDraftSaved?: (saved?: StudioSavedDraft) => void;
  /** A new form's first draft was saved: the host opens it at its own address. */
  onCreated?: (name: string, packageId: string) => void;
  /** The form was deleted: the host goes back to the list. */
  onDeleted?: () => void;
  locale: string;
  /** The data source the live preview renders with (it never writes). */
  previewDataSource: unknown;
  /** The objects a new form may submit into. */
  objects?: readonly FormEditorObject[];
  /** The address of the anonymous form route (`useHref('/f')`), for the address preview. */
  formRoute?: string;
}

/** [ADR-0171 D5] The published form of the layered read `layers`, as the editor would write it with nothing edited, and its version. */
async function liveFormOf(name: string, layers: FormDoc): Promise<LiveDocument> {
  const doc: FormDoc = isDoc(layers.effective) ? layers.effective : isDoc(layers.code) ? layers.code : {};
  return {
    body: publicFormItemOf(publicFormModelOf({ ...doc, name }), doc),
    pin: publishedPinOf(await loadDraftPinSchemas(), layers),
  };
}

/** The address prefix shown before the slug. */
function addressPrefix(formRoute: string | undefined): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return `${origin}${formRoute ?? '/f'}/`;
}

/** The status of a refusal the client threw, if it carries one. */
const statusOf = (err: unknown): unknown => (err as { status?: unknown })?.status;

/** The code of a refusal the client threw, if it carries one. */
const codeOf = (err: unknown): unknown => (err as { code?: unknown })?.code;

/**
 * The server's code for a form left open on an address another form holds
 * (ADR-0159 ruled question 3, `409`). Its envelope names the holding form only
 * in the message's prose, so the editor shows its own address sentence.
 */
const FORM_ADDRESS_TAKEN = 'FORM_ADDRESS_TAKEN';

export function FormItemEditor(props: FormItemEditorProps): React.ReactElement {
  const { name, client, packageId, readOnly, customization, publishNonce = 0, onDraftSaved, locale } = props;
  const [taken, setTaken] = React.useState<Map<string, AddressHolder>>(new Map());
  /** Every form name of the environment, published or only drafted: a new form's name must be none of them. */
  const [formNames, setFormNames] = React.useState<ReadonlySet<string>>(new Set());
  /** The package that serves each published form. */
  const [owners, setOwners] = React.useState<ReadonlyMap<string, string | null> | null>(null);
  /** Each published form with a public address: whether it takes submissions now, as the list's "On" column reads it. */
  const [liveStates, setLiveStates] = React.useState<ReadonlyMap<string, 'on' | 'off'>>(new Map());
  /** The package list (id → entry), for the display name an address clash names a package by; `null` until read or when unreadable. */
  const [packageNames, setPackageNames] = React.useState<ReadonlyMap<string, ListedPackageSummary> | null>(null);
  const [listError, setListError] = React.useState<string | null>(null);
  const [listNonce, setListNonce] = React.useState(0);
  const [open, setOpen] = React.useState<OpenForm | null>(null);
  const [objectDef, setObjectDef] = React.useState<FormDoc | null>(null);
  const [busy, setBusy] = React.useState<null | 'load' | 'save' | 'publish' | 'discard' | 'delete'>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [creating, setCreating] = React.useState<{ object: string; title: string; slug: string; slugTouched: boolean } | null>(
    name === null ? { object: '', title: '', slug: '', slugTouched: false } : null,
  );
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [dragging, setDragging] = React.useState<string | null>(null);

  // What is published past this tab (`os push`) is read on the live-metadata
  // pulse (objectstack#48074): the lists and the object at once, the open form
  // while it holds no edit and no draft (below).
  const metadataRefresh = useMetadataRefreshNonce();
  const openRefresh = useMetadataRefreshNonce(busy !== null || open?.dirty === true || open?.hasDraft === true);

  const canWrite = !readOnly || (customization !== null && !customization.walled);
  const objectName = open?.model.object ?? creating?.object ?? '';
  const fields = React.useMemo(() => fillableFields(objectDef), [objectDef]);
  const fieldLabel = React.useMemo(() => new Map(fields.map((f) => [f.name, f.label])), [fields]);
  // A new form is public; an open one is as its address says.
  const formIsPublic = open ? open.model.public : true;
  const requiredByObject = React.useMemo(() => requiredOnForm(fields, formIsPublic), [fields, formIsPublic]);
  /** Fields the object requires that a public address never serves: the form cannot hold them, and the editor says how they are filled. */
  const requiredUnserved = React.useMemo(() => fields.filter((f) => f.objectRequired && f.notServedPublicly), [fields]);
  /** The object's fields a public address never serves (objectstack#39422). */
  const notServed = React.useMemo(() => new Set(fields.filter((f) => f.notServedPublicly).map((f) => f.name)), [fields]);
  // The live public page's own texts (the same pack keys it reads), so the
  // preview's button and the after-submit hint say what a visitor sees.
  const { t: tLive, language } = useObjectTranslation();
  // A Chinese title derives its address through pinyin once the dictionary
  // lands; an address the author typed is kept.
  useWhenRomanizerLands(
    () => setCreating((c) => (c && !c.slugTouched ? { ...c, slug: slugFromTitle(c.title) } : c)),
    creating?.title ?? '',
  );

  // The environment's forms: the addresses they hold and the names they use,
  // published or only drafted, and the package that serves each.
  React.useEffect(() => {
    let live = true;
    setListError(null);
    (async () => {
      try {
        const [published, drafts, packages] = await Promise.all([
          client.list<FormDoc>(FORM_TYPE),
          client.listDrafts({ type: FORM_TYPE }).catch(() => []),
          fetchListedPackageSummaries().catch(() => null),
        ]);
        const items = (published ?? []).filter(isDoc);
        const seen = new Set(items.map((i) => i.name).filter((n): n is string => typeof n === 'string'));
        const draftItems: FormDoc[] = [];
        for (const d of drafts ?? []) {
          if (!d?.name || seen.has(d.name)) continue;
          const body = await client.getDraft<FormDoc>(FORM_TYPE, d.name, d.packageId ? { packageId: d.packageId } : {}).catch(() => null);
          const doc = isDoc(body) && isDoc((body as FormDoc).item) ? (body as FormDoc).item : body;
          if (isDoc(doc)) draftItems.push({ ...doc, name: d.name, ...(d.packageId ? { _packageId: d.packageId } : {}) });
        }
        if (!live) return;
        setTaken(takenAddresses([...items, ...draftItems]));
        setPackageNames(packages);
        setFormNames(new Set([...seen, ...(drafts ?? []).map((d) => d?.name).filter((n): n is string => typeof n === 'string')]));
        setLiveStates(new Map(items.flatMap((i) => {
          const state = formListState(i);
          return state ? [[String(i.name), state] as const] : [];
        })));
        setOwners(new Map(items.map((i) => [String(i.name), typeof i._packageId === 'string' ? i._packageId : null])));
      } catch (err) {
        if (live) setListError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      live = false;
    };
  }, [client, listNonce, publishNonce, metadataRefresh]);

  // The object the open (or new) form submits into: its fields.
  React.useEffect(() => {
    let live = true;
    if (!objectName) {
      setObjectDef(null);
      return;
    }
    client
      .get<FormDoc>('object', objectName)
      .then((def) => {
        if (live) setObjectDef(isDoc(def) ? def : null);
      })
      .catch(() => {
        if (live) setObjectDef((held) => (held?.name === objectName ? held : null));
      });
    return () => {
      live = false;
    };
  }, [client, objectName, metadataRefresh]);

  /** Where an existing form's draft is read and saved. */
  const addressOf = React.useCallback(
    (owner: string | null): string | null => {
      if (!readOnly) return packageId ?? owner;
      // An installed app: the customization package, once it exists.
      return customization?.pairId ?? null;
    },
    [readOnly, packageId, customization],
  );

  const readForm = React.useCallback(
    async (formName: string, owner: string | null): Promise<OpenForm> => {
      const at = addressOf(owner);
      // The form as it stands: read at its own address, else at the package that serves it.
      let layers = await client.layered<FormDoc>(FORM_TYPE, formName, at ? { packageId: at } : owner ? { packageId: owner } : {});
      const live = readOnly ? null : await liveFormOf(formName, layers);
      if (!isDoc(layers.effective) && !isDoc(layers.code) && !isDoc((layers as FormDoc).draft) && owner) {
        layers = await client.layered<FormDoc>(FORM_TYPE, formName, { packageId: owner });
      }
      const draft = isDoc((layers as FormDoc).draft) ? ((layers as FormDoc).draft as FormDoc) : null;
      const stored = draft ?? (isDoc(layers.effective) ? layers.effective : isDoc(layers.code) ? layers.code : null);
      if (!stored) throw new Error(tFormat('engine.studio.publicForms.unreadable', locale, { name: formName }));
      return {
        name: formName,
        base: stored,
        owner,
        hasDraft: !!draft,
        at,
        live,
        model: publicFormModelOf({ ...stored, name: formName }),
        dirty: false,
      };
    },
    [client, addressOf, locale, readOnly],
  );

  const openForm = React.useCallback(
    async (formName: string, owner: string | null) => {
      setNotice(null);
      setConfirmDelete(false);
      setBusy('load');
      try {
        setOpen(await readForm(formName, owner));
      } catch (err) {
        setNotice(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(null);
      }
    },
    [readForm],
  );

  // The open form, read again on the pulse: another stored form takes its
  // place unless it was edited meanwhile; a failed read changes nothing.
  const openRef = React.useRef(open);
  React.useLayoutEffect(() => {
    openRef.current = open;
  });
  const readAtRefresh = React.useRef(openRefresh);
  React.useEffect(() => {
    if (readAtRefresh.current === openRefresh) return;
    readAtRefresh.current = openRefresh;
    const from = openRef.current;
    if (!from || from.base === null) return;
    void readForm(from.name, from.owner).then(
      (next) => {
        const said = (form: OpenForm) => JSON.stringify([form.hasDraft, form.base, form.live]);
        const same = said(next) === said(from);
        if (!same) setOpen((now) => (now === from ? next : now));
      },
      () => undefined,
    );
  }, [openRefresh, readForm]);

  // An existing form opens once the environment's forms say which package serves it.
  const opened = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (name === null || owners === null || opened.current === name) return;
    opened.current = name;
    void openForm(name, owners.get(name) ?? null);
  }, [name, owners, openForm]);

  // objectstack#44713 — leaving asks first while the page holds something the
  // author entered: a new form's first step, or an edit not saved yet.
  const entered = creating !== null && !!(creating.object || creating.title || creating.slug);
  useRegisterUnsavedEdits(entered || open?.dirty === true, t('engine.edit.unsavedLeaveConfirm', locale));

  // objectstack#47493 — the published form's state, never the draft's, and the
  // way to its switch: Setup's page, for a reader who may open it.
  const liveState = open ? liveStates.get(open.name) : undefined;
  const { pathname, search } = useLocation();
  const switchPath = setupCounterpartPath('form', useStudioEntryPermissions(), `${pathname}${search}`);

  const edit = (next: PublicFormModel) => setOpen((o) => (o ? { ...o, model: next, dirty: true } : o));

  const hiddenOnPublic = open ? new Set(fieldsNotServedOn(open.model, notServed)) : new Set<string>();
  const problem = open?.model.public ? addressProblem(open.model.slug, open.model.name, taken) : null;
  const missing = open ? missingRequiredFields(open.model, requiredByObject) : [];
  const isNew = open !== null && open.base === null;
  const shippedByApp = open !== null && readOnly && open.owner !== null && open.owner === customization?.base;

  /**
   * The form's sharing as stored now (`sharing.enabled`, `sharing.allowAnonymous`),
   * and its pending draft as stored (the layered read, untranslated).
   * Switching is Setup's, never the editor's, so a save carries the sharing as
   * it stands at save time, not as it stood when the form was opened: the
   * served item when there is one, else the draft or the shipped document; a
   * form never stored keeps what the editor made. Throws when it cannot be
   * read, so nothing is written on a guess. `live` is what is published now.
   */
  const storedNow = async (form: OpenForm): Promise<{ enabled: boolean; allowAnonymous: boolean; draft: FormDoc | null; live: LiveDocument | null }> => {
    // A form never stored: nothing to read yet.
    if (form.base === null && !form.hasDraft) {
      return { enabled: form.model.enabled, allowAnonymous: form.model.allowAnonymous, draft: null, live: null };
    }
    const sharingIn = (doc: unknown): FormDoc | undefined => (isDoc(doc) && isDoc(doc.sharing) ? doc.sharing : undefined);
    const read = async (at: string | null) => client.layered<FormDoc>(FORM_TYPE, form.name, at ? { packageId: at } : {});
    const where = form.at ?? form.owner;
    const reads = [(await read(where)) as FormDoc];
    const draft = isDoc(reads[0].draft) ? (reads[0].draft as FormDoc) : null;
    const live = form.live && (await liveFormOf(form.name, reads[0]));
    // Saved at a customization package: the served item may be read at the package that ships it.
    if (!isDoc(reads[0].effective) && form.owner && form.owner !== where) reads.push((await read(form.owner)) as FormDoc);
    const first = (layer: 'effective' | 'draft' | 'code') => reads.map((r) => sharingIn(r[layer])).find((v) => v !== undefined);
    const sharing = first('effective') ?? first('draft') ?? first('code');
    if (sharing === undefined) {
      // A form with no sharing at all (one an action opens) has no switch to keep.
      const anyDoc = reads.some((r) => isDoc(r.effective) || isDoc(r.draft) || isDoc(r.code));
      if (anyDoc && !form.model.public) return { enabled: form.model.enabled, allowAnonymous: form.model.allowAnonymous, draft, live };
      throw new Error(tFormat('engine.studio.publicForms.unreadable', locale, { name: form.model.title || form.name }));
    }
    return { enabled: sharing.enabled === true, allowAnonymous: sharing.allowAnonymous === true, draft, live };
  };

  /**
   * [ADR-0171 D5] `body` with what went live since the editor read the form
   * put in, or `null` when its author, asked about what both changed, goes on
   * editing: nothing is written then.
   */
  const clash = useLiveClash(locale);
  const together = async (form: OpenForm, body: FormDoc, live: LiveDocument | null) =>
    form.live && live
      ? putTogether(form.live, body, async () => live, (asked) => clash.ask({ ...asked, type: FORM_TYPE, name: form.model.title || form.model.name }))
      : { body, live: form.live };

  /** Where a save lands, and the body it writes. */
  const writeTarget = async (model: PublicFormModel): Promise<{ packageId: string; body: FormDoc }> => {
    const body = publicFormItemOf(model, open?.base ?? null);
    if (!readOnly) {
      const at = open?.at ?? packageId;
      if (!at) throw new Error(t('engine.studio.publicForms.noPackage', locale));
      return { packageId: at, body };
    }
    if (!customization || customization.walled) throw new Error(t('engine.studio.publicForms.readOnly', locale));
    const pair = await customization.ensure();
    if (!shippedByApp) return { packageId: pair, body };
    // A form the app ships is customized as a declared override, never edited in the app.
    const declared = (await declaredOverrideOf(open?.base, customization.base)) ? body : await overrideDraftBody(body, customization.base, customization.basedOn);
    if (!declared) throw new Error(t('engine.studio.publicForms.noVersion', locale));
    return { packageId: pair, body: declared };
  };

  /** Sends the form `sent`, which is `edit` and what went live since: refused, what came in is said too. */
  const sending = async (edit: FormDoc, sent: FormDoc, send: () => Promise<unknown>): Promise<void> => {
    try {
      await send();
    } catch (err) {
      refusedTogether(err, edit, sent, (mine, both) => sayWhatCameIn(FORM_TYPE, mine, both, locale, true));
      throw err;
    }
  };

  /** A refusal of the server, in the editor's words where it has some (a clash, a pending draft). */
  const refusalText = (err: unknown): string => {
    // The address clash the editor's own check missed (another form took the address after it was read).
    if (statusOf(err) === 409 && codeOf(err) === FORM_ADDRESS_TAKEN) return t('engine.studio.publicForms.addressTaken', locale);
    if (statusOf(err) === 409) return t('engine.studio.publicForms.draftConflict', locale);
    return err instanceof Error ? err.message : String(err);
  };

  const save = async () => {
    if (!open || problem || missing.length > 0) return;
    setBusy('save');
    setNotice(null);
    try {
      const now = await storedNow(open);
      const target = await writeTarget({ ...open.model, enabled: now.enabled, allowAnonymous: now.allowAnonymous });
      const put = await together(open, target.body, now.live);
      if (!put) return;
      await sending(target.body, put.body, () =>
        client.save(FORM_TYPE, open.model.name, put.body, {
          mode: 'draft',
          packageId: target.packageId,
          surface: 'studio',
          // A form nobody has drafted yet: a draft written meanwhile is never overwritten.
          ...(open.hasDraft ? {} : { ifNoneMatch: '*' }),
        } as never),
      );
      const saved = publicFormModelOf({ ...put.body, name: open.model.name });
      setOpen({
        ...open,
        at: target.packageId,
        live: put.live,
        hasDraft: true,
        dirty: false,
        base: put.body,
        model: put.body === target.body ? { ...open.model, addressOptional: saved.addressOptional, enabled: saved.enabled, allowAnonymous: saved.allowAnonymous } : saved,
      });
      if (put.body !== target.body) sayWhatCameIn(FORM_TYPE, target.body, put.body, locale);
      onDraftSaved?.({ type: FORM_TYPE, name: open.model.name });
      toast.success(tFormat('engine.studio.publicForms.saved', locale, { name: open.model.title || open.model.name }));
      setListNonce((n) => n + 1);
      if (open.base === null) props.onCreated?.(open.model.name, target.packageId);
    } catch (err) {
      setNotice(refusalText(err));
    } finally {
      setBusy(null);
    }
  };

  // objectstack#47493 — a publish that opens the form to anyone asks first, on
  // the switches this publish writes: a form Setup switched off stays off, so
  // it is not asked about.
  const liveQuestion = usePublicFormLiveQuestion();
  const publish = async () => {
    if (!open?.hasDraft || open.dirty || !open.at) return;
    setBusy('publish');
    setNotice(null);
    try {
      // The draft goes live with the sharing as it stands now: a draft that carries another is saved again first.
      // Read again once the question is answered: Setup may switch the form while it is open, and what it
      // stored last holds. A form it opened meanwhile was not asked about, so the question comes again.
      let now = await storedNow(open);
      for (;;) {
        const { enabled, allowAnonymous } = now;
        if (!now.draft) throw new Error(tFormat('engine.studio.publicForms.unreadable', locale, { name: open.model.title || open.model.name }));
        const goingLive = { type: FORM_TYPE, name: open.model.name, packageId: open.at, ...(open.model.public ? { switches: { enabled, allowAnonymous } } : {}) };
        if (!(await liveQuestion.confirm(client, [goingLive]))) return;
        now = await storedNow(open);
        if (now.enabled === enabled && now.allowAnonymous === allowAnonymous) break;
      }
      const { enabled, allowAnonymous, draft } = now;
      if (!draft) throw new Error(tFormat('engine.studio.publicForms.unreadable', locale, { name: open.model.title || open.model.name }));
      const draftSharing: FormDoc = isDoc(draft.sharing) ? draft.sharing : {};
      const switched = open.model.public && ((draftSharing.enabled === true) !== enabled || (draftSharing.allowAnonymous === true) !== allowAnonymous);
      const mine: FormDoc = switched ? { ...authorableForm(draft), sharing: { ...draftSharing, enabled, allowAnonymous } } : authorableForm(draft);
      // ADR-0171 D5 — nor does it take back what went live since the draft was made.
      const put = await together(open, mine, now.live);
      if (!put) return;
      const { at } = open;
      await sending(mine, put.body, async () => {
        if (switched || put.body !== mine) {
          await client.save(FORM_TYPE, open.model.name, put.body, { mode: 'draft', packageId: at, surface: 'studio' } as never);
        }
        await client.publish(FORM_TYPE, open.model.name, { packageId: at, ...(put.live?.pin ?? {}) });
      });
      toast.success(tFormat('engine.studio.publicForms.published', locale, { name: open.model.title || open.model.name }));
      if (put.body !== mine) sayWhatCameIn(FORM_TYPE, mine, put.body, locale);
      setOpen({
        ...open,
        hasDraft: false,
        owner: open.owner ?? open.at,
        base: put.body,
        // The version it went live as is read at the next save, if the pulse below does not bring it first.
        live: put.live && { body: put.body, pin: null },
        model: put.body === mine ? open.model : publicFormModelOf({ ...put.body, name: open.model.name }),
      });
      emitMetadataRefresh();
      setListNonce((n) => n + 1);
    } catch (err) {
      // Something went live between the look and the publish: the draft is as it was, and the next one holds it.
      const moved = isDraftVersionConflict(err) && { type: translateMetadataType(FORM_TYPE, locale), name: open.model.title || open.model.name };
      setNotice(moved ? tFormat('engine.draftConflict.notSaved', locale, moved) : refusalText(err));
    } finally {
      setBusy(null);
    }
  };

  const discard = async () => {
    if (!open) return;
    if (!open.hasDraft) {
      // Nothing saved: the buffer goes back to what was read. A new form was
      // never read, so nothing of it is left and the host goes back to the list.
      if (open.base) setOpen({ ...open, model: publicFormModelOf({ ...open.base, name: open.name }), dirty: false });
      else props.onDeleted?.();
      return;
    }
    if (!open.at) return;
    setBusy('discard');
    try {
      await client.reset(FORM_TYPE, open.model.name, { state: 'draft', packageId: open.at });
      onDraftSaved?.();
      setListNonce((n) => n + 1);
      const published = owners?.has(open.model.name) === true;
      setOpen(null);
      if (published) await openForm(open.model.name, open.owner);
      else props.onDeleted?.();
    } catch (err) {
      setNotice(refusalText(err));
    } finally {
      setBusy(null);
    }
  };

  // objectstack#43645 — Discard asks first and says what goes: the edits not
  // saved yet, and the saved draft with them where there is one. A form never
  // published lives only in that draft, so it is deleted.
  const discardQuestion = useDiscardQuestion();
  const askDiscard = () => {
    if (!open) return;
    const lost: string[] = [];
    if (open.dirty) lost.push(t('engine.studio.save.cancelLoses', locale));
    if (open.hasDraft) {
      const published = owners?.has(open.model.name) === true;
      lost.push(t(published ? 'engine.studio.publicForms.discardDraft' : 'engine.studio.publicForms.discardDraftUnpublished', locale));
    }
    discardQuestion.ask({ lost, onDiscard: () => void discard() });
  };

  const remove = async () => {
    if (!open || shippedByApp) return;
    setBusy('delete');
    setNotice(null);
    try {
      const at = open.at ?? open.owner;
      if (open.hasDraft && at) await client.reset(FORM_TYPE, open.model.name, { state: 'draft', packageId: at });
      if (owners?.has(open.model.name)) {
        const owner = owners.get(open.model.name) ?? at;
        await client.reset(FORM_TYPE, open.model.name, { packageId: owner ?? undefined });
      }
      toast.success(tFormat('engine.studio.publicForms.deleted', locale, { name: open.model.title || open.model.name }));
      onDraftSaved?.();
      emitMetadataRefresh();
      setOpen(null);
      setConfirmDelete(false);
      setListNonce((n) => n + 1);
      props.onDeleted?.();
    } catch (err) {
      setNotice(refusalText(err));
    } finally {
      setBusy(null);
    }
  };

  const newName = creating && creating.object && creating.slug ? newPublicFormName(creating.object, creating.slug) : '';
  const createProblem = creating ? addressProblem(creating.slug, newName, taken) : null;
  // The new form's name may be no other form's (published or only drafted).
  const nameTaken = !!newName && formNames.has(newName);

  const create = () => {
    if (!creating || !creating.object || !creating.title.trim() || createProblem || nameTaken) return;
    const model = newPublicFormModel(creating.object, creating.title.trim(), creating.slug, objectDef);
    setCreating(null);
    setOpen({ name: model.name, base: null, owner: null, hasDraft: false, at: readOnly ? null : packageId, live: null, model, dirty: true });
  };

  // A new form starts with the fields its object requires, once the object is read.
  React.useEffect(() => {
    setOpen((o) => {
      if (!o || o.base !== null || o.hasDraft || !objectDef) return o;
      const required = [...requiredOnForm(fillableFields(objectDef), o.model.public)];
      let model = o.model;
      for (const field of required) model = withField(model, field, null, new Set(required));
      return model === o.model ? o : { ...o, model };
    });
  }, [objectDef]);

  /** Ask to remove a field: refused, with the reason, for one the object requires. */
  const askRemoveField = (field: string) => {
    if (!open) return;
    if (removeFieldRefusal(field, requiredByObject)) {
      setNotice(tFormat('engine.studio.publicForms.requiredByObject', locale, { field: fieldLabel.get(field) ?? field }));
      return;
    }
    setNotice(null);
    edit(withoutField(open.model, field, requiredByObject));
  };

  const prefix = addressPrefix(props.formRoute);
  const problemText = (p: string | null) =>
    p === 'empty'
      ? t('engine.studio.publicForms.addressEmpty', locale)
      : p === 'shape'
        ? t('engine.studio.publicForms.addressShape', locale)
        : p === 'taken'
          ? t('engine.studio.publicForms.addressTaken', locale)
          : null;

  // The form that holds the open form's address, named as Setup's refusal names it.
  const holderText = (holder: AddressHolder | undefined) =>
    holder && open
      ? addressHolderShownName(holder, {
          title: publicFormShownName(publicFormItemOf(open.model, open.base), (name) =>
            objectDef?.name === name && typeof objectDef.label === 'string' ? objectDef.label : undefined,
          ),
          packageId: open.owner ?? open.at ?? packageId,
        }, packageNames)
      : '';

  const input =
    'h-8 w-full rounded-md border border-input bg-background px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60';
  const smallBtn =
    'inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium hover:bg-muted disabled:pointer-events-none disabled:opacity-50';
  const primaryBtn =
    'inline-flex h-7 items-center gap-1.5 rounded-md bg-primary px-2.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:pointer-events-none disabled:opacity-50';

  const editable = canWrite && !!open;

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="form-item-editor">
      {/* The editor's one toolbar row. */}
      <div className="flex flex-wrap items-center gap-2 border-b px-6 py-2">
        <h2 className="truncate text-sm font-semibold" data-testid="form-item-editor-title">
          {open ? open.model.title || open.model.name : t('engine.studio.publicForms.newTitle', locale)}
        </h2>
        {open && <span className="truncate font-mono text-xs text-muted-foreground">{open.model.name}</span>}
        {liveState && (
          <span className="ms-1 inline-flex items-center gap-1.5 text-xs" data-testid="public-form-live-state" data-on={liveState === 'on' ? 'true' : 'false'}>
            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${liveState === 'on' ? 'bg-primary' : 'bg-muted-foreground/50'}`} aria-hidden="true" />
            {t(liveState === 'on' ? 'engine.studio.publicForms.liveOn' : 'engine.studio.publicForms.liveOff', locale)}
          </span>
        )}
        {liveState && switchPath && (
          <Link
            to={switchPath}
            className="inline-flex items-center gap-1 text-xs font-medium text-primary underline-offset-4 hover:underline"
            data-testid="public-form-to-setup"
          >
            {t(liveState === 'on' ? 'engine.studio.publicForms.switchOffInSetup' : 'engine.studio.publicForms.switchOnInSetup', locale)}
            <ArrowUpRight className="h-3 w-3 rtl:-scale-x-100" aria-hidden="true" />
          </Link>
        )}
        <div className="ms-auto flex flex-wrap items-center gap-1.5">
          {open && (
            <>
              {open.hasDraft && !open.dirty && (
                <span className="inline-flex h-6 items-center rounded bg-primary/10 px-2 text-[11px] font-medium text-primary" data-testid="public-form-draft-chip">
                  {t('engine.studio.publicForms.draftChip', locale)}
                </span>
              )}
              {canWrite && (
                <>
                  <button type="button" className={smallBtn} onClick={askDiscard} disabled={busy !== null || (!open.dirty && !open.hasDraft)} data-testid="public-form-discard">
                    {t('engine.studio.publicForms.discard', locale)}
                  </button>
                  <button
                    type="button"
                    className={smallBtn}
                    onClick={() => void save()}
                    disabled={busy !== null || !open.dirty || !!problem || missing.length > 0}
                    data-testid="public-form-save"
                  >
                    {busy === 'save' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    {t('engine.studio.publicForms.saveDraft', locale)}
                  </button>
                  <button
                    type="button"
                    className={primaryBtn}
                    onClick={() => void publish()}
                    disabled={busy !== null || !open.hasDraft || open.dirty}
                    title={open.dirty ? t('engine.studio.publicForms.publishNeedsSave', locale) : undefined}
                    data-testid="public-form-publish"
                  >
                    {busy === 'publish' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    {t('engine.studio.publicForms.publish', locale)}
                  </button>
                </>
              )}
            </>
          )}
        </div>
      </div>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* The editor. */}
        <section className="min-h-0 flex-1 overflow-auto px-6 py-4" data-testid="public-form-editor">
          {creating ? (
            <div className="max-w-md space-y-3" data-testid="public-form-create">
              {!canWrite && <p className="rounded-md bg-muted px-3 py-2 text-xs">{t('engine.studio.publicForms.readOnly', locale)}</p>}
              <label className="block space-y-1">
                <span className="text-xs font-medium">{t('engine.studio.publicForms.object', locale)}</span>
                <select
                  className={input}
                  value={creating.object}
                  disabled={!canWrite}
                  onChange={(e) => setCreating((c) => (c ? { ...c, object: e.target.value } : c))}
                  data-testid="public-form-create-object"
                >
                  <option value="">{t('engine.studio.publicForms.pickObject', locale)}</option>
                  {(props.objects ?? []).map((o) => (
                    <option key={o.name} value={o.name}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-medium">{t('engine.studio.publicForms.title', locale)}</span>
                <input
                  className={input}
                  value={creating.title}
                  autoFocus
                  onChange={(e) =>
                    setCreating((c) =>
                      c ? { ...c, title: e.target.value, slug: c.slugTouched ? c.slug : slugFromTitle(e.target.value) } : c,
                    )
                  }
                  data-testid="public-form-create-title"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-medium">{t('engine.studio.publicForms.address', locale)}</span>
                <div className="flex items-center gap-1">
                  <span className="shrink-0 text-xs text-muted-foreground">{prefix}</span>
                  <input
                    className={input}
                    value={creating.slug}
                    onChange={(e) => setCreating((c) => (c ? { ...c, slug: e.target.value.trim(), slugTouched: true } : c))}
                    data-testid="public-form-create-address"
                  />
                </div>
                {creating.slug && (createProblem || nameTaken) && (
                  <span className="block text-xs text-destructive" data-testid="public-form-create-address-problem">
                    {nameTaken ? t('engine.studio.publicForms.addressTaken', locale) : problemText(createProblem)}
                  </span>
                )}
              </label>
              <p className="text-xs text-muted-foreground">{t('engine.studio.publicForms.newHint', locale)}</p>
              <div className="flex gap-2">
                <button
                  type="button"
                  className={primaryBtn}
                  onClick={create}
                  disabled={!canWrite || !creating.object || !creating.title.trim() || !!createProblem || nameTaken}
                  data-testid="public-form-create-confirm"
                >
                  {t('engine.studio.publicForms.create', locale)}
                </button>
                {props.onDeleted && (
                  <button
                    type="button"
                    className={smallBtn}
                    onClick={() =>
                      entered
                        ? discardQuestion.ask({
                            lost: [t('engine.studio.save.cancelLoses', locale)],
                            onDiscard: () => props.onDeleted?.(),
                          })
                        : props.onDeleted?.()
                    }
                    data-testid="public-form-create-cancel"
                  >
                    {t('engine.studio.publicForms.cancel', locale)}
                  </button>
                )}
              </div>
            </div>
          ) : !open ? (
            <div className="py-16 text-center text-sm text-muted-foreground" data-testid="public-form-pick">
              {notice || listError ? (
                <p role="alert" className="text-destructive" data-testid="public-form-notice">
                  {notice ?? listError}
                </p>
              ) : (
                <Loader2 className="mx-auto h-4 w-4 animate-spin" />
              )}
            </div>
          ) : (
            <div className="max-w-xl space-y-4">
              {!canWrite && <p className="rounded-md bg-muted px-3 py-2 text-xs">{t('engine.studio.publicForms.readOnly', locale)}</p>}
              {notice && (
                <div role="alert" className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive" data-testid="public-form-notice">
                  <span className="flex-1">{notice}</span>
                  <button type="button" aria-label={t('engine.studio.publicForms.dismiss', locale)} onClick={() => setNotice(null)}>
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
              {open.model.public && requiredUnserved.length > 0 && (
                <p className="rounded-md border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-xs" data-testid="public-form-required-not-served">
                  {tFormat('engine.studio.publicForms.requiredNotServed', locale, {
                    fields: requiredUnserved.map((f) => f.label).join(', '),
                  })}
                </p>
              )}
              {missing.length > 0 && (
                <p className="rounded-md border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-xs" data-testid="public-form-missing-required">
                  {tFormat('engine.studio.publicForms.missingRequired', locale, {
                    fields: missing.map((f) => fieldLabel.get(f) ?? f).join(', '),
                  })}
                </p>
              )}

              <div className="grid gap-3">
                <label className="block space-y-1">
                  <span className="text-xs font-medium">{t('engine.studio.publicForms.title', locale)}</span>
                  <input className={input} value={open.model.title} disabled={!editable} onChange={(e) => edit({ ...open.model, title: e.target.value })} data-testid="public-form-title" />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium">{t('engine.studio.publicForms.description', locale)}</span>
                  <textarea
                    className={`${input} h-16 py-1`}
                    value={open.model.description}
                    disabled={!editable}
                    onChange={(e) => edit({ ...open.model, description: e.target.value })}
                    data-testid="public-form-description"
                  />
                </label>
                {(open.model.public || open.model.addressOptional) && (
                <label className="block space-y-1">
                  <span className="text-xs font-medium">{t('engine.studio.publicForms.address', locale)}</span>
                  <div className="flex items-center gap-1">
                    <span className="shrink-0 text-xs text-muted-foreground">{prefix}</span>
                    <input
                      className={input}
                      value={open.model.slug}
                      disabled={!editable}
                      onChange={(e) => edit(withAddress(open.model, e.target.value.trim()))}
                      data-testid="public-form-address"
                    />
                  </div>
                  {problem && (
                    <span className="block text-xs text-destructive" data-testid="public-form-address-problem">
                      {problem === 'taken'
                        ? tFormat('engine.studio.publicForms.addressTakenBy', locale, { form: holderText(taken.get(open.model.slug)) })
                        : problemText(problem)}
                    </span>
                  )}
                  {!open.model.public && (
                    <span className="block text-2xs leading-4 text-muted-foreground" data-testid="public-form-address-optional">
                      {t('engine.studio.publicForms.addressOptional', locale)}
                    </span>
                  )}
                </label>
                )}
              </div>
              {open.model.public && !(liveState && switchPath) && (
                <p className="text-[11px] leading-4 text-muted-foreground" data-testid="public-form-switch-in-setup">
                  {t('engine.studio.publicForms.switchInSetup', locale)}
                </p>
              )}

              {/* Sections and their fields. */}
              <div className="space-y-3" data-testid="public-form-sections">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-muted-foreground">{t('engine.studio.publicForms.fields', locale)}</h3>
                  {editable && (
                    <button
                      type="button"
                      className={smallBtn}
                      onClick={() => edit(withSection(open.model, t('engine.studio.publicForms.newSection', locale)))}
                      data-testid="public-form-add-section"
                    >
                      <Plus className="h-3.5 w-3.5" /> {t('engine.studio.publicForms.addSection', locale)}
                    </button>
                  )}
                </div>
                {open.model.sections.map((section, si) => {
                  const offered = offerableFields(open.model, fields);
                  return (
                    <div
                      key={section.key}
                      className="rounded-md border"
                      data-testid={`public-form-section-${section.key}`}
                      onDragOver={(e) => {
                        if (dragging) e.preventDefault();
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (dragging) edit(withFieldMoved(open.model, dragging, section.key, section.fields.length));
                        setDragging(null);
                      }}
                    >
                      <div className="flex items-center gap-1 border-b px-2 py-1.5">
                        <input
                          className="h-7 flex-1 rounded border-none bg-transparent px-1 text-sm font-medium outline-none focus-visible:ring-1 focus-visible:ring-ring"
                          value={section.label}
                          placeholder={t('engine.studio.publicForms.sectionUnnamed', locale)}
                          aria-label={t('engine.studio.publicForms.sectionName', locale)}
                          disabled={!editable}
                          onChange={(e) => edit(withSectionLabel(open.model, section.key, e.target.value))}
                          data-testid={`public-form-section-label-${section.key}`}
                        />
                        {editable && (
                          <>
                            <button type="button" className={smallBtn} disabled={si === 0} aria-label={t('engine.studio.publicForms.moveUp', locale)} onClick={() => edit(withSectionMoved(open.model, section.key, -1))}>
                              <ArrowUp className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              className={smallBtn}
                              disabled={si === open.model.sections.length - 1}
                              aria-label={t('engine.studio.publicForms.moveDown', locale)}
                              onClick={() => edit(withSectionMoved(open.model, section.key, 1))}
                            >
                              <ArrowDown className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              className={smallBtn}
                              disabled={open.model.sections.length < 2}
                              title={t('engine.studio.publicForms.removeSectionHint', locale)}
                              aria-label={t('engine.studio.publicForms.removeSection', locale)}
                              onClick={() => edit(withoutSection(open.model, section.key))}
                              data-testid={`public-form-remove-section-${section.key}`}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                      <ul className="divide-y">
                        {section.fields.map((entry, fi) => {
                          const locked = requiredByObject.has(entry.field);
                          return (
                            <li
                              key={entry.field}
                              draggable={editable}
                              onDragStart={() => setDragging(entry.field)}
                              onDragEnd={() => setDragging(null)}
                              onDragOver={(e) => {
                                if (dragging) e.preventDefault();
                              }}
                              onDrop={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                if (dragging && dragging !== entry.field) edit(withFieldMoved(open.model, dragging, section.key, fi));
                                setDragging(null);
                              }}
                              className={`flex items-center gap-2 px-2 py-1.5 text-sm ${dragging === entry.field ? 'opacity-50' : ''}`}
                              data-testid={`public-form-field-${entry.field}`}
                            >
                              {editable && <GripVertical className="h-3.5 w-3.5 shrink-0 cursor-grab text-muted-foreground" aria-hidden="true" />}
                              <span className="flex-1 truncate">{fieldLabel.get(entry.field) ?? entry.field}</span>
                              {hiddenOnPublic.has(entry.field) && (
                                <span
                                  className="shrink-0 rounded bg-amber-500/10 px-1.5 py-0.5 text-[11px] text-amber-700 dark:text-amber-400"
                                  title={t('engine.studio.publicForms.notServedHint', locale)}
                                  data-testid={`public-form-not-served-${entry.field}`}
                                >
                                  {t('engine.studio.publicForms.notServed', locale)}
                                </span>
                              )}
                              <label
                                className="inline-flex items-center gap-1 text-xs text-muted-foreground"
                                title={locked ? t('engine.studio.publicForms.requiredLockedHint', locale) : undefined}
                              >
                                <input
                                  type="checkbox"
                                  checked={entry.required || locked}
                                  disabled={!editable || locked}
                                  onChange={(e) => edit(withRequired(open.model, entry.field, e.target.checked, requiredByObject))}
                                  data-testid={`public-form-required-${entry.field}`}
                                />
                                {t('engine.studio.publicForms.required', locale)}
                              </label>
                              {editable && (
                                <>
                                  <button type="button" className={smallBtn} disabled={fi === 0} aria-label={t('engine.studio.publicForms.moveUp', locale)} onClick={() => edit(withFieldMoved(open.model, entry.field, section.key, fi - 1))}>
                                    <ArrowUp className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    className={smallBtn}
                                    disabled={fi === section.fields.length - 1}
                                    aria-label={t('engine.studio.publicForms.moveDown', locale)}
                                    onClick={() => edit(withFieldMoved(open.model, entry.field, section.key, fi + 1))}
                                  >
                                    <ArrowDown className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    className={smallBtn}
                                    aria-label={t('engine.studio.publicForms.removeField', locale)}
                                    title={locked ? t('engine.studio.publicForms.requiredLockedHint', locale) : undefined}
                                    onClick={() => askRemoveField(entry.field)}
                                    data-testid={`public-form-remove-${entry.field}`}
                                  >
                                    <X className="h-3.5 w-3.5" />
                                  </button>
                                </>
                              )}
                            </li>
                          );
                        })}
                        {section.fields.length === 0 && (
                          <li className="px-2 py-2 text-xs text-muted-foreground">{t('engine.studio.publicForms.sectionEmpty', locale)}</li>
                        )}
                      </ul>
                      {editable && offered.length > 0 && (
                        <div className="border-t px-2 py-1.5">
                          <select
                            className="h-7 rounded-md border border-input bg-background px-1 text-xs"
                            value=""
                            onChange={(e) => {
                              if (e.target.value) edit(withField(open.model, e.target.value, section.key, requiredByObject));
                            }}
                            aria-label={t('engine.studio.publicForms.addField', locale)}
                            data-testid={`public-form-add-field-${section.key}`}
                          >
                            <option value="">{t('engine.studio.publicForms.addField', locale)}</option>
                            {offered.map((f) => (
                              <option key={f.name} value={f.name}>
                                {f.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* After submit. */}
              <div className="grid gap-3">
                <h3 className="text-xs font-semibold text-muted-foreground">{t('engine.studio.publicForms.afterSubmit', locale)}</h3>
                <label className="block space-y-1">
                  <span className="text-xs font-medium">{t('engine.studio.publicForms.thankYouTitle', locale)}</span>
                  <input
                    className={input}
                    value={open.model.thankYouTitle}
                    placeholder={open.model.public ? tLive('publicForm.thankYouTitle') : undefined}
                    disabled={!editable}
                    onChange={(e) => edit({ ...open.model, thankYouTitle: e.target.value })}
                    data-testid="public-form-thank-you-title"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium">{t('engine.studio.publicForms.thankYouMessage', locale)}</span>
                  <textarea
                    className={`${input} h-16 py-1`}
                    value={open.model.thankYouMessage}
                    placeholder={open.model.public ? tLive('publicForm.thankYouMessage') : undefined}
                    disabled={!editable}
                    onChange={(e) => edit({ ...open.model, thankYouMessage: e.target.value })}
                    data-testid="public-form-thank-you-message"
                  />
                </label>
                {open.model.public && !open.model.thankYouTitle.trim() && !open.model.thankYouMessage.trim() && (
                  <p className="text-[11px] leading-4 text-muted-foreground" data-testid="public-form-thank-you-default">
                    {tFormat('engine.studio.publicForms.thankYouDefault', locale, {
                      title: tLive('publicForm.thankYouTitle'),
                      message: tLive('publicForm.thankYouMessage'),
                    })}
                  </p>
                )}
              </div>

              {canWrite && !isNew && (
                <div className="border-t pt-3">
                  {shippedByApp ? (
                    <p className="text-xs text-muted-foreground" data-testid="public-form-delete-shipped">
                      {t('engine.studio.publicForms.deleteShipped', locale)}
                    </p>
                  ) : confirmDelete ? (
                    <div className="flex flex-wrap items-center gap-2 text-xs" data-testid="public-form-delete-confirm">
                      <span>{tFormat('engine.studio.publicForms.deleteConfirm', locale, { name: open.model.title || open.model.name })}</span>
                      <button
                        type="button"
                        className="inline-flex h-7 items-center rounded-md bg-destructive px-2.5 text-xs font-medium text-destructive-foreground disabled:opacity-50"
                        onClick={() => void remove()}
                        disabled={busy !== null}
                        data-testid="public-form-delete-yes"
                      >
                        {t('engine.studio.publicForms.delete', locale)}
                      </button>
                      <button type="button" className={smallBtn} onClick={() => setConfirmDelete(false)}>
                        {t('engine.studio.publicForms.cancel', locale)}
                      </button>
                    </div>
                  ) : (
                    <button type="button" className={`${smallBtn} text-destructive`} onClick={() => setConfirmDelete(true)} data-testid="public-form-delete">
                      <Trash2 className="h-3.5 w-3.5" /> {t('engine.studio.publicForms.delete', locale)}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </section>

        {/* Live preview: the runtime form, as the person filling it in sees it. */}
        {open && (
          <aside className="hidden w-[420px] shrink-0 flex-col overflow-auto border-s bg-sidebar p-4 lg:flex" data-testid="public-form-preview">
            <span className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              {t('engine.studio.publicForms.preview', locale)}
            </span>
            <div className="rounded-lg border bg-background p-4 [&_button[type=submit]]:pointer-events-none">
              {open.model.title && <h2 className="mb-1 text-lg font-semibold" data-testid="public-form-preview-title">{open.model.title}</h2>}
              {open.model.description && <p className="mb-3 text-sm text-muted-foreground">{open.model.description}</p>}
              <SchemaRendererProvider dataSource={props.previewDataSource as never}>
                <ObjectForm
                  key={`${open.model.object}:form:${open.model.name}`}
                  schema={
                    {
                      type: 'object-form',
                      objectName: open.model.object,
                      mode: 'create',
                      sections: previewSectionsOf(open.model, notServed),
                      // The live page names its button by the form's own label,
                      // else Submit, and draws no Cancel at a public address; a
                      // form an action opens draws Cancel unless it hides it.
                      showCancel: !open.model.public && !(isDoc(open.base?.buttons?.cancel) && open.base.buttons.cancel.show === false),
                      ...(!open.model.public && isDoc(open.base?.buttons?.cancel) && pickLocalized(open.base.buttons.cancel.label, language)
                        ? { cancelText: pickLocalized(open.base.buttons.cancel.label, language) }
                        : {}),
                      showSubmit: !(isDoc(open.base?.buttons?.submit) && open.base.buttons.submit.show === false),
                      submitText: pickLocalized(isDoc(open.base?.buttons?.submit) ? open.base.buttons.submit.label : undefined, language) || tLive('publicForm.submit'),
                    } as never
                  }
                  dataSource={props.previewDataSource as never}
                />
              </SchemaRendererProvider>
            </div>
          </aside>
        )}
      </div>
      {discardQuestion.dialog}
      {liveQuestion.dialog}
      {clash.dialog}
    </div>
  );
}

/** What a Studio area hands the form editor beyond its routed address. */
export interface FormItemPageHostProps {
  /** On a read-only base, its customization package (the area's surface owns it). */
  customization?: StudioBaseCustomization | null;
  publishNonce?: number;
  onDraftSaved?: (saved?: StudioSavedDraft) => void;
}

/**
 * The `form` item's page (`registerMetadataResource`'s `EditPage` and
 * `CreatePage` for `form`): the editor on the routed item, or on a new form at
 * `…/form/new`. Its package is the area's (Studio), else the list's
 * `?package=`; a Studio area hands in the read-only base's customization.
 */
export function FormItemPage({ name, customization = null, publishNonce, onDraftSaved }: { name: string | null } & FormItemPageHostProps): React.ReactElement {
  const host = useMetadataAreaHost();
  const [search] = useSearchParams();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const client = useMetadataClient();
  const locale = useMetadataLocale();
  const adapter = useAdapter();
  const formRoute = useHref('/f');
  const { objects } = useMetadata() as { objects?: Array<{ name?: unknown; label?: unknown }> };
  const listed = search.get('package');
  const packageId = host ? host.packageId : listed && listed !== 'all' ? listed : null;
  const previewDataSource = React.useMemo(() => formPreviewSource(adapter as object | null, null), [adapter]);
  const objectChoices = React.useMemo<FormEditorObject[]>(
    () =>
      (objects ?? [])
        .filter((o): o is { name: string; label?: unknown } => typeof o?.name === 'string' && !!o.name)
        .map((o) => ({ name: o.name, label: typeof o.label === 'string' && o.label ? o.label : o.name }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    [objects],
  );
  // The list's address: the item's (or `new`) segment off the path, the query kept.
  const listPath = pathname.replace(/\/[^/]+\/?$/, '');
  const query = search.toString();
  return (
    <FormItemEditor
      key={name ?? '~new'}
      name={name}
      client={client}
      packageId={packageId}
      readOnly={host?.readOnly === true}
      customization={customization}
      publishNonce={publishNonce}
      onDraftSaved={onDraftSaved}
      onCreated={(created, at) => {
        const next = new URLSearchParams(search);
        if (!host && at) next.set('package', at);
        navigate(`${listPath}/${encodeURIComponent(created)}?${next.toString()}`, { replace: true });
      }}
      onDeleted={() => navigate(`${listPath}${query ? `?${query}` : ''}`)}
      locale={locale}
      previewDataSource={previewDataSource}
      objects={objectChoices}
      formRoute={formRoute}
    />
  );
}

/** `registerMetadataResource({ type: 'form', EditPage })`: the routed item. */
export function FormItemEditPage({ name }: { type: string; name: string }): React.ReactElement {
  return <FormItemPage name={name} />;
}

/** `registerMetadataResource({ type: 'form', CreatePage })`: a new form. */
export function FormItemCreatePage(_props: { type: string }): React.ReactElement {
  return <FormItemPage name={null} />;
}
