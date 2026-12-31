const $ = (id) => document.getElementById(id);
let snapshot,
  profiles = [],
  columns = [],
  localMetrics = [];
let now = Date.now(),
  selectedProfile = null,
  resetTimer,
  fetching = false;
let brands = { products: {}, marks: {} };
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const zoneFormat = new Intl.DateTimeFormat('en-US', { timeZoneName: 'short' });
function zoneLabel(date = now) {
  if (/^America\/(?:Argentina\/|Buenos_Aires$)/.test(zone)) return 'ART';
  return zoneFormat.formatToParts(date).find((part) => part.type === 'timeZoneName').value;
}
const hours = new Intl.DateTimeFormat('en-US', {
  timeZone: zone,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const shortDay = new Intl.DateTimeFormat('en-US', {
  timeZone: zone,
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});
const digits = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
const ns = 'http://www.w3.org/2000/svg';

function el(tag, cls, copy) {
  const result = document.createElement(tag);
  if (cls) result.className = cls;
  if (copy !== undefined) result.textContent = copy;
  return result;
}
function svgEl(tag, attrs, copy) {
  const n = document.createElementNS(ns, tag);
  for (const [key, value] of Object.entries(attrs)) n.setAttribute(key, value);
  if (copy !== undefined) n.textContent = copy;
  return n;
}
function icon(name, css = 'icon') {
  const s = svgEl('svg', { class: css, 'aria-hidden': 'true' });
  s.append(svgEl('use', { href: '#i-' + name }));
  return s;
}

function providerFor(p) {
  const ids = p.producto === 'opencode' ? [p.plan, p.perfil] : [brands.products[p.producto] || p.producto];
  for (const raw of ids) {
    const id = String(raw || '')
      .trim()
      .toLowerCase();
    if (Object.hasOwn(brands.marks, id)) return id;
  }
  return null;
}
function badge(p, framed = true) {
  const id = providerFor(p);
  if (!id) return document.createDocumentFragment();
  const holder = el('span', framed ? 'vendor' : 'provider-inline');
  const isZai = brands.marks[id] === brands.marks.zai;
  holder.dataset.provider = isZai ? 'zai' : id;
  holder.setAttribute('aria-hidden', 'true');
  const mark = el('span', 'provider-logo');
  const position = (index) =>
    ((index % brands.columns) * 100) / (brands.columns - 1) +
    '% ' +
    (Math.floor(index / brands.columns) * 100) / (brands.rows - 1) +
    '%';
  mark.style.setProperty('--mark', position(brands.marks[id]));
  if (isZai) mark.style.setProperty('--night-mark', position(brands.marks['zai-dark']));
  holder.append(mark);
  return holder;
}
function nameOf(p) {
  if (p.compartida) return p.perfil === '.claude' ? p.compartida.nombre.replace(/^main/, 'Main') : p.compartida.nombre;
  if (p.producto === 'claude') return p.perfil.replace(/^\.claude-?/, '') || 'Main';
  if (p.producto === 'codex' && p.perfil === 'codex') return 'Codex';
  return p.perfil;
}
function productOf(p) {
  return (
    { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode', antigravity: 'Antigravity' }[p.producto] ||
    p.producto
  );
}
function byline(p) {
  return [productOf(p), p.planNombre || p.plan].filter(Boolean).join(' · ');
}
const profileKey = (p) => JSON.stringify([p.producto, p.perfil]);
function windowLabel(w) {
  if (w.alcance)
    return [w.alcance, w.grupo === 'weekly' ? 'weekly' : w.grupo === 'session' ? 'session' : '']
      .filter(Boolean)
      .join(' ');
  if (w.clave === 'session' || w.clave === 'five_hour') return 'Session';
  if (w.clave === 'weekly_all' || w.clave === 'seven_day') return 'Weekly';
  return w.nombre || w.clave;
}
const clock = (date) => hours.format(new Date(date));
const monthDay = new Intl.DateTimeFormat('en-US', { timeZone: zone, day: 'numeric', month: 'short' });
function day(date) {
  return shortDay.format(new Date(date));
}
function resetTime(date) {
  if (!Number.isFinite(Date.parse(date))) return 'Time unknown';
  return day(date) === day(now) ? clock(date) : day(date) + ' · ' + clock(date);
}
function interval(ms) {
  if (!Number.isFinite(ms)) return 'unknown';
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return seconds + ' s';
  const minutes = Math.floor(seconds / 60);
  return [minutes >= 60 ? Math.floor(minutes / 60) + ' h' : '', minutes % 60 ? (minutes % 60) + ' min' : '']
    .filter(Boolean)
    .join(' ');
}
function readingAge(ms) {
  return Number.isFinite(ms) ? 'Updated ' + interval(ms) + ' ago' : 'Update time unknown';
}
const free = (w) => Math.max(0, Math.min(100, 100 - w.porcentaje));
function age(p, w) {
  const stamp = w?.medidoEn || p.cuota.medidoEn;
  return stamp
    ? now - Date.parse(stamp)
    : Number.isFinite(p.cuota.edadSegundos)
      ? p.cuota.edadSegundos * 1000 + now - Date.parse(snapshot.generado)
      : NaN;
}
function current(w) {
  return w && !w.vencida && Number.isFinite(w.porcentaje) && (!w.reinicia || Date.parse(w.reinicia) > now);
}
const windowKey = (w) => JSON.stringify([w.clave, w.alcance || '']);
function windowsOf(p) {
  return p.cuota.estado === 'ok' ? (p.cuota.ventanas ?? p.cuota.mostrar ?? []) : [];
}
function quotaColumns(profiles) {
  const kinds = new Map();
  for (const p of profiles) {
    for (const w of windowsOf(p)) {
      const key = windowKey(w);
      if (!kinds.has(key)) {
        const label = w.alcance || windowLabel(w);
        const order =
          !w.alcance && (w.clave === 'session' || w.clave === 'five_hour')
            ? 0
            : !w.alcance && (w.clave === 'weekly_all' || w.clave === 'seven_day')
              ? 1
              : 2;
        kinds.set(key, { key, label, order, group: w.grupo, scoped: Boolean(w.alcance) });
      }
    }
  }
  return [...kinds.values()].sort((a, b) => a.order - b.order || a.label.localeCompare(b.label, 'en'));
}
const fullCount = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0, useGrouping: 'always' });
const staleAfter = 6 * 3600000;

const triggers = new WeakMap();
function controlKey(p, kind, w) {
  return JSON.stringify([profileKey(p), kind, w ? windowKey(w) : null]);
}
function findControl(key) {
  return key && Array.from(document.querySelectorAll('[data-control]')).find((b) => b.dataset.control === key);
}
function show(id) {
  const dialog = $(id);
  if (dialog.open) return;
  triggers.set(dialog, document.activeElement?.dataset.control);
  dialog.showModal();
  dialog.scrollTop = 0;
}
for (const d of document.querySelectorAll('dialog')) {
  d.addEventListener('close', () => {
    if (d.id === 'profile') selectedProfile = null;
    if (document.activeElement === document.body || document.activeElement?.tagName === 'DIALOG')
      (
        findControl(triggers.get(d)) ||
        (d.id === 'profile' && $('schedule').open ? $('schedule').querySelector('.close') : $('schedule-open'))
      )?.focus({ preventScroll: true });
  });
  d.querySelector('.close').addEventListener('click', () => d.close());
  d.addEventListener('click', (e) => {
    if (e.target !== d) return;
    const b = d.getBoundingClientRect();
    if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom) d.close();
  });
}
document.querySelectorAll('.icon').forEach((i) => i.setAttribute('aria-hidden', 'true'));

