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
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

function seed() {
  if (db.prepare('SELECT COUNT(*) c FROM users').get().c) return;

  // --- 1. Пользователи ---
  const U = (phone, name, pw, role) => Number(db.prepare('INSERT INTO users(phone,name,pw,role,referral_code) VALUES(?,?,?,?,?)').run(phone, name, hashPw(pw), role, rid()).lastInsertRowid);
  
  const adminId = U('+79990000001', 'Анна Администратор', 'admin123', 'admin');
  const m1 = U('+79990000002', 'Сергей Мастеров', 'master123', 'mechanic');
  const m2 = U('+79990000004', 'Игорь Гаечкин', 'master123', 'mechanic');
  
  // Клиенты
  const cl1 = U('+79990000003', 'Иван Клиентов', 'client123', 'client');
  const cl2 = U('+79130000001', 'Мария Смирнова', 'client123', 'client');
  const cl3 = U('+79130000002', 'Дмитрий Волков', 'client123', 'client');
  const cl4 = U('+79130000003', 'Алексей Соколов', 'client123', 'client');
  const cl5 = U('+79130000004', 'Елена Попова', 'client123', 'client');
  const cl6 = U('+79130000005', 'Максим Лебедев', 'client123', 'client');
  const cl7 = U('+79130000006', 'Ольга Козлова', 'client123', 'client');

  // --- 2. Услуги ---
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

  // --- 3. Автомобили ---
  const C = db.prepare('INSERT INTO cars(user_id,brand,model,year,plate,vin,mileage) VALUES(?,?,?,?,?,?,?)');
  const car1 = Number(C.run(cl1, 'Toyota', 'Camry', 2012, 'А123ВС54', 'JTNBE46K303123456', 187000).lastInsertRowid);
  const car2 = Number(C.run(cl1, 'Lada', 'Vesta', 2019, 'К777КК154', 'XTAGFK110KY123456', 64000).lastInsertRowid);
  const car3 = Number(C.run(cl2, 'Kia', 'Rio', 2018, 'Н456ТУ54', 'Z94CB41AABR123456', 82000).lastInsertRowid);
  const car4 = Number(C.run(cl3, 'Ford', 'Focus', 2015, 'С888АВ54', 'X9FHXXEEDHA123456', 145000).lastInsertRowid);
  const car5 = Number(C.run(cl4, 'Hyundai', 'Creta', 2021, 'М123ОР54', 'Z94G2811BLR123456', 31000).lastInsertRowid);
  const car6 = Number(C.run(cl5, 'Nissan', 'X-Trail', 2016, 'Т555ЕК54', 'Z8NF5A11A0123456', 112000).lastInsertRowid);
  const car7 = Number(C.run(cl6, 'BMW', '3 series', 2017, 'Х999СС54', 'WBA8E9G50GNT12345', 98000).lastInsertRowid);
  const car8 = Number(C.run(cl7, 'Renault', 'Logan', 2014, 'В777АА54', 'VF1LZBB0H50123456', 195000).lastInsertRowid);

  // --- 4. Бонусные транзакции и история ---
  const B = db.prepare('INSERT INTO bookings(user_id,car_id,service_id,date,time,address,status,mechanic_id,paid_total,bonus_earned,bonus_spent,finished_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)');
  const I = db.prepare('INSERT INTO work_items(booking_id,kind,title,qty,price) VALUES(?,?,?,?,?)');
  const L = db.prepare('INSERT INTO status_log(booking_id,status,by_name,at) VALUES(?,?,?,?)');
  const T = db.prepare('INSERT INTO bonus_tx(user_id,amount,reason,booking_id,at) VALUES(?,?,?,?,?)');

  const addHistory = (userId, carId, svcId, mechId, daysAgo, items, status = 'done') => {
    const total = items.reduce((a, i) => a + i[2] * i[3], 0);
    const d = shift(-daysAgo);
    // Вычисляем бонусы
    const user = db.prepare('SELECT * FROM users WHERE id=?').get(userId);
    const rate = user.total_spent >= 100000 ? 7 : user.total_spent >= 30000 ? 5 : 3;
    const earn = Math.floor(total * rate / 100);
    
    const id = Number(B.run(userId, carId, svcId, d, pick(['09:00','10:00','11:00','13:00','14:00','16:00','17:00']), 'Новосибирск, ул. Демакова, 33', status, mechId, total, earn, 0, d + ' 14:00:00').lastInsertRowid);
    items.forEach((i) => I.run(id, ...i));
    
    const logTime = d + ' 09:00:00';
    L.run(id, 'new', 'Клиент', logTime);
    L.run(id, 'accepted', 'Администратор', d + ' 09:15:00');
    L.run(id, 'in_progress', 'Мастер', d + ' 10:00:00');
    L.run(id, 'done', 'Мастер', d + ' 14:00:00');
    
    if (earn > 0) {
      T.run(userId, earn, `Кешбэк ${rate}% за заявку #${id}`, id, d + ' 14:00:00');
      db.prepare('UPDATE users SET total_spent=total_spent+?, bonus_balance=bonus_balance+? WHERE id=?').run(total, earn, userId);
    }
    return id;
  };

  // Завершённые заявки
  addHistory(cl1, car1, 3, m1, 120, [['work', 'Замена масла и фильтров', 1, 1200], ['part', 'Масло 5W-30, 4 л', 1, 3200], ['part', 'Фильтр масляный', 1, 450]]);
  addHistory(cl1, car1, 4, m1, 80, [['work', 'Замена передних колодок', 1, 2500], ['part', 'Колодки передние, комплект', 1, 3800]]);
  addHistory(cl1, car2, 2, m2, 12, [['work', 'Диагностика ходовой части', 1, 1500]]);
  
  addHistory(cl2, car3, 1, m1, 90, [['work', 'Компьютерная диагностика', 1, 1500], ['part', 'Датчик кислорода', 1, 4200]]);
  addHistory(cl2, car3, 6, m2, 15, [['work', 'Шиномонтаж', 4, 500]]);

  addHistory(cl3, car4, 5, m1, 60, [['work', 'Замена ремня ГРМ', 1, 7000], ['part', 'Ремень ГРМ', 1, 3500], ['part', 'Ролик натяжной', 1, 2800]]);
  addHistory(cl3, car4, 7, m2, 10, [['work', 'Замена тормозной жидкости', 1, 1000], ['part', 'Жидкость DOT4', 1, 800]]);

  addHistory(cl4, car5, 8, m1, 50, [['work', 'Автоэлектрика (поиск утечки)', 1, 2500], ['part', 'Аккумулятор 60Ah', 1, 8500]]);
  addHistory(cl5, car6, 9, m2, 30, [['work', 'Замена аккумулятора', 1, 800], ['part', 'Аккумулятор 70Ah', 1, 11000]]);
  
  // Крупные траты для Золота
  addHistory(cl6, car7, 4, m1, 200, [['work', 'Замена передних колодок', 1, 2500], ['part', 'Колодки BMW', 1, 12000], ['part', 'Диски тормозные', 2, 15000]]);
  addHistory(cl6, car7, 3, m1, 150, [['work', 'Замена масла ДВС', 1, 1500], ['part', 'Масло 5W-40 5л', 1, 6000]]);
  addHistory(cl6, car7, 1, m2, 100, [['work', 'Диагностика', 1, 2500], ['part', 'Катушка зажигания', 2, 6500]]);
  addHistory(cl6, car7, 7, m2, 50, [['work', 'Тормозная жидкость', 1, 1500]]);
  addHistory(cl7, car8, 2, m1, 40, [['work', 'Диагностика ходовой', 1, 1500]]);

  // Начальные бонусы
  T.run(cl1, 300, 'Приветственный бонус', null, shift(-120) + ' 10:00:00');
  db.prepare('UPDATE users SET bonus_balance=bonus_balance+300 WHERE id=?').run(cl1);
  T.run(cl2, 300, 'Приветственный бонус', null, shift(-90) + ' 10:00:00');
  db.prepare('UPDATE users SET bonus_balance=bonus_balance+300 WHERE id=?').run(cl2);
  T.run(cl6, 300, 'Приветственный бонус', null, shift(-200) + ' 10:00:00');
  db.prepare('UPDATE users SET bonus_balance=bonus_balance+300 WHERE id=?').run(cl6);

  // --- 5. Активные (текущие) заявки ---
  const up = db.prepare('INSERT INTO bookings(user_id,car_id,service_id,date,time,address,status,mechanic_id,comment) VALUES(?,?,?,?,?,?,?,?,?)');
  const lg = (id, s, w) => L.run(id, s, w, dstr(new Date()) + ' 08:00:00');

  // Сегодня
  const b1 = Number(up.run(cl1, car1, 1, shift(0), '10:00', 'Новосибирск, ул. Демакова, 33', 'in_progress', m1, 'Горит чек, троит двигатель').lastInsertRowid); lg(b1, 'new', 'Клиент'); lg(b1, 'accepted', 'Администратор'); lg(b1, 'in_progress', 'Мастер');
  const b2 = Number(up.run(cl2, car3, 3, shift(0), '11:00', 'Новосибирск, ул. Демакова, 33', 'waiting_parts', m2, 'Замена масла, нужно наше').lastInsertRowid); lg(b2, 'new', 'Клиент'); lg(b2, 'accepted', 'Администратор'); lg(b2, 'in_progress', 'Мастер'); lg(b2, 'waiting_parts', 'Мастер');
  const b3 = Number(up.run(cl4, car5, 4, shift(0), '14:00', 'Новосибирск, ул. Демакова, 33', 'accepted', m1, null).lastInsertRowid); lg(b3, 'new', 'Клиент'); lg(b3, 'accepted', 'Администратор');

  // Завтра
  const b4 = Number(up.run(cl3, car4, 5, shift(1), '09:00', 'Новосибирск, ул. Демакова, 33', 'new', null, 'Скрипит ремень на холодную').lastInsertRowid); lg(b4, 'new', 'Клиент');
  const b5 = Number(up.run(cl5, car6, 2, shift(1), '15:00', 'Новосибирск, ул. Демакова, 33', 'accepted', m2, null).lastInsertRowid); lg(b5, 'new', 'Клиент'); lg(b5, 'accepted', 'Администратор');
  
  // Через 2-3 дня
  const b6 = Number(up.run(cl6, car7, 6, shift(2), '17:00', 'Новосибирск, ул. Демакова, 33', 'new', null, 'Подготовка к зиме').lastInsertRowid); lg(b6, 'new', 'Клиент');
  const b7 = Number(up.run(cl7, car8, 8, shift(3), '10:00', 'Новосибирск, ул. Демакова, 33', 'new', null, null).lastInsertRowid); lg(b7, 'new', 'Клиент');

  // Отменённые (для тестов)
  const b8 = Number(up.run(cl1, car2, 1, shift(-5), '12:00', 'Новосибирск, ул. Демакова, 33', 'cancelled', null, null).lastInsertRowid); lg(b8, 'new', 'Клиент'); lg(b8, 'cancelled', 'Клиент');
  const b9 = Number(up.run(cl3, car4, 7, shift(-10), '16:00', 'Новосибирск, ул. Демакова, 33', 'cancelled', null, 'Не смог приехать').lastInsertRowid); lg(b9, 'new', 'Клиент'); lg(b9, 'cancelled', 'Клиент');

  // Детали для некоторых активных заявок
  I.run(b1, 'work', 'Компьютерная диагностика', 1, 1500);
  I.run(b1, 'part', 'Свечи зажигания', 4, 800);
  
  I.run(b3, 'work', 'Замена колодок', 1, 2500);
  
  I.run(b2, 'work', 'Замена масла', 1, 1200);
  I.run(b2, 'part', 'Масло 5W-30', 1, 3200);
}

seed();