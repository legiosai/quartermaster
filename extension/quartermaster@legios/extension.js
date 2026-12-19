// Un indicador lee la cuota para todas las pantallas. La extensión muestra
// sus PNG en las barras de GNOME y le devuelve los pedidos del menú por archivo.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

const CARPETA = GLib.build_filenamev([GLib.get_user_cache_dir(), 'quartermaster']);
// Lo que qm acaba de dibujar: {icono, ancho, alto}.
const ESTADO = GLib.build_filenamev([CARPETA, 'estado.json']);
// Este latido evita que qm-indicator muestre también su propio AppIndicator.
const VIVA = GLib.build_filenamev([CARPETA, 'extension-viva']);
const LATIDO_SEGUNDOS = 30;
// Donde se deja el click.
const PEDIDO = GLib.build_filenamev([CARPETA, 'pedido']);

const QuartermasterBoton = GObject.registerClass(
class QuartermasterBoton extends PanelMenu.Button {
    _init(panel) {
        super._init(0.5, 'quartermaster');

        this._imagen = new St.Bin({yAlign: Clutter.ActorAlign.CENTER});
        this.add_child(this._imagen);
        this._panel = panel;
        this._armarMenu();

        this._idMenu = this.menu.connect('open-state-changed', (_m, abierto) => {
            if (abierto) {
                this._ajustarAlto();
                this._pedir('actualizar');
            }
        });
    }

    _armarMenu() {
        // El menú del compositor mantiene el agarre al hacer click en Wayland.
        this._fila = new PopupMenu.PopupBaseMenuItem({
            reactive: false, can_focus: false, style_class: 'qm-fila',
        });
        this._rodante = new St.ScrollView({
            hscrollbarPolicy: St.PolicyType.NEVER,
            vscrollbarPolicy: St.PolicyType.AUTOMATIC,
            overlayScrollbars: true,
            styleClass: 'qm-rodante',
        });
        // ScrollView necesita un StScrollable. BoxLayout lo implementa desde
        // GNOME 45, pero el Widget donde va el PNG no.
        this._lienzo = new St.Widget({xExpand: true, yExpand: true});
        this._caja = new St.BoxLayout({xExpand: true, yExpand: true});
        this._caja.add_child(this._lienzo);
        if (this._rodante.set_child)
            this._rodante.set_child(this._caja);   // GNOME >= 46
        else
            this._rodante.add_actor(this._caja);   // GNOME 45
        this._fila.add_child(this._rodante);
        this.menu.addMenuItem(this._fila);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        for (const [title, action] of [['Open dashboard', 'tablero'], ['Toggle profile details', 'detalles']]) {
            const command = new PopupMenu.PopupMenuItem(title);
            command.connect('activate', () => this._pedir(action));
            this.menu.addMenuItem(command);
        }
        const actualizar = new PopupMenu.PopupMenuItem('Refresh now');
        actualizar.connect('activate', () => this._pedir('actualizar'));
        this.menu.addMenuItem(actualizar);
    }

    pintar(datos) {
        this._estado = datos;

        if (datos.icono && datos.ancho && datos.alto) {
            this._imagen.set_style(
                `background-image: url("file://${datos.icono}");` +
                'background-size: contain;' +
                'background-repeat: no-repeat;' +
                `width: ${datos.ancho}px;` +
                `height: ${datos.alto}px;`);
            this.accessible_name = datos.descripcion ?? 'quartermaster';
        }

        if (!datos.panel || !datos.panelAncho || !datos.panelAlto) {
            this._fila.visible = false;
            return;
        }
        this._fila.visible = true;
        this._lienzo.set_style(
            `background-image: url("file://${datos.panel}");` +
            'background-size: contain;' +
            'background-repeat: no-repeat;' +
            `width: ${datos.panelAncho}px;` +
            `height: ${datos.panelAlto}px;`);
        this._ajustarAlto();
    }

    _ajustarAlto() {
        const datos = this._estado;
        if (!datos?.panelAlto)
            return;

        // PanelMenu usa el monitor principal al abrir cualquier menú. El que
        // se abrió en otra pantalla tiene que respetar el espacio de ésa.
        const monitor = this._panel.monitor ?? Main.layoutManager.primaryMonitor;
        if (!monitor)
            return;
        const area = Main.layoutManager.getWorkAreaForMonitor(monitor.index);
        const escala = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        const actor = this.menu.actor;
        const alto = Math.floor((area.height - actor.margin_top - actor.margin_bottom) / escala);
        const techo = Math.floor(alto * 0.62);
        actor.set_style(`max-height: ${alto}px;`);
        this._rodante.set_style(
            `width: ${datos.panelAncho + 8}px;` +
            `max-height: ${Math.min(techo, datos.panelAlto)}px;`);
    }

    _pedir(accion) {
        // La marca de tiempo distingue dos clicks seguidos en la misma acción.
        try {
            GLib.file_set_contents(PEDIDO, `${accion} ${GLib.get_monotonic_time()}\n`);
        } catch (e) {
            logError(e, 'quartermaster: no pude dejar el pedido');
        }
    }

    destroy() {
        this.menu.disconnect(this._idMenu);
        this._panel = null;
        super.destroy();
    }
});

