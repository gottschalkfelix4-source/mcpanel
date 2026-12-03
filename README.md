# MCPanel

Selbstgehostetes Web-Panel für Minecraft-Server – mit Modpack-Installer und -Updater
für **Modrinth** und **CurseForge**, mehreren Benutzern und fein einstellbaren Rechten.
Jeder Minecraft-Server läuft als eigener Docker-Container (`itzg/minecraft-server`),
das Panel steuert sie über den Docker-Socket.

```
┌──────────┐   HTTP/WebSocket   ┌──────────┐   Docker API   ┌──────────────────┐
│ Frontend │ ─────────────────► │ Backend  │ ─────────────► │ mc-<id> Container│
│ React    │                    │ Fastify  │                │ mc-<id> Container│
│ nginx    │                    │ Prisma   │   RCON/Logs    │ …                │
└──────────┘                    └────┬─────┘ ◄───────────── └──────────────────┘
                                     │
                                ┌────▼─────┐
                                │ Postgres │
                                └──────────┘
```

---

## Funktionen

**Nodes (mehrere Rechner)**
- Weitere Linux-Rechner (VPS oder PC im Heimnetz) per Assistent und einem einzigen
  Installationsbefehl anbinden – über WireGuard oder im selben Netz ohne VPN
- Lastübersicht je Rechner, automatische Platzwahl beim Anlegen, Umzug per Klick
- Details: [docs/NODES.md](docs/NODES.md)

**Ersteinrichtung**
- Beim ersten Aufruf führt ein Assistent durch Konto, Server-Adresse und Modpack-Quellen
- Vorher prüft er, ob der Docker-Socket erreichbar ist – sonst fällt das erst beim ersten
  Serverstart auf
- Die Einrichtungsroute ist hart daran gebunden, dass noch kein Konto existiert; danach
  antwortet sie mit 403

**Server**
- Anlegen von Vanilla-, Paper-, Purpur-, Spigot-, Fabric-, Forge-, NeoForge- und Quilt-Servern
- Start / Stop / Neustart / Kill, Autostart beim Panel-Start
- Standby: leere Server nach einstellbarer Zeit anhalten; ein Platzhalter hält die Adresse besetzt und startet den Server beim ersten Beitrittsversuch wieder (bei aktiver Whitelist nur für gelistete Spieler)
- Automatische Port-Vergabe aus einem konfigurierbaren Bereich
- Optionaler Minecraft-Proxy: mehrere Server über eigene Subdomains und einen gemeinsamen TCP-Port; [Einrichtung und Migration](docs/MINECRAFT_PROXY.md)
- Live-Werte für CPU, RAM, Speicherplatz und Spielerzahl
- Statusanzeige unterscheidet bestätigte Bereitschaft, Anlaufzeit, fehlgeschlagene und unbekannte Statusprüfungen.
- Administratoren können unter Server-Einstellungen eine gestoppte Testkopie mit eigenem Port und RCON-Passwort erstellen, optional mit der konsistent gespeicherten Welt. Mitglieder, Subdomains, Automationen und Autostart werden nicht übernommen.

