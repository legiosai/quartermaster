# `qm --json` — the contract

This output is not ours any more. Four surfaces in this repo read it, plus the
Claude Code statusline, the waybar module, and whoever writes their own. So it
has a version number, and rules about what can change.

*(Este documento está en inglés porque es la referencia para quien escribe un
consumidor. El razonamiento de cada campo está en el código, en castellano.)*

## The version

```json
{ "esquema": 1, "version": "0.1.6", ... }
```

- **`esquema`** is the contract. It goes up when a field **changes meaning or
  disappears**. Adding a field does not move it.
- **`version`** is the package version. It is there so a bug report says which
  build produced the output; it is not the contract.

If you consume this, check `esquema` and refuse loudly on a number you do not
know. A renderer that silently draws garbage is the failure this whole project
exists to avoid.

## The shape

```jsonc
{
  "esquema": 1,
  "version": "0.1.6",
  "generado": "2026-09-13T02:45:11.367Z",  // ISO 8601, UTC
  "plataforma": "linux",                   // process.platform
  "ventanaDias": 7,                        // the local-usage window, --dias
  "apariencia": "basica",                  // how the GNOME panel is drawn: basica | minimalista
  "idioma": "es",                          // the language of this JSON's phrases: es | en
  "frenaPrimero": { … },                   // which account blocks you first. null if none has a number
  "perfiles": [ … ]                        // one per ACCOUNT, not per machine
}
```

### `frenaPrimero` — the one answer, resolved once

```jsonc
{
  "perfil": ".claude-teams",   // matches a `perfil` in the array below
  "producto": "claude",
  "ventana": { … },            // the same window shape as `cuota.frena`
  "dormida": false             // true only when EVERY account is dormant
}
```

**Do not recompute this.** It is not "the highest `frena.porcentaje`": a dormant
account (see `relevancia`) never leads while an awake one exists, because an
abandoned free account pinned at 100 % would win that title forever — 100 is the
maximum. That choice used to live in each renderer, six copies of it, and the
day the rule changed five of them kept the old answer. Read the field.

### The order of `perfiles`

Awake accounts first, in discovery order; dormant ones last, also in discovery
order. **Draw them in the order they arrive.** Nothing is ever removed from the
array — hiding an account is a separate, explicit user preference
(`config.json`), never something the tool decides on its own.

Each entry of `perfiles`:

```jsonc
{
  "producto": "claude",          // "claude" | "codex" | "opencode"
  "perfil": ".claude-teams",     // the config directory's name
  "directorio": "~/.claude-teams",
  "cuenta": "quien@ejemplo.com", // null if unknown. --redactado masks it
  "compartida": { … } | null,    // other profiles signed in to this same account
  "plan": "claude_max",          // an IDENTIFIER, as the provider reports it. null if unknown
  "planNombre": "Ultra · 20x",   // what to DRAW. Falls back to `plan`; null only when `plan` is
  "credencial": "vigente (6h02m)",   // a SENTENCE, for humans. Never a token.
  "cuota": { … },
  "proyeccion": { … } | null,
  "presupuesto": { … },
  "local": { … }                 // tokens and requests read from transcripts
}
```

**Draw `planNombre`, compare `plan`.** For a Claude account `plan` is
`seatTier`, or `organizationType` when there is no seat — and an individual
account has no seat, so Max 5x, Max 20x and Ultra are all `claude_max`.
`planNombre` is short enough for a chip: the name Claude Code shows
(`planDisplayName`), or the word in the identifier when there is none
(`claude_max` → `Max`, `team_tier_1` → `Team`), followed by the rate-limit
multiplier when the tier has one. For Codex it is the ChatGPT plan's name.

| account | `plan` | `planNombre` |
|---|---|---|
| Claude Ultra | `claude_max` | `Ultra · 20x` |
| Claude Max 5x, no display name | `claude_max` | `Max · 5x` |
| Claude Teams seat | `team_tier_1` | `Team · 5x` |
| Claude Pro | `claude_pro` | `Pro` |
| Codex | `prolite` / `plus` / `free` | `Pro Lite` / `Plus` / `Free` |

