// NEXO · generador automático. Uso:  node build.mjs
// Descarga datos reales -> calcula métricas/veredictos por reglas -> inyecta en template.html -> dist/
import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { fetchCoinGecko, fetchYahoo, fetchFx, fetchFeed } from './src/fetchers.mjs';
import * as A from './src/analysis.mjs';
import { evalConst, replaceConst, patch } from './src/inject.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const P = (...p) => path.join(ROOT, ...p);
const config = JSON.parse(await fs.readFile(P('config.json'), 'utf8'));
const template = await fs.readFile(P('template.html'), 'utf8');
const cache = await fs.readFile(P('data', 'last_good.json'), 'utf8').then(JSON.parse).catch(() => ({}));
const now = new Date();
const BUILD = A.buildId(now);
const report = { builtAt: now.toISOString(), buildId: BUILD, data: [], warnings: [], feeds: [], patches: [] };
const warn = (m) => { report.warnings.push(m); console.warn('⚠', m); };
const settle = async (label, fn) => { try { return await fn(); } catch (e) { warn(`${label}: ${e.message}`); return null; } };

// ------------------------------------------------------------- 1. MERCADO
const holdingsCfg = config.holdings;
const cgIds = (vs) => holdingsCfg.filter((h) => h.source.type === 'coingecko' && h.source.vs === vs).map((h) => h.source.id);
const yahooSyms = holdingsCfg.filter((h) => h.source.type === 'yahoo').map((h) => h.source.symbol);

const [cgEur, cgUsd, fxRaw, brentRaw, tnxRaw, ...yahooRes] = await Promise.all([
  settle('CoinGecko EUR', () => fetchCoinGecko(cgIds('eur'), 'eur')),
  settle('CoinGecko USD', () => fetchCoinGecko(cgIds('usd'), 'usd')),
  settle('FX Frankfurter', fetchFx),
  settle('Brent', () => fetchYahoo('BZ=F')),
  settle('US10Y', () => fetchYahoo('^TNX')),
  ...yahooSyms.map((s) => settle(`Yahoo ${s}`, () => fetchYahoo(s))),
]);
const yahooBySym = Object.fromEntries(yahooSyms.map((s, i) => [s, yahooRes[i]]));
const tplDefaults = Object.fromEntries(evalConst(template, 'DEFAULT_PORTFOLIO').map((h) => [h.id, h]));
const newCache = { ...cache };
const pad7 = (arr) => { const a = arr.slice(-7); while (a.length < 7) a.unshift(a[0]); return a; };

const holdings = holdingsCfg.map((c) => {
  let md = null, live = false, stale = false;
  if (c.source.type === 'coingecko') md = (c.source.vs === 'eur' ? cgEur : cgUsd)?.[c.source.id];
  else if (c.source.type === 'yahoo') md = yahooBySym[c.source.symbol];
  else if (c.source.type === 'par') md = { price: 1, change24h: 0, spark: Array(7).fill(1), source: 'Valor nominal (config)', sourceUrl: '', asOf: '' };
  if (md && c.source.type !== 'par') { live = true; newCache[c.id] = md; }
  if (!md && cache[c.id]) { md = cache[c.id]; stale = true; warn(`${c.id}: sin dato nuevo; uso caché de ${md.asOf}`); }
  if (!md && tplDefaults[c.id]) { const d = tplDefaults[c.id]; md = { price: d.currentPrice, change24h: d.change24h, spark: d.spark, source: 'Plantilla (obsoleto)', sourceUrl: '', asOf: 'plantilla' }; stale = true; warn(`${c.id}: sin dato nuevo ni caché; uso valor de la plantilla`); }
  if (!md) throw new Error(`Sin precio para ${c.id}`);
  report.data.push({ id: c.id, price: md.price, change24h: md.change24h, source: md.source, asOf: md.asOf, stale });
  return {
    id: c.id, ticker: c.ticker, name: c.name, category: c.category, currency: c.currency, qty: c.qty, entryPrice: c.entryPrice,
    currentPrice: md.price, change24h: Number((md.change24h ?? 0).toFixed(2)), spark: pad7(md.spark),
    meta: c.meta + (stale ? ' · ⚠ precio en caché' : ''), ...(c.isBond ? { isBond: true, couponPct: c.couponPct } : {}),
    targetWeightPct: c.targetWeightPct ?? null,
    live: live && !stale, sourceName: md.source, sourceUrl: md.sourceUrl, asOf: md.asOf,
  };
});

