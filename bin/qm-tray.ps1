<#
qm en el área de notificación de Windows.

Es la contraparte de `bin/qm-barra` (macOS) y `bin/qm-indicator` (GNOME) para
Windows: misma regla que las otras dos, SÓLO DIBUJA. Le pide el JSON a `qm` y
no sabe qué es una credencial, un llavero ni un endpoint. La regla de cuál
barra manda —la que evita que un 75 % con aviso quede tapado por un 8 % que se
ve más lindo— vive una sola vez, en src/core/tipos.ts, y llega acá resuelta en
`mostrar`, `frena`, `sesion` y `semanal`. Acá no se reimplementa.

El menú es el mismo dibujo que `VistaCuenta` en bin/qm-barra.swift: cabecera con
el glifo del producto, medidores redondeados con la paleta de estado, pie con el
reinicio y la edad del cache. En WinForms no se puede pintar un item de menú sin
subclasear, así que cada perfil se dibuja a un Bitmap y el Bitmap se mete en el
menú dentro de un PictureBox. El efecto es el mismo; el camino, no.

Tres cosas que Windows hace distinto y conviene saber antes de leer el código:

  · La bandeja no tiene etiqueta de texto. La barra de menú de macOS muestra
    "codex ~16%" al lado del ícono; acá un item es un cuadradito de 16x16 y
    nada más. Así que el número se DIBUJA ADENTRO del ícono (como los medidores
    de batería), y el detalle va al tooltip y al menú.

  · No hay FileMonitor. El indicador de GNOME se entera en el acto porque vigila
    cada .claude.json con Gio.FileMonitor; desde Windows esos archivos pueden
    estar del otro lado del 9P de WSL, donde FileSystemWatcher no es confiable.
    Acá el sondeo es el mecanismo principal, no la red de seguridad.

  · Hay DOS lugares donde puede vivir qm, y la bandeja anda con los dos. En
    Windows nativo corre `qm.cmd` (el que instala el instalador); desde WSL
    corre `qm` adentro de la distro, que es como nació esto. La elección se
    hace una sola vez en ResolverQm y no se repite en cada llamada — si no,
    son tres lugares que pueden discrepar.

  · El calentado no puede bloquear. En macOS el refresco del endpoint va en una
    cola aparte; acá el timer corre en el hilo de la interfaz, así que
    `--calentar` se dispara y se suelta: el número que trae lo levanta el tick
    siguiente. Un menú congelado veinte segundos es peor que un número que
    llega medio minuto tarde.
#>

