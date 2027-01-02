// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { PlatformTranslationData } from '@objectstack/spec/system';
import { countryOptionLabels } from '../manifests/company.manifest.js';

/**
 * Deutsch (de) — built-in settings manifest translations.
 */
export const de: PlatformTranslationData = {
  settingsCommon: {
    sourceLabels: { env: 'Umgebung', global: 'Global', tenant: 'Organisation', user: 'Benutzer', default: 'Standard' },
  },
  settings: {
    mail: {
      title: 'E-Mail-Kanal',
      description: 'Welcher Server oder Anbieter die E-Mails dieses Systems versendet. Richten Sie ihn ein, damit Einladungen, Passwort-Rücksetzungen und Benachrichtigungen hinausgehen. Gilt für das gesamte System.',
      groups: {
        provider: { title: 'Anbieter', description: 'Legen Sie fest, wie dieses System ausgehende E-Mails versendet.' },
        smtp: { title: 'SMTP' },
        api_key: { title: 'API-Schlüssel' },
        from_address: { title: 'Absenderadresse' },
        delivery: { title: 'Zustellung', description: 'Wie ausgehende E-Mails an den Anbieter übergeben werden.' },
        notifications: { title: 'Benachrichtigungs-E-Mail', description: 'Was Benachrichtigungs-E-Mails ihren Empfängern zeigen.' },
      },
      keys: {
        provider: {
          label: 'Anbieter',
          help: 'Aufgeführt sind nur Anbieter, über die dieser Server tatsächlich zustellen kann. SendGrid und Amazon SES werden als SMTP konfiguriert.',
          options: {
            smtp: 'SMTP',
            resend: 'Resend',
            postmark: 'Postmark',
            log: 'Keiner (nur Protokoll — keine echte Zustellung)',
          },
        },
        smtp_host: { label: 'Host', help: 'Beispiel: smtp.example.com' },
        smtp_port: { label: 'Port' },
        smtp_secure: { label: 'TLS verwenden' },
        smtp_user: { label: 'Benutzername' },
        smtp_password: { label: 'Passwort' },
        api_key: { label: 'API-Schlüssel' },
        from_email: { label: 'Absender-E-Mail', help: 'Beispiel: no-reply@example.com' },
        from_name: {
          label: 'Absendername',
          help: 'Leer lassen, um den Produktnamen (Branding) oder den bei der Einrichtung dieser Bereitstellung vergebenen Namen zu verwenden.',
        },
        queue_delivery: {
          label: 'Zustellung über dauerhafte Warteschlange',
          help: 'Übergibt jede Nachricht an die Job-Warteschlange, statt sie direkt zu senden, sodass ein Worker eine fehlgeschlagene Zustellung mit Backoff wiederholt und sie einen Neustart übersteht. Erfordert die Warteschlangen-Funktion mit einem dauerhaften Adapter. „Test-E-Mail senden“ sendet immer direkt.',
        },
        sender_avatar_outside_recipients: {
          label: 'Bild des Absenders für externe Empfänger anzeigen',
          help: 'Eine Benachrichtigungs-E-Mail zeigt das Bild der handelnden Person, eingebettet in die Nachricht. Mitglieder der Organisation sehen es, sobald es eines gibt; externe Empfänger nur, wenn diese Option aktiviert ist.',
        },
      },
      actions: {
        test: { label: 'Test-E-Mail senden' },
      },
    },
    sms: {
      title: 'SMS-Kanal',
      description: 'Welcher Anbieter die SMS dieses Systems versendet. Richten Sie ihn ein, wenn Anmeldecodes, Einladungen oder Benachrichtigungen per SMS kommen sollen. Gilt für das gesamte System.',
      groups: {
        provider: { title: 'Anbieter', description: 'Legen Sie fest, wie dieses System ausgehende SMS versendet.' },
        aliyun: { title: 'Aliyun SMS' },
        twilio: { title: 'Twilio' },
        limits: {
          title: 'Ausgabenlimits',
          description: 'Begrenzt das ausgehende SMS-Volumen der Bereitstellung. SMS ist ein kostenpflichtiger Kanal, und jeder Versand kostet echtes Geld.',
        },
      },
      keys: {
        provider: {
          label: 'Anbieter',
          options: {
            log: 'Keiner (nur Protokoll — keine echte Zustellung)',
            aliyun: 'Aliyun SMS',
            twilio: 'Twilio',
          },
        },
        aliyun_access_key_id: { label: 'AccessKey ID' },
        aliyun_access_key_secret: { label: 'AccessKey Secret' },
        aliyun_sign_name: { label: 'Signaturname' },
        aliyun_template_code: {
          label: 'Standard-Vorlagencode',
          help: 'Wird verwendet, wenn ein Versand keine Vorlage angibt. Eine Sammelvorlage mit einer einzigen Variablen ${content} ermöglicht allgemeine Benachrichtigungs-SMS.',
        },
        twilio_account_sid: { label: 'Account SID' },
        twilio_auth_token: { label: 'Auth-Token' },
        twilio_from_number: {
          label: 'Absendernummer',
          help: 'Absender im E.164-Format, z. B. +15005550006. Entweder dies oder eine Messaging Service SID.',
        },
        twilio_messaging_service_sid: { label: 'Messaging Service SID' },
        daily_quota: {
          label: 'Tägliches Versandlimit',
          help: 'Höchstzahl an SMS, die diese Bereitstellung pro UTC-Tag senden darf, über OTP-Anmeldung, Einladungen und Benachrichtigungen hinweg. 0 bedeutet kein Limit. Sendungen über dem Limit werden bis 00:00 UTC abgelehnt.',
        },
      },
      actions: {
        test: { label: 'Test-SMS senden' },
      },
    },
    branding: {
      title: 'Branding',
      description: 'Name, Logo und Farbe, die Konsole und Anmeldeseite anzeigen. Ein nicht gesetzter Wert fällt auf das Branding der Bereitstellung zurück.',
      groups: {
        identity: { title: 'Identität' },
        appearance: { title: 'Erscheinungsbild' },
      },
      keys: {
        workspace_name: {
          label: 'Produktname',
          help: 'Der Produktname in der Konsole, auf der Anmeldeseite und im Browsertitel sowie in Anmelde-E-Mails, der Authenticator-App und der MCP-Anmeldung. Leer lassen, um den bei der Einrichtung dieser Bereitstellung vergebenen Namen zu verwenden. Dies ist nicht der Name der Organisation selbst; der wird oben unter „Unternehmenseinstellungen → Unternehmensinformationen“ geändert.',
        },
        accent_color: {
          label: 'Browser- und Anmeldefarbe',
          help: 'Die Farbe der Browser-Tableiste und der installierten App sowie die Hauptfarbe der Anmelde-, Registrierungs- und Passwortseiten. Jede App behält ihre eigenen Farben.',
        },
        logo_url: {
          label: 'Logo-URL',
          help: 'Wird auf der Anmeldeseite, dem Ladebildschirm und im Startseiten-Header angezeigt. Beispiel: https://…/logo.svg',
        },
      },
    },
    company: {
      title: 'Unternehmensinformationen',
      description: 'Eingetragener Name, Anschrift, Steuernummern und Hauptansprechpartner Ihres Unternehmens. Bei der Einrichtung ausfüllen und bei Änderungen anpassen. Gilt nur für diese Organisation.',
      groups: {
        identity: { title: 'Identität' },
        address: { title: 'Eingetragene Anschrift' },
        contact: { title: 'Kontakt' },
      },
      keys: {
        legal_name: {
          label: 'Rechtlicher Name',
          help: 'Eingetragener rechtlicher Name der Organisation, für Verträge und Rechnungen. Solange keiner gespeichert ist, entspricht er dem Namen der Organisation.',
        },
        registration_number: {
          label: 'Registernummer',
          help: 'Handelsregister- bzw. Gründungsnummer des Unternehmens (z. B. EIN).',
        },
        tax_id: { label: 'Steuer-/USt-ID', help: 'Wird auf Rechnungen angezeigt (z. B. VAT, GST, ABN).' },
        address_line1: { label: 'Adresszeile 1' },
        address_line2: { label: 'Adresszeile 2' },
        city: { label: 'Stadt' },
        state: { label: 'Bundesland / Provinz' },
        postal_code: { label: 'Postleitzahl' },
        country: {
          label: 'Land',
          help: 'Land der eingetragenen Anschrift. Geben Sie einen Ländernamen ein und wählen Sie ihn aus der Liste.',
          options: countryOptionLabels('de'),
        },
        phone: { label: 'Telefon', help: 'Die Haupttelefonnummer des Unternehmens. Jedes Format wird angenommen; empfohlen ist die Angabe mit Ländervorwahl, z. B. +49 30 5555 0100 (E.164).' },
        website: { label: 'Website', help: 'Beispiel: https://example.com' },
        primary_contact_name: { label: 'Name des Hauptansprechpartners' },
        primary_contact_email: { label: 'E-Mail des Hauptansprechpartners', help: 'Beispiel: ops@example.com' },
      },
    },
    localization: {
      title: 'Sprache und Region',
      description: 'Standard-Zeitzone, -Sprache, -Land, -Währung und Geschäftsjahr dieser Organisation. Prüfen Sie sie bei der Einrichtung: Datums- und Betragsangaben richten sich danach. Gilt nur für diese Organisation.',
      groups: {
        region: { title: 'Region' },
        finance: { title: 'Finanzen' },
      },
      keys: {
        timezone: {
          label: 'Standard-Zeitzone',
          help: 'Bestimmt, was „heute“ in Formeln bedeutet, wie Berichte Datumswerte gruppieren und wie Datum und Uhrzeit angezeigt werden. Suche nach Stadt oder IANA-Zeitzonenname (z. B. Europe/Berlin).',
          options: {
            UTC: 'UTC',
            'America/Los_Angeles': '(UTC−08/−07) Los Angeles',
            'America/Denver': '(UTC−07/−06) Denver',
            'America/Chicago': '(UTC−06/−05) Chicago',
            'America/New_York': '(UTC−05/−04) New York',
            'America/Sao_Paulo': '(UTC−03) São Paulo',
            'Europe/London': '(UTC±00/+01) London',
            'Europe/Paris': '(UTC+01/+02) Paris',
            'Europe/Berlin': '(UTC+01/+02) Berlin',
            'Europe/Moscow': '(UTC+03) Moskau',
            'Asia/Dubai': '(UTC+04) Dubai',
            'Asia/Kolkata': '(UTC+05:30) Kolkata',
            'Asia/Singapore': '(UTC+08) Singapur',
            'Asia/Shanghai': '(UTC+08) Shanghai',
            'Asia/Tokyo': '(UTC+09) Tokio',
            'Australia/Sydney': '(UTC+10/+11) Sydney',
            'Pacific/Auckland': '(UTC+12/+13) Auckland',
          },
        },
        locale: {
          label: 'Standardsprache',
          help: 'Legt die Sprache der Meldungen sowie das Format von Zahlen und Datumswerten fest. Erwartet ein BCP-47-Sprachtag, z. B. de-DE.',
        },
        default_country: {
          label: 'Standardland',
          help: 'Dient als Standard für Adressen und Telefonnummern. Geben Sie einen Ländernamen ein und wählen Sie ihn aus der Liste.',
          options: countryOptionLabels('de'),
        },
        currency: {
          label: 'Standardwährung',
          help: 'Währung für Beträge, deren Feld keine eigene angibt. Leer lassen, um Beträge ohne Code als reine Zahlen darzustellen. Erwartet einen ISO-4217-Code, z. B. EUR.',
          options: {
            USD: 'USD — US-Dollar',
            EUR: 'EUR — Euro',
            GBP: 'GBP — Britisches Pfund',
            JPY: 'JPY — Japanischer Yen',
            CNY: 'CNY — Chinesischer Yuan',
            INR: 'INR — Indische Rupie',
            AUD: 'AUD — Australischer Dollar',
            CAD: 'CAD — Kanadischer Dollar',
            BRL: 'BRL — Brasilianischer Real',
          },
        },
        fiscal_year_start: {
          label: 'Beginn des Geschäftsjahres',
          help: 'Erster Monat des Geschäftsjahres — bestimmt „dieses Quartal / Geschäftsjahr“ in Berichten.',
          options: {
            january: 'Januar',
            february: 'Februar',
            march: 'März',
            april: 'April',
            may: 'Mai',
            june: 'Juni',
            july: 'Juli',
            august: 'August',
            september: 'September',
            october: 'Oktober',
            november: 'November',
            december: 'Dezember',
          },
        },
      },
    },
    auth: {
      title: 'Anmeldemethoden',
      description: 'Wie sich Personen registrieren und anmelden und welche Regeln für Passwörter und Sitzungen gelten. Ändern Sie dies, um die Anmeldung zu öffnen oder zu verschärfen. Gilt für alle im gesamten System.',
      groups: {
        email_password: {
          title: 'E-Mail und Passwort',
          description: 'Steuert die lokale Anmeldung per E-Mail und Passwort sowie die Selbstregistrierung.',
        },
        membership: {
          title: 'Mitgliedschaft',
          description: 'Wem ein neu angelegter Benutzer beitritt. Gehört zur Selbstregistrierung oben.',
        },
        audience: {
          title: 'Zielgruppe',
          description: 'Wer Benutzer der Apps dieses Systems werden darf. Zugelassene E-Mail-Domains erzwingen immer die E-Mail-Bestätigung. „Offen“ erzwingt sie ebenfalls, sofern die Bereitstellung sie nicht abschaltet; ein in dieser Konsole gespeicherter Wert kann das nicht. Einladungen, von Administratoren angelegte Benutzer, SCIM-Provisionierung und Unternehmens-SSO werden in jedem Modus zugelassen.',
        },
        password_policy: {
          title: 'Passwortrichtlinie',
          description: 'Längengrenzen, die der Authentifizierungsanbieter bei Registrierung und Passwortzurücksetzung durchsetzt.',
        },
        anti_abuse: {
          title: 'Missbrauchsschutz',
          description: 'Schutz vor Brute-Force: Kontosperre pro Identität und Ratenbegrenzung pro IP an den Authentifizierungs-Endpunkten.',
        },
        multi_factor: {
          title: 'Mehrfaktor',
          description: 'Verlangt, dass Mitglieder ihr Konto mit einer Authenticator-App (TOTP) schützen.',
        },
        sessions: { title: 'Sitzungen', description: 'Wie lange eine angemeldete Sitzung gültig bleibt.' },
        network: { title: 'Netzwerk', description: 'Schränkt ein, von wo aus sich Benutzer anmelden können.' },
        api_keys: {
          title: 'API-Schlüssel',
          description: 'Wie lange persönliche API-Schlüssel gelten. Ein abgelaufener, über das Inaktivitätsfenster hinaus ungenutzter oder widerrufener Schlüssel wird mit eigenem Fehlercode abgelehnt; Abhilfe ist immer ein neuer Schlüssel.',
        },
        social: {
          title: 'Social Login',
          description: 'Konfiguriert den integrierten Google-Anmeldeanbieter. In der Serverkonfiguration gesetzte Anmeldedaten haben weiterhin Vorrang.',
        },
      },
      keys: {
        email_password_enabled: {
          label: 'Anmeldung per E-Mail/Passwort aktivieren',
          confirmOffText: 'Wer sich mit Passwort anmeldet, braucht dann einen anderen Zugang.',
        },
        signup_enabled: {
          label: 'E-Mail-Registrierung erlauben',
          help: 'Öffnet das Registrierungsformular mit E-Mail und Passwort. Wen es zulässt, bestimmt unten die Zielgruppe der Selbstregistrierung: bei „Nur auf Einladung“ nur eine Adresse mit offener Einladung; bei „Zugelassene E-Mail-Domains“ die zugelassenen Domains und eingeladene Adressen; bei „Offen“ jeden. Aus schließt das Formular bei jeder Zielgruppe, Einladungen eingeschlossen.',
        },
        require_email_verification: { label: 'E-Mail-Bestätigung verlangen' },
        membership_policy: {
          label: 'Mitgliedschaft neuer Benutzer',
          help: '„Automatisch“ bindet jeden neuen Benutzer an die Standardorganisation. „Nur auf Einladung“ gewährt die Mitgliedschaft nur durch eine ausdrückliche Handlung — eine Organisation anlegen, eine Einladung annehmen, von einem Administrator hinzugefügt oder per SSO Just-in-Time provisioniert werden.',
          options: {
            auto: 'Automatisch der Standardorganisation beitreten',
            'invite-only': 'Nur auf Einladung — nie automatisch beitreten',
          },
        },
        audience_posture: {
          label: 'Zielgruppe der Selbstregistrierung',
          help: '„Nur auf Einladung“ schließt die Selbstregistrierung: Personen werden nur Benutzer, wenn ein Administrator sie einlädt, anlegt oder importiert, oder über Verzeichnis-Provisionierung (SCIM) oder Unternehmens-Single-Sign-on. „Zugelassene E-Mail-Domains“ öffnet sie für die unten aufgeführten Domains. „Offen“ lässt jeden zu. Sowohl „Zugelassene E-Mail-Domains“ als auch „Offen“ benötigen den Berechtigungssatz für Selbstregistrierung unten. „Zugelassene E-Mail-Domains“ verlangt immer die E-Mail-Bestätigung. „Offen“ verlangt sie, sofern die Serverkonfiguration sie nicht abschaltet; sie in dieser Konsole abzuschalten, wird unter „Offen“ abgelehnt.',
          options: {
            invite_only: 'Nur auf Einladung — keine Selbstregistrierung (Standard)',
            email_domain: 'Nur zugelassene E-Mail-Domains',
            open: 'Offen — jeder darf sich selbst registrieren',
          },
        },
        audience_allowed_email_domains: {
          label: 'Zugelassene E-Mail-Domains',
          help: 'Reine Domains, eine pro Zeile oder durch Kommas getrennt (z. B. acme.com). Der Abgleich ist exakt und unabhängig von Groß-/Kleinschreibung; Subdomains brauchen eigene Einträge; keine Platzhalter.',
        },
        audience_self_registration_permission_set: {
          label: 'Berechtigungssatz für Selbstregistrierung',
          help: 'Name des Berechtigungssatzes, den jeder selbst registrierte Benutzer erhält. Der Standard-Mitgliedersatz genügt; der vollständige Administratorsatz wird abgelehnt. Pflicht, sobald die Zielgruppe Selbstregistrierung erlaubt.',
        },
        password_min_length: { label: 'Minimale Passwortlänge' },
        password_max_length: {
          label: 'Maximale Passwortlänge',
          help: 'Schützt vor Denial-of-Service durch das Hashen sehr langer Passwörter.',
        },
        password_reject_breached: {
          label: 'Kompromittierte Passwörter ablehnen',
          help: 'Blockiert Passwörter aus öffentlichen Datenlecks über Have I Been Pwned (Bereichsprüfung mit k-Anonymität; das Passwort wird nie vollständig gesendet).',
        },
        password_require_complexity: {
          label: 'Komplexe Passwörter verlangen',
          help: 'Verlangt bei Registrierung sowie Passwortänderung und -zurücksetzung eine Mischung von Zeichenklassen (Groß-, Kleinbuchstaben, Ziffern, Sonderzeichen).',
        },
        password_min_classes: {
          label: 'Mindestanzahl Zeichenklassen',
          help: 'Wie viele der vier Klassen (Groß / Klein / Ziffer / Sonderzeichen) ein Passwort enthalten muss.',
        },
        password_history_count: {
          label: 'Passwortverlauf (keine Wiederverwendung)',
          help: 'Verhindert bei Änderung oder Zurücksetzung die Wiederverwendung so vieler früherer Passwörter. 0 deaktiviert die Prüfung.',
        },
        password_expiry_days: {
          label: 'Passwortablauf (Tage)',
          help: 'Erzwingt nach so vielen Tagen eine Passwortänderung. 0 deaktiviert den Ablauf. Solange das Passwort abgelaufen ist, hat der Benutzer bis zur Änderung keinen Zugriff auf Daten.',
        },
        lockout_threshold: {
          label: 'Schwelle für Kontosperre',
          help: 'Sperrt ein Konto nach so vielen aufeinanderfolgenden fehlgeschlagenen Anmeldeversuchen — falsche Passwörter ebenso wie falsche Zwei-Faktor-Codes. Während der Sperre wird die Anmeldung selbst mit korrekten Anmeldedaten abgelehnt. 0 deaktiviert die Sperre in der Passwortstufe; die Zwei-Faktor-Prüfung behält dann ihr eingebautes Limit von 10 Versuchen pro 15 Minuten, da sie die letzte Prüfung vor der Ausgabe einer Sitzung ist.',
        },
        lockout_duration_minutes: {
          label: 'Sperrdauer (Minuten)',
          help: 'Wie lange ein Konto nach Überschreiten der Schwelle gesperrt bleibt, in beiden Anmeldestufen.',
        },
        rate_limit_max: {
          label: 'Auth-Ratenlimit: max. Anfragen',
          help: 'Maximale Anfragen pro IP und Zeitfenster an die Endpunkte für Anmeldung / Registrierung / Passwortzurücksetzung.',
        },
        rate_limit_window_seconds: {
          label: 'Auth-Ratenlimit: Zeitfenster (Sekunden)',
          help: 'Gleitendes Zeitfenster, in dem die obige Anfragegrenze gezählt wird.',
        },
        mfa_required: {
          label: 'Mehrfaktor-Authentifizierung verlangen',
          options: { off: 'Aus', administrators: 'Administratoren', everyone: 'Alle' },
          help: 'Benutzer ohne registrierten Authenticator verlieren nach Ablauf ihrer Schonfrist den Zugriff auf Daten. Das Aktivieren schaltet auch die Zwei-Faktor-Funktion ein, damit Benutzer sich registrieren können.',
        },
        mfa_grace_period_days: {
          label: 'MFA-Schonfrist (Tage)',
          help: 'Wie lange Benutzer die Registrierung vor der harten Sperre aufschieben dürfen. 0 sperrt sofort.',
        },
        session_expiry_days: {
          label: 'Sitzungsdauer (Tage)',
          help: 'Eine Sitzung läuft so viele Tage nach der Anmeldung ab.',
        },
        session_refresh_days: {
          label: 'Verlängerungsschwelle (Tage)',
          help: 'Eine aktive Sitzung wird verlängert, wenn sie älter als dieser Wert ist.',
        },
        session_idle_timeout_minutes: {
          label: 'Leerlauf-Timeout (Minuten)',
          help: 'Meldet einen Benutzer nach so vielen Minuten Inaktivität ab. 0 deaktiviert.',
        },
        session_absolute_max_hours: {
          label: 'Absolute Sitzungsdauer (Stunden)',
          help: 'Erzwingt so viele Stunden nach der Anmeldung eine erneute Authentifizierung, unabhängig von Aktivität. 0 deaktiviert.',
        },
        max_concurrent_sessions_per_user: {
          label: 'Max. gleichzeitige Sitzungen pro Benutzer',
          help: 'Begrenzt gleichzeitige Sitzungen pro Benutzer; über dem Limit werden die ältesten abgemeldet. 0 = unbegrenzt.',
        },
        allowed_ip_ranges: {
          label: 'Zugelassene IP-Bereiche',
          help: 'Erlaubt die Anmeldung nur von diesen Adressen. Wenn gesetzt, wird die Anmeldung von außerhalb dieser Bereiche abgelehnt, ebenso jede Anfrage, deren Client-Adresse der Server nicht ermitteln kann. Leer = keine Einschränkung. Geprüft wird die Adresse, von der die Verbindung kommt; hinter einem Reverse-Proxy muss der Server so konfiguriert sein, dass er diesem Proxy vertraut, damit stattdessen die ursprüngliche Client-Adresse geprüft wird. Format: CIDR-Bereiche oder exakte IPs (eine pro Zeile oder durch Kommas getrennt), z. B. 203.0.113.0/24.',
        },
        api_key_default_expiry_days: {
          label: 'Standard-Schlüssellaufzeit (Tage)',
          help: 'Ein ohne Ablaufdatum erstellter Schlüssel läuft so viele Tage nach seiner Erstellung ab. Nie länger als die Höchstlaufzeit unten.',
        },
        api_key_max_expiry_days: {
          label: 'Maximale Schlüssellaufzeit (Tage)',
          help: 'Das späteste Ablaufdatum, das ein neuer Schlüssel anfordern darf, gerechnet ab Erstellung. Ein späteres wird abgelehnt; genau so viele Tage werden akzeptiert.',
        },
        api_key_inactivity_days: {
          label: 'Ablauf bei Inaktivität (Tage)',
          help: 'Ein Schlüssel ohne erfasste Nutzung seit so vielen Tagen wird abgelehnt. Er wird nicht widerrufen; erstellen Sie einen neuen Schlüssel. Ein nie genutzter Schlüssel zählt ab seiner Erstellung oder, falls älter, ab dem Richtlinienbeginn unten. 0 deaktiviert den Ablauf bei Inaktivität.',
        },
        api_key_policy_started_at: {
          label: 'Beginn der Schlüsselrichtlinie',
          help: 'Wird beim ersten Lauf des Servers mit dieser Richtlinie automatisch erfasst (UTC, ISO 8601). Davor ohne Ablaufdatum erstellte Schlüssel laufen ein Jahr danach ab; Schlüssel ohne erfasste Nutzung zählen ihre Inaktivität ab diesem Zeitpunkt. Eine Änderung verschiebt beide Daten für Schlüssel, denen noch keins zugewiesen ist.',
        },
        google_enabled: {
          label: 'Google-Anmeldung aktivieren',
          help: 'Bietet die Google-Anmeldung an, sobald Client-ID und Client-Secret beide verfügbar sind: unten gespeichert oder in der Serverkonfiguration gesetzt, die Vorrang vor gespeicherten Werten hat. Solange nicht beide verfügbar sind, zeigt die Anmeldeseite keine Google-Schaltfläche, auch wenn dies eingeschaltet ist. Aus entzieht die Google-Anmeldung, selbst wenn der Server beide setzt. Legen Sie den OAuth-Client in der Google Cloud Console an.',
        },
        google_client_id: {
          label: 'Google-Client-ID',
          help: 'OAuth-Client-ID aus der Google Cloud Console. Kann auch in der Serverkonfiguration gesetzt werden.',
        },
        google_client_secret: {
          label: 'Google-Client-Secret',
          help: 'Wird verschlüsselt gespeichert. Kann auch in der Serverkonfiguration gesetzt werden.',
        },
      },
    },
    calendar_feeds: {
      title: 'Kalenderabonnements',
      description: 'Ob Mitglieder dieser Organisation Kalenderansichten über einen privaten Link in Apple Kalender, Google Kalender oder Outlook abonnieren dürfen.',
      keys: {
        enabled: {
          label: 'Kalenderabonnements erlauben',
          help: 'Wenn aktiviert, kann ein Mitglied einen privaten Link zu einer Kalenderansicht erstellen und in seiner eigenen Kalender-App hinzufügen; die App liest nur, was dieses Mitglied sehen darf. Deaktiviert hören alle Links dieser Organisation sofort auf zu funktionieren, und es können keine neuen erstellt werden. Wieder aktiviert, funktionieren die nicht gelöschten Links wieder.',
        },
      },
    },

    access_policy: {
      title: 'Zugriffsrichtlinie',
      description: 'Die Anmeldebeschränkungen dieser Organisation. Die Authentifizierungseinstellungen der Bereitstellung gelten immer; diese können sie nur ergänzen.',
      groups: {
        network: { title: 'Netzwerk', description: 'Von wo aus sich Mitglieder dieser Organisation anmelden dürfen.' },
        sessions: { title: 'Sitzungen', description: 'Wie lange die Sitzung eines Mitglieds gültig bleibt. Jedes Limit kann nur kürzer sein als das der Bereitstellung.' },
        multi_factor: { title: 'Multi-Faktor', description: 'Wer in dieser Organisation sein Konto mit einer Authenticator-App (TOTP) schützen muss.' },
      },
      keys: {
        allowed_ip_ranges: {
          label: 'Erlaubte IP-Bereiche',
          help: 'Mitglieder können diese Organisation nur von diesen Adressen aus nutzen. Wenn gesetzt, wird die Sitzung eines Mitglieds für diese Organisation von außerhalb dieser Bereiche nicht geöffnet, und eine Sitzung, die später von außerhalb kommt, wird abgemeldet; ebenso jede Anfrage, deren Client-Adresse der Server nicht ermitteln kann. Jeder Bereich muss innerhalb der erlaubten IP-Bereiche der Bereitstellung liegen, sofern diese welche festlegt, und die Liste muss die Adresse enthalten, von der aus Sie speichern. Leer = nur die Bereiche der Bereitstellung gelten. Für Plattformadministratoren gelten nur die Bereiche der Bereitstellung. Format: CIDR-Bereiche oder exakte IPs (eine pro Zeile oder durch Kommas getrennt), z. B. 203.0.113.0/24.',
        },
        session_idle_timeout_minutes: {
          label: 'Leerlauf-Zeitlimit (Minuten)',
          help: 'Meldet ein Mitglied nach so vielen Minuten Inaktivität ab. Nicht länger als das Leerlauf-Zeitlimit der Bereitstellung, sofern sie eines festlegt. 0 = das Leerlauf-Zeitlimit der Bereitstellung.',
        },
        session_absolute_max_hours: {
          label: 'Maximale Sitzungsdauer (Stunden)',
          help: 'Erzwingt so viele Stunden nach der Anmeldung eine erneute Authentifizierung, unabhängig von der Aktivität. Nicht länger als die Sitzungsdauer der Bereitstellung, sofern sie eine festlegt. 0 = die Sitzungsdauer der Bereitstellung.',
        },
        max_concurrent_sessions_per_user: {
          label: 'Max. gleichzeitige Sitzungen pro Benutzer',
          help: 'Begrenzt die gleichzeitig angemeldeten Sitzungen eines Mitglieds in dieser Organisation; oberhalb des Limits werden die ältesten davon abgemeldet, und Sitzungen in anderen Organisationen werden weder gezählt noch abgemeldet. Geprüft bei der Anmeldung und wenn ein Mitglied in diese Organisation wechselt. Nicht höher als das Limit der Bereitstellung, sofern sie eines festlegt; dieses zählt weiterhin alle Sitzungen eines Mitglieds. 0 = nur das Limit der Bereitstellung.',
        },
        mfa_required: {
          label: 'Multi-Faktor-Authentifizierung verlangen',
          options: { off: 'Aus', administrators: 'Administratoren', everyone: 'Alle' },
          help: 'Wer eine Authenticator-App verwenden muss: Administratoren (Plattform-, Organisations- und delegierte Administratoren) oder alle. Betroffene, die sich nicht registriert haben, verlieren nach Ablauf der Schonfrist der Bereitstellung den Zugriff auf Daten. Eine schwächere Stufe als die der Bereitstellung wird abgelehnt; Aus = die Anforderung der Bereitstellung. Erfordert, dass die Zwei-Faktor-Authentifizierung für diese Bereitstellung aktiviert ist; solange sie aus ist, wird das Speichern einer Anforderung abgelehnt.',
        },
      },
    },

    storage: {
      title: 'Dateispeicher',
      description: 'Wo Anhänge und andere hochgeladene Dateien liegen: auf der Festplatte dieses Servers oder in einem Objektspeicher. Entscheiden Sie das, bevor die ersten Dateien hochgeladen werden. Gilt für das gesamte System.',
      groups: {
        adapter: { title: 'Backend', description: 'Legen Sie fest, wo hochgeladene Dateien gespeichert werden.' },
        local: { title: 'Lokal' },
        s3: { title: 'S3' },
        limits: { title: 'Grenzen' },
      },
      keys: {
        adapter: {
          label: 'Adapter',
          options: { local: 'Lokales Dateisystem', s3: 'S3 / S3-kompatibel' },
        },
        local_root: {
          label: 'Stammverzeichnis',
          help: 'Dateisystempfad, unter dem Dateien gespeichert werden. Relative Pfade werden vom CWD des Servers aus aufgelöst.',
        },
        s3_bucket: {
          label: 'Bucket',
          help: 'Gemeinsamer Host-Bucket. Dateien pro Umgebung werden über das Präfix projects/<environmentId>/ getrennt.',
        },
        s3_region: { label: 'Region', help: 'Beispiel: us-east-1' },
        s3_endpoint: {
          label: 'Endpunkt',
          help: 'Eigener Endpunkt für S3-kompatible Anbieter (R2, MinIO, Wasabi). Für AWS S3 leer lassen.',
        },
        s3_access_key_id: { label: 'Zugriffsschlüssel-ID' },
        s3_secret_access_key: { label: 'Geheimer Zugriffsschlüssel' },
        s3_force_path_style: {
          label: 'URLs im Pfadstil erzwingen',
          help: 'Für MinIO und die meisten S3-kompatiblen Anbieter einschalten; für AWS S3 ausschalten.',
        },
        presigned_ttl: { label: 'Gültigkeit vorsignierter URLs (Sekunden)' },
        session_ttl: {
          label: 'Gültigkeit der Upload-Sitzung (Sekunden)',
          help: 'Wie lange eine Upload-Sitzung in Teilen fortsetzbar bleibt.',
        },
        max_upload_mb: { label: 'Max. Uploadgröße (MB)' },
      },
      actions: {
        test: { label: 'Verbindung testen' },
      },
      banners: {
        adapter_switch_warning: {
          title: 'Vorhandene Dateien werden nicht migriert',
          text: 'Ein Adapterwechsel migriert vorhandene Dateien nicht — mit dem bisherigen Adapter hochgeladene Dateien sind über den neuen nicht erreichbar.',
        },
      },
    },
    ai: {
      title: 'KI-Modelldienst',
      description: 'Welchen Anbieter, welches Modell und welchen Schlüssel die KI der Plattform verwendet. Richten Sie dies ein, bevor Sie KI-Funktionen nutzen. Gilt für das gesamte System.',
      groups: {
        provider: { title: 'Anbieter',
          description: 'Schalten Sie jeden Anbieter ein, dessen Modelle verwendet werden dürfen. Der Standardanbieter ist immer eingeschaltet.' },
        structured_output: { title: 'Strukturierte Ausgabe',
          description: 'Das Modell für Aufrufe, die in einer festen Datenform antworten müssen. Leer lassen, um das Standardmodell zu verwenden.' },
        gateway: {
          title: 'Vercel AI Gateway',
          description: 'Router für mehrere Anbieter. Das Modell wird als provider/model geschrieben, z. B. anthropic/claude-sonnet-4.6.',
        },
        openai: { title: 'OpenAI' },
        anthropic: { title: 'Anthropic' },
        google: { title: 'Google' },
        deepseek: {
          title: 'DeepSeek',
          description: 'OpenAI-kompatible API unter https://api.deepseek.com. Die Base URL wird automatisch ausgefüllt.',
        },
        dashscope: {
          title: 'Alibaba Cloud DashScope',
          description: 'OpenAI-kompatibler Endpunkt unter dashscope.aliyuncs.com/compatible-mode/v1. Die Base URL wird automatisch ausgefüllt.',
        },
        cloudflare: {
          title: 'Cloudflare AI Gateway',
          description: 'Nutzt den /compat-Endpunkt, daher wird das Modell als provider/model geschrieben (z. B. openai/gpt-6-luna, anthropic/claude-sonnet-4.6). Hinweis: alibaba/qwen* wird von Cloudflare /compat NICHT unterstützt — für Qwen den Anbieter DashScope verwenden.',
        },
        siliconflow: {
          title: 'SiliconFlow',
          description: 'OpenAI-kompatibler Endpunkt unter api.siliconflow.cn/v1. Die Base URL wird automatisch ausgefüllt.',
        },
        openrouter: {
          title: 'OpenRouter',
          description: 'Router für mehrere Anbieter unter openrouter.ai/api/v1. Die Base URL wird automatisch ausgefüllt.',
        },
        titles: {
          title: 'Gesprächstitel',
          description: 'Erzeugt automatisch einen kurzen zusammenfassenden Titel für neue Gespräche.',
        },
        defaults: {
          title: 'Standardwerte für die Generierung',
          description: 'Gelten, wenn eine Agent- oder Chat-Anfrage keinen eigenen Wert angibt.',
        },
        embedder: {
          title: 'Embedder',
          description:
            'Text→Vektor-Anbieter für Wissensquellen und RAG. Unabhängig vom Chat-Anbieter oben. ' +
            'Sobald ein Anbieter gespeichert und der Server neu gestartet ist, werden die Inhaltsfelder, die jede Wissensquelle ' +
            'aufführt, für jede passende Zeile an diesen Anbieter gesendet, der sie abrechnet.',
        },
      },
      keys: {
        provider: {
          label: 'Standardanbieter',
          help: 'Bedient jede Anfrage, die kein Modell nennt.',
          options: {
            gateway: 'Vercel AI Gateway',
            openai: 'OpenAI',
            anthropic: 'Anthropic',
            google: 'Google Generative AI',
            deepseek: 'DeepSeek (OpenAI-kompatibel)',
            dashscope: 'Alibaba Cloud DashScope (OpenAI-kompatibel)',
            cloudflare: 'Cloudflare AI Gateway (OpenAI-kompatibel)',
            siliconflow: 'SiliconFlow (OpenAI-kompatibel)',
            openrouter: 'OpenRouter (OpenAI-kompatibel)',
          },
        },
        gateway_model: {
          label: 'Gateway-Modell',
          help: 'Wird anstelle des in der Serverkonfiguration gesetzten Modells verwendet. Beispiel: anthropic/claude-sonnet-4.6',
        },
        gateway_api_key: {
          label: 'Gateway-API-Schlüssel',
          help: 'Optional — nur nötig, wenn das Gateway Authentifizierung erzwingt.',
        },
        openai_api_key: {
          label: 'OpenAI-API-Schlüssel',
          help: 'Wird anstelle des in der Serverkonfiguration gesetzten Schlüssels verwendet. Verschlüsselt gespeichert.',
        },
        openai_model: { label: 'Modell', help: 'Standard-Modell-ID. Überschreibungen pro Agent haben Vorrang.' },
        openai_base_url: {
          label: 'Base URL',
          help: 'Überschreibung für Azure OpenAI oder selbst gehostete Gateways. Für api.openai.com leer lassen.',
        },
        anthropic_api_key: {
          label: 'Anthropic-API-Schlüssel',
          help: 'Wird anstelle des in der Serverkonfiguration gesetzten Schlüssels verwendet. Verschlüsselt gespeichert.',
        },
        anthropic_model: { label: 'Modell' },
        google_api_key: {
          label: 'Google-API-Schlüssel',
          help: 'Wird anstelle des in der Serverkonfiguration gesetzten Schlüssels verwendet. Verschlüsselt gespeichert.',
        },
        google_model: { label: 'Modell' },
        deepseek_api_key: { label: 'DeepSeek-API-Schlüssel', help: 'sk-... — ausgestellt auf platform.deepseek.com.' },
        deepseek_model: { label: 'Modell', help: 'Beispiele: deepseek-flash, deepseek-v4-pro.' },
        dashscope_api_key: {
          label: 'DashScope-API-Schlüssel',
          help: 'sk-... — ausgestellt auf dashscope.console.aliyun.com.',
        },
        dashscope_model: { label: 'Modell', help: 'Beispiele: qwen3.7-plus, qwen4-max, qwen3.8-flash.' },
        cloudflare_account_id: {
          label: 'Cloudflare-Konto-ID',
          help: 'Die 32-stellige Hex-ID aus der URL Ihres Cloudflare-Dashboards.',
        },
        cloudflare_gateway_id: {
          label: 'Gateway-ID',
          help: 'In Cloudflare → AI Gateway konfigurierter Gateway-Name. Standard ist „default“.',
        },
        cloudflare_api_key: {
          label: 'Cloudflare-AI-Gateway-Token',
          help: 'Ausgestellt in AI Gateway → Registerkarte „API tokens“ (cfut_… oder sk_…).',
        },
        cloudflare_model: {
          label: 'Modell',
          help: 'Format: provider/model. Zulässige Anbieter (laut Cloudflare /compat): anthropic, openai, groq, mistral, cohere, perplexity, workers-ai, google-ai-studio, vertex, grok, deepseek, cerebras, baseten, parallel.',
        },
        siliconflow_api_key: { label: 'SiliconFlow-API-Schlüssel' },
        siliconflow_model: {
          label: 'Modell',
          help: 'Beispiele: Qwen/Qwen3.8-27B, deepseek-ai/DeepSeek-V4.1-Flash, zai-org/GLM-5.3.',
        },
        openrouter_api_key: { label: 'OpenRouter-API-Schlüssel', help: 'sk-or-...' },
        openrouter_model: {
          label: 'Modell',
          help: 'Format: provider/model (z. B. anthropic/claude-sonnet-4.6, google/gemini-3.6-flash).',
        },
        title_generation_enabled: {
          label: 'Gesprächstitel automatisch zusammenfassen',
          help: 'Wenn aktiv, erzeugt das LLM nach der ersten Antwort des Assistenten einen kurzen Titel. Deaktivieren, um Tokens zu sparen, oder den Titel leer lassen, damit Benutzer Gespräche selbst benennen.',
        },
        title_max_length: {
          label: 'Max. Titellänge (Zeichen)',
          help: 'Harte Obergrenze für den erzeugten Titel. Längeres wird serverseitig abgeschnitten.',
        },
        temperature: {
          label: 'Temperatur',
          help: '0 = deterministisch, 2 = sehr kreativ. Der integrierte Assistent verwendet 0.2, bis dieser Wert geändert wird. Ein Agent oder eine Anfrage mit eigener Temperatur behält diese. Manche Modelle ignorieren die Einstellung, vor allem solche, die vor der Antwort nachdenken.',
        },
        max_tokens: { label: 'Max. Ausgabe-Tokens', help: 'So viele Tokens darf das Modell in einem Aufruf höchstens ausgeben, sein Nachdenken eingeschlossen. Ein niedriger Wert schneidet Antworten ab. Leer lassen, um das eigene Limit des Modells zu verwenden. Ein Agent oder eine Anfrage mit eigenem Limit behält dieses.' },
        request_timeout_ms: { label: 'Anfrage-Timeout (ms)',
          help: 'So lange darf ein Aufruf des Modells höchstens dauern, bevor er abgebrochen wird. Eine Antwort kann mehrere Aufrufe brauchen. Leer lassen, um das eigene Limit des KI-Dienstes zu verwenden.' },
        default_model: { label: 'Standardmodell', help: 'Eines der Modelle des Standardanbieters. Leer lassen, um sein erstes Modell zu verwenden.' },
        gateway_enabled: { label: 'Vercel AI Gateway' },
        openai_enabled: { label: 'OpenAI' },
        anthropic_enabled: { label: 'Anthropic' },
        google_enabled: { label: 'Google Generative AI' },
        deepseek_enabled: { label: 'DeepSeek' },
        dashscope_enabled: { label: 'Alibaba Cloud DashScope' },
        cloudflare_enabled: { label: 'Cloudflare AI Gateway' },
        siliconflow_enabled: { label: 'SiliconFlow' },
        openrouter_enabled: { label: 'OpenRouter' },
        gateway_models: { label: 'Weitere Modelle', help: 'Weitere Modell-IDs dieses Anbieters, eine pro Zeile. Das Modell darüber steht an erster Stelle.' },
        openai_models: { label: 'Weitere Modelle', help: 'Weitere Modell-IDs dieses Anbieters, eine pro Zeile. Das Modell darüber steht an erster Stelle.' },
        anthropic_models: { label: 'Weitere Modelle', help: 'Weitere Modell-IDs dieses Anbieters, eine pro Zeile. Das Modell darüber steht an erster Stelle.' },
        google_models: { label: 'Weitere Modelle', help: 'Weitere Modell-IDs dieses Anbieters, eine pro Zeile. Das Modell darüber steht an erster Stelle.' },
        deepseek_models: { label: 'Weitere Modelle', help: 'Weitere Modell-IDs dieses Anbieters, eine pro Zeile. Das Modell darüber steht an erster Stelle.' },
        dashscope_models: { label: 'Weitere Modelle', help: 'Weitere Modell-IDs dieses Anbieters, eine pro Zeile. Das Modell darüber steht an erster Stelle.' },
        cloudflare_models: { label: 'Weitere Modelle', help: 'Weitere Modell-IDs dieses Anbieters, eine pro Zeile. Das Modell darüber steht an erster Stelle.' },
        siliconflow_models: { label: 'Weitere Modelle', help: 'Weitere Modell-IDs dieses Anbieters, eine pro Zeile. Das Modell darüber steht an erster Stelle.' },
        openrouter_models: { label: 'Weitere Modelle', help: 'Weitere Modell-IDs dieses Anbieters, eine pro Zeile. Das Modell darüber steht an erster Stelle.' },
        structured_output_provider: {
          label: 'Anbieter',
          help: 'Ein eingeschalteter Anbieter. Leer lassen, um den Standardanbieter zu verwenden.',
          options: {
            gateway: 'Vercel AI Gateway',
            openai: 'OpenAI',
            anthropic: 'Anthropic',
            google: 'Google Generative AI',
            deepseek: 'DeepSeek (OpenAI-kompatibel)',
            dashscope: 'Alibaba Cloud DashScope (OpenAI-kompatibel)',
            cloudflare: 'Cloudflare AI Gateway (OpenAI-kompatibel)',
            siliconflow: 'SiliconFlow (OpenAI-kompatibel)',
            openrouter: 'OpenRouter (OpenAI-kompatibel)',
          },
        },
        structured_output_model: { label: 'Modell', help: 'Eines der Modelle dieses Anbieters. Leer lassen, um sein erstes Modell zu verwenden.' },
        embedder_provider: {
          label: 'Anbieter',
          help: 'Wird beim Serverstart gelesen: Eine gespeicherte Änderung an einer Embedder-Einstellung wirkt nach dem nächsten Neustart.',
          options: {
            none: 'Deaktiviert (keine Embeddings)',
            openai: 'OpenAI',
            azure: 'Azure OpenAI',
            dashscope: 'Alibaba Cloud DashScope',
            zhipu: 'Zhipu BigModel',
            siliconflow: 'SiliconFlow',
            doubao: 'Volcano Engine Doubao',
            minimax: 'MiniMax',
            ollama: 'Ollama (lokal)',
            custom: 'Benutzerdefiniert (OpenAI-kompatibel)',
          },
        },
        embedder_api_key: {
          label: 'Embedder-API-Schlüssel',
          help: 'Bearer-Token, das im Authorization-Header gesendet wird. Für Ollama genügt jeder nicht leere Wert.',
        },
        embedder_model: {
          label: 'Modell',
          help: 'Beispiele — OpenAI: text-embedding-3-small · DashScope: text-embedding-v3 · Zhipu: embedding-3 · SiliconFlow: BAAI/bge-m3 · Ollama: bge-m3',
        },
        embedder_base_url: {
          label: 'Base URL',
          help: 'Wurzel des Endpunkts (ohne /embeddings). Wird aus der Voreinstellung ausgefüllt; für Proxys oder selbst gehostete Gateways überschreiben.',
        },
        embedder_dimensions: {
          label: 'Dimensionen',
          help: 'Überschreibt die Ausgabedimension (nur Matryoshka-Modelle). Leer lassen für den Modellstandard.',
        },
        embedder_batch_size: {
          label: 'Batchgröße',
          help: 'Anzahl der Chunks, die pro Anfrage an den Embedding-Anbieter gehen. Verringern, wenn Raten- oder Größenlimits des Anbieters greifen.',
        },
      },
      actions: {
        test: { label: 'Verbindung testen' },
        test_gateway: { label: 'Verbindung testen' },
        test_openai: { label: 'Verbindung testen' },
        test_anthropic: { label: 'Verbindung testen' },
        test_google: { label: 'Verbindung testen' },
        test_deepseek: { label: 'Verbindung testen' },
        test_dashscope: { label: 'Verbindung testen' },
        test_cloudflare: { label: 'Verbindung testen' },
        test_siliconflow: { label: 'Verbindung testen' },
        test_openrouter: { label: 'Verbindung testen' },
        test_embedder: { label: 'Embedder testen' },
        reset: { label: 'Auf Umgebungsstandards zurücksetzen' },
      },
    },
    knowledge: {
      title: 'Wissen',
      description: 'Standardwerte für die Indizierung von Wissensquellen. Der Embedding-Anbieter wird unter KI-Modelldienst → Embedder festgelegt; ein gespeicherter Anbieter gilt nach einem Neustart des Servers. Wissensquellen selbst werden in App Studio → KI → Wissensquellen angelegt.',
      groups: {
        indexing: {
          title: 'Standardwerte für die Indexierung',
          description: 'Ein an der Wissensquelle selbst gesetzter Wert hat Vorrang vor diesen Standardwerten.',
        },
      },
      keys: {
        chunk_target: {
          label: 'Längste Passage (Zeichen)',
          help: 'Längste Passage in Zeichen, wenn der Wissensdienst ein Dokument aufteilt; Passagen können kürzer sein. Eine an der Wissensquelle selbst gesetzte Größe hat Vorrang; das Eingabelimit des Embedding-Modells kann den Wert senken.',
        },
      },
    },
    lifecycle: {
      title: 'Datenaufbewahrung',
      description: 'Wie lange Systemdatensätze aufbewahrt werden und wann eine wachsende Tabelle gemeldet wird. Die Plattform wendet dies bei jeder Bereinigung an.',
      keys: {
        enabled: {
          label: 'Abgelaufene Datensätze bereinigen',
          help: 'Ist dies aus, läuft keine Bereinigung: Es wird nichts gelöscht oder archiviert, und die Tabellen wachsen weiter.',
        },
        retention_overrides: {
          label: 'Eigene Aufbewahrungsdauer',
          help: 'Wie lange die Datensätze eines Objekts aufbewahrt werden, anstelle seines Standards. Ein Objekt ohne Zeile hier behält seinen Standard. Ältere Datensätze werden endgültig gelöscht oder ins Archiv verschoben, sofern das Objekt eines hat. Pro Organisation gesetzt, sodass eine regulierte Organisation Jahre aufbewahren kann, eine Entwicklungsorganisation nur Tage. Ein Zeitraum unter dem Minimum, das eine Plattformfunktion braucht (etwa die Duplikatprüfung der Job-Warteschlange), wird nicht angewendet; der Standard gilt weiter.',
          keyColumn: { label: 'Objekt' },
          columns: { maxAge: { label: 'Aufbewahren ab Erstellung' }, expireAfter: { label: 'Aufbewahren ab anderem Datum' } },
        },
        quotas: {
          label: 'Datensatzgrenzen',
          help: 'Wie viele Datensätze ein Objekt höchstens haben sollte. Darüber wird eine Warnung ins Serverprotokoll geschrieben; gelöscht wird nichts.',
          keyColumn: { label: 'Objekt' },
          columns: { max_rows: { label: 'Max. Datensätze' } },
        },
        quota_defaults: {
          label: 'Standardgrenzen für Datensätze',
          help: 'Die Grenze für Objekte ohne Zeile oben, nach Art ihrer Daten.',
          keyColumn: { label: 'Art der Daten' },
          columns: { max_rows: { label: 'Max. Datensätze' } },
          options: { audit: 'Prüfdatensätze', telemetry: 'Ausführungs- und Aktivitätsprotokolle', transient: 'Temporäre Datensätze', event: 'Ereignisnachrichten' },
        },
        growth_alert_rows: {
          label: 'Wachstumswarnung (neue Datensätze zwischen Bereinigungen)',
          help: 'Schreibt eine Warnung ins Serverprotokoll, wenn eine Tabelle zwischen zwei Bereinigungen um mehr als so viele Datensätze wächst. 0 schaltet sie aus.',
        },
      },
    },
  },
};