// Every tile represents one point of available quota. Geometry stays constant
// across accounts, windows, themes and viewport sizes.
function drawTiles(canvas, value) {
  const { width: w, height: h } = canvas.getBoundingClientRect();
  if (!w || !h) return;
  const ratio = Math.min(window.devicePixelRatio || 1, 3);
  const width = Math.round(w * ratio),
    height = Math.round(h * ratio);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const c = canvas.getContext('2d');
  if (!c) return;
  c.setTransform(ratio, 0, 0, ratio, 0, 0);
  c.clearRect(0, 0, w, h);
  const styles = getComputedStyle(canvas);
  const ink = (k) => styles.getPropertyValue(k).trim();
  const top = ink('--cell-top'),
    left = ink('--cell-left'),
    right = ink('--cell-right'),
    empty = ink('--empty-line');
  const u = Math.min((w - 3) / 20.6, (h - 3) / 10.1),
    v = u * 0.415,
    z = u * 1.25;
  const x0 = w / 2,
    y0 = (h - 20 * v - z) / 2 + z;
  const halfX = u * 0.88,
    halfY = v * 0.88;
  function face(points, fill, stroke) {
    c.beginPath();
    c.moveTo(points[0], points[1]);
    for (let i = 2; i < points.length; i += 2) c.lineTo(points[i], points[i + 1]);
    c.closePath();
    if (fill) {
      c.fillStyle = fill;
      c.fill();
    }
    if (stroke) {
      c.strokeStyle = stroke;
      c.lineWidth = Math.min(0.77, u * 0.17);
      c.stroke();
    }
  }
  // Back-to-front painting keeps all front edges and gaps at the right depth.
  for (let diagonal = 0; diagonal < 19; diagonal++) {
    for (let r = Math.max(0, diagonal - 9); r <= Math.min(9, diagonal); r++) {
      const col = diagonal - r,
        index = r * 10 + col;
      const fraction = Math.max(0, Math.min(1, value - index));
      const cx = x0 + (col - r) * u,
        base = y0 + (r + col + 1) * v,
        cy = base - z * fraction;
      const surface = [cx, cy - halfY, cx + halfX, cy, cx, cy + halfY, cx - halfX, cy];
      if (fraction === 0) {
        face(surface, null, empty);
        continue;
      }
      face([cx - halfX, cy, cx, cy + halfY, cx, base + halfY, cx - halfX, base], left);
      face([cx, cy + halfY, cx + halfX, cy, cx + halfX, base, cx, base + halfY], right);
      face(surface, top);
    }
  }
}
const meters = new Map();
const observer = new ResizeObserver((entries) => {
  for (const entry of entries) drawTiles(entry.target, meters.get(entry.target));
});
function header(row, text, scope, className) {
  const cell = el('th', className, text);
  cell.scope = scope;
  cell.setAttribute('role', scope === 'row' ? 'rowheader' : 'columnheader');
  row.append(cell);
  return cell;
}
function cell(row, className, role = 'cell') {
  const td = row.insertCell();
  td.className = className;
  td.setAttribute('role', role);
  return td;
}
function mobileLabel(text) {
  const label = el('span', 'mobile-label', text);
  label.setAttribute('aria-hidden', 'true');
  return label;
}
function profileButton(p) {
  const b = el('button', 'profile-link');
  b.type = 'button';
  b.dataset.control = controlKey(p, 'profile');
  b.setAttribute('aria-label', 'View profile ' + nameOf(p) + ' · ' + byline(p));
  const identity = el('span', 'profile-id');
  identity.append(el('strong', '', nameOf(p)), el('small', '', byline(p)));
  b.append(badge(p), identity, icon('open', 'icon profile-arrow'));
  b.addEventListener('click', () => openProfile(p));
  return b;
}
function readingStatus(p) {
  if (p.relevancia?.dormida) {
    const why = (p.relevancia.porque || []).filter(Boolean).join(' · ');
    return why ? why.charAt(0).toUpperCase() + why.slice(1) : 'Inactive profile';
  }
  if (p.ultimoUso)
    return (
      'Last used ' + (day(p.ultimoUso) === day(now) ? 'today at ' + clock(p.ultimoUso) : resetTime(p.ultimoUso))
    );
  return p.cuota.frase || 'No quota reading';
}
function buildHead() {
  $('stack-layout').media = columns.length > 3 ? 'all' : '(max-width: 880px)';
  for (let i = 0; i < Math.max(1, columns.length); i++) $('board-quota-cols').append(el('col'));
  const top = $('board-head').insertRow();
  const bottom = $('board-head').insertRow();
  top.className = 'group-head';
  bottom.className = 'metric-head';
  const account = header(top, 'Profile', 'col', 'profile-heading');
  account.rowSpan = 2;
  account.id = 'h-profile';
  const quotas = header(top, 'Quota remaining', 'colgroup', 'quota-group');
  quotas.append(' ', el('span', 'group-hint', 'Resets in ' + zoneLabel()));
  quotas.colSpan = Math.max(1, columns.length);
  quotas.id = 'h-quota';
  const usage = header(top, 'Local usage', 'colgroup', 'local-group');
  usage.colSpan = localMetrics.length;
  usage.id = 'h-local';
  if (!columns.length) header(bottom, 'Windows', 'col');
  columns.forEach((col, index) => {
    const th = header(bottom, col.label, 'col', 'quota-heading');
    th.id = 'h-window-' + index;
    if (col.scoped && col.group === 'weekly') th.append(' ', el('small', '', 'weekly'));
  });
  for (const metric of localMetrics) {
    const th = header(bottom, metric.name, 'col', 'local-heading');
    th.append(' ', el('small', '', metric.period));
    th.id = 'h-' + metric.key;
  }
}
function addQuota(row, p, col, index) {
  const td = cell(row, 'quota-cell');
  td.setAttribute('headers', row.dataset.header + ' h-quota h-window-' + index);
  const w = windowsOf(p).find((win) => windowKey(win) === col.key);
  const label = col.label + (col.scoped && col.group === 'weekly' ? ' weekly' : '');
  td.append(mobileLabel(label));
  if (!current(w)) {
    td.classList.add('empty-window');
    td.append(el('span', 'no-value', '—'), el('small', 'no-reason', w ? 'No current reading' : 'No window'));
    return;
  }
  const value = free(w);
  const b = el('button', 'quota-button');
  b.type = 'button';
  b.dataset.control = controlKey(p, 'quota', w);
  const main = el('span', 'quota-main');
  const amount = el('span', 'percentage', digits.format(value));
  amount.append(el('span', 'percent-sign', '%'));
  const map = el('canvas', 'mini-map');
  map.setAttribute('aria-hidden', 'true');
  meters.set(map, value);
  observer.observe(map);
  main.append(amount, map);
  const usage = el('span', 'used-value', digits.format(w.porcentaje) + '% used');
  if (age(p, w) >= staleAfter) {
    td.classList.add('stale');
    const stale = el('span', 'stale-age', interval(age(p, w)) + ' ago');
    stale.title = 'Age of this reading';
    usage.append(stale);
  }
  const reset = el('span', 'reset-line');
  reset.append(icon('clock'));
  if (w.reinicia) {
    const time = el('time');
    time.dateTime = w.reinicia;
    if (day(w.reinicia) !== day(now)) {
      time.append(
        el('span', 'long-date', day(w.reinicia) + ' · '),
        el('span', 'short-date', monthDay.format(new Date(w.reinicia)) + ' ')
      );
    }
    time.append(clock(w.reinicia));
    reset.append(time);
  } else {
    reset.append(el('span', '', 'Time unknown'));
  }
  b.append(main, usage, reset);
  const updated = readingAge(age(p, w));
  b.setAttribute(
    'aria-label',
    [
      nameOf(p),
      windowLabel(w),
      digits.format(value) + '% remaining',
      digits.format(w.porcentaje) + '% used',
      'resets ' + resetTime(w.reinicia) + ' ' + zoneLabel(new Date(w.reinicia || now)),
      updated,
    ].join(', ')
  );
  b.title = windowLabel(w) + ' · ' + digits.format(value) + '% remaining · ' + updated;
  b.addEventListener('click', () => openProfile(p, w));
  td.append(b);
}
function addLocalCells(row, values, totals = false) {
  if (!localMetrics.some((metric) => Number.isFinite(values?.[metric.key]))) {
    const td = cell(row, 'unmeasured-local');
    td.colSpan = localMetrics.length;
    td.setAttribute('headers', row.dataset.header + ' h-local');
    td.append(mobileLabel('Local usage'), el('span', '', 'Not measured'));
    return;
  }
  for (const metric of localMetrics) {
    const td = cell(row, 'local-cell ' + metric.key);
    td.setAttribute('headers', row.dataset.header + ' h-local h-' + metric.key);
    const label = metric.name + ' · ' + metric.period;
    td.append(mobileLabel(label));
    const amount = el(
      'span',
      'local-number',
      Number.isFinite(values[metric.key]) ? fullCount.format(values[metric.key]) : 'Not measured'
    );
    if (totals) {
      const measured = profiles.filter((p) => Number.isFinite(p.local?.[metric.key])).length;
      amount.title = label + ' · ' + measured + ' of ' + profiles.length + ' profiles measured';
    }
    td.append(amount);
  }
}
function buildBoard() {
  buildHead();
  $('board-count').textContent = profiles.length;
  const rows = $('board-body');
  const measured = profiles.filter((p) => localMetrics.some((m) => Number.isFinite(p.local?.[m.key])));
  for (const [index, p] of profiles.entries()) {
    const row = rows.insertRow();
    row.setAttribute('role', 'row');
    const hasWindows = windowsOf(p).length > 0;
    row.className = hasWindows ? 'account-row' : 'account-row unavailable';
    const id = 'profile-row-' + index;
    row.dataset.header = id;
    const th = header(row, '', 'row', 'account-cell');
    th.id = id;
    th.append(profileButton(p));
    // Varios perfiles en la misma cuenta van en una sola fila, y se dice.
    if (p.compartida) th.append(el('span', 'profile-age', p.compartida.frase));
    if (hasWindows) {
      const elapsed = age(p);
      if (Number.isFinite(elapsed)) th.append(el('span', 'profile-age', readingAge(elapsed)));
      columns.forEach((col, i) => addQuota(row, p, col, i));
    } else {
      const td = cell(row, 'empty-account');
      td.colSpan = Math.max(1, columns.length);
      td.setAttribute('headers', id + ' h-quota');
      td.append(
        el('strong', '', p.relevancia?.dormida ? 'Inactive' : 'No reading'),
        el('span', '', readingStatus(p))
      );
    }
    addLocalCells(row, p.local);
  }
  const totals = {};
  for (const { key } of localMetrics) {
    const list = measured.map((p) => p.local[key]).filter(Number.isFinite);
    if (list.length) totals[key] = list.reduce((sum, n) => sum + n, 0);
  }
  const totalRow = $('board-foot').insertRow();
  totalRow.setAttribute('role', 'row');
  totalRow.dataset.header = 'total-label';
  const th = header(totalRow, 'Measured total', 'row', 'total-label');
  th.id = 'total-label';
  th.colSpan = 1 + Math.max(1, columns.length);
  th.append(' ', el('small', '', measured.length + ' of ' + profiles.length + ' profiles'));
  addLocalCells(totalRow, totals, true);
}

