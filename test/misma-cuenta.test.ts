// Dos perfiles logueados en la misma cuenta: una sola fila, y dicho.
//
// La cuota es de la cuenta. El 2026-12-23 un `/login` hecho en el perfil personal
// había quedado en la cuenta de trabajo, y todas las pantallas mostraban dos
// tarjetas con el mismo 61 %. Lo que se prueba acá es que se junten cuando son la
// misma, que NO se junten cuando no se sabe, y que los números sean los buenos.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { describe, test } from 'node:test';
import { consultarCuotaDeCuenta } from '../src/adapters/cuota.ts';
import { seleccionar } from '../src/core/config.ts';
import { agruparPorCuenta, leerCuenta, servicioLlavero } from '../src/core/perfiles.ts';
import type { Perfil, ResultadoCuota } from '../src/core/tipos.ts';

const RAIZ = new URL('..', import.meta.url).pathname;
const MIN = 60_000;
const HORA = 60 * MIN;
const iso = (ms: number): string => new Date(ms).toISOString();

const perfil = (nombre: string, id: string | null): Perfil => ({
  directorio: `/no/existe/${nombre}`,
  nombre,
  porDefecto: nombre === '.claude',
  cuenta: { email: 'a@ejemplo.com', organizacion: null, plan: null, id },
});

// ── una casa de mentira ───────────────────────────────────────────────────

interface Cuenta { persona?: string; org?: string; mail?: string }
const TRABAJO: Cuenta = { persona: 'p1', org: 'teramot' };
const PERSONAL: Cuenta = { persona: 'p1', org: 'personal' };

interface Lectura { hace: number; sesion: number; semanal: number; cuenta?: string; reinicia?: number }
interface Casa { dir: string; env: NodeJS.ProcessEnv; ahora: number }

/** `.claude` y los demás perfiles, cada uno con la cuenta que se le dé y credencial vigente. */
function casa(perfiles: Record<string, Cuenta>, vencidos: readonly string[] = []): Casa {
  const dir = mkdtempSync(join(tmpdir(), 'qm-misma-cuenta-'));
  const ahora = Date.now();
  for (const [nombre, c] of Object.entries(perfiles)) {
    mkdirSync(join(dir, nombre));
    writeFileSync(
      join(nombre === '.claude' ? dir : join(dir, nombre), '.claude.json'),
      JSON.stringify({ oauthAccount: { emailAddress: c.mail ?? 'a@ejemplo.com', accountUuid: c.persona, organizationUuid: c.org } }),
    );
    writeFileSync(join(dir, nombre, '.credentials.json'), JSON.stringify({
      claudeAiOauth: { accessToken: 'inventado', expiresAt: ahora + (vencidos.includes(nombre) ? -HORA : HORA) },
    }));
  }
  // En macOS la credencial sale del llavero: un `security` de mentira la da por
  // nombre de servicio, así estos tests corren también acá y no sólo en Linux.
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  const casos = Object.keys(perfiles).map((n) => {
    const servicio = n === '.claude' ? 'Claude Code-credentials' : servicioLlavero(join(dir, n));
    return `  '${servicio}') cat '${join(dir, n, '.credentials.json')}' ;;`;
  });
  writeFileSync(join(bin, 'security'), `#!/bin/sh\ncase "$3" in\n${casos.join('\n')}\n  *) exit 44 ;;\nesac\n`);
  chmodSync(join(bin, 'security'), 0o755);

  const env = { ...process.env };
  delete env['CLAUDE_CONFIG_DIR'];
  delete env['QM_CODEX'];
  return {
    dir,
    ahora,
    env: {
      ...env,
      PATH: `${bin}${delimiter}${env['PATH'] ?? ''}`,
      HOME: dir,
      USERPROFILE: dir,
      XDG_CACHE_HOME: join(dir, 'cache'),
      XDG_CONFIG_HOME: join(dir, 'config'),
      XDG_DATA_HOME: join(dir, 'data'),
      NO_COLOR: '1',
      QM_IDIOMA: 'es',
    },
  };
}

