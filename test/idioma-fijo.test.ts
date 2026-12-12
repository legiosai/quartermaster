// `qm --fijar-idioma`: el idioma elegido una vez, para la terminal y waybar.
//
// Lo que importa: que quien no toca nada vea lo de siempre (waybar en inglés,
// el JSON en castellano), que lo guardado gane sobre el idioma por defecto de
// un panel pero pierda contra `--idioma=`, y que el valor viaje en el JSON
// para que el panel no lo decida por su cuenta.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const RAIZ = new URL('..', import.meta.url).pathname;

function casaVacia(): { env: NodeJS.ProcessEnv; config: string } {
  const casa = mkdtempSync(join(tmpdir(), 'qm-idioma-'));
  const env = { ...process.env };
  delete env['CLAUDE_CONFIG_DIR'];
  delete env['QM_IDIOMA'];
  delete env['LC_ALL'];
  delete env['LC_MESSAGES'];
  return {
    config: join(casa, 'config', 'quartermaster', 'config.json'),
    env: {
      ...env,
      LANG: 'C.UTF-8',
      HOME: casa,
      USERPROFILE: casa,
      XDG_CACHE_HOME: join(casa, 'cache'),
      XDG_CONFIG_HOME: join(casa, 'config'),
      XDG_DATA_HOME: join(casa, 'data'),
      NO_COLOR: '1',
    },
  };
}

const correr = (env: NodeJS.ProcessEnv, args: string[]) =>
  spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', ...args], { encoding: 'utf8', env, timeout: 30_000 });
const qm = (env: NodeJS.ProcessEnv, args: string[]) => correr(env, [join(RAIZ, 'src', 'cli', 'qm.ts'), ...args]);
const json = (env: NodeJS.ProcessEnv, extra: string[] = []) => {
  const r = qm(env, ['--json', '--breve', '--sin-codex', '--sin-antigravity', ...extra]);
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout) as { idioma: string };
};

test('sin nada fijado: el JSON sigue en castellano y el panel recibe su idioma por defecto', () => {
  const { env } = casaVacia();
  assert.equal(json(env).idioma, 'es');
  assert.equal(json(env, ['--idioma-defecto=en']).idioma, 'en');
  assert.match(qm(env, ['--fijar-idioma']).stdout, /^auto /);
});

test('lo fijado gana sobre el defecto del panel y pierde contra --idioma', () => {
  const { env, config } = casaVacia();
  mkdirSync(join(config, '..'), { recursive: true });
  writeFileSync(config, JSON.stringify({ apariencia: 'minimalista' }));
  const r = qm(env, ['--fijar-idioma=es']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /guardado en ~/);
  assert.deepEqual(JSON.parse(readFileSync(config, 'utf8')), { apariencia: 'minimalista', idioma: 'es' });

  assert.equal(json(env, ['--idioma-defecto=en']).idioma, 'es');
  assert.equal(json(env, ['--idioma=en']).idioma, 'en');
  assert.equal(json({ ...env, QM_IDIOMA: 'en' }).idioma, 'en');
  // La terminal también: con LANG=C sería inglés.
  assert.match(qm(env, ['--help']).stdout, /cuánta cuota te queda/);

  // auto borra el campo y no toca lo demás.
  assert.equal(qm(env, ['--fijar-idioma=auto']).status, 0);
  assert.deepEqual(JSON.parse(readFileSync(config, 'utf8')), { apariencia: 'minimalista' });
  assert.equal(json(env, ['--idioma-defecto=en']).idioma, 'en');
});

test('un idioma desconocido no se guarda', () => {
  const { env, config } = casaVacia();
  const r = qm(env, ['--fijar-idioma=fr']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /es, en, auto/);
  assert.throws(() => readFileSync(config));
});

test('waybar dibuja sus rótulos en el idioma que llega en el JSON', () => {
  const { env } = casaVacia();
  const waybar = (e: NodeJS.ProcessEnv) => {
    const r = correr(e, [join(RAIZ, 'paquetes', 'waybar', 'qm-waybar'), '--qm', join(RAIZ, 'bin', 'qm')]);
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout) as { text: string; tooltip: string };
  };
  // Sin perfiles: lo único que dibuja es su propio aviso, en un idioma u otro.
  assert.equal(waybar(env).text, 'No profiles');
  assert.equal(qm(env, ['--fijar-idioma=es']).status, 0);
  assert.equal(waybar(env).text, 'Sin perfiles');
});

test('waybar con un qm de antes de --idioma-defecto: pide como antes y no se rompe', () => {
  const { env } = casaVacia();
  // Un qm viejo: rechaza --idioma-defecto por stdout con código 2, como 0.1.31,
  // y para el resto es el qm de verdad.
  const dir = mkdtempSync(join(tmpdir(), 'qm-viejo-'));
  const viejo = join(dir, 'qm');
  writeFileSync(viejo, `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args.some((a) => a.startsWith('--idioma-defecto'))) {
  process.stdout.write('opción desconocida: ' + args.find((a) => a.startsWith('--idioma-defecto')) + '\\n');
  process.exit(2);
}
const r = require('node:child_process').spawnSync(${JSON.stringify(join(RAIZ, 'bin', 'qm'))}, args, { stdio: 'inherit' });
process.exit(r.status ?? 1);
`, { mode: 0o755 });
  const r = correr(env, [join(RAIZ, 'paquetes', 'waybar', 'qm-waybar'), '--qm', viejo]);
  assert.equal(r.status, 0, r.stderr);
  const salida = JSON.parse(r.stdout) as { text: string; class: string };
  assert.notEqual(salida.text, 'qm ?', 'no tiene que quedar en error');
  assert.equal(salida.text, 'No profiles');
});
