/* Kindle pages for the Bubbles app.
   Pure drawing code: takes already-fetched data and returns an SVG string sized for the
   Kindle Oasis 2 in landscape (1680 x 1264). index.ts fetches the data and turns the SVG
   into a grey-scale PNG. The bubble layout copies the app's rules (index.html, section 4):
   up = more important, right = do now, bigger = overdue or ignored. */

export const W = 1680, H = 1264;
const HEAD = 96;                       // height of the header strip

// ---------- small helpers ----------
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const DAY = 86400000;
export const parseIso = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
export const isoOf = t => new Date(t).toISOString().slice(0, 10);
const MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const WD = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const shortDate = iso => { const d = new Date(parseIso(iso)); return d.getUTCDate() + ' ' + MON[d.getUTCMonth()]; };
const mondayOf = iso => { const t = parseIso(iso); const wd = (new Date(t).getUTCDay() + 6) % 7; return isoOf(t - wd * DAY); };
const text = (x, y, s, size, o = {}) =>
  `<text x="${x}" y="${y}" font-size="${size}" font-weight="${o.bold ? 700 : 400}" fill="${o.fill || '#000'}"` +
  `${o.anchor ? ` text-anchor="${o.anchor}"` : ''}>${esc(s)}</text>`;
// Shorten text to roughly fit a width (Inter averages about 0.55em per character)
const fit = (s, px, size) => { const n = Math.floor(px / (size * 0.52)); s = String(s); return s.length > n ? s.slice(0, Math.max(1, n - 1)) + '…' : s; };

// "Now" in Tokyo, as an ISO date and hh:mm. habitDay ticks over at 5am, like the app.
export function tokyoNow(now = Date.now()) {
  const t = now + 9 * 3600000;
  const d = new Date(t);
  const hm = String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0');
  return { today: isoOf(t), habitDay: isoOf(t - 5 * 3600000), hm, weekday: WD[d.getUTCDay()] };
}

// ---------- bubble rules (same as the app) ----------
const daysLeft = (t, today) => t.due ? Math.round((parseIso(t.due) - parseIso(today)) / DAY) : 999;
const ageDays = (t, today) => t.created_at ? (parseIso(today) - Date.parse(t.created_at)) / DAY : 0;
function neglectDays(t, today) {
  if (t.due) return Math.max(0, -daysLeft(t, today));
  return Math.max(0, Math.floor(ageDays(t, today)) - 30);
}
function dateUrgency(t, today) {
  if (!t.due) return clamp(0.2 + 0.4 * ageDays(t, today) / 90, 0.2, 0.6);
  return 1 - 0.95 * clamp(daysLeft(t, today), 0, 30) / 30;
}
const urgencyOf = (t, today) => clamp(dateUrgency(t, today) + (typeof t.urgency === 'number' ? t.urgency : 0), 0, 1);
function hash01(id) { let h = 0; for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return (h % 10000) / 10000; }

// Due today or overdue = inside the Today box on the right (same rule as the app)
const TODAY_SHARE = 0.21;
const isForToday = (t, today) => !!t.due && daysLeft(t, today) <= 0;

function layoutBubbles(tasks, fw, fh, today, scale) {
  const edge = Math.round(fw * (1 - TODAY_SHARE));
  const items = tasks.map(t => {
    const neglect = clamp(neglectDays(t, today) / 14, 0, 1);
    const now = isForToday(t, today);
    const lo = now ? edge + 6 : 0, hi = now ? fw - 6 : edge - 6;
    const size = Math.min(clamp((70 + 30 * urgencyOf(t, today) + 110 * neglect) * scale, 60, Math.min(fw, fh) * 0.42), hi - lo);
    const r = size / 2;
    const ty = r + (1 - (t.importance - 1) / 9) * (fh - 2 * r);
    const tx = now ? (lo + hi) / 2 : lo + r + urgencyOf(t, today) * (hi - lo - 2 * r);
    const j = (hash01(t.id) - 0.5) * 6;
    return { t, r, size, lo, hi, tx, ty, x: tx + j, y: ty - j };
  });
  for (let pass = 0; pass < 200; pass++) {
    for (let i = 0; i < items.length; i++) for (let k = i + 1; k < items.length; k++) {
      const a = items[i], b = items[k];
      let dx = b.x - a.x, dy = b.y - a.y; const dist = Math.hypot(dx, dy) || 0.01, min = a.r + b.r + 6;
      if (dist < min) { const g = (min - dist) / 2; dx /= dist; dy /= dist; a.x -= dx * g; b.x += dx * g; a.y -= dy * g * 0.6; b.y += dy * g * 0.6; }
    }
    items.forEach(it => { it.y += (it.ty - it.y) * 0.08; it.x += (it.tx - it.x) * 0.04; it.x = clamp(it.x, it.lo + it.r, it.hi - it.r); it.y = clamp(it.y, it.r, fh - it.r); });
  }
  return items;
}

function dueLabel(t, today) {
  if (!t.due) return 'Someday';
  const n = daysLeft(t, today);
  if (n < 0) return `${-n}d overdue`;
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  return shortDate(t.due);
}

