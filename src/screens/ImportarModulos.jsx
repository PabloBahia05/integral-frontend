// ImportarModulos.jsx
// Importa los módulos de una obra (archivo .json, ej. PILAR_NEBOT_modulos.json) a las solapas
// Cocina (Bajomesada / Alacena) y Placard. NO pasan directo a presupuesto:
//   1. Se importan como "pendientes" y se ven en la solapa que les toca.
//   2. Ahí se editan y corrigen (nombre, detalle, cantidad, medidas, altura desde el piso, destino).
//      En "Producto del catálogo" se elige el artículo con un filtro (varias palabras, por
//      nombre o código). Con producto elegido el ítem toma el precio de la lista como si se
//      cargara a mano en la solapa; sin producto pasa con precio 0.
//   3. "Guardar y pasar a presupuesto" los agrega a la familia de la solapa
//      (cocinaItems / placardItems). Desde ahí se sincronizan con la tabla del presupuesto
//      como cualquier otro ítem de Cocina o Placard.
//
// Clasificación automática (se puede cambiar a mano en cada fila):
//   - Si el nombre o el ambiente dice "placard" o "vestidor"        -> Placard / Vestidor
//   - Si arranca en el piso o a menos de 15 cm del piso (desde_piso) -> Cocina · Bajomesada
//   - El resto                                                       -> Cocina · Alacena
import { useState, useEffect, useRef } from "react";

export const LIMITE_BAJOMESADA_CM = 15;

export const DESTINOS = {
  bajomesadas: { tab: "cocina", label: "Cocina · Bajomesada" },
  alacenas: { tab: "cocina", label: "Cocina · Alacena" },
  placard: { tab: "placard", label: "Placard / Vestidor" },
};

const numOrNull = (v) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(String(v).replace(",", "."));
  return Number.isFinite(n) ? n : null;
};

// El código del módulo va al principio del artículo ("C2 · Bajo mesada 3 cuerpos").
// Con eso se reconoce si un módulo ya se pasó a la solapa.
export const SEP_CODIGO = " · ";
// Sin producto: articulo = "C2 · Bajo mesada 3 cuerpos".
// Con producto: articulo = nombre del catálogo (para que "Actualizar" lo encuentre)
// y el código va al principio de nombreart ("C2 · Bajo mesada 3 cuerpos | ...").
const RE_CODIGO = /^(\S{1,10}) · /;
export const codigoDeFila = (fila) =>
  RE_CODIGO.exec(String(fila?.nombreart ?? ""))?.[1] ??
  RE_CODIGO.exec(String(fila?.articulo ?? ""))?.[1] ??
  null;

// Familias del catálogo que se consultan (mismo nombre en BD que usan TabCocina y useCocinaPlacard)
export const FAMILIA_BD = { bajomesadas: "Bajomesada", alacenas: "Alacena", placard: "PLACARD" };
const LINEA_FIJA_PLACARD = "15";

