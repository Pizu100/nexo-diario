// Lógica pura (sin red): métricas de cartera, veredictos por reglas, construcción de fichas.
// Todo número que aparece en la interfaz sale de aquí a partir de datos descargados o de config.json.

export const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
export const MONTHS_LONG = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
export const DAYS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

export const es = (n, d = 2) => (n === null || n === undefined || !isFinite(n)) ? 'n/d' : Number(n).toLocaleString('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d });
export const signed = (n, d = 1) => (n >= 0 ? '+' : '−') + es(Math.abs(n), d);

export function madridParts(date) {
  const f = new Intl.DateTimeFormat('es-ES', { timeZone: 'Europe/Madrid', year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, weekday: 'short' });
  const p = Object.fromEntries(f.formatToParts(date).map((x) => [x.type, x.value]));
  const dow = new Date(Date.UTC(+p.year, +p.month - 1, +p.day)).getUTCDay();
  return { y: +p.year, mo: +p.month, d: +p.day, hh: p.hour === '24' ? '00' : p.hour, mm: p.minute, dow };
}
export const dateLabel = (date) => { const p = madridParts(date); return `${p.d} ${MONTHS[p.mo - 1]} ${p.y} · ${p.hh}:${p.mm} CET`; };
export const dateEs = (date) => { const p = madridParts(date); return `${p.d} ${MONTHS_LONG[p.mo - 1]} ${p.y}`; };
export const headerDate = (date) => { const p = madridParts(date); return `${DAYS[p.dow]}, ${p.d} ${MONTHS[p.mo - 1]} ${p.y}`; };
export const buildId = (date) => { const p = madridParts(date); return `${p.y}${String(p.mo).padStart(2, '0')}${String(p.d).padStart(2, '0')}`; };
export const daysToYearEnd = (date) => { const p = madridParts(date); return Math.max(0, Math.round((Date.UTC(p.y, 11, 31) - Date.UTC(p.y, p.mo - 1, p.d)) / 864e5)); };

const CAT_LABEL = { cripto: 'Cripto', renta_variable: 'Renta Variable', renta_fija: 'Renta Fija' };

// ------------------------------------------------------------------ métricas
export function trend7d(h) {
  const s = h.spark || [];
  if (s.length < 2 || !s[0]) return 0;
  return ((s[s.length - 1] / s[0]) - 1) * 100;
}

export function computeMetrics(holdings, fx) {
  let total = 0;
  const rows = holdings.map((h) => {
    const native = h.qty * h.currentPrice;
    const eur = h.currency === 'USD' ? native / fx : native;
    total += eur;
    let pnlPct = null, breakEvenPct = null;
    if (h.entryPrice && !h.isBond) {
      pnlPct = ((h.currentPrice - h.entryPrice) / h.entryPrice) * 100;
      breakEvenPct = h.currentPrice < h.entryPrice ? ((h.entryPrice - h.currentPrice) / h.currentPrice) * 100 : 0;
    }
    return { ...h, native, eurValue: eur, pnlPct, breakEvenPct, trend7d: trend7d(h) };
  });
  const items = rows.map((r) => ({ ...r, weightPct: total ? (r.eurValue / total) * 100 : 0 }));
  const byId = Object.fromEntries(items.map((i) => [i.id, i]));
  const sumBy = (fn) => items.filter(fn).reduce((a, b) => a + b.eurValue, 0);
  const cat = { cripto: sumBy((i) => i.category === 'cripto'), renta_variable: sumBy((i) => i.category === 'renta_variable'), renta_fija: sumBy((i) => i.category === 'renta_fija') };
  const usdValue = sumBy((i) => i.currency === 'USD');
  const daily = total ? items.reduce((a, b) => a + b.eurValue * (b.change24h || 0), 0) / total : 0;
  return {
    fx, total, items, byId, daily, cat,
    catPct: Object.fromEntries(Object.entries(cat).map(([k, v]) => [k, total ? (v / total) * 100 : 0])),
    usdValue, usdPct: total ? (usdValue / total) * 100 : 0,
  };
}

// ------------------------------------------------------------------ veredicto por reglas
export function buildVerdict(h, M, rules, now) {
  const w = h.weightPct, cur = h.currency === 'USD' ? '$' : '€';
  const biggestCrypto = [...M.items].filter((x) => x.category === 'cripto').sort((a, b) => b.eurValue - a.eurValue)[0];
  const rot = rules.rotationSimulationPct;
  const w2 = w * (1 - rot / 100);
  let stance, tone, invalidation, implication;
  const why = [];

  if (h.targetWeightPct != null && w - h.targetWeightPct > rules.targetTolerancePct) {
    stance = `REDUCIR HACIA OBJETIVO ${es(h.targetWeightPct, 0)}%`; tone = 'amber';
    why.push(`Peso ${es(w)}% frente a tu objetivo de ${es(h.targetWeightPct, 0)}% (tolerancia ±${es(rules.targetTolerancePct, 0)} pp).`);
    invalidation = `Pierde vigencia cuando el peso vuelva a ${es(h.targetWeightPct, 0)}% ±${es(rules.targetTolerancePct, 0)} pp.`;
    implication = `Mover ${es(rot, 0)}% de la posición (${es(h.eurValue * rot / 100, 2)} €) llevaría el peso de ${es(w)}% a ${es(w2)}%.`;
  } else if (h.targetWeightPct != null && h.targetWeightPct - w > rules.targetTolerancePct) {
    stance = `AUMENTAR HACIA OBJETIVO ${es(h.targetWeightPct, 0)}%`; tone = 'emerald';
    why.push(`Peso ${es(w)}% por debajo de tu objetivo de ${es(h.targetWeightPct, 0)}% (tolerancia ±${es(rules.targetTolerancePct, 0)} pp).`);
    invalidation = `Pierde vigencia cuando el peso vuelva a ${es(h.targetWeightPct, 0)}% ±${es(rules.targetTolerancePct, 0)} pp.`;
    implication = `Faltan aproximadamente ${es(((h.targetWeightPct - w) / 100) * M.total, 2)} € para alcanzar el peso objetivo.`;
  } else if (w > rules.maxSingleAssetWeightPct) {
    stance = 'REDUCIR PESO · CONCENTRACIÓN'; tone = 'amber';
    why.push(`Peso ${es(w)}% supera el máximo por activo configurado (${es(rules.maxSingleAssetWeightPct, 0)}%).`);
    invalidation = `Pierde vigencia si el peso baja de ${es(rules.maxSingleAssetWeightPct, 0)}% (hoy ${es(w)}%).`;
    implication = `Simulación: mover ${es(rot, 0)}% de la posición (${es(h.eurValue * rot / 100, 2)} €) lleva el peso de ${es(w)}% a ${es(w2)}%. Decisión y fiscalidad: tuyas.`;
  } else if (h.category === 'cripto' && M.catPct.cripto > rules.maxCryptoClassWeightPct && biggestCrypto && biggestCrypto.id === h.id) {
    stance = 'REDUCIR PESO · CLASE CRIPTO'; tone = 'amber';
    why.push(`La clase cripto pesa ${es(M.catPct.cripto)}% (máximo configurado ${es(rules.maxCryptoClassWeightPct, 0)}%) y esta es su mayor posición.`);
    invalidation = `Pierde vigencia si la clase cripto baja de ${es(rules.maxCryptoClassWeightPct, 0)}%.`;
    implication = `Simulación: mover ${es(rot, 0)}% de la posición (${es(h.eurValue * rot / 100, 2)} €) lleva su peso de ${es(w)}% a ${es(w2)}%.`;
  } else if (h.category === 'cripto' && w < rules.minorPositionWeightPct) {
    stance = 'MANTENER · POSICIÓN RESIDUAL'; tone = 'sky';
    why.push(`Peso ${es(w)}% (< ${es(rules.minorPositionWeightPct, 0)}%): posición pequeña; su efecto sobre la cartera es limitado.`);
    invalidation = `Revisar si su peso supera ${es(rules.minorPositionWeightPct, 0)}% o se mueve más de ${es(rules.bigMove7dPct, 0)}% en 7 días.`;
    implication = 'Sin acción mecánica. Puedes valorar consolidar residuales por simplicidad (decisión personal).';
  } else if (h.pnlPct !== null && h.pnlPct <= rules.deepLossPct) {
    stance = 'MANTENER · REVISAR TESIS'; tone = 'amber';
    why.push(`Pérdida latente ${signed(h.pnlPct)}% frente a tu entrada (umbral de revisión ${es(rules.deepLossPct, 0)}%).`);
    invalidation = `Se reevalúa si cierra por debajo de ${es(h.currentPrice * 0.9, 2)} ${cur} (−10% desde hoy) o si recupera tu precio de entrada (${es(h.entryPrice, 2)} ${cur}).`;
    implication = 'Las reglas no indican venta ni compra; marcan que conviene revisar la tesis de inversión.';
  } else {
    stance = 'MANTENER'; tone = 'emerald';
    why.push(`Peso ${es(w)}% dentro de los límites configurados.`);
    invalidation = h.entryPrice && !h.isBond
      ? `Se reevalúa si cierra por debajo de ${es(h.currentPrice * 0.9, 2)} ${cur} (−10% desde hoy) o si su peso supera ${es(rules.maxSingleAssetWeightPct, 0)}%.`
      : `Se reevalúa si su peso supera ${es(rules.maxSingleAssetWeightPct, 0)}% o se mueve más de ${es(rules.bigMove7dPct, 0)}% en 7 días.`;
    implication = 'Sin acción mecánica indicada por las reglas.';
  }

  // Datos de contexto (siempre numéricos)
  if (h.isBond) why.push(`Valor nominal (sin cotización en vivo); cupón ${es(h.couponPct, 1)}% en USD, expuesto a EUR/USD ${es(M.fx, 4)}.`);
  else why.push(`Precio ${es(h.currentPrice, h.currentPrice < 10 ? 4 : 2)} ${cur}: ${signed(h.change24h, 2)}% en 24 h y ${signed(h.trend7d, 1)}% en 7 días.`);
  if (h.pnlPct !== null) why.push(`P/L frente a entrada ${signed(h.pnlPct, 1)}%${h.breakEvenPct > 0 ? ` (necesita +${es(h.breakEvenPct, 1)}% para equilibrio)` : ''}.`);
  else if (!h.isBond) why.push('Sin precio de entrada: no se calcula ganancia/pérdida ni break-even.');
  if (Math.abs(h.change24h || 0) >= rules.bigMove24hPct) why.push(`Movimiento diario fuera de lo habitual (≥ ${es(rules.bigMove24hPct, 0)}%).`);
  if (Math.abs(h.trend7d) >= rules.bigMove7dPct) why.push(`Variación semanal ≥ ${es(rules.bigMove7dPct, 0)}%.`);
  if (h.category === 'renta_variable') {
    const dleft = daysToYearEnd(now);
    if (dleft <= 45) implication += ` Quedan ${dleft} días para el cierre fiscal: si realizas minusvalías en valores cotizados, revisa la regla de los 2 meses.`;
  }

  // Confianza = completitud de los datos que alimentan las reglas (no probabilidad de acierto)
  const inputs = [h.live, h.live && h.change24h != null, h.live && (h.spark || []).length >= 5, h.entryPrice != null, true];
  const pctConf = Math.round((inputs.filter(Boolean).length / inputs.length) * 100);
  return {
    stance, tone,
    confidence: pctConf >= 80 ? 'ALTO' : pctConf >= 60 ? 'MEDIO' : 'BAJO',
    confidencePct: pctConf,
    rationale: why.join(' ') + ' (Confianza = completitud de datos de entrada, no probabilidad de acierto.)',
    invalidation, implication,
  };
}

// ------------------------------------------------------------------ fichas de cartera
const assetTag = (h) => (h.isBond ? 'BONDS' : h.id);

export function portfolioItems(M, rules, ctx) {
  const { now, macro } = ctx;
  const items = M.items.map((h) => {
    const v = buildVerdict(h, M, rules, now);
    const cur = h.currency === 'USD' ? '$' : '€';
    const dec = h.currentPrice < 10 ? 4 : 2;
    return {
      id: `pos-${h.id}`, module: 'economia', subcat: `Posición · ${CAT_LABEL[h.category]}`, top5: false,
      scope: h.currency === 'EUR' ? 'ES_UE' : 'GLOBAL', epistemicStatus: 'VERIFIED', sourcesCount: 1, isNew: false,
      dateLabel: dateLabel(now), affectedAssets: [assetTag(h)],
      title: `${h.name}: ${v.stance.toLowerCase().replace(/^./, (c) => c.toUpperCase())} · peso ${es(h.weightPct)}% de la cartera`,
      factSummary: h.isBond
        ? `Valor nominal ${es(h.native, 2)} $ (${es(h.eurValue, 2)} €), ${es(h.weightPct)}% de la cartera. Cupón ${es(h.couponPct, 1)}% anual.`
        : `Valor ${es(h.eurValue, 2)} € (${es(h.weightPct)}% de la cartera) a ${es(h.currentPrice, dec)} ${cur}: ${signed(h.change24h, 2)}% en 24 h, ${signed(h.trend7d, 1)}% en 7 días.`,
      verdict: { stance: v.stance, tone: v.tone, confidence: v.confidence, confidencePct: v.confidencePct, rationale: v.rationale, invalidation: v.invalidation },
      factDetail: `Posición: ${h.qty} unidades${h.entryPrice ? ` con precio de entrada ${es(h.entryPrice, 2)} ${cur}` : ' (sin precio de entrada registrado)'}. Dato de mercado de ${h.source?.name || 'fuente'} a ${h.asOf || 'n/d'}.`,
      originalQuote: '',
      evidenceMetrics: [
        `Cantidad: ${h.qty} · Valor: ${es(h.eurValue, 2)} € · Peso: ${es(h.weightPct)}%`,
        `Precio actual: ${es(h.currentPrice, dec)} ${cur} · 24 h: ${signed(h.change24h, 2)}% · 7 d: ${signed(h.trend7d, 1)}%`,
        h.pnlPct !== null ? `P/L vs entrada: ${signed(h.pnlPct, 1)}% · Break-even: ${h.breakEvenPct > 0 ? '+' + es(h.breakEvenPct, 1) + '%' : 'superado'}` : 'P/L: sin precio de entrada',
      ],
      arbitrageDiscard: 'Veredicto generado por reglas fijas (config.json → rules), no por un modelo de lenguaje. No es asesoramiento financiero.',
      implication: v.implication,
      sources: h.sourceUrl ? [{ title: h.sourceName || 'Fuente', uri: h.sourceUrl }] : [{ title: 'Valor nominal (config)', uri: '' }],
    };
  });

  // Resumen de cartera
  const concentrated = M.items.filter((h) => h.weightPct > rules.maxSingleAssetWeightPct);
  const cryptoOver = M.catPct.cripto > rules.maxCryptoClassWeightPct;
  const flagged = concentrated.length || cryptoOver;
  items.unshift({
    id: 'pf-resumen', module: 'economia', subcat: 'Resumen de Cartera', top5: true, scope: 'ES_UE', epistemicStatus: 'VERIFIED', sourcesCount: 2, isNew: false,
    dateLabel: dateLabel(now), affectedAssets: [],
    title: `Cartera total ${es(M.total, 2)} € (${signed(M.daily, 2)}% en 24 h): cripto ${es(M.catPct.cripto)}% · renta variable ${es(M.catPct.renta_variable)}% · renta fija ${es(M.catPct.renta_fija)}%`,
    factSummary: `Exposición USD ${es(M.usdPct)}% del total. Mayor posición: ${[...M.items].sort((a, b) => b.weightPct - a.weightPct)[0].ticker} (${es([...M.items].sort((a, b) => b.weightPct - a.weightPct)[0].weightPct)}%).`,
    verdict: {
      stance: flagged ? 'REVISAR CONCENTRACIÓN' : 'SIN ALERTAS DE CONCENTRACIÓN', tone: flagged ? 'amber' : 'emerald', confidence: 'ALTO', confidencePct: 100,
      rationale: flagged
        ? `${concentrated.map((h) => `${h.ticker} ${es(h.weightPct)}% (> ${es(rules.maxSingleAssetWeightPct, 0)}%)`).join(', ')}${cryptoOver ? `${concentrated.length ? ' · ' : ''}clase cripto ${es(M.catPct.cripto)}% (> ${es(rules.maxCryptoClassWeightPct, 0)}%)` : ''}.`
        : 'Ningún activo ni clase supera los máximos configurados.',
      invalidation: `Umbrales en config.json: ${es(rules.maxSingleAssetWeightPct, 0)}% por activo, ${es(rules.maxCryptoClassWeightPct, 0)}% clase cripto.`,
    },
    factDetail: 'Cálculo propio a partir de cantidades (config.json) y precios de mercado descargados hoy.',
    originalQuote: '',
    evidenceMetrics: Object.entries(M.catPct).map(([k, v]) => `${CAT_LABEL[k]}: ${es(v)}% (${es(M.cat[k], 2)} €)`),
    arbitrageDiscard: 'Sin contraste externo: los pesos son aritmética pura sobre tus cantidades.',
    implication: 'Ajusta cantidades y objetivos (targetWeightPct) en config.json para que las reglas reflejen tu estrategia.',
    sources: [{ title: 'Datos de mercado: ver cada posición', uri: '' }],
  });

  // Ficha de macro
  const m = macro;
  const fxWarn = M.fx >= rules.fxWarnEurUsd;
  items.splice(1, 0, {
    id: 'macro-snapshot', module: 'economia', subcat: 'Macro & Divisas', top5: true, scope: 'GLOBAL', epistemicStatus: 'VERIFIED', sourcesCount: 3, isNew: false,
    dateLabel: dateLabel(now), affectedAssets: ['BONDS', 'CCJ'],
    title: `Macro hoy: EUR/USD ${es(M.fx, 4)} (${signed(m.fx.change24h, 2)}%) · Brent ${es(m.brent.price, 2)} $ (${signed(m.brent.change24h, 2)}%) · US10Y ${es(m.us10y.price, 2)}%`,
    factSummary: `Tipos de referencia (manual, ${m.manual.asOf}): BCE depósito ${es(m.manual.ecbDepositPct, 2)}% · Fed ${m.manual.fedFundsRange}.`,
    verdict: {
      stance: fxWarn ? 'ALERTA EUR/USD EN UMBRAL' : 'SIN ALERTA FX', tone: fxWarn ? 'amber' : 'sky', confidence: 'ALTO', confidencePct: 100,
      rationale: `EUR/USD ${es(M.fx, 4)} frente al umbral de aviso ${es(rules.fxWarnEurUsd, 2)}. Con ${es(M.usdPct)}% de la cartera en USD, un euro 5% más fuerte restaría unos ${es(M.usdValue - M.usdValue / 1.05, 2)} € al valor.`,
      invalidation: `Cambia si EUR/USD cruza ${es(rules.fxWarnEurUsd, 2)}.`,
    },
    factDetail: 'Referencias descargadas de BCE (Frankfurter) y Yahoo Finance (Brent BZ=F, ^TNX).',
    originalQuote: '',
    evidenceMetrics: [`EUR/USD: ${es(M.fx, 4)}`, `Brent: ${es(m.brent.price, 2)} $`, `US10Y: ${es(m.us10y.price, 3)}%`, `U3O8 (manual ${m.manual.asOf}): ${es(m.manual.uraniumU3O8.price, 2)} $/lb`],
    arbitrageDiscard: 'Uranio y tipos BCE/Fed son manuales (no hay fuente gratuita fiable); actualízalos en config.json → manual.',
    implication: 'Útil para dimensionar el riesgo de divisa en bonos USD, CCJ y cripto cotizada en USD.',
    sources: [{ title: 'BCE (Frankfurter)', uri: 'https://www.frankfurter.app/' }, { title: 'Yahoo Finance · Brent', uri: 'https://finance.yahoo.com/quote/BZ%3DF' }, { title: 'Yahoo Finance · US10Y', uri: 'https://finance.yahoo.com/quote/%5ETNX' }],
  });
  return items;
}

export function opportunities(M, rules) {
  const out = [];
  const rot = rules.rotationSimulationPct;
  const sorted = [...M.items].sort((a, b) => b.weightPct - a.weightPct);
  const top = sorted[0];
  if (top.weightPct > rules.maxSingleAssetWeightPct) {
    out.push({
      id: 'opp-conc', name: `Reducir concentración en ${top.ticker}`, type: 'Gestión de riesgo (regla)', improvementPct: `${es(top.weightPct)}% → ${es(top.weightPct * (1 - rot / 100))}%`,
      overlap: `Clase ${CAT_LABEL[top.category]}: ${es(M.catPct[top.category])}%`, overlapTone: 'amber',
      catalyst: `${top.ticker} pesa ${es(top.weightPct)}% (máximo configurado ${es(rules.maxSingleAssetWeightPct, 0)}%). Mover ${es(rot, 0)}% equivale a ${es(top.eurValue * rot / 100, 2)} €.`,
      invalidation: `No aplica si el peso baja de ${es(rules.maxSingleAssetWeightPct, 0)}%.`, confidence: 'ALTO',
    });
  }
  const minors = M.items.filter((h) => h.category === 'cripto' && h.weightPct < rules.minorPositionWeightPct);
  if (minors.length >= 2) {
    const v = minors.reduce((a, b) => a + b.eurValue, 0);
    out.push({
      id: 'opp-minors', name: `Consolidar residuales: ${minors.map((m) => m.ticker).join(' + ')}`, type: 'Limpieza de cartera (regla)', improvementPct: `${minors.length} posiciones → 0`,
      overlap: 'Reduce dispersión', overlapTone: 'sky',
      catalyst: `Suman ${es(v, 2)} € (${es((v / M.total) * 100)}% de la cartera), cada una < ${es(rules.minorPositionWeightPct, 0)}%.`,
      invalidation: 'No aplica si decides mantenerlas por convicción o por motivos fiscales.', confidence: 'MEDIO',
    });
  }
  if (M.usdPct > 15) {
    out.push({
      id: 'opp-fx', name: 'Revisar exposición a USD', type: 'Riesgo de divisa (regla)', improvementPct: `${es(M.usdPct)}% en USD`,
      overlap: `EUR/USD ${es(M.fx, 4)}`, overlapTone: 'indigo',
      catalyst: `Un euro 5% más fuerte restaría ≈ ${es(M.usdValue - M.usdValue / 1.05, 2)} € sobre ${es(M.usdValue, 2)} € en USD.`,
      invalidation: `No aplica si la exposición USD baja de 15% o EUR/USD se mantiene por debajo de ${es(rules.fxWarnEurUsd, 2)}.`, confidence: 'MEDIO',
    });
  }
  if (!out.length) out.push({ id: 'opp-none', name: 'Sin ideas de rebalanceo por reglas', type: 'Reglas', improvementPct: '—', overlap: '—', overlapTone: 'sky', catalyst: 'Ninguna regla de concentración, residuales o divisa se activa hoy.', invalidation: '—', confidence: 'ALTO' });
  return out;
}

// ------------------------------------------------------------------ noticias
const STOP = new Set('the and for with from that this have will been into their about after over more than what when your you are was has not but all can new says say una uno unos unas los las del con por para que como pero más sus este esta ese esa sobre entre tras desde hasta'.split(' '));
export const tokens = (s) => new Set(s.toLowerCase().replace(/[^a-záéíóúñü0-9 ]/g, ' ').split(/\s+/).filter((t) => t.length > 3 && !STOP.has(t)));
export function jaccard(a, b) { if (!a.size || !b.size) return 0; let i = 0; a.forEach((x) => { if (b.has(x)) i++; }); return i / (a.size + b.size - i); }

const KW_BOUNDARY_L = '(?<![a-z0-9áéíóúñü])';
const KW_BOUNDARY_R = '(?![a-z0-9áéíóúñü])';
export function hasKeyword(text, kw) {
  const clean = kw.trim().toLowerCase();
  if (!clean) return false;
  const isPrefix = clean.endsWith('*');
  const body = (isPrefix ? clean.slice(0, -1) : clean).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`${KW_BOUNDARY_L}${body}${isPrefix ? '' : KW_BOUNDARY_R}`, 'i').test(text);
}