// Split a title into at most 3 lines that fit inside a circle of radius r
function wrapTitle(title, r, size) {
  const words = String(title).split(/\s+/), lines = [];
  const maxChars = Math.max(4, Math.floor((r * 1.6) / (size * 0.55)));
  let cur = '';
  for (const w of words) {
    if (!cur) cur = w; else if ((cur + ' ' + w).length <= maxChars) cur += ' ' + w; else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  if (lines.length > 3) { lines.length = 3; lines[2] = fit(lines[2] + '…', r * 1.6, size); }
  return lines.map(l => fit(l, r * 1.7, size));
}

// Where each bubble was drawn on the current page (filled while drawing; used for the tap map)
let HITS = null;

// Draw the bubble field into a box at (x0, y0) of size fw x fh
export function bubbleField(tasks, x0, y0, fw, fh, today, scale = 1) {
  const out = [];
  out.push(`<rect x="${x0}" y="${y0}" width="${fw}" height="${fh}" rx="18" fill="#fff" stroke="#999" stroke-width="2"/>`);
  // the Today box, a faint middle line and axis labels
  const edge = Math.round(fw * (1 - TODAY_SHARE));
  out.push(`<rect x="${x0 + edge}" y="${y0 + 4}" width="${fw - edge - 4}" height="${fh - 8}" rx="16" fill="#ddd" stroke="#000" stroke-width="4"/>`);
  out.push(text(x0 + (edge + fw) / 2, y0 + 36, 'TODAY', 28, { bold: true, anchor: 'middle' }));
  out.push(`<line x1="${x0 + 12}" y1="${y0 + fh / 2}" x2="${x0 + edge - 12}" y2="${y0 + fh / 2}" stroke="#ddd" stroke-width="2" stroke-dasharray="8 10"/>`);
  out.push(text(x0 + 16, y0 + 34, '↑ MORE IMPORTANT', 22, { fill: '#888' }));
  out.push(text(x0 + 16, y0 + fh - 16, 'SOMETIME', 22, { fill: '#888' }));
  if (!tasks.length) out.push(text(x0 + fw / 2, y0 + fh / 2, 'All clear', 48, { anchor: 'middle', fill: '#666' }));
  layoutBubbles(tasks, fw, fh, today, scale).forEach(({ t, r, x, y }) => {
    const cx = x0 + x, cy = y0 + y, work = t.tag === 'work';
    if (HITS) HITS.push({ k: 'c', id: t.id, x: Math.round(cx), y: Math.round(cy), r: Math.round(r + 8) });
    const overdue = t.due && daysLeft(t, today) < 0;
    const fill = work ? '#333' : '#fff', ink = work ? '#fff' : '#000';
    if (overdue) out.push(`<circle cx="${cx}" cy="${cy}" r="${r + 7}" fill="none" stroke="#000" stroke-width="3"/>`);
    out.push(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}" stroke="#000" stroke-width="${work ? 2 : 4}"${t.due ? '' : ' stroke-dasharray="10 8"'}/>`);
    const size = clamp(r / 3.6, 17, 34);
    const lines = wrapTitle(t.title, r, size);
    const total = lines.length * size * 1.15 + size * 0.95;
    let ty = cy - total / 2 + size * 0.85;
    lines.forEach(l => { out.push(text(cx, ty, l, size, { bold: true, fill: ink, anchor: 'middle' })); ty += size * 1.15; });
    out.push(text(cx, ty + size * 0.1, dueLabel(t, today), Math.round(size * 0.8), { fill: ink, anchor: 'middle' }));
  });
  return out.join('\n');
}

// ---------- weight + gym numbers ----------
// weight: the sheet's ?what=weight answer { dates, values, series:[{d,v}], latest }
export function weightStats(weight, today) {
  const series = (weight?.series || []).filter(p => p.v > 0).sort((a, b) => a.d < b.d ? -1 : 1);
  const scale = (weight?.dates || []).map(d => ({ d, v: parseFloat(String(weight.values?.[d] || '')) })).filter(p => p.v > 0);
  // Use the same trend line as the chart, so the big number, the changes and the chart agree.
  // Changes are measured back from the last trend point (so a gap in weigh-ins doesn't hide them).
  const lastPt = series.length ? series[series.length - 1] : null;
  const trendNow = lastPt ? lastPt.v : (weight?.latest?.value ?? null);
  const endIso = lastPt ? lastPt.d : today;
  const at = daysBack => { const cut = isoOf(parseIso(endIso) - daysBack * DAY); const p = [...series].reverse().find(q => q.d <= cut); return p ? p.v : null; };
  const change = n => (trendNow != null && at(n) != null) ? Math.round((trendNow - at(n)) * 10) / 10 : null;
  const last = scale.length ? scale[scale.length - 1].d : null;
  return { series, scale, trendNow, trendDate: endIso, c7: change(7), c30: change(30), c90: change(90), lastWeighIn: last,
           daysSince: last ? Math.round((parseIso(today) - parseIso(last)) / DAY) : null };
}
// gym: the sheet's ?what=gym answer { dates: [session days], types: {date: push|pull|legs|mixed} }
export function gymStats(gym, today, target = 3) {
  const dates = (gym?.dates || []).filter(d => d <= today);
  const thisMon = mondayOf(today);
  const perWeek = {};
  dates.forEach(d => { const m = mondayOf(d); perWeek[m] = (perWeek[m] || 0) + 1; });
  const weeks = [];                            // last 52 weeks, oldest first
  for (let i = 51; i >= 0; i--) { const m = isoOf(parseIso(thisMon) - i * 7 * DAY); weeks.push({ m, n: perWeek[m] || 0 }); }
  // average per week for this calendar year: full weeks so far (the current week counts only if the target is already met)
  const year = today.slice(0, 4);
  const yearWeeks = weeks.filter(w => w.m >= year + '-01-01' && (w.m < thisMon || w.n >= target));
  const sessionsYear = dates.filter(d => d.startsWith(year)).length;
  const avgYear = yearWeeks.length ? Math.round(yearWeeks.reduce((s, w) => s + w.n, 0) / yearWeeks.length * 10) / 10 : null;
  const full4 = weeks.slice(-5, -1), avg4 = Math.round(full4.reduce((s, w) => s + w.n, 0) / 4 * 10) / 10;
  const types = gym?.types || {};
  const recent = dates.slice(-6).reverse().map(d => ({ d, kind: types[d] || 'other' }));   // newest first
  // Suggest whichever of push / pull / legs was done longest ago
  const lastOf = k => { const d = [...dates].reverse().find(x => types[x] === k); return d || '0000'; };
  const next = ['push', 'pull', 'legs'].sort((a, b) => lastOf(a) < lastOf(b) ? -1 : 1)[0];
  return { weeks, thisWeek: perWeek[thisMon] || 0, avgYear, avg4, sessionsYear, target, types, recent, next };
}

const KIND = { push: 'Push', pull: 'Pull', legs: 'Legs', mixed: 'Mixed', other: 'Other' };
const wdOf = iso => WD[new Date(parseIso(iso)).getUTCDay()];
// Last few sessions with their push / pull / legs label, newest first
function pplList(gs, x0, y0, w, rowH = 52, size = 28) {
  const out = [];
  if (!gs.recent.length) { out.push(text(x0, y0 + size, 'No sessions yet', size, { fill: '#666' })); return out.join('\n'); }
  gs.recent.forEach((r, i) => {
    const y = y0 + i * rowH;
    const mid = y + 2 + (rowH - 10) / 2 + (size - 2) * 0.36;      // text baseline centred in the pill
    out.push(text(x0, mid, wdOf(r.d) + ' ' + shortDate(r.d), size - 2, { fill: '#444' }));
    const k = KIND[r.kind] || r.kind;
    const bx = x0 + w - 150;
    out.push(`<rect x="${bx}" y="${y + 2}" width="150" height="${rowH - 10}" rx="${(rowH - 10) / 2}" fill="${r.kind === 'push' ? '#222' : r.kind === 'pull' ? '#888' : '#fff'}" stroke="#000" stroke-width="2"/>`);
    out.push(text(bx + 75, mid, k, size - 2, { anchor: 'middle', bold: true, fill: r.kind === 'push' || r.kind === 'pull' ? '#fff' : '#000' }));
  });
  const counts = ['push', 'pull', 'legs'].map(k => KIND[k] + ' ' + gs.recent.filter(r => r.kind === k).length).join(' · ');
  out.push(text(x0, y0 + gs.recent.length * rowH + size, counts, size - 4, { fill: '#444' }));
  return out.join('\n');
}

const signed = v => v == null ? '–' : (v > 0 ? '+' : '') + v.toFixed(1);
const arrow = v => v == null ? '' : v > 0.15 ? '↗' : v < -0.15 ? '↘' : '→';

// A line chart of the weight trend (thick) with scale readings as dots
function weightChart(ws, x0, y0, w, h, today, days = 120) {
  const out = [];
  const from = isoOf(parseIso(today) - days * DAY);
  const pts = ws.series.filter(p => p.d >= from), dots = ws.scale.filter(p => p.d >= from);
  const all = [...pts, ...dots].map(p => p.v);
  out.push(`<rect x="${x0}" y="${y0}" width="${w}" height="${h}" fill="#fff" stroke="#bbb" stroke-width="2" rx="12"/>`);
  if (!all.length) { out.push(text(x0 + w / 2, y0 + h / 2, 'No weigh-ins in the last ' + days + ' days', 30, { anchor: 'middle', fill: '#666' })); return out.join('\n'); }
  const lo = Math.floor(Math.min(...all) - 0.5), hi = Math.ceil(Math.max(...all) + 0.5);
  const L = x0 + 80, R = x0 + w - 24, T = y0 + 24, B = y0 + h - 50;
  const X = d => L + (parseIso(d) - parseIso(from)) / (days * DAY) * (R - L);
  const Y = v => B - (v - lo) / (hi - lo) * (B - T);
  const step = hi - lo > 6 ? 2 : 1;
  for (let v = lo; v <= hi; v += step) {
    out.push(`<line x1="${L}" y1="${Y(v)}" x2="${R}" y2="${Y(v)}" stroke="#e2e2e2" stroke-width="2"/>`);
    out.push(text(L - 12, Y(v) + 8, v, 22, { anchor: 'end', fill: '#666' }));
  }
  for (let i = 0; i <= days; i += 30) { const d = isoOf(parseIso(from) + i * DAY); out.push(text(X(d), B + 34, shortDate(d), 22, { anchor: i === 0 ? 'start' : i + 30 > days ? 'end' : 'middle', fill: '#666' })); }
  dots.forEach(p => out.push(`<circle cx="${X(p.d)}" cy="${Y(p.v)}" r="5" fill="#888"/>`));
  if (pts.length > 1) out.push(`<polyline fill="none" stroke="#000" stroke-width="6" stroke-linejoin="round" points="${pts.map(p => X(p.d).toFixed(1) + ',' + Y(p.v).toFixed(1)).join(' ')}"/>`);
  return out.join('\n');
}

// Bars: sessions per week for the last 52 weeks, with the target line and the year average
function sessionsChart(gs, x0, y0, w, h) {
  const out = [];
  out.push(`<rect x="${x0}" y="${y0}" width="${w}" height="${h}" fill="#fff" stroke="#bbb" stroke-width="2" rx="12"/>`);
  const max = Math.max(5, ...gs.weeks.map(x => x.n));
  const L = x0 + 60, R = x0 + w - 24, T = y0 + 24, B = y0 + h - 50;
  const bw = (R - L) / gs.weeks.length, Y = v => B - v / max * (B - T);
  for (let v = 0; v <= max; v++) out.push(text(L - 12, Y(v) + 8, v, 22, { anchor: 'end', fill: '#666' }));
  gs.weeks.forEach((wk, i) => {
    const x = L + i * bw + 2, hit = wk.n >= gs.target;
    if (wk.n) out.push(`<rect x="${x}" y="${Y(wk.n)}" width="${bw - 4}" height="${B - Y(wk.n)}" fill="${hit ? '#222' : '#999'}"/>`);
    if (wk.m.slice(8) <= '07' && x < R - 60) out.push(text(x, B + 34, MON[Number(wk.m.slice(5, 7)) - 1], 22, { fill: '#666' }));
  });
  out.push(`<line x1="${L}" y1="${Y(gs.target)}" x2="${R}" y2="${Y(gs.target)}" stroke="#000" stroke-width="3" stroke-dasharray="12 8"/>`);
  out.push(text(R, Y(gs.target) - 10, 'target ' + gs.target, 22, { anchor: 'end' }));
  if (gs.avgYear != null) {
    out.push(`<line x1="${L}" y1="${Y(gs.avgYear)}" x2="${R}" y2="${Y(gs.avgYear)}" stroke="#666" stroke-width="3"/>`);
    out.push(`<rect x="${L + 4}" y="${Y(gs.avgYear) - 40}" width="190" height="34" rx="6" fill="#fff" stroke="#666" stroke-width="2"/>`);
    out.push(text(L + 16, Y(gs.avgYear) - 15, 'year avg ' + gs.avgYear + '/wk', 22, { bold: true }));
  }
  out.push(`<line x1="${L}" y1="${B}" x2="${R}" y2="${B}" stroke="#000" stroke-width="2"/>`);
  return out.join('\n');
}

// ---------- habits ----------
// Which habits are done for the current habit day. Synced ones come from the sheet.
export function habitStatus(habits, logs, sheet, now) {
  const day = now.habitDay, mon = mondayOf(day);
  return habits.map(h => {
    const src = String(h.source_url || '');
    let done = false, label = '';
    if (h.kind === 'weekly') {
      let n;
      if (src.includes('what=gym')) n = (sheet.gym?.dates || []).filter(d => d >= mon && d <= day).length;
      else n = new Set(logs.filter(l => l.habit_id === h.id && l.done_on >= mon && l.done_on <= day).map(l => l.done_on)).size;
      done = n >= (h.target_per_week || 1); label = `${n}/${h.target_per_week}`;
    } else if (src.includes('what=steps')) done = (sheet.steps?.dates || []).includes(day);
    else if (src.includes('what=weight')) done = (sheet.weight?.dates || []).includes(day);
    else {
      const c = logs.filter(l => l.habit_id === h.id && l.done_on === day).reduce((s, l) => s + (l.count || 1), 0);
      done = c >= (h.daily_target || 1);
      if ((h.daily_target || 1) > 1) label = `${c}/${h.daily_target}`;
    }
    return { id: h.id, name: h.name, done, label, tickable: !src };
  });
}

function habitsBox(hs, x0, y0, w, h, cols = 2) {
  const out = [];
  const rows = Math.ceil(hs.length / cols), rh = Math.min(64, h / Math.max(1, rows)), cw = w / cols;
  hs.forEach((s, i) => {
    const x = x0 + (i % cols) * cw, y = y0 + Math.floor(i / cols) * rh;
    out.push(`<rect x="${x + 4}" y="${y + 4}" width="${cw - 8}" height="${rh - 8}" rx="${(rh - 8) / 2}" fill="${s.done ? '#222' : '#fff'}" stroke="#000" stroke-width="${s.tickable ? 2 : 1}"${s.tickable ? '' : ' stroke-dasharray="4 4"'}/>`);
    if (HITS && s.tickable) HITS.push({ k: 'r', id: 'habit:' + s.id, x1: Math.round(x + 4), y1: Math.round(y + 4), x2: Math.round(x + cw - 4), y2: Math.round(y + rh - 4) });
    out.push(text(x + 22, y + rh / 2 + 9, (s.done ? '✓ ' : '') + fit(s.name, cw - (s.label ? 110 : 60), 25), 26, { fill: s.done ? '#fff' : '#000', bold: !s.done }));
    if (s.label) out.push(text(x + cw - 22, y + rh / 2 + 9, s.label, 24, { fill: s.done ? '#fff' : '#000', anchor: 'end' }));
  });
  return out.join('\n');
}

// ---------- calendar ----------
// ---------- the app's own events (table events), for one day ----------
// Same rules as evOccursOn() and calDayItems() in index.html: keep the two in step.
function occursOn(x, iso) {
  if (iso < x.on_date) return false;
  if (!x.repeat || x.repeat === 'none') return x.end_date ? iso <= x.end_date : iso === x.on_date;   // a trip covers every day up to its last day
  if ((x.skip_dates || []).includes(iso)) return false;
  if (x.repeat_until && iso > x.repeat_until) return false;
  const diff = Math.round((parseIso(iso) - parseIso(x.on_date)) / DAY);
  const dow = new Date(parseIso(iso)).getUTCDay();
  switch (x.repeat) {
    case 'daily':    return true;
    case 'weekdays': return dow >= 1 && dow <= 5;
    case 'weekly':   return diff % 7 === 0;
    case 'biweekly': return diff % 14 === 0;
    case 'monthly':  return iso.slice(8) === x.on_date.slice(8);
  }
  return false;
}

// Rows from the events table -> the same shape as the family-calendar events
export function myEventsOn(rows, iso) {
  return (rows || []).filter(x => occursOn(x, iso)).map(x => {
    const span = !!x.end_date && x.end_date > x.on_date;
    return {
      title: x.title, start: span ? x.on_date : iso, end: span ? x.end_date : iso,
      all_day: span || !x.start_time,
      time: x.start_time ? x.start_time.slice(0, 5) : null,
      end_time: x.end_time ? x.end_time.slice(0, 5) : null,
    };
  });
}

function calendarBox(events, today, x0, y0, w, h) {
  const out = [];
  const todays = (events || []).filter(e => e.start <= today && (e.end || e.start) >= today)
    .sort((a, b) => (a.all_day ? '' : a.time || '') < (b.all_day ? '' : b.time || '') ? -1 : 1);
  if (!todays.length) { out.push(text(x0, y0 + 32, 'Nothing in the calendar today', 26, { fill: '#666' })); return out.join('\n'); }
  let y = y0 + 32;
  const rows = Math.floor(h / 42);                              // lines that fit above the Habits box
  const shown = todays.length > rows ? todays.slice(0, rows - 1) : todays;
  for (const e of shown) {
    const when = e.all_day ? 'All day' : e.time + (e.end_time ? '–' + e.end_time : '');
    out.push(text(x0, y, when, 24, { fill: '#444' }));
    out.push(text(x0 + 170, y, fit(e.title, w - 170, 26), 26, { bold: true }));
    y += 42;
  }
  if (shown.length < todays.length) out.push(text(x0, y, `+ ${todays.length - shown.length} more`, 24, { fill: '#666' }));
  return out.join('\n');
}

// ---------- pages ----------
function frame(now, title, page, pages, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Inter">
<rect width="${W}" height="${H}" fill="#fff"/>
${text(32, 64, now.weekday + ' ' + shortDate(now.today), 48, { bold: true })}
${text(page === '–' ? W / 2 : 640, 62, title, 34, { anchor: 'middle', fill: '#444' })}
${page === '–'
  ? text(W - 32, 62, `updated ${now.hm} · hold button = exit`, 24, { anchor: 'end', fill: '#666' })
  : text(W - 260, 62, `updated ${now.hm} · ${page}/${pages} · hold button = exit`, 24, { anchor: 'end', fill: '#666' }) +
    // Refresh button (the Kindle treats a tap anywhere along the top strip as Refresh)
    `<rect x="${W - 232}" y="14" width="208" height="64" rx="14" fill="#fff" stroke="#000" stroke-width="3"/>` +
    text(W - 128, 56, '↻ Refresh', 28, { anchor: 'middle', bold: true })}
<line x1="24" y1="${HEAD - 8}" x2="${W - 24}" y2="${HEAD - 8}" stroke="#000" stroke-width="3"/>
${body}
</svg>`;
}
const PAGES = 5;

function gymTile(gs, x0, y0, w) {
  const out = [];
  out.push(text(x0, y0 + 30, 'GYM THIS WEEK', 22, { fill: '#666', bold: true }));
  for (let i = 0; i < Math.max(gs.target, gs.thisWeek); i++) {
    const cx = x0 + 28 + i * 66;
    out.push(`<circle cx="${cx}" cy="${y0 + 76}" r="25" fill="${i < gs.thisWeek ? '#222' : '#fff'}" stroke="#000" stroke-width="3"/>`);
  }
  const tx = x0 + 28 + Math.max(gs.target, gs.thisWeek) * 66;
  out.push(text(tx, y0 + 70, `${gs.thisWeek}/${gs.target}`, 34, { bold: true }));
  out.push(text(tx, y0 + 102, `year avg ${gs.avgYear ?? '–'}/wk`, 24, { fill: '#444' }));
  // last sessions as P / Pl / L letters, newest on the right, plus the suggested next one
  const short = { push: 'Push', pull: 'Pull', legs: 'Legs', mixed: 'Mix', other: '–' };
  const last = gs.recent.slice(0, 5).reverse().map(r => short[r.kind] || '–').join('  ›  ');
  out.push(text(x0, y0 + 152, 'Last: ' + (last || '–'), 24, { fill: '#444' }));
  out.push(text(x0, y0 + 190, 'Next up: ' + KIND[gs.next], 28, { bold: true }));
  return out.join('\n');
}

export function overviewPage(d) {
  const { now, tasks, habits, ws, gs, events } = d;
  const fx = 24, fy = HEAD + 8, fw = 1060, fh = H - fy - 24;
  const rx = fx + fw + 32, rw = W - rx - 24;
  const sep = y => `<line x1="${rx}" y1="${y}" x2="${rx + rw}" y2="${y}" stroke="#ccc" stroke-width="2"/>`;
  const habitsTop = fy + 680;
  const body = [
    bubbleField(tasks, fx, fy, fw, fh, now.today, 1.3),
    gymTile(gs, rx, fy, rw),
    sep(fy + 230),
    text(rx, fy + 272, 'TODAY', 22, { fill: '#666', bold: true }),
    calendarBox(events, now.today, rx, fy + 282, rw, habitsTop - fy - 340),
    sep(habitsTop - 30),
    text(rx, habitsTop + 12, `HABITS · ${habits.filter(h => h.done).length} of ${habits.length} done · tap to tick`, 22, { fill: '#666', bold: true }),
    habitsBox(habits, rx, habitsTop + 26, rw, fy + fh - habitsTop - 26, 2),
  ].join('\n');
  return frame(now, 'Overview', 1, PAGES, body);
}

export function bubblesPage(d) {
  const { now, tasks } = d;
  const body = bubbleField(tasks, 24, HEAD + 8, W - 48, H - HEAD - 72, now.today, 1.6) +
    text(W / 2, H - 22, `${tasks.length} tasks · dark = work · white = personal · double ring = overdue · dashed = someday`, 24, { anchor: 'middle', fill: '#444' });
  return frame(now, 'Bubbles', 2, PAGES, body);
}

export function gymPage(d) {
  const { now, ws, gs } = d;
  const out = [];
  const y0 = HEAD + 20;
  // left: weight numbers
  out.push(text(40, y0 + 34, 'WEIGHT TREND', 24, { fill: '#666', bold: true }));
  out.push(text(40, y0 + 140, ws.trendNow != null ? ws.trendNow.toFixed(1) : '–', 110, { bold: true }));
  out.push(text(330, y0 + 140, 'kg', 44));
  [['7 days', ws.c7], ['30 days', ws.c30], ['90 days', ws.c90]].forEach(([k, v], i) => {
    out.push(text(40, y0 + 200 + i * 38, k + (ws.daysSince >= 3 ? ' to ' + shortDate(ws.trendDate) : ''), 28, { fill: '#444' }));
    out.push(text(ws.daysSince >= 3 ? 290 : 200, y0 + 200 + i * 38, signed(v) + ' kg', 28, { bold: true }));
  });
  if (ws.lastWeighIn) out.push(text(40, y0 + 340, `Last weigh-in ${shortDate(ws.lastWeighIn)}` + (ws.daysSince >= 3 ? ` (${ws.daysSince} days ago)` : ''), 26, { bold: ws.daysSince >= 3 }));
  out.push(weightChart(ws, 520, y0, W - 560, 500, now.today, 120));
  // bottom: sessions per week
  const y1 = y0 + 540;
  out.push(text(40, y1 + 34, 'TRAINING SESSIONS PER WEEK', 24, { fill: '#666', bold: true }));
  out.push(text(40, y1 + 120, `${gs.thisWeek}/${gs.target}`, 80, { bold: true }));
  out.push(text(40, y1 + 160, 'this week', 26, { fill: '#444' }));
  out.push(text(40, y1 + 230, `${gs.avgYear ?? '–'} / week`, 44, { bold: true }));
  out.push(text(40, y1 + 266, `average in ${now.today.slice(0, 4)}`, 26, { fill: '#444' }));
  out.push(text(40, y1 + 320, `last 4 weeks ${gs.avg4} / week`, 26, { fill: '#444' }));
  out.push(text(40, y1 + 360, `${gs.sessionsYear} sessions this year`, 26, { fill: '#444' }));
  out.push(sessionsChart(gs, 520, y1, W - 560 - 420, H - y1 - 30));
  const px = W - 40 - 390;
  out.push(text(px, y1 + 34, 'LAST 6 SESSIONS', 24, { fill: '#666', bold: true }));
  out.push(pplList(gs, px, y1 + 50, 390, 58, 28));
  out.push(text(px, H - 50, 'Next up: ' + KIND[gs.next], 30, { bold: true }));
  return frame(now, 'Weight and gym', 3, PAGES, out.join('\n'));
}

export const pageCount = PAGES;
export function renderPage(n, d) {
  return n === 2 ? bubblesPage(d) : n === 3 ? gymPage(d) : n === 4 ? weatherPage(d) : n === 5 ? clockPage(d) : overviewPage(d);
}

// ---------- weather (Open-Meteo answers) ----------
// WMO weather code → [words, icon kind]
function wmo(c) {
  if (c === 0) return ['Clear', 'sun'];
  if (c === 1) return ['Mostly clear', 'sun'];
  if (c === 2) return ['Partly cloudy', 'part'];
  if (c === 3) return ['Cloudy', 'cloud'];
  if (c === 45 || c === 48) return ['Fog', 'fog'];
  if (c >= 51 && c <= 57) return ['Drizzle', 'rain'];
  if (c >= 61 && c <= 67) return [c >= 65 ? 'Heavy rain' : 'Rain', 'rain'];
  if (c >= 71 && c <= 77) return ['Snow', 'snow'];
  if (c >= 80 && c <= 82) return ['Showers', 'rain'];
  if (c === 85 || c === 86) return ['Snow showers', 'snow'];
  if (c >= 95) return ['Thunderstorm', 'storm'];
  return ['–', 'cloud'];
}
// A simple line-drawn weather icon, size s, centred at (x, y)
function wIcon(kind, x, y, s) {
  const k = s / 100, out = [];
  const sun = (cx, cy, r) => {
    out.push(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="#fff" stroke="#000" stroke-width="${6 * k}"/>`);
    for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4, r1 = r * 1.35, r2 = r * 1.75;
      out.push(`<line x1="${cx + r1 * Math.cos(a)}" y1="${cy + r1 * Math.sin(a)}" x2="${cx + r2 * Math.cos(a)}" y2="${cy + r2 * Math.sin(a)}" stroke="#000" stroke-width="${6 * k}" stroke-linecap="round"/>`); }
  };
  const cloud = (cx, cy, fill = '#fff') => out.push(`<path d="M ${cx - 38 * k} ${cy + 20 * k} a ${18 * k} ${18 * k} 0 0 1 ${4 * k} ${-35 * k} a ${24 * k} ${24 * k} 0 0 1 ${44 * k} ${-12 * k} a ${20 * k} ${20 * k} 0 0 1 ${30 * k} ${22 * k} a ${13 * k} ${13 * k} 0 0 1 ${-2 * k} ${25 * k} z" fill="${fill}" stroke="#000" stroke-width="${6 * k}" stroke-linejoin="round"/>`);
  if (kind === 'sun') sun(x, y, 26 * k);
  else if (kind === 'part') { sun(x + 14 * k, y - 16 * k, 18 * k); cloud(x - 4 * k, y + 10 * k); }
  else if (kind === 'fog') for (let i = 0; i < 4; i++) out.push(`<line x1="${x - 40 * k}" y1="${y - 24 * k + i * 16 * k}" x2="${x + 40 * k}" y2="${y - 24 * k + i * 16 * k}" stroke="#000" stroke-width="${6 * k}" stroke-linecap="round"/>`);
  else {
    cloud(x, y - 8 * k, kind === 'storm' ? '#ccc' : '#fff');
    if (kind === 'rain') for (let i = -1; i <= 1; i++) out.push(`<line x1="${x + i * 20 * k}" y1="${y + 22 * k}" x2="${x + i * 20 * k - 8 * k}" y2="${y + 42 * k}" stroke="#000" stroke-width="${6 * k}" stroke-linecap="round"/>`);
    if (kind === 'snow') for (let i = -1; i <= 1; i++) out.push(`<circle cx="${x + i * 20 * k}" cy="${y + 32 * k}" r="${5 * k}" fill="#000"/>`);
    if (kind === 'storm') out.push(`<polyline points="${x} ${y + 14 * k} ${x - 10 * k} ${y + 32 * k} ${x + 6 * k} ${y + 32 * k} ${x - 4 * k} ${y + 50 * k}" fill="none" stroke="#000" stroke-width="${6 * k}" stroke-linejoin="round"/>`);
  }
  return out.join('\n');
}
const hhmm = iso => iso ? iso.slice(11, 16) : '–';

