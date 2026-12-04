import { db } from './db.js';
import * as core from './core.js';
import { sendTo, esc, tgCall } from './notify.js';

const { STATUS, ICON, FINAL, rub, fmtDate, pad, dstr } = core;
const M = (text, buttons, extra = {}) => ({ text, buttons, ...extra });
const MENU_BTN = [{ text: '⬅️ Меню', data: 'm:menu' }];
const getState = (chat) => { const r = db.prepare('SELECT state FROM bot_state WHERE chat=?').get(chat); return r ? JSON.parse(r.state) : {}; };
const setState = (chat, s) => db.prepare('INSERT INTO bot_state(chat,state) VALUES(?,?) ON CONFLICT(chat) DO UPDATE SET state=excluded.state').run(chat, JSON.stringify(s));
const DAYS = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];

function menu(user) {
  const rows = [[{ text: '📝 Записаться', data: 'm:book' }, { text: '📋 Мои заявки', data: 'm:orders' }], [{ text: '🚗 Мои авто', data: 'm:cars' }, { text: '🎁 Бонусы', data: 'm:bonus' }], [{ text: '👥 Пригласить друга', data: 'm:ref' }]];
  if (user.role !== 'client') rows.unshift([{ text: '🔧 Заявки в работе', data: 'm:work' }]);
  return M(`Главное меню, <b>${esc(user.name)}</b>`, rows);
}

function parseCar(text) {
  const t = String(text).trim().split(/\s+/);
  const yi = t.findIndex((x) => /^(19|20)\d{2}$/.test(x));
  const year = yi >= 0 ? t.splice(yi, 1)[0] : null;
  let plate = null;
  if (t.length > 2 && /^[A-Za-zА-Яа-я]\d{3}[A-Za-zА-Яа-я]{2}\d{2,3}$/.test(t[t.length - 1])) plate = t.pop();
  if (t.length < 2) return null;
  return { brand: t[0], model: t.slice(1).join(' '), year, plate };
}

function orderCard(b, staff) {
  const items = db.prepare('SELECT * FROM work_items WHERE booking_id=?').all(b.id);
  let t = `${ICON[b.status]} <b>Заявка #${b.id} — ${STATUS[b.status]}</b>\n${esc(b.service)}\n🚗 ${esc(b.brand)} ${esc(b.model)} ${esc(b.plate || '')}\n📅 ${fmtDate(b.date)} в ${b.time}`;
  if (staff) t += `\n👤 ${esc(b.client)} ${esc(b.client_phone)}${b.vin ? `\nVIN: <code>${esc(b.vin)}</code>` : ''}`;
  if (items.length) t += `\n\n` + items.map((i) => `• ${esc(i.title)} — ${rub(i.qty * i.price)}`).join('\n') + `\n<b>Итого: ${rub(b.total)}</b>`;
  return t;
}

function startBooking(chat, user) {
  const cars = db.prepare('SELECT * FROM cars WHERE user_id=?').all(user.id);
  if (!cars.length) { setState(chat, { step: 'addcar', after: 'book' }); return [M('У вас пока нет автомобилей. Напишите одним сообщением: <b>марка модель год госномер</b>\nНапример: <code>Toyota Camry 2012 А123ВС54</code>')]; }
  setState(chat, { step: 'book', draft: {} });
  return [M('Выберите автомобиль:', [...cars.map((c) => [{ text: `${c.brand} ${c.model} ${c.plate || ''}`, data: `b:car:${c.id}` }]), MENU_BTN])];
}

function confirmText(d) {
  const car = db.prepare('SELECT * FROM cars WHERE id=?').get(d.car_id), svc = db.prepare('SELECT * FROM services WHERE id=?').get(d.service_id);
  return M(`Проверьте заявку:\n\n🔧 ${esc(svc.name)}${svc.price_from ? ` (от ${rub(svc.price_from)})` : ''}\n🚗 ${esc(car.brand)} ${esc(car.model)} ${esc(car.plate || '')}\n📅 ${fmtDate(d.date)} в ${d.time}\n📍 Ждём вас: ${esc(core.SERVICE_ADDR)}`, [[{ text: '✅ Подтвердить', data: 'b:ok' }], MENU_BTN]);
}

