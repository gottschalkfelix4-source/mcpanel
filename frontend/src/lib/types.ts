export type Role = 'ADMIN' | 'USER';

/**
 * `unreachable`: der Server liegt auf einer Node, die gerade nicht verbunden ist.
 * `sleeping`: im Standby – gestoppt, startet aber beim ersten Beitrittsversuch.
 */
export type PowerState = 'running' | 'starting' | 'stopped' | 'missing' | 'error' | 'unreachable' | 'sleeping';

export type ServerType =
  | 'VANILLA' | 'PAPER' | 'PURPUR' | 'SPIGOT'
  | 'FABRIC' | 'FORGE' | 'NEOFORGE' | 'QUILT' | 'MODPACK';

export interface Me {
  id: string;
  email: string;
  username: string;
  role: Role;
  createdAt: string;
  serverCount: number;
  /** Anmeldung verlangt zusätzlich einen Einmalcode. */
  totpEnabled: boolean;
  /** Vorgeschrieben, aber noch nicht eingerichtet – bis dahin ist alles andere gesperrt. */
  totpRequired: boolean;
  /** Übrige Wiederherstellungscodes (0 ohne zweiten Faktor). */
  recoveryCodesLeft: number;
}

/** Ein angemeldetes Gerät. */
export interface AuthSession {
  id: string;
  device: string;
  userAgent: string;
  ip: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  current: boolean;
}

export interface ContainerStats {
  cpuPercent: number;
  memoryUsed: number;
  memoryLimit: number;
}

export interface ModpackRef {
  provider: 'modrinth' | 'curseforge' | null;
  projectId: string | null;
  versionId: string | null;
  name: string | null;
  versionName: string | null;
  iconUrl: string | null;
}

export interface ServerSummary {
  id: string;
  name: string;
  description: string;
  ownerId: string;
  type: ServerType;
  mcVersion: string;
  memoryMb: number;
  port: number;
  address: string;
  directAddress: string;
  directConnect: boolean;
  proxy: { enabled: boolean; port: number; hostnames: string[] };
  autoStart: boolean;
  /** Automatischer Standby; `since` gesetzt = schläft gerade. */
  standby: { enabled: boolean; minutes: number; since: string | null };
  /** Node, auf der der Server läuft – `null` = Hauptserver */
  node: { id: string; name: string } | null;
  state: PowerState;
  /** Docker-Healthcheck: healthy | starting | unhealthy | null */
  health?: string | null;
  startedAt: string | null;
  stats: ContainerStats | null;
  /** Gecachte Spielerzahl – null, solange noch keine Antwort vorliegt. */
  players: { online: number; max: number } | null;
  modpack: ModpackRef | null;
  createdAt: string;
}

export interface ServerDetail extends ServerSummary {
  owner: { id: string; username: string } | null;
  memberCount: number;
  disk: {
    data: number;
    backups: number;
    total: number;
    /** Wird gerade (neu) berechnet – die Zahlen können noch fehlen. */
    pending?: boolean;
    computedAt?: string | null;
  };
  quota: {
    /** 0 = unbegrenzt */
    diskLimitBytes: number;
    diskUsedBytes: number;
    /** null = unbegrenzt oder noch nicht berechnet */
    diskPercent: number | null;
    diskPending: boolean;
    backupLimit: number;
    backupCount: number;
    memoryLimitMb: number;
  };
  permissions: string[];
  isOwner: boolean;
  isAdmin: boolean;
  publicHost: string;
}

export interface FileEntry {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
  modified: string;
  editable: boolean;
}

export interface PropertyField {
  key: string;
  label: string;
  type: 'string' | 'boolean' | 'number' | 'select';
  group: string;
  options?: string[];
  min?: number;
  max?: number;
  hint?: string;
}

export interface Backup {
  id: string;
  name: string;
  filename: string;
  sizeBytes: number;
  /** Liegt im Speicherziel (Samba, S3, WebDAV). */
  mirrored: boolean;
  /** Liegt (auch) lokal im Panel. */
  local?: boolean;
  note: string;
  createdAt: string;
  createdBy: { id: string; username: string } | null;
  /** Wer die Sicherung ausgelöst hat – bestimmt die Reihenfolge beim Aufräumen. */
  origin: 'MANUAL' | 'AUTOMATIC' | 'SAFETY';
  /** Angepinnte Sicherungen entfernt keine Aufbewahrungsregel. */
  pinned: boolean;
  /** Letzte vollständige Lesung des Archivs. */
  verifiedAt: string | null;
  verifyStatus: 'OK' | 'FEHLER' | null;
  verifyMessage: string | null;
}

export interface World {
  name: string;
  /** Zugehörige Dimensionsordner (world_nether, world_the_end). */
  dimensions: string[];
  sizeBytes: number;
  modifiedAt: string | null;
  active: boolean;
  /** false: eingetragen, aber vom Server noch nicht erzeugt. */
  exists: boolean;
}

export interface WorldList {
  active: string;
  seed: string;
  running: boolean;
  worlds: World[];
}

