// Ponte servidor: TikTok LIVE (@o_gu1) -> jogo interativo no tablet.
//
// O jogo conecta em  wss://HOST/?room=o_gu1  e recebe JSON:
//   {type:'status', connected, username}
//   {type:'gift', giftId, giftName, coins, repeatCount, repeatEnd, user:{uniqueId,nickname,profilePictureUrl}}
//   {type:'like', likeCount, totalLikeCount, user:{...}}
//   {type:'chat', comment, user:{...}}
//   {type:'follow'|'share', user:{...}}
//
// Sem senha do Gui: a conexão é só leitura da live pública pelo @.
// A chave da EulerStream (se um dia precisar) vem da env EULER_API_KEY,
// nunca escrita no código.

import http from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import {
  TikTokLiveConnection,
  WebcastEvent,
  ControlEvent,
  SignConfig,
  UserOfflineError,
} from 'tiktok-live-connector';

const PORT = Number(process.env.PORT) || 3000;
const USERNAME = (process.env.TIKTOK_USERNAME || 'o_gu1').replace(/^@/, '').trim();

if (process.env.EULER_API_KEY) {
  SignConfig.apiKey = process.env.EULER_API_KEY;
  console.log('[bridge] EULER_API_KEY presente (valor não exibido).');
} else {
  console.log('[bridge] Sem EULER_API_KEY: usando assinatura gratuita/padrão.');
}

// ---------- estado ----------
const clients = new Set();
let tiktok = null;          // instância atual do TikTokLiveConnection
let tiktokConnected = false;
let connecting = false;
let reconnectTimer = null;
let backoffMs = 5_000;
const stats = { gifts: 0, likes: 0, likeEvents: 0, chats: 0, lastLikeAt: null, lastGiftAt: null };
const BACKOFF_MAX_MS = 60_000;

function send(ws, obj) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj));
}

function broadcast(obj) {
  for (const ws of clients) send(ws, obj);
}

let lastBroadcastConnected = null;
function broadcastStatus() {
  if (lastBroadcastConnected === tiktokConnected) return; // sem repetir o mesmo status
  lastBroadcastConnected = tiktokConnected;
  broadcast({ type: 'status', connected: tiktokConnected, username: USERNAME });
}

function errText(err) {
  return err?.exception?.message || err?.message || err?.info || String(err);
}

function mapUser(user) {
  if (!user) return { uniqueId: '', nickname: '', profilePictureUrl: '' };
  const urls = user.profilePicture?.urls || user.profilePictureUrl?.urls || [];
  return {
    uniqueId: user.uniqueId || '',
    nickname: user.nickname || user.uniqueId || '',
    profilePictureUrl: urls[0] || user.profilePictureUrl || '',
  };
}

// ---------- conexão com a live do TikTok ----------
function scheduleReconnect(reason) {
  if (clients.size === 0) return; // ninguém assistindo pelo jogo: não gasta conexão
  if (reconnectTimer) return;
  console.log(`[tiktok] Reconectando em ${Math.round(backoffMs / 1000)}s (${reason}).`);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connectTikTok();
  }, backoffMs);
  backoffMs = Math.min(backoffMs * 2, BACKOFF_MAX_MS);
}

