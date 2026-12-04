// Prueba el cifrado de extremo a extremo: la página contenedora descifra con la clave correcta,
// rechaza una incorrecta, y el texto cifrado NO contiene datos de la cartera.
import fs from 'node:fs';
import { webcrypto } from 'node:crypto';
import { JSDOM } from 'jsdom';
import { encryptHtml, loaderPage } from '../encrypt.mjs';

const plain = '<!DOCTYPE html><html><body><div id="x">SECRETO-PRUEBA-9999</div><script>window.__ran = 42;</script></body></html>';
const payload = await encryptHtml(plain, 'clave-de-prueba-muy-larga');
const page = loaderPage(payload);
let fails = 0; const ok = (c, m) => { console.log(c ? '  ✔' : '  ✖', m); if (!c) fails++; };

ok(!page.includes('SECRETO') && !page.includes('9999'), 'el contenedor no contiene el texto en claro');
const distUrl = new URL('../dist/index.html', import.meta.url);
const samplePath = fs.existsSync(distUrl) ? distUrl : new URL('../template.html', import.meta.url);
const real = fs.readFileSync(samplePath, 'utf8');
const realPayload = await encryptHtml(real, 'clave-de-prueba-muy-larga');
const wrapped = loaderPage(realPayload);
ok(!wrapped.includes('DEFAULT_PORTFOLIO') && !wrapped.includes('DEFAULT_ITEMS'), 'el HTML real cifrado no expone cantidades ni código');

async function attempt(pw) {
  const dom = new JSDOM(page, { url: 'https://nexo.local/', runScripts: 'dangerously', beforeParse(w) { Object.defineProperty(w, 'crypto', { value: webcrypto }); w.TextEncoder = TextEncoder; w.TextDecoder = TextDecoder; } });
  const w = dom.window;
  w.document.getElementById('pw').value = pw;
  w.document.getElementById('f').dispatchEvent(new w.Event('submit', { cancelable: true }));
  await new Promise((r) => setTimeout(r, 2500));
  return w;
}
const good = await attempt('clave-de-prueba-muy-larga');
ok(good.document.getElementById('x')?.textContent === 'SECRETO-PRUEBA-9999' && good.__ran === 42, 'clave correcta: descifra y ejecuta la página');
const bad = await attempt('clave-incorrecta-1234');
ok(!bad.document.getElementById('x') && /incorrecta/.test(bad.document.getElementById('err').textContent), 'clave incorrecta: rechazada con mensaje');
process.exit(fails ? 1 : 0);