export interface PlayerStats {
  days: number;
  timeline: { at: string; count: number; max: number }[];
  players: { name: string; totalSeconds: number; sessions: number; lastSeen: string | null; online: boolean }[];
  peak: { count: number; at: string | null };
  uniquePlayers: number;
  totalSeconds: number;
}

export interface ProjectSummary {
  provider: 'modrinth' | 'curseforge';
  id: string;
  slug: string;
  name: string;
  summary: string;
  iconUrl: string | null;
  downloads: number;
  author: string;
  categories: string[];
  gameVersions: string[];
  websiteUrl: string | null;
  updatedAt: string | null;
  /** Servertauglichkeit laut Anbieter. */
  serverSupport: 'supported' | 'unsupported' | 'unknown';
  /** Nur CurseForge: fertiges Serverpaket vorhanden. */
  hasServerPack?: boolean;
}

export interface ProjectVersion {
  provider: 'modrinth' | 'curseforge';
  id: string;
  projectId: string;
  name: string;
  versionNumber: string;
  gameVersions: string[];
  loaders: string[];
  datePublished: string;
  downloadUrl: string | null;
  filename: string;
  fileSize: number;
  downloadBlocked?: boolean;
  /** Nur CurseForge: zugehöriges Serverpaket, das der Installer bevorzugt. */
  serverPackFileId?: number | null;
  isServerPack?: boolean;
}

