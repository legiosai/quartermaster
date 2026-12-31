// La cuota de un perfil de Claude tal como está en el disco: sin red y sin
// credencial.
//
// Es la misma regla que usa `medir()` para la terminal y el JSON —la lectura
// más nueva entre la de Claude Code y la del endpoint, con lo de la statusline
// encima—, sacada a un lugar propio para que `--mejor` y `--aviso` la usen sin
// copiarla. Una regla de precedencia escrita dos veces termina valiendo
// distinto en cada lado (ver SOUL.md, «A rule in three languages»).

import { cuotaEnCache } from './cache-cuota.ts';
import { endpointEnCache, frenadoHasta, guardarEndpoint, masNueva } from './cache-endpoint.ts';
import { claveBarra, muestras } from './historial.ts';
import { sinSesionesAtrasadas, statuslineEnCache, superponer } from './statusline.ts';
import { proyectar, type Proyeccion } from '../core/proyeccion.ts';
import { origenDe, type Perfil, type ResultadoCuota, type VentanaCuota } from '../core/tipos.ts';

export function cuotaGuardada(perfil: Perfil): ResultadoCuota {
  return cuotaDeCuenta([perfil]);
}

// ── la misma cuenta en varios perfiles ───────────────────────────────────
// Todo lo de abajo recibe los perfiles de UNA cuenta (ver `agruparPorCuenta()`).
// Cada perfil guarda sus lecturas por separado, pero miden la misma cuota: vale
// la más nueva, la haya tomado el que la haya tomado.

/** La cuota guardada de una cuenta, mirando lo que dejó cada uno de sus perfiles. */
export function cuotaDeCuenta(perfiles: readonly Perfil[]): ResultadoCuota {
  let base: ResultadoCuota = { estado: 'sin-cache' };
  perfiles.forEach((p, i) => {
    const propia = masNueva(cuotaEnCache(p), endpointEnCache(p.nombre, p.cuenta?.id));
    // Si ninguno tiene número queda lo que dijo el primero, que es el que se nombra.
    base = i === 0 ? propia : masNueva(base, propia);
  });
  return superponer(base, statuslineDeCuenta(perfiles));
}

/**
 * Lo último que dejó la statusline en cualquiera de los perfiles.
 *
 * No alcanza con la más nueva: una sesión quieta en un perfil redibuja su número
 * viejo con la hora de ahora y taparía al que acaba de llegar por el otro. Es el
 * mismo caso que varias sesiones en un perfil, y se resuelve con la misma regla.
 */
export function statuslineDeCuenta(perfiles: readonly Perfil[]): ResultadoCuota | null {
  const lecturas = perfiles
    .map((p) => statuslineEnCache(p.nombre, p.cuenta?.id))
    .filter((r): r is Extract<ResultadoCuota, { estado: 'ok' }> => r?.estado === 'ok')
    .sort((a, b) => a.medidoEn.getTime() - b.medidoEn.getTime());
  return lecturas.reduce<Extract<ResultadoCuota, { estado: 'ok' }> | null>(
    (previa, r) => (previa === null ? r : { ...r, ventanas: sinSesionesAtrasadas(previa.ventanas, r.ventanas) }),
    null,
  );
}

/** La última lectura del endpoint de esta cuenta. */
export function endpointDeCuenta(perfiles: readonly Perfil[]): ResultadoCuota | null {
  return perfiles
    .map((p) => endpointEnCache(p.nombre, p.cuenta?.id))
    .reduce((a, b) => (a === null ? b : masNueva(a, b)), null);
}

/** Se guarda en todos: el que hoy comparte la cuenta mañana puede ser el único que quede en ella. */
export function guardarEndpointDeCuenta(perfiles: readonly Perfil[], cuota: ResultadoCuota): void {
  for (const p of perfiles) guardarEndpoint(p.nombre, cuota, p.cuenta?.id);
}

/** Hasta cuándo pidió esperar el endpoint: si se lo dijo a uno, vale para la cuenta. */
export function frenoDeCuenta(perfiles: readonly Perfil[]): Date | null {
  return perfiles
    .map((p) => frenadoHasta(p.nombre))
    .reduce((a, b) => (a === null || (b !== null && b > a) ? b : a), null);
}

/** Hacia dónde va una barra, con las muestras que ya hay en el historial. Sólo lee. */
export function proyeccionDe(
  perfil: string,
  cuota: ResultadoCuota,
  v: VentanaCuota | null,
  ahora = Date.now(),
): Proyeccion | null {
  if (v === null || cuota.estado !== 'ok') return null;
  return proyectar(muestras(perfil, claveBarra(v.clave, v.alcance), origenDe(v, cuota)), v.porcentaje, v.reinicia, ahora);
}
