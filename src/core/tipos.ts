// Los tipos que cruzan la frontera entre adaptadores y núcleo. Un adaptador
// puede saber de llaveros, de JSONL o de HTTP; el núcleo sólo sabe de esto.

import { tr } from './idioma.ts';

/** Un perfil de Claude Code: un directorio de configuración y la cuenta que vive adentro. */
export interface Perfil {
  /** Ruta absoluta del directorio de configuración (lo que CLAUDE_CONFIG_DIR apunta). */
  readonly directorio: string;
  /** Nombre corto para mostrar: el basename del directorio. */
  readonly nombre: string;
  /** true si es el directorio por defecto (~/.claude), el único sin sufijo en el llavero. */
  readonly porDefecto: boolean;
  /** Cuenta leída de .claude.json. null si el perfil nunca se logueó. */
  readonly cuenta: Cuenta | null;
}

export interface Cuenta {
  readonly email: string | null;
  readonly organizacion: string | null;
  /** team_tier_1, max, pro… tal cual lo reporta .claude.json. */
  readonly plan: string | null;
  /**
   * El plan como lo llama una persona, para mostrar: «Ultra · 20x». Va
   * aparte de `plan` y no lo reemplaza, porque `plan` es un identificador
   * —`relevancia()` lo compara contra `free`, y el JSON ya lo publica con ese
   * significado— y esto es una frase. Falta donde la fuente no da nada mejor
   * que `plan`; por eso se lee siempre con `planParaMostrar()`.
   */
  readonly planNombre?: string | null;
  /**
   * Qué cuenta es, para compararla con otra: persona y organización juntas. El
   * mail no alcanza, porque el mismo mail puede tener un plan personal y un
   * asiento de Teams, cada uno con su cuota. Es un hash, y null si falta
   * cualquiera de los dos: sólo sirve para decir «es la misma».
   */
  readonly id?: string | null;
}

/** Lo que sabemos de una credencial SIN mirar el secreto. */
export interface EstadoCredencial {
  readonly presente: boolean;
  /** Dónde vive: el servicio del llavero en macOS, la ruta del archivo en el resto. */
  readonly ubicacion: string;
  readonly expiraEn: Date | null;
  readonly vencida: boolean;
  /** Por qué no se pudo leer, si no se pudo. Nunca contiene el secreto. */
  readonly error: string | null;
}

/** Consumo agregado de transcripciones locales. No sabe de límites ni de cuotas. */
export interface Consumo {
  readonly entrada: number;
  readonly creacionCache: number;
  readonly lecturaCache: number;
  readonly salida: number;
  readonly pensamiento: number;
  /** Cuántos requests distintos se contaron (deduplicados por requestId). */
  readonly requests: number;
  readonly porModelo: ReadonlyMap<string, number>;
  readonly primero: Date | null;
  readonly ultimo: Date | null;
}

export const CONSUMO_VACIO: Consumo = {
  entrada: 0,
  creacionCache: 0,
  lecturaCache: 0,
  salida: 0,
  pensamiento: 0,
  requests: 0,
  porModelo: new Map(),
  primero: null,
  ultimo: null,
};

/** Total de tokens facturables en el sentido más simple: todo lo que entró y salió. */
export function totalTokens(c: Consumo): number {
  return c.entrada + c.creacionCache + c.lecturaCache + c.salida;
}

// ─── Cuota ────────────────────────────────────────────────────────────────
// Lo que las transcripciones NO pueden decir: cuál es el límite y cuándo se
// reinicia la ventana.

/** De dónde salió el número. Cambia lo que se puede afirmar de él. */
export type OrigenCuota =
  /** Se pidió al endpoint recién: el número es de ahora. */
  | 'endpoint'
  /** Lo dejó Claude Code en .claude.json. No cuesta nada y puede estar viejo. */
  | 'cache'
  /**
   * Se lo pasó Claude Code a `qm --statusline` en un redibujo: la cuota de la
   * última respuesta de la API, sin red y sin credencial. Trae sólo la sesión
   * y la semanal; ver src/adapters/statusline.ts.
   */
  | 'statusline';

/**
 * Una barra de límite. El servidor manda varias y NO son sólo las dos obvias:
 * en la cuenta donde se escribió esto, `five_hour` daba 8 % y `seven_day` 59 %
 * mientras la barra que de verdad mandaba era un `weekly_scoped` de un modelo
 * puntual, al 75 % y con severidad `warning`. Mostrar sólo las dos conocidas
 * es enseñar un número cómodo y esconder el que te va a frenar.
 */
