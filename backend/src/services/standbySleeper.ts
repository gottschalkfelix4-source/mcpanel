/**
 * Platzhalter für schlafende Server.
 *
 * Solange ein Server im Standby ist, belegt dieser kleine Prozess seinen
 * Spielport (und im Minecraft-Netz seinen Alias, damit auch der Subdomain-
 * Proxy ihn erreicht). Er spricht gerade genug vom Minecraft-Protokoll, um
 *
 * - im Serverbrowser als „schläft“ zu erscheinen (Status + Ping) und
 * - beim Beitrittsversuch mit einer Meldung zu trennen und sich mit
 *   Exitcode {@link WAKE_EXIT_CODE} zu beenden – daran erkennt das Panel,
 *   dass jemand spielen will, und startet den echten Server.
 *
 * Der Quelltext läuft per `node -e` in einem schlanken Node-Abbild, ohne
 * Abhängigkeiten und ohne Zugriff auf Serverdaten. Er steht deshalb als
 * Zeichenkette hier und nicht als eigenes Modul: so landet er unverändert im
 * Container, egal wie das Panel selbst gebaut wurde.
 *
 * Umgebung: PORT, STANDBY_MOTD, STANDBY_KICK, STANDBY_DENY und STANDBY_ALLOW
 * (kommagetrennte Spielernamen; leer = jeder darf wecken).
 */

/** Exitcode, mit dem sich der Platzhalter nach einem Beitrittsversuch beendet. */
export const WAKE_EXIT_CODE = 42;

/** Zeile im Protokoll des Platzhalters, danach folgt der Spielername als JSON. */
export const WAKE_MARKER = 'MCPANEL_WAKE';

export const SLEEPER_SOURCE = String.raw`
'use strict';
const net = require('node:net');
const PORT = Number(process.env.PORT || 25565);
// Zeilenumbrüche kommen als Backslash-n an – echte gehören nicht in Env-Werte.
const lines = (value, fallback) => (value || fallback).replace(/\\n/g, '\n');
const MOTD = lines(process.env.STANDBY_MOTD, 'Server schläft');
const KICK = lines(process.env.STANDBY_KICK, 'Server startet');
const DENY = lines(process.env.STANDBY_DENY, 'Nicht berechtigt');
const ALLOW = (process.env.STANDBY_ALLOW || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
const MAX_PACKET = 32 * 1024;
const MAX_CLIENTS = 64;
const WAKE_EXIT = ${WAKE_EXIT_CODE};

class Bad extends Error {}
function readVarInt(buf, off) {
  let value = 0; let shift = 0; let byte;
  do {
    if (off >= buf.length) return null;
    byte = buf[off++];
    value |= (byte & 0x7f) << shift;
    shift += 7;
    if (shift > 35) throw new Bad('varint');
  } while (byte & 0x80);
  return [value, off];
}
function need(r) { if (!r) throw new Bad('kurz'); return r; }
function varInt(v) {
  const out = []; v >>>= 0;
  do { let b = v & 0x7f; v >>>= 7; if (v) b |= 0x80; out.push(b); } while (v);
  return Buffer.from(out);
}
function str(s) { const b = Buffer.from(s, 'utf8'); return Buffer.concat([varInt(b.length), b]); }
function readString(buf, off) {
  const [len, o] = need(readVarInt(buf, off));
  if (len < 0 || len > MAX_PACKET || o + len > buf.length) throw new Bad('string');
  return [buf.toString('utf8', o, o + len), o + len];
}
function packet(id, payload) {
  const body = Buffer.concat([varInt(id), payload || Buffer.alloc(0)]);
  return Buffer.concat([varInt(body.length), body]);
}
function text(message) { return str(JSON.stringify({ text: message })); }

let waking = false;
let clients = 0;
const wake = (name) => {
  if (waking) return;
  waking = true;
  console.log('${WAKE_MARKER} ' + JSON.stringify(name));
  // Erst die Trennmeldung ausliefern lassen, dann beenden.
  server.close();
  setTimeout(() => process.exit(WAKE_EXIT), 500);
};

const server = net.createServer((sock) => {
  if (clients >= MAX_CLIENTS) { sock.destroy(); return; }
  clients++;
  sock.on('close', () => { clients--; });
  sock.on('error', () => {});
  sock.setTimeout(10000, () => sock.destroy());
  let buf = Buffer.alloc(0);
  let stage = 'handshake';
  let protocol = 0;

  const handle = (body) => {
    const [id, off] = need(readVarInt(body, 0));
    if (stage === 'handshake') {
      if (id !== 0) throw new Bad('handshake');
      const [proto, o1] = need(readVarInt(body, off));
      const [, o2] = readString(body, o1);
      const [next] = need(readVarInt(body, o2 + 2));
      protocol = proto;
      stage = next === 1 ? 'status' : 'login';
      return;
    }
    if (stage === 'status') {
      if (id === 0) {
        sock.write(packet(0, str(JSON.stringify({
          version: { name: 'Standby', protocol },
          players: { max: 0, online: 0, sample: [] },
          description: { text: MOTD },
        }))));
      } else if (id === 1) {
        sock.end(packet(1, body.subarray(off, off + 8)));
        stage = 'done';
      } else throw new Bad('status');
      return;
    }
    if (stage === 'login') {
      if (id !== 0) throw new Bad('login');
      const [raw] = readString(body, off);
      const name = raw.slice(0, 16);
      stage = 'done';
      if (ALLOW.length && !ALLOW.includes(name.toLowerCase())) {
        sock.end(packet(0, text(DENY)));
        return;
      }
      sock.end(packet(0, text(KICK)));
      wake(name);
    }
  };

  sock.on('data', (chunk) => {
    if (stage === 'done') return;
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    // Alter Serverlisten-Ping (vor 1.7) – dafür gibt es nichts zu sagen.
    if (stage === 'handshake' && buf[0] === 0xfe) { sock.destroy(); return; }
    if (buf.length > MAX_PACKET + 5) { sock.destroy(); return; }
    try {
      while (stage !== 'done') {
        const head = readVarInt(buf, 0);
        if (!head) return;
        const [len, start] = head;
        if (len < 1 || len > MAX_PACKET) throw new Bad('länge');
        if (buf.length < start + len) return;
        const body = buf.subarray(start, start + len);
        buf = buf.subarray(start + len);
        handle(body);
      }
    } catch {
      sock.destroy();
    }
  });
});

server.on('error', (err) => { console.error('Platzhalter: ' + err.message); process.exit(1); });
server.listen(PORT, () => console.log('MCPANEL_LISTEN ' + server.address().port));
process.on('SIGTERM', () => process.exit(0));
process.on('SIGINT', () => process.exit(0));
`;
