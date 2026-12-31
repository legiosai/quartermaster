// El tablero del navegador muestra mails y rutas de casa: sólo contesta a quien
// lo pide por un nombre local.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

const QM_WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'qm-web');

async function puertoLibre(): Promise<number> {
  const s = net.createServer().listen(0, '127.0.0.1');
  await once(s, 'listening');
  const { port } = s.address() as net.AddressInfo;
  s.close();
  await once(s, 'close');
  return port;
}

function pedir(port: number, host: string, ruta = '/'): Promise<number> {
  return new Promise((resolver, rechazar) => {
    http.get({ host: '127.0.0.1', port, path: ruta, headers: { host }, timeout: 5000 }, (r) => {
      r.resume();
      resolver(r.statusCode ?? 0);
    }).on('error', rechazar);
  });
}

test('qm-web contesta sólo por un nombre local', async () => {
  const port = await puertoLibre();
  const hijo = spawn(process.execPath, [QM_WEB, `--puerto=${port}`, '--sin-abrir'], { stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    await once(hijo.stdout, 'data');
    for (const host of [`127.0.0.1:${port}`, `localhost:${port}`, 'LOCALHOST:9000', `[::1]:${port}`, '127.0.0.1']) {
      assert.equal(await pedir(port, host), 200, host);
    }
    for (const host of [`otro.example:${port}`, 'localhost.otro.example', '127.0.0.1.otro.example']) {
      assert.equal(await pedir(port, host), 421, host);
      assert.equal(await pedir(port, host, '/api/estado'), 421, host);
    }
  } finally {
    hijo.kill();
  }
});
