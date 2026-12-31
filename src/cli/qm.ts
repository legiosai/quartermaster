#!/usr/bin/env node
// qm · cuánta cuota te queda, en todos tus perfiles.
//
// Tres fuentes, de la más barata a la más cara:
//
//   1. `cachedUsageUtilization` en .claude.json — la última respuesta de cuota
//      que recibió Claude Code. Sin red, sin credencial, y funciona aunque el
//      token esté vencido. Es el camino por defecto.
//   2. el endpoint, sólo con --refrescar, para el perfil cuyo cache quedó viejo.
//   3. las transcripciones locales, que no dicen el límite pero no fallan nunca.
//
// La 3 no es un fallback opcional: es el piso. Si no hay número de cuota, igual
// hay consumo — y además una frase que dice por qué falta el otro.

import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { ofrecerBarra } from '../adapters/barra.ts';
import { correrDesglose } from './desglose.ts';
import { agruparPorCuenta, descubrirPerfiles, leerCuenta, planParaMostrar } from '../core/perfiles.ts';
import { estadoCredencial } from '../adapters/credenciales.ts';
import { consumoEnVentanas, transcripciones, ultimaActividad } from '../adapters/transcripciones.ts';
import { anotar, claveBarra, muestras, type Lectura } from '../adapters/historial.ts';
import { proyectar, VENTANA_AJUSTE_MS, type Proyeccion } from '../core/proyeccion.ts';
import { frasePresupuesto, presupuestoDiario, type Presupuesto } from '../core/presupuesto.ts';
import { consultarCuotaDeCuenta } from '../adapters/cuota.ts';
import { alternativaDeLaBarra } from '../adapters/utilizacion.ts';
import {
  codexEnCache,
  codexEnDisco,
  modoCodex,
  consultarCodex,
  consumoCodexEnVentanas,
  type ConsumoCodex,
  duenoCodex,
  hayCodex,
  DIRECTORIO_CODEX,
  nombrePlanCodex,
  ultimaActividadCodex,
} from '../adapters/codex.ts';
import {
  consumoAntigravity,
  estadoCredencialAntigravity,
  hayAntigravity,
  perfilAntigravity,
  ultimaActividadAntigravity,
} from '../adapters/antigravity.ts';
import { endpointEnCache, guardarEndpoint, masNueva } from '../adapters/cache-endpoint.ts';
import { directorioDeLaStatusline, guardarStatusline, leerStdin, perfilDeLaStatusline, sesionDeStatusline, superponer } from '../adapters/statusline.ts';
import { cuotaDeCuenta, endpointDeCuenta, frenoDeCuenta, guardarEndpointDeCuenta, statuslineDeCuenta } from '../adapters/cuota-guardada.ts';
import { correrMejor } from './mejor.ts';
import { correrAviso } from './aviso.ts';
import { UMBRAL_POR_DEFECTO } from '../core/aviso.ts';
import { decidirConsulta } from '../core/pedir.ts';
import { idioma, idiomaPedido, tr } from '../core/idioma.ts';
import { diagnostico } from './diagnostico.ts';
import { APARIENCIAS, cuentaPedida, esApariencia, guardarApariencia, guardarIdioma, leerConfigUsuario, RUTA_CONFIG, seleccionar, seVe, type Config } from '../core/config.ts';
import {
  DIAS_DORMIDA,
  elQueFrena,
  ordenarPorRelevancia,
  relevancia,
  type Relevancia,
} from '../core/relevancia.ts';
import {
  consumoOpencode,
  hayOpencode,
  limitesOpencode,
  ultimoUsoOpencode,
  type LimiteOpencode,
} from '../adapters/opencode.ts';
import { consultarCuotaZai, PROVEEDORES_ZAI } from '../adapters/zai.ts';
import {
  esPreocupante,
  frase,
  nombreVentana,
  origenDe,
  paraMostrar,
  peor,
  semanal,
  sesion,
  sinNombre,
  totalTokens,
  vencida as vencidaVentana,
  type Consumo,
  type Perfil,
  type ResultadoCuota,
  type VentanaCuota,
} from '../core/tipos.ts';
import {
  barra,
  veredictoCredencial,
  barraSinColor,
  duracion,
  negrita,
  relleno,
  rojo,
  tenue,
  tokens,
  verde,
  amarillo,
  reinicio,
} from '../render/barras.ts';

interface Opciones {
  json: boolean;
  watch: number | null;
  refrescar: boolean;
  dias: number;
  ventanaH: number;
  umbral: number | null;
  redactado: boolean;
  breve: boolean;
  /** Mostrar enteras también las cuentas dormidas, en vez de un renglón cada una al pie. */
  todas: boolean;
  /** Además de --breve: leer de stdin lo que Claude Code le pasa a la statusline. */
  statusline: boolean;
  codex: boolean;
  antigravity: boolean;
  desglose: boolean;
}

/**
 * Cuánto vale el cache de Codex antes de volver a preguntar. Codex no deja la
 * cuota en el disco, así que el cache es nuestro: si está viejo se refresca
 * solo, salvo en --breve, que tiene que seguir tardando milisegundos.
 */
const CODEX_FRESCO_MS = 5 * 60_000;

// ── el idioma, antes que nada ───────────────────────────────────────────
// Se fija acá arriba porque `--diagnostico`, `--calentar` y `--esperar` salen
// antes de parsear el resto de las opciones, y todos imprimen.
//
// `--idioma=es|en` es lo mismo que QM_IDIOMA, para una sola corrida.
const idiomaArg = process.argv.find((a) => a.startsWith('--idioma='))?.slice('--idioma='.length).trim().toLowerCase();
if (idiomaArg === 'es' || idiomaArg === 'en') process.env['QM_IDIOMA'] = idiomaArg;
// Después, el idioma guardado con `qm --fijar-idioma=`: elegido una vez, vale
// para la terminal y para todos los paneles. Pierde contra QM_IDIOMA y
// `--idioma=`, que se piden para una corrida o una sesión puntual.
if (idiomaPedido() === null) {
  const guardado = leerConfigUsuario().idioma;
  if (guardado !== undefined) process.env['QM_IDIOMA'] = guardado;
}
// `--idioma-defecto=` es lo que pide un panel que tiene sus rótulos en ese
// idioma: vale sólo si nadie eligió otro. Así waybar sigue en inglés para
// quien no tocó nada, y en castellano para quien lo fijó.
const idiomaDefecto = process.argv.find((a) => a.startsWith('--idioma-defecto='))?.slice('--idioma-defecto='.length).trim().toLowerCase();
if (idiomaPedido() === null && (idiomaDefecto === 'es' || idiomaDefecto === 'en')) process.env['QM_IDIOMA'] = idiomaDefecto;
// El JSON lo leen los cuatro paneles, que tienen sus propios rótulos en
// castellano y dibujan las frases del JSON al lado (`frase`, `nombre`,
// `credencial`, `porque`). Un panel con la mitad de las palabras en cada idioma
// se lee peor que uno entero en castellano, así que el JSON sigue en castellano
// salvo que alguien pida otro idioma a propósito. Las claves no cambian nunca.
if (process.argv.includes('--json') && idiomaPedido() === null) process.env['QM_IDIOMA'] = 'es';

/**
 * La versión del paquete, leída del package.json que está al lado.
 *
 * No se hardcodea: el número vive en un solo lugar y `npm version` lo mueve
 * ahí. Y si por lo que sea no se puede leer, `qm --version` contesta igual —
 * un comando que muere porque no encontró su propio package.json es la clase
 * de silencio que este repo no acepta.
 */
export const VERSION: string = (() => {
  try {
    const json = readFileSync(new URL('../../package.json', import.meta.url), 'utf8');
    return (JSON.parse(json) as { version?: string }).version ?? tr('desconocida', 'unknown');
  } catch {
    return tr('desconocida', 'unknown');
  }
})();

