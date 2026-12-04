import { db } from './db.js';

export const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

// Очередь сообщений для чатов-симуляторов (sim-*), которые опрашивает страница #/botsim
export const outbox = new Map();

const tgCall = async (method, payload) => {
  const token = process.env.BOT_TOKEN;
  if (!token) return null;
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    return await r.json();
  } catch (e) { console.error('[bot] ошибка запроса', method, e.message); return null; }
};
export { tgCall };

export async function sendTo(chat, msg) {
  chat = String(chat);
  if (chat.startsWith('sim-')) {
    if (!outbox.has(chat)) outbox.set(chat, []);
    outbox.get(chat).push({ ...msg, ts: Date.now() });
    return;
  }
  const payload = { chat_id: chat, text: msg.text, parse_mode: 'HTML', disable_web_page_preview: true };
  if (msg.buttons) payload.reply_markup = { inline_keyboard: msg.buttons.map((row) => row.map((b) => (b.url ? { text: b.text, url: b.url } : { text: b.text, callback_data: b.data }))) };
  else if (msg.request_contact) payload.reply_markup = { keyboard: [[{ text: '📱 Отправить мой номер', request_contact: true }]], resize_keyboard: true, one_time_keyboard: true };
  else payload.reply_markup = { remove_keyboard: true };
  await tgCall('sendMessage', payload);
}

export function notifyUser(userId, text, buttons) {
  const u = db.prepare('SELECT tg_chat_id FROM users WHERE id=?').get(userId);
  if (u?.tg_chat_id) sendTo(u.tg_chat_id, { text, buttons });
}
export function notifyStaff(text, roles = ['admin', 'mechanic']) {
  const rows = db.prepare(`SELECT tg_chat_id FROM users WHERE tg_chat_id IS NOT NULL AND role IN (${roles.map(() => '?').join(',')})`).all(...roles);
  rows.forEach((r) => sendTo(r.tg_chat_id, { text }));
}
