# paquetes

Las vías por las que alguien puede instalar quartermaster sin clonar el repo, y
qué hay que hacer para publicar cada una.

Esto no es documentación de instalación —eso está en el README— sino la del
otro lado del mostrador: lo que hay que correr y dónde hay que mandarlo cuando
sale una versión.

| Canal | Qué instala | Dónde | Lo dispara el tag | Secreto que necesita |
|---|---|---|---|---|
| npm | el tarball con `dist/` | registry de npm | sí, con provenance | ninguno: trusted publishing (OIDC) |
| Homebrew | la fórmula | `legiosai/homebrew-tap` | sí | `TOKEN_PAQUETES` |
| apt | el repo firmado | `docs/apt/` de la rama `publicacion` (GitHub Pages, por `pages.yml`) | sí | `GPG_PRIVADA` |
| release de GitHub | `.deb`, `setup.exe`, los dos zips | la release | sí | — |
| scoop | el zip portable | `legiosai/scoop-bucket` | sí | `TOKEN_PAQUETES` |
| winget | el instalador | PR a `microsoft/winget-pkgs` | **apagado desde el 2026-10-13** (ver abajo) | `TOKEN_WINGET` |
| AUR | el `PKGBUILD` | `aur.archlinux.org` | **apagado** hasta la variable `AUR_ENABLED=true` (ver abajo) | `AUR_SSH` |
| extensions.gnome.org | el zip de la extensión | el sitio | **no: no tiene API** | — |
| Nix | `flake.nix` | nada: se instala del repo | — | — |
| waybar | `paquetes/waybar/` | se copia a mano | — | — |

**Cada canal se saltea solo si le falta su secreto**, y el resumen al final de
la release dice cuáles quedaron afuera. Una release no se cae porque el AUR
todavía no esté configurado — pero tampoco se hace la que publicó todo.

## Los secretos, y qué tiene que tener cada uno

npm no lleva secreto: publica por trusted publishing (OIDC). El publicador
está cargado en npmjs.com → @legios/quartermaster → Settings → Trusted
Publisher: GitHub Actions, `legiosai/quartermaster`, `release.yml`. Si se
renombra el workflow o el repo, hay que editarlo ahí o npm rechaza el publish.

Los secretos que firman o publican (`GPG_PRIVADA`, `GPG_CLAVE_ID`, `AUR_SSH`)
van en el environment `release`, no en el repo: sólo los ven los jobs que lo
declaran (canales, npm, apt, aur), sólo desde un tag `v*` o main, y cada
corrida espera la aprobación de Valen. Los tokens de brew, scoop y winget
quedan en el repo porque `descargas.yml` también usa `TOKEN_PAQUETES`.

```sh
gh secret set TOKEN_PAQUETES  # brew y scoop: fine-grained, resource owner legiosai,
                              # sólo homebrew-tap y scoop-bucket, Contents: read-write
gh secret set TOKEN_WINGET    # winget: un PAT CLASSIC con public_repo (y nada más).
                              # Si vence, el job falla con «Token was invalid»
                              # y no manda nada: pasó en la release de 0.1.6.
gh secret set GPG_PRIVADA  --env release   # apt: gpg --export-secret-subkeys --armor <ID>, SIN FRASE
gh secret set GPG_CLAVE_ID --env release   # opcional: el ID de la clave, si no es el default
gh secret set AUR_SSH      --env release   # AUR: una clave SSH dedicada, no la de uso general
gh variable set AUR_ENABLED --body true   # AUR: recién cuando la clave esté en la cuenta
```

Por qué son dos tokens de GitHub y no uno, que es la parte que no se ve:

- **`TOKEN_PAQUETES` puede ser fine-grained** y limitado a los dos repos de
  Legios. Es el más chico posible para lo que hace: empujar una fórmula y un
  manifest.
- **`TOKEN_WINGET` tiene que ser classic.** Forkear y abrir PR en
  `microsoft/winget-pkgs` es tocar un repo de otro dueño, y un fine-grained está
  atado a su *resource owner*; `wingetcreate` pide classic con `public_repo`. El
  costo es que un classic escribe en todos los repos públicos de quien lo creó
  — por eso está separado, y por eso se puede no ponerlo: sin él ese canal se
  saltea y los manifests se mandan a mano con `make manifests`.

Y dos detalles que hacen fallar la release si se pasan por alto:

- **`GPG_PRIVADA` tiene que estar exportada sin frase.** `hacer-apt.sh` firma
  con `gpg --batch` y no le pasa ninguna, y en CI no hay nadie para contestar el
  prompt. El workflow lo comprueba y falla temprano con ese mensaje. Conviene
  exportar sólo la SUBCLAVE de firma (`--export-secret-subkeys`): así la
  primaria no sale de la máquina y lo que está en CI se puede revocar sin
  quemar la identidad.
- **Un classic sólo llega a los repos de la organización si la org no los
  restringe** (Settings → Third-party Access → Personal access tokens). Eso no
  se ve por API: hay que mirarlo en la interfaz.

**winget está apagado desde el 2026-10-13, y no es un canal roto.** Un moderador
cerró la validación manual del PR #434699 con la política `noScripts`:
winget-pkgs no acepta aplicaciones que sean scripts, y `qm` es TypeScript que
corre Node, aunque el instalador sea un `.exe`. El PR se cerró, el fork
`legiosai/winget-pkgs` se borró, el secreto `TOKEN_WINGET` se sacó del repo
(la release dice «SIN SECRETO — se saltea») y el workflow «comprobar winget»
quedó deshabilitado. No hay que volver a cargar el token: mandaría otra vez un
paquete que ya rechazaron. Vuelve a tener sentido el día que `qm` salga como
binario compilado. El job, el script y `gate-winget-rojo` siguen en el repo
sin correr; lo que sigue describe cómo funcionaba.

Una nota sobre winget, que es el único que le manda algo a un repo ajeno: el
workflow valida los manifests ANTES de mandar el PR, y del otro lado igual lo
mira una persona. Por eso el disparador es un tag y no un push: no se puede
mandar un PR sin querer.

Y una que se descubrió publicando la 0.1.6: **el PR NO lo arma `wingetcreate`**,
que es la herramienta que Microsoft publica justo para esto. `wingetcreate
submit` forkea siempre a la cuenta dueña del token y no tiene opción para elegir
otro dueño (`--prtitle`, `--replace`, `--token`, `--no-open`, y nada más), así
que la rama de una release de Legios quedaba colgando de una cuenta personal. Lo
arma `scripts/mandar-pr-winget.mjs`, que forkea a **`legiosai/winget-pkgs`**, lo
pone al día con Microsoft, empuja los cuatro manifests y abre el PR — todo por
API, sin clonar un repo de cientos de miles de archivos.

Lo que no cambia: **el autor del PR sigue siendo la persona dueña del token.** En
GitHub un PR lo abre una cuenta de usuario, nunca una organización; lo que vive
en la org es el fork y la rama. Y el CLA de Microsoft lo firma esa persona.

---

## Windows: el instalador

```powershell
powershell -File scripts\hacer-setup.ps1
```

Necesita Inno Setup 6 (`choco install innosetup -y`) y deja en `dist\`:

- `quartermaster-<v>-setup.exe` — el instalador, con sus dos SHA256 impresos;
- `quartermaster-<v>-win.zip` — el mismo contenido sin instalador, para scoop.

El instalador es **por usuario y sin UAC**: deja todo en
`%LOCALAPPDATA%\Programs\quartermaster`, agrega `bin\` al PATH del usuario, crea
los accesos directos y —si se deja marcada la tarea— pone la bandeja en el
arranque. Se desinstala desde «Aplicaciones instaladas», y el desinstalador
cierra la bandeja antes de borrar nada.

Lo que **no** hace: traer Node. Si no hay un Node ≥ 22.6, lo dice al final de la
instalación, preguntándole a `bin\buscar-node.cmd` —el mismo archivo que usa el
CLI— en vez de reimplementar la búsqueda adentro del instalador.

El CI lo compila en cada push (job `bandeja`) y sube el `.exe` como artifact: un
`.iss` roto no se descubre el día de la release.

## winget

```powershell
# 1. armar los artefactos y anotar los dos hashes que imprime
powershell -File scripts\hacer-setup.ps1
# 2. generar los manifests con esos hashes
node scripts/hacer-manifests.mjs --exe <sha256 del exe> --zip <sha256 del zip>
```

Quedan en `dist/paquetes/winget/manifests/l/Legios/Quartermaster/<v>/`. Para
publicar:

1. subir el `.exe` y el `.zip` a la release de GitHub de esa versión (las URLs
   de los manifests apuntan ahí);
2. validar: `winget validate --manifest <ese directorio>`;
3. probar de verdad: `winget install --manifest <ese directorio>`;
4. PR a [`microsoft/winget-pkgs`](https://github.com/microsoft/winget-pkgs) con
   ese directorio tal cual. En la release lo hace
   `scripts/mandar-pr-winget.mjs`, que se puede correr a mano:

```sh
V=0.1.6 DIR=dist/paquetes/winget/manifests/l/Legios/Quartermaster/0.1.6 \
  GITHUB_TOKEN=$(gh auth token) node scripts/mandar-pr-winget.mjs --en-seco