export interface VentanaCuota {
  /** Clave del servidor: session, weekly_all, weekly_scoped, five_hour, seven_day… */
  readonly clave: string;
  /** 0..100. */
  readonly porcentaje: number;
  readonly reinicia: Date | null;
  /** Tal cual la manda el servidor: normal, warning… No se normaliza para no perder valores nuevos. */
  readonly severidad: string;
  /** El servidor la marca como la que rige ahora mismo. */
  readonly activa: boolean;
  /** A qué aplica, cuando no es a todo: el nombre del modelo, por ejemplo. */
  readonly alcance: string | null;
  /** session | weekly, cuando viene. Sirve para no repetir la misma barra dos veces. */
  readonly grupo: string | null;
  /**
   * Cuándo se midió ESTA barra, sólo cuando no es el `medidoEn` de la lectura
   * que la trae. Pasa cuando la statusline refresca la sesión y la semanal y
   * el resto de las barras sigue siendo de una lectura anterior del endpoint.
   */
  readonly medidaEn?: Date;
  /**
   * De qué lectura salió ESTA barra, con la misma regla que `medidaEn`: sólo
   * cuando no es el `origen` de la lectura que la trae. Usá `origenDe()`.
   *
   * Hace falta para el historial. La statusline y el endpoint no siempre dicen
   * lo mismo de la misma barra —un punto de redondeo, o más— y la barra que se
   * muestra es la de la lectura más nueva, así que alterna entre los dos. Una
   * serie que mezcla dos instrumentos es un serrucho: cada vuelta al número
   * más alto se contaba como gasto.
   */
  readonly origen?: OrigenCuota;
}

/** De qué lectura salió una barra: la suya si la trae, si no la de la cuota. */
export function origenDe(v: VentanaCuota, cuota: { readonly origen: OrigenCuota }): OrigenCuota {
  return v.origen ?? cuota.origen;
}

/**
 * El resultado de pedir la cuota. Es una unión, no un objeto con campos
 * opcionales, porque cada estado que no produce número TIENE que producir una
 * frase: un monitor mudo es el bug que originó esta herramienta.
 */
export type ResultadoCuota =
  | {
      readonly estado: 'ok';
      readonly origen: OrigenCuota;
      /** Cuándo se midió de verdad. Para el cache no es "ahora". */
      readonly medidoEn: Date;
      readonly ventanas: readonly VentanaCuota[];
    }
  | { readonly estado: 'sin-credencial' }
  | { readonly estado: 'vencida' }
  | { readonly estado: 'sin-cache' }
  | { readonly estado: 'sin-suscripcion' }
  | { readonly estado: 'no-consultada' }
  /**
   * La cuenta existe y se usa, pero su cuota no está en ninguna parte de esta
   * máquina: vive en el endpoint del proveedor y hace falta su API key para
   * pedirla. Es distinto de 'sin-suscripcion' —ahí no hay límites que
   * reportar— y de 'sin-cache' —ahí el número existe y todavía no se escribió—.
   */
  | { readonly estado: 'sin-cuota-legible'; readonly detalle: string }
  | { readonly estado: 'ilegible'; readonly detalle: string }
  | { readonly estado: 'error'; readonly detalle: string };

/**
 * Una ventana cuyo instante de reinicio YA PASÓ.
 *
 * No es lo mismo que «vieja». Una lectura vieja es un número peor medido de la
 * MISMA ventana; ésta es un número de OTRA ventana, una que ya cerró. El
 * contador arrancó de cero cuando `reinicia` pasó, y lo que tenemos guardado es
 * de antes de ese instante: no describe nada que siga siendo cierto.
 *
 * Medido el 2026-09-13 en la cuenta donde se escribió esto: el cache decía
 * `weekly_all` 96 % y `weekly_scoped` 100 %, las dos en `critical`, con un
 * `resets_at` de dos horas antes. Una sola consulta al endpoint devolvió 2 % y
 * 0 %, las dos en `normal`. Nueve horas mostrando «estás frenado» a alguien que
 * estaba libre — y «frenado» es justo el estado del que esta herramienta existe
 * para avisar que saliste.
 *
 * Por eso no se inventa un 0 %: después del reinicio el número REAL es
 * desconocido (se pudo haber gastado cuota desde entonces). Lo que se sabe es
 * que el guardado ya no vale, y eso es lo que se marca.
 */
