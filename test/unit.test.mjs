import test from 'node:test';
import assert from 'node:assert/strict';
import * as A from '../src/analysis.mjs';
import { parseFeed, parseRss2Json, cleanFeedDesc, decodeBody, downsample } from '../src/fetchers.mjs';
import { findConst, evalConst, replaceConst, patch } from '../src/inject.mjs';

const rules = { maxSingleAssetWeightPct: 30, maxCryptoClassWeightPct: 50, minorPositionWeightPct: 2, targetTolerancePct: 3, deepLossPct: -15, bigMove24hPct: 4, bigMove7dPct: 10, fxWarnEurUsd: 1.14, rotationSimulationPct: 20 };
const H = (o) => ({ category: 'renta_variable', currency: 'EUR', qty: 1, entryPrice: null, change24h: 0, spark: [1, 1, 1, 1, 1, 1, 1], live: true, ...o });
const now = new Date('2026-12-04T10:00:00Z');

test('métricas: pesos suman 100 y USD se convierte con EUR/USD', () => {
  const M = A.computeMetrics([H({ id: 'A', currentPrice: 100 }), H({ id: 'B', currency: 'USD', currentPrice: 108.27, category: 'cripto' })], 1.0827);
  assert.ok(Math.abs(M.items.reduce((a, b) => a + b.weightPct, 0) - 100) < 1e-9);
  assert.ok(Math.abs(M.byId.B.eurValue - 100) < 1e-9);
  assert.ok(Math.abs(M.total - 200) < 1e-9);
});

test('regla de concentración: >30% => REDUCIR', () => {
  const M = A.computeMetrics([H({ id: 'A', currentPrice: 70 }), H({ id: 'B', currentPrice: 30 })], 1.08);
  const v = A.buildVerdict(M.byId.A, M, rules, now);
  assert.match(v.stance, /REDUCIR/);
  assert.match(v.implication, /70,00% a 56,00%/);
});

test('sin alertas => MANTENER', () => {
  const M = A.computeMetrics([1, 2, 3, 4, 5].map((i) => H({ id: 'X' + i, currentPrice: 20 })), 1.08);
  assert.equal(A.buildVerdict(M.byId.X1, M, rules, now).stance, 'MANTENER');
});

test('objetivo de peso: por debajo => AUMENTAR, por encima => REDUCIR', () => {
  const hs = [H({ id: 'A', currentPrice: 20, targetWeightPct: 40 }), H({ id: 'B', currentPrice: 80, targetWeightPct: 20 })];
  const M = A.computeMetrics(hs, 1.08);
  assert.match(A.buildVerdict(M.byId.A, M, rules, now).stance, /AUMENTAR/);
  assert.match(A.buildVerdict(M.byId.B, M, rules, now).stance, /REDUCIR/);
});

test('cripto sin precio de entrada: no inventa P/L', () => {
  const M = A.computeMetrics([H({ id: 'C', category: 'cripto', currentPrice: 10, entryPrice: null }), H({ id: 'D', currentPrice: 90 })], 1.08);
  const v = A.buildVerdict(M.byId.C, M, rules, now);
  assert.match(v.rationale, /Sin precio de entrada/);
  assert.equal(M.byId.C.pnlPct, null);
});

test('pérdida profunda => revisar tesis (no vender)', () => {
  const M = A.computeMetrics([H({ id: 'A', currentPrice: 80, entryPrice: 100 }), ...[1, 2, 3, 4].map((i) => H({ id: 'Z' + i, currentPrice: 80 }))], 1.08);
  const v = A.buildVerdict(M.byId.A, M, rules, now);
  assert.match(v.stance, /REVISAR TESIS/);
});

test('confianza = completitud de datos (bono sin cotización => BAJO)', () => {
  const M = A.computeMetrics([H({ id: 'BO', isBond: true, category: 'renta_fija', currency: 'USD', currentPrice: 1, qty: 100, entryPrice: 1, couponPct: 4.7, live: false }), H({ id: 'Q', currentPrice: 500 })], 1.08);
  assert.equal(A.buildVerdict(M.byId.BO, M, rules, now).confidence, 'BAJO');
});

test('RSS: parsea RSS con CDATA y entidades; ignora items sin fecha', () => {
  const xml = `<rss><channel><item><title><![CDATA[Título &amp; prueba]]></title><link>https://x.es/a</link><pubDate>Fri, 04 Dec 2026 10:00:00 GMT</pubDate><description><![CDATA[<p>Hola&nbsp;mundo</p>]]></description></item><item><title>sin fecha</title><link>https://x.es/b</link></item></channel></rss>`;
  const r = parseFeed(xml, 'T');
  assert.equal(r.length, 1);
  assert.equal(r[0].title, 'Título & prueba');
  assert.equal(r[0].desc, 'Hola mundo');
});

test('decodificación ISO-8859-1 por cabecera y por declaración XML', () => {
  const buf = Buffer.from('<?xml version="1.0" encoding="ISO-8859-1"?><t>inéditas</t>', 'latin1');
  assert.match(decodeBody(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length)), /inéditas/);
});

