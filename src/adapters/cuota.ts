// H2 · el único lugar que habla por red. Pide la cuota al mismo host con el que
// Claude Code ya habla, con la credencial que el usuario ya tiene.
//
// PROCEDENCIA. El endpoint no está documentado. Salió del binario que Claude
// Code instala, que contiene el call site:
//
//   fetchUtilization: GET /api/oauth/usage (attempt
//
// La FORMA de la respuesta ya no se adivina: `cachedUsageUtilization` en
// .claude.json guarda esa misma respuesta, y de ahí salieron las fixtures de
// test/fixtures/. El parser vive en utilizacion.ts y lo comparten los dos
// adaptadores porque es el mismo dato.
//
// QUÉ AGREGA ESTO SOBRE EL CACHE: frescura, y nada más. El cache alcanza para
// casi todo y no necesita credencial; este camino existe para el perfil que
// hace rato no se usa, donde el cache quedó viejo. Si el endpoint desaparece,
// la herramienta sigue dando números (ver SOUL.md).

import { tokenDeAcceso, estadoCredencial } from './credenciales.ts';
import { parsearUtilizacion } from './utilizacion.ts';
import { anotarFreno, frenadoHasta } from './cache-endpoint.ts';
import { frenoPor } from '../core/pedir.ts';
import type { Perfil, ResultadoCuota } from '../core/tipos.ts';
import { tr } from '../core/idioma.ts';
import { detalleDeRed } from '../core/red.ts';

// 24 h a propósito: es-AR sin `hourCycle` da «03:21 p. m.».
export const hora = (d: Date): string =>
  d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

export const ENDPOINT = 'https://api.anthropic.com/api/oauth/usage';

/**
 * Pide la cuota de una CUENTA, una sola vez, con el perfil que pueda.
 *
 * Con el token vencido en un perfil sirve el del otro. Con un 429 no: el freno es
 * de la cuenta, y volver a preguntar con otro token sería saltearlo.
 */
export async function consultarCuotaDeCuenta(
  perfiles: readonly Perfil[],
  consultar: (perfil: Perfil) => Promise<ResultadoCuota> = consultarCuota,
): Promise<{ cuota: ResultadoCuota; perfil: Perfil }> {
  const ahora = Date.now();
  const frenado = perfiles.find((p) => (frenadoHasta(p.nombre)?.getTime() ?? 0) > ahora);
  const candidatos = frenado !== undefined ? [frenado] : perfiles;
  let primera: { cuota: ResultadoCuota; perfil: Perfil } | null = null;
  for (const perfil of candidatos) {
    const cuota = await consultar(perfil);
    if (cuota.estado === 'ok') return { cuota, perfil };
    primera ??= { cuota, perfil };
    // Un llavero que no se deja leer es de ESE perfil; lo demás (sin red, 429,
    // una respuesta rara) le pasaría igual al siguiente.
    const esDelPerfil = cuota.estado === 'vencida' || cuota.estado === 'sin-credencial' ||
      (cuota.estado === 'error' && estadoCredencial(perfil).error !== null);
    if (!esDelPerfil) return { cuota, perfil };
  }
  return primera!;
}

/**
 * Pide la cuota de UN perfil. No refresca el token: si está vencido lo dice y
 * devuelve la frase que lo arregla (ver SOUL.md, non-goals).
 */
export async function consultarCuota(perfil: Perfil, ms = 10_000): Promise<ResultadoCuota> {
  const cred = estadoCredencial(perfil);
  if (cred.error !== null) return { estado: 'error', detalle: cred.error };
  if (!cred.presente) return { estado: 'sin-credencial' };
  if (cred.vencida) return { estado: 'vencida' };

  // Si el endpoint ya pidió esperar por esta cuenta, no se le pregunta: sería
  // pedir otro 429. Vale también para `qm --refrescar`.
  const freno = frenadoHasta(perfil.nombre);
  if (freno !== null && freno.getTime() > Date.now()) {
    return { estado: 'error', detalle: tr(
      `el endpoint pidió esperar (HTTP 429): se vuelve a preguntar a las ${hora(freno)}`,
      `the endpoint asked to wait (HTTP 429): asking again at ${hora(freno)}`,
    ) };
  }

  const token = tokenDeAcceso(perfil);
  if (token === null) return { estado: 'vencida' };

  let respuesta: Response;
  try {
    respuesta = await fetch(ENDPOINT, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        'anthropic-beta': 'oauth-2025-04-20',
      },
      signal: AbortSignal.timeout(ms),
    });
  } catch (e) {
    // «fetch failed» solo no dice nada: la capa que falló está en e.cause.
    return { estado: 'error', detalle: detalleDeRed(e, new URL(ENDPOINT).hostname) };
  }

  if (respuesta.status === 401 || respuesta.status === 403) return { estado: 'vencida' };
  if (respuesta.status === 429) {
    // Se anota el freno ANTES de devolver: el próximo calentado lo tiene que
    // encontrar, venga de la barra, de GNOME o de un `qm --refrescar` a mano.
    const hasta = frenoPor(respuesta.headers.get('retry-after'), Date.now());
    anotarFreno(perfil.nombre, hasta);
    return { estado: 'error', detalle: tr(
      `el endpoint pidió esperar (HTTP 429): se vuelve a preguntar a las ${hora(hasta)}`,
      `the endpoint asked to wait (HTTP 429): asking again at ${hora(hasta)}`,
    ) };
  }
  if (!respuesta.ok) return { estado: 'error', detalle: `HTTP ${respuesta.status}` };

  let cuerpo: unknown;
  try {
    cuerpo = await respuesta.json();
  } catch {
    return { estado: 'ilegible', detalle: tr('la respuesta no es JSON', 'the response is not JSON') };
  }

  const ventanas = parsearUtilizacion(cuerpo);
  if (ventanas.length === 0) {
    const claves = Object.keys((cuerpo as Record<string, unknown>) ?? {}).slice(0, 8);
    // Una cuenta con API key o enterprise legítimamente no tiene ventanas.
    if (claves.length === 0) return { estado: 'sin-suscripcion' };
    return { estado: 'ilegible', detalle: tr(`sin barras reconocibles en {${claves.join(', ')}}`, `no recognizable bars in {${claves.join(', ')}}`) };
  }
  return { estado: 'ok', origen: 'endpoint', medidoEn: new Date(), ventanas };
}
