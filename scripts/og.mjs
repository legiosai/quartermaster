#!/usr/bin/env node
// Dibuja las imágenes para compartir —docs/img/og.png, en inglés, y
// docs/img/og-es.png, en castellano; 1200×630— a partir de scripts/og.html,
// con Chrome sin ventana.
//
//   node scripts/og.mjs        (o: make og)
//
// El título y la bajada NO se escriben acá: salen del <h1> y de la bajada de
// cada landing en cada corrida. La imagen anterior era una sola para los dos
// idiomas, estaba en castellano y se quedó con un título que la página ya no
// tenía: un link a la página en inglés se abría con palabras viejas y en otro
// idioma.
//
// Los PNG se comitean: ni la página ni el CI los dibujan. Hay que correr esto
// de nuevo cuando cambia el título o la bajada de una landing, o las capturas
// docs/img/item.png y docs/img/panel.png, y comitear lo que salga.
//
// Sin dependencias. Necesita Node y Chrome: `google-chrome`, o el binario que
// diga CHROME.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const CHROME = process.env.CHROME || 'google-chrome';
// Cada idioma, con la landing de donde salen sus palabras y el archivo que la
// landing declara en og:image.
const IMAGENES = [
  { idioma: 'en', landing: 'docs/index.html', archivo: 'docs/img/og.png' },
  { idioma: 'es', landing: 'docs/es/index.html', archivo: 'docs/img/og-es.png' },
];

// Lo de adentro de una etiqueta, como texto: sin las etiquetas que tenga y con
// las entidades resueltas.
const texto = (html) => html
  .replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
  .replace(/\s+/g, ' ').trim();

function sacar(html, patron, que, landing) {
  const hallado = html.match(patron);
  if (!hallado) throw new Error(`no encontré ${que} en ${landing}`);
  return texto(hallado[1]);
}

const perfil = mkdtempSync(join(tmpdir(), 'qm-og-'));
try {
  for (const { idioma, landing, archivo } of IMAGENES) {
    const html = readFileSync(join(RAIZ, landing), 'utf8');
    const titulo = sacar(html, /<h1>(.*?)<\/h1>/s, 'el <h1>', landing);
    const bajada = sacar(html, /<p class="bajada">(.*?)<\/p>/s, 'la bajada', landing);

    const pagina = pathToFileURL(join(RAIZ, 'scripts/og.html'));
    pagina.searchParams.set('lang', idioma);
    pagina.searchParams.set('title', titulo);
    pagina.searchParams.set('lead', bajada);

    // A un archivo aparte y recién después a docs/: si Chrome no dibuja nada,
    // la imagen anterior queda como estaba y esto falla, en vez de dar por
    // nueva la vieja.
    const captura = join(perfil, `${idioma}.png`);
    try {
      execFileSync(
        CHROME,
        [
          '--headless=new',
          '--hide-scrollbars',
          '--force-device-scale-factor=1',
          '--window-size=1200,630',
          '--virtual-time-budget=3000',
          `--user-data-dir=${perfil}`,
          `--screenshot=${captura}`,
          pagina.href,
        ],
        { stdio: 'ignore' },
      );
    } catch (error) {
      if (error.code === 'ENOENT') throw new Error(`no encontré Chrome (${CHROME}): pasá el binario en CHROME`);
      throw error;
    }
    if (!existsSync(captura)) throw new Error(`Chrome no dibujó ${archivo}`);
    copyFileSync(captura, join(RAIZ, archivo));
    console.log(`  ✓ ${archivo}  (${titulo})`);
  }
} finally {
  rmSync(perfil, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