```

`--en-seco` llega hasta comprobar el token y el fork, y para antes de tocar
nada. `--plan` va un paso más: dice si el paquete ya está en el catálogo, si hay
un PR abierto, y qué haría con esta versión — tampoco toca nada.

**Un solo PR mientras el paquete no esté en el catálogo.** Hasta la 0.1.11 cada
release abría su propio «New package»: el 2026-09-14 había seis abiertos, de
0.1.6 a 0.1.11, esperando al mismo moderador voluntario, con el primero validado
desde el día anterior. Se cerraron los cinco viejos a favor del de 0.1.11
(#434699). Ahora, si hay un PR abierto de este paquete —de la versión que sea—,
la release nueva se empuja a esa rama, se le cambia el título y se deja un
comentario para el moderador. Cuando el paquete ya está en el catálogo, cada
versión va en su propio PR, que es lo normal ahí.

**El CLA se contesta en cada PR nuevo.** El bot marca `Needs-CLA` en cada PR
aunque la cuenta ya haya firmado, y no la saca hasta que se le responde en ESE
PR (`@microsoft-github-policy-service agree company="Legios"`). El job lo
responde solo al abrir uno: el token es de la cuenta que firmó.

El manifest declara `OpenJS.NodeJS.LTS` como dependencia: eso es lo que hace que
`winget install Legios.Quartermaster` en una máquina sin Node resuelva las dos
cosas en vez de dejar un comando que no arranca.

**Con una advertencia medida**: el instalador de quartermaster es por usuario y
no pide UAC, pero **el MSI de Node sí**. En una VM sin elevar, ese paso sale
`1602` (el usuario canceló el UAC). O sea que `winget install` en una máquina
sin Node va a mostrar un prompt de administrador que no es nuestro.

## scoop

El mismo generador deja `dist/paquetes/scoop/quartermaster.json`. Va a un bucket
—[`legiosai/scoop-bucket`](https://github.com/legiosai/scoop-bucket), que ya
existe y lo llena el job `scoop` de la release— y se instala así:

```powershell
scoop bucket add legios https://github.com/legiosai/scoop-bucket
scoop install quartermaster
```

Trae `checkver`/`autoupdate` apuntando a las releases, así que las versiones
siguientes las puede levantar el bot de scoop sin tocar el JSON a mano.

## extensions.gnome.org

```sh
make extension-zip     # deja dist/quartermaster@legios.shell-extension.zip
```

El script valida lo que el sitio rechaza y no se ve mirando el directorio:
`metadata.json` y `extension.js` en la RAÍZ del zip (no adentro de una carpeta
con el uuid), el `stylesheet.css` adentro, que el uuid coincida con el
directorio y que el `metadata.json` **no** traiga `"version"` — ese número lo
pone el sitio, lo nuestro va en `version-name`.

El script corre además **`shexli`**, el analizador estático que recomienda el
propio sitio, y falla si encuentra algo — porque eso mismo lo va a marcar la
revisión. La primera vez que se corrió sacó dos: señales sin desconectar (la
causa de rechazo más común) y una lectura sincrónica adentro del compositor.

La ficha es
[extension/10949/quartermaster](https://extensions.gnome.org/extension/10949/quartermaster/).
Todavía no es pública, porque el sitio la muestra recién cuando una versión pasa
la revisión. La 0.1.32 se subió el 20/12/2026 y espera revisión. Hasta entonces la
extensión se instala con `qm-indicator --instalar-extension`.

Las versiones nuevas se suben por el mismo formulario, con cuenta propia. Después la
revisa una persona, y lo que mira es:

- que `disable()` deshaga todo lo que hizo `enable()`. Acá: se saca el timeout
  del latido, se cancela el `Gio.FileMonitor` y se destruye el item;
- que no haya código que se ejecute al importar el módulo;
- que quede claro qué hace la extensión y de qué depende. Por eso la
  descripción del `metadata.json` está **en inglés** y dice con todas las letras
  que los números los dibuja el CLI y que sin él no hay nada que mostrar: el
  revisor no tiene por qué adivinarlo, y es la mitad de las devoluciones.

La descripción es lo único del proyecto que está en inglés por decisión y no
por descuido: es la vidriera de un catálogo global.

## AUR

`paquetes/aur/` tiene el `PKGBUILD` y el `.SRCINFO`, los dos en 0.1.6 y
comprobados por `make gate-paquetes` — el AUR rechaza el push si no coinciden, y
el mensaje no dice en qué campo. Falta el `sha256sums`, que se completa con
`updpkgsums` cuando el tag existe y el tarball se puede bajar.

El nombre `quartermaster` está libre en el AUR (comprobado contra la RPC). Para
publicar hace falta una cuenta con clave SSH:

```sh
git clone ssh://aur@aur.archlinux.org/quartermaster.git aur-quartermaster
cp paquetes/aur/PKGBUILD paquetes/aur/.SRCINFO aur-quartermaster/
cd aur-quartermaster && updpkgsums && makepkg --printsrcinfo > .SRCINFO
git add -A && git commit -m "0.1.6" && git push
```

## AUR: el registro está cerrado (2026-09-13)

La clave dedicada ya está generada y `AUR_SSH` puesta, pero **el AUR tiene el
registro de cuentas nuevas pausado**:

> Registration on the AUR is paused while we deal with a wave of automated
> account creation. (HTTP 503)

No hay cola manual ni forma de apurarlo, y ellos mismos piden no reintentar por
script. Se anuncia cuando reabre en `aur-general` y en el feed de noticias de
Arch.

Así quedó desde la 0.1.16 hasta la 0.1.23: el job corría, el clone por SSH era
rechazado (`Permission denied (publickey)`) y el `resumen` salía en rojo en
cada release, con razón — un canal con su secreto puesto que no publica es un
canal roto. Por eso el AUR ahora pide además **la variable del repo
`AUR_ENABLED=true`**: sin ella el job no corre y el resumen dice «apagado», que
es una decisión y no un olvido, sin tener que borrar la clave.

Para prenderlo: crear la cuenta, pegar la clave pública de `AUR_SSH` en el
perfil, probar que el clone entra, y recién ahí la variable. El paquete se crea
solo en el primer push.

```sh
ssh -i <la clave> aur@aur.archlinux.org help     # tiene que contestar, no «Permission denied»
gh variable set AUR_ENABLED --body true -R legiosai/quartermaster
```

Para dejarlo apagado no hay que hacer nada: el README ya dice que el paquete
todavía no está.

## Nix

`flake.nix` en la raíz. No hay nada que publicar: se instala apuntando al repo.

```sh
nix run github:legiosai/quartermaster
```

## completado de bash y zsh

`paquetes/completions/` tiene `qm.bash` y `_qm`. Los instalan el `.deb` (en
`/usr/share/bash-completion/completions/` y `/usr/share/zsh/vendor-completions/`)
y `make instalar` (enlazados en `~/.local/share/`; zsh necesita ese directorio
en el `fpath`, y `make instalar` lo dice).

Las banderas están escritas a mano en los dos, y eso es una copia de las de
`qm --help`. Lo que impide que se quede vieja en silencio es
`test/completado.test.ts`: compara las tres listas y sale en rojo si una
bandera de la ayuda falta en un archivo, o si un archivo ofrece una que la
ayuda ya no tiene. Los nombres de las cuentas no se copian: salen de
`qm --json --breve`.

Falta en Homebrew y en el `PKGBUILD`: los dos instalan desde el tarball del
tag, y los archivos recién van a estar en el de la versión que siga. Ahí son
dos líneas en cada uno.

## waybar

`paquetes/waybar/` tiene el módulo (`qm-waybar`), el pedazo de config y el CSS.
Se copia a mano; no hay catálogo. Es la superficie que faltaba para Hyprland,
Sway y river, que es justo donde el indicador de GNOME no sirve.

```sh
sudo install -m755 paquetes/waybar/qm-waybar /usr/local/bin/qm-waybar
install -d "${XDG_DATA_HOME:-$HOME/.local/share}/fonts/quartermaster"
install -m644 paquetes/waybar/quartermaster-providers.ttf src/render/dashboard/providers.json "${XDG_DATA_HOME:-$HOME/.local/share}/fonts/quartermaster/"
fc-cache "${XDG_DATA_HOME:-$HOME/.local/share}/fonts/quartermaster"
```

Como todos los renderers, sólo dibuja: le pide `qm --json --breve` y lee
`mostrar` y `frena` ya resueltos. Si algún día hay que reimplementar una regla
acá adentro, el bug está en el CLI (ver `SOUL.md`).
