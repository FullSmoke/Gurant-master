import { db, hashPw, rid } from './db.js';
import { notifyUser, notifyStaff, esc } from './notify.js';

export class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const bad = (m, s = 400) => { throw new HttpError(s, m); };

export const STATUS = { new: 'Новая', accepted: 'Принята', in_progress: 'В работе', waiting_parts: 'Ждём запчасти', done: 'Завершена', cancelled: 'Отменена' };
export const ICON = { new: '🆕', accepted: '✅', in_progress: '🔧', waiting_parts: '⏳', done: '🏁', cancelled: '✖️' };
export const FINAL = ['done', 'cancelled'];
export const LEVELS = [{ name: 'Старт', min: 0, rate: 3 }, { name: 'Серебро', min: 30000, rate: 5 }, { name: 'Золото', min: 100000, rate: 7 }];
export const CAPACITY = Number(process.env.CAPACITY || 2);
export const MAX_SPEND_PCT = 30;
export const SERVICE_ADDR = process.env.COMPANY_ADDR_SHORT || 'Новосибирск, ул. Демакова, 33';
export const WORK_FROM = process.env.WORK_FROM || '09:00', WORK_TO = process.env.WORK_TO || '20:00';
export const WELCOME_BONUS = 300, REFERRAL_BONUS = 500;

export const pad = (n) => String(n).padStart(2, '0');
export const dstr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const today = () => dstr(new Date());
export const rub = (n) => new Intl.NumberFormat('ru-RU').format(Math.round(n)) + ' ₽';
export const fmtDate = (s) => { const [y, m, d] = String(s).slice(0, 10).split('-'); return `${d}.${m}.${y}`; };

export function levelOf(spent) {
  let i = 0; LEVELS.forEach((l, k) => { if (spent >= l.min) i = k; });
  const cur = LEVELS[i], next = LEVELS[i + 1] || null;
  return { ...cur, next: next && { name: next.name, rate: next.rate, left: next.min - spent, min: next.min } };
}

export function normPhone(p) {
  let d = String(p || '').replace(/\D/g, '');
  if (d.length === 11 && (d[0] === '8' || d[0] === '7')) d = '7' + d.slice(1);
  else if (d.length === 10) d = '7' + d;
  else bad('Укажите номер телефона в формате +7 XXX XXX-XX-XX');
  return '+' + d;
}

export const addTx = (userId, amount, reason, bookingId = null) => {
  db.prepare('INSERT INTO bonus_tx(user_id,amount,reason,booking_id) VALUES(?,?,?,?)').run(userId, amount, reason, bookingId);
  db.prepare('UPDATE users SET bonus_balance=bonus_balance+? WHERE id=?').run(amount, userId);
};

export function registerUser({ name, phone, password, ref }) {
  name = String(name || '').trim(); if (name.length < 2) bad('Укажите имя');
  phone = normPhone(phone);
  if (!password || String(password).length < 6) bad('Пароль — минимум 6 символов');
  if (db.prepare('SELECT 1 FROM users WHERE phone=?').get(phone)) bad('Этот номер уже зарегистрирован — войдите', 409);
  const refUser = ref ? db.prepare('SELECT id FROM users WHERE referral_code=?').get(String(ref).trim().toUpperCase()) : null;
  const id = Number(db.prepare('INSERT INTO users(phone,name,pw,role,referral_code,referred_by) VALUES(?,?,?,?,?,?)').run(phone, name, hashPw(String(password)), 'client', rid(), refUser?.id ?? null).lastInsertRowid);
  addTx(id, WELCOME_BONUS, 'Приветственный бонус');
  return id;
}

export function publicUser(u) {
  return { id: u.id, name: u.name, phone: u.phone, role: u.role, bonus_balance: u.bonus_balance, total_spent: u.total_spent, level: levelOf(u.total_spent), referral_code: u.referral_code, tg_linked: !!u.tg_chat_id };
}

