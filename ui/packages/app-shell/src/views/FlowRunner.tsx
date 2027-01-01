/**
 * FlowRunner — renders the interactive `screen` of a paused screen-flow run
 * (framework screen-flow runtime, ADR-0019) and resumes it with the collected
 * input.
 *
 * A `type: 'flow'` action launches a flow; when the run pauses at a `screen`
 * node the launch response carries `{ status: 'paused', runId, screen }`. The
 * host view (ObjectView / RecordDetailView) opens this modal with that state.
 * On submit it POSTs `/api/v1/automation/{flow}/runs/{runId}/resume` with the
 * field values as `inputs`; a `paused` response renders the next screen
 * (multi-screen wizards), a terminal response closes and refreshes the view.
 *
 * The screen BODY (flat fields / object-form) is rendered by the shared
 * {@link ScreenView} — the same renderer the Studio design preview reuses, so
 * the two can never drift (cf. #1927).
 *
 * ## The resume RESULT has to reach the user (`c40f3b8ca`)
 *
 * A dogfood walkthrough reported that a `400 FLOW_FAILED` and a successful run
 * "render identically: the dialog closes and the page is unchanged". Half of
 * that was already fixed by the time it was triaged — `interpretFlowResponse`
 * reads the ADR-0112 envelope and the `toast.error` below has carried its prose
 * since #4899 — but three gaps survived, and they are what this component now
 * answers:
 *
 * 1. **A terminal failure closed the dialog, taking the user's input with it.**
 *    The reason it closed is still sound and is NOT reversed here: on a
 *    `FLOW_FAILED` the engine has already consumed the suspension
 *    (resume-once), so a retry can only reach "No suspended run", and offering
 *    one is a lie. What #4899 concluded from that — *close* — is one way to
 *    withhold the dead retry, and it is the expensive one: the user has just
 *    typed a form they can no longer see, and the sentence explaining the
 *    refusal names a value that is now gone from the screen. So the dialog
 *    stays OPEN and the run's disposition is expressed the narrow way instead:
 *    `retryable === false` withdraws the submit affordance (the flat footer
 *    swaps Submit for a single Close; an `object-form` step drops `showSubmit`,
 *    which also stops a second Save from creating a DUPLICATE record — its
 *    first one was already persisted before the resume failed). Nothing offers
 *    a retry that cannot work; the input and the reason stay on screen
 *    together.
 * 2. **The message had one carrier, and it was the transient one.** The toast
 *    is kept — it is the console's failure idiom and it is viewport-fixed —
 *    and an inline destructive `Alert` (`role="alert"`) now carries the same
 *    sentence inside the dialog, next to the values that produced it. It sits
 *    above the scrolling body (objectui#12080), so it stays in view however
 *    far a tall screen is scrolled.
 * 3. **Success invalidated the wrong thing.** Both hosts answer `onComplete`
 *    with `notifyDataChanged({ objectName: <this page's object> })`, which is
 *    the record the user is LOOKING at — never the record the flow WROTE. The
 *    reported run created a `crm_quote` from an Opportunity page, so the
 *    related list that would now contain it was never told, and the quote did
 *    not appear until a manual reload. This component cannot know which objects
 *    a flow touched (reading that out of the flow's output is a contract
 *    question, deliberately not answered here), so it invalidates `'*'` — the
 *    same scope, for the same stated reason, that `RecordDetailView`'s manual ⟳
 *    uses: everything mounted refetches in place over the #2269 bus, with no
 *    remount, so tab / scroll / inline-edit state all survive (AGENTS.md §5 #8).
 *
 * ## A REFUSED end is a notice, not a completion (objectui#7707)
 *
 * A flow can now end by saying no: an `end` node declaring `outcome: 'refused'`
 * carries a `message` template the engine interpolates per-record, and the run
 * records `refused` — terminal like `completed`, distinct from `failed` because
 * nothing went wrong (the maintainer ruling on objectstack#14945, whose contract
 * half is on the installed `@objectstack/spec` surface).
 *
 * Before that outcome existed the only channel that could interpolate
 * per-record text was a message-only `screen` node, which is an INPUT step
 * wearing a notice's clothes: it renders Submit, and submitting resumes the run
 * to `end`, where the terminal-success branch below toasted `Flow "…"
 * completed` at a user who had just been told the run was refused.
 *
 * So on `refused` this component renders the engine's sentence as a plain
 * (non-destructive) notice and takes the terminal disposition it already had a
 * route to: Submit withdrawn, a single Close. What it does NOT do is as ruled
 * as what it does — no toast of either colour, no `onComplete`, no
 * invalidation. The invoking action stays quiet on its own account, exactly as
 * today: a paused run returns `{ success: true, silent: true, handedOff: true }`
 * and `silent` suppresses the action's `successMessage` at the ActionRunner's
 * toast sink (`handedOff` keeps the action's `onSuccess` hop from firing).
 * ⛔ That last part is a thing that WORKS — it is pinned, not touched.
 *
 * ## A refused end shows the message alone (objectui#13342)
 *
 * The notice used to sit above the screen the run had paused on, and that
 * screen stayed mounted under it: its inputs visible and editable, the values
 * going nowhere, since a refused run is never resumed. So on `refused` the
 * screen body is no longer rendered — the dialog keeps its header (the flow's
 * label and the step's heading, which still say what was being done), the
 * notice, and the Close. An `object-form` step's Close came from the form's
 * own button bar, which went with the body, so a refused run draws the
 * runner's footer on that step too; the dialog takes the narrow width, since
 * nothing wide is left in it.
 *
 * Only `refused` takes this. A terminal FAILURE keeps the screen and its
 * values under the reason on purpose (the resume-RESULT section above): there
 * the user is reading why what they typed was not accepted. And a screen still
 * waiting for input renders exactly as before.
 *
 * ## The invoking action's `successMessage` closes the run (objectui#12234)
 *
 * The `silent` above holds the action's message back AT THE PAUSE, because
 * nothing has completed yet. It used to be held back for good: the run then
 * completed here, and this toast knew only the FLOW's words, so an action
 * declaring "Case escalated" closed on the generic `Flow "…" completed`. The
 * same action whose run did not pause got its own message from the action
 * runner, so the copy a user read depended on whether the flow happened to
 * ask for input.
 *
 * So the launch host hands the action's message over with the run
 * (`ScreenFlowState.actionSuccessMessage`), and the terminal-success toast
 * reads, in order: that message, the flow's own `successMessage`, the
 * catalog's flow-completed sentence. The action's copy wins over the flow's
 * for the reason above — it is what the same click shows when the run does
 * not pause. It is handed over already localized: every surface that
 * dispatches a declared action runs it through `useActionTextLocalizer`
 * first, and the handler receives that copy, so there is no second
 * localization step here. Nothing else moves: the pause stays silent, an
 * intermediate step toasts only a record it saved (objectstack#26578, below),
 * and a `refused` or failed end still shows no success toast.
 *
 * The order of the first two is not this file's: it is `flowSuccessCopy` in
 * `utils/flowResponse`, which a run that goes straight through follows too
 * (objectui#12274). This file adds only its own default, the catalog's
 * sentence.
 *
 * ## A run that goes on into a wait is not called completed (objectstack#44726)
 *
 * A resume can pause the run again with no screen: the next step is a `wait`,
 * an approval, or a call answered later. There is nothing more to answer here,
 * so the dialog ends as on completion (`notifyDataChanged`, `onComplete`: the
 * steps before the pause may have written). The toast is `flowWaitingCopy`
 * (`utils/flowResponse`), as on a launch: the invoking action's
 * `successMessage`, whose author knows what the click starts, else the sentence
 * that the flow is waiting (`announceFlowWaiting`). The flow's own
 * `successMessage` is not shown, because the run has not ended.
 *
 * ## The AUTHOR's copy is localized; the chrome is not (objectui#5920, objectstack#28054)
 *
 * A screen's heading, its body text, each field's copy and each option's
 * label, and the flow's own completion and failure toasts are the flow
 * author's words; an app's translation bundle carries them under `flows.FLOW`
 * (`TranslationData.flows`, the vocabulary objectstack#7646 declared and
 * objectstack#22507 extended). Who translates each is the spec's ruling:
 *
 * - **The heading and the body text are served already translated.** Both
 *   are `{{ }}` templates the engine renders per run, so it picks the
 *   translated template in the run's locale before it fills the holes
 *   (maintainer ruling A on objectstack#22507: "a client overlay never
 *   touches a server-rendered slot"). This dialog draws `ScreenSpec.title`
 *   and `ScreenSpec.description` exactly as served, and overlays neither —
 *   an overlay here would put the raw translated template back, holes drawn
 *   literally.
 * - **Each field's copy and option labels are overlaid here.** The server
 *   forwards a field verbatim, and the client already holds both addresses,
 *   `ScreenSpec.nodeId` and `ScreenFieldSpec.name` (why objectstack#11287
 *   picked the client side). The per-field overlay walks the spec's
 *   `FLOW_SCREEN_FIELD_COPY_KEYS` (`label`, `placeholder`, `inlineHelpText`
 *   today) — imported, never retyped, so a key the spec adds or drops reaches
 *   this dialog without an edit here — and a field's `options` go through the
 *   spec's `resolveFlowScreenFieldOptions`, each option addressed by its value
 *   read as text. Every key, and every option, falls back to the authored
 *   string on its own.
 * - **The flow's own toasts are served already translated, too.**
 *   `FlowSchema.successMessage` and `errorMessage` are `{{ }}` templates the
 *   engine renders at the run's terminal exit (objectstack#28054), so it picks
 *   their translations as it picks the heading's, and `interpretFlowResponse`
 *   (`utils/flowResponse`) answers them as served, for the resume and both
 *   launch hosts alike.
 *
 * WHERE the bundle comes from is the channel the console already has:
 * `activeFlowsBundle` (`@object-ui/i18n`) reads the `flows` group back out
 * of the i18next resource tree the provider loaded, for the active language,
 * with the fallback locales' groups when the server declares a fallback chain
 * (`flowsResolveOptions`, objectstack#36809). There is no second loader.
 *
 * Deliberately NOT localized here: the runner chrome (Cancel / Submit /
 * Submitting… / the terminal toast's default sentence) — the console's own
 * words, ruled into its message catalog (objectstack#7646). The flow NAME
 * inside that sentence is not chrome; see the objectui#11092 section below.
 *
 * ## The flow is named by its label, in the user's language (objectui#11092)
 *
 * The runner used to name the flow only by its API name, and only in the
 * completion toast. Every answer that evaluated the flow now carries the
 * flow's authored label (`AutomationResult.flowLabel`, objectstack#20633),
 * lifted once by `interpretFlowResponse` and handed in on
 * {@link ScreenFlowState}; a resume answer that pauses again replaces it. The
 * name the user reads resolves as: the active language's `flows.<flow>.label`,
 * then the served `flowLabel`, then the API name (an answer from a backend
 * that serves no label). The first two steps are the spec's `translateFlow`,
 * read from the same bundle the screen copy above is, so the address is the
 * spec's and there is still no second loader.
 *
 * It is drawn in two places: a line above the screen heading in the dialog
 * header (the heading stays the step's own title, and stays the dialog's
 * accessible name), and the completion toast, in place of the API name.
 *
 * Chrome goes through `@object-ui/i18n` (via the `@object-ui/react` re-export)
 * like its neighbours; the only English left in this file is the inline
 * `defaultValue` each key carries, which `check:i18n-keys` pins to its `en`
 * value. The server's own refusal sentence is passed through untranslated by
 * design — it is prose the backend composed, not a string with a key.
 *
 * ## A long screen still reaches its Submit (objectui#12080)
 *
 * The dialog is height-bounded on every screen, not only on an `object-form`
 * step: at most `90vh` tall, with the header (and any notice under it) on top,
 * the screen body in the ONE scrolling region, and the footer below it. The
 * upstream `DialogContent` has no height bound, so a flat screen taller than
 * the window used to overflow both edges of a fixed, scroll-locked overlay —
 * the heading above the top, Submit below the bottom, and nothing a mouse
 * wheel could move. Keeping the footer OUTSIDE the scrolling region is what
 * keeps Submit on screen however long the screen is.
 *
 * Width follows the screen's length, not a layout key: no spec key asks for
 * one, and the renderer can size by content. A flat screen declaring more
 * than {@link NARROW_SCREEN_MAX_FIELDS} fields gets the `object-form` step's
 * wider dialog and two columns from `sm` up; a shorter one keeps the narrow
 * single column it always had. The count is the DECLARED one, so a field a
 * `visibleWhen` reveals mid-edit never makes the dialog jump width.
 * `ActionParamDialog` takes the same bound for a long `params` list.
 *
 * ## A file field holds Submit until its upload settles (objectstack#25801)
 *
 * A `type: 'file'` screen field is the platform upload widget ({@link ScreenView}),
 * and its value is the uploaded file's id only once the upload settles. So the
 * screen body renders inside an uploading scope (`useUploadingScope`, the
 * aggregation the record form gates its Save on), and while any upload in it
 * is in flight Submit is disabled and reads the widget's own "Uploading…" —
 * the same answer `ActionParamDialog` gives its Confirm. The scope also holds
 * past an unmount, so an upload still running cannot be outrun by a Submit.
 * The values then go out through `screenResumeValues`, which reduces each file
 * field to its bare id: the engine reads `'file'` as a value domain and refuses
 * anything else.
 *
 * ## A step between screens toasts only a record it saved (objectstack#26578)
 *
 * Every step of a wizard used to answer its pause with `Saved — next step`,
 * including a flat step that only collected variables: in a five-step wizard
 * whose record is created on step 3, steps 1 and 2 told the user something was
 * saved when nothing was. So the between-steps toast now follows what this
 * dialog itself persisted: an `object-form` step has written its record (the
 * form calls `onSuccess` only after the write lands, and passing `onSuccess`
 * is what silences the form's own confirmation), so it keeps the toast; a flat
 * step wrote nothing here, and the next screen appearing is its whole answer.
 * The terminal toasts are untouched.
 *
 * ## A step says Next or Submit, and counts itself only when it can (objectstack#26657)
 *
 * The flat footer's button used to read Submit on every step, so a requester
 * believed the whole wizard was submitted on step 1. Which step is the last
 * is a fact of the flow graph, and a flow can branch after any screen, so
 * the engine answers it on the paused screen (`ScreenSpec.progress`) and
 * this dialog ⛔ never walks the graph itself:
 * - `nextScreen` `'certain'` or `'possible'` reads `common.next` — a later
 *   screen may still come, and a step that turns out to finish the run is
 *   answered by the completion toast; `'none'` reads `common.submit`.
 * - The step counter (`form.stepOf`, the wording the form wizard already
 *   uses) is drawn beside the flow's name only when the engine served both
 *   `step` and `stepCount`, which it does only where every path agrees. A
 *   branch or a loop leaves the count out rather than drawing a wrong one.
 * - No `progress` at all — a server that predates it, or a screen of a child
 *   run whose graph cannot see the parent's — keeps Submit and no counter,
 *   exactly as before.
 * The `object-form` step's own button (`flowRunner.saveAndContinue`) is the
 * form's, and is not relabelled here.
 *
 * ## An empty required field is refused AT the field (objectstack#26882)
 *
 * Submit with a required field left empty used to answer with one toast
 * naming the fields and nothing else: no message at the field, no
 * `aria-invalid`, focus left on Submit. A toast is transient and sits apart
 * from the dialog, so the refusal read as a button that did nothing. The
 * dialog now answers the way the record form does, and only that way: each
 * missing field shows `validation.required` ("Due Date is required") under its
 * control, the control is marked `aria-invalid` and names the message in its
 * `aria-describedby` ({@link ScreenView}), and focus moves to the first missing
 * field in screen order. There is no toast — the record form raises none for a
 * client-side refusal either, since every field it refuses carries its own
 * message. Submit stays where it was, and no resume request is made. Editing a
 * field retires its own message; the next Submit checks again.
 *
 * A value of spaces is no answer either (objectstack#37526): the check trims,
 * as the engine's does, so a required text field holding only whitespace is
 * refused here with the same message an empty one gets, instead of reaching
 * the engine.
 *
 * ## A refusal from the ENGINE is placed at its fields too (objectstack#37526)
 *
 * A retryable one (`INVALID_SCREEN_INPUT`, the declared field contract,
 * checked before the suspension is consumed) keeps the screen, the values and
 * Submit. Its findings arrive in `error.details.fields`, one `{ field, code }`
 * per violated field, and each field on screen it names is marked the way the
 * client's own refusal marks it, in the display language and by the label
 * shown: `required` as `validation.required`, a bound as `validation.min` /
 * `max`, anything else as `flowRunner.fieldNotAccepted`; focus moves to the
 * first. The banner and the toast read `flowRunner.invalidScreenInput`. The
 * engine's sentence is never shown: it names the screen's declared fields by
 * their API names, and it stays in the server log and the API body for the
 * callers it is written for. A server that serves no findings still gets the
 * catalog's sentence, with no field marked.
 *
 * ## A record the person cannot read (objectstack#43185)
 *
 * `404 RECORD_NOT_FOUND` on a resume names a record this step's answer carries,
 * and the run is still paused on it. A flat screen keeps its values and Submit,
 * so another record can be picked. An `object-form` step does not: its record
 * is saved already and there is no other to pick, so a second Save would only
 * write a duplicate and be refused again. Submit is withdrawn there, and the
 * dialog says the record was saved (`flowRunner.savedRecordHidden`): the
 * server's sentence, "does not exist, or you do not have access", reads as a
 * failed save to the person who just made it.
 *
 * ## A form's record is saved once (objectstack#44576)
 *
 * An `object-form` step writes its record BEFORE the run is resumed, so from
 * that write on, the form has nothing left to save, whatever the resume
 * answers. It used to keep its Save after a retryable failure (a `503`, a
 * dropped connection), and a form with line items kept it live while the first
 * resume was still unanswered: each press stored another record.
 *
 * So the runner holds what the saved step owes the run ({@link SavedStep}) and
 * takes the form out of use at once: its button bar goes, and its body is
 * `inert`, because a form with one input also submits on Enter with no button
 * drawn. The runner's own footer takes over:
 * - **While the resume is unanswered:** a disabled Submitting….
 * - **After a retryable failure:** the form goes, the dialog names the record
 *   that was saved (`recordSaveMessage`, the words every other save surface
 *   uses), and Retry resumes the run with that record's id. It never saves.
 * - **After a terminal one:** Close alone, under the form's values, and the
 *   same sentence naming the saved record, as a link to its page where the
 *   console can route there (objectstack#44756): a person shown only the
 *   failure starts the flow again and saves the record a second time. Not
 *   linked under Retry, where the run can still go on, and not said beside
 *   `flowRunner.savedRecordHidden`, whose own sentence says it already.
 *
 * A further screen ends the hold; its own form saves its own record.
 *
 * A terminal refusal (a `refused` end, or a node failing after the resume
 * consumed the suspension) withdraws Submit as the sections above say: the
 * run is over, and only a new run, or an operator's `restore-suspension`, can
 * accept input again.
 *
 * ## A result screen is acknowledged, never cancelled (objectstack#26902)
 *
 * A flow can end on a screen that only shows what it did: every field a
 * `record_link` ({@link isDisplayOnlyScreen}), such as a lead conversion's
 * last screen linking the account, contact and opportunity it created. That
 * screen used to draw Cancel + Submit, and Cancel and the dialog close only
 * dismissed the dialog: the run stayed suspended, `onComplete` never fired, so
 * the page behind still showed the lead as it was before the conversion, and
 * "Cancel" read as if it could undo records already written.
 *
 * So on such a screen the footer is one primary Done (`common.done`), and
 * Done, the close button, Escape and a click outside all do the same thing:
 * resume the run with no inputs (the engine refuses any value under a record
 * link's name, and completes on the empty resume) and take the answer exactly
 * as Submit does — the completion toast, `notifyDataChanged`, `onComplete`; a
 * further screen if the run pauses again; the banner if the resume fails.
 * While that resume is in flight the dialog cannot be dismissed, as on Submit.
 * Once a resume has failed, closing goes back to a plain close: Done stays
 * the retry, but an outage must never leave the user with a dialog that every
 * way out answers by trying the same request again.
 *
 * It applies only where the screen is the end of the line. A display-only
 * step the engine says another screen follows (`progress.nextScreen` other
 * than `'none'`) keeps Cancel + Next: there Cancel abandons a wizard, which is
 * still a real choice, and an X that resumed would open the next step instead
 * of closing. A screen with no fields at all is not display-only either (see
 * {@link isDisplayOnlyScreen}), and a terminal failure or a refusal keeps its
 * single Close.
 *
 * ## A step the run already left is never submitted again (objectstack#36831)
 *
 * A resume can finish on the server while its answer never reaches this
 * dialog intact: a gateway times out or the connection drops while the run
 * writes, so the browser gets a `504` or a thrown fetch. Both used to read as
 * "the suspension was not consumed", which is true only of a request that never
 * arrived. The dialog kept the step with Submit live, and the next press sent
 * that step's values to whatever screen the run had moved on to — HotCRM's
 * quote wizard had already created the quote, and the user read the engine's
 * `INVALID_SCREEN_INPUT` sentence naming fields of a screen they never saw.
 *
 * So before any retry is offered — on no answer at all, and on every failure
 * `interpretFlowResponse` calls retryable — the dialog re-reads where the run
 * stands through the route's refresh-safe screen read
 * (`GET .../runs/RUN/screen`) and compares the screen it waits on with this
 * one by `nodeId` and `visitId`, the contract's own correlation of a resume to
 * its pause:
 * - **Another screen:** the step went through. The dialog shows that screen,
 *   with a plain notice saying so (`flowRunner.alreadySubmitted`) and no error
 *   toast or banner.
 * - **No screen (`404`):** the run waits on no screen any more — it ended,
 *   failed, or a resume holds it right now. Submit is withdrawn with a plain
 *   notice (`flowRunner.noLongerWaiting`), and mounted readers refetch.
 * - **This screen, or no usable answer:** a real retry, shown exactly as
 *   before. A genuine refusal of this screen's values keeps its sentence.
 *
 * The notices are the console's catalog words, so a stale submit never shows
 * the engine's sentence. A loop that shows the same screen node again, or a
 * called flow whose screen has the same node id, differs by `visitId`
 * (objectstack#45783). A screen that has none is told apart by `nodeId` alone.
 *
 * The read above only helps a dialog whose request failed. A second tab still
 * on the old step has no failure to read, and its submit used to be taken by
 * whatever step the run showed: a field of the same name was filled, and an
 * empty answer confirmed a step with no fields unseen (objectstack#45278). So every resume names the step it answers
 * (`screenNodeId`) and the one showing of it (`screenVisitId`, where the screen
 * has a `visitId`). Once the run has left that step the server refuses it with
 * `409` and stores nothing, and the dialog re-reads the run as above: the tab
 * shows the current step, empty, with the same notice.
 *
 * ## Following a record link ends the dialog (objectstack#36849)
 *
 * A `record_link` field leads to another record's page, and the host holds
 * only the run's LAUNCH state — the step the run first paused on; every later
 * step lives in this component. A record page redraws its loading skeleton on
 * every object or record change, so a dialog left open across the link's
 * navigation unmounted with it and came back from that launch state: step one,
 * its inputs and a live Next, which posted step one's values to a run already
 * past it.
 *
 * So following a link in this window (`ScreenView`'s `onRecordLinkFollow`; a
 * new-tab click leaves the dialog alone) ends the dialog through the same door
 * as its close button, before the route changes: the host is told to close at
 * once (`onClose`), so whatever it draws on the record page holds no run. On a
 * result screen the run is then completed exactly as Done completes it (the
 * resume-RESULT and result-screen sections above): the empty resume, its
 * toast, `notifyDataChanged`, `onComplete`. Its answer arrives after the
 * dialog is gone, so a failure is told by its toast alone. On any other screen
 * the link closes as Cancel does and resumes nothing; while a resume is in
 * flight, or after one has failed, it only closes, as the close button does.
 *
 * ## A host keeps this dialog mounted across its own redraws (objectstack#36951)
 *
 * This component is the one holder of a run's current step, so a host must
 * never unmount it while a run is open: it would come back from the launch
 * state above. The record page draws it beside the page, at the same place in
 * its skeleton, early states and page alike, so a route change the dialog did
 * not make (the browser's Back or Forward) leaves the step, its values and its
 * Next where they were. Following a record link still ends the dialog as the
 * section above says: there the user chose to leave the run.
 */
