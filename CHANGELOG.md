# Änderungsprotokoll

Alle nennenswerten Änderungen am Panel. Neue Fassungen entstehen über einen
Git-Tag `vX.Y.Z`; daraus baut die CI das Abbild `ghcr.io/…:X.Y.Z` (und
`:X.Y`). `latest` folgt weiterhin dem Hauptzweig.

Die Oberfläche zeigt dieses Protokoll unter **Einstellungen → Was ist neu**.
Neue Einträge kommen immer oben in einen Abschnitt „[Unveröffentlicht]“; beim
Taggen wird daraus eine Versionsüberschrift.

## [Unveröffentlicht]

### Neu
- **Standby für leere Server**: Unter *Einstellungen → Standby* lässt sich je Server festlegen, nach wie vielen Minuten ohne Spieler (5 Minuten bis 4 Stunden) er angehalten wird. Danach hält ein winziger Platzhalter-Container (`node:22-alpine`, 64 MB, ohne Rechte) Spielport und Subdomain besetzt: In der Serverliste erscheint „schläft gerade – zum Starten einfach beitreten“, ein Beitrittsversuch trennt mit „wird gestartet …“ und das Panel fährt den Server hoch. Bei aktiver Whitelist dürfen nur gelistete Spieler und Operatoren wecken. Laufende Vorgenerierungen, Sicherungen und unbekannte Spielerzahlen halten den Server wach; ein geplanter Neustart weckt keinen schlafenden Server. Zusätzlich gibt es den Knopf „Standby“ zum sofortigen Schlafenlegen, „Standby beenden“ sowie das Benachrichtigungsereignis „Standby“. Funktioniert über Direktport, Subdomain-Proxy und auf Nodes.
- **Kobi, der Begleiter**: Eine kleine animierte Figur sitzt unten rechts auf jeder Seite (schwebt, blinzelt, die Antenne leuchtet, wenn der KI-Assistent eingerichtet ist) und öffnet per Klick ein Gespräch. Ist ein Server geöffnet, redet Kobi nur über diesen – mit demselben geprüften Server-Endpunkt wie der Absturz-Dialog. Ohne geöffneten Server beantwortet Kobi nur allgemeine Fragen; der neue globale Endpunkt bekommt bewusst keine Serverdaten, damit niemand über fremde Server plaudern kann.
- **KI-Assistent: Antwortbudget einstellbar**: Unter *Panel-Einstellungen → KI-Assistent* lässt sich jetzt das Antwortbudget (`max_tokens`, 200–64 000, Standard 1500) festlegen. Modelle mit Nachdenken (z. B. DeepSeek-R1) brauchen erst Budget zum Denken – wer „Antwortbudget ausgeschöpft“ sieht, erhöht den Wert, statt raten zu müssen. Der Verbindungstest beim Speichern nutzt ebenfalls das eingestellte Budget.
- **KI-Assistent: „Modelle abrufen“**: Ein neuer Knopf unter dem Modellfeld fragt die Modell-Liste des eingetragenen OpenAI-kompatiblen Dienstes ab (`GET /models`) und zeigt alle Namen – ein Klick übernimmt den Modellnamen ins Feld. Schluss mit Raten bei Ollama, OpenWebUI, LM Studio & Co.
- **KI-Assistent: Antworten erscheinen live**: Der Chat (Kobi und der Absturz-Dialog) streamt die Antwort jetzt als Server-Sent-Events – der Text erscheint Wort für Wort, sobald der Dienst ihn liefert, statt erst nach dem Abschluss. Der Verbindungstest nutzt ebenfalls den Stream; nginx in beiden Varianten (Compose und Alles-in-einem) hat dafür die Pufferung deaktiviert.

### Behoben
- **KI-Assistent: leere Antwort bei OpenAI-kompatiblen Diensten**: Der Assistent versteht jetzt auch Dienste, die ihre Antwort als Stream (SSE) schicken, `content` als Teileliste liefern oder nur nachdenken, ohne zu antworten (Reasoning-Modelle) – statt pauschal „leere Antwort“ zu melden. Der Verbindungstest beim Speichern bekommt außerdem mehr Token-Budget, damit Modelle mit Nachdenken (z. B. DeepSeek-R1) überhaupt eine Antwort erzeugen können; schöpft ein Dienst das Budget trotzdem aus, nennt die Meldung jetzt den Grund.

## [1.1.0] – 2026-11-25