function setTheme(theme) {
  const dark = theme === 'dark';
  document.documentElement.dataset.theme = theme;
  const label = dark ? 'Switch to light theme' : 'Switch to dark theme';
  $('theme').setAttribute('aria-label', label);
  $('theme').title = label;
  $('theme').replaceChildren(icon(dark ? 'sun' : 'moon'));
  for (const [map, value] of meters) drawTiles(map, value);
}
let preference = new URLSearchParams(location.search).get('tema');
try {
  preference ||= localStorage.getItem('qm-tema');
} catch {}
setTheme(preference === 'claro' || preference === 'light' ? 'light' : 'dark');
$('theme').addEventListener('click', () => {
  const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  setTheme(theme);
  try {
    localStorage.setItem('qm-tema', theme === 'dark' ? 'oscuro' : 'claro');
  } catch {}
});

function section(title, cls = 'detail-group') {
  const item = el('section', cls);
  if (title) item.append(el('h3', null, title));
  return item;
}
function chartFor(p) {
  const history = (p.cuota.historia || []).filter((m) => Number.isFinite(m.t) && Number.isFinite(m.porcentaje));
  const w = p.cuota.frena;
  if (!w || history.length < 2) return null;
  const start = history[0].t,
    last = history.at(-1).t;
  if (last <= start) return null;
  const projection = p.proyeccion;
  const ceiling = Date.parse(projection?.techo),
    reset = Date.parse(w.reinicia);
  const rising =
    projection?.estado === 'sube' &&
    current(w) &&
    ceiling > Math.max(last, now) &&
    reset > last &&
    Number.isFinite(projection.ritmoPuntosPorHora);
  const end = rising ? reset : last;
  const section = el('section', 'history');
  const head = el('div', 'chart-head');
  head.append(el('h3', '', windowLabel(w)), el('span', '', history.length + ' readings'));
  section.append(head);
  const svg = svgEl('svg', { viewBox: '0 0 316 87', role: 'img' });
  svg.setAttribute(
    'aria-label',
    'Quota usage for ' +
      nameOf(p) +
      ' went from ' +
      digits.format(history[0].porcentaje) +
      '% to ' +
      digits.format(history.at(-1).porcentaje) +
      '% between ' +
      clock(start) +
      ' and ' +
      clock(last) +
      (rising && ceiling <= reset ? '. Projected to reach 100% at ' + resetTime(projection.techo) : '') +
      '.'
  );
  const x = (t) => 26 + ((t - start) / (end - start)) * 272;
  const y = (v) => 64 - Math.max(0, Math.min(100, v)) * 0.47;
  for (const v of [0, 100]) {
    svg.append(
      svgEl('line', { x1: 26, x2: 298, y1: y(v), y2: y(v), class: 'gridline', 'stroke-dasharray': '2 4' })
    );
    svg.append(svgEl('text', { x: 21, y: y(v) + 3, 'text-anchor': 'end', class: 'graph-axis' }, v + '%'));
  }
  let line = 'M' + x(start) + ' ' + y(history[0].porcentaje);
  for (const m of history.slice(1)) line += ' H' + x(m.t) + ' V' + y(m.porcentaje);
  svg.append(svgEl('path', { d: line, class: 'observed' }));
  if (rising) {
    const until = Math.min(ceiling, end);
    const value =
      until === ceiling
        ? 100
        : history.at(-1).porcentaje + ((until - last) / 3600000) * projection.ritmoPuntosPorHora;
    svg.append(
      svgEl('path', {
        d: 'M' + x(last) + ' ' + y(history.at(-1).porcentaje) + ' L' + x(until) + ' ' + y(value),
        class: 'projected',
      })
    );
    svg.append(
      svgEl(
        'text',
        { x: x(until), y: y(value) - 5, 'text-anchor': until === end ? 'end' : 'middle', class: 'graph-label' },
        clock(until)
      )
    );
  }
  svg.append(svgEl('circle', { cx: x(last), cy: y(history.at(-1).porcentaje), r: 2.5, class: 'point' }));
  svg.append(svgEl('text', { x: 26, y: 83, class: 'graph-axis' }, clock(start)));
  if (rising && x(last) > 70 && x(last) < 255)
    svg.append(svgEl('text', { x: x(last), y: 83, 'text-anchor': 'middle', class: 'graph-axis' }, clock(last)));
  svg.append(svgEl('text', { x: 298, y: 83, 'text-anchor': 'end', class: 'graph-axis' }, clock(end)));
  section.append(svg);
  const detail = el('div', 'history-detail');
  if (rising) {
    detail.append(
      el('strong', '', '+' + digits.format(projection.ritmoPuntosPorHora) + ' pts/h'),
      el(
        'span',
        '',
        ceiling <= reset ? 'Projected to reach 100% at ' + resetTime(projection.techo) : 'Below 100% at reset'
      )
    );
  } else {
    const steady = history.every((m) => m.porcentaje === history[0].porcentaje);
    detail.append(
      el('strong', '', digits.format(history.at(-1).porcentaje) + '% used'),
      el('span', '', steady ? 'No change' : 'Latest reading')
    );
  }
  section.append(detail);
  return section;
}