[CmdletBinding()]
param(
  # Ruta de `qm.cmd`, el lanzador NATIVO de Windows. Vacío = se busca solo: al
  # lado de este archivo primero (que es como lo deja el instalador) y en el
  # PATH después. Ver ResolverQm.
  [string]$Qm = '',

  # Ruta de `qm` ADENTRO de WSL. Por defecto se resuelve por PATH en un shell
  # de login, que es donde vive ~/.local/bin.
  #
  # PASARLO ES ELEGIR WSL: es lo que hace el lanzador bin/qm-tray, y es lo que
  # distingue «vengo de WSL» de «me arrancó el instalador». Sin él, la bandeja
  # prefiere el qm nativo si lo encuentra.
  [string]$QmLinux = 'qm',
  # Distro de WSL. Vacío = la default.
  [string]$Distro = '',
  # Cada cuánto se redibuja. El calentado tiene su propia cadencia, más abajo.
  [int]$Segundos = 30,
  [int]$Puerto = 7391,
  # Con esto no se le pide nada al endpoint: sólo se lee lo que haya en disco.
  [switch]$SinCalentar,

  # Con esto la bandeja NO se relanza cuando el .ps1 cambia debajo.
  #
  # El reinicio automático existe para el caso del usuario —`git pull` o un
  # gestor de paquetes reemplazan el archivo y si no, seguís con el código viejo
  # para siempre— pero es hostil justo para quien está EDITANDO el archivo: cada
  # guardado relanza la bandeja, y la relanza con el trabajo a medio hacer. El
  # parseo previo atrapa un archivo roto; no atrapa uno que parsea y todavía no
  # está terminado, que es la forma normal de un archivo mientras se lo escribe.
  [switch]$SinAutoReinicio,

  # Qué íconos poner en la bandeja, separados por coma.
  #
  #   (vacío)        el general MÁS uno por cuenta — lo que se ve por defecto
  #   general        sólo el general, con todas las cuentas adentro
  #   main,codex     sólo esas dos cuentas, sin general
  #   general,codex  el general y codex
  #
  # El general lleva la marca de quartermaster y su panel es el de siempre:
  # todas las cuentas, con la cabecera de lo primero que te frena. Los de cada
  # cuenta llevan el glifo de su producto y su panel muestra ESA cuenta sola.
  # Con cuatro cuentas en una barra de tareas angosta, cuatro paneles completos
  # es cuatro veces la misma pantalla; el que importa es el que se abrió.
  [string]$Iconos = '',

  # ── el modo del gate ──────────────────────────────────────────────────
  # Dibuja contra un JSON fijo, escribe el PNG y sale, sin bandeja ni menú ni
  # bucle de mensajes. Es el equivalente de `--desde` y `--captura` en
  # bin/qm-indicator, y existe por la misma razón: con una entrada fija lo que
  # sale es comparable entre corridas y entre máquinas, así que se puede medir
  # en CI. Sin esto, de las 1200 líneas de este archivo el CI comprobaba UNA
  # función —la escalera de duración— y un error de dibujo en cualquier otra
  # pasaba en verde.
  [string]$Desde = '',
  [string]$Captura = '',
  # Cuál panel dibujar: 'general' o el nombre corto de una cuenta. Es la forma
  # de comprobar, sin bandeja, que el ícono de una cuenta muestra ESA cuenta.
  [string]$Panel = '',
  # El tema es una lectura del registro, y en un runner de CI no está el que
  # uno quiere comprobar. En modo captura se fuerza a mano.
  [switch]$Oscuro,
  [switch]$Claro,
  # La escala de la captura. 1 es la del gate, que mide píxeles y necesita el
  # mismo tamaño en todas las máquinas. 2 dibuja el panel como en una pantalla
  # al 200 %: es la que usa la página, donde la captura a 1 se veía borrosa al
  # lado de las de GNOME y macOS.
  [double]$EscalaCaptura = 1.0,

  # ── el arranque de sesión ─────────────────────────────────────────────
  # Escribe el acceso directo en la carpeta de Inicio de Windows y sale. Es la
  # misma bandera que `qm-barra --instalar-arranque` y `qm-indicator
  # --instalar-arranque`, y existe para que quien ofrece la barra en la primera
  # corrida de `qm` no tenga que saber qué hay abajo en cada plataforma.
  #
  # Va acá y no en el lanzador de WSL porque el acceso directo necesita la ruta
  # de ESTE archivo en coordenadas de Windows, y este archivo la sabe sin
  # traducir nada: `$PSCommandPath`. Del otro lado habría que pasarla por
  # `wslpath` y volver a escaparla.
  [switch]$InstalarArranque
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

if ($InstalarArranque) {
  $sh = New-Object -ComObject WScript.Shell
  $lnk = $sh.CreateShortcut((Join-Path $sh.SpecialFolders('Startup') 'quartermaster.lnk'))
  $lnk.TargetPath = 'powershell.exe'
  # -QmLinux se conserva: el arranque de sesión no pasa por el .bashrc, así que
  # sin esto la bandeja no encontraría el qm de adentro de WSL.
  # Se llama $linea y no $args: $args es una variable automática de PowerShell
  # y pisarla adentro de un script es pedir un bug que no se ve.
  $linea = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $PSCommandPath + '"'
  if ($QmLinux) { $linea += ' -QmLinux "' + $QmLinux + '"' }
  if ($Iconos) { $linea += ' -Iconos "' + $Iconos + '"' }
  $lnk.Arguments = $linea
  # 7 es minimizado: sin esto parpadea una consola en cada inicio de sesión.
  $lnk.WindowStyle = 7
  $lnk.Description = 'quartermaster · quota in the tray'
  $lnk.Save()
  Write-Host ('escrito: ' + $lnk.FullName)
  exit 0
}

# ¿Pidieron explícitamente el qm de adentro de WSL? Se captura ACÁ, al nivel
# del script, y no adentro de ResolverQm: en una función $PSBoundParameters es
# el de la función, así que allá esta pregunta siempre daría «no».
$script:PidieronQmLinux = $PSBoundParameters.ContainsKey('QmLinux')

# El directorio donde vive este archivo, que es también donde el instalador
# deja qm.cmd. Va en una variable en vez de usar $PSScriptRoot directo por una
# razón concreta: así el gate puede apuntarlo a un directorio de mentira y
# comprobar la resolución entera sin instalar nada ni tener WSL.
$script:MiBin = $PSScriptRoot

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

# Pintar los dibujos en oscuro no alcanza: el marco del menú, el resaltado del
# item bajo el mouse y los separadores los pinta WinForms con su propia tabla,
# que es clara. Sin esto el panel quedaba oscuro adentro de un menú blanco, que
# se ve peor que el problema original. La tabla no se puede configurar sin
# heredarla, y heredar en PowerShell es esto.
Add-Type -ReferencedAssemblies System.Drawing, System.Windows.Forms -TypeDefinition @'
using System.Drawing;
using System.Windows.Forms;
public class QmTabla : ProfessionalColorTable {
  public static Color Fondo   = Color.FromArgb(43, 43, 43);
  public static Color Resalte = Color.FromArgb(62, 62, 62);
  public static Color Borde   = Color.FromArgb(80, 80, 80);
  public override Color ToolStripDropDownBackground { get { return Fondo; } }
  public override Color MenuBorder { get { return Borde; } }
  public override Color MenuItemBorder { get { return Resalte; } }
  public override Color MenuItemSelected { get { return Resalte; } }
  public override Color MenuItemSelectedGradientBegin { get { return Resalte; } }
  public override Color MenuItemSelectedGradientEnd { get { return Resalte; } }
  public override Color ImageMarginGradientBegin { get { return Fondo; } }
  public override Color ImageMarginGradientMiddle { get { return Fondo; } }
  public override Color ImageMarginGradientEnd { get { return Fondo; } }
  public override Color SeparatorDark { get { return Borde; } }
  public override Color SeparatorLight { get { return Fondo; } }
}
'@

Add-Type -MemberDefinition @'
[DllImport("user32.dll", SetLastError = true)]
public static extern bool DestroyIcon(IntPtr handle);
[DllImport("user32.dll")]
public static extern bool SetProcessDPIAware();
'@ -Name Nativo -Namespace Qm

# Sin esto Windows estira el mapa de bits del menú y todo sale borroso.
try { [Qm.Nativo]::SetProcessDPIAware() | Out-Null } catch { }

# Que una excepción en el hilo de la interfaz NO mate la bandeja.
#
# Por defecto WinForms le muestra al usuario el cartel morado de «Unhandled
# exception has occurred in your application», y si aprieta Quit —o si el cartel
# aparece con la máquina bloqueada y nadie lo ve— la bandeja desaparece. Una
# bandeja muerta no deja ícono, y un ícono que no está se lee exactamente igual
# que una cuenta que va bien: es el silencio del que habla la primera sección
# del README, con otra causa.
#
# Así que se atrapa, se sigue andando con lo que había, y se DICE: una línea a
# stderr siempre —que es lo único que explica por qué un tick no actualizó— y un
# globo la primera vez, para que el usuario se entere sin tener que ir a buscar
# un log. Una sola vez: un repintado que falla lo hace muchas veces seguidas.
#
# Va acá arriba de todo a propósito: SetUnhandledExceptionMode se niega a correr
# una vez que existe la primera ventana del hilo.
[System.Windows.Forms.Application]::SetUnhandledExceptionMode(
  [System.Windows.Forms.UnhandledExceptionMode]::CatchException)
$script:AvisoTropiezo = $false
[System.Windows.Forms.Application]::add_ThreadException({
    param($quien, $ev)
    [Console]::Error.WriteLine("[qm-tray] $($ev.Exception.GetType().Name): $($ev.Exception.Message)")
    [Console]::Error.WriteLine($ev.Exception.StackTrace)
    if (-not $script:AvisoTropiezo) {
      $script:AvisoTropiezo = $true
      try {
        Globo 'quartermaster' ("la bandeja tropezó dibujando y sigue andando con lo anterior: " +
                               $ev.Exception.Message) $false
      } catch { }
    }
  })

# El texto del item que refresca. Está en una constante porque lo comparan el
# handler que cancela el cierre y el que pone «Actualizando…», y un literal
# repetido en tres lados es un renombre que rompe dos de ellos en silencio.
$ETIQUETA_ACTUALIZAR = 'Refresh now'

$UMBRALES = @(80, 95)
# Cada cuánto se le pide el número al endpoint. Son los mismos de qm-barra.swift.
$SEGUNDOS_SONDEO = 300
$MINIMO_RED = 60
$VIEJO_SEGUNDOS = 6 * 3600

# ── la paleta ───────────────────────────────────────────────────────────
# La misma del tablero y de la barra de macOS. El color va en la MARCA, nunca
# en el texto: el número se queda con el color de etiqueta del sistema, que se
# adapta solo al tema claro u oscuro.

$PALETA = @{
  ok      = [System.Drawing.Color]::FromArgb(12, 163, 12)   # #0ca30c
  atento  = [System.Drawing.Color]::FromArgb(250, 178, 25)  # #fab219
  aviso   = [System.Drawing.Color]::FromArgb(236, 131, 90)  # #ec835a
  critico = [System.Drawing.Color]::FromArgb(208, 59, 59)   # #d03b3b
}

# Con [double] y no [int]: el [int] de PowerShell redondea, así que un 94.6 se
# volvía 95 y pintaba de rojo una barra que en GNOME y en macOS es naranja.
function NivelDe([double]$pct, [bool]$preocupa) {
  if ($pct -ge 95) { return 'critico' }
  if ($preocupa -or $pct -ge 80) { return 'aviso' }
  if ($pct -ge 60) { return 'atento' }
  return 'ok'
}

# ¿Es oscura la barra de tareas? Es OTRA clave que la de las apps. Si no está,
# oscura: es la de fábrica. Se relee en cada tick, así que cambiar el tema se
# nota en la vuelta siguiente sin reiniciar nada.
function BarraOscura {
  try {
    $v = Get-ItemProperty -ErrorAction Stop -Name SystemUsesLightTheme `
      -Path 'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Themes\Personalize'
    return ($v.SystemUsesLightTheme -eq 0)
  } catch { return $true }
}

# El fondo del menú NO sale de SystemColors, y eso fue un bug reportado: el
# panel era el único de los cuatro renderizadores sin modo oscuro.
#
# Medido acá: con AppsUseLightTheme=0 —Windows en oscuro— SystemColors.Menu
# igual devuelve 240,240,240, porque los colores clásicos de Win32 no siguen al
# tema de las apps. Es la misma trampa que ya había aparecido eligiendo el color
# de cuenta, y ahí sólo se usó para eso; el fondo se había quedado atrás. macOS
# lo saca de un NSColor dinámico y GNOME del tema de GTK, así que Windows era el
# único que tenía que preguntarlo a mano y no lo hacía.
#
# Se relee en cada tick, igual que el de la barra de tareas.
function TemaAppsOscuro {
  # Forzado desde la línea de comandos: el gate tiene que poder pedir los dos
  # temas en una máquina que no es la de nadie.
  if ($Oscuro) { return $true }
  if ($Claro) { return $false }
  try {
    $v = Get-ItemProperty -ErrorAction Stop -Name AppsUseLightTheme `
      -Path 'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Themes\Personalize'
    return ($v.AppsUseLightTheme -eq 0)
  } catch { return $false }   # sin la clave, claro: es lo que hacía antes
}

# Un menú por ícono de la bandeja, indexado por la misma clave que el ícono:
# 'general' y el nombre corto de cada cuenta. Se declara acá arriba porque
# AplicarTema lo recorre y puede correr antes de que exista ninguno.
$script:Menus = [ordered]@{}

# Los tonos del menú de Windows 11 en oscuro. En claro se siguen usando los del
# sistema, que ahí sí son los correctos.
$script:MenuOscuro = $null
$script:Fondo = [System.Drawing.SystemColors]::Menu
$script:Tinta = [System.Drawing.SystemColors]::MenuText

function Mezclar($a, $b, [double]$t) {
  [System.Drawing.Color]::FromArgb(
    [int]($a.R + ($b.R - $a.R) * $t),
    [int]($a.G + ($b.G - $a.G) * $t),
    [int]($a.B + ($b.B - $a.B) * $t))
}
$script:Tinta2 = Mezclar $script:Tinta $script:Fondo 0.38
$script:Tinta3 = Mezclar $script:Tinta $script:Fondo 0.58
# La tarjeta y su borde. Los mismos valores que TEMA.tarjeta y
# TEMA.borde_tarjeta en bin/qm-indicator: la tinta al 6 % sobre el fondo, y el
# borde al 12 %. Apenas se ven, y eso es lo que se busca — agrupan sin pesar.
$script:Tarjeta = Mezclar $script:Fondo $script:Tinta 0.06
$script:BordeTarjeta = Mezclar $script:Fondo $script:Tinta 0.12
# La pista del medidor se mide contra la TARJETA y no contra el fondo del panel:
# la tinta al 13 % encima de la tarjeta, que es la de los medidores de la barra
# de macOS (labelColor al 13 %) y casi la de GNOME (TEMA.pista, al 15 %). Era
# un 4 % de cuando las barras eran gruesas y el medidor se leía solo; con el
# medidor fino del rediseño, a 4 % la parte vacía desaparecía y un 30 % se leía
# como una barra corta en vez de una barra a un tercio.
$script:Pista  = Mezclar $script:Tarjeta $script:Tinta 0.13
$script:BarraOscura = $true

# Todo el tema en un lugar, y aplicable de nuevo: cambiar Windows de claro a
# oscuro es algo que se hace, y reiniciar la bandeja para que se entere sería
# la clase de detalle que uno descubre justo cuando no quiere. Devuelve $true
# si cambió algo, para no rehacer el menú al vicio en cada tick.
function AplicarTema {
  $oscuro = TemaAppsOscuro
  if ($oscuro -eq $script:MenuOscuro) { return $false }
  $script:MenuOscuro = $oscuro
  $script:Fondo = if ($oscuro) { [System.Drawing.Color]::FromArgb(43, 43, 43) }
                  else { [System.Drawing.SystemColors]::Menu }
  $script:Tinta = if ($oscuro) { [System.Drawing.Color]::FromArgb(255, 255, 255) }
                  else { [System.Drawing.SystemColors]::MenuText }
  $script:Tinta2 = Mezclar $script:Tinta $script:Fondo 0.38
  $script:Tinta3 = Mezclar $script:Tinta $script:Fondo 0.58
  # La tarjeta y su borde. Los mismos valores que TEMA.tarjeta y
  # TEMA.borde_tarjeta en bin/qm-indicator: la tinta al 6 % sobre el fondo, y el
  # borde al 12 %. Apenas se ven, y eso es lo que se busca — agrupan sin pesar.
  $script:Tarjeta = Mezclar $script:Fondo $script:Tinta 0.06
  $script:BordeTarjeta = Mezclar $script:Fondo $script:Tinta 0.12
  # La pista del medidor, contra la tarjeta: ver el comentario de arriba.
  $script:Pista  = Mezclar $script:Tarjeta $script:Tinta 0.13
  if ($oscuro) {
    [QmTabla]::Fondo = $script:Fondo
    [QmTabla]::Resalte = Mezclar $script:Fondo $script:Tinta 0.12
    [QmTabla]::Borde = Mezclar $script:Fondo $script:Tinta 0.22
  }
  # Ahora hay un menú POR ÍCONO, así que el tema se aplica a todos: con uno
  # solo actualizado, abrir otro ícono te daba el panel del tema anterior.
  foreach ($mn in @($script:Menus.Values)) { VestirMenu $mn $oscuro }
  return $true
}

function VestirMenu($mn, [bool]$oscuro) {
  if ($null -eq $mn) { return }
  $mn.BackColor = $script:Fondo
  $mn.ForeColor = $script:Tinta
  if ($oscuro) {
    $mn.Renderer = New-Object System.Windows.Forms.ToolStripProfessionalRenderer((New-Object QmTabla))
  } else {
    # De vuelta al de fábrica: la tabla oscura sobre un menú claro se ve
    # igual de mal que al revés.
    $mn.RenderMode = [System.Windows.Forms.ToolStripRenderMode]::ManagerRenderMode
  }
}

# ── formato ─────────────────────────────────────────────────────────────

function Corto([string]$nombre) {
  $n = $nombre
  if ($n.StartsWith('.claude')) { $n = $n.Substring(7) }
  $n = $n.TrimStart('-')
  if ($n -eq '') { return 'main' }
  return $n
}

# Cómo se llama una cuenta: su perfil, o «main + work» si está en varios.
function NombreDe($p) {
  if ($p.PSObject.Properties['compartida'] -and $p.compartida) { return [string]$p.compartida.nombre }
  return Corto $p.perfil
}

function Dur([int]$segundos) {
  # La escalera de duración del proyecto. El canon es duracion() en
  # src/render/barras.ts —por donde pasa todo lo que imprime el CLI— y está
  # congelado en test/fixtures/duraciones.json; make gate-duraciones corre las
  # cuatro implementaciones y las compara.
  #
  # Antes esta decía 'ya', '1h' y '1d0h' donde el CLI decía 'vencido', '1h00m' y
  # '1d'. Eran dos convenciones conviviendo, y sobrevivieron porque nadie había
  # comparado una GUI contra el CLI.
  if ($segundos -lt 0) { return 'expired' }
  $h = [int][math]::Floor($segundos / 3600)
  $m = [int][math]::Floor(($segundos % 3600) / 60)
  if ($h -ge 24) {
    $d = [int][math]::Floor($h / 24)
    if (($h % 24) -eq 0) { return "${d}d" } else { return "${d}d$($h % 24)h" }
  }
  if ($h -gt 0) { return ('{0}h{1:d2}m' -f $h, $m) }
  if ($m -gt 0) { return "${m}m" }
  return "${segundos}s"
}

function CuentaRegresiva([double]$segundos) {
  # Como Dur, pero sin tirar los segundos abajo de la hora.
  #
  # Dur habla de duraciones que se REPORTAN —«reinicia en 2d14h»— y ahí los
  # segundos son ruido. Esto es un reloj que baja a la vista: si dijera sólo los
  # minutos cambiaría una vez por minuto, y una cuenta regresiva que no se mueve
  # no parece una cuenta regresiva, parece un número roto. Es cuenta_regresiva()
  # de bin/qm-indicator, y por eso NO entra en el gate de duraciones: es otra
  # escalera a propósito.
  $seg = [int][math]::Max(0, $segundos)
  if ($seg -ge 3600) { return (Dur $seg) }
  if ($seg -ge 60) { return ('{0}m {1:d2}s' -f [int][math]::Floor($seg / 60), ($seg % 60)) }
  return "${seg}s"
}

function CadaCuanto($historia) {
  # Cada cuánto se lee la cuota DE VERDAD, en segundos.
  #
  # No es la cadencia que este programa se propone: es la MEDIDA. El historial
  # se indexa por `medidoEn` —el instante que informa el servidor, no el momento
  # en que qm miró el disco— así que los huecos entre muestras son intervalos
  # entre lectura y lectura reales. Va la MEDIANA y no el promedio: una sola
  # pausa larga (la máquina suspendida) desplaza el promedio y no dice nada del
  # ritmo normal. Es cada_cuanto() de bin/qm-indicator.
  $ts = @(@($historia) | ForEach-Object { [double]$_.t } | Sort-Object)
  if ($ts.Count -lt 2) { return $null }
  $huecos = @()
  for ($i = 1; $i -lt $ts.Count; $i++) {
    $d = $ts[$i] - $ts[$i - 1]
    if ($d -gt 0) { $huecos += $d }
  }
  if (-not $huecos.Count) { return $null }
  $huecos = @($huecos | Sort-Object)
  return $huecos[[int][math]::Floor($huecos.Count / 2)] / 1000
}

function Faltan($iso) {
  if (-not $iso) { return $null }
  try { $cuando = [datetimeoffset]::Parse($iso) } catch { return $null }
  return [int]($cuando - [datetimeoffset]::UtcNow).TotalSeconds
}

function AlMinuto($iso) {
  # Clave estable para no repetir avisos: el servidor manda microsegundos y no
  # siempre los mismos entre lecturas, así que con el valor crudo cada jitter
  # estrena clave y vuelve a notificar lo mismo.
  if (-not $iso) { return 'sin-reinicio' }
  try { return ([datetimeoffset]::Parse($iso)).ToString('yyyy-MM-ddTHH:mm') } catch { return $iso }
}

function Reinicio($segundos) {
  # «reinicia en vencido» no es castellano. Cuando ya pasó, se dice que pasó.
  #
  # Es reinicio() de bin/qm-indicator. Se ve en cuanto se mira una captura con
  # una ventana ya reiniciada —el fixture tiene tres— y no se ve leyendo el
  # código, que es por lo que sobrevivió acá después de estar arreglado allá.
  if ($null -eq $segundos) { return '' }
  if ($segundos -lt 0) { return 'Reset passed' }
  return "resets in $(Dur $segundos)"
}

function EdadDe($v, $cuota) {
  # Los segundos desde que se leyó ESTA barra: la suya si la trae, la de la
  # cuenta si no. Desde `qm --statusline` una cuenta puede mezclar lecturas —la
  # sesión y la semanal recién llegadas, el resto de la última lectura del
  # endpoint— y la barra que viene de la más vieja trae su propio `medidoEn`.
  # Es edad_de() de bin/qm-indicator. Se pregunta por la propiedad antes de
  # leerla: StrictMode revienta con un qm anterior que no la manda.
  if ($null -ne $v -and $v.PSObject.Properties['medidoEn'] -and $v.medidoEn) {
    $f = Faltan $v.medidoEn
    if ($null -ne $f) { return [int][math]::Max(0, -$f) }
  }
  if ($cuota.PSObject.Properties['edadSegundos']) { return $cuota.edadSegundos }
  return $null
}

function EdadDeBarra($v) {
  # «leída hace 24m», sólo cuando la barra trae su propia lectura: si es de
  # cuando dice la cuenta, ya lo dice la cabecera de la tarjeta, y repetirlo en
  # cada barra es ruido. Pasada la hora de vieja, lo dice. Es edad_de_barra()
  # de bin/qm-indicator y edadDeBarra() de bin/qm-barra.swift. Se pregunta por
  # la propiedad antes de leerla: StrictMode revienta con un qm que no la manda.
  if ($null -eq $v -or -not ($v.PSObject.Properties['medidoEn'] -and $v.medidoEn)) { return $null }
  $f = Faltan $v.medidoEn
  if ($null -eq $f) { return $null }
  $e = [int][math]::Max(0, -$f)
  return "Read $(Dur $e) ago" + $(if ($e -ge $VIEJO_SEGUNDOS) { ' · stale' } else { '' })
}

function PieBarra($v, [string]$quieta = '') {
  # Lo que va abajo del medidor: la edad propia de la barra, y en la que frena,
  # «No change in the last hour» si la serie no se movió. Es el `pie` de
  # VistaCuenta._recorrer en bin/qm-indicator.
  #
  # El reinicio YA NO va acá: subió al renglón de la barra, al lado del
  # porcentaje y con su ↻, como en GNOME y en macOS. Abajo quedaba repetido en
  # cada barra con el mismo tamaño que el dato que sí cambia entre ellas.
  return (@((EdadDeBarra $v), $quieta) | Where-Object { $_ }) -join ' · '
}

function NombreVentana($v) {
  if ($v.nombre) { return $v.nombre }
  if ($v.alcance) { return "$($v.clave) ($($v.alcance))" }
  return $v.clave
}

# El nombre de una barra para LEER: «Semanal (Fable)», no «weekly_scoped
# (Fable)». Es etiqueta_de() de bin/qm-indicator y etiquetaDe() de
# bin/qm-barra.swift: las mismas dos que reconoce el núcleo (`sesionDe` y
# `semanalDe` en src/core/tipos.ts), y cualquier otra con el nombre que trae.
# La clave de la API sigue en los avisos, que es donde se la busca en un log.
function EtiquetaDe($v) {
  $clave = if ($v.PSObject.Properties['clave'] -and $v.clave) { [string]$v.clave } else { '' }
  $grupo = if ($v.PSObject.Properties['grupo']) { $v.grupo } else { $null }
  $alcance = if ($v.PSObject.Properties['alcance']) { $v.alcance } else { $null }
  if ($grupo -eq 'session' -or $clave -eq 'session' -or $clave -eq 'five_hour') { $base = 'Session' }
  elseif ($grupo -eq 'weekly' -or $clave.StartsWith('weekly') -or $clave -eq 'seven_day') { $base = 'Weekly' }
  else { return (NombreVentana $v) }
  if ($alcance) { return "$base ($alcance)" }
  return $base
}

# El reinicio en hora de acá: «22:30» si es hoy, «jue 22:30» si no.
#
# «reinicia en 3d1h» contesta cuánto falta; la hora contesta CUÁNDO, que es lo
# que se usa para planear («¿llego al viernes?»). Redondeada al minuto y no
# truncada: el servidor informa 03:59:59.6, y eso son las 04:00. Es
# cuando_local() de bin/qm-indicator. Los días van escritos y no de la cultura
# de la máquina, por lo mismo que el separador decimal: es parte del dibujo.
$DIAS = @('Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat')
function CuandoLocal($iso) {
  if (-not $iso) { return $null }
  try { $c = [datetimeoffset]::Parse([string]$iso, [cultureinfo]::InvariantCulture) } catch { return $null }
  $c = $c.AddSeconds(30).ToLocalTime()
  $ahora = [datetimeoffset]::Now
  if ($c -lt $ahora) { return $null }
  $hora = $c.ToString('HH:mm', [cultureinfo]::InvariantCulture)
  if ($c.Date -eq $ahora.Date) { return $hora }
  return "$($DIAS[[int]$c.DayOfWeek]) $hora"
}

# «1,2M»: las mismas unidades y la misma coma que tokens_corto() de
# bin/qm-indicator y que el CLI.
function TokensCorto([double]$n) {
  $inv = [cultureinfo]::InvariantCulture
  if ($n -ge 1e9) { return ($n / 1e9).ToString('0.0', $inv).Replace('.', ',') + 'G' }
  if ($n -ge 1e6) { return ($n / 1e6).ToString('0.0', $inv).Replace('.', ',') + 'M' }
  if ($n -ge 1e3) { return ($n / 1e3).ToString('0.0', $inv).Replace('.', ',') + 'k' }
  return ([int64]$n).ToString($inv)
}

function FraseRitmo($p) {
  # «4.5 pts/h · 100 % in 2h37m · before reset». Sólo cuando SUBE: es el
  # renglón del ↗, y una flecha que sube al lado de «no sube» se contradice. Es
  # VistaCuenta.ritmo de bin/qm-indicator, y por eso ya no dice «después del
  # reinicio»: lo que no choca no tiene nada que avisar, y la curva ya dibuja
  # hasta dónde llega.
  if (-not $p) { return $null }
  if (-not $p.PSObject.Properties['estado'] -or $p.estado -ne 'sube') { return $null }
  $seg = Faltan $p.techo
  # Una proyección con el techo en el PASADO ya no proyecta nada: se leía
  # «100 % in vencido», que no quiere decir nada. Cuando ya tocaste el techo
  # la pregunta es cuándo te liberás, y ésa la contesta la cabecera del panel.
  if ($null -eq $seg -or $seg -le 0) { return $null }
  # Invariante y no la cultura de la máquina: con `n1`, una Windows en
  # español escribe «1,8 pts/h» y una en inglés «1.8», así que las pantallas
  # dejaban de coincidir entre sí y con macOS, que usa %.1f. El separador de
  # un número no es una decisión de localización acá: es parte del dibujo.
  $ritmo = ([double]$p.ritmoPuntosPorHora).ToString('0.0', [cultureinfo]::InvariantCulture)
  $frase = "$ritmo pts/h · 100 % in $(Dur $seg)"
  if ($p.chocasAntesDelReinicio) { $frase += ' · before reset' }
  return $frase
}

# Si la serie no se movió, se dice en palabras en vez de dibujarla: una curva
# plana gastaba 35 px en una raya al pie de una caja vacía, y la caja vacía se
# leía como un dibujo que no terminó de cargar. Es _quieta() de
# bin/qm-indicator. Redondeo de banquero, como el round() de Python.
function SinCambios($ts, $ps) {
  $ps = @($ps); $ts = @($ts)
  if (-not $ps.Count) { return $null }
  $redondos = @($ps | ForEach-Object { [math]::Round([double]$_) })
  $m = $redondos | Measure-Object -Minimum -Maximum
  if ($m.Maximum -ne $m.Minimum) { return $null }
  $mt = $ts | Measure-Object -Minimum -Maximum
  $horas = ($mt.Maximum - $mt.Minimum) / 3600000
  if ($horas -lt 1) { return 'No change in the last hour' }
  return 'No change in the last ' + $horas.ToString('0.0', [cultureinfo]::InvariantCulture) + ' h'
}

# La proyección, en la forma en que se dibuja a continuación de la curva.
#
# Es la MISMA recta que dice el renglón del ritmo, y sólo se arma cuando ese
# renglón existe: el dibujo y la frase no pueden contradecirse. Sale del último
# punto de la curva y termina en el reinicio, que es donde la recta deja de
# valer. Si antes toca el 100 %, sigue pegada al techo hasta el reinicio: ese
# tramo es el tiempo sin cuota. Es _hacia_donde() de bin/qm-indicator y
# haciaDonde() de bin/qm-barra.swift, con las mismas ramas; ninguna regla nueva,
# sólo la forma de dibujar los campos que manda qm.
function HaciaDonde($proy, $frena, [bool]$choca, $ts, $ps) {
  $ts = @($ts); $ps = @($ps)
  if ($null -eq $frena -or $ts.Count -lt 3) { return $null }
  $ahora = [double][datetimeoffset]::UtcNow.ToUnixTimeMilliseconds()
  $sTecho = Faltan $proy.techo
  $sReinicio = Faltan $frena.reinicia
  if ($null -eq $sTecho -or $sTecho -le 0) { return $null }
  $t0 = [double]$ts[$ts.Count - 1]
  $p0 = if ($null -ne $frena.porcentaje) { [double]$frena.porcentaje } else { [double]$ps[$ps.Count - 1] }
  $techo = $ahora + $sTecho * 1000.0
  $reinicio = if ($null -ne $sReinicio -and $sReinicio -gt 0) { $ahora + $sReinicio * 1000.0 } else { $null }
  if ($choca -or $null -eq $reinicio) {
    $fin = if ($null -ne $reinicio -and $reinicio -gt $techo) { $reinicio } else { $techo }
    $pFin = 100.0
  } else {
    $fin = $reinicio
    $pFin = [math]::Min(100.0, $p0 + [double]$proy.ritmoPuntosPorHora * ($fin - $t0) / 3600000.0)
  }
  if ($fin -le $t0) { return $null }
  return @{
    t0 = $t0; p0 = $p0; fin = $fin; pFin = $pFin
    # Dónde toca el techo, si lo toca antes del final del dibujo.
    techo = $(if ($pFin -ge 100 -and $techo -lt $fin) { $techo } else { $null })
    techoTxt = $(if ($pFin -ge 100) { CuandoLocal $proy.techo } else { $null })
    reinicioTxt = $(if ($null -ne $reinicio) { CuandoLocal $frena.reinicia } else { $null })
  }
}

# El presupuesto diario: cuánto se puede gastar por día para que la ventana
# larga llegue entera al reinicio, y cuánto de eso ya gastaste hoy.
#
# Llega dividido del núcleo, incluido CUÁL ventana se reparte —la larga, nunca
# la de 5 h, que se reinicia cuatro veces por día y ahí «por día» no quiere
# decir nada—. Acá no se divide: se escribe.
#
# Van DOS renglones: la frase entera no entra en los 340 px del panel y el
# recorte se comía justo la hora —«desde las 1…»—, que es el dato que hace
# honesto al número. Partir no es recortar.
#
# `$nombre` es cómo LLAMA el panel a la barra que se reparte («Semanal
# (Fable)»); sin él va la de qm («weekly_scoped (Fable)»). La frase es la misma:
# es el `nombre` de renglones_presupuesto() en bin/qm-indicator.
function RenglonesPresupuesto($pre, [string]$nombre = '') {
  if (-not $pre) { return @() }
  # El JSON de una versión anterior de `qm` no trae el campo, y con StrictMode
  # leer una propiedad que no está es una excepción en el hilo de la interfaz.
  if (-not $pre.PSObject.Properties['estado']) { return @() }
  if ($pre.estado -ne 'ok') { return @("presupuesto: $($pre.motivo)") }
  # Invariante y no la cultura de la máquina, por lo mismo que el ritmo: el
  # separador decimal acá es parte del dibujo y tiene que coincidir entre
  # pantallas.
  # El presupuesto de HOY es el que había al arrancar la medición (`porDiaHoy`):
  # `porDia` es el de ahora en adelante y ya tiene descontado lo gastado hoy, así
  # que restarle `gastadoMedido` contaba cada punto dos veces. El núcleo manda
  # la resta hecha en `restanteMedido`; `porDia` queda para un qm anterior.
  $porDiaHoy = if ($pre.PSObject.Properties['porDiaHoy'] -and $null -ne $pre.porDiaHoy) { [double]$pre.porDiaHoy } else { [double]$pre.porDia }
  $porDia = $porDiaHoy.ToString('0.0', [cultureinfo]::InvariantCulture)
  $un = { param($n) ([double]$n).ToString('0.0', [cultureinfo]::InvariantCulture) }

  # Las mismas tres ramas que `frasePresupuesto` en el núcleo, y por el mismo
  # motivo: «hoy te queda X %» se leía como una resta que no ocurría —era el
  # reparto de las horas que faltaban del día, y bajaba solo con el reloj—.
  # Lo que se resta de verdad es lo gastado, y cuando el historial no cubre la
  # mañana se dice desde qué hora se lo midió en vez de llamarlo «hoy».
  # Con el nombre de la barra pegado, como en el terminal y en el tablero: la
  # tarjeta muestra tres ventanas y el número reparte UNA, y sin decir cuál
  # queda un 24.1 que no cierra con ninguno de los tres porcentajes de arriba.
  $dia = "you can spend $porDia %/day"
  if ($nombre) { $dia += " · $nombre" }
  elseif ($pre.PSObject.Properties['barra'] -and $pre.barra) { $dia += " · $($pre.barra)" }
  if ($pre.PSObject.Properties['gastadoHoy'] -and $null -ne $pre.gastadoHoy -and
      $pre.PSObject.Properties['restanteHoy'] -and $null -ne $pre.restanteHoy) {
    return @($dia, "spent $(& $un $pre.gastadoHoy) % today · $(& $un $pre.restanteHoy) % left")
  }
  if ($pre.PSObject.Properties['gastadoMedido'] -and $null -ne $pre.gastadoMedido -and
      $pre.PSObject.Properties['medidoDesde'] -and $null -ne $pre.medidoDesde) {
    $desde = ([datetime]$pre.medidoDesde).ToLocalTime().ToString('HH:mm', [cultureinfo]::InvariantCulture)
    # `0.0` y no `0`: con un entero de primer argumento PowerShell elige la
    # sobrecarga [math]::Max(int, int) y le redondea el saldo al entero de
    # abajo. Medido en el CI el 2026-09-14 con el JSON de un qm anterior:
    # 14.3 - 14.0 daba «te queda 0.0 %» donde las otras cuatro pantallas
    # decían 0.3. Se corta un presupuesto entero de menos de 1 %.
    $queda = if ($pre.PSObject.Properties['restanteMedido'] -and $null -ne $pre.restanteMedido) { [double]$pre.restanteMedido } else { [math]::Max(0.0, $porDiaHoy - [double]$pre.gastadoMedido) }
    return @($dia, "spent $(& $un $pre.gastadoMedido) % since $desde · $(& $un $queda) % left")
  }
  $hoy = ([double]$pre.quedaHoy).ToString('0.0', [cultureinfo]::InvariantCulture)
  return @($dia, "$hoy % is yours until midnight")
}

# Qué parte del presupuesto de HOY ya se gastó, en porcentaje de ese
# presupuesto. Es lo que llena el medidor de cada ícono de cuenta.
#
# La semanal contesta «cuánto va del período», que en un medidor de 16 px se
# mueve dos píxeles por día: a media semana estaba siempre por la mitad y no
# decía nada de la sesión de trabajo de hoy. El presupuesto diario sí: llega al
# tope cuando gastaste lo que te tocaba hoy, y eso pasa dentro del día.
#
# `$null` es «no se pudo medir» —no hay dos lecturas de hoy, o no hay ventana
# larga que repartir— y deja la pista vacía: mejor un hueco honesto que un cero.
function PctDiario($pre) {
  if (-not $pre) { return $null }
  if (-not $pre.PSObject.Properties['estado'] -or $pre.estado -ne 'ok') { return $null }
  if (-not $pre.PSObject.Properties['gastadoMedido'] -or $null -eq $pre.gastadoMedido) { return $null }
  $gastado = [double]$pre.gastadoMedido
  # El presupuesto de hoy, no el de ahora en adelante: ése ya descontó lo gastado.
  $porDia = if ($pre.PSObject.Properties['porDiaHoy'] -and $null -ne $pre.porDiaHoy) { [double]$pre.porDiaHoy } else { [double]$pre.porDia }
  # Sin presupuesto —la ventana ya está en 100 %— cualquier gasto es de más.
  if ($porDia -le 0) { if ($gastado -gt 0) { return 100.0 } else { return 0.0 } }
  return [math]::Max(0.0, [math]::Min(100.0, $gastado / $porDia * 100.0))
}

# ── avisos ──────────────────────────────────────────────────────────────
# La clave incluye el instante de reinicio: cuando la ventana se reinicia la
# clave cambia sola y el mismo umbral puede volver a avisar. Sin eso, o
# spameás cada minuto o avisás una sola vez en la vida.

# ── el registro ────────────────────────────────────────────────────────
#
# De las tres barras, ésta era la única MUDA. La de macOS anota desde 0.1.8 y la
# de GNOME desde antes; acá, si se te caía la bandeja, no quedaba rastro: las
# frases de error viajaban al panel y se perdían al cerrarlo. Medido el
# 2026-09-15 contando escrituras a un log: macOS 12, GNOME 24, Windows 0.
#
# Y sirvió inmediatamente: del lado de GNOME el log es lo único que dejó ver que
# el calentado se había parado siete horas antes.
#
# Va a un archivo y no al Visor de eventos: escribir ahí pide permisos de
# administrador para registrar la fuente, y una herramienta por usuario que se
# instala sin UAC no los tiene. Se recorta pasando 1 MB, como el de macOS.
$script:RutaLog = Join-Path $env:LOCALAPPDATA 'quartermaster\bandeja.log'
$script:LogUltimo = @{}
# Si la última lectura de qm fue una frase y no un objeto: sirve para anotar la
# VUELTA, que sin ella toda falla queda abierta para siempre.
$script:QmFallaba = $false

function Registrar {
  param([string]$Evento, [hashtable]$Datos, [switch]$SoloSiCambia)
  try {
    $extra = ''
    if ($Datos) {
      $extra = ' ' + (($Datos.GetEnumerator() | Sort-Object Name |
        Where-Object { $null -ne $_.Value } |
        ForEach-Object { "$($_.Key)=$($_.Value)" }) -join ' ')
    }
    $linea = "$Evento$extra"
    # Lo que se repite cada minuto no se lee. Con -SoloSiCambia, un evento que
    # dice lo mismo que la vez pasada no se vuelve a escribir.
    if ($SoloSiCambia) {
      if ($script:LogUltimo[$Evento] -eq $linea) { return }
      $script:LogUltimo[$Evento] = $linea
    }
    $dir = Split-Path $script:RutaLog -Parent
    if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    if ((Test-Path $script:RutaLog) -and (Get-Item $script:RutaLog).Length -gt 1MB) {
      $cola = Get-Content $script:RutaLog -Tail 500 -Encoding UTF8
      Set-Content $script:RutaLog -Value $cola -Encoding UTF8
    }
    Add-Content -Path $script:RutaLog -Encoding UTF8 `
      -Value ("{0} {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $linea)
  } catch {
    # Un registro que rompe a la bandeja es peor que no tener registro.
  }
}

$script:RutaAvisos = Join-Path $env:LOCALAPPDATA 'quartermaster\avisados.json'
$script:Vistos = @{}
try {
  if (Test-Path $script:RutaAvisos) {
    foreach ($k in (Get-Content $script:RutaAvisos -Raw -Encoding UTF8 | ConvertFrom-Json)) {
      $script:Vistos[$k] = $true
    }
  }
} catch { $script:Vistos = @{} }   # sin memoria se avisa de más, no de menos

$script:Globos = @()

function Globo([string]$titulo, [string]$cuerpo, [bool]$urgente) {
  # No se muestra acá: se encola. Un globo necesita un item VISIBLE que lo
  # emita, y los items se crean después de dibujar —recién ahí se sabe cuántas
  # cuentas hay—. Mostrarlo en el momento perdía justo el aviso del primer
  # tick, que es el que llega cuando arrancás la máquina ya frenado.
  $script:Globos += @{ titulo = $titulo; cuerpo = $cuerpo; urgente = $urgente }
}

function Avisar([string]$clave, [string]$titulo, [string]$cuerpo, [bool]$urgente) {
  if ($script:Vistos.ContainsKey($clave)) { return }
  $script:Vistos[$clave] = $true
  try {
    $dir = Split-Path $script:RutaAvisos -Parent
    if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    ($script:Vistos.Keys | Sort-Object) | ConvertTo-Json | Set-Content $script:RutaAvisos -Encoding UTF8
  } catch { }
  Globo $titulo $cuerpo $urgente
}

# ── la memoria de la vuelta anterior ────────────────────────────────────
# Cuánto valía cada barra la última vez, para poder ver que se REINICIÓ.
#
# Un porcentaje solo no dice nada de eso: 3 % puede ser «recién empezás» o
# «acabás de salir de estar contra el techo», y la diferencia es justo lo que
# hay que avisar. Se guarda el minuto de reinicio junto al número: cuando el
# minuto cambia, la ventana es otra. Es Previos de bin/qm-indicator y
# previos.json de bin/qm-barra.swift, que era lo único de los avisos que la
# bandeja no tenía.

$script:RutaPrevios = Join-Path $env:LOCALAPPDATA 'quartermaster\previos.json'
$script:Previos = @{}
try {
  if (Test-Path $script:RutaPrevios) {
    $m = Get-Content $script:RutaPrevios -Raw -Encoding UTF8 | ConvertFrom-Json
    foreach ($prop in $m.PSObject.Properties) { $script:Previos[$prop.Name] = @($prop.Value) }
  }
} catch { $script:Previos = @{} }   # sin memoria no se avisa de más: no se avisa

$script:PreviosSucio = $false

function GuardarPrevios {
  if (-not $script:PreviosSucio) { return }
  $script:PreviosSucio = $false
  try {
    $dir = Split-Path $script:RutaPrevios -Parent
    if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    $script:Previos | ConvertTo-Json -Compress | Set-Content $script:RutaPrevios -Encoding UTF8
  } catch { }
}

function RevisarLiberada([string]$perfil, $v) {
  # El aviso que faltaba: YA PODÉS VOLVER A TRABAJAR.
  #
  # Todo lo demás avisa cuando subís. Éste avisa cuando la ventana se reinicia
  # habiendo estado contra el techo, que es el único momento en que la noticia
  # sirve para hacer algo distinto ahora mismo — y es justamente cuando dejaste
  # de mirar la barra, porque no había nada que mirar.
  #
  # No pasa por Avisar: la deduplicación de Avisar es para siempre, y acá la
  # condición ya es un FLANCO —sólo se cumple en la vuelta en que el minuto
  # cambia— así que anotarla en `avisados.json` la silenciaría para el próximo
  # reinicio, que es el que sí hay que avisar.
  $clave = "$perfil|$(NombreVentana $v)"
  $minuto = AlMinuto $v.reinicia
  $pct = [double]$v.porcentaje
  $antes = $script:Previos[$clave]
  $script:Previos[$clave] = @($minuto, $pct)
  $script:PreviosSucio = $true
  if ($null -eq $antes -or @($antes).Count -ne 2) { return }
  $minutoAntes = [string]@($antes)[0]
  $pctAntes = [double]@($antes)[1]
  # Ventana nueva, y en la anterior estabas contra el techo.
  if ($minuto -eq $minutoAntes -or $pctAntes -lt 80 -or $pct -ge $pctAntes) { return }
  Globo "${perfil}: $(NombreVentana $v) reset" `
    ("Usage dropped from {0:d}% to {1:d}%." -f [int][math]::Round($pctAntes), [int][math]::Round($pct)) `
    $false
}

# Cuánto queda un globo en pantalla: el mismo para todos, también el grave
# (AVISO_MS de bin/qm-indicator). Windows 10 y 11 ignoran el número y usan el de
# Accesibilidad (5 s de fábrica), y después el aviso queda en el centro de
# notificaciones; las versiones viejas lo respetan entre 10 y 30 s. Lo grave se
# distingue por el ícono, no por quedarse.
$AVISO_MS = 8000

function SoltarGlobos {
  if (-not $script:Ni) { $script:Globos = @(); return }
  foreach ($gl in @($script:Globos)) {
    $ico = if ($gl.urgente) { [System.Windows.Forms.ToolTipIcon]::Error } else { [System.Windows.Forms.ToolTipIcon]::Warning }
    try { $script:Ni.ShowBalloonTip($AVISO_MS, $gl.titulo, $gl.cuerpo, $ico) } catch { }
  }
  $script:Globos = @()
}

# ── dibujo ──────────────────────────────────────────────────────────────
# El panel es UN diseño en las tres pantallas: el de GNOME (VistaResumen,
# VistaCuenta y VistaSinCuota en bin/qm-indicator) y el del menú de macOS (las
# mismas tres clases en bin/qm-barra.swift). Ésta fue la última en pasarse, y
# hasta entonces era otra pantalla: nombres de API en vez de «Semanal (Fable)»,
# el reinicio abajo de cada barra, un renglón de «lecturas» que las otras dos ya
# habían repartido, y la curva sin la recta que dice hacia dónde vas.
#
# Las medidas son las de macOS, que tiene el mismo ancho que éste —340—; las de
# GNOME son para 360 y una letra más grande de cuerpo. Las reglas son las de los
# dos: qué barra frena, cuándo hay ritmo, hasta dónde va la proyección y cuándo
# choca llegan resueltas de qm, y acá sólo se dibujan.
#
# Todo se dibuja en píxeles LÓGICOS con la escala del DPI puesta en el Graphics
# (ver Pieza). Antes cada número pasaba por Px a mano, y el número que se
# olvidaba de pasar era un renglón corrido sólo en las pantallas de 150 %.
#
# Y se mide con el MISMO recorrido con que se dibuja (RecorrerCuenta): el menú
# necesita el alto antes de que exista nada, y un alto calculado aparte de lo
# que se pinta es cómo los renglones terminan pisándose. Acá eran AltoPerfil y
# DibujarPerfil, dos funciones que tenían que coincidir sin que nada lo mirara.

$script:Escala = 1.0
$ANCHO_VISTA = 340
# Cada cuenta va en una TARJETA redondeada con fondo propio. Es como agrupa el
# panel de GNOME —la «boxed list» de libadwaita— y el pedido fue justamente que
# las tres pantallas se parezcan. El margen es 6 y no 12 como en GNOME porque
# este panel es 20 px más angosto.
$MARGEN_TARJETA = 6
$RADIO_TARJETA = 10
# El aire de ADENTRO de la tarjeta, a los costados: 14, como PAD_TARJETA en
# GNOME. Con los 9 de antes no entraba el triángulo que marca la barra que te
# frena, que va EN el margen —entre el borde de la tarjeta y el nombre de la
# barra—, como en la terminal.
$PAD_TARJETA = 14
$IX = $MARGEN_TARJETA + $PAD_TARJETA
$ANCHO_CONTENIDO = $ANCHO_VISTA - 2 * $IX
# El aire entre una tarjeta y la siguiente. Vive ARRIBA del mapa de bits de cada
# una: como cada tarjeta es un item del menú, no hay dónde poner un espacio que
# no sea adentro de una. Ver Pieza.
$ENTRE_TARJETAS = 8
# La tarjeta teñida de la cabecera, sin su aire: la de VistaResumen en macOS.
$ALTO_RESUMEN = 72
# De arriba de la tarjeta al primer renglón.
$PAD_ARRIBA = 12
# Las medidas de una cuenta, las de VistaCuenta en bin/qm-barra.swift. Si una
# no coincide con lo que dibuja RecorrerCuenta, no pasa nada: el alto lo mide
# el mismo recorrido que dibuja.
$ALTO_ROTULO = 17
$ALTO_MEDIDOR = 5
$ENTRE_BARRAS = 10
$ALTO_EDAD = 14
$ALTO_CURVA = 22
# Con la proyección la curva lleva el doble de cosas: más alta, para que la
# pendiente del pasado no quede aplastada contra el piso.
$ALTO_CURVA_FUTURO = 30
$ALTO_EJE = 13
$ALTO_RENGLON = 15
# El renglón de «próxima lectura en 4m 12s», que va al pie del panel entero.
$ALTO_PIE = 20

function Px([double]$v) { return [float]($v * $script:Escala) }

# Un Bitmap, con las dimensiones acotadas a 1 px como PISO.
#
# GDI+ tira «Parameter is not valid» si una dimensión es 0 — comprobado: el
# constructor de Bitmap(340, 0) da exactamente ese texto— y esa excepción, en el
# hilo de la interfaz, es el cartel morado de .NET que mata la bandeja entera.
# Una bandeja muerta no deja ícono, y un ícono que no está se lee igual que una
# cuenta que va bien: el silencio otra vez.
#
# Un lienzo de 1 px no dibuja nada y se nota, pero es un renglón vacío y no una
# aplicación cerrada. Que un alto dé 0 sigue siendo un bug de medida, y lo
# agarra scripts/gate-bandeja.ps1, que mide los píxeles que salen.
function Lienzo($ancho, $alto) {
  return New-Object System.Drawing.Bitmap(
    [int][math]::Max(1, [math]::Round([double]$ancho)),
    [int][math]::Max(1, [math]::Round([double]$alto)))
}

# Las letras, una vez cada una.
#
# Segoe UI no trae «medium» por GDI+: lo que en GNOME y en macOS es medium o
# semibold acá es Segoe UI Semibold, que para GDI+ es OTRA FAMILIA y no un
# estilo. Si no está, negrita: GDI+ no tira cuando la familia no existe, la
# cambia en silencio por Microsoft Sans Serif, y eso se ve como un panel de otra
# aplicación. Por eso se pregunta antes con FontFamily, que sí tira.
#
# En píxeles lógicos: la escala la pone el Graphics.
$script:Fuentes = @{}
$script:HaySemibold = $null
function Fuente([double]$px, [string]$peso = 'normal') {
  $clave = "$px|$peso"
  if ($script:Fuentes.ContainsKey($clave)) { return $script:Fuentes[$clave] }
  if ($null -eq $script:HaySemibold) {
    try { (New-Object System.Drawing.FontFamily('Segoe UI Semibold')).Dispose(); $script:HaySemibold = $true }
    catch { $script:HaySemibold = $false }
  }
  $unidad = [System.Drawing.GraphicsUnit]::Pixel
  $normal = [System.Drawing.FontStyle]::Regular
  $negrita = [System.Drawing.FontStyle]::Bold
  if ($peso -eq 'semi' -and $script:HaySemibold) {
    $f = New-Object System.Drawing.Font('Segoe UI Semibold', [float]$px, $normal, $unidad)
  } elseif ($peso -eq 'semi' -or $peso -eq 'bold') {
    $f = New-Object System.Drawing.Font('Segoe UI', [float]$px, $negrita, $unidad)
  } elseif ($peso -eq 'mono') {
    $f = New-Object System.Drawing.Font('Consolas', [float]$px, $normal, $unidad)
  } else {
    $f = New-Object System.Drawing.Font('Segoe UI', [float]$px, $normal, $unidad)
  }
  $script:Fuentes[$clave] = $f
  return $f
}

# La escala de letra del panel, la de macOS: 9 los rótulos en mayúscula, 9.5
# los ejes de la curva, 10 a 11 la letra chica, 12 a 12.5 el cuerpo, 13.5 el
# nombre de la cuenta y 22 la cifra de arriba.
function CrearFuentes {
  $script:FRotulo       = Fuente 9 'semi'
  $script:FCifra        = Fuente 22 'bold'
  $script:FLider        = Fuente 12.5 'semi'
  $script:FCabecera     = Fuente 11
  $script:FCabeceraSemi = Fuente 11 'semi'
  $script:FTitulo       = Fuente 13.5 'semi'
  $script:FPlan         = Fuente 10 'semi'
  $script:FChica        = Fuente 10.5
  $script:FChicaSemi    = Fuente 10.5 'semi'
  $script:FSub          = Fuente 11
  $script:FPct          = Fuente 12.5 'bold'
  $script:FBarra        = Fuente 12
  $script:FBarraFrena   = Fuente 12 'semi'
  $script:FEdad         = Fuente 10
  $script:FEje          = Fuente 9.5
  $script:FEjeSemi      = Fuente 9.5 'semi'
  $script:FRenglon      = Fuente 11
  $script:FRenglonSemi  = Fuente 11 'semi'
  $script:FDormida      = Fuente 10.5
  $script:FNombres      = Fuente 12 'semi'
  $script:FFrase        = Fuente 10.5
  $script:FCodigo       = Fuente 10 'mono'
}

function RectRedondeado($g, $rect, [float]$r, $brocha) {
  $p = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = $r * 2
  $p.AddArc($rect.X, $rect.Y, $d, $d, 180, 90)
  $p.AddArc($rect.Right - $d, $rect.Y, $d, $d, 270, 90)
  $p.AddArc($rect.Right - $d, $rect.Bottom - $d, $d, $d, 0, 90)
  $p.AddArc($rect.X, $rect.Bottom - $d, $d, $d, 90, 90)
  $p.CloseFigure()
  $g.FillPath($brocha, $p)
  $p.Dispose()
}

# Lo mismo pero de contorno. Van separadas y no en una con parámetros opcionales
# porque el relleno se usa en seis lugares y el contorno en uno.
function BordeRedondeado($g, $rect, [float]$r, $lapiz) {
  $p = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = $r * 2
  $p.AddArc($rect.X, $rect.Y, $d, $d, 180, 90)
  $p.AddArc($rect.Right - $d, $rect.Y, $d, $d, 270, 90)
  $p.AddArc($rect.Right - $d, $rect.Bottom - $d, $d, $d, 0, 90)
  $p.AddArc($rect.X, $rect.Bottom - $d, $d, $d, 90, 90)
  $p.CloseFigure()
  $g.DrawPath($lapiz, $p)
  $p.Dispose()
}

# Cuánto hay que correr el dibujo a la derecha para que quede CENTRADO.
#
# Un ToolStripDropDownMenu no reparte parejo el lugar que le sobra: con
# `ShowImageMargin` y `ShowCheckMargin` en false igual reserva una franja fija a
# cada lado, y NO son iguales. Medido en esta máquina, con una fila de imagen de
# 340 px el menú sale de 376: 8 px de hueco a la izquierda y 28 a la derecha.
# La diferencia no depende del ancho de la imagen —con 400 px el menú sale de
# 436 y los huecos siguen siendo 8 y 28—, así que es una constante del control.
#
# Por eso el panel se veía corrido a la izquierda: el dibujo estaba centrado
# adentro de SU mapa de bits, y el mapa de bits no estaba centrado adentro del
# menú.
#
# Se arregla dibujando en un lienzo (hueco derecho − hueco izquierdo) más ancho
# y corriendo todo el dibujo esa misma cantidad. Sale la cuenta: con el dibujo
# de ancho A en un lienzo de A+D, la tarjeta queda en pantalla con
# 8 + (borde + D) de aire a la izquierda y (A + D + 28) − (borde + D + ancho de
# la tarjeta) a la derecha, y las dos dan lo mismo cuando D = 28 − 8.
#
# Se MIDE en vez de escribir 20: son constantes de WinForms y escalan con el
# DPI. `PerformLayout()` sola alcanza —comprobado: da los mismos números que
# `Show()`— así que no hace falta mostrar nada y no parpadea nada.
$script:Desplazo = $null
function Desplazo {
  if ($null -ne $script:Desplazo) { return $script:Desplazo }
  $script:Desplazo = 0
  try {
    $mn = New-Object System.Windows.Forms.ContextMenuStrip
    $mn.ShowImageMargin = $false
    $mn.ShowCheckMargin = $false
    $sonda = Lienzo 340 10
    $pb = New-Object System.Windows.Forms.PictureBox
    $pb.Image = $sonda
    $pb.Size = $sonda.Size
    $pb.Margin = New-Object System.Windows.Forms.Padding(0)
    $fila = New-Object System.Windows.Forms.ToolStripControlHost($pb)
    $fila.AutoSize = $false
    $fila.Size = $sonda.Size
    $fila.Margin = New-Object System.Windows.Forms.Padding(0)
    $fila.Padding = New-Object System.Windows.Forms.Padding(0)
    $mn.Items.Add($fila) | Out-Null
    $mn.PerformLayout()
    $izq = $fila.Bounds.X
    $der = $mn.ClientSize.Width - $izq - 340
    # Si el control dejara de comportarse así, un 0 deja el dibujo como estaba:
    # corrido, pero nunca roto ni fuera del lienzo.
    if ($der -gt $izq) { $script:Desplazo = [int]($der - $izq) }
    $mn.Dispose(); $pb.Dispose(); $sonda.Dispose()
  } catch { $script:Desplazo = 0 }
  return $script:Desplazo
}

# El ancho del LIENZO de una pieza del panel: el del dibujo más el desplazo.
function AnchoLienzo([int]$anchoDibujo) { return [int]($anchoDibujo + (Desplazo)) }

function Alfa($c, [double]$a) {
  return [System.Drawing.Color]::FromArgb([int][math]::Round(255 * $a), $c.R, $c.G, $c.B)
}

function Punto([double]$x, [double]$y) { return New-Object System.Drawing.PointF([float]$x, [float]$y) }

function Preparar($g) {
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::ClearTypeGridFit
}

# Una pieza del panel: el mapa de bits de una tarjeta —o del pie— con el aire
# de arriba, el desplazo y la escala ya puestos, así quien dibuja piensa en
# píxeles lógicos y con la tarjeta arrancando en y = 0.
#
# El desplazo va ANTES que todo: si no, la caja queda donde estaba y sólo se
# corre el contenido. `Clear()` no mira la transformación —pinta el lienzo
# entero—, así que el aire de los costados sigue siendo fondo del menú.
#
# El aire vertical va ARRIBA de la tarjeta y no abajo. Abajo también separaba
# una tarjeta de la siguiente, pero la PRIMERA quedaba pegada al borde de arriba
# del menú: había 8 px entre tarjetas y ninguno encima de todo, y el panel se
# veía cargado hacia arriba. Arriba resuelve las dos cosas con el mismo píxel —
# la última tarjeta no necesita aire abajo porque el pie trae el suyo.
function Pieza([double]$alto) {
  $bmp = Lienzo (AnchoLienzo ([int](Px $ANCHO_VISTA))) ((Px $alto) + (Px $ENTRE_TARJETAS))
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  Preparar $g
  $g.Clear($script:Fondo)
  $g.TranslateTransform([float](Desplazo), [float](Px $ENTRE_TARJETAS))
  $g.ScaleTransform([float]$script:Escala, [float]$script:Escala)
  return @{ bmp = $bmp; g = $g }
}

# Un Graphics para MEDIR, con la misma escala y la misma forma de escribir que
# los de dibujar: medir con otro es medir otro texto.
$script:GMedir = $null
function GraficoDeMedir {
  if ($null -eq $script:GMedir) {
    $script:BmpMedir = New-Object System.Drawing.Bitmap(1, 1)
    $script:GMedir = [System.Drawing.Graphics]::FromImage($script:BmpMedir)
    Preparar $script:GMedir
    $script:GMedir.ScaleTransform([float]$script:Escala, [float]$script:Escala)
  }
  return $script:GMedir
}

# El fondo de una tarjeta. El medio píxel del borde no es maña: sin él la línea
# de 1 px cae entre dos píxeles y sale de dos píxeles grises en vez de uno. La
# cabecera pasa su propio relleno y su borde: es la tarjeta teñida.
function FondoTarjeta($g, [double]$alto, $fondo = $null, $borde = $null) {
  if ($null -eq $fondo) { $fondo = $script:Tarjeta }
  if ($null -eq $borde) { $borde = $script:BordeTarjeta }
  $caja = New-Object System.Drawing.RectangleF(
    [float]($MARGEN_TARJETA + 0.5), [float]0.5,
    [float]($ANCHO_VISTA - 2 * $MARGEN_TARJETA - 1), [float]($alto - 1))
  $brocha = New-Object System.Drawing.SolidBrush($fondo)
  RectRedondeado $g $caja $RADIO_TARJETA $brocha
  $brocha.Dispose()
  $lapiz = New-Object System.Drawing.Pen($borde, [float]1)
  BordeRedondeado $g $caja $RADIO_TARJETA $lapiz
  $lapiz.Dispose()
}

# ── escribir ────────────────────────────────────────────────────────────

# Dos formatos para toda la escritura, tipográficos: sin el aire que GDI+ le
# agrega de fábrica a cada lado del texto (un sexto del cuerpo), que corría
# cada renglón un par de píxeles y hacía que «alineado a la derecha» no lo
# estuviera. Con MeasureTrailingSpaces porque sin él un espacio al final mide
# cero. Uno escribe en un punto; el otro corta con «…» adentro de una caja.
$script:FmtLinea = $null
$script:FmtCorte = $null
function Formatos {
  if ($null -ne $script:FmtLinea) { return }
  $l = [System.Drawing.StringFormat]([System.Drawing.StringFormat]::GenericTypographic.Clone())
  $l.FormatFlags = [System.Drawing.StringFormatFlags]'MeasureTrailingSpaces, NoWrap, NoClip'
  $script:FmtLinea = $l
  $c = [System.Drawing.StringFormat]([System.Drawing.StringFormat]::GenericTypographic.Clone())
  $c.FormatFlags = [System.Drawing.StringFormatFlags]'MeasureTrailingSpaces, NoWrap'
  $c.Trimming = [System.Drawing.StringTrimming]::EllipsisCharacter
  $script:FmtCorte = $c
}

function Ascenso($f) {
  $fam = $f.FontFamily
  return [double]$f.Size * $fam.GetCellAscent($f.Style) / $fam.GetEmHeight($f.Style)
}

function AltoLinea($f) {
  $fam = $f.FontFamily
  return [double]$f.Size * $fam.GetLineSpacing($f.Style) / $fam.GetEmHeight($f.Style)
}

function Ancho($g, [string]$t, $fuente) {
  if (-not $t) { return 0.0 }
  Formatos
  return [double]$g.MeasureString($t, $fuente, [System.Drawing.PointF]::Empty, $script:FmtLinea).Width
}

# Escribe un renglón con (x, y) en su esquina de arriba a la izquierda, como
# Pango y AppKit, y con la LÍNEA DE BASE a 0,95 del cuerpo debajo de y, que es
# donde la ponen Cantarell y la letra de macOS. Segoe UI la pone a 1,08: con la
# cuenta de GDI+ todo el panel salía un píxel y medio más abajo y las medidas
# copiadas de las otras dos pantallas dejaban de cerrar. De paso, dos letras
# distintas —la del texto y la monoespaciada— comparten línea de base sin
# cuentas aparte.
#
# Con $derecha se alinea a la derecha. Con $ancho se CORTA con «…»: GDI+ no
# recorta nada cuando se dibuja en un punto —igual que Cairo—, así que un nombre
# de perfil más largo que la tarjeta se dibujaba por encima del borde y se salía
# del panel. Se ve con el fixture de nombres largos y no mirando el código, que
# es por lo que scripts/gate-bandeja.ps1 mide los píxeles del margen.
function Escribir($g, [string]$t, [double]$x, [double]$y, $fuente, $color,
                  [double]$derecha = -1, [double]$ancho = -1) {
  if (-not $t) { return }
  Formatos
  $medido = Ancho $g $t $fuente
  $w = if ($ancho -gt 0) { [math]::Min($medido, $ancho) } else { $medido }
  if ($derecha -ge 0) { $x = $derecha - $w }
  $arriba = $y + 0.95 * $fuente.Size - (Ascenso $fuente)
  $br = New-Object System.Drawing.SolidBrush($color)
  if ($ancho -gt 0 -and $medido -gt $ancho) {
    $caja = New-Object System.Drawing.RectangleF([float]$x, [float]$arriba, [float]$ancho,
                                                 [float]((AltoLinea $fuente) + 2))
    $g.DrawString($t, $fuente, $br, $caja, $script:FmtCorte)
  } else {
    $g.DrawString($t, $fuente, $br, [float]$x, [float]$arriba, $script:FmtLinea)
  }
  $br.Dispose()
}

# Los rótulos en mayúsculas piden aire entre letras, y GDI+ no tiene
# interletrado: se escriben de a una. Es el `espaciado` de Pluma en GNOME y el
# `kern` de macOS.
function EscribirEspaciado($g, [string]$t, [double]$x, [double]$y, $fuente, $color, [double]$aire) {
  foreach ($ch in $t.ToCharArray()) {
    $s = [string]$ch
    Escribir $g $s $x $y $fuente $color
    $x += (Ancho $g $s $fuente) + $aire
  }
}

# Una frase en renglones, con lo que va entre acentos graves en MONOESPACIADA y
# sin partir. Es con_codigo() de bin/qm-indicator y conCodigo() de macOS:
# `qm --refrescar` es un comando para copiar, con los acentos pegados se leía
# como un error de tipeo, y partido en dos renglones —«qm --» arriba y
# «statusline» abajo— ya no se puede copiar.
#
# GDI+ no mezcla dos letras en un DrawString, así que el renglón se arma acá:
# las palabras de texto se parten en los espacios, cada trozo de código va
# entero, y se llenan los renglones de a una palabra. Devuelve los renglones,
# cada uno una lista de trozos con su letra y su x.
function PartirConCodigo($g, [string]$texto, $fuente, $mono, [double]$ancho) {
  $partes = $texto.Split([char]'`')
  $hayCodigo = ($partes.Count -ge 3 -and ($partes.Count % 2) -eq 1)
  if (-not $hayCodigo) { $partes = @($texto) }
  $palabras = New-Object System.Collections.ArrayList
  # ¿Hay un espacio antes de la próxima palabra? Lo que va pegado a un trozo de
  # código —«`qm --refrescar`,»— tiene que seguir pegado.
  $espacio = $false
  for ($i = 0; $i -lt $partes.Count; $i++) {
    if ($hayCodigo -and ($i % 2) -eq 1) {
      if ($partes[$i]) { [void]$palabras.Add(@{ t = $partes[$i]; f = $mono; antes = $espacio }) }
      $espacio = $false
      continue
    }
    $trozos = $partes[$i].Split([char]' ')
    for ($j = 0; $j -lt $trozos.Count; $j++) {
      if ($j -gt 0) { $espacio = $true }
      if ($trozos[$j]) {
        [void]$palabras.Add(@{ t = $trozos[$j]; f = $fuente; antes = $espacio })
        $espacio = $false
      }
    }
  }
  $blanco = Ancho $g ' ' $fuente
  $renglones = New-Object System.Collections.ArrayList
  $actual = New-Object System.Collections.ArrayList
  $x = 0.0
  foreach ($pa in $palabras) {
    $w = Ancho $g $pa.t $pa.f
    $sp = if ($pa.antes -and $actual.Count) { $blanco } else { 0.0 }
    if ($actual.Count -and ($x + $sp + $w) -gt $ancho) {
      [void]$renglones.Add($actual)
      $actual = New-Object System.Collections.ArrayList
      $x = 0.0
      $sp = 0.0
    }
    $ult = if ($actual.Count) { $actual[$actual.Count - 1] } else { $null }
    if ($null -ne $ult -and [object]::ReferenceEquals($ult.f, $pa.f)) {
      # Con la misma letra que el trozo de antes va en el MISMO DrawString.
      # Escritas de a una, cada palabra caía donde la ponía la medida y GDI+ la
      # corría al píxel entero: los espacios salían de dos y de cuatro píxeles
      # en el mismo renglón. Visto en la captura del CI.
      $ult.t += $(if ($sp -gt 0) { ' ' } else { '' }) + $pa.t
      $x = $ult.x + (Ancho $g $ult.t $ult.f)
    } else {
      [void]$actual.Add(@{ t = $pa.t; f = $pa.f; x = $x + $sp })
      $x += $sp + $w
    }
  }
  if ($actual.Count) { [void]$renglones.Add($actual) }
  return , $renglones
}

# Los renglones de PartirConCodigo, uno abajo del otro. Cada trozo se corta
# contra el borde: una palabra sola más ancha que el renglón —una ruta larga—
# se sale de la tarjeta si no, y eso es lo que el gate mide.
function EscribirRenglones($g, $renglones, [double]$x, [double]$y, $fuente, $color,
                           [double]$ancho, [double]$alto) {
  foreach ($r in $renglones) {
    foreach ($tr in $r) {
      Escribir $g $tr.t ($x + $tr.x) ($y + 0.95 * ($fuente.Size - $tr.f.Size)) $tr.f $color -1 ($ancho - $tr.x)
    }
    $y += $alto
  }
}

# ── las piezas chicas ───────────────────────────────────────────────────

# Pista tenue y relleno con el color del estado. Un 0 % deja la pista sola: un
# puntito de color diría que hay algo gastado.
function Medidor($g, [double]$x, [double]$y, [double]$ancho, [double]$alto, [double]$pct, $color) {
  $br = New-Object System.Drawing.SolidBrush($script:Pista)
  RectRedondeado $g (New-Object System.Drawing.RectangleF([float]$x, [float]$y, [float]$ancho, [float]$alto)) ($alto / 2) $br
  $br.Dispose()
  if ($pct -le 0) { return }
  $lleno = [math]::Max($alto, $ancho * [math]::Min(100.0, $pct) / 100.0)
  $br = New-Object System.Drawing.SolidBrush($color)
  RectRedondeado $g (New-Object System.Drawing.RectangleF([float]$x, [float]$y, [float]$lleno, [float]$alto)) ($alto / 2) $br
  $br.Dispose()
}

# Un anillo que se llena desde arriba en el sentido del reloj, con la punta
# redondeada. Es _anillo() de GNOME: el de la cabecera y el chico del
# presupuesto de hoy.
function Anillo($g, [double]$cx, [double]$cy, [double]$radio, [double]$grosor, [double]$frac, $color, $pista) {
  $x = [float]($cx - $radio); $y = [float]($cy - $radio); $d = [float](2 * $radio)
  $lp = New-Object System.Drawing.Pen($pista, [float]$grosor)
  $g.DrawEllipse($lp, $x, $y, $d, $d)
  $lp.Dispose()
  $frac = [math]::Max(0.0, [math]::Min(1.0, $frac))
  if ($frac -le 0) { return }
  $l = New-Object System.Drawing.Pen($color, [float]$grosor)
  $l.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
  $l.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
  $g.DrawArc($l, $x, $y, $d, $d, [float](-90), [float](360 * $frac))
  $l.Dispose()
}

# ↻, dibujada: el carácter no está en todas las tipografías, y el de reemplazo
# sale de otro cuerpo y otro grosor que el texto de al lado. El círculo abierto
# arriba a la derecha, con la punta llena: a este tamaño dos trazos finos no se
# leen como flecha. Es glifo_reinicio() de GNOME, ángulo por ángulo.
function GlifoReinicio($g, $color, [double]$x, [double]$y, [double]$lado) {
  $cx = $x + $lado / 2; $cy = $y + $lado / 2 + 0.5; $r = $lado * 0.34
  $l = New-Object System.Drawing.Pen($color, [float]1.2)
  $l.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
  $l.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
  $ini = (1.35 - [math]::PI / 2) * 180 / [math]::PI
  $fin = (3 * [math]::PI / 2 - 0.2) * 180 / [math]::PI
  $g.DrawArc($l, [float]($cx - $r), [float]($cy - $r), [float](2 * $r), [float](2 * $r),
             [float]$ini, [float]($fin - $ini))
  $l.Dispose()
  $h = $lado * 0.36; $tx = $cx + 0.4; $ty = $cy - $r
  $br = New-Object System.Drawing.SolidBrush($color)
  $g.FillPolygon($br, [System.Drawing.PointF[]]@(
      (Punto ($tx + $h) $ty), (Punto ($tx - $h * 0.25) ($ty - $h * 0.75)),
      (Punto ($tx - $h * 0.25) ($ty + $h * 0.75))))
  $br.Dispose()
}

# ↗: sube.
function GlifoTendencia($g, $color, [double]$x, [double]$y, [double]$lado) {
  $a = $lado * 0.2; $b = $lado * 0.8
  $l = New-Object System.Drawing.Pen($color, [float]1.4)
  $l.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
  $l.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
  $l.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
  $g.DrawLine($l, [float]($x + $a), [float]($y + $b), [float]($x + $b), [float]($y + $a))
  $g.DrawLines($l, [System.Drawing.PointF[]]@(
      (Punto ($x + $b - $lado * 0.36) ($y + $a)), (Punto ($x + $b) ($y + $a)),
      (Punto ($x + $b) ($y + $a + $lado * 0.36))))
  $l.Dispose()
}

# Una luna: la cuenta está, pero nadie la usa. GNOME y macOS la recortan con un
# clip, y el clip de GDI+ no tiene antialias —a 11 px la luna salía dentada—,
# así que acá se arma la medialuna de verdad: el arco del círculo que queda
# afuera del segundo, y de vuelta por el arco del segundo que queda adentro.
function GlifoDormida($g, $color, [double]$x, [double]$y, [double]$lado) {
  $cx = $x + $lado / 2; $cy = $y + $lado / 2; $r = $lado * 0.38
  $r2 = $r * 0.85; $ox = $cx + $r * 0.55; $oy = $cy - $r * 0.45
  $gr = 180 / [math]::PI
  $d = [math]::Sqrt(($ox - $cx) * ($ox - $cx) + ($oy - $cy) * ($oy - $cy))
  # Dónde se cortan: a `a` del centro, sobre la recta entre los dos centros.
  $a = ($r * $r - $r2 * $r2 + $d * $d) / (2 * $d)
  $alfa = [math]::Acos($a / $r) * $gr
  $beta = [math]::Atan2($oy - $cy, $ox - $cx) * $gr
  $s = $beta + $alfa; $e = $beta - $alfa
  $sx = $cx + $r * [math]::Cos($s / $gr); $sy = $cy + $r * [math]::Sin($s / $gr)
  $ex = $cx + $r * [math]::Cos($e / $gr); $ey = $cy + $r * [math]::Sin($e / $gr)
  $fiS = [math]::Atan2($sy - $oy, $sx - $ox) * $gr
  $fiE = [math]::Atan2($ey - $oy, $ex - $ox) * $gr
  # El arco del segundo círculo que va por ADENTRO del primero es el que mira
  # al centro del primero; si el barrido corto mira para el otro lado, es el
  # largo, en el otro sentido.
  $barrido = (($fiS - $fiE) % 360 + 360) % 360
  $medio = $fiE + $barrido / 2
  $dif = (($medio - ($beta + 180)) % 360 + 540) % 360 - 180
  if ([math]::Abs($dif) -gt 90) { $barrido -= 360 }
  $p = New-Object System.Drawing.Drawing2D.GraphicsPath
  $p.AddArc([float]($cx - $r), [float]($cy - $r), [float](2 * $r), [float](2 * $r), [float]$s, [float](360 - 2 * $alfa))
  $p.AddArc([float]($ox - $r2), [float]($oy - $r2), [float](2 * $r2), [float](2 * $r2), [float]$fiE, [float]$barrido)
  $p.CloseFigure()
  $br = New-Object System.Drawing.SolidBrush($color)
  $g.FillPath($br, $p)
  $br.Dispose(); $p.Dispose()
}

# La marca de cada producto, dibujada: no hay ícono de sistema ni para Claude ni
# para Codex. El asterisco es la forma de la de Claude; los chevrones, código.
# All renderers use the same transparent atlas. No provider request is made to draw a mark.
$script:Marcas = $null
$script:Atlas = $null
foreach ($folder in 'dist/render/dashboard', 'src/render/dashboard') {
  $dir = Join-Path (Split-Path $script:MiBin -Parent) $folder
  if (Test-Path (Join-Path $dir 'providers.json')) {
    $script:Marcas = Get-Content -LiteralPath (Join-Path $dir 'providers.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    $script:Atlas = [System.Drawing.Bitmap]::FromFile((Join-Path $dir 'providers.png'))
    break
  }
}

function Campo($obj, [string]$name) {
  if ($null -ne $obj) {
    $entry = $obj.PSObject.Properties[$name]
    if ($null -ne $entry) { return $entry.Value }
  }
}

function MarcaDe($p) {
  if (-not $script:Marcas) { return }
  $product = [string](Campo $p 'producto')
  if ($product -eq 'opencode') { $ids = @((Campo $p 'plan'), (Campo $p 'perfil')) }
  else { $ids = @((Campo $script:Marcas.products $product), $product) }
  foreach ($id in $ids) {
    if ($id -and $script:Marcas.marks.PSObject.Properties[[string]$id]) { return ([string]$id).ToLowerInvariant() }
  }
}

function GlifoProducto($g, [string]$producto, [bool]$oscuro, [float]$x, [float]$y, [float]$lado) {
  if (-not $script:Marcas -or -not $producto) { return }
  $index = Campo $script:Marcas.marks $producto
  if ($null -eq $index) { return }
  if ($oscuro -and $index -eq $script:Marcas.marks.zai) { $index = $script:Marcas.marks.'zai-dark' }
  $n = [int]$script:Marcas.cell
  $cols = [int]$script:Marcas.columns
  $dest = [System.Drawing.Rectangle]::new([int]$x,[int]$y,[int]$lado,[int]$lado)
  $attr = New-Object System.Drawing.Imaging.ImageAttributes
  try {
    if ($oscuro) {
      $matrix = New-Object System.Drawing.Imaging.ColorMatrix
      $matrix.Matrix40 = 1; $matrix.Matrix41 = 1; $matrix.Matrix42 = 1
      $attr.SetColorMatrix($matrix)
    }
    $g.DrawImage($script:Atlas, $dest, [int](($index % $cols)*$n), [int]([Math]::Floor($index/$cols)*$n),
                 $n, $n, [System.Drawing.GraphicsUnit]::Pixel, $attr)
  } finally { $attr.Dispose() }
}

function VentanasDe($p) {
  if ($p.cuota.estado -ne 'ok') { return }
  if ($p.cuota.PSObject.Properties['ventanas']) { return $p.cuota.ventanas }
  return $p.cuota.mostrar
}

function ColumnaId($v) { return ([string]$v.clave + [char]31 + [string](Campo $v 'alcance')) }

function ColumnasDe($profiles) {
  $cols = [ordered]@{}
  foreach ($p in $profiles) {
    foreach ($v in @(VentanasDe $p)) {
      if ($null -eq $v) { continue }
      $key = ColumnaId $v
      if ($cols.Contains($key)) { continue }
      $scope = Campo $v 'alcance'
      $label = if ($scope) { [string]$scope } else { EtiquetaDe $v }
      $rank = if ($scope) { 2 } elseif ($v.clave -in 'session','five_hour') { 0 } elseif ($v.clave -in 'weekly_all','seven_day') { 1 } else { 2 }
      $cols[$key] = [pscustomobject]@{ key=$key; label=$label; rank=$rank }
    }
  }
  $cols.Values | Sort-Object rank,label
}

function Disponible($v) {
  if ($null -eq $v -or (Campo $v 'vencida') -or $null -eq (Campo $v 'porcentaje')) { return }
  $reset = Campo $v 'reinicia'
  if ($reset -and (Faltan $reset) -le 0) { return }
  return [math]::Max(0, [math]::Min(100, 100 - [double]$v.porcentaje))
}

function FilaCuotas($p, $cols) {
  $stacked = $cols.Count -gt 3
  $n = [math]::Max(1,[math]::Min(3,$cols.Count))
  $rows = @{}
  $stale = $false
  if ($p) {
    foreach ($v in @(VentanasDe $p)) {
      if ($null -eq $v) { continue }
      $rows[(ColumnaId $v)] = $v
      if ((EdadDe $v $p.cuota) -ge $VIEJO_SEGUNDOS) { $stale = $true }
    }
  }
  $head = if ($stacked) { 23 } else { 0 }
  $block = 38 + $(if ($stacked) { 14 } else { 0 }) + $(if ($stale) { 13 } else { 0 })
  $height = if (-not $p) { if ($stacked) { 51 } else { 70 } }
    elseif (-not $rows.Count) { 49 }
    else { $head + [math]::Max(1,[math]::Ceiling($cols.Count/$n)) * $block + 5 }
  $part = Pieza $height
  $g = $part.g
  try {
    FondoTarjeta $g $height
    $right = $IX + $ANCHO_CONTENIDO
    $nameWidth = if ($stacked) { 0 } else { 98 }
    $width = ($ANCHO_CONTENIDO - $nameWidth)/$n
    if (-not $p) {
      GlifoProducto $g 'quartermaster' ([bool]$script:MenuOscuro) $IX 6 17
      Escribir $g 'quartermaster' ($IX+22) 7 $script:FTitulo $script:Tinta
      Escribir $g 'Quota remaining' $IX 31 $script:FChica $script:Tinta2
      $zone = [datetimeoffset]::Now.ToString('zzz')
      Escribir $g "Resets in UTC$zone" 0 31 $script:FEje $script:Tinta3 $right
      if (-not $stacked) {
        Escribir $g 'Profile' $IX 51 $script:FChica $script:Tinta3
        for ($i=0; $i -lt $cols.Count; $i++) {
          $edge = $IX + $nameWidth + ($i+1)*$width
          Escribir $g $cols[$i].label 0 51 $script:FChica $script:Tinta3 $edge ($width-3)
        }
      }
      $part.bmp.Tag = 'Quota remaining'
    } else {
      $name = NombreDe $p
      $spoken = @($name)
      GlifoProducto $g (MarcaDe $p) ([bool]$script:MenuOscuro) $IX 7 15
      $labelWidth = if ($rows.Count -and -not $stacked) { $nameWidth-20 } else { $ANCHO_CONTENIDO-20 }
      Escribir $g $name ($IX+20) 7 $script:FCabeceraSemi $script:Tinta -1 $labelWidth
      if (-not $rows.Count) {
        $status = if ((Campo (Campo $p 'relevancia') 'dormida')) { 'Inactive' } else { 'No reading' }
        $why = @($status, (Campo $p.cuota 'frase')) | Where-Object { $_ }
        $text = $why -join ' · '
        Escribir $g $text ($IX+20) 26 $script:FChica $script:Tinta2 -1 ($ANCHO_CONTENIDO-20)
        $spoken += $text
      } else {
        for ($i=0; $i -lt $cols.Count; $i++) {
          $c = $cols[$i]
          $v = $rows[$c.key]
          $edge = $IX + $nameWidth + (($i % $n)+1)*$width
          $y = 4 + $head + [math]::Floor($i/$n)*$block
          if ($stacked) {
            Escribir $g $c.label 0 $y $script:FEje $script:Tinta2 $edge ($width-3)
            $y += 14
          }
          $remaining = Disponible $v
          $value = if ($null -ne $remaining) { '{0:g}%' -f $remaining } else { '—' }
          $reset = if ($null -eq $v) { '' } elseif ($null -eq $remaining) { 'Expired' }
            elseif (Campo $v 'reinicia') { CuandoLocal $v.reinicia } else { 'Time unknown' }
          Escribir $g $value 0 $y $script:FPct $script:Tinta $edge ($width-3)
          Escribir $g $reset 0 ($y+16) $script:FEje $script:Tinta2 $edge ($width-3)
          $spoken += "$($c.label) $value $reset"
          if ($null -ne $remaining -and (EdadDe $v $p.cuota) -ge $VIEJO_SEGUNDOS) {
            $age = "$(Dur (EdadDe $v $p.cuota)) ago"
            Escribir $g $age 0 ($y+28) $script:FEje $script:Tinta3 $edge ($width-3)
            $spoken += $age
          }
        }
      }
      $part.bmp.Tag = $spoken -join ', '
    }
  } finally { $g.Dispose() }
  return $part.bmp
}


function Degrade([double]$y0, [double]$h, $color, [double]$a0, [double]$a1) {
  $r = New-Object System.Drawing.RectangleF([float]0, [float]($y0 - 1), [float]10, [float]($h + 2))
  return New-Object System.Drawing.Drawing2D.LinearGradientBrush($r, (Alfa $color $a0), (Alfa $color $a1),
    [System.Drawing.Drawing2D.LinearGradientMode]::Vertical)
}

# ── la curva ────────────────────────────────────────────────────────────

# Dónde cae un instante y un porcentaje dentro de la caja de la curva. Es el
# px() y el py() de VistaCuenta._curva en GNOME.
function EjeX($e, [double]$t) {
  if ($t -le $e.tMax) { return $e.x0 + ($e.xAhora - $e.x0) * ($t - $e.tMin) / ($e.tMax - $e.tMin) }
  if ($e.fin -le $e.tMax) { return $e.xFin }
  return $e.xAhora + ($e.xFin - $e.xAhora) * ($t - $e.tMax) / ($e.fin - $e.tMax)
}

function EjeY($e, [double]$p) { return $e.y0 + 2 + ($e.h - 4) * (1 - ($p - $e.pMin) / $e.rango) }

# Las muestras recientes de la barra que frena, dibujadas.
#
# El eje Y va del mínimo al máximo de la serie y NO de 0 a 100: lo que interesa
# acá es la PENDIENTE, y a escala completa una subida de tres puntos se ve
# plana. Por eso abajo dice de cuánto a cuánto fue: sin eso, una subida de 10 a
# 12 y una de 10 a 90 dibujan la misma rampa. Es _curva() de GNOME y
# dibujarCurva() de macOS.
function DibujarCurva($g, $m, [double]$x0, [double]$y0, [double]$w, [double]$h, $color) {
  $ts = @($m.ts); $ps = @($m.ps)
  $n = $ts.Count
  $mt = $ts | Measure-Object -Minimum -Maximum
  $mp = $ps | Measure-Object -Minimum -Maximum
  $tMin = [double]$mt.Minimum; $tMax = [double]$mt.Maximum
  $pMin = [double]$mp.Minimum; $pMax = [double]$mp.Maximum
  if ($tMax -le $tMin) { return }
  $fut = $m.futuro
  if ($fut) { $pMax = [math]::Max($pMax, [double]$fut.pFin) }
  $rango = [math]::Max(1.0, $pMax - $pMin)
  # Un píxel de aire a la derecha, para que el punto del final no quede cortado.
  $xFin = $x0 + $w - 3
  $xAhora = $xFin
  if ($fut) {
    # Pasado y futuro en UNA escala de tiempo cuando entran: la recta sigue
    # derecha y la pendiente se compara a ojo. Una semanal con el reinicio a
    # días dejaría el pasado en un píxel, así que ahí el pasado se queda con un
    # tercio y la raya de «ahora» avisa que la escala cambia.
    $pasado = $tMax - $tMin; $porVenir = [double]$fut.fin - $tMax
    $parte = if ($porVenir -le 2 * $pasado) { $pasado / ($pasado + $porVenir) } else { 0.34 }
    $xAhora = $x0 + ($xFin - $x0) * $parte
  }
  $e = @{
    x0 = $x0; xAhora = $xAhora; xFin = $xFin; tMin = $tMin; tMax = $tMax
    fin = $(if ($fut) { [double]$fut.fin } else { $tMax })
    y0 = $y0; h = $h; pMin = $pMin; rango = $rango
  }

  if ($fut) { DibujarFuturo $g $fut $e $x0 $y0 $w $h $color $ts[$n - 1] $ps[$n - 1] }

  $pts = New-Object 'System.Collections.Generic.List[System.Drawing.PointF]'
  for ($i = 0; $i -lt $n; $i++) { $pts.Add((Punto (EjeX $e $ts[$i]) (EjeY $e $ps[$i]))) }
  $area = New-Object 'System.Collections.Generic.List[System.Drawing.PointF]'
  $area.Add((Punto (EjeX $e $ts[0]) ($y0 + $h)))
  $area.AddRange($pts)
  $area.Add((Punto (EjeX $e $ts[$n - 1]) ($y0 + $h)))
  $br = Degrade $y0 $h $color 0.30 0.02
  $g.FillPolygon($br, $area.ToArray())
  $br.Dispose()

  $l = New-Object System.Drawing.Pen($color, [float]1.5)
  $l.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
  $g.DrawLines($l, $pts.ToArray())
  $l.Dispose()

  # El punto de ahora, que es el que se mira.
  $ult = $pts[$n - 1]
  $br = New-Object System.Drawing.SolidBrush($color)
  $g.FillEllipse($br, [float]($ult.X - 2.5), [float]($ult.Y - 2.5), [float]5, [float]5)
  $br.Dispose()

  $horas = ($tMax - $tMin) / 3600000
  # Ni $desde ni $hasta: PowerShell no distingue mayúsculas, y -Desde es un
  # parámetro de este archivo.
  $primero = [math]::Round($ps[0]); $ultimo = [math]::Round($ps[$n - 1])
  $rotulo = if ($primero -ne $ultimo) { "$primero → $ultimo %" } else { "$ultimo %, unchanged" }
  $yEje = $y0 + $h + 2
  if (-not $fut) {
    Escribir $g $rotulo $x0 $yEje $script:FEje $script:Tinta3
    $cola = if ($horas -ge 1) {
      'últimas ' + $horas.ToString('0.0', [cultureinfo]::InvariantCulture) + ' h'
    } else { 'Last hour' }
    Escribir $g $cola 0 $yEje $script:FEje $script:Tinta3 ($x0 + $w)
    return
  }

  # Con la proyección van tres rótulos: cuándo reinicia (al final), cuándo toca
  # el 100 % (debajo de ese punto) y de cuánto a cuánto fue (debajo del pasado).
  # Si no entran, se cae primero el del pasado, que es el único que la curva ya
  # dice sola.
  $critico = $PALETA['critico']
  $reinicio = $fut.reinicioTxt
  if ($null -ne $fut.techo) {
    $derTxt = if ($reinicio) { "Reset $reinicio" } else { 'Reset' }
    $colorDer = $script:Tinta3
  } elseif ([double]$fut.pFin -ge 100) {
    $derTxt = ('100 % ' + $fut.techoTxt).Trim()
    $colorDer = $critico
  } else {
    $derTxt = ('~{0} % at reset' -f [math]::Round([double]$fut.pFin)) + $(if ($reinicio) { " · $reinicio" } else { '' })
    $colorDer = $script:Tinta3
  }
  Escribir $g $derTxt 0 $yEje $script:FEje $colorDer ($x0 + $w)
  $libre = $x0 + $w - (Ancho $g $derTxt $script:FEje) - 10
  if ($null -ne $fut.techo) {
    $medio = ('100 % ' + $fut.techoTxt).Trim()
    $wMedio = Ancho $g $medio $script:FEjeSemi
    $xm = [math]::Min((EjeX $e ([double]$fut.techo)) - $wMedio / 2, $libre - $wMedio)
    $xm = [math]::Max($x0, $xm)
    if ($xm + $wMedio -le $libre + 0.5) {
      Escribir $g $medio $xm $yEje $script:FEjeSemi $critico
      $libre = $xm - 10
    }
  }
  if ($x0 + (Ancho $g $rotulo $script:FEje) -le $libre) {
    Escribir $g $rotulo $x0 $yEje $script:FEje $script:Tinta3
  }
}

# La recta punteada desde el último punto hasta el reinicio.
#
# Punteada porque no es un dato: es lo que pasa si seguís a este ritmo. Si toca
# el 100 % antes del reinicio, de ahí en adelante el tramo va en rojo y lleva
# escrito cuánto tiempo serían sin cuota: eso es lo que la frase «antes del
# reinicio» no deja ver. Es _futuro() de GNOME y dibujarFuturo() de macOS.
function DibujarFuturo($g, $fut, $e, [double]$x0, [double]$y0, [double]$w, [double]$h, $color,
                       [double]$tDesde, [double]$pDesde) {
  $xa = EjeX $e $tDesde; $ya = EjeY $e $pDesde
  $xt = EjeX $e $(if ($null -ne $fut.techo) { [double]$fut.techo } else { [double]$fut.fin })
  $yt = EjeY $e ([double]$fut.pFin)
  $xf = EjeX $e ([double]$fut.fin)
  $critico = $PALETA['critico']

  # «Ahora»: la raya que separa lo medido de lo supuesto.
  $l = New-Object System.Drawing.Pen((Alfa $script:Tinta3 0.6), [float]1)
  $l.DashPattern = [float[]]@(1.5, 2.0)
  $xr = [math]::Round($xa) + 0.5
  $g.DrawLine($l, [float]$xr, [float]$y0, [float]$xr, [float]($y0 + $h))
  $l.Dispose()

  if ($null -ne $fut.techo) {
    # El tiempo sin cuota: del techo al reinicio.
    $br = New-Object System.Drawing.SolidBrush((Alfa $critico 0.13))
    $g.FillRectangle($br, [float]$xt, [float]$y0, [float]($x0 + $w - $xt), [float]$h)
    $br.Dispose()
    $l = New-Object System.Drawing.Pen($critico, [float]2)
    $g.DrawLine($l, [float]($xt + 2.6), [float]$yt, [float]$xf, [float]$yt)
    $l.Dispose()
    $seg = [int][math]::Floor(([double]$fut.fin - [double]$fut.techo) / 1000)
    $texto = "At limit for $(Dur $seg)"
    $tw = Ancho $g $texto $script:FEjeSemi
    $th = 1.19 * $script:FEjeSemi.Size
    if ($x0 + $w - $xt -ge $tw + 10) {
      Escribir $g $texto ($xt + ($x0 + $w - $xt - $tw) / 2) ($y0 + 3 + ($h - 3 - $th) / 2) $script:FEjeSemi $critico
    }
  }

  # Debajo de la recta, el mismo degradé que el pasado pero más tenue.
  $br = Degrade $y0 $h $color 0.14 0.0
  $g.FillPolygon($br, [System.Drawing.PointF[]]@(
      (Punto $xa ($y0 + $h)), (Punto $xa $ya), (Punto $xt $yt), (Punto $xt ($y0 + $h))))
  $br.Dispose()

  # La recta termina en el borde del punto hueco y no en su centro.
  $radio = 2.6
  $largo = [math]::Sqrt(($xt - $xa) * ($xt - $xa) + ($yt - $ya) * ($yt - $ya))
  if ($largo -gt $radio + 1) {
    $k = ($largo - $radio) / $largo
    $l = New-Object System.Drawing.Pen($color, [float]1.5)
    # 3 px de trazo y 3 de hueco, como en las otras dos: en GDI+ el patrón va en
    # anchos de lápiz.
    $l.DashPattern = [float[]]@(2.0, 2.0)
    $l.DashCap = [System.Drawing.Drawing2D.DashCap]::Round
    $g.DrawLine($l, [float]$xa, [float]$ya, [float]($xa + ($xt - $xa) * $k), [float]($ya + ($yt - $ya) * $k))
    $l.Dispose()
  }

  # Donde termina la recta: un punto hueco, porque no es una lectura.
  $l = New-Object System.Drawing.Pen($(if ([double]$fut.pFin -ge 100) { $critico } else { $color }), [float]1.4)
  $g.DrawEllipse($l, [float]($xt - $radio), [float]($yt - $radio), [float](2 * $radio), [float](2 * $radio))
  $l.Dispose()
}

# ── una cuenta ──────────────────────────────────────────────────────────

# «dormida: sin usar hace 12 días · plan free».
#
# Por qué esta cuenta quedó al final y no encabeza. La decisión la toma el
# núcleo y llega hecha en `relevancia`; acá sólo se dibuja. Una cuenta que
# cambia de lugar sin decir por qué es indistinguible de un bug.
function FraseDormida($p) {
  if (-not $p.PSObject.Properties['relevancia'] -or -not $p.relevancia) { return $null }
  if (-not $p.relevancia.dormida) { return $null }
  return 'dormida: ' + (@($p.relevancia.porque) -join ' · ')
}

function Presupuesto($p) {
  if (-not $p.PSObject.Properties['presupuesto']) { return $null }
  return $p.presupuesto
}

# Lo que se dibuja de una cuenta, ya escrito. Es el __init__ de VistaCuenta en
# GNOME y el init de macOS: los textos y los colores salen de acá, y
# RecorrerCuenta sólo los pone en su lugar.
function ModeloCuenta($p, [int]$indice) {
  $cuota = $p.cuota
  $historia = if ($cuota.PSObject.Properties['historia']) { @($cuota.historia) } else { @() }
  $hist = @($historia | Where-Object {
      $null -ne $_ -and $_.PSObject.Properties['t'] -and $_.PSObject.Properties['porcentaje'] })
  $ts = @($hist | ForEach-Object { [double]$_.t })
  $ps = @($hist | ForEach-Object { [double]$_.porcentaje })
  $frena = $cuota.frena
  $proy = $p.proyeccion
  $sube = [bool]($proy -and $proy.PSObject.Properties['estado'] -and $proy.estado -eq 'sube')
  $choca = [bool]($sube -and $proy.chocasAntesDelReinicio)

  $filas = @()
  foreach ($v in @($cuota.mostrar)) {
    if ($null -eq $v) { continue }
    # Por clave Y alcance: dos semanales con alcance distinto comparten la clave
    # `weekly_scoped`, y marcar las dos es marcar ninguna.
    $esFrena = [bool]($null -ne $frena -and $v.clave -eq $frena.clave -and $v.alcance -eq $frena.alcance)
    $seg = Faltan $v.reinicia
    $edad = EdadDeBarra $v
    $filas += @{
      v        = $v
      etiqueta = (EtiquetaDe $v)
      pct      = [double]$v.porcentaje
      nivel    = (NivelDe ([double]$v.porcentaje) ([bool]($v.preocupa -or ($choca -and $esFrena))))
      frena    = $esFrena
      reinicio = $(if ($null -eq $seg) { $null } else { Dur $seg })
      vieja    = [bool]($edad -and $edad.EndsWith('· vieja'))
    }
  }

  $ritmo = FraseRitmo $proy
  $futuro = if ($ritmo) { HaciaDonde $proy $frena $choca $ts $ps } else { $null }

  # El presupuesto, con la barra que reparte nombrada como la nombra el panel.
  $pre = Presupuesto $p
  $nombre = ''
  if ($pre -and $pre.PSObject.Properties['barra'] -and $pre.barra) {
    $nombre = EtiquetaDe ([pscustomobject]@{
        clave   = $(if ($pre.PSObject.Properties['clave'] -and $pre.clave) { $pre.clave } else { '' })
        alcance = $(if ($pre.PSObject.Properties['alcance']) { $pre.alcance } else { $null })
        nombre  = $pre.barra
      })
  }

  # De cuándo es el número y cada cuánto se lee: «¿este número de cuándo es?»
  # no se contesta con un porcentaje.
  $edad = if ($cuota.PSObject.Properties['edadSegundos']) { $cuota.edadSegundos } else { $null }
  $vieja = [bool]($null -ne $edad -and [double]$edad -ge $VIEJO_SEGUNDOS)
  $leida = $null
  if ($null -ne $edad) { $leida = "Read $(Dur ([int]$edad)) ago" + $(if ($vieja) { ' · stale' } else { '' }) }
  $cada = CadaCuanto $hist

  $plan = $null
  # planNombre es el que se dibuja; `plan` queda para un qm anterior.
  if ($p.PSObject.Properties['planNombre'] -and $p.planNombre) { $plan = [string]$p.planNombre }
  elseif ($p.PSObject.Properties['plan'] -and $p.plan) { $plan = [string]$p.plan }

  return @{
    producto    = (MarcaDe $p)
    indice      = $indice
    titulo      = (NombreDe $p)
    cuenta      = $(if ($p.PSObject.Properties['cuenta'] -and $p.cuenta) { [string]$p.cuenta } else { $null })
    # Los otros perfiles logueados en esta misma cuenta, dicho por qm. $null en el
    # caso normal, y también con un qm anterior, que no manda el campo.
    compartida  = $(if ($p.PSObject.Properties['compartida'] -and $p.compartida) { [string]$p.compartida.frase } else { $null })
    plan        = $plan
    leida       = $leida
    vieja       = $vieja
    cada        = $(if ($null -ne $cada) { "every ~$(Dur ([int]$cada))" } else { $null })
    ts          = $ts
    ps          = $ps
    filas       = $filas
    ritmo       = $ritmo
    ritmoRojo   = $choca
    futuro      = $futuro
    presupuesto = @(RenglonesPresupuesto $pre $nombre)
    hoy         = (PctDiario $pre)
    dormida     = (FraseDormida $p)
  }
}

# El único lugar que sabe dónde va cada cosa de una cuenta. Sin $dibujar sólo
# mide, y devuelve el alto de la tarjeta. Es _recorrer() de VistaCuenta en GNOME
# y recorrer(dibujar:) en macOS, en el mismo orden y con las mismas medidas que
# la de macOS:
#
#   · quién es: el glifo, el nombre, el plan en una pastilla si entra, y a la
#     derecha de cuándo es el número; abajo el mail y cada cuánto se lee;
#   · un renglón por barra: el nombre, ↻ y cuánto falta para el reinicio, el
#     porcentaje, el medidor, y abajo la edad propia de la barra. La que frena
#     lleva el triángulo en el margen y, pegada, su curva;
#   · bajo una línea, lo que se deduce: hacia dónde vas, cuánto te toca hoy y
#     por qué la cuenta está dormida.
function RecorrerCuenta($g, $m, [bool]$dibujar) {
  $ix = [double]$IX
  $ancho = [double]$ANCHO_CONTENIDO
  $der = $ix + $ancho
  $nx = $ix + 20
  $y = [double]$PAD_ARRIBA

  # ── quién es ──
  $fLeida = if ($m.vieja) { $script:FChicaSemi } else { $script:FChica }
  $w1 = if ($m.leida) { Ancho $g $m.leida $fLeida } else { 0.0 }
  $hueco = $der - $nx - $(if ($m.leida) { $w1 + 10 } else { 0.0 })
  $wTitulo = [math]::Max(1.0, [math]::Min((Ancho $g $m.titulo $script:FTitulo), $hueco))
  # La pastilla del plan va arriba sólo si le quedan 48 px —o si entera es más
  # chica—; si no, baja al renglón del mail. Las mismas cuentas que GNOME.
  $planArriba = $null
  if ($m.plan) {
    $wPlan = (Ancho $g $m.plan $script:FPlan) + 12
    $lugar = $hueco - $wTitulo - 8
    if ($lugar -ge [math]::Min($wPlan, 48)) { $planArriba = [math]::Min($wPlan, $lugar) }
  }
  if ($dibujar) {
    GlifoProducto $g $m.producto ([bool]$script:MenuOscuro) $ix ($y + 2) 13
    Escribir $g $m.titulo $nx $y $script:FTitulo $script:Tinta -1 $wTitulo
    if ($null -ne $planArriba) {
      $cx = $nx + $wTitulo + 8
      $br = New-Object System.Drawing.SolidBrush((Alfa $script:Tinta 0.08))
      RectRedondeado $g (New-Object System.Drawing.RectangleF([float]$cx, [float]($y + 1), [float]$planArriba, [float]16)) 8 $br
      $br.Dispose()
      Escribir $g $m.plan ($cx + 6) ($y + 2.5) $script:FPlan $script:Tinta2 -1 ($planArriba - 12)
    }
    if ($m.leida) {
      Escribir $g $m.leida 0 ($y + 2) $fLeida $(if ($m.vieja) { $PALETA['aviso'] } else { $script:Tinta3 }) $der
    }
  }
  $y += 20

  $izq2 = (@($m.cuenta, $(if ($null -eq $planArriba) { $m.plan } else { $null })) | Where-Object { $_ }) -join ' · '
  if ($izq2 -or $m.cada) {
    if ($dibujar) {
      $w2 = if ($m.cada) { Ancho $g $m.cada $script:FChica } else { 0.0 }
      if ($izq2) {
        Escribir $g $izq2 $nx $y $script:FSub $script:Tinta3 -1 ($der - $nx - $(if ($m.cada) { $w2 + 10 } else { 0.0 }))
      }
      if ($m.cada) { Escribir $g $m.cada 0 $y $script:FChica $script:Tinta3 $der }
    }
    $y += 15
  }
  # Varios perfiles en la misma cuenta van en una sola tarjeta, y se dice: puede
  # ser a propósito o un login que quedó en la cuenta equivocada.
  if ($m.compartida) {
    if ($dibujar) { Escribir $g $m.compartida $nx $y $script:FSub $script:Tinta2 -1 ($der - $nx) }
    $y += 15
  }
  $y += 10

  # ── las barras ──
  foreach ($b in @($m.filas)) {
    $v = $b.v
    if ($dibujar) {
      $color = $PALETA[$b.nivel]
      $cifra = '{0}%' -f [math]::Round($b.pct)
      $wCifra = Ancho $g $cifra $script:FPct
      Escribir $g $cifra 0 ($y - 1) $script:FPct $script:Tinta $der
      $finRotulo = $der - $wCifra - 10
      if ($b.reinicio) {
        $xR = $der - $wCifra - 10 - (Ancho $g $b.reinicio $script:FChica)
        Escribir $g $b.reinicio $xR ($y + 0.5) $script:FChica $script:Tinta3
        GlifoReinicio $g $script:Tinta3 ($xR - 12) ($y + 2.5) 9.5
        $finRotulo = $xR - 12 - 8
      }
      if ($b.frena) {
        # La que frena se marca en el margen, como en la terminal.
        $br = New-Object System.Drawing.SolidBrush($color)
        $g.FillPolygon($br, [System.Drawing.PointF[]]@(
            (Punto ($ix - 9) ($y + 4.5)), (Punto ($ix - 4.5) ($y + 8)), (Punto ($ix - 9) ($y + 11.5))))
        $br.Dispose()
      }
      Escribir $g $b.etiqueta $ix $y $(if ($b.frena) { $script:FBarraFrena } else { $script:FBarra }) `
        $(if ($b.frena) { $script:Tinta } else { $script:Tinta2 }) -1 ([math]::Max(40, $finRotulo - $ix))
      Medidor $g $ix ($y + $ALTO_ROTULO) $ancho $ALTO_MEDIDOR $b.pct $color
    }
    $y += $ALTO_ROTULO + $ALTO_MEDIDOR
    # La curva va pegada a la barra que frena: es de ella.
    $conCurva = [bool]($b.frena -and @($m.ts).Count -ge 3)
    $quieta = if ($conCurva) { SinCambios $m.ts $m.ps } else { $null }
    $pie = PieBarra $v $quieta
    if ($pie) {
      if ($dibujar) {
        Escribir $g $pie $ix ($y + 3) $script:FEdad $(if ($b.vieja) { $PALETA['aviso'] } else { $script:Tinta3 }) -1 $ancho
      }
      $y += $ALTO_EDAD
    }
    if ($conCurva -and -not $quieta) {
      $y += 7
      $altoCurva = if ($m.futuro) { $ALTO_CURVA_FUTURO } else { $ALTO_CURVA }
      if ($dibujar) { DibujarCurva $g $m $ix $y $ancho $altoCurva $PALETA[$b.nivel] }
      $y += $altoCurva + $ALTO_EJE
    }
    $y += $ENTRE_BARRAS
  }

  # ── lo que se deduce ──
  $nPre = @($m.presupuesto).Count
  $renglones = $(if ($m.ritmo) { 1 } else { 0 }) + $nPre + $(if ($m.dormida) { 1 } else { 0 })
  if ($renglones -eq 0) { return [double]($y - $ENTRE_BARRAS + 13) }
  if ($dibujar) {
    $br = New-Object System.Drawing.SolidBrush($script:BordeTarjeta)
    $g.FillRectangle($br, [float]$ix, [float]$y, [float]$ancho, [float]1)
    $br.Dispose()
  }
  $y += 9
  $tx = $ix + 19
  if ($m.ritmo) {
    if ($dibujar) {
      $color = if ($m.ritmoRojo) { $PALETA['critico'] } else { $script:Tinta3 }
      GlifoTendencia $g $color ($ix + 1) ($y + 1.5) 11
      Escribir $g $m.ritmo $tx $y $(if ($m.ritmoRojo) { $script:FRenglonSemi } else { $script:FRenglon }) `
        $color -1 ($der - $tx)
    }
    $y += $ALTO_RENGLON
  }
  if ($nPre) {
    if ($dibujar) {
      # Al lado, un anillo con lo gastado de hoy: el mismo medidor que tiene el
      # ícono de la cuenta en la bandeja, y que el panel nunca explicaba.
      $medio = $y + $nPre * $ALTO_RENGLON / 2 - 1
      $hoy = if ($null -ne $m.hoy) { [double]$m.hoy } else { 0.0 }
      Anillo $g ($ix + 6.5) $medio 5 2.2 ($hoy / 100) $PALETA[(NivelDe $hoy $false)] (Alfa $script:Tinta 0.15)
      $i = 0
      foreach ($r in @($m.presupuesto)) {
        Escribir $g $r $tx ($y + $i * $ALTO_RENGLON) $script:FRenglon $script:Tinta2 -1 ($der - $tx)
        $i++
      }
    }
    $y += $nPre * $ALTO_RENGLON
  }
  if ($m.dormida) {
    if ($dibujar) {
      GlifoDormida $g $script:Tinta3 ($ix + 1) ($y + 1.5) 11
      Escribir $g $m.dormida $tx $y $script:FDormida $script:Tinta3 -1 ($der - $tx)
    }
    $y += $ALTO_RENGLON
  }
  return [double]($y + 10)
}

# Una cuenta con número, en su tarjeta. Acá sólo llegan cuentas CON número: las
# mudas van a DibujarSinCuota, que las junta en una tarjeta sola.
#
# El `[-1]` no es maña: una función de PowerShell devuelve TODO lo que se le
# escapa al pipeline, y un `.Add()` sin `[void]` adentro del recorrido
# convertiría el alto en un arreglo y la tarjeta en una excepción.
function DibujarPerfil($p, [int]$indice) {
  $m = @(ModeloCuenta $p $indice)[-1]
  $alto = [math]::Ceiling([double](@(RecorrerCuenta (GraficoDeMedir) $m $false)[-1]))
  $pz = Pieza $alto
  FondoTarjeta $pz.g $alto
  $null = RecorrerCuenta $pz.g $m $true
  $pz.g.Dispose()
  return $pz.bmp
}

# ── la cabecera ─────────────────────────────────────────────────────────
# HIGHEST USAGE.
#
# Es VistaResumen de GNOME y de macOS. Con varias cuentas la primera pregunta
# no es «cómo va cada una» sino «cuál me frena y cuándo me suelta», y eso es una
# sola línea: va arriba de todo, en una tarjeta TEÑIDA con el color del estado
# —es lo primero que se mira, y el color dice si hace falta seguir leyendo antes
# de leer nada— y el detalle por cuenta viene después.
#
# QUIÉN encabeza lo decide qm y llega en $datos.frenaPrimero. Acá adentro había
# un foreach que se quedaba con el `frena` de porcentaje más alto: la misma
# elección estaba escrita seis veces, una por pantalla, y las seis coincidían
# sólo por casualidad. El día que el criterio cambió —una cuenta dormida en
# 100 % ya no encabeza— cinco se quedaron con el criterio viejo.
#
# Devuelve $null cuando ninguna cuenta dejó número: una cabecera vacía sería
# peor que no tenerla, y cada perfil ya dice su propia frase abajo.
function DibujarResumen($datos) {
  if (-not $datos.PSObject.Properties['frenaPrimero']) { return $null }
  $lider = $datos.frenaPrimero
  if ($null -eq $lider -or -not $lider.PSObject.Properties['ventana'] -or $null -eq $lider.ventana) { return $null }
  $v = $lider.ventana
  $p = @($datos.perfiles | Where-Object { $_.perfil -eq $lider.perfil }) | Select-Object -First 1

  $choca = [bool]($p -and $p.proyeccion -and $p.proyeccion.estado -eq 'sube' `
      -and $p.proyeccion.chocasAntesDelReinicio)
  $pct = [double]$v.porcentaje
  $nivel = NivelDe $pct ([bool]($v.preocupa -or $choca))
  $c = $PALETA[$nivel]
  $cuenta = Corto $(if ($p) { $p.perfil } else { $lider.perfil })

  $pz = Pieza $ALTO_RESUMEN
  $g = $pz.g
  FondoTarjeta $g $ALTO_RESUMEN (Alfa $c $(if ($script:MenuOscuro) { 0.13 } else { 0.08 })) (Alfa $c 0.30)

  $lado = 46.0
  Anillo $g ($IX + $lado / 2) ($ALTO_RESUMEN / 2) ($lado / 2 - 3) 5.5 `
    ([math]::Max(0.0, [math]::Min(100.0, $pct)) / 100) $c (Alfa $c 0.22)

  $x = $IX + $lado + 13
  $der = $IX + $ANCHO_CONTENIDO
  EscribirEspaciado $g 'HIGHEST USAGE' $x 9 $script:FRotulo $script:Tinta3 0.6
  $cifra = '{0}%' -f [math]::Round($pct)
  $yCifra = 20
  Escribir $g $cifra $x $yCifra $script:FCifra $script:Tinta
  # El nombre va a la derecha de la cifra, sobre su misma línea de base, y
  # recortado contra el margen: es el texto más largo de la cabecera —perfil
  # más barra— y era el que primero se salía.
  $xNombre = $x + (Ancho $g $cifra $script:FCifra) + 7
  Escribir $g "$cuenta · $(EtiquetaDe $v)" $xNombre ($yCifra + 0.95 * ($script:FCifra.Size - $script:FLider.Size)) `
    $script:FLider $script:Tinta2 -1 ($der - $xNombre)

  # Cuando ya te frenó, lo que importa no es cuándo «reinicia»: es cuándo
  # volvés a poder trabajar. Es la misma fecha y una pregunta distinta. Y la
  # hora de acá, que es lo que se usa para planear; y la edad propia de la
  # barra, que suele ser de una lectura más vieja que su cuenta.
  $seg = Faltan $v.reinicia
  $urgente = ($pct -ge 95)
  if ($null -eq $seg) { $texto = 'Reset time unknown'; $urgente = $false }
  elseif ($urgente -and $seg -gt 0) { $texto = "libre en $(Dur $seg)" }
  else { $texto = Reinicio $seg }
  $hora = CuandoLocal $v.reinicia
  if ($hora -and $null -ne $seg -and $seg -ge 0) { $texto += " · $hora" }
  $edad = if ($v.PSObject.Properties['medidoEn']) { Faltan $v.medidoEn } else { $null }
  if ($null -ne $edad) { $texto += " · Read $(Dur ([int][math]::Max(0, -$edad))) ago" }
  Escribir $g $texto $x ($ALTO_RESUMEN - 23) $(if ($urgente) { $script:FCabeceraSemi } else { $script:FCabecera }) `
    $(if ($urgente) { $c } else { $script:Tinta2 }) -1 ($der - $x)

  $g.Dispose()
  return $pz.bmp
}

# ── las que no tienen número ────────────────────────────────────────────
# Las cuentas sin número DE CUOTA, juntas en una tarjeta.
#
# Es VistaSinCuota de GNOME y de macOS. Cada perfil mudo se llevaba una tarjeta
# entera de 340 px para decir una línea, y con cuatro perfiles el panel se iba
# de pantalla mostrando sobre todo lo que NO se sabe. Juntas además se leen
# mejor: no son tres misterios distintos, es un hecho con varios nombres. Por
# eso se agrupan por frase, en el orden en que aparecieron: dos cuentas pueden
# estar calladas por motivos distintos, y ahí la frase importa.
#
# Sin cuota NO es sin dato: si qm mandó el consumo local, va pegado al nombre,
# y sólo cuando hay algo que contar — un «0» al lado de cada cuenta dormida
# sería ruido con la misma forma que un dato.
#
# Ojo: esto agrupa el PANEL solamente. En la bandeja cada perfil mudo conserva
# su propio item, y eso es a propósito — está explicado en ModeloPaneles.
function DibujarSinCuota($calladas) {
  $cal = @($calladas)
  if (-not $cal.Count) { return $null }

  $grupos = New-Object System.Collections.ArrayList
  foreach ($c in $cal) {
    $etiqueta = if ($c.tokens -gt 0) { "$($c.nombre) $(TokensCorto $c.tokens)" } else { [string]$c.nombre }
    $grupo = $null
    foreach ($gr in $grupos) { if ($gr.frase -eq $c.frase) { $grupo = $gr; break } }
    if ($null -eq $grupo) {
      $grupo = @{ frase = [string]$c.frase; nombres = (New-Object System.Collections.ArrayList) }
      [void]$grupos.Add($grupo)
    }
    [void]$grupo.nombres.Add($etiqueta)
  }

  # Medir antes de dibujar: el alto depende de cuántos renglones ocupa cada frase.
  $gm = GraficoDeMedir
  $lh = 1.24 * $script:FFrase.Size
  $alto = $PAD_ARRIBA + 18
  foreach ($gr in $grupos) {
    $gr.renglones = PartirConCodigo $gm $gr.frase $script:FFrase $script:FCodigo $ANCHO_CONTENIDO
    $alto += 17 + $gr.renglones.Count * $lh + 9
  }
  $alto = [math]::Ceiling($alto + 3)

  $pz = Pieza $alto
  $g = $pz.g
  FondoTarjeta $g $alto
  $y = [double]$PAD_ARRIBA
  EscribirEspaciado $g 'NO QUOTA READING' $IX $y $script:FRotulo $script:Tinta3 0.6
  $y += 18
  foreach ($gr in $grupos) {
    Escribir $g ($gr.nombres -join ' · ') $IX $y $script:FNombres $script:Tinta2 -1 $ANCHO_CONTENIDO
    $y += 17
    EscribirRenglones $g $gr.renglones $IX $y $script:FFrase $script:Tinta3 $ANCHO_CONTENIDO $lh
    $y += $gr.renglones.Count * $lh + 9
  }
  $g.Dispose()
  return $pz.bmp
}

# El pie del panel: CUÁNDO DEJA DE SER CIERTO ESTE NÚMERO.
#
# Cada cuenta dice de cuándo es su número; esto dice cuándo deja de serlo. Es
# la otra mitad de la misma pregunta, y es el renglón que baja solo mientras el
# panel está abierto — por eso se dibuja aparte y no adentro de una tarjeta. Va
# alineado con el contenido de las tarjetas, como en GNOME.
function DibujarPieLectura([double]$falta) {
  $pz = Pieza $ALTO_PIE
  Escribir $pz.g "Next reading in $(CuentaRegresiva $falta)" $IX 4 $script:FChica $script:Tinta3
  $pz.g.Dispose()
  return $pz.bmp
}

# ── los íconos de la bandeja ────────────────────────────────────────────
# Uno por cuenta: el medidor de su ventana corta y, al lado, cuánto le queda.
#
# La barra de menú de macOS y la de GNOME muestran una TIRA —marca, medidor y
# número, una vez por cuenta— y eso es lo que se viene a mirar. En un item de
# bandeja las tres cosas no caben: es un cuadrado de 16x16 a 96 dpi y no tiene
# etiqueta de texto. Así que la tira se reparte: un item por cuenta, y arriba de
# todos el general, que dice lo de la máquina entera con la marca del proveedor
# que frena primero — incluso cuando qm no contesta y es el único que queda.
#
# De las tres, el item de una cuenta lleva el medidor y el número. La primera
# versión dibujaba el porcentaje adentro del ícono, junto con lo demás; a 16x16
# un dígito se leía y dos eran una mancha, y el número se fue al tooltip y al
# menú. Volvió con otra cuenta: ocupa el lugar que tenía la marca, y el ícono
# se dibuja al tamaño EXACTO que pide la bandeja (LadoIcono) en vez de a 32 px
# para que Windows lo achique, que es promediar trazos de un píxel. La marca de
# la cuenta sigue en el general, en el tooltip y en el panel que abre el ícono;
# una cuenta sin lectura la conserva, con la pista vacía y sin número, igual
# que en las otras dos barras.
#
# No va un segundo item con el número al lado del de la marca. Windows
# identifica cada item por (ejecutable + UID) y el UID lo reparte WinForms por
# orden de creación —ver ModeloPaneles—, así que duplicar los items le mudaría
# de cuenta a cada ícono que el usuario fijó en la barra arrastrándolo.
#
# El número va en la tinta de la barra —blanco sobre la oscura, negro sobre la
# clara—, igual que en GNOME y en macOS. El color del nivel lo lleva el medidor.
#
# La pista es gris al 41 % de alfa a propósito: la barra de tareas puede ser
# clara u oscura y el ícono no se entera, así que un gris translúcido es lo
# único que se ve en las dos.

# El lado de un ícono de bandeja en píxeles de pantalla: 16 a 96 dpi, 20 al
# 125 %, 24 al 150 %, 32 al 200 %. El proceso se declara al tanto del DPI al
# arrancar, así que SmallIconSize ya viene escalado. El modo captura lo fija
# para dibujar la misma tira a varios tamaños.
$script:LadoIconoFijo = 0
function LadoIcono {
  if ($script:LadoIconoFijo -gt 0) { return [int]$script:LadoIconoFijo }
  try {
    return [int][math]::Max(16, [System.Windows.Forms.SystemInformation]::SmallIconSize.Width)
  } catch { return 32 }
}

# Las medidas de los dígitos en negrita, a 100 px de cuerpo, sacadas del TRAZO y
# no de las métricas de la fuente: GDI+ no dice la altura de las cifras, y
# centrar con el alto de línea las deja corridas hacia arriba. Los dígitos de
# Segoe UI son tabulares —todos avanzan lo mismo—, así que con el avance, el
# trazo de un cero y el alto de las diez cifras alcanza para cualquier número.
#
# Devuelve $null si no se pudo medir: quien llama dibuja entonces el ícono de
# siempre, con la marca. Un ícono sin número es mejor que una bandeja muerta.
$script:MedidasDigitos = $null
$script:FamiliaDigitos = 'Segoe UI'
function MedidasDigitos {
  if ($null -ne $script:MedidasDigitos) { return $script:MedidasDigitos }
  $familia = $null; $formato = $null
  try {
    try { $familia = New-Object System.Drawing.FontFamily($script:FamiliaDigitos) }
    catch {
      $script:FamiliaDigitos = [System.Drawing.FontFamily]::GenericSansSerif.Name
      $familia = New-Object System.Drawing.FontFamily($script:FamiliaDigitos)
    }
    $formato = [System.Drawing.StringFormat]([System.Drawing.StringFormat]::GenericTypographic.Clone())
    $negrita = [int][System.Drawing.FontStyle]::Bold
    $cajas = @{}
    foreach ($texto in @('0', '00', '0123456789')) {
      $camino = New-Object System.Drawing.Drawing2D.GraphicsPath
      try {
        $camino.AddString($texto, $familia, $negrita, [float]100,
                          (New-Object System.Drawing.PointF([float]0, [float]0)), $formato)
        $cajas[$texto] = $camino.GetBounds()
      } finally { $camino.Dispose() }
    }
    $m = @{
      avance = [double]($cajas['00'].Width - $cajas['0'].Width)
      tinta  = [double]$cajas['0'].Width
      borde  = [double]$cajas['0'].X
      arriba = [double]$cajas['0123456789'].Y
      alto   = [double]$cajas['0123456789'].Height
    }
    if ($m.avance -le 0 -or $m.tinta -le 0 -or $m.alto -le 0) { return $null }
    $script:MedidasDigitos = $m
    return $m
  } catch { return $null }
  finally {
    if ($formato) { $formato.Dispose() }
    if ($familia) { $familia.Dispose() }
  }
}

# El número del ícono, centrado en su caja. Las medidas van sobre 32, como el
# resto del ícono: la escala del Graphics las lleva al lado real, y el ajuste a
# la grilla se hace ahí, sobre los píxeles que se van a ver.
#
# Uno y dos dígitos se dibujan al mismo cuerpo —el que deja entrar dos— para
# que el número no cambie de tamaño al pasar de 10 a 9.
function NumeroDeIcono($g, $m, [string]$texto, [double]$x, [double]$y, [double]$w, [double]$h, $pincel) {
  $n = $texto.Length
  $s = [math]::Min($w / (([math]::Max(2, $n) - 1) * $m.avance + $m.tinta), $h / $m.alto)
  $anchoTinta = ($n - 1) * $m.avance + $m.tinta
  $ox = $x + ($w - $anchoTinta * $s) / 2 - $m.borde * $s
  $oy = $y + ($h - $m.alto * $s) / 2 - $m.arriba * $s
  $formato = [System.Drawing.StringFormat]([System.Drawing.StringFormat]::GenericTypographic.Clone())
  $fuente = New-Object System.Drawing.Font($script:FamiliaDigitos, [float](100.0 * $s),
    [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
  try {
    # Antialias y no ClearType: sobre un fondo transparente ClearType deja un
    # borde negro alrededor de cada letra.
    $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
    $g.DrawString($texto, $fuente, $pincel, [float]$ox, [float]$oy, $formato)
  } finally { $fuente.Dispose(); $formato.Dispose() }
}

# Keep the all-profiles shortcut in its existing tray slot. When a quota governs,
# identify it with its provider mark and the remaining meter: this is the one
# tray item that says WHICH provider, so it carries no number.
#
# Dibujo* devuelve el mapa de bits y lo libera quien llama; Icono* lo envuelve
# en el ícono que va a la bandeja. Van separados para que el modo captura
# guarde los píxeles tal cual se dibujaron, sin pasar por un HICON.
function DibujoGeneral($datos) {
  $lider = Campo $datos 'frenaPrimero'
  $v = Campo $lider 'ventana'
  if ($null -ne $v) {
    foreach ($p in $datos.perfiles) {
      if ($p.perfil -ne $lider.perfil -or ((Campo $lider 'producto') -and $p.producto -ne $lider.producto)) { continue }
      $alternativa = Campo $p.cuota 'barraAlternativa'
      if ($null -ne $alternativa) { $v = $alternativa }
      return (DibujoCuenta $p (Disponible $v) (NivelDe $v.porcentaje ([bool](Campo $v 'preocupa'))) $false)
    }
  }
  # The neutral dash still opens the overview when there is no current reading.
  $bmp = Lienzo 32 32
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  try {
    $ink = if ($script:BarraOscura) { [System.Drawing.Brushes]::White } else { [System.Drawing.Brushes]::Black }
    $g.FillRectangle($ink, 7, 14, 18, 4)
  } finally { $g.Dispose() }
  return $bmp
}

function IconoGeneral($datos) {
  $bmp = DibujoGeneral $datos
  try { return (IconoDesdeBitmap $bmp) }
  finally { $bmp.Dispose() }
}

function IconoDesdeBitmap($bmp) {
  $handle = $bmp.GetHicon()
  $ico = [System.Drawing.Icon]::FromHandle($handle)
  try { return $ico.Clone() }
  finally { $ico.Dispose(); [Qm.Nativo]::DestroyIcon($handle) | Out-Null }
}

function DibujoCuenta($p, $corta, [string]$nivelCorta, [bool]$conNumero) {
  # El número es lo que queda de la ventana corta, redondeado como en GNOME.
  # Sin lectura no hay número, y entonces el ícono es el de la marca.
  $numero = $null
  $medidas = $null
  if ($conNumero -and $null -ne $corta) {
    $medidas = MedidasDigitos
    if ($null -ne $medidas) {
      $numero = [string][int][math]::Round([math]::Max(0.0, [math]::Min(100.0, [double]$corta)))
    }
  }

  # Con número, al tamaño exacto de la bandeja: las letras se ajustan a los
  # píxeles que se van a ver. Sin número, a 32 px como siempre: la marca y el
  # medidor son formas y aguantan que Windows las achique.
  $lado = if ($null -ne $numero) { LadoIcono } else { 32 }
  $bmp = Lienzo $lado $lado
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  try {
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.Clear([System.Drawing.Color]::Transparent)
    # Todas las medidas de acá abajo son sobre 32.
    if ($lado -ne 32) { $g.ScaleTransform([float]($lado / 32.0), [float]($lado / 32.0)) }
    $ink = if ($script:BarraOscura) { [System.Drawing.Brushes]::White } else { [System.Drawing.Brushes]::Black }

    # El medidor es la ventana CORTA —la sesión de 5 h, o la semanal si el plan no
    # tiene sesión—: es la que te frena AHORA y la única que se mueve dentro del
    # rato que mirás la bandeja.
    # 22 de 32 es la misma proporción que altoBarra/alto en medidores() de Swift
    # (15 de 22). A 26 el medidor le ganaba al glifo y el ícono dejaba de decir
    # de qué cuenta era.
    $ancho = 6.0; $y0 = 5.0; $altoBarra = 22.0
    # Dónde va el medidor. Con la marca, a su derecha. Con número, a la
    # izquierda y el número después, que es el orden de las otras dos barras.
    $x = 23.0
    if ($null -eq $numero) {
      $marca = MarcaDe $p
      if ($marca) { GlifoProducto $g $marca ([bool]$script:BarraOscura) 0 6 20 }
      else {
        $nombre = if ($p.producto -eq 'opencode' -and (Campo $p 'plan')) { $p.plan } else { $p.producto }
        if ($nombre) {
          $etiqueta = $nombre.Substring(0,[Math]::Min(2,$nombre.Length)).ToUpperInvariant()
          $g.DrawString($etiqueta, [System.Drawing.SystemFonts]::DefaultFont, $ink, [float]0, [float]8)
        }
      }
    } else {
      $x = 0.0
      # Para «100» siguen entrando el medidor y las tres cifras. A 16 px
      # quedan dos para la barra, uno de separación y trece para el número.
      if ($numero.Length -eq 3) { $ancho = 4.0 }
      $inicio = $ancho * 1.5
      # Medio píxel de margen a 16 px por el ajuste a la grilla de la fuente.
      NumeroDeIcono $g $medidas $numero $inicio $y0 (31.0 - $inicio) $altoBarra $ink
    }

    $r = $ancho / 2
    $brPista = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(105, 128, 128, 128))
    RectRedondeado $g (New-Object System.Drawing.RectangleF($x, $y0, $ancho, $altoBarra)) $r $brPista
    $brPista.Dispose()
    if ($null -ne $corta -and $corta -gt 0) {
      $frac = [math]::Max(0, [math]::Min(100, $corta)) / 100
      $h = [math]::Max($ancho, $altoBarra * $frac)
      $br = New-Object System.Drawing.SolidBrush($PALETA[$nivelCorta])
      # Se llena desde ABAJO, como el medidor vertical de la barra de macOS.
      RectRedondeado $g (New-Object System.Drawing.RectangleF($x, ($y0 + $altoBarra - $h), $ancho, $h)) $r $br
      $br.Dispose()
    }
  } finally { $g.Dispose() }
  return $bmp
}

# El ícono de una cuenta en la tira: medidor y número. `$conNumero` en $false
# deja la marca en lugar del número, que es lo que usa el general.
function IconoCuenta($p, $corta, [string]$nivelCorta, [bool]$conNumero = $true) {
  $bmp = DibujoCuenta $p $corta $nivelCorta $conNumero
  try { return (IconoDesdeBitmap $bmp) }
  finally { $bmp.Dispose() }
}

# ── datos ───────────────────────────────────────────────────────────────

# La zona horaria de ESTA máquina, con un nombre que entienda el Node de
# adentro de WSL.
#
# Sin esto, una WSL recién instalada corre en UTC —no hereda la zona de
# Windows— y qm calcula la medianoche allá adentro. En Buenos Aires eso hacía
# que «hoy» terminara a las 21:00: el presupuesto diario se reiniciaba tres
# horas antes de que cambiara el día en la pantalla, y lo gastado de noche se
# contaba en el día siguiente. Los números eran correctos para un día que no
# era el del usuario.
#
# Tiene que ser un nombre de IANA. El `TZ` de POSIX de toda la vida —`<-03>3`—
# Node lo ignora y se queda en UTC SIN DECIR NADA, que es la peor forma de
# fallar: la frase sale igual de prolija con el día corrido tres horas.
function TzIana() {
  # .NET 6+ —o sea PowerShell 7— sabe traducir el id de Windows al de IANA, que
  # es la respuesta buena: se lleva el horario de verano puesto.
  try {
    $iana = $null
    if ([System.TimeZoneInfo]::TryConvertWindowsIdToIanaId([System.TimeZoneInfo]::Local.Id, [ref]$iana)) {
      return $iana
    }
  } catch {
    # Windows PowerShell 5.1 no tiene el método: sigue por abajo.
  }
  # El corrimiento de AHORA, que se recalcula en cada llamada y por eso entra
  # solo en el horario de verano. `Etc/GMT` tiene el signo al revés que todo el
  # mundo: Etc/GMT+3 es UTC-3. Las zonas de media hora se redondean a la hora
  # —quedan 30 minutos corridas— y eso es infinitamente menos que las cinco
  # horas y media que se corre India si no se manda nada.
  $off = [System.TimeZoneInfo]::Local.GetUtcOffset([datetime]::Now)
  $h = [int][math]::Round($off.TotalHours)
  if ($h -eq 0) { return 'UTC' }
  return ('Etc/GMT{0}{1}' -f $(if ($h -gt 0) { '-' } else { '+' }), [math]::Abs($h))
}

function ArgsWsl([string]$cmd) {
  $prefijo = if ($Distro) { "-d $Distro " } else { '' }
  return "$prefijo-e bash -lc `"TZ='$(TzIana)' $cmd`""
}

# ── de dónde sale el número: Windows nativo o WSL ───────────────────────
#
# Hasta acá esto era WSL y nada más: `wsl.exe` estaba escrito a mano en los tres
# lugares que corren qm. Eso deja afuera al usuario de Windows NATIVO —el que
# instala por winget y tiene Claude Code del lado de Windows— que es justo a
# quien apunta tener un instalador. Y el CLI ya andaba nativo: está medido en
# numeros/h4-windows.md, con `plataforma: win32`. Lo único que faltaba era
# `qm.cmd`, que ahora existe.
#
# Cómo se elige, en orden, y por qué ese orden:
#
#   1. -Qm <ruta>        lo que el usuario pidió explícitamente, gana siempre.
#   2. -QmLinux <ruta>   pedir el de adentro de WSL ES pedir WSL. Es lo que pasa
#                        el lanzador bin/qm-tray, así que quien viene de WSL
#                        sigue exactamente como antes.
#   3. qm.cmd al lado    el instalador deja los dos archivos en el mismo bin\.
#   4. qm.cmd en el PATH un `scoop install` o un PATH puesto a mano.
#   5. WSL               lo de siempre, si hay wsl.exe.
#
# Si no hay ninguno NO se dibuja un cero: se devuelve una frase. Un ícono que
# no encontró a qm y un ícono que encontró un 0 % se ven parecido y significan
# cosas opuestas (SOUL.md: silencio es el bug).
$script:QmResuelto = $null

function ResolverQm {
  if ($null -ne $script:QmResuelto) { return $script:QmResuelto }

  $r = [pscustomobject]@{ Modo = 'ninguno'; Qm = ''; Web = ''; Motivo = '' }
  $nativo = ''

  if ($Qm) {
    # 1. Lo que pidieron. Si no está, se dice cuál falta y se termina acá: ir a
    #    buscar otro sería contestar una pregunta distinta de la que hicieron.
    if (Test-Path -LiteralPath $Qm) { $nativo = $Qm }
    else { $r.Motivo = "no existe el qm que me pasaste: $Qm" }
  } elseif ($script:PidieronQmLinux) {
    # 2. Pedir el de adentro de WSL es pedir WSL, exista o no wsl.exe. No se
    #    comprueba a propósito: si falta, la frase que sale de intentar correrlo
    #    dice qué pasó, y eso es mejor diagnóstico que «no encuentro nada».
    $r.Modo = 'wsl'
    $r.Qm = $QmLinux
    $r.Web = 'qm-web'
  } else {
    # 3 y 4. El qm.cmd que dejó el instalador al lado, o uno en el PATH.
    $alLado = Join-Path $script:MiBin 'qm.cmd'
    if (Test-Path -LiteralPath $alLado) {
      $nativo = $alLado
    } else {
      $enPath = Get-Command 'qm.cmd' -CommandType Application -ErrorAction SilentlyContinue |
        Select-Object -First 1
      if ($enPath) { $nativo = $enPath.Source }
    }
    # 5. Y si no hay nada nativo, WSL, que es de donde viene esta bandeja.
    if (-not $nativo) {
      if (Get-Command 'wsl.exe' -CommandType Application -ErrorAction SilentlyContinue) {
        $r.Modo = 'wsl'
        $r.Qm = $QmLinux
        $r.Web = 'qm-web'
      } else {
        $r.Motivo = 'Could not find qm.cmd or wsl.exe. Install Quartermaster or specify -Qm <path>.'
      }
    }
  }

  if ($nativo) {
    $r.Modo = 'nativo'
    $r.Qm = $nativo
    # qm-web.cmd vive al lado de qm.cmd, siempre: los instala el mismo paquete.
    $web = Join-Path (Split-Path -Parent $nativo) 'qm-web.cmd'
    $r.Web = if (Test-Path -LiteralPath $web) { $web } else { '' }
  }

  $script:QmResuelto = $r
  return $r
}

<#
Un ProcessStartInfo listo para correr qm (o qm-web) donde sea que esté.

Los tres lugares que corren qm —leer, calentar y abrir el tablero— pasan por
acá, así que el modo se decide UNA vez y no tres. Es la misma razón por la que
`mostrar` y `frena` se resuelven en el CLI y no en cada renderer: una regla en
tres lugares es una regla que el día que se edita uno da tres respuestas.

En nativo va por cmd.exe y no directo: un .cmd no es un ejecutable para
CreateProcess. Las comillas de más alrededor de todo son las que documenta
`cmd /?` para que /s deje el resto intacto, y hacen falta porque la ruta de
instalación por defecto tiene espacios.
#>
function PsiQm([string]$argumentos, [string]$programa = 'qm') {
  $r = ResolverQm
  if ($r.Modo -eq 'ninguno') { return $null }

  $psi = New-Object System.Diagnostics.ProcessStartInfo
  if ($r.Modo -eq 'wsl') {
    $exe = if ($programa -eq 'web') { $r.Web } else { $r.Qm }
    $psi.FileName = 'wsl.exe'
    $psi.Arguments = ArgsWsl "$exe $argumentos"
  } else {
    $exe = if ($programa -eq 'web') { $r.Web } else { $r.Qm }
    if (-not $exe) { return $null }
    $comspec = $env:ComSpec
    if (-not $comspec) { $comspec = 'cmd.exe' }
    $psi.FileName = $comspec
    $psi.Arguments = "/d /s /c `"`"$exe`" $argumentos`""
  }
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  return $psi
}

function Leer {
  # Devuelve el objeto del JSON, o un string con la frase del problema.
  # Silencio es el bug (SOUL.md): si no hay número, hay una frase.

  # El JSON de un archivo en vez del de qm. Acá se LEVANTA si no se puede leer,
  # al revés que todo lo demás en esta función: una frase se dibujaría como un
  # panel de una línea y el gate la mediría como si fuera un panel válido, que
  # es exactamente la falla que el gate tiene que encontrar. Mismo criterio que
  # leer_desde() en bin/qm-indicator.
  if ($Desde) {
    $texto = [System.IO.File]::ReadAllText($Desde, [System.Text.Encoding]::UTF8)
    return ($texto | ConvertFrom-Json)
  }

  $psi = PsiQm '--json --breve --idioma=en'
  if ($null -eq $psi) { return (ResolverQm).Motivo }
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.StandardOutputEncoding = [System.Text.Encoding]::UTF8
  $psi.StandardErrorEncoding = [System.Text.Encoding]::UTF8
  try {
    $p = [System.Diagnostics.Process]::Start($psi)
    $salida = $p.StandardOutput.ReadToEnd()
    $err = $p.StandardError.ReadToEnd()
    if (-not $p.WaitForExit(20000)) { try { $p.Kill() } catch { }; return 'qm timed out after 20 s' }
  } catch {
    return "Could not run qm: $($_.Exception.Message)"
  }
  # 3 es "cruzaste el umbral", no un error.
  if ($p.ExitCode -ne 0 -and $p.ExitCode -ne 3) {
    $linea = (($err + $salida).Trim() -split "`n")[0]
    if (-not $linea) { $linea = 'No details' }
    return "qm exited $($p.ExitCode): $linea"
  }
  try { return ($salida | ConvertFrom-Json) } catch { return 'qm returned invalid JSON' }
}

# `Leer` devuelve un OBJETO cuando pudo y una FRASE cuando no. Esa frase se
# mostraba en el panel y se perdía al cerrarlo: si qm fallaba a las tres de la
# mañana, al otro día no había forma de saber por qué. Se anota el cambio, no
# cada vuelta —una falla repetida cada minuto no se lee— y también la VUELTA,
# porque sin ella toda falla queda abierta para siempre.
function LeerAnotando {
  param([string]$argumentos)
  $r = Leer $argumentos
  if ($r -is [string]) {
    Registrar 'qm.sin-datos' @{ motivo = $r } -SoloSiCambia
    $script:QmFallaba = $true
  } else {
    if ($script:QmFallaba) {
      Registrar 'qm.volvio'
      $script:LogUltimo.Remove('qm.sin-datos')
    }
    $script:QmFallaba = $false
  }
  return $r
}

# Cada cuánto volver a preguntarle al endpoint.
#
# Un intervalo fijo de 5 minutos es inservible para una barra que sube rápido:
# se llega al 100 % adentro de una sola espera. La cadencia sale de lo que ya
# sabemos —cuán alto está y cuánto falta para el techo—, que es exactamente
# para lo que existe la proyección. Misma escalera que cadencia() en
# qm-barra.swift.
$script:Alto = 0.0
$script:MinutosAlTecho = $null

function Cadencia {
  $seg = $SEGUNDOS_SONDEO
  if ($script:Alto -ge 90) { $seg = $MINIMO_RED }
  elseif ($script:Alto -ge 75) { $seg = 120 }
  elseif ($script:Alto -ge 50) { $seg = 240 }
  if ($null -ne $script:MinutosAlTecho) {
    if ($script:MinutosAlTecho -le 30) { $seg = [math]::Min($seg, $MINIMO_RED) }
    elseif ($script:MinutosAlTecho -le 90) { $seg = [math]::Min($seg, 120) }
  }
  return [math]::Max($MINIMO_RED, $seg)
}

$script:UltimoCalentar = [datetime]::MinValue
$script:CuentasQueMueven = @()
# La espera de «Actualizar ahora», si hay una en curso.
$script:Espera = $null
$script:EsperaProc = $null
$script:EsperaDesde = [datetime]::MinValue

function Calentar([switch]$Forzado) {
  # Se dispara y se suelta: el resultado lo levanta el tick siguiente. Esperarlo
  # acá congelaría el menú, porque esto corre en el hilo de la interfaz.
  #
  # Devuelve el proceso para que quien lo pidió a mano pueda esperarlo sin
  # bloquear, y -Forzado saltea la cadencia: si el usuario apretó el botón, la
  # respuesta no es "todavía no toca".
  if ($SinCalentar) { return $null }
  if (-not $Forzado -and ((Get-Date) - $script:UltimoCalentar).TotalSeconds -lt (Cadencia)) { return $null }
  $script:UltimoCalentar = Get-Date
  # Sólo las cuentas que se mueven. Refrescar una que va al 9 % es gastar un
  # pedido para confirmar que no pasó nada.
  $cmd = if ($script:CuentasQueMueven.Count) {
    '--calentar --cuentas=' + ($script:CuentasQueMueven -join ',')
  } else { '--calentar' }
  $psi = PsiQm $cmd
  if ($null -eq $psi) { return $null }
  try { return [System.Diagnostics.Process]::Start($psi) } catch { return $null }
}

# ── «el número está, pero no se ve» ─────────────────────────────────────
# Windows decide POR ÍCONO si va a la barra o al desplegable de escondidos, y a
# los nuevos los manda al desplegable. Eso ya estaba dicho en el README como el
# costo de la tira; lo que faltaba es que se enterara el usuario. Un ícono que
# Windows escondió y un ícono que no arrancó se ven exactamente igual: nada. Es
# la misma clase de silencio que motivó el repo, y macOS ya la cubre por el otro
# lado con revisarSiSeVe() —la barra llena y la muesca— en bin/qm-barra.swift.
#
# Se puede MEDIR y no hay que suponerlo: cada item vive en
# HKCU\Control Panel\NotifyIconSettings con su UID y un `IsPromoted` que vale 1
# si está en la barra. El UID lo reparte WinForms y lo guarda en un campo
# privado, así que se lee por reflexión — el mismo camino que ya se usa para
# ShowContextMenu, y por la misma razón.
$script:AvisoEscondido = $false
$script:CampoUid = [System.Windows.Forms.NotifyIcon].GetField(
  'id', [System.Reflection.BindingFlags]'Instance,NonPublic')

function RevisarSiSeVe {
  # Una sola vez por corrida: un ícono que el usuario esconde y muestra no tiene
  # que avisar en cada vuelta. Es la misma decisión que `avisoBarraLlena` en
  # Swift, y por el mismo motivo — ahí se tomó después de que avisara en bucle.
  if ($script:AvisoEscondido -or $null -eq $script:CampoUid) { return }
  if (-not $script:Bandeja.Count) { return }

  $uids = @()
  foreach ($ni in @($script:Bandeja.Values)) {
    try { $uids += [int]$script:CampoUid.GetValue($ni) } catch { }
  }
  if (-not $uids.Count) { return }

  # La clave guarda la ruta con un GUID de carpeta conocida adelante
  # ({1AC14E77-...}\WindowsPowerShell\v1.0\powershell.exe), así que se compara
  # por el nombre del ejecutable y se desempata por UID.
  try {
    $exe = [System.IO.Path]::GetFileName(
      [System.Diagnostics.Process]::GetCurrentProcess().MainModule.FileName)
  } catch { return }

  $vistos = 0; $promovidos = 0
  try {
    foreach ($k in (Get-ChildItem 'HKCU:\Control Panel\NotifyIconSettings' -ErrorAction Stop)) {
      $p = Get-ItemProperty $k.PSPath -ErrorAction SilentlyContinue
      if ($null -eq $p) { continue }
      if (-not $p.PSObject.Properties['ExecutablePath']) { continue }
      if (-not $p.PSObject.Properties['UID']) { continue }
      if (([string]$p.ExecutablePath) -notlike "*\$exe") { continue }
      if ($uids -notcontains [int]$p.UID) { continue }
      $vistos++
      if ($p.PSObject.Properties['IsPromoted'] -and [int]$p.IsPromoted -eq 1) { $promovidos++ }
    }
  } catch { return }

  # Cero vistos no es «está escondido», es «Windows todavía no los anotó»: se
  # vuelve a mirar en la vuelta siguiente en vez de avisar de algo que no se sabe.
  if ($vistos -eq 0 -or $promovidos -gt 0) { return }
  $script:AvisoEscondido = $true
  Globo 'quartermaster' `
    ('el número está, pero Windows dejó los íconos en el desplegable de ' +
     'escondidos: arrastrá uno a la barra de tareas y se queda ahí. ' +
     'Mientras tanto el panel se abre desde el desplegable.') $false
}

# ── cuando el archivo cambia debajo ─────────────────────────────────────
# `git pull`, `apt upgrade` y `npm update` reemplazan los archivos y se van; el
# proceso que ya está corriendo tiene el guión LEÍDO y sigue igual hasta que
# alguien lo reinicie a mano — que no lo hace nadie, porque la bandeja es
# justamente lo que se deja andando y se olvida. Es vigilar_version() de
# bin/qm-indicator.
#
# Va por sondeo y NO por FileSystemWatcher, al revés que la versión de GNOME.
# Es la misma razón que explica el encabezado de este archivo: el guión puede
# estar del otro lado del 9P de WSL —\\wsl.localhost\...— donde FileSystemWatcher
# no es confiable. Y acá no cuesta nada: ya hay un tick cada 30 s.
$script:Yo = $PSCommandPath
$script:SelloYo = $null
try { $script:SelloYo = (Get-Item $script:Yo).LastWriteTimeUtc } catch { }

function RevisarVersion {
  if ($SinAutoReinicio) { return }
  if (-not $script:Yo -or $null -eq $script:SelloYo) { return }
  try { $ahora = (Get-Item $script:Yo -ErrorAction Stop).LastWriteTimeUtc } catch { return }
  if ($ahora -eq $script:SelloYo) { return }

  # Compila antes de saltar. Si la versión nueva está rota, reiniciar deja al
  # usuario SIN bandeja; quedarse con la vieja lo deja con una que anda. Entre
  # las dos, la que anda. Es la misma decisión que _reiniciar() en Python, y de
  # paso resuelve gratis el otro problema: un gestor de paquetes escribe en
  # varios pasos, y un archivo a medio escribir no parsea, así que esto es
  # también la espera a que la escritura termine.
  $errores = $null
  try {
    [System.Management.Automation.Language.Parser]::ParseFile(
      $script:Yo, [ref]$null, [ref]$errores) | Out-Null
  } catch { return }
  if ($errores -and $errores.Count) {
    # No se anota el sello: se vuelve a probar en la vuelta siguiente, que es
    # cuando el gestor de paquetes terminó de escribir.
    return
  }

  $script:SelloYo = $ahora
  try {
    $exe = [System.Diagnostics.Process]::GetCurrentProcess().MainModule.FileName
  } catch { return }
  # `$args` no: es una variable automática de PowerShell y pisarla adentro de una
  # función es la clase de colisión silenciosa que este archivo ya tuvo dos veces.
  $lanzar = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden',
              '-File', $script:Yo) + $script:MisArgs
  # El candado se suelta ANTES de lanzar: si no, la instancia nueva se encuentra
  # el nombre tomado por la vieja y se va enseguida, y el usuario se queda sin
  # bandeja — que es justo lo que las dos protecciones quieren evitar.
  SoltarCandado
  try {
    Start-Process -FilePath $exe -ArgumentList $lanzar -WindowStyle Hidden | Out-Null
  } catch {
    return   # el candado ya se soltó, pero seguimos siendo la única viva
  }
  $script:Ctx.ExitThread()
}

# Abrir el panel a mano. `ShowContextMenu` es interno, así que va por reflexión;
# es lo mismo que hace el click izquierdo sobre un item.
function MostrarMenu($ni) {
  if ($null -eq $ni) { return }
  try {
    $m = $ni.GetType().GetMethod('ShowContextMenu', [System.Reflection.BindingFlags]'Instance,NonPublic')
    if ($m) { $m.Invoke($ni, $null) }
  } catch { }
}

# «Actualizar ahora», que antes no actualizaba nada y después parpadeaba.
#
# Dos problemas encadenados. El primero: era el mismo `Calentar; Refrescar` del
# tick, y el calentado tarda ~930 ms mientras el Refrescar que venía detrás
# tarda ~250, así que leía el cache de ANTES del calentado que él mismo acababa
# de disparar. El número era exactamente el que ya estabas mirando.
#
# El segundo, que apareció recién al arreglar el primero: Windows cierra un
# menú al clickear cualquier item, así que el panel desaparecía y volvía dos
# segundos después. Un parpadeo no es una actualización.
#
# Ahora el panel NO se cierra —el cierre se cancela cuando el item clickeado es
# éste, y sólo éste— y el número aparece adentro del panel abierto. Mientras
# llega, el item dice «Actualizando…» y no acepta otro click: dos segundos sin
# ninguna señal se leen como que no pasó nada, que es de donde vino todo esto.
#
# La espera va con un timer y no con el hilo: congelar la interfaz un segundo
# sería volver al problema que explica el comentario de Calentar.
function ActualizarAhora {
  if ($null -ne $script:Espera) { return }   # ya hay uno en curso
  $proc = Calentar -Forzado
  if ($null -eq $proc) { Refrescar; return }
  $script:EsperaProc = $proc
  $script:EsperaDesde = Get-Date
  # La señal de que está pasando algo, en el item que se apretó. Se pone en
  # TODOS los menús y no sólo en el visible: el calentado es uno para toda la
  # máquina, así que abrir otro ícono mientras corre tiene que mostrar lo mismo.
  foreach ($mn in @($script:Menus.Values)) {
    foreach ($it in @($mn.Items)) {
      if ($it -is [System.Windows.Forms.ToolStripMenuItem] -and $it.Text -eq $ETIQUETA_ACTUALIZAR) {
        $it.Text = 'Actualizando…'
        $it.Enabled = $false
      }
    }
  }
  $script:Espera = New-Object System.Windows.Forms.Timer
  $script:Espera.Interval = 250
  $script:Espera.Add_Tick({
      $listo = $false
      try { $listo = $script:EsperaProc.HasExited } catch { $listo = $true }
      # Un techo, para no quedarse esperando un calentado que no vuelve.
      if (-not $listo -and ((Get-Date) - $script:EsperaDesde).TotalSeconds -lt 15) { return }
      $script:Espera.Stop()
      $script:Espera.Dispose()
      $script:Espera = $null
      try { $script:EsperaProc.Dispose() } catch { }
      $script:EsperaProc = $null
      Refrescar
    })
  $script:Espera.Start()
}

# ── el menú ─────────────────────────────────────────────────────────────

function FilaImagen($bmp) {
  $pb = New-Object System.Windows.Forms.PictureBox
  $pb.AccessibleName = [string]$bmp.Tag
  $pb.Image = $bmp
  $pb.Size = $bmp.Size
  $pb.Margin = New-Object System.Windows.Forms.Padding(0)
  $fila = New-Object System.Windows.Forms.ToolStripControlHost($pb)
  $fila.AutoSize = $false
  $fila.Size = $bmp.Size
  $fila.Margin = New-Object System.Windows.Forms.Padding(0)
  $fila.Padding = New-Object System.Windows.Forms.Padding(0)
  return $fila
}

# ── el pie que baja solo ────────────────────────────────────────────────
# Cada cuenta dice de cuándo es su número; el pie dice cuándo deja de serlo.
#
# El panel de Windows se rehace entero cada 30 s, así que un número acá se
# quedaría quieto medio minuto y después daría un salto — y una cuenta regresiva
# que no se mueve no parece una cuenta regresiva, parece un número roto. Se
# redibuja SÓLO este renglón una vez por segundo, y sólo mientras el panel está
# abierto: el resto del panel no cambió, así que no hay nada más que rehacer.
# Es la misma decisión que _tic() en bin/qm-indicator.
# El mapa de bits del pie es UNO y lo comparten todos los menús —el mismo Image
# se puede mostrar en varios PictureBox— así que el latido lo redibuja una vez
# por segundo y no una vez por menú abierto.
$script:PbPies = @()
$script:BmpPie = $null
$script:Latido = $null

function FaltaParaLectura {
  # Segundos hasta el próximo calentado, o $null si no hay uno previsto.
  if ($SinCalentar) { return $null }
  if ($script:UltimoCalentar -eq [datetime]::MinValue) { return $null }
  $falta = (Cadencia) - ((Get-Date) - $script:UltimoCalentar).TotalSeconds
  return [math]::Max(0, $falta)
}

# El pie se dibuja UNA vez por vuelta y lo comparten todos los menús.
#
# Antes lo creaba ArmarMenu, o sea una vez POR MENÚ, y cada llamada liberaba el
# bitmap anterior — el que el menú de la vuelta anterior acababa de recibir. Con
# cuatro íconos, tres de los cuatro pies quedaban apuntando a una imagen muerta:
# el renglón salía en blanco y, al repintarse, GDI+ tiraba «Parameter is not
# valid». Es el mismo error de razonamiento que el de las tarjetas —liberar algo
# que todavía tiene dueños— cometido dos veces en el mismo archivo.
#
# Ahora el dueño es uno solo: Refrescar lo crea, ArmarMenu lo usa, y el viejo se
# libera con las tarjetas viejas, al final, cuando ya no lo mira nadie.
function LatirPie {
  if (-not $script:PbPies.Count) { return }
  $falta = FaltaParaLectura
  if ($null -eq $falta) { return }
  $antes = $script:BmpPie
  $script:BmpPie = DibujarPieLectura $falta
  foreach ($pb in @($script:PbPies)) { try { $pb.Image = $script:BmpPie } catch { } }
  if ($antes) { try { $antes.Dispose() } catch { } }
}

function ItemTexto([string]$t) {
  $it = New-Object System.Windows.Forms.ToolStripMenuItem($t)
  $it.Enabled = $false
  # Un item deshabilitado se pinta con el gris del sistema, que sobre fondo
  # oscuro no se lee. Y es justo el item que lleva la frase del problema.
  $it.ForeColor = $script:Tinta2
  return $it
}

# Recorre TODAS las ventanas visibles, no sólo la que frena.
#
# Antes esto recibía una sola ventana —`frena`— y ahí se perdían avisos: `peor()`
# en src/core/tipos.ts devuelve la más alta, así que con la sesión al 96 % y una
# semanal al 85 % la bandeja avisaba de la sesión y de la semanal no decía nada.
# Las otras dos siempre recorrieron la lista (revisarAvisos en qm-barra.swift,
# revisar_avisos en qm-indicator); ésta era la que se había quedado corta, y es
# justo lo contrario del principio de SOUL.md que dice leer todas las barras.
function RevisarAvisos([string]$perfil, $ventanas, $frena, $proy, [bool]$chocas) {
  foreach ($v in @($ventanas)) {
    $nombre = NombreVentana $v
    $minuto = AlMinuto $v.reinicia
    $base = "$perfil|$nombre|$minuto"
    $pct = [double]$v.porcentaje
    foreach ($u in $UMBRALES) {
      if ($pct -ge $u) {
        $seg = Faltan $v.reinicia
        $cola = if ($null -ne $seg) { " Resets in $(Dur $seg)." } else { '' }
        Avisar "$base|$u" ("{0}: {1:d}% de {2}" -f $perfil, [int][math]::Round($pct), $nombre) `
          "Pasaste el $u%.$cola" ($u -ge 95)
      }
    }
    RevisarLiberada $perfil $v
  }

  if ($chocas -and $proy -and $null -ne $frena) {
    $base = "$perfil|$(NombreVentana $frena)|$(AlMinuto $frena.reinicia)"
    $seg = Faltan $proy.techo
    if ($null -eq $seg) { $seg = 0 }
    Avisar "$base|choque" "${perfil}: projected to reach 100%" `
      ("$(([double]$proy.ritmoPuntosPorHora).ToString('0.0', [cultureinfo]::InvariantCulture)) pts/h — " +
       "Limit in $(Dur $seg), before reset.") $true
  }
}

# La tira: crea, actualiza y saca items de bandeja según las cuentas que haya.
#
# Reusar el mismo NotifyIcon mientras la cuenta siga existiendo es lo que evita
# que los íconos salten de lugar —o al desplegable de overflow— en cada tick.
# Windows los ordena por orden de registro, así que el orden de la tira es el
# orden en que aparecieron, que es el del menú.
function ActualizarTira($tira) {
  $vivas = @()
  foreach ($t in $tira) {
    $vivas += $t.clave
    if ($script:Bandeja.Contains($t.clave)) {
      $ni = $script:Bandeja[$t.clave]
    } else {
      $ni = New-Object System.Windows.Forms.NotifyIcon
      $ni.Add_MouseUp($script:AbrirMenu)
      $ni.Visible = $true
      $script:Bandeja[$t.clave] = $ni
    }
    # Cada ícono abre SU panel: el general muestra todas las cuentas y el de
    # una cuenta muestra esa sola. Antes todos compartían un único menú, así
    # que con cuatro íconos en la barra los cuatro abrían la misma pantalla y
    # el ícono que clickeabas no quería decir nada.
    $ni.ContextMenuStrip = $script:Menus[$t.clave]
    $anterior = $ni.Icon
    $ni.Icon = $t.icono
    # El mismo objeto no se libera: con una tira reusada —que es lo que pasa si
    # alguien llama a esto dos veces con la misma lectura— `$anterior` ES el
    # ícono recién asignado, y soltarlo dejaría el item apuntando a un handle
    # muerto. Es el mismo error que ya costó dos bugs con los mapas de bits.
    if ($anterior -and -not [object]::ReferenceEquals($anterior, $t.icono)) { $anterior.Dispose() }
    # NotifyIcon.Text no acepta más de 63 caracteres.
    $texto = [string]$t.texto
    if ($texto.Length -gt 63) { $texto = $texto.Substring(0, 60) + '...' }
    $ni.Text = $texto
  }

  foreach ($clave in @($script:Bandeja.Keys)) {
    if ($vivas -contains $clave) { continue }
    $ni = $script:Bandeja[$clave]
    $ni.Visible = $false
    if ($ni.Icon) { $ni.Icon.Dispose() }
    $ni.Dispose()
    $script:Bandeja.Remove($clave)
  }
  # El que emite los globos. Tiene que estar visible; se prefiere el general
  # porque es el que habla de la máquina entera, y si no está, el primero.
  $script:Ni = $null
  if ($script:Bandeja.Contains('general')) { $script:Ni = $script:Bandeja['general'] }
  elseif ($script:Bandeja.Count) { $script:Ni = @($script:Bandeja.Values)[0] }
}

# Un menú por clave, creado cuando hace falta.
#
# Todos comparten los handlers: se arman una sola vez y se enganchan acá, en vez
# de repetir los bloques por menú — que es como se consiguen tres menús que se
# comportan distinto sin que nadie lo haya decidido.
function MenuDe([string]$clave) {
  if ($script:Menus.Contains($clave)) { return $script:Menus[$clave] }
  $mn = New-Object System.Windows.Forms.ContextMenuStrip
  # Sin esto el menú reserva una canaleta a la izquierda para tildes e íconos,
  # y el dibujo queda corrido y con un escalón que no es parte del diseño.
  $mn.ShowImageMargin = $false
  $mn.ShowCheckMargin = $false
  # Sin Add_ItemClicked/Add_Closing acá: el único item que necesitaba mantener
  # el panel abierto era «Actualizar ahora», y ahora vive en el desplegable del
  # «⋯» con su propio par de handlers. Un handler que ya no puede dispararse es
  # peor que ninguno — parece que algo está cubierto cuando no lo está.
  $mn.Add_Opened($script:AlAbrir)
  $mn.Add_Closed($script:AlCerrado)
  VestirMenu $mn ([bool]$script:MenuOscuro)
  $script:Menus[$clave] = $mn
  return $mn
}

# Llena un menú: las tarjetas que le tocan, el pie y los tres botones.
#
# Es la MISMA función para el panel general y para el de una cuenta: lo único
# que cambia es la lista de tarjetas que recibe. Con una función por caso, la
# de la cuenta sola se hubiera quedado sin el pie y sin «Actualizar ahora» la
# primera vez que alguien tocara una de las dos.
function ArmarMenu($mn, $piezas, [string]$frase) {
  # Si el panel está abierto —«Actualizar ahora» lo deja así— hay que suspender
  # el layout mientras se cambian los items. Sin esto, cada Add() relayoutea y
  # reposiciona el menú visible: se ve saltar de tamaño una vez por sección.
  $abierto = $false
  try { $abierto = $mn.Visible } catch { $abierto = $false }
  if ($abierto) { $mn.SuspendLayout() }

  # Items.Clear() saca los items de la lista pero no los libera, y acá se
  # reconstruye el menú entero cada tick.
  foreach ($viejo in @($mn.Items)) { $viejo.Dispose() }
  $mn.Items.Clear()

  if ($frase) {
    # Silencio es el bug: si no hay número, hay una frase.
    $mn.Items.Add((ItemTexto $frase)) | Out-Null
  } else {
    # Sin separador: lo que separa una tarjeta de la siguiente es su borde y el
    # aire que cada mapa de bits trae abajo. Una línea de pelo ADEMÁS de la
    # tarjeta es la raya que libadwaita justamente sacó cuando agrupó en cajas.
    foreach ($b in @($piezas)) {
      $mn.Items.Add((FilaImagen $b)) | Out-Null
    }
  }

  # El pie va después de las tarjetas y antes de los botones, igual que en el
  # panel de GNOME. Su mapa de bits lo comparten todos los menús y lo reemplaza
  # el latido una vez por segundo, así que NO entra en $script:Bitmaps.
  if ($script:BmpPie) {
    $filaPie = FilaImagen $script:BmpPie
    $script:PbPies += $filaPie.Control
    $mn.Items.Add($filaPie) | Out-Null
  }

  # Las acciones, todas adentro de un «⋯».
  #
  # Eran cuatro renglones de texto plano abajo de las tarjetas, y con las
  # tarjetas puestas desentonaban: el panel pasó a ser una pila de cajas y
  # abajo quedaban cuatro líneas sueltas del ancho del menú. Un solo renglón de
  # tres puntos es el gesto que ya significa «acá hay más» y no compite con los
  # números, que es lo que uno viene a mirar.
  #
  # El precio es un click más para «Actualizar ahora». Se acepta porque el panel
  # se refresca solo cada 30 s: apretarlo es la excepción, no el camino normal.
  $itMas = New-Object System.Windows.Forms.ToolStripMenuItem([string][char]0x22EF)
  $itMas.ForeColor = $script:Tinta
  # OJO: el rótulo va como STRING. `ToolStripMenuItem([char]…)` resuelve a la
  # sobrecarga que toma una Image y revienta con «Invalid cast from
  # 'System.Char' to 'System.Drawing.Image'».
  $itMas.DropDown.Add_ItemClicked($script:AlClickearMas)
  $itMas.DropDown.Add_Closing($script:AlCerrarMas)

  # El elegí-tus-íconos, en TODOS los paneles: se llega desde cualquier ícono,
  # que es lo que hace falta cuando el que sobra es justo el que estás mirando.
  # Un tilde por cuenta, más el general; clickear uno lo esconde o lo trae, se
  # guarda y se aplica en el acto — sin reiniciar nada.
  $subIconos = $null
  if (@($script:ClavesConocidas).Count) {
    $sub = New-Object System.Windows.Forms.ToolStripMenuItem('Tray icons')
    $sub.ForeColor = $script:Tinta
    foreach ($k in @($script:ClavesConocidas)) {
      $rotulo = if ($k -eq 'general') { 'general  (todas las cuentas)' } else { $k }
      $it = New-Object System.Windows.Forms.ToolStripMenuItem($rotulo)
      $it.Checked = QuieroIcono $k
      $it.ForeColor = $script:Tinta
      $it.Tag = $k
      $it.Add_Click({ AlternarIcono ([string]$this.Tag) })
      $sub.DropDownItems.Add($it) | Out-Null
    }
    $sub.DropDown.Add_Closing($script:AlCerrarSub)
    VestirMenu $sub.DropDown ([bool]$script:MenuOscuro)
    $itMas.DropDownItems.Add($sub) | Out-Null
    # Se guarda para reabrirlo al final. NO se abre acá: ver el comentario del
    # ShowDropDown, abajo de PerformLayout.
    $subIconos = $sub
  }

  # El item que se apretó volvió a nacer con su texto normal, así que no hay
  # que deshacer el «Actualizando…»: se fue con el item viejo.
  foreach ($par in @(
      @{ t = $ETIQUETA_ACTUALIZAR; a = { ActualizarAhora } },
      @{ t = 'Open dashboard'; a = { AbrirTablero } },
      @{ t = 'Quit Quartermaster'; a = { $script:Ctx.ExitThread() } }
    )) {
    $it = New-Object System.Windows.Forms.ToolStripMenuItem($par.t)
    $it.ForeColor = $script:Tinta
    $it.Add_Click($par.a)
    $itMas.DropDownItems.Add($it) | Out-Null
  }
  VestirMenu $itMas.DropDown ([bool]$script:MenuOscuro)
  $mn.Items.Add($itMas) | Out-Null

  if ($abierto) {
    $mn.ResumeLayout($true)
    # El panel cambió de alto, así que hay que reacomodarlo: sin esto se queda
    # con el tamaño de antes y recorta la última sección.
    $mn.PerformLayout()

    # Y recién ACÁ se reabre el submenú, si el usuario estaba tildando. El orden
    # no es una preferencia: un ToolStripMenuItem recién agregado todavía no
    # tiene posición, y `ShowDropDown()` la usa para ubicar el desplegable.
    # Abriéndolo antes del layout el item mide {X=0,Y=0,W=32,H=19} y el submenú
    # sale en {X=0,Y=0} — la esquina de ARRIBA A LA IZQUIERDA de la pantalla,
    # suelto y lejos del panel, que es como se reportó. Después de
    # PerformLayout() el item mide {X=0,Y=24,W=163,H=22} y el submenú sale
    # pegado al panel. Medido con el panel abierto en {X=600,Y=400}: antes
    # {0,0}, después {763,424}.
    if ($script:MasAbierto) {
      $itMas.ShowDropDown()
      # El de adentro DESPUÉS del de afuera y no al revés: ShowDropDown ubica el
      # desplegable con la posición de su item, y el item de «Íconos» no tiene
      # ninguna hasta que su propio menú —el del «⋯»— está mostrado.
      if ($null -ne $subIconos -and $script:SubIconosAbierto) { $subIconos.ShowDropDown() }
    }
  }
}

# ── qué íconos quiere el usuario, y que lo pueda decidir él ─────────────
# Se guarda la lista de los ESCONDIDOS y no la de los visibles, a propósito: así
# una cuenta nueva aparece sola. Al revés —guardando los visibles— un perfil que
# se agrega después nacería invisible, y una cuenta que no se ve es exactamente
# igual a una cuenta que va bien. El silencio otra vez, y encima permanente.
$script:RutaIconos = Join-Path $env:LOCALAPPDATA 'quartermaster\iconos.json'
$script:Ocultos = @{}
$script:ClavesConocidas = @()
try {
  if (Test-Path $script:RutaIconos) {
    $m = Get-Content $script:RutaIconos -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($m.PSObject.Properties['ocultos']) {
      foreach ($k in @($m.ocultos)) { $script:Ocultos[[string]$k] = $true }
    }
  }
} catch { $script:Ocultos = @{} }   # sin memoria se ven todos, que es lo seguro

function GuardarOcultos {
  try {
    $dir = Split-Path $script:RutaIconos -Parent
    if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    @{ ocultos = @($script:Ocultos.Keys | Sort-Object) } | ConvertTo-Json -Compress |
      Set-Content $script:RutaIconos -Encoding UTF8
  } catch { }
}

function QuieroIcono([string]$clave) { return -not $script:Ocultos.ContainsKey($clave) }

function AlternarIcono([string]$clave) {
  if ($script:Ocultos.ContainsKey($clave)) {
    $script:Ocultos.Remove($clave)
  } else {
    # El último no se puede esconder. Una bandeja vacía no es una preferencia,
    # es la herramienta apagada sin decirlo — y desde una bandeja vacía no hay
    # menú desde donde volver a prenderla.
    $quedan = @(@($script:ClavesConocidas) | Where-Object { QuieroIcono $_ })
    if ($quedan.Count -le 1) { return }
    $script:Ocultos[$clave] = $true
  }
  GuardarOcultos

  # Que el panel no se cierre al tildar lo resuelve $script:AlCerrarSub, en el
  # Closing del submenú. Acá se prendía $script:MantenerAbierto y no servía: el
  # Click de un nieto corre DESPUÉS del Closing del padre, así que la bandera
  # llegaba tarde, y el padre recibe AppFocusChange y no ItemClicked, así que la
  # condición tampoco pegaba. Peor: como nadie la apagaba, el «Salir» siguiente
  # se cancelaba solo. Está medido en el comentario de AlCerrarSub.

  # Refrescar destruye los items del menú, incluido ÉSTE, que es desde donde
  # estamos corriendo. Se difiere un turno del bucle de mensajes — y para
  # entonces el cierre ya se canceló, así que rehace un menú VISIBLE, que es el
  # camino que ArmarMenu ya sabe manejar (SuspendLayout / PerformLayout).
  $t = New-Object System.Windows.Forms.Timer
  $t.Interval = 1
  $t.Add_Tick({ $this.Stop(); $this.Dispose(); Refrescar })
  $t.Start()
}

# El modelo del panel: qué tarjetas van en cada ícono.
#
# Es modelo_panel() de bin/qm-indicator y existe por la misma razón: dibujar y
# decidir-qué-dibujar son dos cosas, y el gate necesita la segunda sin bandeja.
# Devuelve las tarjetas por clave, las frases de las cuentas mudas y la tira.
#
# Con $avisar en $false no notifica ni toca la cadencia: el modo captura arma
# exactamente el mismo panel sin mandarle un globo a nadie.
function ModeloPaneles($datos, [bool]$avisar) {
  $paneles = [ordered]@{}
  $frases = @{}
  $tira = @()
  $bitmaps = @()

  if ($datos -is [string]) {
    # Keep the overview accessible when reading profiles fails.
    $paneles['general'] = @()
    $frases['general'] = $datos
    $tira += @{ clave = 'general'; icono = (IconoGeneral $null); texto = "qm · $datos" }
    return @{ paneles = $paneles; frases = $frases; tira = $tira; bitmaps = $bitmaps }
  }

  $pico = 0.0
  $alTecho = $null
  $mueven = @()
  $general = @()

  $cols = @(ColumnasDe $datos.perfiles)
  $header = FilaCuotas $null $cols
  $bitmaps += $header
  $general += $header

  # Count the profiles with a quota reading for the overview tooltip.
  $iCuenta = 0
  $calladas = @()
  foreach ($p in $datos.perfiles) {
    $row = FilaCuotas $p $cols
    $bitmaps += $row
    $general += $row
    $cuota = $p.cuota
    $nombre = Corto $p.perfil

    # Un lugar en la tira POR PERFIL, tenga número o no.
    #
    # macOS puede dejar afuera a una cuenta muda porque su tira es un solo
    # dibujo que se rehace entero. Acá cada lugar es un item de bandeja, y
    # Windows lo identifica por el hash de (ejecutable + UID) donde el UID lo
    # reparte WinForms POR ORDEN DE CREACIÓN. Medido en el registro, en
    # Control Panel\NotifyIconSettings. O sea: sacar y volver a poner un item
    # corre los UID de los que vienen después, y con eso se le muda de cuenta
    # la decisión de "este ícono va fijo en la barra" que el usuario tomó
    # arrastrándolo. Un lugar fijo por perfil, con el medidor vacío cuando no
    # hay número, cuesta un cuadradito y salva esa decisión.
    if ($cuota.estado -ne 'ok') {
      $frase = if ($cuota.PSObject.Properties['frase']) { $cuota.frase } else { 'No quota reading' }
      # En el PANEL general las mudas van juntas al final, en una sola tarjeta:
      # una tarjeta de 340 px por frase corta llenaba la pantalla de lo que NO
      # se sabe. En su panel propio va la frase sola, que es la respuesta
      # completa a por qué no hay número.
      # Y el consumo local, si qm lo mandó: sin cuota no es sin dato. Con
      # `--breve` viene en null, y entonces no se dice nada.
      $tokens = 0
      if ($p.PSObject.Properties['local'] -and $p.local -and
          $p.local.PSObject.Properties['tokens'] -and $p.local.tokens) { $tokens = [double]$p.local.tokens }
      $muda = @{ nombre = $nombre; frase = $frase; tokens = $tokens }
      $calladas += $muda
      # Su panel propio es la MISMA tarjeta que le toca en el general, con ella
      # sola adentro: así el menú y la captura dibujan lo mismo, que es la única
      # forma de que el gate esté comprobando lo que el usuario ve. Va aparte y
      # no reusa la tarjeta agrupada porque esa lleva las demás cuentas.
      $suya = DibujarSinCuota @($muda)
      $bitmaps += $suya
      $paneles[$nombre] = @($suya)
      $tira += @{
        clave = $nombre
        icono = (IconoCuenta $p $null 'ok')
        cuenta = $p; corta = $null; nivel = 'ok'
        texto = "$nombre · $frase"
      }
      continue
    }

    $bmp = DibujarPerfil $p $iCuenta
    $bitmaps += $bmp
    $paneles[$nombre] = @($bmp)
    $iCuenta++

    $peor = $cuota.frena
    $proy = $p.proyeccion
    $chocas = [bool]($proy -and $proy.estado -eq 'sube' -and $proy.chocasAntesDelReinicio)
    $ses = $cuota.sesion
    $sem = $cuota.semanal
    $alternativa = Campo $cuota 'barraAlternativa'
    $corta = if ($null -ne $alternativa) { $alternativa } elseif ($null -ne $ses) { $ses } else { $sem }
    $diario = PctDiario $p.presupuesto
    $nivelCorta = if ($null -ne $corta) {
      NivelDe ([int]$corta.porcentaje) `
        ([bool]($corta.preocupa -or ($chocas -and $null -ne $peor -and $corta.clave -eq $peor.clave)))
    } else { 'ok' }
    $partes = @($nombre)
    foreach ($v in @($alternativa, $ses, $sem)) {
      $remaining = Disponible $v
      if ($null -eq $remaining) { continue }
      $viejo = if ((EdadDe $v $cuota) -gt $VIEJO_SEGUNDOS) { '~' } else { '' }
      $linea = '{0} {1}{2:g}% left' -f (EtiquetaDe $v), $viejo, $remaining
      if ($partes -notcontains $linea) { $partes += $linea }
    }
    $tira += @{
      clave = $nombre
      icono = (IconoCuenta $p (Disponible $corta) $nivelCorta)
      # Con qué se dibujó, para que el modo captura lo repita a otros tamaños.
      cuenta = $p; corta = (Disponible $corta); nivel = $nivelCorta
      texto = ($partes -join ' · ')
    }

    # Una cuenta dormida no alarma: la notificación avisa de algo que te va a
    # frenar, y una cuenta que nadie usa no frena nada.
    if ($avisar -and -not $p.relevancia.dormida) { RevisarAvisos $nombre $cuota.mostrar $peor $proy $chocas }
    if ($null -ne $peor) {
      $pct = [double]$peor.porcentaje
      if ($pct -ge 40) { $mueven += $nombre }
      # El color del ícono sigue a lo que te frena DE VERDAD: una cuenta dormida
      # en 100 % dejaba la bandeja en rojo permanente por algo que nadie usa.
      if ($pct -gt $pico -and -not $p.relevancia.dormida) { $pico = $pct }
    }
    if ($chocas) {
      $seg = Faltan $proy.techo
      if ($null -ne $seg) {
        $min = $seg / 60
        if ($null -eq $alTecho -or $min -lt $alTecho) { $alTecho = $min }
      }
    }
  }

  # Las mudas, todas juntas y al final del panel general: lo que no se sabe va
  # después de lo que sí.


  if ($avisar) {
    $script:Alto = $pico
    $script:CuentasQueMueven = $mueven
    $script:MinutosAlTecho = $alTecho
  }

  # El general va PRIMERO en la tira: Windows ordena los íconos por orden de
  # registro, así que éste es el orden en que aparecen, y el de la máquina
  # entera es el que uno busca cuando no sabe qué cuenta mirar.
  $paneles.Insert(0, 'general', $general)
  $tira = @(@{
      clave = 'general'
      icono = (IconoGeneral $datos)
      texto = ('quartermaster · {0} profiles with a reading' -f $iCuenta)
    }) + $tira
  if (-not @($datos.perfiles).Count) { $frases['general'] = 'No profiles found' }

  return @{ paneles = $paneles; frases = $frases; tira = $tira; bitmaps = $bitmaps }
}

