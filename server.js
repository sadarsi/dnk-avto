'use strict';

/**
 * ДНК — минимальный сервер сайта.
 * Раздаёт страницы сайта и папку assets, принимает заявки с форм
 * и отправляет их письмом на ORDER_EMAIL (настройки — в .env).
 */

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const nodemailer = require('nodemailer');

require('dotenv').config({ path: path.join(__dirname, '.env') });

const ROOT = __dirname;
const PORT = Number(process.env.PORT) || 3000;

/* ---------- Данные услуг (доверенный источник цен для писем) ---------- */

let services = [];
try {
  const raw = fs.readFileSync(path.join(ROOT, 'data', 'services.json'), 'utf8');
  services = JSON.parse(raw);
  if (!Array.isArray(services)) throw new Error('ожидался массив');
} catch (err) {
  console.error('Не удалось прочитать data/services.json:', err.message);
  process.exit(1);
}
const serviceById = new Map(services.map((s) => [s.id, s]));
/* Запись с сайта открыта только на мойку и полировку — услуги с флагом "booking" */
const bookingServiceIds = new Set(services.filter((s) => s.booking === true).map((s) => s.id));

const TIME_SLOTS = [
  '09:30', '10:00', '10:30', '11:00', '11:30', '12:00', '12:30', '13:00',
  '13:30', '14:00', '14:30', '15:00', '15:30', '16:00', '16:30', '17:00',
  '17:30', '18:00', '18:30', '19:00', '19:30'
];

/* ---------- Почта ---------- */

/* Из MAIL_FROM берём только адрес: имя отправителя на сайте всегда «Сайт ДНК»,
   даже если в .env строка записана как «Название <ящик@домен>» */
function extractAddress(value) {
  const raw = String(value || '').trim();
  const match = raw.match(/<([^<>]+)>/);
  return (match ? match[1] : raw).trim();
}

const mailConfig = {
  orderEmail: (process.env.ORDER_EMAIL || '').trim(),
  host: (process.env.SMTP_HOST || '').trim(),
  port: Number(process.env.SMTP_PORT) || 465,
  secure: process.env.SMTP_SECURE
    ? String(process.env.SMTP_SECURE).toLowerCase() === 'true'
    : (Number(process.env.SMTP_PORT) || 465) === 465,
  user: (process.env.SMTP_USER || '').trim(),
  pass: process.env.SMTP_PASS || '',
  from: extractAddress(process.env.MAIL_FROM || process.env.SMTP_USER || '')
};

const mailConfigured = Boolean(
  mailConfig.orderEmail && mailConfig.host && mailConfig.user && mailConfig.pass && mailConfig.from
);

let transporter = null;
if (mailConfigured) {
  transporter = nodemailer.createTransport({
    host: mailConfig.host,
    port: mailConfig.port,
    secure: mailConfig.secure,
    auth: { user: mailConfig.user, pass: mailConfig.pass },
    connectionTimeout: 12000,
    greetingTimeout: 10000,
    socketTimeout: 20000
  });
}

/* ---------- Утилиты ---------- */

const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (value) => String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ESC_MAP[ch]);

const fmt = (value) =>
  `${Math.round(Number(value) || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '\u00A0')} ₽`;

function plural(n, forms) {
  const n10 = n % 10;
  const n100 = n % 100;
  if (n10 === 1 && n100 !== 11) return forms[0];
  if (n10 >= 2 && n10 <= 4 && (n100 < 10 || n100 >= 20)) return forms[1];
  return forms[2];
}
const servicesWord = (n) => plural(n, ['услуга', 'услуги', 'услуг']);

function cleanText(value, max) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, max);
}

function oneLine(value, max) {
  return cleanText(value, max * 2).replace(/\s+/g, ' ').trim().slice(0, max);
}

function normalizePhone(value) {
  let d = String(value == null ? '' : value).replace(/\D/g, '');
  if (d.length === 11 && d[0] === '8') d = `7${d.slice(1)}`;
  if (d.length === 10 && d[0] === '9') d = `7${d}`;
  return d;
}

