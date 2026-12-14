// Pokê Amigos - servidor multiplayer + contas (login/senha) + save na nuvem
// Rodar: node server.js   (porta pela variável PORT ou 8080)
// Contas ficam em accounts.json ao lado deste arquivo (ou em DATA_DIR, se definido).
// ATENÇÃO: no Render grátis o disco é temporário — accounts.json some quando o
// serviço reinicia/republica. Pra save permanente de verdade precisa disco
// persistente (pago) ou banco externo.
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const rooms = {}; // sala -> Set de clientes
const GAME_VERSION = '222'; // atualizar junto com cada APK novo (depois de subir o APK no Drive)

// ---------- contas / save na nuvem ----------
const DATA_FILE = path.join(process.env.DATA_DIR || __dirname, 'accounts.json');
let db = { users: {} }; // chave: username minúsculo -> {name, salt, hash, tokenHash, tokenExp, save, saveUpdatedAt, createdAt}
try {
  const raw = fs.readFileSync(DATA_FILE, 'utf8');
  const parsed = JSON.parse(raw);
  if (parsed && typeof parsed === 'object' && parsed.users) db = parsed;
} catch (e) { /* primeira vez: começa vazio */ }

let saveTimer = null;
function persist() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      const tmp = DATA_FILE + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(db));
      fs.renameSync(tmp, DATA_FILE);
    } catch (e) { console.error('Erro salvando accounts.json:', e.message); }
  }, 200);
}

function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), salt, 64).toString('hex');
}
function checkPassword(password, user) {
  const h = Buffer.from(hashPassword(password, user.salt), 'hex');
  const stored = Buffer.from(user.hash, 'hex');
  return h.length === stored.length && crypto.timingSafeEqual(h, stored);
}
function newToken(user) {
  const token = crypto.randomBytes(32).toString('hex');
  if (!Array.isArray(user.tokens)) user.tokens = [];
  user.tokens = user.tokens.filter(t => t.exp > Date.now()).slice(-9); // até 10 aparelhos
  user.tokens.push({ hash: crypto.createHash('sha256').update(token).digest('hex'), exp: Date.now() + 180 * 24 * 60 * 60 * 1000 });
  persist();
  return token;
}
function userByToken(token) {
  if (!token || typeof token !== 'string') return null;
  const th = crypto.createHash('sha256').update(token).digest('hex');
  for (const key of Object.keys(db.users)) {
    const u = db.users[key];
    if (Array.isArray(u.tokens) && u.tokens.some(t => t.hash === th && t.exp > Date.now())) return u;
  }
  return null;
}
function validUsername(name) {
  return typeof name === 'string' && /^[A-Za-z0-9_.-]{3,20}$/.test(name.trim());
}

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  });
  res.end(body);
}
function readBody(req, res, cb) {
  let size = 0;
  const chunks = [];
  req.on('data', c => {
    size += c.length;
    if (size > 2 * 1024 * 1024) { sendJson(res, 413, { ok: false, error: 'Save muito grande.' }); req.destroy(); return; }
    chunks.push(c);
  });
  req.on('end', () => {
    try { cb(JSON.parse(Buffer.concat(chunks).toString() || '{}')); }
    catch (e) { sendJson(res, 400, { ok: false, error: 'Dados inválidos.' }); }
  });
  req.on('error', () => {});
}

