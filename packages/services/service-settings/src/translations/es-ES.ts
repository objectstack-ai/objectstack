// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { PlatformTranslationData } from '@objectstack/spec/system';
import { countryOptionLabels } from '../manifests/company.manifest.js';

/**
 * Español (es-ES) — built-in settings manifest translations.
 */
export const esES: PlatformTranslationData = {
  settingsCommon: {
    sourceLabels: {
      env: 'Entorno',
      global: 'Global',
      tenant: 'Organización',
      user: 'Usuario',
      default: 'Predeterminado',
    },
  },
  settings: {
    mail: {
      title: 'Canal de correo',
      description: 'El servidor o proveedor que envía el correo de este sistema. Configúrelo para que salgan las invitaciones, los restablecimientos de contraseña y las notificaciones. Afecta a todo el sistema.',
      groups: {
        provider: { title: 'Proveedor', description: 'Elige cómo envía correo saliente este sistema.' },
        smtp: { title: 'SMTP' },
        api_key: { title: 'Clave de API' },
        from_address: { title: 'Dirección de remitente' },
        delivery: { title: 'Entrega', description: 'Cómo se entrega el correo saliente al proveedor.' },
        notifications: { title: 'Correo de notificaciones', description: 'Lo que el correo de notificaciones muestra a sus destinatarios.' },
      },
      keys: {
        provider: {
          label: 'Proveedor',
          help: 'Solo se muestran los proveedores con los que este servidor puede entregar realmente. '
            + 'SendGrid y Amazon SES se configuran como SMTP.',
          options: {
            smtp: 'SMTP',
            resend: 'Resend',
            postmark: 'Postmark',
            log: 'Ninguno (solo registro — sin entrega real)',
          },
        },
        smtp_host: { label: 'Host', help: 'Ejemplo: smtp.example.com' },
        smtp_port: { label: 'Puerto' },
        smtp_secure: { label: 'Usar TLS' },
        smtp_user: { label: 'Usuario' },
        smtp_password: { label: 'Contraseña' },
        api_key: { label: 'Clave de API' },
        from_email: { label: 'Correo del remitente', help: 'Ejemplo: no-reply@example.com' },
        from_name: {
          label: 'Nombre del remitente',
          help: 'Déjelo vacío para usar el nombre del producto (Marca) o, si no hay, el nombre con el que se configuró esta implantación.',
        },
        queue_delivery: {
          label: 'Entrega mediante cola duradera',
          help: 'Entrega cada mensaje a la cola de trabajos en lugar de enviarlo en línea, de modo que una '
            + 'entrega fallida se reintenta con retroceso y sobrevive a un reinicio. Requiere la capacidad de '
            + 'cola con un adaptador duradero. "Enviar correo de prueba" siempre envía en línea.',
        },
        sender_avatar_outside_recipients: {
          label: 'Mostrar la foto del remitente a destinatarios externos',
          help: 'Un correo de notificación muestra la foto de la persona que actuó, incluida en el propio mensaje. Los miembros de la organización la ven siempre que haya una; los destinatarios externos solo la ven si esta opción está activada.',
        },
      },
      actions: {
        test: { label: 'Enviar correo de prueba' },
      },
    },

    branding: {
      title: 'Marca',
      description:
        'El nombre, el logotipo y el color que muestran la consola y la página de inicio de sesión. ' +
        'Un valor sin definir usa la marca propia de la implementación.',
      groups: {
        identity: { title: 'Identidad' },
        appearance: { title: 'Apariencia' },
      },
      keys: {
        workspace_name: {
          label: 'Nombre del producto',
          help:
            'El nombre del producto en la consola, en la página de inicio de sesión y en el título del navegador, ' +
            'y en los correos de inicio de sesión, la aplicación de autenticación y el inicio de sesión de MCP. ' +
            'Déjelo vacío para usar el nombre con el que se configuró esta implantación. ' +
            'No es el nombre propio de la organización, que se cambia al principio de Configuración de la empresa → Información de la empresa.',
        },
        accent_color: {
          label: 'Color del navegador y del inicio de sesión',
          help: 'El color de la barra de pestañas del navegador y de la aplicación instalada, y el color principal de las páginas de inicio de sesión, registro y contraseña. Cada aplicación conserva sus propios colores.',
        },
        logo_url: {
          label: 'URL del logotipo',
          help: 'Se muestra en la página de inicio de sesión, la pantalla de carga y el encabezado de inicio. Ejemplo: https://…/logo.svg',
        },
      },
    },

    auth: {
      title: 'Métodos de inicio de sesión',
      description: 'Cómo se registran e inician sesión las personas, y las reglas de contraseñas y sesiones. Cámbielo para abrir o restringir el acceso. Afecta a todas las personas de todo el sistema.',
      groups: {
        email_password: {
          title: 'Correo y contraseña',
          description: 'Controla el inicio de sesión local con correo/contraseña y el registro de autoservicio.',
        },
        membership: {
          title: 'Pertenencia',
          description: 'A qué se une un usuario recién creado. Complementa el registro de autoservicio anterior.',
        },
        audience: {
          title: 'Audiencia',
          description: 'Quién puede convertirse en usuario de las aplicaciones de este sistema. «Dominios de correo» siempre fuerza la verificación de correo. «Abierto» también la fuerza, salvo que el despliegue la desactive; un valor guardado en esta consola no puede hacerlo. Las invitaciones, los usuarios creados por administradores, el aprovisionamiento SCIM y el SSO empresarial se admiten bajo cualquier postura.',
        },
        password_policy: {
          title: 'Política de contraseñas',
          description: 'Límites de longitud que el proveedor de autenticación exige en el registro y el restablecimiento de contraseña.',
        },
        anti_abuse: {
          title: 'Antiabuso',
          description: 'Protección contra fuerza bruta: bloqueo de cuenta por identidad y límite de tasa por IP en los endpoints de autenticación.',
        },
        multi_factor: {
          title: 'Multifactor',
          description: 'Exige a los miembros proteger su cuenta con una aplicación de autenticación (TOTP).',
        },
        sessions: {
          title: 'Sesiones',
          description: 'Cuánto tiempo permanece válida una sesión iniciada.',
        },
        network: {
          title: 'Red',
          description: 'Restringe desde dónde pueden autenticarse los usuarios.',
        },
        api_keys: {
          title: 'Claves de API',
          description: 'Cuánto duran las claves de API personales. Una clave que caduca, que pasa sin usarse el plazo de inactividad o que se revoca se rechaza con su propio código de error, y la solución es siempre crear una clave nueva.',
        },
        social: {
          title: 'Inicio de sesión social',
          description:
            'Configura el proveedor de inicio de sesión de Google integrado. Las credenciales definidas en la configuración del servidor siguen teniendo prioridad.',
        },
      },
      keys: {
        email_password_enabled: {
          label: 'Habilitar inicio de sesión con correo/contraseña',
          confirmOffText: 'Las personas que inician sesión con contraseña necesitarán otra forma de acceder.',
        },
        signup_enabled: {
          label: 'Permitir el registro por correo',
          help: 'Abre el formulario de registro con correo y contraseña. A quién admite lo decide la «Audiencia de autorregistro» inferior: con «Solo por invitación», solo a una dirección con una invitación pendiente; con «Dominios de correo», a los dominios de la lista y a las direcciones invitadas; con «Abierto», a cualquiera. Desactivado, cierra el formulario con cualquier audiencia, invitaciones incluidas.',
        },
        require_email_verification: { label: 'Requerir verificación de correo' },
        membership_policy: {
          label: 'Pertenencia de los usuarios nuevos',
          help: 'La opción automática vincula cada usuario nuevo a la organización predeterminada del despliegue. «Solo por invitación» concede la pertenencia únicamente mediante un acto explícito: crear una organización, aceptar una invitación, que un administrador lo añada o el aprovisionamiento just-in-time por SSO.',
          options: {
            auto: 'Unirse automáticamente a la organización predeterminada',
            'invite-only': 'Solo por invitación: nunca se une automáticamente',
          },
        },
        audience_posture: {
          label: 'Audiencia de autorregistro',
          help: '«Solo por invitación» cierra el autorregistro: los usuarios solo se crean mediante un acto del operador (invitación, creación/importación por un administrador, SCIM o SSO empresarial). «Dominios de correo» lo abre solo a los dominios de la lista inferior; «Abierto» admite a cualquiera. «Dominios de correo» y «Abierto» requieren el conjunto de permisos de autorregistro inferior. «Dominios de correo» siempre fuerza la verificación de correo. «Abierto» también la fuerza, salvo que la configuración del servidor la desactive; desactivarla en esta consola se rechaza bajo «Abierto».',
          options: {
            invite_only: 'Solo por invitación — sin autorregistro (predeterminado)',
            email_domain: 'Solo dominios de correo permitidos',
            open: 'Abierto — cualquiera puede registrarse',
          },
        },
        audience_allowed_email_domains: {
          label: 'Dominios de correo permitidos',
          help: 'Dominios simples, uno por línea o separados por comas (p. ej. acme.com). Coincidencia exacta sin distinguir mayúsculas; los subdominios necesitan su propia entrada; sin comodines.',
        },
        audience_self_registration_permission_set: {
          label: 'Conjunto de permisos de autorregistro',
          help: 'Nombre del conjunto de permisos que recibe cada usuario autorregistrado. El conjunto estándar de miembro es válido; el conjunto de administrador completo se rechaza. Obligatorio cuando la audiencia permite el autorregistro.',
        },
        password_min_length: { label: 'Longitud mínima de contraseña' },
        password_max_length: { label: 'Longitud máxima de contraseña', help: 'Un límite superior protege frente a la denegación de servicio por el hasheo de contraseñas muy largas.' },
        password_reject_breached: {
          label: 'Rechazar contraseñas filtradas',
          help: 'Bloquea contraseñas presentes en corpus públicos de filtraciones mediante Have I Been Pwned (comprobación de rango con k-anonimato; la contraseña nunca se envía completa).',
        },
        password_require_complexity: {
          label: 'Requerir contraseñas complejas',
          help: 'Exige que las contraseñas combinen clases de caracteres (mayúsculas, minúsculas, dígitos, símbolos) en el registro y al cambiar/restablecer la contraseña.',
        },
        password_min_classes: {
          label: 'Clases de caracteres mínimas',
          help: 'Cuántas de las cuatro clases (mayúscula / minúscula / dígito / símbolo) debe incluir una contraseña.',
        },
        password_history_count: {
          label: 'Historial de contraseñas (sin reutilización)',
          help: 'Impide reutilizar este número de contraseñas anteriores al cambiar/restablecer. 0 desactiva la comprobación.',
        },
        password_expiry_days: {
          label: 'Caducidad de contraseña (días)',
          help: 'Fuerza un cambio de contraseña tras este número de días. 0 desactiva la caducidad. Mientras está caducada, el usuario no puede acceder a los datos hasta que la cambie.',
        },
        lockout_threshold: {
          label: 'Umbral de bloqueo de cuenta',
          help: 'Bloquea una cuenta tras este número de intentos de inicio de sesión fallidos consecutivos, tanto contraseñas incorrectas como códigos de doble factor incorrectos. Mientras está bloqueada, el inicio de sesión se rechaza incluso con las credenciales correctas. 0 desactiva el bloqueo en la etapa de contraseña; la verificación en dos pasos conserva entonces su límite integrado (10 intentos cada 15 minutos), por ser la última comprobación antes de emitir una sesión.',
        },
        lockout_duration_minutes: {
          label: 'Duración del bloqueo (minutos)',
          help: 'Cuánto permanece bloqueada una cuenta una vez superado el umbral, en cualquiera de las dos etapas de inicio de sesión.',
        },
        rate_limit_max: {
          label: 'Límite de tasa de autenticación: máx. solicitudes',
          help: 'Máximo de solicitudes por IP y ventana a los endpoints de inicio de sesión / registro / restablecimiento de contraseña.',
        },
        rate_limit_window_seconds: {
          label: 'Límite de tasa de autenticación: ventana (segundos)',
          help: 'Ventana deslizante durante la cual se cuenta el tope de solicitudes anterior.',
        },
        mfa_required: {
          label: 'Requerir autenticación multifactor',
          options: { off: 'Desactivado', administrators: 'Administradores', everyone: 'Todos' },
          help: 'Los usuarios sin un autenticador registrado quedan bloqueados del acceso a los datos al terminar su periodo de gracia. Activarlo también habilita la función de dos factores para que los usuarios puedan registrarse.',
        },
        mfa_grace_period_days: {
          label: 'Periodo de gracia de MFA (días)',
          help: 'Cuánto pueden aplazar el registro los usuarios antes del bloqueo definitivo. 0 bloquea de inmediato.',
        },
        session_expiry_days: { label: 'Duración de la sesión (días)', help: 'Una sesión caduca este número de días después del inicio de sesión.' },
        session_refresh_days: { label: 'Umbral de renovación (días)', help: 'Una sesión activa se extiende cuando es más antigua que esto.' },
        session_idle_timeout_minutes: {
          label: 'Tiempo de inactividad (minutos)',
          help: 'Cierra la sesión del usuario tras este número de minutos de inactividad. 0 desactiva.',
        },
        session_absolute_max_hours: {
          label: 'Duración absoluta de la sesión (horas)',
          help: 'Fuerza una reautenticación este número de horas después del inicio de sesión, independientemente de la actividad. 0 desactiva.',
        },
        max_concurrent_sessions_per_user: {
          label: 'Máx. sesiones simultáneas por usuario',
          help: 'Limita las sesiones iniciadas simultáneas por usuario; las más antiguas se cierran al superar el límite. 0 = ilimitado.',
        },
        allowed_ip_ranges: {
          label: 'Rangos de IP permitidos',
          help: 'Solo permite iniciar sesión desde estas direcciones. Cuando se define, se rechaza el inicio de sesión desde fuera de estos rangos, y también cualquier solicitud cuya dirección de cliente el servidor no pueda determinar. Vacío = sin restricción. Se evalúa la dirección de origen de la conexión; detrás de un proxy inverso, la configuración del servidor debe confiar en ese proxy para que se evalúe en su lugar la dirección original del cliente. Formato: rangos CIDR o IP exactas (una por línea o separadas por comas), p. ej. 203.0.113.0/24.',
        },
        api_key_default_expiry_days: {
          label: 'Duración predeterminada de la clave (días)',
          help: 'Una clave creada sin fecha de caducidad caduca este número de días después de crearse. Nunca supera la duración máxima de abajo.',
        },
        api_key_max_expiry_days: {
          label: 'Duración máxima de la clave (días)',
          help: 'La fecha de caducidad más lejana que puede pedir una clave nueva, contada desde su creación. Una más lejana se rechaza; exactamente este número de días se acepta.',
        },
        api_key_inactivity_days: {
          label: 'Caducidad por inactividad (días)',
          help: 'Una clave sin uso registrado durante este número de días se rechaza. No se revoca; cree una clave nueva. Una clave nunca usada cuenta desde su creación, o desde el inicio de la política de abajo si es anterior. 0 desactiva la caducidad por inactividad.',
        },
        api_key_policy_started_at: {
          label: 'Inicio de la política de claves',
          help: 'Se registra automáticamente (UTC, ISO 8601) la primera vez que el servidor se ejecuta con esta política. Las claves creadas antes sin fecha de caducidad caducan un año después; las claves sin uso registrado cuentan su inactividad desde aquí. Cambiarlo mueve ambas fechas de las claves que aún no tienen una.',
        },
        google_enabled: {
          label: 'Habilitar inicio de sesión con Google',
          help: 'Ofrece el inicio de sesión con Google cuando están disponibles tanto un ID de cliente como un secreto de cliente: los guardados abajo, o los definidos en la configuración del servidor, que tienen prioridad sobre los valores guardados. Hasta que ambos estén disponibles, la página de inicio de sesión no muestra el botón de Google, aunque esta opción esté activada. Desactivada, retira el inicio de sesión con Google aunque el servidor defina ambos. Crea el cliente OAuth en Google Cloud Console.',
        },
        google_client_id: {
          label: 'ID de cliente de Google',
          help: 'ID de cliente de OAuth desde Google Cloud Console. También se puede definir en la configuración del servidor.',
        },
        google_client_secret: {
          label: 'Secreto de cliente de Google',
          help: 'Se almacena cifrado en reposo. También se puede definir en la configuración del servidor.',
        },
      },
    },

    sms: {
      title: 'Canal de SMS',
      description: 'El proveedor que envía los SMS de este sistema. Configúrelo si quiere enviar por SMS códigos de inicio de sesión, invitaciones o notificaciones. Afecta a todo el sistema.',
      groups: {
        provider: { title: 'Proveedor', description: 'Elige cómo envía este sistema los SMS salientes.' },
        aliyun: { title: 'Aliyun SMS' },
        twilio: { title: 'Twilio' },
        limits: { title: 'Límites de gasto', description: 'Limita el volumen de SMS salientes del despliegue. El SMS es un canal de pago y cada envío cuesta dinero real.' },
      },
      keys: {
        provider: {
          label: 'Proveedor',
          options: { log: 'Ninguno (solo registro — sin envío real)', aliyun: 'Aliyun SMS', twilio: 'Twilio' },
        },
        aliyun_access_key_id: { label: 'AccessKey ID' },
        aliyun_access_key_secret: { label: 'AccessKey Secret' },
        aliyun_sign_name: { label: 'Nombre de firma' },
        aliyun_template_code: {
          label: 'Código de plantilla predeterminado',
          help: 'Se usa cuando un envío no lleva una plantilla explícita. Una plantilla genérica con una sola variable ${content} permite enviar SMS de notificación genéricos.',
        },
        twilio_account_sid: { label: 'Account SID' },
        twilio_auth_token: { label: 'Token de autenticación' },
        twilio_from_number: {
          label: 'Número de origen',
          help: 'Remitente en formato E.164, p. ej. +15005550006. Se necesita esto o un Messaging Service SID.',
        },
        twilio_messaging_service_sid: { label: 'Messaging Service SID' },
        daily_quota: {
          label: 'Límite de envíos diarios',
          help: 'Número máximo de SMS que este despliegue puede enviar por día UTC, contando inicio de sesión con OTP, invitaciones y notificaciones. 0 significa sin límite. Los envíos que superen el límite se rechazan hasta las 00:00 UTC.',
        },
      },
      actions: { test: { label: 'Enviar SMS de prueba' } },
    },

    company: {
      title: 'Información de la empresa',
      description: 'Nombre legal, domicilio, identificadores fiscales y contacto principal de su empresa. Rellénelo al poner en marcha el sistema y actualícelo cuando cambien. Solo afecta a esta organización.',
      groups: {
        identity: { title: 'Identidad' },
        address: { title: 'Domicilio registrado' },
        contact: { title: 'Contacto' },
      },
      keys: {
        legal_name: { label: 'Razón social', help: 'Nombre legal registrado de la organización, para contratos y facturas. Mientras no guarde uno, coincide con el nombre de la organización.' },
        registration_number: { label: 'Número de registro', help: 'Número de registro / constitución de la empresa (p. ej. EIN, n.º de sociedad).' },
        tax_id: { label: 'ID fiscal / IVA', help: 'Identificador fiscal que aparece en las facturas (p. ej. IVA, GST, ABN).' },
        address_line1: { label: 'Dirección línea 1' },
        address_line2: { label: 'Dirección línea 2' },
        city: { label: 'Ciudad' },
        state: { label: 'Provincia / Estado' },
        postal_code: { label: 'Código postal' },
        country: {
          label: 'País',
          help: 'País de la dirección registrada. Escribe el nombre de un país y elígelo de la lista.',
          options: countryOptionLabels('es-ES'),
        },
        phone: { label: 'Teléfono', help: 'Teléfono principal de la empresa. Se acepta cualquier formato; se recomienda incluir el prefijo del país, p. ej. +1 415 555 0100 (E.164).' },
        website: { label: 'Sitio web', help: 'Ejemplo: https://example.com' },
        primary_contact_name: { label: 'Nombre del contacto principal' },
        primary_contact_email: { label: 'Correo del contacto principal', help: 'Ejemplo: ops@example.com' },
      },
    },

    localization: {
      title: 'Idioma y región',
      description: 'Zona horaria, idioma, país, moneda y año fiscal predeterminados de esta organización. Revíselos al poner en marcha el sistema: las fechas y los importes dependen de ellos. Solo afecta a esta organización.',
      groups: {
        region: { title: 'Región' },
        finance: { title: 'Finanzas' },
      },
      keys: {
        timezone: {
          label: 'Zona horaria predeterminada',
          help: 'Determina qué significa «hoy» en las fórmulas, cómo agrupan las fechas los informes y cómo se muestran las fechas y horas. Busque por ciudad o por nombre de zona horaria IANA (p. ej. Europe/Madrid).',
          options: {
            UTC: 'UTC',
            'America/Los_Angeles': '(UTC−08/−07) Los Ángeles',
            'America/Denver': '(UTC−07/−06) Denver',
            'America/Chicago': '(UTC−06/−05) Chicago',
            'America/New_York': '(UTC−05/−04) Nueva York',
            'America/Sao_Paulo': '(UTC−03) São Paulo',
            'Europe/London': '(UTC±00/+01) Londres',
            'Europe/Paris': '(UTC+01/+02) París',
            'Europe/Berlin': '(UTC+01/+02) Berlín',
            'Europe/Moscow': '(UTC+03) Moscú',
            'Asia/Dubai': '(UTC+04) Dubái',
            'Asia/Kolkata': '(UTC+05:30) Calcuta',
            'Asia/Singapore': '(UTC+08) Singapur',
            'Asia/Shanghai': '(UTC+08) Shanghái',
            'Asia/Tokyo': '(UTC+09) Tokio',
            'Australia/Sydney': '(UTC+10/+11) Sídney',
            'Pacific/Auckland': '(UTC+12/+13) Auckland',
          },
        },
        locale: { label: 'Idioma predeterminado', help: 'Define el idioma de los mensajes y el formato de números y fechas. Usa una etiqueta de idioma BCP-47, p. ej. es-ES.' },
        default_country: {
          label: 'País predeterminado',
          help: 'Se usa para los valores por defecto de dirección y teléfono. Escribe el nombre de un país y elígelo de la lista.',
          options: countryOptionLabels('es-ES'),
        },
        currency: {
          label: 'Moneda predeterminada',
          help: 'Moneda que se usa cuando un campo de moneda no indica la suya. Usa un código ISO 4217, p. ej. EUR.',
          options: {
            USD: 'USD — Dólar estadounidense',
            EUR: 'EUR — Euro',
            GBP: 'GBP — Libra esterlina',
            JPY: 'JPY — Yen japonés',
            CNY: 'CNY — Yuan chino',
            INR: 'INR — Rupia india',
            AUD: 'AUD — Dólar australiano',
            CAD: 'CAD — Dólar canadiense',
            BRL: 'BRL — Real brasileño',
          },
        },
        fiscal_year_start: {
          label: 'Inicio del año fiscal',
          help: 'Primer mes del año fiscal: determina «este trimestre / año fiscal» en los informes.',
          options: {
            january: 'Enero',
            february: 'Febrero',
            march: 'Marzo',
            april: 'Abril',
            may: 'Mayo',
            june: 'Junio',
            july: 'Julio',
            august: 'Agosto',
            september: 'Septiembre',
            october: 'Octubre',
            november: 'Noviembre',
            december: 'Diciembre',
          },
        },
      },
    },

    calendar_feeds: {
      title: 'Suscripciones de calendario',
      description: 'Si los miembros de esta organización pueden suscribirse a vistas de calendario desde Apple Calendar, Google Calendar u Outlook mediante un enlace privado.',
      keys: {
        enabled: {
          label: 'Permitir suscripciones de calendario',
          help: 'Si está activado, un miembro puede crear un enlace privado a una vista de calendario y añadirlo a su propia aplicación de calendario; la aplicación solo lee lo que ese miembro puede ver. Al desactivarlo, todos los enlaces de esta organización dejan de funcionar al instante y no se pueden crear nuevos. Al volver a activarlo, los enlaces que no se eliminaron vuelven a funcionar.',
        },
      },
    },

    access_policy: {
      title: 'Política de acceso',
      description: 'Las restricciones de inicio de sesión de esta organización. Los ajustes de autenticación de la implementación siempre se aplican; estos solo pueden añadirles restricciones.',
      groups: {
        network: { title: 'Red', description: 'Desde dónde pueden iniciar sesión los miembros de esta organización.' },
        sessions: { title: 'Sesiones', description: 'Cuánto dura la sesión de un miembro. Cada límite solo puede ser más corto que el de la implementación.' },
        multi_factor: { title: 'Multifactor', description: 'Quién en esta organización debe proteger su cuenta con una app de autenticación (TOTP).' },
      },
      keys: {
        allowed_ip_ranges: {
          label: 'Rangos de IP permitidos',
          help: 'Solo permite a los miembros usar esta organización desde estas direcciones. Cuando se definen, la sesión de un miembro no se abre para esta organización desde fuera de estos rangos, y una sesión que más tarde llega desde fuera de ellos se cierra; lo mismo ocurre con cualquier solicitud cuya dirección de cliente el servidor no pueda determinar. Cada rango debe estar dentro de los rangos de IP permitidos de la implementación, si esta los define, y la lista debe incluir la dirección desde la que se guarda. Vacío = solo se aplican los rangos de la implementación. A los administradores de la plataforma solo se les aplican los rangos de la implementación. Formato: rangos CIDR o IP exactas (una por línea o separadas por comas), p. ej. 203.0.113.0/24.',
        },
        session_idle_timeout_minutes: {
          label: 'Tiempo de inactividad (minutos)',
          help: 'Cierra la sesión de un miembro tras estos minutos de inactividad. No puede superar el tiempo de inactividad de la implementación cuando esta define uno. 0 = el tiempo de inactividad de la implementación.',
        },
        session_absolute_max_hours: {
          label: 'Duración máxima de la sesión (horas)',
          help: 'Exige volver a autenticarse estas horas después de iniciar sesión, independientemente de la actividad. No puede superar la duración de la implementación cuando esta define una. 0 = la duración de la implementación.',
        },
        max_concurrent_sessions_per_user: {
          label: 'Máximo de sesiones simultáneas por usuario',
          help: 'Limita las sesiones iniciadas simultáneas de un miembro en esta organización; al superar el límite se cierran las más antiguas, y las sesiones en otras organizaciones no se cuentan ni se cierran. Se comprueba al iniciar sesión y cuando un miembro cambia a esta organización. No puede superar el límite de la implementación cuando esta define uno, que sigue contando todas las sesiones del miembro. 0 = solo el límite de la implementación.',
        },
        mfa_required: {
          label: 'Exigir autenticación multifactor',
          options: { off: 'Desactivado', administrators: 'Administradores', everyone: 'Todos' },
          help: 'Quién debe usar una app de autenticación: los administradores (de la plataforma, de la organización y delegados) o todos. Quienes estén obligados y no se hayan registrado quedan bloqueados del acceso a los datos al terminar el periodo de gracia de la implementación. Se rechaza un nivel más débil que el de la implementación; Desactivado = el requisito de la implementación. Requiere que la autenticación de dos factores esté activada en esta implementación; mientras esté desactivada, se rechaza guardar un requisito.',
        },
      },
    },

    storage: {
      title: 'Almacenamiento de archivos',
      description: 'Dónde se guardan los adjuntos y los demás archivos subidos: en el disco de este servidor o en un almacenamiento de objetos. Decídalo antes de las primeras subidas. Afecta a todo el sistema.',
      groups: {
        adapter: { title: 'Backend', description: 'Elige dónde se almacenan los archivos subidos.' },
        local: { title: 'Local' },
        s3: { title: 'S3' },
        limits: { title: 'Límites' },
      },
      keys: {
        adapter: {
          label: 'Adaptador',
          options: { local: 'Sistema de archivos local', s3: 'S3 / compatible con S3' },
        },
        local_root: { label: 'Directorio raíz',
          help: 'Ruta del sistema de archivos donde se almacenan los archivos. Las rutas relativas se resuelven desde el directorio de trabajo del servidor.' },
        s3_bucket: { label: 'Bucket',
          help: 'Bucket compartido del host. Los archivos de cada entorno se aíslan mediante el prefijo projects/<environmentId>/.' },
        s3_region: { label: 'Región', help: 'Ejemplo: us-east-1' },
        s3_endpoint: { label: 'Endpoint',
          help: 'Endpoint personalizado para proveedores compatibles con S3 (R2, MinIO, Wasabi). Déjalo en blanco para AWS S3.' },
        s3_access_key_id: { label: 'Access Key ID' },
        s3_secret_access_key: { label: 'Secret Access Key' },
        s3_force_path_style: { label: 'Forzar URLs de tipo path',
          help: 'Actívalo para MinIO y la mayoría de proveedores compatibles con S3; desactívalo para AWS S3.' },
        presigned_ttl: { label: 'TTL de URL prefirmada (segundos)' },
        session_ttl: { label: 'TTL de sesión de subida (segundos)',
          help: 'Tiempo durante el cual una sesión de subida por fragmentos sigue siendo reanudable.' },
        max_upload_mb: { label: 'Tamaño máximo de subida (MB)' },
      },
      actions: {
        test: { label: 'Probar conexión' },
      },
      banners: {
        adapter_switch_warning: { title: 'Los archivos existentes no se migran',
          text: 'Cambiar de adaptador no migra los archivos existentes: los archivos '
            + 'subidos con el adaptador anterior dejan de ser accesibles a través del nuevo.' },
      },
    },

    ai: {
      title: 'Servicio de modelos de IA',
      description: 'El proveedor, el modelo y la clave que usa la IA de la plataforma. Configúrelo antes de usar las funciones de IA. Afecta a todo el sistema.',
      groups: {
        provider: { title: 'Proveedores',
          description: 'Activa cada proveedor cuyos modelos se puedan usar. El proveedor predeterminado está siempre activado.' },
        structured_output: { title: 'Salida estructurada',
          description: 'El modelo para las llamadas que deben responder con una forma de datos fija. Déjalo en blanco para usar el modelo predeterminado.' },
        gateway: { title: 'Vercel AI Gateway',
          description: 'Enrutador multiproveedor. El modelo se escribe provider/model, p. ej. anthropic/claude-sonnet-4.6.' },
        openai: { title: 'OpenAI' },
        anthropic: { title: 'Anthropic' },
        google: { title: 'Google' },
        deepseek: { title: 'DeepSeek', description: 'API compatible con OpenAI en https://api.deepseek.com. La Base URL se rellena automáticamente.' },
        dashscope: { title: 'Alibaba Cloud DashScope', description: 'Endpoint compatible con OpenAI en dashscope.aliyuncs.com/compatible-mode/v1. La Base URL se rellena automáticamente.' },
        cloudflare: { title: 'Cloudflare AI Gateway', description: 'Proxy de modelos compatibles con OpenAI a través de Cloudflare AI Gateway.' },
        siliconflow: { title: 'SiliconFlow', description: 'Endpoint compatible con OpenAI en api.siliconflow.cn/v1. La Base URL se rellena automáticamente.' },
        openrouter: { title: 'OpenRouter', description: 'Enrutador multiproveedor en openrouter.ai/api/v1. La Base URL se rellena automáticamente.' },
        titles: { title: 'Títulos de conversación', description: 'Genera automáticamente un título de resumen breve para las conversaciones nuevas.' },
        defaults: { title: 'Valores predeterminados de generación',
          description: 'Se aplican cuando un agente o una solicitud de chat no especifica su propio valor.' },
        embedder: { title: 'Embedder',
          description:
            'Proveedor de texto → vector usado por las fuentes de conocimiento y RAG. ' +
            'Independiente del proveedor de chat anterior. ' +
            'Una vez guardado un proveedor y reiniciado el servidor, los campos de contenido que enumera cada fuente de ' +
            'conocimiento se envían a este proveedor por cada fila que la fuente abarca, y el proveedor los factura.' },
      },
      keys: {
        provider: {
          label: 'Proveedor predeterminado',
          help: 'Atiende todas las solicitudes que no indican un modelo.',
          options: {
            gateway: 'Vercel AI Gateway',
            openai: 'OpenAI',
            anthropic: 'Anthropic',
            google: 'Google Generative AI',
            deepseek: 'DeepSeek (compatible con OpenAI)',
            dashscope: 'Alibaba Cloud DashScope (compatible con OpenAI)',
            cloudflare: 'Cloudflare AI Gateway (compatible con OpenAI)',
            siliconflow: 'SiliconFlow (compatible con OpenAI)',
            openrouter: 'OpenRouter (compatible con OpenAI)',
          },
        },
        gateway_model: { label: 'Modelo de Gateway',
          help: 'Se usa en lugar del modelo definido en la configuración del servidor. Ejemplo: anthropic/claude-sonnet-4.6' },
        gateway_api_key: { label: 'Clave de API de Gateway',
          help: 'Opcional: solo se requiere si el gateway exige autenticación.' },
        openai_api_key: { label: 'Clave de API de OpenAI',
          help: 'Se usa en lugar de la clave definida en la configuración del servidor. Se almacena cifrada en reposo.' },
        openai_model: { label: 'Modelo',
          help: 'ID de modelo predeterminado. Las anulaciones por agente tienen prioridad.' },
        openai_base_url: { label: 'Base URL',
          help: 'Anulación para Azure OpenAI o gateways autoalojados. Déjalo en blanco para api.openai.com.' },
        anthropic_api_key: { label: 'Clave de API de Anthropic',
          help: 'Se usa en lugar de la clave definida en la configuración del servidor. Se almacena cifrada en reposo.' },
        anthropic_model: { label: 'Modelo' },
        google_api_key: { label: 'Clave de API de Google',
          help: 'Se usa en lugar de la clave definida en la configuración del servidor. Se almacena cifrada en reposo.' },
        google_model: { label: 'Modelo' },
        deepseek_api_key: { label: 'Clave de API de DeepSeek', help: 'sk-…, emitida en platform.deepseek.com.' },
        deepseek_model: { label: 'Modelo', help: 'Ejemplos: deepseek-flash, deepseek-v4-pro.' },
        dashscope_api_key: { label: 'Clave de API de DashScope', help: 'sk-…, emitida en dashscope.console.aliyun.com.' },
        dashscope_model: { label: 'Modelo', help: 'Ejemplos: qwen3.7-plus, qwen4-max, qwen3.8-flash.' },
        cloudflare_account_id: { label: 'ID de cuenta de Cloudflare', help: 'El ID hexadecimal de 32 caracteres de la URL de tu panel de Cloudflare.' },
        cloudflare_gateway_id: { label: 'ID de gateway', help: 'Nombre del gateway configurado en Cloudflare → AI Gateway. Por defecto, «default».' },
        cloudflare_api_key: { label: 'Token de Cloudflare AI Gateway', help: 'Emitido en AI Gateway → pestaña «API tokens» (cfut_… o sk_…).' },
        cloudflare_model: {
          label: 'Modelo',
          help: 'Formato: provider/model. Proveedores admitidos (según Cloudflare /compat): anthropic, openai, groq, mistral, cohere, perplexity, workers-ai, google-ai-studio, vertex, grok, deepseek, cerebras, baseten, parallel.',
        },
        siliconflow_api_key: { label: 'Clave de API de SiliconFlow' },
        siliconflow_model: { label: 'Modelo', help: 'Ejemplos: Qwen/Qwen3.8-27B, deepseek-ai/DeepSeek-V4.1-Flash, zai-org/GLM-5.3.' },
        openrouter_api_key: { label: 'Clave de API de OpenRouter', help: 'sk-or-…' },
        openrouter_model: { label: 'Modelo', help: 'Formato: provider/model (p. ej. anthropic/claude-sonnet-4.6, google/gemini-3.6-flash).' },
        title_generation_enabled: { label: 'Resumir automáticamente los títulos de conversación', help: 'Activado, se pide al LLM un título breve tras la primera respuesta del asistente. Desactívelo para ahorrar tokens o deje el título en blanco para que los usuarios nombren las conversaciones a mano.' },
        title_max_length: { label: 'Longitud máx. del título (caracteres)', help: 'Tope estricto del título generado. Todo lo que exceda se trunca en el servidor.' },
        temperature: { label: 'Temperatura',
          help: '0 = determinista, 2 = muy creativo. El asistente integrado usa 0.2 hasta que se cambie este valor. Un agente o una solicitud con su propia temperatura la conserva. Algunos modelos ignoran este ajuste, sobre todo los que razonan antes de responder.' },
        max_tokens: { label: 'Máximo de tokens de salida',
          help: 'Máximo de tokens que el modelo puede escribir en una llamada, incluido su razonamiento. Un valor bajo corta las respuestas. Déjalo en blanco para usar el límite propio del modelo. Un agente o una solicitud con su propio límite lo conserva.' },
        request_timeout_ms: { label: 'Tiempo de espera de la solicitud (ms)',
          help: 'Tiempo máximo que puede durar una llamada al modelo antes de detenerse. Una respuesta puede necesitar varias llamadas. Déjalo en blanco para usar el límite propio del servicio de IA.' },
        default_model: { label: 'Modelo predeterminado', help: 'Uno de los modelos del proveedor predeterminado. Déjalo en blanco para usar su primer modelo.' },
        gateway_enabled: { label: 'Vercel AI Gateway' },
        openai_enabled: { label: 'OpenAI' },
        anthropic_enabled: { label: 'Anthropic' },
        google_enabled: { label: 'Google Generative AI' },
        deepseek_enabled: { label: 'DeepSeek' },
        dashscope_enabled: { label: 'Alibaba Cloud DashScope' },
        cloudflare_enabled: { label: 'Cloudflare AI Gateway' },
        siliconflow_enabled: { label: 'SiliconFlow' },
        openrouter_enabled: { label: 'OpenRouter' },
        gateway_models: { label: 'Más modelos', help: 'Otros ID de modelo de este proveedor, uno por línea. El modelo de arriba va primero.' },
        openai_models: { label: 'Más modelos', help: 'Otros ID de modelo de este proveedor, uno por línea. El modelo de arriba va primero.' },
        anthropic_models: { label: 'Más modelos', help: 'Otros ID de modelo de este proveedor, uno por línea. El modelo de arriba va primero.' },
        google_models: { label: 'Más modelos', help: 'Otros ID de modelo de este proveedor, uno por línea. El modelo de arriba va primero.' },
        deepseek_models: { label: 'Más modelos', help: 'Otros ID de modelo de este proveedor, uno por línea. El modelo de arriba va primero.' },
        dashscope_models: { label: 'Más modelos', help: 'Otros ID de modelo de este proveedor, uno por línea. El modelo de arriba va primero.' },
        cloudflare_models: { label: 'Más modelos', help: 'Otros ID de modelo de este proveedor, uno por línea. El modelo de arriba va primero.' },
        siliconflow_models: { label: 'Más modelos', help: 'Otros ID de modelo de este proveedor, uno por línea. El modelo de arriba va primero.' },
        openrouter_models: { label: 'Más modelos', help: 'Otros ID de modelo de este proveedor, uno por línea. El modelo de arriba va primero.' },
        structured_output_provider: {
          label: 'Proveedor',
          help: 'Un proveedor activado. Déjalo en blanco para usar el proveedor predeterminado.',
          options: {
            gateway: 'Vercel AI Gateway',
            openai: 'OpenAI',
            anthropic: 'Anthropic',
            google: 'Google Generative AI',
            deepseek: 'DeepSeek (compatible con OpenAI)',
            dashscope: 'Alibaba Cloud DashScope (compatible con OpenAI)',
            cloudflare: 'Cloudflare AI Gateway (compatible con OpenAI)',
            siliconflow: 'SiliconFlow (compatible con OpenAI)',
            openrouter: 'OpenRouter (compatible con OpenAI)',
          },
        },
        structured_output_model: { label: 'Modelo', help: 'Uno de los modelos de ese proveedor. Déjalo en blanco para usar su primer modelo.' },
        embedder_provider: {
          label: 'Proveedor',
          help: 'Se lee al iniciar el servidor: un cambio guardado en cualquier ajuste del embedder se aplica tras el siguiente reinicio.',
          options: {
            none: 'Deshabilitado (sin embeddings)',
            openai: 'OpenAI',
            azure: 'Azure OpenAI',
            dashscope: 'Alibaba Cloud DashScope',
            zhipu: 'Zhipu BigModel',
            siliconflow: 'SiliconFlow',
            doubao: 'Volcano Engine Doubao',
            minimax: 'MiniMax',
            ollama: 'Ollama (local)',
            custom: 'Personalizado (compatible con OpenAI)',
          },
        },
        embedder_api_key: { label: 'Clave de API del embedder',
          help: 'Token bearer enviado en la cabecera Authorization. Para Ollama sirve cualquier valor no vacío.' },
        embedder_model: { label: 'Modelo',
          help: 'Ejemplos — OpenAI: text-embedding-3-small · DashScope: text-embedding-v3 · Zhipu: embedding-3 · SiliconFlow: BAAI/bge-m3 · Ollama: bge-m3' },
        embedder_base_url: { label: 'Base URL',
          help: 'Raíz del endpoint (sin /embeddings). Se autocompleta desde el preset; anúlalo para proxys o gateways autoalojados.' },
        embedder_dimensions: { label: 'Dimensiones',
          help: 'Anula la dimensionalidad de salida (solo modelos Matryoshka). Déjalo en blanco para usar el valor predeterminado del modelo.' },
        embedder_batch_size: { label: 'Tamaño de lote',
          help: 'Fragmentos que se envían al proveedor de embeddings en cada solicitud. Redúcelo si alcanzas los límites de tasa o tamaño del proveedor.' },
      },
      actions: {
        test: { label: 'Probar conexión' },
        test_gateway: { label: 'Probar conexión' },
        test_openai: { label: 'Probar conexión' },
        test_anthropic: { label: 'Probar conexión' },
        test_google: { label: 'Probar conexión' },
        test_deepseek: { label: 'Probar conexión' },
        test_dashscope: { label: 'Probar conexión' },
        test_cloudflare: { label: 'Probar conexión' },
        test_siliconflow: { label: 'Probar conexión' },
        test_openrouter: { label: 'Probar conexión' },
        test_embedder: { label: 'Probar embedder' },
        reset: { label: 'Restablecer a los valores predeterminados del entorno' },
      },
    },

    knowledge: {
      title: 'Conocimiento',
      description: 'Valores predeterminados de indexación de las fuentes de conocimiento. El proveedor de embeddings se configura en Servicio de modelos de IA → Embedder; un proveedor guardado se aplica tras reiniciar el servidor. Las fuentes de conocimiento se crean en App Studio → IA → Fuentes de conocimiento.',
      groups: {
        indexing: { title: 'Valores predeterminados de indexación',
          description: 'Un valor definido en la propia fuente de conocimiento prevalece sobre estos valores predeterminados.' },
      },
      keys: {
        chunk_target: { label: 'Pasaje más largo (caracteres)',
          help: 'Longitud máxima de un pasaje, en caracteres, cuando el servicio de conocimiento divide un documento; los pasajes pueden ser más cortos. Un tamaño fijado en la propia fuente tiene prioridad; el límite de entrada del modelo de embeddings puede reducirlo.' },
      },
    },

    lifecycle: {
      title: 'Retención de datos',
      description: 'Cuánto tiempo se conservan los registros del sistema y cuándo se avisa de que una tabla crece. La plataforma aplica estos ajustes en cada limpieza.',
      keys: {
        enabled: {
          label: 'Limpiar los registros caducados',
          help: 'Si está desactivado, la limpieza no se ejecuta: no se borra ni se archiva nada y las tablas siguen creciendo.',
        },
        retention_overrides: {
          label: 'Conservación personalizada',
          help: 'Cuánto tiempo se conservan los registros de un objeto, en lugar de su plazo predeterminado. Un objeto sin fila aquí mantiene el predeterminado. Pasado el plazo, los registros se borran definitivamente o pasan al archivo si el objeto tiene uno. Se define por organización, de modo que una organización regulada puede conservar años y una de desarrollo, días. Un plazo más corto que el mínimo que necesita una función de la plataforma (por ejemplo, la comprobación de duplicados de la cola de trabajos) no se aplica y sigue en vigor el predeterminado.',
          keyColumn: { label: 'Objeto' },
          columns: { maxAge: { label: 'Conservar desde la creación' }, expireAfter: { label: 'Conservar desde otra fecha' } },
        },
        quotas: {
          label: 'Límites de registros',
          help: 'Número máximo de registros que debería tener un objeto. Al superarlo se escribe un aviso en el registro del servidor y no se borra nada.',
          keyColumn: { label: 'Objeto' },
          columns: { max_rows: { label: 'Máx. de registros' } },
        },
        quota_defaults: {
          label: 'Límites de registros predeterminados',
          help: 'El límite de los objetos sin fila arriba, según el tipo de datos que contienen.',
          keyColumn: { label: 'Tipo de datos' },
          columns: { max_rows: { label: 'Máx. de registros' } },
          options: { audit: 'Registros de auditoría', telemetry: 'Registros de ejecución y actividad', transient: 'Registros temporales', event: 'Mensajes de eventos' },
        },
        growth_alert_rows: {
          label: 'Aviso de crecimiento (registros nuevos entre limpiezas)',
          help: 'Escribe un aviso en el registro del servidor cuando una tabla gana más de este número de registros entre dos limpiezas. 0 lo desactiva.',
        },
      },
    },
  },
};
