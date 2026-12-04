import { esc } from './notify.js';
import { STATUS, rub, fmtDate } from './core.js';

const CO = {
  name: process.env.COMPANY_NAME || 'Гарант Мастер',
  addr: process.env.COMPANY_ADDR || 'г. Новосибирск, ул. Демакова, 33 (Академгородок)',
  phone: process.env.COMPANY_PHONE || '+7 996 555-88-76',
  req: process.env.COMPANY_REQUISITES || 'Реквизиты юридического лица / ИП: заполните в .env (COMPANY_REQUISITES)',
};

function one(b) {
  const works = b.items.filter((i) => i.kind === 'work'), parts = b.items.filter((i) => i.kind === 'part');
  const tbl = (title, rows) => rows.length ? `<h3>${title}</h3><table><thead><tr><th>Наименование</th><th class=n>Кол-во</th><th class=n>Цена</th><th class=n>Сумма</th></tr></thead><tbody>${rows.map((i) => `<tr><td>${esc(i.title)}</td><td class=n>${i.qty}</td><td class=n>${rub(i.price)}</td><td class=n>${rub(i.qty * i.price)}</td></tr>`).join('')}</tbody></table>` : '';
  return `<section class=doc>
<header><div><b class=brand>${esc(CO.name)}</b><br>${esc(CO.addr)}<br>${esc(CO.phone)}</div><div class=r><h2>Заказ-наряд № ${b.id}</h2>от ${fmtDate(b.date)}<br>Статус: ${STATUS[b.status]}</div></header>
<dl>
<dt>Заказчик</dt><dd>${esc(b.client)}, ${esc(b.client_phone)}</dd>
<dt>Автомобиль</dt><dd>${esc(b.brand)} ${esc(b.model)} ${b.year || ''}, гос. номер ${esc(b.plate || '—')}</dd>
<dt>VIN</dt><dd>${esc(b.vin || '—')}</dd>
<dt>Пробег</dt><dd>${b.mileage ? b.mileage + ' км' : '—'}</dd>
<dt>Место проведения работ</dt><dd>${esc(b.address)}</dd>
<dt>Услуга</dt><dd>${esc(b.service)}</dd>
<dt>Исполнитель</dt><dd>${esc(b.mechanic || '—')}</dd>
${b.comment ? `<dt>Комментарий</dt><dd>${esc(b.comment)}</dd>` : ''}
</dl>
${tbl('Выполненные работы', works)}${tbl('Запчасти и материалы', parts)}
${b.items.length ? `<table class=sum><tr><td>Итого по заказ-наряду</td><td class=n>${rub(b.total)}</td></tr>${b.bonus_spent ? `<tr><td>Оплачено бонусами</td><td class=n>− ${rub(b.bonus_spent)}</td></tr>` : ''}<tr><td><b>К оплате</b></td><td class=n><b>${rub(b.paid_total ?? b.total - b.bonus_spent)}</b></td></tr></table>${b.bonus_earned ? `<p class=muted>Начислено бонусов «Гарант Клуба»: ${b.bonus_earned}</p>` : ''}` : '<p class=muted>Перечень работ ещё не заполнен.</p>'}
<div class=sign><span>Исполнитель ____________</span><span>Заказчик ____________</span></div>
<p class=muted>${esc(CO.req)}</p>
</section>`;
}

export function renderDocs(list, title) {
  return `<!doctype html><html lang=ru><meta charset=utf-8><title>${esc(title)}</title><meta name=viewport content="width=device-width,initial-scale=1">
<style>
body{font:14px/1.5 "Segoe UI",system-ui,sans-serif;color:#111;margin:0;background:#e9edef}
.bar{position:sticky;top:0;background:#10222e;color:#fff;padding:10px 20px;display:flex;gap:12px;align-items:center;justify-content:space-between}
.bar button{background:#f5c518;border:0;border-radius:6px;padding:9px 16px;font-weight:700;cursor:pointer}
.doc{background:#fff;max-width:800px;margin:20px auto;padding:36px 40px;box-shadow:0 1px 6px #0002;page-break-after:always}
header{display:flex;justify-content:space-between;gap:20px;border-bottom:2px solid #111;padding-bottom:12px}.r{text-align:right}h2{margin:0 0 4px}.brand{font-size:20px}
dl{display:grid;grid-template-columns:130px 1fr;gap:4px 12px;margin:16px 0}dt{color:#555}dd{margin:0}
table{width:100%;border-collapse:collapse;margin:6px 0 14px}th,td{border:1px solid #bbb;padding:6px 8px;text-align:left}th{background:#f1f3f4}.n{text-align:right;white-space:nowrap}
.sum{width:60%;margin-left:auto}.sign{display:flex;justify-content:space-between;margin:36px 0 12px}.muted{color:#666;font-size:12px}h3{margin:14px 0 4px}
@media print{body{background:#fff}.bar{display:none}.doc{box-shadow:none;margin:0;padding:0;max-width:none}}
</style>
<div class=bar><span>${esc(title)} — в окне печати выберите «Сохранить как PDF»</span><button onclick="print()">Скачать PDF / Печать</button></div>
${list.length ? list.map(one).join('') : '<section class=doc><p>Завершённых работ пока нет.</p></section>'}</html>`;
}