### Neu
- **Einzelne Mods auf dem neuesten Stand halten**: Der Reiter „Mods / Plugins“ erkennt jede installierte Datei bei Modrinth über ihre SHA-1-Prüfsumme und bei CurseForge über den eigenen Datei-Fingerprint (MurmurHash2, sobald ein API-Key hinterlegt ist) und zeigt mit „Update: a → b“, wenn eine neuere passende Version existiert – einzeln oder zusammen („Alle aktualisieren“), mit Filter „Nur Updates“. Fällt ein Anbieter aus, erscheint ein Hinweis, die Treffer des anderen werden trotzdem geliefert. Erkannt werden nur Dateien, die einer der Anbieter kennt; alles andere bleibt unangetastet.
- **FTB-Partys verwalten**: Läuft FTB Teams auf einem Server, zeigt der Reiter „Spieler“ alle Partys mit Mitgliedern und Rängen. Spieler hinzufügen oder entfernen, Besitzer wechseln, umbenennen, auflösen und neue Partys anlegen – direkt im Panel, ohne ins Spiel zu müssen. Details in `docs/FTB_TEAMS.md`.
- **WebDAV als Backup-Speicherziel**: Neben Samba und S3 lassen sich Sicherungen jetzt auch auf einen WebDAV-Ordner kopieren – Nextcloud, ownCloud, Synology, QNAP, Hetzner Storage Box und Co. Eingetragen werden nur Adresse, Benutzer und Kennwort; der Verbindungstest legt den Ordner bei Bedarf an und zeigt den freien Platz. Einzurichten unter *Panel-Einstellungen → Backup-Speicherziel*.
- **Karte und Vorgenerierung**: Neuer Reiter „Karte“ mit Live-Spielerpositionen und einer Übersicht aller generierten Chunks (direkt aus den Weltdateien, ohne Mod). Mit BlueMap zusätzlich das Gelände – eingebettet über das Panel, ohne offenen Port. Die Welt lässt sich über die Oberfläche mit Chunky vorgenerieren: Bereich per Klick auf die Karte, Fortschritt, Tempo und Restzeit live, automatische Pause bei Spielern oder niedrigen TPS, Fortsetzen nach Neustart. Chunky und BlueMap installiert das Panel passend zu Loader und Version von Modrinth. Neues Recht „Welt vorgenerieren“. Details in `docs/KARTE.md`.
- **Zusatzports und UniFi-Portfreigaben**: Simple Voice Chat, Geyser, BlueMap, Dynmap, squaremap und Votifier werden vor jedem Start erkannt, bekommen einen freien Port und werden im Container freigegeben – auch wenn mehrere Server dieselbe Erweiterung nutzen. Mit einer angebundenen UniFi-Konsole (UDM Pro & Co., per API-Schlüssel oder lokalem Benutzer) legt das Panel die Portweiterleitungen im Router selbst an und räumt sie wieder ab. Übersicht je Server unter *Einstellungen → Zusätzliche Ports*, Details in `docs/UNIFI.md`.
- **Nodes: Minecraft-Server auf weiteren Rechnern**: Ein gemieteter VPS oder ein zweiter PC im Heimnetz lässt sich unter **Nodes** per Assistent anbinden. Ein einziger Befehl auf der Node installiert bei Bedarf Docker und den Node-Agenten und verbindet ihn mit dem Panel. Rechner im Internet laufen über einen WireGuard-Tunnel, für den der Hauptserver keinen offenen Port braucht. Rechner im selben Netz lassen sich per Schalter ohne VPN anbinden. Auch Windows-PCs mit Docker Desktop können Node sein – dafür gibt es den Installationsbefehl für die PowerShell. Die Nodes-Seite zeigt je Rechner CPU-Last, belegten und zugewiesenen RAM sowie freien Platz. Neue Server landen auf Wunsch automatisch auf der Node mit dem meisten freien Speicher, bestehende ziehen per Klick um (Einstellungen → Node) – als Live-Umzug: kopiert wird im laufenden Betrieb, offline ist der Server nur für den letzten Abgleich der geänderten Dateien. Konsole, Dateimanager, Backups und Modpacks funktionieren auf Nodes wie gewohnt. Details in `docs/NODES.md`.
- **KI-Assistent mit Anthropic (Claude)**: Neben OpenAI-kompatiblen Diensten lässt sich Claude jetzt direkt über die Anthropic-API anbinden – nur API-Key und Modell eintragen (Vorgabe `claude-opus-5-5`). Beim Speichern werden Key und Modell geprüft, ohne Kosten zu verursachen; Nachfragen im selben Dialog nutzen Prompt-Caching. Die Anbindung lässt sich jetzt auch per Knopf entfernen.
- **Web-Push auf das Handy**: Die installierte App (PWA über HTTPS) kann Server-Ereignisse direkt als Systembenachrichtigung empfangen – ohne Discord, Webhook oder E-Mail. Unter *Mein Konto* lässt sich das Gerät mit einem Klick anmelden (Browser fragt nach Erlaubnis, eigene Kanäle mit derselben Ereignis-Auswahl wie Webhooks), jedes Gerät einzeln wieder abmelden. Die Zustellung läuft über den Push-Dienst des Browsers; die dafür nötigen VAPID-Schlüssel erzeugt das Panel selbst und legt sie unter `.vapid-keys` im Datenverzeichnis ab.