// One place's weather, drawn in a column at x0 of width w
function weatherColumn(place, x0, y0, w, now) {
  const out = [], f = place.data;
  out.push(text(x0, y0 + 40, place.name, 44, { bold: true }));
  out.push(text(x0, y0 + 76, place.area, 26, { fill: '#666' }));
  if (!f || !f.current) { out.push(text(x0, y0 + 200, 'Weather not available right now', 30, { fill: '#666' })); return out.join('\n'); }
  const [words, icon] = wmo(f.current.weather_code);
  out.push(wIcon(icon, x0 + 90, y0 + 190, 150));
  out.push(text(x0 + 200, y0 + 220, Math.round(f.current.temperature_2m) + '°', 120, { bold: true }));
  out.push(text(x0 + 200, y0 + 268, `${words} · feels ${Math.round(f.current.apparent_temperature)}° · wind ${Math.round(f.current.wind_speed_10m)} km/h`, 26, { fill: '#444' }));
  const dly = f.daily;
  const hrs = f.hourly.time.map((t, i) => ({ t, temp: f.hourly.temperature_2m[i], rain: f.hourly.precipitation_probability[i] ?? 0, mm: f.hourly.precipitation?.[i] ?? 0, code: f.hourly.weather_code[i] }));
  const nowKey = now.today + 'T' + now.hm.slice(0, 2);
  const start = Math.max(0, hrs.findIndex(h => h.t.slice(0, 13) >= nowKey));
  const next = hrs.slice(start, start + 12);
  // Rain for the rest of today only (the daily figure covers all 24 hours, including hours already gone).
  // Shown as the expected amount as well, because a high chance of a trace of rain is common.
  const rest = hrs.filter(h => h.t.slice(0, 10) === now.today && h.t.slice(0, 13) >= nowKey);
  const restChance = rest.length ? Math.max(...rest.map(h => h.rain)) : 0;
  const restMm = Math.round(rest.reduce((s, h) => s + h.mm, 0) * 10) / 10;
  out.push(text(x0, y0 + 320, `Rest of today: up to ${restChance}% rain${restMm > 0 ? ` (${restMm} mm)` : ', dry'}  ·  sun ${hhmm(dly.sunrise[0])}–${hhmm(dly.sunset[0])}`, 28, { bold: true }));
  const cy0 = y0 + 360, ch = 250, cw = w - 20;
  out.push(`<rect x="${x0}" y="${cy0}" width="${cw}" height="${ch}" rx="12" fill="#fff" stroke="#bbb" stroke-width="2"/>`);
  if (next.length > 1) {
    const lo = Math.floor(Math.min(...next.map(h => h.temp)) - 1), hi = Math.ceil(Math.max(...next.map(h => h.temp)) + 1);
    const L = x0 + 20, R = x0 + cw - 20, T = cy0 + 50, B = cy0 + ch - 40, bw = (R - L) / next.length;
    next.forEach((h, i) => {
      const bx = L + i * bw, bh = (B - T) * h.rain / 100;
      if (h.rain > 0) out.push(`<rect x="${bx + 6}" y="${B - bh}" width="${bw - 12}" height="${bh}" fill="#ccc"/>`);
      if (h.rain >= 30) out.push(text(bx + bw / 2, B - 6, h.rain + '%', 18, { anchor: 'middle', fill: '#333' }));
      out.push(text(bx + bw / 2, B + 30, h.t.slice(11, 13), 22, { anchor: 'middle', fill: '#666' }));
    });
    const X = i => L + i * bw + bw / 2, Y = v => B - (v - lo) / (hi - lo) * (B - T);
    out.push(`<polyline fill="none" stroke="#000" stroke-width="5" points="${next.map((h, i) => X(i).toFixed(1) + ',' + Y(h.temp).toFixed(1)).join(' ')}"/>`);
    next.forEach((h, i) => { if (i % 3 === 0) out.push(text(X(i), Y(h.temp) - 14, Math.round(h.temp) + '°', 24, { anchor: 'middle', bold: true })); });
    out.push(text(x0 + 16, cy0 + 32, 'NEXT 12 HOURS · line = temperature · bars = chance of rain', 20, { fill: '#666', bold: true }));
  }
  // next days
  let dy = cy0 + ch + 30;
  for (let i = 1; i <= 5 && i < dly.time.length; i++) {
    const [dw, di] = wmo(dly.weather_code[i]);
    out.push(wIcon(di, x0 + 40, dy + 40, 60));
    out.push(text(x0 + 90, dy + 36, wdOf(dly.time[i]) + ' ' + shortDate(dly.time[i]), 28, { bold: true }));
    out.push(text(x0 + 90, dy + 68, dw, 24, { fill: '#444' }));
    out.push(text(x0 + cw - 10, dy + 36, `${Math.round(dly.temperature_2m_max[i])}° / ${Math.round(dly.temperature_2m_min[i])}°`, 30, { anchor: 'end', bold: true }));
    const mm = dly.precipitation_sum?.[i];
    out.push(text(x0 + cw - 10, dy + 68, `rain ${dly.precipitation_probability_max[i] ?? 0}%` + (mm != null ? ` · ${Math.round(mm * 10) / 10} mm` : ''), 24, { anchor: 'end', fill: '#444' }));
    dy += 90;
  }
  return out.join('\n');
}