test('dedupe y confirmación entre fuentes por similitud de titulares', () => {
  const mk = (feed, title) => ({ feed, title, link: 'https://' + feed, pub: new Date(now - 36e5), desc: '', scope: 'GLOBAL', subcat: 's' });
  const picked = A.pickNews([mk('A', 'Nvidia CEO testifies before Senate over China chips'), mk('B', 'Nvidia CEO testifies before the Senate on China chips smuggling'), mk('C', 'Totally different topic about bread')], { now, maxAgeDays: 2, max: 5, keywords: {} });
  assert.equal(picked.length, 2);
  assert.equal(picked[0].sources.length, 2);
  assert.equal(A.newsToItem(picked[0], 'economia', 0, now).epistemicStatus, 'VERIFIED');
  assert.equal(A.newsToItem(picked[1], 'economia', 1, now).epistemicStatus, 'EARLY_SIGNAL');
});

test('antigüedad: descarta noticias fuera de ventana', () => {
  const old = { feed: 'A', title: 'vieja noticia importante', link: 'x', pub: new Date(now - 10 * 864e5), desc: '' };
  assert.equal(A.pickNews([old], { now, maxAgeDays: 4, max: 5, keywords: {} }).length, 0);
});

test('inyección: findConst respeta strings con ; ] y comentarios', () => {
  const src = "const A = [ {t: 'a;b]c'}, /* ]; */ {t: \"x\"} ];\nconst B = 5;";
  assert.deepEqual(evalConst(src, 'A'), [{ t: 'a;b]c' }, { t: 'x' }]);
  const out = replaceConst(src, 'A', [1]);
  assert.match(out, /const A = \[\s*1\s*\];\nconst B = 5;/);
});

test('inyección: un parche que no encaja falla en alto', () => {
  assert.throws(() => patch('hola', 'adios', 'x'), /Parche no aplicable/);
});

test('inyección: escapa </script> en datos', () => {
  const out = replaceConst('const A = [];', 'A', ['</script><b>']);
  assert.ok(!out.includes('</script>'));
});

test('downsample conserva extremos', () => {
  const d = downsample(Array.from({ length: 168 }, (_, i) => i), 7);
  assert.equal(d.length, 7); assert.equal(d[0], 0); assert.equal(d[6], 167);
});

test('fechas Madrid', () => {
  assert.equal(A.buildId(new Date('2026-12-04T23:30:00Z')), '20261205'); // 00:30 CET del día 5
  assert.equal(A.daysToYearEnd(new Date('2026-12-04T10:00:00Z')), 27);
});

test('matchAssets respeta límites de palabra y evita falsos positivos', () => {
  const kw = { ETH: ['ethereum', 'ether', 'eth'], BONDS: ['fed', 'bce'], SMH: ['semiconduct*', 'chip'] };
  assert.deepEqual(A.matchAssets('Whether they stick together beneath their teeth or get briefed', kw), []);
  assert.deepEqual(A.matchAssets('Ethereum y ETH suben tras la reunión de la Fed', kw), ['ETH', 'BONDS']);
  assert.deepEqual(A.matchAssets('Semiconductors demand surges for AI chip makers', kw), ['SMH']);
});

test('ottItems deduplica cross-posts entre TorrentFreak y comunidades, limpiando descripciones', () => {
  const cleaned = cleanFeedDesc('Texto útil submitted by /u/alguien [link] [comments]');
  assert.equal(cleaned, 'Texto útil');
  const parsed = parseRss2Json({ status: 'ok', items: [{ title: 'Proyecto X recibe DMCA y cierra en GitHub', link: 'https://reddit.com/r/x/1', pubDate: '2026-12-03 18:40:36', description: 'submitted by /u/demo [link] [comments]' }] }, 'Reddit');
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].desc, '');
  const list = A.ottItems([
    { feed: 'Reddit · r/Piracy (News)', title: 'Operation 404 Blocks 2,715 Pirate Sites * TorrentFreak', link: 'https://reddit.com/1', pub: new Date('2026-12-04T10:40:00Z'), desc: '', service: 'Comunidad' },
    { feed: 'TorrentFreak', title: 'Operation 404 Blocks 2,715 Pirate Sites', link: 'https://torrentfreak.com/op404/', pub: new Date('2026-12-04T10:18:00Z'), desc: 'Resumen oficial', service: 'Actualidad OTT' },
    { feed: 'Reddit · r/Piracy (News)', title: 'Proyecto X recibe DMCA y deja GitHub', link: 'https://reddit.com/2', pub: new Date('2026-12-03T18:40:00Z'), desc: '', service: 'Comunidad' },
  ], { max: 10, now, maxAgeDays: 14 });
  assert.equal(list.length, 2);
  assert.equal(list[0].source, 'TorrentFreak');
  assert.equal(list[1].source, 'Reddit · r/Piracy (News)');
});