### Sicherheit
- **Router-Freigaben nur nach Bestätigung**: Erkannte Mod-Ports gibt das Panel im Container frei, im Router (UniFi) aber erst, wenn ein Administrator den Port am Server einschaltet. Wer das nicht möchte, erlaubt es pauschal in den UniFi-Einstellungen. Die Portnummer stammt aus Dateien des Servers – vorher konnte jedes Mitglied mit Dateirechten damit beliebige Ports öffnen. Bereits bestehende Freigaben bleiben.
- **Mods umschalten und löschen** prüfen den Ordner jetzt so streng wie der Dateimanager (keine symbolischen Links).
- **Umgebungsvariablen**: JVM-Schalter über Umwege (`JAVA_TOOL_OPTIONS`, Namen mit „=“, `TYPE=CUSTOM`) sind Administratoren vorbehalten.
- **Zweiter Faktor**: Nach fünf falschen Codes ist das Konto kurz gesperrt, mit jedem weiteren Fehlversuch länger.
- Gespeicherte Schlüssel (UniFi, KI-Assistent) werden nur an die Adresse geschickt, für die sie hinterlegt wurden.

### Behoben
- **Zeitpläne werden nachgeholt**: Startet das Panel genau zur geplanten Minute neu, läuft das Backup danach trotzdem (bis zu zwei Stunden).
- **Backups großer Welten** scheitern nicht mehr am Zeitlimit beim Speichern der Welt (3 Minuten statt 8 Sekunden).
- **Panel-Neustart während eines Backups**: Das automatische Speichern des Minecraft-Servers wird danach wieder eingeschaltet, halbe Archive werden entfernt.
- **Unterbrochene Wiederherstellung** rollt nach mehr als zwei Stunden nicht mehr zurück – der alte Stand wird nur beiseitegelegt.
- **Fehlgeschlagene Wiederherstellung** startet einen vorher laufenden Server wieder.
- **Bedrock-Spieler** (Geyser) legen Spielerliste, Statistik und Karte nicht mehr lahm.
- **Vorgenerierung**: Negative Koordinaten lassen sich eintippen; „Pausieren“ geht nicht mehr verloren; „Zeigen“ springt zuverlässig zum Spieler.
- **Kopieren-Knöpfe** funktionieren auch über `http://` im Heimnetz.
- Ein kurzer Verbindungsaussetzer ersetzt die Serverseite nicht mehr durch eine Fehlermeldung; der Datei-Editor fragt vor dem Verwerfen ungespeicherter Änderungen.
- Operator-Rechte, Banne, Entpacken und das Abschalten der UniFi-Anbindung fragen vorher nach.
- Meldungen wie „createBackup läuft …“ sind jetzt deutsch.

### Geändert
- **Modpack-Installation ohne Kopieren der Welt**: Ordner, die das Modpack nicht anfasst – Welt, Karten, mod-eigene Sicherungen – werden beim Installieren und Aktualisieren nicht mehr kopiert, sondern beim Austausch umgehängt. Das dauert unabhängig von der Größe nur einen Augenblick. Der verbleibende Kopierschritt zeigt, wie viel schon kopiert ist.
- **Sicherungen direkt ins Speicherziel**: Ist ein Speicherziel (Samba, S3, WebDAV) eingerichtet, entsteht das Archiv dort, noch während gepackt wird – ohne lokale Kopie und ohne zweiten Durchgang zum Hochladen. Das spart Platz und Zeit. Ist das Ziel nicht erreichbar, wird ausnahmsweise lokal gesichert. Wer weiterhin zwei Kopien möchte, schaltet „Zusätzlich eine lokale Kopie im Panel behalten“ ein. Bereits vorhandene lokale Sicherungen bleiben unverändert.
- **Modpack-Version wechseln ohne Zwangs-Backup**: Beim Versionswechsel und beim Installieren eines anderen Modpacks lässt sich das vorherige Backup abschalten. Der Dialog zeigt dazu, von wann die letzte Sicherung ist.
- **Schnellere Oberfläche**: Verwaltungsseiten und Karte werden erst beim Aufruf geladen; die Konsole bleibt auch bei viel Ausgabe flüssig.
- **Arbeitsspeicher nur durch Administratoren**: Besitzer und Mitglieder können den Java-Heap nicht mehr ändern – weder in den Einstellungen noch bei Neuinstallation, ZIP-Import oder über den Assistenten. Das Kontingentfeld „Max. Java-Heap“ entfällt.
- **Neuinstallation leichter zu finden**: Die Reiterleiste bricht um, statt hintere Reiter unsichtbar abzuschneiden; zusätzlich führt ein Knopf in den Einstellungen dorthin.
- **Bestätigungsdialoge** zeigen den einzutippenden Namen in Originalschreibweise – vorher erschien er in Großbuchstaben und ließ sich so nicht bestätigen.
- **Backups deutlich schneller**: Neue Sicherungen sind ZIP-Archive. Bereits komprimierte Dateien wie Regionsdateien und Mods werden unverändert abgelegt statt ein zweites Mal gepackt; in einer Messung mit 400 MB Weltdaten sank die Zeit von etwa 10 s auf 0,5 s bei gleicher Größe. Ältere tar.gz-Sicherungen bleiben prüf- und einspielbar.
- **Fortschritt in Prozent** beim Erstellen, Prüfen und Einspielen eines Backups.
- **Welt-Download mit Fortschrittsbalken**: Die Welt wird als Aufgabe gepackt („Welt wird gepackt … 43 %“), der Download startet danach von selbst. Heruntergeladen wird jetzt ein ZIP, das jedes Betriebssystem ohne Zusatzprogramm öffnet und das sich direkt wieder hochladen lässt.