async function connectTikTok() {
  if (connecting || tiktokConnected || clients.size === 0) return;
  connecting = true;

  const conn = new TikTokLiveConnection(USERNAME, {
    enableExtendedGiftInfo: true, // nome/moedas do presente junto do evento
    processInitialData: false,    // não repetir presente velho ao conectar
  });
  tiktok = conn;

  conn.on(ControlEvent.CONNECTED, () => {
    tiktokConnected = true;
    connecting = false;
    backoffMs = 5_000;
    console.log(`[tiktok] Conectado na live de @${USERNAME}.`);
    broadcastStatus();
  });

  conn.on(ControlEvent.DISCONNECTED, () => {
    const was = tiktokConnected;
    tiktokConnected = false;
    connecting = false;
    if (tiktok === conn) tiktok = null;
    console.log('[tiktok] Desconectado da live.');
    if (was) broadcastStatus();
    scheduleReconnect('desconectou');
  });

  conn.on(ControlEvent.ERROR, (err) => {
    // Erro não derruba o servidor: só registra (sem chave/senha no log).
    console.warn('[tiktok] Erro:', errText(err));
  });

  conn.on(WebcastEvent.GIFT, (data) => {
    const details = data.giftDetails || {};
    const extended = data.extendedGiftInfo || {};
    const streakable = details.giftType === 1; // presente de combo (ex.: Rosa segurada)
    const repeatEnd = Boolean(data.repeatEnd);
    // Combo: só emite no fim, já com o repeatCount total. Não-combo emite na hora.
    if (streakable && !repeatEnd) return;
    stats.gifts += 1;
    stats.lastGiftAt = new Date().toISOString();
    broadcast({
      type: 'gift',
      giftId: data.giftId,
      giftName: details.giftName || extended.name || '',
      coins: details.diamondCount ?? extended.diamond_count ?? 0,
      repeatCount: data.repeatCount || 1,
      repeatEnd: streakable ? repeatEnd : true,
      user: mapUser(data.user),
    });
  });

  conn.on(WebcastEvent.LIKE, (data) => {
    stats.likeEvents += 1;
    stats.likes += data.count || data.likeCount || 0;
    stats.lastLikeAt = new Date().toISOString();
    broadcast({
      type: 'like',
      likeCount: data.count || data.likeCount || 0,
      totalLikeCount: Number(data.total) || data.totalLikeCount || 0,
      user: mapUser(data.user),
    });
  });

  conn.on(WebcastEvent.CHAT, (data) => {
    stats.chats += 1;
    broadcast({ type: 'chat', comment: data.comment || '', user: mapUser(data.user) });
  });

  conn.on(WebcastEvent.FOLLOW, (data) => {
    broadcast({ type: 'follow', user: mapUser(data.user) });
  });

  conn.on(WebcastEvent.SHARE, (data) => {
    broadcast({ type: 'share', user: mapUser(data.user) });
  });

  conn.on(WebcastEvent.STREAM_END, () => {
    console.log('[tiktok] A live terminou.');
    tiktokConnected = false;
    broadcastStatus();
    // O DISCONNECTED em seguida agenda a reconexão (pra próxima live).
  });

  try {
    await conn.connect();
  } catch (err) {
    connecting = false;
    tiktokConnected = false;
    if (tiktok === conn) tiktok = null;
    if (err instanceof UserOfflineError || err?.exception instanceof UserOfflineError ||
        /offline|isn't online|not.*live/i.test(errText(err))) {
      console.log(`[tiktok] @${USERNAME} não está ao vivo agora. Sem crash; tentando de novo depois.`);
    } else {
      console.warn('[tiktok] Falha ao conectar:', errText(err));
    }
    broadcastStatus();
    scheduleReconnect('falha na conexão');
  }
}

function stopTikTok() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  backoffMs = 5_000;
  if (tiktok) {
    const conn = tiktok;
    tiktok = null;
    tiktokConnected = false;
    connecting = false;
    conn.disconnect().catch(() => {});
    console.log('[tiktok] Sem clientes do jogo: conexão com a live encerrada.');
  }
}

// ---------- HTTP (health) + WebSocket no mesmo servidor ----------
const server = http.createServer((req, res) => {
  if (req.url === '/' || req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      ok: true,
      service: 'tiktok-live-bridge',
      username: USERNAME,
      tiktokConnected,
      clients: clients.size,
      stats,
      uptimeSeconds: Math.round(process.uptime()),
    }));
    return;
  }
  res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({ ok: false, error: 'not found' }));
});

const wss = new WebSocketServer({ server });

wss.on('connection', (ws, req) => {
  const url = new URL(req.url, 'http://localhost');
  const room = (url.searchParams.get('room') || '').replace(/^@/, '');
  if (room && room.toLowerCase() !== USERNAME.toLowerCase()) {
    send(ws, { type: 'status', connected: false, username: USERNAME });
    ws.close(1008, 'room inválida');
    return;
  }

  clients.add(ws);
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  console.log(`[ws] Cliente do jogo conectado (${clients.size} no total).`);

  send(ws, { type: 'status', connected: tiktokConnected, username: USERNAME });
  lastBroadcastConnected = tiktokConnected;
  connectTikTok(); // primeiro cliente liga a ponte com a live

  ws.on('close', () => {
    clients.delete(ws);
    console.log(`[ws] Cliente saiu (${clients.size} restantes).`);
    if (clients.size === 0) stopTikTok();
  });
  ws.on('error', () => {});
});

// Heartbeat: derruba cliente morto (tablet que caiu da rede) sem travar os outros.
const heartbeat = setInterval(() => {
  for (const ws of clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 30_000);
heartbeat.unref();

server.listen(PORT, () => {
  console.log(`[bridge] Ouvindo na porta ${PORT} — live @${USERNAME}, room=${USERNAME}.`);
  console.log(`[bridge] Health: http://localhost:${PORT}/health`);
});

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    console.log(`[bridge] ${signal}: encerrando.`);
    stopTikTok();
    wss.close();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3_000).unref();
  });
}