const BASE = `SELECT b.*, c.brand, c.model, c.year, c.plate, c.vin, c.mileage, s.name AS service, u.name AS client, u.phone AS client_phone, m.name AS mechanic,
 (SELECT COALESCE(SUM(qty*price),0) FROM work_items w WHERE w.booking_id=b.id) AS total
 FROM bookings b JOIN cars c ON c.id=b.car_id JOIN services s ON s.id=b.service_id JOIN users u ON u.id=b.user_id LEFT JOIN users m ON m.id=b.mechanic_id`;

export function listBookings(user, q = {}) {
  const w = [], a = [];
  if (user.role === 'client') { w.push('b.user_id=?'); a.push(user.id); if (q.car_id) { w.push('b.car_id=?'); a.push(q.car_id); } }
  else if (user.role === 'mechanic') { w.push('(b.mechanic_id=? OR (b.mechanic_id IS NULL AND b.status=\'new\'))'); a.push(user.id); }
  if (q.from) { w.push('b.date>=?'); a.push(q.from); }
  if (q.to) { w.push('b.date<=?'); a.push(q.to); }
  if (q.active) w.push("b.status NOT IN ('done','cancelled')");
  const sql = BASE + (w.length ? ' WHERE ' + w.join(' AND ') : '') + ' ORDER BY b.date DESC, b.time DESC' + (q.limit ? ` LIMIT ${Number(q.limit) | 0}` : '');
  return db.prepare(sql).all(...a);
}

export function getBooking(id, user) {
  const b = db.prepare(BASE + ' WHERE b.id=?').get(id);
  if (!b) bad('Заявка не найдена', 404);
  if (user.role === 'client' && b.user_id !== user.id) bad('Нет доступа', 403);
  if (user.role === 'mechanic' && b.mechanic_id && b.mechanic_id !== user.id) bad('Заявка назначена другому мастеру', 403);
  b.items = db.prepare('SELECT * FROM work_items WHERE booking_id=? ORDER BY id').all(id);
  b.log = db.prepare('SELECT status,by_name,at FROM status_log WHERE booking_id=? ORDER BY id').all(id);
  return b;
}

export function createBooking(user, d) {
  const car = db.prepare('SELECT * FROM cars WHERE id=? AND user_id=?').get(Number(d.car_id), user.id);
  if (!car) bad('Выберите автомобиль из гаража');
  const svc = db.prepare('SELECT * FROM services WHERE id=?').get(Number(d.service_id));
  if (!svc) bad('Выберите услугу');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date || '')) bad('Выберите дату');
  if (d.date < today()) bad('Дата уже прошла');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(d.time || '')) bad('Укажите время в формате ЧЧ:ММ');
  if (d.time < WORK_FROM || d.time > WORK_TO) bad(`Принимаем автомобили с ${WORK_FROM} до ${WORK_TO} — выберите время в этом интервале`);
  const address = SERVICE_ADDR;
  const busy = db.prepare("SELECT COUNT(*) c FROM bookings WHERE date=? AND substr(time,1,2)=? AND status!='cancelled'").get(d.date, d.time.slice(0, 2)).c;
  if (busy >= CAPACITY) bad('На это время уже всё занято — выберите другой час');
  const fresh = db.prepare('SELECT bonus_balance FROM users WHERE id=?').get(user.id);
  const bonus = Math.max(0, Math.min(parseInt(d.bonus_use) || 0, fresh.bonus_balance));
  const id = Number(db.prepare('INSERT INTO bookings(user_id,car_id,service_id,date,time,address,comment,bonus_use) VALUES(?,?,?,?,?,?,?,?)').run(user.id, car.id, svc.id, d.date, d.time, address, String(d.comment || '').slice(0, 500) || null, bonus).lastInsertRowid);
  db.prepare('INSERT INTO status_log(booking_id,status,by_name) VALUES(?,?,?)').run(id, 'new', user.name);
  notifyStaff(`🆕 <b>Новая заявка #${id}</b>\n${esc(svc.name)}\n${esc(car.brand)} ${esc(car.model)} ${esc(car.plate || '')}\n📅 ${fmtDate(d.date)} ${d.time}\n👤 ${esc(user.name)}`);
  return id;
}

