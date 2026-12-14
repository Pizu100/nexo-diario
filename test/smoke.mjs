// QA de humo: ejecuta el HTML generado en jsdom (JS real), recorre todas las pestañas y comprueba
// que no hay errores, ni "undefined"/"NaN", y que los datos esperados aparecen en pantalla.
import fs from 'node:fs';
import { JSDOM, VirtualConsole } from 'jsdom';
import { evalConst } from '../src/inject.mjs';

const file = new URL('../dist/index.html', import.meta.url);
const html = fs.readFileSync(file, 'utf8');
const items = evalConst(html, 'DEFAULT_ITEMS');
const ott = evalConst(html, 'DEFAULT_OTT_NEWS');
const portfolio = evalConst(html, 'DEFAULT_PORTFOLIO');
const fxDefault = evalConst(html, 'DEFAULT_FX_RATE');

let failures = 0, checks = 0;
const ok = (cond, msg) => { checks++; if (!cond) { failures++; console.error('  ✖', msg); } else console.log('  ✔', msg); };

async function boot({ preload = {}, fetchImpl } = {}) {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => errors.push(e.message));
  vc.on('error', (e) => errors.push(String(e)));
  const dom = new JSDOM(html, {
    url: 'https://nexo.local/', runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.fetch = fetchImpl || (() => Promise.reject(new Error('sin red en test')));
      for (const [k, v] of Object.entries(preload)) w.localStorage.setItem(k, JSON.stringify(v));
      w.document.execCommand = () => false;
    },
  });
  await new Promise((r) => setTimeout(r, 600));
  return { dom, w: dom.window, errors };
}