**Dashboard mit Tabs** (Klick auf einen Server)
| Tab | Inhalt |
|---|---|
| Übersicht | Kennzahlen, Serverdetails, Modpack, letzte Aktionen, Spielerliste |
| Konsole | Live-Log über WebSocket, farbig, Befehlseingabe mit Verlauf (↑), Filter, Log-Download |
| Modpack | Installiertes Pack, Update-Prüfung, Versionswechsel, Modpack-Suche |
| Mods / Plugins | Inhalt von `mods/` bzw. `plugins/`, einzeln aktivieren/deaktivieren/löschen, einzelne nachinstallieren – siehe [Mods und Plugins](#mods-und-plugins) |
| Dateien | Dateimanager mit Editor, Upload, Download, Umbenennen, ZIP entpacken und SFTP-Zugang für externe Clients |
| Konfiguration | `server.properties` als gruppiertes Formular + Rohwerte |
| Backups | ZIP-Sicherungen erstellen, herunterladen, einspielen, löschen, optional mit Zweitkopie |
| Spieler | Online-Liste, Whitelist, Operatoren, Bans – Aktionen laufen über RCON |
| Automation | Zeitgesteuerte Regeln (Befehle, Backups, Neustarts, Modpack-Updates) und Benachrichtigungskanäle |
| Zugriff | Mitglieder einladen und Rechte einzeln vergeben |
| Einstellungen | Name, RAM, Version, Umgebungsvariablen, Kontingent, Server löschen |

**Modpacks**
- Suche über Modrinth und CurseForge (gemeinsam oder einzeln), Filter nach MC-Version und Sortierung
- Installer für `.mrpack` (Modrinth), offizielle CurseForge-Serverarchive und FTB-Serverdateien
- **Kein Rückfall auf CurseForge-Client-Pakete** – siehe [Client- und Serverpakete](#client--und-serverpakete)
- Loader (Forge / NeoForge / Fabric / Quilt) und Minecraft-Version werden automatisch gesetzt
- Updater mit Versionsvergleich, automatischem Backup und optionalem Schutz für eigene `config/`-Änderungen
- Welt, `server.properties`, Whitelist, OP- und Bannlisten bleiben bei Updates immer erhalten
- Live-Fortschritt mit Protokoll im Panel
- Vor Updates ist ein Paketvergleich verfügbar: neue, entfernte und anhand von Mod-ID und Inhalt aktualisierte Mods sowie Minecraft- und Loader-Version. Die zusätzliche Client-Mod-Prüfung erfolgt während der Installation.
- Paket und einzelne Downloads werden vor dem Serverstopp vorbereitet. Ein Downloadfehler unterbricht den laufenden Server nicht.
- Absturz-Dialog benennt die schuldige Mod; optional erklärt ein **KI-Assistent** (Anthropic/Claude, OpenRouter, OpenAI oder lokal) das ganze Protokoll – siehe [KI-Assistent](#ki-assistent-für-absturzprotokolle)

**Automatisierungen** (pro Server)
- Auslöser: Zeitplan (Cron, 5 Felder) oder „Nach Absturz“ (Container unerwartet beendet)
- Aktionen: Befehl senden, Backup erstellen, Neustart, Starten, Stoppen, Modpack-Update
- Cron-Vorschau in Klartext plus nächster Ausführungszeit, dazu Vorlagen (stündlich, nächtlich, wöchentlich)
- Optional „nur wenn der Server läuft“, Backup-Regeln können alte Sicherungen automatisch aufräumen
- Regeln lassen sich jederzeit von Hand auslösen; letzter Status und Laufzähler stehen in der Liste
- Der Scheduler prüft alle 20 Sekunden; Zeitzone über `TZ` (Vorgabe `Europe/Berlin`)

**Backups**
- ZIP je Server; Welt, Mods und Konfiguration, ohne `cache/`, `logs/`, `libraries/`
- Schnell auch bei großen Welten: bereits komprimierte Dateien (Regionsdateien `.mca`,
  `.jar`, Bilder …) werden unverändert abgelegt, nur Konfiguration und Text gepackt – das
  spart gegenüber dem früheren tar.gz kaum Platz, aber den Großteil der Zeit. Fortschritt
  in Prozent während Packen, Prüfen und Einspielen. Ältere tar.gz-Sicherungen lassen sich
  weiterhin prüfen, herunterladen und einspielen
- Vor jedem Modpack-Update wird automatisch eines angelegt
- Beim Einspielen wird das Archiv erst geprüft und das Serververzeichnis danach geleert –
  bei einer beschädigten Datei wäre am Ende sonst beides weg
- Vor dem Einspielen sichert das Panel standardmäßig den aktuellen Stand (abschaltbar im
  Bestätigungsdialog) – ein versehentlich gewähltes altes Backup ist damit kein Weltverlust
- Jede Sicherung trägt ihre Herkunft (*manuell*, *automatisch*, *Sicherheitskopie*).
  Die Aufbewahrungsgrenze einer Automation räumt nur deren eigene Sicherungen ab;
  **angeheftete** Sicherungen werden nie automatisch gelöscht
- Herunterladen ist ein eigenes Recht (`backup.download`) – ein Archiv enthält die ganze Welt
- **Zweitablage**, eingerichtet in den Panel-Einstellungen (nicht in der `.env`):
  - **Samba-Freigabe** – NAS oder Windows-Rechner im Netz; das Panel hängt die Freigabe selbst ein
  - **S3-Speicher** – AWS S3, MinIO, Backblaze B2, Wasabi; Upload mehrteilig, also auch über 5 GB
  - **WebDAV** – Nextcloud, ownCloud, Synology, QNAP, Hetzner Storage Box; nur die Adresse des
    Ordners plus Benutzer und Kennwort (bei Nextcloud mit Zwei-Faktor ein App-Passwort)
  - Jede fertige Sicherung wird dorthin kopiert und in der Liste als *2. Ablage* gekennzeichnet.
    Fehlt die Hauptdatei, holen Download und Wiederherstellung sie von dort zurück.
  - Zugangsdaten liegen in der Datenbank und werden nie an die Oberfläche zurückgegeben;
    ein leer gelassenes Kennwortfeld bedeutet „unverändert lassen“.
  - Gespeichert wird nur, was sich vorher verbinden ließ – sonst würde ab da jede
    nächtliche Sicherung still scheitern.
  - Ohne Zweitablage liegen Sicherungen neben den Serverdaten auf derselben Platte –
    das überlebt keinen Plattenausfall.

**Benachrichtigungen**
- Ziele: **Discord-Webhook**, beliebiger HTTP-Endpunkt, der JSON annimmt (ntfy, Gotify, eigenes Skript) – oder **Web-Push auf die installierte App** (PWA, Chrome/Edge/Firefox/Safari; braucht HTTPS)
- Kanäle gelten je Server (Tab *Automation*), für alle Server (Panel-Einstellungen) – eigene Push-Kanäle gehören dem Konto und stehen unter *Mein Konto*
- Ereignisse einzeln abonnierbar: Server gestartet / gestoppt / **abgestürzt**, Automatisierung
  gelungen / fehlgeschlagen, Backup erstellt / fehlgeschlagen, Modpack-Update verfügbar, Speicherplatz knapp
- Bei einem Absturz hängen die letzten Protokollzeilen mit in der Nachricht
- Die Ereignisse „Statusprüfung länger fehlgeschlagen“ und „Statusprüfung wieder erfolgreich“ lassen sich je Kanal abonnieren. Der Wächter gibt Modpacks 15 Minuten Anlaufzeit und warnt anschließend erst nach zwei Minuten anhaltender Störung; er startet Server nicht automatisch neu.
- Testknopf je Kanal; die gespeicherte URL wird nie zurückgegeben, in der Liste steht sie gekürzt.
  Push-Schlüssel liegen im Datenverzeichnis (`.vapid-keys`) – beim Umzug mitnehmen, sonst verlieren die Geräte ihre Zustellung.

**Karte und Vorgenerierung**
- Reiter „Karte“: generierte Chunks (aus den Weltdateien, ohne Mod), Spieler live, mit BlueMap auch das Gelände –
  nur über das Panel, ohne offenen Port
- Welt vorgenerieren mit Chunky: Bereich auf der Karte wählen, Fortschritt live, Pause bei Spielern oder Last,
  Fortsetzen nach Neustart; Chunky und BlueMap installiert das Panel selbst – Details in [`docs/KARTE.md`](docs/KARTE.md)

**Zusatzports und UniFi**
- Simple Voice Chat, Geyser, BlueMap, Dynmap, squaremap und Votifier werden vor jedem Start erkannt und
  bekommen einen freien, im Container veröffentlichten Port – auch bei mehreren Servern mit derselben Mod
- Optional legt das Panel die Portweiterleitungen auf einer UniFi-Konsole (UDM Pro & Co.) selbst an und
  räumt sie wieder ab – per API-Schlüssel oder lokalem Benutzer, Details in [`docs/UNIFI.md`](docs/UNIFI.md)

**Kontingent je Server**
- Grenzen hängen am Server, nicht am Konto: Speicherplatz (Daten + Sicherungen) und Zahl der
  aufbewahrten Sicherungen
- Gesetzt werden sie nur von Administratoren – im Tab *Einstellungen* oder beim Anlegen
- Auch den Java-Heap (RAM) eines Servers ändert nur ein Administrator – weder über
  *Einstellungen* noch über Neuinstallation, ZIP-Import oder Assistent können Besitzer oder
  Mitglieder ihn verstellen
- Ist der Platz aufgebraucht, lehnt das Panel neue Sicherungen und Uploads sofort ab und nennt
  belegte wie erlaubte Größe; ab 90 % geht das Ereignis *Speicherplatz knapp* raus
- Überzählige Sicherungen werden nach jedem Backup automatisch entfernt (älteste zuerst)
- **Server anlegen ist Administratorensache.** Freunde bekommen über den Tab *Zugriff* Rechte
  auf einen bestehenden Server, statt sich selbst welche einzurichten – an einem Server hängen
  Arbeitsspeicher, Plattenplatz und ein Port.

**Mehrbenutzerbetrieb**
- Rollen: Administrator und Benutzer
- Pro Server: Besitzer + eingeladene Mitglieder
- Administratoren können den Besitz eines Servers im Tab *Zugriff* übertragen; der bisherige
  Besitzer bleibt auf Wunsch als Mitglied mit vollen Rechten. Erst danach lässt sich ein
  Konto löschen, dem noch Server gehören
- Optionale Zwei-Faktor-Anmeldung (TOTP, z. B. Aegis oder Google Authenticator) im Profil;
  Administratoren können sie bei verlorenem Gerät zurücksetzen. „Überall sonst abmelden“
  macht alle anderen Sitzungen ungültig
- Zugriff und Mitgliedsrechte dürfen ausschließlich Administratoren vergeben, ändern oder entziehen. Auch Besitzer und Mitglieder mit alten Verwaltungsrechten können weder eigene noch fremde Rechte ändern.
- Automationen benötigen neben dem Verwaltungsrecht auch die Rechte ihrer Aktion. Geplante Läufe prüfen den zuletzt verantwortlichen Benutzer erneut; nach Entzug der Rechte oder Deaktivierung des Kontos wird die Aktion verweigert. Eine berechtigte Person kann die Regel bearbeiten oder erneut aktivieren und damit übernehmen.
- 14 einzeln vergebbare Rechte, z. B. „Konsole lesen“, „Befehle senden“, „Starten / Stoppen“,
  „Dateien bearbeiten“, „Backups einspielen“, „Backups herunterladen“, „Modpacks verwalten“,
  „Automatisierungen verwalten“, „Mitglieder verwalten“
- Aktivitätsprotokoll für Administratoren

---

## Panel-Sicherungen und Tick-Messwerte

Unter **Panel-Einstellungen → Panel-Sicherungen** lassen sich vollständige Sicherungen
der Panel-Datenbank, JWT- und SFTP-Hostschlüssel sowie Laufzeitvorgaben erstellen,
herunterladen und löschen. Ein eigener Cron-Zeitplan und eine Aufbewahrungsgrenze
gelten für diese Archive; die automatische Sicherung ist zunächst deaktiviert.
Welten und Minecraft-Dateien bleiben Aufgabe der separaten Server-Backups.
Die Archive enthalten Zugangsdaten und müssen geschützt aufbewahrt werden.
`WIEDERHERSTELLUNG.txt` im Archiv beschreibt das Einspielen über die Notfall-CLI.
Der Compose-Backend-Container enthält dafür ebenfalls den PostgreSQL-Client.

Die Serverübersicht zeigt **TPS/MSPT** mit Messverlauf, sofern Spark oder geeignete
Paper-/Forge-Befehle über RCON antworten. Fehlt deren TPS-Wert, misst das Panel
die tatsächlich fortgeschrittenen Spielticks über `time query gametime` pro
vergangener Sekunde. Der erste Aufruf benötigt dafür ungefähr fünf Sekunden;
anschließend wird der Mittelwert über das Messintervall angezeigt. Pausierte
Server liefern dabei 0 TPS. Neuere Minecraft-Versionen liefern über
`tick query` auch ohne Spark die mittlere Tickzeit; dessen Zieltickrate wird nicht
als gemessene TPS ausgegeben. Messungen sind lesend, alle 30 Sekunden,
werden bei gleichzeitigen Anfragen gebündelt und nach einem Serverneustart neu
begonnen. Der Verlauf hält höchstens 240 Messungen im Speicher; bei Spark ist MSPT
der Median, bei Paper/Forge der Mittelwert. Ohne verfügbare Messquelle werden keine
Werte erfunden und keine Mods automatisch installiert.

## Schnellstart

### Bestehenden Server neu installieren

Besitzer und Administratoren können im Server-Tab **Neuinstallation** denselben
Dialog wie beim Anlegen nutzen: Servertyp, Minecraft-Version oder ein Modpack von
Modrinth/CurseForge einschließlich Paketversion auswählen; den Java-Heap stellt dabei nur
ein Administrator um. Zur Neuinstallation führt außerdem ein Knopf im Tab **Einstellungen**.
Mitglieder benötigen das unter **Zugriff** vergebene Recht **Server neu installieren**.
Dieses Recht erlaubt keine zusätzlichen Server und keine Änderung von Arbeitsspeicher,
Kontingenten, Besitzer, Ports oder administrativen Laufzeitvorgaben.

Vor jedem Austausch wird zwingend eine Sicherung erstellt. Die Welt bleibt
standardmäßig erhalten; bei **neuer Welt** liegt der bisherige Stand im Backup.
Alte Mods, Plugins und Loader-Dateien werden entfernt, das gewählte Paket liefert
seine neue Konfiguration. OPs, Whitelist und Sperrlisten bleiben erhalten.
Der Vorgang läuft mit Fortschrittsanzeige und Serversperre. Bei Fehlern werden
Dateien und Installationseinstellungen zurückgeholt; auch ein unterbrochener
Austausch wird beim nächsten Panel-Start über das Wiederherstellungsjournal
zurückgesetzt. **Server anschließend starten** prüft zusätzlich, ob Minecraft
antwortet. Ein Wechsel von Minecraft-Version oder Modpack kann mit der alten Welt
inkompatibel sein; für einen unveränderten Rückweg steht das Sicherheitsbackup bereit.

Voraussetzung: Docker mit Compose-Plugin. Sonst nichts.

```bash
docker compose up -d
```

Dann **http://localhost:8080** öffnen – ein Assistent fragt nach Konto, Server-Adresse
und optional dem CurseForge-Schlüssel. Zuerst will er den **Einrichtungscode** sehen: der
steht im Containerprotokoll (`docker compose logs backend | grep Einrichtungscode`, im
Alles-in-einem-Abbild `docker logs mcpanel`) und in `data/.setup-code`. So kann niemand,
der das frisch gestartete Panel zufällig zuerst im Netz findet, sich zum Administrator machen. Es ist keine `.env` nötig: das Sitzungs-Geheimnis
erzeugt das Panel beim ersten Start selbst und legt es unter `data/.jwt-secret` ab.

### Wenn es woanders liegen soll

Für einen echten Server gehören die Daten meist nicht neben das Projekt. Dafür reicht eine
`.env` mit einer einzigen Zeile:

```bash
echo "HOST_DATA_ROOT=/srv/mcpanel" > .env
docker compose up -d
```

`.env.example` listet alles Weitere – Port des Panels, Port-Bereich der Server, Zeitzone.
Nichts davon ist Pflicht.

> `HOST_DATA_ROOT` muss ein **absoluter** Pfad sein. Das Panel reicht ihn beim Anlegen
> eines Servers als Bind-Mount an den Docker-Daemon weiter – ein relativer Pfad würde
> dort ins Leere zeigen. Bleibt die Variable leer, liest das Panel den Host-Pfad aus den
> eigenen Mounts aus.

### Ohne Assistent einrichten

Wer das Panel unbeaufsichtigt ausrollt, setzt `ADMIN_USERNAME`, `ADMIN_EMAIL` und
`ADMIN_PASSWORD` in der `.env`. Dann wird das Konto direkt beim ersten Start angelegt und
der Assistent übersprungen.

Die Werte müssen dabei echte sein. Platzhalter aus früheren Fassungen der `.env.example`
(`changeme123`, `bitte-hier-ein-langes-zufaelliges-secret-eintragen`) weist das Backend
beim Start zurück und startet gar nicht erst – ein Panel mit dem Passwort aus der
Beispieldatei wäre schlimmer als eines, das noch nach der Einrichtung fragt. In der
`.env.example` stehen `ADMIN_PASSWORD` und `JWT_SECRET` deshalb leer.

---

### Große Modpacks und HDD-Speicher

Downloads haben keine feste Gesamtlaufzeitgrenze. Der Server muss innerhalb von
30 Sekunden Antwort-Header liefern; danach werden Transfers erst nach fünf Minuten
ohne Fortschritt abgebrochen. Aktive Downloads großer Archive dürfen länger laufen.
Bei einem fehlgeschlagenen Versuch wird erneut heruntergeladen; eine Fortsetzung
per HTTP-Range ist derzeit nicht implementiert. Bestehende Zieldateien werden erst
nach einem vollständig erfolgreichen Download atomar ersetzt.

Bei Modpack-Updates werden alte Mods und ersetzte Scripts nicht unnötig in den
Arbeitsordner kopiert. Für die übrigen Dateien wird eine platzsparende Reflink-Kopie
versucht, wenn das Dateisystem sie unterstützt; andernfalls wird normal kopiert.
Der getrennte Arbeitsstand für sichere Rücknahme bleibt erhalten und kann auf HDDs
weiterhin Zeit und zusätzlichen Platz benötigen, insbesondere bei großen Welten.

Einzelne Mods laden ohne Speicherkontingent mit bis zu vier gleichzeitigen Transfers.
Mit Kontingent erfolgen sie nacheinander und mit fortgeschriebenem Restplatzbudget,
ohne vor jeder Mod den vollständigen Dateibaum erneut zu zählen. Der Archivfortschritt
wird höchstens alle zwei Sekunden in der Datenbank aktualisiert.

## Unraid

Die Online-Spielerliste wird alle fünf Sekunden abgefragt, auch ohne
Konsolenberechtigung oder aktive WebSocket-Verbindung. Eine nicht erreichbare
Spielerabfrage wird ausdrücklich als unbekannt angezeigt. Unter **Spieler →
Bekannte Spieler** stehen zusätzlich die gespeicherten Profile aus
`usercache.json`; diese Liste wird alle 20 Sekunden erneuert. Online-Spieler
erscheinen sofort mit der nächsten Spielerabfrage, auch bevor Minecraft ihr
Profil in die Datei geschrieben hat.

Das Panel verbindet seinen eigenen Container beim Start automatisch mit dem
Minecraft-Netzwerk, damit die interne RCON-Abfrage auch bei Unraids
Bridge-Konfiguration funktioniert. Der RCON-Port wird dafür nicht auf dem Host
veröffentlicht.

Minecraft-Container tragen den Servernamen aus dem Panel. Leerzeichen werden zu
Bindestrichen, Umlaute werden ausgeschrieben; bei belegten Namen kommt die
Server-ID dazu. Unraid erhält über `net.unraid.docker.icon` das Modpack-Bild,
ansonsten das Logo des verwendeten Loaders (bei Vanilla das Grasblock-Icon).
Die PNG-Logos müssen vom Unraid-Host aus über HTTPS erreichbar sein.

Bestehende Container und spätere Namensänderungen werden beim nächsten
**Server-Neustart im Panel** übernommen. Laufende Server werden dafür nicht
automatisch unterbrochen. Weltverzeichnisse, interne DNS-Aliase, RCON und
Subdomain-Routen bleiben an die unveränderliche Server-ID gebunden.

Im Ordner [`unraid/`](unraid/mcpanel.xml) liegt eine Template-Datei. In Unraid unter
*Docker → Add Container → Template* die URL eintragen:

```
https://raw.githubusercontent.com/gottschalkfelix4-source/mcpanel/main/unraid/mcpanel.xml
```

Unraid startet je Anwendung genau einen Container, deshalb gibt es dafür ein eigenes
Abbild, das PostgreSQL, Backend und Oberfläche zusammenfasst
([`Dockerfile`](Dockerfile) im Wurzelverzeichnis). Der Compose-Stack bleibt die Variante
für alle, die die Dienste getrennt betreiben wollen.

Einzustellen sind nur drei Dinge:

| Feld | Wert |
|---|---|
| Weboberfläche | Port, Vorgabe `8080` |
| Daten | z. B. `/mnt/user/appdata/mcpanel` – Serverdaten, Backups und Datenbank |
| Docker-Socket | `/var/run/docker.sock` |

Den Host-Pfad der Daten liest das Panel selbst aus seinen Mounts aus; er ist also nicht
doppelt einzutragen. Alles Weitere fragt der Assistent beim ersten Aufruf.

### Updates

Unraid zeigt neue Fassungen von selbst an: sobald der Workflow ein neues `:latest`
veröffentlicht hat, steht auf der Docker-Seite *update ready*, und ein Klick auf
**Apply Update** zieht das Abbild und setzt den Container neu auf. Daten, Welten und
Datenbank liegen im `/data`-Volume und bleiben davon unberührt; das Schema wird beim
Start automatisch abgeglichen.

#### Eigene Template-Einstellungen erhalten

Ein Image-Update muss den **bestehenden Container mit seiner gespeicherten
Benutzervorlage** aktualisieren. Nicht über „Add Container“ die Standardvorlage
neu importieren und nicht die lokale `my-*.xml` durch die Datei aus GitHub ersetzen.
Die Werte im veröffentlichten Template sind ausschließlich Vorgaben für Neuinstallationen.
Insbesondere der bereits konfigurierte Hostpfad für `/data` muss unverändert bleiben.

Im Projekt ist `<TemplateURL/>` absichtlich leer. Das verhindert bei Unraid-Versionen
mit automatischem Template-Abgleich das erneute Übernehmen von Template-Vorgaben.
Die Image-Update-Erkennung über Repository/Registry bleibt davon unabhängig.
Im aktuellen [Unraid-Quellcode](https://github.com/unraid/webgui/blob/master/emhttp/plugins/dynamix.docker.manager/include/DockerClient.php)
ist `updateUserTemplate()` ohnehin deaktiviert; ein beobachteter Reset kann deshalb
auch eine andere Ursache haben. Ohne Prüfung der installierten Unraid-Version und
Benutzervorlage ist die Ursache nicht abschließend geklärt.

**Bereits installierte Container:** Ein neuer Image-Build verändert die gespeicherte
Unraid-Vorlage nicht. Die eigene MCPanel-Datei unter
`/boot/config/plugins/dockerMan/templates-user/` (üblicherweise `my-MCPanel.xml`)
einmal sichern und ausschließlich den Inhalt von `<TemplateURL>…</TemplateURL>`
leeren, sodass `<TemplateURL/>` stehen bleibt. Alle `Config`-Werte, Pfade, Ports,
Netzwerke und zusätzlichen Parameter unverändert lassen. Das ist eine Änderung
an Unraids gespeicherter Vorlage, nicht am Datenverzeichnis des Panels.

Falls Werte schon zurückgesetzt wurden, zuerst den tatsächlich verwendeten alten
Datenpfad aus einer gesicherten Benutzervorlage bzw. der bisherigen Mount-Konfiguration
wieder eintragen. Ein neuer leerer Datenordner wirkt sonst wie eine Neuinstallation;
das Panel kann den alten Hostpfad aus einem falsch gemounteten Ordner nicht rekonstruieren.
Vor dem nächsten Update die gespeicherten Werte mit dem danach verwendeten Container
vergleichen. Bei weiterhin auftretenden Resets Unraid-Version, Update-Weg und die
betroffenen Feldnamen prüfen; keine Kennwörter oder vollständigen Vorlagen öffentlich posten.

Welcher Stand gerade läuft, steht im Panel unter *Einstellungen → Systemkonfiguration*
als **Panel-Fassung** (Kurz-Commit und Baudatum).

Zwei Dinge machen das überhaupt erst zuverlässig:

- Das Abbild wird **ohne Attestierungen** veröffentlicht (`provenance: false`,
  `sbom: false`). Sonst legt buildx neben das Abbild ein zweites Manifest
  `unknown/unknown`, und Unraids Digest-Vergleich meldet dauerhaft *update ready*,
  ohne dass sich etwas geändert hätte.
- Das Manifest liegt in **Docker-Medientypen** (`oci-mediatypes=false`). In den
  OCI-Typen antwortet die Registry nur Clients, die diese ausdrücklich im
  `Accept`-Kopf mitschicken – Docker tut das, Unraids Update-Prüfung fragt nur nach
  den Docker-Typen und bekommt sonst 404. In der Oberfläche steht dann
  *Update-Status: nicht verfügbar*.
- Die PostgreSQL-Hauptversion ist im Abbild festgenagelt. Würde ein Update sie
  wechseln, käme das alte Datenverzeichnis nicht mehr hoch – das Startskript prüft
  das und bricht mit einer verständlichen Meldung ab, statt mit
  „database files are incompatible“ stehenzubleiben.

Wer nicht jeden Push mitnehmen will, trägt im Template statt `latest` eine feste
Fassung ein – Git-Tags der Form `v1.2.3` erzeugen zusätzlich `:1.2.3`, `:1.2` und `:1`.
Mit `:1` kommen Fehlerbehebungen und neue Funktionen derselben Hauptversion an,
aber keine Umbrüche; `:1.2.3` bleibt für immer genau dieser Stand.

#### Versionen und Änderungsprotokoll

Was sich geändert hat, steht in [`CHANGELOG.md`](CHANGELOG.md) und im Panel unter
*Einstellungen → Was ist neu*. Eine neue Fassung entsteht so:

1. Im Abschnitt „Unveröffentlicht“ von `CHANGELOG.md` die Überschrift durch
   `## [1.2.3] – JJJJ-MM-TT` ersetzen und darüber einen leeren Abschnitt
   „Unveröffentlicht“ anlegen.
2. Committen, `git tag v1.2.3` und `git push --tags`.

Die CI baut das Abbild dann einmal, startet es mit einer frischen Datenbank, spielt
einen End-zu-End-Test (`scripts/e2e.mjs`) dagegen durch und veröffentlicht nur, wenn
der grün ist – für `latest` genauso wie für Versionstags.

Dasselbe Abbild lässt sich auch ohne Unraid einzeln starten:

```bash
docker run -d --name mcpanel -p 8080:8080   -v /var/run/docker.sock:/var/run/docker.sock   -v /srv/mcpanel:/data   ghcr.io/gottschalkfelix4-source/mcpanel:latest
```

> Der Docker-Socket gibt dem Container root-gleiche Rechte auf dem Host. Ohne ihn kann
> das Panel keine Minecraft-Server starten – wer das nicht möchte, sollte MCPanel nicht
> betreiben.

---

## Konfiguration

Alle Werte kommen aus der `.env` (siehe `.env.example`):

| Variable | Standard | Zweck |
|---|---|---|
| `PANEL_PORT` | `8080` | Port des Web-Panels |
| `SFTP_ENABLED` | `true` | SFTP-Dateizugriff aktivieren; `false` deaktiviert den Dienst |
| `SFTP_PORT` | `2222` | TCP-Port des SFTP-Dienstes im Backend |
| `SFTP_PUBLIC_PORT` | `2222` | Veröffentlichter SFTP-Port; muss zur Docker-Portzuordnung passen |
| `SFTP_HOST` | leer | SFTP-Adresse, wenn keine externe Panel-URL eingestellt ist; leer verwendet die Adresse der Weboberfläche |
| `HOST_DATA_ROOT` | leer / automatisch | Absoluter Host-Pfad; Compose bindet standardmäßig `./data` ein |
| `MC_PORT_MIN` / `MC_PORT_MAX` | `25565` / `25700` | Port-Bereich für neue Server |
| `PUBLIC_HOST` | `localhost` | Angezeigte Serveradresse |
| `JWT_SECRET` | leer | Secret für Sitzungstokens – leer lassen, dann erzeugt das Panel eines |
| `CURSEFORGE_API_KEY` | leer | CurseForge-Zugang (auch im Panel unter *Panel → CurseForge* setzbar) |
| `MC_IMAGE` | leer / automatisch | Optionales Image-Override; sonst passende Java-Version je Minecraft-Version |
| `POSTGRES_*` | `mcpanel` | Datenbankzugang |
| `TRUSTED_PROXIES` | leer | IP/CIDR eines vorgeschalteten Reverse-Proxys (kommagetrennt), damit Anmeldebremse und Protokoll die echte Client-Adresse sehen |

`JWT_SECRET` und `ADMIN_PASSWORD` sind bewusst leer vorgegeben: das Sitzungs-Geheimnis
erzeugt das Panel sonst selbst, und ohne Admin-Passwort führt der Assistent durch die
Einrichtung. Wer sie setzt, muss eigene Werte nehmen – die früheren Beispielwerte
erkennt das Backend und benutzt sie nicht: das Konto wird dann nicht angelegt und das
Geheimnis kommt wie ohne Angabe aus `data/.jwt-secret`. Beides steht als Warnung im
Protokoll, der Start läuft weiter.

Der CurseForge-Key lässt sich im laufenden Betrieb unter **Panel → Panel-Einstellungen**
eintragen; er wird dort direkt gegen die API geprüft und in der Datenbank abgelegt
(hat Vorrang vor der `.env`).

### KI-Assistent für Absturzprotokolle

Unter **Panel → Panel-Einstellungen → KI-Assistent** gibt es zwei Schnittstellen:

- **Anthropic (Claude)** – direkt über die Messages-API. Nötig sind nur ein API-Key aus
  der [Anthropic Console](https://console.anthropic.com) (`sk-ant-…`) und ein Modell
  (Vorgabe `claude-opus-5-5`; günstiger sind `claude-sonnet-5-5` und `claude-haiku-5-5`).
  Die Adresse bleibt leer, außer man schaltet einen eigenen Proxy dazwischen.
- **OpenAI-kompatibel** – ein beliebiger Dienst mit `chat/completions`-Schnittstelle:
  OpenRouter, OpenAI oder ein eigenes Ollama/vLLM im Netz. Nötig sind Adresse (endet auf
  `/v1`), Modellname und – außer bei lokalen Diensten – ein API-Key.
 Beim Speichern wird die Verbindung sofort getestet;
eine falsche Angabe wird nicht übernommen. Der Key wird nie an die Oberfläche
zurückgegeben.

Ist der Assistent eingerichtet, gibt es zwei Knöpfe **„KI fragen“**: im Absturz-Dialog
(der dann auch erscheint, wenn das Panel selbst keine Mod benennen kann) und in der
Konsole. Das Panel schickt die letzten 400 Protokollzeilen, die Modliste und die
Serverdaten (Loader, Version, Modpack) an den Dienst und zeigt die Antwort; nachhaken ist
im selben Dialog möglich. Der Assistent liest nur – abschalten oder starten bleibt ein
Klick des Nutzers. Fragen darf, wer die Konsole lesen darf; jede Anfrage steht im
Aktivitätsprotokoll. Bei Anthropic, OpenRouter und OpenAI verlassen die Protokolle damit das eigene
Netz – wer das nicht will, nimmt ein lokales Modell.

**Die Begleitfigur Kobi** sitzt als kleiner, animierter Roboter unten rechts auf jeder
Seite (schwebt, blinzelt, die Antenne leuchtet, wenn der Dienst bereit ist). Ein Klick
öffnet das Gespräch: Ist gerade ein Server geöffnet, redet Kobi **nur über diesen** –
derselbe geprüfte Server-Endpunkt wie der Dialog, der Zugriff wird bei jeder Frage frisch
geprüft. Ohne geöffneten Server beantwortet Kobi nur allgemeine Fragen; der globale
Endpunkt bekommt bewusst keine Serverdaten zu sehen, damit niemand über fremde Server
plaudern kann. Reparatur-Vorschläge erscheinen im Chat nur als Hinweis – freigeben kann
man sie weiterhin nur im Server-Dialog „KI fragen“.

### Mods und Plugins

Beides ist derselbe Vorgang – eine `.jar` in einem Verzeichnis, das der Server beim
Start einliest –, nur der Ordner und der Katalog unterscheiden sich. Welcher gilt,
hängt allein am Servertyp:

| Servertyp | Ordner | Katalog |
|---|---|---|
| Paper, Purpur, Spigot | `plugins/` | Modrinth `project_type:plugin`, CurseForge-Klasse *Bukkit Plugins* |
| Fabric, Forge, NeoForge, Quilt, Modpack | `mods/` | Modrinth `project_type:mod`, CurseForge-Klasse *Mods* |
| Vanilla | – | – |

Der Reiter heißt entsprechend *Plugins* oder *Mods* und fehlt bei Vanilla ganz; bei
Paper & Co. ist auch der Reiter *Modpack* ausgeblendet, weil eine Modpack-Installation
`mods/` anlegt und den Server auf den Typ `MODPACK` umstellt.

Das ist keine Kosmetik: Eine Datei im falschen Ordner wird kommentarlos ignoriert.
Ein Plugin in `mods/` fehlt im Spiel einfach, ohne dass irgendwo ein Fehler steht –
deshalb leitet das Panel den Ordner aus dem Servertyp ab, statt ihn raten zu lassen.

Deaktivieren benennt in `.jar.disabled` um, löscht also nichts. Nach dem Installieren
oder Umschalten ist ein Neustart nötig, damit der Server die Änderung liest.

**Updates einzelner Mods und Plugins.** Der Reiter erkennt jede installierte
Datei über ihre Prüfsumme bei **beiden Anbietern**: Modrinth über die
SHA-1-Prüfsumme, CurseForge über den eigenen Datei-Fingerprint (MurmurHash2,
nur mit hinterlegtem API-Key). Für jeden Treffer wird geprüft, ob eine neuere
Version existiert, die zur Minecraft-Version des Servers und – bei Mods – zum
Loader passt (Plugins werden ohne Loader-Filter geprüft). Ein grünes Badge
zeigt die Versionsänderung („Update: a → b“, CurseForge-Treffer stehen als
„CurseForge: a → b“); der Download-Knopf lädt die neue Datei herunter und
entfernt erst nach Erfolg die alte. Mehrere Updates lassen sich zusammen
einspielen („Alle aktualisieren“), die Liste auf „Nur Updates“ einschränken.
Erkannt werden nur Dateien, die einer der Anbieter kennt – von Hand abgelegte
Jars ohne Treffer bleiben unangetastet stehen, und die Prüfung ist lesend:
Sie ändert keinen Server, solange niemand „Aktualisieren“ drückt. Ist
CurseForge nicht erreichbar, erscheint ein Hinweis, die Modrinth-Treffer
werden trotzdem geliefert.

> Für Paper-Plugins sind Modrinth und Hangar die lebendigen Quellen; die
> CurseForge-Klasse *Bukkit Plugins* ist vergleichsweise alt. Hangar ist nicht
> angebunden – von dort geladene Jars lassen sich über den Dateimanager in
> `plugins/` ablegen.

### Client- und Serverpakete

Ein CurseForge-Modpack ist zunächst ein **Client**-Paket: seine `manifest.json`
listet auch reine Client-Mods wie Sodium, Iris oder OptiFine. Auf einem dedizierten
Server stürzen die beim Start ab, weil sie OpenGL/LWJGL erwarten
(`ClassNotFoundException: org.lwjgl.Version`).

Der Installer verwendet für eine CurseForge-Auswahl:

1. **Ein ausdrücklich zugeordnetes CurseForge-Serverpaket** (`serverPackFileId`
   oder `parentProjectFileId`). Ähnliche Dateinamen allein gelten nicht als Zuordnung.
2. **Das offizielle FTB-Servermanifest**, falls kein CurseForge-Serverpaket
   zugeordnet ist. FTB muss die ausgewählte CurseForge-Projekt-ID bestätigen.
   Pack-Version, Minecraft-Version und Loader müssen eindeutig passen. Dies
   funktioniert beispielsweise für FTB OceanBlock 2 direkt aus der CurseForge-Suche.
   Eine zusätzliche FTB-Anmeldung oder ein API-Schlüssel ist nicht nötig.
3. **Abbruch**, wenn keine eindeutige Serverquelle verfügbar ist oder deren Abruf
   fehlschlägt. Es wird weder eine andere Pack-Version noch ein CurseForge-Client-Paket
   als Ersatz installiert. Der bestehende Server bleibt bis zur vollständigen
   Vorbereitung des Pakets unverändert und läuft weiter.

FTB-Dateien mit `clientonly: true` werden nicht heruntergeladen. Alle übrigen
Dateien werden anhand ihrer offiziellen Größe und SHA-1-Prüfsumme geprüft. Den
Loader installiert der Minecraft-Container in der exakt angegebenen Version.
Quelle und FTB-Projekt-/Versions-ID stehen im Installationsprotokoll.

Bei Updates bleiben Welt und Spielerdaten erhalten; mit `keepConfig` zusätzlich
bestehende Konfigurationen. Vor dem Austausch wird standardmäßig ein Backup
angelegt. Die bestehende transaktionale Installation mit Rücknahme bei Fehlern
wird auch für FTB verwendet.

#### Wer sortiert die Client-Mods aus

| Quelle / Loader | Vorgehen |
|---|---|
| Modrinth (`.mrpack`) | Das Archiv markiert pro Datei, ob sie serverseitig läuft (`env.server`). Der Installer lädt Client-Only-Dateien gar nicht erst herunter und wertet `server-overrides/` aus. |
| Modrinth + **Fabric/Quilt** | Mods mit `"environment": "client"` bleiben **unangetastet** — der Loader überspringt sie selbst, und die Jars werden noch für die Abhängigkeitsauflösung anderer Mods gebraucht. Deaktiviert wird nur, was faktisch clientseitig ist, das aber nicht angibt (siehe unten). |
| Modrinth + **Forge/NeoForge** | Es gibt keine standardisierte Seiten-Angabe. Deshalb greift eine kurze Liste bekannter Renderer (Sodium, Iris, Oculus, Rubidium, Embeddium, OptiFine …), die serverseitig auf LWJGL zugreifen und den Start abbrechen. |

**Fabric/Quilt – falsch deklarierte Client-Mods.** Der Loader erkennt nicht, dass
eine als beidseitig deklarierte Mod nur wegen einer Client-Mod existiert. Sie
startet dann mit `Cannot load class … in environment type SERVER`. Zwei Regeln,
beide transitiv angewandt, fangen das ab:

1. Pflicht-Abhängigkeit (`depends`) auf eine Client-Mod → selbst clientseitig.
2. Mod-ID beginnt mit `<client-mod-id>_` oder `-` → Begleit-Mod desselben Projekts.

Gemessen an einem Pack mit 368 Mods traf das genau die zwei Dateien, die den Start
verhinderten (`colorwheel` über Regel 1, `colorwheel_patcher` über Regel 2) — keine
Fehltreffer.

**Forge/NeoForge – Abhängigkeitsschutz.** Vor dem Deaktivieren wird
`META-INF/mods.toml` bzw. `neoforge.mods.toml` aller Mods gelesen: Deklariert eine
bleibende Mod eine Abhängigkeit auf einen Kandidaten, bleibt dieser aktiv. Ihn zu
entfernen würde den Server genauso am Start hindern — nur mit einer anderen
Fehlermeldung.

Deaktivierte Mods werden **nicht gelöscht**, sondern in `.jar.disabled` umbenannt —
im Tab *Mods* lässt sich jede mit einem Klick wieder einschalten.

### Verzeichnisstruktur der Daten

```
$HOST_DATA_ROOT/
├── servers/<serverId>/     # /data des jeweiligen Minecraft-Containers
├── backups/<serverId>/     # backup-<zeitstempel>.zip (ältere: .tar.gz)
└── cache/modpacks/         # heruntergeladene Modpack-Archive
```

---

## SFTP-Dateiübertragungen

Im Server-Tab **Dateien → SFTP-Zugang** stehen Adresse, Port, Benutzername,
Serververzeichnis und SSH-Hostschlüssel. Die Anmeldung erfolgt mit dem normalen
**Benutzernamen oder der E-Mail-Adresse und dem Panel-Passwort**. Ist die
Zwei-Faktor-Anmeldung aktiv, wird der sechsstellige Code direkt an das Passwort
angehängt (`meinpasswort123456`). Das Passwort wird
im Client eingegeben und steht weder im Panel-Fenster noch in der Verbindungs-URL.

**SFTP-Client öffnen** verwendet eine `sftp://`-Adresse. Das Betriebssystem muss einen
Client wie WinSCP dafür registriert haben. Alternativ die angezeigten Daten in
FileZilla oder WinSCP eintragen. Die virtuelle Wurzel zeigt Server-IDs; das Fenster
öffnet direkt das Verzeichnis des ausgewählten Servers. Mit **Aktualisieren** werden
extern übertragene Dateien im Dateibrowser sichtbar.

Compose veröffentlicht standardmäßig **2222/TCP** am Backend. Im Unraid-Template ist
derselbe Port vorgesehen. Bei einem bestehenden Unraid-Container beim Aktualisieren
die zusätzliche Portzuordnung `2222:2222/TCP` ergänzen. Wird der öffentliche Port
anders gewählt, `SFTP_PUBLIC_PORT` entsprechend setzen. Ein HTTP-Reverse-Proxy leitet
SFTP nicht weiter: den SFTP-Port passend zum gewünschten Zugriff erreichbar machen.

Unter **Panel-Einstellungen → Panel-Adresse → Externe Panel-URL** kann ein Administrator
die Standardadresse speichern, z. B. `https://panel.example.de`. Der SFTP-Dialog und
die Client-Verknüpfung verwenden dann `panel.example.de` statt einer lokalen IP aus
`SFTP_HOST`. HTTPS-Port und URL-Pfad werden nicht übernommen; der SFTP-Port bleibt
`SFTP_PUBLIC_PORT`. Die Domain muss auch zum SFTP-Host führen. Die Änderung gilt
sofort ohne Neustart. Ein leeres Feld stellt den bisherigen Rückfall auf `SFTP_HOST`
beziehungsweise die Browseradresse wieder her. Die Minecraft-Spieleradresse bleibt separat.

Die Dateirechte aus dem Panel gelten auch über SFTP. Mitglieder mit `files.read`
können nur lesen; `files.write` erlaubt Upload, Umbenennen und Löschen. Änderungen
an Mitgliedschaften, deaktivierte Konten und Passwortwechsel werden auch bei offenen
Verbindungen berücksichtigt. Shell, Befehle, Portweiterleitung und Symlinks bleiben
gesperrt; Panel-Datenbank, Backups und andere interne Verzeichnisse werden nicht
angeboten. Der private Hostschlüssel liegt dauerhaft unter `/data/.sftp-host-key`.
Beim ersten Verbinden den im Fenster angezeigten SHA256-Fingerabdruck vergleichen.

Uploads über SFTP und den Dateimanager laufen in eine temporäre Datei, ohne die
Serversperre zu halten – ein großer Upload blockiert also weder Sicherungen noch
Neustarts. Erst das Ersetzen der Zieldatei geschieht unter der Sperre; läuft gerade eine
Wiederherstellung oder ein Modpack-Update, wartet der Upload kurz darauf. Temporäre
Upload-Dateien landen nie in einer Sicherung. Die Zieldatei wird erst bei erfolgreichem
Abschluss ersetzt. Abbrüche und
überschrittene Speicherkontingente erhalten die vorherige Datei. Nach fünf Minuten
ohne SFTP-Anfragen wird die Verbindung geschlossen. UNIX-Eigentümer und Zugriffsrechte
werden nicht durch Client-Attribute geändert; neue Dateien erben den Ordnerbesitzer,
beim Ersetzen bleiben die bisherigen Dateirechte erhalten.

Der zusätzliche Protokolltest nutzt echte lokale SSH/SFTP-Verbindungen, temporäre
Verzeichnisse und eine gemockte Datenbank, ohne bestehende Dienste anzusprechen:

```sh
cd backend
AUDIT_SFTP_TESTS=1 npx vitest run audit/sftp.test.ts
```

## Entwicklung

```bash
# Datenbank aus dem Stack nutzen
docker compose up -d db

# Backend
cd backend
npm install
npx prisma generate
DATABASE_URL=postgresql://mcpanel:mcpanel@localhost:5432/mcpanel \
JWT_SECRET=dev DATA_ROOT=./data HOST_DATA_ROOT=$(pwd)/data \
npm run dev

# Frontend (proxyt /api und /socket.io auf Port 3000)
cd frontend
npm install
npm run dev
```

Für den Datenbankzugriff von außen den Port in `docker-compose.yml` bei `db` freigeben.

Schema-Änderungen: `prisma/schema.prisma` bearbeiten, dann `npx prisma db push`.
Der Container macht das beim Start automatisch.

---

## App auf dem Handy (PWA)

Das Panel ist eine installierbare Web-App: Manifest, Icons und ein Service Worker
sind eingebaut, das Layout skaliert bis auf Handybreite herunter (Tabs scrollen
horizontal, Tabellen blenden Nebenspalten aus, Touch-Ziele sind groß genug).

**Installieren:** Panel im mobilen Browser öffnen → Menü → *„Zum Startbildschirm
hinzufügen"* / *„App installieren"*. Die App startet dann ohne Browserleisten
(Standalone) mit dem Grasblock-Icon.

**Wichtig fürs Handy:**

1. `PUBLIC_HOST` in der `.env` auf die LAN-IP oder den Hostnamen des Servers
   setzen (z. B. `192.168.1.50`), sonst zeigt das Panel `localhost`-Adressen an,
   mit denen das Handy nichts anfangen kann. Aufrufen dann über
   `http://<diese-IP>:8080`.
2. Der **Service Worker** (Offline-Hülle, echter Install-Prompt in Chrome) läuft
   aus Browser-Sicherheitsgründen nur über **HTTPS** oder `localhost`. Über eine
   nackte LAN-IP funktioniert die App vollständig und „Zum Startbildschirm" gibt
   es trotzdem – nur der Offline-Cache bleibt aus. Für die volle PWA einen
   Reverse-Proxy mit Zertifikat davorschalten – Anleitung für Caddy, nginx,
   Unraid und Tailscale in [docs/HTTPS.md](docs/HTTPS.md).

**Mobil-Layout prüfen:** [scripts/mobile-sim.sh](scripts/mobile-sim.sh) startet einen
headless Edge als iPhone (375×812, DPR 3, Touch), meldet sich an, legt Screenshots
aller Kernseiten ab und misst dabei, **welches Element** breiter als der Viewport
ist. Ein sauberer Lauf meldet `scrollW: 375` und `bad: []`.

Der Service Worker cacht nur die App-Hülle und die gehashten Assets —
`/api` und `/socket.io` werden **nie** gecacht, Serverstatus ist immer live.
Die Icons entstehen aus [gen-icons.mjs](frontend/scripts/gen-icons.mjs)
(pures Node, ohne Abhängigkeiten): `node scripts/gen-icons.mjs` im
`frontend/`-Ordner erzeugt sie neu.

## Technisches

**Backend** – Node 22, TypeScript, Fastify, Prisma/PostgreSQL, Socket.IO, Dockerode.

- Konsole: Docker-Log-Stream wird pro Server einmal geöffnet und an alle Zuschauer verteilt.
- Befehle laufen über einen eigenen RCON-Client (Source-RCON-Protokoll), mit `stdin` als Fallback.
- `server.properties` verwaltet das Panel selbst – das Image bekommt
  `OVERRIDE_SERVER_PROPERTIES=false`, damit Änderungen einen Neustart überleben.
- Änderungen an RAM, Version, Typ oder Umgebung setzen den Container neu auf;
  das Datenverzeichnis bleibt dabei unangetastet. Weicht ein **gestoppter**
  Container von den gespeicherten Einstellungen ab, wird er beim nächsten Start
  automatisch neu aufgesetzt – ein laufender Server bleibt unangetastet.
- **Die Java-Version wird aus der Minecraft-Version abgeleitet**, nicht pauschal
  `latest` genommen. Mojang bindet jede Ausgabe an eine JVM-Generation, und Mods
  brechen auf zu neuen JVMs — ein 1.20.1-Pack auf Java 25 stirbt zum Beispiel im
  nativen Code des Spark-Profilers (`SIGSEGV` in `libasyncProfiler.so`).

  | Minecraft | Image |
  |---|---|
  | ≤ 1.16.5 | `itzg/minecraft-server:java8` |
  | 1.17 – 1.20.4 | `…:java17` |
  | 1.20.5 und neuer | `…:java21` |

  Überschreiben geht pro Server über die Umgebungsvariable `MC_IMAGE`
  (Tab *Einstellungen*) oder global über `MC_IMAGE` in der `.env`. Setzen darf sie
  nur ein Administrator: mit einem frei gewählten Abbild lässt sich über das Panel
  jeder beliebige Container auf dem Host starten – das ist eine andere Größenordnung
  als „mehr Arbeitsspeicher für meinen Server“.

- Der eingestellte Java-Heap ist das **Maximum**. Java startet standardmäßig mit
  höchstens 2 GB (`INIT_MEMORY`) und wächst bis zum Maximum (`MAX_MEMORY`).
  Eigene Werte in den Umgebungsvariablen bleiben erhalten; bei kleinerem Maximum
  wird auch der automatische Startwert entsprechend begrenzt. Das ist kein
  Versprechen für den tatsächlichen Verbrauch: große Modpacks benötigen schon
  beim Laden mehr Speicher. Die Aikar-Flags sind standardmäßig nur für
  Paper/Purpur/Spigot aktiv, nicht für Modpacks oder andere Loader. Insbesondere
  wird nicht mehr pauschal der gesamte maximale Heap beim Start vorbelegt.
  Bestehende Server übernehmen die neuen Standardwerte beim nächsten Neustart
  im Panel. Eigene `INIT_MEMORY`-, `JVM_OPTS`- oder Flag-Vorgaben müssen bei Bedarf
  separat angepasst werden.

- Das Container-Limit liegt bewusst über dem Java-Heap: `+50 %`, mindestens 1 GB,
  höchstens 4 GB. Metaspace, Code-Cache, GC-Strukturen, Thread-Stacks und Direct
  Buffers brauchen Platz — bei einem Modpack mit ~400 Mods und 8 GB Heap wurden
  9,58 GB anonymer Speicher gemessen. Das Limit ist eine Obergrenze, keine
  Reservierung: großzügig zu rechnen kostet nichts, zu knapp killt Docker den
  Server mitten im Spiel. Die Anzeige „Arbeitsspeicher" bezieht sich auf dieses Limit.
  Der angezeigte Verbrauch zieht wie `docker stats` den inaktiven Dateicache ab
  (`total_inactive_file` bei cgroup v1, `inactive_file` bei cgroup v2). Er enthält
  weiterhin den Java-Heap und zusätzlichen Prozessspeicher, ist also keine
  Messung der aktuell verwendeten Java-Objekte.

  | Java-Heap | Container-Limit |
  |---|---|
  | 2 GB | 3 GB |
  | 4 GB | 6 GB |
  | 8 GB | 12 GB |
  | 16 GB | 20 GB |
- Lang laufende Aktionen (Modpack-Installation, Backups) laufen als Task mit
  Fortschritt und Protokoll, live per WebSocket.
- Das Sitzungs-Geheimnis kommt aus der Umgebung, sonst aus `data/.jwt-secret`, sonst wird
  eines erzeugt und dort abgelegt. So läuft `docker compose up` ohne Vorbereitung, und die
  Anmeldungen überleben trotzdem einen Neustart – ein bei jedem Start neu gewürfeltes
  Geheimnis würde alle Sitzungen ungültig machen.
- Den Host-Pfad des Datenverzeichnisses liest das Panel beim Start aus den Mounts seines
  **eigenen** Containers (`docker inspect` auf sich selbst). Sonst müsste man ihn doppelt
  angeben – einmal als Volume, einmal als `HOST_DATA_ROOT` – und ein Tippfehler fällt erst
  auf, wenn der erste Minecraft-Server mit leerem Verzeichnis startet. Eine gesetzte
  Umgebungsvariable hat weiterhin Vorrang.
- Das Alles-in-einem-Abbild kommt ohne Prozess-Supervisor aus: drei Dienste, feste
  Startreihenfolge, und fällt einer aus, endet der Container – den Neustart übernimmt
  Docker beziehungsweise Unraid. Halb laufende Container sind schwerer zu erkennen als
  abgestürzte.
- `/api/health` fragt auch die Datenbank an, nicht nur den eigenen Prozess. An dieser
  Antwort hängen der Healthcheck des Abbilds und die Startreihenfolge im Container –
  ein Backend, das läuft, aber seine Datenbank nicht mehr erreicht, würde sonst als
  gesund gelten, und es fällt erst auf, wenn jemand das Panel aufruft.
- Das Backup-Speicherziel steht in der `Setting`-Tabelle, nicht in der Umgebung – es soll
  ohne Neustart des Stacks umstellbar sein. Das Kopieren läuft als Schritt des Backup-Tasks
  (sichtbar als „Zweitkopie wird geschrieben“) und darf scheitern, ohne die Sicherung zu
  entwerten – die Hauptkopie liegt dann bereits vollständig auf der Platte, und die
  Meldung sagt, dass die Zweitkopie fehlt.
  - **S3** läuft über `@aws-sdk/lib-storage` mit 64-MB-Teilen; bei 10.000 erlaubten Teilen
    reicht das für 640 GB je Archiv. Beim Zurückholen lädt das Panel in eine temporäre
    Datei und räumt sie nach dem Streamen wieder weg.
  - **Samba** wird zur Laufzeit als CIFS-Mount unter `/mnt/backup-target` eingehängt; danach
    ist die Freigabe ein normaler Ordner und das Kopieren erledigt der Kernel. Nach einem
    Neustart des Backends hängt sich die Freigabe selbst wieder ein.
    Dafür stehen in der `docker-compose.yml` beim Backend `cap_add: [SYS_ADMIN,
    DAC_READ_SEARCH]` und `security_opt: ["apparmor:unconfined"]`. Wer Samba nicht braucht,
    kann beide Zeilen streichen – S3 und der übrige Betrieb laufen ohne. Gemessen am
    Docker-Socket, der ohnehin root-gleiche Rechte auf dem Host gibt, kommt dadurch kein
    zusätzliches Risiko hinzu.
  - Geprüft wird an einem zweiten Einhängepunkt (`/mnt/backup-probe`): ein Probelauf mit
    fremden Zugangsdaten darf die laufende Einbindung nicht ersetzen, sonst schriebe das
    Panel danach auf eine Freigabe, die nie gespeichert wurde.
  - Ob etwas eingehängt ist, wird aus `/proc/mounts` gelesen, nicht aus der Ausgabe von
    `mount`: im Container gibt es keine `/etc/mtab`, busybox' `mount` gibt dann nichts aus –
    und jede Einbindung würde sich auf die vorige stapeln, bis der Punkt als belegt gilt.
  - **WebDAV** spricht reines HTTP (`services/webdav.ts`, ohne Zusatzpaket) und braucht keine
    zusätzlichen Container-Rechte. Hochgeladen wird unter einem Zwischennamen
    (`mcpanel-upload-….tmp`) und erst danach per `MOVE` umbenannt – ein abgebrochener Upload
    hinterlässt nie eine halbe Sicherung unter dem echten Namen. Weiterleitungen werden nicht
    verfolgt, damit die Anmeldung nicht an einen anderen Host geht; aus demselben Grund gilt
    ein gespeichertes Kennwort nur für den Server (Schema, Host, Port), für den es
    eingetragen wurde. Der Verbindungstest legt den Ordner bei Bedarf an, schreibt eine
    Probedatei und liest den freien Platz (`quota-available-bytes`), sofern der Server ihn
    nennt. Zertifikate werden normal geprüft; im Heimnetz geht notfalls `http://`.
  - S3-Fehler werden übersetzt: `HeadBucket` antwortet ohne Rumpf, das SDK meldet sonst nur
    „UnknownError“, obwohl der Status-Code (403 / 404 / 301) die Ursache genau benennt.
- Der Benachrichtigungs-Wächter pollt alle Server im 20-Sekunden-Takt, unabhängig davon,
  ob jemand im Panel zuschaut – die Status-Abfrage der Oberfläche läuft nur bei geöffnetem
  Tab und würde einen nächtlichen Absturz verschlafen. Ein Stopp über das Panel setzt in
  `docker.ts` eine Markierung, damit ein per SIGKILL beendeter Container nicht als Absturz
  gilt (gleicher Exit-Code); sobald der Server wieder läuft, fällt die Markierung weg.
  Je Kanal, Ereignis und Server gehen höchstens 3 Nachrichten pro 10 Minuten raus – eine
  Absturzschleife erzeugt sonst hundert Discord-Nachrichten; unterdrückte werden gezählt
  und in der nächsten Meldung erwähnt.
- Der Cron-Auswerter für Automatisierungen ist selbst geschrieben
  ([cron.ts](backend/src/services/cron.ts)) — 5 Felder, `*`, Listen, Bereiche und
  Schrittweiten, Vixie-Semantik bei Tag/Wochentag; `7` steht wie `0` für Sonntag, auch
  am Ende eines Bereichs (`5-7` = Freitag bis Sonntag). Ein Timer prüft alle 20 Sekunden,
  merkt sich die zuletzt ausgeführte Minute pro Regel und feuert deshalb höchstens
  einmal pro Minute. „Nach Absturz“ vergleicht den Containerstatus mit dem letzten
  Durchlauf; ein Stopp über das Panel zählt nicht als Absturz.

**Frontend** – React 18, Vite, TailwindCSS, TanStack Query, Socket.IO-Client.

Die Optik folgt einem Entwurf aus Claude Design (`MCPanel.dc.html`). Jede Fläche
besteht aus zwei Lagen: einem erhabenen Steinrahmen (`.mc-frame`) und einer
vertieften Innenfläche (`.mc-frame-inner`) — der Inventar-Look von Minecraft.
Dazu Pixel-Schrift für Überschriften (Press Start 2P / Silkscreen), Monospace für
Messwerte, Grasnarbe als Zierleiste und vertiefte Schienen (`.mc-well`) für
Eingaben, Diagramme und Fortschrittsbalken.

Wiederverwendbare Bausteine liegen in [pixel.tsx](frontend/src/components/pixel.tsx):
Blocksymbole, Balkendiagramme, Fortschrittsschienen, Pixelköpfe, Ladeplatzhalter
und die Hooks `useHistory` (gleitender Messwertverlauf) und `useCountUp`.
Die Farb- und Schattenwerte stehen zentral in
[tailwind.config.js](frontend/tailwind.config.js), die Klassen in
[index.css](frontend/src/index.css) — Änderungen dort schlagen auf alle Seiten durch.

**Sicherheit**
- Passwörter mit bcrypt gehasht, Sitzungen über JWT
- Die Anmeldung ist mengenbegrenzt: nach zu vielen Fehlversuchen in kurzer Folge weist
  sie weitere Versuche eine Weile ab – ein bcrypt-Hash ist sonst nur so gut wie das
  Tempo, mit dem jemand raten darf
- Rechteprüfung serverseitig bei jedem Zugriff, auch auf dem WebSocket
- Dateimanager mit Schutz gegen Pfad-Traversal, Modpack-Entpacker gegen Zip-Slip
- Das Backend braucht Zugriff auf den Docker-Socket – das entspricht Root-Rechten
  auf dem Host. Nur auf Maschinen betreiben, denen du vertraust.

---

## Wenn niemand mehr hineinkommt

Die Anmeldung ist die einzige Tür, und ein Passwort lässt sich nur im Panel ändern.
Für den Fall gibt es Wartungsbefehle direkt im Container:

```bash
docker exec mcpanel node dist/cli.js benutzer
docker exec mcpanel node dist/cli.js passwort felix neuespasswort
```

Weiter gibt es `admin <Konto>` (macht ein Konto zum Administrator),
`aktivieren <Konto>` (hebt eine Deaktivierung auf) und `zweifaktor-aus <Konto>`
(schaltet die Zwei-Faktor-Anmeldung ab, wenn das Handy weg ist und kein anderer
Administrator mehr hineinkommt). Im Compose-Stack heißt der
Container `mcpanel-backend-1`.

Meldet das Panel beim Anmelden „Benutzername oder Passwort falsch“, ist genau das
gemeint. Steht dort „Sitzung abgelaufen“, war das Token ungültig – dann genügt eine
neue Anmeldung. Beschwert es sich über zu viele Versuche, greift die Mengenbegrenzung
der Anmeldung; die gibt nach kurzer Wartezeit von selbst wieder frei, das Konto bleibt
unangetastet.

---

## Die Panel-Datenbank sichern

Die Sicherungen aus dem Tab *Backups* enthalten Welt, Mods und Konfiguration
eines Servers – **nicht** aber das, was das Panel selbst weiß: Konten und Passwort-Hashes,
die vergebenen Rechte, RCON-Passwörter, Automatisierungen, Benachrichtigungskanäle und
die Zugangsdaten der Zweitablage. Das alles steht in PostgreSQL, und zwei Gelegenheiten
machen dafür eine eigene Sicherung nötig:

- Wechselt die PostgreSQL-Hauptversion, bricht das Startskript des Alles-in-einem-Abbilds
  ab und verlangt genau das – das vorhandene Datenverzeichnis kommt mit dem neuen Server
  nicht mehr hoch (siehe [Updates](#updates)).
- Jeder Start läuft durch `prisma db push`. Das gleicht das Schema ohne Rückfrage an;
  eine Änderung, die eine Spalte fallen lässt, nimmt deren Inhalt mit.

Dafür gibt es zwei weitere Wartungsbefehle:

```bash
# Sicherung ins Datenverzeichnis: /data/backups/panel/panel-<Zeitstempel>.dump
docker exec mcpanel node dist/cli.js sicherung

# oder an einen selbst gewählten Ort
docker exec mcpanel node dist/cli.js sicherung /data/backups/vor-dem-update.dump

# Zurückspielen – ersetzt den gesamten Inhalt, deshalb nur mit --ja
docker exec mcpanel node dist/cli.js einspielen /data/backups/vor-dem-update.dump --ja
```

Die Datei entsteht mit `pg_dump` im Eigenformat. Sie liegt anschließend auf derselben
Platte wie alles andere und nützt dort bei einem Plattenausfall nichts – also
mitnehmen, wohin auch die Server-Sicherungen gehen. Weil Passwort-Hashes und
RCON-Passwörter darin stehen, gehört sie nicht in eine offene Freigabe.

Beim Einspielen sollte das Panel möglichst nichts zu tun haben: laufende Verbindungen
halten Sperren auf den Tabellen, und der Vorgang wartet dann darauf. Danach den
Container neu starten, damit nichts mehr auf dem alten Stand weiterarbeitet.

Im Compose-Stack läuft die Datenbank in einem eigenen Container, und im Backend-Abbild
sind die PostgreSQL-Werkzeuge nicht enthalten. Dort geht es direkt über `db`:

```bash
docker compose exec -T db pg_dump -U mcpanel -Fc mcpanel > panel.dump
docker compose exec -T db pg_restore -U mcpanel -d mcpanel --clean --if-exists < panel.dump
```

---

## Wenn ein Server nicht installiert

Bleibt der Installer beim Herunterladen hängen (`SocketTimeoutException`, „Downloading
minecraft server failed“), liegt es fast immer am Netz des Docker-Hosts, nicht am Panel.
Zwei Prüfungen grenzen es ein:

```bash
docker run --rm --network mcpanel_mcpanel alpine sh -c "getent ahostsv4 piston-data.mojang.com; wget -q -T 30 -O /dev/null https://piston-data.mojang.com/v1/objects/59353fb40c36d304f2035d51e7d6e6baa98dc05c/server.jar && echo OK || echo FEHLER"
```

Kommt `OK`, war die Störung vorübergehend – Server einfach noch einmal starten, der
Installer läuft dann erneut. Kommt `FEHLER` oder eine unerwartete IP-Adresse, filtert
vermutlich der Namensserver des Hosts. Auf Heimservern läuft dort oft Pi-hole oder
AdGuard, und die Container erben diesen Resolver. Abhilfe schafft `MC_DNS`:

```bash
MC_DNS=1.1.1.1,9.9.9.9
```

In Unraid steht das Feld unter *Show more settings* als **DNS für Minecraft-Server**.
Die Angabe gilt nur für die Minecraft-Container, nicht für das Panel selbst; bestehende
Server werden beim nächsten Start mit der neuen Einstellung neu aufgesetzt.

---

## Bekannte Grenzen

- Nodes (weitere Docker-Hosts, siehe [docs/NODES.md](docs/NODES.md)) werden vom Panel
  gesteuert, sind aber kein Cluster: ein Server läuft immer auf genau einer Node, der
  Umzug ist ein bewusster Schritt mit kurzer Auszeit, und Dateizugriffe des Panels auf
  entfernte Server gehen über die Leitung zur Node.
- Manche CurseForge-Autoren verbieten API-Downloads. Das Panel versucht die CDN-URL
  als Ausweichweg; klappt das nicht, meldet es die betroffene Datei im Protokoll und
  du legst sie über den Dateimanager selbst ab.
- Server müssen für Spieler von außen erreichbar sein – Portfreigaben im Router bzw.
  in der Firewall sind Handarbeit.
- Kein HTTPS im Stack. Für den Betrieb im Internet einen Reverse-Proxy
  (Caddy, Traefik, nginx) mit Zertifikat davorsetzen – Schritt-für-Schritt in
  [docs/HTTPS.md](docs/HTTPS.md). Push-Benachrichtigungen und der Offline-Cache
  der App brauchen zwingend HTTPS.
- **Ein aus dem Internet erreichbares Panel ist ein Panel am Docker-Socket.** Wer die
  Anmeldung überwindet, kann Container anlegen und damit auf dem Host tun, was er will –
  ein Zertifikat schützt die Leitung, nicht die Tür. Für den Zugriff von unterwegs ist
  ein VPN (WireGuard, Tailscale) einer Portfreigabe im Router deshalb klar vorzuziehen:
  dann ist das Panel nur für Geräte sichtbar, die schon im eigenen Netz sind, und die
  Anmeldung ist die zweite Hürde statt der einzigen.

---

## Lizenz

MIT – siehe [LICENSE](LICENSE). Benutzen, ändern und weitergeben ist erlaubt;
Gewährleistung gibt es keine.


### Bestehenden Server als ZIP importieren

Administratoren können unter **Serverübersicht → ZIP importieren** einen neuen
Server aus einem vollständigen Serververzeichnis anlegen. Der Quellserver sollte
beim Erstellen des ZIPs gestoppt sein. `server.properties` muss direkt im ZIP oder
in einem eindeutigen übergeordneten Serverordner liegen. Welten, Mod-/Plugin-Dateien,
Konfiguration und Spielerlisten werden übernommen. Vorhandene Panel-Server werden
nicht überschrieben.

Die bisherige Minecraft-Version, der Servertyp und bei Mod-Loadern die genaue
Loader-Version müssen angegeben werden. Port, Bind-Adresse und RCON werden an
das Panel angepasst. Alte Startskripte und `user_jvm_args.txt` werden in einen
Ordner `import-startdateien-*` verschoben und bleiben dort erhalten. Der Container
übernimmt den Start. Ein automatischer Start mit Bereitschaftsprüfung ist optional;
bei einem Startfehler bleiben die importierten Daten zur Korrektur erhalten.

Grenzen: 4 GiB ZIP, 64 GiB entpackte Daten, 100.000 Archiveinträge sowie verfügbarer
Speicherplatz. Ein externer Reverse-Proxy muss entsprechend große Uploads zulassen.
ZIP64 und große einzelne Dateien werden dateiweise verarbeitet. Pfadausbrüche,
Symlinks, verschlüsselte Archive, doppelte Pfade und falsche CRC-Prüfsummen werden
abgewiesen. Fortschritt und Fehler stehen im Importdialog und der Serverübersicht.

Besitzer und Mitglieder mit dem Recht **Server neu installieren** können unter **Neuinstallation → ZIP importieren** ihren zugewiesenen Server aus einem ZIP ersetzen. Vorher wird ein Sicherheitsbackup angelegt. Besitzer, Zugriffsrechte und Kontingente bleiben unverändert; das Anlegen zusätzlicher Server bleibt Administratoren vorbehalten.