Up to 0.1.28 it read `Ultra (max_20x)` and `team_tier_1 (max_5x)`; it is a
label, so do not parse it. `plan` keeps its old meaning so a consumer that
matches on it (`free`, `team_tier_1`) does not break. Output from a `qm` older
than the field has no `planNombre`, so fall back to `plan`. For opencode and
Antigravity rows `planNombre` is `plan` as it comes.

### `compartida` — one account, several profiles

```jsonc
"compartida": {
  "perfiles": [                       // every profile in the account, this one included
    { "perfil": ".claude",      "directorio": "~/.claude" },
    { "perfil": ".claude-work", "directorio": "~/.claude-work" }
  ],
  "nombre": "main + work",            // what to call the account
  "frase": "same account in 2 profiles: main + work"   // prose, do not parse
}
```

`null` in the usual case, one profile per account. Quota belongs to the account,
so two Claude Code profiles signed in to the same one are **one entry**, with the
newest reading either of them has. Up to 0.1.32 they were two entries with the
same numbers, which reads as twice the quota.

**Draw `frase` when it is there.** The merge can be on purpose or a login that
landed in the wrong account, and a card that disappears without a word hides the
second case. A consumer that looks an entry up by profile name has to look in
`compartida.perfiles` too: only one of the names is in `perfil`.

"The same account" means the same person **and** the same organization. One email
can hold a personal plan and a Teams seat, each with its own quota, and those stay
apart. So do two profiles when either id is missing.

### `presupuesto`

```jsonc
{
  "estado": "ok",
  "barra": "weekly_all",
  "porDia": 11.6,          // puntos por día, de AHORA al reinicio, para llegar justo
  "porDiaHoy": 11.9,       // el presupuesto de hoy: el porDia que había al arrancar la medición
  "gastadoHoy": 4.2,       // lo que subió la barra desde medianoche, o null
  "restanteHoy": 7.7,      // porDiaHoy - lo gastado, piso 0; null si gastadoHoy es null
  "restanteMedido": 7.7,   // lo mismo cubra el día o no; null si no hay medición
  "quedaHoy": 5.8,         // el reparto a ritmo parejo de las horas que faltan HOY
  "gastadoMedido": 4.2,    // lo que subió desde medidoDesde, cubra el día o no
  "medidoDesde": "2026-09-13T03:00:00.000Z",  // desde cuándo vale, o null
  "cubreElDia": true,      // si medidoDesde es la medianoche
  "restante": 80, "horasHoy": 12, "horasRestantes": 167
}
```

**`porDia` es de ahora en adelante; `porDiaHoy` es el de hoy.** `porDia` se
calcula con el porcentaje actual, que ya tiene adentro todo lo gastado hoy.
Restarle lo gastado contaba cada punto dos veces: medido el 2026-09-14, una
cuenta que a las 09:27 iba 9 % con 135,5 h al reinicio mostraba «podés gastar
14.3 %/día · gastaste 14.0 % · te queda 0.3 %», cuando el presupuesto de ese día
era 91 / 5,65 = 16,1 y quedaban 2,1. Gastar exactamente el presupuesto te
declaraba pasado. `porDiaHoy` es el `porDia` que había en la lectura con la que
arranca la medición (o en la primera después de un reinicio de la ventana), y
`restanteHoy` / `restanteMedido` le restan a ÉSE lo gastado desde entonces.
Sin medición, `porDiaHoy` es igual a `porDia`. Los que dibujan leen la resta
hecha: no la calculan.

**`quedaHoy` no es «lo que te queda de hoy».** Es el reparto a ritmo parejo de
las horas que faltan del día, y no le resta lo gastado. Con la cuota quieta baja
sola con el reloj: medido el 2026-09-13, de 10,5 a 0,5 a lo largo de un día en
el que no se gastó nada. La frase decía «hoy te queda X %», que promete una
resta que no ocurre — se lee como budget y se calcula como reloj.

Lo que sí contesta esa pregunta es **`restanteHoy`**, que sale de `gastadoHoy`:
la suma de los saltos HACIA ARRIBA de la barra desde la medianoche. Sólo los de
subida, porque una ventana se puede reiniciar en medio del día —una semanal real
fue de 84 % a 6 %— y restar la última menos la primera daría −78 puntos.

`gastadoHoy` es **`null`** cuando el historial no cubre el arranque del día (más
de media hora entre la medianoche y la primera lectura, sin una de ayer que diga
con cuánto se llegó). `null` es «no se pudo medir», no «no gastaste nada»: con
la primera lectura a las 03:10 no se sabe qué pasó antes, y suponer que no pasó
nada es inventar.