function budgetLines(pre) {
  if (!pre) return [];
  if (pre.estado !== 'ok') return pre.motivo ? [pre.motivo] : [];
  const porDiaHoy = pre.porDiaHoy ?? pre.porDia;
  if (!Number.isFinite(porDiaHoy)) return [];
  const lines = ['you can spend ' + porDiaHoy.toFixed(1) + ' %/day'];
  const used = pre.cubreElDia ? pre.gastadoHoy : pre.gastadoMedido;
  if (!Number.isFinite(used)) {
    if (Number.isFinite(pre.quedaHoy)) lines.push(pre.quedaHoy.toFixed(1) + ' % is yours until midnight');
    return lines;
  }
  const left = pre.restanteMedido ?? Math.max(0, porDiaHoy - used);
  const since = pre.cubreElDia ? ' today' : pre.medidoDesde ? ' since ' + clock(pre.medidoDesde) : '';
  lines.push('spent ' + used.toFixed(1) + ' %' + since + ' · ' + left.toFixed(1) + ' % left');
  return lines;
}
function buildActivity() {
  const grid = $('activity-grid');
  for (const p of profiles) {
    const chart = chartFor(p);
    const budget = p.presupuesto?.estado === 'ok' ? p.presupuesto : null;
    const models = Object.entries(p.local?.porModelo || {})
      .filter(([, value]) => Number.isFinite(value))
      .sort((a, b) => b[1] - a[1]);
    if (!chart && !budget && !models.length) continue;
    const entry = el('article', 'activity-account');
    const title = el('h3', 'activity-name', nameOf(p));
    title.prepend(badge(p, false));
    entry.append(title);
    if (chart) {
      const chartTitle = chart.querySelector('h3');
      chartTitle.replaceWith(el('h4', '', chartTitle.textContent));
      entry.append(chart);
    }
    if (budget) {
      const note = el('p', 'budget-note');
      note.append(el('span', '', 'Daily budget' + (budget.alcance ? ' · ' + budget.alcance : '')));
      for (const line of budgetLines(budget)) note.append(el('span', '', line));
      entry.append(note);
    }
    if (models.length) {
      const breakdown = el('div', 'model-breakdown');
      breakdown.append(el('h4', '', 'Tokens by model · ' + snapshot.ventanaDias + ' d'));
      const list = el('dl');
      for (const [model, value] of models) list.append(el('dt', '', model), el('dd', '', fullCount.format(value)));
      breakdown.append(list);
      entry.append(breakdown);
    }
    grid.append(entry);
  }
  grid.closest('section').hidden = !grid.childElementCount;
}