function guardar(c: Casa, archivo: 'endpoint.json' | 'statusline.json', lecturas: Record<string, Lectura>): void {
  const carpeta = join(c.dir, 'cache', 'quartermaster');
  mkdirSync(carpeta, { recursive: true });
  const barra = (clave: string, grupo: string, porcentaje: number, reinicia: number) =>
    ({ clave, grupo, alcance: null, porcentaje, severidad: 'normal', activa: false, reinicia: iso(reinicia) });
  writeFileSync(join(carpeta, archivo), JSON.stringify(Object.fromEntries(
    Object.entries(lecturas).map(([nombre, l]) => [nombre, {
      ...(l.cuenta === undefined ? {} : { cuenta: l.cuenta }),
      medidoEn: iso(c.ahora - l.hace),
      ventanas: [
        barra('session', 'session', l.sesion, c.ahora + 2 * HORA),
        barra('weekly_all', 'weekly', l.semanal, c.ahora + (l.reinicia ?? 48 * HORA)),
      ],
    }]),
  )));
}

function qm(c: Casa, args: string[], extra: NodeJS.ProcessEnv = {}, input = '') {
  const r = spawnSync(
    process.execPath,
    ['--experimental-strip-types', '--no-warnings', join(RAIZ, 'src', 'cli', 'qm.ts'), ...args],
    { encoding: 'utf8', env: { ...c.env, ...extra }, input, timeout: 30_000 },
  );
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}

interface Fila {
  perfil: string;
  credencial: string;
  compartida: { perfiles: { perfil: string; directorio: string }[]; frase: string } | null;
  cuota: { estado: string; semanal?: { porcentaje: number }; sesion?: { porcentaje: number } };
  local: { requests: number; transcripciones: number } | null;
}
const SOLO_CLAUDE = ['--sin-codex', '--sin-antigravity'];
const json = (c: Casa, ...args: string[]): { frenaPrimero: { perfil: string } | null; perfiles: Fila[] } =>
  JSON.parse(qm(c, ['--json', ...SOLO_CLAUDE, ...args]));

// ── juntar ────────────────────────────────────────────────────────────────

describe('agruparPorCuenta', () => {
  test('junta los de la misma cuenta y respeta el orden de descubrimiento', () => {
    const g = agruparPorCuenta([perfil('.claude', 'x'), perfil('.claude-b', 'y'), perfil('.claude-c', 'x')]);
    assert.deepEqual(g.map((ps) => ps.map((p) => p.nombre)), [['.claude', '.claude-c'], ['.claude-b']]);
  });

  test('sin identidad no junta nada, aunque el mail sea el mismo', () => {
    assert.equal(agruparPorCuenta([perfil('.claude', null), perfil('.claude-b', null)]).length, 2);
  });
});

test('la identidad es persona y organización, y no deja los uuid a la vista', () => {
  const c = casa({ '.claude': TRABAJO, '.claude-work': TRABAJO, '.claude-yo': PERSONAL, '.claude-vieja': { persona: 'p1' } });
  const id = (n: string) => leerCuenta(join(c.dir, n))?.id;
  assert.equal(id('.claude'), id('.claude-work'));
  assert.notEqual(id('.claude'), id('.claude-yo'));
  assert.equal(id('.claude-vieja'), null);
  assert.match(id('.claude')!, /^[0-9a-f]{16}$/);
});

test('seleccionar: la fila compartida se ve si se ve cualquiera de sus perfiles', () => {
  const fila = { perfil: { nombre: '.claude' }, perfiles: [{ nombre: '.claude' }, { nombre: '.claude-work' }] };
  const otra = { perfil: { nombre: 'codex' } };
  const ver = (cfg: { mostrar: string[] | null; ocultar: string[] }) => seleccionar([fila, otra], cfg).filas.length;
  assert.equal(ver({ mostrar: null, ocultar: ['main'] }), 2);
  assert.equal(ver({ mostrar: null, ocultar: ['main', 'work'] }), 1);
  assert.equal(ver({ mostrar: ['work'], ocultar: [] }), 1);
});

