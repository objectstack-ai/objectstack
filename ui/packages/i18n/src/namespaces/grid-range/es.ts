/**
 * Español (es) — the lazy `grid-range` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/es.ts`, holding only
 * the `grid.range` group, which `./index.ts` deep-merges into an i18next
 * instance when a list whose cells can be selected mounts.
 * `./index.ts` says what the namespace is, why it is lazy, and which gates
 * read this file.
 *
 * ⛔ Keep the declaration `const es = { … }` and `export default es`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const es = {
  grid: {
    range: {
      stateTitle: '¿Cambiar {{fields}} en {{count}} registros?',
      stateTitle_one: '¿Cambiar {{fields}} en {{count}} registro?',
      stateTitle_many: '¿Cambiar {{fields}} en {{count}} registros?',
      stateTitle_other: '¿Cambiar {{fields}} en {{count}} registros?',
      stateTo: '{{fields}} cambia a {{to}}. Al guardar se pueden activar automatizaciones relacionadas. Si cancela, no cambia nada.',
      stateEach: '{{fields}} cambia a los valores pegados. Al guardar se pueden activar automatizaciones relacionadas. Si cancela, no cambia nada.',
      changed: '{{count}} registros cambiados',
      changed_one: '{{count}} registro cambiado',
      changed_many: '{{count}} registros cambiados',
      changed_other: '{{count}} registros cambiados',
      changedSome: 'Registros cambiados: {{count}}. Celdas sin cambiar: {{left}}.',
      nothing: 'No se cambió nada',
      reasonCells: '{{reason}} (celdas: {{count}})',
      reasonRecords: '{{reason}} (registros: {{count}})',
      moreReasons: 'Los demás motivos están en las celdas marcadas.',
      readOnlyColumns: 'Solo lectura, sin cambiar: {{fields}}',
      outside: 'Se omitieron las celdas copiadas que no caben en la lista (filas: {{rows}}, columnas: {{columns}})',
      view: 'Ver',
      changedMeanwhile: 'Otra persona acaba de cambiar este registro, así que no se sobrescribió.',
      notKnown: 'No llegó respuesta para este registro. Actualice la lista para ver si se guardó.',
      keptByServer: 'El sistema conservó el valor anterior.',
      needsFields: 'Rellene primero {{fields}}.',
      referenceText: 'Aquí solo se pueden pegar celdas copiadas de una lista. Un nombre puede coincidir con varios registros.',
      takesNumber: 'Esta columna admite un número, por ejemplo 2300.50.',
      takesPercent: 'Esta columna admite un porcentaje, por ejemplo 25%.',
      takesDate: 'Esta columna admite una fecha con el año primero, por ejemplo 2027-01-07.',
      takesDateTime: 'Esta columna admite una fecha y hora con el año primero, por ejemplo 2027-01-07 09:30.',
      takesTime: 'Esta columna admite una hora, por ejemplo 09:30.',
      takesChoice: 'Esta columna no tiene ninguna opción con ese nombre.',
      takesYesNo: 'Esta columna admite sí o no.',
      undoneSome: 'Registros deshechos: {{count}}. Sin deshacer: {{left}}.',
      selectedMissing: '{{count}} de los {{total}} registros seleccionados ya no existen o no tiene acceso a ellos.',
      selectedMissing_one: '{{count}} de los {{total}} registros seleccionados ya no existe o no tiene acceso a él.',
      selectedMissing_many: '{{count}} de los {{total}} registros seleccionados ya no existen o no tiene acceso a ellos.',
      selectedMissing_other: '{{count}} de los {{total}} registros seleccionados ya no existen o no tiene acceso a ellos.',
      resultWaiting: ' · En espera {{count}}',
      waitingRecords: 'El flujo aún no ha terminado para estos registros. Está en espera y continuará cuando termine la espera:',
    },
  },
};

export default es;
