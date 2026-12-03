import type { FastifyInstance } from 'fastify';
import type { Server } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../db.js';
import { config } from '../config.js';
import { audit, authenticate, getServerAccess, requireServer } from '../auth/context.js';
import { ALL_PERMISSIONS, PERMISSIONS } from '../auth/permissions.js';
import { invalidateSocketAccess } from '../ws/io.js';
import { badRequest, forbidden } from '../lib/errors.js';
import * as dockerSvc from '../services/docker.js';
import { listPlayers } from '../services/rcon.js';
import { sendServerCommand } from '../services/consoleCommand.js';
import {
  createServer,
  deleteServer,
  serializeServer,
  serverDiskUsage,
  updateServerSettings,
} from '../services/serverManager.js';
import { assertMemoryAllowed, quotaState } from '../services/quota.js';
import { getPublicHost } from '../services/settings.js';
import { getProxyConfig, normalizeHostnames, syncProxyRoutes } from '../services/proxy.js';
import { withServerOperation, withQueuedOperation } from '../services/operations.js';
import { cloneServer } from '../services/serverClone.js';
import { runTask } from '../services/tasks.js';
import { getNode, pickNodeForServer } from '../services/nodes.js';
import { migrateServer } from '../services/nodeMigration.js';
import { getTickMetrics } from '../services/tickMetrics.js';
import { endStandby, sendToSleep, STANDBY_MAX_MINUTES, STANDBY_MIN_MINUTES } from '../services/standby.js';
import { presentedState } from '../lib/standbyState.js';
import reinstallRoutes from './reinstall.js';
import serverImportRoutes from './serverImport.js';

import filesRoutes from './files.js';
import configRoutes from './config.js';
import backupRoutes from './backups.js';
import worldRoutes from './worlds.js';
import { getPlayerStats, RETENTION_DAYS } from '../services/playerStats.js';
import modpackRoutes from './modpacks.js';
import contentRoutes from './content.js';
import memberRoutes from './members.js';
import automationRoutes from './automations.js';
import notificationRoutes from './notifications.js';
import assistantRoutes from './assistant.js';
import portRoutes from './ports.js';
import worldMapRoutes from './worldmap.js';
import teamRoutes from './teams.js';

const SERVER_TYPES = [
  'VANILLA', 'PAPER', 'PURPUR', 'SPIGOT', 'FABRIC', 'FORGE', 'NEOFORGE', 'QUILT', 'MODPACK',
] as const;

const createSchema = z.object({
  name: z.string().min(2).max(48),
  description: z.string().max(280).optional(),
  type: z.enum(SERVER_TYPES).default('PAPER'),
  mcVersion: z.string().min(1).default('LATEST'),
  memoryMb: z.number().int().min(512).max(65536).default(4096),
  port: z.number().int().min(1024).max(65535).optional(),
  ownerId: z.string().optional(),
  quotaDiskMb: z.number().int().min(0).max(10_000_000).optional(),
  quotaBackups: z.number().int().min(0).max(500).optional(),
  quotaMemoryMb: z.number().int().min(0).max(65536).optional(),
  /** Node-ID, `null`/fehlend = Hauptserver, `auto` = Lastverteilung */
  nodeId: z.string().min(1).nullable().optional(),
});

/** Kontingente – nur Administratoren duerfen sie setzen. */
const quotaSchema = z.object({
  quotaDiskMb: z.number().int().min(0).max(10_000_000).optional(),
  quotaBackups: z.number().int().min(0).max(500).optional(),
  quotaMemoryMb: z.number().int().min(0).max(65536).optional(),
});

const updateSchema = z.object({
  port: z.number().int().min(1024).max(65535).optional(),
  name: z.string().min(2).max(48).optional(),
  description: z.string().max(280).optional(),
  type: z.enum(SERVER_TYPES).optional(),
  mcVersion: z.string().min(1).optional(),
  memoryMb: z.number().int().min(512).max(65536).optional(),
  autoStart: z.boolean().optional(),
  standbyEnabled: z.boolean().optional(),
  standbyMinutes: z.number().int().min(STANDBY_MIN_MINUTES).max(STANDBY_MAX_MINUTES).optional(),
  // Namen wie in einer Shell: ein „=“ im Namen würde Docker als Wert einer
  // anderen (geschützten) Variable lesen.
  extraEnv: z.record(
    z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/, 'Ungültiger Variablenname'),
    z.string().max(4096).regex(/^[^\0\r\n]*$/, 'Ungültiger Wert'),
  ).refine((env) => Object.keys(env).length <= 100, 'Zu viele Variablen').optional(),
});