/** La ayuda, en el idioma de esta corrida. Función y no constante: el idioma se decide al llamarla. */
const ayuda = (): string =>
  tr(
    `qm · cuánta cuota te queda, en todos tus perfiles de Claude Code

  qm                  cuota y consumo de cada perfil. Sin red y sin credencial:
                      lee la cuota guardada (la de --statusline, la del
                      endpoint y la que dejó Claude Code en .claude.json)
  qm --refrescar      además pide el número al endpoint (necesita token vigente)
  qm --json           lo mismo, para scripts y statuslines
  qm --watch [seg]    se redibuja cada N segundos (mínimo 30, por defecto 60)
  qm --dias=N         ventana del consumo local (por defecto 7)
  qm --umbral=N       sale con código 3 si alguna barra pasa el N %
  qm --esperar        no vuelve hasta que la cuota baje del umbral (80 por
                      defecto). Para encadenar: qm --esperar && codex ...
  qm --cuenta=NOMBRE  con --esperar: mirar sólo esa cuenta (codex, personal…)
  qm --redactado      con --json, saca mails y rutas de casa: para comitear
  qm --breve          un renglón y nada más. No lee transcripciones, así que
                      tarda milisegundos: es lo que va en una statusline
  qm --statusline     lo mismo que --breve, para el statusLine de Claude Code:
                      lee lo que Claude Code le pasa por stdin, guarda la
                      cuota de la última respuesta (sin red ni credencial) y
                      antepone el contexto y cuánto le queda al cache
  qm --todas          las cuentas dormidas también enteras, no un renglón al pie
  qm --mejor          el directorio del perfil de Claude con más margen ahora.
                      Para arrancar ahí: qm --mejor -- claude (el perfil por
                      defecto se arranca SIN CLAUDE_CONFIG_DIR, y $(…) no puede
                      sacarla). --json da el orden entero y por qué
  qm --aviso          hook de UserPromptSubmit: avisa en Claude Code cuando la
                      barra que frena pasa el 90 % (--umbral=N) o cuando a este
                      ritmo chocás en menos de 30 minutos, y a qué perfil
                      pasarte. Una vez por escalón y por ventana; nunca frena
                      el prompt
  qm --idioma=es|en   el idioma de esta corrida. Por defecto sale del locale
                      (LANG); QM_IDIOMA hace lo mismo para siempre. El JSON
                      queda en castellano salvo que se pida otro a propósito
  qm --fijar-idioma=es|en|auto  el idioma de la terminal y de waybar, guardado
                      en la config. auto vuelve al locale. Sin valor, dice cuál hay
  qm --idioma-defecto=es|en  para paneles: ese idioma salvo que el usuario
                      haya fijado otro (--fijar-idioma, QM_IDIOMA, --idioma)
  qm --solo=a,b       mostrar SÓLO esas cuentas (personal, teams, codex…)
  qm --ocultar=a,b    mostrar todas menos esas
  qm --apariencia=minimalista  cómo se ve el panel de GNOME: basica (el de
                      siempre) o minimalista (cuánto queda y cuándo vuelve, y
                      nada más). Se guarda en la config; sin valor, dice cuál hay
  qm --sin-codex      no mira la cuenta de Codex
  qm --sin-antigravity  no mira la cuenta de Antigravity
  qm --version        la versión, y nada más
  qm --calentar       refresca el endpoint de cada perfil, el de Codex y el de
                      z.ai (si hay una cuenta en opencode), guarda
                      lo que vuelve y no imprime nada. Es lo que corre la barra
  qm --cuentas=a,b    con --calentar: sólo esas cuentas. Cada una que se saltea
                      es un pedido menos a un endpoint que no es nuestro
  qm --calentar-codex igual pero sólo Codex, sin tocar el llavero
  qm --diagnostico    todo lo que hace falta para reportar un bug, en un solo
                      comando y ya redactado: pegalo tal cual en el issue.
                      Prueba la red hasta api.anthropic.com (DNS, TCP y TLS,
                      sin pedido HTTP) salvo con --sin-red
  qm --desglose       en qué se fue la cuota: costo ponderado por clase de
                      token, tamaño del prompt, cache reconstruido, subagentes
                      y sesiones más caras. Sólo disco. Acepta --dias=N (7 por
                      defecto), --json, --redactado (también esconde los
                      proyectos), --solo/--ocultar y --sin-codex

Nunca refresca un token. Si una credencial venció, lo dice y sigue con el
resto de los perfiles — la cuota igual se lee, porque sale del disco.`,
    `qm · how much quota you have left, in every Claude Code profile

  qm                  quota and usage for every profile. No network and no
                      credential: it reads the stored quota (from
                      --statusline, the endpoint, and Claude Code's .claude.json)
  qm --refrescar      also asks the endpoint for the number (needs a valid token)
  qm --json           the same, for scripts and statuslines
  qm --watch [sec]    redraw every N seconds (minimum 30, default 60)
  qm --dias=N         window for local usage, in days (default 7)
  qm --umbral=N       exit with code 3 if any bar is over N %
  qm --esperar        don't return until the quota drops below the threshold
                      (80 by default). To chain: qm --esperar && codex ...
  qm --cuenta=NAME    with --esperar: watch only that account (codex, personal…)
  qm --redactado      with --json, strips emails and home paths: safe to commit
  qm --breve          one line and nothing else. It skips transcripts, so it
                      takes milliseconds: this is what goes in a statusline
  qm --statusline     the same as --breve, for Claude Code's statusLine: reads
                      what Claude Code passes on stdin, saves the quota of the
                      last response (no network, no credential) and puts the
                      context size and the time left on the prompt cache first
  qm --todas          dormant accounts in full, not one line each at the bottom
  qm --mejor          the directory of the Claude profile with the most room
                      right now. To start there: qm --mejor -- claude (the
                      default profile is started WITHOUT CLAUDE_CONFIG_DIR,
                      and $(…) can't unset it). --json gives the full order
                      and why
  qm --aviso          UserPromptSubmit hook: warns inside Claude Code when the
                      bar that stops you passes 90 % (--umbral=N) or when at
                      this pace you hit it in under 30 minutes, and which
                      profile to switch to. Once per step and per window; it
                      never blocks the prompt
  qm --idioma=es|en   the language for this run. By default it comes from the
                      locale (LANG); QM_IDIOMA does the same for good. JSON
                      stays in Spanish unless another language is asked for
  qm --fijar-idioma=es|en|auto  the language of the terminal and of waybar,
                      saved in the config. auto goes back to the locale. With
                      no value, says which one is set
  qm --idioma-defecto=es|en  for panels: that language unless the user chose
                      another (--fijar-idioma, QM_IDIOMA, --idioma)
  qm --solo=a,b       show ONLY those accounts (personal, teams, codex…)
  qm --ocultar=a,b    show all but those
  qm --apariencia=minimalista  how the GNOME panel looks: basica (the usual
                      one) or minimalista (how much is left and when it comes
                      back, nothing else). Saved in the config; with no value,
                      says which one is set
  qm --sin-codex      leave the Codex account out
  qm --sin-antigravity  leave the Antigravity account out
  qm --version        the version, and nothing else
  qm --calentar       refreshes the endpoint of every profile, Codex's and
                      z.ai's (if opencode has an account), saves what comes
                      back and prints nothing. It is what the bar runs
  qm --cuentas=a,b    with --calentar: only those accounts. Every one skipped
                      is one request fewer to an endpoint that isn't ours
  qm --calentar-codex the same but only Codex, without touching the keychain
  qm --diagnostico    everything a bug report needs, in one command and
                      already redacted: paste it as is into the issue. It
                      tests the network to api.anthropic.com (DNS, TCP and
                      TLS, no HTTP request) unless given --sin-red
  qm --desglose       where the quota went: weighted cost by token class,
                      prompt size, rebuilt cache, subagents and the most
                      expensive sessions. Disk only. Takes --dias=N (7 by
                      default), --json, --redactado (also hides project
                      names), --solo/--ocultar and --sin-codex

It never refreshes a token. If a credential expired it says so and goes on with
the rest of the profiles — the quota is read anyway, because it comes from disk.`,
  );

function parsearArgs(argv: readonly string[]): Opciones | string {
  const o: Opciones = {
    json: false,
    watch: null,
    refrescar: false,
    dias: 7,
    ventanaH: 5,
    umbral: null,
    redactado: false,
    breve: false,
    todas: false,
    statusline: false,
    codex: true,
    antigravity: true,
    desglose: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]!;
    if (a === '--json') o.json = true;
    else if (a === '--redactado') o.redactado = true;
    else if (a === '--breve') o.breve = true;
    else if (a === '--todas') o.todas = true;
    else if (a === '--statusline') {
      o.breve = true;
      o.statusline = true;
    }
    else if (a === '--desglose') o.desglose = true;
    else if (a === '--sin-codex') o.codex = false;
    else if (a === '--sin-antigravity') o.antigravity = false;
    // La selección la lee configEfectiva() de process.argv; acá sólo se
    // aceptan para que el parser no las rechace.
    else if (a.startsWith('--solo=') || a.startsWith('--ocultar=')) continue;
    else if (a === '--refrescar' || a === '--red') o.refrescar = true;
    // --sin-red era el nombre viejo de lo que ahora es el comportamiento por
    // defecto. Se acepta sin decir nada para no romper a quien ya lo escribió.
    else if (a === '--sin-red' || a === '--offline') o.refrescar = false;
    else if (a === '--watch' || a.startsWith('--watch=')) {
      const crudo = a.includes('=') ? a.split('=')[1]! : argv[++i];
      const n = crudo === undefined ? 60 : Number(crudo);
      if (!Number.isFinite(n)) return tr(`--watch espera segundos, no "${crudo}"`, `--watch expects seconds, not "${crudo}"`);
      // Menos de 30 s no aporta nada y castiga un endpoint que no es nuestro.
      o.watch = Math.max(30, n);
    } else if (a.startsWith('--dias=')) {
      const n = Number(a.split('=')[1]);
      if (!Number.isFinite(n) || n <= 0) return tr('--dias espera un número de días', '--dias expects a number of days');
      o.dias = n;
    } else if (a.startsWith('--umbral=')) {
      const n = Number(a.split('=')[1]);
      if (!Number.isFinite(n) || n < 0 || n > 100) return tr('--umbral espera un porcentaje 0..100', '--umbral expects a percentage 0..100');
      o.umbral = n;
    } else if (a.startsWith('--idioma=')) {
      // Ya se aplicó arriba de todo; acá sólo se valida.
      const v = a.slice('--idioma='.length).trim().toLowerCase();
      if (v !== 'es' && v !== 'en') return tr(`--idioma espera es o en, no "${v}"`, `--idioma expects es or en, not "${v}"`);
    } else if (a.startsWith('--idioma-defecto=')) {
      const v = a.slice('--idioma-defecto='.length).trim().toLowerCase();
      if (v !== 'es' && v !== 'en') return tr(`--idioma-defecto espera es o en, no "${v}"`, `--idioma-defecto expects es or en, not "${v}"`);
    } else if (a === '-h' || a === '--help') return ayuda();
    // Lo primero que tipea todo el mundo, y lo primero que se pide en un bug
    // report. Salía «opción desconocida» con código 2.
    else if (a === '-V' || a === '--version') return `quartermaster ${VERSION}`;
    else return `${tr('opción desconocida', 'unknown option')}: ${a}\n\n${ayuda()}`;
  }
  return o;
}

interface FilaPerfil {
  /** De qué producto es esta fila. Lo único que distingue una cuenta de otra. */
  producto: 'claude' | 'codex' | 'opencode' | 'antigravity';
  /** El perfil que le da nombre a la fila. */
  perfil: Perfil;
  /**
   * Todos los perfiles logueados en esta cuenta, `perfil` incluido. Sólo en las
   * de Claude: es lo único que tiene varios directorios por cuenta.
   */
  perfiles?: readonly Perfil[];
  veredicto: string;
  cuota: ResultadoCuota;
  /** Por qué no se usó el número del endpoint, cuando se pidió y no salió. */
  notaRefresco: string | null;
  /** Hacia dónde va la barra que más apremia. null si no hay barra. */
  proyeccion: Proyeccion | null;
  archivos: number;
  requests: number;
  tokens: number;
  tokensVentana: number;
  porModelo: [string, number][];
  /**
   * Cuándo fue la última actividad local de esta cuenta, según sus
   * transcripciones. null si no se pudo medir.
   *
   * No es decoración: es la única señal que dice si un número se está
   * MOVIENDO. El nivel dice cuánto queda; la actividad dice si va a cambiar.
   */
  ultimoUso: Date | null;
  /** false cuando no hay de dónde medirlo: informar 0 sería mentir. */
  localMedido: boolean;
  /**
   * La credencial está vencida.
   *
   * Existe como booleano y no leyendo `veredicto` porque `veredicto` es un
   * texto para mostrar: una regla del núcleo que lo compare con la cadena
   * 'vencida' se rompe el día que alguien mejore la redacción.
   */
  credencialVencida: boolean;
}

/**
 * La cuenta de Codex como una fila más.
 *
 * Se le da forma de Perfil para que el render, el JSON y la proyección no
 * tengan que saber que existen dos productos: lo único que cambia es de dónde
 * salió el número, y eso ya lo dice `origen`.
 */
async function filaCodex(o: Opciones): Promise<FilaPerfil | null> {
  if (!hayCodex()) return null;

  // El disco primero, igual que en Claude: Codex deja la cuota en sus rollouts
  // y leerla no cuesta red ni credencial. Se compara con lo último que dejó el
  // app-server y gana la más nueva de las dos.
  let { cuota, info } = codexEnDisco();
  const guardada = codexEnCache();
  if (
    guardada.cuota.estado === 'ok' &&
    (cuota.estado !== 'ok' || guardada.cuota.medidoEn.getTime() > cuota.medidoEn.getTime())
  ) {
    ({ cuota, info } = guardada);
  }
  // Sólo se sale a la red cuando lo piden. Antes se refrescaba solo con el
  // cache vencido, y eso —con la barra sondeando— era pegarle al app-server
  // todo el tiempo para confirmar lo que el disco ya decía.
  let notaRefresco: string | null = null;
  if (o.refrescar) {
    const fresca = await consultarCodex();
    if (fresca.cuota.estado === 'ok') ({ cuota, info } = fresca);
    else if (cuota.estado !== 'ok') cuota = fresca.cuota;
    else notaRefresco = frase(fresca.cuota, 'codex');
  }

  const dueno = duenoCodex();
  // El modo va al final y no antes: si hay suscripción de verdad, el plan que
  // informa el rollout o el id_token es más preciso que «api key».
  const plan = info?.plan ?? dueno?.plan ?? (modoCodex() === 'apikey' ? 'api key' : null);
  const perfil: Perfil = {
    directorio: DIRECTORIO_CODEX,
    nombre: 'codex',
    porDefecto: false,
    cuenta: {
      email: dueno?.email ?? info?.accountId ?? null,
      organizacion: null,
      plan,
      planNombre: nombrePlanCodex(plan),
    },
  };

  let proyeccion: Proyeccion | null = null;
  if (cuota.estado === 'ok') {
    try {
      const ok = cuota;
      anotar(
        ok.ventanas.map((v) => ({
          perfil: 'codex',
          barra: claveBarra(v.clave, v.alcance),
          medidoEn: ok.medidoEn,
          porcentaje: v.porcentaje,
          origen: origenDe(v, ok),
        })),
      );
    } catch {
      // Igual que con Claude: sin historial se pierde la proyección, nada más.
    }
    const p = peor(paraMostrar(cuota.ventanas));
    if (p !== null) {
      proyeccion = proyectar(muestras('codex', claveBarra(p.clave, p.alcance), origenDe(p, cuota)), p.porcentaje, p.reinicia);
    }
  }

  // El piso que pide SOUL: aunque el app-server se caiga y el disco no traiga
  // barras, los rollouts siguen teniendo cuántos tokens gastaste.
  // Las dos ventanas en una sola pasada: ver consumoCodexEnVentanas().
  const [local, ventana] = o.breve
    ? [null, null]
    : (consumoCodexEnVentanas([
        new Date(Date.now() - o.dias * 24 * 3600_000),
        new Date(Date.now() - o.ventanaH * 3600_000),
      ]) as [ConsumoCodex, ConsumoCodex]);

  return {
    producto: 'codex',
    localMedido: local !== null,
    // La credencial la administra codex: desde acá no se puede saber si venció.
    credencialVencida: false,
    perfil,
    veredicto: info === null
      ? tr('la pone codex', 'managed by codex')
      : tr(`la pone codex · ${info.creditosReset} reset(s) sin usar`, `managed by codex · ${info.creditosReset} unused reset(s)`),
    cuota,
    notaRefresco,
    proyeccion,
    archivos: local?.archivos ?? 0,
    requests: local?.requests ?? 0,
    tokens: local?.tokens ?? 0,
    tokensVentana: ventana?.tokens ?? 0,
    porModelo: [],
    // La fecha del rollout más nuevo. Cuesta un stat por archivo y ningún
    // parseo, así que también vale en --breve — que es donde más hace falta,
    // porque es el modo que corren todas las barras.
    ultimoUso: ultimaActividadCodex(),
  };
}

