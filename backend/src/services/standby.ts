import crypto from 'node:crypto';
import type Docker from 'dockerode';
import type { Server } from '@prisma/client';
import { prisma } from '../db.js';
import { config } from '../config.js';
import { conflict, HttpError } from '../lib/errors.js';
import { nodeIdOf, serverNodeLocation } from '../lib/serverLocation.js';
import * as dockerSvc from './docker.js';
import { isNodeReady, nodeDocker } from './nodeClients.js';
import { listPlayers } from './rcon.js';
import { waitForServerOperation, withServerOperation } from './operations.js';
import { containerIcon, containerNames } from './containerPresentation.js';
import { readJsonList, readProperties } from './properties.js';
import { getMapSettings } from './pregen.js';
import { notify } from './notify.js';
import { SLEEPER_SOURCE, WAKE_EXIT_CODE, WAKE_MARKER } from './standbySleeper.js';

/**
 * Standby: Ein Server, auf dem eine Weile niemand spielt, wird angehalten.
 * Damit Spieler ihn trotzdem einfach betreten können, übernimmt ein kleiner
 * Platzhalter-Container (siehe standbySleeper.ts) Spielport und Netz-Alias.
 * Versucht jemand beizutreten, beendet sich der Platzhalter und das Panel
 * startet den echten Server.
 *
 * Zustand: `standbySince` am Server. Gesetzt = schläft; jeder Start (von
 * Hand, Automatisierung, Aufwecken) löscht ihn über den Start-Hook.
 */

/** Klein, verbreitet und auf jedem Docker-Host schnell gezogen. */
export const SLEEPER_IMAGE = 'node:22-alpine';
export const LABEL_STANDBY = 'mcpanel.standby';
const LABEL_SIGNATURE = 'mcpanel.standby.signature';

export const STANDBY_MIN_MINUTES = 5;
export const STANDBY_MAX_MINUTES = 24 * 60;

const IDLE_TICK_MS = 60_000;
const SLEEPER_TICK_MS = 5_000;
/** So oft wird ein laufender Platzhalter gegen die Einstellungen geprüft. */
const RECHECK_MS = 60_000;

type Log = (msg: string) => void;
let log: Log = (msg) => console.log(msg);

// ---------------------------------------------------------------------------
// Platzhalter-Container
// ---------------------------------------------------------------------------

/** Spielernamen, die den Server wecken dürfen – leer heißt: alle. */
export async function wakeAllowList(serverId: string): Promise<string[]> {
  const props = await readProperties(serverId).catch(() => null);
  if (props?.values['white-list'] !== 'true') return [];
  // Operatoren kommen auch ohne Whitelist-Eintrag hinein.
  const entries = [
    ...await readJsonList<{ name?: unknown }>(serverId, 'whitelist.json'),
    ...await readJsonList<{ name?: unknown }>(serverId, 'ops.json'),
  ];
  const names = [...new Set(entries
    .map((entry) => (typeof entry.name === 'string' ? entry.name : ''))
    .filter((name) => /^[A-Za-z0-9_]{1,16}$/.test(name)))]
    .slice(0, 2000);
  // Whitelist an, aber leer: dann darf auch niemand wecken. „-“ ist als
  // Spielername unmöglich und hält die Liste nicht leer.
  return names.length ? names : ['-'];
}

/** Meldungen für Serverliste und Beitritt; „\n“ trennt Zeilen. */
function messages(server: Pick<Server, 'name'>) {
  const name = server.name.replace(/[\r\n§]/g, '');
  return {
    motd: `§e${name} §7schläft gerade.\\n§aZum Starten einfach beitreten.`,
    kick: `§a${name} wird gestartet …\\n\\n§7Bitte in etwa einer Minute erneut verbinden.`,
    deny: `§c${name} schläft.\\n\\n§7Nur Spieler auf der Whitelist können ihn aufwecken.`,
  };
}

interface SleeperSpec {
  options: Docker.ContainerCreateOptions;
  signature: string;
}