**`gastadoMedido`** es lo mismo sin exigir que el día esté cubierto, y
**`medidoDesde`** dice desde qué instante vale: la medianoche cuando
`cubreElDia` es `true`, y la primera lectura de hoy cuando no. Existe porque la
máquina apagada de noche es el caso normal, no la excepción: en una portátil que
se prende a las nueve, `gastadoHoy` es `null` TODOS los días, y los medidores
diarios de las tres bandejas —que se llenan con `gastadoMedido / porDia`— no
dibujarían nunca. Decir «gastaste 12 % desde las 09:14» no es inventar: es
exactamente lo que se midió, con su alcance escrito al lado. Lo que no se puede
hacer es llamarlo «hoy», y por eso son dos campos y no uno.

Es `null` sólo cuando no hay dos lecturas del día: ahí no hay ninguna subida que
mirar, y la frase cae al reparto por hora, dicho como lo que es: «de acá a
medianoche te toca X %».

**La medianoche es la del proceso que corre `qm`.** Si lo lanza la bandeja de
Windows contra un `qm` de adentro de WSL, esa WSL puede estar en UTC aunque
Windows no: la bandeja pasa `TZ` con el nombre IANA de la zona de la máquina
justamente para que «hoy» sea el día del reloj que el usuario tiene delante.

### `ultimoUso`

A sibling of `local`, **not** a field inside it — and the difference matters.

`local` is `null` under `--breve`, correctly: those are consumption counts that
were not measured, and reporting `0` would say "you used nothing" when the truth
is "I did not measure". `ultimoUso` is a different kind of fact — *when*, not
*how much* — and it is measured differently: one `stat` per transcript, nothing
parsed. So it exists in **both** modes.

That placement is the whole point. Its consumer is the GNOME item's polling
loop, and that loop runs `--breve`. Inside `local` the field was written and
never reached the one caller that needed it.

```jsonc
"ultimoUso": "2026-09-13T19:15:42.186Z"   // or null
```

It is the newest timestamp across the profile's transcripts — when this
account was last actually used. For Codex it is the newest rollout file, and
for an opencode provider it is that provider's own `max(time_updated)`; it is
`null` only where nothing on disk can answer, and `null` means *not known*,
never *not used*.

It exists because **level does not predict movement**. A bar at 2% tells you how
much is left; it does not tell you whether the number is about to change. The
account you are using right now is the one whose number is moving, whatever the
level. The GNOME item uses this to decide which accounts to re-read from the
endpoint, and it is one of the inputs to `relevancia`.

### `relevancia` — where this account goes, and why

```jsonc
"relevancia": {
  "dormida": true,
  "porque": ["sin usar hace 21 días", "plan free"]   // prose, do not parse
}
```

A **dormant** account is one with evidence it is not being used *and* nothing
paid waiting on the other side. It sorts to the end of `perfiles` and never
leads `frenaPrimero`. It is never hidden, and every number it has is still
there: the founding bug of this project was a monitor that did not show an
account.

Both halves are required, and the second one is the important one. An exhausted
account you *do* use is exactly what this tool exists to point at, so the test
can never be "is it at 100 %". The signals are the plan (free, or none
reported), whether the credential is expired, the last use, and the local
request count over a window at least as long as the cutoff — `--dias=1` is not
evidence that an account was abandoned. Seven days is the cutoff.

`porque` is empty when `dormida` is false.

> Measured 2026-09-13 with two sessions open: a team account sitting at 2% got
> **one** endpoint read in 55 minutes, because the warm-up filtered by level
> (`40 <= tope < 100`) and everything below 40% was treated as quiet.

### `cuota`

When it worked:

```jsonc
{
  "estado": "ok",
  "origen": "cache" | "endpoint" | "statusline",   // of the NEWEST reading that went in
  "medidoEn": "2026-09-12T21:20:51.199Z",
  "edadSegundos": 7558,
  "ventanas":  [ … ],   // EVERY bar the server sent
  "mostrar":   [ … ],   // the ones worth showing
  "frena":     { … } | null,   // the one that stops you FIRST
  "sesion":    { … } | null,
  "semanal":   { … } | null,
  "barraAlternativa": { … } | null,  // preferred window for a compact meter
  "historia":  [ … ]    // recent samples of the bar that stops you
}
```