function Refrescar {
  $datos = LeerAnotando
  # Los dos temas, que son dos claves distintas del registro y pueden no
  # coincidir. Si el de las apps cambió, AplicarTema rehace la paleta y vuelve a
  # vestir todos los menús; se redibujan igual acá abajo.
  $null = AplicarTema
  $script:BarraOscura = BarraOscura

  # Los mapas de bits del tick anterior se APARTAN acá y se liberan al final,
  # cuando ya no los mira nadie.
  #
  # Un PictureBox no libera su Image al morir, así que hay que soltarlos a mano
  # — pero soltarlos ACÁ fue un crash: entre este renglón y el ArmarMenu de más
  # abajo, los PictureBox de los menús siguen apuntando a los Bitmap viejos, y
  # si en ese hueco entra un repintado, GDI+ tira «Parameter is not valid» y
  # WinForms le muestra al usuario el cartel de excepción no manejada. El
  # original no tenía el problema porque liberaba los items del menú PRIMERO y
  # los bitmaps después; el refactor a varios menús invirtió el orden, y con N
  # menús compartiendo la misma tarjeta el hueco es más ancho todavía.
  #
  # Es el mismo cuidado que hay que tener con el pie del panel, aplicado donde
  # hacía falta: primero se dibuja lo nuevo, después se suelta lo viejo.
  $bitmapsViejos = @($script:Bitmaps)
  if ($script:BmpPie) { $bitmapsViejos += $script:BmpPie }
  $script:BmpPie = $null
  $script:Bitmaps = @()
  $script:PbPies = @()

  $m = ModeloPaneles $datos $true
  $script:Bitmaps = $m.bitmaps
  $paneles = $m.paneles
  $frases = $m.frases

  # Todas las claves que existen en esta lectura, escondidas o no: es lo que
  # lista el submenú, y sin esto no habría cómo volver a traer una escondida.
  $script:ClavesConocidas = @($m.tira | ForEach-Object { $_.clave })

  # -Iconos siembra la elección UNA vez y después manda el menú. Así el flag
  # sigue sirviendo para arrancar con una combinación, pero no pelea contra lo
  # que el usuario elija después: sería un ajuste que se deshace solo en cada
  # arranque, que es peor que no tenerlo.
  if (@($script:BandejaPedidos).Count -and -not $script:PedidosAplicados) {
    $script:PedidosAplicados = $true
    $script:Ocultos = @{}
    foreach ($k in $script:ClavesConocidas) {
      if ($script:BandejaPedidos -notcontains $k.ToLower()) { $script:Ocultos[$k] = $true }
    }
    GuardarOcultos
  }

  # El filtro. Se aplica a la TIRA y no a los paneles: el panel general sigue
  # mostrando todas las cuentas aunque no tengan ícono propio.
  $tira = @($m.tira | Where-Object { QuieroIcono $_.clave })
  if (-not $tira.Count) {
    # Una bandeja vacía es el silencio otra vez, y acá sería un silencio que se
    # causó el usuario con un -Iconos que no coincide con nada. Queda el general
    # y se dice por qué.
    $tira = @(@{ clave = 'general'; icono = (IconoGeneral $null)
                 texto = 'Quartermaster · no tray icons selected' })
    if (-not $paneles.Contains('general')) { $paneles['general'] = @() }
  }

  # El pie, uno solo para todos los menús. Va antes de armarlos porque
  # ArmarMenu lo consume.
  $falta = FaltaParaLectura
  if ($null -ne $falta) { $script:BmpPie = DibujarPieLectura $falta }

  # Los menús: uno por ícono que quedó, y se tiran los de los que ya no están.
  foreach ($t in $tira) {
    ArmarMenu (MenuDe $t.clave) $paneles[$t.clave] ([string]$frases[$t.clave])
  }
  $claves = @($tira | ForEach-Object { $_.clave })
  foreach ($clave in @($script:Menus.Keys)) {
    if ($claves -contains $clave) { continue }
    $mn = $script:Menus[$clave]
    foreach ($viejo in @($mn.Items)) { $viejo.Dispose() }
    $mn.Dispose()
    $script:Menus.Remove($clave)
  }

  ActualizarTira $tira
  RevisarSiSeVe
  SoltarGlobos
  GuardarPrevios

  # Recién ahora: todos los menús se rearmaron, así que ningún PictureBox sigue
  # apuntando a estos.
  foreach ($b in $bitmapsViejos) { try { $b.Dispose() } catch { } }
}

