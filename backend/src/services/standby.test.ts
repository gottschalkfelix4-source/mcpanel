import { spawn, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import type { Server } from '@prisma/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SLEEPER_SOURCE, WAKE_EXIT_CODE } from './standbySleeper.js';
import { presentedState } from '../lib/standbyState.js';

const m = vi.hoisted(() => ({
  state: 'running',
  players: 0 as number | null,
  pregen: null as null | { status: string; autoPaused: string | null },
  props: {} as Record<string, string>,
  lists: {} as Record<string, { name: string }[]>,
  rows: new Map<string, Record<string, unknown>>(),
  calls: [] as string[],
  sleepers: [] as { Id: string; State: string; Labels: Record<string, string>; exitCode?: number; log?: string }[],
  startFails: false,
}));

vi.mock('../db.js', () => ({
  prisma: {
    server: {
      findUnique: async ({ where }: { where: { id: string } }) => m.rows.get(where.id) ?? null,
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const row = { ...m.rows.get(where.id), ...data };
        m.rows.set(where.id, row);
        m.calls.push(`update:${JSON.stringify(data)}`);
        return row;
      },
      updateMany: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        m.rows.set(where.id, { ...m.rows.get(where.id), ...data });
        m.calls.push(`updateMany:${JSON.stringify(data)}`);
        return { count: 1 };
      },
      findMany: async () => [],
    },
    auditLog: { create: async () => ({}) },
  },
}));

const fakeContainer = (id: string) => ({
  inspect: async () => ({ State: { ExitCode: m.sleepers.find((c) => c.Id === id)?.exitCode ?? 0 } }),
  logs: async () => Buffer.from(m.sleepers.find((c) => c.Id === id)?.log ?? ''),
  remove: async () => { m.calls.push(`remove:${id}`); m.sleepers = m.sleepers.filter((c) => c.Id !== id); },
  start: async () => { m.calls.push(`start-sleeper:${id}`); },
});
const client = {
  listContainers: async () => m.sleepers,
  getContainer: (id: string) => fakeContainer(id),
  createContainer: async (opts: { Labels: Record<string, string> }) => {
    m.calls.push('create-sleeper');
    m.sleepers.push({ Id: 'neu', State: 'running', Labels: opts.Labels });
    return fakeContainer('neu');
  },
};
vi.mock('./docker.js', () => ({
  docker: client,
  dockerFor: () => client,
  getState: async () => ({ state: m.state }),
  getStateCached: async () => ({ state: m.state }),
  ensureImage: async () => { m.calls.push('ensure-image'); },
  ensureNetwork: async () => {},
  stop: async () => { m.calls.push('stop'); m.state = 'stopped'; },
  start: async () => {
    m.calls.push('start');
    if (m.startFails) throw new Error('kaputt');
    m.state = 'running';
  },
}));
vi.mock('./rcon.js', () => ({
  listPlayers: async () => {
    if (m.players === null) throw new Error('RCON nicht bereit');
    return { online: m.players, max: 20, players: [] };
  },
}));
vi.mock('./pregen.js', () => ({ getMapSettings: async () => ({ job: m.pregen }) }));
vi.mock('./properties.js', () => ({
  readProperties: async () => ({ exists: true, values: m.props, extra: {} }),
  readJsonList: async (_id: string, file: string) => m.lists[file] ?? [],
}));
vi.mock('./notify.js', () => ({ notify: async (event: string) => { m.calls.push(`notify:${event}`); } }));
vi.mock('./nodeClients.js', () => ({ isNodeReady: () => true, nodeDocker: () => client }));
vi.mock('../lib/serverLocation.js', () => ({ nodeIdOf: () => null, serverNodeLocation: () => null }));

const standby = await import('./standby.js');

const server = (extra: Partial<Server> = {}): Server => ({
  id: 'srv', name: 'Survival', containerName: 'mc-srv', port: 25570, directConnect: true,
  type: 'PAPER', extraEnv: {}, modpackIconUrl: null,
  standbyEnabled: true, standbyMinutes: 10, standbySince: null, ...extra,
}) as unknown as Server;