// ── lo que se ve ──────────────────────────────────────────────────────────

test('la misma cuenta en dos perfiles es una fila, con la lectura más nueva y la frase', () => {
  const c = casa({ '.claude': TRABAJO, '.claude-work': TRABAJO });
  guardar(c, 'endpoint.json', {
    '.claude': { hace: 30 * MIN, sesion: 40, semanal: 55 },
    '.claude-work': { hace: 3 * MIN, sesion: 57, semanal: 61 },
  });
  const d = json(c, '--breve');
  assert.equal(d.perfiles.length, 1);
  const f = d.perfiles[0]!;
  assert.equal(f.perfil, '.claude');
  assert.equal(f.cuota.semanal?.porcentaje, 61);
  assert.equal(f.compartida?.frase, 'misma cuenta en 2 perfiles: main + work');
  assert.deepEqual(f.compartida?.perfiles.map((p) => p.perfil), ['.claude', '.claude-work']);
  assert.equal(d.frenaPrimero?.perfil, '.claude');

  const tabla = qm(c, SOLO_CLAUDE);
  assert.match(tabla, /\.claude \+ \.claude-work a@ejemplo\.com/);
  assert.match(tabla, /misma cuenta en 2 perfiles: comparten esta cuota/);
  assert.equal(tabla.split('weekly_all  ').length - 1, 1, 'la semanal se dibuja una sola vez');
  assert.equal(qm(c, ['--breve', ...SOLO_CLAUDE]), 'main+work 57/61%\n');
});

test('el mismo mail en otra organización son dos cuentas, y sin uuid también', () => {
  for (const otra of [PERSONAL, { persona: 'p1' }]) {
    const c = casa({ '.claude': otra, '.claude-work': TRABAJO });
    const d = json(c, '--breve');
    assert.deepEqual(d.perfiles.map((p) => [p.perfil, p.compartida]), [['.claude', null], ['.claude-work', null]]);
  }
});

test('un perfil con el acceso vencido no ensucia la fila si el otro sirve', () => {
  const uno = casa({ '.claude': TRABAJO, '.claude-work': TRABAJO }, ['.claude']);
  assert.match(json(uno, '--breve').perfiles[0]!.credencial, /^vigente/);
  const los2 = casa({ '.claude': TRABAJO, '.claude-work': TRABAJO }, ['.claude', '.claude-work']);
  assert.equal(json(los2, '--breve').perfiles[0]!.credencial, 'vencida');
});

test('se la encuentra por cualquiera de los dos nombres', () => {
  const c = casa({ '.claude': TRABAJO, '.claude-work': TRABAJO });
  guardar(c, 'endpoint.json', { '.claude': { hace: MIN, sesion: 5, semanal: 10 } });
  assert.equal(json(c, '--breve', '--solo=work').perfiles[0]!.perfil, '.claude-work');
  assert.match(qm(c, ['--esperar', '--cuenta=work']), /^libre: la barra que más apremia va 10 %/);
});