const NEXT_NOTE = {
  accepted: 'Мы приняли вашу заявку, ждём вас в сервисе в назначенное время.', in_progress: 'Начали работу с вашим автомобилем.',
  waiting_parts: 'Ждём запчасти — мастер сообщит, когда продолжим.', done: 'Работы завершены. Заказ-наряд доступен в личном кабинете.', cancelled: 'Заявка отменена.',
};

export function setStatus(id, status, user) {
  if (!STATUS[status] || status === 'new') bad('Недопустимый статус');
  const b = db.prepare('SELECT * FROM bookings WHERE id=?').get(id);
  if (!b) bad('Заявка не найдена', 404);
  if (user.role === 'client') bad('Нет доступа', 403);
  if (user.role === 'mechanic' && b.mechanic_id && b.mechanic_id !== user.id) bad('Заявка назначена другому мастеру', 403);
  if (FINAL.includes(b.status)) bad('Заявка уже закрыта');
  if (b.status === status) return;

  // Защита от дублирования статусов (баг с многократным нажатием)
  const history = db.prepare('SELECT status FROM status_log WHERE booking_id=? ORDER BY id').all(id).map(x => x.status);
  const stages = ['accepted', 'in_progress', 'waiting_parts', 'done'];
  const currIdx = stages.indexOf(b.status);
  const targetIdx = stages.indexOf(status);
  
  if (targetIdx <= currIdx && b.status !== 'new') bad('Этот этап уже пройден');

  const mech = b.mechanic_id ?? (user.role === 'mechanic' ? user.id : null);
  db.prepare('UPDATE bookings SET status=?, mechanic_id=? WHERE id=?').run(status, mech, id);
  db.prepare('INSERT INTO status_log(booking_id,status,by_name) VALUES(?,?,?)').run(id, status, user.name);
  let extra = '';
  if (status === 'done') extra = finalize(id);
  notifyUser(b.user_id, `${ICON[status]} <b>Заявка #${id}: ${STATUS[status]}</b>\n${NEXT_NOTE[status] || ''}${extra}`);
}

// Завершение: считаем итог, списываем и начисляем бонусы, реферальная награда
function finalize(id) {
  const b = db.prepare('SELECT * FROM bookings WHERE id=?').get(id);
  const total = db.prepare('SELECT COALESCE(SUM(qty*price),0) t FROM work_items WHERE booking_id=?').get(id).t;
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(b.user_id);
  const spend = Math.min(b.bonus_use, u.bonus_balance, Math.floor(total * MAX_SPEND_PCT / 100));
  const rate = levelOf(u.total_spent).rate;
  const toPay = Math.round(total - spend), earn = Math.floor(toPay * rate / 100);
  if (spend > 0) addTx(u.id, -spend, `Списание за заявку #${id}`, id);
  if (earn > 0) addTx(u.id, earn, `Кешбэк ${rate}% за заявку #${id}`, id);
  db.prepare('UPDATE users SET total_spent=total_spent+? WHERE id=?').run(toPay, u.id);
  db.prepare("UPDATE bookings SET paid_total=?, bonus_spent=?, bonus_earned=?, finished_at=datetime('now') WHERE id=?").run(toPay, spend, earn, id);
  let note = `\nК оплате: <b>${rub(toPay)}</b>` + (spend ? ` (списано бонусов: ${spend})` : '') + (earn ? `\n🎁 Начислено бонусов: <b>${earn}</b>` : '');
  const first = db.prepare("SELECT COUNT(*) c FROM bookings WHERE user_id=? AND status='done'").get(u.id).c === 1;
  if (first && u.referred_by) {
    addTx(u.id, REFERRAL_BONUS, 'Бонус за приглашение: первая завершённая заявка', id);
    addTx(u.referred_by, REFERRAL_BONUS, `Друг ${u.name} воспользовался сервисом`, id);
    notifyUser(u.referred_by, `👥 Ваш друг воспользовался сервисом — вам начислено <b>${REFERRAL_BONUS}</b> бонусов!`);
    note += `\n👥 Бонус за приглашение: +${REFERRAL_BONUS}`;
  }
  const lvl = levelOf(u.total_spent + toPay);
  if (lvl.name !== levelOf(u.total_spent).name) note += `\n🏆 Новый уровень «Гарант Клуба»: <b>${lvl.name}</b> (кешбэк ${lvl.rate}%)`;
  return note;
}

