// Consumo real leído de las transcripciones que Claude Code ya escribe. No
// necesita credenciales, no llama a ninguna API, y funciona igual en los tres
// sistemas operativos. Es el piso: siempre hay número, aunque el token esté
// vencido.
//
// Los registros que importan son los `assistant` con message.usage. Se
// deduplica por requestId porque una sesión reanudada o bifurcada reescribe
// los mismos requests en un archivo nuevo, y contarlos dos veces infla todo.

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
import { CONSUMO_VACIO, type Consumo, type Perfil } from '../core/tipos.ts';
import type { Compactacion, Registros, Uso } from '../core/desglose.ts';
import { lineasCon } from './lineas.ts';

interface Acumulador {
  entrada: number;
  creacionCache: number;
  lecturaCache: number;
  salida: number;
  pensamiento: number;
  requests: number;
  porModelo: Map<string, number>;
  primero: Date | null;
  ultimo: Date | null;
}

function nuevoAcumulador(): Acumulador {
  return {
    entrada: 0,
    creacionCache: 0,
    lecturaCache: 0,
    salida: 0,
    pensamiento: 0,
    requests: 0,
    porModelo: new Map(),
    primero: null,
    ultimo: null,
  };
}

/**
 * Cuándo se usó este perfil por última vez, SIN leer una sola línea.
 *
 * Es el mtime más nuevo de sus transcripciones: Claude Code escribe el archivo
 * en cada turno, así que «el archivo cambió» y «la cuenta se usó» son el mismo
 * hecho. La fecha de adentro del transcript diría casi exactamente lo mismo y
 * cuesta parsear todo.
 *
 * Barato a propósito. El consumidor es `qm --breve`, que existe para tardar
 * milisegundos porque corre en una statusline y en el sondeo de la barra: si
 * esto costara lo que cuesta `consumoDesde()`, no podría estar ahí — y ahí es
 * exactamente donde hace falta, porque es la barra la que decide a qué cuenta
 * le pregunta la cuota.
 */
export function ultimaActividad(de: UnoOVarios): Date | null {
  let masNuevo = 0;
  for (const archivo of transcripciones(de)) {
    try {
      const m = statSync(archivo).mtimeMs;
      if (m > masNuevo) masNuevo = m;
    } catch {
      // un archivo que desaparece entre el listado y el stat no es un error
    }
  }
  return masNuevo === 0 ? null : new Date(masNuevo);
}

/** Un perfil, o todos los que están en la misma cuenta. */
export type UnoOVarios = Perfil | readonly Perfil[];

/**
 * Las carpetas `projects` de esos perfiles, cada una una sola vez.
 *
 * Por ruta REAL: hay quien enlaza `~/.claude-work/projects` a la del perfil por
 * defecto para compartir el historial, y ahí dos rutas son los mismos archivos.
 */
function raices(de: UnoOVarios): string[] {
  const vistas = new Set<string>();
  const salida: string[] = [];
  for (const p of 'directorio' in de ? [de] : de) {
    const raiz = join(p.directorio, 'projects');
    let real: string;
    try {
      real = realpathSync(raiz);
    } catch {
      continue;
    }
    if (vistas.has(real)) continue;
    vistas.add(real);
    salida.push(raiz);
  }
  return salida;
}

/** Todos los .jsonl de un perfil —o de una cuenta—, recursivo. */
export function transcripciones(de: UnoOVarios): string[] {
  return raices(de).flatMap(transcripcionesEn);
}

function transcripcionesEn(raiz: string): string[] {
  if (!existsSync(raiz)) return [];
  const salida: string[] = [];
  const caminar = (dir: string): void => {
    let entradas: string[];
    try {
      entradas = readdirSync(dir);
    } catch {
      return;
    }
    for (const entrada of entradas) {
      const ruta = join(dir, entrada);
      let st;
      try {
        st = statSync(ruta);
      } catch {
        continue;
      }
      if (st.isDirectory()) caminar(ruta);
      else if (entrada.endsWith('.jsonl')) salida.push(ruta);
    }
  };
  caminar(raiz);
  return salida;
}

/**
 * Agrega el consumo de un perfil desde `desde` (inclusive).
 *
 * La deduplicación por `requestId` es POR LLAMADA, no entre llamadas: dos
 * ventanas distintas (7 d y 5 h) son dos agregados independientes y el mismo
 * request tiene que contarse en las dos. Lo que no puede pasar —y esto es lo
 * que el set evita— es contarlo dos veces DENTRO de una, que es lo que ocurre
 * cuando una sesión reanudada reescribe sus records en un archivo nuevo.
 */
export async function consumoDesde(perfil: Perfil, desde: Date): Promise<Consumo> {
  return consumoEnVentanas(perfil, [desde])[0] ?? CONSUMO_VACIO;
}

/** La única marca que importa para sumar: las demás líneas no se decodifican. */
const MARCAS_CONSUMO = ['"usage"'];