beforeEach(() => {
  m.state = 'running'; m.players = 0; m.pregen = null; m.props = {}; m.lists = {};
  m.rows = new Map(); m.calls = []; m.sleepers = []; m.startFails = false;
  m.rows.set('srv', server() as unknown as Record<string, unknown>);
});

describe('presentedState', () => {
  it('zeigt einen schlafenden, gestoppten Server als „sleeping“', () => {
    expect(presentedState({ standbySince: new Date() }, 'stopped')).toBe('sleeping');
    expect(presentedState({ standbySince: new Date() }, 'missing')).toBe('sleeping');
    expect(presentedState({ standbySince: new Date() }, 'running')).toBe('running');
    expect(presentedState({ standbySince: null }, 'stopped')).toBe('stopped');
  });
});

describe('wakeAllowList', () => {
  it('lässt ohne Whitelist jeden wecken', async () => {
    expect(await standby.wakeAllowList('srv')).toEqual([]);
  });

  it('nimmt Whitelist und Operatoren, verwirft ungültige Namen', async () => {
    m.props = { 'white-list': 'true' };
    m.lists = { 'whitelist.json': [{ name: 'Alex' }, { name: 'böse;name' }], 'ops.json': [{ name: 'Steve' }, { name: 'Alex' }] };
    expect(await standby.wakeAllowList('srv')).toEqual(['Alex', 'Steve']);
  });

  it('sperrt bei leerer Whitelist alle aus', async () => {
    m.props = { 'white-list': 'true' };
    expect(await standby.wakeAllowList('srv')).toEqual(['-']);
  });
});

describe('sleeperSpec', () => {
  it('veröffentlicht den Spielport nur mit Direktverbindung und trägt den Netz-Alias', async () => {
    const direct = await standby.sleeperSpec(server());
    expect(direct.options.HostConfig?.PortBindings).toEqual({ '25565/tcp': [{ HostPort: '25570' }] });
    expect(direct.options.NetworkingConfig?.EndpointsConfig?.[Object.keys(direct.options.NetworkingConfig!.EndpointsConfig!)[0]].Aliases).toEqual(['mc-srv']);
    // Kein mcpanel.server-Label: sonst fände die Containersuche zwei Treffer.
    expect(direct.options.Labels).not.toHaveProperty('mcpanel.server');
    const proxied = await standby.sleeperSpec(server({ directConnect: false }));
    expect(proxied.options.HostConfig?.PortBindings).toEqual({});
    expect(proxied.signature).not.toBe(direct.signature);
  });
});

describe('checkIdle', () => {
  it('legt den Server erst nach der eingestellten Zeit ohne Spieler schlafen', async () => {
    const t0 = 1_000_000;
    expect(await standby.checkIdle(server(), t0)).toBe(false);
    expect(await standby.checkIdle(server(), t0 + 9 * 60_000)).toBe(false);
    expect(m.calls).not.toContain('stop');
    expect(await standby.checkIdle(server(), t0 + 10 * 60_000)).toBe(true);
    expect(m.calls).toEqual(expect.arrayContaining(['ensure-image', 'stop', 'create-sleeper', 'notify:server.standby']));
    // Erst markieren, dann stoppen – der Wächter soll keinen normalen Stopp melden.
    expect(m.calls.findIndex((c) => c.startsWith('update:{"standbySince"'))).toBeLessThan(m.calls.indexOf('stop'));
    expect(m.rows.get('srv')?.standbySince).toBeInstanceOf(Date);
  });

  it('zählt Spieler, unbekannte Spielerzahl und Vorgenerierung als Aktivität', async () => {
    const t0 = 1_000_000;
    await standby.checkIdle(server(), t0);
    m.players = 2;
    await standby.checkIdle(server(), t0 + 8 * 60_000);
    m.players = 0;
    expect(await standby.checkIdle(server(), t0 + 12 * 60_000)).toBe(false);
    m.players = null;
    expect(await standby.checkIdle(server(), t0 + 30 * 60_000)).toBe(false);
    m.players = 0;
    m.pregen = { status: 'running', autoPaused: null };
    expect(await standby.checkIdle(server(), t0 + 60 * 60_000)).toBe(false);
    expect(m.calls).not.toContain('stop');
  });

  it('tut nichts, wenn Standby aus ist oder der Server nicht läuft', async () => {
    expect(await standby.checkIdle(server({ standbyEnabled: false }), 0)).toBe(false);
    m.state = 'stopped';
    expect(await standby.checkIdle(server(), 0)).toBe(false);
    expect(await standby.checkIdle(server(), 3600_000)).toBe(false);
    expect(m.calls).toEqual([]);
  });

  it('startet den Server wieder, wenn der Platzhalter nicht lauschen kann', async () => {
    client.createContainer = (async () => ({
      ...fakeContainer('neu'),
      start: async () => { throw new Error('Bind for 0.0.0.0:25570 failed: port is already allocated'); },
    })) as never;
    await expect(standby.sendToSleep(server(), 'Test')).rejects.toThrow(/Hostport 25570/);
    expect(m.calls).toContain('start');
    expect(m.rows.get('srv')?.standbySince).toBeNull();
  });
});