export function weatherPage(d) {
  const { now, weather } = d;
  const places = weather || [];
  const w = (W - 120) / 2;
  const body = places.map((p, i) => weatherColumn(p, 40 + i * (w + 40), HEAD + 20, w, now)).join('\n') +
    `<line x1="${W / 2}" y1="${HEAD + 30}" x2="${W / 2}" y2="${H - 40}" stroke="#ccc" stroke-width="2"/>` +
    text(W - 40, H - 16, 'Weather: Open-Meteo', 18, { anchor: 'end', fill: '#888' });
  return frame(now, 'Weather', 4, PAGES, body);
}

// ---------- world clock (a 24-hour dial, after xkcd's "Now") ----------
// Noon at the top, midnight at the bottom; each city sits at its own local time.
export const CITIES = [
  { name: 'New York', tz: 'America/New_York' },
  { name: 'London', tz: 'Europe/London' },
  { name: 'Hong Kong', tz: 'Asia/Hong_Kong' },
  { name: 'Tokyo', tz: 'Asia/Tokyo' },
];
export function cityTimes(nowMs = Date.now()) {
  return CITIES.map(c => {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: c.tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short', day: 'numeric', month: 'short' })
      .formatToParts(new Date(nowMs)).map(p => [p.type, p.value]));
    const h = Number(parts.hour), m = Number(parts.minute);
    // offset from UTC in hours, from the same moment
    const local = Date.UTC(...new Intl.DateTimeFormat('en-CA', { timeZone: c.tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date(nowMs)).filter(p => p.type !== 'literal').map((p, i) => Number(p.value) - (i === 1 ? 1 : 0)));
    return { ...c, h, m, hours: h + m / 60, hm: parts.hour + ':' + parts.minute, day: `${parts.weekday} ${parts.day} ${parts.month}`, offset: Math.round((local - nowMs) / 360000) / 10 };
  });
}

