// La forma de la utilización, tal como la manda el servidor. La comparten el
// adaptador que la lee del disco y el que la pide por red, porque son el mismo
// dato: Claude Code guarda en .claude.json, bajo `cachedUsageUtilization`, la
// respuesta que recibió.
//
// FORMA VERIFICADA (2026-09-09) contra dos cuentas reales de distinto tipo,
// una Max y una de equipo. Las fixtures redactadas están en test/fixtures/.
//
//   {
//     "five_hour":  { "utilization": 8,  "resets_at": "2026-09-09T04:20:00+00:00",
//                     "limit_dollars": null, "used_dollars": null,
//                     "remaining_dollars": null, "locked_reason": null },
//     "seven_day":  { ... },
//     "seven_day_opus": null, "seven_day_sonnet": null, …   ← casi todas null
//     "limits": [
//       { "kind": "session",       "group": "session", "percent": 8,
//         "severity": "normal",  "resets_at": "…", "scope": null, "is_active": false },
//       { "kind": "weekly_all",    "group": "weekly",  "percent": 59,
//         "severity": "normal",  "resets_at": "…", "scope": null, "is_active": false },
//       { "kind": "weekly_scoped", "group": "weekly",  "percent": 75,
//         "severity": "warning", "resets_at": "…", "is_active": true,
//         "scope": { "model": { "id": null, "display_name": "Fable" }, "surface": null } }
//     ],
//     "extra_usage": { … }, "spend": { … }
//   }
//
// `limits` es la fuente buena y `five_hour`/`seven_day` el respaldo: la tercera
// barra del ejemplo —la única con aviso, y la que estaba por frenar la cuenta—
// NO tiene entrada propia arriba. `seven_day_opus` y compañía venían en null.
// Leer sólo las claves con nombre es exactamente cómo se esconde un 75 %.
//
// Ojo con lo que NO dice: los porcentajes vienen sin el límite absoluto
// (`limit_dollars` es null en planes de suscripción). Se puede decir «vas 75 %»
// y «se reinicia tal día», no «te quedan N tokens».

import { paraMostrar, sesion, vencida, type VentanaCuota } from '../core/tipos.ts';

function esSemanalGeneral(v: VentanaCuota): boolean {
  return v.alcance === null && ['weekly_all', 'seven_day', 'weekly'].includes(v.clave);
}

function esSemanalFable(v: VentanaCuota): boolean {
  if (v.clave === 'seven_day_fable' || v.clave === 'weekly_fable') return true;
  const semanal = v.grupo === 'weekly' || /^(weekly|seven_day)(?:_|$)/.test(v.clave);
  return semanal && /(?:^|[ ._-])fable(?:$|[ ._-])/i.test(v.alcance ?? '');
}

/** The compact meter can show capacity shared by other models after Fable runs out. */
export function semanalAlAgotarFable(ventanas: readonly VentanaCuota[], ahora = Date.now()): VentanaCuota | null {
  if (!ventanas.some((v) => esSemanalFable(v) && v.porcentaje >= 100 && !vencida(v, ahora))) return null;
  return ventanas.find((v) => esSemanalGeneral(v) && !vencida(v, ahora)) ?? null;
}

/**
 * La ventana que el medidor de la barra dibuja EN LUGAR de la sesión, o null.
 *
 * Con una sesión de 5 h vigente, la barra muestra la sesión y nada la tapa: es
 * la que contesta «¿puedo seguir ahora?», y es la única que se mueve mientras
 * mirás la barra. En 0.1.31 la semanal general le ganaba apenas se agotaba
 * Fable, y una cuenta con la sesión al 58 % se leía en la barra como «23»: el
 * número de otra pregunta. La semanal sigue en el panel, en su columna.
 *
 * Sin sesión vigente —un plan que no la tiene, o una que ya se reinició y cuyo
 * número real no se sabe— la barra cae en la semanal, y ahí sí importa cuál:
 * con Fable agotado, la general, que es la que todavía te deja trabajar.
 */
export function alternativaDeLaBarra(ventanas: readonly VentanaCuota[], ahora = Date.now()): VentanaCuota | null {
  const ses = sesion(paraMostrar(ventanas));
  if (ses !== null && !vencida(ses, ahora)) return null;
  return semanalAlAgotarFable(ventanas, ahora);
}