test('el consumo local se cuenta una vez, compartan la carpeta o no', () => {
  const linea = (id: string, cuando: number) => `${JSON.stringify({
    type: 'assistant', timestamp: iso(cuando), requestId: id, message: { model: 'm', usage: { input_tokens: 100, output_tokens: 5 } },
  })}\n`;
  // Enlazada: `projects` de uno es la del otro.
  const a = casa({ '.claude': TRABAJO, '.claude-work': TRABAJO });
  mkdirSync(join(a.dir, '.claude', 'projects', 'p'), { recursive: true });
  writeFileSync(join(a.dir, '.claude', 'projects', 'p', 's.jsonl'), linea('r1', a.ahora - HORA));
  symlinkSync(join(a.dir, '.claude', 'projects'), join(a.dir, '.claude-work', 'projects'), 'junction');
  assert.deepEqual([json(a).perfiles[0]!.local?.requests, json(a).perfiles[0]!.local?.transcripciones], [1, 1]);

  // Separadas: se suman, y un request copiado en las dos cuenta una vez.
  const b = casa({ '.claude': TRABAJO, '.claude-work': TRABAJO });
  for (const [n, ids] of [['.claude', ['r1', 'r2']], ['.claude-work', ['r2', 'r3']]] as const) {
    mkdirSync(join(b.dir, n, 'projects', 'p'), { recursive: true });
    writeFileSync(join(b.dir, n, 'projects', 'p', `${n}.jsonl`), ids.map((i) => linea(i, b.ahora - HORA)).join(''));
  }
  assert.equal(json(b).perfiles[0]!.local?.requests, 3);
  const desglose = JSON.parse(qm(b, ['--desglose', '--json', '--sin-codex'])) as { perfiles: { requests: number; compartidaCon: string[] }[] };
  assert.deepEqual(desglose.perfiles.map((p) => [p.requests, p.compartidaCon]), [[3, ['.claude-work']]]);
});

// ── de quién es cada lectura ──────────────────────────────────────────────

test('después de un login no se muestra el número de la cuenta anterior', () => {
  const c = casa({ '.claude': PERSONAL, '.claude-work': TRABAJO });
  const trabajo = leerCuenta(join(c.dir, '.claude-work'))!.id!;
  // Lo que quedó de cuando `.claude` estaba en la cuenta de trabajo.
  guardar(c, 'endpoint.json', {
    '.claude': { hace: MIN, sesion: 57, semanal: 61, cuenta: trabajo },
    '.claude-work': { hace: MIN, sesion: 57, semanal: 61, cuenta: trabajo },
  });
  const [personal, work] = json(c, '--breve').perfiles;
  assert.equal(personal!.cuota.estado, 'sin-cache');
  assert.equal(work!.cuota.semanal?.porcentaje, 61);
});

test('la statusline marca de qué cuenta es, y lo guardado de otra no le gana', () => {
  const c = casa({ '.claude': PERSONAL });
  // Otra cuenta, con un reinicio más lejano: antes quedaba pegada hasta ese día.
  guardar(c, 'statusline.json', { '.claude': { hace: MIN, sesion: 57, semanal: 61, cuenta: 'otra', reinicia: 160 * HORA } });
  const seg = (ms: number): number => Math.floor((c.ahora + ms) / 1000);
  const entrada = JSON.stringify({ rate_limits: {
    five_hour: { used_percentage: 5, resets_at: seg(2 * HORA) },
    seven_day: { used_percentage: 14, resets_at: seg(48 * HORA) },
  } });
  assert.match(qm(c, ['--statusline', ...SOLO_CLAUDE], {}, entrada), /main 5\/14%/);
  const guardado = JSON.parse(readFileSync(join(c.dir, 'cache', 'quartermaster', 'statusline.json'), 'utf8')) as Record<string, { cuenta: string }>;
  assert.equal(guardado['.claude']!.cuenta, leerCuenta(join(c.dir, '.claude'))!.id);
});

test('una sesión quieta en un perfil no tapa a la del otro', () => {
  const c = casa({ '.claude': TRABAJO, '.claude-work': TRABAJO });
  // `.claude` redibujó recién, pero con el número de hace horas.
  guardar(c, 'statusline.json', {
    '.claude': { hace: 0, sesion: 20, semanal: 50 },
    '.claude-work': { hace: MIN, sesion: 57, semanal: 61 },
  });
  assert.equal(qm(c, ['--breve', ...SOLO_CLAUDE]), 'main+work 57/61%\n');
});

