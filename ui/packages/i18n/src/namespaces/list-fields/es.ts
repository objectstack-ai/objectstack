/**
 * Español (es) — the lazy `list-fields` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/es.ts`, holding only
 * the `list.newField` group, which `./index.ts` deep-merges into an i18next
 * instance when a list that offers creating a field mounts.
 * `./index.ts` says what the namespace is, why it is lazy, and which gates
 * read this file.
 *
 * ⛔ Keep the declaration `const es = { … }` and `export default es`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const es = {
  list: {
    newField: {
      entry: 'Nuevo campo',
      forEveryone: 'Para todos',
      mark: 'Sin guardar',
      separator: ', ',
      result: 'Nuevo campo: {{fields}}',
      unsaved: 'Sin guardar: nuevo campo {{fields}}. Todos lo verán cuando guarde.',
      unsavedOwn: 'Su columna se añade a su propia vista, {{view}}.',
      saved: 'Guardado. Todos tienen ahora el campo {{fields}}.',
      savedOffRecordPage: 'Guardado. Todos tienen ahora el campo {{fields}}. La página del registro tiene su propio diseño: añada allí el campo por separado.',
      takenSince: 'El objeto ya tiene un campo llamado «{{name}}». No se ha sobrescrito.',
      ownViewGone: 'Su vista «{{view}}» ya no existe, así que no se le añadió la columna.',
      name: 'Nombre',
      description: 'Descripción (opcional)',
      descriptionPlaceholder: 'Qué se escribe en este campo',
      type: 'Tipo',
      options: 'Opciones',
      optionName: 'Nombre de la opción',
      optionColor: 'Color de {{name}}',
      addOption: 'Añadir opción',
      removeOption: 'Quitar {{name}}',
      moveOption: 'Mover {{name}}',
      add: 'Añadir',
      needsName: 'Escriba un nombre.',
      needsOption: 'Añada al menos una opción.',
      optionTwice: 'Hay dos opciones llamadas «{{name}}».',
      exists: 'Esta lista ya muestra un campo llamado «{{name}}». Use otro nombre.',
      existsHidden: 'Ya existe un campo llamado «{{name}}». Esta lista no lo muestra.',
      show: 'Mostrarlo en esta lista',
      systemName: 'Nombre en el sistema',
      systemNameHint: 'Solo letras de la a a la z, dígitos y _. No se podrá cambiar después.',
      systemNameTaken: 'Otro campo ya usa este nombre de sistema.',
      moreTypes: '¿Necesita un vínculo a otros registros u otro tipo?',
      openSettings: 'Créelo en la configuración del objeto',
      ownView: 'Tiene abierta su propia vista. Todos reciben el campo; su columna se añade a su vista.',
      checking: 'Comprobando si esta vista se puede cambiar…',
      objectNotWritable: 'El paquete de este objeto no se puede cambiar, así que aquí no se puede crear ningún campo.',
      objectPendingDraft: 'Este objeto tiene cambios sin publicar en App Studio. Publíquelos o descártelos allí y luego cree el campo aquí.',
      types: {
        text: 'Texto',
        textarea: 'Texto largo',
        number: 'Número',
        currency: 'Moneda',
        percent: 'Porcentaje',
        date: 'Fecha',
        datetime: 'Fecha y hora',
        boolean: 'Casilla',
        select: 'Opción única',
        multiselect: 'Opción múltiple',
        user: 'Persona',
        email: 'Correo electrónico',
        phone: 'Teléfono',
        url: 'Enlace',
      },
      colors: {
        gray: 'Gris',
        red: 'Rojo',
        orange: 'Naranja',
        yellow: 'Amarillo',
        green: 'Verde',
        blue: 'Azul',
        indigo: 'Índigo',
        purple: 'Morado',
        pink: 'Rosa',
      },
    },
  },
};

export default es;