// La cuenta de Antigravity como una fila más.
//
// El piso local sale de las bases por conversación en
// ~/.gemini/antigravity/conversations/<uuid>.db, donde cada request deja su
// desglose de tokens. Ver `adapters/antigravity.ts` para de dónde salen esos
// números y por qué hay un gate de forma antes de creerles.
//
// Antigravity no reporta cuota porcentual ni reinicios —se buscó: el estado no
// la trae y en los logs del IDE la única mención es `quota undefined`—, así que
// se reporta `sin-cuota-legible`, igual que los planes de API key de opencode.
function filaAntigravity(o: Opciones): FilaPerfil | null {
  if (!hayAntigravity()) return null;

  const perfil = perfilAntigravity();
  const cred = estadoCredencialAntigravity();
  const veredicto = veredictoCredencial(cred);

  const corteDias = new Date(Date.now() - o.dias * 24 * 3600_000);
  const corteVentana = new Date(Date.now() - o.ventanaH * 3600_000);

  const local = o.breve ? null : consumoAntigravity(corteDias);
  const ventana = o.breve ? null : consumoAntigravity(corteVentana);

  // Un formato que cambió NO es consumo cero. Si el gate de forma rechazó todo
  // lo que había, la fila lo dice en vez de mostrar un 0 tranquilizador.
  const cuota: ResultadoCuota = local?.formaRota
    ? {
        estado: 'sin-cuota-legible',
        detalle: tr(
          'el formato de Antigravity cambió: los tokens no se pueden leer',
          "Antigravity's format changed: the tokens can't be read",
        ),
      }
    : {
        estado: 'sin-cuota-legible',
        // El plan sale del estado del IDE; el porcentaje NO existe en disco.
        // Decirlo con el nombre del plan adelante es la diferencia entre «no
        // se sabe» y «no se miró»: en `adapters/antigravity.ts` está dónde se
        // buscó —las 120 claves del estado, el leveldb, el .pbtxt y los logs.
        detalle: tr(
          `${perfil.cuenta?.plan ?? 'plan de Google'}: Antigravity no deja el porcentaje en disco`,
          `${perfil.cuenta?.plan ?? 'Google plan'}: Antigravity doesn't leave the percentage on disk`,
        ),
      };

  return {
    producto: 'antigravity',
    localMedido: local !== null && !local.formaRota,
    credencialVencida: cred.vencida,
    perfil,
    veredicto,
    cuota,
    notaRefresco: null,
    proyeccion: null,
    archivos: local?.bases ?? 0,
    requests: local?.consumo.requests ?? 0,
    tokens: local ? totalTokens(local.consumo) : 0,
    tokensVentana: ventana ? totalTokens(ventana.consumo) : 0,
    porModelo: local ? [...local.consumo.porModelo.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3) : [],
    ultimoUso: ultimaActividadAntigravity(),
  };
}

/**
 * Las dos formas del mismo proveedor. opencode no usa un `providerID` estable
 * entre instalaciones: en la máquina donde se escribió esto la base guarda
 * `zai` a secas, y el mapa original sólo tenía `zai-coding-plan` — así que la
 * fila se llamaba `zai` y el nombre lindo no se aplicaba nunca. Verificado
 * contra la base: los providerID reales son zai, openai, amazon-bedrock,
 * anthropic y opencode-go.
 *
 * Vive acá afuera y no adentro de `filasOpencode()` porque `--calentar` filtra
 * con `--cuentas=` por el nombre que ve el usuario —`glm`, no `zai`—, y dos
 * copias del mapa serían dos respuestas distintas a «¿esta cuenta la pediste?».
 */
const NOMBRE_OPENCODE: Readonly<Record<string, string>> = {
  zai: 'glm',
  'zai-coding-plan': 'glm',
  minimax: 'minimax',
  'minimax-coding-plan': 'minimax',
  kimi: 'kimi',
  'kimi-for-coding': 'kimi',
  xai: 'grok',
  'opencode-go': 'opencode-go',
};

function nombreOpencode(prov: string): string {
  return NOMBRE_OPENCODE[prov] ?? prov;
}

/**
 * Los planes que viven adentro de opencode: GLM (zai), MiniMax, Kimi…
 *
 * Traen consumo real siempre, y cuota cuando se la puede conseguir: para z.ai
 * hay un endpoint y se consulta con `--refrescar`; para el resto el porcentaje
 * sólo existe del otro lado y la fila lleva la frase que dice por qué no hay
 * barra. Lo que no pasa nunca es que la fila no esté — una cuenta que gastó
 * 2,7 M de tokens y no aparece es el bug original de este repo, con otro vendor.
 */
async function filasOpencode(o: Opciones): Promise<FilaPerfil[]> {
  // Antes esto salía en --breve, y con eso la fila desaparecía de TODAS las
  // pantallas: todas piden --breve. Una cuenta con una key de z.ai que se usó
  // ayer y no aparece es, literalmente, el bug que da nombre a la primera
  // sección del README. Lo que costaba era limitesOpencode() —439 ms—, así que
  // se arregló la consulta en vez de esconder la fila: opencode entero son
  // ~25 ms, que sí entran en el contrato de --breve.
  if (!hayOpencode()) return [];
  const desde = new Date(Date.now() - o.dias * 24 * 3600_000);
  const ventana = new Date(Date.now() - o.ventanaH * 3600_000);
  const enVentana = new Map(consumoOpencode(ventana).map((c) => [c.proveedor, c.tokens]));
  const enDias = new Map(consumoOpencode(desde).map((c) => [c.proveedor, c]));
  const visto = ultimoUsoOpencode();
  const limites = limitesOpencode();

  // 30 días: una cuenta que usás cada tanto tiene que seguir estando.
  const corte = Date.now() - 30 * 24 * 3600_000;
  const proveedores = [...visto.entries()]
    .filter(([, d]) => d.getTime() >= corte)
    .sort((a, b) => (enDias.get(b[0])?.tokens ?? 0) - (enDias.get(a[0])?.tokens ?? 0));

  return await Promise.all(proveedores.map(async ([prov, cuando]): Promise<FilaPerfil> => {
    const c = enDias.get(prov) ?? { proveedor: prov, modelo: null, tokens: 0, sesiones: 0, costo: 0 };
    return ({
    producto: 'opencode',
    localMedido: true,
    // opencode guarda sus propias credenciales y no informa vencimiento.
    credencialVencida: false,
    perfil: {
      directorio: 'opencode',
      nombre: nombreOpencode(prov),
      porDefecto: false,
      // El plan es el proveedor, no el modelo. Acá iba `c.modelo` —el id del
      // modelo más usado— y eso ponía `glm-5.3` donde las otras filas ponen
      // `team_tier_1` o `plus`: un modelo no es un plan, y además cambia solo
      // cuando cambiás de modelo. El modelo ya se muestra en el desglose de
      // abajo, que es su lugar.
      cuenta: { email: null, organizacion: 'opencode', plan: prov },
    },
    veredicto: tr(
      `vía opencode · último uso hace ${duracion(Date.now() - cuando.getTime())}`,
      `via opencode · last used ${duracion(Date.now() - cuando.getTime())} ago`,
    ),
    cuota: await cuotaDeOpencode(prov, limites.get(prov), o),
    notaRefresco: null,
    proyeccion: null,
    archivos: c.sesiones,
    requests: c.sesiones,
    tokens: c.tokens,
    tokensVentana: enVentana.get(c.proveedor) ?? 0,
    // La fecha POR PROVEEDOR, que es la que ya se usa dos renglones más arriba
    // para el veredicto. Acá decía null con un comentario que explicaba que la
    // única fecha disponible era la de toda la base — dejó de ser cierto cuando
    // se agregó `ultimoUsoOpencode()`, que hace `max(time_updated) group by
    // proveedor`. El dato estaba, y se escribía sólo como texto.
    ultimoUso: cuando,
    porModelo: c.modelo === null ? [] : [[c.modelo, c.tokens]],
  });
  }));
}

/**
 * La cuota de una fila de opencode, de las tres fuentes que puede tener.
 *
 * Por orden de lo que cuesta, que es el orden de SOUL —primero el número que no
 * pide permiso—:
 *
 *   1. El **429 guardado** en la base. Gratis, sin credencial, y lo único que
 *      hay para los proveedores sin endpoint conocido. Dice «te frenaron» y
 *      cuándo te liberás, que es lo que se hace con el número.
 *   2. El **cache** de la última consulta al endpoint de z.ai. También gratis y
 *      sin credencial: lo escribió `--refrescar` o `--calentar` en su momento.
 *   3. El **endpoint** de z.ai, sólo con `--refrescar`. Es el único que abre
 *      `auth.json`.
 *
 * Entre las tres gana la más nueva, y eso no es una preferencia de estilo: un
 * 429 de hace dos horas describe mejor el presente que una barra al 40 % de
 * hace dos días, y una barra de recién describe mejor el presente que un 429
 * de anteayer. `masNueva()` ya era la regla para Claude y es la misma acá.
 */
async function cuotaDeOpencode(
  prov: string,
  lim: LimiteOpencode | undefined,
  o: Opciones,
): Promise<ResultadoCuota> {
  let cuota = masNueva(cuotaDeLimite(prov, lim), endpointEnCache(`opencode:${prov}`));
  if (o.refrescar && PROVEEDORES_ZAI.has(prov)) {
    const fresca = await consultarCuotaZai(prov);
    if (fresca.estado === 'ok') {
      guardarEndpoint(`opencode:${prov}`, fresca);
      cuota = fresca;
    }
    // Si no sirvió no se pisa nada: el cache y el 429 siguen siendo mejores
    // que una frase de error donde había un número.
  }
  return cuota;
}