console.log('# Arranque limpio');
const { w, errors } = await boot();
ok(errors.length === 0, `sin errores de JS al arrancar (${errors.slice(0, 2).join(' | ') || 'ok'})`);
const doc = w.document;
ok(doc.getElementById('app-main').innerHTML.length > 500, 'la vista inicial se renderiza');
ok(doc.getElementById('nav-fx-readout').textContent.replace(',', '.') === fxDefault.toFixed(4), `EUR/USD en cabecera = ${fxDefault.toFixed(4)}`);
ok(doc.getElementById('primary-telemetry-strip').textContent.includes('Cartera Total'), 'franja de telemetría con Cartera Total');
ok(!/undefined|NaN|\[object/.test(doc.getElementById('primary-telemetry-strip').textContent), 'telemetría sin undefined/NaN');
const MOJIBAKE_RX = /(\u00C3[\u00A1\u00A9\u00AD\u00B3\u00BA\u00B1\u0081\u0089\u008D\u0093\u009A\u0091]|\u00C2\u00B7|\u00E2\u201A\u00AC|\u00E2\u20AC[\u2026\u2013\u2014\u2019\u2018\u201C\u201D]|\u00E2\u02C6\u2019|\uFFFD)/;
ok(!MOJIBAKE_RX.test(html), 'HTML sin caracteres mojibake ni reemplazos UTF-8');

console.log('# Pestañas');
const expectations = {
  pulso: [() => 'Briefing', 'Briefing Ejecutivo'],
  economia: [() => 'ETH', 'Ethereum'],
  tecnologia: [() => items.find((i) => i.module === 'tecnologia')?.title.slice(0, 40), 'primera noticia de tecnología'],
  diseno: [() => items.find((i) => i.module === 'diseno')?.title.slice(0, 40), 'primera noticia de diseño'],
  videojuegos: [() => items.find((i) => i.module === 'videojuegos')?.title.slice(0, 40), 'primera noticia de videojuegos'],
  ott_ip: [() => ott[0]?.title.slice(0, 40), 'primera noticia del Módulo 5'],
};
const esc = (s) => s?.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
for (const [tab, [needle, label]] of Object.entries(expectations)) {
  w.switchTab(tab);
  await new Promise((r) => setTimeout(r, 50));
  const main = doc.getElementById('app-main').innerHTML;
  ok(main.length > 400, `${tab}: renderiza contenido`);
  const n = needle();
  ok(!n || main.includes(esc(n)) || main.includes(n), `${tab}: contiene ${label}`);
  ok(!/undefined|NaN|\[object Object\]/.test(doc.getElementById('app-main').textContent), `${tab}: sin undefined/NaN`);
}
w.switchTab('economia');
const eco = doc.getElementById('app-main').textContent;
ok(/REDUCIR|MANTENER/.test(eco), 'economía muestra veredictos MANTENER/REDUCIR calculados');

console.log('# Cajón de detalle (4 capas)');
for (const it of [items.find((i) => i.id === 'pf-resumen'), items.find((i) => i.id.startsWith('pos-')), items.find((i) => i.module === 'tecnologia' && i.id.includes('news')), items.find((i) => i.id === 'macro-snapshot')]) {
  if (!it) continue;
  w.openDrawer(it.id);
  const body = doc.getElementById('drawer-body').textContent;
  ok(body.length > 200 && !/undefined|NaN|\[object/.test(body), `drawer ${it.id}: completo y sin undefined/NaN`);
}
const closeBtn = doc.querySelector('#epistemic-drawer button');
closeBtn.click();
ok(!doc.getElementById('epistemic-drawer').classList.contains('open'), 'botón Cerrar cierra el drawer');

console.log('# Persistencia: usuario con cartera antigua en localStorage');
const old = { fxRate: 1.0985, portfolio: [{ id: 'ETH', ticker: 'ETH', name: 'Ethereum', category: 'cripto', currency: 'EUR', qty: 3, entryPrice: 1000, currentPrice: 1529.34, change24h: -1.4, meta: 'viejo', spark: [1, 2, 3, 4, 5, 6, 7] }] };
const t2 = await boot({ preload: { nexo_2026_portfolio_v10: old } });
const st = JSON.parse(t2.w.eval('JSON.stringify(appState.portfolio)'));
const eth = st.find((h) => h.id === 'ETH');
ok(eth.qty === 3 && eth.entryPrice === 1000, 'conserva TUS cantidades y precio de entrada editados');
ok(eth.currentPrice === portfolio.find((h) => h.id === 'ETH').currentPrice, 'pero actualiza el precio de mercado al de hoy');
ok(st.length === portfolio.length, 'añade posiciones nuevas que faltaban');
ok(t2.w.eval('appState.fxRate') === fxDefault, 'actualiza el tipo de cambio');
ok(t2.errors.length === 0, 'sin errores con datos persistidos antiguos');

console.log('# Botón Actualizar: limpia etiquetas NUEVO y actualiza cripto/FX/veredictos');
const mockJson = (obj) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(obj) });
let rssCall = 0;
const t3 = await boot({
  fetchImpl: (url) => {
    const u = String(url);
    if (u.includes('open-meteo')) return mockJson({ current: { temperature_2m: 15, apparent_temperature: 14, relative_humidity_2m: 70, weather_code: 1, wind_speed_10m: 8 } });
    if (u.includes('coingecko')) return mockJson({
      ethereum: { eur: 2000, eur_24h_change: 5.5, usd: 2200, usd_24h_change: 5.5 },
      bitcoin: { eur: 50000, eur_24h_change: 1.2, usd: 55000, usd_24h_change: 1.2 },
      litecoin: { usd: 45, usd_24h_change: 2.0 },
      tellor: { usd: 15, usd_24h_change: 1.0 },
      polkadot: { usd: 0.8, usd_24h_change: 0.5 },
      binancecoin: { usd: 620, usd_24h_change: 1.1 },
      solana: { usd: 190, usd_24h_change: 2.3 }
    });
    if (u.includes('frankfurter')) return mockJson({ rates: { USD: 1.1111 } });
    if (u.includes('rss2json')) {
      const freshPubDate = new Date(Date.now() - 600_000).toISOString().replace('T', ' ').slice(0, 19);
      if (u.includes('torrentfreak')) {
        rssCall++;
        return mockJson({ status: 'ok', items: [{ title: 'Noticia OTT recién llegada en actualización 1', pubDate: freshPubDate, description: 'Resumen nuevo DAZN', link: 'https://torrentfreak.com/test-1/' }] });
      }
      if (u.includes('cincodias')) {
        return mockJson({ status: 'ok', items: [{ title: 'Nvidia anuncia nuevo acuerdo de chips IA en Europa', pubDate: freshPubDate, description: 'Demanda de semiconductores en aumento', link: 'https://cincodias.elpais.com/test-live-1.html' }] });
      }
      return mockJson({ status: 'ok', items: [] });
    }
    return Promise.reject(new Error('URL no esperada: ' + u));
  }
});
const hadNewBefore = t3.w.eval('appState.items.filter(i => i.isNew).length + appState.ottNews.filter(n => n.isNew).length');
ok(hadNewBefore > 0, `arranca con etiquetas NUEVO (${hadNewBefore})`);
await t3.w.triggerLiveNewsRefresh();
const itemsNew1 = t3.w.eval('appState.items.filter(i => i.isNew).map(i => ({ title: i.title, assets: i.affectedAssets }))');
const ottNew1 = t3.w.eval('appState.ottNews.filter(n => n.isNew).map(n => n.title)');
ok(itemsNew1.length === 1 && itemsNew1[0].title === 'Nvidia anuncia nuevo acuerdo de chips IA en Europa', 'tras Actualizar, solo la noticia recién llegada de módulos 1–4 tiene NUEVO (las anteriores lo pierden)');
ok(itemsNew1[0]?.assets?.includes('SMH'), 'noticia en vivo de Nvidia se enlaza automáticamente a Dominó → SMH');
ok(ottNew1.length === 1 && ottNew1[0] === 'Noticia OTT recién llegada en actualización 1', 'solo la noticia recién llegada del Módulo 5 tiene NUEVO');
ok(t3.w.eval('appState.newItemsCount') === 2, 'contador global de NUEVOS refleja exactamente las 2 nuevas entradas (1 módulo 1–4 + 1 OTT)');
ok(t3.w.eval('appState.portfolio.find(h => h.id === "ETH").currentPrice') === 2000, 'Actualizar refresca precio cripto en vivo (ETH=2000)');
ok(t3.w.eval('appState.fxRate') === 1.1111, 'Actualizar refresca EUR/USD en vivo (1.1111)');
ok(t3.w.eval('appState.items.find(i => i.id === "pos-ETH").factSummary').includes('2000,00 €'), 'Actualizar recalcula ficha y veredicto de ETH en vivo');

