// Kindle pages for the Bubbles app (Supabase Edge Function "kindle").
//
// GET /functions/v1/kindle?token=…&page=1          → grey PNG, 1680 x 1264 (landscape)
//     &rotate=1                                     → same picture turned 90° clockwise (1264 x 1680, the Kindle's own orientation)
//     &format=svg                                   → the drawing as SVG (quick look in a browser)
// Pages: 1 = overview, 2 = bubbles, 3 = weight and gym.
//     &format=map                                   → text, one line per bubble on that page: "id x y r" (for taps)
//     &task=<id>                                    → that task's detail page instead of a numbered page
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

  const [tasksR, habitsR, logsR] = await Promise.all([
    sb.from('tasks').select('id,title,due,importance,tag,created_at,urgency,notes').eq('owner', owner).is('done_at', null).order('created_at').order('id'),   // fixed order, so the tap map matches the picture
    sb.from('habits').select('id,name,kind,target_per_week,daily_target,source_url,sort_order').eq('owner', owner).order('sort_order'),
    sb.from('habit_log').select('habit_id,done_on,count').eq('owner', owner).gte('done_on', since),
  ]);
  const habitRows = habitsR.data ?? [];
  const base = habitRows.map(h => h.source_url).find(u => u && /what=/.test(u));
  const [weight, gym, steps, cal] = base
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
    events: cal?.events ?? [],
  };
  if (url.searchParams.get('format') === 'map') return new Response(R.tapMap(page, data), { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
  const taskId = url.searchParams.get('task');
  const svg = taskId ? R.taskPage(data.tasks.find(t => t.id === taskId), data) : R.renderPage(page, data);
  if (url.searchParams.get('format') === 'svg') return new Response(svg, { headers: { 'content-type': 'image/svg+xml; charset=utf-8', 'cache-control': 'no-store' } });

  const fonts = await setup();
  const img = new Resvg(svg, { font: { fontBuffers: fonts, defaultFontFamily: 'Inter', loadSystemFonts: false } }).render();
  const png = await R.greyPng(img.pixels, img.width, img.height, rotate, deflate);
  img.free();
  return new Response(png, { headers: { 'content-type': 'image/png', 'cache-control': 'no-store' } });
});