export function clockPage(d) {
  const { now } = d;
  const cities = d.cities || cityTimes();
  const out = [];
  const cx = 560, cy = HEAD + 20 + 560, R = 520;
  const ang = hrs => (hrs - 12) / 24 * 2 * Math.PI;          // 0 = top (noon), clockwise
  const pt = (hrs, r) => [cx + r * Math.sin(ang(hrs)), cy - r * Math.cos(ang(hrs))];
  // night half (6pm → 6am, the bottom half) shaded, day half white
  const [nx1, ny1] = pt(18, R), [nx2, ny2] = pt(6, R);
  out.push(`<circle cx="${cx}" cy="${cy}" r="${R}" fill="#fff" stroke="#000" stroke-width="5"/>`);
  out.push(`<path d="M ${nx1} ${ny1} A ${R} ${R} 0 0 1 ${nx2} ${ny2} Z" fill="#d6d6d6"/>`);
  out.push(`<circle cx="${cx}" cy="${cy}" r="${R}" fill="none" stroke="#000" stroke-width="5"/>`);
  // hour ticks and labels on the outer ring
  for (let h = 0; h < 24; h++) {
    const big = h % 3 === 0, [x1, y1] = pt(h, R), [x2, y2] = pt(h, R - (big ? 34 : 18));
    out.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#000" stroke-width="${big ? 5 : 3}"/>`);
    if (big) {
      const [lx, ly] = pt(h, R - 66);
      const lab = h === 0 ? 'Midnight' : h === 12 ? 'Noon' : (h % 12) + (h < 12 ? 'am' : 'pm');
      out.push(text(lx, ly + 10, lab, h % 12 === 0 ? 30 : 28, { anchor: 'middle', bold: h % 12 === 0 }));
    }
  }
  out.push(text(cx, cy - R + 130, 'day', 26, { anchor: 'middle', fill: '#666' }));
  out.push(text(cx, cy + R - 110, 'night', 26, { anchor: 'middle', fill: '#444' }));
  // cities: a spoke from the centre to each city's local time, label at the end
  const radii = [380, 380, 220, 340];                        // NY, London, HK, Tokyo — staggered so close cities don't collide
  cities.forEach((c, i) => {
    const r = radii[i % radii.length], [x, y] = pt(c.hours, r), [x0, y0] = pt(c.hours, 40);
    const home = c.name === 'Tokyo';
    out.push(`<line x1="${x0}" y1="${y0}" x2="${x}" y2="${y}" stroke="#000" stroke-width="${home ? 7 : 4}"/>`);
    out.push(`<circle cx="${x}" cy="${y}" r="${home ? 16 : 12}" fill="#000"/>`);
    const right = Math.sin(ang(c.hours)) >= 0;
    const bx = Math.max(10, Math.min(1110 - 230, right ? x + 20 : x - 250));   // keep the label on the dial side of the page
    out.push(`<rect x="${bx}" y="${y - 32}" width="230" height="64" rx="10" fill="#fff" stroke="#000" stroke-width="${home ? 4 : 2}"/>`);
    out.push(text(bx + 115, y - 4, c.name, 26, { anchor: 'middle', bold: true }));
    out.push(text(bx + 115, y + 24, c.hm, 26, { anchor: 'middle' }));
  });
  out.push(`<circle cx="${cx}" cy="${cy}" r="40" fill="#000"/>`);
  // city cards on the right
  const tokyo = cities.find(c => c.name === 'Tokyo');
  let y = HEAD + 40;
  const x = 1160;
  cities.forEach(c => {
    const diff = tokyo ? Math.round((c.offset - tokyo.offset) * 10) / 10 : 0;
    const rel = c.name === 'Tokyo' ? 'you are here' : diff === 0 ? 'same time as Tokyo' : `${Math.abs(diff)}h ${diff < 0 ? 'behind' : 'ahead of'} Tokyo`;
    const night = c.hours < 6 || c.hours >= 22, work = c.hours >= 9 && c.hours < 18;
    out.push(text(x, y + 34, c.name.toUpperCase(), 26, { bold: true, fill: '#444' }));
    out.push(text(x, y + 118, c.hm, 86, { bold: true }));
    out.push(text(x + 270, y + 82, c.day, 28));
    out.push(text(x + 270, y + 118, night ? 'asleep' : work ? 'working hours' : c.hours < 12 ? 'morning' : 'evening', 26, { fill: '#444' }));
    out.push(text(x, y + 158, rel, 24, { fill: '#666' }));
    y += 250;
  });
  return frame(now, 'World clock', 5, PAGES, out.join('\n'));
}