/**
 * Verglichen wird gegen den gespeicherten Stand: nur eine echte Änderung ist
 * verboten. Sonst könnte ein Nicht-Admin an einem Server mit gesetztem
 * MC_IMAGE gar nichts mehr speichern – die Oberfläche schickt extraEnv immer
 * vollständig zurück.
 */
function assertProtectedEnvUnchanged(server: Server, next: Record<string, string>): void {
  const current = (server.extraEnv ?? {}) as Record<string, string>;
  // Unabhängig von Groß-/Kleinschreibung vergleichen – sicher ist sicher.
  const value = (env: Record<string, string>, key: string) =>
    Object.entries(env).find(([name]) => name.toUpperCase() === key)?.[1] ?? '';
  const names = new Set([...Object.keys(next), ...Object.keys(current)].map((name) => name.toUpperCase()));
  const changed = [...names].filter((key) => dockerSvc.isProtectedEnvKey(key) && value(next, key) !== value(current, key));
  // TYPE=CUSTOM startet ein beliebiges Jar – das ist Administratorsache.
  if (value(next, 'TYPE').toUpperCase() === 'CUSTOM' && value(current, 'TYPE').toUpperCase() !== 'CUSTOM') changed.push('TYPE=CUSTOM');
  if (changed.length > 0) {
    throw forbidden(`Nur ein Administrator kann ${changed.join(', ')} ändern`);
  }
}

const powerSchema = z.object({
  action: z.enum(['start', 'stop', 'restart', 'kill']),
});

const commandSchema = z.object({
  command: z.string().min(1).max(1000).regex(/^[^\r\n\0]+$/, 'Ungültiger Befehl'),
});

/** Letzte Zeilen eines Aufgabenprotokolls, an einer Zeilengrenze abgeschnitten. */
export function logTail(log: string | null, maxChars = 12_000): string {
  if (!log || log.length <= maxChars) return log ?? '';
  const tail = log.slice(-maxChars);
  const newline = tail.indexOf('\n');
  return newline >= 0 ? tail.slice(newline + 1) : tail;
}

