#!/bin/sh
# El gate de las superficies que el CI de Node no mira.
#
# `npm test` cubre el núcleo en TypeScript. Fuera de eso hay 1.400 líneas de
# Python que dibujan el panel y el item de GNOME, y una extensión de GNOME Shell
# en JavaScript, y hasta ahora no las revisaba nadie: en esta misma máquina se
# borró medio bin/qm-indicator con un corte mal puesto y el archivo siguió
# pasando el CI, porque el CI ni lo abría.
#
# Tres cosas, en orden de qué tan barato es equivocarse:
#
#   1. que compile — un error de sintaxis no llega a ejecutarse nunca;
#   2. que la extensión parsee — un error ahí lo ve GNOME al iniciar sesión,
#      que es el peor momento para enterarse;
#   3. que DIBUJE. Esto es lo que no se puede reemplazar por un import: con una
#      entrada fija, el panel y el item tienen que salir con las medidas de
#      siempre y con píxeles adentro. Un error de dibujo —una llamada a Cairo
#      con un argumento de menos, una medida que no coincide con lo que pinta—
#      no rompe la importación del módulo.

set -e
raiz=$(cd "$(dirname "$0")/.." && pwd)
cd "$raiz"

salida=$(mktemp -d)
trap 'rm -rf "$salida"' EXIT

fallar() {
  echo "GATE ROJO: $1" >&2
  exit 1
}

# El .pyc va al temporal y no al lado del fuente: `python3 -m py_compile` deja un
# bin/__pycache__ que después se cuela en el tarball de npm.
python3 -c "import py_compile,sys; py_compile.compile(sys.argv[1], cfile=sys.argv[2], doraise=True)" \
  bin/qm-indicator "$salida/qm-indicator.pyc" || fallar "bin/qm-indicator no compila"

# node --check quiere que el archivo se vea como módulo; la extensión usa
# import/export y con extensión .js node la lee como CommonJS.
cp -f "extension/quartermaster@legios/extension.js" "$salida/ext.mjs"
node --check "$salida/ext.mjs" || fallar "extension.js no parsea"

# Y la bandeja de Windows, que es la superficie que más tiempo estuvo sin que la
# mirara nadie: de sus ~1500 líneas el CI comprobaba UNA función. Acá sólo se
# parsea —dibujar necesita System.Drawing, que es de Windows, y eso lo hace
# scripts/gate-bandeja.ps1 en el runner de Windows—, pero parsear ya es lo más
# barato de romper y lo más caro de descubrir: un error de sintaxis se ve recién
# cuando alguien inicia sesión.
if command -v pwsh >/dev/null 2>&1; then
  pwsh -NoProfile -Command '
    $e = $null
    [System.Management.Automation.Language.Parser]::ParseFile(
      (Resolve-Path bin/qm-tray.ps1), [ref]$null, [ref]$e) | Out-Null
    if ($e -and $e.Count) {
      $e | Select-Object -First 5 | ForEach-Object {
        [Console]::Error.WriteLine("  línea $($_.Extent.StartLineNumber): $($_.Message)") }
      exit 1
    }' || fallar "bin/qm-tray.ps1 no parsea"
  echo "bandeja: bin/qm-tray.ps1 parsea"
elif [ -n "$QM_GATE_EXIGE_PWSH" ]; then
  fallar "falta pwsh y este job lo exige"
else
  echo "  · salteada: la bandeja de Windows (no hay pwsh en esta máquina)"
fi

# Y la barra de menú de macOS, que era el ÚNICO fuente del repo que no abría
# ningún gate: gate-duraciones.py le extrae una función y compila esa sola, así
# que el resto del archivo podía tener un error de sintaxis y el CI no se
# enteraba. Es el mismo agujero que tenían el indicador de GNOME y la bandeja de
# Windows, contado dos veces en este archivo.
#
# AppKit es de macOS, pero `swiftc -parse` sólo PARSEA: no carga módulos ni
# chequea tipos, así que el error más barato de cometer —y el más caro de
# descubrir, porque hoy se ve recién cuando alguien compila en una Mac— se
# agarra desde Ubuntu. Si este swiftc igual no puede, lo dice y se saltea: nunca
# se da por bueno en silencio.
if command -v swiftc >/dev/null 2>&1; then
  if swift_salida=$(swiftc -parse bin/qm-barra.swift 2>&1); then
    echo "barra de macOS: bin/qm-barra.swift parsea"
  elif echo "$swift_salida" | grep -qi "no such module"; then
    echo "  · salteada: la barra de macOS (este swiftc no parsea sin AppKit)"
  else
    echo "$swift_salida" | head -5 >&2
    fallar "bin/qm-barra.swift no parsea"
  fi
elif [ -n "$QM_GATE_EXIGE_SWIFT" ]; then
  fallar "falta swiftc y este job lo exige"
else
  echo "  · salteada: la barra de macOS (no hay swiftc en esta máquina)"
fi

python3 bin/qm-indicator --desde test/fixtures/panel.json --oscuro \
  --captura "$salida/panel.png" >/dev/null || fallar "no dibujó el panel"
