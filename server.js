// Pokê Amigos - servidor multiplayer + contas (login/senha) + save na nuvem
// + loja dos jogadores (mercado). Anúncios ficam em accounts.json.
// Rodar: node server.js   (porta pela variável PORT ou 8080)
// Contas ficam em accounts.json ao lado deste arquivo (ou em DATA_DIR, se definido).
// ATENÇÃO: Render grátis apaga accounts.json ao reiniciar. v264: permanente
// opcional via Supabase grátis (tabela poke_state + SUPABASE_URL/KEY no Render).
// Sem isso, a conta recria sozinha e o save mais forte vence, nunca o fraco.
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const rooms = {}; // sala -> Set de clientes
const GAME_VERSION = '299'; // atualizar junto com cada APK novo (depois de subir o APK no Drive)

// ---------- contas / save na nuvem ----------
const DATA_FILE = path.join(process.env.DATA_DIR || __dirname, 'accounts.json');
let db = { users: {}, invites: {}, market: { listings: [], claims: [] } }; // v280: invites por hash do codigo // chave: username minúsculo -> {name, salt, hash, tokenHash, tokenExp, save, saveUpdatedAt, createdAt}
try {
  const raw = fs.readFileSync(DATA_FILE, 'utf8');
  const parsed = JSON.parse(raw);
  if (parsed && typeof parsed === 'object' && parsed.users) db = parsed;
  if (!db.market || !Array.isArray(db.market.listings)) db.market = { listings: [], claims: [] };
  if (!Array.isArray(db.market.claims)) db.market.claims = [];
  if (!db.invites || typeof db.invites !== 'object') db.invites = {};
} catch (e) { /* primeira vez: começa vazio */ }

const SUPA_URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SUPA_KEY = process.env.SUPABASE_SERVICE_KEY || '';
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
    if (SUPA_URL && SUPA_KEY && typeof fetch === 'function') {
      fetch(SUPA_URL + '/rest/v1/poke_state', {
        method: 'POST',
        headers: { 'apikey': SUPA_KEY, 'Authorization': 'Bearer ' + SUPA_KEY,
          'Content-Type': 'application/json', 'Prefer': 'resolution=merge-duplicates' },
        body: JSON.stringify({ id: 'main', data: db })
      }).catch(e => console.error('Erro Supabase:', e.message));
    }
  }, 200);
}
// v264: carrega do Supabase ao ligar (se configurado), antes de aceitar saves
let dbReady = !(SUPA_URL && SUPA_KEY);
if (!dbReady && typeof fetch === 'function') {
  fetch(SUPA_URL + '/rest/v1/poke_state?id=eq.main&select=data', {
    headers: { 'apikey': SUPA_KEY, 'Authorization': 'Bearer ' + SUPA_KEY }
  }).then(r => r.json()).then(rows => {
    if (Array.isArray(rows) && rows[0] && rows[0].data && rows[0].data.users) {
      db = rows[0].data;
      if (!db.market || !Array.isArray(db.market.listings)) db.market = { listings: [], claims: [] };
      if (!db.invites || typeof db.invites !== 'object') db.invites = {};
      console.log('Contas carregadas do Supabase (permanente).');
    }
    dbReady = true;
  }).catch(e => { console.error('Erro carregando Supabase:', e.message); dbReady = true; });
} else dbReady = true;
function saveScore(save) {
  let score = 0;
  if (!save || !save.profiles) return 0;
  if (save.meta && typeof save.meta.score === 'number') return save.meta.score;
  for (const k of Object.keys(save.profiles)) {
    try {
      const d = JSON.parse(save.profiles[k]);
      [].concat(d.team || [], d.pc || []).forEach(m => { score += (m.lv || 1) * 3 + (m.shiny ? 25 : 0) + (m.alpha ? 15 : 0); });
      score += Object.keys(d.caught || {}).length * 20 + Object.keys(d.seen || {}).length * 2;
      score += Math.max(d.badges || 0, Object.keys(d.gyms || {}).length) * 200 + (d.trainerWins || 0) * 30 + Math.min(500, (d.coins || 0) / 20);
      if (d.starterChosen) score += 50;
    } catch (e) {}
  }
  return Math.round(score);
}