function AbrirTablero {
  # Si ya hay alguien escuchando, no se levanta un segundo servidor.
  $vivo = $false
  try {
    $c = New-Object System.Net.Sockets.TcpClient
    $vivo = $c.ConnectAsync('127.0.0.1', $Puerto).Wait(400)
    $c.Close()
  } catch { $vivo = $false }
  if (-not $vivo) {
    $psi = PsiQm "--sin-abrir --puerto=$Puerto" 'web'
    if ($null -ne $psi) {
      try { [System.Diagnostics.Process]::Start($psi) | Out-Null; Start-Sleep -Milliseconds 1200 } catch { }
    }
  }
  Start-Process "http://127.0.0.1:$Puerto"
}

# ── arranque ────────────────────────────────────────────────────────────

# Los argumentos con los que arrancamos, para poder relanzarnos iguales cuando
# el archivo cambie debajo. Se reconstruyen de los parámetros ligados y no de
# la línea original, que PowerShell no conserva de forma confiable.
$script:MisArgs = @()
foreach ($kv in $PSBoundParameters.GetEnumerator()) {
  if ($kv.Value -is [switch]) {
    if ($kv.Value.IsPresent) { $script:MisArgs += "-$($kv.Key)" }
  } else {
    $script:MisArgs += "-$($kv.Key)"
    $script:MisArgs += [string]$kv.Value
  }
}