/** Un instante ISO, o epoch en segundos o milisegundos. null si no se entiende. */
export function aFecha(v: unknown): Date | null {
  if (typeof v === 'number' && Number.isFinite(v)) {
    // Distinguir por magnitud es feo pero es correcto hasta el año 33658, y el
    // error de confundirlos es una fecha en 1970.
    const d = new Date(v > 1e11 ? v : v * 1000);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof v === 'string' && v.length > 0) {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

function texto(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null;
}

/**
 * El nombre del alcance de una barra: el display_name del modelo, o el de la
 * superficie.
 *
 * `scope.surface` es un objeto `{ display_name }`, igual que `scope.model`: así
 * lo declara el esquema que Claude Code 2.1.316 trae adentro («What a scoped row
 * is for, a model or a surface, with the server's display label»). Acá se lo
 * leía como texto, así que una barra por superficie perdía su nombre y quedaba
 * con la clave interna del servidor a secas. Se acepta también el texto pelado
 * por si algún servidor viejo lo mandó así.
 */
function alcanceDe(scope: unknown): string | null {
  if (typeof scope !== 'object' || scope === null) return null;
  const s = scope as Record<string, unknown>;
  for (const campo of ['model', 'surface']) {
    const dentro = s[campo];
    if (typeof dentro === 'object' && dentro !== null) {
      const d = dentro as Record<string, unknown>;
      const n = texto(d['display_name']) ?? texto(d['id']);
      if (n) return n;
    }
  }
  return texto(s['surface']);
}

/** Una entrada de `limits[]`. */
function deLimite(v: unknown): VentanaCuota | null {
  if (typeof v !== 'object' || v === null) return null;
  const o = v as Record<string, unknown>;
  const pct = o['percent'];
  const clave = texto(o['kind']);
  if (typeof pct !== 'number' || !Number.isFinite(pct) || clave === null) return null;
  return {
    clave,
    porcentaje: pct,
    reinicia: aFecha(o['resets_at']),
    severidad: texto(o['severity']) ?? 'normal',
    activa: o['is_active'] === true,
    alcance: alcanceDe(o['scope']),
    grupo: texto(o['group']),
  };
}

/** Una barra con nombre propio: five_hour, seven_day… */
function deBarra(clave: string, v: unknown): VentanaCuota | null {
  if (typeof v !== 'object' || v === null) return null;
  const o = v as Record<string, unknown>;
  // `utilization` es lo que manda el servidor. `used_percentage` es como lo
  // republica Claude Code en su statusline; se acepta por si alguien le pasa eso.
  const pct = o['utilization'] ?? o['used_percentage'] ?? o['percent'];
  if (typeof pct !== 'number' || !Number.isFinite(pct)) return null;
  return {
    clave,
    porcentaje: pct,
    reinicia: aFecha(o['resets_at']),
    severidad: texto(o['severity']) ?? 'normal',
    activa: false,
    alcance: null,
    grupo: null,
  };
}

/** Claves de `utilization` que no son barras y no hay que intentar leer como tales. */
const NO_SON_BARRAS = new Set(['limits', 'spend', 'extra_usage', 'seven_day_breakdown']);

/**
 * Todas las barras de un cuerpo de utilización. Acepta el objeto pelado, o
 * envuelto en `utilization` (como lo guarda el cache) o en `rate_limits`.
 *
 * `limits[]` gana sobre las barras con nombre cuando describen lo mismo: trae
 * severidad, alcance y cuál está activa, que las otras no tienen.
 */
export function parsearUtilizacion(cuerpo: unknown): VentanaCuota[] {
  if (typeof cuerpo !== 'object' || cuerpo === null) return [];
  const raiz = cuerpo as Record<string, unknown>;
  for (const envoltorio of ['utilization', 'rate_limits']) {
    const dentro = raiz[envoltorio];
    if (typeof dentro === 'object' && dentro !== null && !Array.isArray(dentro)) {
      return parsearUtilizacion(dentro);
    }
  }

  const ventanas: VentanaCuota[] = [];

  const limites = raiz['limits'];
  if (Array.isArray(limites)) {
    for (const l of limites) {
      const v = deLimite(l);
      if (v) ventanas.push(v);
    }
  }

  // Las barras con nombre sólo se agregan si `limits[]` no cubrió ese grupo:
  // five_hour y `session` son la misma barra con dos nombres, y mostrarla dos
  // veces hace dudar del resto de la tabla.
  const cubiertoSesion = ventanas.some((v) => v.grupo === 'session');
  const cubiertoSemanal = ventanas.some((v) => v.grupo === 'weekly');
  const cubiertoGeneral = ventanas.some(esSemanalGeneral);
  const cubiertoFable = ventanas.some(esSemanalFable);
  for (const [clave, valor] of Object.entries(raiz)) {
    if (NO_SON_BARRAS.has(clave)) continue;
    if (clave === 'five_hour' && cubiertoSesion) continue;
    if (clave === 'seven_day' && cubiertoGeneral) continue;
    if (clave === 'seven_day_fable' && cubiertoFable) continue;
    if (clave.startsWith('seven_day_') && clave !== 'seven_day_fable' && cubiertoSemanal) continue;
    const v = deBarra(clave, valor);
    if (v) ventanas.push(v);
  }

  return ventanas;
}