export function cancelBooking(id, user) {
  const b = db.prepare('SELECT * FROM bookings WHERE id=?').get(id);
  if (!b) bad('Заявка не найдена', 404);
  if (user.role === 'client') {
    if (b.user_id !== user.id) bad('Нет доступа', 403);
    if (!['new', 'accepted'].includes(b.status)) bad('Заявку в работе уже нельзя отменить — позвоните нам');
  }
  if (FINAL.includes(b.status)) bad('Заявка уже закрыта');
  db.prepare("UPDATE bookings SET status='cancelled' WHERE id=?").run(id);
  db.prepare('INSERT INTO status_log(booking_id,status,by_name) VALUES(?,?,?)').run(id, 'cancelled', user.name);
  if (user.role === 'client') notifyStaff(`✖️ Клиент ${esc(user.name)} отменил заявку #${id}`);
  else notifyUser(b.user_id, `✖️ Заявка #${id} отменена.`);
}

export function assign(id, mechanicId, user) {
  if (user.role !== 'admin') bad('Только администратор', 403);
  const b = db.prepare('SELECT * FROM bookings WHERE id=?').get(id); if (!b) bad('Заявка не найдена', 404);
  const m = mechanicId ? db.prepare("SELECT * FROM users WHERE id=? AND role='mechanic'").get(Number(mechanicId)) : null;
  if (mechanicId && !m) bad('Мастер не найден');
  db.prepare('UPDATE bookings SET mechanic_id=? WHERE id=?').run(m?.id ?? null, id);
  if (m && b.status === 'new') setStatus(id, 'accepted', user);
  if (m) notifyUser(m.id, `🔧 Вам назначена заявка #${id}\n📅 ${fmtDate(b.date)} ${b.time}`);
}

export function addItem(id, user, d) {
  if (user.role === 'client') bad('Нет доступа', 403);
  const b = getBooking(id, user);
  if (FINAL.includes(b.status)) bad('Заявка закрыта — менять состав работ нельзя');
  const title = String(d.title || '').trim(); if (!title) bad('Укажите название');
  const qty = Number(d.qty) || 1, price = Math.round(Number(d.price));
  if (!(qty > 0) || !(price >= 0)) bad('Проверьте количество и цену');
  db.prepare('INSERT INTO work_items(booking_id,kind,title,qty,price) VALUES(?,?,?,?,?)').run(id, d.kind === 'part' ? 'part' : 'work', title.slice(0, 200), qty, price);
}
export function deleteItem(id, itemId, user) {
  if (user.role === 'client') bad('Нет доступа', 403);
  const b = getBooking(id, user);
  if (FINAL.includes(b.status)) bad('Заявка закрыта');
  db.prepare('DELETE FROM work_items WHERE id=? AND booking_id=?').run(itemId, id);
}

export function addCar(user, d) {
  const brand = String(d.brand || '').trim(), model = String(d.model || '').trim();
  if (!brand || !model) bad('Укажите марку и модель');
  const year = d.year ? parseInt(d.year) : null; if (year && (year < 1950 || year > new Date().getFullYear() + 1)) bad('Проверьте год выпуска');
  const vin = String(d.vin || '').trim().toUpperCase() || null; if (vin && !/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)) bad('VIN — 17 символов (латиница и цифры, без I, O, Q)');
  const plate = String(d.plate || '').trim().toUpperCase() || null;
  return Number(db.prepare('INSERT INTO cars(user_id,brand,model,year,plate,vin,mileage) VALUES(?,?,?,?,?,?,?)').run(user.id, brand.slice(0, 40), model.slice(0, 40), year, plate, vin, parseInt(d.mileage) || null).lastInsertRowid);
}