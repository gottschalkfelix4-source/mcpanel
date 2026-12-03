import { withServerOperation } from './operations.js';
import os from 'node:os';
import { conflict } from '../lib/errors.js';
import Docker from 'dockerode';
import type { Container, ContainerInfo } from 'dockerode';
import type { Server } from '@prisma/client';
import { config, serverHostDir } from '../config.js';
import { containerIcon, containerNames } from './containerPresentation.js';
import { defaultInitialMemory, memoryWorkingSet, parseMemoryMb, type DockerMemoryStats } from './memory.js';
import { StringDecoder } from 'node:string_decoder';
import { connectPanelToNetwork } from './dockerNetwork.js';
import { setServerNetwork } from '../lib/network.js';
import { serverLoader } from './content.js';
import { hasFatalServerLog } from './serverLog.js';
import { nodeIdOf, serverNodeLocation } from '../lib/serverLocation.js';
import { isNodeReady, nodeDocker } from './nodeClients.js';
import { dockerPortKeys, extraPortsOf } from '../lib/serverPorts.js';

export const docker = new Docker({
  socketPath: process.env.DOCKER_SOCKET ?? '/var/run/docker.sock',
});

/**
 * Docker-Daemon, auf dem der Container eines Servers lebt: der lokale oder
 * der einer Node (über den Tunnel). Maßgeblich ist die Standort-Registry,
 * nicht ein Feld am übergebenen Objekt – Teilobjekte aus `select`-Abfragen
 * sollen nie versehentlich lokal landen.
 */
export function dockerFor(server: Pick<Server, 'id'>): Docker {
  const nodeId = nodeIdOf(server.id);
  return nodeId ? nodeDocker(nodeId) : docker;
}

/** Läuft der Server auf einer Node statt auf dem Hauptserver? */
export const isRemoteServer = (server: Pick<Server, 'id'>) => nodeIdOf(server.id) !== null;

/**
 * `unreachable`: der Server liegt auf einer Node, zu der gerade keine
 * Verbindung besteht. Über seinen tatsächlichen Zustand ist nichts bekannt.
 */
export type PowerState = 'running' | 'starting' | 'stopped' | 'missing' | 'error' | 'unreachable';

export const LABEL_SERVER = 'mcpanel.server';

/**
 * Wird gerufen, bevor ein Container absichtlich anhält. Der Benachrichtigungs-
 * Wächter unterscheidet daran einen geplanten Stopp von einem Absturz – ein
 * per SIGKILL beendeter Container hinterlässt sonst denselben Exit-Code wie
 * ein echter Crash. Als Rückruf gelöst, damit docker.ts nichts importieren
 * muss (sonst entstünde ein Ringschluss mit notify.ts).
 */
let plannedStopHook: ((serverId: string) => void) | null = null;
const plannedStops = new Map<string, number>();
export function wasPlannedStop(id: string): boolean {
  return Date.now() - (plannedStops.get(id) ?? 0) < 180_000;
}

/**
 * Ging dieser Lauf durch einen Stopp/Kill des Panels zu Ende? Anders als
 * `wasPlannedStop` gilt das dauerhaft für den beendeten Lauf – ein per Kill
 * beendeter Server (Exitcode 137) bleibt „gestoppt“ statt nach drei Minuten
 * als Fehler zu erscheinen.
 */
function endedByPanel(id: string, finishedAt: string | undefined, startedAt?: string): boolean {
  const planned = plannedStops.get(id);
  if (!planned) return false;
  // Der Stopp gehört zu einem früheren Lauf: der Server wurde danach außerhalb
  // des Panels gestartet (Unraid, docker start) – ein Absturz dieses Laufs ist
  // einer und darf nicht als „gestoppt“ durchgehen.
  const started = Date.parse(startedAt ?? '');
  if (Number.isFinite(started) && started > planned + 5000) return false;
  const finished = Date.parse(finishedAt ?? '');
  return !Number.isFinite(finished) || finished >= planned - 5000;
}

export function onPlannedStop(fn: (serverId: string) => void): void {
  plannedStopHook = fn;
}

/**
 * Läuft vor jedem Start, bevor der Container geprüft wird: erkennt Zusatzports
 * (Sprachchat & Co.) und meldet nach dem Start, dass die Router-Freigaben
 * abzugleichen sind. Rückrufe statt Importe – die Dienste dahinter brauchen
 * Datenbank und Dateisystem, docker.ts soll davon frei bleiben.
 */
type StartHooks = {
  /**
   * Muss vor dem Start gelingen (sonst kein Start): beendet den Standby und
   * gibt den Spielport frei, den sein Platzhalter belegt.
   */
  prepare?: (server: Server) => Promise<void>;
  before?: (server: Server) => Promise<void>;
  after?: (server: Server) => void;
  /**
   * Ein Zusatzport ist auf dem Host schon belegt (z. B. Dynmap 8123 neben
   * Home Assistant). Liefert `true`, wenn ein anderer Port vergeben wurde.
   */
  portBusy?: (server: Server, hostPort: number) => Promise<boolean>;
};
let startHooks: StartHooks = {};
export function onServerStart(hooks: StartHooks): void {
  startHooks = hooks;
}

function announcePlannedStop(serverId: string): void {
  plannedStops.set(serverId, Date.now());
  plannedStopHook?.(serverId);
}