// Tap map for a page: one line per bubble, "id x y r" in landscape pixels (what the Kindle script reads)
export function tapMap(n, d) {
  HITS = [];
  renderPage(n, d);
  return hitsText();
}
function hitsText() {
  const lines = HITS.map(h => h.k === 'r' ? `r ${h.id} ${h.x1} ${h.y1} ${h.x2} ${h.y2}` : `c ${h.id} ${h.x} ${h.y} ${h.r}`);
  HITS = null;
  return lines.join('\n') + '\n';
}
// Tap map for a task page (its buttons)
export function taskMap(t, d, ask) { HITS = []; taskPage(t, d, ask); return hitsText(); }

// A tappable button on the task page
function button(id, x, y, w, h, label, o = {}) {
  const out = [];
  out.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="14" fill="${o.dark ? '#222' : o.on ? '#bbb' : '#fff'}" stroke="#000" stroke-width="${o.bold ? 5 : 3}"/>`);
  out.push(text(x + w / 2, y + h / 2 + (o.size || 30) * 0.36, label, o.size || 30, { anchor: 'middle', bold: true, fill: o.dark ? '#fff' : '#000' }));
  if (HITS) HITS.push({ k: 'r', id: 'act:' + id, x1: x, y1: y, x2: x + w, y2: y + h });
  return out.join('\n');
}

// Wrap long text into lines of at most `chars` characters (keeps the user's own line breaks)
function wrapText(s, chars) {
  const out = [];
  String(s || '').split(/\r?\n/).forEach(par => {
    let cur = '';
    par.split(/\s+/).filter(Boolean).forEach(w => {
      while (w.length > chars) { if (cur) { out.push(cur); cur = ''; } out.push(w.slice(0, chars)); w = w.slice(chars); }
      if (!cur) cur = w; else if ((cur + ' ' + w).length <= chars) cur += ' ' + w; else { out.push(cur); cur = w; }
    });
    out.push(cur);
  });
  return out;
}

// One task's details, like the task card in the app
export function taskPage(t, d, ask) {
  const { now } = d;
  const out = [];
  if (!t) return frame(now, 'Task', '–', PAGES, text(W / 2, H / 2, 'That task is gone (done or deleted).', 40, { anchor: 'middle' }));
  const today = now.today, work = t.tag === 'work';
  const x0 = 60, y0 = HEAD + 40;
  // tag pill + title
  out.push(`<rect x="${x0}" y="${y0}" width="180" height="48" rx="24" fill="${work ? '#222' : '#fff'}" stroke="#000" stroke-width="3"/>`);
  out.push(text(x0 + 90, y0 + 33, work ? 'Work' : 'Personal', 26, { anchor: 'middle', bold: true, fill: work ? '#fff' : '#000' }));
  const titleLines = wrapText(t.title, 26).slice(0, 3);
  titleLines.forEach((l, i) => out.push(text(x0, y0 + 130 + i * 70, l, 60, { bold: true })));
  let y = y0 + 130 + titleLines.length * 70 + 20;
  // facts
  const n = t.due ? daysLeft(t, today) : null;
  const due = !t.due ? 'No deadline (someday)' : shortDate(t.due) + ' ' + t.due.slice(0, 4) + '  ·  ' +
    (n < 0 ? `${-n} days overdue` : n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`);
  const facts = [
    ['Due', due],
    ['Importance', `${t.importance} / 10`],
    ['Urgency', `${Math.round(urgencyOf(t, today) * 10)} / 10` + (typeof t.urgency === 'number' && t.urgency !== 0 ? ` (nudged ${t.urgency > 0 ? 'sooner' : 'later'})` : '')],
    ['Added', t.created_at ? shortDate(isoOf(Date.parse(t.created_at) + 9 * 3600000)) : '–'],
  ];
  facts.forEach(([k, v]) => { out.push(text(x0, y, k, 30, { fill: '#666' })); out.push(text(x0 + 240, y, v, 32, { bold: k === 'Due' })); y += 54; });
  // notes
  y += 20;
  out.push(`<line x1="${x0}" y1="${y - 30}" x2="1060" y2="${y - 30}" stroke="#ccc" stroke-width="2"/>`);
  out.push(text(x0, y + 10, 'NOTES', 24, { fill: '#666', bold: true }));
  const notes = wrapText(t.notes, 58);
  const maxLines = Math.floor((H - 80 - (y + 50)) / 44);
  if (!String(t.notes || '').trim()) out.push(text(x0, y + 60, 'No notes', 30, { fill: '#888' }));
  else notes.slice(0, maxLines).forEach((l, i) => out.push(text(x0, y + 60 + i * 44, i === maxLines - 1 && notes.length > maxLines ? fit(l + ' …', 1500, 30) : l, 30)));
  // ---- buttons (right column); every change saves straight away ----
  const bx = 1120, bw = 500, g = 18;
  let by = y0;
  out.push(`<line x1="${bx - 30}" y1="${y0}" x2="${bx - 30}" y2="${H - 90}" stroke="#ccc" stroke-width="2"/>`);
  out.push(button('complete', bx, by, bw, 100, '✓  Complete', { dark: true, size: 40 })); by += 100 + 34;
  out.push(text(bx, by, 'IMPORTANCE', 22, { fill: '#666', bold: true })); by += 14;
  out.push(button('imp-', bx, by, 150, 84, '−', { size: 48 }));
  out.push(text(bx + bw / 2, by + 60, String(t.importance), 52, { anchor: 'middle', bold: true }));
  out.push(button('imp+', bx + bw - 150, by, 150, 84, '+', { size: 48 })); by += 84 + 34;
  out.push(text(bx, by, 'DUE', 22, { fill: '#666', bold: true })); by += 14;
  const hw = (bw - g) / 2;
  out.push(button('due0', bx, by, hw, 76, 'Today', { on: t.due === today }));
  out.push(button('due1', bx + hw + g, by, hw, 76, 'Tomorrow', { on: n === 1 })); by += 76 + g;
  out.push(button('due7', bx, by, hw, 76, '+1 week'));
  out.push(button('dueN', bx + hw + g, by, hw, 76, 'Someday', { on: !t.due })); by += 76 + 34;
  out.push(text(bx, by, 'TYPE', 22, { fill: '#666', bold: true })); by += 14;
  out.push(button('tag', bx, by, bw, 76, work ? 'Work  →  make Personal' : 'Personal  →  make Work', { size: 28 })); by += 76 + 40;
  out.push(ask === 'delete'
    ? button('delyes', bx, by, bw, 84, 'Tap again to delete', { bold: true, size: 32 })
    : button('del', bx, by, bw, 84, 'Delete', { size: 32 }));
  out.push(text(W / 2, H - 30, 'Changes save straight away · tap the left side or press a page button to go back', 26, { anchor: 'middle', fill: '#444' }));
  return frame(now, 'Task', '–', PAGES, out.join('\n'));
}