# ── una bandeja por sesión, y la segunda se va ──────────────────────────
# Sin esto, arrancarla dos veces —el arranque automático más un `make tray` a
# mano, que es lo más fácil del mundo— deja DOS tiras enteras en la bandeja: un
# ícono por cuenta repetido, los globos por duplicado, y los dos procesos
# pisándose el mismo avisados.json y el mismo previos.json. En GNOME el mismo
# problema se resuelve con un nombre en el bus (soy_el_unico en bin/qm-indicator)
# y acá con un mutex nombrado, que es lo equivalente: si el proceso muere de
# cualquier forma, Windows suelta el mutex solo. Un archivo con el PID hay que
# limpiarlo, y nunca se limpia en el caso que importa.
#
# Global\ y no Local\: el alcance es la máquina y no la sesión de terminal.
$script:Mutex = $null
$script:TengoCandado = $false

function TomarCandado {
  $nuevo = $false
  try {
    $script:Mutex = New-Object System.Threading.Mutex($true, 'Global\ai.legios.quartermaster.tray', [ref]$nuevo)
  } catch {
    return $true   # si el mutex no se puede crear, seguir es mejor que no arrancar
  }
  $script:TengoCandado = $nuevo
  return $nuevo
}

function SoltarCandado {
  if (-not $script:TengoCandado -or $null -eq $script:Mutex) { return }
  $script:TengoCandado = $false
  try { $script:Mutex.ReleaseMutex() } catch { }
  try { $script:Mutex.Dispose() } catch { }
  $script:Mutex = $null
}