const fx = fxRaw || cache.fx || { price: evalConst(template, 'DEFAULT_FX_RATE'), change24h: 0, spark: Array(7).fill(evalConst(template, 'DEFAULT_FX_RATE')), source: 'plantilla', asOf: 'plantilla' };
if (fxRaw) newCache.fx = fxRaw; else warn('FX no actualizado');
const brent = brentRaw || cache.brent || (warn('Brent no actualizado'), { price: 0, change24h: 0, spark: Array(7).fill(0) });
if (brentRaw) newCache.brent = brentRaw;
const tnx = tnxRaw || cache.tnx || (warn('US10Y no actualizado'), { price: 0, prevClose: 0, spark: Array(7).fill(0) });
if (tnxRaw) newCache.tnx = tnxRaw;
report.data.push({ id: 'EURUSD', price: fx.price, source: fx.source, asOf: fx.asOf }, { id: 'Brent', price: brent.price, source: brent.source, asOf: brent.asOf }, { id: 'US10Y', price: tnx.price, source: tnx.source, asOf: tnx.asOf });

const M = A.computeMetrics(holdings, fx.price);
const macro = {
  fx, brent, us10y: { price: tnx.price, change24h: tnx.change24h }, manual: config.manual,
  us10yPb: Math.round((tnx.price - (tnx.prevClose ?? tnx.price)) * 100),
};

// ------------------------------------------------------------- 2. NOTICIAS
const rawByModule = {};
for (const [mod, feeds] of Object.entries(config.news.feeds)) {
  const results = await Promise.all(feeds.map((f) => settle(`RSS ${f.name}`, () => fetchFeed(f)).then((r) => { report.feeds.push({ module: mod, name: f.name, items: r ? r.length : 0, ok: !!r }); return r || []; })));
  rawByModule[mod] = results.flat();
}
const kw = config.news.assetKeywords;
const common = { now, keywords: kw, maxAgeDays: config.news.maxAgeDays };
const modules = ['economia', 'tecnologia', 'diseno', 'videojuegos'];
const picked = {};
for (const mod of modules) {
  const raw = rawByModule[mod] || [];
  const modCommon = { ...common, keywords: (mod === 'economia' || mod === 'tecnologia') ? kw : {} };
  if (mod === 'economia') {
    const spainRaw = raw.filter((i) => (i.subcat || '').startsWith('Política'));
    const rest = raw.filter((i) => !(i.subcat || '').startsWith('Política'));
    const sp = A.pickNews(spainRaw, { ...modCommon, max: 3 });
    const others = A.pickNews(rest, { ...modCommon, max: config.news.maxPerModule - sp.length, prioritizeAssets: true });
    picked[mod] = [...sp, ...others];
  } else picked[mod] = A.pickNews(raw, { ...modCommon, max: config.news.maxPerModule, prioritizeAssets: mod === 'tecnologia' });
}
const newsItems = Object.fromEntries(modules.map((m) => [m, picked[m].map((n, i) => A.newsToItem(n, m, i, now))]));
const worldPicked = A.pickNews(rawByModule.mundo || [], { ...common, max: 3 });
const worldItems = worldPicked.map((n, i) => A.newsToItem({ ...n, subcat: 'Mundo' }, 'economia', i, now, 'mundo'));
const ottNews = A.ottItems(rawByModule.ott_ip || [], { max: 12, now, maxAgeDays: 14 });

// ------------------------------------------------------------- 3. FICHAS Y VISTAS
const posItems = A.portfolioItems(M, config.rules, { now, macro });
const [pfResumen, macroItem, ...positions] = posItems;
const tops = modules.map((m) => newsItems[m][0]).filter(Boolean);
const rests = modules.flatMap((m) => newsItems[m].slice(1));
const items = [pfResumen, macroItem, ...positions, ...tops, ...rests, ...worldItems];
// Orden estable: top5 primero para que el briefing de Pulso muestre las 6 fichas clave.
const ordered = [...items.filter((i) => i.top5), ...items.filter((i) => !i.top5)];

