// Kindle pages for the Bubbles app (Supabase Edge Function "kindle").
//
// GET /functions/v1/kindle?token=…&page=1          → grey PNG, 1680 x 1264 (landscape)
//     &rotate=1                                     → same picture turned 90° clockwise (1264 x 1680, the Kindle's own orientation)
//     &format=svg                                   → the drawing as SVG (quick look in a browser)
// Pages: 1 = overview, 2 = bubbles, 3 = weight and gym, 4 = weather (Open-Meteo), 5 = world clock.
//     &format=map                                   → text, one line per bubble on that page: "id x y r" (for taps)
//     &task=<id>                                    → that task's detail page instead of a numbered page (&ask=delete: confirm step)
//     &action=…                                     → a change, answers "ok": complete, del, imp-, imp+, due0, due1, due7, dueN, tag
//                                                     (with &task=<id>), or tick (with &habit=<id>: ticks today, or unticks if already done)
//
// The password in the address and whose data to show live in the table kindle_config (sql/012).
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase automatically.
// Gym, weight and steps come from the same Google Sheet script the app uses (its address is
// taken from the first habit that has a Sync URL), so no sheet secrets are stored here.

import { createClient } from 'npm:@supabase/supabase-js@2';
import { initWasm, Resvg } from 'npm:@resvg/resvg-wasm@2.6.2';
import * as R from './render.js';

const WASM_URL = 'https://unpkg.com/@resvg/resvg-wasm@2.6.2/index_bg.wasm';
const FONT_URLS = [
  'https://unpkg.com/@expo-google-fonts/inter@0.4.3/400Regular/Inter_400Regular.ttf',
  'https://unpkg.com/@expo-google-fonts/inter@0.4.3/700Bold/Inter_700Bold.ttf',
];

// Loaded once per running instance
let ready: Promise<Uint8Array[]> | null = null;
function setup() {
  if (!ready) ready = (async () => {
    await initWasm(fetch(WASM_URL));
    return Promise.all(FONT_URLS.map(async u => new Uint8Array(await (await fetch(u)).arrayBuffer())));
  })();
  ready.catch(() => { ready = null; });
  return ready;
}

// Sheet answers are cached for 10 minutes (the script is slow and the numbers change rarely)
const sheetCache: Record<string, { at: number; data: any }> = {};
async function sheet(base: string, what: string, extra = '') {
  const key = what + extra, hit = sheetCache[key];
  if (hit && Date.now() - hit.at < 10 * 60000) return hit.data;
  try {
    const url = base.replace(/what=[^&]*/, 'what=' + what) + extra;
    const res = await fetch(url, { signal: AbortSignal.timeout(25000), redirect: 'follow' });
    const data = await res.json();
    if (data && !data.error) sheetCache[key] = { at: Date.now(), data };
    return data;
  } catch (_) {
    return hit ? hit.data : null;     // fall back to the last good answer
  }
}

// Weather from Open-Meteo (free, no key), cached for 15 minutes per place
const PLACES = [
  { name: 'Aobadai', area: 'Meguro · home', lat: 35.6505, lon: 139.6930 },
  { name: 'Osaki', area: 'Shinagawa', lat: 35.6197, lon: 139.7286 },
];
const wxCache: Record<string, { at: number; data: any }> = {};
async function forecast(p: { name: string; lat: number; lon: number }) {
  const hit = wxCache[p.name];
  if (hit && Date.now() - hit.at < 15 * 60000) return hit.data;
  try {
    const u = `https://api.open-meteo.com/v1/forecast?latitude=${p.lat}&longitude=${p.lon}` +
      '&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m' +
      '&hourly=temperature_2m,precipitation_probability,precipitation,weather_code' +
      '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,sunrise,sunset' +
      '&timezone=Asia%2FTokyo&forecast_days=6';
    const data = await (await fetch(u, { signal: AbortSignal.timeout(15000) })).json();
    if (data && data.current) wxCache[p.name] = { at: Date.now(), data };
    return data?.current ? data : hit?.data ?? null;
  } catch (_) {
    return hit ? hit.data : null;     // fall back to the last good answer
  }
}