/**
 * Neuestes Java, das wir kennen. Gilt für alles, was sich keiner Ausgabe
 * zuordnen lässt – „LATEST", Schnappschüsse (`26w14a`) und Versionsnamen, die
 * es zur Bauzeit noch nicht gab. Zu alt zu raten ist hier der teurere Fehler:
 * eine zu neue JVM liest alte Klassendateien, umgekehrt bricht der Start mit
 * `UnsupportedClassVersionError` ab, bevor irgendetwas passiert.
 */
const NEUESTES_JAVA = 'java25';

/**
 * Passende Java-Version zur Minecraft-Version.
 *
 * Mojang bindet jede Ausgabe an eine JVM-Generation, und Mods brechen auf zu
 * neuen JVMs: ein 1.20.1-Pack auf Java 25 stirbt zum Beispiel im nativen Code
 * des Spark-Profilers. Deshalb wählen wir das Image nicht pauschal als
 * "latest", sondern anhand der Version.
 *
 * Die Zuordnung stammt aus `javaVersion.majorVersion` im Versionsmanifest von
 * Mojang: ≤1.16 → 8, 1.17–1.20.4 → 17, 1.20.5–1.21.x → 21. Seit 2026 zählt
 * Mojang nach Jahr (26.1, 26.2, 26.3 …) statt nach `1.x`, und diese Ausgaben
 * verlangen Java 25.
 */
export function javaTagForVersion(mcVersion: string): string {
  const match = mcVersion.match(/^(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!match) return NEUESTES_JAVA; // LATEST, Schnappschüsse, Unbekanntes

  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3] ?? 0);

  // Jahreszählung ab 26.x – und alles, was danach kommt.
  if (major !== 1) return NEUESTES_JAVA;

  if (minor <= 16) return 'java8';
  if (minor <= 19) return 'java17';
  if (minor === 20) return patch >= 5 ? 'java21' : 'java17';
  return 'java21';
}

/**
 * Schlüssel aus extraEnv, die nicht den Minecraft-Server konfigurieren,
 * sondern bestimmen, was überhaupt ausgeführt wird: MC_IMAGE tauscht das
 * Abbild aus, die JVM-Schalter und EXTRA_ARGS hängen sich an die Kommandozeile
 * (etwa -javaagent) und UID/GID entscheiden, als wer der Prozess in das
 * eingehängte Datenverzeichnis schreibt. Deshalb sind sie Administratoren
 * vorbehalten – das Recht "Servereinstellungen" verspricht das nicht.
 */
export const PROTECTED_ENV_KEYS = [
  'MC_IMAGE',
  'JVM_OPTS',
  'JVM_XX_OPTS',
  'JVM_DD_OPTS',
  'EXTRA_ARGS',
  'UID',
  'GID',
  'MEMORY',
  'MAX_MEMORY',
  'INIT_MEMORY',
  'SERVER_PORT',
  'RCON_PORT',
  'RCON_PASSWORD',
  'ENABLE_RCON',
  // Die JVM liest diese Variablen selbst – gleiche Wirkung wie JVM_OPTS.
  'JAVA_TOOL_OPTIONS',
  '_JAVA_OPTIONS',
  'JDK_JAVA_OPTIONS',
  // Fremdes Server-Jar bzw. Befehle, die das Abbild von sich aus ausführt.
  'CUSTOM_SERVER',
  'CUSTOM_JAR_EXEC',
  'EXEC_DIRECTLY',
  'RCON_CMDS_STARTUP',
  'RCON_CMDS_ON_CONNECT',
  'RCON_CMDS_ON_DISCONNECT',
  'RCON_CMDS_FIRST_CONNECT',
  'RCON_CMDS_LAST_DISCONNECT',
] as const;

/**
 * Variablen, über die das Abbild von sich aus fremde Dateien nachlädt (Mods,
 * Plugins, Pakete, Installer, Welten) oder die bestimmen, was der Prozess
 * lädt und wer Operator ist. Wer nur „Servereinstellungen“ hat, darf darüber
 * weder ein fremdes Jar einschleusen noch sich selbst zum Operator machen –
 * dafür gibt es eigene Rechte (Dateien, Inhalte, Modpack, Konfiguration).
 */
const PROTECTED_ENV_PATTERN = new RegExp('^(' + [
  'MODS', 'PLUGINS', 'MODS_FILE', 'PLUGINS_FILE', 'MODPACK', 'MODPACK_URL', 'MRPACK_FILE',
  'GENERIC_PACKS?(_PREFIX|_SUFFIX)?', 'PACKWIZ_URL', 'WORLD', 'DATAPACKS(_FILE)?',
  'VANILLATWEAKS_.*', 'SPIGET_RESOURCES', 'MODRINTH_.*', 'CF_.*', 'CURSEFORGE_.*', 'FTB_.*',
  '.*_(DOWNLOAD_URL|INSTALLER|INSTALLER_URL|LAUNCHER|LAUNCHER_URL|CUSTOM_URL)',
  'USE_MODPACK_START_SCRIPT', 'APPLY_EXTRA_FILES', 'COPY_.*', 'SYNC_.*',
  'OPS(_FILE)?', 'ENABLE_SSH', 'PROXY', 'LD_PRELOAD', 'LD_LIBRARY_PATH', 'PATH', 'JAVA_HOME',
].join('|') + ')$');