export function matchAssets(text, keywords) {
  return Object.entries(keywords).filter(([, ks]) => ks.some((k) => hasKeyword(text, k))).map(([a]) => a);
}

export function pickNews(raw, { maxAgeDays, max, keywords, now, prioritizeAssets = false }) {
  const limit = now.getTime() - maxAgeDays * 864e5;
  const fresh = raw.filter((i) => i.pub.getTime() >= limit && i.pub.getTime() <= now.getTime() + 36e5).sort((a, b) => b.pub - a.pub);
  const chosen = [];
  for (const it of fresh) {
    const tk = tokens(it.title);
    const dup = chosen.find((c) => jaccard(c._tk, tk) >= 0.5);
    if (dup) { if (!dup.sources.find((s) => s.title === it.feed)) dup.sources.push({ title: it.feed, uri: it.link }); continue; }
    chosen.push({ ...it, _tk: tk, assets: matchAssets(`${it.title} ${it.desc}`, keywords), sources: [{ title: it.feed, uri: it.link }] });
  }
  if (prioritizeAssets) chosen.sort((a, b) => (b.assets.length > 0) - (a.assets.length > 0) || b.pub - a.pub);
  return chosen.slice(0, max);
}

export function newsToItem(n, moduleId, idx, now, prefix = moduleId) {
  const sourcesCount = n.sources.length;
  const assets = n.assets;
  const ago = Math.max(0, Math.round((now - n.pub) / 36e5));
  return {
    id: `${prefix}-news-${idx}`, module: moduleId, subcat: n.subcat || 'Actualidad', top5: idx === 0 && prefix === moduleId,
    scope: n.scope || 'GLOBAL', epistemicStatus: sourcesCount >= 2 ? 'VERIFIED' : 'EARLY_SIGNAL', sourcesCount, isNew: ago <= 12,
    dateLabel: dateLabel(n.pub), affectedAssets: assets,
    title: n.title,
    factSummary: n.desc ? (n.desc.length > 260 ? n.desc.slice(0, 257) + '…' : n.desc) : 'Sin resumen en el feed; abre la fuente para el detalle.',
    factDetail: n.desc || n.title,
    originalQuote: `"${n.title}" — ${n.feed}`,
    evidenceMetrics: [`Publicado: ${dateLabel(n.pub)} (hace ~${ago} h)`, `Fuentes que coinciden en el titular: ${sourcesCount} (${n.sources.map((s) => s.title).join(', ')})`, assets.length ? `Coincidencia por palabras clave con tu cartera: ${assets.join(', ')}` : 'Sin coincidencia por palabras clave con tu cartera'],
    arbitrageDiscard: 'El contraste entre fuentes es automático (similitud de titulares). No se ha verificado el contenido; consulta la fuente original.',
    implication: assets.length ? `Posible relación con ${assets.join(', ')}. Revisa la ficha de la posición en Economía & Cartera; esta noticia no genera veredicto propio.` : 'Contexto informativo; no se detecta relación directa con tus posiciones.',
    sources: n.sources,
  };
}