When it did not:

```jsonc
{ "estado": "sin-cache" | "vencida" | "sin-credencial" | "ilegible" | "sin-suscripcion",
  "frase": "Claude Code todavía no dejó cuota en .claude.json …" }
```

**There is always either a number or a sentence.** Never silence — that is the
one rule in `SOUL.md` that touches every field here.

### `mostrar`, `frena`, `sesion`, `semanal` — read these

These are **the resolved answer**, and they are the reason this contract exists.

`ventanas` is raw: every bar the server sent, including ones with no famous key
that live inside `limits[]`. Deciding which one matters is a rule — a warning
bar at 75% must not hide behind a calm 8% — and that rule lives **once**, in
`src/core/tipos.ts`.

It did not always. `peor()` and `paraMostrar()` were once copied into Python,
JavaScript and Swift at the same time, which means three answers the day someone
edits one. So: **if your renderer needs to reimplement a rule, that is a bug in
the CLI, not something to copy.** Open an issue and the field will be emitted.

Since 0.1.31, compact meters use `barraAlternativa` when present. A current Fable weekly limit at 100% selects the current account-wide weekly window, including its own reset time. A missing or null field keeps the usual meter selection.

Each window:

```jsonc
{
  "clave": "weekly_scoped",      // the server's key
  "alcance": "Fable",            // scope, when the bar has one
  "grupo": "session" | "weekly" | null,
  "porcentaje": 75,
  "severidad": "normal" | "warning" | "critical",
  "activa": true,                // the server marked it as the binding one
  "reinicia": "2026-09-13T04:00:00.088Z",
  "medidoEn": null,              // null = same as the account's `medidoEn`;
                                 // a date when this bar is from an older reading
  "nombre": "weekly_scoped (Fable)",   // ready to draw; a bar the server sends
                                       // with no known name and no scope reads
                                       // "otro límite (iguana_necktie)"
  "preocupa": true,              // the resolved "should this worry you"
  "vencida": false               // `reinicia` is already in the past
}
```

### `medidoEn` on a window — one account, two readings

Since `qm --statusline`, one account can mix readings. The statusline brings
only the session and the all-models weekly bar; every other bar (model-scoped
weeklies, bars with no named key) still comes from the last endpoint or cache
reading. Each bar takes the newest value for itself, the account's `medidoEn`
and `origen` are those of the newest reading, and any bar that comes from an
older one says when in its own `medidoEn`. Added in 0.1.21; `esquema` stays 1.

### `apariencia` — which panel to draw

`basica` or `minimalista`, from `qm --apariencia=…` (saved in
`~/.config/quartermaster/config.json`). It is a rendering choice the CLI makes
once, like `frenaPrimero`: the GNOME indicator reads it to pick the view, and
any other renderer may ignore it. Missing or unknown values mean `basica`, so a
consumer that predates the field draws what it always drew. Added after 0.1.23;
`esquema` stays 1.

### `idioma` — which language to draw labels in

`es` or `en`: the language the phrases in this JSON came out in, already
resolved. In order: `--idioma=` or `QM_IDIOMA`, then the language saved with
`qm --fijar-idioma=` (in `~/.config/quartermaster/config.json`), then
`--idioma-defecto=` (what a panel asks for when the user chose nothing), then
Spanish. A renderer with labels of its own draws them in this language instead
of deciding by itself; waybar does. `esquema` stays 1.

### `vencida` — the number is from a window that already closed

`porcentaje` is always the last number actually read. `vencida` says that
reading predates `reinicia`, so it describes a window that has since rolled
over — the counter restarted and nobody has read it since.

This is not the same as "old". An old reading is a worse measurement of **the
same** window; a `vencida` one belongs to **a different** window. What the new
number is, we do not know: quota may have been spent since the reset. So
quartermaster does not invent a `0` — it keeps the last number and marks it.

A renderer must not present a `vencida` window as current. `preocupa` is always
`false` while `vencida` is `true`: holding a closed window's `critical` paints
the tray red and fires the "you are blocked" warning for something that ended.

> Measured 2026-09-13: a cached `weekly_all` at 96% and `weekly_scoped` at 100%,
> both `critical`, with a `resets_at` two hours earlier. One endpoint call
> returned 2% and 0%, both `normal`.

