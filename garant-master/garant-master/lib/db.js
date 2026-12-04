import './env.js';
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = process.env.DATA_DIR || path.join(root, 'data');
fs.mkdirSync(dir, { recursive: true });
export const db = new DatabaseSync(path.join(dir, 'garant.db'));
db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');

export const hashPw = (pw) => { const s = crypto.randomBytes(16).toString('hex'); return s + ':' + crypto.scryptSync(pw, s, 32).toString('hex'); };
export const checkPw = (pw, stored) => {
  const [s, h] = String(stored).split(':');
  const a = Buffer.from(h || '', 'hex'), b = crypto.scryptSync(pw, s || '', 32);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};
export const rid = (n = 6) => { const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let o = ''; for (let i = 0; i < n; i++) o += a[crypto.randomInt(a.length)]; return o; };

db.exec(`
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY, phone TEXT UNIQUE NOT NULL, name TEXT NOT NULL, pw TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'client', tg_chat_id TEXT, tg_link_code TEXT,
  bonus_balance INTEGER NOT NULL DEFAULT 0, total_spent INTEGER NOT NULL DEFAULT 0,
  referral_code TEXT UNIQUE, referred_by INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INTEGER NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS cars(
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, brand TEXT NOT NULL, model TEXT NOT NULL,
  year INTEGER, plate TEXT, vin TEXT, mileage INTEGER);
CREATE TABLE IF NOT EXISTS services(id INTEGER PRIMARY KEY, name TEXT NOT NULL, price_from INTEGER NOT NULL DEFAULT 0, duration_min INTEGER NOT NULL DEFAULT 60, descr TEXT);
CREATE TABLE IF NOT EXISTS bookings(
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, car_id INTEGER NOT NULL, service_id INTEGER NOT NULL,
  date TEXT NOT NULL, time TEXT NOT NULL, address TEXT NOT NULL, comment TEXT,
  status TEXT NOT NULL DEFAULT 'new', mechanic_id INTEGER,
  bonus_use INTEGER NOT NULL DEFAULT 0, bonus_spent INTEGER NOT NULL DEFAULT 0, bonus_earned INTEGER NOT NULL DEFAULT 0,
  paid_total INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP, finished_at TEXT);
CREATE TABLE IF NOT EXISTS work_items(id INTEGER PRIMARY KEY, booking_id INTEGER NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, qty REAL NOT NULL DEFAULT 1, price INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS status_log(id INTEGER PRIMARY KEY, booking_id INTEGER NOT NULL, status TEXT NOT NULL, by_name TEXT, at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS bonus_tx(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, amount INTEGER NOT NULL, reason TEXT NOT NULL, booking_id INTEGER, at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS bot_state(chat TEXT PRIMARY KEY, state TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS ix_b_date ON bookings(date, time);
`);

const pad = (n) => String(n).padStart(2, '0');
const dstr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const shift = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return dstr(d); };