const PLATFORM_KW = { 'Netflix': ['netflix'], 'Prime Video': ['prime video', 'amazon'], 'Disney+': ['disney'], 'Max': ['hbo', 'warner', 'max'], 'DAZN': ['dazn', 'laliga', 'la liga', 'premier league', 'football', 'soccer', 'sport*'] };
export function ottItems(raw, { max, now, maxAgeDays }) {
  const limit = now.getTime() - maxAgeDays * 864e5;
  const fresh = raw
    .filter((i) => i.pub.getTime() >= limit)
    .sort((a, b) => {
      const aTf = a.feed === 'TorrentFreak' ? 1 : 0;
      const bTf = b.feed === 'TorrentFreak' ? 1 : 0;
      return b.pub - a.pub || bTf - aTf;
    });
  const chosen = [];
  for (const i of fresh) {
    const cleanTitle = i.title.replace(/\s*\*\s*TorrentFreak\s*$/i, '').trim();
    const tk = tokens(cleanTitle);
    const dupIdx = chosen.findIndex((c) => jaccard(c._tk, tk) >= 0.55);
    if (dupIdx !== -1) {
      if (i.feed === 'TorrentFreak' && chosen[dupIdx].feed !== 'TorrentFreak') {
        chosen[dupIdx] = { ...i, title: cleanTitle, _tk: tk };
      }
      continue;
    }
    chosen.push({ ...i, title: cleanTitle, _tk: tk });
  }
  return chosen.sort((a, b) => b.pub - a.pub).slice(0, max).map((i, idx) => {
    const hay = `${i.title} ${i.desc}`;
    const platforms = Object.entries(PLATFORM_KW).filter(([, ks]) => ks.some((k) => hasKeyword(hay, k))).map(([p]) => p);
    return {
      id: `ott-${idx}`, date: dateEs(i.pub), title: i.title, service: i.service || 'Actualidad OTT / Propiedad Intelectual',
      impact: i.desc ? (i.desc.length > 200 ? i.desc.slice(0, 197) + '…' : i.desc) : `Debate reciente en ${i.feed}. Abre el enlace para ver el hilo completo.`,
      source: i.feed, url: i.link, platforms: platforms.length ? platforms : ['Netflix', 'Prime Video', 'Disney+'], isNew: idx < 3,
    };
  });
}

