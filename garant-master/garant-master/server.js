import './lib/env.js';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { db, checkPw } from './lib/db.js';
import * as core from './lib/core.js';
import { renderDocs } from './lib/docs.js';
import { startBot, handle } from './lib/bot.js';
import { outbox, sendTo } from './lib/notify.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUB = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT || 3000);
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };

const routes = [];
const route = (m, p, roles, fn) => routes.push({ m, re: new RegExp('^' + p.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), roles, fn });
const STAFF = ['admin', 'mechanic'], ADMIN = ['admin'], AUTH = ['client', 'admin', 'mechanic'];

const cookie = (req, n) => (req.headers.cookie || '').split(/;\s*/).map((c) => c.split('=')).find(([k]) => k === n)?.[1];
const userOf = (req) => { const t = cookie(req, 'sid'); return t ? db.prepare('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=?').get(t) : null; };
const json = (res, code, obj, headers = {}) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', ...headers }); res.end(JSON.stringify(obj)); };
const login = (res, uid) => { const t = crypto.randomBytes(24).toString('hex'); db.prepare('INSERT INTO sessions(token,user_id) VALUES(?,?)').run(t, uid); return { 'Set-Cookie': `sid=${t}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${60 * 60 * 24 * 30}` }; };

// ---------- публичное ----------
route('GET', '/api/meta', null, () => ({
  services: db.prepare('SELECT * FROM services ORDER BY id').all(), statuses: core.STATUS, levels: core.LEVELS, capacity: core.CAPACITY,
  bot: process.env.BOT_USERNAME || null, rossko: process.env.ROSSKO_URL || 'https://rossko.ru/', maxSpend: core.MAX_SPEND_PCT,
  welcome: core.WELCOME_BONUS, work: [core.WORK_FROM, core.WORK_TO], address: core.SERVICE_ADDR, referral: core.REFERRAL_BONUS,
}));
route('POST', '/api/register', null, ({ body, res }) => { const id = core.registerUser(body); return [core.publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(id)), login(res, id)]; });
route('POST', '/api/login', null, ({ body, res }) => {
  const u = db.prepare('SELECT * FROM users WHERE phone=?').get(core.normPhone(body.phone));
  if (!u || !checkPw(String(body.password || ''), u.pw)) throw new core.HttpError(401, 'Неверный телефон или пароль');
  return [core.publicUser(u), login(res, u.id)];
});
route('POST', '/api/logout', null, ({ req }) => { const t = cookie(req, 'sid'); if (t) db.prepare('DELETE FROM sessions WHERE token=?').run(t); return [{ ok: true }, { 'Set-Cookie': 'sid=; Path=/; Max-Age=0' }]; });
route('GET', '/api/me', null, ({ user }) => user ? core.publicUser(user) : null);

// ---------- клиент ----------
route('GET', '/api/cars', ['client'], ({ user }) => db.prepare('SELECT c.*, (SELECT COUNT(*) FROM bookings b WHERE b.car_id=c.id AND b.status=\'done\') AS visits FROM cars c WHERE user_id=?').all(user.id));
route('POST', '/api/cars', ['client'], ({ user, body }) => ({ id: core.addCar(user, body) }));
route('DELETE', '/api/cars/:id', ['client'], ({ user, params }) => {
  if (db.prepare('SELECT 1 FROM bookings WHERE car_id=?').get(params.id)) throw new core.HttpError(400, 'У автомобиля есть история заявок — удалить нельзя');
  db.prepare('DELETE FROM cars WHERE id=? AND user_id=?').run(params.id, user.id); return { ok: true };
});
route('GET', '/api/bonus', ['client'], ({ user }) => ({ ...core.publicUser(user), tx: db.prepare('SELECT * FROM bonus_tx WHERE user_id=? ORDER BY id DESC LIMIT 50').all(user.id) }));
route('POST', '/api/tg/code', ['client', 'admin', 'mechanic'], ({ user }) => {
  const code = String(crypto.randomInt(10000000, 99999999));
  db.prepare('UPDATE users SET tg_link_code=? WHERE id=?').run(code, user.id);
  return { code, bot: process.env.BOT_USERNAME || null };
});
route('POST', '/api/tg/unlink', AUTH, ({ user }) => { db.prepare('UPDATE users SET tg_chat_id=NULL WHERE id=?').run(user.id); return { ok: true }; });