/**
 * Lo que se puede afirmar de un plan por API key **sin salir a la red**.
 *
 * En el disco no hay porcentaje —se probó: ni `/models` ni una llamada real
 * devuelven cabeceras de límite en zai ni en minimax, y opencode no guarda
 * ninguna—. Pero cuando el proveedor te frena contesta un 429 con la fecha de
 * reinicio, y opencode guarda esa respuesta. Con eso alcanza para lo único que
 * se hace con el número: saber si estás frenado y cuándo te liberás.
 *
 * Para z.ai hay además una barra de verdad, pero cuesta la clave y por eso vive
 * en `zai.ts` detrás de `--refrescar`. Ésta es la que hay siempre.
 *
 * Si el reinicio ya pasó, no se afirma nada: se dice que no hay barra y cuándo
 * fue la última vez que te frenaron. Un límite de la semana pasada no dice nada
 * de hoy.
 */
function cuotaDeLimite(prov: string, lim: LimiteOpencode | undefined): ResultadoCuota {
  const sinBarra = (extra: string): ResultadoCuota => ({
    estado: 'sin-cuota-legible',
    detalle: tr(
      `plan por API key: el porcentaje no está en esta máquina${extra}`,
      `API key plan: the percentage is not on this machine${extra}`,
    ),
  });
  if (lim === undefined) return sinBarra('');
  if (lim.reinicia !== null && lim.reinicia.getTime() > Date.now()) {
    // Evidencia directa: el proveedor dijo que te frenó y cuándo se libera.
    return {
      estado: 'ok',
      origen: 'cache',
      medidoEn: lim.cuando,
      ventanas: [
        {
          clave: 'plan',
          alcance: null,
          grupo: 'weekly',
          porcentaje: 100,
          severidad: 'warning',
          activa: true,
          reinicia: lim.reinicia,
        },
      ],
    };
  }
  const hace = duracion(Date.now() - lim.cuando.getTime());
  return sinBarra(tr(` · último límite hace ${hace}`, ` · last limit ${hace} ago`));
}

async function medir(o: Opciones): Promise<FilaPerfil[]> {
  const cuentas = agruparPorCuenta(descubrirPerfiles());
  const desde = new Date(Date.now() - o.dias * 24 * 3600_000);
  const desdeVentana = new Date(Date.now() - o.ventanaH * 3600_000);

  const claude = await Promise.all(
    cuentas.map(async (perfiles): Promise<FilaPerfil> => {
      const perfil = perfiles[0]!;
      // Con varios perfiles en la cuenta, la credencial que se cuenta es la que
      // sirve: una vencida al lado de una vigente no frena nada.
      const creds = perfiles.map(estadoCredencial);
      const cred = creds.find((c) => c.presente && !c.vencida && c.error === null) ?? creds[0]!;
      const veredicto = veredictoCredencial(cred);

      // El cache primero: es gratis y no necesita credencial. Se toma la más
      // nueva entre la que dejó Claude Code y la que dejamos nosotros la última
      // vez que se consultó el endpoint.
      // Encima, lo que dejó la statusline: la sesión y la semanal de la última
      // respuesta, barra por barra y sin tapar las que sólo sabe el endpoint.
      // La regla vive en cuotaDeCuenta(): la usan también --mejor y --aviso.
      let cuota = cuotaDeCuenta(perfiles);
      let notaRefresco: string | null = null;
      if (o.refrescar) {
        const r = await consultarCuotaDeCuenta(perfiles);
        if (r.cuota.estado === 'ok') {
          cuota = superponer(r.cuota, statuslineDeCuenta(perfiles));
          guardarEndpointDeCuenta(perfiles, r.cuota);
        } else notaRefresco = frase(r.cuota, r.perfil.directorio);
      }

      // Cada lectura alimenta la serie que hace posible la proyección. Se
      // indexa por `medidoEn`, así que mirar el mismo cache diez veces deja
      // una sola muestra.
      let proyeccion: Proyeccion | null = null;
      if (cuota.estado === 'ok') {
        const ok = cuota;
        // En la serie de cada perfil de la cuenta, no sólo en la del que da el
        // nombre: `--aviso` corre desde cualquiera y mira la suya, y el día que
        // uno cambie de cuenta el otro sigue con su historia entera.
        const lecturas: Lectura[] = perfiles.flatMap((p) => ok.ventanas.map((v) => ({
          perfil: p.nombre,
          barra: claveBarra(v.clave, v.alcance),
          // Cada barra con SU instante: una que vino de una lectura anterior,
          // anotada con la hora de la statusline, metería en la serie un
          // número viejo como si fuera de ahora y aplanaría el ritmo.
          medidoEn: v.medidaEn ?? ok.medidoEn,
          porcentaje: v.porcentaje,
          origen: origenDe(v, ok),
        })));
        try {
          anotar(lecturas);
        } catch {
          // Si el cache del usuario no es escribible, se pierde la proyección
          // y nada más. No es motivo para no mostrar el número.
        }
        const p = peor(paraMostrar(cuota.ventanas));
        if (p !== null) {
          proyeccion = proyectar(
            muestras(perfil.nombre, claveBarra(p.clave, p.alcance), origenDe(p, cuota)),
            p.porcentaje,
            p.reinicia,
          );
        }
      }

      // En modo breve no se tocan las transcripciones: son 128 archivos y un
      // segundo entero, y una statusline se dibuja todo el tiempo.
      if (o.breve) {
        return {
          producto: 'claude',
          localMedido: false,
          credencialVencida: cred.vencida,
          perfil,
          perfiles,
          veredicto,
          cuota,
          notaRefresco,
          proyeccion,
          archivos: 0,
          requests: 0,
          tokens: 0,
          tokensVentana: 0,
          porModelo: [],
          // Sí se mide incluso en --breve: es barato (un stat por transcripción,
          // sin parsear) y es justo lo que la barra necesita para decidir a qué
          // cuenta le pregunta la cuota.
          ultimoUso: ultimaActividad(perfiles),
        };
      }

      // Las dos ventanas en una sola pasada: ver consumoEnVentanas().
      const [c, v] = consumoEnVentanas(perfiles, [desde, desdeVentana]) as [Consumo, Consumo];

      return {
        producto: 'claude',
        localMedido: true,
        credencialVencida: cred.vencida,
        perfil,
        perfiles,
        veredicto,
        cuota,
        notaRefresco,
        proyeccion,
        archivos: transcripciones(perfiles).length,
        requests: c.requests,
        tokens: totalTokens(c),
        tokensVentana: totalTokens(v),
        porModelo: [...c.porModelo].sort((a, b) => b[1] - a[1]).slice(0, 3),
        // La misma fuente que en --breve, a propósito: un solo campo con un
        // solo significado. `c.ultimo` diría casi lo mismo pero sólo existe
        // cuando se parsearon las transcripciones, y entonces el valor
        // cambiaría de origen según la bandera.
        ultimoUso: ultimaActividad(perfiles),
      };
    }),
  );

  const codex = o.codex ? await filaCodex(o) : null;
  const antigravity = o.antigravity ? filaAntigravity(o) : null;
  const todas = [
    ...claude,
    ...(codex === null ? [] : [codex]),
    ...(antigravity === null ? [] : [antigravity]),
    ...(await filasOpencode(o)),
  ];
  // Descubrir todo y mostrar todo no son lo mismo: lo primero es la misión,
  // lo segundo es una preferencia.
  const cfg = configEfectiva();
  const { filas: visibles, nota } = seleccionar(todas, cfg);
  if (nota !== null && !o.json && !o.breve) console.error(tenue(`  (${nota} · ${RUTA_CONFIG})`));
  // El nombre de la fila es el de un perfil que se ve: quien escondió `main` y
  // dejó `work` tiene que encontrar `work`.
  const filas = visibles.map((f): FilaPerfil => {
    const perfil = f.perfiles?.find((p) => seVe(cfg, p.nombre));
    return perfil === undefined ? f : { ...f, perfil };
  });
  // Y acá, lo último: las dormidas al fondo. Ordenar es del núcleo y no de cada
  // pantalla — ninguno de los seis renderers ordena perfiles, así que con esto
  // alcanza para que el orden sea el mismo en todos.
  return ordenarPorRelevancia(filas, (f) => relevanciaDe(f, o));
}

/** Los nombres de los perfiles de una fila, con el que la nombra adelante. */
function nombresDe(f: FilaPerfil): string[] {
  const otros = (f.perfiles ?? []).map((p) => p.nombre).filter((n) => n !== f.perfil.nombre);
  return [f.perfil.nombre, ...otros];
}

/** `.claude + .claude-work`: cómo se llama en la tabla una cuenta con dos perfiles. */
const etiquetaDe = (f: FilaPerfil): string => nombresDe(f).join(' + ');

/**
 * Lo que se dice cuando varios perfiles están en la misma cuenta. null si es uno.
 *
 * Se juntan en una fila y se DICE: que dos perfiles compartan cuota puede ser a
 * propósito o un `/login` que quedó en la cuenta equivocada, y si la segunda
 * tarjeta desapareciera callada no habría cómo enterarse.
 */
function compartidaDe(f: FilaPerfil): { perfiles: readonly Perfil[]; nombre: string; frase: string } | null {
  const perfiles = f.perfiles ?? [];
  if (perfiles.length < 2) return null;
  const nombre = nombresDe(f).map(nombreCorto).join(' + ');
  return {
    perfiles,
    nombre,
    frase: tr(`misma cuenta en ${perfiles.length} perfiles: ${nombre}`, `same account in ${perfiles.length} profiles: ${nombre}`),
  };
}

/**
 * Dónde va esta fila: al frente o al fondo.
 *
 * Traduce lo que sabe una `FilaPerfil` a las señales que entiende el núcleo. La
 * traducción vive acá y no adentro de `relevancia()` para que el núcleo no
 * tenga que saber qué es un perfil de Claude ni una fila de Codex.
 */
function relevanciaDe(f: FilaPerfil, o: Opciones): Relevancia {
  return relevancia({
    plan: f.perfil.cuenta?.plan ?? null,
    ultimoUso: f.ultimoUso,
    // `localMedido` es la diferencia entre «cero» y «no lo medí», y el núcleo
    // trata esas dos cosas distinto a propósito.
    requests: f.localMedido ? f.requests : null,
    ventanaDias: f.localMedido ? o.dias : null,
    credencialVencida: f.credencialVencida,
  });
}

/** La config del archivo, con --solo / --ocultar pisándola. */
function configEfectiva(): Config {
  const base = leerConfigUsuario();
  const arg = (n: string): string[] | null => {
    const a = process.argv.find((x) => x.startsWith(`--${n}=`));
    return a === undefined ? null : a.slice(n.length + 3).split(',').filter((x) => x !== '');
  };
  const solo = arg('solo');
  const ocultar = arg('ocultar');
  return {
    mostrar: solo ?? base.mostrar,
    ocultar: ocultar ?? base.ocultar,
    apariencia: base.apariencia ?? 'basica',
  };
}

const colorPct = (p: number): ((t: string) => string) => (p >= 90 ? rojo : p >= 70 ? amarillo : verde);

/**
 * «cache · hace 25m». Que la edad viaje pegada al número es la mitad del punto.
 *
 * La edad sale de `medidoEn` y de nada más. Acá decía `endpoint · ahora` fijo
 * para todo lo que tuviera `origen: 'endpoint'`, y eso era falso desde que
 * existe `endpointEnCache()`: una lectura del endpoint **guardada** conserva su
 * origen y se muestra con su `medidoEn` viejo, así que un número de hace tres
 * días se anunciaba como de recién. Se veía poco mientras las filas de Claude
 * tenían además el cache de `.claude.json` para ganarle; las de opencode no
 * tienen otra fuente, y ahí quedó a la vista.
 *
 * Un número viejo presentado como actual es la misma mentira que el silencio,
 * que es la frase con la que arranca `cache-cuota.ts`.
 */
