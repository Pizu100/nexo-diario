// Inyección de datos en la plantilla HTML. Cada parche exige coincidencia exacta: si la plantilla
// cambia y un parche no encaja, el build FALLA en vez de producir un HTML silenciosamente desfasado.
import vm from 'node:vm';

/** Encuentra el rango [start,end) de `const NAME = <valor>;` respetando strings y comentarios. */
export function findConst(html, name) {
  const re = new RegExp(`const\\s+${name}\\s*=\\s*`);
  const m = re.exec(html);
  if (!m) throw new Error(`No se encontró const ${name}`);
  const valStart = m.index + m[0].length;
  let i = valStart, depth = 0, started = false;
  while (i < html.length) {
    const c = html[i];
    if (c === '/' && html[i + 1] === '/') { while (i < html.length && html[i] !== '\n') i++; continue; }
    if (c === '/' && html[i + 1] === '*') { i = html.indexOf('*/', i + 2) + 2; continue; }
    if (c === "'" || c === '"' || c === '`') {
      const q = c; i++;
      while (i < html.length && html[i] !== q) { if (html[i] === '\\') i++; i++; }
      i++; continue;
    }
    if (c === '[' || c === '{' || c === '(') { depth++; started = true; }
    else if (c === ']' || c === '}' || c === ')') depth--;
    else if (c === ';' && depth === 0 && started) return { start: m.index, valStart, end: i + 1 };
    else if (c === ';' && depth === 0 && !started) return { start: m.index, valStart, end: i + 1 };
    i++;
  }
  throw new Error(`const ${name} sin cierre`);
}

export function evalConst(html, name) {
  const { valStart, end } = findConst(html, name);
  return JSON.parse(JSON.stringify(vm.runInNewContext('(' + html.slice(valStart, end - 1) + ')')));
}

const safeJs = (v) => JSON.stringify(v, null, 2).replace(/<\//g, '<\\/').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

export function replaceConst(html, name, value) {
  const { start, end } = findConst(html, name);
  return html.slice(0, start) + `const ${name} = ${safeJs(value)};` + html.slice(end);
}

export function patch(html, from, to, { all = false, label = from.slice(0, 50) } = {}) {
  if (!html.includes(from)) throw new Error(`Parche no aplicable (plantilla cambió): "${label}"`);
  return all ? html.split(from).join(to) : html.replace(from, () => to);
}