function formatPhone(digits) {
  return `+7 ${digits.slice(1, 4)} ${digits.slice(4, 7)}-${digits.slice(7, 9)}-${digits.slice(9, 11)}`;
}

function isValidDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function fmtDate(value) {
  const [y, m, d] = value.split('-');
  return `${d}.${m}.${y}`;
}

function makeId() {
  const d = new Date();
  const stamp = `${String(d.getFullYear()).slice(-2)}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `DNK-${stamp}-${rand}`;
}

/* ---------- Проверка и сборка заявки ---------- */

function parseItems(raw) {
  if (!Array.isArray(raw) || raw.length > 100) return [];
  const merged = new Map();
  raw.forEach((item) => {
    if (!item || typeof item !== 'object') return;
    const service = serviceById.get(typeof item.id === 'string' ? item.id : '');
    if (!service) return;
    const qty = Math.floor(Number(item.qty));
    if (!Number.isFinite(qty) || qty < 1) return;
    const prev = merged.get(service.id);
    const total = Math.min((prev ? prev.qty : 0) + Math.min(qty, 20), 20);
    merged.set(service.id, { service, qty: total });
  });
  return Array.from(merged.values());
}

function buildLead(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'bad_request' };
  if (body.consent !== true) return { error: 'consent_required' };

  const name = oneLine(body.name, 60);
  if (name.length < 2) return { error: 'name_required' };

  const phone = normalizePhone(body.phone);
  if (!/^7\d{10}$/.test(phone)) return { error: 'phone_invalid' };

  const car = oneLine(body.car, 80);
  const comment = cleanText(body.comment, 600);
  const dateRaw = oneLine(body.date, 10);
  if (dateRaw && !isValidDate(dateRaw)) return { error: 'date_invalid' };

  const base = {
    name,
    phone,
    phoneText: formatPhone(phone),
    car,
    comment,
    dateRaw,
    date: dateRaw ? fmtDate(dateRaw) : ''
  };

  if (body.type === 'booking') {
    /* Запись: одна услуга или две — только мойка, только полировка либо обе.
       Новый формат — services: [id, ...], старый одиночный service тоже принимаем. */
    const raw = Array.isArray(body.services) ? body.services : body.service != null ? [body.service] : [];
    if (raw.length < 1 || raw.length > 2) return { error: 'service_invalid' };
    const picked = [];
    const seenIds = new Set();
    const seenCats = new Set();
    for (const item of raw) {
      const service = serviceById.get(oneLine(item, 80));
      if (!service) return { error: 'service_invalid' };
      if (!bookingServiceIds.has(service.id)) return { error: 'service_not_allowed' };
      /* не больше одной услуги из каждой группы: мойка отдельно, полировка отдельно */
      if (seenIds.has(service.id) || seenCats.has(service.cat)) return { error: 'service_invalid' };
      seenIds.add(service.id);
      seenCats.add(service.cat);
      picked.push(service);
    }
    const time = oneLine(body.time, 5);
    if (!TIME_SLOTS.includes(time)) return { error: 'time_invalid' };
    if (!dateRaw) return { error: 'date_required' };
    const total = picked.reduce((sum, s) => sum + s.price, 0);
    return {
      lead: {
        kind: 'booking',
        ...base,
        services: picked,
        time,
        qty: picked.length,
        total,
        items: null
      }
    };
  }

  if (body.type === 'order') {
    const items = parseItems(body.items);
    if (!items.length) return { error: 'empty_cart' };
    const total = items.reduce((sum, it) => sum + it.service.price * it.qty, 0);
    const qty = items.reduce((sum, it) => sum + it.qty, 0);
    return {
      lead: {
        kind: 'order',
        ...base,
        service: null,
        time: '',
        items,
        qty,
        total
      }
    };
  }

  return { error: 'bad_type' };
}

/* ---------- Письмо ---------- */

const FONT = 'font-family:Arial,Helvetica,sans-serif;';

function leadSubject(lead, id) {
  if (lead.kind === 'order') {
    return `ДНК · Заказ № ${id} · ${lead.items.length} поз. · ${fmt(lead.total)} · ${lead.name}`;
  }
  return `ДНК · Запись на мойку или полировку № ${id} · ${lead.date} ${lead.time} · ${lead.name}`;
}

function leadText(lead, id) {
  const lines = [];
  if (lead.kind === 'order') {
    lines.push('Заявка с сайта ДНК — заказ услуг');
  } else {
    lines.push('Заявка с сайта ДНК — запись на мойку или полировку');
  }
  lines.push(`Номер: ${id}`, '');

  if (lead.kind === 'order') {
    lead.items.forEach((it) => {
      lines.push(
        `— ${it.service.name} × ${it.qty} — ${it.service.from ? 'от ' : ''}${fmt(it.service.price * it.qty)}`
      );
    });
    lines.push(`Предварительная сумма: ${fmt(lead.total)} (${lead.qty} ${servicesWord(lead.qty)})`, '');
  } else {
    const multi = lead.services.length > 1;
    if (multi) lines.push('Услуги:');
    lead.services.forEach((s) => {
      if (!multi) {
        lines.push(`Услуга: ${s.name} — ${s.from ? 'от ' : ''}${fmt(s.price)}`);
      } else {
        lines.push(`— ${s.cat === 'wash' ? 'Мойка' : 'Полировка'}: ${s.name} (${s.from ? 'от ' : ''}${fmt(s.price)})`);
      }
    });
    if (multi) {
      const anyFrom = lead.services.some((s) => s.from);
      lines.push(`Предварительная сумма: ${anyFrom ? 'от ' : ''}${fmt(lead.total)}`);
    }
    lines.push(`Дата: ${lead.date}`, `Время: ${lead.time}`, '');
  }

  lines.push(`Имя: ${lead.name}`, `Телефон: ${lead.phoneText}`);
  if (lead.car) lines.push(`Автомобиль: ${lead.car}`);
  if (lead.kind === 'order' && lead.date) lines.push(`Желаемая дата: ${lead.date}`);
  if (lead.comment) lines.push('', 'Комментарий:', lead.comment);
  lines.push('', 'Согласие на обработку персональных данных: получено.');
  lines.push(`Отправлено с сайта: ${new Date().toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' })} (МСК)`);
  return lines.join('\n');
}

function detailRows(lead) {
  const rows = [];
  rows.push(['Имя', esc(lead.name)]);
  rows.push([
    'Телефон',
    `<a href="tel:+${esc(lead.phone)}" style="color:#141618;text-decoration:none;">${esc(lead.phoneText)}</a>`
  ]);
  if (lead.car) rows.push(['Автомобиль', esc(lead.car)]);
  if (lead.kind === 'order' && lead.date) rows.push(['Желаемая дата', esc(lead.date)]);
  if (lead.comment) rows.push(['Комментарий', esc(lead.comment).replace(/\n/g, '<br>')]);

  return rows
    .map(
      ([label, value]) => `<tr>
        <td style="padding:10px 16px 10px 0;border-bottom:1px solid #ecece8;vertical-align:top;width:170px;color:#6b7074;font-size:12px;letter-spacing:1px;text-transform:uppercase;">${esc(label)}</td>
        <td style="padding:10px 0;border-bottom:1px solid #ecece8;vertical-align:top;color:#141618;font-size:15px;">${value}</td>
      </tr>`
    )
    .join('');
}

function orderTableHtml(lead) {
  const rows = lead.items
    .map(
      (it) => `<tr>
        <td style="padding:10px 12px 10px 0;border-bottom:1px solid #ecece8;color:#141618;font-size:14px;">${esc(it.service.name)}${it.service.from ? ' <span style="color:#6b7074;">(цена от)</span>' : ''}</td>
        <td align="center" style="padding:10px 8px;border-bottom:1px solid #ecece8;color:#141618;font-size:14px;white-space:nowrap;">${it.qty}</td>
        <td align="right" style="padding:10px 0 10px 12px;border-bottom:1px solid #ecece8;color:#141618;font-size:14px;white-space:nowrap;">${esc(fmt(it.service.price * it.qty))}</td>
      </tr>`
    )
    .join('');

  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;margin:0 0 18px;${FONT}">
    <tr>
      <th align="left" style="padding:0 12px 8px 0;border-bottom:1px solid #c9c9c4;color:#6b7074;font-size:12px;font-weight:normal;letter-spacing:1px;text-transform:uppercase;">Услуга</th>
      <th align="center" style="padding:0 8px 8px;border-bottom:1px solid #c9c9c4;color:#6b7074;font-size:12px;font-weight:normal;letter-spacing:1px;text-transform:uppercase;">Кол-во</th>
      <th align="right" style="padding:0 0 8px 12px;border-bottom:1px solid #c9c9c4;color:#6b7074;font-size:12px;font-weight:normal;letter-spacing:1px;text-transform:uppercase;">Сумма</th>
    </tr>
    ${rows}
    <tr>
      <td colspan="2" align="right" style="padding:14px 12px 0 0;color:#141618;font-size:15px;font-weight:bold;">Предварительно:</td>
      <td align="right" style="padding:14px 0 0 12px;color:#141618;font-size:16px;font-weight:bold;white-space:nowrap;">${esc(fmt(lead.total))}</td>
    </tr>
  </table>`;
}

function buildEmail(lead, id) {
  const subject = leadSubject(lead, id);
  const isOrder = lead.kind === 'order';
  const title = isOrder ? 'Заказ услуг' : 'Запись на мойку и полировку';
  const bookingSummary = () => {
    const parts = lead.services.map((s) => `${esc(s.name)} — ${s.from ? 'от ' : ''}${esc(fmt(s.price))}`).join('; ');
    if (lead.services.length === 1) return `${parts}. Дата: ${esc(lead.date)}, время: ${esc(lead.time)}.`;
    const anyFrom = lead.services.some((s) => s.from);
    return `${parts}. Предварительная сумма: ${anyFrom ? 'от ' : ''}${esc(fmt(lead.total))}. Дата: ${esc(lead.date)}, время: ${esc(lead.time)}.`;
  };
  const intro = isOrder
    ? `Новая заявка с сайта. Позиций: ${lead.items.length}, услуг: ${lead.qty}. Сумма предварительная — итог подтверждаем после осмотра.`
    : `Новая заявка на мойку или полировку. ${lead.services.length > 1 ? 'Услуги' : 'Услуга'}: ${bookingSummary()}`;

  const html = `<!DOCTYPE html>
<html lang="ru">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:24px 12px;background:#f2f2ef;${FONT}color:#141618;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;max-width:640px;background:#ffffff;border:1px solid #d5d5d0;text-align:left;">
          <tr>
            <td style="padding:20px 24px;border-bottom:1px solid #d5d5d0;color:#6b7074;font-size:11px;letter-spacing:2px;text-transform:uppercase;">ДНК · студия детейлинга · сайт</td>
          </tr>
          <tr>
            <td style="padding:24px;">
              <h1 style="margin:0 0 6px;font-size:24px;line-height:1.2;font-weight:bold;color:#141618;">${esc(title)}</h1>
              <p style="margin:0 0 18px;color:#6b7074;font-size:13px;letter-spacing:1px;">Заявка № ${esc(id)}</p>
              <p style="margin:0 0 20px;color:#3d4144;font-size:14px;line-height:1.55;">${intro}</p>
              ${isOrder ? orderTableHtml(lead) : ''}
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;${FONT}">
                ${detailRows(lead)}
              </table>
              <p style="margin:20px 0 0;color:#6b7074;font-size:12px;line-height:1.55;">Согласие на обработку персональных данных получено. Письмо сформировано автоматически сайтом студии «ДНК».</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return { subject, text: leadText(lead, id), html };
}

/* ---------- Ограничение частоты заявок ---------- */

const RATE_WINDOW = 10 * 60 * 1000;
const RATE_MAX = 15;
const rateBuckets = new Map();

function isRateLimited(ip) {
  const now = Date.now();
  const key = ip || 'unknown';
  let stamps = (rateBuckets.get(key) || []).filter((t) => now - t < RATE_WINDOW);
  if (stamps.length >= RATE_MAX) {
    rateBuckets.set(key, stamps);
    return true;
  }
  stamps.push(now);
  rateBuckets.set(key, stamps);

  if (rateBuckets.size > 2000) {
    rateBuckets.forEach((arr, k) => {
      if (!arr.some((t) => now - t < RATE_WINDOW)) rateBuckets.delete(k);
    });
  }
  return false;
}

/* ---------- Приложение ---------- */

const app = express();
app.disable('x-powered-by');
if (process.env.TRUST_PROXY === '1') app.set('trust proxy', 1);

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

app.use(express.json({ limit: '50kb' }));

/* Статика: только папка assets, без листинга каталогов */
app.use(
  '/assets',
  express.static(path.join(ROOT, 'assets'), {
    index: false,
    redirect: false,
    dotfiles: 'ignore',
    fallthrough: true
  })
);

/* Страницы: только HTML-файлы сайта */
const PAGES = ['index', 'prices', 'cart', 'booking', 'privacy'];
const sendPage = (name) => (req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(ROOT, `${name}.html`));
};
PAGES.forEach((name) => app.get(`/${name}.html`, sendPage(name)));
app.get('/', sendPage('index'));
app.get('/favicon.ico', (req, res) => res.sendFile(path.join(ROOT, 'assets', 'img', 'favicon.png')));

