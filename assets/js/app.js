/* ==========================================================================
   ДНК — логика сайта: услуги, прайс, корзина, галерея, отзывы, заявки.
   Данные берутся из assets/js/data.js (window.DNA).
   ========================================================================== */
(() => {
  'use strict';

  const DATA = window.DNA;
  if (!DATA || !Array.isArray(DATA.services)) return;

  const services = DATA.services.slice();
  const byId = new Map(services.map((s) => [s.id, s]));
  const MAX_QTY = 20;
  const CART_KEY = 'dnk-cart-v1';
  const REDUCED = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const PHONE_WA = DATA.phone.raw.replace(/\D/g, '');
  const BOOKING_GROUPS = Array.isArray(DATA.bookingGroups) ? DATA.bookingGroups : [];
  const BOOKING_IDS = new Set(BOOKING_GROUPS.reduce((ids, g) => ids.concat(Array.isArray(g.items) ? g.items : []), []));

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  /* ---------- Утилиты ---------- */

  const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (value) => String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ESC_MAP[ch]);
  const fmt = (value) => `${Math.round(Number(value) || 0).toLocaleString('ru-RU')} ₽`;

  function plural(n, forms) {
    const n10 = n % 10;
    const n100 = n % 100;
    if (n10 === 1 && n100 !== 11) return forms[0];
    if (n10 >= 2 && n10 <= 4 && (n100 < 10 || n100 >= 20)) return forms[1];
    return forms[2];
  }
  const servicesWord = (n) => plural(n, ['услуга', 'услуги', 'услуг']);
  const servicesLabel = (n) => `${n} ${servicesWord(n)}`;
  const positionsWord = (n) => plural(n, ['позиция', 'позиции', 'позиций']);

  function todayISO() {
    const d = new Date();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${d.getFullYear()}-${m}-${day}`;
  }

  function fmtDate(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso == null ? '' : iso));
    return m ? `${m[3]}.${m[2]}.${m[1]}` : String(iso == null ? '' : iso);
  }

  /* ---------- Иконки (только SVG, без эмодзи) ---------- */

  const svg = (body, size = 16) =>
    `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

  const ICON_ARROW = svg('<path d="M4 12h15M13 6l6 6-6 6"/>', 18);
  const ICON_PLUS = svg('<path d="M12 5v14M5 12h14"/>', 14);
  const ICON_MINUS = svg('<path d="M5 12h14"/>', 14);
  const ICON_TRASH = svg('<path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l.8 12.5h9.4L17.5 7M10 11v5.5M14 11v5.5"/>', 16);
  const ICON_CHECK = svg('<path d="M5 12.5l4.2 4.2L19 7"/>', 24);
  const ICON_STAR = '<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" aria-hidden="true"><path d="M12 2.6l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.5 6.1 20.6l1.2-6.5L2.5 9.5l6.6-.9z"/></svg>';

  /* ---------- Телефон ---------- */

  function normalizePhone(value) {
    let d = String(value == null ? '' : value).replace(/\D/g, '');
    if (d.length === 11 && d[0] === '8') d = `7${d.slice(1)}`;
    if (d.length === 10 && d[0] === '9') d = `7${d}`;
    return d;
  }

  function isValidPhone(value) {
    return /^7\d{10}$/.test(normalizePhone(value));
  }

  function formatPhone(value) {
    let d = String(value == null ? '' : value).replace(/\D/g, '');
    if (!d) return '';
    if (d[0] === '8') d = `7${d.slice(1)}`;
    if (d[0] === '9') d = `7${d}`;
    if (d[0] !== '7') return String(value).trim();
    d = d.slice(0, 11);
    let out = '+7';
    if (d.length > 1) out += ` ${d.slice(1, 4)}`;
    if (d.length > 4) out += ` ${d.slice(4, 7)}`;
    if (d.length > 7) out += `-${d.slice(7, 9)}`;
    if (d.length > 9) out += `-${d.slice(9, 11)}`;
    return out;
  }

  function bindPhone(input) {
    input.addEventListener('input', (event) => {
      const type = event.inputType || '';
      if (type.indexOf('delete') === 0) return;
      input.value = formatPhone(input.value);
    });
    input.addEventListener('blur', () => {
      if (input.value.trim()) input.value = formatPhone(input.value);
    });
  }

  /* ---------- Тосты ---------- */

  let toastTimer = 0;

  function toast(message, linkHref, linkText) {
    const el = $('[data-toast]');
    if (!el) return;
    el.innerHTML = esc(message) + (linkHref ? ` <a href="${esc(linkHref)}">${esc(linkText || 'Открыть')}</a>` : '');
    el.hidden = false;
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => { el.hidden = true; }, 3400);
  }

  /* ---------- Мобильное меню ---------- */

  function initNav() {
    const burger = $('[data-burger]');
    const nav = $('#nav');
    if (!burger || !nav) return;

    const setOpen = (open) => {
      document.body.classList.toggle('nav-open', open);
      burger.setAttribute('aria-expanded', String(open));
      burger.setAttribute('aria-label', open ? 'Закрыть меню' : 'Открыть меню');
    };

    burger.addEventListener('click', () => {
      setOpen(!document.body.classList.contains('nav-open'));
    });

    nav.addEventListener('click', (event) => {
      if (event.target.closest('a')) setOpen(false);
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && document.body.classList.contains('nav-open')) {
        setOpen(false);
        burger.focus();
      }
    });

    window.addEventListener('resize', () => {
      if (window.innerWidth > 860) setOpen(false);
    });
  }

  /* ---------- Корзина: состояние ---------- */

  let cart = readCart();

  function readCart() {
    const out = {};
    try {
      const raw = JSON.parse(window.localStorage.getItem(CART_KEY) || '{}');
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
      Object.keys(raw).forEach((id) => {
        const qty = Math.floor(Number(raw[id]));
        if (byId.has(id) && qty > 0) out[id] = Math.min(qty, MAX_QTY);
      });
    } catch (err) {
      return {};
    }
    return out;
  }

  function writeCart() {
    try {
      window.localStorage.setItem(CART_KEY, JSON.stringify(cart));
    } catch (err) {
      /* localStorage недоступен — корзина живёт до перезагрузки */
    }
  }

  function cartEntries() {
    return Object.keys(cart)
      .filter((id) => byId.has(id) && cart[id] > 0)
      .map((id) => ({ service: byId.get(id), qty: cart[id] }));
  }

  function cartStats() {
    let lines = 0;
    let qty = 0;
    let total = 0;
    cartEntries().forEach(({ service, qty: n }) => {
      lines += 1;
      qty += n;
      total += service.price * n;
    });
    return { lines, qty, total };
  }

  function addToCart(id) {
    const service = byId.get(id);
    if (!service) return;
    const current = cart[id] || 0;
    if (current >= MAX_QTY) {
      toast(`Максимум ${MAX_QTY} услуг в одной позиции`);
      return;
    }
    cart[id] = current + 1;
    writeCart();
    updateCartUI();
    toast(`Добавлено: ${service.name}`, 'cart.html', 'Перейти в корзину');
  }

  function changeQty(id, delta) {
    const service = byId.get(id);
    if (!service) return;
    const next = (cart[id] || 0) + delta;
    if (next <= 0) delete cart[id];
    else cart[id] = Math.min(next, MAX_QTY);
    writeCart();
    updateCartUI();
  }

  function removeFromCart(id) {
    const service = byId.get(id);
    delete cart[id];
    writeCart();
    updateCartUI();
    if (service) toast(`Удалено: ${service.name}`);
  }

  function updateHeader(stats) {
    $$('[data-cart-count]').forEach((el) => {
      el.textContent = stats.qty > 99 ? '99+' : String(stats.qty);
      el.hidden = stats.qty === 0;
    });
    $$('.hdr__cart').forEach((el) => {
      el.setAttribute('aria-label', stats.qty > 0 ? `Корзина, ${servicesLabel(stats.qty)}` : 'Корзина пуста');
    });
  }

  function syncBottomOffsets() {
    const bar = $('[data-cart-bar]');
    const barH = bar && !bar.hidden ? Math.round(bar.getBoundingClientRect().height) : 0;
    const banner = $('[data-cookie-banner]');
    const bannerOn = !!(banner && !banner.hidden);
    const bannerH = bannerOn ? Math.ceil(banner.getBoundingClientRect().height) : 0;
    const root = document.documentElement.style;
    root.setProperty('--cart-bar-h', `${barH}px`);
    root.setProperty('--cookie-h', `${bannerH}px`);
    document.body.classList.toggle('has-cookie-banner', bannerOn);
  }

  function updateCartBar(stats) {
    const bar = $('[data-cart-bar]');
    if (!bar) return;
    bar.hidden = stats.qty === 0;
    document.body.classList.toggle('has-cart-bar', stats.qty > 0);
    const count = $('[data-cart-bar-count]', bar);
    const sum = $('[data-cart-bar-sum]', bar);
    if (count) count.textContent = servicesLabel(stats.qty);
    if (sum) sum.textContent = fmt(stats.total);
    syncBottomOffsets();
  }

  function updateCartUI() {
    const stats = cartStats();
    updateHeader(stats);
    updateCartBar(stats);
    if ($('#cart-items')) renderCartPage();
  }

  /* ---------- Корзина: страница ---------- */

  function emptyCartHtml() {
    return `<div class="cart-empty">
      <p class="kicker mono">В корзине пусто</p>
      <h2>Пока ничего не выбрано</h2>
      <p>Откройте прайс-лист и добавьте нужные услуги — сумма посчитается автоматически. Заявку можно отправить с сайта или просто позвонить.</p>
      <a class="btn btn--solid" href="prices.html">Перейти к ценам ${ICON_ARROW}</a>
    </div>`;
  }

  function renderCartPage() {
    const host = $('#cart-items');
    if (!host) return;
    const layout = $('#cart-layout');
    const side = $('#cart-side');
    const checkout = $('#checkout');
    const entries = cartEntries();
    const stats = cartStats();

    if (!entries.length) {
      if (side) side.hidden = true;
      if (checkout) checkout.hidden = true;
      if (layout) layout.classList.add('is-empty');
      host.innerHTML = emptyCartHtml();
      return;
    }

    if (layout) layout.classList.remove('is-empty');
    if (side) side.hidden = false;
    if (checkout) checkout.hidden = false;

    host.innerHTML = entries.map(({ service: s, qty }) => {
      const cat = DATA.catNames[s.cat] || '';
      return `<article class="cart-item">
        <div class="cart-item__main">
          <span class="cart-item__cat mono">${esc(cat)}</span>
          <h3 class="cart-item__name">${esc(s.name)}</h3>
          <p class="cart-item__desc">${esc(s.desc)}</p>
        </div>
        <div class="qty" role="group" aria-label="Количество: ${esc(s.name)}">
          <button class="qty__btn" type="button" data-qty-minus="${esc(s.id)}" aria-label="Уменьшить количество"${qty <= 1 ? ' disabled' : ''}>${ICON_MINUS}</button>
          <span class="qty__val" aria-live="polite">${qty}</span>
          <button class="qty__btn" type="button" data-qty-plus="${esc(s.id)}" aria-label="Увеличить количество"${qty >= MAX_QTY ? ' disabled' : ''}>${ICON_PLUS}</button>
        </div>
        <span class="cart-item__sum">${fmt(s.price * qty)}</span>
        <button class="icon-btn" type="button" data-remove="${esc(s.id)}" aria-label="Удалить из корзины: ${esc(s.name)}">${ICON_TRASH}</button>
      </article>`;
    }).join('');

    const set = (sel, text) => {
      const el = $(sel);
      if (el) el.textContent = text;
    };
    set('[data-cart-lines]', String(stats.lines));
    set('[data-cart-qty]', String(stats.qty));
    set('[data-cart-total]', fmt(stats.total));
  }

  /* ---------- Формы: общие помощники ---------- */

  function markInvalid(control, invalid) {
    if (!control) return;
    const wrap = control.closest('.field') || control.closest('.check');
    if (wrap) wrap.classList.toggle('is-invalid', invalid);
    if (invalid) control.setAttribute('aria-invalid', 'true');
    else control.removeAttribute('aria-invalid');
  }

  function showFormMessage(form, html, kind, source) {
    const box = $('[data-form-msg]', form);
    if (!box) return;
    box.innerHTML = html;
    box.classList.toggle('is-ok', kind === 'ok');
    box.dataset.kind = source || kind || '';
    box.hidden = false;
  }

  function hideFormMessage(form) {
    const box = $('[data-form-msg]', form);
    if (!box) return;
    box.hidden = true;
    box.innerHTML = '';
    box.classList.remove('is-ok');
    delete box.dataset.kind;
  }

  function bindLiveClean(form) {
    const clean = (event) => {
      const target = event.target;
      if (!(target instanceof Element) || !target.matches('input, select, textarea')) return;
      markInvalid(target, false);
      const box = $('[data-form-msg]', form);
      if (box && box.dataset.kind === 'validation' && !form.querySelector('.is-invalid')) {
        hideFormMessage(form);
      }
    };
    form.addEventListener('input', clean);
    form.addEventListener('change', clean);
  }

  function focusFirstInvalid(form, errors) {
    const first = errors && errors[0];
    if (!first) return;
    const target = first.closest('.field') || first.closest('.check') || first;
    try {
      first.focus({ preventScroll: true });
      target.scrollIntoView({ behavior: REDUCED ? 'auto' : 'smooth', block: 'center' });
    } catch (err) {
      first.focus();
    }
  }

  async function submitLead(payload, form) {
    const btn = form.querySelector('button[type="submit"]');
    const prev = btn ? btn.innerHTML : '';
    if (btn) {
      btn.disabled = true;
      btn.setAttribute('aria-busy', 'true');
      btn.textContent = 'Отправляем…';
    }

    let result = { ok: false, reason: 'network' };
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? window.setTimeout(() => controller.abort(), 15000) : 0;

    try {
      if (window.location.protocol === 'file:') throw new Error('file');
      const res = await fetch('/api/order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(payload),
        signal: controller ? controller.signal : undefined
      });
      let data = null;
      try { data = await res.json(); } catch (err) { data = null; }
      if (res.ok && data && data.ok) result = { ok: true, data };
      else if (res.status === 503 && data && data.error === 'mail_not_configured') result = { ok: false, reason: 'not_configured' };
      else if (res.status === 502 && data && data.error === 'send_failed') result = { ok: false, reason: 'send_failed' };
      else if (res.status === 429) result = { ok: false, reason: 'rate_limited' };
      else result = { ok: false, reason: 'error' };
    } catch (err) {
      result = { ok: false, reason: window.location.protocol === 'file:' ? 'file' : 'network' };
    } finally {
      window.clearTimeout(timer);
      if (btn) {
        btn.disabled = false;
        btn.removeAttribute('aria-busy');
        btn.innerHTML = prev;
      }
    }
    return result;
  }

  function waLink(text) {
    return `https://wa.me/${PHONE_WA}?text=${encodeURIComponent(text)}`;
  }

  function failureHtml(reason, text) {
    const link = waLink(text);
    let lead = 'Не удалось отправить заявку с сайта.';
    if (reason === 'not_configured') lead = 'Отправка заявок на почту с сайта ещё не подключена.';
    else if (reason === 'rate_limited') lead = 'Слишком много заявок подряд — сервер временно их не принимает.';
    else if (reason === 'send_failed') lead = 'Почтовый сервер не принял заявку.';
    else if (reason === 'file') lead = 'Сайт открыт как файл, поэтому отправка с сервера недоступна.';
    return `${lead} <a href="${esc(link)}" target="_blank" rel="noopener">Отправьте заявку в WhatsApp</a> — текст уже готов — или <a href="tel:${esc(DATA.phone.raw)}">позвоните: ${esc(DATA.phone.text)}</a>.`;
  }

  /* ---------- Главная: услуги, галерея, отзывы ---------- */

  function renderHomeServices() {
    const host = $('#home-services');
    if (!host || !Array.isArray(DATA.featured)) return;
    host.innerHTML = DATA.featured.map((id, index) => {
      const s = byId.get(id);
      if (!s) return '';
      const cat = DATA.catNames[s.cat] || '';
      return `<article class="svc">
        <div class="svc__top">
          <span class="svc__idx mono">${String(index + 1).padStart(2, '0')}</span>
          <span class="svc__tag mono">${esc(cat)}</span>
        </div>
        <h3>${esc(s.name)}</h3>
        <p>${esc(s.desc)}</p>
        <div class="svc__foot">
          <span class="svc__price">${s.from ? '<small>от</small>' : ''}${fmt(s.price)}</span>
          <button class="btn btn--sm" type="button" data-add="${esc(s.id)}" aria-label="Добавить в корзину: ${esc(s.name)}">В корзину ${ICON_PLUS}</button>
        </div>
      </article>`;
    }).join('');
  }

  function renderGallery() {
    const host = $('#gallery-grid');
    if (!host || !Array.isArray(DATA.gallery)) return;
    host.innerHTML = DATA.gallery.map((item) => {
      const cls = item.cls ? ` ${esc(item.cls)}` : '';
      const caption = String(item.caption || '').replace(/(\d) (?=\d)/g, '$1\u00A0').replace(/(\d) ₽/g, '$1\u00A0₽');
      return `<button class="gallery__item${cls}" type="button" data-lightbox-open data-src="${esc(item.src)}" data-cap="${esc(caption)}" aria-label="Открыть фото: ${esc(caption)}">
        <img src="${esc(item.src)}" alt="${esc(caption)}" loading="lazy" decoding="async">
        <span class="gallery__cap">${esc(caption)}</span>
      </button>`;
    }).join('');
  }

  function renderReviews() {
    const host = $('#reviews-grid');
    if (!host || !Array.isArray(DATA.reviews)) return;
    host.innerHTML = DATA.reviews.map((review) => {
      const photos = Array.isArray(review.photos) ? review.photos : [];
      const media = photos.map((p) => `<button class="rev__ph" type="button" data-lightbox-open data-src="${esc(p.src)}" data-cap="${esc(p.alt)}" aria-label="Открыть фото: ${esc(p.alt)}">
          <img src="${esc(p.src)}" alt="${esc(p.alt)}" loading="lazy" decoding="async">
          ${p.label ? `<span class="rev__label">${esc(p.label)}</span>` : ''}
        </button>`).join('');
      const stars = Array.from({ length: 5 }, () => ICON_STAR).join('');
      return `<article class="rev">
        ${photos.length ? `<div class="rev__media${photos.length > 1 ? ' rev__media--pair' : ''}">${media}</div>` : ''}
        <div class="rev__body">
          <div class="rev__meta">
            <div class="rev__stars" role="img" aria-label="Оценка ${Number(review.rating) || 5} из 5">${stars}</div>
            <span class="rev__date mono">${esc(review.date)}</span>
          </div>
          <p class="rev__text">${esc(review.text)}</p>
          <div class="rev__name">
            <strong>${esc(review.name)}</strong>
            <span class="rev__src">${esc(review.source)}</span>
          </div>
        </div>
      </article>`;
    }).join('');
  }

  /* ---------- Просмотр фото ---------- */

  function initLightbox() {
    const lb = $('[data-lightbox]');
    if (!lb) return;
    const img = $('[data-lightbox-img]', lb);
    const cap = $('[data-lightbox-cap]', lb);
    if (!img) return;

    $('[data-lightbox-close]', lb)?.addEventListener('click', () => lb.close());
    lb.addEventListener('click', (event) => {
      if (event.target === lb) lb.close();
    });
  }

  function openLightbox(trigger) {
    const lb = $('[data-lightbox]');
    if (!lb) return;
    const img = $('[data-lightbox-img]', lb);
    const cap = $('[data-lightbox-cap]', lb);
    const src = trigger.getAttribute('data-src');
    if (!img || !src) return;
    const caption = trigger.getAttribute('data-cap') || '';
    img.src = src;
    img.alt = caption;
    if (cap) cap.textContent = caption;
    if (typeof lb.showModal === 'function') {
      if (!lb.open) lb.showModal();
    } else {
      lb.setAttribute('open', '');
    }
  }

  /* ---------- Прайс-лист ---------- */

  function priceRowHtml(s) {
    return `<div class="price-row">
      <div class="price-row__main">
        <h3>${esc(s.name)}</h3>
        <p>${esc(s.desc)}</p>
      </div>
      <div class="price-row__price">${s.from ? '<small>от</small>' : ''}${fmt(s.price)}</div>
      <div class="price-row__add">
        <button class="btn btn--sm" type="button" data-add="${esc(s.id)}" aria-label="Добавить в корзину: ${esc(s.name)}">В корзину ${ICON_PLUS}</button>
      </div>
    </div>`;
  }

  function initPrices() {
    const filters = $('#price-filters');
    const list = $('#price-list');
    if (!filters || !list) return;

    let activeCat = 'all';

    filters.innerHTML = DATA.categories.map((c) => {
      const count = c.id === 'all' ? services.length : services.filter((s) => s.cat === c.id).length;
      const active = c.id === activeCat;
      return `<button class="chip${active ? ' is-active' : ''}" type="button" data-cat="${esc(c.id)}" aria-pressed="${active}">${esc(c.name)}<span class="chip__count">${count}</span></button>`;
    }).join('');

    const renderList = () => {
      list.innerHTML = DATA.categories
        .filter((c) => c.id !== 'all')
        .map((c) => {
          if (activeCat !== 'all' && activeCat !== c.id) return '';
          const items = services.filter((s) => s.cat === c.id);
          if (!items.length) return '';
          return `<section class="price-group" aria-labelledby="pg-${esc(c.id)}">
            <div class="price-group__head">
              <h2 id="pg-${esc(c.id)}">${esc(c.name)}</h2>
              <span class="price-group__count mono">${items.length} ${positionsWord(items.length)}</span>
            </div>
            ${items.map(priceRowHtml).join('')}
          </section>`;
        })
        .join('');
    };

    filters.addEventListener('click', (event) => {
      const chip = event.target.closest('.chip');
      if (!chip) return;
      const next = chip.dataset.cat || 'all';
      if (next === activeCat) return;
      activeCat = next;
      $$('.chip', filters).forEach((el) => {
        const on = el.dataset.cat === activeCat;
        el.classList.toggle('is-active', on);
        el.setAttribute('aria-pressed', String(on));
      });
      renderList();
    });

    renderList();
  }

  /* ---------- Cookie: плашка согласия ---------- */

  const COOKIE_KEY = 'dnk-cookie-v1';
  const COOKIE_NAME = 'dnk_cookie_ok';

  function hasCookieConsent() {
    try {
      if (window.localStorage.getItem(COOKIE_KEY) === '1') return true;
    } catch (err) { /* localStorage недоступен — проверим cookie */ }
    return (`; ${document.cookie};`).indexOf(`; ${COOKIE_NAME}=1;`) !== -1;
  }

  function setCookieConsent(accepted) {
    try {
      if (accepted) window.localStorage.setItem(COOKIE_KEY, '1');
      else window.localStorage.removeItem(COOKIE_KEY);
    } catch (err) { /* остаётся cookie */ }
    const secure = window.location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = accepted
      ? `${COOKIE_NAME}=1; Max-Age=31536000; Path=/; SameSite=Lax${secure}`
      : `${COOKIE_NAME}=; Max-Age=0; Path=/; SameSite=Lax${secure}`;
  }

  function showCookieBanner(show) {
    const banner = $('[data-cookie-banner]');
    if (!banner) return;
    banner.hidden = !show;
    syncBottomOffsets();
  }

  function initCookies() {
    const banner = $('[data-cookie-banner]');
    if (!banner) return;
    const accept = $('[data-cookie-accept]', banner);

    if (accept) {
      accept.addEventListener('click', () => {
        setCookieConsent(true);
        showCookieBanner(false);
      });
    }

    $$('[data-cookie-reset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        setCookieConsent(false);
        showCookieBanner(true);
        if (accept) accept.focus({ preventScroll: true });
      });
    });

    showCookieBanner(!hasCookieConsent());

    /* после загрузки шрифтов высота плашки может измениться — пересчитываем отступы */
    window.addEventListener('load', syncBottomOffsets);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(syncBottomOffsets, () => {});
  }

  /* ---------- Выпадающие списки услуг и времени ---------- */

  function serviceGroup(id) {
    return BOOKING_GROUPS.find((g) => Array.isArray(g.items) && g.items.includes(id)) || null;
  }

  /* Списки услуг по группам: «wash» — мойка, «polish» — полировка */
  function fillServiceSelects(form) {
    $$('[data-service-select]', form).forEach((select) => {
      if (select.dataset.ready === '1') return;
      const group = BOOKING_GROUPS.find((g) => g.id === select.dataset.serviceSelect);
      const items = (group && Array.isArray(group.items) ? group.items : []).map((id) => byId.get(id)).filter(Boolean);
      select.insertAdjacentHTML(
        'beforeend',
        items.map((s) => `<option value="${esc(s.id)}">${esc(s.name)} — ${s.from ? 'от ' : ''}${fmt(s.price)}</option>`).join('')
      );
      select.dataset.ready = '1';
    });

    let preset = '';
    try { preset = new URLSearchParams(window.location.search).get('service') || ''; } catch (err) { preset = ''; }
    if (preset && BOOKING_IDS.has(preset)) {
      const group = serviceGroup(preset);
      if (group) {
        const radio = form.querySelector(`input[name="kind"][value="${group.id}"]`);
        if (radio) radio.checked = true;
        const select = form.querySelector(`[data-service-select="${group.id}"]`);
        if (select) select.value = preset;
      }
    }
  }

  function bookingKind(form) {
    const radio = form.querySelector('input[name="kind"]:checked');
    return radio ? radio.value : 'wash';
  }

  /* Показываем списки услуг по выбору: только мойка, только полировка или оба */
  function syncBookingKind(form) {
    const kind = bookingKind(form);
    $$('[data-service-field]', form).forEach((field) => {
      const show = kind === 'both' || kind === field.dataset.serviceField;
      field.hidden = !show;
      if (!show) {
        const select = field.querySelector('select');
        if (select) markInvalid(select, false);
      }
    });
  }

  function fillTimeSelect(select) {
    if (!select || select.dataset.ready === '1') return;
    const times = Array.isArray(DATA.timeSlots) ? DATA.timeSlots : [];
    select.insertAdjacentHTML('beforeend', times.map((t) => `<option value="${esc(t)}">${esc(t)}</option>`).join(''));
    select.dataset.ready = '1';
  }

  /* ---------- Текст заявок для WhatsApp ---------- */

  function buildBookingText(p) {
    const ids = Array.isArray(p.services) ? p.services : [];
    const lines = ['Заявка на мойку или полировку — сайт ДНК'];
    ids.forEach((id) => {
      const s = byId.get(id);
      const group = serviceGroup(id);
      const prefix = ids.length > 1 && group ? `${group.name}: ` : 'Услуга: ';
      lines.push(`${prefix}${s ? s.name : id}${s ? ` (${s.from ? 'от ' : ''}${fmt(s.price)})` : ''}`);
    });
    lines.push(
      `Дата: ${fmtDate(p.date)}`,
      `Время: ${p.time}`,
      `Имя: ${p.name}`,
      `Телефон: ${p.phone}`
    );
    if (p.car) lines.push(`Автомобиль: ${p.car}`);
    if (p.comment) lines.push(`Комментарий: ${p.comment}`);
    return lines.join('\n');
  }

  function buildOrderText(p) {
    const lines = ['Заявка с сайта ДНК — заказ услуг'];
    let total = 0;
    let qty = 0;
    (p.items || []).forEach((item) => {
      const s = byId.get(item.id);
      if (!s) return;
      total += s.price * item.qty;
      qty += item.qty;
      lines.push(`${s.name} × ${item.qty} — ${s.from ? 'от ' : ''}${fmt(s.price * item.qty)}`);
    });
    lines.push(`Предварительная сумма: ${fmt(total)} (${servicesLabel(qty)})`);
    lines.push(`Имя: ${p.name}`);
    lines.push(`Телефон: ${p.phone}`);
    if (p.car) lines.push(`Автомобиль: ${p.car}`);
    if (p.date) lines.push(`Желаемая дата: ${fmtDate(p.date)}`);
    if (p.comment) lines.push(`Комментарий: ${p.comment}`);
    return lines.join('\n');
  }

  /* ---------- Запись на мойку и полировку ---------- */

  function validateBooking(form) {
    const c = form.elements;
    const errors = [];

    const check = (control, valid) => {
      markInvalid(control, !valid);
      if (!valid) errors.push(control);
      return valid;
    };

    const kind = bookingKind(form);
    const needGroups = kind === 'both' ? ['wash', 'polish'] : [kind];
    const picked = [];
    needGroups.forEach((gid) => {
      const select = form.querySelector(`[data-service-select="${gid}"]`);
      const group = BOOKING_GROUPS.find((g) => g.id === gid);
      const valid = !!(select && select.value && group && Array.isArray(group.items) && group.items.includes(select.value));
      check(select, valid);
      if (valid) picked.push(select.value);
    });

    check(c.date, !!(c.date.value && c.date.value >= todayISO()));
    check(c.time, !!(c.time.value && (DATA.timeSlots || []).includes(c.time.value)));

    const name = c.name.value.trim().replace(/\s+/g, ' ');
    check(c.name, name.length >= 2);

    const phoneOk = check(c.phone, isValidPhone(c.phone.value));
    check(c.consent, c.consent.checked);

    if (!errors.length) {
      const phone = formatPhone(c.phone.value);
      c.phone.value = phone;
      return {
        errors,
        payload: {
          type: 'booking',
          services: picked,
          date: c.date.value,
          time: c.time.value,
          name: name.slice(0, 60),
          phone,
          car: c.car.value.trim().slice(0, 80),
          comment: c.comment.value.trim().slice(0, 600),
          consent: true
        }
      };
    }

    /* чтобы телефон не ушёл с мусором, даже если ошибка в другом поле */
    if (phoneOk) c.phone.value = formatPhone(c.phone.value);
    return { errors, payload: null };
  }

  function bookingDoneHtml(id, payload) {
    const waText = `${buildBookingText(payload)}\nНомер заявки: ${id}`;
    return `<div class="done">
      <span class="done__icon" aria-hidden="true">${ICON_CHECK}</span>
      <p class="kicker mono">Заявка № ${esc(id)}</p>
      <h2>Заявка принята</h2>
      <p>Свяжемся с вами в рабочие часы студии (ежедневно 09:30–20:00), чтобы подтвердить время и стоимость. Если удобнее — позвоните или напишите в WhatsApp: текст заявки уже готов.</p>
      <div class="done__actions">
        <a class="btn btn--solid" href="tel:${esc(DATA.phone.raw)}">Позвонить ${esc(DATA.phone.text)}</a>
        <a class="btn" href="${esc(waLink(waText))}" target="_blank" rel="noopener">Написать в WhatsApp</a>
      </div>
    </div>`;
  }

  function initBookingForms() {
    $$('.js-booking-form').forEach((form) => {
      if (form.dataset.bound === '1') return;
      form.dataset.bound = '1';

      if (form.elements.date) form.elements.date.min = todayISO();
      fillServiceSelects(form);
      fillTimeSelect(form.querySelector('[data-time-select]'));
      syncBookingKind(form);
      $$('input[name="kind"]', form).forEach((radio) => {
        radio.addEventListener('change', () => syncBookingKind(form));
      });
      bindLiveClean(form);

      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (form.dataset.sending === '1') return;

        const { errors, payload } = validateBooking(form);
        if (errors.length) {
          showFormMessage(form, 'Проверьте выделенные поля: что нужно (мойка, полировка или и то и другое), дата, время, имя, телефон и согласие обязательны. Дата не может быть в прошлом.', 'error', 'validation');
          focusFirstInvalid(form, errors);
          return;
        }

        form.dataset.sending = '1';
        hideFormMessage(form);
        const result = await submitLead(payload, form);
        form.dataset.sending = '0';

        if (result.ok) {
          const id = result.data && result.data.id ? result.data.id : '—';
          const html = bookingDoneHtml(id, payload);
          const panel = form.closest('.panel');
          if (panel) panel.outerHTML = html;
          else form.outerHTML = html;
        } else {
          showFormMessage(form, failureHtml(result.reason, buildBookingText(payload)), 'error', 'send');
        }
      });
    });
  }

  /* ---------- Оформление заказа из корзины ---------- */

  function validateOrder(form) {
    const c = form.elements;
    const errors = [];

    const check = (control, valid) => {
      markInvalid(control, !valid);
      if (!valid) errors.push(control);
      return valid;
    };

    const name = c.name.value.trim().replace(/\s+/g, ' ');
    check(c.name, name.length >= 2);

    const phoneOk = check(c.phone, isValidPhone(c.phone.value));
    const dateOk = !c.date.value || c.date.value >= todayISO();
    check(c.date, dateOk);
    check(c.consent, c.consent.checked);

    if (!errors.length) {
      const phone = formatPhone(c.phone.value);
      c.phone.value = phone;
      return {
        errors,
        payload: {
          type: 'order',
          items: Object.keys(cart).map((id) => ({ id, qty: cart[id] })),
          name: name.slice(0, 60),
          phone,
          car: c.car.value.trim().slice(0, 80),
          date: c.date.value || '',
          comment: c.comment.value.trim().slice(0, 600),
          consent: true
        }
      };
    }

    if (phoneOk) c.phone.value = formatPhone(c.phone.value);
    return { errors, payload: null };
  }

  function orderDoneHtml(id) {
    return `<div class="done">
      <span class="done__icon" aria-hidden="true">${ICON_CHECK}</span>
      <p class="kicker mono">Заказ № ${esc(id)}</p>
      <h2>Заявка отправлена</h2>
      <p>Администратор получил состав услуг и свяжется с вами в рабочие часы студии (ежедневно 09:30–20:00), чтобы подтвердить дату, время и итоговую стоимость. Оплата — на месте, после работ.</p>
      <div class="done__actions">
        <a class="btn btn--solid" href="prices.html">Вернуться к ценам ${ICON_ARROW}</a>
        <a class="btn" href="tel:${esc(DATA.phone.raw)}">Позвонить ${esc(DATA.phone.text)}</a>
      </div>
    </div>`;
  }

  function finishOrder(id) {
    const statsBefore = cartStats();
    const prevTotal = statsBefore.total;
    cart = {};
    writeCart();
    const stats = cartStats();
    updateHeader(stats);
    updateCartBar(stats);

    const checkout = $('#checkout');
    if (checkout) checkout.hidden = true;

    const layout = $('#cart-layout');
    if (layout) {
      layout.classList.add('is-empty');
      layout.innerHTML = orderDoneHtml(id);
      try {
        layout.scrollIntoView({ behavior: REDUCED ? 'auto' : 'smooth', block: 'start' });
      } catch (err) { /* noop */ }
    }
    toast(`Заявка № ${id} отправлена · ${fmt(prevTotal)}`);
  }

  function initOrderForm() {
    const form = $('.js-order-form');
    if (!form) return;

    if (form.elements.date) form.elements.date.min = todayISO();
    bindLiveClean(form);

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (form.dataset.sending === '1') return;

      if (!cartEntries().length) {
        showFormMessage(form, 'Корзина пуста. Добавьте услуги из <a href="prices.html">прайс-листа</a> и попробуйте снова.', 'error', 'send');
        return;
      }

      const { errors, payload } = validateOrder(form);
      if (errors.length) {
        showFormMessage(form, 'Проверьте выделенные поля: имя, телефон и согласие обязательны. Дата не может быть в прошлом.', 'error', 'validation');
        focusFirstInvalid(form, errors);
        return;
      }

      form.dataset.sending = '1';
      hideFormMessage(form);
      const result = await submitLead(payload, form);
      form.dataset.sending = '0';

      if (result.ok) {
        finishOrder(result.data && result.data.id ? result.data.id : '—');
      } else {
        showFormMessage(form, failureHtml(result.reason, buildOrderText(payload)), 'error', 'send');
      }
    });
  }

  /* ---------- Глобальные обработчики ---------- */

  function initGlobalEvents() {
    document.addEventListener('click', (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;

      const addBtn = target.closest('[data-add]');
      if (addBtn) {
        addToCart(addBtn.dataset.add);
        return;
      }

      const plus = target.closest('[data-qty-plus]');
      if (plus) {
        const id = plus.dataset.qtyPlus;
        changeQty(id, 1);
        const next = document.querySelector(`[data-qty-plus="${id}"]`);
        if (next) next.focus({ preventScroll: true });
        return;
      }

      const minus = target.closest('[data-qty-minus]');
      if (minus) {
        const id = minus.dataset.qtyMinus;
        changeQty(id, -1);
        const next = document.querySelector(`[data-qty-plus="${id}"]`) || document.querySelector(`[data-remove="${id}"]`);
        if (next) next.focus({ preventScroll: true });
        return;
      }

      const remove = target.closest('[data-remove]');
      if (remove) {
        const id = remove.dataset.remove;
        removeFromCart(id);
        const items = $('#cart-items');
        if (items) {
          const first = items.querySelector('.cart-item__name') || items.querySelector('a, button');
          if (first) {
            if (first.matches('a, button')) first.focus({ preventScroll: true });
            else {
              first.setAttribute('tabindex', '-1');
              first.focus({ preventScroll: true });
            }
          }
        }
        return;
      }

      const zoom = target.closest('[data-lightbox-open]');
      if (zoom) {
        openLightbox(zoom);
      }
    });

    window.addEventListener('storage', (event) => {
      if (event.key !== CART_KEY && event.key !== null) return;
      cart = readCart();
      if ($('#cart-layout')) window.location.reload();
      else updateCartUI();
    });

    let barRaf = 0;
    window.addEventListener('resize', () => {
      if (barRaf) return;
      barRaf = window.requestAnimationFrame(() => {
        barRaf = 0;
        syncBottomOffsets();
      });
    });
  }

  /* ---------- Старт ---------- */

  function init() {
    initNav();
    initGlobalEvents();

    $$('input[data-phone]').forEach(bindPhone);

    renderHomeServices();
    renderGallery();
    renderReviews();
    initPrices();
    initLightbox();
    initBookingForms();
    initOrderForm();
    initCookies();

    updateCartUI();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