// ---------- заявки ----------
route('GET', '/api/bookings', AUTH, ({ user, query }) => core.listBookings(user, { from: query.from, to: query.to, active: query.active === '1', car_id: query.car_id, limit: query.limit }));
route('POST', '/api/bookings', ['client'], ({ user, body }) => ({ id: core.createBooking(user, body) }));
route('GET', '/api/bookings/:id', AUTH, ({ user, params }) => core.getBooking(Number(params.id), user));
route('POST', '/api/bookings/:id/status', STAFF, ({ user, params, body }) => { core.setStatus(Number(params.id), body.status, user); return core.getBooking(Number(params.id), user); });
route('POST', '/api/bookings/:id/cancel', AUTH, ({ user, params }) => { core.cancelBooking(Number(params.id), user); return { ok: true }; });
route('POST', '/api/bookings/:id/assign', ADMIN, ({ user, params, body }) => { core.assign(Number(params.id), body.mechanic_id, user); return core.getBooking(Number(params.id), user); });
route('POST', '/api/bookings/:id/items', STAFF, ({ user, params, body }) => { core.addItem(Number(params.id), user, body); return core.getBooking(Number(params.id), user); });
route('DELETE', '/api/bookings/:id/items/:item', STAFF, ({ user, params }) => { core.deleteItem(Number(params.id), Number(params.item), user); return core.getBooking(Number(params.id), user); });
route('GET', '/api/mechanics', ADMIN, () => db.prepare("SELECT id,name,phone FROM users WHERE role='mechanic'").all());
route('GET', '/api/slots', AUTH, ({ query }) => db.prepare("SELECT substr(time,1,2) h, COUNT(*) c FROM bookings WHERE date=? AND status!='cancelled' GROUP BY h").all(query.date || ''));
route('GET', '/api/clients', ADMIN, () => db.prepare("SELECT u.id,u.name,u.phone,u.bonus_balance,u.total_spent,u.created_at,(SELECT COUNT(*) FROM cars c WHERE c.user_id=u.id) cars,(SELECT COUNT(*) FROM bookings b WHERE b.user_id=u.id) bookings FROM users u WHERE role='client' ORDER BY u.id DESC").all().map((c) => ({ ...c, level: core.levelOf(c.total_spent).name })));

// ---------- симулятор Telegram (для проверки бота без токена) ----------
route('POST', '/api/botsim', AUTH, ({ body }) => {
  const chat = 'sim-' + String(body.chat || '').replace(/[^a-z0-9]/gi, '').slice(0, 24);
  return handle(chat, { text: body.text, data: body.data, firstName: body.name || 'Гость' }, { sim: true });
});
route('GET', '/api/botsim/poll', AUTH, ({ query }) => { const chat = 'sim-' + String(query.chat || '').replace(/[^a-z0-9]/gi, '').slice(0, 24); const m = outbox.get(chat) || []; outbox.set(chat, []); return m; });
route('POST', '/api/botsim/link', AUTH, ({ user, body }) => { // привязать sim-чат к текущему аккаунту одним кликом
  const chat = 'sim-' + String(body.chat || '').replace(/[^a-z0-9]/gi, '').slice(0, 24);
  db.prepare('UPDATE users SET tg_chat_id=NULL WHERE tg_chat_id=?').run(chat);
  db.prepare('UPDATE users SET tg_chat_id=? WHERE id=?').run(chat, user.id);
  sendTo(chat, { text: `✅ Симулятор привязан к аккаунту <b>${user.name}</b>. Уведомления о заявках будут приходить сюда.` });
  return { ok: true };
});

// ---------- документы ----------
function docHandler(req, res, user, url) {
  if (!user) { res.writeHead(302, { Location: '/#/login' }); return res.end(); }
  const send = (list, title) => { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(renderDocs(list, title)); };
  let m;
  if ((m = url.pathname.match(/^\/doc\/(\d+)$/))) { const b = core.getBooking(Number(m[1]), user); return send([b], `Заказ-наряд № ${b.id}`); }
  if ((m = url.pathname.match(/^\/doc\/car\/(\d+)$/))) {
    const list = core.listBookings(user, { car_id: Number(m[1]) }).filter((b) => b.status === 'done').map((b) => core.getBooking(b.id, user));
    return send(list, 'Все заказ-наряды по автомобилю');
  }
  if (url.pathname === '/doc/all') { const list = core.listBookings(user, {}).filter((b) => b.status === 'done').map((b) => core.getBooking(b.id, user)); return send(list, 'Все заказ-наряды'); }
  res.writeHead(404); res.end('Not found');
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname.startsWith('/api/')) {
      const r = routes.find((x) => x.m === req.method && x.re.test(url.pathname));
      if (!r) return json(res, 404, { error: 'Не найдено' });
      const user = userOf(req);
      if (r.roles && (!user || !r.roles.includes(user.role))) return json(res, user ? 403 : 401, { error: user ? 'Нет доступа' : 'Нужно войти' });
      let body = {};
      if (['POST', 'PUT', 'DELETE'].includes(req.method)) {
        const chunks = []; let size = 0;
        for await (const c of req) { size += c.length; if (size > 1e6) return json(res, 413, { error: 'Слишком большой запрос' }); chunks.push(c); }
        try { body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}; } catch { return json(res, 400, { error: 'Некорректный JSON' }); }
      }
      const out = await r.fn({ req, res, user, body, query: Object.fromEntries(url.searchParams), params: r.re.exec(url.pathname).groups || {} });
      if (Array.isArray(out) && out.length === 2 && out[1] && typeof out[1] === 'object' && !Array.isArray(out[1]) && ('Set-Cookie' in out[1])) return json(res, 200, out[0], out[1]);
      return json(res, 200, out);
    }
    if (url.pathname.startsWith('/doc/')) return docHandler(req, res, userOf(req), url);
    // статика
    let f = path.normalize(path.join(PUB, url.pathname === '/' ? 'index.html' : url.pathname));
    if (!f.startsWith(PUB) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(PUB, 'index.html');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    fs.createReadStream(f).pipe(res);
  } catch (e) {
    if (e instanceof core.HttpError) return json(res, e.status, { error: e.message });
    console.error(e); json(res, 500, { error: 'Внутренняя ошибка сервера' });
  }
});
server.listen(PORT, () => {
  console.log(`\n  Гарант Мастер запущен: http://localhost:${PORT}\n  Демо-входы (пароль): админ +79990000001 / admin123, мастер +79990000002 / master123, клиент +79990000003 / client123\n`);
  startBot();
});