python3 bin/qm-indicator --desde test/fixtures/panel.json --oscuro \
  --captura-item "$salida/item.png" >/dev/null || fallar "no dibujó el item"

python3 - "$salida/panel.png" "$salida/item.png" <<'PY'
import sys
import cairo

def medir(ruta):
    s = cairo.ImageSurface.create_from_png(ruta)
    datos = bytes(s.get_data())
    # Cuántos píxeles tienen algo. Un PNG del tamaño correcto y enteramente
    # transparente pasa cualquier chequeo de medidas y no dibujó nada.
    pintados = sum(1 for i in range(3, len(datos), 4) if datos[i] != 0)
    return s.get_width(), s.get_height(), pintados

fallas = []
ancho, alto, pintados = medir(sys.argv[1])
if ancho != 360:
    fallas.append(f"el panel salió de {ancho} px de ancho y tiene que ser 360")
# El piso era 600 cuando cada cuenta era una tarjeta con aire alrededor. Con
# las filas pegadas como en el menú de macOS, y las cuentas sin número juntas
# en un renglón al pie, este fixture sale de 493 px; sin una de sus tres filas
# con número baja a 366. 400 sigue cazando la fila que falta.
if not 400 <= alto <= 2400:
    fallas.append(f"el panel salió de {alto} px de alto, fuera de lo razonable")
if pintados < ancho * alto // 2:
    fallas.append(f"el panel está casi vacío: {pintados} píxeles con algo")

ancho, alto, pintados = medir(sys.argv[2])
if alto != 22:
    fallas.append(f"el item salió de {alto} px de alto y tiene que ser 22")
# La proporción es lo que decide si GNOME lo dibuja a lo ancho o lo encaja en un
# cuadrado de 16 px. Abajo de 1.5 los medidores se vuelven ilegibles.
if ancho < alto * 1.5:
    fallas.append(f"el item quedó de {ancho}x{alto}: GNOME lo va a encajar en un cuadrado")
if pintados == 0:
    fallas.append("el item no tiene un solo píxel dibujado")

if fallas:
    for f in fallas:
        print(f"GATE ROJO: {f}", file=sys.stderr)
    raise SystemExit(1)
print("dibujo verificado: panel 360 px y item ancho, los dos con píxeles adentro")
PY

# 4 · y que ninguna tarjeta sola sea más alta que una pantalla: el panel es un
#     menú, y un menú rueda item por item.
python3 scripts/gate-tarjetas.py || exit 1

# 5 · que el nombre de cada dibujo no se repita NUNCA.
#
#     GNOME Shell cachea la textura por ruta y sólo suelta la entrada vieja
#     cuando su GFileMonitor le avisa, que llega después de que la extensión ya
#     leyó estado.json y pintó. Un nombre repetido deja el item mostrando el
#     dibujo de antes hasta que algo lo obliga a releer —pasarle el mouse por
#     arriba, por ejemplo—, y desde afuera se ve como que los números cambian
#     solos cuando movés el mouse por la barra. Acá vivió una rotación de DOS
#     nombres que parecía alcanzar: no alcanzaba, uno de cada dos refrescos
#     volvía a caer sobre una ruta que el cache ya tenía. Un sello que se pisa
#     bajo carga, o un reloj que salta para atrás, traen el mismo bug de vuelta.
python3 scripts/gate-sellos.py || fallar "el nombre de los dibujos se puede repetir"

# 6 · que una cuenta sin sesión de 5 h igual tenga número y medidor: la ventana
#     corta de un plan sin sesión es la semanal, no un hueco.
python3 scripts/gate-corta.py || fallar "una cuenta sin sesión queda sin número ni medidor en la barra"

# 7 · que una barra de una lectura más vieja que su cuenta diga su edad. Desde
#     `qm --statusline` la sesión y la semanal llegan en cada prompt y el resto
#     sigue siendo de la última lectura del endpoint: un panel que sólo muestra
#     la edad de la cuenta presenta un 44 % de hace media hora como de ahora.
python3 scripts/gate-edades.py || fallar "una barra de una lectura vieja se dibuja sin su edad"

# 8 · que los avisos del escritorio se vayan solos, también el grave. Con
#     urgencia `critical` GNOME lo deja clavado hasta que lo cerrás, y un aviso
#     que tapa la pantalla durante horas se cierra sin leer.
python3 scripts/gate-avisos.py || fallar "un aviso del escritorio se queda en pantalla hasta que lo cerrás"

# 9 · la apariencia minimalista (issue #27): que dibuje con su ancho y sus
#     letras, y que la básica quede idéntica a no haber elegido nada.
python3 -B scripts/gate-minimalista.py || fallar "la apariencia minimalista no dibuja, o cambió el panel de siempre"

# 10 · que la curva dibuje hacia dónde vas: la recta del ritmo, punteada, hasta
#      el reinicio, con el tiempo sin cuota marcado si toca el 100 % antes. Y que
#      diga lo mismo que la frase del ritmo, que sale de la misma condición.
python3 -B scripts/gate-proyeccion.py || fallar "la curva no dibuja la proyección, o contradice a la frase del ritmo"

echo "gate de dibujo: verde"