// ---------- grey-scale PNG ----------
// Turn RGBA pixels into an 8-bit grey PNG (optionally rotated 90° clockwise for the Kindle's portrait framebuffer).
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(type, data) {
  const out = new Uint8Array(12 + data.length), dv = new DataView(out.buffer);
  dv.setUint32(0, data.length); for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8); dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length))); return out;
}
export async function greyPng(rgba, w, h, rotate, deflate) {
  const ow = rotate ? h : w, oh = rotate ? w : h;
  const raw = new Uint8Array((ow + 1) * oh);
  for (let y = 0; y < oh; y++) {
    raw[y * (ow + 1)] = 0;                               // filter: none
    for (let x = 0; x < ow; x++) {
      // rotate 90° clockwise: output (x, y) comes from source (y, h - 1 - x)
      const sx = rotate ? y : x, sy = rotate ? h - 1 - x : y;
      const i = (sy * w + sx) * 4, a = rgba[i + 3] / 255;
      const g = (0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]) * a + 255 * (1 - a);
      raw[y * (ow + 1) + 1 + x] = Math.round(g);
    }
  }
  const ihdr = new Uint8Array(13), dv = new DataView(ihdr.buffer);
  dv.setUint32(0, ow); dv.setUint32(4, oh); ihdr[8] = 8; ihdr[9] = 0; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const idat = await deflate(raw);
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