describe('tendSleeping', () => {
  beforeEach(() => {
    client.createContainer = (async (opts: { Labels: Record<string, string> }) => {
      m.calls.push('create-sleeper');
      m.sleepers.push({ Id: 'neu', State: 'running', Labels: opts.Labels });
      return fakeContainer('neu');
    }) as never;
    m.state = 'stopped';
    m.rows.set('srv', server({ standbySince: new Date() }) as unknown as Record<string, unknown>);
  });

  it('weckt den Server, wenn der Platzhalter nach einem Beitritt endet', async () => {
    m.sleepers = [{ Id: 'alt', State: 'exited', Labels: {}, exitCode: WAKE_EXIT_CODE, log: 'MCPANEL_LISTEN 25565\nMCPANEL_WAKE "Alex"\n' }];
    await standby.tendSleeping(server({ standbySince: new Date() }));
    await vi.waitFor(() => expect(m.calls).toContain('notify:server.standby'));
    expect(m.calls).toContain('start');
  });

  it('legt einen fehlenden Platzhalter neu an', async () => {
    await standby.tendSleeping(server({ standbySince: new Date() }), 0);
    expect(m.calls).toContain('create-sleeper');
  });

  it('beendet den Standby, wenn der Server von außen gestartet wurde', async () => {
    m.state = 'running';
    m.sleepers = [{ Id: 'alt', State: 'exited', Labels: {}, exitCode: 0 }];
    await standby.tendSleeping(server({ standbySince: new Date() }), 0);
    expect(m.calls).toContain('remove:alt');
    expect(m.rows.get('srv')?.standbySince).toBeNull();
    expect(m.calls).not.toContain('create-sleeper');
  });

  it('bleibt im Standby, wenn das Aufwecken scheitert', async () => {
    m.startFails = true;
    const since = new Date();
    m.rows.set('srv', server({ standbySince: since }) as unknown as Record<string, unknown>);
    await standby.wakeServer(server({ standbySince: since }), 'Alex');
    expect(m.rows.get('srv')?.standbySince).toBe(since);
  });
});

