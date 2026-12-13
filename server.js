// Pokê Amigos - servidor multiplayer simples (2-6 jogadores, salas por código)
// Rodar: node server.js   (porta pela variável PORT ou 8080)
const http = require('http');
const crypto = require('crypto');
const rooms = {}; // sala -> Set de clientes
const server = http.createServer((req, res) => {
    res.writeHead(200, {'Content-Type':'text/plain; charset=utf-8','Access-Control-Allow-Origin':'*'});
    if (req.url === '/version') { res.end('192'); return; }
  res.end('Pokê Amigos servidor online! Salas ativas: ' + Object.keys(rooms).length);
});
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