export function vencida(v: VentanaCuota, ahora: number = Date.now()): boolean {
  return v.reinicia !== null && v.reinicia.getTime() <= ahora;
}

/**
 * Una barra preocupa si el servidor lo dice, o si está por encima del 80 %.
 *
 * Una ventana vencida no preocupa: su severidad y su porcentaje son de la
 * ventana anterior. Sostener el `critical` de una ventana cerrada es el caso
 * peor de todos — pinta la bandeja de rojo y dispara el aviso de «te frenaste»
 * por algo que terminó.
 */
export function esPreocupante(v: VentanaCuota, ahora: number = Date.now()): boolean {
  if (vencida(v, ahora)) return false;
  return v.severidad !== 'normal' || v.porcentaje >= 80;
}

/**
 * La barra que hay que mirar: la que el servidor marca activa gana; si no, la
 * más alta. Es lo único que evita que un 75 % con aviso quede tapado por un
 * 8 % que se ve más lindo.
 */
export function peor(ventanas: readonly VentanaCuota[]): VentanaCuota | null {
  if (ventanas.length === 0) return null;
  // Acá NO se filtran las vencidas, y vale escribir por qué: se probó y salió
  // mal. Una ventana sin `resets_at` —el servidor manda varias, tipo
  // `nimbus_quill`, en 0 %— nunca puede estar vencida, así que al filtrar por
  // vencimiento quedaba ella sola de candidata y ganaba: la cuenta entera
  // pasaba a representarse con un 0 % interno. Un «todo bien» inventado es
  // peor que un número viejo, y lo cazaron los dos tests de cuota.test.ts.
  //
  // La separación que sí funciona: `peor()` contesta CUÁL barra es la que
  // importa, y `vencida()` contesta si ese número todavía vale. Son dos
  // preguntas distintas y mezclarlas produjo la respuesta equivocada a las dos.
  const orden = [...ventanas].sort((a, b) => {
    if (a.activa !== b.activa) return a.activa ? -1 : 1;
    return b.porcentaje - a.porcentaje;
  });
  const activa = orden[0]!;
  const masAlta = [...ventanas].sort((a, b) => b.porcentaje - a.porcentaje)[0]!;
  // Si hay una más alta que la activa, esa es la que te frena antes.
  return masAlta.porcentaje > activa.porcentaje ? masAlta : activa;
}

/**
 * Las que vale la pena mostrar. El servidor manda barras que no aplican a la
 * cuenta (nombres internos como `nimbus_quill`, en 0 % y sin severidad);
 * listarlas llena la tabla de ruido y hace que las que importan se lean peor.
 *
 * El filtro NO puede ser «tiene que estar arriba de cero». Con eso, apenas la
 * sesión de 5 h se reinicia —que es varias veces por día— la fila desaparecía
 * entera, y el número de la sesión con ella. Un 0 % en una ventana que la
 * cuenta SÍ tiene es información: querés ver el tanque lleno, sobre todo justo
 * después de haber estado frenado.
 *
 * Lo que separa una cosa de la otra lo dice el propio servidor: las ventanas
 * reales vienen con `grupo` (session, weekly) y las internas vienen sin él.
 */
export function paraMostrar(ventanas: readonly VentanaCuota[]): VentanaCuota[] {
  return ventanas.filter(
    (v) => v.grupo !== null || v.activa || v.porcentaje > 0 || v.severidad !== 'normal',
  );
}

/**
 * La ventana corta: «¿puedo seguir ahora?».
 *
 * Vive acá y no en cada renderizador porque hubo tres copias de estas reglas
 * —Python, JavaScript y Swift— y una regla copiada tres veces es una regla que
 * en algún momento va a valer distinto en cada pantalla.
 */
export function sesion(ventanas: readonly VentanaCuota[]): VentanaCuota | null {
  return ventanas.find((v) => v.grupo === 'session' || v.clave === 'session') ?? null;
}