import { Suspense, useEffect, useState } from 'react';
import {
  Alert,
  AlertDescription,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
  DIALOG_VIEWPORT_GUTTER,
  Button,
  cn,
} from '@object-ui/components';
import { notifyDataChanged, useObjectTranslation, useSafeFieldLabel } from '@object-ui/react';
import { recordSaveMessage, useObjectLabel, type TranslateFn } from '@object-ui/i18n';
import { UploadingScopeProvider, useUploadingScope } from '@object-ui/fields';
import { announceActionWrite, refusalToast, type ActionCopyTemplate } from '@object-ui/core';
import {
  FLOW_SCREEN_FIELD_COPY_KEYS,
  resolveBundleLocale,
  resolveFlowScreenFieldOptions,
} from '@objectstack/spec/browser-safe';
import type { ResolveOptions, TranslationBundle } from '@objectstack/spec/system';
import type { AutomationResult } from '@objectstack/spec/contracts';
import { toast } from 'sonner';
import {
  RecordLinkWhereRouted,
  ScreenView,
  isDisplayOnlyScreen,
  isObjectFormScreen,
  initialScreenValues,
  screenFieldBoundViolations,
  screenFieldControlId,
  screenFields,
  screenResumeValues,
  visibleScreenFields,
  type ScreenFieldSpec,
  type ScreenSpec,
} from './ScreenView.js';
import { flowSuccessCopy, flowWaitingCopy, interpretFlowResponse, type ScreenInputFinding } from '../utils/flowResponse.js';
import { announceFlowDroppedFields, announceFlowRefusedWrites, announceFlowWaiting, displayFlowLabel } from '../utils/flowLaunch.js';
import { activeFlowsBundle, flowsLocaleChain, flowsResolveOptions, type FlowsTranslation } from '@object-ui/i18n';