/* Приём заявок */
app.post('/api/order', async (req, res) => {
  if (isRateLimited(req.ip)) {
    return res.status(429).json({ ok: false, error: 'rate_limited' });
  }

  const built = buildLead(req.body);
  if (!built.lead) {
    return res.status(400).json({ ok: false, error: built.error });
  }

  if (!transporter) {
    return res.status(503).json({ ok: false, error: 'mail_not_configured' });
  }

  const lead = built.lead;
  const id = makeId();
  const mail = buildEmail(lead, id);

  try {
    await transporter.sendMail({
      from: { name: 'Сайт ДНК', address: mailConfig.from },
      to: mailConfig.orderEmail,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
      headers: { 'X-DNK-Lead': id }
    });
  } catch (err) {
    console.error(`[${id}] Не удалось отправить письмо: ${err.message}`);
    return res.status(502).json({ ok: false, error: 'send_failed' });
  }

  console.log(
    `[${id}] Заявка отправлена: ${lead.kind === 'order' ? `заказ, ${lead.items.length} поз., ${fmt(lead.total)}` : `запись, ${lead.services.map((s) => s.id).join(' + ')}, ${lead.date} ${lead.time}`}`
  );
  return res.json({ ok: true, id });
});

/* 404 */
app.use((req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ ok: false, error: 'not_found' });
  }
  return res.status(404).type('text/plain; charset=utf-8').send('404 — страница не найдена');
});