/** Darf diese Variable nur ein Administrator ändern? Groß-/Kleinschreibung egal. */
export function isProtectedEnvKey(name: string): boolean {
  const key = name.toUpperCase();
  return (PROTECTED_ENV_KEYS as readonly string[]).includes(key) || PROTECTED_ENV_PATTERN.test(key);
}

/** Image eines Servers: explizite Vorgabe schlägt automatische Wahl. */
export function imageForServer(server: Server): string {
  const explicit = (server.extraEnv as Record<string, string> | null)?.MC_IMAGE;
  if (explicit) return explicit;
  if (config.mcImage) return config.mcImage;
  return `${config.mcImageRepo}:${javaTagForVersion(server.mcVersion)}`;
}

/**
 * Legt das Minecraft-Netz an. Mit `client` auf einer Node: dort gibt es kein
 * Panel, das sich ins Netz hängen müsste – RCON läuft über den Tunnel.
 */
export async function ensureNetwork(client: Docker = docker): Promise<void> {
  const nets = await client.listNetworks({ filters: { name: [config.dockerNetwork] } });
  if (!nets.find((n) => n.Name === config.dockerNetwork)) {
    try {
      await client.createNetwork({ Name: config.dockerNetwork, Driver: 'bridge' });
    } catch (error) {
      if ((error as { statusCode?: number }).statusCode !== 409) throw error;
    }
  }
  if (client !== docker) return;
  await connectPanelToNetwork(docker, config.dockerNetwork);
  // Merken, aus welchem Netz die Minecraft-Container kommen: von dort wird
  // das Panel (HTTP, Socket.IO, SFTP) nicht beantwortet.
  // Schlägt die Abfrage fehl, bleibt der zuletzt bekannte Stand – das Anlegen
  // eines Containers soll daran nicht scheitern.
  const info = await docker.getNetwork(config.dockerNetwork).inspect().catch(() => null) as {
    IPAM?: { Config?: { Subnet?: string; Gateway?: string }[] | null };
  } | null;
  if (!info) return;
  const ipam = info.IPAM?.Config ?? [];
  setServerNetwork(
    ipam.map((entry) => entry.Subnet ?? '').filter(Boolean),
    ipam.map((entry) => entry.Gateway ?? '').filter(Boolean),
  );
}

export async function ensureImage(image: string, onProgress?: (msg: string) => void, client: Docker = docker): Promise<void> {
  const local = await client.listImages({ filters: { reference: [image] } });
  if (local.length > 0) return;
  onProgress?.(`Lade Image ${image} ...`);
  const stream = await client.pull(image);
  await new Promise<void>((resolve, reject) => {
    client.modem.followProgress(
      stream,
      (err) => (err ? reject(err) : resolve()),
      (event: { status?: string; progress?: string }) => {
        if (event.status) {
          onProgress?.(event.status + (event.progress ? ' ' + event.progress : ''));
        }
      },
    );
  });
}

/** Abbild eines Servers auf dem Daemon, auf dem er läuft. */
export function ensureServerImage(server: Server, onProgress?: (msg: string) => void): Promise<void> {
  return ensureImage(imageForServer(server), onProgress, dockerFor(server));
}

/**
 * Zuletzt gefundene Container-Id je Server. Der sichtbare Containername folgt
 * dem Servernamen, der gespeicherte Name ist nur der Netz-Alias – ohne diese
 * Abkürzung lief jede Suche erst ins Leere und dann über `listContainers`
 * (drei Docker-Aufrufe statt einem, bei jeder Statusabfrage).
 */
const containerIds = new Map<string, string>();

/** Sucht den Container; liefert die Inspect-Daten mit, wenn sie schon angefallen sind. */
async function locateContainer(server: Server): Promise<{ container: Container; info?: Docker.ContainerInspectInfo } | null> {
  const docker = dockerFor(server);
  const known = containerIds.get(server.id);
  if (known) {
    try {
      const c = docker.getContainer(known);
      const info = await c.inspect();
      // Gehört er noch zu diesem Server? Sonst über die Suche neu ermitteln.
      if (info.Config.Labels?.[LABEL_SERVER] === server.id) return { container: c, info };
    } catch (err) {
      if ((err as { statusCode?: number }).statusCode !== 404) throw err;
    }
    containerIds.delete(server.id);
  }
  try {
    const c = docker.getContainer(server.containerName);
    const info = await c.inspect();
    if (info.Config.Labels?.[LABEL_SERVER] === server.id) {
      if (info.Id) containerIds.set(server.id, info.Id);
      return { container: c, info };
    }
  } catch (err) {
    if ((err as { statusCode?: number }).statusCode !== 404) throw err;
  }
  // The stored name remains the stable DNS alias for RCON and proxy routes.
  // Docker's visible name can change; ownership is always identified by label.
  const matches = await docker.listContainers({ all: true, filters: { label: [`${LABEL_SERVER}=${server.id}`] } });
  if (matches.length > 1) throw conflict('Mehrere Container gehören zu diesem Server');
  if (matches.length === 0) return null;
  containerIds.set(server.id, matches[0].Id);
  return { container: docker.getContainer(matches[0].Id) };
}

export async function findContainer(server: Server): Promise<Container | null> {
  return (await locateContainer(server))?.container ?? null;
}