# El modo captura no toca la bandeja ni el candado: dibuja, escribe y se va, así
# que puede correr al lado de una bandeja viva (y en un runner de CI, donde no
# hay ninguna).
if (-not $Captura) {
  if (-not (TomarCandado)) {
    Write-Host 'ya hay una bandeja de quartermaster andando en esta máquina.'
    exit 0
  }
}

# Qué íconos pidió el usuario. Vacío = todos, que es el caso normal.
$script:BandejaPedidos = @(
  $Iconos -split ',' | ForEach-Object { $_.Trim().ToLower() } | Where-Object { $_ })
$script:PedidosAplicados = $false

# Los handlers que comparten todos los menús. Se arman UNA vez y MenuDe los
# engancha en cada menú nuevo.
#
# Que «Actualizar ahora» no cierre el panel: WinForms cierra un menú al clickear
# cualquier item, y ahí se pierde justo lo que se venía a mirar. El cierre se
# puede cancelar, pero sólo se cancela para ESE item: «Abrir tablero» y «Salir»
# tienen que seguir cerrándolo, y clickear afuera o apretar Escape también.
#
# Hacen falta los dos handlers y no uno: ItemClicked corre antes que Closing y
# es el único que sabe QUÉ se clickeó; Closing es el único que puede cancelar.
# Estos dos van en el desplegable del «⋯», que es donde viven las acciones
# desde que dejaron de ser cuatro renglones sueltos abajo del panel. Antes
# estaban en el ContextMenuStrip, porque «Actualizar ahora» era hijo suyo.
#
# «Actualizar ahora» tiene que dejar el panel ABIERTO: refresca lo que estás
# mirando, y cerrarlo obligaría a reabrirlo para ver el resultado. «Abrir
# tablero» y «Salir» tienen que cerrarlo, y clickear afuera o Escape también.
# Hacen falta los dos handlers y no uno: ItemClicked corre antes que Closing y
# es el único que sabe QUÉ se clickeó; Closing es el único que puede cancelar.
$script:MantenerAbierto = $false
$script:MasAbierto = $false
$script:AlClickearMas = {
  if ($_.ClickedItem.Text -eq $ETIQUETA_ACTUALIZAR) { $script:MantenerAbierto = $true }
}
$script:AlCerrarMas = {
  if ($script:MantenerAbierto -and
      $_.CloseReason -eq [System.Windows.Forms.ToolStripDropDownCloseReason]::ItemClicked) {
    $_.Cancel = $true
    $script:MasAbierto = $true
  } else {
    # Se cierra de verdad: los dos niveles quedan marcados como cerrados para
    # que el próximo rearmado no los reabra solo.
    $script:MasAbierto = $false
    $script:SubIconosAbierto = $false
  }
  $script:MantenerAbierto = $false
}
# El submenú de íconos necesita el suyo, y no alcanzaba con el del padre.
#
# El par de arriba —prender una bandera en ItemClicked, cancelar en Closing—
# funciona para un hijo DIRECTO del ContextMenuStrip, que es «Actualizar ahora».
# Para un NIETO, que es cada tilde de «Íconos en la bandeja», no puede funcionar,
# y medirlo lo dejó a la vista. Clickeando un tilde, el orden real es:
#
#     SUB.Closing     reason=ItemClicked
#     padre.Closing   reason=AppFocusChange   mantener=False
#     item.Click      -> recién acá se prendía la bandera
#
# O sea que fallaban las dos mitades a la vez. El `Click` del item corre
# DESPUÉS del Closing del padre, así que la bandera se prendía tarde; y el padre
# ni siquiera ve `ItemClicked` —le llega `AppFocusChange`, porque lo que se
# cerró fue el submenú—, así que la condición tampoco habría pegado.
#
# Quien sí recibe `ItemClicked`, y antes que nadie, es el DropDown del submenú.
# Cancelando ahí no hay cascada: el padre no recibe ningún Closing y queda
# abierto solo. Por eso esto no mira `MantenerAbierto` — no hay nada que
# coordinar entre dos handlers— y por eso `AlternarIcono` ya no la prende: con
# el cierre cancelado acá, esa bandera quedaba encendida sin que nadie la
# apagara, y el siguiente «Salir» se cancelaba a sí mismo.
#
# Se cancela SÓLO por ItemClicked: clickear afuera (`AppFocusChange`) y Escape
# (`Keyboard`) tienen que seguir cerrando todo.
$script:SubIconosAbierto = $false
$script:AlCerrarSub = {
  if ($_.CloseReason -eq [System.Windows.Forms.ToolStripDropDownCloseReason]::ItemClicked) {
    $_.Cancel = $true
    # Refrescar rehace los items, y el submenú rearmado nace cerrado. Esto es lo
    # que ArmarMenu mira para volver a abrirlo, que es la diferencia entre
    # «tildé uno» y «puedo tildar varios seguidos». Se marcan los DOS niveles:
    # el «⋯» no recibe ningún Closing cuando éste cancela —medido— así que si
    # no se marcara acá, nadie lo reabriría.
    $script:SubIconosAbierto = $true
    $script:MasAbierto = $true
  } else {
    $script:SubIconosAbierto = $false
  }
}
# El latido del pie: sólo corre mientras hay un panel abierto, porque es lo
# único que se mueve ahí y nadie lo mira cerrado.
$script:AlAbrir = { if ($script:Latido) { $script:Latido.Start() } }
$script:AlCerrado = { if ($script:Latido) { $script:Latido.Stop() } }