export type { ScreenSpec, ScreenFieldSpec } from './ScreenView.js';

/**
 * The most declared fields a flat screen keeps the narrow single-column dialog
 * for; a longer one gets the wide two-column dialog (objectui#12080 — see the
 * header). Eight is the most single-line fields the narrow column was
 * measured to show whole, with no scrolling, inside the `90vh` bound on a
 * 1440×900 window — a reading taken once in Chromium for objectui#12080 and
 * recorded on its pull request; nothing here re-derives it.
 */
const NARROW_SCREEN_MAX_FIELDS = 8;

/** The per-field copy node, `flows.<flow>.screens.<node_id>.fields.<field_name>`. */
type FlowScreenFieldTranslation = NonNullable<
  NonNullable<NonNullable<FlowsTranslation[string]['screens']>[string]['fields']>[string]
>;

/** One field with the spec's per-field copy keys overlaid, each key falling back to the authored value. */
function overlayFieldCopy(field: ScreenFieldSpec, copy: FlowScreenFieldTranslation | undefined): ScreenFieldSpec {
  if (!copy) return field;
  let next = field;
  for (const key of FLOW_SCREEN_FIELD_COPY_KEYS) {
    const translated = copy[key];
    if (typeof translated === 'string' && translated.length > 0) next = { ...next, [key]: translated };
  }
  return next;
}