// ------------------------------------------------------------------ Dominó, agenda, watchlist, anomalías
export function dominoUpdate(factors, assets, M, rules, macro) {
  const wOf = (id) => (id === 'BONDS' ? (M.byId.AMZN_BOND?.weightPct || 0) + (M.byId.NEE_BOND?.weightPct || 0) : M.byId[id]?.weightPct || 0);
  const trendOf = (id) => {
    const rows = id === 'BONDS' ? [M.byId.AMZN_BOND, M.byId.NEE_BOND] : [M.byId[id]];
    const v = rows.reduce((a, r) => a + (r?.eurValue || 0), 0);
    return v ? rows.reduce((a, r) => a + (r?.eurValue || 0) * (r?.trend7d || 0), 0) / v : 0;
  };
  const f2 = JSON.parse(JSON.stringify(factors));
  for (const f of f2) {
    const ids = f.assets;
    const wt = ids.reduce((a, id) => a + wOf(id), 0);
    const tr = wt ? ids.reduce((a, id) => a + wOf(id) * trendOf(id), 0) / wt : 0;
    f.stance = `ACTIVOS ASOCIADOS: ${es(wt)}% DE LA CARTERA · ${signed(tr, 1)}% 7D`;
    if (f.id === 'tipos_fx') {
      f.sub = `EUR/USD ${es(M.fx, 4)} · US10Y ${es(macro.us10y.price, 2)}%`;
      f.stance = `${M.fx >= rules.fxWarnEurUsd ? 'ALERTA' : 'VIGILAR'} UMBRAL EUR/USD > ${es(rules.fxWarnEurUsd, 2)} · ${M.fx >= rules.fxWarnEurUsd ? 'ALCANZADO' : 'NO ALCANZADO'}`;
    }
    if (f.id === 'geopolitica_dinamica') f.sub = `Energía · Brent ${es(macro.brent.price, 2)} $ · U3O8 ${es(macro.manual.uraniumU3O8.price, 2)} $ (manual)`;
    if (f.id === 'ciclo_ram') { f.sub = 'SK Hynix · Micron · HBM vs DDR5'; f.mechanism = f.mechanism.replace(/\s*\(\+6,2%\)/g, ''); }
  }
  const a2 = JSON.parse(JSON.stringify(assets));
  for (const a of a2) {
    const tail = a.sub.split(' · ').slice(1).join(' · ');
    const w = a.id === 'ETH' ? wOf('ETH') + wOf('BTC') : wOf(a.id);
    a.sub = `${es(w, 1)}% cartera${tail ? ' · ' + tail : ''}`;
  }
  return { factors: f2, assets: a2 };
}