describe('wakeNameFromLog', () => {
  it('liest nur gültige Spielernamen', () => {
    expect(standby.wakeNameFromLog('MCPANEL_WAKE "Alex_1"')).toBe('Alex_1');
    expect(standby.wakeNameFromLog('MCPANEL_WAKE "<script>"')).toBeNull();
    expect(standby.wakeNameFromLog('nichts')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Der echte Platzhalter-Prozess, über das Minecraft-Protokoll angesprochen
// ---------------------------------------------------------------------------

function varInt(v: number): Buffer {
  const out: number[] = [];
  let value = v >>> 0;
  do { let b = value & 0x7f; value >>>= 7; if (value) b |= 0x80; out.push(b); } while (value);
  return Buffer.from(out);
}
const mcString = (s: string) => { const b = Buffer.from(s, 'utf8'); return Buffer.concat([varInt(b.length), b]); };
const packet = (id: number, ...parts: Buffer[]) => { const body = Buffer.concat([varInt(id), ...parts]); return Buffer.concat([varInt(body.length), body]); };
const handshake = (port: number, next: number) => {
  const p = Buffer.alloc(2); p.writeUInt16BE(port);
  return packet(0, varInt(767), mcString('localhost'), p, varInt(next));
};
function readPacket(buf: Buffer): { id: number; payload: Buffer } | null {
  let off = 0; let len = 0; let shift = 0; let b;
  do { if (off >= buf.length) return null; b = buf[off++]; len |= (b & 0x7f) << shift; shift += 7; } while (b & 0x80);
  if (buf.length < off + len) return null;
  const body = buf.subarray(off, off + len);
  return { id: body[0], payload: body.subarray(1) };
}
const readMcString = (buf: Buffer) => {
  let off = 0; let len = 0; let shift = 0; let b;
  do { b = buf[off++]; len |= (b & 0x7f) << shift; shift += 7; } while (b & 0x80);
  return buf.toString('utf8', off, off + len);
};

async function exchange(port: number, ...packets: Buffer[]): Promise<{ id: number; payload: Buffer }> {
  return new Promise((resolve, reject) => {
    const sock = net.createConnection({ host: '127.0.0.1', port });
    let buf = Buffer.alloc(0);
    sock.on('connect', () => sock.write(Buffer.concat(packets)));
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      const p = readPacket(buf);
      if (p) { sock.destroy(); resolve(p); }
    });
    sock.on('error', reject);
    sock.setTimeout(5000, () => { sock.destroy(); reject(new Error('Zeitüberschreitung')); });
  });
}

describe('Platzhalter-Prozess', () => {
  let child: ChildProcess | null = null;
  afterEach(() => { child?.kill(); child = null; });

  async function launch(env: Record<string, string> = {}) {
    child = spawn(process.execPath, ['-e', SLEEPER_SOURCE], {
      env: { ...process.env, PORT: '0', STANDBY_MOTD: 'Schläft\\nZeile zwei', STANDBY_KICK: 'Startet', STANDBY_DENY: 'Nein', ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    const port = await new Promise<number>((resolve, reject) => {
      child!.stdout!.on('data', (d) => {
        out += d;
        const match = /MCPANEL_LISTEN (\d+)/.exec(out);
        if (match) resolve(Number(match[1]));
      });
      child!.on('exit', (code) => reject(new Error(`beendet mit ${code}`)));
    });
    return { port, output: () => out };
  }

  it('antwortet auf Status und Ping', async () => {
    const { port } = await launch();
    const status = await exchange(port, handshake(port, 1), packet(0));
    expect(status.id).toBe(0);
    const json = JSON.parse(readMcString(status.payload));
    expect(json.description.text).toBe('Schläft\nZeile zwei');
    expect(json.version.protocol).toBe(767);

    const payload = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]);
    const pong = await exchange(port, handshake(port, 1), packet(1, payload));
    expect(pong.id).toBe(1);
    expect(pong.payload.equals(payload)).toBe(true);
    expect(child!.exitCode).toBeNull();
  });

  it('trennt beim Beitritt mit Meldung und beendet sich zum Aufwecken', async () => {
    const { port, output } = await launch();
    const exited = new Promise<number | null>((resolve) => child!.on('exit', resolve));
    const kick = await exchange(port, handshake(port, 2), packet(0, mcString('Alex'), Buffer.alloc(16)));
    expect(kick.id).toBe(0);
    expect(JSON.parse(readMcString(kick.payload)).text).toBe('Startet');
    expect(await exited).toBe(WAKE_EXIT_CODE);
    expect(standby.wakeNameFromLog(output())).toBe('Alex');
  });

  it('lässt Spieler außerhalb der Whitelist nicht wecken', async () => {
    const { port } = await launch({ STANDBY_ALLOW: 'steve' });
    const deny = await exchange(port, handshake(port, 2), packet(0, mcString('Alex')));
    expect(JSON.parse(readMcString(deny.payload)).text).toBe('Nein');
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(child!.exitCode).toBeNull();
  });

  it('übersteht Müll und alte Pings', async () => {
    const { port } = await launch();
    await new Promise<void>((resolve) => {
      const sock = net.createConnection({ host: '127.0.0.1', port }, () => sock.write(Buffer.from([0xfe, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0x0f])));
      sock.on('close', () => resolve());
      sock.on('error', () => resolve());
    });
    const status = await exchange(port, handshake(port, 1), packet(0));
    expect(status.id).toBe(0);
  });
});