function seed() {
  if (db.prepare('SELECT COUNT(*) c FROM users').get().c) return;
  const U = (phone, name, pw, role) => Number(db.prepare('INSERT INTO users(phone,name,pw,role,referral_code) VALUES(?,?,?,?,?)').run(phone, name, hashPw(pw), role, rid()).lastInsertRowid);
  U('+79990000001', 'Анна Администратор', 'admin123', 'admin');
  const m1 = U('+79990000002', 'Сергей Мастеров', 'master123', 'mechanic');
  const m2 = U('+79990000004', 'Игорь Гаечкин', 'master123', 'mechanic');
  const cl = U('+79990000003', 'Иван Клиентов', 'client123', 'client');
  const S = db.prepare('INSERT INTO services(name,price_from,duration_min,descr) VALUES(?,?,?,?)');
  [
    ['Компьютерная диагностика', 1500, 45, 'Считываем ошибки, смотрим живые данные, даём заключение'],
    ['Диагностика ходовой части', 1500, 60, 'Осмотр подвески, рулевого, тормозов на подъёмнике'],
    ['Замена масла и фильтров', 1200, 60, 'Масло, масляный и воздушный фильтры; расходники можно взять у нас'],
    ['Замена тормозных колодок', 2500, 90, 'Передняя или задняя ось, проверка дисков и жидкости'],
    ['Замена ремня / цепи ГРМ', 7000, 240, 'С роликами и помпой по согласованию'],
    ['Шиномонтаж', 2000, 90, 'Сезонная замена колёс, балансировка'],
    ['Замена тормозной жидкости', 1000, 40, 'Прокачка тормозной системы, проверка уровня'],
    ['Автоэлектрика', 2500, 90, 'Поиск утечки тока, свет, генератор, стартер'],
    ['Подбор и замена аккумулятора', 800, 40, 'Проверка АКБ и генератора, замена на месте'],
    ['Другое (опишите в комментарии)', 0, 60, 'Расскажите о проблеме — мастер уточнит стоимость'],
  ].forEach((s) => S.run(...s));
  const car = (u, b, m, y, p, v, mi) => Number(db.prepare('INSERT INTO cars(user_id,brand,model,year,plate,vin,mileage) VALUES(?,?,?,?,?,?,?)').run(u, b, m, y, p, v, mi).lastInsertRowid);
  const camry = car(cl, 'Toyota', 'Camry', 2012, 'А123ВС54', 'JTNBE46K303123456', 187000);
  const vesta = car(cl, 'Lada', 'Vesta', 2019, 'К777КК154', 'XTAGFK110KY123456', 64000);
  const B = db.prepare('INSERT INTO bookings(user_id,car_id,service_id,date,time,address,status,mechanic_id,paid_total,bonus_earned,finished_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)');
  const I = db.prepare('INSERT INTO work_items(booking_id,kind,title,qty,price) VALUES(?,?,?,?,?)');
  const L = db.prepare('INSERT INTO status_log(booking_id,status,by_name,at) VALUES(?,?,?,?)');
  const T = db.prepare('INSERT INTO bonus_tx(user_id,amount,reason,booking_id,at) VALUES(?,?,?,?,?)');
  const hist = [
    [-80, 3, camry, m1, [['work', 'Замена масла и фильтров', 1, 1200], ['part', 'Масло 5W-30, 4 л', 1, 3200], ['part', 'Фильтр масляный', 1, 450]]],
    [-40, 4, camry, m1, [['work', 'Замена передних колодок', 1, 2500], ['part', 'Колодки передние, комплект', 1, 3800]]],
    [-12, 2, vesta, m2, [['work', 'Диагностика ходовой части', 1, 1500]]],
  ];
  T.run(cl, 300, 'Приветственный бонус', null, shift(-90) + ' 10:00:00');
  let spent = 0, bal = 300;
  for (const [off, svc, c, mech, items] of hist) {
    const total = items.reduce((a, i) => a + i[2] * i[3], 0), earn = Math.floor(total * 0.03), d = shift(off);
    const id = Number(B.run(cl, c, svc, d, '11:00', 'Новосибирск, ул. Демакова, 33', 'done', mech, total, earn, d + ' 13:00:00').lastInsertRowid);
    items.forEach((i) => I.run(id, ...i));
    [['new', 'Клиент'], ['accepted', 'Администратор'], ['in_progress', 'Мастер'], ['done', 'Мастер']].forEach(([s, w], k) => L.run(id, s, w, d + ` 0${5 + k}:00:00`));
    T.run(cl, earn, `Кешбэк 3% за заявку #${id}`, id, d + ' 13:00:00');
    spent += total; bal += earn;
  }
  db.prepare('UPDATE users SET total_spent=?, bonus_balance=? WHERE id=?').run(spent, bal, cl);
  const up = db.prepare('INSERT INTO bookings(user_id,car_id,service_id,date,time,address,status,mechanic_id,comment) VALUES(?,?,?,?,?,?,?,?,?)');
  const lg = (id, s, w) => L.run(id, s, w, dstr(new Date()) + ' 08:00:00');
  const b1 = Number(up.run(cl, camry, 1, shift(1), '10:00', 'Новосибирск, ул. Демакова, 33', 'accepted', m1, 'Горит чек двигателя').lastInsertRowid); lg(b1, 'new', 'Клиент'); lg(b1, 'accepted', 'Администратор');
  const b2 = Number(up.run(cl, vesta, 8, shift(2), '15:00', 'Новосибирск, ул. Демакова, 33', 'new', null, null).lastInsertRowid); lg(b2, 'new', 'Клиент');
  const b3 = Number(up.run(cl, camry, 6, shift(0), '18:00', 'Новосибирск, ул. Демакова, 33', 'in_progress', m2, null).lastInsertRowid); lg(b3, 'new', 'Клиент'); lg(b3, 'in_progress', 'Мастер');
}
seed();