const spainN = picked.economia.find((n) => (n.subcat || '').startsWith('Política')) || picked.economia.find((n) => n.scope === 'ES_UE');
const spainIt = spainN ? newsItems.economia[picked.economia.indexOf(spainN)] : null;
const agenda = A.worldAgenda({
  spain: spainN ? { ...spainN, itemId: spainIt.id } : null,
  world: worldPicked[0] ? { ...worldPicked[0], itemId: worldItems[0].id } : null,
  macroItemId: 'macro-snapshot', now, M, macro: { brent, us10y: { price: tnx.price }, manual: config.manual },
});
const dom = A.dominoUpdate(evalConst(template, 'DOMINO_FACTORS'), evalConst(template, 'DOMINO_ASSETS'), M, config.rules, { brent, us10y: { price: tnx.price }, manual: config.manual });
const hardware = evalConst(template, 'HARDWARE_CYCLES').map((h) => ({
  ...h,
  priceNow: h.priceNow === '-11,4% vs pico' ? '611 € ref.' : h.priceNow,
  note: h.note + ' · Dato manual (sin fuente automática).',
}));
const benchmarks = {
  brent: { ticker: 'Brent', price: brent.price, change24h: Number(brent.change24h.toFixed(2)), spark: pad7(brent.spark) },
  uranium: { ticker: 'U3O8', ...config.manual.uraniumU3O8 },
  fx: { ticker: 'EUR/USD', price: fx.price, change24h: Number(fx.change24h.toFixed(2)), spark: pad7(fx.spark) },
  us10y: { ticker: 'US10Y', price: tnx.price },
};

// ------------------------------------------------------------- 4. INYECCIÓN
const portfolioOut = holdings.map(({ live, sourceName, sourceUrl, asOf, targetWeightPct, ...h }) => h);
let html = template;
const step = (label, fn) => { html = fn(html); report.patches.push(label); };
step('DEFAULT_PORTFOLIO', (h) => replaceConst(h, 'DEFAULT_PORTFOLIO', portfolioOut));
step('MARKET_BENCHMARKS', (h) => replaceConst(h, 'MARKET_BENCHMARKS', benchmarks));
step('DEFAULT_WORLD_AGENDA', (h) => replaceConst(h, 'DEFAULT_WORLD_AGENDA', agenda));
step('DOMINO_FACTORS', (h) => replaceConst(h, 'DOMINO_FACTORS', dom.factors));
step('DOMINO_ASSETS', (h) => replaceConst(h, 'DOMINO_ASSETS', dom.assets));
step('DEFAULT_ITEMS', (h) => replaceConst(h, 'DEFAULT_ITEMS', ordered));
step('DEFAULT_OTT_NEWS', (h) => replaceConst(h, 'DEFAULT_OTT_NEWS', ottNews));
step('OPPORTUNITIES', (h) => replaceConst(h, 'OPPORTUNITIES', A.opportunities(M, config.rules)));
step('ACTIVE_WATCHLIST', (h) => replaceConst(h, 'ACTIVE_WATCHLIST', A.watchlist({ spain: spainN, M, rules: config.rules, ott: ottNews[0] })));
step('ANOMALY_RADAR', (h) => replaceConst(h, 'ANOMALY_RADAR', A.anomalies(M, config.rules)));
step('HARDWARE_CYCLES', (h) => replaceConst(h, 'HARDWARE_CYCLES', hardware));
step('DEFAULT_FX_RATE', (h) => replaceConst(h, 'DEFAULT_FX_RATE', fx.price));
step('NEXO_RULES', (h) => replaceConst(h, 'NEXO_RULES', config.rules));
step('NEXO_HOLDING_TARGETS', (h) => replaceConst(h, 'NEXO_HOLDING_TARGETS', Object.fromEntries(config.holdings.filter((x) => x.targetWeightPct != null).map((x) => [x.id, x.targetWeightPct]))));
const liveFeedNames = new Set(['El País España', 'Cinco Días', 'Cointelegraph', 'Xataka', "Tom's Hardware", 'Creative Bloq', 'Vandal', 'Eurogamer']);
const liveFeeds = modules.flatMap((mod) => (config.news.feeds[mod] || []).filter((f) => liveFeedNames.has(f.name)).map((f) => ({ module: mod, ...f })));
step('NEXO_LIVE_FEEDS', (h) => replaceConst(h, 'NEXO_LIVE_FEEDS', liveFeeds));
step('NEXO_OTT_FEEDS', (h) => replaceConst(h, 'NEXO_OTT_FEEDS', config.news.feeds.ott_ip || []));
step('NEXO_ASSET_KEYWORDS', (h) => replaceConst(h, 'NEXO_ASSET_KEYWORDS', config.news.assetKeywords || {}));
step('BUILD_ID', (h) => patch(h, `const DEFAULT_FX_RATE = ${JSON.stringify(fx.price)};`, `const DEFAULT_FX_RATE = ${JSON.stringify(fx.price)};\n    const BUILD_ID = '${BUILD}';`));
for (const k of ['feed', 'ott_news', 'svod_threats', 'archived_world']) step(`storage ${k}`, (h) => patch(h, `'nexo_2026_${k}_v10'`, `'nexo_2026_${k}_v${BUILD}'`));

