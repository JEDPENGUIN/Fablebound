// Room relay for Fablebound. Pure logic: it only needs sockets that can send(string) and close(code, reason),
// so the same code runs on Netlify Server and in tests.
const ROOM_RE = /^fb-[a-z0-9]{4,8}$/, TOPIC_RE = /^[a-z][a-z0-9_.-]{0,47}$/;
const MAX_ROOMS = 300, MAX_PER_ROOM = 12, MAX_MSG = 8192, MAX_PRESENCE = 4096;

export class Relay {
  constructor() { this.rooms = new Map(); this.n = 0; }

  connect(roomName, sock) {
    if (!ROOM_RE.test(String(roomName))) { sock.close(1008, 'bad room'); return null; }
    let room = this.rooms.get(roomName);
    if (!room) {
      if (this.rooms.size >= MAX_ROOMS) { sock.close(1013, 'busy'); return null; }
      room = { name: roomName, clients: new Map(), dirty: false, timer: null };
      this.rooms.set(roomName, room);
    }
    if (room.clients.size >= MAX_PER_ROOM) { sock.close(1008, 'full'); return null; }
    const id = 'p' + (++this.n).toString(36) + Math.random().toString(36).slice(2, 6);
    const c = { id, sock, presence: {}, tokens: 200, last: Date.now() };
    room.clients.set(id, c);
    this.send(c, { t: 'hello', id });
    this.touch(room);
    return {
      message: raw => this.onMessage(room, c, raw),
      close: () => this.onClose(room, c),
    };
  }

  send(c, obj) { try { c.sock.send(typeof obj === 'string' ? obj : JSON.stringify(obj)); } catch (e) { /* socket already gone */ } }

  onMessage(room, c, raw) {
    if (typeof raw !== 'string' || raw.length > MAX_MSG) return;
    const now = Date.now();
    c.tokens = Math.min(200, c.tokens + (now - c.last) * 0.08); c.last = now; // about 80 msgs/s, burst 200
    if (c.tokens < 1) return; c.tokens--;
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    if (!m || typeof m !== 'object') return;
    if (m.t === 'presence' && m.patch && typeof m.patch === 'object') {
      const next = Object.assign({}, c.presence);
      for (const k of Object.keys(m.patch)) { if (m.patch[k] === null) delete next[k]; else next[k] = m.patch[k]; }
      if (JSON.stringify(next).length > MAX_PRESENCE) return;
      c.presence = next; this.touch(room);
    } else if (m.t === 'emit' && TOPIC_RE.test(String(m.topic))) {
      const out = JSON.stringify({ t: 'msg', topic: m.topic, data: m.data === undefined ? null : m.data, peer: c.id });
      for (const o of room.clients.values()) if (o !== c) this.send(o, out);
    }
  }

  onClose(room, c) {
    if (!room.clients.delete(c.id)) return;
    if (!room.clients.size) { clearTimeout(room.timer); this.rooms.delete(room.name); return; }
    this.touch(room);
  }

  // Presence changes are coalesced into one snapshot per 50 ms.
  touch(room) {
    if (room.timer) return;
    room.timer = setTimeout(() => {
      room.timer = null; if (!room.clients.size) return;
      const out = JSON.stringify({ t: 'peers', peers: [...room.clients.values()].map(c => ({ peer: c.id, presence: c.presence })) });
      for (const c of room.clients.values()) this.send(c, out);
    }, 50);
  }
}
