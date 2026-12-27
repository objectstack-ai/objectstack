/**
 * Español (es) — the lazy `capability-words` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/es.ts`, holding only
 * the `capability.description` group, which `./index.ts` deep-merges into an
 * i18next instance when a surface that describes capabilities mounts.
 * `./index.ts` says what the namespace is, why it is lazy, and which gates
 * read this file.
 *
 * ⛔ Keep the declaration `const es = { … }` and `export default es`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const es = {
  capability: {
    description: {
      manage_users: "Crear, editar y desactivar usuarios en toda la plataforma.",
      manage_org_users: "Gestionar los miembros de la organización de quien realiza la llamada.",
      manage_metadata: "Crear y publicar objetos, vistas, flujos y otros metadatos. Quien lo tiene puede cambiar lo que concede cada conjunto de permisos y cada puesto, así que asígnelo solo a personas a las que nombraría administradores.",
      manage_platform_settings: "Configurar los ajustes globales de la plataforma (correo, almacenamiento, IA, licencias, …) y las páginas de configuración exclusivas de la plataforma.",
      setup_access: "Entrar en la aplicación de configuración.",
      setup_write: "Guardar cambios en las páginas de configuración del inquilino, iniciar ahora una sincronización de datos y eliminar las filas escritas por una sincronización de datos.",
      studio_access: "Entrar en las superficies de diseño de metadatos de App Studio.",
      manage_sharing: "Administrar el uso compartido de registros: crear y evaluar reglas de uso compartido y gestionar el uso compartido de registros individuales más allá de los propios.",
      view_all_audit_log: "Leer cada fila del registro de cumplimiento (sys_audit_log) que alcanzan el permiso de registro y el ámbito de filas del titular, más allá del control de lectura del registro principal: filas sobre registros eliminados, sesiones finalizadas y registros que el titular no puede abrir. Bajo un muro de organización, el ámbito de filas de un lector de la organización son las filas sobre su organización (tenant_id); un administrador de la plataforma lee todas las filas, incluidas las de nivel de implementación. También en el modo de inquilino único, donde no se aplica ningún muro, las filas de nivel de implementación (sin tenant_id) solo se sirven al administrador de la plataforma. La seguridad a nivel de campo sigue restringiendo las instantáneas de antes y después de cada fila.",
      manage_mailboxes: "Administrar los buzones de entrada: leer el directorio de buzones y leer cada mensaje entrante replicado y sus asociaciones con registros en la organización del titular, más allá de los controles de lectura de correo, incluido el grupo sin asociar (mensajes que no coincidieron con ningún registro). Sin esta capacidad, un mensaje solo se sirve al propietario de su buzón y a quien pueda leer un registro asociado.",
      manage_connector_connections: "Conectar, reconectar y revocar la conexión de la organización del titular con una instancia de conector OAuth2, y leer su estado. Una conexión autoriza a la plataforma a llamar al proveedor en nombre de la organización; nunca se muestra ningún token al titular.",
      manage_knowledge_sources: "Crear, cambiar y eliminar fuentes de conocimiento, junto con Gestionar metadatos. Una fuente de conocimiento envía los campos que enumera, de cada registro que selecciona, al proveedor de embeddings e inicia una construcción del índice que puede facturarse.",
    },
  },
};

export default es;