## Exit codes

| code | means |
|---|---|
| 0 | it answered |
| 2 | an option that does not exist |
| 3 | `--umbral=N` and some bar is above N% |

`qm --umbral` is meant for chaining, so code 3 is part of the contract too.

## What stays stable within `esquema: 1`

- Every field above keeps its meaning.
- New fields may appear. **Ignore what you do not know.**
- `frase` and `relevancia.porque` are prose for humans: read them, show them,
  do not parse them.
- **The prose is in Spanish by default, whatever the locale.** Since `qm`
  speaks English, every human string in the JSON (`frase`, `nombre`,
  `credencial`, `relevancia.porque`, `presupuesto.motivo`, `proyeccion.motivo`)
  follows the language only when one is asked for explicitly — `QM_IDIOMA=en`
  or `--idioma=en`. Without that it stays Spanish, because the four panels in
  this repo draw those strings next to Spanish labels of their own. The keys
  and the enum values (`estado`, `origen`, `clave`, `severidad`…) never change
  with the language. The same rule holds for `qm --mejor --json` and
  `qm --desglose --json` (`motivo`, `nota`, `consejos[].frase`, and
  `proyecto N` under `--redactado`).
- The order of `perfiles` is meaningful (see above). It was not before
  `frenaPrimero` existed; nothing may reorder it now.
- `--redactado` removes emails and home paths, and nothing else changes shape.

## What is deliberately not here

- Tokens, and anything derived from a token. `SECURITY.md` explains.
- Per-project or per-conversation breakdowns. `local.porModelo` is as fine
  as it gets here; `qm --desglose --json` (below) is a separate document that
  has them.

## If you write a consumer

`paquetes/waybar/qm-waybar` is ~100 lines and does exactly this: runs
`qm --json --breve`, reads `frena` and `sesion`, emits what its panel wants. It
is the shortest worked example, and it is in the repo.

Use `--breve` for anything that redraws on a timer: it skips transcripts, so it
costs milliseconds instead of a second.

## `qm --mejor --json` — a separate document

The ranking `qm --mejor` used. Exit code 0 with an `elegida`, 1 when nothing
could be compared (and then `elegida` is `null`).

```jsonc
{
  "esquema": 1,
  "elegida": {
    "perfil": ".claude-teams",
    "directorio": "/home/you/.claude-teams",
    "porDefecto": false,          // true: launch WITHOUT CLAUDE_CONFIG_DIR
    "nivel": "libre" | "desconocida" | "choca" | "llena",
    "libre": 94,                  // 100 - the binding bar; null when "desconocida"
    "frena": { "clave", "alcance", "nombre", "porcentaje", "reinicia" } | null,
    "sesion": 6,                  // the current session %, or null
    "credencial": "vigente" | "vencida",   // an expired ACCESS token is not excluded:
                                           // Claude Code renews it on start
    "medidoEn": "…"
  } | null,
  "orden": [ … ],                 // every comparable profile, best first
  "descartadas": [ { "perfil": ".claude-personal", "motivo": "sin sesión de Claude Code" } ]
}
```

`nivel` is the first sort key, in that order: room and no hurry, then a profile
whose every bar already reset (probably empty, not known), then one the
projection says hits 100% before its reset, then one at 100% (soonest reset
first). Ties break on room, then the emptier session, then the name.

## `qm --desglose --json` — a separate document

Not the same contract. It answers a different question — what spent the quota,
not how much is left — and it is meant for a weekly script, not a panel that
redraws. It carries its own `esquema` and an `informe` field so the two can
never be confused.

```jsonc
{
  "esquema": 1,
  "informe": "desglose",
  "version": "0.1.20",
  "generado": "2026-10-26T23:40:00.000Z",
  "ventanaDias": 7,                          // --dias
  "desde": "2026-10-19T23:40:00.000Z",
  "pesos": { "entrada": 1, "escrituraCache5m": 1.25, "escrituraCache1h": 2, "lecturaCache": 0.1, "salida": 5 },
  "nota": "Los pesos son el precio relativo …",  // prose: the weights are a proxy
  "umbrales": { "reconstruccion": 20000, "contextoGrande": 400000,
                "consejos": { "contextoGrande": 0.15, "pausas": 0.03, "subagenteCaro": 0.05, … } },
  "perfiles": [ … ]
}
```