function sello(r: Extract<ResultadoCuota, { estado: 'ok' }>): string {
  const edadMs = Date.now() - r.medidoEn.getTime();
  // Menos de un minuto es «ahora» y no «hace 3s»: el segundero no le sirve a
  // nadie y hace que la pantalla parezca cambiar cuando no cambió nada.
  const texto = edadMs < 60_000
    ? tr(`${r.origen} · ahora`, `${r.origen} · now`)
    : tr(`${r.origen} · hace ${duracion(edadMs)}`, `${r.origen} · ${duracion(edadMs)} ago`);
  // Seis horas es más que cualquier ventana de 5 h: a esa altura el número
  // puede describir una ventana que ya se reinició.
  return edadMs > 6 * 3600_000 ? amarillo(`${texto} — ${tr('viejo', 'stale')}`) : tenue(texto);
}

function pintarVentana(v: VentanaCuota, marca: boolean, ancho = 24): void {
  const pct = `${v.porcentaje.toFixed(0)}%`.padStart(4);
  // Una ventana cuyo reinicio ya pasó lleva un número de la ventana ANTERIOR:
  // el 13 % de una sesión que cerró anteayer no dice nada de la de hoy. No se
  // inventa un 0 % (ver `vencida()` en tipos.ts), pero tampoco se pinta como
  // vigente: barra y cifra van en tenue, sin color de nivel ni aviso de
  // severidad, y el pie dice «reinició hace» en vez de «reinicia en vencido».
  const vencida = vencidaVentana(v);
  const resta = v.reinicia ? tenue(` ${reinicio(v.reinicia.getTime() - Date.now())}`) : '';
  // La edad propia de una barra más vieja que el resto de su cuenta.
  const leida = v.medidaEn === undefined ? '' : duracion(Date.now() - v.medidaEn.getTime());
  const edad = v.medidaEn === undefined ? '' : tenue(tr(` · leída hace ${leida}`, ` · read ${leida} ago`));
  const aviso = !vencida && v.severidad !== 'normal' ? ` ${amarillo(v.severidad)}` : '';
  const flecha = marca ? negrita('▸ ') : '  ';
  const medidor = vencida
    ? `${tenue(barraSinColor(v.porcentaje / 100))} ${tenue(pct)}`
    : `${barra(v.porcentaje / 100)} ${colorPct(v.porcentaje)(pct)}`;
  console.log(`  ${relleno('', 17)}${flecha}${relleno(nombreVentana(v), ancho)} ${medidor}${aviso}${resta}${edad}`);
}

/**
 * Hacia dónde va. La frase de 'sin-datos' importa tanto como la proyección:
 * es la diferencia entre «no vas a chocarte» y «todavía no sé si te vas a
 * chocar», y confundirlas es exactamente el error que esta herramienta evita.
 */
function fraseProyeccion(p: Proyeccion): string {
  switch (p.estado) {
    case 'sube': {
      const falta = duracion(p.techo.getTime() - Date.now());
      const cuando = tr(`${p.ritmo.toFixed(1)} pts/h · 100 % en ${falta}`, `${p.ritmo.toFixed(1)} pts/h · 100 % in ${falta}`);
      return p.chocas
        ? rojo(tr(`${cuando} — antes del reinicio`, `${cuando} — before the reset`))
        : tenue(tr(`${cuando} — después del reinicio`, `${cuando} — after the reset`));
    }
    case 'plano':
      return tenue(tr(`no sube (${p.muestras} lecturas)`, `not rising (${p.muestras} readings)`));
    case 'sin-datos':
      return tenue(tr(`todavía no sé el ritmo: ${p.motivo}`, `not known yet: ${p.motivo}`));
  }
}

function pintar(filas: readonly FilaPerfil[], o: Opciones): void {
  console.log(negrita(`\nqm · ${process.platform} · ${tr('consumo de', 'usage over')} ${o.dias}d\n`));

  // Las dormidas van en un renglón cada una, al pie. Enteras ocupaban cinco
  // renglones por cuenta para decir «no hay nada acá»: en la máquina donde se
  // escribió esto eran tres de seis cuentas y quince de treinta y cinco
  // renglones. Siguen diciendo POR QUÉ están dormidas —eso no se esconde nunca—
  // y si todas lo están, se muestran enteras: una tabla vacía no es más clara.
  const hayDespiertas = filas.some((f) => !relevanciaDe(f, o).dormida);
  const plegadas: FilaPerfil[] = [];

  for (const f of filas) {
    if (!o.todas && hayDespiertas && relevanciaDe(f, o).dormida) {
      plegadas.push(f);
      continue;
    }
    const cuenta = f.perfil.cuenta?.email ?? tr('sin cuenta', 'no account');
    const nombrePlan = planParaMostrar(f.perfil.cuenta);
    const plan = nombrePlan ? tenue(` · ${nombrePlan}`) : '';
    const colorCred = f.producto === 'codex'
      ? tenue
      : f.veredicto.startsWith(tr('vigente', 'valid'))
        ? verde
        : f.veredicto === tr('vencida', 'expired')
          ? amarillo
          : rojo;
    console.log(`  ${negrita(relleno(etiquetaDe(f), 18))} ${relleno(cuenta, 30)}${plan}`);
    const juntos = f.perfiles?.length ?? 1;
    if (juntos > 1) {
      console.log(`  ${relleno('', 18)} ${amarillo(tr(
        `misma cuenta en ${juntos} perfiles: comparten esta cuota`,
        `same account in ${juntos} profiles: they share this quota`,
      ))}`);
    }
    console.log(`  ${relleno('', 18)} ${tenue(tr('credencial: ', 'credential: '))}${colorCred(f.veredicto)}`);

    if (f.cuota.estado === 'ok') {
      const mostrar = paraMostrar(f.cuota.ventanas);
      const p = peor(mostrar);
      console.log(`  ${relleno('', 18)} ${sello(f.cuota)}`);
      // La columna crece con el nombre más largo: «otro límite (…)» no entra en
      // 24 y correr un solo medidor rompe la lectura de la tabla entera.
      const ancho = Math.max(24, ...mostrar.map((v) => nombreVentana(v).length + 1));
      for (const v of mostrar) pintarVentana(v, p !== null && v.clave === p.clave, ancho);
    } else {
      // Sin número de cuota, una frase. Nunca un renglón en blanco.
      console.log(`  ${relleno('', 18)} ${tenue(`${tr('cuota', 'quota')}: ${frase(f.cuota, f.perfil.directorio)}`)}`);
    }
    if (f.proyeccion !== null) {
      console.log(`  ${relleno('', 18)} ${tenue(tr('ritmo: ', 'pace: '))}${fraseProyeccion(f.proyeccion)}`);
    }
    // El ritmo dice hacia dónde vas; el presupuesto, a cuánto tenés que ir.
    if (f.cuota.estado === 'ok') {
      const pre = presupuestoDiario(f.cuota.ventanas, Date.now(), historialDe(f.cuota, f.perfil.nombre));
      console.log(
        `  ${relleno('', 18)} ${tenue(tr('presupuesto: ', 'budget: '))}` +
          (pre.estado === 'ok'
            ? `${frasePresupuesto(pre)}${tenue(` · ${nombreVentana(pre.ventana)}`)}`
            : tenue(pre.motivo)),
      );
    }
    if (f.notaRefresco !== null) {
      console.log(`  ${relleno('', 18)} ${tenue(`${tr('--refrescar no sirvió', "--refrescar didn't help")}: ${f.notaRefresco}`)}`);
    }

    if (f.localMedido) {
      console.log(
        `  ${relleno('', 18)} ${tenue(tr(
          `local: ${tokens(f.tokens)} en ${o.dias}d · ${tokens(f.tokensVentana)} en ${o.ventanaH}h · ${f.requests} requests`,
          `local: ${tokens(f.tokens)} in ${o.dias}d · ${tokens(f.tokensVentana)} in ${o.ventanaH}h · ${f.requests} requests`,
        ))}`,
      );
    }
    // Por qué esta cuenta quedó al fondo. Una cuenta que baja de lugar sin
    // decir por qué es una decisión invisible, y una decisión invisible es
    // indistinguible de un bug.
    const rel = relevanciaDe(f, o);
    if (rel.dormida) {
      console.log(`  ${relleno('', 18)} ${tenue(tr(
        `dormida: ${rel.porque.join(' · ')} — no encabeza`,
        `dormant: ${rel.porque.join(' · ')} — not ranked first`,
      ))}`);
    }
    console.log();
  }

  if (plegadas.length > 0) {
    console.log(`  ${tenue(tr('dormidas · `qm --todas` las muestra enteras', 'dormant · `qm --todas` shows them in full'))}`);
    const anchoNombre = Math.max(18, ...plegadas.map((f) => etiquetaDe(f).length + 1));
    for (const f of plegadas) {
      console.log(`    ${relleno(etiquetaDe(f), anchoNombre)} ${tenue(relevanciaDe(f, o).porque.join(' · '))}`);
    }
    console.log();
  }

  // El renglón que sirve cuando no querés leer la tabla entera.
  // Quién encabeza NO es «el porcentaje más alto»: una cuenta dormida en 100 %
  // ganaría siempre, porque 100 es el máximo. La regla está en el núcleo y la
  // comparten las seis pantallas.
  const lider = elQueFrena(filas, (f) => frenaDe(f)?.porcentaje ?? null, (f) => relevanciaDe(f, o).dormida);
  const top = lider === null ? undefined : { f: lider, v: frenaDe(lider)! };
  if (top) {
    console.log(
      `  ${negrita(tr('lo primero que te frena:', 'first to stop you:'))} ${etiquetaDe(top.f)} · ${nombreVentana(top.v)} ${colorPct(top.v.porcentaje)(`${top.v.porcentaje.toFixed(0)}%`)}` +
        (top.v.reinicia ? tenue(` · ${reinicio(top.v.reinicia.getTime() - Date.now())}`) : ''),
    );
    console.log();
  }
}

/**
 * Los artefactos que se comitean no llevan direcciones de mail ni la ruta de
 * casa de nadie. En la terminal se muestran enteros: es la máquina del dueño.
 */
function redactar(o: Opciones, texto: string | null): string | null {
  if (!o.redactado || texto === null) return texto;
  const arroba = texto.lastIndexOf('@');
  if (arroba >= 0 && !texto.includes('/')) return `***${texto.slice(arroba)}`;
  return texto.replace(homedir(), '~');
}

/** `.claude-teams` → `teams`; el por defecto → `main`. Para que entre en una línea. */
function nombreCorto(n: string): string {
  const sin = n.replace(/^\.claude-?/, '');
  return sin.length === 0 ? 'main' : sin;
}

/**
 * Un renglón, pensado para una statusline: sólo la barra que más apremia de
 * cada perfil que tenga número. Los perfiles sin cuota no se listan — en una
 * línea de 80 columnas, decir «no sé» de tres perfiles tapa el que sí sabés.
 */
/**
 * Lo que va antes de la cuota en `--statusline`: el contexto y el cache del
 * prompt de la sesión que dibuja. Los dos deciden cuánto cuesta el PRÓXIMO
 * prompt, que es lo único que todavía se puede cambiar.
 *
 * Los umbrales salen de `qm --desglose` sobre una semana real: los prompts de
 * 400k o más fueron el 35 % del costo ponderado con el 16 % de los requests, y
 * reconstruir cache después de una pausa, otro 10 %.
 */
