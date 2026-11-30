import { useState, useEffect } from "react";
import ImportarSketchUp from "./ImportarSketchUp.jsx";

const API = "https://integral-backend-production.up.railway.app";

// Codartint reales de los accesorios "autofreno" (puerta y cajonera/correderas).
// Mismo criterio que useCocinaPlacard.js — NO buscar la palabra "autofreno"
// en el nombre, porque el de cajonera se llama "TELESCOPICA SOFT CLOSING...".
const CODARTINT_FRENO = ["EH35C0SCB", "EHCTSC500B"];
const tieneFreno = (accesorios, accesoriosDisponibles) =>
  (accesorios ?? []).some((nombre) => {
    const art = accesoriosDisponibles?.find((a) => a.articulo === nombre);
    return art && CODARTINT_FRENO.includes(String(art.codartint));
  });

// Determina el "tipo" del ítem para filtrar el popover de accesorios por
// la columna `aplicacion` del artículo (ver PresupuestoNuevo.jsx). Reglas,
// en orden — la primera que matchea gana:
//   - "ESQ": nombre empieza con "Esquinero Bajo" (prefijo, resto no
//     importa) Y el artículo es de proveedor "DANIEL ROQUE SRL" (fabricado
//     en casa, no comprado). El proveedor no viaja en `fila` — hay que
//     resolverlo aparte contra el catálogo, ver resolverProveedorItem.
//   - "CAJ" / "PTA": mismo criterio de siempre (cajonera/correderas vs.
//     puerta), por substring en cualquier parte del nombre.
//   - null: no matchea ninguno, no se filtra nada para ese ítem.
const tipoAccesorioParaItem = (fila, proveedor) => {
  const nombreart = String(fila?.nombreart ?? "").trim().toUpperCase();
  const articulo = String(fila?.articulo ?? "").trim().toUpperCase();
  const esEsquineroBajo =
    nombreart.startsWith("ESQUINERO BAJO") ||
    articulo.startsWith("ESQUINERO BAJO");
  if (esEsquineroBajo) {
    // Nunca cae al fallback CAJ/PTA de abajo: el nombre de estos muebles
    // suele terminar en "... 2 Pta" (cantidad de puertas del mueble, no
    // el tipo de accesorio), lo que hacía matchear el substring "PTA" por
    // error y mostraba accesorios de puerta/cajón en vez de ESQ. Si el
    // proveedor no matchea (comprado, no fabricado en casa), se devuelve
    // null en vez de arriesgar una clasificación falsa.
    return String(proveedor ?? "").trim().toUpperCase() === "DANIEL ROQUE SRL"
      ? "ESQ"
      : null;
  }
  const nombre = `${nombreart} ${articulo}`;
  if (nombre.includes("CAJ")) return "CAJ";
  if (nombre.includes("PTA")) return "PTA";
  return null;
};

const FILA_VACIA = {
  articulo: "",
  nombreart: "",
  cantidad: 1,
  precio: "",
  precios: [],
  margen: null,
  valor1: null,
  porcentaje1: null,
  valor2: null,
  porcentaje2: null,
  valor3: null,
  porcentaje3: null,
  area: null,
  accesorios: [],
  grupo: "",
  // Medidas + código de fórmula interno del artículo elegido — mismo
  // patrón que placardFila en PlacardSection.jsx. Antes no existían acá,
  // así que ítems de Cocina (Bajomesada/Alacena) se guardaban siempre sin
  // ancho/alto/codartint (se veían vacíos en la pestaña Presupuesto y
  // faltaban para el CSV de fórmulas de producción).
  ancho: null,
  alto: null,
  profundidad: null,
  codartint: null,
};