Each entry of `perfiles`:

```jsonc
{
  "producto": "claude",              // "claude" | "codex"
  "perfil": ".claude-teams",
  "directorio": "/home/…/.claude-teams",   // "~/.claude-teams" with --redactado
  "informaEscrituras": true,         // false: no cache-write data, so `reconstrucciones` is all zeros by absence, not by measurement
  "separaSubagentes": true,          // false: everything is main thread by absence
  "lectura": { "archivos": 73, "ms": 937 },
  "requests": 7157,
  "costo": 281800000,                // weighted, in input-token equivalents
  "consejos": [{                     // what to do about it: at most 3, empty when nothing crosses a threshold
    "clave": "contexto-grande",      // "contexto-grande" | "pausas" | "subagente-caro" | "sesiones" | "salida"
    "parte": 0.1588,                 // share of `costo` the tip explains; sorted by it, descending
    "frase": "El 15,9% del costo salió de prompts de 400k o más …"   // the sentence the terminal prints
  }],
  "porClase":     [{ "clase": "lecturaCache", "tokens": 2.0e9, "costo": …, "parte": 0.718 }, …],
  "porContexto":  [{ "tramo": "400–700k", "desde": 400000, "hasta": 700000, "requests": …, "costo": …, "parte": … }, …],
  "contextoGrande": { "desde": 400000, "requests": …, "costo": …, "parte": 0.478, "parteRequests": 0.26 },
  "reconstrucciones": [{ "hueco": ">60m", "hilo": "principal", "requests": 43, "costo": …, "parte": 0.075 }, …],  // always 6 rows
  "reconstruccionesTotal": { "requests": …, "costo": …, "parte": … },
  "porAgente":    [{ "agente": null, … }, { "agente": "general-purpose", … }],   // null = main thread, first
  "subagentes":   { "requests": …, "costo": …, "parte": 0.231 },
  "porDia":       [{ "dia": "2026-10-20", … }],   // the machine's local day
  "proyectos":    [{ "proyecto": "/home/…/repo", … }],   // top 10 by cost
  "sesionesTotal": 57,               // sessions in the window; `sesiones` is only the top 10
  "sesiones": [{                     // top 10 by cost, subagents included
    "sesion": "…",                   // null with --redactado
    "proyecto": "/home/…/repo",      // "proyecto 1" with --redactado
    "requests": 541, "inicio": "…", "fin": "…", "duracionMin": 1932,
    "contextoMax": 772700, "contextoMediana": 341900, "compactaciones": 2,
    "costo": …, "costoSubagentes": …, "parte": 0.227, "parteSubagentes": 0.12
  }]
}
```

- **`parte` is always a fraction of that account's `costo`**, 0..1, rounded to
  four decimals. It is 0, never NaN, when the account spent nothing.
- **`costo` is not quota.** The weights are relative API prices, used as a
  proxy; no vendor publishes how a subscription weighs token classes. Compare
  `parte` within an account and week over week; do not read `costo` as a
  percentage of anything.
- A cache rebuild is a request that wrote more than `umbrales.reconstruccion`
  tokens of cache and is not the first request of its transcript; its `costo`
  is the cache-write part only. `hueco` is the idle time since the previous
  request of the same transcript: `>60m`, `5–60m`, or `sin hueco` (5 minutes or
  less).
- **`consejos`** are computed from the numbers in the same entry, and each
  `frase` states the number it rests on. A tip appears only when its number
  crosses its threshold (all thresholds travel in `umbrales.consejos`), so an
  empty list means "nothing stood out", not "not computed". `sesiones` needs at
  least `sesionesMin` sessions in the window: with three, "the top three took
  100 %" is arithmetic. There is no "use fewer subagents" tip on purpose: on
  the data this was calibrated on, a subagent request costs *less* than a
  main-thread one; `subagente-caro` only fires for an agent type that costs per
  request about as much as the main thread **and** has a cheaper, commonly
  used alternative. The `frase` uses the product's commands (`/clear` for
  Claude Code, `/new` for Codex) and, with `--redactado`, the redacted project.
- **`--redactado`** replaces every project directory with `proyecto N`
  (numbered by first appearance, most expensive first, and stable across
  accounts within one run) and sets `sesion` to null.
