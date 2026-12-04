// Descarga de datos reales: mercado (CoinGecko, Yahoo Finance, Frankfurter/BCE) y noticias (RSS).
// Ninguna llamada usa IA. Cada dato devuelto lleva su fuente y marca de tiempo para auditoría.

const UA = 'Mozilla/5.0 (compatible; NEXO-local/1.0)';

export async function fetchText(url, { timeoutMs = 15000, retries = 2 } = {}) {
  let lastErr;
  for (let i = 0; i <= retries; i++) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: '*/*' }, signal: ctl.signal });
      if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return decodeBody(await res.arrayBuffer(), res.headers.get('content-type') || '');
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 1200 * (i + 1)));
    } finally {
      clearTimeout(t);
    }
  }
  throw new Error(`${url} -> ${lastErr?.message || lastErr}`);
}

/** Decodifica respetando el charset (cabecera HTTP o declaración XML); algunos feeds españoles usan ISO-8859-1. */
export function decodeBody(buf, contentType = '') {
  let enc = (contentType.match(/charset=([\w-]+)/i) || [])[1];
  if (!enc) enc = (new TextDecoder('latin1').decode(buf.slice(0, 200)).match(/encoding=["']([\w-]+)["']/i) || [])[1];
  try { return new TextDecoder(enc || 'utf-8').decode(buf); } catch { return new TextDecoder('utf-8').decode(buf); }
}

const fetchJson = async (url, opts) => JSON.parse(await fetchText(url, opts));

const pct = (a, b) => (b ? ((a / b) - 1) * 100 : 0);
const round = (n, d = 4) => Math.round(n * 10 ** d) / 10 ** d;

/** Reduce una serie a n puntos equiespaciados incluyendo el último. */
export function downsample(arr, n = 7) {
  const a = arr.filter((x) => typeof x === 'number' && isFinite(x));
  if (a.length <= n) return a;
  const out = [];
  for (let i = 0; i < n; i++) out.push(a[Math.round((i * (a.length - 1)) / (n - 1))]);
  return out;
}

export async function fetchCoinGecko(ids, vs) {
  const url = `https://api.coingecko.com/api/v3/coins/markets?vs_currency=${vs}&ids=${ids.join(',')}&sparkline=true&price_change_percentage=24h`;
  const data = await fetchJson(url);
  const out = {};
  for (const c of data) {
    out[c.id] = {
      price: c.current_price,
      change24h: c.price_change_percentage_24h ?? 0,
      spark: downsample(c.sparkline_in_7d?.price || [c.current_price]).map((x) => round(x, 6)),
      source: 'CoinGecko', sourceUrl: `https://www.coingecko.com/en/coins/${c.id}`,
      asOf: c.last_updated,
    };
  }
  return out;
}

export async function fetchYahoo(symbol, range = '15d') {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=1d`;
  const j = await fetchJson(url);
  const r = j?.chart?.result?.[0];
  if (!r) throw new Error(`Yahoo sin resultado para ${symbol}`);
  const price = r.meta.regularMarketPrice;
  const ts = r.timestamp || [];
  const closes = r.indicators?.quote?.[0]?.close || [];
  const day = (t) => new Date(t * 1000).toISOString().slice(0, 10);
  const today = day(r.meta.regularMarketTime);
  const hist = [];
  ts.forEach((t, i) => { if (closes[i] != null && day(t) !== today) hist.push(closes[i]); });
  const prev = hist.length ? hist[hist.length - 1] : (r.meta.chartPreviousClose ?? price);
  const spark = [...hist.slice(-6), price].map((x) => round(x, 4));
  return {
    price, change24h: round(pct(price, prev), 3), prevClose: prev, spark,
    currency: r.meta.currency, source: 'Yahoo Finance', sourceUrl: `https://finance.yahoo.com/quote/${encodeURIComponent(symbol)}`,
    asOf: new Date(r.meta.regularMarketTime * 1000).toISOString(),
  };
}

export async function fetchFx() {
  const end = new Date();
  const start = new Date(end.getTime() - 14 * 864e5);
  const iso = (d) => d.toISOString().slice(0, 10);
  const j = await fetchJson(`https://api.frankfurter.app/${iso(start)}..${iso(end)}?from=EUR&to=USD`);
  const days = Object.keys(j.rates).sort();
  const series = days.map((d) => j.rates[d].USD);
  const price = series[series.length - 1];
  const prev = series[series.length - 2] ?? price;
  return {
    price, change24h: round(pct(price, prev), 3), spark: series.slice(-7),
    source: 'BCE (Frankfurter)', sourceUrl: 'https://www.frankfurter.app/', asOf: days[days.length - 1],
  };
}

// ---------------------------------------------------------------- RSS
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”' };
export function decodeEntities(s) {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m);
}
export const stripHtml = (s) => decodeEntities(decodeEntities(s).replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

function pick(block, names) {
  for (const n of names) {
    const m = block.match(new RegExp(`<${n}(?:\\s[^>]*)?>([\\s\\S]*?)</${n}>`, 'i'));
    if (m && m[1].trim()) return m[1];
  }
  return '';
}

export function parseFeed(xml, feedName) {
  const blocks = [...xml.matchAll(/<(item|entry)[\s>]([\s\S]*?)<\/\1>/gi)].map((m) => m[2]);
  return blocks.map((b) => {
    const title = stripHtml(pick(b, ['title']));
    let link = stripHtml(pick(b, ['link']));
    if (!link) { const m = b.match(/<link[^>]*href="([^"]+)"/i); link = m ? m[1] : ''; }
    const dateRaw = stripHtml(pick(b, ['pubDate', 'published', 'updated', 'dc:date']));
    const pub = new Date(dateRaw);
    let desc = stripHtml(pick(b, ['description', 'summary', 'content:encoded', 'content']));
    desc = desc.replace(/The post .* appeared first on .*$/i, '').replace(/\s*\[…\]\s*$/, '').trim();
    return { feed: feedName, title, link, pub, desc };
  }).filter((i) => i.title && i.link && !isNaN(i.pub));
}

export function cleanFeedDesc(desc) {
  const s = String(desc || '')
    .replace(/The post .* appeared first on .*$/i, '')
    .replace(/submitted by\s+\/u\/\S+\s*(\[link\]\s*\[comments\])?/gi, '')
    .replace(/\s*\[link\]\s*\[comments\]\s*/gi, '')
    .replace(/\s*\[…\]\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  return /^(comments?|links?|gallery with \d+ images?)$/i.test(s) ? '' : s;
}

export function parseRss2Json(json, feedName) {
  if (!json || json.status !== 'ok' || !Array.isArray(json.items)) return [];
  return json.items.map((it) => {
    const title = stripHtml(it.title || '');
    const link = String(it.link || '').trim();
    const rawDate = String(it.pubDate || '').trim();
    const pub = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(rawDate)
      ? new Date(rawDate.replace(' ', 'T') + 'Z')
      : new Date(rawDate);
    const desc = cleanFeedDesc(stripHtml(it.description || it.content || ''));
    return { feed: feedName, title, link, pub, desc };
  }).filter((i) => i.title && i.link && !isNaN(i.pub));
}

export async function fetchFeed(feed) {
  let items;
  if (feed.via === 'rss2json') {
    const proxy = `https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent(feed.url)}`;
    items = parseRss2Json(await fetchJson(proxy, { retries: 1 }), feed.name);
  } else {
    const xml = await fetchText(feed.url, { retries: 1 });
    items = parseFeed(xml, feed.name).map((i) => ({ ...i, desc: cleanFeedDesc(i.desc) }));
  }
  const inc = feed.include ? new RegExp(feed.include, 'i') : null;
  const exc = feed.exclude ? new RegExp(feed.exclude, 'i') : null;
  return items
    .filter((i) => (!inc || inc.test(i.title)) && (!exc || !exc.test(i.title)))
    .map((i) => ({ ...i, scope: feed.scope, subcat: feed.subcat, service: feed.service }));
}