// ── a cuál pasarse ────────────────────────────────────────────────────────

test('--mejor compara cuentas: la repetida entra una vez, con su lectura más nueva', () => {
  const c = casa({ '.claude': TRABAJO, '.claude-work': TRABAJO, '.claude-yo': PERSONAL });
  guardar(c, 'endpoint.json', {
    '.claude': { hace: 3 * HORA, sesion: 1, semanal: 5 },
    '.claude-work': { hace: MIN, sesion: 1, semanal: 90 },
    '.claude-yo': { hace: MIN, sesion: 1, semanal: 40 },
  });
  const d = JSON.parse(qm(c, ['--mejor', '--json'])) as { orden: { perfil: string; libre: number }[] };
  // Con la lectura vieja de `.claude` ganaba esa cuenta, que está al 90 %.
  assert.deepEqual(d.orden.map((x) => [x.perfil, x.libre]), [['.claude-yo', 60], ['.claude', 10]]);
});

test('--aviso no manda al otro perfil de la misma cuenta', () => {
  const c = casa({ '.claude': TRABAJO, '.claude-work': TRABAJO });
  guardar(c, 'endpoint.json', {
    '.claude': { hace: 3 * HORA, sesion: 1, semanal: 5 },
    '.claude-work': { hace: MIN, sesion: 1, semanal: 95 },
  });
  const salida = qm(c, ['--aviso'], { CLAUDE_CONFIG_DIR: join(c.dir, '.claude-work') });
  assert.match(salida, /work: weekly_all al 95 %/);
  assert.doesNotMatch(salida, /libre/);
});

// ── preguntar una vez ─────────────────────────────────────────────────────

describe('consultarCuotaDeCuenta', () => {
  const dos = [perfil('.claude', 'x'), perfil('.claude-work', 'x')];
  const ok: ResultadoCuota = { estado: 'ok', origen: 'endpoint', medidoEn: new Date(), ventanas: [] };
  const correr = async (respuestas: Record<string, ResultadoCuota>) => {
    const preguntados: string[] = [];
    const r = await consultarCuotaDeCuenta(dos, async (p) => {
      preguntados.push(p.nombre);
      return respuestas[p.nombre]!;
    });
    return { preguntados, quien: r.perfil.nombre, estado: r.cuota.estado };
  };
  // Sin esto leería los frenos de verdad de quien corre los tests.
  process.env['XDG_CACHE_HOME'] = mkdtempSync(join(tmpdir(), 'qm-misma-cuenta-cache-'));

  test('si el primero contesta, no se pregunta de nuevo', async () => {
    assert.deepEqual(await correr({ '.claude': ok, '.claude-work': ok }), { preguntados: ['.claude'], quien: '.claude', estado: 'ok' });
  });

  test('con el token vencido se prueba el otro', async () => {
    const r = await correr({ '.claude': { estado: 'vencida' }, '.claude-work': ok });
    assert.deepEqual(r, { preguntados: ['.claude', '.claude-work'], quien: '.claude-work', estado: 'ok' });
  });

  test('si ninguno puede, se explica el primero', async () => {
    const r = await correr({ '.claude': { estado: 'vencida' }, '.claude-work': { estado: 'sin-credencial' } });
    assert.deepEqual([r.quien, r.estado], ['.claude', 'vencida']);
  });

  test('un 429 a uno frena la cuenta: no se prueba con el token del otro', async () => {
    const carpeta = join(process.env['XDG_CACHE_HOME']!, 'quartermaster');
    mkdirSync(carpeta, { recursive: true });
    writeFileSync(join(carpeta, 'frenos.json'), JSON.stringify({ '.claude-work': iso(Date.now() + HORA) }));
    const r = await correr({ '.claude': ok, '.claude-work': { estado: 'error', detalle: 'HTTP 429' } });
    assert.deepEqual(r.preguntados, ['.claude-work']);
  });
});
