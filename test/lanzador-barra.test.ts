// bin/qm-barra: «ya está andando» sólo cuando de verdad hay una barra andando.
//
// El lanzador buscaba con `pgrep -f` cualquier proceso que NOMBRARA el binario. El
// 2026-12-23, al reiniciar la barra después de un `brew upgrade`, encontró al
// comando que la estaba esperando, dijo «ya está andando» y salió con 0: la barra
// quedó cerrada y `brew services` la dio por terminada bien.

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { PATRON_BARRA_MAC } from '../src/adapters/barra.ts';

const RAIZ = new URL('..', import.meta.url).pathname;
const opciones = { skip: process.platform === 'win32' ? 'el lanzador es de macOS' : false };

function ejecutable(ruta: string, cuerpo: string): void {
  writeFileSync(ruta, `#!/bin/sh\n${cuerpo}\n`);
  chmodSync(ruta, 0o755);
}

/** Un binario ya «compilado» que dice que arrancó, y un macOS de mentira para que corra en Linux. */
function preparar(prefijo = 'qm-lanzador-'): { binario: string; lanzar: () => ReturnType<typeof spawnSync> } {
  const dir = mkdtempSync(join(tmpdir(), prefijo));
  const bin = join(dir, 'bin');
  const cache = join(dir, 'quartermaster');
  mkdirSync(bin);
  mkdirSync(cache);
  ejecutable(join(bin, 'uname'), 'echo Darwin');
  ejecutable(join(bin, 'swiftc'), 'exit 1');
  const binario = join(cache, 'qm-barra');
  ejecutable(binario, 'echo ARRANCO');
  const env = { ...process.env, HOME: dir, XDG_CACHE_HOME: dir, PATH: `${bin}${delimiter}${process.env['PATH'] ?? ''}` };
  return { binario, lanzar: () => spawnSync('sh', [join(RAIZ, 'bin', 'qm-barra')], { env, encoding: 'utf8', timeout: 20_000 }) };
}

/** Un proceso vivo con esa línea de comando, hasta que termine `hacer`. */
async function conProceso(argv0: string, args: string[], hacer: () => void): Promise<void> {
  const p = spawn(process.execPath, ['-e', 'console.log("listo"); setTimeout(() => {}, 30000)', ...args], {
    argv0,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  try {
    await new Promise((listo) => p.stdout.once('data', listo));
    hacer();
  } finally {
    p.kill('SIGKILL');
  }
}

test('alguien que sólo nombra el binario no es la barra', opciones, async () => {
  const { binario, lanzar } = preparar();
  await conProceso('editor', [binario], () => {
    const r = lanzar();
    assert.equal(r.stdout, 'ARRANCO\n', String(r.stderr));
  });
});

test('con la barra andando no se abre otra', opciones, async () => {
  // La ruta va adentro de un patrón: con caracteres de regex tiene que dar igual.
  for (const prefijo of ['qm-lanzador-', 'qm-lanzador (a+b)-']) {
    const { binario, lanzar } = preparar(prefijo);
    await conProceso(binario, [], () => {
      const r = lanzar();
      assert.equal(r.stdout, '', prefijo);
      assert.match(String(r.stderr), /ya está andando/);
    });
  }
});

test('qm busca la barra con la misma regla', () => {
  const es = (comando: string): boolean => new RegExp(PATRON_BARRA_MAC).test(comando);
  assert.ok(es('/Users/u/.cache/quartermaster/qm-barra'));
  assert.ok(es('/Users/u/.cache/quartermaster/qm-barra --captura x.png'));
  assert.ok(!es('vim /Users/u/.cache/quartermaster/qm-barra'));
  assert.ok(!es('/usr/bin/swiftc -O x/qm-barra.swift -o /Users/u/.cache/quartermaster/qm-barra'));
  assert.ok(!es('/bin/sh /opt/homebrew/opt/quartermaster/bin/qm-barra'));
});