function openProfile(p, chosen) {
  selectedProfile = { key: profileKey(p), window: chosen && windowKey(chosen) };
  $('profile-product').textContent = byline(p);
  $('profile-title').replaceChildren(badge(p, false), document.createTextNode(nameOf(p)));
  const body = $('profile-body');
  const expanded = body.querySelector('details')?.open && $('profile').open;
  body.replaceChildren();
  const q = p.cuota;
  const directories = p.compartida ? p.compartida.perfiles.map((x) => x.directorio) : [p.directorio];
  const identity = [p.cuenta, p.compartida?.frase, ...directories, p.credencial].filter(Boolean);
  if (identity.length) body.append(el('p', 'reading-asof', identity.join(' · ')));
  if (!windowsOf(p).length) {
    const missing = section(p.relevancia?.dormida ? 'Inactive profile' : 'No quota reading', 'missing');
    if (q.frase) missing.append(el('p', '', q.frase));
    if (p.relevancia?.dormida) missing.append(el('p', '', readingStatus(p)));
    body.append(missing);
  } else {
    const table = el('table', 'window-table');
    table.setAttribute('aria-label', 'Quota remaining, reading age and reset time');
    const head = table.createTHead().insertRow();
    for (const name of ['Window', 'Remaining', 'Reset · ' + zoneLabel()]) header(head, name, 'col');
    const rows = table.createTBody();
    for (const w of windowsOf(p)) {
      const row = rows.insertRow();
      if (chosen && windowKey(w) === windowKey(chosen)) row.className = 'picked';
      const label = header(row, windowLabel(w), 'row');
      const elapsed = age(p, w);
      label.append(el('small', '', readingAge(elapsed) + (elapsed >= staleAfter ? ' · stale' : '')));
      const value = row.insertCell();
      value.className = 'cell-value';
      value.textContent = current(w) ? digits.format(free(w)) + '%' : 'No current reading';
      row.insertCell().textContent = resetTime(w.reinicia);
    }
    body.append(table);
    const source = { endpoint: 'provider', cache: 'local cache', statusline: 'status line' }[q.origen] || q.origen;
    if (source || q.medidoEn)
      body.append(
        el(
          'p',
          'reading-asof',
          [source ? 'Source · ' + source : '', q.medidoEn ? resetTime(q.medidoEn) : ''].filter(Boolean).join(' · ')
        )
      );
    const chart = chartFor(p);
    if (chart) body.append(chart);
  }
  if (p.presupuesto || p.local) {
    const details = el('details', 'detail-more');
    details.open = Boolean(expanded);
    details.append(el('summary', '', 'Budget and local usage'));
    if (p.presupuesto) {
      const budget = section('Daily budget');
      for (const line of budgetLines(p.presupuesto)) budget.append(el('p', '', line));
      details.append(budget);
    }
    if (p.local) {
      const usage = section('Local usage');
      for (const m of localMetrics) {
        const value = p.local[m.key];
        usage.append(
          el(
            'p',
            '',
            m.name + ' · ' + m.period + ' · ' + (Number.isFinite(value) ? fullCount.format(value) : 'Not measured')
          )
        );
      }
      details.append(usage);
    }
    body.append(details);
  }
  show('profile');
}
function buildSchedule() {
  $('schedule-list').replaceChildren();
  const resets = profiles
    .flatMap((p) =>
      windowsOf(p)
        .filter((w) => !w.vencida && Date.parse(w.reinicia) > now)
        .map((w) => ({ p, w }))
    )
    .sort((a, b) => Date.parse(a.w.reinicia) - Date.parse(b.w.reinicia));
  const days = new Map();
  for (const { p, w } of resets) {
    const key = day(w.reinicia);
    let group = days.get(key);
    if (!group) {
      group = el('section', 'schedule-group');
      group.append(el('h3', 'schedule-day', key === day(now) ? 'Today' : key));
      days.set(key, group);
      $('schedule-list').append(group);
    }
    const b = el('button', 'schedule-row');
    b.type = 'button';
    b.dataset.control = controlKey(p, 'schedule', w);
    const account = el('strong', 'schedule-profile', nameOf(p));
    account.prepend(badge(p, false));
    b.append(
      el('time', null, clock(w.reinicia)),
      account,
      el('span', 'schedule-sub', windowLabel(w)),
      icon('next')
    );
    b.querySelector('time').dateTime = w.reinicia;
    b.addEventListener('click', () => openProfile(p, w));
    group.append(b);
  }

  if (!resets.length) $('schedule-list').append(el('p', 'detail-copy', 'No upcoming reset times reported.'));
}
$('schedule-open').addEventListener('click', () => {
  buildSchedule();
  show('schedule');
});