export interface TaskInfo {
  id: string;
  serverId: string | null;
  type: string;
  status: 'PENDING' | 'RUNNING' | 'DONE' | 'FAILED';
  progress: number;
  message: string;
  log: string;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Member {
  id: string;
  user: { id: string; username: string; email: string };
  permissions: string[];
  createdAt?: string;
}

/** Art des verwaltbaren Zusatzinhalts – null bei Servern, die keinen kennen. */
export type ContentKind = 'mod' | 'plugin';

/**
 * Bukkit-Abkoemmlinge laden aus plugins/, die Loader aus mods/, Vanilla aus
 * keinem von beiden. Dient nur der Beschriftung, bis die Liste geladen ist –
 * massgeblich bleibt das `kind` aus der Antwort.
 */
export const CONTENT_KIND_BY_TYPE: Record<ServerType, ContentKind | null> = {
  VANILLA: null,
  PAPER: 'plugin',
  PURPUR: 'plugin',
  SPIGOT: 'plugin',
  FABRIC: 'mod',
  FORGE: 'mod',
  NEOFORGE: 'mod',
  QUILT: 'mod',
  MODPACK: 'mod',
};

export interface ContentFile {
  filename: string;
  displayName: string;
  enabled: boolean;
  size: number;
  modified: string;
}

/** Update-Angebot für eine einzelne Mod bzw. ein einzelnes Plugin. */
export interface ContentUpdate {
  filename: string;
  provider: 'modrinth' | 'curseforge';
  projectId: string;
  projectSlug: string;
  projectName: string;
  projectUrl: string | null;
  installedVersion: string;
  latestVersionId: string;
  latestVersion: string;
  latestVersionName: string;
  latestVersionType: 'release' | 'beta' | 'alpha';
  latestFilename: string;
  downloadUrl: string | null;
  releasedAt: string;
}

export interface ContentUpdatesResponse {
  checkedAt: string;
  updates: ContentUpdate[];
  /** Gesetzt, wenn ein Anbieter nicht erreichbar war – die Treffer des anderen bleiben. */
  error: string | null;
}

/** Web-Push-Abo eines Browsers (PWA). */
export interface PushDevice {
  id: string;
  endpoint: string;
  device: string;
  createdAt: string;
}

/** Eigener Push-Kanal – welcher Benutzer welche Ereignisse aufs Gerät bekommt. */
export interface PushChannel {
  id: string;
  name: string;
  enabled: boolean;
  events: string[];
  lastSentAt: string | null;
  lastStatus: string | null;
  lastMessage: string | null;
  sentCount: number;
  createdAt: string;
}

export interface PushStateResponse {
  subscriptions: PushDevice[];
  channels: PushChannel[];
  catalog: { key: string; label: string; standard: boolean }[];
  defaults: string[];
}

/** Eine Runde im Gespraech mit dem KI-Assistenten – lebt nur im Dialog. */
export interface AssistantMessage {
  role: 'user' | 'assistant';
  content: string;
}

/**
 * Reparaturvorschlag des KI-Assistenten. Titel, Schritte und Risiko hat das
 * Panel selbst ermittelt; nur `grund` stammt von der KI.
 */
export interface AssistantAction {
  /** null: nicht ausfuehrbar, siehe `blockiert`. */
  id: string | null;
  typ: string;
  titel: string;
  schritte: string[];
  grund: string;
  risiko: 'niedrig' | 'mittel' | 'hoch';
  rueckgaengig: string;
  sicherung: 'keine' | 'angeboten' | 'empfohlen';
  /** Muss zur Freigabe abgetippt werden. */
  bestaetigungsText: string | null;
  blockiert: string | null;
}

export interface ContentListing {
  /** null: Der Servertyp unterstuetzt weder Mods noch Plugins. */
  kind: ContentKind | null;
  dirName: string | null;
  /**
   * Loader fuer die Katalogsuche, klein geschrieben (`fabric`, `neoforge`).
   * Bei einem Modpack der tatsaechliche Loader, nicht "modpack". null bei
   * Plugins und bei Servern ohne Loader.
   */
  loader: string | null;
  /** Minecraft-Version des Servers – Vorauswahl im Katalog. */
  mcVersion: string;
  items: ContentFile[];
}

export interface PlayerInfo {
  online: number;
  max: number;
  players: string[];
  available: boolean;
}

export interface PanelUser {
  id: string;
  email: string;
  username: string;
  role: Role;
  active: boolean;
  totpEnabled: boolean;
  createdAt: string;
  _count?: { ownedServers: number; memberships: number };
}

export type AutomationTrigger = 'SCHEDULE' | 'ON_CRASH';
export type AutomationAction =
  | 'COMMAND' | 'BACKUP' | 'RESTART' | 'START' | 'STOP' | 'MODPACK_UPDATE';

export interface Automation {
  id: string;
  name: string;
  enabled: boolean;
  trigger: AutomationTrigger;
  cron: string | null;
  action: AutomationAction;
  config: {
    command?: string;
    backupName?: string;
    note?: string;
    keepBackups?: number;
    /** Vorwarnung im Spielchat vor Neustart/Stopp, in Sekunden. */
    warnSeconds?: number;
  };
  onlyWhenRunning: boolean;
  lastRunAt: string | null;
  lastStatus: 'OK' | 'FEHLER' | 'UEBERSPRUNGEN' | null;
  lastMessage: string | null;
  runCount: number;
  createdAt: string;
  /** Vom Server erzeugter Klartext des Zeitplans. */
  scheduleText: string;
  nextRunAt: string | null;
  /** Konto, mit dessen Rechten die Automation läuft. */
  runsAs?: string | null;
}

export type NotifyChannelType = 'DISCORD' | 'WEBHOOK';

export interface NotifyChannel {
  id: string;
  name: string;
  enabled: boolean;
  type: NotifyChannelType;
  /** Gekuerzte Ziel-URL – das Token bleibt auf dem Server. */
  targetMasked: string;
  events: string[];
  global: boolean;
  lastSentAt: string | null;
  lastStatus: 'OK' | 'FEHLER' | null;
  lastMessage: string | null;
  sentCount: number;
}

export interface NotifyEventInfo {
  key: string;
  label: string;
  standard: boolean;
}

export interface NotifyListResponse {
  channels: NotifyChannel[];
  globalChannels?: NotifyChannel[];
  catalog: NotifyEventInfo[];
  defaults: string[];
  canManage: boolean;
}

/** Auswertung des Protokolls nach einem Absturz – siehe CrashDialog. */
export interface CrashSuspect {
  filename: string | null;
  reference: string;
  enabled: boolean;
}

export interface CrashDiagnosis {
  headline: string;
  reason: string;
  suspect: CrashSuspect | null;
  excerpt: string[];
}

// ---------------------------------------------------------------- Nodes ---

export interface NodeMetrics {
  cpus: number;
  load: [number, number, number];
  memTotalMb: number;
  memAvailableMb: number;
  diskTotalMb: number;
  diskFreeMb: number;
  dockerVersion: string;
  hostname: string;
}

export interface NodeOverview {
  /** `null` = Hauptserver */
  id: string | null;
  name: string;
  local: boolean;
  /** Verbindungsart, `null` beim Hauptserver */
  connection: 'wireguard' | 'direct' | null;
  /** `windows` = Docker Desktop, `null` beim Hauptserver */
  platform: 'linux' | 'windows' | null;
  publicHost: string;
  listenPort: number | null;
  tunnelIp: string | null;
  dataRoot: string;
  agentVersion: string;
  lastSeenAt: string | null;
  createdAt: string | null;
  status: 'online' | 'offline' | 'pending';
  error: string | null;
  handshakeAt: string | null;
  metrics: NodeMetrics | null;
  servers: number;
  allocatedMemoryMb: number;
  /** Laufendes oder letztes Agent-Update seit dem Panel-Start */
  update?: NodeUpdate | null;
}

export interface NodeUpdate {
  state: 'running' | 'done' | 'failed';
  message: string;
  image: string;
  fromVersion: string;
  toVersion: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface NodesResponse {
  tunnel: { up: boolean; error: string | null; mode: 'kernel' | 'userspace' | null; panelIp: string };
  image: string;
  /** Fassung des Panels – weicht der Agent davon ab, gibt es ein Update */
  panelVersion?: string;
  nodes: NodeOverview[];
}

export interface NodeInstall {
  id?: string;
  command: string;
  script: string;
  uninstall: string;
}