# La tira, indexada por clave y en orden de aparición. Y el item que emite los
# globos, que sale de ella.
#
# Se llama $script:Bandeja y no $script:Iconos por la TERCERA colisión de
# nombres de este archivo, y la peor de las tres: el parámetro -Iconos crea un
# $script:Iconos tipado [string], así que asignarle un diccionario no fallaba —
# lo CONVERTÍA a texto— y el error salía mucho después, al indexarlo, sin línea
# ni nombre de variable. PowerShell no distingue mayúsculas y un parámetro vive
# en el ámbito del script: cualquier $script:Algo que se llame como un parámetro
# es el parámetro.
$script:Bandeja = [ordered]@{}
$script:Bitmaps = @()
$script:Ni = $null

# Click izquierdo también abre el menú: en la bandeja lo único que se ve es el
# ícono, y esperar que el usuario adivine que va con botón derecho es la misma
# clase de silencio que motivó el repo. `$this` es el item clickeado, que con
# varios en la tira ya no es siempre el mismo — y ahora cada uno abre SU panel.
$script:AbrirMenu = {
  if ($_.Button -eq [System.Windows.Forms.MouseButtons]::Left) { MostrarMenu $this }
}

# El DPI sale de un menú cualquiera, así que se crea el general —que existe
# siempre— antes de medir. AplicarTema viene después para que lo vista.
$null = MenuDe 'general'
$null = AplicarTema
$script:Escala = [math]::Max(1.0, $script:Menus['general'].DeviceDpi / 96.0)
# En modo captura la escala se fija: el DPI del runner no es el de nadie, y un
# gate que mide píxeles necesita que la misma entrada dé el mismo tamaño en
# todas las máquinas.
if ($Captura) { $script:Escala = [math]::Max(1.0, $EscalaCaptura) }
CrearFuentes