export default class Quartermaster extends Extension {
    enable() {
        GLib.mkdir_with_parents(CARPETA, 0o755);
        this._botones = new Map();
        this._idExtensiones = Main.extensionManager.connect('extension-state-changed',
            () => this._conectarBarra());
        this._conectarBarra();

        // Una sola lectura para todas las pantallas. El archivo cambia al
        // redibujar y un monitor recién conectado recibe el último dibujo.
        this._archivo = Gio.File.new_for_path(ESTADO);
        this._vigia = this._archivo.monitor_file(Gio.FileMonitorFlags.NONE, null);
        this._idVigia = this._vigia.connect('changed', () => this._leer());
        this._leer();
        this._latir();
        this._latido = GLib.timeout_add_seconds(
            GLib.PRIORITY_DEFAULT, LATIDO_SEGUNDOS, () => {
                this._latir();
                return GLib.SOURCE_CONTINUE;
            });
    }

    _conectarBarra() {
        // App Icons Taskbar puede arrancar después de quartermaster o volver
        // a crearse cuando GNOME reordena las extensiones.
        const barra = global.azTaskbar ?? null;
        if (barra === this._barra)
            return;
        if (this._idPaneles)
            this._barra.disconnect(this._idPaneles);
        this._barra = barra;
        this._idPaneles = barra?.connect('panels-created', () => this._sincronizar());
        this._sincronizar();
    }

    _sincronizar() {
        const paneles = new Set([Main.panel]);
        for (const caja of this._barra?.panels ?? []) {
            if (caja.panel?.addToStatusArea)
                paneles.add(caja.panel);
        }

        for (const [panel, boton] of this._botones) {
            if (!paneles.has(panel))
                boton.destroy();
        }
        for (const panel of paneles) {
            if (this._botones.has(panel) || panel.statusArea.quartermaster)
                continue;
            const boton = new QuartermasterBoton(panel);
            panel.addToStatusArea('quartermaster', boton, 0, 'right');
            this._botones.set(panel, boton);
            // Al cambiar de monitor se destruye la barra con todos sus hijos
            // antes de que llegue panels-created.
            const id = boton.connect('destroy', () => {
                this._botones.delete(panel);
                boton.disconnect(id);
            });
            if (this._estado)
                boton.pintar(this._estado);
        }
    }

    _leer() {
        // El compositor no puede esperar al disco. Si hay dos escrituras
        // seguidas, la respuesta anterior tampoco puede tapar la nueva.
        this._lectura?.cancel();
        const lectura = new Gio.Cancellable();
        this._lectura = lectura;
        this._archivo.load_contents_async(lectura, (archivo, res) => {
            let datos;
            try {
                const [ok, bytes] = archivo.load_contents_finish(res);
                if (!ok || lectura.is_cancelled())
                    return;
                datos = JSON.parse(new TextDecoder().decode(bytes));
            } catch (e) {
                return;  // Conservá el último dibujo mientras se escribe el nuevo.
            }
            this._estado = datos;
            for (const boton of this._botones.values())
                boton.pintar(datos);
        });
    }

    _latir() {
        try {
            GLib.file_set_contents(VIVA, `${Date.now()}\n`);
        } catch (e) {
            logError(e, 'quartermaster: no pude avisar que estoy viva');
        }
    }

    disable() {
        if (this._latido) {
            GLib.source_remove(this._latido);
            this._latido = null;
        }
        try {
            GLib.unlink(VIVA);
        } catch (e) {
            // que no quede el item colgado por no poder borrar un archivo
        }
        Main.extensionManager.disconnect(this._idExtensiones);
        if (this._idPaneles)
            this._barra.disconnect(this._idPaneles);
        this._idPaneles = null;
        this._barra = undefined;
        this._vigia.disconnect(this._idVigia);
        this._vigia.cancel();
        this._lectura?.cancel();
        this._lectura = null;
        this._vigia = null;
        this._archivo = null;
        this._estado = null;
        for (const boton of this._botones.values())
            boton.destroy();
        this._botones.clear();
    }
}
