/**
 * Español (es) — the lazy `block-words` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/es.ts`, holding only
 * the `chatWords`, `appPages` and `embeddableForm` groups, which `./index.ts`
 * deep-merges into an i18next instance when one of their blocks is on the
 * page. `./index.ts` says what the namespace is, why it is lazy, and which
 * gates read this file.
 *
 * ⛔ Keep the declaration `const es = { … }` and `export default es`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const es = {
  chatWords: {
    responding: 'El asistente está respondiendo',
    receiving: 'Recibiendo del servidor',
    elapsed: '{{state}} · {{elapsed}} transcurrido',
    quiet: '{{state}} ({{seconds}} s sin respuesta) · {{elapsed}} transcurrido',
    sourcesUsed: '{{count}} fuentes usadas',
    sourcesUsed_one: '{{count}} fuente usada',
    sourcesUsed_many: '{{count}} de fuentes usadas',
    sourcesUsed_other: '{{count}} fuentes usadas',
    parameters: 'Parámetros',
    notSentInPreview: 'Los mensajes solo se envían en la página real, no en esta vista previa.',
    notSentInDesignMode: 'Los mensajes no se envían en el modo de diseño.',
    decision: {
      submitting: 'Enviando la decisión…',
      approving: 'Enviando la aprobación…',
      rejecting: 'Enviando el rechazo…',
      executed: 'Aprobada: la acción se ejecutó.',
      rejected: 'Rechazada.',
      rejectedReason: 'Rechazada: {{reason}}',
      executionFailed: 'La acción se aprobó, pero no se pudo ejecutar.',
      approvalFailed: 'No se pudo aprobar: HTTP {{status}}',
      rejectionFailed: 'No se pudo rechazar: HTTP {{status}}',
      unexpectedStatus: 'El servidor respondió con un estado inesperado: {{status}}. Compruebe el elemento antes de volver a decidir.',
      noPendingAction: 'Esta llamada no tiene ninguna acción pendiente de decisión.',
      failed: 'No se pudo enviar la decisión.',
    },
  },
  appPages: {
    titlePlaceholder: 'Mi aplicación',
    logoAlt: 'Logotipo de la aplicación',
    created: 'La aplicación «{{title}}» se creó correctamente',
    createFailed: 'No se pudo crear la aplicación',
    nameTaken: 'Ya existe una aplicación con el identificador «{{name}}». Ábrala o elija otro identificador.',
    updated: 'La aplicación «{{title}}» se actualizó correctamente',
    updateFailed: 'No se pudo actualizar la aplicación',
    draftSaved: 'Borrador guardado',
    notFound: 'No se encontró la aplicación «{{name}}».',
    unreadable: 'No se pudo leer la aplicación «{{name}}» para editarla.',
    unreadableReason: 'No se pudo leer la aplicación «{{name}}» para editarla: {{reason}}',
  },
  embeddableForm: {
    requiredHint: '* Campo obligatorio',
    secureNotice: 'Su información se transmite de forma segura y solo se usa para responder a su solicitud.',
    submitAnother: 'Enviar otra respuesta',
    consentLabel: 'Acepto la política de privacidad.',
    privacyPolicy: 'Política de privacidad',
    consentRequired: 'Acepte la política de privacidad para continuar.',
    rateLimited: 'Dedique un momento a revisar sus respuestas antes de enviarlas.',
    submitFailed: 'No se pudo enviar el formulario. Inténtelo de nuevo.',
  },
  attachmentVersions: {
    nowVersion: "{{name}}, ahora en la versión {{version}}",
    changeFile: "Elegir otro archivo",
    note: "Qué ha cambiado",
    noteOptional: "(opcional)",
    uploadHint: "Será la versión {{next}}. La versión {{version}} se conserva y puede restaurarse en cualquier momento.",
    current: "Actual",
    noNote: "Sin nota",
    version: "Versión",
    uploader: "Subido por",
    time: "Fecha",
    size: "Tamaño",
    download: "Descargar la versión {{version}}",
    restore: "Restaurar",
    restoreLabel: "Restaurar la versión {{version}}",
    restoreTitle: "¿Restaurar la versión {{version}}?",
    restoreConfirm: "El contenido de la versión {{version}} pasa a ser la nueva versión {{next}}, la que se ve al abrir el adjunto. La versión {{current}} permanece en el historial.",
    restoredNote: "Restaurada desde la versión {{version}}",
    limit: "Se conservan hasta 100 versiones. Después se eliminan primero las más antiguas.",
    loadFailed: "No se pudo cargar el historial de versiones.",
    moved: "Alguien actualizó antes este adjunto, así que no se restauró nada. La lista muestra ahora las últimas versiones.",
    changedBy: "Mientras subía su archivo, {{name}} añadió la versión {{version}} ({{time}}). Su archivo está subido, pero aún no se usa.",
    changedAt: "Mientras subía su archivo, se añadió la versión {{version}} ({{time}}). Su archivo está subido, pero aún no se usa.",
    view: "Ver la versión {{version}}",
    uploadAs: "Subir como versión {{version}}",
    notLatest: "Está viendo la versión {{version}}, que no es la más reciente.",
    viewLatest: "Ver la más reciente",
    keepBoth: "Conservar ambos",
    keepBothHint: "Se guarda como un adjunto aparte",
    asVersion: "Subir como nueva versión",
    asVersionHint: "Será la versión {{version}}; la anterior se conserva",
    sameName: "{{count}} archivos tienen el mismo nombre que un adjunto",
    sameName_one: "{{count}} archivo tiene el mismo nombre que un adjunto",
    sameName_many: "{{count}} de archivos tienen el mismo nombre que un adjunto",
    sameName_other: "{{count}} archivos tienen el mismo nombre que un adjunto",
  },
  recordReadBasis: {
    approvalStep: "Este registro está abierto para usted solo mientras su aprobación está pendiente. Puede leerlo y decidir.",
  },
  navUnknownName: {
    reason: "Este elemento del menú no se puede abrir: su configuración usa «{{name}}», que no existe. Pida a un administrador que lo corrija.",
  },
  delegationSaveQuestion: {
    title: "¿Guardar sin fecha de fin?",
    now: "Desde ahora, cada aprobación nueva asignada personalmente a {{delegator}} pasa a {{delegate}}, hasta que finalice esta delegación.",
    from: "Desde {{start}}, cada aprobación nueva asignada personalmente a {{delegator}} pasa a {{delegate}}, hasta que finalice esta delegación.",
    nowUnnamed: "Desde ahora, cada aprobación nueva asignada personalmente a usted pasa al delegado que eligió, hasta que finalice esta delegación.",
    fromUnnamed: "Desde {{start}}, cada aprobación nueva asignada personalmente a usted pasa al delegado que eligió, hasta que finalice esta delegación.",
    several: "Estas delegaciones no tendrán fecha de fin. Las aprobaciones nuevas asignadas personalmente a usted pasan a los delegados que eligió, hasta que finalice las delegaciones.",
    save: "Guardar sin fecha de fin",
    setEnd: "Definir fecha de fin",
  },
};

export default es;
