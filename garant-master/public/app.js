const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const e = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => new Intl.NumberFormat('ru-RU').format(Math.round(n || 0)) + ' ₽';
const pad = (n) => String(n).padStart(2, '0');
const dstr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (s, n) => { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() + n); return dstr(d); };
const WD = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'], MON = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const dLong = (s) => { const d = new Date(s + 'T12:00:00'); return `${WD[d.getDay()]}, ${d.getDate()} ${MON[d.getMonth()]}`; };
const dShort = (s) => s.slice(8, 10) + '.' + s.slice(5, 7) + '.' + s.slice(0, 4);
const ICON = { new: '🆕', accepted: '✅', in_progress: '🔧', waiting_parts: '⏳', done: '🏁', cancelled: '✖️' };

let me = null, meta = null, cleanup = null;
const view = $('#view');

async function api(path, method = 'GET', body) {
  const r = await fetch('/api' + path, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Ошибка запроса');
  return j;
}
function toast(msg, bad) { const t = $('#toast'); t.textContent = msg; t.className = 'show' + (bad ? ' bad' : ''); clearTimeout(toast.t); toast.t = setTimeout(() => (t.className = ''), 3200); }
const guard = (fn) => async (...a) => { try { await fn(...a); } catch (x) { toast(x.message, true); } };
const chip = (s) => `<span class="chip s-${s}">${meta.statuses[s]}</span>`;
const copy = async (text) => { try { await navigator.clipboard.writeText(text); return true; } catch { return false; } };

/* --- Модалка --- */
function customConfirm(title, text) {
  return new Promise((resolve) => {
    const bg = document.createElement('div'); bg.className = 'modal-bg';
    bg.innerHTML = `<div class="modal"><h3>${e(title)}</h3><p>${e(text)}</p><div class="row" style="justify-content:flex-end;margin-top:24px"><button class="btn sm" id="mc">Отмена</button><button class="btn sm dark" id="mo">OK</button></div></div>`;
    document.body.append(bg); requestAnimationFrame(() => bg.classList.add('show'));
    const close = (val) => { bg.classList.remove('show'); setTimeout(() => bg.remove(), 200); resolve(val); };
    $('#mc', bg).onclick = () => close(false); $('#mo', bg).onclick = () => close(true);
  });
}

/* ---------- шапка / подвал ---------- */
const LOGO = '<svg viewBox="0 0 128 128" aria-hidden="true"><rect width="128" height="128" rx="28" fill="#f5c518"/><path d="M30 78l10-26c2-5 6-8 11-8h26c5 0 9 3 11 8l10 26v20H30z" fill="#0f2230"/><circle cx="46" cy="98" r="9" fill="#f5c518"/><circle cx="82" cy="98" r="9" fill="#f5c518"/></svg>';
function nav() {
  const l = (h, t) => `<a href="#/${h}" data-r="${h}">${t}</a>`;
  let links = '';
  if (!me) links = `<a href="#/" data-s="services">Услуги</a><a href="#/" data-s="club">Гарант Клуб</a><a href="#/" data-s="contacts">Контакты</a>`;
  else if (me.role === 'client') links = l('bookings', 'Мои заявки') + l('book', 'Записаться') + l('garage', 'Гараж') + l('bonus', 'Бонусы') + l('botsim', 'Telegram');
  else if (me.role === 'mechanic') links = l('work', 'Заявки') + l('botsim', 'Telegram');
  else links = l('calendar', 'Календарь') + l('work', 'Заявки') + l('clients', 'Клиенты') + l('botsim', 'Telegram');
  $('#top').innerHTML = `<div class="wrap"><a class="logo" href="#/${me ? (me.role === 'client' ? 'bookings' : me.role === 'admin' ? 'calendar' : 'work') : ''}">${LOGO}Гарант Мастер</a><nav>${links}</nav><span class="grow"></span>${me ? `<span style="font-size:.9rem;color:#cfdbe2">${e(me.name.split(' ')[0])}${me.role === 'client' ? ` · ${me.bonus_balance} Б` : ` · ${{ admin: 'админ', mechanic: 'мастер' }[me.role]}`}</span><button class="btn sm" id="out">Выйти</button>` : '<a class="btn sm" href="#/login">Войти</a><a class="btn sm pri" href="#/register">Регистрация</a>'}</div>`;
  $('#out')?.addEventListener('click', guard(async () => { await api('/logout', 'POST'); me = null; location.hash = '#/'; render(); }));
  $$('#top nav [data-s]').forEach((a) => a.addEventListener('click', () => setTimeout(() => document.getElementById(a.dataset.s)?.scrollIntoView({ behavior: 'smooth' }), 30)));
}
function foot() { $('#foot').innerHTML = `<div class="wrap">© Гарант Мастер — автосервис, Новосибирск, ул. Демакова, 33 · <a href="tel:+79965558876">+7 996 555-88-76</a></div>`; }

/* ---------- маршрутизация ---------- */
const routes = {
  '': [landing], login: [loginPage], register: [registerPage],
  bookings: [bookingsPage, ['client']], book: [bookPage, ['client']], garage: [garagePage, ['client']], bonus: [bonusPage, ['client']],
  booking: [bookingPage, ['client', 'admin', 'mechanic']], work: [workPage, ['admin', 'mechanic']], calendar: [calendarPage, ['admin']], clients: [clientsPage, ['admin']], botsim: [botPage, ['client', 'admin', 'mechanic']],
};
async function render() {
  if (cleanup) { cleanup(); cleanup = null; }
  const parts = location.hash.replace(/^#\/?/, '').split('/');
  const [fn, roles] = routes[parts[0]] || routes[''];
  if (roles && !me) { location.hash = '#/login'; return; }
  if (roles && !roles.includes(me.role)) { location.hash = '#/'; return; }
  nav();
  $$('#top nav a[data-r]').forEach((a) => a.classList.toggle('on', a.dataset.r === parts[0] || (parts[0] === 'booking' && a.dataset.r === 'bookings')));
  try { await fn(...parts.slice(1)); } catch (x) { view.innerHTML = `<div class="page"><div class="wrap"><div class="err">${e(x.message)}</div></div></div>`; }
  if (parts[0] !== '') window.scrollTo(0, 0);
}
const home = () => (me ? (me.role === 'client' ? '#/bookings' : me.role === 'admin' ? '#/calendar' : '#/work') : '#/');
const page = (inner) => (view.innerHTML = `<div class="page"><div class="wrap">${inner}</div></div>`);

/* ---------- лендинг ---------- */
function landing() {
  const sv = meta.services;
  view.innerHTML = `
<section class="hero"><div class="wrap"><div>
  <h1>Автосервис на Демакова, 33: запись онлайн и ход ремонта в телефоне</h1>
  <p class="lead">Запишитесь на удобное время, следите за статусом работ с телефона и храните всю историю обслуживания и заказ-наряды в личном кабинете. Диагностика, масло, колодки, электрика и не только.</p>
  <div class="cta">${me ? `<a class="btn pri" href="${home()}">Перейти в кабинет</a>` : `<a class="btn pri" href="#/register">Записаться онлайн</a><a class="btn" href="#/login">Войти</a>`}<a class="btn" href="tel:+79965558876">Позвонить</a></div>
  <p class="rate"><b>4,9</b> средняя оценка в 2ГИС · Новосибирск, ул. Демакова, 33</p>
</div>
<div class="track" aria-label="Пример заявки в личном кабинете"><h4>Заявка № 128 · Toyota Camry</h4><small>Так выглядит ваша заявка в личном кабинете</small>
  <ul class="steps"><li class="done">Заявка принята<time>09:12</time></li><li class="done">Автомобиль принят в сервис<time>09:40</time></li><li class="now">Работа идёт — замена колодок<time>10:05</time></li><li>Заказ-наряд и бонусы<time>≈ 11:30</time></li></ul></div></div></section>

<section class="blk" id="services"><div class="wrap"><h2>Услуги</h2><div class="grid">${sv.map((s) => `<div class="card svc"><h3>${e(s.name)}</h3><p>${e(s.descr)}</p><div class="price">${s.price_from ? 'от ' + money(s.price_from) : 'по договорённости'}</div></div>`).join('')}</div>
<p class="hint">Цены ориентировочные: точную стоимость мастер называет после осмотра, до начала работ.</p></div></section>

<section class="blk alt"><div class="wrap"><h2>Как это работает</h2><ol class="how">
<li><b>Заявка</b><p>На сайте или в Telegram-боте: авто, услуга, дата и время визита.</p></li>
<li><b>Подтверждение</b><p>Администратор принимает заявку и назначает мастера.</p></li>
<li><b>Визит</b><p>Приезжаете в сервис; статусы «в работе», «ждём запчасти», «завершена» приходят вам в Telegram.</p></li>
<li><b>История</b><p>Заказ-наряд сохраняется в кабинете, а кешбэк — на бонусном счёте.</p></li></ol></div></section>

<section class="blk" id="club"><div class="wrap cols"><div><h2>Гарант Клуб</h2>
<p>Бонусами возвращаем часть стоимости каждой заявки. 1 бонус = 1 ₽, оплатить можно до ${meta.maxSpend}% чека.</p>
<div class="lv">${meta.levels.map((l, i) => `<div class="${i === 2 ? 'gold' : ''}"><b>${l.rate}%</b>${e(l.name)}<br><small>${l.min ? 'от ' + money(l.min) + ' за всё время' : 'с первой заявки'}</small></div>`).join('')}</div></div>
<div><ul style="padding-left:1.1em;line-height:1.9;margin-top:34px"><li><b>+${meta.welcome}</b> бонусов при регистрации</li><li><b>+${meta.referral}</b> вам и другу после его первой завершённой заявки</li><li>Баланс и уровень — в кабинете и в Telegram-боте</li></ul>
<a class="btn pri" href="#/register">Получить ${meta.welcome} бонусов</a></div></div></section>

<section class="blk alt" id="contacts"><div class="wrap cols"><div><h2>Контакты</h2><dl class="kv"><dt>Адрес</dt><dd>Новосибирск, ул. Демакова, 33</dd><dt>Телефон</dt><dd><a href="tel:+79965558876">+7 996 555-88-76</a></dd><dt>Telegram</dt><dd><a href="https://t.me/garantmaster54" target="_blank" rel="noopener">t.me/garantmaster54</a></dd><dt>2ГИС</dt><dd><a href="https://2gis.ru/novosibirsk/firm/70000001089577037" target="_blank" rel="noopener">Отзывы и маршрут</a></dd></dl></div>
<div class="card"><h3>Остались вопросы?</h3><p>Позвоните — подскажем по услугам и стоимости и подберём время визита.</p><a class="btn dark" href="tel:+79965558876">+7 996 555-88-76</a></div></div></section>`;
}

/* ---------- вход / регистрация ---------- */
function loginPage() {
  page(`<div style="max-width:440px;margin:0 auto"><h1>Вход</h1><form id="f" class="stack"><div><label>Телефон</label><input name="phone" type="tel" autocomplete="tel" placeholder="+7 999 000-00-00" required></div><div><label>Пароль</label><input name="password" type="password" autocomplete="current-password" required></div><div id="er"></div><button class="btn pri" style="width:100%">Войти</button><p class="hint">Нет аккаунта? <a href="#/register">Регистрация</a> — ${meta.welcome} бонусов в подарок.</p></form>
<div class="card" style="margin-top:20px"><b>Демо-доступ для проверки</b><div class="row" style="margin-top:8px"><button class="btn sm" data-d="+79990000003|client123">Клиент</button><button class="btn sm" data-d="+79990000002|master123">Механик</button><button class="btn sm" data-d="+79990000001|admin123">Администратор</button></div></div></div>`);
  const f = $('#f');
  const go = async (phone, password) => { try { me = await api('/login', 'POST', { phone, password }); location.hash = home(); } catch (x) { $('#er').innerHTML = `<div class="err">${e(x.message)}</div>`; } };
  f.addEventListener('submit', (ev) => { ev.preventDefault(); go(f.phone.value, f.password.value); });
  $$('[data-d]').forEach((b) => b.addEventListener('click', () => go(...b.dataset.d.split('|'))));
}
function registerPage() {
  page(`<div style="max-width:440px;margin:0 auto"><h1>Регистрация</h1><form id="f" class="stack"><div><label>Имя</label><input name="name" autocomplete="name" required></div><div><label>Телефон</label><input name="phone" type="tel" autocomplete="tel" placeholder="+7 999 000-00-00" required></div><div><label>Пароль (от 6 символов)</label><input name="password" type="password" autocomplete="new-password" minlength="6" required></div><div><label>Код друга (если есть)</label><input name="ref" placeholder="например, K7P3QX" style="text-transform:uppercase"></div><div id="er"></div><button class="btn pri" style="width:100%">Создать аккаунт и получить ${meta.welcome} бонусов</button></form></div>`);
  $('#f').addEventListener('submit', async (ev) => { ev.preventDefault(); const f = ev.target; try { me = await api('/register', 'POST', { name: f.name.value, phone: f.phone.value, password: f.password.value, ref: f.ref.value }); toast(`Добро пожаловать! Вам начислено ${meta.welcome} бонусов`); location.hash = '#/garage'; } catch (x) { $('#er').innerHTML = `<div class="err">${e(x.message)}</div>`; } });
}

/* ---------- клиент ---------- */
const bItem = (b, staff) => `<a class="item" href="#/booking/${b.id}"><div class="d"><b>${b.date.slice(8)}</b><small>${MON[+b.date.slice(5, 7) - 1]} ${b.time}</small></div><div><div class="t">${e(b.service)}</div><div class="s">${e(b.brand)} ${e(b.model)} ${e(b.plate || '')}${staff ? ` · ${e(b.client)}` : ''} · заявка №${b.id}${b.total ? ` · ${money(b.total)}` : ''}</div></div>${chip(b.status)}</a>`;
async function bookingsPage() {
  const list = await api('/bookings');
  const act = list.filter((b) => !['done', 'cancelled'].includes(b.status)).reverse(), old = list.filter((b) => ['done', 'cancelled'].includes(b.status));
  page(`<div class="row between"><h1>Мои заявки</h1><div class="row"><a class="btn dark" href="#/book">Записаться</a>${old.some((b) => b.status === 'done') ? '<a class="btn" href="/doc/all" target="_blank">Все заказ-наряды (PDF)</a>' : ''}</div></div>
  <h3>Предстоящие и в работе</h3><div class="list">${act.map((b) => bItem(b)).join('') || '<div class="empty">Нет активных заявок. <a href="#/book">Записаться на сервис</a></div>'}</div>
  <h3 style="margin-top:28px">История</h3><div class="list">${old.map((b) => bItem(b)).join('') || '<div class="empty">Здесь появятся завершённые работы</div>'}</div>`);
}
async function bookPage() {
  const cars = await api('/cars');
  if (!cars.length) { page('<h1>Запись на сервис</h1><div class="empty">Сначала добавьте автомобиль в гараж.<br><br><a class="btn pri" href="#/garage">Добавить автомобиль</a></div>'); return; }
  const tomorrow = addDays(dstr(new Date()), 1);
  page(`<h1>Запись на сервис</h1><form id="f" class="stack" style="max-width:640px">
  <div class="f2"><div><label>Автомобиль</label><select name="car_id">${cars.map((c) => `<option value="${c.id}">${e(c.brand)} ${e(c.model)} ${e(c.plate || '')}</option>`).join('')}</select></div>
  <div><label>Услуга</label><select name="service_id">${meta.services.map((s) => `<option value="${s.id}">${e(s.name)}${s.price_from ? ' — от ' + s.price_from + ' ₽' : ''}</option>`).join('')}</select></div></div>
  <div class="f2"><div><label>Дата</label><input type="date" name="date" min="${dstr(new Date())}" value="${tomorrow}" required></div><div><label>Время визита</label><input type="time" name="time" value="10:00" min="${meta.work[0]}" max="${meta.work[1]}" step="900" required><div class="hint">Принимаем с ${meta.work[0]} до ${meta.work[1]}</div></div></div>
  <div id="slots" class="hint"></div>
  <div><label>Что случилось (по желанию)</label><textarea name="comment" rows="3" placeholder="Например: горит чек двигателя, стук спереди справа"></textarea></div>
  <div><label>Оплатить бонусами (у вас ${me.bonus_balance})</label><input type="number" name="bonus_use" min="0" max="${me.bonus_balance}" value="0"><div class="hint">Спишется при завершении работ, но не более ${meta.maxSpend}% от суммы заказ-наряда.</div></div>
  <div id="er"></div><button class="btn pri">Отправить заявку</button></form>`);
  const f = $('#f'), sl = $('#slots');
  const upd = guard(async () => { const s = await api('/slots?date=' + f.date.value); const busy = s.filter((x) => x.c >= meta.capacity).map((x) => x.h + ':00'); sl.textContent = busy.length ? 'Занятые часы на эту дату: ' + busy.join(', ') : 'На эту дату свободно любое время.'; });
  f.date.addEventListener('change', upd); upd();
  f.addEventListener('submit', async (ev) => { ev.preventDefault(); try { const r = await api('/bookings', 'POST', Object.fromEntries(new FormData(f))); toast('Заявка отправлена!'); location.hash = '#/booking/' + r.id; } catch (x) { $('#er').innerHTML = `<div class="err">${e(x.message)}</div>`; } });
}
async function garagePage() {
  const cars = await api('/cars');
  page(`<h1>Мой гараж</h1><div class="grid">${cars.map((c) => `<div class="card stack"><h3>${e(c.brand)} ${e(c.model)} ${c.year || ''}</h3><dl class="kv" style="grid-template-columns:90px 1fr"><dt>Номер</dt><dd>${e(c.plate || '—')}</dd><dt>VIN</dt><dd style="word-break:break-all">${e(c.vin || '—')}</dd><dt>Пробег</dt><dd>${c.mileage ? c.mileage + ' км' : '—'}</dd><dt>Визитов</dt><dd>${c.visits}</dd></dl>
  <div class="row"><a class="btn sm" href="/doc/car/${c.id}" target="_blank">Все заказ-наряды</a><button class="btn sm danger" data-del="${c.id}">Удалить</button></div></div>`).join('') || '<div class="empty">Гараж пуст — добавьте первый автомобиль</div>'}</div>
  <h2 style="margin-top:34px">Добавить автомобиль</h2><form id="f" class="stack" style="max-width:640px"><div class="f3"><div><label>Марка</label><input name="brand" required placeholder="Toyota"><div class="err-text">Укажите марку</div></div><div><label>Модель</label><input name="model" required placeholder="Camry"><div class="err-text">Укажите модель</div></div><div><label>Год</label><input name="year" type="number" min="1950" max="2100" placeholder="2012"></div></div>
  <div class="f3"><div><label>Госномер</label><input name="plate" placeholder="А123ВС54"></div><div><label>VIN (17 знаков)</label><input name="vin" maxlength="17" style="text-transform:uppercase"></div><div><label>Пробег, км</label><input name="mileage" type="number" min="0"></div></div><div id="er"></div><button class="btn dark">Добавить</button></form>`);
  $('#f').addEventListener('submit', async (ev) => { ev.preventDefault(); const f=ev.target; let ok=true; f.querySelectorAll('input[required]').forEach(i=>{ if(!i.value.trim()){i.classList.add('invalid');ok=false;}else i.classList.remove('invalid')}); if(!ok)return; try { await api('/cars', 'POST', Object.fromEntries(new FormData(f))); toast('Автомобиль добавлен'); garagePage(); } catch (x) { $('#er').innerHTML = `<div class="err">${e(x.message)}</div>`; } });
  $$('[data-del]').forEach((b) => b.addEventListener('click', guard(async () => { if (await customConfirm('Удалить авто?', 'Вы уверены, что хотите удалить автомобиль из гаража?')) { await api('/cars/' + b.dataset.del, 'DELETE'); garagePage(); } })));
}
async function bonusPage() {
  const d = await api('/bonus'); me = { ...me, bonus_balance: d.bonus_balance, total_spent: d.total_spent, level: d.level, tg_linked: d.tg_linked }; nav();
  const l = d.level, pct = l.next ? Math.min(100, Math.round(((d.total_spent - (meta.levels.find((x) => x.name === l.name).min)) / (l.next.min - meta.levels.find((x) => x.name === l.name).min)) * 100)) : 100;
  page(`<h1>Гарант Клуб</h1><div class="card"><div class="bal"><div><div class="big">${d.bonus_balance}</div>бонусов (1 = 1 ₽)</div><div style="flex:1;min-width:220px"><b>Уровень «${e(l.name)}»</b> — кешбэк ${l.rate}%<div class="bar"><i style="width:${pct}%"></i></div><small>${l.next ? `До «${e(l.next.name)}» (${l.next.rate}%) осталось потратить ${money(l.next.left)}` : 'Максимальный уровень'}</small></div></div></div>
  <div class="cols" style="margin-top:20px"><div class="card stack"><h3>Пригласить друга</h3><p>Ваш код: <b style="font-size:1.4rem;letter-spacing:.08em">${e(d.referral_code)}</b></p><p class="hint">Друг указывает код при регистрации. Когда его первая заявка будет завершена, вы оба получите по ${meta.referral} бонусов.</p><button class="btn sm" id="cp">Скопировать код</button></div>
  <div class="card stack" id="tg"></div></div>
  <h3 style="margin-top:26px">История начислений</h3><table class="t"><tbody>${d.tx.map((t) => `<tr><td>${dShort(t.at.slice(0, 10))}</td><td>${e(t.reason)}</td><td class="n" style="color:${t.amount > 0 ? 'var(--ok)' : 'var(--bad)'};font-weight:700">${t.amount > 0 ? '+' : ''}${t.amount}</td></tr>`).join('') || '<tr><td>Операций пока нет</td></tr>'}</tbody></table>`);
  $('#cp').addEventListener('click', async () => toast((await copy(d.referral_code)) ? 'Код скопирован' : d.referral_code));
  tgBlock($('#tg'));
}
function tgBlock(box) {
  const draw = () => {
    box.innerHTML = me.tg_linked ? `<h3>Telegram-бот</h3><p>✅ Бот подключён: статусы заявок и бонусы приходят в Telegram.</p><button class="btn sm danger" id="un">Отключить</button>` : `<h3>Telegram-бот</h3><p>Привяжите бота, чтобы получать статусы заявок, записываться и смотреть бонусы в мессенджере.</p><button class="btn sm dark" id="code">Получить код привязки</button><div id="codeout"></div>`;
    $('#un')?.addEventListener('click', guard(async () => { await api('/tg/unlink', 'POST'); me.tg_linked = false; draw(); }));
    $('#code')?.addEventListener('click', guard(async () => { const r = await api('/tg/code', 'POST'); $('#codeout').innerHTML = `<p style="margin-top:12px">Отправьте боту: <code style="font-size:1.1rem;background:#eef2f3;padding:3px 8px;border-radius:6px">/start ${r.code}</code></p>${r.bot ? `<a class="btn sm pri" target="_blank" rel="noopener" href="https://t.me/${e(r.bot)}?start=${r.code}">Открыть @${e(r.bot)}</a>` : '<p class="hint">Бот пока не подключён к Telegram (нет BOT_TOKEN). Уведомления будут приходить сюда после настройки сервера.</p>'}`; }));
  };
  draw();
}

/* ---------- карточка заявки (все роли) ---------- */
async function bookingPage(id) {
  const b = await api('/bookings/' + id), staff = me.role !== 'client', closed = ['done', 'cancelled'].includes(b.status);
  const mechs = me.role === 'admin' ? await api('/mechanics') : [];
  
  // Умные кнопки: только следующие логичные шаги
  let next = [];
  if (b.status === 'new') next = ['accepted'];
  else if (b.status === 'accepted') next = ['in_progress'];
  else if (b.status === 'in_progress') next = ['waiting_parts', 'done'];
  else if (b.status === 'waiting_parts') next = ['in_progress', 'done'];

  const works = b.items.map((i) => `<tr><td>${i.kind === 'part' ? '🔩' : '🛠'} ${e(i.title)}</td><td class="n">${i.qty}</td><td class="n">${money(i.price)}</td><td class="n">${money(i.qty * i.price)}</td>${staff && !closed ? `<td><button class="btn sm danger" data-di="${i.id}" aria-label="Удалить">×</button></td>` : ''}</tr>`).join('');
  page(`<p><a href="${home()}">← Назад</a></p><div class="row between"><h1>Заявка № ${b.id}</h1>${chip(b.status)}</div>
  <div class="cols"><div class="card"><dl class="kv"><dt>Услуга</dt><dd><b>${e(b.service)}</b></dd><dt>Когда</dt><dd>${dLong(b.date)}, ${b.time}</dd><dt>Адрес сервиса</dt><dd>${e(b.address)} · <a target="_blank" rel="noopener" href="https://2gis.ru/novosibirsk/firm/70000001089577037">на карте</a></dd><dt>Автомобиль</dt><dd>${e(b.brand)} ${e(b.model)} ${b.year || ''}, ${e(b.plate || 'без номера')}</dd>${b.vin ? `<dt>VIN</dt><dd><code>${e(b.vin)}</code> <button class="btn sm" id="cv">копировать</button></dd>` : ''}${staff ? `<dt>Клиент</dt><dd>${e(b.client)}, <a href="tel:${e(b.client_phone)}">${e(b.client_phone)}</a></dd>` : ''}<dt>Мастер</dt><dd>${e(b.mechanic || 'будет назначен')}</dd>${b.comment ? `<dt>Комментарий</dt><dd>${e(b.comment)}</dd>` : ''}${b.bonus_use && !closed ? `<dt>Бонусы</dt><dd>к списанию до ${b.bonus_use}</dd>` : ''}</dl></div>
  <div class="card"><h3>Ход работ</h3><ul class="tl">${b.log.map((l) => `<li><time>${l.at.slice(8, 10)}.${l.at.slice(5, 7)} ${l.at.slice(11, 16)}</time><span>${ICON[l.status]} ${meta.statuses[l.status]} <small style="color:var(--steel)">· ${e(l.by_name || '')}</small></span></li>`).join('')}</ul></div></div>
  ${staff && !closed ? `<div class="card stack" style="margin-top:16px"><h3>Управление</h3><div class="row">${next.map((s) => `<button class="btn sm ${s === 'done' ? 'pri' : ''}" data-st="${s}">${ICON[s]} ${meta.statuses[s]}</button>`).join('')}${b.status !== 'cancelled' ? '<button class="btn sm danger" id="cx">Отменить заявку</button>' : ''}</div>
   ${me.role === 'admin' ? `<div class="row"><label style="margin:0">Мастер:</label><select id="as" style="width:auto"><option value="">— не назначен —</option>${mechs.map((m) => `<option value="${m.id}" ${m.name === b.mechanic ? 'selected' : ''}>${e(m.name)}</option>`).join('')}</select><button class="btn sm dark" id="asb">Назначить</button></div>` : ''}
   <div class="row"><button class="btn dark" id="parts">🔩 Заказать запчасти на Rossko</button><span class="hint">Откроется rossko.ru, а ${b.vin ? 'VIN скопируется в буфер — просто вставьте в поиск' : 'марка и модель скопируются в буфер'}.</span></div></div>` : ''}
  <h3 style="margin-top:24px">Работы и запчасти</h3>
  ${b.items.length ? `<div class="scroll"><table class="t"><thead><tr><th>Наименование</th><th class="n">Кол-во</th><th class="n">Цена</th><th class="n">Сумма</th>${staff && !closed ? '<th></th>' : ''}</tr></thead><tbody>${works}<tr><td colspan="3"><b>Итого</b></td><td class="n"><b>${money(b.total)}</b></td>${staff && !closed ? '<td></td>' : ''}</tr></tbody></table></div>` : '<div class="empty">Перечень работ появится после осмотра мастером</div>'}
  ${b.status === 'done' ? `<p style="margin-top:12px">К оплате: <b>${money(b.paid_total)}</b>${b.bonus_spent ? ` (оплачено бонусами: ${b.bonus_spent})` : ''}${b.bonus_earned ? ` · начислено бонусов: <b>${b.bonus_earned}</b>` : ''}</p>` : ''}
  ${staff && !closed ? `<form id="fi" class="row" style="margin-top:12px;align-items:flex-end"><div><label>Тип</label><select name="kind"><option value="work">Работа</option><option value="part">Запчасть</option></select></div><div style="flex:1;min-width:200px"><label>Название</label><input name="title" required><div class="err-text">Укажите название</div></div><div style="width:90px"><label>Кол-во</label><input name="qty" type="number" step="0.5" min="0.5" value="1"></div><div style="width:120px"><label>Цена, ₽</label><input name="price" type="number" min="0" required><div class="err-text">Укажите цену</div></div><button class="btn dark">Добавить</button></form>` : ''}
  <div class="row noprint" style="margin-top:22px">${b.items.length ? `<a class="btn" href="/doc/${b.id}" target="_blank">Скачать заказ-наряд (PDF)</a>` : ''}${!staff && ['new', 'accepted'].includes(b.status) ? '<button class="btn danger" id="cx">Отменить заявку</button>' : ''}</div>`);
  const reload = () => bookingPage(id);
  $('#cv')?.addEventListener('click', async () => toast((await copy(b.vin)) ? 'VIN скопирован' : b.vin));
  $$('[data-st]').forEach((x) => x.addEventListener('click', guard(async () => { if (x.dataset.st === 'done' && !(await customConfirm('Завершить работы?', 'Будут рассчитаны итог и начислены бонусы клиенту.'))) return; await api(`/bookings/${id}/status`, 'POST', { status: x.dataset.st }); toast('Статус обновлён'); reload(); })));
  $('#cx')?.addEventListener('click', guard(async () => { if (await customConfirm('Отменить заявку?', 'Вы уверены, что хотите отменить эту заявку?')) { await api(`/bookings/${id}/cancel`, 'POST'); reload(); } }));
  $('#asb')?.addEventListener('click', guard(async () => { await api(`/bookings/${id}/assign`, 'POST', { mechanic_id: $('#as').value || null }); toast('Мастер назначен'); reload(); }));
  $$('[data-di]').forEach((x) => x.addEventListener('click', guard(async () => { if (await customConfirm('Удалить?', 'Удалить эту позицию из заказ-наряда?')) { await api(`/bookings/${id}/items/${x.dataset.di}`, 'DELETE'); reload(); } })));
  $('#fi')?.addEventListener('submit', guard(async (ev) => { 
    ev.preventDefault(); 
    const f=ev.target; let ok=true; f.querySelectorAll('input[required]').forEach(i=>{ if(!i.value.trim()){i.classList.add('invalid');ok=false;}else i.classList.remove('invalid')}); if(!ok)return;
    await api(`/bookings/${id}/items`, 'POST', Object.fromEntries(new FormData(f))); reload(); 
  }));
  $('#parts')?.addEventListener('click', async () => { const q = b.vin || `${b.brand} ${b.model} ${b.year || ''}`.trim(); const ok = await copy(q); toast(ok ? `${b.vin ? 'VIN' : 'Авто'} скопирован — вставьте в поиск на Rossko` : q); window.open(meta.rossko, '_blank', 'noopener'); });
}

/* ---------- персонал ---------- */
async function workPage() {
  let mode = 'active';
  const draw = async () => {
    const q = mode === 'active' ? '?active=1' : mode === 'today' ? `?from=${dstr(new Date())}&to=${dstr(new Date())}` : '';
    const list = await api('/bookings' + q); if (mode === 'active') list.reverse();
    $('#wl').innerHTML = list.map((b) => bItem(b, true)).join('') || '<div class="empty">Заявок нет</div>';
  };
  page(`<div class="row between"><h1>Заявки</h1><div class="seg" role="group">${[['active', 'Активные'], ['today', 'Сегодня'], ['all', 'Все']].map(([k, t]) => `<button data-m="${k}" class="${k === mode ? 'on' : ''}">${t}</button>`).join('')}</div></div><div class="list" id="wl"></div>`);
  $$('[data-m]').forEach((b) => b.addEventListener('click', () => { mode = b.dataset.m; $$('[data-m]').forEach((x) => x.classList.toggle('on', x === b)); draw(); }));
  await draw();
}
const mondayOf = (s) => { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return dstr(d); };
let calStart = null, calMode = 'week';
async function calendarPage(arg) {
  if (arg) { calStart = arg; calMode = 'day'; } else if (!calStart) calStart = mondayOf(dstr(new Date()));
  const days = calMode === 'week' ? Array.from({ length: 7 }, (_, i) => addDays(calStart, i)) : [calStart];
  const list = await api(`/bookings?from=${days[0]}&to=${days[days.length - 1]}`);
  const tod = dstr(new Date()), step = calMode === 'week' ? 7 : 1;
  const ev = (b, full) => `<a class="ev s-${b.status}" href="#/booking/${b.id}"><b>${b.time} · ${e(b.service)}</b>${e(b.brand)} ${e(b.model)} ${e(b.plate || '')}<br>${full ? `${e(b.client)} ${e(b.client_phone)}<br>Мастер: ${e(b.mechanic || '—')} · ` : ''}${meta.statuses[b.status]}</a>`;
  page(`<div class="row between"><h1>Календарь записей</h1><div class="row"><div class="seg"><button data-v="week" class="${calMode === 'week' ? 'on' : ''}">Неделя</button><button data-v="day" class="${calMode === 'day' ? 'on' : ''}">День</button></div><button class="btn sm" id="pv" aria-label="Назад">←</button><button class="btn sm" id="td">Сегодня</button><button class="btn sm" id="nx" aria-label="Вперёд">→</button></div></div>
  <p class="hint">${calMode === 'week' ? `Неделя ${dShort(days[0])} — ${dShort(days[6])}` : dLong(calStart)} · заявок: ${list.length} · лимит ${meta.capacity} на час</p>
  ${calMode === 'week' ? `<div class="scroll"><div class="cal">${days.map((d) => `<div class="day ${d === tod ? 'today' : ''}"><h4><a href="#/calendar/${d}">${dLong(d)}</a><span>${list.filter((b) => b.date === d && b.status !== 'cancelled').length || ''}</span></h4>${list.filter((b) => b.date === d).sort((a, b) => a.time.localeCompare(b.time)).map((b) => ev(b)).join('')}</div>`).join('')}</div></div>`
    : `<div class="list">${list.sort((a, b) => a.time.localeCompare(b.time)).map((b) => `<div class="card">${ev(b, true)}</div>`).join('') || '<div class="empty">На этот день записей нет</div>'}</div>`}`);
  const go = (s, m) => { calStart = s; calMode = m; location.hash = '#/calendar'; render(); };
  $('#pv').onclick = () => go(addDays(calStart, -step), calMode); $('#nx').onclick = () => go(addDays(calStart, step), calMode);
  $('#td').onclick = () => go(calMode === 'week' ? mondayOf(tod) : tod, calMode);
  $$('[data-v]').forEach((b) => (b.onclick = () => go(b.dataset.v === 'week' ? mondayOf(calStart) : (calStart <= tod && addDays(calStart, 6) >= tod ? tod : calStart), b.dataset.v)));
}

/* ---------- CRM Клиенты ---------- */
async function clientsPage() {
  const raw = await api('/clients');
  let filter = 'all', sort = 'id_desc', search = '';
  
  const draw = () => {
    let list = raw.filter(c => {
      if (filter !== 'all' && c.level !== filter) return false;
      if (search && !c.name.toLowerCase().includes(search.toLowerCase()) && !c.phone.includes(search.replace(/\D/g,''))) return false;
      return true;
    });
    if (sort === 'id_desc') list.sort((a,b)=>b.id-a.id);
    else if (sort === 'spent_desc') list.sort((a,b)=>b.total_spent-a.total_spent);
    else if (sort === 'visits_desc') list.sort((a,b)=>b.bookings-a.bookings);

    $('#crm-table tbody').innerHTML = list.map((c) => `<tr>
      <td><b>${e(c.name)}</b><div class="hint">${e(c.phone)}</div></td>
      <td>${c.cars}</td>
      <td>${c.bookings}</td>
      <td><span class="chip s-${c.level==='Золото'?'new':c.level==='Серебро'?'done':'accepted'}">${e(c.level)}</span></td>
      <td class="n">${c.bonus_balance}</td>
      <td class="n"><b>${money(c.total_spent)}</b></td>
      <td>${c.last_visit ? dShort(c.last_visit) : '—'}</td>
    </tr>`).join('') || '<tr><td colspan="7" style="text-align:center;padding:20px">Никого не найдено</td></tr>';
    $('#crm-stat').textContent = `Найдено: ${list.length} из ${raw.length}`;
  };

  page(`<div class="row between"><h1>Клиенты</h1><div class="seg"><button data-sort="id_desc" class="on">Новые</button><button data-sort="spent_desc">По тратам</button><button data-sort="visits_desc">По визитам</button></div></div>
  <div class="crm-header">
    <input type="search" id="crm-search" placeholder="Поиск по имени или телефону...">
    <select id="crm-filter">
      <option value="all">Все уровни</option>
      <option value="Старт">Старт</option>
      <option value="Серебро">Серебро</option>
      <option value="Золото">Золото</option>
    </select>
    <div id="crm-stat" class="crm-stat"></div>
  </div>
  <div class="scroll"><table class="t" id="crm-table"><thead><tr><th>Клиент</th><th>Авто</th><th>Визитов</th><th>Уровень</th><th class="n">Бонусы</th><th class="n">Потрачено</th><th>Последний визит</th></tr></thead><tbody></tbody></table></div>`);

  $('#crm-search').addEventListener('input', (e) => { search = e.target.value; draw(); });
  $('#crm-filter').addEventListener('change', (e) => { filter = e.target.value; draw(); });
  $$('[data-sort]').forEach(b => b.addEventListener('click', () => {
    sort = b.dataset.sort; $$('[data-sort]').forEach(x=>x.classList.toggle('on', x===b)); draw();
  }));
  draw();
}

/* ---------- Информация о Telegram-боте ---------- */
async function botPage() {
  const isLinked = me.tg_linked;
  const botUser = meta.bot || 'garantmaster54_bot';
  page(`
  <div class="bot-hero">
    <div class="qr">🤖</div>
    <div style="flex:1">
      <h2>Гарант Мастер в Telegram</h2>
      <p style="font-size:1.05rem;color:var(--steel)">Управляйте записями и получайте уведомления о ремонте прямо в мессенджере — это быстрее и удобнее, чем заходить на сайт.</p>
      <div class="row" style="margin-top:20px">
        ${isLinked 
          ? `<span class="chip s-done" style="padding:8px 16px;font-size:1rem">✅ Бот привязан к аккаунту</span><button class="btn danger" id="unlink">Отключить</button>`
          : `<button class="btn pri" id="link">Привязать аккаунт</button>`
        }
      </div>
    </div>
  </div>

  <div class="bot-features">
    <div class="bot-feature">
      <h3>📅 Запись на сервис</h3>
      <p class="hint">Выберите авто, услугу и удобное время визита. Бот проверит свободные окна и создаст заявку.</p>
    </div>
    <div class="bot-feature">
      <h3>🔔 Уведомления о ремонте</h3>
      <p class="hint">Как только мастер начнёт работу или понадобятся запчасти — вы сразу узнаете об этом в Telegram.</p>
    </div>
    <div class="bot-feature">
      <h3>🎁 Бонусный счёт</h3>
      <p class="hint">Проверяйте баланс бонусов и уровень лояльности без входа на сайт.</p>
    </div>
    <div class="bot-feature">
      <h3>📋 История заявок</h3>
      <p class="hint">Смотрите статусы текущих заявок и историю прошлых ремонтов.</p>
    </div>
  </div>
  <div id="link-out" style="margin-top:24px"></div>`);

  $('#link')?.addEventListener('click', guard(async () => {
    const r = await api('/tg/code', 'POST');
    if (!r.bot) { toast('Бот ещё не подключен к серверу (нет токена)', true); return; }
    $('#link-out').innerHTML = `
      <div class="card" style="background:#f0f8ff;border-color:#bce3ff">
        <h3>Код привязки готов</h3>
        <p>Перейдите в бота и отправьте ему команду:</p>
        <div class="row" style="margin-top:12px">
          <code style="font-size:1.2rem;background:#fff;padding:8px 16px;border-radius:8px;border:1px solid #cce">/start ${r.code}</code>
          <a class="btn pri" href="https://t.me/${r.bot}?start=${r.code}" target="_blank">Открыть @${r.bot}</a>
        </div>
      </div>`;
  }));

  $('#unlink')?.addEventListener('click', guard(async () => {
    if (await customConfirm('Отключить бота?', 'Уведомления перестанут приходить в Telegram.')) {
      await api('/tg/unlink', 'POST'); me.tg_linked = false; botPage();
    }
  }));
}

/* ---------- старт ---------- */
(async () => {
  foot();
  try { [me, meta] = await Promise.all([api('/me'), api('/meta')]); } catch { view.innerHTML = '<div class="page"><div class="wrap"><div class="err">Сервер недоступен</div></div></div>'; return; }
  window.addEventListener('hashchange', render); render();
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('/sw.js').catch(() => {});
})();