function segmentosDeSesion(entrada: unknown, ahora = Date.now()): string[] {
  const s = sesionDeStatusline(entrada);
  const partes: string[] = [];
  if (s.contexto !== null) {
    const texto = `ctx ${Math.round(s.contexto / 1000)}k`;
    partes.push(s.contexto >= 400_000 ? amarillo(texto) : tenue(texto));
  }
  if (s.cache !== null) {
    const quedan = s.cache.venceEn === null ? 0 : s.cache.venceEn.getTime() - ahora;
    if (s.cache.caliente && quedan >= 60_000) {
      const min = Math.floor(quedan / 60_000);
      partes.push(tenue(tr(`caché ${min}m`, `cache ${min}m`)));
    } else if (s.cache.venceEn !== null || s.cache.recachear !== null) {
      // Fría: el próximo prompt reescribe el contexto entero. Decir cuánto es
      // lo que convierte el aviso en una decisión (¿/clear o seguir?).
      const cuanto = s.cache.recachear === null ? '' : ` (+${Math.round(s.cache.recachear / 1000)}k)`;
      partes.push(amarillo(tr(`caché fría${cuanto}`, `cold cache${cuanto}`)));
    }
  }
  return partes;
}

function pintarBreve(filas: readonly FilaPerfil[], o: Opciones, prefijo: readonly string[] = []): void {
  const partes: string[] = [];
  for (const f of filas) {
    if (f.cuota.estado !== 'ok') continue;
    // Una barra sin nombre (en la cuenta Ultra, `iguana_necktie`) no entra en
    // el renglón mientras no frene: de un vistazo se lee la semanal, que es la
    // que se entiende, y un número que nadie sabe qué mide la tapaba. Desde el
    // umbral de `--aviso` (90 %) sí entra, con su nombre: ahí es la que te para.
    const todas = paraMostrar(f.cuota.ventanas);
    const aLaVista = todas.filter((w) => !sinNombre(w) || w.porcentaje >= UMBRAL_POR_DEFECTO);
    const v = peor(aLaVista.length > 0 ? aLaVista : todas);
    if (v === null) continue;
    const viejo = Date.now() - (v.medidaEn ?? f.cuota.medidoEn).getTime() > 6 * 3600_000 ? '~' : '';
    // El «!» ya no es sólo severidad: también avisa que a este ritmo tocás el
    // techo antes de que la ventana se reinicie, que es lo que duele.
    const chocas = f.proyeccion?.estado === 'sube' && f.proyeccion.chocas;
    // Una cuenta dormida no lleva «!». El signo existe para avisarte de algo
    // que te va a frenar, y una cuenta que nadie usa no te frena: en una
    // statusline de una línea, ese «!» es ruido permanente.
    const aviso = !relevanciaDe(f, o).dormida && (v.severidad !== 'normal' || chocas) ? '!' : '';
    // Dos números, dos preguntas: la sesión dice si podés seguir AHORA, y la
    // barra que frena antes dice si llegás al final de la ventana larga. Una
    // sola de las dos deja media respuesta.
    const sesion = paraMostrar(f.cuota.ventanas).find((w) => w.grupo === 'session' || w.clave === 'session');
    // Una ventana que ya se reinició no tiene número: el guardado es de la
    // anterior y el real no está en esta máquina. En una statusline eso es «?»
    // y no un 13 % que parece de ahora — el «~» ya dice que la lectura es
    // vieja, pero un número viejo de una ventana abierta y uno de una ventana
    // cerrada son cosas distintas, y sólo el segundo se sabe inútil.
    const cifraDe = (w: VentanaCuota): string => (vencidaVentana(w) ? '?' : w.porcentaje.toFixed(0));
    const cifra =
      sesion === undefined || sesion.clave === v.clave
        ? `${cifraDe(v)}%`
        : `${cifraDe(sesion)}/${cifraDe(v)}%`;
    // Qué barra es, cuando no es la que uno supone: una de un modelo
    // («main 75% Fable»), o una sin nombre que ya pasó el umbral. Sin nombrarla
    // parece una semanal equivocada y no hay cómo ir a buscarla a la tabla. La
    // sesión y la semanal general van sin nombre: son las que se esperan.
    const cual = v.alcance ?? (sinNombre(v) ? v.clave : null);
    partes.push(
      `${nombresDe(f).map(nombreCorto).join('+')} ${colorPct(v.porcentaje)(`${viejo}${cifra}${aviso}`)}${cual === null ? '' : ` ${tenue(cual)}`}`,
    );
  }
  const todo = [...prefijo, ...(partes.length === 0 ? [tr('sin cuota en cache', 'no quota in cache')] : partes)];
  console.log(todo.join(tenue(' · ')));
}

/** Las muestras recientes de la barra que frena, ya recortadas a la ventana de ajuste. */
function historiaDe(f: FilaPerfil): { t: number; porcentaje: number }[] {
  if (f.cuota.estado !== 'ok') return [];
  const v = peor(paraMostrar(f.cuota.ventanas));
  if (v === null) return [];
  const ahora = Date.now();
  return muestras(f.perfil.nombre, claveBarra(v.clave, v.alcance), origenDe(v, f.cuota))
    .filter((m) => ahora - m.t <= VENTANA_AJUSTE_MS && m.t <= ahora)
    .sort((a, b) => a.t - b.t)
    .map((m) => ({ t: m.t, porcentaje: m.porcentaje }));
}

function ventanaJson(v: VentanaCuota): Record<string, unknown> {
  return {
    clave: v.clave,
    alcance: v.alcance,
    grupo: v.grupo,
    porcentaje: v.porcentaje,
    severidad: v.severidad,
    activa: v.activa,
    reinicia: v.reinicia?.toISOString() ?? null,
    // null es «la misma que la cuenta». Sólo trae fecha la barra que vino de
    // una lectura anterior a la que dice `medidoEn` de la cuota.
    medidoEn: v.medidaEn?.toISOString() ?? null,
    nombre: nombreVentana(v),
    preocupa: esPreocupante(v),
    // Campo agregado, no reemplazo: `porcentaje` sigue siendo el último número
    // leído. `vencida` dice que ese número es de una ventana que ya cerró, así
    // que quien dibuje sabe que no puede presentarlo como actual.
    vencida: vencidaVentana(v),
  };
}

const ventanaJson0 = (v: VentanaCuota | null): Record<string, unknown> | null =>
  v === null ? null : ventanaJson(v);

/**
 * El presupuesto diario, masticado igual que `frena` y `semanal`: qué ventana se
 * repartió, cuánto por día y cuánto queda de hoy. Los que dibujan no dividen
 * nada — la cuenta, incluido CUÁL ventana se reparte, vive en el núcleo.
 */
/**
 * Las muestras históricas de la barra larga de esta cuenta, que es la que el
 * presupuesto reparte. Sin esto `gastadoHoy` es siempre null y la frase cae al
 * modo «reparto por hora».
 */
function historialDe(cuota: ResultadoCuota, perfil: string): { t: number; porcentaje: number }[] {
  if (cuota.estado !== 'ok') return [];
  const larga = semanal(cuota.ventanas);
  if (larga === null) return [];
  return muestras(perfil, claveBarra(larga.clave, larga.alcance), origenDe(larga, cuota));
}

function presupuestoJson(cuota: ResultadoCuota, perfil: string): Record<string, unknown> {
  if (cuota.estado !== 'ok') {
    return { estado: 'sin-datos', motivo: tr('esta cuenta no tiene número de cuota', 'this account has no quota number') };
  }
  const p: Presupuesto = presupuestoDiario(cuota.ventanas, Date.now(), historialDe(cuota, perfil));
  if (p.estado !== 'ok') return { estado: 'sin-datos', motivo: p.motivo };
  const un = (n: number): number => Number(n.toFixed(1));
  return {
    estado: 'ok',
    barra: nombreVentana(p.ventana),
    clave: p.ventana.clave,
    alcance: p.ventana.alcance,
    porDia: un(p.porDia),
    // El presupuesto de HOY, fijado al arrancar la medición, y lo que queda de
    // él. Los que dibujan leen estos dos: restarle lo gastado a `porDia`, que
    // ya lo tiene adentro, contaba cada punto dos veces.
    porDiaHoy: un(p.porDiaHoy),
    restanteMedido: p.restanteMedido === null ? null : un(p.restanteMedido),
    quedaHoy: un(p.quedaHoy),
    // Lo que subió la barra desde la medianoche, y lo que queda del día
    // descontándolo. `null` es «el historial no cubre el día», no «cero».
    gastadoHoy: p.gastadoHoy === null ? null : un(p.gastadoHoy),
    restanteHoy: p.restanteHoy === null ? null : un(p.restanteHoy),
    // Lo mismo, pero sin exigir que el día esté cubierto: `medidoDesde` dice
    // desde qué instante vale. Es lo que dibujan los medidores diarios de las
    // bandejas, que en una máquina que se apaga de noche no tendrían nada que
    // dibujar si el único número fuera el del día completo.
    gastadoMedido: p.gastadoMedido === null ? null : un(p.gastadoMedido),
    medidoDesde: p.medidoDesde === null ? null : new Date(p.medidoDesde).toISOString(),
    cubreElDia: p.cubreElDia,
    restante: un(p.restante),
    horasHoy: un(p.horasHoy),
    horasRestantes: un(p.horasRestantes),
  };
}

/**
 * La versión del CONTRATO de `qm --json`, que no es la del paquete.
 *
 * Sube cuando un campo cambia de significado o desaparece; agregar un campo
 * nuevo no la mueve. Existe porque este JSON dejó de ser nuestro: lo leen las
 * cuatro superficies del repo, la statusline, el módulo de waybar y cualquiera
 * que escriba la suya. Sin un número, la única forma que tiene un consumidor de
 * enterarse de que cambió algo es que se le rompa la pantalla — que es
 * exactamente el silencio que este repo no acepta.
 *
 * Documentado en docs/esquema-json.md.
 */
const ESQUEMA_JSON = 1;