export function worldAgenda({ spain, world, macroItemId, now, M, macro }) {
  const out = [];
  if (spain) out.push({ id: 'wa-es', priority: 'PRIORIDAD 1 · ESPAÑA', category: 'España', lifecycle: 'ACTIVO', milestone: `Titular más reciente · ${dateLabel(spain.pub)}`, tone: 'rose', expirable: false, linkedItemId: spain.itemId, title: spain.title, summary: spain.desc ? (spain.desc.length > 220 ? spain.desc.slice(0, 217) + '…' : spain.desc) : `Fuente: ${spain.feed}.` });
  if (world) out.push({ id: 'wa-world', priority: 'ROTACIÓN GLOBAL DINÁMICA', category: 'Mundo', lifecycle: 'ACTIVO', milestone: `Titular más reciente · ${dateLabel(world.pub)}`, tone: 'amber', expirable: false, linkedItemId: world.itemId, title: world.title, summary: world.desc ? (world.desc.length > 220 ? world.desc.slice(0, 217) + '…' : world.desc) : `Fuente: ${world.feed}.` });
  out.push({ id: 'wa-macro', priority: 'MERCADOS · DATOS EN VIVO', category: 'Macro', lifecycle: 'ACTIVO', milestone: `Actualizado ${dateLabel(now)}`, tone: 'sky', expirable: false, linkedItemId: macroItemId, title: `EUR/USD ${es(M.fx, 4)} · Brent ${es(macro.brent.price, 2)} $ · US10Y ${es(macro.us10y.price, 2)}%`, summary: `Cartera ${es(M.total, 2)} € (${signed(M.daily, 2)}% en 24 h). Exposición USD ${es(M.usdPct)}%.` });
  return out;
}