const hhmm = `${A.madridParts(now).hh}:${A.madridParts(now).mm}`;
const uranium = config.manual.uraniumU3O8;
step('fechas cabecera', (h) => patch(h, 'Mar, 1 dic 2026', A.headerDate(now), { all: true }));
step('hora última act.', (h) => patch(h, '11:25', hhmm, { all: true }));
step('tipos BCE/Fed', (h) => patch(h, '2,25% / 3,75%', `${A.es(config.manual.ecbDepositPct)}% / ${config.manual.fedFundsRange} (manual)`));
step('US10Y', (h) => patch(h, '4,18% (-4 pb)', `${A.es(tnx.price)}% (${macro.us10yPb >= 0 ? '+' : '−'}${Math.abs(macro.us10yPb)} pb)`));
step('EUR/USD readout', (h) => patch(h, 'id="nav-fx-readout" class="c-main ml-1">1,0985<', `id="nav-fx-readout" class="c-main ml-1">${A.es(fx.price, 4)}<`));
if (config.weather && config.weather.city) {
  const w = config.weather;
  step('clima coords API', (h) => patch(h, 'latitude=39.4699&longitude=-0.3763', `latitude=${w.lat}&longitude=${w.lon}`));
  step('clima coords popover', (h) => patch(h, 'España · 39.4699, -0.3763', `${w.region} · ${w.lat}, ${w.lon}`));
  step('clima región', (h) => patch(h, 'Comunitat Valenciana · España', w.region, { all: true }));
  step('clima ciudad', (h) => patch(h, 'Valencia', w.city, { all: true }));
}
step('semáforo RAM', (h) => patch(h, 'Subiendo (+6,2%)', 'Subiendo (manual)'));
step('etiqueta U3O8', (h) => patch(h, "label: 'U3O8'", "label: 'U3O8 (manual)'"));
step('merge de precios persistidos', (h) => patch(h,
  'if (parsedP.fxRate && Number(parsedP.fxRate) > 0) appState.fxRate = Number(parsedP.fxRate);',
  `if (parsedP.fxRate && Number(parsedP.fxRate) > 0) appState.fxRate = Number(parsedP.fxRate);
            if (parsedP.builtOn !== BUILD_ID) {
              appState.fxRate = DEFAULT_FX_RATE;
              appState.portfolio.forEach((h) => { const d = DEFAULT_PORTFOLIO.find((x) => x.id === h.id); if (d) { h.currentPrice = d.currentPrice; h.change24h = d.change24h; h.spark = d.spark; h.meta = d.meta; } });
              DEFAULT_PORTFOLIO.forEach((d) => { if (!appState.portfolio.find((h) => h.id === d.id)) appState.portfolio.push(JSON.parse(JSON.stringify(d))); });
            }`));
step('persistPortfolio builtOn', (h) => patch(h, 'JSON.stringify({ fxRate: appState.fxRate, portfolio: appState.portfolio })', 'JSON.stringify({ builtOn: BUILD_ID, fxRate: appState.fxRate, portfolio: appState.portfolio })'));
step('serie total cartera', (h) => patch(h, 'spark: [1000, 1000, 1000, 1000, 1000, 1000, m.totalEur]', 'spark: portfolioSparkSeries(m)'));
step('función portfolioSparkSeries', (h) => patch(h, 'function renderTelemetry() {', `function portfolioSparkSeries(m) {
      const n = 7, out = [];
      for (let i = 0; i < n; i++) {
        let t = 0;
        m.items.forEach((h) => { const s = (h.spark && h.spark.length === n) ? h.spark[i] : h.currentPrice; const v = h.qty * s; t += h.currency === 'USD' ? v / m.fx : v; });
        out.push(t);
      }
      out[n - 1] = m.totalEur;
      return out;
    }

    function renderTelemetry() {`));
step('chip EUR/USD', (h) => patch(h, "chg: 0.14, spark: [1.092, 1.094, 1.093, 1.096, 1.097, 1.097, m.fx]", 'chg: MARKET_BENCHMARKS.fx.change24h, spark: [...MARKET_BENCHMARKS.fx.spark.slice(0, 6), m.fx]'));
step('overflow-x clip (no rompe sticky ni hit-test)', (h) => patch(h,
  '      overflow-x: hidden;',
  '      overflow-x: clip;'));