// v276: hash do progresso sem posicao (pos262). Mesmo progresso nos dois
// aparelhos nunca gera 409 nem faz o outro puxar/recarregar em loop.
function stable276(v){
  if(Array.isArray(v))return '['+v.map(stable276).join(',')+']';
  if(v&&typeof v==='object')return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+stable276(v[k])).join(',')+'}';
  return JSON.stringify(v);
}
function progressHash276(save){
  if(!save||!save.profiles)return '';
  const parts=[1,2,3].map(i=>{
    const raw=save.profiles['pokeProfile'+i];if(!raw)return '';
    try{const d=JSON.parse(raw);delete d.pos262;delete d.playerName;delete d.appearance;delete d.gender;return stable276(d);}catch(e){return String(raw);}
  });
  return crypto.createHash('sha256').update(parts.join('|')).digest('hex');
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

// ---------- v280: convite unico por pessoa (sem vazar) ----------
// Criar conta nova SO com codigo de convite gerado pelo Gui, travado no
// nome da pessoa e de uso unico: vazou o APK/codigo, nao cria conta com
// outro nome nem reaproveita. Conta que ja existe entra normal (login).
// O Gui (ADMIN_USERS, padrao "gui") gera/revoga convites e recria a propria
// conta sem convite se o Render apagar tudo (bootstrap do dono).
// INVITE_SECRET no Render (frase longa so do Gui): codigo assinado amarrado
// ao nome, entao mesmo se o servidor apagar as contas, o aparelho da pessoa
// recria a MESMA conta com o mesmo codigo+nome guardados nele. Sem essa
// variavel o convite vale ate o servidor reiniciar/apagar.
const ADMIN_USERS = String(process.env.ADMIN_USERS || 'gui').split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
const INVITE_SECRET = process.env.INVITE_SECRET || '';
function isAdminName(name) { return ADMIN_USERS.includes(String(name || '').trim().toLowerCase()); }
function isAdminUser(user) { return !!user && isAdminName(user.name); }
const INVITE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function inviteNorm(code) { return String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); }
function inviteHash(code) { return crypto.createHash('sha256').update(inviteNorm(code)).digest('hex'); }
function inviteCheck(key, payload) {
  const mac = crypto.createHmac('sha256', INVITE_SECRET).update('invite:' + key + ':' + payload).digest();
  let out = '';
  for (let i = 0; i < 4; i++) out += INVITE_ALPHABET[mac[i] % INVITE_ALPHABET.length];
  return out;
}
function inviteSignedOk(code, key) {
  const norm = inviteNorm(code);
  if (!INVITE_SECRET || norm.length !== 12) return false;
  return inviteCheck(key, norm.slice(0, 8)) === norm.slice(8);
}
function makeInviteCode(key) {
  let payload = '';
  const bytes = crypto.randomBytes(12);
  for (let i = 0; i < 8; i++) payload += INVITE_ALPHABET[bytes[i] % INVITE_ALPHABET.length];
  let tail = '';
  if (INVITE_SECRET) tail = inviteCheck(key, payload);
  else for (let i = 8; i < 12; i++) tail += INVITE_ALPHABET[bytes[i] % INVITE_ALPHABET.length];
  const norm = payload + tail;
  return norm.slice(0, 4) + '-' + norm.slice(4, 8) + '-' + norm.slice(8, 12);
}
// Devolve {ok} ou {error}: valida convite pro nome exato, sem consumir.
function checkInvite(name, code) {
  const key = name.toLowerCase();
  if (isAdminName(name)) return { ok: true, admin: true };
  const norm = inviteNorm(code);
  if (!norm) return { error: 'Pra criar conta precisa do código de convite do Gui. Pede um pra ele: cada código é de uma pessoa só e já vem com teu nome travado.' };
  const rec = db.invites[inviteHash(norm)];
  if (rec) {
    if (rec.revoked) return { error: 'Esse convite foi cancelado pelo Gui. Pede um novo pra ele.' };
    if (rec.key !== key) return { error: 'Esse convite é pra outra pessoa (o nome tá travado nele). Não dá pra usar com outro nome.' };
    if (rec.usedBy && rec.usedBy !== key) return { error: 'Esse convite já foi usado. Cada código vale uma vez só — pede um novo pro Gui.' };
    return { ok: true, rec: rec };
  }
  // Servidor apagou tudo (Render) mas codigo assinado continua amarrado ao nome.
  if (inviteSignedOk(norm, key)) return { ok: true, signed: true };
  return { error: 'Código de convite inválido ou já usado. Confere o código e o nome de usuário exatamente como o Gui te passou.' };
}
function consumeInvite(name, code, check) {
  const key = name.toLowerCase();
  if (!check || check.admin) return;
  const hash = inviteHash(code);
  const rec = check.rec || { username: name, key: key, createdBy: 'gui', createdAt: Date.now() };
  if (!rec.username) rec.username = name; rec.key = key; rec.usedBy = key; // mantem nome exato do convite rec.usedAt = Date.now(); rec.revoked = false;
  db.invites[hash] = rec;
}
function handleInvite(url, body, res) {
  const user = userByToken(body.token);
  if (!user) return sendJson(res, 401, { ok: false, error: 'Login expirado. Entra de novo.' });
  if (!isAdminUser(user)) return sendJson(res, 403, { ok: false, error: 'Só o Gui gera convite.' });
  if (url === '/invite/list') {
    const list = Object.values(db.invites).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
      .map(r => ({ username: r.username, status: r.revoked ? 'revogado' : (r.usedBy ? 'usado' : 'pendente'),
        createdAt: r.createdAt || null, usedAt: r.usedAt || null }));
    return sendJson(res, 200, { ok: true, invites: list, signed: !!INVITE_SECRET });
  }
  const name = String(body.username || '').trim();
  if (!validUsername(name)) return sendJson(res, 400, { ok: false, error: 'Nome de usuário: 3 a 20 letras/números, sem espaço.' });
  const key = name.toLowerCase();
  if (url === '/invite/revoke') {
    let n = 0;
    Object.values(db.invites).forEach(r => { if (r.key === key && !r.usedBy && !r.revoked) { r.revoked = true; n++; } });
    persist();
    return sendJson(res, 200, { ok: true, revoked: n });
  }
  if (url === '/invite/create') {
    if (isAdminName(name)) return sendJson(res, 400, { ok: false, error: 'Esse é teu nome, Gui — tu não precisa de convite.' });
    if (db.users[key]) return sendJson(res, 409, { ok: false, error: name + ' já tem conta. Não precisa de convite, é só entrar com a senha.' });
    // Um convite ativo por pessoa: gerar de novo cancela o pendente anterior.
    Object.values(db.invites).forEach(r => { if (r.key === key && !r.usedBy) r.revoked = true; });
    const code = makeInviteCode(key);
    db.invites[inviteHash(code)] = { username: name, key: key, createdBy: user.name, createdAt: Date.now(), usedBy: null, usedAt: null, revoked: false };
    persist();
    return sendJson(res, 200, { ok: true, username: name, code: code, signed: !!INVITE_SECRET });
  }
  return sendJson(res, 404, { ok: false, error: 'Rota de convite desconhecida.' });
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


// ---------- loja dos jogadores (mercado) ----------
// O item/Pokémon NÃO sai da mochila do vendedor ao anunciar: ele fica
// reservado no aparelho dele e só sai quando a venda/troca é confirmada
// (claim). Se este servidor reiniciar e o anúncio sumir (Render grátis),
// o item continua com o vendedor — nada se perde. Compras são atômicas:
// um anúncio ativo só pode ser vendido uma vez; repetir a mesma compra
// (mesmo purchaseId) devolve o mesmo resultado, sem cobrar de novo.
function marketId() { return Date.now().toString(36) + crypto.randomBytes(6).toString('hex'); }
function validPrice(v) { return Number.isInteger(v) && v >= 1 && v <= 10000000; }
function validPayload(pl) {
  if (!pl || typeof pl !== 'object') return false;
  if (JSON.stringify(pl).length > 20000) return false;
  if (pl.kind === 'item') {
    return typeof pl.key === 'string' && /^[a-z]+:[a-z0-9_-]+$/i.test(pl.key)
      && typeof pl.label === 'string' && pl.label.length >= 1 && pl.label.length <= 80
      && Number.isInteger(pl.qty) && pl.qty >= 1 && pl.qty <= 99;
  }
  if (pl.kind === 'pokemon') {
    const m = pl.mon;
    return m && Number.isInteger(m.id) && m.id >= 1 && m.id <= 1025
      && Number.isInteger(m.lv) && m.lv >= 1 && m.lv <= 100
      && typeof pl.label === 'string' && pl.label.length <= 80;
  }
  return false;
}
function publicListing(l) {
  return { id: l.id, seller: l.sellerName, price: l.price, payload: l.payload,
    status: l.status, createdAt: l.createdAt,
    offers: (l.offers || []).filter(o => o.status === 'pending').length };
}
function marketFor(user) {
  const key = user.name.toLowerCase();
  return {
    ok: true,
    listings: db.market.listings.filter(l => l.status === 'active').map(publicListing),
    mine: db.market.listings.filter(l => l.seller === key).map(l => ({
      id: l.id, price: l.price, payload: l.payload, status: l.status, createdAt: l.createdAt,
      buyer: l.buyerName || null,
      offers: (l.offers || []).map(o => ({ id: o.id, from: o.fromName, payload: o.payload, status: o.status }))
    })),
    myOffers: db.market.listings.flatMap(l => (l.offers || [])
      .filter(o => o.from === key)
      .map(o => ({ id: o.id, listingId: l.id, status: o.status, listingStatus: l.status }))),
    claims: db.market.claims.filter(c => c.to === key),
    history: db.market.listings.filter(l => l.status === 'sold' || l.status === 'traded')
      .sort((a, b) => (b.soldAt || 0) - (a.soldAt || 0)).slice(0, 30)
      .map(l => ({ id: l.id, seller: l.sellerName, buyer: l.buyerName || null,
        price: l.price, payload: l.payload, status: l.status, soldAt: l.soldAt || null }))
  };
}
function addClaim(to, claim) {
  claim.id = marketId(); claim.to = to; claim.at = Date.now();
  db.market.claims.push(claim);
  return claim;
}
function handleMarket(url, body, res) {
  const user = userByToken(body.token);
  if (!user) return sendJson(res, 401, { ok: false, error: 'Pra usar a loja dos jogadores precisa entrar na conta (☁️ Entrar / Criar conta).' });
  const key = user.name.toLowerCase();
  if (url === '/market/list') return sendJson(res, 200, marketFor(user));
  if (url === '/market/create') {
    if (!validPrice(body.price)) return sendJson(res, 400, { ok: false, error: 'Preço inválido (1 a 10.000.000 moedas).' });
    if (!validPayload(body.payload)) return sendJson(res, 400, { ok: false, error: 'Item/Pokémon inválido pra anunciar.' });
    const clientId = String(body.clientId || '').slice(0, 60);
    if (clientId) {
      const dup = db.market.listings.find(l => l.seller === key && l.clientId === clientId);
      if (dup) return sendJson(res, 200, { ok: true, id: dup.id, listing: publicListing(dup) });
    }
    const active = db.market.listings.filter(l => l.seller === key && l.status === 'active').length;
    if (active >= 20) return sendJson(res, 400, { ok: false, error: 'Máximo de 20 anúncios ativos por jogador.' });
    const l = { id: marketId(), clientId: clientId, seller: key, sellerName: user.name,
      price: body.price, payload: body.payload, status: 'active', offers: [], createdAt: Date.now() };
    db.market.listings.push(l); persist();
    return sendJson(res, 200, { ok: true, id: l.id, listing: publicListing(l) });
  }
  const listing = db.market.listings.find(l => l.id === String(body.id || body.listingId || ''));
  if (url === '/market/cancel') {
    if (!listing || listing.seller !== key) return sendJson(res, 404, { ok: false, error: 'Anúncio não encontrado.' });
    if (listing.status !== 'active') return sendJson(res, 409, { ok: false, error: 'Esse anúncio já foi vendido/trocado.' });
    listing.status = 'cancelled';
    (listing.offers || []).forEach(o => { if (o.status === 'pending') o.status = 'rejected'; });
    persist();
    return sendJson(res, 200, { ok: true });
  }
  if (url === '/market/buy') {
    if (!listing) return sendJson(res, 404, { ok: false, error: 'Anúncio não existe mais (servidor pode ter reiniciado).' });
    if (listing.seller === key) return sendJson(res, 400, { ok: false, error: 'Não dá pra comprar teu próprio anúncio.' });
    const purchaseId = String(body.purchaseId || '').slice(0, 60);
    if (listing.status === 'sold' && listing.buyer === key && purchaseId && listing.purchaseId === purchaseId) {
      return sendJson(res, 200, { ok: true, already: true, payload: listing.payload, price: listing.price });
    }
    if (listing.status !== 'active') return sendJson(res, 409, { ok: false, error: 'Outro jogador já comprou esse anúncio.' });
    listing.status = 'sold'; listing.buyer = key; listing.buyerName = user.name;
    listing.purchaseId = purchaseId; listing.soldAt = Date.now();
    (listing.offers || []).forEach(o => { if (o.status === 'pending') o.status = 'rejected'; });
    addClaim(listing.seller, { type: 'sale', listingId: listing.id, price: listing.price, buyer: user.name, payload: listing.payload });
    persist();
    return sendJson(res, 200, { ok: true, payload: listing.payload, price: listing.price });
  }
  if (url === '/market/offer') {
    if (!listing || listing.status !== 'active') return sendJson(res, 409, { ok: false, error: 'Esse anúncio não tá mais ativo.' });
    if (listing.seller === key) return sendJson(res, 400, { ok: false, error: 'Não dá pra propor troca no teu próprio anúncio.' });
    if (!validPayload(body.payload)) return sendJson(res, 400, { ok: false, error: 'Proposta inválida.' });
    const offerId = String(body.offerId || '').slice(0, 60) || marketId();
    const dup = (listing.offers || []).find(o => o.id === offerId && o.from === key);
    if (dup) return sendJson(res, 200, { ok: true, offerId: dup.id, status: dup.status });
    listing.offers = listing.offers || [];
    listing.offers.push({ id: offerId, from: key, fromName: user.name, payload: body.payload, status: 'pending', at: Date.now() });
    persist();
    return sendJson(res, 200, { ok: true, offerId: offerId, status: 'pending' });
  }
  if (url === '/market/offer-decide') {
    if (!listing || listing.seller !== key) return sendJson(res, 404, { ok: false, error: 'Anúncio não encontrado.' });
    const offer = (listing.offers || []).find(o => o.id === String(body.offerId || ''));
    if (!offer || offer.status !== 'pending') return sendJson(res, 409, { ok: false, error: 'Proposta não tá mais pendente.' });
    if (!body.accept) { offer.status = 'rejected'; persist(); return sendJson(res, 200, { ok: true, status: 'rejected' }); }
    if (listing.status !== 'active') return sendJson(res, 409, { ok: false, error: 'Anúncio já vendido/trocado.' });
    listing.status = 'traded'; listing.buyer = offer.from; listing.buyerName = offer.fromName; listing.soldAt = Date.now();
    offer.status = 'accepted';
    (listing.offers || []).forEach(o => { if (o !== offer && o.status === 'pending') o.status = 'rejected'; });
    addClaim(listing.seller, { type: 'trade-seller', listingId: listing.id, receive: offer.payload, payload: listing.payload, buyer: offer.fromName });
    addClaim(offer.from, { type: 'trade-buyer', listingId: listing.id, offerId: offer.id, receive: listing.payload, offer: offer.payload, seller: user.name });
    persist();
    return sendJson(res, 200, { ok: true, status: 'accepted' });
  }
  if (url === '/market/claim-ack') {
    const before = db.market.claims.length;
    db.market.claims = db.market.claims.filter(c => !(c.id === String(body.claimId || '') && c.to === key));
    if (db.market.claims.length !== before) persist();
    return sendJson(res, 200, { ok: true });
  }
  return sendJson(res, 404, { ok: false, error: 'Rota de mercado desconhecida.' });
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
      if (db.users[key]) return sendJson(res, 409, { ok: false, error: 'Esse nome já tá em uso. Se a conta é tua, usa Entrar com tua senha.' });
      const inviteCheck280 = checkInvite(name, body.inviteCode);
      if (!inviteCheck280.ok) return sendJson(res, 403, { ok: false, code: 'invite_required', error: inviteCheck280.error });
      const salt = crypto.randomBytes(16).toString('hex');
      const user = {
        name: name, salt: salt, hash: hashPassword(password, salt),
        tokens: [], save: null, saveUpdatedAt: 0, createdAt: Date.now()
      };
      db.users[key] = user;
      consumeInvite(name, body.inviteCode, inviteCheck280);
      const token = newToken(user);
      sendJson(res, 200, { ok: true, username: user.name, token: token, save: null, saveUpdatedAt: 0, saveRev: 0, isAdmin: isAdminUser(user) });
    });
    return;
  }
  if (req.method === 'POST' && url === '/login') {
    readBody(req, res, body => {
      const name = String(body.username || '').trim();
      const password = String(body.password || '');
      const user = db.users[name.toLowerCase()];
      if (!user) {
        // Render gratis apaga accounts.json a cada reinicio/republicacao:
        // conta sumida NAO e senha errada. Cliente recria sozinho (v249).
        return sendJson(res, 404, { ok: false, code: 'no_account', error: 'Essa conta não tá mais no servidor (ele reiniciou e apagou as contas). Não foi tua senha.' });
      }
      if (!checkPassword(password, user)) {
        return sendJson(res, 401, { ok: false, code: 'bad_password', error: 'Senha errada pra esse usuário.' });
      }
      const token = newToken(user);
      sendJson(res, 200, { ok: true, username: user.name, token: token, save: user.save, saveUpdatedAt: user.saveUpdatedAt || 0, saveRev: user.saveRev || 0, isAdmin: isAdminUser(user) });
    });
    return;
  }
  if (req.method === 'POST' && url === '/save') {
    readBody(req, res, body => {
      const user = userByToken(body.token);
      if (!user) return sendJson(res, 401, { ok: false, error: 'Login expirado. Entra de novo.' });
      if (!body.save || typeof body.save !== 'object') return sendJson(res, 400, { ok: false, error: 'Save inválido.' });
      // v264: aparelho com save fraco/velho NUNCA sobrescreve o forte/novo.
      // Devolve 409 com o save da nuvem pro aparelho puxar ele.
      if (user.save && !body.force) {
        const base = Number(body.baseSaveUpdatedAt || 0);
        const sameProgress = progressHash276(body.save) === progressHash276(user.save);
        const staleBase = base && base < (user.saveUpdatedAt || 0);
        const muchWeaker = saveScore(body.save) + 120 < saveScore(user.save);
        if (!sameProgress && (staleBase || muchWeaker)) {
          return sendJson(res, 409, { ok: false, code: 'cloud_newer',
            error: 'A nuvem tem um save mais novo/forte. Mesclando por personagem.',
            save: user.save, saveUpdatedAt: user.saveUpdatedAt || 0, saveRev: user.saveRev || 0 });
        }
      }
      user.save = body.save;
      user.saveUpdatedAt = Date.now();
      user.saveRev = (user.saveRev || 0) + 1;
      persist();
      sendJson(res, 200, { ok: true, saveUpdatedAt: user.saveUpdatedAt, saveRev: user.saveRev });
    });
    return;
  }
  if (req.method === 'POST' && url === '/load') {
    readBody(req, res, body => {
      const user = userByToken(body.token);
      if (!user) return sendJson(res, 401, { ok: false, error: 'Login expirado. Entra de novo.' });
      sendJson(res, 200, { ok: true, username: user.name, save: user.save, saveUpdatedAt: user.saveUpdatedAt || 0, saveRev: user.saveRev || 0, isAdmin: isAdminUser(user) });
    });
    return;
  }
  if (req.method === 'POST' && url.indexOf('/invite/') === 0) {
    readBody(req, res, body => handleInvite(url, body, res));
    return;
  }
  if (req.method === 'POST' && url.indexOf('/market/') === 0) {
    readBody(req, res, body => handleMarket(url, body, res));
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
        // v280: online so com conta (convite). APK vazado sem conta nao entra
        // na sala dos primos; cliente restaura a sessao e reconecta sozinho.
        const joinUser = userByToken(msg.token);
        if (!joinUser) { send(client, { type: 'auth_error', error: 'Online só com conta. Entra na conta ou pede um convite pro Gui.' });
          setTimeout(() => { try { socket.end(); } catch (e) {} }, 120); continue; } // v290 fecha: cliente restaura sessao e reconecta limpo
        client.user = joinUser.name;
        client.room = String(msg.room || 'sala1').slice(0, 20);
        rooms[client.room] = rooms[client.room] || new Set();
        rooms[client.room].add(client);
        send(client, { type: 'welcome', id: client.id, room: client.room, players: rooms[client.room].size });
      } else if (msg.type === 'ping290' && client.room) {
        send(client, { type: 'pong290' }); // v290 heartbeat so pra quem mandou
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