// Segunda actualización sin noticias nuevas -> 0 etiquetas NUEVO en toda la app
await t3.w.triggerLiveNewsRefresh();
ok(t3.w.eval('appState.items.filter(i => i.isNew).length === 0 && appState.ottNews.filter(n => n.isNew).length === 0'), 'en una segunda actualización sin novedades, desaparecen todas las etiquetas NUEVO');
ok(t3.w.document.getElementById('new-items-badge').classList.contains('hidden'), 'la insignia +NUEVO se oculta cuando no entran noticias nuevas');

// Editar cartera en el modal recalcula también los veredictos
t3.w.openPortfolioModal();
const ethQtyInp = t3.w.document.querySelector('#portfolio-editor-rows input[data-id="ETH"][data-field="qty"]');
ethQtyInp.value = '0.05';
t3.w.savePortfolioFromModal();
ok(t3.w.eval('appState.items.find(i => i.id === "pos-ETH").verdict.stance') === 'MANTENER', 'al bajar ETH < 30% en Cartera, el veredicto pasa a MANTENER al instante');
ok(t3.errors.length === 0, 'sin errores de JS durante actualización en vivo y recálculo');

console.log(`\n${checks - failures}/${checks} comprobaciones OK`);
process.exit(failures ? 1 : 0);