function render() {
  now = Date.now();
  const focused = document.activeElement;
  const key = focused?.dataset.control;
  const profileScroll = $('profile').scrollTop;
  columns = quotaColumns(profiles);
  const period = snapshot.ventanaDias + ' d';
  localMetrics = [
    { key: 'tokensVentana', name: 'Tokens', period: '5 h' },
    { key: 'tokens', name: 'Tokens', period },
    { key: 'requests', name: 'Requests', period },
  ];
  observer.disconnect();
  meters.clear();
  for (const id of ['board-head', 'board-body', 'board-foot', 'board-quota-cols', 'activity-grid'])
    $(id).replaceChildren();
  buildBoard();
  buildActivity();
  $('empty').hidden = Boolean(profiles.length);
  $('board-frame').hidden = !profiles.length;
  $('schedule-open').disabled = false;
  $('version').textContent = snapshot.version ? 'v' + snapshot.version : '';
  $('account-total').textContent = zone.replaceAll('_', ' ') + ' · ' + zoneLabel();
  $('schedule-zone').textContent = 'Local time · ' + zoneLabel();
  const time = $('updated');
  time.dateTime = snapshot.generado;
  time.textContent =
    day(snapshot.generado) + ' · ' + clock(snapshot.generado) + ' ' + zoneLabel(new Date(snapshot.generado));
  if ($('schedule').open) buildSchedule();
  if ($('profile').open && selectedProfile) {
    const p = profiles.find((p) => profileKey(p) === selectedProfile.key);
    if (p) {
      openProfile(
        p,
        windowsOf(p).find((w) => windowKey(w) === selectedProfile.window)
      );
      $('profile').scrollTop = profileScroll;
      if (focused?.tagName === 'SUMMARY') $('profile').querySelector('summary')?.focus({ preventScroll: true });
    } else $('profile').close();
  }
  if (key) findControl(key)?.focus({ preventScroll: true });
  // An expired reading must disappear even while the next CLI read is in flight.
  clearTimeout(resetTimer);
  const resets = profiles.flatMap((p) => windowsOf(p).map((w) => Date.parse(w.reinicia))).filter((t) => t > now);
  if (resets.length) resetTimer = setTimeout(render, Math.min(2147483647, Math.min(...resets) - now + 1));
}
async function refresh() {
  if (fetching) return;
  fetching = true;
  const button = $('refresh');
  button.setAttribute('aria-busy', 'true');
  button.querySelector('span').textContent = 'Reading…';
  try {
    const res = await fetch('/api/estado', { cache: 'no-store' });
    const body = await res.json();
    if (!res.ok || body.error) throw new Error(body.detalle || body.error || 'HTTP ' + res.status);
    if (
      (body.esquema != null && body.esquema !== 1) ||
      !Array.isArray(body.perfiles) ||
      !Number.isFinite(Date.parse(body.generado))
    ) {
      throw new Error('Unsupported quota data from qm.');
    }
    snapshot = body;
    profiles = body.perfiles;
    render();
    $('error').hidden = true;
  } catch (error) {
    $('error').textContent = 'Could not read the latest quota. ' + error.message;
    $('error').hidden = false;
    if (!snapshot) $('updated').textContent = 'Reading unavailable';
  } finally {
    fetching = false;
    button.removeAttribute('aria-busy');
    button.querySelector('span').textContent = 'Refresh';
  }
}
$('refresh').addEventListener('click', refresh);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refresh();
});
setInterval(() => {
  if (!document.hidden) refresh();
}, 30000);
fetch('/assets/providers.json')
  .then((response) => response.json())
  .then((index) => {
    brands = index;
    document.documentElement.style.setProperty(
      '--atlas-size',
      brands.columns * 100 + '% ' + brands.rows * 100 + '%'
    );
    if (snapshot) render();
  })
  .catch(() => {});
refresh();