export async function sleeperSpec(server: Server): Promise<SleeperSpec> {
  const allow = await wakeAllowList(server.id);
  const text = messages(server);
  const env = [
    'PORT=25565',
    `STANDBY_MOTD=${text.motd}`,
    `STANDBY_KICK=${text.kick}`,
    `STANDBY_DENY=${text.deny}`,
    `STANDBY_ALLOW=${allow.join(',')}`,
  ];
  // Gleiche Regel wie beim echten Container: auf einer Node immer, sonst nur
  // mit Direktverbindung veröffentlichen. Ohne veröffentlichten Port erreicht
  // der Subdomain-Proxy den Platzhalter über den Netz-Alias.
  const publish = serverNodeLocation(server.id) !== null || server.directConnect !== false;
  const signature = crypto.createHash('sha256')
    .update(JSON.stringify([SLEEPER_IMAGE, SLEEPER_SOURCE, env, publish, server.port, server.containerName, config.dockerNetwork]))
    .digest('hex')
    .slice(0, 16);

  const options: Docker.ContainerCreateOptions = {
    name: `${containerNames(server)[0]}-standby`,
    Image: SLEEPER_IMAGE,
    Cmd: ['node', '-e', SLEEPER_SOURCE],
    Env: env,
    User: 'node',
    Labels: {
      [LABEL_STANDBY]: server.id,
      [LABEL_SIGNATURE]: signature,
      'mcpanel.name': `${server.name} (Standby)`,
      'net.unraid.docker.icon': containerIcon(server),
    },
    ExposedPorts: { '25565/tcp': {} },
    NetworkingConfig: {
      EndpointsConfig: { [config.dockerNetwork]: { Aliases: [server.containerName] } },
    },
    HostConfig: {
      NetworkMode: config.dockerNetwork,
      PortBindings: publish ? { '25565/tcp': [{ HostPort: String(server.port) }] } : {},
      RestartPolicy: { Name: 'no' },
      Memory: 64 * 1024 * 1024,
      PidsLimit: 64,
      ReadonlyRootfs: true,
      CapDrop: ['ALL'],
      SecurityOpt: ['no-new-privileges'],
    },
  };
  return { options, signature };
}

function standbyClient(server: Pick<Server, 'id'>): Docker {
  return dockerSvc.dockerFor(server);
}

async function listSleepers(client: Docker, serverId: string) {
  return client.listContainers({ all: true, filters: { label: [`${LABEL_STANDBY}=${serverId}`] } });
}

async function removeQuietly(client: Docker, id: string): Promise<void> {
  try {
    await client.getContainer(id).remove({ force: true });
  } catch (err) {
    if ((err as { statusCode?: number }).statusCode !== 404) throw err;
  }
}

/** Alle Platzhalter eines Servers entfernen (auf dem Daemon, auf dem er liegt). */
export async function removeSleepers(server: Pick<Server, 'id'>): Promise<void> {
  const client = standbyClient(server);
  for (const container of await listSleepers(client, server.id)) await removeQuietly(client, container.Id);
}

/**
 * Sorgt dafür, dass genau ein passender Platzhalter läuft. Muss unter der
 * Serversperre laufen: sonst könnte er den Port belegen, den ein gleichzeitig
 * gestarteter echter Server braucht.
 */