export default function TabCocina({
  // estado de items
  cocinaItems,
  setCocinaItems,
  // familia activa (elevada al padre para que el sync con presupuesto funcione)
  cocinaFamilia,
  setCocinaFamilia,
  // pedido de edición de un ítem puntual desde la pestaña Presupuesto
  cocinaItemAEditar,
  setCocinaItemAEditar,
  // líneas activas y precio (del encabezado)
  lineasActivas,
  listaPorcentaje,
  aplicarPorcentaje,
  // navegar a presupuesto
  onVerPresupuesto,
  // popover de precio
  abrirPrecioPopover,
  // authFetch para llamadas autenticadas
  authFetch,
  // grupos ya usados en el presupuesto (autocompletado)
  nombresGruposUsados = [],
  // freno: le pega el accesorio autofreno que corresponda (puerta/cajonera)
  aplicarFrenoATodosCocina,
  setFrenoItemCocina,
  // accesorios: lista de artículos "extra" (area='accesorio') por ítem
  accesoriosDisponibles,
  accesorioMenu,
  abrirAccesorioMenu,
  cerrarAccesorioMenu,
  toggleAccesorioItem,
  toggleAccesorioEnArray,
  confirmarAccesoriosItem,
  // recalcula precio (lista + %item + ajuste + accesorios) — se usa al agregar/editar
  recalcFila,
}) {
  // ── Estado local del tab ──────────────────────────────────
  const [cocinaEditIdx, setCocinaEditIdx] = useState(null);
  const [cocinaFila, setCocinaFila] = useState({ ...FILA_VACIA });
  const [cocinaSearch, setCocinaSearch] = useState("");
  const [cocinaSearchFocus, setCocinaSearchFocus] = useState(false);
  const [articulosFamilia, setArticulosFamilia] = useState([]);
  // Al editar una fila, el buscador arranca con el artículo actual; hasta que
  // el usuario no escriba, la lista muestra TODOS los artículos (si filtrara por
  // el nombre actual solo aparecería ese mismo artículo y no se podría cambiar).
  const [cocinaSearchTocada, setCocinaSearchTocada] = useState(false);
  // Artículos de las OTRAS familias de cocina/placard, para poder elegir
  // cualquier artículo codificado de Integral (ej. un despensero de otra familia).
  const [articulosOtrasFamilias, setArticulosOtrasFamilias] = useState([]);
  // Modal "Importar proyecto de SketchUp" (ver ImportarSketchUp.jsx)
  const [mostrarImportarSketchUp, setMostrarImportarSketchUp] = useState(false);

  // ── Fetch artículos cuando cambia la familia activa ───────
  // GENERAL: los artículos sin familia puntual ya vienen incluidos por el
  // backend en la MISMA respuesta de /articulos/por-familia (con su
  // precio ya completado para cada línea de esta familia, vía el
  // backfill de precioGenerico) — no hace falta pedirlos aparte acá.
  useEffect(() => {
    if (!cocinaFamilia) {
      setArticulosFamilia([]);
      return;
    }
    const familiaMap = {
      bajomesadas: "Bajomesada",
      alacenas: "Alacena",
    };
    const familiaBD = familiaMap[cocinaFamilia] ?? cocinaFamilia;
    authFetch(
      `${API}/articulos/por-familia?familia=${encodeURIComponent(familiaBD)}`,
    )
      .then((r) => r.json())
      .then((data) => setArticulosFamilia(Array.isArray(data) ? data : []))
      .catch(() => {});
    const otras = ["Bajomesada", "Alacena", "PLACARD"].filter((x) => x !== familiaBD);
    Promise.all(
      otras.map((fam) =>
        authFetch(`${API}/articulos/por-familia?familia=${encodeURIComponent(fam)}`)
          .then((r) => r.json())
          .then((data) => (Array.isArray(data) ? data.map((a) => ({ ...a, _familia: fam })) : []))
          .catch(() => []),
      ),
    ).then((listas) => setArticulosOtrasFamilias(listas.flat()));
  }, [cocinaFamilia]);

  // ── Helpers ───────────────────────────────────────────────
  const normalizar = (s) =>
    String(s ?? "")
      .toLowerCase()
      .trim()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");

  // Código del artículo en la línea activa (ej. 01DP4060), para mostrarlo y buscar por él
  const codigoArticulo = (a) => {
    const l = lineasActivas?.[0]?.linea;
    return (l != null && a?.codartintPorLinea?.[String(l)]) || a?.codartint || a?.CODARTINT || "";
  };
  const coincideBusqueda = (a, q) =>
    normalizar(a.articulo).includes(q) ||
    normalizar(a.codartint ?? a.CODARTINT ?? "").includes(q) ||
    Object.values(a.codartintPorLinea ?? {}).some((c) => normalizar(c).includes(q));
  // Busca en la familia actual y, si hay texto, también en las otras familias
  // (cocina y placard), así se puede elegir cualquier artículo codificado.
  // Mientras se edita una fila y no se escribió nada, se muestra la lista completa.
  const textoBusqueda = cocinaEditIdx !== null && !cocinaSearchTocada ? "" : cocinaSearch.trim();
  const productosFiltrados = (() => {
    const q = normalizar(textoBusqueda);
    const propios = articulosFamilia.filter((a) => !q || coincideBusqueda(a, q));
    const nombres = new Set(propios.map((a) => a.articulo));
    const otros = q
      ? articulosOtrasFamilias.filter((a) => !nombres.has(a.articulo) && coincideBusqueda(a, q))
      : [];
    return [...propios, ...otros].slice(0, 80);
  })();

  // Para ítems ya guardados sin `area` (guardados antes de que se
  // empezara a persistir esa columna): busca el área del artículo por
  // nombre en articulosFamilia (ya cargada para la familia actual), para
  // poder calcular el precio del accesorio al toque, sin depender de un
  // guardado/recarga previo.
  const resolverAreaItem = (fila) => {
    if (fila.area != null) return fila.area;
    // Prioridad 1: codartint. Es estable aunque el nombre del artículo se
    // haya editado en el catálogo después de guardado el presupuesto (ej.
    // "...2 Pta" -> "...2 Ptas"), a diferencia del match por nombre exacto
    // de abajo, que rompe con cualquier diferencia de un carácter.
    // fila.nombreart es el nombre REAL del catálogo (columna "Articulo" en
    // la tabla); fila.articulo es el nombre que quedó guardado como
    // display y puede diferir (ej. otra medida del mismo modelo). Por eso
    // se prioriza nombreart en el match por nombre — comparar solo por
    // fila.articulo hacía fallar el matching en varios ítems ya guardados.
    const matchPorCodigo = fila.codartint
      ? articulosFamilia.find(
          (a) =>
            String(a.codartint ?? a.CODARTINT ?? "") === String(fila.codartint),
        )
      : null;
    const match =
      matchPorCodigo ??
      articulosFamilia.find(
        (a) => a.articulo === fila.nombreart || a.articulo === fila.articulo,
      );
    return match ? (match.area ?? match.AREA ?? null) : null;
  };

  // Mismo patrón que resolverAreaItem, para saber el proveedor del artículo
  // aunque `fila` no lo traiga (no viaja en el ítem del presupuesto, solo
  // en el catálogo). Se usa para clasificar el ítem como "ESQ" en
  // tipoAccesorioParaItem (ver arriba del archivo).
  const resolverProveedorItem = (fila) => {
    // Mismo criterio que resolverAreaItem: codartint primero (estable),
    // nombre exacto como fallback. Antes matcheaba solo por nombre, así
    // que un artículo renombrado en el catálogo (ej. "...2 Pta" ->
    // "...2 Ptas") dejaba esto en null, y como tipoAccesorioParaItem exige
    // proveedor === "DANIEL ROQUE SRL" para clasificar un Esquinero Bajo
    // como "ESQ", el popover de accesorios quedaba sin filtrar.
    const matchPorCodigo = fila.codartint
      ? articulosFamilia.find(
          (a) =>
            String(a.codartint ?? a.CODARTINT ?? "") === String(fila.codartint),
        )
      : null;
    const match =
      matchPorCodigo ??
      articulosFamilia.find(
        (a) => a.articulo === fila.nombreart || a.articulo === fila.articulo,
      );
    return match ? (match.proveedor ?? match.PROVEEDOR ?? null) : null;
  };

  // Arma preciosBase para un artículo del catálogo según las líneas activas.
  // Si el artículo no trae precio para alguna línea (p.precios no la tiene o
  // viene en 0), lo avisa en consola: ese ítem va a quedar en $0.
  // TEMPORAL — diagnóstico.
  const resolverPreciosBaseArticulo = (p) => {
    const preciosBase = lineasActivas.map((l) => ({
      linea: l.linea,
      precioBase: p.precios?.[String(l.linea)] ?? "",
    }));
    const faltantes = preciosBase.filter((pb) => !(parseFloat(pb.precioBase) > 0));
    if (faltantes.length > 0) {
      console.warn("[DIAG alta sin precio]", {
        familia: cocinaFamilia,
        articulo: p.articulo,
        nombreart: p.nombreart ?? p.NOMBREART ?? null,
        lineasSinPrecio: faltantes.map((f) => f.linea),
        lineasConPrecio: Object.keys(p.precios ?? {}),
      });
    }
    return preciosBase;
  };

  const resetFila = () => {
    // Conserva el grupo elegido para que el usuario pueda agregar varios
    // artículos seguidos al mismo grupo sin tener que retipearlo.
    setCocinaFila((f) => ({ ...FILA_VACIA, grupo: f.grupo ?? "" }));
    setCocinaSearch("");
    setCocinaSearchTocada(false);
  };

  const cocinaAgregarFila = () => {
    if (!cocinaFila.articulo.trim()) return;
    setCocinaItems((prev) => ({
      ...prev,
      [cocinaFamilia]: [
        ...prev[cocinaFamilia],
        recalcFila ? recalcFila({ ...cocinaFila }) : { ...cocinaFila },
      ],
    }));
    resetFila();
  };

  const cocinaEliminarFila = (idx) => {
    setCocinaItems((prev) => ({
      ...prev,
      [cocinaFamilia]: prev[cocinaFamilia].filter((_, i) => i !== idx),
    }));
  };

  const cocinaGuardarEdit = (idx) => {
    setCocinaItems((prev) => ({
      ...prev,
      [cocinaFamilia]: prev[cocinaFamilia].map((r, i) =>
        i === idx
          ? recalcFila
            ? recalcFila({ ...cocinaFila })
            : { ...cocinaFila }
          : r,
      ),
    }));
    setCocinaEditIdx(null);
    resetFila();
  };

  const cocinaIniciarEdit = (idx) => {
    const fila = cocinaItems[cocinaFamilia][idx];
    setCocinaFila({ ...fila });
    setCocinaSearch(fila.articulo);
    setCocinaSearchTocada(false);
    setCocinaEditIdx(idx);
  };

  // Pedido de edición llegado desde la pestaña Presupuesto (ver
  // editarItemCocinaDesdePresupuesto en PresupuestoNuevo.jsx). El padre ya
  // hizo setCocinaFamilia(familia) en el mismo click, así que para cuando
  // este efecto corre cocinaFamilia ya está actualizada.
  useEffect(() => {
    if (!cocinaItemAEditar) return;
    const { familia, idx } = cocinaItemAEditar;
    if (familia !== cocinaFamilia) return;
    const fila = cocinaItems[familia]?.[idx];
    if (fila) {
      setCocinaFila({ ...fila });
      setCocinaSearch(fila.articulo);
      setCocinaSearchTocada(false);
      setCocinaEditIdx(idx);
    }
    setCocinaItemAEditar(null);
  }, [cocinaItemAEditar, cocinaFamilia, cocinaItems]);

  const cocina_total = (familia) =>
    cocinaItems[familia]?.reduce(
      (s, r) => s + (parseFloat(r.precio) || 0) * (parseFloat(r.cantidad) || 0),
      0,
    ) ?? 0;

  const volverAFamilias = () => {
    setCocinaFamilia(null);
    setCocinaEditIdx(null);
    resetFila();
  };

  // ── Freno general (toda la sección Cocina) ────────────────
  const hayItemsCocina =
    cocinaItems.bajomesadas.length > 0 || cocinaItems.alacenas.length > 0;

  // ── Render: selector de familia ───────────────────────────
  if (!cocinaFamilia) {
    return (
      <div>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            marginBottom: 20,
            padding: "12px 16px",
            background: "#f5f9fc",
            border: "1px solid #c8dae8",
            borderRadius: 3,
          }}
        >
          <button
            onClick={() => setMostrarImportarSketchUp(true)}
            title="Carga el .json exportado desde SketchUp (Extensiones → Integral → Exportar proyecto a JSON) y agrega los muebles a Bajomesada / Alacena."
            style={{
              padding: "7px 18px",
              background: "#0a5c3a",
              color: "#fff",
              border: "none",
              borderRadius: 2,
              fontFamily: "'Space Mono',monospace",
              fontSize: 12,
              cursor: "pointer",
            }}
          >
            📥 Importar de SketchUp
          </button>
          {hayItemsCocina && (
            <button
              onClick={() => aplicarFrenoATodosCocina?.()}
              title="Le pega el accesorio de freno que corresponda (puerta o cajonera) a cada ítem de Bajomesada y Alacena, según su nombre. No afecta a Placard."
              style={{
                padding: "7px 18px",
                background: "#0a3a5c",
                color: "#fff",
                border: "none",
                borderRadius: 2,
                fontFamily: "'Space Mono',monospace",
                fontSize: 12,
                cursor: "pointer",
              }}
            >
              🛑 Aplicar freno a toda la Cocina
            </button>
          )}
        </div>
        {mostrarImportarSketchUp && (
          <ImportarSketchUp
            authFetch={authFetch}
            lineasActivas={lineasActivas}
            aplicarPorcentaje={aplicarPorcentaje}
            recalcFila={recalcFila}
            setCocinaItems={setCocinaItems}
            onClose={() => setMostrarImportarSketchUp(false)}
          />
        )}
        <div
          style={{
            fontSize: 11,
            color: "#6699bb",
            letterSpacing: "0.1em",
            textTransform: "uppercase",
            marginBottom: 16,
          }}
        >
          Seleccionar familia
        </div>
        <div style={{ display: "flex", gap: 16 }}>
          {[
            {
              key: "bajomesadas",
              icon: "🪵",
              label: "Bajomesada",
              count: cocinaItems.bajomesadas.length,
            },
            {
              key: "alacenas",
              icon: "🗄️",
              label: "Alacena",
              count: cocinaItems.alacenas.length,
            },
          ].map(({ key, icon, label, count }) => (
            <button
              key={key}
              onClick={() => {
                setCocinaFamilia(key);
                setCocinaEditIdx(null);
                resetFila();
              }}
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: 8,
                padding: "28px 40px",
                background: "#fff",
                border: "1px solid #b8cfe0",
                borderRadius: 4,
                fontFamily: "'Space Mono', monospace",
                cursor: "pointer",
                minWidth: 160,
                transition: "all 0.12s",
              }}
              onMouseOver={(e) => {
                e.currentTarget.style.background = "#ddeefa";
                e.currentTarget.style.borderColor = "#4a90c8";
              }}
              onMouseOut={(e) => {
                e.currentTarget.style.background = "#fff";
                e.currentTarget.style.borderColor = "#b8cfe0";
              }}
            >
              <span style={{ fontSize: 36 }}>{icon}</span>
              <span
                style={{ fontSize: 13, fontWeight: 700, color: "#0a3a5c" }}
              >
                {label}
              </span>
              {count > 0 && (
                <span
                  style={{
                    fontSize: 11,
                    color: "#4a90c8",
                    background: "#e0f0fc",
                    borderRadius: 10,
                    padding: "2px 10px",
                  }}
                >
                  {count} artículo{count !== 1 ? "s" : ""}
                </span>
              )}
            </button>
          ))}
        </div>

        {/* Resumen rápido si hay items */}
        {(cocinaItems.bajomesadas.length > 0 ||
          cocinaItems.alacenas.length > 0) && (
          <div
            style={{
              marginTop: 24,
              fontSize: 12,
              color: "#0a3a5c",
              borderTop: "1px solid #dde6ef",
              paddingTop: 16,
              display: "flex",
              gap: 32,
            }}
          >
            <span>
              Bajomesada:{" "}
              <strong>
                $
                {cocina_total("bajomesadas").toLocaleString("es-AR", {
                  minimumFractionDigits: 2,
                })}
              </strong>
            </span>
            <span>
              Alacena:{" "}
              <strong>
                $
                {cocina_total("alacenas").toLocaleString("es-AR", {
                  minimumFractionDigits: 2,
                })}
              </strong>
            </span>
            <span style={{ color: "#0a5c3a" }}>
              Total cocina:{" "}
              <strong>
                $
                {(
                  cocina_total("bajomesadas") + cocina_total("alacenas")
                ).toLocaleString("es-AR", { minimumFractionDigits: 2 })}
              </strong>
            </span>
          </div>
        )}
      </div>
    );
  }

  // ── Render: detalle de familia ────────────────────────────
  return (
    <div>
      {/* Encabezado familia */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 12,
          marginBottom: 20,
        }}
      >
        <button
          onClick={volverAFamilias}
          style={{
            padding: "4px 14px",
            background: "#fff",
            border: "1px solid #b8cfe0",
            borderRadius: 2,
            fontFamily: "'Space Mono',monospace",
            fontSize: 12,
            cursor: "pointer",
            color: "#0a3a5c",
          }}
        >
          ← Familias
        </button>
        <span
          style={{
            fontFamily: "'Space Mono',monospace",
            fontWeight: 700,
            fontSize: 14,
            color: "#0a3a5c",
            textTransform: "uppercase",
            letterSpacing: "0.06em",
          }}
        >
          {cocinaFamilia === "bajomesadas" ? "🪵 Bajomesada" : "🗄️ Alacena"}
        </span>
        <button
          onClick={onVerPresupuesto}
          style={{
            marginLeft: "auto",
            padding: "5px 16px",
            background: "#0a5c3a",
            color: "#fff",
            border: "none",
            borderRadius: 2,
            fontFamily: "'Space Mono',monospace",
            fontSize: 12,
            cursor: "pointer",
            display: "flex",
            alignItems: "center",
            gap: 6,
          }}
          title="Ver presupuesto completo"
        >
          📋 Ver Presupuesto
        </button>
      </div>

      {/* Tabla de artículos cargados */}
      {cocinaItems[cocinaFamilia].length > 0 && (
        <table
          style={{
            width: "100%",
            borderCollapse: "collapse",
            marginBottom: 20,
            fontFamily: "'Space Mono',monospace",
            fontSize: 12,
          }}
        >
          <thead>
            <tr style={{ background: "#e8f0f7", color: "#0a3a5c" }}>
              <th
                style={{
                  padding: "8px 12px",
                  textAlign: "left",
                  border: "1px solid #c8dae8",
                  fontWeight: 700,
                }}
              >
                Producto
              </th>
              <th
                style={{
                  padding: "8px 12px",
                  textAlign: "left",
                  border: "1px solid #c8dae8",
                  fontWeight: 700,
                }}
              >
                Artículo
              </th>
              <th
                style={{
                  padding: "8px 12px",
                  textAlign: "center",
                  border: "1px solid #c8dae8",
                  fontWeight: 700,
                  width: 80,
                }}
              >
                Cant.
              </th>
              <th
                style={{
                  padding: "8px 12px",
                  textAlign: "center",
                  border: "1px solid #c8dae8",
                  fontWeight: 700,
                  width: 70,
                }}
              >
                Ancho
              </th>
              <th
                style={{
                  padding: "8px 12px",
                  textAlign: "center",
                  border: "1px solid #c8dae8",
                  fontWeight: 700,
                  width: 70,
                }}
              >
                Alto
              </th>
              <th
                style={{
                  padding: "8px 12px",
                  textAlign: "center",
                  border: "1px solid #c8dae8",
                  fontWeight: 700,
                  width: 70,
                }}
              >
                Prof.
              </th>
              <th
                style={{
                  padding: "8px 12px",
                  textAlign: "center",
                  border: "1px solid #c8dae8",
                  fontWeight: 700,
                  width: 90,
                }}
              >
                Accesorios
              </th>
              {lineasActivas.length > 0 ? (
                lineasActivas.map((l) => (
                  <th
                    key={l.linea}
                    style={{
                      padding: "8px 12px",
                      textAlign: "right",
                      border: "1px solid #c8dae8",
                      fontWeight: 700,
                      width: 120,
                    }}
                  >
                    Línea {l.linea}
                  </th>
                ))
              ) : (
                <th
                  style={{
                    padding: "8px 12px",
                    textAlign: "right",
                    border: "1px solid #c8dae8",
                    fontWeight: 700,
                    width: 130,
                  }}
                >
                  Precio unit.
                </th>
              )}
              <th
                style={{
                  padding: "8px 12px",
                  textAlign: "right",
                  border: "1px solid #c8dae8",
                  fontWeight: 700,
                  width: 130,
                }}
              >
                Subtotal
              </th>
              <th
                style={{
                  padding: "8px 6px",
                  border: "1px solid #c8dae8",
                  width: 70,
                }}
              ></th>
            </tr>
          </thead>
          <tbody>
            {cocinaItems[cocinaFamilia].map((fila, idx) =>
              cocinaEditIdx === idx ? (
                /* fila en edición inline */
                <tr key={idx} style={{ background: "#fffbe6" }}>
                  <td
                    style={{ padding: "6px 8px", border: "1px solid #c8dae8" }}
                  >
                    <input
                      value={cocinaFila.nombreart ?? ""}
                      onChange={(e) =>
                        setCocinaFila((f) => ({
                          ...f,
                          nombreart: e.target.value,
                        }))
                      }
                      style={{
                        width: "100%",
                        fontFamily: "'Space Mono',monospace",
                        fontSize: 12,
                        border: "1px solid #7aaac8",
                        padding: "4px 8px",
                        borderRadius: 2,
                      }}
                    />
                  </td>
                  <td
                    style={{
                      padding: "6px 8px",
                      border: "1px solid #c8dae8",
                      position: "relative",
                    }}
                  >
                    <input
                      value={cocinaSearch}
                      onChange={(e) => {
                        setCocinaSearch(e.target.value);
                        setCocinaSearchTocada(true);
                        setCocinaFila((f) => ({
                          ...f,
                          articulo: e.target.value,
                          precio: "",
                        }));
                      }}
                      onFocus={(e) => {
                        setCocinaSearchFocus(true);
                        e.target.select();
                      }}
                      onBlur={() =>
                        setTimeout(() => setCocinaSearchFocus(false), 150)
                      }
                      style={{
                        width: "100%",
                        fontFamily: "'Space Mono',monospace",
                        fontSize: 12,
                        border: "1px solid #7aaac8",
                        padding: "4px 8px",
                        borderRadius: 2,
                      }}
                    />
                    {cocinaSearch.length >= 0 &&
                      productosFiltrados.length > 0 &&
                      cocinaSearchFocus && (
                        <div
                          style={{
                            position: "absolute",
                            top: "100%",
                            left: 0,
                            right: 0,
                            background: "#fff",
                            border: "1px solid #b8cfe0",
                            zIndex: 50,
                            boxShadow: "0 4px 12px #0002",
                            minWidth: 480,
                            maxHeight: 320,
                            overflowY: "auto",
                          }}
                        >
                          {productosFiltrados.map((p, pi) => {
                            const base = p.articulo;
                            return (
                              <div
                                key={pi}
                                onClick={() => {
                                  const preciosBase = resolverPreciosBaseArticulo(p);
                                  const precios = preciosBase.map((pb) => ({
                                    linea: pb.linea,
                                    precioBase: pb.precioBase,
                                    precio: aplicarPorcentaje(pb.precioBase),
                                  }));
                                  const precioBaseUsar =
                                    preciosBase[0]?.precioBase ?? "";
                                  const precioUsar = precios[0]?.precio ?? "";
                                  const nombreart =
                                    p.nombreart ?? p.NOMBREART ?? base;
                                  // Área del artículo (columna AREA en la
                                  // tabla articulos): se usa como cantidad
                                  // (cantacc) del accesorio de freno al
                                  // guardar y para calcular el cargo por
                                  // accesorios en recalcFila.
                                  const area = p.area ?? p.AREA ?? null;
                                  // Medidas + código de fórmula interno del
                                  // catálogo, mismo patrón que
                                  // PlacardSection.jsx — punto de partida;
                                  // no hay input para editarlos a mano en
                                  // Cocina (a diferencia de Placard), así
                                  // que quedan tal cual vienen del artículo.
                                  const codartint =
                                    p.codartint ?? p.CODARTINT ?? null;
                                  const anchoCatalogo =
                                    p.ancho ?? p.ANCHO ?? null;
                                  const altoCatalogo =
                                    p.alto ?? p.ALTO ?? null;
                                  // Profundidad: mismo patrón que ancho/alto
                                  // — viene del catálogo, en caso de tener
                                  // valor cargado (si no, queda null y el
                                  // backend usa su propio respaldo).
                                  const profundidadCatalogo =
                                    p.profundidad ?? p.PROFUNDIDAD ?? null;
                                  // codartint/ancho/alto reales por línea
                                  // (backend agrupa varias líneas —Nº 0..22—
                                  // bajo un mismo artículo; cada una tiene su
                                  // propio codartint/ancho/alto). Igual que el
                                  // precio ya se resuelve con lineasActivas[0]
                                  // (precioUsar arriba), acá se resuelve el
                                  // código/medidas contra esa MISMA línea —
                                  // antes quedaba fijo al valor "pisado" que
                                  // manda el backend (la última fila que
                                  // procesa su forEach, sin relación con la
                                  // línea realmente activa en el presupuesto).
                                  const lineaActiva = lineasActivas[0]?.linea;
                                  const codartintResuelto =
                                    p.codartintPorLinea?.[String(lineaActiva)] ??
                                    codartint;
                                  const anchoResuelto =
                                    p.anchoPorLinea?.[String(lineaActiva)] ??
                                    anchoCatalogo;
                                  const altoResuelto =
                                    p.altoPorLinea?.[String(lineaActiva)] ??
                                    altoCatalogo;
                                  const profundidadResuelta =
                                    p.profundidadPorLinea?.[String(lineaActiva)] ??
                                    profundidadCatalogo;
                                  setCocinaFila((f) => ({
                                    ...f,
                                    articulo: base,
                                    nombreart,
                                    precio: String(precioUsar),
                                    precioBase: String(precioBaseUsar),
                                    precios,
                                    preciosBase,
                                    area,
                                    codartint: codartintResuelto,
                                    ancho: anchoResuelto,
                                    alto: altoResuelto,
                                    profundidad: profundidadResuelta,
                                  }));
                                  setCocinaSearch(base);
                                }}
                                style={{
                                  padding: "7px 12px",
                                  cursor: "pointer",
                                  fontSize: 12,
                                  borderBottom: "1px solid #eef2f6",
                                }}
                                onMouseOver={(e) =>
                                  (e.currentTarget.style.background = "#ddeefa")
                                }
                                onMouseOut={(e) =>
                                  (e.currentTarget.style.background = "#fff")
                                }
                              >
                                <span
                                  style={{ color: "#0a3a5c", fontWeight: 600 }}
                                >
                                  {base}
                                </span>
                                {codigoArticulo(p) && (
                                  <span style={{ marginLeft: 10, color: "#6699bb", fontSize: 11 }}>{codigoArticulo(p)}</span>
                                )}
                                {p._familia && (
                                  <span style={{ marginLeft: 8, color: "#b07a00", fontSize: 10 }}>({p._familia})</span>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                  </td>
                  <td
                    style={{ padding: "6px 8px", border: "1px solid #c8dae8" }}
                  >
                    <input
                      type="number"
                      min="1"
                      value={cocinaFila.cantidad}
                      onChange={(e) =>
                        setCocinaFila((f) => ({
                          ...f,
                          cantidad: e.target.value,
                        }))
                      }
                      style={{
                        width: "100%",
                        textAlign: "center",
                        fontFamily: "'Space Mono',monospace",
                        fontSize: 12,
                        border: "1px solid #7aaac8",
                        padding: "4px 4px",
                        borderRadius: 2,
                      }}
                    />
                  </td>
                  <td
                    style={{ padding: "6px 8px", border: "1px solid #c8dae8" }}
                  >
                    <input
                      type="number"
                      min="0"
                      value={cocinaFila.ancho ?? ""}
                      onChange={(e) =>
                        setCocinaFila((f) => ({
                          ...f,
                          ancho: e.target.value,
                        }))
                      }
                      style={{
                        width: "100%",
                        textAlign: "center",
                        fontFamily: "'Space Mono',monospace",
                        fontSize: 12,
                        border: "1px solid #7aaac8",
                        padding: "4px 4px",
                        borderRadius: 2,
                      }}
                    />
                  </td>
                  <td
                    style={{ padding: "6px 8px", border: "1px solid #c8dae8" }}
                  >
                    <input
                      type="number"
                      min="0"
                      value={cocinaFila.alto ?? ""}
                      onChange={(e) =>
                        setCocinaFila((f) => ({
                          ...f,
                          alto: e.target.value,
                        }))
                      }
                      style={{
                        width: "100%",
                        textAlign: "center",
                        fontFamily: "'Space Mono',monospace",
                        fontSize: 12,
                        border: "1px solid #7aaac8",
                        padding: "4px 4px",
                        borderRadius: 2,
                      }}
                    />
                  </td>
                  <td
                    style={{ padding: "6px 8px", border: "1px solid #c8dae8" }}
                  >
                    <input
                      type="number"
                      min="0"
                      value={cocinaFila.profundidad ?? ""}
                      onChange={(e) =>
                        setCocinaFila((f) => ({
                          ...f,
                          profundidad: e.target.value,
                        }))
                      }
                      style={{
                        width: "100%",
                        textAlign: "center",
                        fontFamily: "'Space Mono',monospace",
                        fontSize: 12,
                        border: "1px solid #7aaac8",
                        padding: "4px 4px",
                        borderRadius: 2,
                      }}
                    />
                  </td>
                  <td
                    style={{
                      padding: "6px 8px",
                      border: "1px solid #c8dae8",
                      textAlign: "center",
                    }}
                  >
                    {/* Antes este botón (en modo edición) tocaba solo el
                        draft `cocinaFila` — local, se volcaba a cocinaItems
                        recién al pinchar "Confirmar edición". Si el usuario
                        tildaba un accesorio acá y guardaba el presupuesto
                        (botón global "Guardar") sin confirmar la edición
                        primero, el cambio se veía en pantalla pero nunca
                        llegaba a cocinaItems/presupuestoItems: BUG
                        reportado. Ahora el toggle escribe DOBLE: directo en
                        cocinaItems (vía toggleAccesorioItem/confirmarAcceso
                        riosItem, igual que la fila de vista, para que
                        persista ya mismo aunque no se confirme la edición)
                        y también en cocinaFila (para que si el usuario SÍ
                        confirma la edición después, `cocinaGuardarEdit` —
                        que reemplaza la fila entera por `{...cocinaFila}` —
                        no pise el accesorio recién tildado con el valor
                        viejo del draft). */}
                    <button
                      type="button"
                      onClick={(e) =>
                        abrirAccesorioMenu?.(
                          fila.accesorios ?? [],
                          (nombre) => {
                            toggleAccesorioItem?.(
                              "cocina",
                              cocinaFamilia,
                              idx,
                              nombre,
                              resolverAreaItem(fila),
                            );
                            setCocinaFila((f) => ({
                              ...f,
                              accesorios: toggleAccesorioEnArray(
                                f.accesorios,
                                nombre,
                              ),
                            }));
                          },
                          () => {
                            confirmarAccesoriosItem?.(
                              "cocina",
                              cocinaFamilia,
                              idx,
                              resolverAreaItem(fila),
                            );
                            setCocinaFila((f) =>
                              recalcFila ? recalcFila(f) : f,
                            );
                          },
                          e,
                          tipoAccesorioParaItem(fila, resolverProveedorItem(fila)),
                        )
                      }
                      title={
                        fila._accesoriosSinResolver
                          ? "⚠️ Este ítem tiene un accesorio guardado en la base que no se pudo encontrar en el catálogo (código huérfano o catálogo sin cargar todavía). El precio y/o la lista mostrada pueden estar incompletos — revisar antes de confiar en este total."
                          : "Agregar/quitar accesorios (autofreno, led, etc)"
                      }
                      style={{
                        padding: "4px 8px",
                        background: fila._accesoriosSinResolver
                          ? "#b03a2e"
                          : fila.accesorios?.length
                            ? "#0a5c3a"
                            : "#fff",
                        color:
                          fila._accesoriosSinResolver || fila.accesorios?.length
                            ? "#fff"
                            : "#0a3a5c",
                        border: fila._accesoriosSinResolver
                          ? "1px solid #7a2015"
                          : "1px solid #7aaac8",
                        borderRadius: 2,
                        fontFamily: "'Space Mono',monospace",
                        fontSize: 11,
                        cursor: "pointer",
                      }}
                    >
                      {fila._accesoriosSinResolver ? "⚠️ " : "🔧 "}
                      {fila.accesorios?.length ?? 0}
                    </button>
                  </td>
                  {lineasActivas.length > 0 ? (
                    lineasActivas.map((l, li) => (
                      <td
                        key={l.linea}
                        style={{
                          padding: "6px 8px",
                          border: "1px solid #c8dae8",
                        }}
                      >
                        <input
                          type="number"
                          min="0"
                          value={cocinaFila.precios?.[li]?.precio ?? ""}
                          onChange={(e) =>
                            setCocinaFila((f) => {
                              const precios = [
                                ...(f.precios?.length
                                  ? f.precios
                                  : lineasActivas.map((la) => ({
                                      linea: la.linea,
                                      precio: "",
                                    }))),
                              ];
                              precios[li] = {
                                ...precios[li],
                                precio: e.target.value,
                              };
                              return {
                                ...f,
                                precio: precios[0]?.precio ?? "",
                                precios,
                              };
                            })
                          }
                          style={{
                            width: "100%",
                            textAlign: "right",
                            fontFamily: "'Space Mono',monospace",
                            fontSize: 12,
                            border: "1px solid #7aaac8",
                            padding: "4px 8px",
                            borderRadius: 2,
                          }}
                        />
                      </td>
                    ))
                  ) : (
                    <td
                      style={{
                        padding: "6px 8px",
                        border: "1px solid #c8dae8",
                      }}
                    >
                      <input
                        type="number"
                        min="0"
                        value={cocinaFila.precio}
                        onChange={(e) =>
                          setCocinaFila((f) => ({
                            ...f,
                            precio: e.target.value,
                          }))
                        }
                        style={{
                          width: "100%",
                          textAlign: "right",
                          fontFamily: "'Space Mono',monospace",
                          fontSize: 12,
                          border: "1px solid #7aaac8",
                          padding: "4px 8px",
                          borderRadius: 2,
                        }}
                      />
                    </td>
                  )}
                  <td
                    style={{
                      padding: "6px 8px",
                      border: "1px solid #c8dae8",
                      textAlign: "right",
                      color: "#0a5c3a",
                      fontWeight: 700,
                    }}
                  >
                    $
                    {(
                      (parseFloat(cocinaFila.precio) || 0) *
                      (parseFloat(cocinaFila.cantidad) || 0)
                    ).toLocaleString("es-AR", { minimumFractionDigits: 2 })}
                  </td>
                  <td
                    style={{
                      padding: "6px 4px",
                      border: "1px solid #c8dae8",
                      textAlign: "center",
                    }}
                  >
                    <button
                      onClick={() => cocinaGuardarEdit(idx)}
                      title="Guardar"
                      style={{
                        background: "#0a5c3a",
                        color: "#fff",
                        border: "none",
                        borderRadius: 2,
                        padding: "3px 8px",
                        cursor: "pointer",
                        fontSize: 13,
                        marginRight: 2,
                      }}
                    >
                      ✓
                    </button>
                    <button
                      onClick={() => {
                        setCocinaEditIdx(null);
                        resetFila();
                      }}
                      title="Cancelar"
                      style={{
                        background: "#c0392b",
                        color: "#fff",
                        border: "none",
                        borderRadius: 2,
                        padding: "3px 8px",
                        cursor: "pointer",
                        fontSize: 13,
                      }}
                    >
                      ✕
                    </button>
                  </td>
                </tr>
              ) : (
                /* fila normal (vista) */
                <tr
                  key={idx}
                  style={{
                    background: idx % 2 === 0 ? "#fff" : "#f5f9fc",
                  }}
                >
                  <td
                    style={{
                      padding: "8px 12px",
                      border: "1px solid #c8dae8",
                      color: "#334155",
                      fontSize: 11,
                    }}
                  >
                    {fila.nombreart}
                    {tieneFreno(fila.accesorios, accesoriosDisponibles) && (
                      <span
                        style={{
                          marginLeft: 6,
                          fontSize: 10,
                          fontWeight: 700,
                          color: "#0a5c3a",
                        }}
                      >
                        c/freno
                      </span>
                    )}
                    {fila.grupo && fila.grupo.trim() && (
                      <div
                        style={{
                          marginTop: 2,
                          fontSize: 9,
                          color: "#2277bb",
                          background: "#e0f0fc",
                          borderRadius: 3,
                          padding: "1px 5px",
                          display: "inline-block",
                        }}
                      >
                        🗂️ {fila.grupo}
                      </div>
                    )}
                  </td>
                  <td
                    style={{ padding: "8px 12px", border: "1px solid #c8dae8" }}
                  >
                    {fila.articulo}
                    {fila.accesorios?.length > 0 &&
                      fila.accesorios.map((nombre) => {
                        const art = accesoriosDisponibles.find(
                          (a) => a.articulo === nombre,
                        );
                        const precioUn = parseFloat(art?.precio) || 0;
                        const areaItem = resolverAreaItem(fila);
                        // Si el accesorio tiene linea=1 en SQL, se aplica
                        // una sola vez por unidad del ítem (área fija en 1),
                        // sin importar el área del producto — mismo criterio
                        // que totalAccesorios en useCocinaPlacard.js.
                        const lineaAcc = Number(art?.linea ?? art?.LINEA ?? 0);
                        const area =
                          lineaAcc === 1 ? 1 : parseFloat(areaItem) || 1;
                        // Cantidad total de juegos/bisagras a mostrar: el
                        // "área" del artículo es cuántos corresponden a UNA
                        // unidad de este ítem (ej: cajonera de 2 caj. ->
                        // area=2), así que hay que multiplicarla por
                        // fila.cantidad (columna "Cant." — unidades iguales
                        // en este renglón) para que el badge muestre el
                        // total real a comprar/cortar, no solo el de una
                        // unidad.
                        const cantidadFila = parseFloat(fila.cantidad) || 1;
                        const cantAccTotal = area * cantidadFila;
                        // El $ mostrado junto al badge tiene que reflejar el
                        // MISMO total que "cant" (cantAccTotal), no solo el
                        // costo de una unidad — si no, "cant: 6 · +$X" se ve
                        // como si $X fueran 6 juegos cuando en realidad eran
                        // el costo de 2 (1 sola unidad). Este total es solo
                        // informativo para este badge: el precio por unidad
                        // real (usado en Línea 1/Subtotal) sigue viviendo en
                        // recalcFila (useCocinaPlacard.js) sin cambios, y no
                        // se toca acá.
                        const total = precioUn * cantAccTotal;
                        return (
                          <div
                            key={nombre}
                            style={{
                              fontSize: 11,
                              color: "#6699bb",
                              marginTop: 2,
                            }}
                          >
                            🔧 {nombre} — cant: {lineaAcc === 1 || areaItem != null ? cantAccTotal : "-"} · +
                            {total.toLocaleString("es-AR", {
                              style: "currency",
                              currency: "ARS",
                            })}
                          </div>
                        );
                      })}
                  </td>
                  <td
                    style={{
                      padding: "8px 12px",
                      border: "1px solid #c8dae8",
                      textAlign: "center",
                    }}
                  >
                    {fila.cantidad}
                  </td>
                  <td
                    style={{
                      padding: "8px 12px",
                      border: "1px solid #c8dae8",
                      textAlign: "center",
                      color: "#334155",
                    }}
                  >
                    {fila.ancho || "—"}
                  </td>
                  <td
                    style={{
                      padding: "8px 12px",
                      border: "1px solid #c8dae8",
                      textAlign: "center",
                      color: "#334155",
                    }}
                  >
                    {fila.alto || "—"}
                  </td>
                  <td
                    style={{
                      padding: "8px 12px",
                      border: "1px solid #c8dae8",
                      textAlign: "center",
                      color: "#334155",
                    }}
                  >
                    {fila.profundidad || "—"}
                  </td>
                  <td
                    style={{
                      padding: "6px 8px",
                      border: "1px solid #c8dae8",
                      textAlign: "center",
                    }}
                  >
                    <button
                      type="button"
                      onClick={(e) =>
                        abrirAccesorioMenu?.(
                          fila.accesorios ?? [],
                          (nombre) =>
                            toggleAccesorioItem?.(
                              "cocina",
                              cocinaFamilia,
                              idx,
                              nombre,
                              resolverAreaItem(fila),
                            ),
                          () =>
                            confirmarAccesoriosItem?.(
                              "cocina",
                              cocinaFamilia,
                              idx,
                              resolverAreaItem(fila),
                            ),
                          e,
                          tipoAccesorioParaItem(fila, resolverProveedorItem(fila)),
                        )
                      }
                      title={
                        fila._accesoriosSinResolver
                          ? "⚠️ Este ítem tiene un accesorio guardado en la base que no se pudo encontrar en el catálogo (código huérfano o catálogo sin cargar todavía). El precio y/o la lista mostrada pueden estar incompletos — revisar antes de confiar en este total."
                          : "Agregar/quitar accesorios (autofreno, led, etc)"
                      }
                      style={{
                        padding: "4px 8px",
                        background: fila._accesoriosSinResolver
                          ? "#b03a2e"
                          : fila.accesorios?.length
                            ? "#0a5c3a"
                            : "#fff",
                        color:
                          fila._accesoriosSinResolver || fila.accesorios?.length
                            ? "#fff"
                            : "#0a3a5c",
                        border: fila._accesoriosSinResolver
                          ? "1px solid #7a2015"
                          : "1px solid #c8dae8",
                        borderRadius: 2,
                        fontFamily: "'Space Mono',monospace",
                        fontSize: 11,
                        cursor: "pointer",
                      }}
                    >
                      {fila._accesoriosSinResolver ? "⚠️ " : "🔧 "}
                      {fila.accesorios?.length ?? 0}
                    </button>
                  </td>
                  {lineasActivas.length > 0 ? (
                    lineasActivas.map((l, li) => {
                      const pr =
                        fila.precios?.[li]?.precio ?? fila.precio ?? 0;
                      const pctSlot = [
                        "porcentaje1",
                        "porcentaje2",
                        "porcentaje3",
                      ][li];
                      const pctAplicado = fila[pctSlot] ?? null;
                      return (
                        <td
                          key={l.linea}
                          style={{
                            padding: "8px 12px",
                            border: "1px solid #c8dae8",
                            textAlign: "right",
                          }}
                        >
                          <span
                            className="pn-precio-cell"
                            onClick={(e) =>
                              abrirPrecioPopover(
                                "cocina",
                                cocinaFamilia,
                                idx,
                                li,
                                parseFloat(pr) || 0,
                                e,
                              )
                            }
                          >
                            $
                            {Number(pr).toLocaleString("es-AR", {
                              minimumFractionDigits: 2,
                            })}
                          </span>
                          {pctAplicado != null ? (
                            <span
                              style={{
                                marginLeft: 5,
                                fontSize: 9,
                                fontWeight: 700,
                                verticalAlign: "middle",
                              }}
                            >
                              {listaPorcentaje !== 0 && (
                                <span
                                  style={{
                                    color: "#2277bb",
                                    marginRight: 2,
                                  }}
                                >
                                  +{listaPorcentaje}%
                                </span>
                              )}
                              <span
                                style={{
                                  color:
                                    pctAplicado >= 0 ? "#0a7a3a" : "#c0392b",
                                  background:
                                    pctAplicado >= 0 ? "#e6f5eb" : "#fdecea",
                                  borderRadius: 3,
                                  padding: "1px 4px",
                                }}
                              >
                                {pctAplicado > 0 ? "+" : ""}
                                {pctAplicado}%
                              </span>
                            </span>
                          ) : (
                            listaPorcentaje !== 0 && (
                              <span
                                style={{
                                  marginLeft: 5,
                                  fontSize: 9,
                                  color: "#2277bb",
                                  fontWeight: 700,
                                  verticalAlign: "middle",
                                }}
                              >
                                +{listaPorcentaje}%
                              </span>
                            )
                          )}
                        </td>
                      );
                    })
                  ) : (
                    <td
                      style={{
                        padding: "8px 12px",
                        border: "1px solid #c8dae8",
                        textAlign: "right",
                      }}
                    >
                      <span
                        className="pn-precio-cell"
                        onClick={(e) =>
                          abrirPrecioPopover(
                            "cocina",
                            cocinaFamilia,
                            idx,
                            "precio",
                            parseFloat(fila.precio) || 0,
                            e,
                          )
                        }
                      >
                        $
                        {Number(fila.precio).toLocaleString("es-AR", {
                          minimumFractionDigits: 2,
                        })}
                      </span>
                      {fila.porcentaje1 != null ? (
                        <span
                          style={{
                            marginLeft: 5,
                            fontSize: 9,
                            fontWeight: 700,
                            verticalAlign: "middle",
                          }}
                        >
                          {listaPorcentaje !== 0 && (
                            <span style={{ color: "#2277bb", marginRight: 2 }}>
                              +{listaPorcentaje}%
                            </span>
                          )}
                          <span
                            style={{
                              color:
                                fila.porcentaje1 >= 0 ? "#0a7a3a" : "#c0392b",
                              background:
                                fila.porcentaje1 >= 0 ? "#e6f5eb" : "#fdecea",
                              borderRadius: 3,
                              padding: "1px 4px",
                            }}
                          >
                            {fila.porcentaje1 > 0 ? "+" : ""}
                            {fila.porcentaje1}%
                          </span>
                        </span>
                      ) : (
                        listaPorcentaje !== 0 && (
                          <span
                            style={{
                              marginLeft: 5,
                              fontSize: 9,
                              color: "#2277bb",
                              fontWeight: 700,
                              verticalAlign: "middle",
                            }}
                          >
                            +{listaPorcentaje}%
                          </span>
                        )
                      )}
                    </td>
                  )}
                  <td
                    style={{
                      padding: "8px 12px",
                      border: "1px solid #c8dae8",
                      textAlign: "right",
                      fontWeight: 700,
                    }}
                  >
                    $
                    {(
                      (parseFloat(fila.precio) || 0) *
                      (parseFloat(fila.cantidad) || 0)
                    ).toLocaleString("es-AR", { minimumFractionDigits: 2 })}
                  </td>
                  <td
                    style={{
                      padding: "8px 4px",
                      border: "1px solid #c8dae8",
                      textAlign: "center",
                    }}
                  >
                    <button
                      onClick={() => cocinaIniciarEdit(idx)}
                      title="Editar"
                      style={{
                        background: "none",
                        border: "none",
                        cursor: "pointer",
                        fontSize: 15,
                        marginRight: 4,
                      }}
                    >
                      ✏️
                    </button>
                    <button
                      onClick={() => cocinaEliminarFila(idx)}
                      title="Eliminar"
                      style={{
                        background: "none",
                        border: "none",
                        cursor: "pointer",
                        fontSize: 15,
                      }}
                    >
                      🗑
                    </button>
                  </td>
                </tr>
              ),
            )}

            {/* Fila de total */}
            <tr style={{ background: "#e8f4ee" }}>
              <td
                colSpan={7}
                style={{
                  padding: "8px 12px",
                  border: "1px solid #c8dae8",
                  textAlign: "right",
                  fontWeight: 700,
                  color: "#0a3a5c",
                }}
              >
                Total{" "}
                {cocinaFamilia === "bajomesadas" ? "Bajomesada" : "Alacena"}
              </td>
              {lineasActivas.length > 0 ? (
                lineasActivas.map((l, li) => {
                  const subtotal = cocinaItems[cocinaFamilia].reduce(
                    (s, f) => {
                      const pr =
                        parseFloat(
                          f.precios?.[li]?.precio ?? f.precio ?? 0,
                        ) || 0;
                      return s + pr * (parseFloat(f.cantidad) || 1);
                    },
                    0,
                  );
                  return (
                    <td
                      key={l.linea}
                      style={{
                        padding: "8px 12px",
                        border: "1px solid #c8dae8",
                        textAlign: "right",
                        fontWeight: 700,
                        color: "#0a5c3a",
                      }}
                    >
                      $
                      {subtotal.toLocaleString("es-AR", {
                        minimumFractionDigits: 2,
                      })}
                    </td>
                  );
                })
              ) : (
                <td
                  style={{
                    padding: "8px 12px",
                    border: "1px solid #c8dae8",
                    textAlign: "right",
                    fontWeight: 700,
                    color: "#0a5c3a",
                  }}
                >
                  $
                  {cocina_total(cocinaFamilia).toLocaleString("es-AR", {
                    minimumFractionDigits: 2,
                  })}
                </td>
              )}
              <td
                style={{
                  padding: "8px 12px",
                  border: "1px solid #c8dae8",
                  textAlign: "right",
                  fontWeight: 700,
                  color: "#0a5c3a",
                }}
              >
                $
                {cocina_total(cocinaFamilia).toLocaleString("es-AR", {
                  minimumFractionDigits: 2,
                })}
              </td>
              <td style={{ border: "1px solid #c8dae8" }}></td>
            </tr>
          </tbody>
        </table>
      )}

      {/* Formulario nueva fila */}
      {cocinaEditIdx === null && (
        <div
          style={{
            background: "#f5f9fc",
            border: "1px solid #c8dae8",
            borderRadius: 3,
            padding: "16px 20px",
          }}
        >
          <div
            style={{
              fontSize: 11,
              color: "#6699bb",
              letterSpacing: "0.08em",
              textTransform: "uppercase",
              marginBottom: 12,
            }}
          >
            Agregar artículo
          </div>
          <div
            style={{
              display: "flex",
              gap: 10,
              alignItems: "flex-start",
              flexWrap: "wrap",
            }}
          >
            {/* Grupo (subdivisión manual para el presupuesto/PDF) */}
            <div style={{ flex: "1 1 160px" }}>
              <label
                style={{
                  display: "block",
                  fontSize: 11,
                  color: "#6699bb",
                  marginBottom: 4,
                }}
              >
                Grupo
              </label>
              <input
                list="tc-grupos-existentes"
                value={cocinaFila.grupo ?? ""}
                onChange={(e) =>
                  setCocinaFila((f) => ({ ...f, grupo: e.target.value }))
                }
                placeholder="(automático)"
                title="Los artículos que agregues quedan bajo este grupo en el presupuesto y el PDF. Dejalo vacío para usar el grupo automático."
                style={{
                  width: "100%",
                  fontFamily: "'Space Mono',monospace",
                  fontSize: 12,
                  border: "1px solid #b8cfe0",
                  padding: "6px 10px",
                  borderRadius: 2,
                }}
              />
              <datalist id="tc-grupos-existentes">
                {nombresGruposUsados.map((g) => (
                  <option key={g} value={g} />
                ))}
              </datalist>
            </div>

            {/* Artículo con autocomplete */}
            <div style={{ position: "relative", flex: "2 1 220px" }}>
              <label
                style={{
                  display: "block",
                  fontSize: 11,
                  color: "#6699bb",
                  marginBottom: 4,
                }}
              >
                Artículo
              </label>
              <input
                value={cocinaSearch}
                onChange={(e) => {
                  setCocinaSearch(e.target.value);
                  setCocinaSearchTocada(true);
                  setCocinaFila((f) => ({
                    ...f,
                    articulo: e.target.value,
                    precio: "",
                  }));
                }}
                onFocus={() => setCocinaSearchFocus(true)}
                onBlur={() =>
                  setTimeout(() => setCocinaSearchFocus(false), 150)
                }
                placeholder="Buscar en BD..."
                style={{
                  width: "100%",
                  fontFamily: "'Space Mono',monospace",
                  fontSize: 12,
                  border: "1px solid #b8cfe0",
                  padding: "6px 10px",
                  borderRadius: 2,
                }}
              />
              {cocinaSearchFocus && productosFiltrados.length > 0 && (
                <div
                  style={{
                    position: "absolute",
                    top: "100%",
                    left: 0,
                    right: 0,
                    background: "#fff",
                    border: "1px solid #b8cfe0",
                    zIndex: 50,
                    boxShadow: "0 4px 12px #0002",
                    maxHeight: 200,
                    overflowY: "auto",
                  }}
                >
                  {productosFiltrados.map((p, pi) => {
                    const base = p.articulo;
                    return (
                      <div
                        key={pi}
                        onClick={() => {
                          const preciosBase = resolverPreciosBaseArticulo(p);
                          const precios = preciosBase.map((pb) => ({
                            linea: pb.linea,
                            precioBase: pb.precioBase,
                            precio: aplicarPorcentaje(pb.precioBase),
                          }));
                          const precioBaseUsar =
                            preciosBase[0]?.precioBase ?? "";
                          const precioUsar = precios[0]?.precio ?? "";
                          const nombreart = p.nombreart ?? p.NOMBREART ?? base;
                          // Área del artículo (columna AREA en la tabla
                          // articulos): se usa como cantidad (cantacc) del
                          // accesorio de freno al guardar.
                          const area = p.area ?? p.AREA ?? null;
                          const codartint =
                            p.codartint ?? p.CODARTINT ?? null;
                          const anchoCatalogo = p.ancho ?? p.ANCHO ?? null;
                          const altoCatalogo = p.alto ?? p.ALTO ?? null;
                          const profundidadCatalogo =
                            p.profundidad ?? p.PROFUNDIDAD ?? null;
                          // codartint/ancho/alto por línea real: ver
                          // comentario en el otro buscador de artículo de
                          // Cocina (más arriba en este archivo).
                          const lineaActiva = lineasActivas[0]?.linea;
                          const codartintResuelto =
                            p.codartintPorLinea?.[String(lineaActiva)] ??
                            codartint;
                          const anchoResuelto =
                            p.anchoPorLinea?.[String(lineaActiva)] ??
                            anchoCatalogo;
                          const altoResuelto =
                            p.altoPorLinea?.[String(lineaActiva)] ??
                            altoCatalogo;
                          const profundidadResuelta =
                            p.profundidadPorLinea?.[String(lineaActiva)] ??
                            profundidadCatalogo;
                          setCocinaFila((f) => ({
                            ...f,
                            articulo: base,
                            nombreart,
                            precio: String(precioUsar),
                            precioBase: String(precioBaseUsar),
                            precios,
                            preciosBase,
                            area,
                            codartint: codartintResuelto,
                            ancho: anchoResuelto,
                            alto: altoResuelto,
                            profundidad: profundidadResuelta,
                          }));
                          setCocinaSearch(base);
                        }}
                        style={{
                          padding: "8px 14px",
                          cursor: "pointer",
                          fontSize: 12,
                          borderBottom: "1px solid #eef2f6",
                        }}
                        onMouseOver={(e) =>
                          (e.currentTarget.style.background = "#ddeefa")
                        }
                        onMouseOut={(e) =>
                          (e.currentTarget.style.background = "#fff")
                        }
                      >
                        <span style={{ color: "#0a3a5c", fontWeight: 600 }}>
                          {base}
                        </span>
                        {codigoArticulo(p) && (
                          <span style={{ marginLeft: 10, color: "#6699bb", fontSize: 11 }}>{codigoArticulo(p)}</span>
                        )}
                        {p._familia && (
                          <span style={{ marginLeft: 8, color: "#b07a00", fontSize: 10 }}>({p._familia})</span>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Producto (nombreart) */}
            <div style={{ flex: "2 1 200px" }}>
              <label
                style={{
                  display: "block",
                  fontSize: 11,
                  color: "#6699bb",
                  marginBottom: 4,
                }}
              >
                Producto
              </label>
              <input
                value={cocinaFila.nombreart ?? ""}
                onChange={(e) =>
                  setCocinaFila((f) => ({ ...f, nombreart: e.target.value }))
                }
                placeholder="Nombre en presupuesto..."
                style={{
                  width: "100%",
                  fontFamily: "'Space Mono',monospace",
                  fontSize: 12,
                  border: "1px solid #b8cfe0",
                  padding: "6px 10px",
                  borderRadius: 2,
                }}
              />
            </div>

            {/* Cantidad */}
            <div style={{ flex: "0 0 80px" }}>
              <label
                style={{
                  display: "block",
                  fontSize: 11,
                  color: "#6699bb",
                  marginBottom: 4,
                }}
              >
                Cantidad
              </label>
              <input
                type="number"
                min="1"
                value={cocinaFila.cantidad}
                onChange={(e) =>
                  setCocinaFila((f) => ({ ...f, cantidad: e.target.value }))
                }
                style={{
                  width: "100%",
                  textAlign: "center",
                  fontFamily: "'Space Mono',monospace",
                  fontSize: 12,
                  border: "1px solid #b8cfe0",
                  padding: "6px 6px",
                  borderRadius: 2,
                }}
              />
            </div>

            {/* Ancho */}
            <div style={{ flex: "0 0 80px" }}>
              <label
                style={{
                  display: "block",
                  fontSize: 11,
                  color: "#6699bb",
                  marginBottom: 4,
                }}
              >
                Ancho
              </label>
              <input
                type="number"
                min="0"
                value={cocinaFila.ancho ?? ""}
                onChange={(e) =>
                  setCocinaFila((f) => ({ ...f, ancho: e.target.value }))
                }
                placeholder="—"
                style={{
                  width: "100%",
                  textAlign: "center",
                  fontFamily: "'Space Mono',monospace",
                  fontSize: 12,
                  border: "1px solid #b8cfe0",
                  padding: "6px 6px",
                  borderRadius: 2,
                }}
              />
            </div>

            {/* Alto */}
            <div style={{ flex: "0 0 80px" }}>
              <label
                style={{
                  display: "block",
                  fontSize: 11,
                  color: "#6699bb",
                  marginBottom: 4,
                }}
              >
                Alto
              </label>
              <input
                type="number"
                min="0"
                value={cocinaFila.alto ?? ""}
                onChange={(e) =>
                  setCocinaFila((f) => ({ ...f, alto: e.target.value }))
                }
                placeholder="—"
                style={{
                  width: "100%",
                  textAlign: "center",
                  fontFamily: "'Space Mono',monospace",
                  fontSize: 12,
                  border: "1px solid #b8cfe0",
                  padding: "6px 6px",
                  borderRadius: 2,
                }}
              />
            </div>

            {/* Prof. */}
            <div style={{ flex: "0 0 80px" }}>
              <label
                style={{
                  display: "block",
                  fontSize: 11,
                  color: "#6699bb",
                  marginBottom: 4,
                }}
              >
                Prof.
              </label>
              <input
                type="number"
                min="0"
                value={cocinaFila.profundidad ?? ""}
                onChange={(e) =>
                  setCocinaFila((f) => ({
                    ...f,
                    profundidad: e.target.value,
                  }))
                }
                placeholder="—"
                style={{
                  width: "100%",
                  textAlign: "center",
                  fontFamily: "'Space Mono',monospace",
                  fontSize: 12,
                  border: "1px solid #b8cfe0",
                  padding: "6px 6px",
                  borderRadius: 2,
                }}
              />
            </div>

            {/* Precios por línea */}
            {lineasActivas.length > 0 ? (
              lineasActivas.map((l, li) => (
                <div key={li} style={{ flex: "1 1 120px" }}>
                  <label
                    style={{
                      display: "block",
                      fontSize: 11,
                      color: "#6699bb",
                      marginBottom: 4,
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                  >
                    Línea {l.linea}
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={cocinaFila.precios[li]?.precio ?? ""}
                    onChange={(e) =>
                      setCocinaFila((f) => {
                        const precios = [
                          ...(f.precios.length
                            ? f.precios
                            : lineasActivas.map((la) => ({
                                linea: la.linea,
                                precio: "",
                              }))),
                        ];
                        precios[li] = {
                          ...precios[li],
                          precio: e.target.value,
                        };
                        return {
                          ...f,
                          precio: precios[0]?.precio ?? "",
                          precios,
                        };
                      })
                    }
                    placeholder="0.00"
                    style={{
                      width: "100%",
                      textAlign: "right",
                      fontFamily: "'Space Mono',monospace",
                      fontSize: 12,
                      border: "1px solid #b8cfe0",
                      padding: "6px 10px",
                      borderRadius: 2,
                    }}
                  />
                </div>
              ))
            ) : (
              <div style={{ flex: "1 1 130px" }}>
                <label
                  style={{
                    display: "block",
                    fontSize: 11,
                    color: "#6699bb",
                    marginBottom: 4,
                  }}
                >
                  Precio unit.
                </label>
                <input
                  type="number"
                  min="0"
                  value={cocinaFila.precio}
                  onChange={(e) =>
                    setCocinaFila((f) => ({ ...f, precio: e.target.value }))
                  }
                  placeholder="0.00"
                  style={{
                    width: "100%",
                    textAlign: "right",
                    fontFamily: "'Space Mono',monospace",
                    fontSize: 12,
                    border: "1px solid #b8cfe0",
                    padding: "6px 10px",
                    borderRadius: 2,
                  }}
                />
              </div>
            )}

            {/* Botón agregar */}
            <div style={{ flex: "0 0 auto", paddingTop: 20 }}>
              <button
                onClick={cocinaAgregarFila}
                disabled={!cocinaFila.articulo.trim()}
                style={{
                  padding: "6px 20px",
                  background: cocinaFila.articulo.trim()
                    ? "#0a3a5c"
                    : "#c8dae8",
                  color: "#fff",
                  border: "none",
                  borderRadius: 2,
                  fontFamily: "'Space Mono',monospace",
                  fontSize: 12,
                  cursor: cocinaFila.articulo.trim() ? "pointer" : "default",
                  transition: "background 0.12s",
                }}
              >
                + Agregar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