export function handle(chat, input, opts = {}) {
  chat = String(chat);
  const { text, data, contact, fromId, firstName } = input;
  let user = db.prepare('SELECT * FROM users WHERE tg_chat_id=?').get(chat);
  let st = getState(chat);
  const out = [];

  // привязка по коду с сайта: /start 12345678
  if (text?.startsWith('/start')) {
    const arg = text.split(/\s+/)[1] || '';
    if (/^ref_/i.test(arg)) { st = { ...st, ref: arg.slice(4).toUpperCase() }; setState(chat, st); }
    else if (arg) {
      const u = db.prepare('SELECT * FROM users WHERE tg_link_code=?').get(arg);
      if (!u) return [M('Код не найден или уже использован. Получите новый в личном кабинете на сайте (раздел «Бонусы» → Telegram).')];
      db.prepare('UPDATE users SET tg_chat_id=NULL WHERE tg_chat_id=?').run(chat);
      db.prepare('UPDATE users SET tg_chat_id=?, tg_link_code=NULL WHERE id=?').run(chat, u.id);
      setState(chat, {});
      return [M(`✅ Аккаунт привязан, <b>${esc(u.name)}</b>! Теперь я буду присылать статусы заявок и бонусы.`), menu(u)];
    }
  }

  if (!user) {
    let phone = null;
    if (contact) { if (!opts.sim && contact.user_id !== fromId) return [M('Пожалуйста, отправьте <b>свой</b> номер кнопкой ниже.', null, { request_contact: true })]; phone = contact.phone_number; }
    else if (opts.sim && text && /\d{10,}/.test(text.replace(/\D/g, ''))) phone = text;
    if (!phone) return [M('👋 Это бот автосервиса <b>«Гарант Мастер»</b>: запись, статусы заявок и бонусы «Гарант Клуба».\n\nЧтобы начать, отправьте свой номер телефона' + (opts.sim ? ' (в симуляторе — просто напишите его текстом).' : ' кнопкой ниже.') + '\nЕсли аккаунт уже есть на сайте, можно привязать его кодом из личного кабинета: <code>/start КОД</code>', null, { request_contact: true })];
    let norm; try { norm = core.normPhone(phone); } catch (e) { return [M(e.message)]; }
    user = db.prepare('SELECT * FROM users WHERE phone=?').get(norm);
    if (user) {
      if (user.tg_chat_id && user.tg_chat_id !== chat) return [M('Этот номер уже привязан к другому Telegram. Привяжите аккаунт кодом из личного кабинета.')];
      db.prepare('UPDATE users SET tg_chat_id=? WHERE id=?').run(chat, user.id);
    } else {
      const id = core.registerUser({ name: firstName || 'Клиент', phone: norm, password: Math.random().toString(36).slice(2) + 'Aa1', ref: st.ref });
      db.prepare('UPDATE users SET tg_chat_id=? WHERE id=?').run(chat, id);
      out.push(M(`🎉 Аккаунт создан. Приветственный бонус: <b>${core.WELCOME_BONUS}</b> баллов!\nВойти на сайт можно по номеру телефона (пароль — через «Забыли пароль» у администратора).`));
    }
    user = db.prepare('SELECT * FROM users WHERE tg_chat_id=?').get(chat);
    setState(chat, {});
    return [...out, menu(user)];
  }

  const staff = user.role !== 'client';
  user = db.prepare('SELECT * FROM users WHERE id=?').get(user.id);

  // ---------- текстовые шаги ----------
  if (text && !data && !text.startsWith('/')) {
    if (st.step === 'addcar') {
      const c = parseCar(text);
      if (!c) return [M('Не получилось разобрать. Формат: <code>марка модель год госномер</code>, например <code>Lada Vesta 2019 К777КК154</code>')];
      core.addCar(user, c);
      if (st.after === 'book') return startBooking(chat, user);
      setState(chat, {});
      return [M('🚗 Автомобиль добавлен!'), menu(user)];
    }
    if (st.step === 'time') {
      if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(text.trim())) return [M('Напишите время в формате <code>14:30</code> или выберите кнопкой.')];
      st.draft.time = text.trim().padStart(5, '0'); st.step = 'confirm'; setState(chat, st);
      return [confirmText(st.draft)];
    }
  }

  // ---------- команды и кнопки ----------
  const cmd = data || (text === '/start' || text === '/menu' ? 'm:menu' : text === '/bonus' ? 'm:bonus' : text === '/orders' ? 'm:orders' : null);
  if (!cmd) return [menu(user)];
  const [a, b, c, d] = cmd.split(':');

  if (a === 'm') {
    if (b === 'menu') { setState(chat, {}); return [menu(user)]; }
    if (b === 'book') return startBooking(chat, user);
    if (b === 'cars') {
      const cars = db.prepare('SELECT * FROM cars WHERE user_id=?').all(user.id);
      return [M(cars.length ? '🚗 <b>Ваши автомобили</b>\n\n' + cars.map((x) => `• ${esc(x.brand)} ${esc(x.model)} ${x.year || ''} ${esc(x.plate || '')}`).join('\n') : 'Автомобилей пока нет.', [[{ text: '➕ Добавить авто', data: 'car:add' }], MENU_BTN])];
    }
    if (b === 'orders') {
      const list = core.listBookings(user, { limit: 6 });
      if (!list.length) return [M('Заявок пока нет.', [[{ text: '📝 Записаться', data: 'm:book' }]])];
      return [M('📋 <b>Последние заявки</b>', [...list.map((x) => [{ text: `${ICON[x.status]} #${x.id} · ${fmtDate(x.date)} · ${x.service.slice(0, 28)}`, data: `o:${x.id}` }]), MENU_BTN])];
    }
    if (b === 'bonus') {
      const l = core.levelOf(user.total_spent);
      const tx = db.prepare('SELECT * FROM bonus_tx WHERE user_id=? ORDER BY id DESC LIMIT 5').all(user.id);
      return [M(`🎁 <b>Гарант Клуб</b>\nБаланс: <b>${user.bonus_balance}</b> баллов (1 балл = 1 ₽)\nУровень: <b>${l.name}</b> — кешбэк ${l.rate}%${l.next ? `\nДо уровня «${l.next.name}» (${l.next.rate}%): ещё ${rub(l.next.left)}` : ''}\nМожно оплатить баллами до ${core.MAX_SPEND_PCT}% чека.` + (tx.length ? '\n\n' + tx.map((t) => `${t.amount > 0 ? '+' : ''}${t.amount} — ${esc(t.reason)}`).join('\n') : ''), [MENU_BTN])];
    }
    if (b === 'ref') {
      const u = process.env.BOT_USERNAME;
      return [M(`👥 <b>Приведи друга</b>\nВаш код: <code>${user.referral_code}</code>${u ? `\nСсылка: https://t.me/${u}?start=ref_${user.referral_code}` : ''}\n\nКогда друг завершит первую заявку, вы оба получите по <b>${core.REFERRAL_BONUS}</b> баллов. Друг вводит код при регистрации на сайте.`, [MENU_BTN])];
    }
    if (b === 'work' && staff) {
      const list = core.listBookings(user, { active: true, limit: 10 }).reverse();
      if (!list.length) return [M('Активных заявок нет 🎉', [MENU_BTN])];
      return [M('🔧 <b>Активные заявки</b>', [...list.map((x) => [{ text: `${ICON[x.status]} #${x.id} ${x.date.slice(5)} ${x.time} · ${x.brand} ${x.model}`, data: `w:${x.id}` }]), MENU_BTN])];
    }
  }
  if (a === 'car' && b === 'add') { setState(chat, { step: 'addcar' }); return [M('Напишите: <b>марка модель год госномер</b>\nНапример: <code>Toyota Camry 2012 А123ВС54</code>')]; }

  if (a === 'o') {
    const id = Number(b);
    try {
      if (b === 'cancel') { core.cancelBooking(Number(c), user); return [M(`✖️ Заявка #${c} отменена.`), menu(user)]; }
      const bk = core.getBooking(id, user);
      const btn = ['new', 'accepted'].includes(bk.status) ? [[{ text: '✖️ Отменить заявку', data: `o:cancel:${id}` }]] : [];
      return [M(orderCard(bk, false), [...btn, MENU_BTN])];
    } catch (e) { return [M('⚠️ ' + e.message)]; }
  }

  if (a === 'w' && staff) {
    try {
      if (b === 'set') { core.setStatus(Number(c), d, user); const bk = core.getBooking(Number(c), user); return [M('Статус обновлён.\n\n' + orderCard(bk, true), statusButtons(bk))]; }
      const bk = core.getBooking(Number(b), user);
      return [M(orderCard(bk, true), statusButtons(bk))];
    } catch (e) { return [M('⚠️ ' + e.message)]; }
  }

  if (a === 'b') {
    if (!st.draft) return startBooking(chat, user);
    if (b === 'car') { st.draft.car_id = Number(c); setState(chat, st); const sv = db.prepare('SELECT * FROM services').all(); return [M('Что нужно сделать?', [...sv.map((s) => [{ text: `${s.name}${s.price_from ? ' · от ' + s.price_from : ''}`.slice(0, 60), data: `b:svc:${s.id}` }]), MENU_BTN])]; }
    if (b === 'svc') {
      st.draft.service_id = Number(c); setState(chat, st);
      const days = []; for (let i = 0; i < 6; i++) { const dt = new Date(); dt.setDate(dt.getDate() + i); days.push({ text: `${DAYS[dt.getDay()]} ${pad(dt.getDate())}.${pad(dt.getMonth() + 1)}${i === 0 ? ' (сегодня)' : ''}`, data: `b:date:${dstr(dt)}` }); }
      return [M('Выберите дату:', [days.slice(0, 2), days.slice(2, 4), days.slice(4, 6), MENU_BTN])];
    }
    if (b === 'date') {
      st.draft.date = `${c}:${d}`.replace(/:.*/, '') && cmd.slice(7); setState(chat, st);
      const t = ['09:00', '11:00', '13:00', '15:00', '17:00', '19:00'].map((x) => ({ text: x, data: `b:time:${x}:00`.replace(/:00$/, '') }));
      st.step = 'time'; setState(chat, st);
      return [M(`Выберите время или просто напишите его (например, <code>14:30</code>). Принимаем автомобили с ${core.WORK_FROM} до ${core.WORK_TO}.`, [t.slice(0, 3), t.slice(3), MENU_BTN])];
    }
    if (b === 'time') { st.draft.time = `${c}:${d}`; st.step = 'confirm'; setState(chat, st); return [confirmText(st.draft)]; }
    if (b === 'ok') {
      try { const id = core.createBooking(user, st.draft); setState(chat, {}); return [M(`✅ Заявка <b>#${id}</b> создана! Администратор подтвердит её, а статусы я пришлю сюда.`, [[{ text: '📋 Мои заявки', data: 'm:orders' }], MENU_BTN])]; }
      catch (e) { st.step = 'time'; setState(chat, st); return [M('⚠️ ' + e.message + '\nНапишите другое время, например <code>15:00</code>.')]; }
    }
  }
  return [menu(user)];
}

function statusButtons(bk) {
  if (FINAL.includes(bk.status)) return [MENU_BTN];
  const next = ['accepted', 'in_progress', 'waiting_parts', 'done'].filter((s) => s !== bk.status);
  const btns = next.map((s) => ({ text: `${ICON[s]} ${STATUS[s]}`, data: `w:set:${bk.id}:${s}` }));
  return [btns.slice(0, 2), btns.slice(2, 4), MENU_BTN].filter((r) => r.length);
}

export async function startBot() {
  if (!process.env.BOT_TOKEN) { console.log('[bot] BOT_TOKEN не задан — реальный Telegram отключён, доступен симулятор: /#/botsim'); return; }
  const me = await tgCall('getMe', {});
  if (!me?.ok) { console.error('[bot] токен не принят Telegram:', me?.description || 'нет ответа'); return; }
  if (!process.env.BOT_USERNAME) process.env.BOT_USERNAME = me.result.username;
  await tgCall('setMyCommands', { commands: [{ command: 'menu', description: 'Главное меню' }, { command: 'orders', description: 'Мои заявки' }, { command: 'bonus', description: 'Бонусы' }] });
  console.log(`[bot] запущен: @${me.result.username}`);
  let offset = 0;
  for (;;) {
    const r = await tgCall('getUpdates', { offset, timeout: 25, allowed_updates: ['message', 'callback_query'] });
    if (!r?.ok) { await new Promise((ok) => setTimeout(ok, 5000)); continue; }
    for (const u of r.result) {
      offset = u.update_id + 1;
      try {
        const m = u.message, cq = u.callback_query;
        const chat = m?.chat?.id ?? cq?.message?.chat?.id;
        if (!chat) continue;
        if (cq) tgCall('answerCallbackQuery', { callback_query_id: cq.id });
        const msgs = handle(chat, { text: m?.text, data: cq?.data, contact: m?.contact, fromId: (m?.from || cq?.from)?.id, firstName: (m?.from || cq?.from)?.first_name });
        for (const x of msgs) await sendTo(chat, x);
      } catch (e) { console.error('[bot] ошибка обработки', e); }
    }
  }
}
