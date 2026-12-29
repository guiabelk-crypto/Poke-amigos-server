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
const GAME_VERSION = '370'; // atualizar junto com cada APK novo (depois de subir o APK no Drive)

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
  if (!Array.isArray(db.trades334)) db.trades334 = [];
} catch (e) { /* primeira vez: começa vazio */ }

const SUPA_URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SUPA_KEY = process.env.SUPABASE_SERVICE_KEY || '';
let saveTimer = null;
let persistChain300 = Promise.resolve();
function persist() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    const snapshot = JSON.stringify(db);
    try {
      const tmp = DATA_FILE + '.tmp';
      fs.writeFileSync(tmp, snapshot);
      fs.renameSync(tmp, DATA_FILE);
    } catch (e) { console.error('Erro salvando accounts.json:', e.message); }
    if (SUPA_URL && SUPA_KEY && typeof fetch === 'function' && supaLoaded308) { // v308: sem carga confirmada, nao sobrescreve a nuvem
      // v300: grava em fila, na ordem; resposta lenta nao sobrescreve save novo
      persistChain300 = persistChain300.then(() => fetch(SUPA_URL + '/rest/v1/poke_state', {
        method: 'POST',
        headers: { 'apikey': SUPA_KEY, 'Authorization': 'Bearer ' + SUPA_KEY,
          'Content-Type': 'application/json', 'Prefer': 'resolution=merge-duplicates' },
        body: JSON.stringify({ id: 'main', data: JSON.parse(snapshot) })
      })).catch(e => console.error('Erro Supabase:', e.message));
    }
  }, 200);
}
// v264/v300: carrega do Supabase ao ligar e SO aceita login/save depois
// disso. Antes, pedido durante a carga mexia no banco vazio e a carga
// sobrescrevia (ou o persist gravava vazio por cima do Supabase).
let dbReady = !(SUPA_URL && SUPA_KEY);
let supaLoaded308 = !(SUPA_URL && SUPA_KEY); // v308: so grava na nuvem depois de carregar
let supaDegraded308 = false;
let supaAttempts308 = 0;
const supaStarted308 = Date.now();
let dbWaiters308 = [];
function setDbReady308() {
  dbReady = true;
  const waiters = dbWaiters308; dbWaiters308 = [];
  waiters.forEach(fn => { try { fn(); } catch (e) {} });
}
function waitDbReady308(ms) {
  if (dbReady) return Promise.resolve(true);
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(dbReady), ms);
    dbWaiters308.push(() => { clearTimeout(timer); resolve(true); });
  });
}
function normalizeDb308(d) {
  if (!d.market || !Array.isArray(d.market.listings)) d.market = { listings: [], claims: [] };
  if (!Array.isArray(d.market.claims)) d.market.claims = [];
  if (!d.invites || typeof d.invites !== 'object') d.invites = {};
  if (!d.users || typeof d.users !== 'object') d.users = {};
  if (!Array.isArray(d.trades334)) d.trades334 = [];
  return d;
}
function mergeDb308(remote) {
  // v308: servidor funcionou degradado (convite/conta criados sem a nuvem).
  // Quando o Supabase volta, mescla sem apagar ninguem: local vence no que
  // mexeu por ultimo (saveUpdatedAt/createdAt), resto vem da nuvem.
  const local = normalizeDb308(db);
  const merged = normalizeDb308(remote);
  Object.keys(local.users).forEach(k => {
    const lu = local.users[k], ru = merged.users[k];
    if (!ru || (lu.saveUpdatedAt || 0) >= (ru.saveUpdatedAt || 0)) merged.users[k] = lu;
  });
  Object.keys(local.invites).forEach(k => { merged.invites[k] = local.invites[k]; });
  const listingIds = new Set(merged.market.listings.map(x => x && x.id));
  local.market.listings.forEach(x => { if (x && !listingIds.has(x.id)) merged.market.listings.push(x); });
  const claimIds = new Set(merged.market.claims.map(x => x && x.id));
  local.market.claims.forEach(x => { if (x && !claimIds.has(x.id)) merged.market.claims.push(x); });
  const tradeIds334 = new Set(merged.trades334.map(x => x && x.id));
  local.trades334.forEach(x => { if (x && !tradeIds334.has(x.id)) merged.trades334.push(x); });
  return merged;
}
function loadSupa300() {
  if (supaLoaded308) return;
  supaAttempts308++;
  const ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), 8000) : null;
  fetch(SUPA_URL + '/rest/v1/poke_state?id=eq.main&select=data', {
    headers: { 'apikey': SUPA_KEY, 'Authorization': 'Bearer ' + SUPA_KEY },
    signal: ctrl ? ctrl.signal : undefined
  }).then(r => { if (!r.ok) throw new Error('Supabase HTTP ' + r.status); return r.json(); }).then(rows => {
    if (timer) clearTimeout(timer);
    const remote = (Array.isArray(rows) && rows[0] && rows[0].data && rows[0].data.users)
      ? normalizeDb308(rows[0].data) : normalizeDb308({ users: {}, invites: {}, market: { listings: [], claims: [] } });
    db = supaDegraded308 ? mergeDb308(remote) : remote;
    supaLoaded308 = true;
    supaDegraded308 = false;
    console.log('Contas carregadas do Supabase (permanente).');
    setDbReady308();
    persist();
  }).catch(e => {
    if (timer) clearTimeout(timer);
    console.error('Erro carregando Supabase, tentando de novo:', e.message);
    // v308: nao trava o jogo pra sempre no "carregando as contas".
    // Depois de ~12s libera login/convite em modo degradado (local),
    // sem gravar por cima da nuvem, e continua tentando carregar.
    if (!dbReady && Date.now() - supaStarted308 > 12000) {
      supaDegraded308 = true;
      console.error('Supabase nao carregou: modo degradado liberado (convite/login locais, nuvem preservada).');
      setDbReady308();
    }
    setTimeout(loadSupa300, Math.min(15000, 2000 * supaAttempts308));
  });
}
if (!dbReady && typeof fetch === 'function') loadSupa300(); else { dbReady = true; supaLoaded308 = true; }
function saveScore(save) {
  let score = 0;
  if (!save || !save.profiles) return 0;
  if (save.meta && typeof save.meta.score === 'number') return save.meta.score;
  for (const k of Object.keys(save.profiles)) {
    try {
      const d = JSON.parse(save.profiles[k]);
      const seen350 = new Set();
      [].concat(d.team || [], d.pc || []).forEach(m => { if (!m || !m.id) return;
        const k350 = m.uid ? 'u:' + m.uid : 'e:' + exact350(m);
        if (seen350.has(k350)) return; seen350.add(k350);
        score += (m.lv || 1) * 3 + (m.shiny ? 25 : 0) + (m.alpha ? 15 : 0); });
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
// v300: save que some com Pokemon do save guardado nao entra por cima
const EVO_ROOT300 = {"2":1,"3":1,"5":4,"6":4,"8":7,"9":7,"11":10,"12":10,"14":13,"15":13,"17":16,"18":16,"20":19,"22":21,"24":23,"25":172,"26":172,"28":27,"30":29,"31":29,"33":32,"34":32,"35":173,"36":173,"38":37,"39":174,"40":174,"42":41,"44":43,"45":43,"47":46,"49":48,"51":50,"53":52,"55":54,"57":56,"59":58,"61":60,"62":60,"64":63,"65":63,"67":66,"68":66,"70":69,"71":69,"73":72,"75":74,"76":74,"78":77,"80":79,"82":81,"85":84,"87":86,"89":88,"91":90,"93":92,"94":92,"97":96,"99":98,"101":100,"103":102,"105":104,"106":236,"110":109,"112":111,"113":440,"117":116,"119":118,"121":120,"122":439,"124":238,"125":239,"126":240,"130":129,"134":133,"139":138,"141":140,"143":446,"148":147,"149":147,"153":152,"154":152,"156":155,"157":155,"159":158,"160":158,"162":161,"164":163,"166":165,"168":167,"169":41,"171":170,"176":175,"178":177,"180":179,"181":179,"183":298,"184":298,"185":438,"188":187,"189":187,"192":191,"195":194,"202":360,"205":204,"208":95,"210":209,"212":123,"217":216,"219":218,"221":220,"224":223,"226":458,"229":228,"230":116,"232":231,"233":137,"242":440,"247":246,"248":246,"253":252,"254":252,"256":255,"257":255,"259":258,"260":258,"262":261,"264":263,"266":265,"267":265,"269":268,"271":270,"272":270,"274":273,"275":273,"277":276,"279":278,"281":280,"282":280,"284":283,"286":285,"288":287,"289":287,"291":290,"294":293,"295":293,"297":296,"301":300,"305":304,"306":304,"308":307,"310":309,"315":406,"317":316,"319":318,"321":320,"323":322,"326":325,"329":328,"330":328,"332":331,"334":333,"340":339,"342":341,"344":343,"346":345,"348":347,"350":349,"354":353,"356":355,"358":433,"362":361,"364":363,"365":363,"367":366,"372":371,"373":371,"375":374,"376":374,"388":387,"389":387,"391":390,"392":390,"394":393,"395":393,"397":396,"398":396,"400":399,"402":401,"404":403,"405":403,"407":406,"409":408,"411":410,"414":412,"416":415,"419":418,"421":420,"423":422,"424":190,"426":425,"428":427,"429":200,"430":198,"432":431,"435":434,"437":436,"444":443,"445":443,"448":447,"450":449,"452":451,"454":453,"457":456,"460":459,"461":215,"462":81,"463":108,"464":111,"465":114,"466":239,"467":240,"468":175,"469":193,"472":207,"473":220,"474":137,"476":299,"477":355,"490":489,"496":495,"497":495,"499":498,"500":498,"502":501,"503":501,"505":504,"507":506,"508":506,"510":509,"512":511,"514":513,"516":515,"518":517,"520":519,"521":519,"523":522,"525":524,"526":524,"528":527,"530":529,"533":532,"534":532,"536":535,"537":535,"541":540,"542":540,"544":543,"545":543,"547":546,"549":548,"552":551,"553":551,"558":557,"560":559,"563":562,"565":564,"567":566,"569":568,"571":570,"573":572,"575":574,"576":574,"578":577,"579":577,"581":580,"583":582,"584":582,"586":585,"589":588,"591":590,"596":595,"598":597,"600":599,"601":599,"603":602,"604":602,"606":605,"608":607,"609":607,"611":610,"612":610,"614":613,"617":616,"620":619,"623":622,"625":624,"628":627,"630":629,"634":633,"635":633,"637":636,"651":650,"652":650,"654":653,"655":653,"657":656,"658":656,"660":659,"662":661,"663":661,"665":664,"666":664,"670":669,"671":669,"673":672,"675":674,"680":679,"683":682,"685":684,"687":686,"689":688,"691":690,"693":692,"695":694,"697":696,"699":698,"705":704,"706":704,"709":708,"713":712,"715":714,"723":722,"724":722,"726":725,"727":725,"729":728,"730":728,"732":731,"733":731,"735":734,"737":736,"738":736,"740":739,"743":742,"748":747,"750":749,"752":751,"754":753,"756":755,"758":757,"760":759,"762":761,"763":761,"768":767,"770":769,"773":772,"783":782,"784":782,"790":789,"791":789,"804":803,"809":808,"811":810,"812":810,"814":813,"815":813,"817":816,"818":816,"820":819,"822":821,"823":821,"825":824,"826":824,"828":827,"830":829,"832":831,"834":833,"836":835,"838":837,"839":837,"841":840,"844":843,"847":846,"851":850,"853":852,"855":854,"857":856,"858":856,"860":859,"861":859,"862":263,"864":222,"865":83,"866":439,"869":868,"873":872,"879":878,"886":885,"887":885,"899":234,"901":216,"904":211,"907":906,"908":906,"910":909,"911":909,"913":912,"914":912,"918":917,"920":919,"922":921,"923":921,"927":926,"929":928,"930":928,"933":932,"934":932,"936":935,"939":938,"941":940,"943":942,"945":944,"947":946,"949":948,"952":951,"954":953,"956":955,"958":957,"959":957,"961":960,"966":965,"970":969,"972":971,"975":974,"979":56,"981":203,"983":624,"997":996,"998":996,"1000":999,"1013":1012,"1018":884,"1019":1011};
function exact350(m){const o={};Object.keys(m||{}).sort().forEach(k=>{const v=m[k];if(k!=='uid'&&k!=='hp'&&v!==false&&v!==null&&v!==undefined&&v!=='')o[k]=v;});return JSON.stringify(o);}
function canon350(uid,alias){let u=uid,g=0;while(u&&alias&&alias[u]&&alias[u]!==u&&g++<8)u=alias[u];return u;}
function monSigs300(save) {
  const counts = {};
  if (!save || !save.profiles) return counts;
  for (const k of Object.keys(save.profiles)) {
    try {
      const d = JSON.parse(save.profiles[k]);
      const alias = d.uidAlias350 || {};
      const seenExact = new Set();
      [].concat(d.team || [], d.pc || []).forEach(m => {
        if (!m || !m.id) return;
        // v350: clone exato conta 1 (limpar clone nao e perder Pokemon);
        // legitimo da mesma especie tem uid/stats diferentes e conta cada um
        const ek = exact350(m);
        if (seenExact.has(ek)) return;
        seenExact.add(ek);
        const sig = m.uid ? 'uid:' + canon350(m.uid, alias)
          : [EVO_ROOT300[m.id] || m.id, m.form || '', m.shiny ? 1 : 0, m.alpha ? 1 : 0, m.nick || ''].join('|');
        counts[sig] = (counts[sig] || 0) + 1;
      });
    } catch (e) {}
  }
  return counts;
}
function releasedUids319(save) { // v319: Pokemon soltos no PC (lapides) nao contam como perda
  const out = new Set();
  if (!save || !save.profiles) return out;
  for (const k of Object.keys(save.profiles)) {
    try {
      const d = JSON.parse(save.profiles[k]);
      (Array.isArray(d.released319) ? d.released319 : []).forEach(r => { if (r && r.uid) out.add(r.uid); });
    } catch (e) {}
  }
  return out;
}
function saveLosesMons300(incoming, stored) {
  const inc = monSigs300(incoming), sto = monSigs300(stored);
  const rel = releasedUids319(incoming);
  return Object.keys(sto).some(sig => (inc[sig] || 0) < sto[sig] && !(sig.startsWith('uid:') && rel.has(sig.slice(4))));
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
    return sendJson(res, 200, { ok: true, username: name, code: code, signed: !!INVITE_SECRET, degraded: supaDegraded308 }); // v308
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

function handleRequest308(req, res) {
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
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' }); // v352 versao sem cache
    res.end(GAME_VERSION);
    return;
  }
  if (url === '/health') { // v308: diagnostico sem segredo
    return sendJson(res, 200, { ok: true, version: GAME_VERSION, dbReady: dbReady,
      supabaseLoaded: supaLoaded308, degraded: supaDegraded308,
      users: Object.keys(db.users).length, invites: Object.keys(db.invites).length,
      online: Object.keys(rooms).reduce((a, r) => a + rooms[r].size, 0) }); // v336 presenca: so contagem, sem nome/dado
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
      // v264/v300: aparelho com save velho/fraco ou sem Pokemon que a
      // nuvem tem NUNCA sobrescreve. 409 devolve o save guardado pro
      // aparelho mesclar (uniao) e subir o merge com a base fresca.
      // 'force' nao fura isso: salvar por cima era o bug do tablet.
      if (user.save) {
        const base = Number(body.baseSaveUpdatedAt || 0);
        const sameProgress = progressHash276(body.save) === progressHash276(user.save);
        const staleBase = base < (user.saveUpdatedAt || 0);
        const _relNew319 = [...releasedUids319(body.save)].some(u => !releasedUids319(user.save).has(u));
        const muchWeaker = saveScore(body.save) + 120 < saveScore(user.save) && !(!staleBase && _relNew319); // v319 soltar nao e save fraco
        const losesMons = saveLosesMons300(body.save, user.save);
        const _teamCompAt368 = sv => { let mx = 0; const pr = (sv && sv.profiles) || {};
          Object.keys(pr).forEach(k => { try { const d = JSON.parse(pr[k]); mx = Math.max(mx, Number(d && d.teamCompAt368) || 0); } catch (e) {} }); return mx; };
        const _teamScore367 = sv => { let sc = 0; const pr = (sv && sv.profiles) || {};
          Object.keys(pr).forEach(k => { try { const d = JSON.parse(pr[k]); (d.team || []).forEach(m => { sc += (m.lv || 1) * 100 + Math.min(90, (m.xp || 0) / 100) + (m.shiny ? 25 : 0); }); } catch (e) {} }); return sc; };
        const _incComp368 = _teamCompAt368(body.save), _stoComp368 = _teamCompAt368(user.save);
        const staleTeam352 = (_incComp368 && _stoComp368)
          ? (_incComp368 < _stoComp368 || (_incComp368 === _stoComp368 && _teamScore367(body.save) < _teamScore367(user.save)))
          : (_teamScore367(body.save) < _teamScore367(user.save)); // v369 carimbo so de um lado nao barra equipe forte sem carimbo; dois carimbos: troca intencional mais nova vence
        if (!sameProgress && (staleBase || muchWeaker || losesMons || staleTeam352)) {
          return sendJson(res, 409, { ok: false, code: 'cloud_newer',
            error: 'A nuvem tem um save mais novo. Mesclando os aparelhos, nada se perde.',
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
  if (req.method === 'POST' && url === '/ranking') { // v334 ranking entre amigos (so com login)
    readBody(req, res, body => {
      const user = userByToken(body.token);
      if (!user) return sendJson(res, 401, { ok: false, error: 'Login expirado. Entra de novo.' });
      const ranking = Object.keys(db.users).map(key => {
        const u = db.users[key];
        let best = null;
        const profiles = (u.save && u.save.profiles) || {};
        Object.keys(profiles).forEach(pk => {
          let sv = null; try { sv = JSON.parse(profiles[pk]); } catch (e) {}
          if (!sv) return;
          const mons = [].concat(Array.isArray(sv.team) ? sv.team : [], Array.isArray(sv.pc) ? sv.pc : []);
          const LEG360 = new Set([144,145,146,150,151,243,244,245,249,250,251,377,378,379,380,381,382,383,384,385,386,480,481,482,483,484,485,486,487,488,489,490,491,492,493,494,638,639,640,641,642,643,644,645,646,647,648,649,716,717,718,719,720,721,772,773,785,786,787,788,789,790,791,792,793,794,795,796,797,798,799,800,801,802,803,804,805,806,807,808,809,888,889,890,891,892,893,894,895,896,897,898,905,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1025]);
          const ap360 = (sv.appearance && typeof sv.appearance === 'object') ? sv.appearance : {};
          const row = {
            name: String(sv.playerName || u.name || key).slice(0, 24),
            badges: Math.min(8, Math.max(Number(sv.badges) || 0, sv.gyms ? Object.keys(sv.gyms).length : 0)),
            maxLv: Math.min(100, mons.reduce((a, m) => Math.max(a, Number(m && m.lv) || 0), 0)),
            shinies: mons.filter(m => m && m.shiny).length,
            legendaries: mons.filter(m => m && LEG360.has(Number(m.id))).length,
            appearance: { style: /^[a-z0-9\/_-]+$/i.test(String(ap360.style||'')) ? String(ap360.style).slice(0,40) : 'trainer', gender: ap360.gender==='F'?'F':'M', clothes: /^#[0-9a-f]{6}$/i.test(String(ap360.clothes||sv.clothes||'')) ? String(ap360.clothes||sv.clothes) : '#e53e3e' },
            fish: sv.fishRecord ? { name: String(sv.fishRecord.name || '').slice(0, 24), size: Number(sv.fishRecord.size) || 0 } : null,
            updatedAt: u.saveUpdatedAt || 0
          };
          if (!best || row.badges > best.badges || (row.badges === best.badges && row.maxLv > best.maxLv)) best = row;
        });
        return best || { name: String(u.name || key).slice(0, 24), badges: 0, maxLv: 0, shinies: 0, legendaries: 0, appearance: { style: 'trainer', gender: 'M', clothes: '#e53e3e' }, fish: null, updatedAt: u.saveUpdatedAt || 0 };
      });
      sendJson(res, 200, { ok: true, ranking: ranking });
    });
    return;
  }
  // v334 troca online segura: proposta -> outro confirma vendo os dois ->
  // servidor troca atomico nos saves da nuvem (sem perder nem duplicar).
  if (req.method === 'POST' && url.indexOf('/trade334/') === 0) {
    readBody(req, res, body => {
      const me = userByToken(body.token);
      if (!me) return sendJson(res, 401, { ok: false, error: 'Login expirado. Entra de novo.' });
      const myKey = Object.keys(db.users).find(k => db.users[k] === me);
      if (!Array.isArray(db.trades334)) db.trades334 = [];
      const now334 = Date.now();
      db.trades334 = db.trades334.filter(t => t && (t.status === 'pending' ? now334 - t.at < 7 * 86400000 : now334 - (t.doneAt || t.at) < 86400000));
      function profileOf334(u, pk) {
        if (!u.save || !u.save.profiles || !['pokeProfile1','pokeProfile2','pokeProfile3'].includes(pk)) return null;
        try { return JSON.parse(u.save.profiles[pk]); } catch (e) { return null; }
      }
      function findMon334(sv, uid) {
        for (const where of ['team', 'pc']) {
          const arr = Array.isArray(sv[where]) ? sv[where] : [];
          const idx = arr.findIndex(m => m && m.uid === uid);
          if (idx >= 0) return { where, idx, mon: arr[idx] };
        }
        return null;
      }
      function publicTrade334(t) {
        return { id: t.id, status: t.status, mine: t.from === myKey,
          fromName: t.fromName, toName: t.toName, mon: t.mon, at: t.at,
          receivedUid: t.from === myKey ? t.receivedByFrom : t.receivedByTo,
          seenByMe: t.from === myKey ? !!t.seenFrom : !!t.seenTo };
      }
      if (url === '/trade334/create') {
        const toKey = String(body.to || '').trim().toLowerCase();
        const other = db.users[toKey];
        if (!other) return sendJson(res, 404, { ok: false, error: 'Esse usuário não tem conta no jogo. Confere o nome.' });
        if (toKey === myKey) return sendJson(res, 400, { ok: false, error: 'Não dá pra trocar contigo mesmo.' });
        const sv = profileOf334(me, body.profile);
        if (!sv) return sendJson(res, 400, { ok: false, error: 'Save da nuvem não encontrado. Entra no jogo e espera sincronizar.' });
        const found = findMon334(sv, body.uid);
        if (!found) return sendJson(res, 400, { ok: false, error: 'Esse Pokémon não tá no teu save da nuvem. Espera sincronizar e tenta de novo.' });
        if (db.trades334.some(t => t.status === 'pending' && t.from === myKey && t.uid === body.uid))
          return sendJson(res, 409, { ok: false, error: 'Esse Pokémon já tá numa proposta esperando.' });
        const trade = { id: crypto.randomBytes(8).toString('hex'), status: 'pending',
          from: myKey, to: toKey, fromName: sv.playerName || me.name, toName: other.name,
          profile: body.profile, uid: body.uid,
          mon: { id: found.mon.id, lv: found.mon.lv, shiny: !!found.mon.shiny, form: found.mon.form || null, held: found.mon.held || null },
          at: now334 };
        db.trades334.push(trade); persist();
        return sendJson(res, 200, { ok: true, trade: publicTrade334(trade) });
      }
      if (url === '/trade334/list') {
        const mine = db.trades334.filter(t => t.from === myKey || t.to === myKey);
        const out = mine.map(publicTrade334);
        let changed = false;
        mine.forEach(t => { if (t.status === 'done') {
          if (t.from === myKey && !t.seenFrom) { t.seenFrom = true; changed = true; }
          if (t.to === myKey && !t.seenTo) { t.seenTo = true; changed = true; } } });
        if (changed) persist();
        return sendJson(res, 200, { ok: true, trades: out });
      }
      if (url === '/trade334/cancel') {
        const t = db.trades334.find(x => x.id === body.id && x.status === 'pending' && (x.from === myKey || x.to === myKey));
        if (!t) return sendJson(res, 404, { ok: false, error: 'Proposta não encontrada (talvez já foi cancelada).' });
        t.status = 'cancelled'; t.doneAt = now334; persist();
        return sendJson(res, 200, { ok: true });
      }
      if (url === '/trade334/accept') {
        const t = db.trades334.find(x => x.id === body.id && x.status === 'pending' && x.to === myKey);
        if (!t) return sendJson(res, 404, { ok: false, error: 'Proposta não encontrada (talvez foi cancelada). Nada foi trocado.' });
        const fromUser = db.users[t.from];
        const svFrom = profileOf334(fromUser, t.profile);
        const svTo = profileOf334(me, body.profile);
        if (!svFrom || !svTo) return sendJson(res, 400, { ok: false, error: 'Save da nuvem não encontrado. Nada foi trocado.' });
        const a = findMon334(svFrom, t.uid);
        const b = findMon334(svTo, body.uid);
        if (!a || !b) return sendJson(res, 409, { ok: false, error: 'Um dos Pokémon não tá mais no save da nuvem. Nada foi trocado.' });
        // troca atomica: objetos trocam de lugar nos dois saves
        const monA = JSON.parse(JSON.stringify(a.mon));
        const monB = JSON.parse(JSON.stringify(b.mon));
        monA.hp = monA.max; monB.hp = monB.max;
        svFrom[a.where][a.idx] = monB;
        svTo[b.where][b.idx] = monA;
        svFrom.tradedAway334 = (Array.isArray(svFrom.tradedAway334) ? svFrom.tradedAway334 : []).concat([{ uid: t.uid, at: now334 }]);
        svTo.tradedAway334 = (Array.isArray(svTo.tradedAway334) ? svTo.tradedAway334 : []).concat([{ uid: body.uid, at: now334 }]);
        svFrom.caught = svFrom.caught || {}; svFrom.caught[monB.id] = 1;
        svTo.caught = svTo.caught || {}; svTo.caught[monA.id] = 1;
        fromUser.save.profiles[t.profile] = JSON.stringify(svFrom);
        me.save.profiles[body.profile] = JSON.stringify(svTo);
        fromUser.saveUpdatedAt = now334; fromUser.saveRev = (fromUser.saveRev || 0) + 1;
        me.saveUpdatedAt = now334; me.saveRev = (me.saveRev || 0) + 1;
        t.status = 'done'; t.doneAt = now334;
        t.receivedByFrom = monB.uid; t.receivedByTo = monA.uid; t.seenTo = true;
        persist();
        return sendJson(res, 200, { ok: true, receivedUid: monA.uid });
      }
      return sendJson(res, 404, { ok: false, error: 'Rota de troca desconhecida.' });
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
}
const server = http.createServer((req, res) => {
  const url = (req.url || '/').split('?')[0];
  // v308: POST durante a carga ESPERA (ate 20s) em vez de devolver
  // "carregando as contas" na hora — era isso que impedia gerar convite.
  if (req.method === 'POST' && !dbReady) {
    waitDbReady308(20000).then(ready => {
      if (!ready) return sendJson(res, 503, { ok: false, code: 'loading',
        error: 'Servidor carregando as contas. Tenta de novo em alguns segundos.' });
      handleRequest308(req, res);
    });
    return;
  }
  handleRequest308(req, res);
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
      if ((b0 & 0x0f) === 8) { leave(); socket.end(); return; } // v336 fecha presenca no close frame
      if ((b0 & 0x0f) !== 1) continue;
      let msg; try { msg = JSON.parse(payload.toString()); } catch (e) { continue; }
      if (msg.type === 'join') {
        // v280: online so com conta (convite). APK vazado sem conta nao entra
        // na sala dos primos; cliente restaura a sessao e reconecta sozinho.
        const joinUser = dbReady ? userByToken(msg.token) : null; // v300
        if (!joinUser) { send(client, { type: 'auth_error', error: 'Online só com conta. Entra na conta ou pede um convite pro Gui.' });
          setTimeout(() => { try { socket.end(); } catch (e) {} }, 120); continue; } // v290 fecha: cliente restaura sessao e reconecta limpo
        client.user = joinUser.name;
        client.cid = String(msg.cid || client.id).slice(0, 40); // v336 identidade estavel p/ roster/presenca
        client.name = client.user;
        client.room = String(msg.room || 'sala1').slice(0, 20);
        rooms[client.room] = rooms[client.room] || new Set();
        rooms[client.room].add(client);
        const online336 = rooms[client.room].size;
        send(client, { type: 'welcome', id: client.id, cid: client.cid, room: client.room, players: online336 });
        // v336 roster: quem entra ja recebe quem esta na sala (ultima posicao
        // conhecida), sem depender do proximo pos de cada um chegar.
        const roster336 = [];
        rooms[client.room].forEach(c => { if (c !== client) roster336.push(Object.assign({}, c.lastPos || {},
          { type: 'pos', cid: c.cid || c.id, from: c.id, name: (c.lastPos && c.lastPos.name) || c.name || c.user,
            user: c.user || '', presence336: true })); });
        send(client, { type: 'roster336', room: client.room, online: online336, players: roster336 });
        rooms[client.room].forEach(c => { if (c !== client) send(c,
          { type: 'presence336', event: 'join', cid: client.cid, from: client.id,
            name: client.name, user: client.user, online: online336 }); });
      } else if (msg.type === 'ping290' && client.room) {
        send(client, { type: 'pong290' }); // v290 heartbeat so pra quem mandou
      } else if (client.room) {
        msg.from = client.id;
        if (msg.type === 'pos') { // v336 guarda ultima posicao p/ roster de quem entrar depois
          client.cid = String(msg.cid || client.cid || client.id).slice(0, 40);
          client.name = String(msg.name || client.name || client.user || '').slice(0, 40);
          client.lastPos = Object.assign({}, msg, { cid: client.cid, name: client.name, user: client.user || msg.user || '' });
          delete client.lastPos.from;
        }
        rooms[client.room].forEach(c => { if (c !== client) send(c, msg); });
      }
    }
  });
  const leave = () => {
    if (client._left336) return; client._left336 = true; // close+error disparam 2x
    if (client.room && rooms[client.room]) {
      const room336 = client.room;
      rooms[room336].delete(client);
      const online336 = rooms[room336].size;
      rooms[room336].forEach(c => { send(c, { type: 'leave', from: client.id, cid: client.cid || client.id });
        send(c, { type: 'presence336', event: 'leave', cid: client.cid || client.id, from: client.id,
          name: client.name || client.user || '', user: client.user || '', online: online336 }); });
      if (!rooms[room336].size) delete rooms[room336];
      client.room = null;
    }
  };
  socket.on('close', leave); socket.on('error', leave);
  // v336: FIN sem close frame (app morto/rede caiu) deixava o socket em
  // CLOSE-WAIT e o fantasma ficava na sala pra sempre (leave nunca saia).
  socket.on('end', () => { leave(); try { socket.end(); } catch (e) {} });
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