async function deflate(raw: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

Deno.serve(async req => {
  const url = new URL(req.url);
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const cfg = (await sb.from('kindle_config').select('token,owner').eq('id', 1).maybeSingle()).data;
  if (!cfg || url.searchParams.get('token') !== cfg.token) return new Response('unauthorised', { status: 401 });

  const page = Math.min(R.pageCount, Math.max(1, Number(url.searchParams.get('page')) || 1));
  const rotate = url.searchParams.get('rotate') === '1';
  const owner = cfg.owner;
  const now = R.tokyoNow();
  const since = R.isoOf(R.parseIso(now.habitDay) - 8 * 86400000);

  const [tasksR, habitsR, logsR, eventsR] = await Promise.all([
    sb.from('tasks').select('id,title,due,importance,tag,created_at,urgency,notes').eq('owner', owner).is('done_at', null).order('created_at').order('id'),   // fixed order, so the tap map matches the picture
    sb.from('habits').select('id,name,kind,target_per_week,daily_target,source_url,sort_order').eq('owner', owner).order('sort_order'),
    sb.from('habit_log').select('habit_id,done_on,count').eq('owner', owner).gte('done_on', since),
    // the app's own events that could fall on today (repeats are worked out in render.js)
    sb.from('events').select('title,on_date,end_date,start_time,end_time,repeat,repeat_until,skip_dates').eq('owner', owner)
      .lte('on_date', now.today).or(`repeat.neq.none,on_date.eq.${now.today},end_date.gte.${now.today}`),
  ]);
  if (eventsR.error) console.error('events: ' + eventsR.error.message);
  const habitRows = habitsR.data ?? [];

  // ---- changes from the Kindle ----
  const action = url.searchParams.get('action');
  if (action) {
    const ok = (msg = 'ok') => new Response(msg, { headers: { 'content-type': 'text/plain', 'cache-control': 'no-store' } });
    const tid = url.searchParams.get('task'), hid = url.searchParams.get('habit');
    if (action === 'tick' && hid) {
      const h = habitRows.find(x => x.id === hid);
      if (!h || h.source_url) return ok('not tickable');
      const day = now.habitDay;
      const has = (logsR.data ?? []).some(l => l.habit_id === hid && l.done_on === day);
      if (has) await sb.from('habit_log').delete().eq('owner', owner).eq('habit_id', hid).eq('done_on', day);
      else await sb.from('habit_log').insert({ owner, habit_id: hid, done_on: day, count: h.daily_target || 1 });
      return ok(has ? 'unticked' : 'ticked');
    }
    const t = (tasksR.data ?? []).find(x => x.id === tid);
    if (!t) return ok('no task');
    const plus = n => R.isoOf(R.parseIso(now.today) + n * 86400000);
    let r;
    if (action === 'complete') r = await sb.from('tasks').update({ done_at: new Date().toISOString() }).eq('id', tid).eq('owner', owner);
    else if (action === 'del') r = await sb.from('tasks').delete().eq('id', tid).eq('owner', owner);
    else if (action === 'imp-' || action === 'imp+') r = await sb.from('tasks').update({ importance: Math.max(1, Math.min(10, t.importance + (action === 'imp+' ? 1 : -1))) }).eq('id', tid).eq('owner', owner);
    else if (action === 'due0' || action === 'due1' || action === 'due7') r = await sb.from('tasks').update({ due: plus(action === 'due0' ? 0 : action === 'due1' ? 1 : 7), urgency: null }).eq('id', tid).eq('owner', owner);
    else if (action === 'dueN') r = await sb.from('tasks').update({ due: null, urgency: null }).eq('id', tid).eq('owner', owner);
    else if (action === 'tag') r = await sb.from('tasks').update({ tag: t.tag === 'work' ? 'personal' : 'work' }).eq('id', tid).eq('owner', owner);
    else return ok('unknown action');
    return ok(r?.error ? 'error: ' + r.error.message : 'ok');
  }
  const base = habitRows.map(h => h.source_url).find(u => u && /what=/.test(u));
  const simple = page >= 4 && !url.searchParams.get('task');      // weather and clock pages don't need the sheet
  const [weight, gym, steps, cal] = base && !simple
    ? await Promise.all([sheet(base, 'weight'), sheet(base, 'gym'), sheet(base, 'steps'), sheet(base, 'calendar', '&days=1')])
    : [null, null, null, null];
  const sheetData = { weight, gym, steps };
  const gymHabit = habitRows.find(h => /what=gym/.test(h.source_url ?? ''));

  const data = {
    now,
    tasks: tasksR.data ?? [],
    habits: R.habitStatus(habitRows, logsR.data ?? [], sheetData, now),
    ws: R.weightStats(weight, now.today),
    gs: R.gymStats(gym, now.today, gymHabit?.target_per_week ?? 3),
    events: [...(cal?.events ?? []), ...R.myEventsOn(eventsR.data, now.today)],   // family calendar + app events
    weather: page === 4 ? await Promise.all(PLACES.map(async p => ({ ...p, data: await forecast(p) }))) : [],
  };
  const taskId = url.searchParams.get('task'), ask = url.searchParams.get('ask');
  const task = taskId ? data.tasks.find(t => t.id === taskId) : null;
  if (url.searchParams.get('format') === 'map') {
    const map = taskId ? R.taskMap(task, data, ask) : R.tapMap(page, data);
    return new Response(map, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
  }
  const svg = taskId ? R.taskPage(task, data, ask) : R.renderPage(page, data);
  if (url.searchParams.get('format') === 'svg') return new Response(svg, { headers: { 'content-type': 'image/svg+xml; charset=utf-8', 'cache-control': 'no-store' } });

  const fonts = await setup();
  const img = new Resvg(svg, { font: { fontBuffers: fonts, defaultFontFamily: 'Inter', loadSystemFonts: false } }).render();
  const png = await R.greyPng(img.pixels, img.width, img.height, rotate, deflate);
  img.free();
  return new Response(png, { headers: { 'content-type': 'image/png', 'cache-control': 'no-store' } });
});