/**
 * One field's option labels through the spec's `resolveFlowScreenFieldOptions`
 * (objectui#12075), each option addressed by its value read as text and
 * falling back to its authored label. The field comes back as-is when the
 * resolver answers the same array, its "nothing resolved" signal.
 */
function overlayFieldOptions(
  field: ScreenFieldSpec,
  flowName: string,
  nodeId: string,
  bundle: TranslationBundle,
  resolveOptions: ResolveOptions,
): ScreenFieldSpec {
  // Handed the two members it reads: the served `ScreenFieldSpec` is an
  // interface, so it does not meet the resolver's open `FlowScreenFieldLike`.
  const options = resolveFlowScreenFieldOptions(
    bundle,
    flowName,
    nodeId,
    { name: field.name, options: field.options },
    resolveOptions,
  );
  if (options === field.options) return field;
  // The resolver copies each served option and replaces only its `label` with
  // a string, so the answer has the served shape.
  return { ...field, options: options as ScreenFieldSpec['options'] };
}

/**
 * The screen as the user should read it: each field's copy through
 * `FLOW_SCREEN_FIELD_COPY_KEYS` and its option labels through
 * `resolveFlowScreenFieldOptions`. The heading and the body text are drawn as
 * served — the engine already translated them (objectstack#22507 ruling A, see
 * the header) — and everything else is the payload, untouched. With no bundle
 * the input comes back as-is.
 *
 * Each copy key walks the locales the resolvers walk (`flowsLocaleChain`: the
 * active language, then the server's declared fallback chain, objectstack#36809),
 * so a key the active language lacks reads the fallback locale's copy before
 * the authored one, on its own.
 */
function localizeScreen(
  screen: ScreenSpec,
  flowName: string,
  bundle: TranslationBundle | undefined,
  resolveOptions: ResolveOptions,
): ScreenSpec {
  if (!bundle || !Array.isArray(screen.fields)) return screen;
  // Overlaid last locale first, so the earlier one in the walk wins each key.
  const fieldCopies = flowsLocaleChain(resolveOptions)
    .map((code) => resolveBundleLocale(bundle, code))
    .map((locale) => (locale === undefined ? undefined : bundle[locale]?.flows?.[flowName]?.screens?.[screen.nodeId]?.fields))
    .reverse();
  const fields = screen.fields.map((field) =>
    overlayFieldOptions(
      fieldCopies.reduce((next, copy) => overlayFieldCopy(next, copy?.[field.name]), field),
      flowName,
      screen.nodeId,
      bundle,
      resolveOptions,
    ),
  );
  return { ...screen, fields };
}

/**
 * The paused run a host opens the runner on. `flowLabel` is the flow's
 * authored label exactly as the trigger answer served it
 * (`AutomationResult.flowLabel`), absent when the answer carried none; the
 * runner localizes it (see the header).
 */
export interface ScreenFlowState extends Pick<AutomationResult, 'flowLabel'> {
  flowName: string;
  runId: string;
  screen: ScreenSpec;
  /**
   * The `successMessage` the ACTION that launched this run declares, exactly
   * as that action reached the host's flow handler — so already localized by
   * the surface that dispatched it, and the same value the action runner
   * toasts when the run completes without pausing (objectui#12234 — see the
   * header). Absent when no action launched the run or the action declares
   * none; the runner then keeps the flow-completed toast it always had.
   * A string or the `template` envelope (objectui#13367), read by
   * `flowSuccessCopy`.
   */
  actionSuccessMessage?: ActionCopyTemplate;
}

/**
 * A refused resume, held so the dialog can show it beside the input that
 * produced it. `retryable` is `interpretFlowResponse`'s verdict, `true` too for
 * a flat screen's `recordNotFound` (objectstack#43185): `false` means no
 * resubmit of this step can succeed, so the submit affordance is withdrawn (see
 * the header note).
 */
interface ResumeError {
  message: string;
  retryable: boolean;
  /** `message` is `flowRunner.savedRecordHidden`, which says the record was saved. */
  savedRecordHidden?: boolean;
}

/**
 * An `object-form` step whose record is written and whose resume has not gone
 * through (objectstack#44576 — see the header): the inputs that resume carries,
 * so a retry sends the same record again, and the sentence naming that record.
 * `retried` keeps the form away once a Retry has replaced it: drawn again under
 * a later answer it would be a new, empty form.
 */
interface SavedStep {
  inputs: Record<string, unknown>;
  message: string;
  retried: boolean;
  /** The saved record a terminal failure links to (objectstack#44756); absent when the save answered no id. */
  record?: { objectName: string; id: string | number };
}

/**
 * A value the `required` check counts as no answer: absent, `null`, or a string
 * that is empty once trimmed (objectstack#37526). The engine's own check trims
 * (`isPresent`, service-automation `screen-input-contract.ts`), so a value of
 * spaces must be refused here, at the field, rather than reach it. An unchecked
 * `false` stays an answer.
 */
export function isUnanswered(value: unknown): boolean {
  return value === undefined || value === null || (typeof value === 'string' && value.trim() === '');
}

