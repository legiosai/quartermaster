<div align="center">

<img src="docs/img/logo-256.png" alt="" width="96" height="96">

# quartermaster

**Cuánta cuota te queda, en todas tus cuentas de agentes.**
Cada perfil de Claude Code —no sólo el de por defecto— más Codex, Antigravity y
los proveedores que guarda opencode.

[Landing](https://quartermaster.legios.com.ar/) ·
[Instalar](#instalar) ·
[Releases](https://github.com/legiosai/quartermaster/releases) ·
[Seguridad](SECURITY.md#seguridad) ·
[In English](README.md) ·
MIT

<sub>Un instrumento de</sub><br>
<a href="https://github.com/legiosai"><picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/legios.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/legios-claro.svg">
  <img alt="Legios" src="docs/legios-claro.svg" width="132" height="43">
</picture></a>

<img src="docs/img/barra.png" alt="La barra de arriba de GNOME con un medidor y un número por cuenta" width="480">

</div>

```sh
brew install legiosai/tap/quartermaster        # macOS y Linux
npm install -g @legios/quartermaster           # en cualquier lado
```

<div align="center"><sub>Después, <code>qm</code>. El detalle, la barra y Windows: <a href="#instalar">Instalar</a>.</sub></div>

> **Misión.** Que nadie se entere de que se quedó sin cuota chocándose contra el
> límite.

## El problema

Claude Code soporta varios perfiles vía `CLAUDE_CONFIG_DIR`, y cada perfil tiene
su cuenta y su credencial. Un asiento de trabajo y una suscripción personal en
la misma laptop es lo normal.

Hay monitores que siguen varias cuentas. El que lee **una** sola credencial, la
del directorio por defecto, se pierde las demás. En la máquina donde se escribió
esto, eso era leer `~/.claude`, que está vacío, mientras las dos cuentas reales
viven en `~/.claude-personal` y `~/.claude-teams`. Lo que se observó fue un
monitor polleando cada 120 segundos durante horas, escribiendo
`credential expired — gating poll` en su log, y mostrando nada.

quartermaster encuentra todas las cuentas, y el número lo saca del disco.

## Instalar

```sh
brew install legiosai/tap/quartermaster        # macOS y Linux
npm install -g @legios/quartermaster           # cualquier lado
```

**La barra, en las tres:** la primera vez que corrés `qm` en una terminal,
pregunta una sola vez si lo ponés en la barra y que arranque en cada inicio de
sesión — la barra de menú en macOS, la de arriba en GNOME, la bandeja en
Windows. El install no puede: brew no deja arrancar nada desde una fórmula, el
`.deb` deja los archivos y se va, el postinstall de npm tampoco registra nada, y
una herramienta que lee tokens OAuth no debería registrar agentes de arranque
que nadie pidió. Sin la pregunta: `brew services start quartermaster` en macOS,
`bin/qm-tray --instalar-arranque` en Windows desde WSL, y en Linux

```sh
qm-indicator --instalar-extension   # el item propio: un click abre el panel
qm-indicator --instalar-arranque    # y arrancalo una vez: qm-indicator &
```

Decir que sí en Linux **también instala la extensión de GNOME**, que es la que
hace que un click abra el panel: sin ella el item lo hospeda AppIndicator y el
click cae al menú de GTK, el que no sostiene el agarre y se cierra apenas lo
tocás. GNOME no carga una extensión recién instalada en Wayland, así que si hizo
falta instalarla la frase final lo dice y hay que cerrar sesión una vez.

**Varios monitores en GNOME.** Si usás App Icons Taskbar, activá el panel en
todos los monitores. Cada barra muestra los mismos medidores y abre el menú
en su propia pantalla. Un solo indicador consulta la cuota para todas.

La pregunta sólo aparece si hay dónde mostrarlo: sesión gráfica, `python3-gi` con
`AyatanaAppIndicator3`, y un host para el item —una extensión ya puesta, o
GNOME Shell donde instalar la nuestra—. Sin eso el proceso arrancaría igual y no
se vería nada arriba, que es peor que no ofrecer. `qm --diagnostico` dice cuál
falta.

**Windows:** el instalador de la [última
release](https://github.com/legiosai/quartermaster/releases/latest). Por usuario
y sin UAC: deja `qm` en el `PATH`, la bandeja en el menú Inicio y, si dejás
marcada la tarea, la bandeja arrancando sola.

**Debian y Ubuntu:** el `.deb` de esa misma release, o el repo de apt firmado:

```sh
sudo install -d -m 0755 /etc/apt/keyrings
curl -fsSL https://quartermaster.legios.com.ar/apt/legios.gpg \
  | sudo tee /etc/apt/keyrings/legios.asc >/dev/null
echo "deb [signed-by=/etc/apt/keyrings/legios.asc] \
  https://quartermaster.legios.com.ar/apt stable main" \
  | sudo tee /etc/apt/sources.list.d/legios.list >/dev/null
sudo apt update && sudo apt install quartermaster
```

**Arch:** hay un `PKGBUILD` en [`paquetes/aur/`](paquetes/aur/PKGBUILD) — todavía no está en el AUR.
**Nix:** `nix run github:legiosai/quartermaster`.

O desde el repo, sin instalar nada global:

```sh
git clone https://github.com/legiosai/quartermaster && cd quartermaster
npm install && make instalar    # deja `qm` en ~/.local/bin
```

Necesita **Node >= 22.6**: `qm` lee el TypeScript sin paso de build, y eso
recién existe desde ahí. El lanzador lo busca en el `PATH`, en nvm, en fnm y en
volta; si no encuentra uno que sirva, lo dice y explica cómo conseguirlo en vez
de morir con un error de sintaxis.

**El completado** de bash y zsh —las banderas, y los nombres de tus cuentas
para `--solo=`, `--ocultar=` y `--cuentas=`— viene con el `.deb` y con `make
instalar`. Los archivos están en [`paquetes/completions/`](paquetes/completions/).

## Uso

```sh
qm                  # cuota y consumo de cada cuenta
qm --statusline     # un renglón para el statusLine de Claude Code, que además
                    # guarda la cuota que Claude Code le pasa: sin red ni credencial
qm --breve          # la parte de cuota de ese renglón, sin leer stdin
qm --todas          # las cuentas dormidas enteras, no un renglón cada una al pie
qm --json           # lo mismo, para scripts y paneles
qm --refrescar      # además le pregunta al endpoint (necesita token vigente)
qm --watch 60       # se redibuja cada N segundos
qm --umbral=80      # sale 3 si alguna barra pasa el N %
qm --esperar        # no vuelve hasta que baje:  qm --esperar && codex ...
qm --mejor -- claude  # arranca claude en el perfil con más margen
qm --aviso          # hook de UserPromptSubmit: avisa adentro de Claude Code
qm --desglose       # en qué se fue la cuota de la semana — sólo disco, nunca red
qm --idioma=en      # esta corrida en inglés (o =es); QM_IDIOMA lo deja fijo
```

En el `settings.json` de Claude Code:

```json
{ "statusLine": { "type": "command", "command": "qm --statusline" } }
```

**Ponelo aunque nunca mires el renglón.** Claude Code ya no deja la cuota en
`.claude.json` en cada uso; lo que sí hace es pasarle al comando de la
statusline un objeto `rate_limits` en cada redibujo —la sesión y la semanal de
la última respuesta de la API—. `qm --statusline` lo guarda por perfil, y
entonces todos los demás `qm` (la terminal, `--json`, los paneles) tienen un
número de hace segundos que no costó ningún pedido. Trae sólo esas dos barras,
así que se **superpone** a la última lectura del endpoint en vez de
reemplazarla: una barra por modelo que la statusline no conoce conserva su
valor y muestra su propia edad.

¿Ya tenés un script de statusline? Pasale el evento y mostrá lo que devuelve:
`echo "$input" | qm --statusline`.

```
ctx 182k · caché 12m · personal 23/75%! · teams 9/42% · codex 49/59%
```

Los dos primeros tramos son de la sesión que dibuja, y dicen cuánto va a costar
el *próximo* prompt: el tamaño del contexto (amarillo desde 400k: los prompts de
ese tamaño fueron el 35 % del costo ponderado de una semana medida, con el 16 %
de los requests) y cuánto le queda caliente al cache del prompt. Cuando se
enfría dice `caché fría (+181k)`: el próximo request reescribe esos tokens de
cache, y ése es el momento de elegir entre `/clear` y seguir. `--breve` imprime
sólo la parte de cuota.

**Dos números por cuenta a propósito**: el primero es la sesión y el segundo la
barra que te frena antes. Contestan preguntas distintas —«¿puedo seguir ahora?»
y «¿llego al final de la semana?»— y una sola de las dos es media respuesta.

Una barra de un modelo dice cuál: `main 75% Fable`. Una que el servidor manda
sin nombre no entra en el renglón hasta el 90 % —donde `--aviso` empieza a
avisar— y ahí aparece con su nombre, `main 92% iguana_necktie`; por debajo se ve
la semanal. La tabla completa muestra siempre todas las barras.

### Idioma

`qm` habla castellano o inglés, y lo elige por el locale como cualquier
programa de terminal: el primero que no esté vacío de `LC_ALL`, `LC_MESSAGES` y
`LANG` —`es*` es castellano, cualquier otro (incluidos `C` y `C.UTF-8`) es
inglés— y en Windows, donde esas variables suelen no estar, la configuración
regional del sistema. `QM_IDIOMA=es` o `QM_IDIOMA=en` lo fija para siempre, y
`--idioma=` para una corrida. **Ojo:** una máquina con `LC_ALL=C.UTF-8` o
`LANG=en_US.UTF-8` —muy común aunque quien la usa hable castellano— ve `qm` en
inglés hasta que se le pone `QM_IDIOMA=es`. El hook `--aviso` corre con el
entorno de Claude Code, así que su aviso sigue la misma regla: `QM_IDIOMA=es`
exportada en la shell desde la que se abre Claude Code lo pone en castellano.

`--json` es la excepción. Los cuatro paneles dibujan sus frases (`frase`,
`nombre`, `credencial`, `porque`) al lado de rótulos propios que siguen en
castellano, y un panel con la mitad de las palabras en cada idioma se lee peor
que uno entero en castellano. Así que el texto del JSON queda en castellano
salvo que se pida otro idioma a propósito con `QM_IDIOMA` o `--idioma`. Las
claves no cambian nunca.

## Antes de la pared

**`qm --mejor`** elige el perfil de Claude con más margen ahora: la barra que
frena más baja; una proyección que llega al 100 % antes del reinicio le juega
en contra; a igual margen, la sesión más vacía. Una ventana cuyo reinicio ya
pasó es *desconocida*, no 0 %. Los perfiles sin sesión o sin número guardado
quedan afuera.

```sh
qm --mejor -- claude        # arranca claude ahí
qm --mejor                  # sólo el directorio, para scripts
qm --mejor --json           # el orden entero, y por qué
```

Para arrancar, la forma con `--`. `CLAUDE_CONFIG_DIR=$(qm --mejor) claude` está
mal para el perfil por defecto: con la variable puesta —aunque apunte a
`~/.claude`— Claude Code lee `~/.claude/.claude.json` en vez de
`~/.claude.json`, y en macOS deja de mirar el llavero: es otro perfil, sin
sesión. `qm --mejor -- …` saca la variable para el perfil por defecto.

**`qm --aviso`** es un hook que te avisa *adentro* de Claude Code, que es donde
estás mirando, antes de que la barra te frene. En el `settings.json` del perfil:

```json
{
  "hooks": {
    "UserPromptSubmit": [
      { "hooks": [{ "type": "command", "command": "qm --aviso" }] }
    ]
  }
}
```

```
qm · main: iguana_necktie al 92 % · se reinicia en 3d7h. teams tiene 94 % libre: CLAUDE_CONFIG_DIR=~/.claude-teams claude
```

Habla cuando la barra que frena pasa el 90 % (`--umbral=N`), otra vez en 95 y
en 100, y cuando la proyección dice que llegás al 100 % antes del reinicio en
menos de 30 minutos: una vez por escalón y por ventana, así que no se repite en
cada prompt. El mensaje va en `systemMessage`, que Claude Code te muestra a vos
y no al modelo; nunca frena el prompt y siempre sale 0. Sólo disco, como
`--breve`: lee lo que dejaron `qm --statusline` y la barra, así que necesita que
alguno de los dos tenga un número.

## ¿En qué se fue?

`qm` dice cuánto queda; `qm --desglose` dice qué lo gastó. Lee las mismas
transcripciones y desglosa los últimos 7 días (`--dias=N` para otra ventana),
un bloque por cuenta.

Arranca con **qué hacer**: a lo sumo tres consejos por cuenta, cada uno con el
número medido en el que se apoya, ordenados por cuánto del costo explican:
prompts de 400k o más (`/compact` o `/clear` antes), cache reescrito después de
una pausa, un tipo de agente que cuesta por request lo mismo que el hilo
principal (un `fork` arrastra la conversación entera) cuando hay uno más barato
de uso común, o unas pocas sesiones que se llevan la semana. Un consejo aparece
sólo si su número pasa un umbral: una cuenta sin nada que corregir no recibe
consejos genéricos. Después, la evidencia:

- **Costo por clase de token.** Cada token se pondera por su precio relativo en
  la API —lectura de cache 0,1, escritura de cache 1,25 (TTL de 5 minutos) o 2
  (TTL de 1 hora), entrada 1, salida 5— como **aproximación** de cuánto drena
  la cuota. Anthropic no publica cómo pondera la suscripción, y la salida lo
  dice cada vez.
- **Costo por tamaño del prompt**, en tramos de `<50k` a `>700k`, y cuánto
  salió de prompts de 400k o más.
- **Cache reconstruido**: los requests que escribieron más de 20k de cache sin
  ser el primero de su transcripción, por cuánto estuvo quieto el cache (más
  de una hora, de 5 a 60 minutos, o nada) y por hilo principal o subagente.
- **Subagentes**: el hilo principal contra cada tipo de agente.
- **Las sesiones más caras**: requests, contexto máximo y mediano,
  compactaciones y duración, con el directorio del proyecto — nunca el
  contenido de un mensaje.

Se deduplica por id de mensaje y de request, porque una respuesta con varios
bloques se escribe una vez por bloque con el mismo usage. Codex entra si está
instalado: sus rollouts traen el uso de cada request, pero no las escrituras de
cache ni los subagentes, y la salida lo dice en vez de mostrar ceros. `--json`
da los mismos números para un script, y `--redactado` además cambia cada
directorio de proyecto por `proyecto 1`, `proyecto 2`… y saca los ids de
sesión, para poder pegarlo en un lugar público. Leer una semana —unos 2 GB
entre dos perfiles— tarda unos dos segundos; ver
[`numeros/desglose.md`](numeros/desglose.md).

## Dónde se ve

| | |
|---|---|
| **Terminal** | `qm`, y `qm --breve` para la statusline: no lee transcripciones, así que tarda milisegundos |
| **GNOME** | un item en la barra de arriba, con el panel al primer click. Trae su propia extensión, porque la de AppIndicator se queda con el click izquierdo |
| **macOS** | la barra de menú: la marca del proveedor, el medidor y el porcentaje que queda de cada cuenta |
| **Windows** | el área de notificación: un ícono por cuenta, con su medidor y el porcentaje que queda |
| **Navegador** | `qm-web` — un tablero local, sólo en `127.0.0.1`. Anda en cualquier lado |
| **waybar** | [`paquetes/waybar/`](paquetes/waybar/) — para Hyprland, Sway y river |

Todos SÓLO dibujan: el CLI resuelve qué barra manda y emite la respuesta
resuelta en `qm --json`. Ningún renderer reimplementa una regla — y eso tiene
una cicatriz atrás, porque la misma función llegó a estar en Python, JavaScript
y Swift al mismo tiempo.

## Qué lee y qué sale de la máquina

El número **no necesita red ni credencial**: Claude Code deja la última
respuesta de cuota en el `.claude.json` de cada perfil, así que se lee del
disco. Por eso anda aunque el token esté vencido, que es el estado exacto en el
que murió el monitor que motivó todo esto.

Lo único que sale es un pedido por vendor, y sólo cuando lo pedís
(`--refrescar`, o `--calentar`, que es lo que corren los paneles):

```
GET https://api.anthropic.com/api/oauth/usage
GET https://api.z.ai/api/monitor/usage/quota/limit     # sólo si usás z.ai
```

Cada uno al mismo host con el que esa herramienta ya habla, con la credencial
que ya tenés y preguntando por tu propia cuenta, con piso de 60 s. Sin cuenta,
sin nube, sin telemetría, y con cero dependencias de runtime. **Nunca refresca
un token** — non-goal cerrado, y con test.

El de z.ai es la excepción al «sin credencial», y conviene saber para qué lado
corre: opencode guarda los planes de GLM, MiniMax y Kimi como API keys, y esos
planes no dejan ningún porcentaje en el disco. Por eso las filas de opencode
muestran lo que el disco puede probar —tokens gastados, y la fecha de reinicio
que ya te dijo un `429`— y el porcentaje recién cuando lo pedís una vez. Queda
cacheado como cualquier otro número, así que los paneles muestran la barra sin
tocar la clave nunca.

La tabla completa está en [`SECURITY.md`](SECURITY.md#seguridad).

## Los gestores de paquetes

Un tag publica en todos. `git push origin v0.1.7` dispara el workflow de
release, que arma cada artefacto y lo empuja a cada canal que tenga su secreto
configurado — y deja dicho en el log cuáles se salteó y por qué.

| | Instalar | Qué lleva | Lo publica |
|---|---|---|---|
| **npm** | `npm install -g @legios/quartermaster` | el tarball con `dist/`, **con provenance** | el tag, solo |
| **Homebrew** | `brew install legiosai/tap/quartermaster` | la fórmula, del tarball del tag | el tag, solo |
| **apt** | `sudo apt install quartermaster` | un repo **firmado**, así que `apt upgrade` trae la nueva sola | el tag, solo |
| **`.deb`** | `sudo apt install ./quartermaster_*.deb` | el mismo paquete, suelto | colgado de la release |
| **Instalador de Windows** | `quartermaster-<v>-setup.exe` | por usuario, sin UAC: `qm` en el `PATH` y la bandeja en el menú Inicio | colgado de la release |
| **scoop** | `scoop install quartermaster` | el zip portable, sin instalador | el tag, solo |
| **AUR** | todavía no está — `makepkg -si` desde [`paquetes/aur/`](paquetes/aur/PKGBUILD) | el `PKGBUILD`, con un `nodejs>=22.6` de verdad | todavía no: apagado hasta que exista la cuenta del AUR |
| **Nix** | `nix run github:legiosai/quartermaster` | el flake, con su Node adentro del cierre | no hay nada que publicar |
| **GNOME Extensions** | todavía no está en el sitio — `qm-indicator --instalar-extension` instala la copia que viene en el paquete | la extensión del Shell | **a mano** — no tiene API de subida, y cada versión la revisa una persona |
| **waybar** | copiar `paquetes/waybar/` | un módulo para Hyprland, Sway y river | se copia a mano |

La única excepción es extensions.gnome.org, que no tiene API para subir. La
release te lo recuerda, con el link al artefacto.

Cortar una versión es un comando:

```sh
./scripts/cortar-release.sh patch     # mueve la versión en los siete lugares,
                                      # corre los gates, comitea y etiqueta
git push origin main && git push origin v0.1.7
```

Lo que hay que tener configurado en cada canal está en
[`paquetes/README.md`](paquetes/README.md).

## Lo demás

- **[`SOUL.md`](SOUL.md)** — la misión, la métrica y los non-goals cerrados.
- **[`BITACORA.md`](BITACORA.md)** — la bitácora entera, que es el README que
  este repo tuvo hasta 0.1.6: cómo se llegó a cada decisión, con los errores
  adentro. Tres arquitecturas para el panel de GNOME antes de que una aguantara,
  una suposición sobre la barra de macOS que resultó falsa, un gate que miraba
  una función de 1500 líneas, y un paquete de npm que instalaba y no arrancaba.
- **[`CONTRIBUTING.md`](CONTRIBUTING.md)** — las tres reglas raras: todo se
  mide, los renderers sólo dibujan, los gates se prueban en rojo.
- **[`docs/esquema-json.md`](docs/esquema-json.md)** — el contrato de
  `qm --json`, si vas a escribir un consumidor.
- **[`numeros/`](numeros/)** — las mediciones, una por hito.

El código y sus comentarios están en castellano; lo que mira hacia afuera, en
inglés. Es a propósito, y `CONTRIBUTING.md` dice por qué.

## Licencia

MIT. Es la excepción a propósito: el núcleo de Legios —cartographer, healer,
pipeline— es propietario, y se publica lo que sirve suelto. Esto sirve suelto.

---

<div align="center">

<a href="https://github.com/legiosai"><picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/legios.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/legios-claro.svg">
  <img alt="Legios" src="docs/legios-claro.svg" width="150" height="49">
</picture></a>

<sub>Construido por Valentín Torassa y Sol Soletti.</sub>

</div>