export default async function serverRoutes(app: FastifyInstance) {
  app.addHook('preHandler', authenticate);
  await app.register(serverImportRoutes);

  // --- Liste -------------------------------------------------------------
  app.get('/', async (req) => {
    const user = req.user!;
    const servers =
      user.role === 'ADMIN'
        ? await prisma.server.findMany({ orderBy: { createdAt: 'asc' }, include: { hostnames: { orderBy: { position: 'asc' } } } })
        : await prisma.server.findMany({
            where: {
              OR: [{ ownerId: user.id }, { members: { some: { userId: user.id } } }],
            },
            orderBy: { createdAt: 'asc' },
            include: { hostnames: { orderBy: { position: 'asc' } } },
          });

    return Promise.all(servers.map((s) => serializeServer(s, { withStats: true })));
  });

  // --- Anlegen -----------------------------------------------------------
  app.post('/', async (req, reply) => {
    const user = req.user!;

    // Server anlegen ist Administratorensache: an einem Server haengen RAM,
    // Plattenplatz und ein Port. Freunde bekommen Zugriff auf einen
    // bestehenden Server (Tab "Zugriff"), statt sich selbst welche anzulegen.
    if (user.role !== 'ADMIN') {
      throw forbidden('Nur Administratoren können Server anlegen');
    }

    const data = createSchema.parse(req.body);
    const nodeId = data.nodeId === 'auto'
      ? await pickNodeForServer(data.memoryMb)
      : data.nodeId ? (await getNode(data.nodeId)).id : null;

    const server = await createServer({
      nodeId,
      quota: {
        quotaDiskMb: data.quotaDiskMb ?? 0,
        quotaBackups: data.quotaBackups ?? 0,
        quotaMemoryMb: data.quotaMemoryMb ?? 0,
      },
      name: data.name,
      description: data.description,
      ownerId: data.ownerId ?? user.id,
      type: data.type,
      mcVersion: data.mcVersion,
      memoryMb: data.memoryMb,
      port: data.port,
    });

    await audit(user.id, server.id, 'server.create', server.name);
    reply.code(201);
    return serializeServer(server);
  });

  // --- Detail ------------------------------------------------------------
  app.post('/:id/clone', async req => {
    const access = await requireServer(req, PERMISSIONS.FILES_READ);
    if (!access.isAdmin) throw forbidden('Nur Administratoren können Testserver anlegen');
    const body = z.object({ name: z.string().trim().min(2).max(48), includeWorld: z.boolean().default(false) }).parse(req.body);
    const taskId = await runTask(access.server.id, 'server.clone', async task => {
      const copy = await cloneServer(access.server, body, task);
      await audit(req.user!.id, copy.id, 'server.clone', `Testkopie von ${access.server.name}`);
    });
    return { taskId };
  });

  // --- Umzug auf eine andere Node ------------------------------------------
  app.post('/:id/migrate', async (req) => {
    const access = await requireServer(req);
    if (!access.isAdmin) throw forbidden('Nur Administratoren können Server umziehen');
    const body = z.object({ nodeId: z.string().min(1).nullable() }).parse(req.body);
    const target = body.nodeId ? (await getNode(body.nodeId)).id : null;
    if ((access.server.nodeId ?? null) === target) throw badRequest('Der Server liegt bereits dort.');
    const taskId = await runTask(access.server.id, 'server.migrate', async (task) => {
      await migrateServer(access.server, target, task, req.user!.id);
    });
    return { taskId };
  });

  app.get('/:id', async (req) => {
    const access = await requireServer(req);
    const [serialized, disk, quota, owner, members] = await Promise.all([
      serializeServer(access.server, { withStats: true }),
      serverDiskUsage(access.server),
      quotaState(access.server),
      prisma.user.findUnique({
        where: { id: access.server.ownerId },
        select: { id: true, username: true },
      }),
      prisma.serverMember.count({ where: { serverId: access.server.id } }),
    ]);

    return {
      ...serialized,
      owner,
      memberCount: members,
      disk,
      quota,
      permissions: access.permissions,
      isOwner: access.isOwner,
      isAdmin: access.isAdmin,
      rcon: access.isOwner || access.isAdmin ? { port: access.server.rconPort } : null,
      publicHost: await getPublicHost(),
    };
  });

  app.patch('/:id', async (req) => {
    const access = await requireServer(req, PERMISSIONS.SETTINGS_EDIT);
    const data = updateSchema.parse(req.body);
    const quota = quotaSchema.parse(req.body);
    if (data.port !== undefined && !access.isAdmin) throw forbidden('Ports ändern nur Administratoren');
    if (data.port !== undefined) {
      const proxy = await getProxyConfig();
      if (proxy.enabled && data.port === proxy.port) throw badRequest('Dieser Port ist für den Minecraft-Proxy reserviert');
    }

    const wantsQuota = Object.values(quota).some((v) => v !== undefined);
    if (wantsQuota && !access.isAdmin) {
      throw forbidden('Kontingente kann nur ein Administrator ändern');
    }
    if (data.extraEnv !== undefined && !access.isAdmin) {
      assertProtectedEnvUnchanged(access.server, data.extraEnv);
    }
    if (data.memoryMb !== undefined) {
      assertMemoryAllowed(access.server, data.memoryMb, access.isAdmin);
    }

    const { server, recreated } = await updateServerSettings(access.server, {
      ...data,
      ...(wantsQuota ? quota : {}),
    });
    // Standby abgeschaltet: ein schlafender Server ist danach einfach aus.
    if (data.standbyEnabled === false && server.standbySince) await endStandby(server);
    await audit(req.user!.id, server.id, 'server.update', Object.keys(data).join(', '));
    return { ...(await serializeServer(server)), recreated };
  });

  app.delete('/:id', async (req) => {
    const access = await requireServer(req);
    if (!access.isOwner && !access.isAdmin) throw forbidden('Nur der Besitzer kann den Server löschen');
    const deleteFiles = (req.query as { files?: string }).files !== 'keep';
    await deleteServer(access.server, deleteFiles);
    await syncProxyRoutes();
    await audit(req.user!.id, null, 'server.delete', access.server.name);
    return { ok: true };
  });

  // Besitzerwechsel – sonst lässt sich ein Benutzer mit Servern nie löschen.
  app.post('/:id/owner', async (req) => {
    const access = await requireServer(req);
    if (!access.isAdmin) throw forbidden('Den Besitzer kann nur ein Administrator ändern');
    const body = z.object({
      userId: z.string().min(1),
      // Der bisherige Besitzer bleibt standardmäßig als Mitglied mit allen Rechten.
      keepPreviousOwner: z.boolean().default(true),
    }).parse(req.body);
    const server = access.server;
    if (body.userId === server.ownerId) throw badRequest('Dieser Benutzer besitzt den Server bereits');
    const target = await prisma.user.findUnique({ where: { id: body.userId } });
    if (!target) throw badRequest('Benutzer nicht gefunden');
    if (!target.active) throw badRequest('Deaktivierte Benutzer können keinen Server übernehmen');

    const previousOwnerId = server.ownerId;
    await prisma.$transaction(async (tx) => {
      // Der neue Besitzer hat ohnehin alle Rechte – eine Mitgliedschaft wäre doppelt.
      await tx.serverMember.deleteMany({ where: { serverId: server.id, userId: target.id } });
      await tx.server.update({ where: { id: server.id }, data: { ownerId: target.id } });
      if (body.keepPreviousOwner) {
        await tx.serverMember.create({
          data: { serverId: server.id, userId: previousOwnerId, permissions: ALL_PERMISSIONS },
        });
      } else {
        // Automationen laufen mit den Rechten ihres Erstellers; ohne Zugang würden
        // sie beim nächsten Lauf abgeschaltet. Der neue Besitzer übernimmt sie.
        await tx.automation.updateMany({
          where: { serverId: server.id, createdById: previousOwnerId },
          data: { createdById: target.id },
        });
      }
    });
    invalidateSocketAccess();
    await audit(req.user!.id, server.id, 'server.owner', `${previousOwnerId} → ${target.username}`);
    return { ok: true, owner: { id: target.id, username: target.username } };
  });

  app.put('/:id/proxy', async (req) => {
    const access = await requireServer(req);
    if (!access.isAdmin) throw forbidden('Subdomains verwalten nur Administratoren');
    const body = z.object({ hostnames: z.array(z.string()), directConnect: z.boolean() }).parse(req.body);
    const hostnames = normalizeHostnames(body.hostnames);
    return withServerOperation(access.server.id, 'Subdomains ändern', () => withQueuedOperation('panel-proxy', 'Proxy-Konfiguration', async () => {
      const previous = await prisma.serverHostname.findMany({ where: { serverId: access.server.id } });
      await prisma.$transaction(async tx => {
        await tx.serverHostname.deleteMany({ where: { serverId: access.server.id } });
        await tx.serverHostname.createMany({ data: hostnames.map((hostname, position) => ({ hostname, position, serverId: access.server.id })) });
      });
      let changedServer: Server | null = null;
      try {
        const proxy = await getProxyConfig();
        if (proxy.enabled && body.directConnect && access.server.port === proxy.port) throw badRequest('Direktport kollidiert mit dem Proxy-Port');
        const { server } = await updateServerSettings(access.server, { directConnect: body.directConnect });
        changedServer = server;
        await syncProxyRoutes();
        await audit(req.user!.id, server.id, 'proxy.hostnames', hostnames.join(', '));
        return serializeServer(server);
      } catch (err) {
        await prisma.$transaction(async tx => {
          await tx.serverHostname.deleteMany({ where: { serverId: access.server.id } });
          await tx.serverHostname.createMany({ data: previous });
        });
        if (changedServer && changedServer.directConnect !== access.server.directConnect) {
          await updateServerSettings(changedServer, { directConnect: access.server.directConnect });
        }
        await syncProxyRoutes().catch(() => {});
        throw err;
      }
    }));
  });

  // --- Power -------------------------------------------------------------
  app.post('/:id/power', async (req) => {
    const access = await requireServer(req, PERMISSIONS.POWER);
    const { action } = powerSchema.parse(req.body);
    const server = access.server;

    switch (action) {
      case 'start':
        await dockerSvc.start(server);
        break;
      case 'stop':
        await dockerSvc.stop(server);
        // Wer einen schlafenden Server stoppt, will ihn ganz aus haben.
        await endStandby(server);
        break;
      case 'restart':
        await dockerSvc.restart(server);
        break;
      case 'kill':
        await dockerSvc.kill(server);
        await endStandby(server);
        break;
    }

    await audit(req.user!.id, server.id, `server.${action}`, '');
    const fresh = await prisma.server.findUnique({ where: { id: server.id } }) ?? server;
    const result = await dockerSvc.getState(fresh);
    return { ok: true, ...result, state: presentedState(fresh, result.state) };
  });

  // Sofort schlafen legen – auch ohne eingeschalteten Automatik-Standby.
  app.post('/:id/standby', async (req) => {
    const access = await requireServer(req, PERMISSIONS.POWER);
    await sendToSleep(access.server, 'Von Hand in den Standby geschickt');
    await audit(req.user!.id, access.server.id, 'server.standby', '');
    return { ok: true, state: 'sleeping' as const };
  });

  // --- Konsole -----------------------------------------------------------
  app.get('/:id/logs', async (req) => {
    const access = await requireServer(req, PERMISSIONS.CONSOLE_READ);
    const requested = Number((req.query as { lines?: string }).lines ?? 400);
    const lines = Number.isFinite(requested) ? Math.min(2000, Math.max(50, Math.trunc(requested))) : 400;
    return { log: await dockerSvc.tailLogs(access.server, lines) };
  });

  app.post('/:id/command', async (req) => {
    const access = await requireServer(req, PERMISSIONS.CONSOLE_COMMAND);
    const { command } = commandSchema.parse(req.body);
    const server = access.server;

    const { state } = await dockerSvc.getState(server);
    if (state !== 'running') throw badRequest('Server läuft nicht');

    const clean = command.replace(/^\//, '');
    await audit(req.user!.id, server.id, 'server.command', clean.slice(0, 120));
    return { ok: true, ...(await sendServerCommand(server, clean)) };
  });

  // --- Spieler & Stats ---------------------------------------------------
  app.get('/:id/players', async (req) => {
    const access = await requireServer(req);
    const { state } = await dockerSvc.getState(access.server);
    if (state !== 'running') return { online: 0, max: 0, players: [], available: false };
    try {
      return { ...(await listPlayers(access.server)), available: true };
    } catch {
      return { online: 0, max: 0, players: [], available: false };
    }
  });

  /** Spielerverlauf und Spielzeit je Spieler (aus der Hintergrundabfrage). */
  app.get('/:id/players/stats', async (req) => {
    const access = await requireServer(req);
    const { days } = z.object({ days: z.coerce.number().int().min(1).max(RETENTION_DAYS).default(7) }).parse(req.query);
    return getPlayerStats(access.server.id, days);
  });

  app.get('/:id/stats', async (req) => {
    const access = await requireServer(req);
    const [state, stats, disk] = await Promise.all([
      dockerSvc.getState(access.server),
      dockerSvc.getStats(access.server),
      serverDiskUsage(access.server),
    ]);
    return { ...state, stats, disk, memoryLimitMb: access.server.memoryMb };
  });
  app.get('/:id/ticks', async req => {
    const access = await requireServer(req, PERMISSIONS.CONSOLE_READ);
    return getTickMetrics(access.server);
  });

  app.get('/:id/tasks', async (req) => {
    const access = await requireServer(req);
    const tasks = await prisma.task.findMany({
      where: { serverId: access.server.id },
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
    // Nur das Ende der Protokolle: die Oberfläche zeigt höchstens die letzten
    // 200 Zeilen, ein volles Protokoll hat bis zu 60 000 Zeichen – bei zwanzig
    // Aufgaben und Abfragen alle paar Sekunden wären das Megabytes.
    return tasks.map((task) => ({ ...task, log: logTail(task.log) }));
  });

  // --- Untergeordnete Bereiche ------------------------------------------
  await app.register(reinstallRoutes, { prefix: '/:id/reinstall' });
  await app.register(filesRoutes, { prefix: '/:id/files' });
  await app.register(configRoutes, { prefix: '/:id/config' });
  await app.register(backupRoutes, { prefix: '/:id/backups' });
  await app.register(worldRoutes, { prefix: '/:id/worlds' });
  await app.register(modpackRoutes, { prefix: '/:id/modpack' });
  await app.register(contentRoutes, { prefix: '/:id/content' });
  await app.register(memberRoutes, { prefix: '/:id/members' });
  await app.register(automationRoutes, { prefix: '/:id/automations' });
  await app.register(notificationRoutes, { prefix: '/:id/notifications' });
  await app.register(assistantRoutes, { prefix: '/:id/assistant' });
  await app.register(portRoutes, { prefix: '/:id/ports' });
  await app.register(worldMapRoutes, { prefix: '/:id/map' });
  await app.register(teamRoutes, { prefix: '/:id/teams' });
}

export { getServerAccess };