/**
 * `consumoDesde()` para varias ventanas a la vez, en UNA pasada por el disco.
 *
 * Antes eran dos llamadas —7 d y 5 h— y cada una leía con `readline`, que
 * decodifica cada byte del archivo antes de poder preguntar si la línea sirve.
 * Los archivos de las últimas 5 h, que son los más grandes porque son los que
 * se están escribiendo, se leían dos veces. Medido el 2026-12-10 sobre 8,5 GB
 * de transcripciones (tres perfiles más Codex): `qm --json` tardaba 13,8 s, y
 * 10 de esos segundos eran este bucle. El indicador de GNOME lo corría cada vez
 * que Claude Code reescribía un .claude.json, así que con seis sesiones
 * abiertas había siempre uno corriendo: un núcleo entero, todo el día.
 *
 * Ahora la búsqueda se hace sobre los bytes con `lineasCon()`, como ya hacía
 * `usosDesde()`, y cada línea se parsea una sola vez para todas las ventanas.
 *
 * El resultado es el mismo que llamar una vez por ventana, y no por casualidad:
 * cada ventana tiene su propio set de deduplicación (la regla de arriba, por
 * llamada), su propio filtro por mtime, y los archivos se recorren en el mismo
 * orden, así que la primera copia que gana es la misma.
 */
export function consumoEnVentanas(de: UnoOVarios, desdes: readonly Date[]): Consumo[] {
  const cortes = desdes.map((d) => d.getTime());
  const accs = cortes.map(() => nuevoAcumulador());
  const vistos = cortes.map(() => new Set<string>());

  for (const archivo of transcripciones(de)) {
    // Si el archivo entero es más viejo que una ventana, para esa ventana no
    // existe. Si es más viejo que todas, ni se abre.
    let mtime: number;
    try {
      mtime = statSync(archivo).mtimeMs;
    } catch {
      continue;
    }
    const abiertas = cortes.map((corte) => mtime >= corte);
    if (!abiertas.includes(true)) continue;

    for (const linea of lineasCon(archivo, MARCAS_CONSUMO)) {
      let d: Record<string, any>;
      try {
        d = JSON.parse(linea);
      } catch {
        continue;
      }
      if (d['type'] !== 'assistant') continue;
      const uso = d['message']?.['usage'];
      if (!uso) continue;

      const ts = typeof d['timestamp'] === 'string' ? new Date(d['timestamp']) : null;
      if (!ts || Number.isNaN(ts.getTime())) continue;
      const cuando = ts.getTime();

      const id = typeof d['requestId'] === 'string' ? d['requestId'] : null;
      const entrada = Number(uso['input_tokens'] ?? 0);
      const creacion = Number(uso['cache_creation_input_tokens'] ?? 0);
      const lectura = Number(uso['cache_read_input_tokens'] ?? 0);
      const salida = Number(uso['output_tokens'] ?? 0);
      const pensamiento = Number(uso['output_tokens_details']?.['thinking_tokens'] ?? 0);
      const modelo = typeof d['message']?.['model'] === 'string' ? d['message']['model'] : 'desconocido';
      const total = entrada + creacion + lectura + salida;

      for (let i = 0; i < cortes.length; i++) {
        if (!abiertas[i] || cuando < cortes[i]!) continue;
        if (id) {
          if (vistos[i]!.has(id)) continue;
          vistos[i]!.add(id);
        }
        const acc = accs[i]!;
        acc.entrada += entrada;
        acc.creacionCache += creacion;
        acc.lecturaCache += lectura;
        acc.salida += salida;
        acc.pensamiento += pensamiento;
        acc.requests += 1;
        acc.porModelo.set(modelo, (acc.porModelo.get(modelo) ?? 0) + total);
        if (!acc.primero || ts < acc.primero) acc.primero = ts;
        if (!acc.ultimo || ts > acc.ultimo) acc.ultimo = ts;
      }
    }
  }

  return accs.map((acc) => (acc.requests === 0 ? CONSUMO_VACIO : acc));
}

// ─── el desglose ──────────────────────────────────────────────────────────
// `consumoDesde()` suma; esto entrega cada request por separado, con lo que el
// núcleo necesita para repartirlo: de qué hilo es, cuánto pasó desde el
// anterior, y cuánto del cache se escribió con cada TTL.

/** Las dos marcas de las líneas que importan. Las demás no se decodifican. */
const MARCAS_DESGLOSE = ['"usage"', '"compact_boundary"'];

/**
 * De qué hilo es un archivo, leído de su ruta.
 *
 * Claude Code guarda el hilo principal en `<proyecto>/<sesion>.jsonl` y cada
 * subagente en `<proyecto>/<sesion>/subagents/agent-<id>.jsonl`, con el tipo
 * de agente al lado en `agent-<id>.meta.json`. La sesión del subagente es la
 * del directorio que lo contiene: así su costo se le suma a quien lo lanzó.
 */
export function hiloDe(archivo: string): { sesion: string; agente: string | null } {
  const dir = dirname(archivo);
  if (basename(dir) === 'subagents' && basename(archivo).startsWith('agent-')) {
    let agente = 'desconocido';
    try {
      const meta = JSON.parse(readFileSync(archivo.replace(/\.jsonl$/, '.meta.json'), 'utf8')) as Record<string, unknown>;
      if (typeof meta['agentType'] === 'string' && meta['agentType'] !== '') agente = meta['agentType'];
    } catch {
      // Sin meta el request se cuenta igual, como subagente de tipo desconocido.
    }
    return { sesion: basename(dirname(dir)), agente };
  }
  return { sesion: basename(archivo, '.jsonl'), agente: null };
}