function containerLabels(server: Server): Record<string, string> {
  return {
    [LABEL_SERVER]: server.id,
    'mcpanel.name': server.name,
    'net.unraid.docker.icon': containerIcon(server),
    'net.unraid.docker.shell': 'bash',
  };
}

/** Baut die Environment-Liste für das itzg/minecraft-server Image. */
export function buildEnv(server: Server): string[] {
  const extra = (server.extraEnv ?? {}) as Record<string, string>;
  const memory = extra.MEMORY || `${server.memoryMb}M`;
  const maxMemory = extra.MAX_MEMORY || memory;
  const loader = serverLoader(server);

  const env: Record<string, string> = {
    EULA: 'TRUE',
    TYPE: loader,
    VERSION: server.mcVersion || 'LATEST',
    // Aikar's preset targets plugin servers, not Forge/NeoForge modpacks.
    USE_AIKAR_FLAGS: ['PAPER', 'PURPUR', 'SPIGOT'].includes(loader) ? 'true' : 'false',
    ENABLE_RCON: 'true',
    RCON_PASSWORD: server.rconPassword,
    RCON_PORT: '25575',
    SERVER_PORT: '25565',
    // Manche Modpacks beantworten den Status-Ping nur über IPv4. „localhost“
    // kann zu ::1 aufgelöst werden und dann einen falschen Fehlstatus liefern.
    SERVER_HOST: '127.0.0.1',
    // server.properties verwalten wir selbst über den Config-Tab.
    OVERRIDE_SERVER_PROPERTIES: 'false',
    SKIP_SUDO: 'true',
    STOP_SERVER_ANNOUNCE_DELAY: '5',
    TZ: process.env.TZ ?? 'Europe/Berlin',
    ...extra,
    MEMORY: memory,
    MAX_MEMORY: maxMemory,
    // MEMORY alone sets both Xms and Xmx; with AlwaysPreTouch this eagerly
    // occupies the whole heap even on an empty server. Preserve custom values.
    INIT_MEMORY: extra.INIT_MEMORY || defaultInitialMemory(maxMemory),
  };

  return Object.entries(env)
    .filter(([k]) => k !== 'MC_IMAGE')
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${k}=${v}`);
}

/**
 * Speichergrenze des Containers.
 *
 * Über dem Java-Heap brauchen Metaspace, Code-Cache, GC-Strukturen,
 * Thread-Stacks und Direct Buffers Platz. Gemessen an einem Modpack mit ~400
 * Mods und 8 GB Heap: 9,58 GB anonymer Speicher, also gut 1,6 GB Aufschlag.
 *
 * Die Grenze ist ein Limit, keine Reservierung – großzügig zu rechnen kostet
 * nichts, ein zu knappes Limit dagegen killt den Server mitten im Spiel.
 */
export function containerMemoryBytes(memoryMb: number): number {
  const overhead = Math.min(4096, Math.max(1024, Math.round(memoryMb * 0.5)));
  return (memoryMb + overhead) * 1024 * 1024;
}

/**
 * Heap, den der Server tatsächlich bekommt. Ein Admin kann MEMORY/MAX_MEMORY
 * über die Umgebung höher setzen als `memoryMb` – das Containerlimit muss dem
 * folgen, sonst beendet der OOM-Killer die JVM, sobald der Heap wächst.
 */
export function effectiveHeapMb(server: Server): number {
  const extra = (server.extraEnv ?? {}) as Record<string, string>;
  const requested = Math.max(parseMemoryMb(extra.MAX_MEMORY) ?? 0, parseMemoryMb(extra.MEMORY) ?? 0);
  return Math.max(server.memoryMb, requested);
}

export const serverMemoryLimitBytes = (server: Server) => containerMemoryBytes(effectiveHeapMb(server));

/**
 * Portfreigaben des Containers.
 *
 * Auf einer Node wird der Spielport immer veröffentlicht – auch der
 * Subdomain-Proxy des Hauptservers erreicht den Server nur darüber. RCON
 * bleibt im Minecraft-Netz; das Panel erreicht ihn über den Agenten.
 */
export function portBindings(server: Server): Docker.PortMap {
  const node = serverNodeLocation(server.id);
  const publishGame = node !== null || server.directConnect !== false;
  const bindings: Docker.PortMap = publishGame ? {
    '25565/tcp': [{ HostPort: String(server.port) }],
    '25565/udp': [{ HostPort: String(server.port) }],
  } : {};
  // Zusatzports (Sprachchat, Geyser, Web-Karten) werden immer veröffentlicht –
  // sie laufen nicht über den Subdomain-Proxy.
  for (const port of extraPortsOf(server.id)) {
    for (const key of dockerPortKeys(port)) bindings[key] = [{ HostPort: String(port.hostPort) }];
  }
  return bindings;
}

function exposedPorts(server: Server): Record<string, object> {
  const exposed: Record<string, object> = { '25565/tcp': {}, '25565/udp': {}, '25575/tcp': {} };
  for (const port of extraPortsOf(server.id)) {
    for (const key of dockerPortKeys(port)) exposed[key] = {};
  }
  return exposed;
}

/** Vergleichbare Fassung der Portfreigaben – Reihenfolge und leere Einträge zählen nicht. */
function bindingSignature(map: Docker.PortMap | undefined | null): string {
  return Object.entries(map ?? {})
    .filter(([key, value]) => key !== '25575/tcp' && Array.isArray(value) && value.length > 0)
    .map(([key, value]) => `${key}=${(value as { HostPort?: string }[]).map((v) => v.HostPort ?? '').join('|')}`)
    .sort()
    .join(',');
}

/**
 * Datenverzeichnis im Container. Auf Windows-Nodes liegt es in einem Docker-
 * Volume (Unterordner `servers/<id>`, braucht Docker Engine 26+): Bind-Mounts
 * von NTFS wären für Minecraft zu langsam.
 */
function dataMount(server: Server): Pick<Docker.HostConfig, 'Binds' | 'Mounts'> {
  const node = serverNodeLocation(server.id);
  if (node?.dataVolume) {
    return {
      Mounts: [{
        Type: 'volume', Source: node.dataVolume, Target: '/data',
        VolumeOptions: { Subpath: `servers/${server.id}` },
      } as unknown as Docker.MountSettings],
    };
  }
  return { Binds: [`${serverHostDir(server.id)}:/data`] };
}

export async function createContainer(server: Server): Promise<Container> {
  const docker = dockerFor(server);
  await ensureNetwork(docker);

  const memBytes = serverMemoryLimitBytes(server);

  const [name, collisionName] = containerNames(server);
  const options: Docker.ContainerCreateOptions = {
    name,
    Image: imageForServer(server),
    Env: buildEnv(server),
    Tty: true,
    OpenStdin: true,
    StdinOnce: false,
    Labels: containerLabels(server),
    NetworkingConfig: {
      EndpointsConfig: {
        [config.dockerNetwork]: { Aliases: [server.containerName] },
      },
    },
    ExposedPorts: exposedPorts(server),
    HostConfig: {
      ...dataMount(server),
      PortBindings: portBindings(server),
      RestartPolicy: { Name: 'no' },
      Memory: memBytes,
      NetworkMode: config.dockerNetwork,
      ...(config.mcDns.length > 0 ? { Dns: config.mcDns } : {}),
    },
  };
  try {
    return await docker.createContainer(options);
  } catch (error) {
    // Docker arbitrates concurrent name reservations. Never remove the occupant.
    if ((error as { statusCode?: number }).statusCode !== 409) throw error;
    return docker.createContainer({ ...options, name: collisionName });
  }
}

/**
 * Prüft, ob der vorhandene Container noch zu den gespeicherten Einstellungen
 * passt. Verglichen wird nur, was das Panel selbst setzt.
 */
async function configMatches(container: Container, server: Server): Promise<boolean> {
  try {
    const info = await container.inspect();

    if (!containerNames(server).includes(info.Name.replace(/^\//, ''))) return false;
    for (const [key, value] of Object.entries(containerLabels(server))) {
      if (info.Config.Labels?.[key] !== value) return false;
    }
    if (!info.NetworkSettings.Networks[config.dockerNetwork]?.Aliases?.includes(server.containerName)) return false;
    if (info.Config.Image !== imageForServer(server)) return false;
    if (info.HostConfig.Memory !== serverMemoryLimitBytes(server)) return false;

    const dns = info.HostConfig.Dns ?? [];
    if (dns.join(',') !== config.mcDns.join(',')) return false;
    if (bindingSignature(info.HostConfig.PortBindings) !== bindingSignature(portBindings(server))) return false;
    // Ältere Container auf Nodes veröffentlichten RCON noch selbst.
    if (info.HostConfig.PortBindings?.['25575/tcp']?.length) return false;

    const split = (entry: string): [string, string] => {
      const i = entry.indexOf('=');
      return [entry.slice(0, i), entry.slice(i + 1)];
    };
    const actual = new Map((info.Config.Env ?? []).map(split));
    for (const [key, value] of buildEnv(server).map(split)) {
      if (actual.get(key) !== value) return false;
    }

    return true;
  } catch {
    return false;
  }
}

export async function ensureContainer(server: Server): Promise<Container> {
  const existing = await findContainer(server);

  if (existing) {
    const info = await existing.inspect().catch(() => null);
    // Abweichungen nur beim gestoppten Container beheben – ein laufender
    // Server soll nicht unangekündigt neu aufgesetzt werden.
    if (info && !info.State.Running && !(await configMatches(existing, server))) {
      return recreateContainer(server);
    }
    return existing;
  }

  await ensureServerImage(server);
  return createContainer(server);
}

async function removeContainerUnlocked(server: Server): Promise<void> {
  const c = await findContainer(server);
  if (!c) return;
  announcePlannedStop(server.id);
  try {
    await c.remove({ force: true, v: false });
  } catch (err) {
    if ((err as { statusCode?: number }).statusCode !== 404) throw err;
  }
}

/** Container löschen und mit den aktuellen Einstellungen neu anlegen. */
async function recreateContainerUnlocked(server: Server): Promise<Container> {
  await removeContainer(server);
  await ensureServerImage(server);
  return createContainer(server);
}

const exitedLogChecks = new Map<string, { key: string; failed: boolean }>();

export async function getState(server: Server): Promise<{
  state: PowerState;
  health: string | null;
  startedAt: string | null;
  /** Ende des letzten Laufs – erkennt Abstürze auch zwischen zwei Abfragen. */
  finishedAt?: string | null;
}> {
  const nodeId = nodeIdOf(server.id);
  if (nodeId && !isNodeReady(nodeId)) return { state: 'unreachable', health: null, startedAt: null };
  const found = await locateContainer(server);
  if (!found) return { state: 'missing', health: null, startedAt: null };
  const c = found.container;
  try {
    // Meist hat die Suche den Container schon inspiziert – kein zweiter Aufruf.
    const info = found.info ?? await c.inspect();
    const health = info.State.Health?.Status ?? null;
    let state: PowerState = 'stopped';
    if (info.State.Running) {
      // Nur "starting" solange Docker selbst noch in der Startphase ist.
      // "unhealthy" heißt nicht, dass der Server unbenutzbar ist: bei großen
      // Modpacks antwortet der Status-Ping erst spät oder gar nicht, obwohl
      // Spieler längst verbinden können. Der Zustand wird separat gemeldet.
      state = health === 'starting' ? 'starting' : 'running';
    } else if (info.State.Dead || (info.State.ExitCode > 0 && !endedByPanel(server.id, info.State.FinishedAt, info.State.StartedAt))) {
      state = 'error';
    } else if (!wasPlannedStop(server.id) && Date.parse(info.State.StartedAt) > 0) {
      // Fabric kann nach einem fatalen Startfehler trotzdem Exitcode 0 liefern.
      // Nur diesen Lauf lesen, damit ein früherer Absturz keinen späteren
      // sauberen Stopp verfälscht. Pro beendetem Lauf genügt eine Log-Abfrage.
      const key = `${info.Id}:${info.State.StartedAt}:${info.State.FinishedAt}`;
      let check = exitedLogChecks.get(server.id);
      if (check?.key !== key) {
        const log = await c.logs({ stdout: true, stderr: true, tail: 1500, since: Math.floor(Date.parse(info.State.StartedAt) / 1000) });
        check = { key, failed: hasFatalServerLog(stripDockerHeaders(log as unknown as Buffer)) };
        exitedLogChecks.set(server.id, check);
      }
      if (check.failed) state = 'error';
    }
    const finished = info.State.FinishedAt && Date.parse(info.State.FinishedAt) > 0 ? info.State.FinishedAt : null;
    return { state, health, startedAt: info.State.StartedAt ?? null, finishedAt: finished };
  } catch (err) {
    if ((err as { statusCode?: number }).statusCode === 404) return { state: 'missing', health: null, startedAt: null };
    throw err;
  }
}

async function startUnlocked(server: Server): Promise<void> {
  plannedStops.delete(server.id);
  await startHooks.prepare?.(server);
  // Eine fehlgeschlagene Erkennung darf den Start nicht verhindern – der
  // Server läuft dann eben mit den bisher bekannten Ports.
  await startHooks.before?.(server).catch((err) => {
    console.warn(`[ports] ${server.name}: ${err instanceof Error ? err.message : err}`);
  });
  let c = await ensureContainer(server);
  const info = await c.inspect();
  if (!info.State.Running) {
    // Belegte Zusatzports weicht das Panel selbst aus – höchstens ein paar Mal.
    for (let attempt = 0; ; attempt++) {
      try {
        await c.start();
        break;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (!/port is already allocated|address already in use|failed to bind host port/i.test(message)) throw err;
        const busy = busyHostPort(message);
        const extra = extraPortsOf(server.id).map((p) => p.hostPort);
        if (busy !== null && extra.includes(busy) && attempt < 5 && startHooks.portBusy
            && await startHooks.portBusy(server, busy).catch(() => false)) {
          c = await recreateContainerUnlocked(server);
          continue;
        }
        if (busy !== null && busy !== server.port && extra.includes(busy)) {
          throw conflict(`Zusatzport ${busy} ist auf dem Host durch einen anderen Dienst belegt.`);
        }
        throw conflict(extra.length && busy === null
          ? `Einer der Hostports (${[server.port, ...extra].join(', ')}) ist durch einen anderen Dienst belegt.`
          : `Hostport ${server.port} ist durch einen anderen Dienst belegt. Bitte den Direktport ändern.`);
      }
    }
  }
  startHooks.after?.(server);
}

const stateCache = new Map<string, { at: number; value: ReturnType<typeof getState> }>();
const STATE_TTL_MS = 2000;

/**
 * Wie `getState`, aber mehrere Abfragen innerhalb von zwei Sekunden teilen
 * sich ein Ergebnis – für Serverliste, Live-Status und Hintergrunddienste.
 * Start, Stopp und Neuanlage verwerfen den Eintrag sofort.
 */
export function getStateCached(server: Server): ReturnType<typeof getState> {
  const now = Date.now();
  const hit = stateCache.get(server.id);
  if (hit && now - hit.at < STATE_TTL_MS) return hit.value;
  const value = getState(server);
  stateCache.set(server.id, { at: now, value });
  value.catch(() => { if (stateCache.get(server.id)?.value === value) stateCache.delete(server.id); });
  if (stateCache.size > 2000) stateCache.delete(stateCache.keys().next().value!);
  return value;
}

export function forgetContainerState(serverId: string): void {
  stateCache.delete(serverId);
  statsCache.delete(serverId);
}

/** Hostport aus Dockers Fehlermeldung („Bind for 0.0.0.0:8123 failed …“). */
export function busyHostPort(message: string): number | null {
  const match = /:(\d{1,5})(?:\s+failed|:\s*bind)/i.exec(message);
  return match ? Number(match[1]) : null;
}

async function stopUnlocked(server: Server, timeout = 60): Promise<void> {
  const c = await findContainer(server);
  if (!c) return;
  announcePlannedStop(server.id);
  try {
    await c.stop({ t: timeout });
  } catch (e) {
    const err = e as { statusCode?: number };
    if (err.statusCode !== 304) throw e;
  }
}

async function killUnlocked(server: Server): Promise<void> {
  const c = await findContainer(server);
  if (!c) return;
  announcePlannedStop(server.id);
  try {
    await c.kill();
  } catch (err) {
    if (![304, 409].includes((err as { statusCode: number }).statusCode)) throw err;
  }
}

async function restartUnlocked(server: Server): Promise<void> {
  await stop(server);
  await start(server);
}

/** Ressourcennutzung (einmalige Momentaufnahme). */
type ContainerStats = { cpuPercent: number; memoryUsed: number; memoryLimit: number } | null;
/**
 * Docker braucht für eine Momentaufnahme gut eine Sekunde (zwei Messpunkte).
 * Serverliste, Detailseite und mehrere offene Tabs teilen sich deshalb eine
 * kurz zwischengespeicherte Messung statt jede selbst anzustoßen.
 */
const statsCache = new Map<string, { at: number; value: Promise<ContainerStats> }>();
const STATS_TTL_MS = 8000;

const statsRefreshing = new Set<string>();
/** Älter als das wird nicht mehr als „gerade eben“ ausgegeben. */
const STATS_STALE_MAX_MS = 60_000;

/**
 * Liefert eine vorhandene Messung sofort, auch wenn sie ein paar Sekunden alt
 * ist, und misst im Hintergrund neu. Sonst wartete jede zweite Abfrage der
 * Serverliste gut eine Sekunde auf Docker.
 */
export function getStats(server: Server): Promise<ContainerStats> {
  const now = Date.now();
  const cached = statsCache.get(server.id);
  if (cached && now - cached.at < STATS_TTL_MS) return cached.value;
  for (const [id, entry] of statsCache) if (now - entry.at >= STATS_STALE_MAX_MS) statsCache.delete(id);
  const value = readStats(server);
  const fresh = statsCache.get(server.id);
  if (fresh && now - fresh.at < STATS_STALE_MAX_MS) {
    if (!statsRefreshing.has(server.id)) {
      statsRefreshing.add(server.id);
      value.then((stats) => { statsCache.set(server.id, { at: Date.now(), value: Promise.resolve(stats) }); }, () => {})
        .finally(() => statsRefreshing.delete(server.id));
    } else {
      value.catch(() => {});
    }
    return fresh.value;
  }
  statsCache.set(server.id, { at: now, value });
  return value;
}

async function readStats(server: Server): Promise<ContainerStats> {
  const c = await findContainer(server);
  if (!c) return null;
  try {
    const s = (await c.stats({ stream: false })) as unknown as {
      cpu_stats: {
        cpu_usage: { total_usage: number };
        system_cpu_usage: number;
        online_cpus?: number;
      };
      precpu_stats: { cpu_usage: { total_usage: number }; system_cpu_usage: number };
      memory_stats: DockerMemoryStats;
    };
    const cpuDelta = s.cpu_stats.cpu_usage.total_usage - s.precpu_stats.cpu_usage.total_usage;
    const sysDelta = s.cpu_stats.system_cpu_usage - s.precpu_stats.system_cpu_usage;
    // Anteil an allen Kernen (0–100 %), wie die Oberfläche es beschriftet –
    // nicht wie `docker stats` bis Kernzahl × 100 %.
    const cpuPercent = sysDelta > 0 && cpuDelta > 0 ? Math.min(100, (cpuDelta / sysDelta) * 100) : 0;
    return {
      cpuPercent: Math.round(cpuPercent * 10) / 10,
      memoryUsed: memoryWorkingSet(s.memory_stats),
      memoryLimit: s.memory_stats.limit ?? 0,
    };
  } catch {
    return null;
  }
}

/** Letzte N Zeilen des Container-Logs. */
export async function tailLogs(server: Server, lines = 300): Promise<string> {
  const c = await findContainer(server);
  if (!c) return '';
  const buf = (await c.logs({ stdout: true, stderr: true, tail: lines })) as unknown as Buffer;
  return stripDockerHeaders(buf);
}

/** Live-Log-Stream. Gibt eine Abbruchfunktion zurück. */
export async function followLogs(
  server: Server,
  onChunk: (chunk: string) => void,
): Promise<() => void> {
  const c = await findContainer(server);
  if (!c) return () => {};
  const stream = (await c.logs({
    stdout: true,
    stderr: true,
    follow: true,
    tail: 0,
  })) as unknown as NodeJS.ReadableStream;

  // Ohne Decoder zerbrechen Umlaute, die über zwei Datenpakete verteilt ankommen.
  const info = await c.inspect().catch(() => null);
  const decode = info?.Config?.Tty === false ? frameDecoder() : rawDecoder();
  const handler = (buf: Buffer) => {
    const text = decode(Buffer.isBuffer(buf) ? buf : Buffer.from(String(buf)));
    if (text) onChunk(text);
  };
  stream.on('data', handler);
  stream.on('error', () => {});

  return () => {
    stream.removeListener('data', handler);
    (stream as unknown as { destroy?: () => void }).destroy?.();
  };
}

/** Befehl über stdin schicken (Fallback, wenn RCON nicht erreichbar ist). */
export async function writeStdin(server: Server, line: string): Promise<void> {
  const c = await findContainer(server);
  if (!c) throw conflict('Der Server läuft nicht');
  const stream = await c.attach({
    stream: true,
    stdin: true,
    stdout: false,
    stderr: false,
    hijack: true,
  });
  // Ohne Listener beendete ein Verbindungsfehler den ganzen Prozess.
  stream.on('error', () => {});
  stream.write(line.endsWith('\n') ? line : line + '\n');
  stream.end();
}

export async function listPanelContainers(): Promise<ContainerInfo[]> {
  return docker.listContainers({ all: true, filters: { label: [LABEL_SERVER] } });
}

function rawDecoder(): (buf: Buffer) => string {
  const decoder = new StringDecoder('utf8');
  return (buf) => decoder.write(buf);
}

/** Multiplexte Frames (ohne TTY) können mitten im Header oder Zeichen enden. */
export function frameDecoder(): (buf: Buffer) => string {
  const decoders = [new StringDecoder('utf8'), new StringDecoder('utf8'), new StringDecoder('utf8')];
  let pending: Buffer = Buffer.alloc(0);
  return (buf) => {
    pending = pending.length ? Buffer.concat([pending, buf]) : buf;
    let out = '';
    while (pending.length >= 8) {
      const type = pending[0];
      const len = pending.readUInt32BE(4);
      if (pending.length < 8 + len) break;
      out += decoders[type <= 2 ? type : 1].write(pending.subarray(8, 8 + len));
      pending = pending.subarray(8 + len);
    }
    return out;
  };
}

/**
 * Ohne TTY multiplext Docker Logs mit einem 8-Byte-Header pro Frame,
 * mit TTY kommen die Bytes roh. Beide Fälle hier abfangen.
 */
function stripDockerHeaders(buf: Buffer): string {
  if (!Buffer.isBuffer(buf)) return String(buf);
  const out: Buffer[] = [];
  let off = 0;
  let multiplexed = false;
  while (off + 8 <= buf.length) {
    const type = buf[off];
    if (type > 2 || buf[off + 1] !== 0 || buf[off + 2] !== 0 || buf[off + 3] !== 0) break;
    const len = buf.readUInt32BE(off + 4);
    if (off + 8 + len > buf.length) break;
    out.push(buf.subarray(off + 8, off + 8 + len));
    off += 8 + len;
    multiplexed = true;
  }
  if (multiplexed && off === buf.length) return Buffer.concat(out).toString('utf8');
  return buf.toString('utf8');
}

/**
 * Liest den Host-Pfad des eigenen Datenverzeichnisses aus den Mounts des
 * eigenen Containers.
 *
 * Sonst muss man ihn doppelt angeben - einmal als Volume, einmal als
 * HOST_DATA_ROOT - und ein Tippfehler faellt erst auf, wenn der erste
 * Minecraft-Server mit leerem Verzeichnis startet.
 */
export async function detectHostDataRoot(containerPath: string): Promise<string | null> {
  try {
    const self = docker.getContainer(os.hostname());
    const info = await self.inspect();
    const mount = (info.Mounts ?? []).find((m) => m.Destination === containerPath);
    return mount?.Source || null;
  } catch {
    // Kein Container, kein Docker-Socket oder ein anderer Hostname als die
    // Container-ID - dann bleibt es beim konfigurierten Wert.
    return null;
  }
}

/** Nach einer Zustandsänderung nichts Zwischengespeichertes mehr ausgeben. */
const changesState = <T>(serverId: string, job: Promise<T>): Promise<T> => {
  forgetContainerState(serverId);
  return job.finally(() => forgetContainerState(serverId));
};

export const start = (...args: Parameters<typeof startUnlocked>) => changesState(args[0].id, withServerOperation(args[0].id, "start", () => startUnlocked(...args)));

export const stop = (...args: Parameters<typeof stopUnlocked>) => changesState(args[0].id, withServerOperation(args[0].id, "stop", () => stopUnlocked(...args)));

/**
 * Kill bewusst ohne Serversperre: er ist der Notausgang, wenn ein Stopp,
 * Backup oder Upload hängt. Ein laufender Vorgang bemerkt den beendeten
 * Container selbst; Dateien werden hier nicht angefasst.
 */
export const kill = (...args: Parameters<typeof killUnlocked>) => changesState(args[0].id, killUnlocked(...args));

export const restart = (...args: Parameters<typeof restartUnlocked>) => withServerOperation(args[0].id, "restart", () => restartUnlocked(...args));

export const removeContainer = (...args: Parameters<typeof removeContainerUnlocked>) => changesState(args[0].id, withServerOperation(args[0].id, "removeContainer", () => removeContainerUnlocked(...args)));

export const recreateContainer = (...args: Parameters<typeof recreateContainerUnlocked>) => changesState(args[0].id, withServerOperation(args[0].id, "recreateContainer", () => recreateContainerUnlocked(...args)));