const server = http.createServer((req, res) => {
  const url = (req.url || '/').split('?')[0];
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    });
    res.end();
    return;
  }
  if (url === '/version') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
    res.end(GAME_VERSION);
    return;
  }
  if (req.method === 'POST' && url === '/register') {
    readBody(req, res, body => {
      const name = String(body.username || '').trim();
      const password = String(body.password || '');
      if (!validUsername(name)) return sendJson(res, 400, { ok: false, error: 'Nome de usuário: 3 a 20 letras/números, sem espaço.' });
      if (password.length < 4) return sendJson(res, 400, { ok: false, error: 'Senha precisa de pelo menos 4 caracteres.' });
      const key = name.toLowerCase();
      if (db.users[key]) return sendJson(res, 409, { ok: false, error: 'Esse nome já tá em uso, escolhe outro.' });
      const salt = crypto.randomBytes(16).toString('hex');
      const user = {
        name: name, salt: salt, hash: hashPassword(password, salt),
        tokens: [], save: null, saveUpdatedAt: 0, createdAt: Date.now()
      };
      db.users[key] = user;
      const token = newToken(user);
      sendJson(res, 200, { ok: true, username: user.name, token: token, save: null, saveUpdatedAt: 0 });
    });
    return;
  }
  if (req.method === 'POST' && url === '/login') {
    readBody(req, res, body => {
      const name = String(body.username || '').trim();
      const password = String(body.password || '');
      const user = db.users[name.toLowerCase()];
      if (!user || !checkPassword(password, user)) {
        return sendJson(res, 401, { ok: false, error: 'Usuário ou senha errados.' });
      }
      const token = newToken(user);
      sendJson(res, 200, { ok: true, username: user.name, token: token, save: user.save, saveUpdatedAt: user.saveUpdatedAt || 0 });
    });
    return;
  }
  if (req.method === 'POST' && url === '/save') {
    readBody(req, res, body => {
      const user = userByToken(body.token);
      if (!user) return sendJson(res, 401, { ok: false, error: 'Login expirado. Entra de novo.' });
      if (!body.save || typeof body.save !== 'object') return sendJson(res, 400, { ok: false, error: 'Save inválido.' });
      user.save = body.save;
      user.saveUpdatedAt = Date.now();
      persist();
      sendJson(res, 200, { ok: true, saveUpdatedAt: user.saveUpdatedAt });
    });
    return;
  }
  if (req.method === 'POST' && url === '/load') {
    readBody(req, res, body => {
      const user = userByToken(body.token);
      if (!user) return sendJson(res, 401, { ok: false, error: 'Login expirado. Entra de novo.' });
      sendJson(res, 200, { ok: true, username: user.name, save: user.save, saveUpdatedAt: user.saveUpdatedAt || 0 });
    });
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
  res.end('Pokê Amigos servidor online! Salas ativas: ' + Object.keys(rooms).length);
});

// ---------- multiplayer (relay WebSocket, igual antes) ----------
server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key) { socket.destroy(); return; }
  const accept = crypto.createHash('sha1')
    .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
  const client = { socket, room: null, id: Math.random().toString(36).slice(2, 8), buf: Buffer.alloc(0) };
  socket.on('data', data => {
    client.buf = Buffer.concat([client.buf, data]);
    while (client.buf.length >= 2) {
      const b0 = client.buf[0], b1 = client.buf[1];
      let len = b1 & 0x7f, off = 2;
      if (len === 126) { if (client.buf.length < 4) return; len = client.buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (client.buf.length < 10) return; len = Number(client.buf.readBigUInt64BE(2)); off = 10; }
      const masked = b1 & 0x80;
      if (masked) off += 4;
      if (client.buf.length < off + len) return;
      let payload = client.buf.slice(off, off + len);
      if (masked) {
        const mask = client.buf.slice(off - 4, off);
        payload = Buffer.from(payload.map((v, i) => v ^ mask[i % 4]));
      }
      client.buf = client.buf.slice(off + len);
      if ((b0 & 0x0f) === 8) { socket.end(); return; }
      if ((b0 & 0x0f) !== 1) continue;
      let msg; try { msg = JSON.parse(payload.toString()); } catch (e) { continue; }
      if (msg.type === 'join') {
        client.room = String(msg.room || 'sala1').slice(0, 20);
        rooms[client.room] = rooms[client.room] || new Set();
        rooms[client.room].add(client);
        send(client, { type: 'welcome', id: client.id, room: client.room, players: rooms[client.room].size });
      } else if (client.room) {
        msg.from = client.id;
        rooms[client.room].forEach(c => { if (c !== client) send(c, msg); });
      }
    }
  });
  const leave = () => {
    if (client.room && rooms[client.room]) {
      rooms[client.room].delete(client);
      rooms[client.room].forEach(c => send(c, { type: 'leave', from: client.id }));
      if (!rooms[client.room].size) delete rooms[client.room];
    }
  };
  socket.on('close', leave); socket.on('error', leave);
});
function send(client, obj) {
  const data = Buffer.from(JSON.stringify(obj));
  let head;
  if (data.length < 126) head = Buffer.from([0x81, data.length]);
  else if (data.length < 65536) { head = Buffer.alloc(4); head[0] = 0x81; head[1] = 126; head.writeUInt16BE(data.length, 2); }
  else { head = Buffer.alloc(10); head[0] = 0x81; head[1] = 127; head.writeBigUInt64BE(BigInt(data.length), 2); }
  try { client.socket.write(Buffer.concat([head, data])); } catch (e) {}
}
const PORT = process.env.PORT || 8080;
server.listen(PORT, () => console.log('Pokê Amigos servidor na porta ' + PORT));