/** La semanal que frena antes, cuando hay más de una (weekly_all y weekly_scoped). */
export function semanal(ventanas: readonly VentanaCuota[]): VentanaCuota | null {
  const candidatas = ventanas.filter(
    (v) => v.grupo === 'weekly' || v.clave.startsWith('weekly') || v.clave === 'seven_day',
  );
  if (candidatas.length === 0) return null;
  return [...candidatas].sort((a, b) =>
    a.activa !== b.activa ? (a.activa ? -1 : 1) : b.porcentaje - a.porcentaje,
  )[0]!;
}

/**
 * Claves cuyo nombre ya dice qué miden. Cualquier otra es un nombre interno
 * del servidor —`iguana_necktie` fue la barra que frenaba una cuenta Ultra el
 * 2026-11-01— y mostrarla a secas no le dice nada a nadie.
 */
const CLAVES_CONOCIDAS = /^(session|weekly(_all|_scoped)?|five_hour|seven_day(_[a-z]+)?|spend_limit|daily|monthly)$/;

/** El servidor manda esta barra sin decir qué mide: ni nombre conocido ni alcance. */
export function sinNombre(v: VentanaCuota): boolean {
  return v.alcance === null && !CLAVES_CONOCIDAS.test(v.clave);
}

/**
 * Nombre legible de una ventana, con su alcance si lo tiene. Una barra sin
 * nombre se presenta como lo que se sabe de ella —que es otro límite— y conserva
 * la clave entre paréntesis: es lo único que la distingue de otra igual y lo que
 * hay que buscar si alguien quiere saber qué es.
 */
export function nombreVentana(v: VentanaCuota): string {
  return sinNombre(v) ? tr(`otro límite (${v.clave})`, `other limit (${v.clave})`) : claveVentana(v);
}

/**
 * El nombre de una ventana como parte de una clave guardada (los avisos que ya
 * sonaron): siempre en castellano, para que cambiar de idioma no la cambie y
 * vuelva a sonar un aviso que ya se dio.
 */
export function claveVentana(v: VentanaCuota): string {
  if (v.alcance !== null) return `${v.clave} (${v.alcance})`;
  return sinNombre(v) ? `otro límite (${v.clave})` : v.clave;
}

/** La frase que se le muestra al usuario para cada estado. Nunca vacía. */
export function frase(r: ResultadoCuota, perfil: string): string {
  switch (r.estado) {
    case 'ok':
      return tr(`${r.ventanas.length} ventana(s) de cuota`, `${r.ventanas.length} quota window(s)`);
    case 'sin-credencial':
      return tr(
        `sin credencial — corré: CLAUDE_CONFIG_DIR=${perfil} claude auth login`,
        `no credential — run: CLAUDE_CONFIG_DIR=${perfil} claude auth login`,
      );
    case 'vencida':
      return tr(
        `credencial vencida — corré: CLAUDE_CONFIG_DIR=${perfil} claude auth login`,
        `credential expired — run: CLAUDE_CONFIG_DIR=${perfil} claude auth login`,
      );
    case 'sin-cache':
      // «Usalo una vez» era el consejo cuando Claude Code guardaba la cuota en
      // cada uso. Ya no la guarda (ver src/adapters/statusline.ts), así que el
      // consejo dejaba a una instalación nueva sin número y sin salida.
      return perfil === 'codex'
        ? tr(
          'Codex todavía no dejó cuota en sus sesiones (usalo una vez)',
          'Codex has not left any quota in its sessions yet (use it once)',
        )
        : tr(
          'no hay cuota guardada para este perfil — poné `qm --statusline` como statusLine de Claude Code (sin red ni credencial), o corré `qm --refrescar`',
          'no stored quota for this profile — set `qm --statusline` as Claude Code\'s statusLine (no network, no credential), or run `qm --refrescar`',
        );
    case 'sin-cuota-legible':
      return r.detalle;
    case 'no-consultada':
      return tr('no se consultó el endpoint (--sin-red)', 'the endpoint was not asked (--sin-red)');
    case 'sin-suscripcion':
      return tr(
        'la cuenta no tiene límites de suscripción que reportar (API key o enterprise)',
        'this account has no subscription limits to report (API key or enterprise)',
      );
    case 'ilegible':
      return tr(`no sé leer lo que vino: ${r.detalle}`, `can't read what came back: ${r.detalle}`);
    case 'error':
      return tr(`no se pudo consultar la cuota: ${r.detalle}`, `couldn't get the quota: ${r.detalle}`);
  }
}