# Un panel en un PNG, sin bandeja y sin bucle de mensajes.
#
# Arma las MISMAS piezas que Refrescar, con la misma ModeloPaneles y las mismas
# funciones de dibujo: si esto dibujara por su cuenta, el gate estaría
# comprobando un dibujo que nadie ve. Es capturar() de bin/qm-indicator y de
# bin/qm-barra.swift, y existe por la razón que explica el comentario de esta
# última: diseñar a ciegas fue el error.
#
# -Panel elige cuál: 'general' (el de todas las cuentas) o el nombre corto de
# una, que es exactamente lo que muestra el ícono de esa cuenta.
function Capturar([string]$ruta, [string]$cual) {
  $datos = LeerAnotando
  $m = ModeloPaneles $datos $false
  if (-not $cual) { $cual = 'general' }
  if (-not $m.paneles.Contains($cual)) {
    throw ("no hay panel '$cual'; los que hay: " + (@($m.paneles.Keys) -join ', '))
  }

  $piezas = @($m.paneles[$cual])
  $frase = [string]$m.frases[$cual]
  if ($frase) {
    # Sólo el general puede quedarse sin tarjetas: es cuando qm no contestó, y
    # entonces lo que hay que dibujar es la frase del problema.
    throw "el panel '$cual' no tiene nada que dibujar: $frase"
  }
  # Un valor fijo y no la cadencia real: el pie tiene que salir igual en cada
  # corrida para que el gate pueda compararlo.
  $piezas += (DibujarPieLectura $SEGUNDOS_SONDEO)
  if (-not $piezas.Count) { throw 'el fixture no produjo ni una tarjeta' }

  $ancho = ($piezas | ForEach-Object { $_.Width } | Measure-Object -Maximum).Maximum
  # Las piezas se apilan pegadas, que es lo que hace el menú: lo que las separa
  # es el borde de cada tarjeta y el aire que trae abajo. Acá se dibujaba además
  # un píxel de separador «que es lo que pone el menú», y dejó de ser cierto
  # cuando las cuentas pasaron a ir en tarjetas y el ToolStripSeparator se fue.
  # Una captura que agrega una raya que el usuario no ve es un gate validando
  # otra pantalla.
  $alto = ($piezas | ForEach-Object { $_.Height } | Measure-Object -Sum).Sum

  $lienzo = Lienzo $ancho $alto
  $g = [System.Drawing.Graphics]::FromImage($lienzo)
  $g.Clear($script:Fondo)
  $y = 0
  for ($i = 0; $i -lt $piezas.Count; $i++) {
    $g.DrawImageUnscaled($piezas[$i], 0, $y)
    $y += $piezas[$i].Height
  }
  $g.Dispose()

  $dir = Split-Path $ruta -Parent
  if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
  $lienzo.Save($ruta, [System.Drawing.Imaging.ImageFormat]::Png)
  Write-Host ("panel {0}: {1}x{2} en {3}" -f $cual, $lienzo.Width, $lienzo.Height, $ruta)
  Write-Host ("iconos: " + (@($m.tira | ForEach-Object { $_.clave }) -join ', '))
  # La tira va con el panel general, que es el que tiene todos los íconos.
  if ($cual -eq 'general') { CapturarTira $datos $m.tira ($ruta -replace '\.png$', '-bandeja.png') }
  foreach ($b in $m.bitmaps) { try { $b.Dispose() } catch { } }
  $lienzo.Dispose()
}

# La tira de la bandeja en un PNG, al lado del panel: <captura>-bandeja.png.
#
# Es lo otro que no se puede mirar sin un Windows prendido, y lo que más cambia
# con la escala de pantalla: un renglón por tamaño real de ícono —16 px a 96
# dpi, 20 al 125 %, 24 al 150 %, 32 al 200 %— y uno a 64 para verlo de cerca.
# Cada ícono se vuelve a dibujar a ese tamaño con lo mismo que usó la tira, así
# que el número sale ajustado a la grilla como en la bandeja de verdad; los que
# llevan marca se dibujan a 32 y acá se achican, que es lo que hace Windows.
#
# El fondo es el de la captura de macOS (capturar() en bin/qm-barra.swift): la
# barra de tareas no tiene un color fijo, sale del fondo de pantalla.
function CapturarTira($datos, $tira, [string]$ruta) {
  $oscura = -not [bool]$Claro
  $script:BarraOscura = $oscura
  $fondo = if ($oscura) { [System.Drawing.Color]::FromArgb(18, 18, 18) }
           else { [System.Drawing.Color]::FromArgb(245, 245, 245) }
  $lados = @(16, 20, 24, 32, 64)
  $cuantos = @($tira).Count
  $ancho = 0; $alto = 0
  foreach ($lado in $lados) {
    $ancho = [math]::Max($ancho, [int]($lado / 2) + $cuantos * [int]($lado * 1.5))
    $alto += $lado * 2
  }
  $lienzo = Lienzo $ancho $alto
  $g = [System.Drawing.Graphics]::FromImage($lienzo)
  $dicho = @()
  try {
    $g.Clear($fondo)
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $y = 0
    foreach ($lado in $lados) {
      $script:LadoIconoFijo = $lado
      $x = [int]($lado / 2)
      foreach ($t in @($tira)) {
        $deCuenta = $t.ContainsKey('cuenta')
        $bmp = if ($deCuenta) { DibujoCuenta $t['cuenta'] $t['corta'] $t['nivel'] $true }
               else { DibujoGeneral $datos }
        try {
          $arriba = $y + [int]($lado / 2)
          if ($bmp.Width -eq $lado) { $g.DrawImageUnscaled($bmp, $x, $arriba) }
          else { $g.DrawImage($bmp, (New-Object System.Drawing.Rectangle($x, $arriba, $lado, $lado))) }
          # Un ícono dibujado al lado de la bandeja es uno con número: los de
          # marca salen siempre a 32. El gate lee este renglón.
          if ($lado -eq 16) {
            $que = if ($bmp.Width -eq 16) { 'numero' } else { 'marca' }
            $dicho += ('{0}={1}' -f $t['clave'], $que)
          }
        } finally { $bmp.Dispose() }
        $x += [int]($lado * 1.5)
      }
      $y += $lado * 2
    }
  } finally { $script:LadoIconoFijo = 0; $g.Dispose() }
  $lienzo.Save($ruta, [System.Drawing.Imaging.ImageFormat]::Png)
  Write-Host ("tira: {0}x{1} en {2}" -f $lienzo.Width, $lienzo.Height, $ruta)
  Write-Host ("tira dibuja: " + ($dicho -join ', '))
  $lienzo.Dispose()
}

if ($Captura) {
  Capturar $Captura $Panel
  exit 0
}

$script:Ctx = New-Object System.Windows.Forms.ApplicationContext

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = $Segundos * 1000
# RevisarVersion va PRIMERO: si el archivo cambió, no tiene sentido gastar un
# calentado y un redibujo con el código viejo antes de saltar al nuevo.
# Envuelto: una excepción adentro de un Add_Tick de WinForms se lleva puesta a
# la aplicación entera con un diálogo que nadie va a ver, y la bandeja
# desaparece sin dejar nada escrito. Anotarla y seguir es siempre mejor.
$timer.Add_Tick({
  try {
    RevisarVersion
    $null = Calentar
    $script:CalentadoEn = Get-Date
    Refrescar
  } catch {
    Registrar 'tick.reventó' @{ error = $_.Exception.Message } -SoloSiCambia
  }
})
$timer.Start()

# El vigía, por lo mismo que en GNOME y en macOS: que el calentado no pueda
# dejar de ocurrir en silencio. Acá el riesgo es distinto —el Timer de WinForms
# se repite solo, no hay un rearme único que se pueda cortar— pero la pregunta
# que contesta es la misma: ¿cuánto hace que no le preguntamos al servidor?
$script:CalentadoEn = Get-Date
$script:VigiaAviso = $false
$script:Vigia = New-Object System.Windows.Forms.Timer
$script:Vigia.Interval = 60000
$script:Vigia.Add_Tick({
  try {
    $atraso = (Get-Date) - $script:CalentadoEn
    if ($atraso.TotalSeconds -le (4 * $Segundos)) { $script:VigiaAviso = $false; return }
    if (-not $script:VigiaAviso) {
      Registrar 'calentar.parado' @{ hace = [int]$atraso.TotalSeconds }
      $script:VigiaAviso = $true
    }
    $null = Calentar
    $script:CalentadoEn = Get-Date
    Refrescar
  } catch {
    Registrar 'vigia.reventó' @{ error = $_.Exception.Message } -SoloSiCambia
  }
})
$script:Vigia.Start()

$script:Latido = New-Object System.Windows.Forms.Timer
$script:Latido.Interval = 1000
$script:Latido.Add_Tick({ LatirPie })

# Qué arrancó: con qué qm —puede ser el nativo o el de adentro de WSL, y esa
# elección decide si hay números o no hay nada—, con qué cadencia y con qué pid.
$script:QmDeArranque = ResolverQm
Registrar 'arranca' @{
  modo     = $script:QmDeArranque.Modo
  qm       = $script:QmDeArranque.Qm
  cadencia = $Segundos
  pid      = $PID
}

$null = Calentar
Refrescar

try {
  [System.Windows.Forms.Application]::Run($script:Ctx)
} finally {
  $timer.Stop()
  $script:Vigia.Stop()
  Registrar 'sale'
  $script:Latido.Stop()
  GuardarPrevios
  foreach ($ni in @($script:Bandeja.Values)) {
    $ni.Visible = $false
    if ($ni.Icon) { $ni.Icon.Dispose() }
    $ni.Dispose()
  }
  foreach ($b in @($script:Bitmaps)) { try { $b.Dispose() } catch { } }
  if ($script:BmpPie) { try { $script:BmpPie.Dispose() } catch { } }
  SoltarCandado
}