const normalizar = (s) =>
  String(s ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();

// Lo que se guarda del artículo elegido (va al navegador junto con el pendiente)
const resumenProducto = (a, familia) => ({
  articulo: a.articulo,
  nombreart: a.nombreart ?? a.NOMBREART ?? null,
  precios: a.precios ?? {},
  precio_un: a.precio_un ?? a.PRECIO_UN ?? null,
  area: a.area ?? a.AREA ?? null,
  codartint: a.codartint ?? a.CODARTINT ?? null,
  codartintPorLinea: a.codartintPorLinea ?? null,
  familia,
});

// Precio base de una línea, con el mismo respaldo que usa cada solapa
// (Placard cae a la línea 15 si la línea activa no tiene precio).
export const precioBaseProducto = (prod, destino, linea) => {
  if (!prod) return "";
  let b = prod.precios?.[String(linea)] ?? "";
  if ((b === "" || b == null) && destino === "placard") b = prod.precios?.[LINEA_FIJA_PLACARD] ?? "";
  return b ?? "";
};

// Todos los códigos (codartint) de un artículo: el general y el de cada línea
const codigosArticulo = (a) =>
  [a?.codartint ?? a?.CODARTINT, ...Object.values(a?.codartintPorLinea ?? {})]
    .filter((c) => c != null && String(c).trim() !== "")
    .map((c) => String(c).trim().toUpperCase());

// Código del artículo para una línea (ej. línea 1 -> "1CAJ280")
export const codigoParaLinea = (prod, linea) =>
  (linea != null ? prod?.codartintPorLinea?.[String(linea)] : null) ?? prod?.codartint ?? null;

// Elección automática por tipo (ej. tipo "CAJ2" = cajonera 2 cajones): el código es línea + tipo + ancho de catálogo
// (01CAJ280 = línea 1, cajonera 2 cajones, 80 cm; 01CAJ210 = 100 cm). Se toma la MEDIDA SIGUIENTE a la del plano (77 -> 80): el menor ancho
// de catálogo que es mayor o igual al ancho del módulo. Busca en las tres familias. Devuelve { art, familia, codigo, ancho } o null.
export const elegirPorTipo = (listas, tipo, linea, anchoCm) => {
  if (!tipo) return null;
  const sinLinea = linea == null || String(linea).trim() === "";
  // La línea puede venir escrita con ceros adelante en el código (línea 1 -> "01CAJ280"): se acepta con o sin ceros
  const lineaSinCeros = sinLinea ? "" : String(linea).trim().toUpperCase().replace(/^0+(?=.)/, "");
  const tipoEsc = String(tipo).trim().toUpperCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // sin línea: cualquier línea (\d*); el artículo es el mismo en todas
  const re = new RegExp("^" + (sinLinea ? "\\d*" : "0*" + lineaSinCeros) + tipoEsc + "(\\d+)$");
  const ancho = parseFloat(anchoCm);
  let mejor = null;
  for (const [familia, lista] of Object.entries(listas ?? {})) {
    for (const a of lista ?? []) {
      for (const c of codigosArticulo(a)) {
        const m = re.exec(c);
        if (!m) continue;
        // ancho del código: 2 dígitos en cm, salvo 100 / 120 / 140 que van abreviados (CAJ210 = 100, BAJO12 = 120)
        let w = parseFloat(m[1]);
        if (m[1].length === 2 && w < 20) w *= 10;
        if (Number.isFinite(ancho) && w < ancho - 0.0005) continue;
        if (!mejor || w < mejor.ancho) mejor = { art: a, familia, codigo: c, ancho: w };
      }
    }
  }
  return mejor;
};

// Elección por código fijo (ej. "DP4030" = Despensero 40 x 30 x 195): código = línea + ese código (01DP4030), con o sin ceros en la línea
export const elegirPorCodigo = (listas, codigo, linea) => {
  if (!codigo) return null;
  const sinLinea = linea == null || String(linea).trim() === "";
  const lineaSinCeros = sinLinea ? null : String(linea).trim().toUpperCase().replace(/^0+(?=.)/, "");
  const cod = String(codigo).trim().toUpperCase();
  for (const [familia, lista] of Object.entries(listas ?? {})) {
    for (const a of lista ?? []) {
      for (const c of codigosArticulo(a)) {
        const m = /^0*(\d+)(.+)$/.exec(c);
        if (m && (sinLinea || m[1] === lineaSinCeros) && m[2] === cod) return { art: a, familia, codigo: c, ancho: null };
      }
    }
  }
  return null;
};

const pesos = (v) =>
  `$${(parseFloat(v) || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function destinoDe(m) {
  const txt = `${m.nombre ?? ""} ${m.ambiente ?? ""}`.toLowerCase();
  if (/placard|vestidor/.test(txt)) return "placard";
  const z = numOrNull(m.desde_piso_cm);
  if (z === null) {
    // Sin dato de altura: se adivina por el nombre
    return /a[eé]reo|alacena|suspendid|flotante|colgad/.test(txt) ? "alacenas" : "bajomesadas";
  }
  return z < LIMITE_BAJOMESADA_CM ? "bajomesadas" : "alacenas";
}

// Lo que compone el mueble, para la columna nombreart
const resumen = (m) =>
  [
    m.frente && m.frente !== "-" ? `Frente: ${m.frente}` : null,
    m.interior && m.interior !== "-" ? `Interior: ${m.interior}` : null,
    m.puertas && m.puertas !== "—" ? `Puertas: ${m.puertas}` : null,
    m.cajones && m.cajones !== "—" ? `Cajones: ${m.cajones}` : null,
    m.estantes && m.estantes !== "—" ? `Estantes: ${m.estantes}` : null,
    m.detalle || null,
  ]
    .filter(Boolean)
    .join(" | ");

const aPendiente = (m, obra) => ({
  uid: `${obra}|${m.codigo}`,
  obra,
  codigo: String(m.codigo),
  ambiente: m.ambiente ?? "",
  nombre: m.nombre ?? "",
  detalle: resumen(m),
  cantidad: Number(m.cantidad) || 1,
  ancho: numOrNull(m.ancho_cm),
  alto: numOrNull(m.alto_cm),
  profundidad: numOrNull(m.prof_cm),
  desde_piso: numOrNull(m.desde_piso_cm),
  destino: destinoDe(m),
  destinoManual: false,
  nota: m.fuente_medida ?? "",
  producto: null,
  // linea_fija en el JSON: el módulo se cotiza siempre en esa línea (ej. luz LED, que solo tiene precio en la 12) y la línea del ambiente no lo cambia
  linea: m.linea_fija ?? m.linea ?? null,
  lineaPropia: m.linea_fija != null && String(m.linea_fija) !== "",
  // texto que queda escrito en el filtro de producto (ej. "cajonera 2"): el JSON sugiere qué buscar
  buscar: m.producto_buscar ?? "",
  // tipo para elegir el producto solo (ej. "CAJ2"): código = línea + tipo + ancho siguiente de catálogo
  tipoProducto: m.producto_tipo ?? null,
  // código fijo (ej. "DP4030"): código = línea + este código, sin medida siguiente
  codigoProducto: m.producto_codigo ?? null,
  productoAuto: false,
});

// ───────────────────────── estilos ─────────────────────────
const th = { textAlign: "left", borderBottom: "2px solid #ddd", padding: "4px 6px", whiteSpace: "nowrap", fontSize: 12 };
const td = { padding: "3px 4px", verticalAlign: "top", borderBottom: "1px solid #eee" };
const inp = { width: "100%", boxSizing: "border-box", fontSize: 12, padding: "2px 4px" };
const inpNum = { ...inp, width: 62, textAlign: "right" };
const btn = (fondo, activo = true) => ({
  padding: "6px 14px",
  background: activo ? fondo : "#90a4ae",
  color: "#fff",
  border: "none",
  borderRadius: 6,
  cursor: activo ? "pointer" : "default",
  fontSize: 13,
});

// ───────────────────────── modal de importación ─────────────────────────
function ModalImportar({ onCerrar, onCargar, pendientes, yaPasados, lineasOpc = [], lineaPrincipal = null }) {
  const [datos, setDatos] = useState(null); // { obra, filas }
  const [error, setError] = useState("");

  const leerArchivo = (file) => {
    setError("");
    setDatos(null);
    if (!file) return;
    const r = new FileReader();
    r.onload = () => {
      try {
        const d = JSON.parse(String(r.result));
        const items = Array.isArray(d?.items) ? d.items : [];
        if (!items.length) throw new Error('El archivo no tiene módulos (falta la lista "items").');
        const malos = items.filter((m) => !m.codigo || !m.nombre);
        if (malos.length) throw new Error(`${malos.length} módulo(s) sin código o sin nombre.`);
        if (d.unidad && d.unidad !== "cm") throw new Error(`Las medidas tienen que venir en cm (el archivo dice "${d.unidad}").`);
        const obra = d.obra ?? file.name.replace(/\.json$/i, "");
        setDatos({
          obra,
          filas: items.map((m) => {
            const f = aPendiente(m, obra);
            const ya = pendientes.find((p) => p.uid === f.uid);
            const lineaAmb = pendientes.find((p) => p.ambiente === f.ambiente && p.linea != null && !p.lineaPropia)?.linea ?? null;
            return { ...f, linea: f.lineaPropia ? f.linea : f.linea ?? ya?.linea ?? lineaAmb, incluir: true };
          }),
        });
      } catch (e) {
        setError(`No se pudo leer el archivo: ${e.message}`);
      }
    };
    r.onerror = () => setError("No se pudo leer el archivo.");
    r.readAsText(file, "utf-8");
  };

  const cambiar = (uid, campo, valor) =>
    setDatos((d) => ({
      ...d,
      filas: d.filas.map((f) => (f.uid === uid ? { ...f, [campo]: valor, ...(campo === "destino" ? { destinoManual: true } : {}) } : f)),
    }));

  const elegidas = datos ? datos.filas.filter((f) => f.incluir) : [];
  const cuenta = (dest) => elegidas.filter((f) => f.destino === dest).length;
  const estaPendiente = (f) => pendientes.some((p) => p.uid === f.uid);

  return (
    <div
      onClick={onCerrar}
      style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.45)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000 }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{ background: "#fff", color: "#222", borderRadius: 10, padding: 20, width: 1050, maxWidth: "96vw", maxHeight: "90vh", overflowY: "auto" }}
      >
        <h3 style={{ marginTop: 0 }}>Importar módulos de obra</h3>
        <p style={{ fontSize: 13, color: "#555", margin: "0 0 10px" }}>
          Los que dicen <b>placard</b> o <b>vestidor</b> van a <b>Placard / Vestidor</b>. Los que arrancan en el piso o a menos de{" "}
          {LIMITE_BAJOMESADA_CM} cm van a <b>Bajomesada</b>. El resto va a <b>Alacena</b>. Quedan <b>pendientes</b> en cada solapa para que
          los revises; al presupuesto pasan cuando tocás <b>Guardar y pasar a presupuesto</b>.
        </p>
        <input type="file" accept=".json,application/json" onChange={(e) => leerArchivo(e.target.files?.[0])} />
        {error && <p style={{ color: "#b71c1c", fontSize: 13 }}>{error}</p>}

        {datos && (
          <>
            <p style={{ fontSize: 13, margin: "12px 0 6px" }}>
              <b>{datos.obra}</b>: {datos.filas.length} módulos · Bajomesada {cuenta("bajomesadas")} · Alacena {cuenta("alacenas")} · Placard /
              Vestidor {cuenta("placard")}{" "}
              <button onClick={() => setDatos((d) => ({ ...d, filas: d.filas.map((f) => ({ ...f, incluir: true })) }))}>Todos</button>{" "}
              <button onClick={() => setDatos((d) => ({ ...d, filas: d.filas.map((f) => ({ ...f, incluir: false })) }))}>Ninguno</button>
            </p>
            <div style={{ margin: "8px 0 12px", padding: "8px 10px", background: "#f5f9fc", border: "1px solid #c8dae8", borderRadius: 6 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: "#0a3a5c", marginBottom: 6 }}>
                Línea por ambiente{" "}
                <span style={{ fontWeight: 400, color: "#777" }}>
                  (con qué línea de precios se cotiza cada ambiente; se puede cambiar después en el recuadro de pendientes)
                </span>
              </div>
              {(() => {
                const ls = [...new Set(datos.filas.filter((f) => !f.lineaPropia).map((f) => (f.linea == null ? "" : String(f.linea))))];
                const l = ls.length === 1 ? ls[0] : null;
                return (
                  <label style={{ fontSize: 12, display: "flex", alignItems: "center", gap: 6, marginBottom: 8, paddingBottom: 8, borderBottom: "1px dashed #c8dae8" }}>
                    <b style={{ minWidth: 120, color: "#0a3a5c" }}>Todos los ambientes</b>
                    <select
                      value={l ?? "__varias"}
                      onChange={(e) => {
                        const v = e.target.value === "" ? null : e.target.value;
                        setDatos((d) => ({ ...d, filas: d.filas.map((f) => (!f.lineaPropia ? { ...f, linea: v } : f)) }));
                      }}
                      style={{ fontSize: 12, fontWeight: 600 }}
                    >
                      {l === null && <option value="__varias" disabled>distintas</option>}
                      <option value="">{lineaPrincipal != null ? `Encabezado (línea ${lineaPrincipal})` : "Encabezado (sin línea)"}</option>
                      {lineasOpc.map((o) => (
                        <option key={o} value={o}>Línea {o}</option>
                      ))}
                    </select>
                    <span style={{ color: "#777" }}>(pone la misma línea en todos; después podés cambiar un ambiente puntual abajo)</span>
                  </label>
                );
              })()}
              <div style={{ display: "flex", flexWrap: "wrap", gap: "6px 18px" }}>
                {[...new Set(datos.filas.map((f) => f.ambiente || "(sin ambiente)"))].map((amb) => {
                  const ls = [...new Set(datos.filas.filter((f) => (f.ambiente || "(sin ambiente)") === amb && !f.lineaPropia).map((f) => (f.linea == null ? "" : String(f.linea))))];
                  const l = ls.length === 1 ? ls[0] : null;
                  return (
                    <label key={amb} style={{ fontSize: 12, display: "flex", alignItems: "center", gap: 6 }}>
                      <span style={{ minWidth: 120 }}>{amb}</span>
                      <select
                        value={l ?? "__varias"}
                        onChange={(e) => {
                          const v = e.target.value === "" ? null : e.target.value;
                          setDatos((d) => ({ ...d, filas: d.filas.map((f) => ((f.ambiente || "(sin ambiente)") === amb && !f.lineaPropia ? { ...f, linea: v } : f)) }));
                        }}
                        style={{ fontSize: 12 }}
                      >
                        {l === null && <option value="__varias" disabled>distintas</option>}
                        <option value="">{lineaPrincipal != null ? `Encabezado (línea ${lineaPrincipal})` : "Encabezado (sin línea)"}</option>
                        {lineasOpc.map((o) => (
                          <option key={o} value={o}>Línea {o}</option>
                        ))}
                      </select>
                    </label>
                  );
                })}
              </div>
              {lineasOpc.length === 0 && <div style={{ fontSize: 11, color: "#b71c1c", marginTop: 4 }}>Todavía no cargó la lista de líneas; esperá un momento.</div>}
            </div>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
              <thead>
                <tr>
                  {["", "Ambiente", "Código", "Mueble", "Cant.", "Ancho", "Alto", "Prof.", "Desde piso", "Va a"].map((h) => (
                    <th key={h} style={th}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {datos.filas.map((f) => (
                  <tr key={f.uid} style={{ background: estaPendiente(f) || yaPasados.has(f.codigo) ? "#fff8e1" : undefined }}>
                    <td style={td}>
                      <input type="checkbox" checked={f.incluir} onChange={(e) => cambiar(f.uid, "incluir", e.target.checked)} />
                    </td>
                    <td style={td}>{f.ambiente}</td>
                    <td style={{ ...td, fontWeight: 600 }}>{f.codigo}</td>
                    <td style={td}>
                      {f.nombre}
                      {yaPasados.has(f.codigo) && <span style={{ color: "#e65100" }}> (ya está en la solapa: se reemplaza al pasarlo)</span>}
                      {!yaPasados.has(f.codigo) && estaPendiente(f) && <span style={{ color: "#e65100" }}> (ya está pendiente: se reemplaza)</span>}
                    </td>
                    <td style={td}>{f.cantidad}</td>
                    <td style={td}>{f.ancho ?? "-"}</td>
                    <td style={td}>{f.alto ?? "-"}</td>
                    <td style={td}>{f.profundidad ?? "-"}</td>
                    <td style={td}>{f.desde_piso ?? "?"}</td>
                    <td style={td}>
                      <select value={f.destino} onChange={(e) => cambiar(f.uid, "destino", e.target.value)} style={{ fontSize: 12 }}>
                        {Object.entries(DESTINOS).map(([k, d]) => (
                          <option key={k} value={k}>{d.label}</option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 12 }}>
          <button onClick={onCerrar}>Cancelar</button>
          <button
            disabled={!elegidas.length}
            style={btn("#0a3a5c", elegidas.length > 0)}
            onClick={() => {
              onCargar(elegidas.map(({ incluir, ...f }) => f));
              onCerrar();
            }}
          >
            Cargar {elegidas.length} módulo(s) a las solapas
          </button>
        </div>
      </div>
    </div>
  );
}

// ───────────────────────── buscador de producto (por fila) ─────────────────────────
function BuscadorProducto({ fila, listas, cargando, precioDe, onElegir, onQuitar, onCopiar, haySeleccion, onCopiarIguales, cantIguales }) {
  const [q, setQ] = useState(fila.buscar ?? "");
  const [abierto, setAbierto] = useState(false);

  if (fila.producto) {
    const pr = precioDe(fila.producto, fila.destino, fila.linea);
    return (
      <div style={{ fontSize: 12 }}>
        <div style={{ fontWeight: 600, color: "#0a3a5c" }}>
          {codigoParaLinea(fila.producto, pr.linea) && <span style={{ color: "#2277bb" }}>{codigoParaLinea(fila.producto, pr.linea)} · </span>}
          {fila.producto.articulo}
        </div>
        {fila.productoAuto && (
          <div style={{ fontSize: 11, color: "#2277bb" }}>
            {fila.codigoProducto ? `Elegido solo: código ${fila.codigoProducto}` : `Elegido solo: ${fila.tipoProducto} + medida siguiente a ${fila.ancho}`}
          </div>
        )}
        <div style={{ color: pr.sinPrecio ? "#b71c1c" : "#2e7d32" }}>
          {pr.sinPrecio ? `Sin precio en línea ${pr.linea ?? "(elegí la línea del ambiente)"}` : `${pesos(pr.precio)} c/u · línea ${pr.linea}`}
        </div>
        <button onClick={onQuitar} style={{ fontSize: 11, marginRight: 4 }} title="Quitar el producto (pasa con precio 0)">
          ✕ Cambiar
        </button>
        {haySeleccion && (
          <button onClick={onCopiar} style={{ fontSize: 11, marginRight: 4 }} title="Pone este mismo producto en las filas tildadas de esta solapa">
            ⇣ A los tildados
          </button>
        )}
        {cantIguales > 0 && (
          <button
            onClick={onCopiarIguales}
            style={{ fontSize: 11 }}
            title={`Pone este mismo producto en los otros ${cantIguales} pendiente(s) que se llaman "${fila.nombre}" (todas las solapas)`}
          >
            ⇣ A los que se llaman igual ({cantIguales})
          </button>
        )}
      </div>
    );
  }

  const palabras = normalizar(q).split(" ").filter(Boolean);
  const coincide = (a) => {
    const t = normalizar(`${a.articulo} ${codigosArticulo(a).join(" ")}`);
    return palabras.every((w) => t.includes(w));
  };
  // Primero la familia del destino; si no hay nada ahí, las otras (ej. zócalos, cajoneras)
  let fam = fila.destino;
  let res = (listas[fila.destino] ?? []).filter(coincide);
  if (!res.length && palabras.length) {
    for (const [k, lista] of Object.entries(listas)) {
      if (k === fila.destino) continue;
      const r = (lista ?? []).filter(coincide);
      if (r.length) {
        res = r;
        fam = k;
        break;
      }
    }
  }
  const total = res.length;
  res = res.slice(0, 40);

  return (
    <div style={{ fontSize: 12 }}>
      <input
        style={inp}
        value={q}
        placeholder={cargando ? "Cargando catálogo…" : "Filtrar productos…"}
        onChange={(e) => {
          setQ(e.target.value);
          setAbierto(true);
        }}
        onFocus={() => setAbierto(true)}
        onBlur={() => setTimeout(() => setAbierto(false), 150)}
      />
      {!abierto && (
        <div style={{ color: fila.buscar ? "#e65100" : "#999", fontSize: 11 }}>
          {fila.buscar ? `Sugerido: buscá "${fila.buscar}" y elegí el artículo` : "Sin producto: pasa con precio 0"}
        </div>
      )}
      {abierto && (
        <div style={{ border: "1px solid #b8cfe0", maxHeight: 180, overflowY: "auto", background: "#fff" }}>
          {fam !== fila.destino && (
            <div style={{ padding: "3px 8px", color: "#e65100", fontSize: 11 }}>
              No hay en {DESTINOS[fila.destino].label}; resultados de {DESTINOS[fam].label}
            </div>
          )}
          {res.length === 0 && <div style={{ padding: "4px 8px", color: "#999" }}>{cargando ? "Cargando…" : "Sin resultados"}</div>}
          {res.map((a, i) => {
            const pr = precioDe(a, fila.destino, fila.linea);
            return (
              <div
                key={`${a.articulo}-${i}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onElegir(resumenProducto(a, fam));
                  setQ("");
                  setAbierto(false);
                }}
                style={{ padding: "4px 8px", cursor: "pointer", borderBottom: "1px solid #eef2f6", display: "flex", justifyContent: "space-between", gap: 8 }}
                onMouseOver={(e) => (e.currentTarget.style.background = "#ddeefa")}
                onMouseOut={(e) => (e.currentTarget.style.background = "#fff")}
              >
                <span style={{ color: "#0a3a5c", fontWeight: 600 }}>{a.articulo}</span>
                <span style={{ color: pr.sinPrecio ? "#b71c1c" : "#555", whiteSpace: "nowrap" }}>{pr.sinPrecio ? "s/precio" : pesos(pr.precio)}</span>
              </div>
            );
          })}
          {total > res.length && (
            <div style={{ padding: "3px 8px", color: "#999", fontSize: 11 }}>
              {total - res.length} más: escribí otra palabra para achicar la lista
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ───────────────────────── tabla de pendientes de una familia ─────────────────────────
function TablaPendientes({ titulo, filas, seleccion, setSeleccion, cambiar, yaPasados, listas, cargando, precioDe, copiarProducto, copiarAIguales, contarIguales }) {
  if (!filas.length) return null;
  const todas = filas.every((f) => seleccion[f.uid]);
  return (
    <>
      <h4 style={{ margin: "10px 0 4px" }}>
        {titulo} <span style={{ fontWeight: 400, color: "#777" }}>({filas.length})</span>
      </h4>
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12, background: "#fff" }}>
          <thead>
            <tr>
              <th style={th}>
                <input
                  type="checkbox"
                  checked={todas}
                  onChange={(e) => setSeleccion((s) => ({ ...s, ...Object.fromEntries(filas.map((f) => [f.uid, e.target.checked])) }))}
                />
              </th>
              {["Ambiente", "Cód.", "Mueble", "Producto del catálogo", "Detalle (puertas, cajones, frente…)", "Cant.", "Ancho", "Alto", "Prof.", "Desde piso", "Va a"].map((h) => (
                <th key={h} style={th}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filas.map((f) => (
              <tr key={f.uid} style={{ background: yaPasados.has(f.codigo) ? "#fff8e1" : undefined }}>
                <td style={td}>
                  <input type="checkbox" checked={!!seleccion[f.uid]} onChange={(e) => setSeleccion((s) => ({ ...s, [f.uid]: e.target.checked }))} />
                </td>
                <td style={{ ...td, width: 120 }}>
                  <input style={inp} value={f.ambiente} onChange={(e) => cambiar(f.uid, { ambiente: e.target.value })} />
                </td>
                <td style={{ ...td, width: 52 }}>
                  <input style={{ ...inp, fontWeight: 600 }} value={f.codigo} onChange={(e) => cambiar(f.uid, { codigo: e.target.value })} />
                </td>
                <td style={{ ...td, width: 190 }}>
                  <input style={inp} value={f.nombre} onChange={(e) => cambiar(f.uid, { nombre: e.target.value })} />
                  {yaPasados.has(f.codigo) && <div style={{ color: "#e65100", fontSize: 11 }}>Ya está en la solapa: al pasarlo se reemplaza</div>}
                  {f.nota && <div style={{ color: "#888", fontSize: 11 }} title={f.nota}>{f.nota}</div>}
                </td>
                <td style={{ ...td, minWidth: 230, maxWidth: 300 }}>
                  <BuscadorProducto
                    fila={f}
                    listas={listas}
                    cargando={cargando}
                    precioDe={precioDe}
                    onElegir={(producto) => cambiar(f.uid, { producto, productoAuto: false })}
                    onQuitar={() => cambiar(f.uid, { producto: null, productoAuto: false, tipoProducto: null, codigoProducto: null })}
                    onCopiar={() => copiarProducto(f.producto, f.uid)}
                    haySeleccion={filas.some((x) => seleccion[x.uid] && x.uid !== f.uid)}
                    onCopiarIguales={() => copiarAIguales(f)}
                    cantIguales={contarIguales(f)}
                  />
                </td>
                <td style={{ ...td, minWidth: 200 }}>
                  <textarea style={{ ...inp, minHeight: 44, resize: "vertical" }} value={f.detalle} onChange={(e) => cambiar(f.uid, { detalle: e.target.value })} />
                </td>
                {["cantidad", "ancho", "alto", "profundidad", "desde_piso"].map((campo) => (
                  <td key={campo} style={td}>
                    <input
                      style={inpNum}
                      inputMode="decimal"
                      value={f[campo] ?? ""}
                      onChange={(e) => {
                        const v = e.target.value.replace(",", ".");
                        const cambio = { [campo]: v === "" ? null : v };
                        // Si el destino no se tocó a mano, cambiar la altura lo reclasifica
                        if (campo === "desde_piso" && !f.destinoManual)
                          cambio.destino = destinoDe({ nombre: f.nombre, ambiente: f.ambiente, desde_piso_cm: cambio.desde_piso });
                        cambiar(f.uid, cambio);
                      }}
                    />
                  </td>
                ))}
                <td style={td}>
                  <select value={f.destino} onChange={(e) => cambiar(f.uid, { destino: e.target.value, destinoManual: true })} style={{ fontSize: 12 }}>
                    {Object.entries(DESTINOS).map(([k, d]) => (
                      <option key={k} value={k}>{d.label}</option>
                    ))}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

// ───────────────────────── panel que va arriba de Cocina y de Placard ─────────────────────────
// props:
//   tab            "cocina" | "placard"
//   pendientes     filas importadas sin pasar (de todas las solapas)
//   setPendientes  setter
//   yaPasados      Set con los códigos que ya están en cocinaItems / placardItems
//   onPasar(filas) agrega las filas a su familia (lo resuelve PresupuestoNuevo)
//   authFetch, api  para traer el catálogo (/articulos/por-familia)
//   lineasActivas   líneas del encabezado (el precio que se muestra es el de la primera)
//   aplicarPorcentaje  % de la lista de precios activa
//   lineasBD        todas las líneas de precios (columna linea de articulos): opciones de "Línea por ambiente"
export default function PanelImportados({ tab, pendientes, setPendientes, yaPasados, onPasar, onReiniciar, authFetch, api, lineasActivas = [], lineasBD = [], aplicarPorcentaje }) {
  const [modal, setModal] = useState(false);
  const [seleccion, setSeleccion] = useState({});
  const [aviso, setAviso] = useState("");
  // Catálogo de las tres familias: { bajomesadas: [...], alacenas: [...], placard: [...] }
  const [listas, setListas] = useState({});
  const [errorCatalogo, setErrorCatalogo] = useState("");
  const hayPendientes = pendientes.length > 0 || modal;
  useEffect(() => {
    if (!hayPendientes || !authFetch) return;
    Object.entries(FAMILIA_BD).forEach(([k, familia]) => {
      if (listas[k]) return;
      authFetch(`${api}/articulos/por-familia?familia=${encodeURIComponent(familia)}`)
        .then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.json();
        })
        .then((d) => setListas((prev) => ({ ...prev, [k]: Array.isArray(d) ? d : [] })))
        .catch((e) => {
          setListas((prev) => ({ ...prev, [k]: [] }));
          setErrorCatalogo(`No se pudo traer el catálogo de ${familia} (${e.message}).`);
        });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hayPendientes]);
  const cargandoCatalogo = Object.keys(FAMILIA_BD).some((k) => !listas[k]);

  const lineaPrincipal = lineasActivas[0]?.linea ?? null;
  // Precio con la línea del ambiente de la fila; si el ambiente no tiene línea, la primera del Encabezado
  const precioDe = (prod, destino, lineaFila) => {
    const linea = lineaFila != null && String(lineaFila) !== "" ? String(lineaFila) : lineaPrincipal;
    const base = linea != null ? precioBaseProducto(prod, destino, linea) : "";
    const sinPrecio = !(parseFloat(base) > 0);
    return { linea, sinPrecio, precio: sinPrecio ? 0 : aplicarPorcentaje ? aplicarPorcentaje(base) : base };
  };

  const ultimoAvisoAuto = useRef("");
  // Elección automática por tipo (ej. L2 = CAJ2): cuando ya cargó el catálogo y la fila tiene línea (la del ambiente o la del Encabezado).
  // Solo toca filas sin producto o con producto elegido solo; si se eligió a mano, no se pisa.
  useEffect(() => {
    if (cargandoCatalogo) return;
    let cambio = false;
    const avisos = [];
    const nuevas = pendientes.map((f) => {
      if (!f.tipoProducto && !f.codigoProducto) return f;
      if (f.producto && !f.productoAuto) return f;
      const linea = f.linea != null && String(f.linea) !== "" ? String(f.linea) : lineaPrincipal;
      const e = f.codigoProducto ? elegirPorCodigo(listas, f.codigoProducto, linea) : elegirPorTipo(listas, f.tipoProducto, linea, f.ancho);
      if (!e) {
        if (f.producto) {
          avisos.push(`${f.codigo}: ${f.producto.articulo} no tiene código en la línea ${linea}; queda cargado pero revisá el precio`);
          return f;
        }
        if (f.codigoProducto) avisos.push(`${f.codigo}: no encontré el código ${linea != null ? String(linea).padStart(2, "0") : ""}${f.codigoProducto} en el catálogo${linea != null ? ` (línea ${linea})` : ""}; elegilo a mano en el filtro`);
        else avisos.push(`${f.codigo}: no encontré en el catálogo un ${f.tipoProducto}${linea != null ? ` de línea ${linea}` : ""} con ancho ${f.ancho} o más${linea != null ? ` (código ${String(linea).padStart(2, "0")}${f.tipoProducto}<ancho>)` : ""}; elegilo a mano en el filtro`);
        return f;
      }
      const prod = resumenProducto(e.art, e.familia);
      if (f.producto && f.producto.articulo === prod.articulo) return f;
      cambio = true;
      return { ...f, producto: prod, productoAuto: true };
    });
    if (cambio) setPendientes(nuevas);
    const txtAv = avisos.join(" · ");
    if (txtAv && txtAv !== ultimoAvisoAuto.current) setAviso(txtAv);
    ultimoAvisoAuto.current = txtAv;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cargandoCatalogo, pendientes, lineaPrincipal]);

  // Opciones de línea: valores distintos de la columna linea de articulos (vienen como texto/número o como objeto)
  const lineasOpc = [
    ...new Set(
      (lineasBD ?? [])
        .map((x) => (x != null && typeof x === "object" ? (x.linea ?? x.LINEA ?? x.Linea ?? null) : x))
        .concat(Object.values(listas).flatMap((l) => (l ?? []).flatMap((a) => Object.keys(a?.precios ?? {}))))
        .filter((v) => v != null && String(v).trim() !== "" && !String(v).startsWith("["))
        .map((v) => String(v).trim()),
    ),
  ].sort((a, b) => (Number(a) - Number(b)) || a.localeCompare(b));
  // Ambientes de esta solapa y la línea que tiene cada uno ("" = la del Encabezado, null = distintas)
  const ambientesSolapa = [...new Set(pendientes.filter((f) => DESTINOS[f.destino]?.tab === tab).map((f) => f.ambiente || "(sin ambiente)"))];
  const lineaDeAmbiente = (amb) => {
    const ls = [...new Set(pendientes.filter((f) => (f.ambiente || "(sin ambiente)") === amb && !f.lineaPropia).map((f) => (f.linea == null ? "" : String(f.linea))))];
    return ls.length === 1 ? ls[0] : null;
  };
  // La línea se pone a TODOS los pendientes de ese ambiente (en todas las solapas)
  const ponerLineaAmbiente = (amb, linea) =>
    setPendientes((prev) => prev.map((f) => ((f.ambiente || "(sin ambiente)") === amb && !f.lineaPropia ? { ...f, linea: linea === "" ? null : linea } : f)));

  // Una línea para TODOS los ambientes (todos los pendientes, en Cocina y Placard; no toca los de línea fija)
  const lineaDeTodos = () => {
    const ls = [...new Set(pendientes.filter((f) => !f.lineaPropia).map((f) => (f.linea == null ? "" : String(f.linea))))];
    return ls.length === 1 ? ls[0] : null;
  };
  const ponerLineaTodos = (linea) =>
    setPendientes((prev) => prev.map((f) => (!f.lineaPropia ? { ...f, linea: linea === "" ? null : linea } : f)));

  // "Los que se llaman igual": mismo nombre de mueble (sin mayúsculas ni tildes), en cualquier solapa
  const mismoNombre = (a, b) => normalizar(a.nombre) !== "" && normalizar(a.nombre) === normalizar(b.nombre);
  const contarIguales = (f) => (f.producto ? pendientes.filter((x) => x.uid !== f.uid && mismoNombre(x, f)).length : 0);
  const copiarAIguales = (f) => {
    const n = contarIguales(f);
    setPendientes((prev) => prev.map((x) => (x.uid !== f.uid && mismoNombre(x, f) ? { ...x, producto: f.producto } : x)));
    setAviso(`Producto "${f.producto.articulo}" puesto en ${n} fila(s) que se llaman "${f.nombre}".`);
  };

  const deEstaSolapa = pendientes.filter((f) => DESTINOS[f.destino]?.tab === tab);
  const otraSolapa = pendientes.length - deEstaSolapa.length;
  const elegidas = deEstaSolapa.filter((f) => seleccion[f.uid]);

  const cambiar = (uid, cambio) => setPendientes((prev) => prev.map((f) => (f.uid === uid ? { ...f, ...cambio } : f)));

  // "⇣ A los tildados": mismo producto para todas las filas tildadas de esta solapa
  const copiarProducto = (producto, desdeUid) => {
    const destinoUids = new Set(deEstaSolapa.filter((f) => seleccion[f.uid] && f.uid !== desdeUid).map((f) => f.uid));
    setPendientes((prev) => prev.map((f) => (destinoUids.has(f.uid) ? { ...f, producto } : f)));
    setAviso(`Producto "${producto.articulo}" puesto en ${destinoUids.size} fila(s).`);
  };

  const cargar = (nuevasIn) => {
    // Reimportar no pierde lo ya elegido: producto y línea del pendiente que ya estaba (mismo módulo), o la línea que ya tiene ese ambiente
    const nuevas = nuevasIn.map((f) => {
      const ya = pendientes.find((p) => p.uid === f.uid);
      const lineaAmb = pendientes.find((p) => p.ambiente === f.ambiente && p.linea != null && !p.lineaPropia)?.linea ?? null;
      return { ...f, producto: ya?.producto ?? f.producto ?? null, linea: f.lineaPropia ? f.linea : f.linea ?? ya?.linea ?? lineaAmb };
    });
    setPendientes((prev) => {
      const uids = new Set(nuevas.map((f) => f.uid));
      return [...prev.filter((p) => !uids.has(p.uid)), ...nuevas];
    });
    const n = (t) => nuevas.filter((f) => DESTINOS[f.destino].tab === t).length;
    setAviso(`Se cargaron ${nuevas.length} módulo(s) como pendientes: ${n("cocina")} en Cocina y ${n("placard")} en Placard. Revisalos y pasalos al presupuesto.`);
  };

  const validar = (filas) => {
    const errores = [];
    filas.forEach((f) => {
      if (!String(f.codigo).trim()) errores.push(`Una fila de ${f.ambiente || "sin ambiente"} no tiene código.`);
      if (!String(f.nombre).trim()) errores.push(`${f.codigo}: falta el nombre.`);
      if (!(Number(f.cantidad) > 0)) errores.push(`${f.codigo}: la cantidad tiene que ser mayor que 0.`);
      ["ancho", "alto", "profundidad", "desde_piso"].forEach((c) => {
        if (f[c] !== null && f[c] !== "" && !Number.isFinite(Number(f[c]))) errores.push(`${f.codigo}: "${c}" no es un número.`);
      });
    });
    const cods = filas.map((f) => String(f.codigo).trim());
    cods.filter((c, i) => c && cods.indexOf(c) !== i).forEach((c) => errores.push(`El código ${c} está repetido en lo que querés pasar.`));
    return errores;
  };

  const pasar = (filas) => {
    const errores = validar(filas);
    if (errores.length) {
      setAviso(`No se pasó nada. Corregí esto: ${errores.join(" · ")}`);
      return;
    }
    const limpias = filas.map((f) => ({
      ...f,
      codigo: String(f.codigo).trim(),
      cantidad: Number(f.cantidad),
      ancho: numOrNull(f.ancho),
      alto: numOrNull(f.alto),
      profundidad: numOrNull(f.profundidad),
      desde_piso: numOrNull(f.desde_piso),
    }));
    onPasar(limpias);
    const uids = new Set(limpias.map((f) => f.uid));
    setPendientes((prev) => prev.filter((p) => !uids.has(p.uid)));
    setSeleccion({});
    const sinProducto = limpias.filter((f) => !f.producto).length;
    const sinPrecio = limpias.filter((f) => f.producto && precioDe(f.producto, f.destino, f.linea).sinPrecio).length;
    setAviso(
      `${limpias.length} módulo(s) guardados en la solapa y pasados a presupuesto.` +
        (sinProducto ? ` ${sinProducto} sin producto quedaron en $0.` : "") +
        (sinPrecio ? ` ${sinPrecio} con producto sin precio en la línea activa.` : "") +
        (sinProducto || sinPrecio ? " Revisalos en la lista de abajo o en Presupuesto." : ""),
    );
  };

  const quitar = (filas) => {
    if (!window.confirm(`¿Quitar ${filas.length} módulo(s) pendientes? No se pasan al presupuesto.`)) return;
    const uids = new Set(filas.map((f) => f.uid));
    setPendientes((prev) => prev.filter((p) => !uids.has(p.uid)));
    setSeleccion({});
  };

  const familias = tab === "cocina" ? ["bajomesadas", "alacenas"] : ["placard"];

  return (
    <div style={{ marginBottom: 14, padding: deEstaSolapa.length ? 10 : 0, border: deEstaSolapa.length ? "1px solid #ffcc80" : "none", borderRadius: 8, background: deEstaSolapa.length ? "#fffaf2" : undefined }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <button style={btn("#0a3a5c")} onClick={() => setModal(true)}>
          ⬆ Importar módulos de obra
        </button>
        {deEstaSolapa.length > 0 && (
          <>
            <b style={{ fontSize: 13 }}>{deEstaSolapa.length} módulo(s) importados pendientes de revisar</b>
            <button style={btn("#2e7d32", elegidas.length > 0)} disabled={!elegidas.length} onClick={() => pasar(elegidas)}>
              Guardar y pasar a presupuesto ({elegidas.length})
            </button>
            <button style={btn("#546e7a")} onClick={() => setSeleccion(Object.fromEntries(deEstaSolapa.map((f) => [f.uid, true])))}>
              Seleccionar todos
            </button>
            <button style={btn("#b71c1c", elegidas.length > 0)} disabled={!elegidas.length} onClick={() => quitar(elegidas)}>
              Quitar
            </button>
          </>
        )}
        {onReiniciar && (pendientes.length > 0 || (yaPasados?.size ?? 0) > 0) && (
          <button
            style={btn("#8e0000")}
            title="Borra TODOS los módulos de obra: los pendientes y los que ya se pasaron a Cocina / Placard (los que tienen código de módulo, ej. 'L2 · ...'). Los ítems cargados a mano no se tocan."
            onClick={() => {
              const nPasados = yaPasados?.size ?? 0;
              if (
                !window.confirm(
                  `Reiniciar los módulos de obra:\n\n` +
                    `- ${pendientes.length} pendiente(s) del panel (Cocina y Placard)\n` +
                    `- ${nPasados} módulo(s) ya pasados a Cocina / Placard (los que tienen código, ej. "L2 · ...")\n\n` +
                    `Los ítems cargados a mano no se tocan. Después importá el JSON de nuevo y apretá Guardar para que quede en el presupuesto.\n\n¿Seguro?`,
                )
              )
                return;
              onReiniciar();
              setSeleccion({});
              ultimoAvisoAuto.current = "";
              setAviso(`Se borraron ${pendientes.length} pendiente(s) y ${nPasados} módulo(s) de obra de las solapas. Importá el JSON de nuevo.`);
            }}
          >
            ⟲ Reiniciar módulos de obra
          </button>
        )}
        {!cargandoCatalogo && Object.values(listas).some((l) => (l ?? []).length) && (
          <button
            style={btn("#546e7a")}
            title="Baja un .json con los artículos de Bajomesada, Alacena y Placard (nombre, código por línea, medidas y líneas con precio), para armar las reglas de elección automática"
            onClick={() => {
              const datos = Object.fromEntries(
                Object.entries(listas).map(([k, l]) => [
                  FAMILIA_BD[k] ?? k,
                  (l ?? []).map((a) => ({
                    articulo: a.articulo,
                    codartint: a.codartint ?? a.CODARTINT ?? null,
                    codartintPorLinea: a.codartintPorLinea ?? null,
                    ancho: a.ancho ?? a.ANCHO ?? null,
                    alto: a.alto ?? a.ALTO ?? null,
                    profundidad: a.profundidad ?? a.PROFUNDIDAD ?? null,
                    lineasConPrecio: Object.keys(a.precios ?? {}),
                  })),
                ]),
              );
              const blob = new Blob([JSON.stringify(datos, null, 1)], { type: "application/json" });
              const url = URL.createObjectURL(blob);
              const el = document.createElement("a");
              el.href = url;
              el.download = "catalogo_cocina_placard.json";
              document.body.appendChild(el);
              el.click();
              el.remove();
              setTimeout(() => URL.revokeObjectURL(url), 1000);
            }}
          >
            ⬇ Descargar catálogo
          </button>
        )}
        {otraSolapa > 0 && (
          <span style={{ fontSize: 12, color: "#777" }}>
            Hay {otraSolapa} pendiente(s) más en la solapa {tab === "cocina" ? "Placard" : "Cocina"}.
          </span>
        )}
      </div>

      {aviso && (
        <p style={{ fontSize: 13, margin: "8px 0 0", color: aviso.startsWith("No se pasó") ? "#b71c1c" : "#2e7d32" }}>
          {aviso} <button onClick={() => setAviso("")} style={{ fontSize: 11 }}>✕</button>
        </p>
      )}

      {deEstaSolapa.length > 0 && errorCatalogo && <p style={{ fontSize: 12, color: "#b71c1c", margin: "6px 0 0" }}>{errorCatalogo}</p>}
      {deEstaSolapa.length > 0 && (
        <div style={{ margin: "10px 0 0", padding: "8px 10px", background: "#fff", border: "1px solid #c8dae8", borderRadius: 6 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: "#0a3a5c", marginBottom: 6 }}>
            Línea por ambiente <span style={{ fontWeight: 400, color: "#777" }}>(con qué línea de precios se cotizan los muebles de cada ambiente; queda guardada en cada ítem)</span>
          </div>
          {(() => {
            const l = lineaDeTodos();
            return (
              <label style={{ fontSize: 12, display: "flex", alignItems: "center", gap: 6, marginBottom: 8, paddingBottom: 8, borderBottom: "1px dashed #c8dae8" }}>
                <b style={{ minWidth: 110, color: "#0a3a5c" }}>Todos los ambientes</b>
                <select
                  value={l ?? "__varias"}
                  onChange={(e) => ponerLineaTodos(e.target.value)}
                  style={{ fontSize: 12, fontWeight: 600, color: l === "" ? "#888" : "#0a3a5c" }}
                >
                  {l === null && <option value="__varias" disabled>distintas</option>}
                  <option value="">{lineaPrincipal != null ? `Encabezado (línea ${lineaPrincipal})` : "Encabezado (sin línea)"}</option>
                  {lineasOpc.map((o) => (
                    <option key={o} value={o}>Línea {o}</option>
                  ))}
                </select>
                <span style={{ color: "#777" }}>(todos los pendientes, en Cocina y Placard; los de línea fija, como el LED, no cambian)</span>
              </label>
            );
          })()}
          <div style={{ display: "flex", flexWrap: "wrap", gap: "6px 16px" }}>
            {ambientesSolapa.map((amb) => {
              const l = lineaDeAmbiente(amb);
              return (
                <label key={amb} style={{ fontSize: 12, display: "flex", alignItems: "center", gap: 6 }}>
                  <span style={{ minWidth: 110 }}>{amb}</span>
                  <select
                    value={l ?? "__varias"}
                    onChange={(e) => ponerLineaAmbiente(amb, e.target.value)}
                    style={{ fontSize: 12, color: l === "" ? "#888" : "#0a3a5c" }}
                  >
                    {l === null && <option value="__varias" disabled>distintas</option>}
                    <option value="">{lineaPrincipal != null ? `Encabezado (línea ${lineaPrincipal})` : "Encabezado (sin línea)"}</option>
                    {lineasOpc.map((o) => (
                      <option key={o} value={o}>Línea {o}</option>
                    ))}
                  </select>
                </label>
              );
            })}
          </div>
          {lineaPrincipal == null && deEstaSolapa.some((f) => f.linea == null) && (
            <div style={{ fontSize: 12, color: "#b71c1c", marginTop: 6 }}>
              No hay líneas activas en el Encabezado: los ambientes que quedan en "Encabezado" van a pasar sin precio. Elegiles una línea.
            </div>
          )}
        </div>
      )}

      {familias.map((fam) => (
        <TablaPendientes
          key={fam}
          titulo={DESTINOS[fam].label}
          filas={deEstaSolapa.filter((f) => f.destino === fam)}
          seleccion={seleccion}
          setSeleccion={setSeleccion}
          cambiar={cambiar}
          yaPasados={yaPasados}
          listas={listas}
          cargando={cargandoCatalogo}
          precioDe={precioDe}
          copiarProducto={copiarProducto}
          copiarAIguales={copiarAIguales}
          contarIguales={contarIguales}
        />
      ))}

      {modal && (
        <ModalImportar
          onCerrar={() => setModal(false)}
          onCargar={cargar}
          pendientes={pendientes}
          yaPasados={yaPasados}
          lineasOpc={lineasOpc}
          lineaPrincipal={lineaPrincipal}
        />
      )}
    </div>
  );
}