/**
 * The message each on-screen field an engine screen refusal names is drawn with
 * (objectstack#37526), keyed by field name, in the display language and by the
 * field's shown label: `required` reads as the client's own required message,
 * a bound as the client's bound message when the field declares that bound,
 * anything else as `flowRunner.fieldNotAccepted`. A finding naming no field on
 * screen is not placed; the banner covers it.
 */
export function screenInputFieldErrors(
  findings: readonly ScreenInputFinding[],
  onScreen: readonly ScreenFieldSpec[],
  t: TranslateFn,
): Record<string, string> {
  const byName = new Map(onScreen.map((f) => [f.name, f]));
  const out: Record<string, string> = {};
  for (const { field, code } of findings) {
    const f = byName.get(field);
    if (!f || field in out) continue;
    const label = f.label || f.name;
    if (code === 'required') {
      out[field] = t('validation.required', { field: label, defaultValue: '{{field}} is required' });
    } else if (code === 'min_value' && typeof f.min === 'number') {
      out[field] = t('validation.min', { field: label, min: f.min, defaultValue: '{{field}} must be at least {{min}}' });
    } else if (code === 'max_value' && typeof f.max === 'number') {
      out[field] = t('validation.max', { field: label, max: f.max, defaultValue: '{{field}} must be at most {{max}}' });
    } else {
      out[field] = t('flowRunner.fieldNotAccepted', { field: label, defaultValue: "{{field}}: this value isn't accepted" });
    }
  }
  return out;
}

/**
 * A run that ended with `outcome: 'refused'`, held so the dialog can render it
 * as a notice (objectui#7707). Kept SEPARATE from {@link ResumeError} rather
 * than reusing it with `retryable: false`, because the two are different events
 * that happen to share a disposition: a failure is something that went wrong
 * and reads as `destructive` with an error toast, while a refusal is the flow
 * working — a successful evaluation that said no. Collapsing them would make
 * the renderer unable to tell them apart again.
 *
 * `message` is the sentence the ENGINE rendered (the `end` node's `{token}`
 * template interpolated against the run's variables, so it names the record);
 * it is passed through untranslated for the same reason the server's refusal
 * sentence above is — it is data, not copy with a key.
 */
interface RefusedOutcome {
  message: string;
}

/**
 * What re-reading the run said after a resume whose outcome is unknown
 * (objectstack#36831 — see the header). `terminal` means the run waits on no
 * screen any more, so the submit affordance is withdrawn; otherwise the run
 * had moved on and the dialog now shows the screen it waits on.
 */
interface ReconciledNotice {
  message: string;
  terminal: boolean;
}

/** Whether `now` is another step than `shown`: another node, or another showing of the same one. */
function isAnotherStep(shown: ScreenSpec, now: ScreenSpec): boolean {
  return now.nodeId !== shown.nodeId
    || (shown.visitId !== undefined && now.visitId !== undefined && now.visitId !== shown.visitId);
}

/**
 * Where a run stands, read off `GET .../runs/RUN/screen` — the route's
 * refresh-safe re-fetch for this runner. `screen`: it waits on that screen.
 * `none`: the route answered `404`, it waits on no screen (it ended, failed,
 * or a resume holds it right now). `unknown`: any other answer, including a
 * read that never got one, which proves nothing either way.
 */
type RunPosition = { kind: 'screen'; screen: ScreenSpec } | { kind: 'none' } | { kind: 'unknown' };

async function readRunPosition(
  authFetch: FlowRunnerProps['authFetch'],
  baseUrl: string,
  flowName: string,
  runId: string,
): Promise<RunPosition> {
  try {
    const res = await authFetch(
      `${baseUrl}/api/v1/automation/${encodeURIComponent(flowName)}/runs/${encodeURIComponent(runId)}/screen`,
      { method: 'GET' },
    );
    if (res.status === 404) return { kind: 'none' };
    if (!res.ok) return { kind: 'unknown' };
    const json = await res.json().catch(() => null);
    const screen = json?.data?.screen;
    return screen && typeof screen.nodeId === 'string' ? { kind: 'screen', screen: screen as ScreenSpec } : { kind: 'unknown' };
  } catch {
    return { kind: 'unknown' };
  }
}

export interface FlowRunnerProps {
  /** The paused screen-flow to drive, or `null` when closed. */
  state: ScreenFlowState | null;
  /** Authenticated fetch (shared with the host view). */
  authFetch: (url: string, init?: RequestInit) => Promise<Response>;
  /** API base (e.g. `import.meta.env.VITE_SERVER_URL || ''`). */
  baseUrl: string;
  /**
   * The dialog closes. Usually the user dismissed it without completing; a
   * result screen's record link closes it first and completes the run after,
   * so `onComplete` can follow (objectstack#36849 — see the header).
   */
  onClose: () => void;
  /** The flow ran to completion, or went on into a wait (objectstack#44726) — host should refresh. */
  onComplete: () => void;
  /**
   * Data source — required to render `object-form` wizard steps. ObjectForm
   * fetches the object schema and persists (incl. atomic master-detail batch)
   * through this adapter.
   */
  dataSource?: any;
  /**
   * Object definitions — used to derive an `object-form` step's inline
   * master-detail `subforms` (mirrors RecordFormPage's create form).
   */
  objects?: any[];
}