step('telemetría flex sin solapamiento', (h) => patch(h,
  '    .telemetry-strip {',
  '    .telemetry-strip { flex: 1; min-width: 0;'));
step('botón cerrar drawer con id', (h) => patch(h,
  '<button type="button" onclick="closeDrawer()" class="btn-pill">Cerrar ✕</button>',
  '<button id="drawer-close-btn" type="button" onclick="closeDrawer()" class="btn-pill">Cerrar ✕</button>'));
step('listener explícito cerrar drawer', (h) => patch(h,
  "    document.addEventListener('click', (e) => {",
  "    document.addEventListener('click', (e) => {\n      if (e.target && e.target.closest && e.target.closest('#drawer-close-btn')) { closeDrawer(); return; }"));
step('drawer sin veredicto', (h) => patch(h, "${esc(v.confidence || 'MEDIO')} (${v.confidencePct || 75}%)", "${v.confidence ? esc(v.confidence) + ' (' + v.confidencePct + '%)' : 'n/d'}"));
step('drawer stance por defecto', (h) => patch(h, "${esc(v.stance || 'VIGILAR')}", "${esc(v.stance || 'SIN VEREDICTO · NOTICIA')}"));
const stale = holdings.filter((h) => !h.live && !h.isBond).map((h) => h.id);
step('pie de página', (h) => patch(h, '</main>', `</main>
  <footer class="nexo-container t-badge c-muted pb-10" style="margin-top:1rem">
    Generado ${A.dateLabel(now)} · Precios: CoinGecko, Yahoo Finance, BCE (Frankfurter) · Noticias: RSS públicos · Los veredictos se calculan con reglas fijas (config.json), sin IA ni asesoramiento financiero.${stale.length ? ` ⚠ Datos en caché: ${stale.join(', ')}.` : ''}
  </footer>`));

// ------------------------------------------------------------- 5. QA
const errors = [];
try { const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]; if (!scripts.length) errors.push('sin <script> inline'); scripts.forEach((s) => new vm.Script(s[1])); } catch (e) { errors.push(`JS inválido: ${e.message}`); }
for (const stale of ['1,0985', '4,18% (-4 pb)', 'Mar, 1 dic 2026', '_v10\'']) {
  const allowed = stale === '_v10\'' ? html.split(stale).length - 1 <= 3 : !html.includes(stale);
  if (!allowed) errors.push(`Residuo de plantilla: ${stale}`);
}
const MOJIBAKE_RX = /(\u00C3[\u00A1\u00A9\u00AD\u00B3\u00BA\u00B1\u0081\u0089\u008D\u0093\u009A\u0091]|\u00C2\u00B7|\u00E2\u201A\u00AC|\u00E2\u20AC[\u2026\u2013\u2014\u2019\u2018\u201C\u201D]|\u00E2\u02C6\u2019|\uFFFD)/;
const moj = html.match(MOJIBAKE_RX);
if (moj) errors.push(`Posible mojibake en el HTML generado: ${JSON.stringify(moj[0])}`);
for (const m of modules) if (!newsItems[m].length) report.warnings.push(`Módulo ${m}: sin noticias recientes (feeds caídos o sin novedades)`);
if (!ottNews.length) report.warnings.push('Módulo 5: sin noticias OTT recientes');
if (holdings.some((h) => !(h.currentPrice > 0))) errors.push('Hay precios no positivos');
if (!(fx.price > 0.5 && fx.price < 2)) errors.push(`EUR/USD fuera de rango: ${fx.price}`);
if (M.total <= 0) errors.push('Cartera total no positiva');
report.qaErrors = errors;
report.summary = { totalEur: M.total, items: ordered.length, ott: ottNews.length, perModule: Object.fromEntries(modules.map((m) => [m, newsItems[m].length])) };

await fs.mkdir(P('dist'), { recursive: true });
await fs.mkdir(P('data'), { recursive: true });
await fs.writeFile(P('data', 'last_good.json'), JSON.stringify(newCache, null, 1));
await fs.writeFile(P('dist', 'report.json'), JSON.stringify(report, null, 2));
if (errors.length) { console.error('✖ QA falló:\n - ' + errors.join('\n - ')); process.exit(1); }
await fs.writeFile(P('dist', `nexo_${BUILD}.html`), html);
await fs.writeFile(P('dist', 'index.html'), html);
console.log(`✔ dist/nexo_${BUILD}.html · cartera ${A.es(M.total, 2)} € · ${ordered.length} fichas · OTT ${ottNews.length} · avisos ${report.warnings.length}`);