## [1.0.0] – 2026-10-16

### Neu
- **Wiederherstellungscodes für die Zwei-Faktor-Anmeldung**: Beim Einrichten gibt es zehn Einmalcodes, mit denen man sich ohne Authenticator-App anmelden kann. Sie lassen sich im Profil jederzeit neu erzeugen.
- **Zwei-Faktor-Pflicht** als Admin-Einstellung: aus, nur für Administratoren oder für alle Konten. Betroffene Konten werden nach der Anmeldung direkt zur Einrichtung geführt.
- **Angemeldete Geräte** im Profil: Liste aller Sitzungen mit Gerät, Adresse und letzter Aktivität; jedes Gerät lässt sich einzeln abmelden. „Abmelden“ beendet jetzt wirklich die Sitzung auf dem Server.
- **Backup-Prüfung**: Jedes neue Backup wird direkt nach dem Packen vollständig gelesen; bestehende Backups lassen sich per Knopf prüfen. Die Liste zeigt, wann ein Backup zuletzt geprüft wurde und mit welchem Ergebnis. Fehlschläge lösen eine Benachrichtigung aus.
- **Weltverwaltung** als eigener Reiter: Welten auflisten, zwischen Welten wechseln, neue Welt mit Seed anlegen, aktive Welt mit neuem Seed zurücksetzen (immer mit Sicherheits-Backup), Welten als Archiv herunterladen und als ZIP hochladen.
- **Spielerstatistik**: Verlauf der Spielerzahl und Spielzeit je Spieler über 1 bis 90 Tage – unabhängig davon, ob gerade jemand das Panel geöffnet hat.
- **Speicherplatz** des Datenträgers in den Panel-Einstellungen, mit Warnung bei knappem Platz (die Benachrichtigung bei vollem Datenträger gab es schon).
- **Was ist neu**: dieses Änderungsprotokoll in der Oberfläche.

### Intern
- Versionierte Abbilder über Git-Tags; vor dem Veröffentlichen läuft ein End-zu-End-Test gegen das frisch gebaute Abbild.

## Stand 2026-10-15 (vor der Versionierung)

Bis hierhin gab es keine Versionsnummern. Die wichtigsten Meilensteine:

- **2026-10-15** – Sicherheits- und Zuverlässigkeitsrunde: optionale Zwei-Faktor-Anmeldung (TOTP), Download-Links mit Kurzzeit-Token, Einrichtungscode für den Assistenten, Upload-Kontingente, Serversperre für Uploads und SFTP.
- **2026-10-13/14** – Bestehende Server als ZIP importieren, Neuinstallation mit eigenem Recht, Erkennung offizieller FTB-, Forge- und Pixelmon-Serverpakete, Rechteverwaltung nur durch Administratoren.
- **2026-10-12** – SFTP-Zugriff mit Panel-Anmeldung, TPS-Messung ohne Mods, Statuswarnungen, Testkopien, Update-Vorschau, Panel-Sicherungen.
- **2026-09** – KI-Assistent für Absturzprotokolle, Proxy-Übersicht, bekannte Spieler, RCON-Wiederverwendung, Container mit Panelnamen und Icons, Subdomain-Proxy.
- **2026-08** – Erste Fassung: Modpack-Installer für Modrinth und CurseForge, Mehrbenutzerbetrieb, Backups mit Zweitablage, Automationen, Plugin-Verwaltung, Einrichtungsassistent, Alles-in-einem-Abbild für Unraid.