export function watchlist({ spain, M, rules, ott }) {
  const mover = [...M.items].filter((h) => !h.isBond).sort((a, b) => Math.abs(b.change24h) - Math.abs(a.change24h))[0];
  const w = [];
  if (spain) w.push({ title: spain.title, module: 'Prioridad ES', delta: `${spain.feed} · ${dateLabel(spain.pub)}`, tone: 'rose', targetTab: 'economia' });
  if (mover) w.push({ title: `Mayor movimiento de tu cartera en 24 h: ${mover.ticker}`, module: 'Economía & Cartera', delta: `${signed(mover.change24h, 2)}% en 24 h · ${signed(mover.trend7d, 1)}% en 7 d · peso ${es(mover.weightPct)}%.`, tone: Math.abs(mover.change24h) >= rules.bigMove24hPct ? 'amber' : 'sky', targetTab: 'economia' });
  w.push({ title: `EUR/USD ${es(M.fx, 4)} · umbral de aviso ${es(rules.fxWarnEurUsd, 2)}`, module: 'Economía [Divisa]', delta: `${es(M.usdPct)}% de la cartera en USD.`, tone: M.fx >= rules.fxWarnEurUsd ? 'amber' : 'sky', targetTab: 'economia' });
  if (ott) w.push({ title: ott.title, module: 'Módulo 5 OTT/IP', delta: `${ott.source} · ${ott.date}`, tone: 'indigo', targetTab: 'ott_ip' });
  return w;
}

export function anomalies(M, rules) {
  const a = M.items.filter((h) => !h.isBond && (Math.abs(h.change24h) >= rules.bigMove24hPct || Math.abs(h.trend7d) >= rules.bigMove7dPct))
    .map((h) => ({ title: `${h.ticker}: movimiento fuera de rango (${signed(h.change24h, 2)}% 24 h · ${signed(h.trend7d, 1)}% 7 d)`, impact: `Cartera · peso ${es(h.weightPct)}%`, detail: `Umbrales configurados: ${es(rules.bigMove24hPct, 0)}% diario / ${es(rules.bigMove7dPct, 0)}% semanal.`, sources: h.sourceName || 'Mercado' }));
  return a.length ? a : [{ title: 'Sin anomalías de precio en tu cartera', impact: 'Cartera · Bajo', detail: `Ninguna posición supera ${es(rules.bigMove24hPct, 0)}% en 24 h ni ${es(rules.bigMove7dPct, 0)}% en 7 días.`, sources: 'CoinGecko / Yahoo Finance' }];
}
