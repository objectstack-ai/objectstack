/**
 * Deutsch (de) — the lazy `capability-words` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/de.ts`, holding only
 * the `capability.description` group, which `./index.ts` deep-merges into an
 * i18next instance when a surface that describes capabilities mounts.
 * `./index.ts` says what the namespace is, why it is lazy, and which gates
 * read this file.
 *
 * ⛔ Keep the declaration `const de = { … }` and `export default de`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const de = {
  capability: {
    description: {
      manage_users: "Benutzer plattformweit anlegen, bearbeiten und deaktivieren.",
      manage_org_users: "Mitglieder in der Organisation des Aufrufers verwalten.",
      manage_metadata: "Objekte, Ansichten, Flows und andere Metadaten erstellen und veröffentlichen. Wer sie besitzt, kann ändern, was jeder Berechtigungssatz und jede Position gewährt; vergeben Sie sie daher nur an Personen, die Sie zu Administratoren machen würden.",
      manage_platform_settings: "Globale Plattformeinstellungen (E-Mail, Speicher, KI, Lizenzierung, …) und nur der Plattform vorbehaltene Einrichtungsseiten konfigurieren.",
      setup_access: "Die Einrichtungs-App öffnen.",
      setup_write: "Änderungen an Mandanten- und Einrichtungsseiten speichern, eine Datensynchronisierung sofort starten und die von einer Datensynchronisierung geschriebenen Zeilen entfernen.",
      studio_access: "Die Metadaten-Designflächen von App Studio öffnen.",
      manage_sharing: "Datensatzfreigaben verwalten: Freigaberegeln erstellen und auswerten sowie Freigaben einzelner Datensätze über die eigenen Datensätze hinaus verwalten.",
      view_all_audit_log: "Jede Zeile des Compliance-Protokolls (sys_audit_log) lesen, die die Protokollberechtigung und der Zeilenbereich des Inhabers erreichen, vorbei an der Lesesperre des übergeordneten Datensatzes: Zeilen zu gelöschten Datensätzen, beendeten Sitzungen und Datensätzen, die der Inhaber nicht öffnen kann. Hinter einer Organisationsgrenze umfasst der Zeilenbereich eines Organisationslesers die Zeilen zu seiner Organisation (tenant_id); ein Plattformadministrator liest jede Zeile, einschließlich der Zeilen auf Bereitstellungsebene. Auch im Einzelmandantenbetrieb, in dem keine Grenze durchgesetzt wird, werden Zeilen auf Bereitstellungsebene (ohne tenant_id) nur dem Plattformadministrator geliefert. Die Sicherheit auf Feldebene schränkt die Vorher-/Nachher-Momentaufnahmen jeder Zeile weiterhin ein.",
      manage_mailboxes: "Eingangspostfächer verwalten: das Postfachverzeichnis lesen und jede gespiegelte eingehende Nachricht samt ihren Datensatzzuordnungen in der Organisation des Inhabers lesen, vorbei an den Mail-Lesesperren, einschließlich des nicht zugeordneten Pools (Nachrichten, die keinem Datensatz zugeordnet wurden). Ohne diese Berechtigung wird eine Nachricht nur dem Eigentümer ihres Postfachs und Aufrufern geliefert, die einen zugeordneten Datensatz lesen können.",
      manage_connector_connections: "Die Verbindung der Organisation des Inhabers mit einer OAuth2-Konnektorinstanz herstellen, erneuern und widerrufen sowie ihren Status lesen. Eine Verbindung erlaubt der Plattform, den Anbieter im Namen der Organisation aufzurufen; dem Inhaber wird nie ein Token angezeigt.",
      manage_knowledge_sources: "Wissensquellen erstellen, ändern und entfernen, zusammen mit „Metadaten verwalten“. Eine Wissensquelle sendet die aufgeführten Felder jedes ausgewählten Datensatzes an den Embedding-Anbieter und startet einen Indexaufbau, der kostenpflichtig sein kann.",
    },
  },
};

export default de;
