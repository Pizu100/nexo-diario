// Cifra dist/index.html con contraseña (AES-256-GCM + PBKDF2) y genera una página contenedora.
// El HTML resultante puede alojarse en un sitio público: solo contiene texto cifrado; se descifra en el navegador.
// Uso: NEXO_PASSWORD="tu clave larga" node encrypt.mjs [entrada.html] [salida.html]
import fs from 'node:fs';
import path from 'node:path';
import { webcrypto as crypto } from 'node:crypto';

const ITER = 310000;
const b64 = (u8) => Buffer.from(u8).toString('base64');

export async function encryptHtml(plain, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: ITER, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plain)));
  return { salt: b64(salt), iv: b64(iv), ct: b64(ct), iter: ITER };
}

export function loaderPage(payload) {
  return `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow"><meta name="theme-color" content="#0b0f17"><title>NEXO</title>
<style>
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0b0f17;color:#e6e9f0;font-family:system-ui,sans-serif}
  form{width:min(92vw,360px);display:flex;flex-direction:column;gap:12px;padding:24px;border:1px solid #243049;border-radius:16px;background:#111827}
  h1{margin:0;font-size:20px;letter-spacing:.08em} input,button{font-size:16px;padding:12px;border-radius:10px;border:1px solid #2b3a57;background:#0b0f17;color:inherit}
  button{background:#4f46e5;border-color:#4f46e5;cursor:pointer} label{font-size:13px;color:#9aa4b8} #err{color:#fb7185;font-size:13px;min-height:1em}
</style></head><body>
<form id="f" autocomplete="off"><h1>NEXO // Inteligencia Diaria</h1>
<input id="pw" type="password" placeholder="Contraseña" autocomplete="current-password" autofocus>
<label><input id="rem" type="checkbox"> Recordar en este dispositivo</label>
<button type="submit">Abrir</button><div id="err"></div></form>
<script>
const P = ${JSON.stringify(payload)};
const u8 = (b) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
async function open(pw) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: u8(P.salt), iterations: P.iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u8(P.iv) }, key, u8(P.ct));
  const html = new TextDecoder().decode(pt);
  document.open(); document.write(html); document.close();
}
async function go(pw, remember) {
  try { await open(pw); if (remember) localStorage.setItem('nexo_pw', pw); }
  catch (e) { localStorage.removeItem('nexo_pw'); document.getElementById('err').textContent = 'Contraseña incorrecta o contenido dañado.'; }
}
document.getElementById('f').addEventListener('submit', (e) => { e.preventDefault(); go(document.getElementById('pw').value, document.getElementById('rem').checked); });
const saved = localStorage.getItem('nexo_pw'); if (saved) go(saved, true);
</script></body></html>`;
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('encrypt.mjs')) {
  const pw = process.env.NEXO_PASSWORD;
  if (!pw || pw.length < 12) { console.error('Define NEXO_PASSWORD (mínimo 12 caracteres).'); process.exit(2); }
  const input = process.argv[2] || new URL('./dist/index.html', import.meta.url).pathname.replace(/^\/(\w:)/, '$1');
  const output = process.argv[3] || input.replace(/index\.html$/, 'secure.html');
  fs.mkdirSync(path.dirname(output), { recursive: true });
  const payload = await encryptHtml(fs.readFileSync(input, 'utf8'), pw);
  fs.writeFileSync(output, loaderPage(payload));
  console.log(`✔ ${output} (${Math.round(fs.statSync(output).size / 1024)} KB, cifrado AES-256-GCM)`);
}
