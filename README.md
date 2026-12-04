# NEXO auto — panel diario con datos reales (sin IA)

Genera `NEXO // Inteligencia Diaria` cada día a partir de **datos reales**, y calcula los veredictos con **reglas fijas** y auditables. No usa ningún modelo de lenguaje, así que no hay filtros que se puedan activar.

```
fuentes ──► build.mjs ──► dist/index.html ──► smoke test (jsdom) ──► encrypt.mjs ──► docs/index.html (cifrado, apto para web pública)
```

## Qué es real y qué no
| Dato | Fuente | Notas |
|---|---|---|
| Cripto (precio, 24 h, 7 d) | CoinGecko | |
| SMH, ENR, CCJ, Brent, US10Y | Yahoo Finance | |
| EUR/USD | BCE vía Frankfurter | |
| Noticias (Economía, Tech, Diseño, Juegos, Mundo, Módulo 5) | RSS públicos (ver `config.json → news.feeds`) | Titular y extracto originales, con enlace. Sin traducir. |
| Pesos, P/L, break-even, simulaciones | Cálculo propio | Aritmética sobre `config.json` |
| Veredictos MANTENER / REDUCIR / AUMENTAR | Reglas (`src/analysis.mjs → buildVerdict`) | Umbrales en `config.json → rules` |
| Uranio U3O8, tipos BCE/Fed, ciclo RAM/GPU | **Manual** (`config.json → manual`) | Sin fuente gratuita fiable; la app los rotula «manual» |

**Confianza** = % de datos de entrada disponibles (precio vivo, 24 h, 7 d, entrada, peso). No es probabilidad de acierto.
Las noticias **no** generan veredicto; solo se enlazan a tus activos por coincidencia de palabras clave.
Una noticia con una sola fuente se marca «Señal temprana»; con ≥ 2 fuentes coincidentes en titular, «Verificado» (contraste automático).
Si una fuente falla, se usa la última lectura buena y se marca «⚠ precio en caché» (y el build avisa).

## Reglas de veredicto (por posición, en este orden)
1. Si defines `targetWeightPct`: fuera de ±tolerancia → AUMENTAR / REDUCIR hacia objetivo.
2. Peso > `maxSingleAssetWeightPct` → REDUCIR PESO · CONCENTRACIÓN.
3. Mayor posición cripto con clase cripto > `maxCryptoClassWeightPct` → REDUCIR PESO · CLASE CRIPTO.
4. Cripto < `minorPositionWeightPct` → MANTENER · POSICIÓN RESIDUAL.
5. Pérdida ≤ `deepLossPct` frente a tu entrada → MANTENER · REVISAR TESIS.
6. En otro caso → MANTENER.
Cada veredicto incluye una condición de invalidación numérica. No es asesoramiento financiero.

## Uso
```
npm install
copy config.example.json config.json     # y pon tus cantidades reales
npm run build                            # genera dist/index.html (+ dist/report.json con la trazabilidad)
npm test && npm run smoke                # pruebas
npm run serve                            # previsualizar en http://127.0.0.1:8765/
```

## Automatización (modo híbrido: nube + respaldo local)
- **Nube (GitHub Actions):** `.github/workflows/daily.yml` corre cada mañana (~06:30–07:30 CET) con los secretos `NEXO_CONFIG_B64` y `NEXO_PASSWORD`, y publica `docs/index.html` cifrado en GitHub Pages.
- **Respaldo local (Windows):** define `setx NEXO_PASSWORD "tu clave larga"` y ejecuta una vez `install_task.ps1` (programa `daily_local.ps1` a las 07:00, haciendo `git pull --rebase` antes de construir y `git push` después).
- **Si editas `config.json`:** ejecuta `.\sync_config_secret.ps1` para actualizar el secreto `NEXO_CONFIG_B64` en GitHub.

## Privacidad
`docs/index.html` es una página con contraseña: el contenido va cifrado (AES-256-GCM, PBKDF2) y se descifra en tu navegador. `config.json` (tus cantidades) nunca se sube.
Tus ediciones de cantidades/entradas en la app se conservan entre días; solo se refrescan precios y FX.