async function ensureSleeperUnlocked(server: Server): Promise<void> {
  const client = standbyClient(server);
  const spec = await sleeperSpec(server);
  let keep: string | null = null;
  for (const container of await listSleepers(client, server.id)) {
    if (!keep && container.State === 'running' && container.Labels?.[LABEL_SIGNATURE] === spec.signature) {
      keep = container.Id;
      continue;
    }
    await removeQuietly(client, container.Id);
  }
  if (keep) return;

  await dockerSvc.ensureNetwork(client);
  let container: Docker.Container;
  try {
    container = await client.createContainer(spec.options);
  } catch (err) {
    if ((err as { statusCode?: number }).statusCode !== 409) throw err;
    container = await client.createContainer({ ...spec.options, name: `${spec.options.name}-${server.id}` });
  }
  try {
    await container.start();
  } catch (err) {
    await container.remove({ force: true }).catch(() => {});
    const message = err instanceof Error ? err.message : String(err);
    if (/port is already allocated|address already in use|failed to bind host port/i.test(message)) {
      throw conflict(`Hostport ${server.port} ist belegt – der Standby-Platzhalter kann nicht lauschen.`);
    }
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Einschlafen und Aufwachen
// ---------------------------------------------------------------------------

/**
 * Legt den Server schlafen: stoppen, Platzhalter starten. Klappt der
 * Platzhalter nicht, läuft der Server wieder an – sonst stünde er ohne
 * jede Möglichkeit zum Aufwecken da.
 */
export async function sendToSleep(server: Server, reason: string): Promise<void> {
  const client = standbyClient(server);
  // Vor dem Stopp: ein fehlendes Abbild soll den Server nicht erst anhalten.
  await dockerSvc.ensureImage(SLEEPER_IMAGE, undefined, client);
  await withServerOperation(server.id, 'standby', async () => {
    const fresh = await prisma.server.findUnique({ where: { id: server.id } });
    if (!fresh) return;
    const { state } = await dockerSvc.getState(fresh);
    if (state !== 'running' && state !== 'starting') throw conflict('Der Server läuft nicht.');
    // Zuerst markieren: der Benachrichtigungs-Wächter soll den Stopp als
    // Standby erkennen und nicht „gestoppt“ melden.
    const since = new Date();
    await prisma.server.update({ where: { id: fresh.id }, data: { standbySince: since } });
    try {
      await dockerSvc.stop(fresh);
    } catch (err) {
      await prisma.server.update({ where: { id: fresh.id }, data: { standbySince: null } });
      throw err;
    }
    try {
      await ensureSleeperUnlocked({ ...fresh, standbySince: since });
    } catch (err) {
      await prisma.server.update({ where: { id: fresh.id }, data: { standbySince: null } });
      await dockerSvc.start(fresh).catch(() => {});
      throw err;
    }
  });
  log(`${server.name}: im Standby (${reason})`);
  await notify('server.standby', {
    serverId: server.id,
    serverName: server.name,
    title: `${server.name} schläft`,
    message: `${reason}. Der Server startet automatisch, sobald jemand beitreten will.`,
  }).catch(() => {});
}

/**
 * Beendet den Standby ohne zu starten: Platzhalter weg, Markierung weg. Läuft
 * vor jedem Start (Start-Hook) und wenn jemand den schlafenden Server stoppt.
 */
export async function endStandby(server: Pick<Server, 'id'>): Promise<void> {
  if (nodeIdOf(server.id) && !isNodeReady(nodeIdOf(server.id)!)) {
    await prisma.server.updateMany({ where: { id: server.id, NOT: { standbySince: null } }, data: { standbySince: null } });
    return;
  }
  await removeSleepers(server);
  await prisma.server.updateMany({ where: { id: server.id, NOT: { standbySince: null } }, data: { standbySince: null } });
  sleeperChecked.delete(server.id);
}

const waking = new Set<string>();

/** Startet den echten Server nach einem Beitrittsversuch. */
export async function wakeServer(server: Server, by: string | null): Promise<void> {
  if (waking.has(server.id)) return;
  waking.add(server.id);
  try {
    // Läuft gerade eine Sicherung, erst danach starten – der Spieler hat die
    // Meldung „gleich erneut verbinden“ ohnehin schon bekommen.
    await waitForServerOperation(server.id, 'start', async () => {
      const fresh = await prisma.server.findUnique({ where: { id: server.id } });
      if (!fresh?.standbySince) return;
      try {
        await dockerSvc.start(fresh);
      } catch (err) {
        // Wieder schlafen legen, damit der nächste Beitritt es erneut versucht.
        await prisma.server.update({ where: { id: fresh.id }, data: { standbySince: fresh.standbySince } });
        sleeperChecked.delete(fresh.id);
        throw err;
      }
    });
    log(`${server.name}: aus dem Standby geweckt${by ? ` von ${by}` : ''}`);
    await prisma.auditLog.create({ data: { userId: null, serverId: server.id, action: 'server.wake', detail: by ?? '' } }).catch(() => {});
    await notify('server.standby', {
      serverId: server.id,
      serverName: server.name,
      title: `${server.name} wird geweckt`,
      message: by ? `${by} möchte spielen – der Server startet.` : 'Jemand möchte spielen – der Server startet.',
    }).catch(() => {});
  } catch (err) {
    log(`${server.name}: Aufwecken fehlgeschlagen – ${err instanceof Error ? err.message : err}`);
  } finally {
    waking.delete(server.id);
  }
}

/** Spielername aus dem Protokoll des Platzhalters (falls lesbar). */
export function wakeNameFromLog(log: string): string | null {
  const match = new RegExp(`${WAKE_MARKER} ("(?:[^"\\\\]|\\\\.)*")`).exec(log);
  if (!match) return null;
  try {
    const name = JSON.parse(match[1]);
    return typeof name === 'string' && /^[A-Za-z0-9_]{1,16}$/.test(name) ? name : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Überwachung
// ---------------------------------------------------------------------------

/** Zuletzt gesehene Aktivität (Spieler online o. Ä.) je wachem Server. */
const lastActive = new Map<string, number>();
/** Wann der Platzhalter eines schlafenden Servers zuletzt geprüft wurde. */
const sleeperChecked = new Map<string, number>();

async function pregenRunning(serverId: string): Promise<boolean> {
  const settings = await getMapSettings(serverId).catch(() => null);
  return settings?.job?.status === 'running' && !settings.job.autoPaused;
}

/**
 * Ein Leerlauf-Durchgang für einen wachen Server. Liefert `true`, wenn er
 * schlafen gelegt wurde. Exportiert für Tests.
 */
export async function checkIdle(server: Server, now = Date.now()): Promise<boolean> {
  if (!server.standbyEnabled || server.standbySince) {
    lastActive.delete(server.id);
    return false;
  }
  const nodeId = nodeIdOf(server.id);
  if (nodeId && !isNodeReady(nodeId)) return false;
  const { state } = await dockerSvc.getStateCached(server);
  if (state !== 'running') {
    lastActive.delete(server.id);
    return false;
  }
  // Unbekannt zählt als aktiv: ein Modpack, dessen RCON noch nicht antwortet,
  // ist vielleicht gerade voll besetzt.
  const online = await listPlayers(server).then((list) => list.online, () => null);
  const busy = online === null || online > 0 || await pregenRunning(server.id);
  if (busy || !lastActive.has(server.id)) {
    lastActive.set(server.id, now);
    return false;
  }
  const minutes = Math.min(STANDBY_MAX_MINUTES, Math.max(STANDBY_MIN_MINUTES, server.standbyMinutes));
  if (now - lastActive.get(server.id)! < minutes * 60_000) return false;
  try {
    await sendToSleep(server, `${minutes} Minuten ohne Spieler`);
  } catch (err) {
    // Eine laufende Sicherung o. Ä.: beim nächsten Durchgang erneut.
    if (!(err instanceof HttpError && err.statusCode === 409)) throw err;
    return false;
  }
  lastActive.delete(server.id);
  return true;
}

/**
 * Ein Durchgang für einen schlafenden Server: Wurde der Platzhalter durch
 * einen Beitrittsversuch beendet? Läuft er noch mit den aktuellen
 * Einstellungen (Port, Whitelist)? Exportiert für Tests.
 */
export async function tendSleeping(server: Server, now = Date.now()): Promise<void> {
  const nodeId = nodeIdOf(server.id);
  if (nodeId && !isNodeReady(nodeId)) return;
  const client = standbyClient(server);
  const sleepers = await listSleepers(client, server.id);

  for (const container of sleepers) {
    if (container.State === 'running') continue;
    const info = await client.getContainer(container.Id).inspect().catch(() => null);
    if (info?.State.ExitCode !== WAKE_EXIT_CODE) continue;
    const raw = await client.getContainer(container.Id).logs({ stdout: true, stderr: false, tail: 50 }).catch(() => null);
    const by = raw ? wakeNameFromLog(Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw)) : null;
    void wakeServer(server, by);
    return;
  }

  const healthy = sleepers.some((container) => container.State === 'running');
  if (healthy && now - (sleeperChecked.get(server.id) ?? 0) < RECHECK_MS) return;

  await dockerSvc.ensureImage(SLEEPER_IMAGE, undefined, client);
  try {
    await withServerOperation(server.id, 'standby', async () => {
      const fresh = await prisma.server.findUnique({ where: { id: server.id } });
      if (!fresh?.standbySince) return;
      // Von außen gestartet (Unraid, docker start): dann ist er wach.
      const { state } = await dockerSvc.getState(fresh);
      if (state === 'running' || state === 'starting') {
        await endStandby(fresh);
        return;
      }
      await ensureSleeperUnlocked(fresh);
    });
    sleeperChecked.set(server.id, now);
  } catch (err) {
    // Gerade läuft ein Start oder eine Sicherung – im nächsten Takt erneut.
    if (err instanceof HttpError && err.statusCode === 409 && /läuft für diesen Server bereits/.test(err.message)) return;
    throw err;
  }
}

/**
 * Räumt Platzhalter weg, die zu keinem schlafenden Server (mehr) gehören:
 * gelöschte Server, beendeter Standby, Umzug auf eine andere Node.
 */
async function sweepOrphans(sleeping: Set<string>): Promise<void> {
  const rows = await prisma.server.findMany({ select: { nodeId: true }, distinct: ['nodeId'] });
  const daemons = new Set<string | null>([null, ...rows.map((row) => row.nodeId)]);
  for (const nodeId of daemons) {
    if (nodeId && !isNodeReady(nodeId)) continue;
    const client = nodeId ? nodeDocker(nodeId) : dockerSvc.docker;
    const containers = await client.listContainers({ all: true, filters: { label: [LABEL_STANDBY] } }).catch(() => []);
    for (const container of containers) {
      const serverId = container.Labels?.[LABEL_STANDBY] ?? '';
      if (sleeping.has(serverId) && nodeIdOf(serverId) === nodeId) continue;
      await removeQuietly(client, container.Id).catch(() => {});
    }
  }
}

let idleTimer: NodeJS.Timeout | null = null;
let sleeperTimer: NodeJS.Timeout | null = null;

export function startStandbyMonitor(logger: Log): void {
  if (idleTimer) return;
  log = logger;

  let idleBusy = false;
  const idle = () => {
    if (idleBusy) return;
    idleBusy = true;
    void (async () => {
      const servers = await prisma.server.findMany({ where: { standbyEnabled: true, standbySince: null } });
      const ids = new Set(servers.map((server) => server.id));
      for (const id of lastActive.keys()) if (!ids.has(id)) lastActive.delete(id);
      for (const server of servers) {
        await checkIdle(server).catch((err) => log(`Standby für ${server.name}: ${err instanceof Error ? err.message : err}`));
      }
    })().catch((err) => log(`Standby: ${err instanceof Error ? err.message : err}`)).finally(() => { idleBusy = false; });
  };

  let sleeperBusy = false;
  let tick = 0;
  const tend = () => {
    if (sleeperBusy) return;
    sleeperBusy = true;
    tick += 1;
    void (async () => {
      const servers = await prisma.server.findMany({ where: { NOT: { standbySince: null } } });
      for (const server of servers) {
        await tendSleeping(server).catch((err) => log(`Standby-Platzhalter für ${server.name}: ${err instanceof Error ? err.message : err}`));
      }
      // Etwa einmal pro Minute nach verwaisten Platzhaltern sehen.
      if (tick % 12 === 1) await sweepOrphans(new Set(servers.map((server) => server.id)));
    })().catch((err) => log(`Standby: ${err instanceof Error ? err.message : err}`)).finally(() => { sleeperBusy = false; });
  };

  idleTimer = setInterval(idle, IDLE_TICK_MS);
  idleTimer.unref();
  sleeperTimer = setInterval(tend, SLEEPER_TICK_MS);
  sleeperTimer.unref();
  tend();
}