function comoJson(filas: readonly FilaPerfil[], o: Opciones): unknown {
  return {
    esquema: ESQUEMA_JSON,
    version: VERSION,
    generado: new Date().toISOString(),
    plataforma: process.platform,
    ventanaDias: o.dias,
    // Cómo quiere ver el panel el usuario. Lo usa el indicador de GNOME para
    // elegir la vista; las demás superficies lo pueden ignorar.
    apariencia: configEfectiva().apariencia ?? 'basica',
    // En qué idioma vienen las frases de este JSON, ya resuelto: un panel que
    // tiene rótulos propios los dibuja en este idioma y no decide nada.
    idioma: idioma(),
    // QUIÉN ENCABEZA, ya resuelto.
    //
    // Antes no estaba, y la consecuencia era medible: la elección del perfil
    // que encabeza estaba escrita SEIS veces —terminal, GNOME, macOS, Windows,
    // tablero y waybar— y las seis decían «el `frena` con el porcentaje más
    // alto». Seis copias son seis respuestas el día que alguien cambia el
    // criterio, que es exactamente lo que pasó: bajar las cuentas dormidas
    // habría arreglado una pantalla y dejado las otras cinco como estaban.
    //
    // Es el mismo argumento que dejó escrito `frena` adentro de cada cuota, una
    // vuelta más arriba: el CLI resuelve, los renderers dibujan.
    frenaPrimero: ((): unknown => {
      const lider = elQueFrena(filas, (f) => frenaDe(f)?.porcentaje ?? null, (f) => relevanciaDe(f, o).dormida);
      if (lider === null) return null;
      return {
        perfil: lider.perfil.nombre,
        producto: lider.producto,
        ventana: ventanaJson0(frenaDe(lider)),
        // true cuando NO quedaba ninguna despierta: el encabezado es lo único
        // que había, y quien dibuja puede decirlo en vez de afirmarlo a secas.
        dormida: relevanciaDe(lider, o).dormida,
      };
    })(),
    perfiles: filas.map((f) => ({
      producto: f.producto,
      perfil: f.perfil.nombre,
      directorio: redactar(o, f.perfil.directorio),
      cuenta: redactar(o, f.perfil.cuenta?.email ?? null),
      // Los demás perfiles logueados en esta misma cuenta, con la frase hecha.
      // null en el caso normal, que es un perfil por cuenta.
      compartida: ((): unknown => {
        const c = compartidaDe(f);
        return c === null ? null : {
          perfiles: c.perfiles.map((p) => ({ perfil: p.nombre, directorio: redactar(o, p.directorio) })),
          nombre: c.nombre,
          frase: c.frase,
        };
      })(),
      // `plan` es el identificador de siempre (`claude_max`, `team_tier_1`) y
      // no cambia de significado; `planNombre` es lo que se dibuja: «Ultra ·
      // 20x». Campo nuevo y no `plan` reescrito, para no mover `esquema`.
      plan: f.perfil.cuenta?.plan ?? null,
      planNombre: planParaMostrar(f.perfil.cuenta),
      credencial: f.veredicto,
      cuota:
        f.cuota.estado === 'ok'
          ? {
              estado: 'ok',
              origen: f.cuota.origen,
              medidoEn: f.cuota.medidoEn.toISOString(),
              edadSegundos: Math.round((Date.now() - f.cuota.medidoEn.getTime()) / 1000),
              ventanas: f.cuota.ventanas.map(ventanaJson),
              // Las respuestas ya masticadas. Existen para que los que dibujan
              // NO reimplementen las reglas: `peor()` y `paraMostrar()` llegaron
              // a estar copiadas en Python, JavaScript y Swift, y una regla
              // copiada tres veces vale distinto en cada pantalla en cuanto
              // alguien toca el núcleo.
              mostrar: paraMostrar(f.cuota.ventanas).map(ventanaJson),
              frena: ventanaJson0(peor(paraMostrar(f.cuota.ventanas))),
              sesion: ventanaJson0(sesion(paraMostrar(f.cuota.ventanas))),
              semanal: ventanaJson0(semanal(paraMostrar(f.cuota.ventanas))),
              barraAlternativa: f.producto === 'claude' ? ventanaJson0(alternativaDeLaBarra(f.cuota.ventanas)) : null,
              // La serie de la barra que frena, para que se pueda DIBUJAR el
              // ritmo en vez de sólo afirmarlo. «100 % en 21m» pide creerle a
              // un número sin nada atrás; la curva se mira y se entiende sola,
              // y además muestra las mesetas, que es cuando la recta no aplica.
              historia: historiaDe(f),
            }
          : {
              estado: f.cuota.estado,
              frase: redactar(o, frase(f.cuota, f.perfil.directorio)),
            },
      proyeccion:
        f.proyeccion === null
          ? null
          : f.proyeccion.estado === 'sube'
            ? {
                estado: 'sube',
                ritmoPuntosPorHora: Number(f.proyeccion.ritmo.toFixed(3)),
                techo: f.proyeccion.techo.toISOString(),
                chocasAntesDelReinicio: f.proyeccion.chocas,
                muestras: f.proyeccion.muestras,
              }
            : f.proyeccion.estado === 'plano'
              ? { estado: 'plano', muestras: f.proyeccion.muestras }
              : { estado: 'sin-datos', motivo: f.proyeccion.motivo },
      // Cuánto se puede gastar por día para que la ventana larga llegue entera
      // al reinicio, y cuánto de eso queda hoy. Va al lado de la proyección
      // porque contesta la otra mitad de la misma pregunta: el ritmo dice hacia
      // dónde vas, el presupuesto a cuánto tendrías que ir.
      presupuesto: presupuestoJson(f.cuota, f.perfil.nombre),
      // Cuándo se usó esta cuenta por última vez.
      //
      // Va AL LADO de `local` y no adentro, a propósito. `local` se anula
      // entero en --breve y está bien que así sea: son cuentas de consumo que
      // ahí no se midieron, e informar 0 sería decir «no consumiste nada»
      // cuando lo que pasa es «no lo medí».
      //
      // Esto es otra clase de hecho —cuándo, no cuánto— y se mide distinto: un
      // stat por transcripción, sin parsear nada. Así que existe en los dos
      // modos, que es lo que hace falta: el consumidor es el sondeo de la
      // barra, y el sondeo corre --breve. Adentro de `local` el campo estaba
      // escrito pero nunca llegaba a quien lo necesitaba.
      ultimoUso: f.ultimoUso?.toISOString() ?? null,
      // Dónde va esta cuenta en la lista, y por qué. `porque` es prosa para
      // mostrar al lado; no se parsea, igual que `frase`.
      relevancia: relevanciaDe(f, o),
      // En --breve no se leyeron las transcripciones. Informar 0 sería decir
      // "no consumiste nada" cuando lo que pasa es "no lo medí".
      local: o.breve || !f.localMedido
        ? null
        : {
            tokens: f.tokens,
            tokensVentana: f.tokensVentana,
            requests: f.requests,
            transcripciones: f.archivos,
            porModelo: Object.fromEntries(f.porModelo),
          },
    })),
  };
}

/** La ventana que frena en esta fila, ya resuelta. null si no hay número. */
function frenaDe(f: FilaPerfil): VentanaCuota | null {
  return f.cuota.estado === 'ok' ? peor(paraMostrar(f.cuota.ventanas)) : null;
}

/**
 * El porcentaje más alto que IMPORTA, para --umbral.
 *
 * Las dormidas no cuentan, y no es un detalle de presentación: `--esperar` usa
 * el mismo criterio y duerme hasta el reinicio de la barra más alta. Con una
 * cuenta free abandonada en 100 % que reinicia en quince días, `qm --esperar &&
 * codex ...` se quedaba esperando quince días para correr un comando que podía
 * correr ya. El umbral tiene que mirar lo que te frena de verdad.
 *
 * Si TODAS están dormidas se las mira igual: en ese caso son lo único que hay,
 * y devolver 0 sería afirmar que no hay ninguna barra alta.
 */
function maximo(filas: readonly FilaPerfil[], o: Opciones): number {
  const cuentan = filas.filter((f) => !relevanciaDe(f, o).dormida);
  const mirar = cuentan.length > 0 ? cuentan : filas;
  let m = 0;
  for (const f of mirar) {
    if (f.cuota.estado !== 'ok') continue;
    for (const v of f.cuota.ventanas) m = Math.max(m, v.porcentaje);
  }
  return m;
}

// --mejor y --aviso salen antes que todo: tienen sus propias banderas y, en
// --mejor, un `--` después del cual viene el comando de otro programa, que el
// parser de abajo rechazaría. Sólo cuenta lo que está antes del `--`.
{
  const antesDelCorte = ((c) => (c < 0 ? process.argv : process.argv.slice(0, c)))(process.argv.indexOf('--')).slice(2);
  if (antesDelCorte.includes('--mejor')) await salir(correrMejor(configEfectiva(), process.argv.slice(2)));
  if (antesDelCorte.includes('--aviso')) await salir(await correrAviso(configEfectiva(), process.argv.slice(2)));
}

// --apariencia: el único ajuste que `qm` escribe. Sale antes que el parser
// porque no mide nada: guarda, dice dónde, y termina.
{
  const a = process.argv.slice(2).find((x) => x === '--apariencia' || x.startsWith('--apariencia='));
  if (a !== undefined) {
    const valor = a.includes('=') ? a.slice('--apariencia='.length).trim().toLowerCase() : null;
    if (valor === null) {
      console.log(`${leerConfigUsuario().apariencia ?? 'basica'}  (${APARIENCIAS.join(' | ')})`);
      await salir(0);
    } else if (!esApariencia(valor)) {
      console.error(tr(
        `qm: no conozco la apariencia «${valor}». Las que hay: ${APARIENCIAS.join(', ')}`,
        `qm: unknown look «${valor}». The ones there are: ${APARIENCIAS.join(', ')}`,
      ));
      await salir(2);
    } else {
      try {
        guardarApariencia(valor);
      } catch (e) {
        console.error(`qm: ${(e as Error).message}`);
        await salir(1);
      }
      console.log(tr(
        `apariencia: ${valor} · guardada en ${RUTA_CONFIG.split(homedir()).join('~')}\nEl panel de GNOME la toma en la próxima lectura; las otras superficies todavía no la usan.`,
        `look: ${valor} · saved in ${RUTA_CONFIG.split(homedir()).join('~')}\nThe GNOME panel picks it up on its next reading; the other surfaces don't use it yet.`,
      ));
      await salir(0);
    }
  }
}

// --fijar-idioma: igual que --apariencia, guarda y termina. Sin valor dice cuál hay.
{
  const a = process.argv.slice(2).find((x) => x === '--fijar-idioma' || x.startsWith('--fijar-idioma='));
  if (a !== undefined) {
    const valor = a.includes('=') ? a.slice('--fijar-idioma='.length).trim().toLowerCase() : null;
    if (valor === null) {
      console.log(`${leerConfigUsuario().idioma ?? 'auto'}  (es | en | auto)`);
      await salir(0);
    } else if (valor !== 'es' && valor !== 'en' && valor !== 'auto') {
      console.error(tr(
        `qm: no conozco el idioma «${valor}». Los que hay: es, en, auto`,
        `qm: unknown language «${valor}». The ones there are: es, en, auto`,
      ));
      await salir(2);
    } else {
      try {
        guardarIdioma(valor);
      } catch (e) {
        console.error(`qm: ${(e as Error).message}`);
        await salir(1);
      }
      if (valor !== 'auto') process.env['QM_IDIOMA'] = valor;
      else delete process.env['QM_IDIOMA'];
      console.log(tr(
        `idioma: ${valor} · guardado en ${RUTA_CONFIG.split(homedir()).join('~')}\nLo toman la terminal y waybar desde la próxima lectura.`,
        `language: ${valor} · saved in ${RUTA_CONFIG.split(homedir()).join('~')}\nThe terminal and waybar pick it up on their next reading.`,
      ));
      await salir(0);
    }
  }
}

// --diagnostico sale primero: tiene que contestar incluso cuando lo demás está
// roto. Es lo único que se le pide a alguien que reporta un bug.
if (process.argv.includes('--diagnostico')) {
  const sinRed = process.argv.includes('--sin-red') || process.argv.includes('--offline');
  process.stdout.write(await diagnostico(VERSION, process.platform, sinRed ? { red: null } : {}));
  await salir(0);
}