export function FlowRunner({ state, authFetch, baseUrl, onClose, onComplete, dataSource, objects }: FlowRunnerProps) {
  const { t, i18n, language } = useObjectTranslation();
  const { fieldLabel } = useSafeFieldLabel();
  const { objectLabel } = useObjectLabel();
  const [screen, setScreen] = useState<ScreenSpec | null>(null);
  const [runId, setRunId] = useState('');
  const [flowName, setFlowName] = useState('');
  const [flowLabel, setFlowLabel] = useState<ScreenFlowState['flowLabel']>(undefined);
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [submitting, setSubmitting] = useState(false);
  const [resumeError, setResumeError] = useState<ResumeError | null>(null);
  const [refused, setRefused] = useState<RefusedOutcome | null>(null);
  const [reconciled, setReconciled] = useState<ReconciledNotice | null>(null);
  // The message each field the last Submit refused is drawn with, by field
  // name (objectstack#26882 — see the header).
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  // Set once an `object-form` step's record is written, until the run moves on
  // to another screen (objectstack#44576 — see the header).
  const [savedStep, setSavedStep] = useState<SavedStep | null>(null);
  // Every upload widget in the screen body reports into this scope, so Submit
  // can wait for a file field's id (objectstack#25801 — see the header).
  const uploads = useUploadingScope();

  useEffect(() => {
    if (state) {
      setScreen(state.screen);
      setRunId(state.runId);
      setFlowName(state.flowName);
      setFlowLabel(state.flowLabel);
      setValues(initialScreenValues(state.screen));
      // A fresh run must not open under the previous run's refusal, in the
      // dialog or in the toast a closed dialog left standing.
      refusalToast(toast, { name: state.flowName }).close();
      setResumeError(null);
      setRefused(null);
      setReconciled(null);
      setFieldErrors({});
      setSavedStep(null);
    }
  }, [state]);

  if (!state || !screen) return null;

  // The copy the user reads (objectui#5920 — see the header). Recomputed on
  // every render rather than memoised: it is a handful of property reads, and
  // it follows the live resource tree and a language switch with no identity
  // to keep stable (AGENTS.md §5 #10). `screen` stays the payload the run is
  // driven by; `shown` differs from it in copy only, so every DISPLAY read —
  // including the labels the required refusal below names — goes through it.
  // With the server's declared fallback chain (objectstack#36809): a string
  // the active language lacks reads the fallback locale's, as on the server.
  const bundle = activeFlowsBundle(i18n, language, flowName);
  const resolveOptions = flowsResolveOptions(i18n, language, flowName);
  const shown = localizeScreen(screen, flowName, bundle, resolveOptions);
  // The flow's name as the user reads it (objectui#11092), from the same bundle.
  const shownFlowLabel = displayFlowLabel(flowName, flowLabel, bundle, resolveOptions);

  const setVal = (name: string, v: unknown) => {
    setValues((p) => ({ ...p, [name]: v }));
    // Editing is the start of a retry, so the banner it answers goes — but only
    // where a retry exists. A terminal refusal must stay on screen: its whole
    // job is to explain why the (now absent) Submit is not coming back.
    setResumeError((e) => (e && e.retryable ? null : e));
    // The field's own refusal goes with the edit that answers it; the others
    // stay until they are answered too.
    setFieldErrors((p) => {
      if (!(name in p)) return p;
      const next = { ...p };
      delete next[name];
      return next;
    });
  };

  // Resume the paused run with `inputs` (applied as bare flow variables),
  // naming the step they were typed on (objectstack#45278 — see the header), and
  // advance: render the next screen (multi-step wizard) or finish + refresh.
  // Shared by the flat-field submit and the object-form save callback;
  // `savedRecord` says whether this step persisted a record before resuming,
  // which only an `object-form` step does (objectstack#26578 — see the header).
  // A resume whose outcome this dialog cannot know — no answer at all, a
  // gateway's, or a refusal the engine calls retryable — re-reads where the run
  // stands before a retry is offered (objectstack#36831 — see the header).
  // Answers `true` when the run's real position settled the dialog: it moved
  // on to another screen, which the dialog now shows, or it waits on none, and
  // Submit is withdrawn. `false` leaves the failure to be shown as before.
  const reconcileWithRun = async (): Promise<boolean> => {
    const position = await readRunPosition(authFetch, baseUrl, flowName, runId);
    if (position.kind === 'screen' && isAnotherStep(screen, position.screen)) {
      setScreen(position.screen);
      setValues(initialScreenValues(position.screen));
      setFieldErrors({});
      setSavedStep(null);
      setResumeError(null);
      setReconciled({
        message: t('flowRunner.alreadySubmitted', {
          defaultValue: 'Your previous submission went through. The flow has moved on to this step.',
        }),
        terminal: false,
      });
      return true;
    }
    if (position.kind === 'none') {
      setResumeError(null);
      setReconciled({
        message: t('flowRunner.noLongerWaiting', {
          defaultValue: 'This step may already have been processed. Close this dialog and check the record before trying again.',
        }),
        terminal: true,
      });
      // The run may well have written; whatever is mounted refetches, as on
      // completion (see the header's resume-RESULT section on the `'*'`).
      notifyDataChanged({ objectName: '*' });
      return true;
    }
    return false;
  };

  // A `400 INVALID_SCREEN_INPUT` (objectstack#37526 — see the header): mark
  // each on-screen field the engine names, move focus to the first of them,
  // and answer the banner's sentence.
  const placeScreenInputRefusal = (findings: readonly ScreenInputFinding[]): string => {
    const onScreen = visibleScreenFields(shown, values);
    const placed = screenInputFieldErrors(findings, onScreen, t as TranslateFn);
    setFieldErrors(placed);
    const first = onScreen.find((f) => f.name in placed);
    if (first) {
      const el = document.getElementById(screenFieldControlId(first.name));
      el?.focus({ preventScroll: true });
      el?.scrollIntoView?.({ block: 'center' });
    }
    return t('flowRunner.invalidScreenInput', {
      defaultValue: "Some values on this step weren't accepted. Check them and try again.",
    });
  };

  // The flow's one refusal (objectstack#46108): it stays until the person closes
  // it, tries the step again or starts the flow again. Named without the run,
  // because a flow started again is a new run.
  const refusal = refusalToast(toast, { name: flowName });

  const resumeWith = async (inputs: Record<string, unknown>, savedRecord: boolean): Promise<void> => {
    setReconciled(null);
    let res: Response;
    try {
      res = await authFetch(
        `${baseUrl}/api/v1/automation/${encodeURIComponent(flowName)}/runs/${encodeURIComponent(runId)}/resume`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ inputs, screenNodeId: screen.nodeId, screenVisitId: screen.visitId }) },
      );
    } catch (err) {
      // No answer at all: the server may have finished the resume anyway.
      if (await reconcileWithRun()) return;
      throw err;
    } finally {
      announceActionWrite();
    }
    const json = await res.json().catch(() => null);
    // Shared with the two flow-LAUNCH handlers (useConsoleActionRuntime,
    // RecordDetailView) so the resume path and the launch path can never again
    // disagree about what a failure looks like — they did, and the launch
    // copies reported failures as success (#2958). `outcome.error` is always a
    // STRING: handing the nested `{code, message}` object to `toast.error()`
    // renders nothing at best and crashes the page as a React child (React
    // #31). See utils/flowResponse.
    // The flow's own `successMessage` / `errorMessage` arrive rendered and
    // translated by the engine (see the header); `language` is the one a
    // refused write's permission line is read in.
    const outcome = interpretFlowResponse<ScreenSpec>(res, json, 'Resume', language);
    if (outcome.kind === 'failed') {
      // "Retryable" is a claim about THIS screen; a gateway's answer, or an
      // engine refusal of fields the run's screen does not declare, may mean
      // the run has already left it (objectstack#36831 — see the header).
      // A record the answer names that the person cannot read: a flat screen
      // may name another; a form's record is saved already (see the header).
      const savedRecordHidden = outcome.recordNotFound === true && savedRecord;
      const retryable = outcome.retryable || (outcome.recordNotFound === true && !savedRecord);
      if (retryable && await reconcileWithRun()) return;
      // The engine refused THIS screen's values (objectstack#37526 — see the
      // header): each finding goes under its field, in this language, by the
      // label shown, and the banner is the catalog's sentence, never the
      // engine's, which names the screen's declared fields.
      const message = outcome.screenInput
        ? placeScreenInputRefusal(outcome.screenInput)
        : savedRecordHidden
          ? t('flowRunner.savedRecordHidden', {
              defaultValue: "Your record was saved, but you don't have access to it, so this flow can't continue. Contact your administrator.",
            })
          : outcome.error;
      // Two carriers on purpose (`c40f3b8ca`): the toast is the console's
      // viewport-fixed failure idiom; the inline Alert stays in the dialog,
      // above the scrolling body, with the values that caused it.
      refusal.raise(message);
      setResumeError({ message, retryable, ...(savedRecordHidden ? { savedRecordHidden } : {}) });
      return;
    }
    setResumeError(null);
    // A write step after the pause that dropped a read-only field reports it
    // on this answer (objectstack#33009): warned beside whatever the answer
    // goes on to show, through the launch's own reader. Not awaited — the
    // label lookup never holds the next screen or the close.
    void announceFlowDroppedFields(json, { t: t as TranslateFn, fieldLabel, dataSource });
    // And the records it could not create (objectstack#46716), by the same reader
    // rule. Also beside a refused end's notice: the notice says what the flow
    // decided, not that records are missing.
    void announceFlowRefusedWrites(json, { t: t as TranslateFn, language, objectLabel, dataSource });
    // The run went on without what was typed here: an operator had restored it,
    // and it holds the answers it was given before (objectstack#45784).
    if (json?.data?.unusedAnswer) {
      toast.info(t('flowRunner.answerNotUsed', {
        defaultValue: 'The flow went on, but what you entered here was not used.',
      }));
    }
    // The run reached an `end` node declaring `outcome: 'refused'` — a
    // successful evaluation that said no (objectstack#14945, ruling of
    // 2026-09-05). Checked BEFORE the terminal-success tail below, which is
    // where it used to land: the refusal was swallowed and the user who had
    // just been told "this is refused" got `Flow "…" completed`.
    //
    // Three things deliberately do NOT happen here, and each is the ruling:
    // no toast (neither the completion one this replaces nor an error one —
    // nothing failed), no `notifyDataChanged` / `onComplete` (the run did not
    // complete; the host is not told to treat its data as stale), and no
    // close (the notice is the whole point, so it stays up until the user
    // dismisses it).
    if (outcome.kind === 'refused') {
      setRefused({ message: outcome.message });
      return;
    }
    if (outcome.kind === 'waiting') {
      // Paused with no screen: not completed (objectstack#44726 — see the header).
      const copy = flowWaitingCopy(state.actionSuccessMessage);
      if (copy !== undefined) toast.success(copy);
      else announceFlowWaiting({ t: t as TranslateFn, resources: i18n, language, flowName, flowLabel: outcome.flowLabel });
      notifyDataChanged({ objectName: '*' });
      onComplete();
      return;
    }
    if (outcome.kind === 'paused') {
      setScreen(outcome.screen);
      setRunId(outcome.runId || runId);
      setFlowLabel(outcome.flowLabel);
      setValues(initialScreenValues(outcome.screen));
      setFieldErrors({});
      setSavedStep(null);
      // Only a step that saved a record says so; a flat step's answer is the
      // next screen itself (objectstack#26578 — see the header).
      if (savedRecord) toast.success(t('flowRunner.nextStep', { defaultValue: 'Saved — next step' }));
    } else {
      // Terminal success — the invoking action's own `successMessage` first
      // (objectui#12234 — see the header), then the flow's declared completion
      // message, already translated against `flows.FLOW.successMessage` by
      // `interpretFlowResponse` (objectui#12075), by the one precedence a
      // straight-through run follows too (objectui#12274); else the catalog's
      // sentence naming the flow by the label this answer served.
      toast.success(
        flowSuccessCopy(state.actionSuccessMessage, outcome.successMessage)?.text
          || t('flowRunner.completed', {
            flow: displayFlowLabel(flowName, outcome.flowLabel, bundle, resolveOptions),
            defaultValue: 'Flow "{{flow}}" completed',
          }),
      );
      // The flow may have written ANY object — a quote created from an
      // Opportunity page lands in a related list this component cannot name.
      // See the header note on why the scope is `'*'` and not the host record.
      notifyDataChanged({ objectName: '*' });
      onComplete();
    }
  };

  const submit = async () => {
    // A file field's value is its id only once the upload settles; Submit is
    // disabled meanwhile, and this covers a submit that reaches here anyway.
    if (uploads.anyUploading) return;
    refusal.close();
    // Enforce `required` over the fields ACTUALLY ON SCREEN, not the whole
    // declared list. A `visibleWhen` field that is required *when shown* is not
    // required while hidden — the user was never asked for it, and the flow is
    // not waiting on it. Validating the full list here is what dead-ended
    // objectstack-ai/objectstack#3528: HotCRM's lead conversion declares `opportunityName` required with
    // `visibleWhen: createOpportunity == true`, so leaving the checkbox
    // unticked blocked Submit on an input that was not on screen, and the run
    // sat paused with no resume request ever issued.
    const missing = visibleScreenFields(shown, values).filter((f) => f.required && isUnanswered(values[f.name]));
    // Refused at each field, as the record form refuses it, with no toast and
    // no request (objectstack#26882 — see the header). The names come from
    // `shown`, so the message reads the field's label in the user's language.
    if (missing.length) {
      setFieldErrors(
        Object.fromEntries(
          missing.map((f) => [
            f.name,
            t('validation.required', { field: f.label || f.name, defaultValue: '{{field}} is required' }),
          ]),
        ),
      );
      // The first missing field in screen order takes focus, so the refusal is
      // where the user is looking, on a long screen too.
      const first = document.getElementById(screenFieldControlId(missing[0].name));
      first?.focus({ preventScroll: true });
      first?.scrollIntoView?.({ block: 'center' });
      return;
    }
    setFieldErrors({});
    // The declared `min` / `max` (objectstack#17306), refused here naming the
    // field, beside `required` and over the same on-screen list. A courtesy,
    // not the enforcement: the engine re-checks the bounds on resume, and
    // `screenFieldBoundViolations` applies its comparison — inclusive, a
    // present number only, so an empty optional field is never refused.
    const outOfBounds = screenFieldBoundViolations(shown, values);
    if (outOfBounds.length) {
      refusal.raise(
        outOfBounds
          .map(({ field, bound, limit }) => {
            const label = field.label || field.name;
            return bound === 'min'
              ? t('validation.min', { field: label, min: limit, defaultValue: '{{field}} must be at least {{min}}' })
              : t('validation.max', { field: label, max: limit, defaultValue: '{{field}} must be at most {{max}}' });
          })
          .join(t('validation.formInvalidJoiner', { defaultValue: ', ' })),
      );
      return;
    }
    setSubmitting(true);
    try {
      // File fields go out as their bare `sys_file` id (objectstack#25801).
      await resumeWith(screenResumeValues(screen, values), false);
    } catch (err) {
      // The request never produced a response (network / abort) AND re-reading
      // the run proved nothing either way (`resumeWith`, objectstack#36831), so
      // a retry is offered as before.
      const message = (err as Error).message;
      refusal.raise(message);
      setResumeError({ message, retryable: true });
    } finally {
      setSubmitting(false);
    }
  };

  // Object-form step: ObjectForm has already persisted the record (and its
  // children, atomically). Resume the run with the new record's id bound to the
  // step's `idVariable` so later steps can reference it (e.g. the Opportunity
  // form's `account` FK = the Customer step's new id).
  // From here on the form is out of use, whatever the resume answers
  // (objectstack#44576 — see the header).
  const onObjectFormSaved = async (saved: any) => {
    const id = saved?.id ?? saved?.data?.id ?? saved?.record?.id;
    const inputs = screen.idVariable && id != null ? { [screen.idVariable]: id } : {};
    const objectDef = objects?.find((o) => o?.name === screen.objectName);
    setSavedStep({
      inputs,
      message: recordSaveMessage(t as TranslateFn, {
        label: objectLabel({ name: screen.objectName ?? '', label: objectDef?.label ?? screen.objectName ?? '' }),
        objectDef,
        saved,
        mode: screen.mode === 'edit' ? 'edit' : 'create',
      }),
      retried: false,
      ...((typeof id === 'string' || typeof id === 'number') && screen.objectName
        ? { record: { objectName: screen.objectName, id } }
        : {}),
    });
    await resumeSavedStep(inputs);
  };

  // The resume a saved step owes the run: its first try, and every Retry.
  const resumeSavedStep = async (inputs: Record<string, unknown>) => {
    refusal.close();
    setSubmitting(true);
    try {
      await resumeWith(inputs, true);
    } catch (err) {
      const message = (err as Error).message;
      refusal.raise(message);
      setResumeError({ message, retryable: true });
    } finally {
      setSubmitting(false);
    }
  };

  const retrySavedStep = () => {
    if (!savedStep) return;
    setSavedStep({ ...savedStep, retried: true });
    void resumeSavedStep(savedStep.inputs);
  };

  const isObjectForm = isObjectFormScreen(screen);
  // The run is gone: this dialog can still be read and copied from, but nothing
  // in it may offer to resubmit. See the header note. A refusal reaches the same
  // disposition by the other route — the run ended, deliberately, and a refused
  // end is never resumed — so it shares this flag rather than a parallel one:
  // withdrawing the submit affordance is one behaviour with two causes, and
  // splitting it is how the `object-form` arm of it gets forgotten.
  const terminal = refused !== null
    || (resumeError !== null && !resumeError.retryable)
    || reconciled?.terminal === true;
  // A refused end shows its message alone (objectui#13342 — see the header):
  // the screen it paused on is not drawn under it. Narrower than `terminal` on
  // purpose — a terminal failure keeps the screen and the values it explains.
  // A saved form that a Retry stands in for is not drawn either: there is
  // nothing in it to correct, and nothing it may save (objectstack#44576).
  const savedFormGone = refused === null && savedStep !== null
    && (savedStep.retried || resumeError?.retryable === true);
  const showScreenBody = refused === null && !savedFormGone;
  // The saved record is named beside every failure after its save, a terminal
  // one included (objectstack#44756), unless that failure's own sentence says
  // it was saved; linked only once nothing is left to do in the dialog.
  const savedFailedForGood = refused === null && savedStep !== null && resumeError !== null
    && !resumeError.retryable && resumeError.savedRecordHidden !== true;
  const showSavedNotice = savedFormGone || savedFailedForGood;
  // Never to a record the person cannot read (objectstack#43185); linked only
  // under a router, which `RecordLinkWhereRouted` asks for.
  const savedRecordLink = terminal && resumeError?.savedRecordHidden !== true
    ? savedStep?.record
    : undefined;
  // A long flat screen widens to two columns (objectui#12080 — see the header).
  const isLongScreen = !isObjectForm && screenFields(screen).length > NARROW_SCREEN_MAX_FIELDS;
  const isWide = showScreenBody && (isObjectForm || isLongScreen);
  // The engine's word on what follows this step (objectstack#26657 — see the
  // header): Next while another screen may come, Submit on the last or when
  // the server says nothing, and a counter only from an exact count.
  const progress = screen.progress;
  const anotherScreen = progress !== undefined && progress.nextScreen !== 'none';
  const stepCounter = progress?.step !== undefined && progress.stepCount !== undefined
    ? t('form.stepOf', { current: progress.step, total: progress.stepCount, defaultValue: 'Step {{current}} of {{total}}' })
    : undefined;
  // A last screen that only shows what the run did is acknowledged, not
  // cancelled (objectstack#26902 — see the header): Done, and every way of
  // closing the dialog, resumes the run exactly as Submit does — until a
  // resume has failed, when closing is a plain close again and Done the retry.
  const resultScreen = !terminal && !anotherScreen && isDisplayOnlyScreen(screen);
  const dismiss = resultScreen && !resumeError ? () => { void submit(); } : onClose;
  // A record link followed in this window ends the dialog before the route
  // changes (objectstack#36849 — see the header): the host closes now, and a
  // result screen's run completes behind it, as its close button completes it.
  const followRecordLink = () => {
    const complete = resultScreen && !resumeError && !submitting;
    onClose();
    if (complete) void submit();
  };

  const screenView = (
    <ScreenView
      // A new step starts from an empty body, also where its node id is the
      // last step's: a mounted object form would keep what was typed in it.
      key={screen.visitId}
      screen={shown}
      values={values}
      onValueChange={setVal}
      errors={fieldErrors}
      onRecordLinkFollow={followRecordLink}
      dataSource={dataSource}
      objects={objects}
      // Two columns from `sm` up; `space-y-0` replaces the body's own
      // stack spacing, which would offset every grid cell but the last.
      className={isLongScreen ? 'grid gap-4 space-y-0 sm:grid-cols-2' : undefined}
      objectForm={{
        onSuccess: onObjectFormSaved,
        onCancel: onClose,
        // Withdrawn once the record is saved: a second Save would store
        // it again. The footer below has the buttons from then on
        // (objectstack#44576 — see the header).
        showSubmit: savedStep === null,
        showCancel: savedStep === null,
        submitText: t('flowRunner.saveAndContinue', { defaultValue: 'Save & Continue' }),
        cancelText: t('common.cancel', { defaultValue: 'Cancel' }),
      }}
    />
  );

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !submitting) dismiss(); }}>
      {/* Bounded on every screen (objectui#12080): a flex column at most 90vh
          tall, in which only the body below can give up height (`min-h-0`)
          and scroll, so the header and the footer always stay on screen. */}
      <DialogContent
        className={cn('flex max-h-[90vh] flex-col', isWide ? `sm:max-w-3xl ${DIALOG_VIEWPORT_GUTTER}` : 'sm:max-w-md')}
      >
        <DialogHeader>
          {/* The flow being run (objectui#11092), above the step's own heading,
              which stays the dialog's title. */}
          <div className="flex flex-wrap items-baseline justify-center gap-x-2 sm:justify-start">
            <p className="text-xs font-medium text-muted-foreground">{shownFlowLabel}</p>
            {stepCounter && (
              <p className="text-xs text-muted-foreground" data-testid="flow-step-counter">{stepCounter}</p>
            )}
          </div>
          <DialogTitle>{shown.title || t('flowRunner.title', { defaultValue: 'Input' })}</DialogTitle>
          {/* Heading and body text are drawn as served: the engine already
              translated both in the run's locale (objectstack#22507 ruling A,
              see the header), so neither is overlaid here. */}
          {shown.description && <DialogDescription>{shown.description}</DialogDescription>}
        </DialogHeader>

        {refused && refused.message && (
          // `default`, not `destructive`: a refusal is the flow working. The
          // sentence is the engine's, rendered per-record from the `end` node's
          // template, and is passed through verbatim and untranslated — data,
          // not copy with a key, exactly like the server sentence below.
          <Alert>
            <AlertDescription>{refused.message}</AlertDescription>
          </Alert>
        )}

        {reconciled && (
          // `default`, not `destructive`: the step the user submitted went
          // through, or may have (objectstack#36831 — see the header). The
          // console's own words, so read from its catalog — never the engine's
          // sentence, which names fields of a screen the user never saw.
          <Alert data-testid="flow-reconciled-notice">
            <AlertDescription>{reconciled.message}</AlertDescription>
          </Alert>
        )}

        {showSavedNotice && savedStep && (
          // Said beside the failure below, which reads as a failed save to the
          // person who just pressed Save (objectstack#44576, objectstack#44756
          // — see the header).
          <Alert data-testid="flow-saved-record-notice">
            <AlertDescription>
              {savedRecordLink ? (
                <RecordLinkWhereRouted
                  objectName={savedRecordLink.objectName}
                  recordId={savedRecordLink.id}
                  objects={objects}
                  onFollow={followRecordLink}
                >
                  {savedStep.message}
                </RecordLinkWhereRouted>
              ) : savedStep.message}
            </AlertDescription>
          </Alert>
        )}

        {resumeError && (
          <Alert variant="destructive">
            {/* The server composed this sentence for a human — ADR-0112
                `error.message` is already user-grade prose ("Node 'create_quote'
                failed: … at most 2 decimal places"). It is passed through
                verbatim and untranslated: it is data, not copy with a key. */}
            <AlertDescription>{resumeError.message}</AlertDescription>
          </Alert>
        )}

        {/* The ONE scrolling region (objectui#12080). `-mx-6 px-6` runs it to
            the dialog's edges, so the scrollbar sits on the border and a
            control's focus ring is not clipped at the sides. */}
        {showScreenBody && (
          <div className="-mx-6 min-h-0 flex-1 overflow-y-auto px-6" data-testid="flow-screen-body">
            {/* The screen body pulls in lazily-loaded chunks (an `object-form` step
                mounts ObjectForm, whose field widgets are lazy). Without a boundary
                HERE, that suspension unwinds to the host's nearest <Suspense> — a
                route-level one on some surfaces — which swaps the whole page for a
                fallback and destroys the host's state, taking this dialog (and the
                run it is driving) with it. */}
            <Suspense fallback={<div className="py-6 text-sm text-muted-foreground">{t('common.loading', { defaultValue: 'Loading…' })}</div>}>
              <UploadingScopeProvider scope={uploads}>
                {isObjectForm
                  // Inside the scrolling region, so a saved form can still be
                  // scrolled and read while it takes no input.
                  ? <div inert={savedStep !== null || undefined}>{screenView}</div>
                  : screenView}
              </UploadingScopeProvider>
            </Suspense>
          </div>
        )}

        {/* An `object-form` step brings its own button bar inside the body, so
            the runner's footer is drawn there only once that body is gone, or
            its record is saved and the bar with it is withdrawn. */}
        {(!isObjectForm || !showScreenBody || savedStep) && (
          <DialogFooter>
            {terminal ? (
              <Button variant="outline" onClick={onClose}>{t('common.close', { defaultValue: 'Close' })}</Button>
            ) : savedStep ? (
              <>
                <Button variant="outline" onClick={onClose} disabled={submitting}>{t('common.close', { defaultValue: 'Close' })}</Button>
                <Button onClick={retrySavedStep} disabled={submitting}>
                  {submitting
                    ? t('flowRunner.submitting', { defaultValue: 'Submitting…' })
                    : t('common.retry', { defaultValue: 'Retry' })}
                </Button>
              </>
            ) : resultScreen ? (
              <Button onClick={submit} disabled={submitting}>
                {submitting
                  ? t('flowRunner.submitting', { defaultValue: 'Submitting…' })
                  : t('common.done', { defaultValue: 'Done' })}
              </Button>
            ) : (
              <>
                <Button variant="outline" onClick={onClose} disabled={submitting}>{t('common.cancel', { defaultValue: 'Cancel' })}</Button>
                <Button onClick={submit} disabled={submitting || uploads.anyUploading}>
                  {submitting
                    ? t('flowRunner.submitting', { defaultValue: 'Submitting…' })
                    : uploads.anyUploading
                      ? t('fields.file.uploading', { defaultValue: 'Uploading…' })
                      : anotherScreen
                        ? t('common.next', { defaultValue: 'Next' })
                        : t('common.submit', { defaultValue: 'Submit' })}
                </Button>
              </>
            )}
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