const numero = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/**
 * Cada request de un perfil desde `desde`, listo para `desglosar()`.
 *
 * Tres decisiones que no se ven en el resultado:
 *
 *   · **Se deduplica por (message.id, requestId).** Un mensaje con varios
 *     bloques de contenido se escribe una vez por bloque, con el MISMO usage
 *     en cada copia: medido el 2026-10-26, 36 000 líneas con `"usage"` para
 *     16 000 requests distintos. Y una sesión reanudada reescribe los suyos en
 *     otro archivo, así que el set es por perfil, no por archivo.
 *   · **El hueco se mide contra el request anterior del mismo archivo, aunque
 *     ese esté fuera de la ventana o sea una copia.** Es el tiempo que el
 *     cache estuvo quieto, y el cache no sabe de ventanas.
 *   · **`<synthetic>` no es un request**: es un mensaje que Claude Code arma
 *     sin llamar a la API (un error, una interrupción), y su usage es cero.
 */
export function usosDesde(de: UnoOVarios, desde: Date): Registros {
  const corte = desde.getTime();
  const usos: Uso[] = [];
  const compactaciones: Compactacion[] = [];
  const vistos = new Set<string>();
  let archivos = 0;

  // Los hilos principales primero. Un fork arranca con una copia de los
  // requests de quien lo lanzó, y el set de deduplicación se queda con la
  // primera que ve: si el fork llegara antes, esos requests se le cobrarían a
  // él y no a la sesión que los hizo. Medido el 2026-10-26 en dos cuentas: 32
  // de 783 requests de `fork` en una semana eran copias del hilo principal.
  //
  // Y el filtro por fecha va antes que `hiloDe()`: el .meta.json de un
  // subagente de hace un mes no hace falta abrirlo.
  const hilos = raices(de)
    .flatMap((raiz) => transcripcionesEn(raiz).map((archivo) => ({ raiz, archivo })))
    .filter(({ archivo }) => {
      try {
        return statSync(archivo).mtimeMs >= corte;
      } catch {
        return false;
      }
    })
    .map(({ raiz, archivo }) => ({ raiz, archivo, ...hiloDe(archivo) }))
    .sort((a, b) => Number(a.agente !== null) - Number(b.agente !== null));

  for (const { raiz, archivo, sesion, agente } of hilos) {
    archivos += 1;
    // El nombre codificado del directorio, por si ningún record trae `cwd`.
    const carpeta = relative(raiz, archivo).split(sep)[0] ?? null;
    let previo: number | null = null;

    for (const linea of lineasCon(archivo, MARCAS_DESGLOSE)) {
      let d: Record<string, any>;
      try {
        d = JSON.parse(linea);
      } catch {
        continue;
      }
      const cuando = typeof d['timestamp'] === 'string' ? Date.parse(d['timestamp']) : NaN;
      if (Number.isNaN(cuando)) continue;

      if (d['type'] === 'system' && d['subtype'] === 'compact_boundary') {
        if (cuando >= corte) compactaciones.push({ sesion, agente, cuando });
        continue;
      }
      if (d['type'] !== 'assistant') continue;
      const m = d['message'];
      const uso = m?.['usage'];
      if (!uso || m['model'] === '<synthetic>') continue;

      const id = typeof m['id'] === 'string' ? m['id'] : '';
      const req = typeof d['requestId'] === 'string' ? d['requestId'] : '';
      const clave = id === '' && req === '' ? null : `${id}|${req}`;

      // Una copia también mueve el reloj: tiene la hora del mismo request, así
      // que el hueco hasta el siguiente sale igual. Lo que no hace es contarse.
      const huecoMs = previo === null ? null : Math.max(0, cuando - previo);
      previo = cuando;
      if (cuando < corte) continue;
      if (clave !== null) {
        if (vistos.has(clave)) continue;
        vistos.add(clave);
      }

      // El TTL de lo escrito viene desglosado en `cache_creation`. Si falta, o
      // no suma lo mismo que el total, la diferencia va a 5 m, que es el TTL
      // por defecto de la API.
      const escrita = numero(uso['cache_creation_input_tokens']);
      const cc = uso['cache_creation'] ?? {};
      const de1h = Math.min(escrita, numero(cc['ephemeral_1h_input_tokens']));
      const de5m = escrita - de1h;

      usos.push({
        sesion,
        agente,
        proyecto: typeof d['cwd'] === 'string' && d['cwd'] !== '' ? d['cwd'] : carpeta,
        cuando,
        huecoMs,
        entrada: numero(uso['input_tokens']),
        lecturaCache: numero(uso['cache_read_input_tokens']),
        escrituraCache5m: de5m,
        escrituraCache1h: de1h,
        salida: numero(uso['output_tokens']),
      });
    }
  }
  return { usos, compactaciones, archivos };
}