// --calentar sale antes que nada: es lo que corre el item de la barra en su
// sondeo, para que las lecturas rápidas (--breve) encuentren números frescos
// sin tener que hablar con nadie. Refresca las dos puntas —el endpoint de cada
// perfil de Claude y Codex— y no imprime nada.
if (process.argv.includes('--calentar') || process.argv.includes('--calentar-codex')) {
  const soloCodex = !process.argv.includes('--calentar');
  // --cuentas=a,b limita a quiénes se les pregunta. Cada cuenta que se salta
  // es un pedido menos a un endpoint que no es nuestro.
  const filtro = process.argv.find((a) => a.startsWith('--cuentas='));
  const cuentas = filtro === undefined ? null : new Set(filtro.slice('--cuentas='.length).split(','));
  let bien = false;
  // Por qué no se calentó cada cuenta que no se calentó. Va a stderr y no a
  // stdout: la barra manda su stderr al log, y un calentado roto que sale 1 sin
  // decir nada es un número viejo sin explicación.
  const fallas: string[] = [];
  if (!soloCodex) {
    // Por cuenta y no por perfil: dos perfiles en la misma cuenta son la misma
    // pregunta, y hacerla dos veces es la mitad del camino a un 429.
    for (const perfiles of agruparPorCuenta(descubrirPerfiles())) {
      if (cuentas !== null && !perfiles.some((p) => cuentaPedida(cuentas, p.nombre))) continue;
      // Una cuenta con lectura propia reciente no se vuelve a preguntar, y una
      // frenada por un 429 tampoco (ver src/core/pedir.ts). Ninguna de las dos
      // es una falla: la fresca ya tiene su número, la frenada lo tendrá.
      const guardada = endpointDeCuenta(perfiles);
      const decision = decidirConsulta({
        ultimaLectura: guardada?.estado === 'ok' ? guardada.medidoEn : null,
        reinicios: guardada?.estado === 'ok' ? guardada.ventanas.map((v) => v.reinicia) : [],
        frenadoHasta: frenoDeCuenta(perfiles),
      }, Date.now());
      if (!decision.consultar) {
        bien = true;
        if (decision.porque === 'frenada') {
          const a = decision.hasta.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
          fallas.push(`${perfiles.map((p) => p.nombre).join(' + ')}: ${tr(
            `el endpoint pidió esperar (HTTP 429): se vuelve a preguntar a las ${a}`,
            `the endpoint asked to wait (HTTP 429): asking again at ${a}`,
          )}`);
        }
        continue;
      }
      const { cuota: r, perfil } = await consultarCuotaDeCuenta(perfiles);
      if (r.estado === 'ok') {
        guardarEndpointDeCuenta(perfiles, r);
        bien = true;
      } else fallas.push(`${perfil.nombre}: ${frase(r, perfil.directorio)}`);
    }
  }
  // z.ai entra por el mismo lado que los perfiles de Claude: es la otra cuota
  // que sólo existe del otro lado del cable, y sin calentarla las pantallas
  // —que todas corren --breve— nunca verían su barra.
  for (const prov of soloCodex ? [] : ultimoUsoOpencode().keys()) {
    if (!PROVEEDORES_ZAI.has(prov)) continue;
    if (cuentas !== null && !cuentaPedida(cuentas, nombreOpencode(prov))) continue;
    const r = await consultarCuotaZai(prov);
    if (r.estado === 'ok') {
      guardarEndpoint(`opencode:${prov}`, r);
      bien = true;
    } else if (r.estado !== 'sin-credencial' && r.estado !== 'sin-suscripcion') {
      // Sin clave guardada no es una falla: es una cuenta de opencode que no
      // es de z.ai, o una que nunca se autenticó.
      fallas.push(`${nombreOpencode(prov)}: ${frase(r, prov)}`);
    }
  }

  const c = cuentas !== null && !cuentas.has('codex')
    ? { cuota: { estado: 'no-consultada' as const } }
    : await consultarCodex();
  // Sin Codex instalado, o con API key, no hay nada que calentar: no es una falla.
  if (c.cuota.estado !== 'ok' && c.cuota.estado !== 'no-consultada' &&
      c.cuota.estado !== 'sin-cache' && c.cuota.estado !== 'sin-suscripcion') {
    fallas.push(`codex: ${frase(c.cuota, 'codex')}`);
  }
  const codigo = c.cuota.estado === 'ok' || bien ? 0 : 1;
  if (codigo !== 0 && fallas.length === 0) fallas.push(tr('no hay ninguna cuenta a la que preguntarle', 'there is no account to ask'));
  for (const f of fallas) console.error(`calentar · ${f}`);
  await salir(codigo);
}

/**
 * `--esperar`: no volver hasta que se pueda trabajar.
 *
 * Es la otra mitad de `--umbral`. Ese contesta «¿estoy pasado?» y sirve para
 * abortar; este contesta «avisame cuándo pueda» y sirve para encadenar:
 *
 *     qm --esperar --cuenta=codex && codex exec "seguí donde quedaste"
 *
 * Duerme hasta el reinicio de la barra que frena —no hace polling ciego— con
 * un piso de 60 s, que es el mismo piso que tiene todo lo que sale a la red.
 */
if (process.argv.includes('--esperar')) {
  const arg = (n: string): string | null =>
    process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? null;
  const cuenta = arg('cuenta');
  const umbral = Number(arg('umbral') ?? 80);
  const opts = { ...(parsearArgs([]) as Opciones), breve: true };
  for (;;) {
    const filas = (await medir(opts)).filter((f) => cuenta === null || nombresDe(f).some((n) => n.includes(cuenta)));
    if (filas.length === 0) {
      console.error(cuenta === null
        ? tr('no hay ninguna cuenta', 'there are no accounts')
        : tr(`no encontré la cuenta "${cuenta}"`, `couldn't find the account "${cuenta}"`));
      await salir(2);
    }
    // Las dormidas no hacen esperar a nadie. Si `--cuenta=` dejó SÓLO dormidas,
    // se las mira igual: pediste esa cuenta y esperar por ella es lo que
    // pediste.
    const despiertas = filas.filter((f) => !relevanciaDe(f, opts).dormida);
    const cuentan = despiertas.length > 0 ? despiertas : filas;
    let peorPct = 0;
    let cuando: Date | null = null;
    for (const f of cuentan) {
      if (f.cuota.estado !== 'ok') continue;
      const v = peor(paraMostrar(f.cuota.ventanas));
      if (v === null) continue;
      if (v.porcentaje > peorPct) {
        peorPct = v.porcentaje;
        cuando = v.reinicia;
      }
    }
    if (peorPct < umbral) {
      console.log(tr(
        `libre: la barra que más apremia va ${peorPct} % (umbral ${umbral} %)`,
        `free: the most pressing bar is at ${peorPct} % (threshold ${umbral} %)`,
      ));
      await salir(0);
    }
    // Dormir hasta el reinicio, no sondear a ciegas.
    const faltan = cuando === null ? 60_000 : Math.max(60_000, cuando.getTime() - Date.now() + 5_000);
    console.error(
      tr(`${peorPct} % · esperando ${duracion(faltan)}`, `${peorPct} % · waiting ${duracion(faltan)}`) +
        (cuando === null ? '' : tr(` (reinicia ${cuando.toLocaleTimeString()})`, ` (resets ${cuando.toLocaleTimeString()})`)),
    );
    await new Promise((r) => setTimeout(r, faltan));
  }
}

/**
 * Sale cuando stdout y stderr ya escribieron todo.
 *
 * `process.exit()` no espera lo que quedó pendiente en un pipe. Linux le da a
 * cada pipe nuevo 64 KB, salvo cuando el usuario ya tiene demasiados abiertos
 * (`fs.pipe-user-pages-soft`): desde ahí cada pipe nuevo recibe dos páginas,
 * 8 KB. Node escribe esos 8 KB, encola el resto, y un `process.exit()` en la
 * línea siguiente lo tira. Medido el 2026-11-01 en una sesión con muchas
 * terminales y agentes abiertos: `qm --json | wc -c` daba 8192 de 16 629 bytes,
 * redirigido a un archivo salía entero, y el indicador de GNOME anotaba «qm no
 * devolvió JSON» varias veces por hora — un panel en blanco por un JSON cortado.
 *
 * Escribir un pedazo vacío y esperar su callback alcanza: un stream escribe en
 * orden, así que cuando vuelve ese callback ya salió todo lo anterior.
 */
async function salir(codigo: number): Promise<never> {
  const vaciar = (s: NodeJS.WriteStream): Promise<void> =>
    new Promise((listo) => {
      if (s.destroyed || !s.writable) listo();
      else s.write('', () => listo());
    });
  await Promise.all([vaciar(process.stdout), vaciar(process.stderr)]);
  process.exit(codigo);
}

const leidas = parsearArgs(process.argv.slice(2));
if (typeof leidas === 'string') {
  console.log(leidas);
  // La ayuda y la versión son respuestas, no errores: salen 0. Lo único que
  // sale 2 es una opción que no existe.
  await salir(leidas === ayuda() || leidas.startsWith('quartermaster ') ? 0 : 2);
}
// `salir()` no vuelve, pero TypeScript no estrecha el tipo después de un
// `await`: de acá para abajo `leidas` ya no puede ser el texto.
const opciones = leidas as Opciones;

// --desglose es otro informe, no otra forma de dibujar el mismo: no mira la
// cuota, así que sale antes de todo lo que la pide, y nunca toca la red.
if (opciones.desglose) {
  await salir(
    correrDesglose(
      { dias: opciones.dias, json: opciones.json, redactado: opciones.redactado, codex: opciones.codex, version: VERSION },
      configEfectiva(),
    ),
  );
}

// --statusline: lo que Claude Code mandó por stdin se guarda ANTES de medir,
// así este mismo renglón ya sale con la cuota de la última respuesta.
let entradaStatusline: unknown = null;
if (opciones.statusline) {
  const crudo = await leerStdin();
  if (crudo.trim() !== '') {
    try {
      entradaStatusline = JSON.parse(crudo);
      const cuenta = leerCuenta(directorioDeLaStatusline())?.id;
      guardarStatusline(perfilDeLaStatusline(), entradaStatusline, new Date(), cuenta);
    } catch {
      // Una entrada que no es JSON no es motivo para no dibujar la línea.
    }
  }
}

const unaVuelta = async (): Promise<number> => {
  const filas = await medir(opciones);
  if (filas.length === 0) {
    // --json es un contrato, y tiene que devolver JSON también cuando la
    // respuesta es «ninguna». Antes escupía una frase en castellano, así que
    // cualquier statusline o script que lo parseara se rompía justo en la
    // máquina donde todavía no hay nada instalado — que es la primera vez que
    // alguien lo corre.
    if (opciones.json) console.log(JSON.stringify(comoJson(filas, opciones), null, 2));
    else console.log(tr(
      'No se encontró ninguna cuenta de Claude Code ni de Codex en esta máquina.',
      'No Claude Code or Codex account found on this machine.',
    ));
    // Y no es un error: que no haya cuentas es una respuesta, no una falla.
    return 0;
  }
  if (opciones.json) console.log(JSON.stringify(comoJson(filas, opciones), null, 2));
  else if (opciones.breve) pintarBreve(filas, opciones, segmentosDeSesion(entradaStatusline));
  else pintar(filas, opciones);
  if (opciones.umbral !== null && maximo(filas, opciones) >= opciones.umbral) return 3;
  return 0;
};

if (opciones.watch === null) {
  const codigo = await unaVuelta();
  // Después de los números, nunca antes: la pregunta de la barra es para quien
  // acaba de instalar y corre `qm` a secas. Ver src/adapters/barra.ts.
  const modoNormal = !opciones.json && !opciones.breve && opciones.umbral === null;
  await ofrecerBarra(fileURLToPath(new URL('../..', import.meta.url)), modoNormal);
  await salir(codigo);
}

// --watch: se redibuja hasta que lo maten. Se limpia la pantalla sólo si hay
// terminal; redirigido a un archivo, un \x1b[2J cada minuto es basura.
const limpiar = process.stdout.isTTY === true;
for (;;) {
  if (limpiar) process.stdout.write('\x1b[2J\x1b[H');
  await unaVuelta();
  console.log(tenue(tr(`  actualiza cada ${opciones.watch}s · ctrl-c para salir`, `  refreshes every ${opciones.watch}s · ctrl-c to quit`)));
  await new Promise((r) => setTimeout(r, opciones.watch! * 1000));
}