/* Ошибки */
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);

  const isApi = req.path.startsWith('/api/');
  if (err && err.type === 'entity.too.large') {
    return isApi
      ? res.status(413).json({ ok: false, error: 'too_large' })
      : res.status(413).type('text/plain; charset=utf-8').send('413 — слишком большой запрос');
  }
  if (err && err.type === 'entity.parse.failed') {
    return isApi
      ? res.status(400).json({ ok: false, error: 'bad_json' })
      : res.status(400).type('text/plain; charset=utf-8').send('400 — некорректный запрос');
  }

  console.error('Ошибка сервера:', err && err.message ? err.message : err);
  if (isApi) return res.status(500).json({ ok: false, error: 'server_error' });
  return res.status(500).type('text/plain; charset=utf-8').send('500 — ошибка сервера');
});

/* ---------- Запуск ---------- */

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Сайт ДНК запущен: http://localhost:${PORT}`);
    if (!transporter) {
      console.log('Почта не настроена: заполните ORDER_EMAIL и SMTP_* в .env. Пока форма предлагает отправить заявку в WhatsApp.');
    } else {
      console.log(`Заявки уходят на ${mailConfig.orderEmail} через ${mailConfig.host}:${mailConfig.port}.`);
    }
  });
}

module.exports = { app, buildLead, buildEmail, makeId };
