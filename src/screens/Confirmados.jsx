import { useState, useEffect, useRef, useMemo, useLayoutEffect } from "react";
import { createPortal } from "react-dom";
import DataTable from "../Component/DataTable";
import ScreenHeader from "../Component/ScreenHeader";
import StatCards from "../Component/StatCards";
import ConfirmDelete from "../Component/ConfirmDelete";
import FotosPresupuestoModal from "../Component/FotosPresupuestoModal"; // está en screens/, no en Component/
import { generarRemitoWord } from "../word/wordRemito";
import { generarPdfRemitoOficial } from "../pdf/pdfRemitoOficial";
import { generarRemitoExcel } from "../excel/excelRemito";

const API = "https://integral-backend-production.up.railway.app";

// ── Pantalla de la tabla `confirmados` ────────────────────────────────────
//
// `confirmados` es la copia congelada de los ítems de cada revisión en el
// momento de confirmarla (ver tabla-presupuestos_routes.js). Es la única
// fuente de la que se sincroniza `produccion`.
//
// Esta pantalla:
//  1. Lista las revisiones confirmadas   → GET /tabla-presupuestos/revisiones-confirmadas
//  2. Al hacer clic en una, abre sus ítems → GET /confirmados/:numeropres/:revision
//  3. Edita un campo al salir del input   → PUT /confirmados/:id
//     (producto, grupo, color, código de artículo, medidas y cantidad se
//     propagan solos a la fila de producción vinculada; módulo, codpro y
//     las etapas de producción no se tocan)
//  4. Agrega un ítem NUEVO a la obra      → POST /confirmados
//     (lo suma a confirmados y lo envía a Producción como fila nueva del
//     mismo cliente; todo o nada). Producto y código se eligen del catálogo
//     de `articulos` (GET /productos) o se escriben a mano si es un ítem nuevo
//  5. Elimina un ítem                     → DELETE /confirmados/:id
//     (NO borra la fila de producción: solo la desvincula)
//  6. Quita una revisión de Confirmados   → DELETE /confirmados/:numeropres/:revision
//     (borra sus ítems de `confirmados` y la deja como NO confirmada; los
//     ítems del presupuesto y las filas de producción no se borran)
//
// `onInicio` (opcional): función que lleva a la pantalla de inicio. Si el
// padre no la pasa, el botón "Inicio" navega a la raíz del sitio ("/").

const FUENTE = "'Space Mono', monospace";
const CAMPOS_NUMERICOS = ["ancho", "alto", "profundidad", "cantidad"];

const fmtNumPres = (n) =>
  n != null && n !== "" ? String(n).padStart(4, "0") : "—";

// Fechas tipo "2026-03-01..." → "01/03/2026" sin pasar por Date (evita el
// corrimiento de un día por zona horaria).
const fmtFecha = (v) => {
  if (!v) return "—";
  const m = String(v).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(v);
};

const fmtFechaHora = (v) => {
  if (!v) return "—";
  const d = new Date(v);
  return Number.isNaN(d.getTime())
    ? String(v)
    : d.toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short" });
};

const fmtMonto = (v) =>
  v == null || v === ""
    ? "—"
    : "$ " +
      Number(v).toLocaleString("es-AR", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });

// Fecha de hoy en formato YYYY-MM-DD (lo que espera un <input type="date">).
const hoyISO = () => {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

// Medidas de un ítem para el remito: "60 × 80 × 45 cm" (solo las que tengan
// valor). Los DECIMAL de MySQL llegan como "60.00": Number() los deja en 60.
const fmtMedidas = (it) => {
  const partes = [it.ancho, it.alto, it.profundidad]
    .filter((v) => v != null && String(v).trim() !== "" && Number(v) > 0)
    .map((v) => String(Number(v)));
  return partes.length ? `${partes.join(" × ")} cm` : "";
};

// ── Selector de artículos (catálogo `articulos`) ──────────────────────────
//
// Input con lista desplegable que filtra el catálogo por nombre o código.
// Elegir una opción llama a `onElegir(articulo)`; si lo escrito no está en el
// catálogo se puede seguir tal cual (ítem nuevo, texto libre).
//
// Va definido acá afuera (a nivel módulo) a propósito: si estuviera dentro de
// `Confirmados` se re-crearía en cada render y el input perdería el foco en
// cada tecla.

const MAX_OPCIONES = 50;

function ArticuloCombo({
  label,
  value,
  onTexto,
  onElegir,
  catalogo,
  estadoCatalogo,
  errorCatalogo,
  estiloInput,
  maxLength = 255,
}) {
  const [abierto, setAbierto] = useState(false);
  const [activo, setActivo] = useState(-1);
  const listaRef = useRef(null);

  const texto = String(value ?? "");
  const t = texto.trim().toLowerCase();

  const opciones = useMemo(() => {
    if (!t) return catalogo.slice(0, MAX_OPCIONES);
    const palabras = t.split(/\s+/);
    const res = [];
    for (const a of catalogo) {
      if (palabras.every((p) => a.hay.includes(p))) {
        res.push(a);
        if (res.length >= MAX_OPCIONES) break;
      }
    }
    return res;
  }, [t, catalogo]);

  const hayExacto =
    !!t &&
    catalogo.some(
      (a) => a.nombre.toLowerCase() === t || a.codartint.toLowerCase() === t,
    );
  const mostrarComoNuevo = !!t && !hayExacto && estadoCatalogo === "ok";
  const total = opciones.length + (mostrarComoNuevo ? 1 : 0);

  useEffect(() => {
    if (activo < 0) return;
    listaRef.current?.children[activo]?.scrollIntoView({ block: "nearest" });
  }, [activo]);

  const elegir = (a) => {
    onElegir(a);
    setAbierto(false);
    setActivo(-1);
  };

  const handleKeyDown = (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setAbierto(true);
      setActivo((i) => Math.min(i + 1, total - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActivo((i) => Math.max(i - 1, -1));
    } else if (e.key === "Enter") {
      if (abierto && activo >= 0 && activo < opciones.length) {
        e.preventDefault();
        elegir(opciones[activo]);
      } else {
        setAbierto(false);
      }
    } else if (e.key === "Escape") {
      if (abierto) {
        e.stopPropagation();
        setAbierto(false);
      }
    }
  };

  const filaBase = {
    padding: "6px 10px",
    fontSize: 12,
    fontFamily: FUENTE,
    cursor: "pointer",
    color: "#0a3a5c",
  };

  return (
    <div style={{ position: "relative", fontSize: 11, color: "#5a86ab" }}>
      <span>{label}</span>
      <input
        type="text"
        role="combobox"
        aria-expanded={abierto}
        aria-label={label}
        autoComplete="off"
        value={texto}
        maxLength={maxLength}
        onChange={(e) => {
          onTexto(e.target.value);
          setAbierto(true);
          setActivo(-1);
        }}
        onFocus={() => setAbierto(true)}
        onBlur={() => setAbierto(false)}
        onKeyDown={handleKeyDown}
        style={{ ...estiloInput, display: "block", marginTop: 2 }}
      />

      {abierto && (
        <div
          ref={listaRef}
          style={{
            position: "absolute",
            top: "100%",
            left: 0,
            zIndex: 30,
            width: "max(100%, 340px)",
            maxWidth: "min(480px, 80vw)",
            maxHeight: 240,
            overflowY: "auto",
            marginTop: 2,
            background: "#fff",
            border: "1.5px solid #b8d6ef",
            borderRadius: 4,
            boxShadow: "0 4px 14px rgba(10,58,92,0.18)",
          }}
        >
          {estadoCatalogo === "cargando" && (
            <div style={{ ...filaBase, cursor: "default", color: "#4a8ab5" }}>
              ⏳ Cargando artículos...
            </div>
          )}
          {estadoCatalogo === "error" && (
            <div style={{ ...filaBase, cursor: "default", color: "#c0392b" }}>
              ⚠ No se pudo cargar el catálogo{errorCatalogo ? ` (${errorCatalogo})` : ""}.
              Podés escribir el ítem a mano.
            </div>
          )}
          {estadoCatalogo === "ok" && opciones.length === 0 && !mostrarComoNuevo && (
            <div style={{ ...filaBase, cursor: "default", color: "#8aabb8" }}>
              No hay artículos en el catálogo.
            </div>
          )}

          {opciones.map((a, i) => (
            <div
              key={`${a.codartint}-${i}`}
              // onMouseDown (no onClick) para elegir antes de que el input pierda el foco
              onMouseDown={(e) => {
                e.preventDefault();
                elegir(a);
              }}
              onMouseEnter={() => setActivo(i)}
              style={{ ...filaBase, background: i === activo ? "#eaf3fb" : "#fff" }}
            >
              <span style={{ color: "#4a8ab5", fontWeight: 700, marginRight: 8 }}>
                {a.codartint || "—"}
              </span>
              {a.nombre}
            </div>
          ))}

          {mostrarComoNuevo && (
            <div
              onMouseDown={(e) => {
                e.preventDefault();
                setAbierto(false);
                setActivo(-1);
              }}
              onMouseEnter={() => setActivo(opciones.length)}
              style={{
                ...filaBase,
                borderTop: opciones.length ? "1px solid #d6e6f5" : "none",
                fontWeight: 700,
                background: activo === opciones.length ? "#eaf3fb" : "#f5faff",
              }}
            >
              ＋ Usar «{texto.trim()}» como ítem nuevo
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ── Selector de color / material con búsqueda ─────────────────────────────
//
// Reemplaza al <select> de colores de melamina: se escribe y la lista se
// filtra por palabras (sin importar el orden, mayúsculas ni tildes: "nogal
// lincoln" encuentra "M.E.18 H1714 ST19 Nogal Lincoln"). Enter (o Tab, si ya
// se escribió algo) elige la opción resaltada, que al tipear es siempre la
// primera coincidencia. Si lo escrito no coincide con nada y se sale del
// campo, vuelve al valor anterior (solo se pueden elegir colores del
// catálogo); para dejarlo vacío está la opción "— Sin color".
//
// La lista se dibuja en un portal con position: fixed porque en la tabla de
// ítems el contenedor tiene scroll (overflow) y recortaría una lista
// absoluta. Va definido a nivel módulo por la misma razón que ArticuloCombo
// (si no, el input perdería el foco en cada tecla).

const normalizar = (v) =>
  String(v ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

function ColorCombo({ value, opciones, onElegir, estiloInput, ariaLabel = "Color" }) {
  const [abierto, setAbierto] = useState(false);
  const [borrador, setBorrador] = useState(null); // null = no se está tipeando
  const [activo, setActivo] = useState(-1);
  const [pos, setPos] = useState(null);
  const inputRef = useRef(null);
  const listaRef = useRef(null);

  const t = normalizar(borrador ?? "").trim();

  // Lo guardado es un codartint; se muestra el nombre. Si no coincide con
  // ningún codartint se busca por nombre (datos viejos) y, si tampoco, se
  // muestra el valor tal cual.
  const etiqueta = useMemo(() => {
    const v = String(value ?? "");
    if (!v) return "";
    const m =
      opciones.find((c) => c.codartint === v) ?? opciones.find((c) => c.articulo === v);
    return m ? m.articulo : v;
  }, [value, opciones]);

  const indice = useMemo(
    () => opciones.map((c) => ({ c, hay: normalizar(`${c.articulo} ${c.codartint ?? ""}`) })),
    [opciones],
  );

  const lista = useMemo(() => {
    if (!t) return [{ vacio: true }, ...opciones.slice(0, MAX_OPCIONES).map((c) => ({ c }))];
    const palabras = t.split(/\s+/);
    const res = [];
    for (const x of indice) {
      if (palabras.every((p) => x.hay.includes(p))) {
        res.push({ c: x.c });
        if (res.length >= MAX_OPCIONES) break;
      }
    }
    return res;
  }, [t, opciones, indice]);

  const calcularPos = () => {
    const el = inputRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const arriba = window.innerHeight - r.bottom < 260 && r.top > 260;
    setPos({
      left: r.left,
      width: r.width,
      ...(arriba
        ? { bottom: window.innerHeight - r.top + 2 }
        : { top: r.bottom + 2 }),
    });
  };

  useLayoutEffect(() => {
    if (!abierto) return;
    calcularPos();
    window.addEventListener("scroll", calcularPos, true);
    window.addEventListener("resize", calcularPos);
    return () => {
      window.removeEventListener("scroll", calcularPos, true);
      window.removeEventListener("resize", calcularPos);
    };
  }, [abierto]);

  useEffect(() => {
    if (activo < 0) return;
    listaRef.current?.children[activo]?.scrollIntoView({ block: "nearest" });
  }, [activo]);

  const elegir = (x) => {
    onElegir(x.vacio ? "" : x.c.codartint);
    setBorrador(null);
    setAbierto(false);
    setActivo(-1);
  };

  const handleKeyDown = (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setAbierto(true);
      setActivo((i) => Math.min(i + 1, lista.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActivo((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      if (abierto && activo >= 0 && lista[activo]) {
        e.preventDefault();
        elegir(lista[activo]);
      } else {
        setAbierto(false);
      }
    } else if (e.key === "Tab") {
      // Tab también elige si se escribió algo y hay una coincidencia resaltada
      if (abierto && t && activo >= 0 && lista[activo]) elegir(lista[activo]);
    } else if (e.key === "Escape") {
      if (abierto) {
        e.stopPropagation();
        setAbierto(false);
        setBorrador(null);
      }
    }
  };

  const filaBase = {
    padding: "6px 10px",
    fontSize: 12,
    fontFamily: FUENTE,
    cursor: "pointer",
    color: "#0a3a5c",
  };

  return (
    <>
      <input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-expanded={abierto}
        aria-label={ariaLabel}
        autoComplete="off"
        placeholder="— Escribí para buscar"
        value={borrador ?? etiqueta}
        onChange={(e) => {
          setBorrador(e.target.value);
          setAbierto(true);
          setActivo(0); // la primera coincidencia queda lista para Enter
        }}
        onFocus={(e) => {
          e.target.select(); // la primera tecla reemplaza el valor actual
          setAbierto(true);
          setActivo(-1);
        }}
        onBlur={() => {
          setAbierto(false);
          setBorrador(null);
        }}
        onKeyDown={handleKeyDown}
        style={estiloInput}
      />

      {abierto &&
        pos &&
        createPortal(
          <div
            ref={listaRef}
            style={{
              position: "fixed",
              top: pos.top,
              bottom: pos.bottom,
              left: pos.left,
              zIndex: 1300,
              width: `max(${pos.width}px, 340px)`,
              maxWidth: "min(480px, 90vw)",
              maxHeight: 240,
              overflowY: "auto",
              background: "#fff",
              border: "1.5px solid #b8d6ef",
              borderRadius: 4,
              boxShadow: "0 4px 14px rgba(10,58,92,0.18)",
            }}
          >
            {lista.length === 0 && (
              <div style={{ ...filaBase, cursor: "default", color: "#8aabb8" }}>
                Ningún color coincide con «{borrador}».
              </div>
            )}
            {lista.map((x, i) => (
              <div
                key={x.vacio ? "vacio" : `${x.c.codartint}-${i}`}
                // onMouseDown (no onClick) para elegir antes de que el input pierda el foco
                onMouseDown={(e) => {
                  e.preventDefault();
                  elegir(x);
                }}
                onMouseEnter={() => setActivo(i)}
                style={{
                  ...filaBase,
                  background: i === activo ? "#eaf3fb" : "#fff",
                  color: x.vacio ? "#8aabb8" : "#0a3a5c",
                }}
              >
                {x.vacio ? "— Sin color" : x.c.articulo}
              </div>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}

export default function Confirmados({ authFetch, token, onInicio }) {
  // ── Lista de revisiones confirmadas ────────────────────────────────
  const [revisiones, setRevisiones] = useState([]);
  const [loading, setLoading] = useState(true);
  const [errorCarga, setErrorCarga] = useState(null);
  const [search, setSearch] = useState("");
  // Segundo filtro: busca dentro de los ÍTEMS de cada obra (se combina con
  // `search`). obrasConItem = Set de "numeropres-revision" que tienen un ítem
  // que coincide; null = sin segundo filtro.
  const [search2, setSearch2] = useState("");
  const [obrasConItem, setObrasConItem] = useState(null);
  const [buscandoItems, setBuscandoItems] = useState(false);

  // ── Panel con los ítems de una revisión ────────────────────────────
  const [abierta, setAbierta] = useState(null); // fila de `revisiones`
  // Fotos del presupuesto (presupuesto_imagenes) de la revisión de esa fila
  const [fotosPres, setFotosPres] = useState(null); // fila de `revisiones`
  const [items, setItems] = useState([]);
  const [itemsLoading, setItemsLoading] = useState(false);
  const [itemsError, setItemsError] = useState(null);
  const [filtroItems, setFiltroItems] = useState("");

  // Último valor guardado por ítem: evita un PUT si al salir del input no
  // cambió nada. Map<id, fila>.
  const guardados = useRef(new Map());
  const [guardandoCampo, setGuardandoCampo] = useState(null);
  const [errorCampo, setErrorCampo] = useState(null);

  const [aEliminar, setAEliminar] = useState(null);
  const [eliminando, setEliminando] = useState(false);

  // Baja de una revisión completa (fila de la lista principal)
  const [revAEliminar, setRevAEliminar] = useState(null);
  const [eliminandoRev, setEliminandoRev] = useState(false);

  // Alta de un ítem nuevo en la obra abierta
  const NUEVO_VACIO = {
    nombreart: "",
    codartint: "",
    grupo: "",
    color: "",
    ancho: "",
    alto: "",
    profundidad: "",
    cantidad: "1",
  };
  const [mostrarNuevo, setMostrarNuevo] = useState(false);
  const [nuevo, setNuevo] = useState(NUEVO_VACIO);
  const [agregando, setAgregando] = useState(false);
  const [resultadoNuevo, setResultadoNuevo] = useState(null); // { ok, texto }

  const [coloresMelamina, setColoresMelamina] = useState([]);

  // Color para todo el amoblamiento de la obra abierta (se aplica de una vez a los ítems visibles)
  const [colorMasivo, setColorMasivo] = useState("");
  const [aplicandoColor, setAplicandoColor] = useState(false);
  const [resultadoColor, setResultadoColor] = useState(null); // { ok, texto }

  // Catálogo de la tabla `articulos` para elegir producto/código en "Nuevo ítem".
  // Se carga una sola vez, la primera vez que se abre el formulario.
  const [catalogo, setCatalogo] = useState([]);
  const [estadoCatalogo, setEstadoCatalogo] = useState("idle"); // idle | cargando | ok | error
  const [errorCatalogo, setErrorCatalogo] = useState(null);

  // ── Carga ──────────────────────────────────────────────────────────

  const fetchRevisiones = () => {
    setLoading(true);
    setErrorCarga(null);
    authFetch(`${API}/tabla-presupuestos/revisiones-confirmadas`)
      .then(async (r) => {
        const data = await r.json().catch(() => null);
        if (!r.ok) throw new Error(data?.error || `HTTP ${r.status}`);
        setRevisiones(
          (Array.isArray(data) ? data : []).map((x) => ({
            ...x,
            id: `${x.numeropres}-${x.revision}`,
          })),
        );
      })
      .catch((e) => {
        console.error(e);
        setErrorCarga(e.message);
        setRevisiones([]);
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchRevisiones();
    authFetch(`${API}/articulos/colores-melamina`)
      .then((r) => r.json())
      .then((data) => setColoresMelamina(Array.isArray(data) ? data : []))
      .catch(() => setColoresMelamina([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!mostrarNuevo || estadoCatalogo !== "idle") return;
    setEstadoCatalogo("cargando");
    setErrorCatalogo(null);
    authFetch(`${API}/productos`)
      .then(async (r) => {
        const data = await r.json().catch(() => null);
        if (!r.ok) throw new Error(data?.error || `HTTP ${r.status}`);
        const lista = (Array.isArray(data) ? data : [])
          .map((a) => {
            const cod = String(a.codartint ?? a.codart ?? "").trim();
            const nom = String(a.articulo ?? a.nombreart ?? a.nombre ?? "").trim();
            return { codartint: cod, nombre: nom, hay: `${cod} ${nom}`.toLowerCase() };
          })
          .filter((a) => a.codartint || a.nombre)
          .sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
        setCatalogo(lista);
        setEstadoCatalogo("ok");
      })
      .catch((e) => {
        console.error("Error cargando artículos:", e);
        setErrorCatalogo(e.message);
        setEstadoCatalogo("error");
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mostrarNuevo]);

  const fetchItems = (numeropres, revision) => {
    setItemsLoading(true);
    setItemsError(null);
    authFetch(
      `${API}/confirmados/${encodeURIComponent(numeropres)}/${encodeURIComponent(revision)}`,
    )
      .then(async (r) => {
        const data = await r.json().catch(() => null);
        if (!r.ok) throw new Error(data?.error || `HTTP ${r.status}`);
        const lista = Array.isArray(data) ? data : [];
        guardados.current = new Map(lista.map((it) => [it.id, { ...it }]));
        setItems(lista);
      })
      .catch((e) => {
        console.error(e);
        setItemsError(e.message);
        setItems([]);
      })
      .finally(() => setItemsLoading(false));
  };

  const abrirRevision = (row) => {
    setAbierta(row);
    setFiltroItems(search2.trim());
    setErrorCampo(null);
    setMostrarNuevo(false);
    setNuevo(NUEVO_VACIO);
    setResultadoNuevo(null);
    setColorMasivo("");
    setResultadoColor(null);
    fetchItems(row.numeropres, row.revision);
  };

  const cerrarPanel = () => {
    setAbierta(null);
    setFiltroItems("");
    setItems([]);
    setItemsError(null);
    setErrorCampo(null);
    setAEliminar(null);
    setColorMasivo("");
    setResultadoColor(null);
  };

  // ── Edición inline ─────────────────────────────────────────────────

  const handleCampoChange = (id, campo, valor) => {
    setItems((prev) => prev.map((r) => (r.id === id ? { ...r, [campo]: valor } : r)));
  };

  const handleCampoBlur = async (row, campo) => {
    const anterior = guardados.current.get(row.id)?.[campo];
    if (String(anterior ?? "") === String(row[campo] ?? "")) return;

    const key = `${row.id}-${campo}`;
    let valor = row[campo];
    if (valor === "" || valor === undefined) valor = null;
    if (valor !== null && CAMPOS_NUMERICOS.includes(campo)) {
      valor = Number(valor);
      if (Number.isNaN(valor)) {
        setErrorCampo(key);
        return;
      }
    }

    setGuardandoCampo(key);
    setErrorCampo(null);
    try {
      const res = await authFetch(`${API}/confirmados/${row.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [campo]: valor }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      guardados.current.set(row.id, { ...guardados.current.get(row.id), [campo]: row[campo] });
    } catch (e) {
      console.error(`Error guardando ${campo}:`, e);
      setErrorCampo(key);
    } finally {
      setGuardandoCampo(null);
    }
  };

  // ── Alta de un ítem nuevo ──────────────────────────────────────────

  const agregarItem = async () => {
    setResultadoNuevo(null);
    if (!nuevo.nombreart.trim() && !nuevo.codartint.trim()) {
      setResultadoNuevo({ ok: false, texto: "Completá el producto o el código de artículo." });
      return;
    }
    setAgregando(true);
    try {
      const res = await authFetch(`${API}/confirmados`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...nuevo,
          numeropres: abierta.numeropres,
          revision: abierta.revision,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

      const n = data.produccion?.insertados;
      setResultadoNuevo({
        ok: true,
        texto:
          n > 0
            ? "✓ Ítem agregado a la obra y enviado a Producción como fila nueva."
            : "✓ Ítem agregado a la obra y vinculado con una fila de Producción que ya existía.",
      });
      setNuevo(NUEVO_VACIO);
      fetchItems(abierta.numeropres, abierta.revision);
    } catch (e) {
      console.error("Error agregando ítem a confirmados:", e);
      setResultadoNuevo({ ok: false, texto: e.message });
    } finally {
      setAgregando(false);
    }
  };

  // ── Duplicar un ítem ───────────────────────────────────────────────
  // Reusa el mismo POST /confirmados que "Nuevo ítem", con los datos de la
  // fila elegida: así el backend lo trata igual que un alta (obra + Producción).

  const [duplicandoId, setDuplicandoId] = useState(null);

  const [reenviando, setReenviando] = useState(false);

  const reenviarAProduccion = async () => {
    if (reenviando || !abierta) return;
    setReenviando(true);
    try {
      const res = await authFetch(
        `${API}/confirmados/reenviar-produccion/${abierta.numeropres}/${abierta.revision}`,
        { method: "POST" },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      alert(
        `Producción actualizada: ${data.insertados ?? 0} ítem(s) nuevo(s), ${data.actualizados ?? 0} actualizado(s).`,
      );
    } catch (e) {
      console.error("Error reenviando a producción:", e);
      alert(`No se pudo reenviar a Producción: ${e.message}`);
    } finally {
      setReenviando(false);
    }
  };

  const vacioANull = (v) =>
    v === undefined || v === null || String(v).trim() === "" ? null : v;

  const duplicarItem = async (row) => {
    if (duplicandoId != null) return;
    setDuplicandoId(row.id);
    try {
      const res = await authFetch(`${API}/confirmados`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          nombreart: row.nombreart ?? "",
          codartint: row.codartint ?? "",
          grupo: row.grupo ?? "",
          color: row.color ?? "",
          // Medidas vacías van como null: MySQL rechaza '' en columnas DECIMAL
          ancho: vacioANull(row.ancho),
          alto: vacioANull(row.alto),
          profundidad: vacioANull(row.profundidad),
          cantidad: row.cantidad ?? "1",
          numeropres: abierta.numeropres,
          revision: abierta.revision,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      fetchItems(abierta.numeropres, abierta.revision);
    } catch (e) {
      console.error("Error duplicando ítem:", e);
      alert(`No se pudo duplicar el ítem: ${e.message}`);
    } finally {
      setDuplicandoId(null);
    }
  };

  // ── Baja de un ítem ────────────────────────────────────────────────

  const handleDelete = async () => {
    if (!aEliminar) return;
    setEliminando(true);
    try {
      const res = await authFetch(`${API}/confirmados/${aEliminar.id}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      guardados.current.delete(aEliminar.id);
      setItems((prev) => prev.filter((r) => r.id !== aEliminar.id));
      setAEliminar(null);
    } catch (e) {
      console.error("Error borrando ítem de confirmados:", e);
      alert("No se pudo borrar el ítem. Revisá la consola.");
    } finally {
      setEliminando(false);
    }
  };

  // ── Baja de una revisión completa ──────────────────────────────────

  const handleDeleteRevision = async () => {
    if (!revAEliminar) return;
    setEliminandoRev(true);
    try {
      const res = await authFetch(
        `${API}/confirmados/${encodeURIComponent(revAEliminar.numeropres)}/${encodeURIComponent(revAEliminar.revision)}`,
        { method: "DELETE" },
      );
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error || `HTTP ${res.status}`);
      }
      setRevisiones((prev) => prev.filter((r) => r.id !== revAEliminar.id));
      if (abierta?.id === revAEliminar.id) cerrarPanel();
      setRevAEliminar(null);
    } catch (e) {
      console.error("Error borrando revisión de confirmados:", e);
      alert(`No se pudo borrar la revisión: ${e.message}`);
    } finally {
      setEliminandoRev(false);
    }
  };

  // ── Remito ─────────────────────────────────────────────────────────
  // Se arma con los ítems de `confirmados` de la revisión abierta (los que
  // ya están cargados en `items`). El usuario puede bajar la cantidad de
  // cada ítem (entrega parcial) o ponerla en 0 para dejarlo afuera.
  //   - "traslado": .docx propio para acompañar la mercadería.
  //   - "oficial":  PDF para imprimir sobre el talonario pre-impreso.
  //   - "excel":    .xlsx con cantidad, código, descripción, material y medidas.
  // OJO: no se guarda nada en /remitos (ese endpoint pide
  // tabla_presupuesto_id, que `confirmados` no trae), así que estos remitos
  // salen sin número ni control de pendientes.
  const [modalRemito, setModalRemito] = useState(false);
  const [tipoRemito, setTipoRemito] = useState("traslado");
  const [cantidadesRemito, setCantidadesRemito] = useState({});
  const [fechaRemito, setFechaRemito] = useState(hoyISO());
  const [observacionesRemito, setObservacionesRemito] = useState("");
  const [errorRemito, setErrorRemito] = useState("");

  const abrirRemito = () => {
    const c = {};
    items.forEach((it) => {
      const n = Number(it.cantidad);
      c[it.id] = Number.isFinite(n) && n > 0 ? String(n) : "1";
    });
    setCantidadesRemito(c);
    setFechaRemito(hoyISO());
    setObservacionesRemito("");
    setErrorRemito("");
    setTipoRemito("traslado");
    setModalRemito(true);
  };

  // Material del ítem = su color (se guarda el codartint del catálogo de
  // melaminas; acá se muestra el nombre). Si no está en el catálogo (datos
  // viejos) se devuelve el valor tal cual.
  const materialDe = (it) => {
    const v = String(it.color ?? "");
    if (!v) return "";
    const m =
      coloresMelamina.find((c) => c.codartint === v) ??
      coloresMelamina.find((c) => c.articulo === v);
    return m ? m.articulo : v;
  };

  const cantidadRemitoNum = (id) =>
    parseFloat(String(cantidadesRemito[id] ?? "").replace(",", ".")) || 0;

  const generarRemito = async () => {
    const itemsRemito = items
      .map((it) => ({ it, cantidad: cantidadRemitoNum(it.id) }))
      .filter((x) => x.cantidad > 0)
      .map(({ it, cantidad }) => ({
        cantidad,
        codigo: it.codartint || it.codpro || "",
        descripcion: it.nombreart ?? "",
        medidas: fmtMedidas(it),
        material: materialDe(it),
        // Campos sueltos por si el generador los usa por separado
        nombreart: it.nombreart ?? "",
        tipo: it.tipo ?? "",
        grupo: it.grupo ?? "",
        color: it.color ?? "",
        ancho: it.ancho,
        alto: it.alto,
        profundidad: it.profundidad,
      }));

    if (!itemsRemito.length) {
      setErrorRemito("Ingresá una cantidad mayor a cero en al menos un ítem.");
      return;
    }
    if (!fechaRemito) {
      setErrorRemito("Elegí una fecha para el remito.");
      return;
    }

    if (tipoRemito === "oficial") {
      generarPdfRemitoOficial({
        fecha: fechaRemito,
        numeroRemito: null, // TODO: falta definir numeración del talonario oficial
        cliente: abierta.nombre,
        domrem: abierta.domrem,
        domicilio_fiscal: abierta.domicilio_fiscal ?? abierta["domicilio fiscal"],
        domicilio: abierta.direccion,
        localidad: abierta.localidad,
        telefono: abierta.telefono1 || abierta.telefono2 || "",
        numeropres: abierta.numeropres,
        items: itemsRemito,
      });
    } else if (tipoRemito === "excel") {
      try {
        await generarRemitoExcel({
          numeroRemito: null,
          numeropres: abierta.numeropres,
          revision: abierta.revision,
          fecha: fechaRemito,
          cliente: abierta.nombre,
          domicilio: abierta.direccion,
          telefono1: abierta.telefono1,
          telefono2: abierta.telefono2,
          observaciones: observacionesRemito,
          items: itemsRemito,
        });
      } catch (err) {
        console.error("Error generando el remito en Excel:", err);
        setErrorRemito("No se pudo generar el Excel: " + (err?.message || "error desconocido"));
        return;
      }
    } else {
      generarRemitoWord({
        numeroRemito: null,
        numeropres: abierta.numeropres,
        revision: abierta.revision,
        fecha: fechaRemito,
        cliente: abierta.nombre,
        domicilio: abierta.direccion,
        telefono1: abierta.telefono1,
        telefono2: abierta.telefono2,
        observaciones: observacionesRemito,
        items: itemsRemito,
      });
    }
    setModalRemito(false);
  };

  // ── Segundo filtro: obras con algún ítem que coincide (con debounce) ──
  useEffect(() => {
    const q2 = search2.trim();
    if (!q2) {
      setObrasConItem(null);
      setBuscandoItems(false);
      return;
    }
    setBuscandoItems(true);
    let cancelado = false;
    const t = setTimeout(() => {
      authFetch(`${API}/confirmados/buscar-items?q=${encodeURIComponent(q2)}`)
        .then(async (r) => {
          const data = await r.json().catch(() => null);
          if (!r.ok) throw new Error(data?.error || `HTTP ${r.status}`);
          if (cancelado) return;
          setObrasConItem(
            new Set((Array.isArray(data) ? data : []).map((x) => `${x.numeropres}-${x.revision}`)),
          );
        })
        .catch((e) => {
          console.error(e);
          if (!cancelado) setObrasConItem(new Set());
        })
        .finally(() => { if (!cancelado) setBuscandoItems(false); });
    }, 350);
    return () => { cancelado = true; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search2]);

  // ── Filtro de la lista ─────────────────────────────────────────────

  const q = search.trim().toLowerCase();
  const filtered = revisiones.filter(
    (r) =>
      (!q ||
        String(r.numeropres ?? "").toLowerCase().includes(q) ||
        fmtNumPres(r.numeropres).includes(q) ||
        String(r.nombre ?? "").toLowerCase().includes(q) ||
        String(r.direccion ?? "").toLowerCase().includes(q)) &&
      (!obrasConItem || obrasConItem.has(`${r.numeropres}-${r.revision}`)),
  );
  const totalObras = new Set(revisiones.map((r) => r.numeropres)).size;

  // ── Estilos ────────────────────────────────────────────────────────

  const estiloInput = (id, campo, ancho = "100px") => ({
    width: "100%",
    maxWidth: ancho,
    padding: "4px 8px",
    fontSize: "12px",
    fontFamily: FUENTE,
    border: `1.5px solid ${errorCampo === `${id}-${campo}` ? "#e57373" : "#b8d6ef"}`,
    borderRadius: "4px",
    background: guardandoCampo === `${id}-${campo}` ? "#fffbe6" : "#fff",
    color: "#0a3a5c",
  });

  const inputTexto = (row, campo, ancho, maxLength = 255) => (
    <input
      type="text"
      value={row[campo] ?? ""}
      onChange={(e) => handleCampoChange(row.id, campo, e.target.value)}
      onBlur={() => handleCampoBlur(row, campo)}
      maxLength={maxLength}
      style={estiloInput(row.id, campo, ancho)}
    />
  );

  const inputNumero = (row, campo) => (
    <input
      type="number"
      step="any"
      value={row[campo] ?? ""}
      onChange={(e) => handleCampoChange(row.id, campo, e.target.value)}
      onBlur={() => handleCampoBlur(row, campo)}
      style={estiloInput(row.id, campo, "90px")}
    />
  );

  // ── Columnas ───────────────────────────────────────────────────────

  const columnasRevisiones = [
    { key: "numeropres", label: "Presup.", render: (v) => fmtNumPres(v) },
    { key: "revision", label: "Rev.", render: (v) => v ?? "—" },
    { key: "nombre", label: "Cliente", render: (v) => v ?? "—" },
    { key: "direccion", label: "Dirección", render: (v) => v ?? "—" },
    { key: "fecha", label: "Fecha", render: (v) => fmtFecha(v) },
    { key: "total1", label: "Total", render: (v) => fmtMonto(v) },
    {
      key: "fotos",
      label: "Fotos",
      render: (v, row) => (
        <button
          // stopPropagation: si no, el clic también abriría el panel de la fila
          onClick={(e) => {
            e.stopPropagation();
            setFotosPres(row);
          }}
          title="Ver las fotos del presupuesto"
          style={{
            border: "1px solid #b8cfe0",
            background: "none",
            color: "#3a7abf",
            borderRadius: 4,
            padding: "3px 8px",
            cursor: "pointer",
            fontSize: 12,
            whiteSpace: "nowrap",
          }}
        >
          📸 Fotos
        </button>
      ),
    },
    {
      key: "eliminar",
      label: "",
      render: (v, row) => (
        <button
          // stopPropagation: si no, el clic también abriría el panel de la fila
          onClick={(e) => {
            e.stopPropagation();
            setRevAEliminar(row);
          }}
          title="Quitar de Confirmados"
          style={{
            border: "1px solid #f0a0a0",
            background: "#fdf0f0",
            color: "#c0392b",
            borderRadius: 4,
            padding: "3px 8px",
            cursor: "pointer",
            fontSize: 12,
          }}
        >
          🗑
        </button>
      ),
    },
  ];

  // Filtro del modal: cada palabra escrita debe aparecer en alguna columna
  // visible del ítem (sin distinguir mayúsculas ni tildes).
  const itemsFiltrados = useMemo(() => {
    const palabras = normalizar(filtroItems).split(/\s+/).filter(Boolean);
    if (palabras.length === 0) return items;
    return items.filter((it) => {
      const texto = normalizar(
        [
          it.id,
          it.codpro,
          it.codigo_produccion ?? "Sin código",
          it.nombreart,
          it.grupo,
          it.codartint,
          it.color,
          it.ancho,
          it.alto,
          it.profundidad,
          it.cantidad,
        ].join(" "),
      );
      return palabras.every((w) => texto.includes(w));
    });
  }, [items, filtroItems]);

  // Pone el mismo color a todos los ítems que se ven en la tabla (si hay un
  // filtro escrito, solo a los filtrados). Usa el mismo PUT /confirmados/:id
  // que la edición de una fila, así el color también llega a Producción.
  const aplicarColorATodos = async () => {
    if (!colorMasivo || aplicandoColor) return;
    const objetivo = itemsFiltrados.filter((it) => String(it.color ?? "") !== colorMasivo);
    if (objetivo.length === 0) {
      setResultadoColor({ ok: true, texto: "Todos los ítems ya tienen ese color." });
      return;
    }
    const nombre =
      coloresMelamina.find((c) => c.codartint === colorMasivo)?.articulo ?? colorMasivo;
    const ok = window.confirm(
      `¿Poner el color "${nombre}" a ${objetivo.length} ítem(s)?\n` +
        "Reemplaza el color que tengan ahora y se actualiza también en Producción.",
    );
    if (!ok) return;

    setAplicandoColor(true);
    setResultadoColor(null);
    let hechos = 0;
    let fallidos = 0;
    const TANDA = 5;
    for (let i = 0; i < objetivo.length; i += TANDA) {
      const tanda = objetivo.slice(i, i + TANDA);
      const res = await Promise.allSettled(
        tanda.map(async (it) => {
          const r = await authFetch(`${API}/confirmados/${it.id}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ color: colorMasivo }),
          });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return it.id;
        }),
      );
      const idsOk = new Set();
      res.forEach((x, k) => {
        if (x.status === "fulfilled") {
          idsOk.add(x.value);
          guardados.current.set(x.value, {
            ...guardados.current.get(x.value),
            color: colorMasivo,
          });
        } else {
          fallidos++;
          console.error(`Error guardando color del ítem ${tanda[k].id}:`, x.reason);
        }
      });
      hechos += idsOk.size;
      if (idsOk.size > 0) {
        setItems((prev) =>
          prev.map((r) => (idsOk.has(r.id) ? { ...r, color: colorMasivo } : r)),
        );
      }
    }
    setAplicandoColor(false);
    setResultadoColor(
      fallidos === 0
        ? { ok: true, texto: `✓ Color aplicado a ${hechos} ítem(s).` }
        : {
            ok: false,
            texto: `Se aplicó a ${hechos} ítem(s); ${fallidos} no se pudieron guardar. Volvé a intentar.`,
          },
    );
    if (fallidos === 0) setColorMasivo("");
  };

  const columnasItems = [
    {
      key: "id",
      label: "#",
      render: (v) => <span style={{ fontSize: 11, color: "#8aabcc" }}>{v}</span>,
    },
    {
      key: "codpro",
      label: "Cód.",
      render: (v) => (
        <span
          style={{
            display: "inline-block",
            background: "#0a3a5c",
            color: "#fff",
            borderRadius: "4px",
            padding: "1px 8px",
            fontSize: "11px",
            fontWeight: 700,
            letterSpacing: "0.5px",
            fontFamily: FUENTE,
          }}
        >
          {v ?? "—"}
        </span>
      ),
    },
    {
      key: "codigo_produccion",
      label: "Cód. Producción",
      render: (v) => (
        <span style={{ fontSize: 12, fontFamily: FUENTE, color: "#0a3a5c" }}>
          {v ?? "Sin código"}
        </span>
      ),
    },
    {
      key: "nombreart",
      label: "Producto",
      render: (v, row) => inputTexto(row, "nombreart", "230px"),
    },
    {
      key: "grupo",
      label: "Grupo",
      render: (v, row) => inputTexto(row, "grupo", "130px"),
    },
    {
      key: "codartint",
      label: "Cód. artículo",
      render: (v, row) => inputTexto(row, "codartint", "120px", 50),
    },
    {
      key: "color",
      label: "Color",
      render: (v, row) => (
        <ColorCombo
          value={row.color ?? ""}
          opciones={coloresMelamina}
          estiloInput={estiloInput(row.id, "color", "180px")}
          onElegir={(valor) => {
            handleCampoChange(row.id, "color", valor);
            handleCampoBlur({ ...row, color: valor }, "color");
          }}
        />
      ),
    },
    { key: "ancho", label: "Ancho", render: (v, row) => inputNumero(row, "ancho") },
    { key: "alto", label: "Alto", render: (v, row) => inputNumero(row, "alto") },
    {
      key: "profundidad",
      label: "Prof.",
      render: (v, row) => inputNumero(row, "profundidad"),
    },
    {
      key: "cantidad",
      label: "Cant.",
      render: (v, row) => inputNumero(row, "cantidad"),
    },
    {
      key: "eliminar",
      label: "",
      render: (v, row) => (
        <div style={{ display: "flex", gap: 6 }}>
          <button
            onClick={() => duplicarItem(row)}
            disabled={duplicandoId != null}
            title="Duplicar ítem"
            style={{
              border: "1px solid #a0c4f0",
              background: "#f0f6fd",
              color: "#1a5fa8",
              borderRadius: 4,
              padding: "3px 8px",
              cursor: duplicandoId != null ? "default" : "pointer",
              opacity: duplicandoId === row.id ? 0.5 : 1,
              fontSize: 12,
            }}
          >
            ⧉
          </button>
          <button
            onClick={() => setAEliminar(row)}
            title="Eliminar ítem"
            style={{
              border: "1px solid #f0a0a0",
              background: "#fdf0f0",
              color: "#c0392b",
              borderRadius: 4,
              padding: "3px 8px",
              cursor: "pointer",
              fontSize: 12,
            }}
          >
            🗑
          </button>
        </div>
      ),
    },
  ];

  // ── Render ─────────────────────────────────────────────────────────

  const primero = items[0];

  // Estado del ítem que se está cargando en "Nuevo ítem" respecto del catálogo
  const codNuevo = nuevo.codartint.trim().toLowerCase();
  const nomNuevo = nuevo.nombreart.trim().toLowerCase();
  const articuloDelCatalogo = codNuevo
    ? catalogo.find((a) => a.codartint.toLowerCase() === codNuevo)
    : null;
  const coincidePorNombre =
    !codNuevo && nomNuevo
      ? catalogo.find((a) => a.nombre.toLowerCase() === nomNuevo)
      : null;
  const esItemNuevo =
    estadoCatalogo === "ok" &&
    !articuloDelCatalogo &&
    !coincidePorNombre &&
    (nomNuevo || codNuevo);

  return (
    <>
      <button
        type="button"
        onClick={() => (onInicio ? onInicio() : window.location.assign("/"))}
        title="Volver al inicio"
        style={{
          background: "#eaf3fb",
          color: "#0a3a5c",
          border: "1px solid #b8d6ef",
          borderRadius: "4px",
          padding: "6px 12px",
          fontSize: "12px",
          fontWeight: 700,
          cursor: "pointer",
          fontFamily: FUENTE,
          margin: "0 0 12px",
        }}
      >
        ← Inicio
      </button>

      <ScreenHeader
        icon="✅"
        title="Confirmados"
        subtitle="Copia de cada obra al confirmarla — lo que se edita acá se refleja en Producción"
      />

      <StatCards
        stats={[
          { label: "Revisiones confirmadas", value: revisiones.length },
          { label: "Obras", value: totalObras },
          { label: "Filtradas", value: filtered.length },
        ]}
      />

      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          margin: "12px 0 4px",
          flexWrap: "wrap",
        }}
      >
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="🔍 Buscar por N°, cliente o dirección..."
          style={{
            padding: "8px 12px",
            fontSize: 13,
            fontFamily: FUENTE,
            border: "1.5px solid #b8d6ef",
            borderRadius: 4,
            minWidth: 280,
            color: "#0a3a5c",
          }}
        />
        <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
          <input
            type="text"
            value={search2}
            onChange={(e) => setSearch2(e.target.value)}
            placeholder="➕ y tiene un ítem con..."
            title="Segundo filtro: muestra solo las obras que además tienen un ítem con este texto (artículo, grupo, color, código, medidas)"
            style={{
              padding: "8px 30px 8px 12px",
              fontSize: 13,
              fontFamily: FUENTE,
              border: `1.5px solid ${search2.trim() ? "#4a8ab5" : "#b8d6ef"}`,
              borderRadius: 4,
              minWidth: 240,
              color: "#0a3a5c",
              background: search2.trim() ? "#eef6fc" : "#fff",
            }}
          />
          {search2 && (
            <button
              onClick={() => setSearch2("")}
              title="Limpiar segundo filtro"
              style={{
                position: "absolute", right: 6, background: "transparent", border: "none",
                cursor: "pointer", color: "#4a8ab5", fontSize: 14, padding: "0 4px",
              }}
            >
              ✕
            </button>
          )}
        </div>
        {buscandoItems && (
          <span style={{ fontSize: 12, color: "#8aabb8", fontFamily: FUENTE }}>buscando en ítems…</span>
        )}
        <button
          onClick={fetchRevisiones}
          title="Volver a cargar la lista"
          style={{
            padding: "8px 12px",
            fontSize: 12,
            fontFamily: FUENTE,
            fontWeight: 700,
            border: "1.5px solid #b8d6ef",
            borderRadius: 4,
            background: "#fff",
            color: "#0a3a5c",
            cursor: "pointer",
          }}
        >
          ↻ Actualizar
        </button>
      </div>

      <p style={{ margin: "4px 0 12px", fontSize: 11, color: "#8aabb8", fontFamily: FUENTE }}>
        Hacé clic en una fila para ver y editar los ítems confirmados de esa revisión.
      </p>

      {loading ? (
        <p style={{ padding: 24, color: "#4a8ab5", fontFamily: FUENTE }}>
          ⏳ Cargando confirmados...
        </p>
      ) : errorCarga ? (
        <p style={{ padding: 24, color: "#c0392b", fontFamily: FUENTE }}>
          ⚠ No se pudo cargar: {errorCarga}
        </p>
      ) : filtered.length === 0 ? (
        <p style={{ padding: 24, color: "#8aabb8", fontFamily: FUENTE }}>
          {revisiones.length === 0
            ? "Todavía no hay obras confirmadas."
            : buscandoItems
              ? "Buscando en los ítems..."
              : "Ninguna obra coincide con la búsqueda."}
        </p>
      ) : (
        <DataTable
          columns={columnasRevisiones}
          rows={filtered}
          selectedId={abierta?.id ?? null}
          onSelect={(row) => row && abrirRevision(row)}
          storageKey="confirmados-revisiones"
        />
      )}

      {fotosPres && (
        <FotosPresupuestoModal
          numeropres={fotosPres.numeropres}
          revision={fotosPres.revision}
          nombre={fotosPres.nombre}
          authFetch={authFetch}
          api={API}
          onClose={() => setFotosPres(null)}
        />
      )}

      {abierta && (
        <div
          onClick={() => !eliminando && cerrarPanel()}
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(10,58,92,0.55)",
            zIndex: 1150,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 16,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: "100%",
              maxWidth: 1180,
              maxHeight: "85vh",
              overflowY: "auto",
              background: "#fff",
              borderRadius: 10,
              padding: "20px 22px",
              fontFamily: FUENTE,
              color: "#0a3a5c",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "flex-start",
                marginBottom: 4,
              }}
            >
              <div>
                <h3 style={{ margin: 0, fontSize: 16 }}>
                  Presupuesto N° {fmtNumPres(abierta.numeropres)} — Rev. {abierta.revision}
                </h3>
                <p style={{ margin: "2px 0 0", fontSize: 11, color: "#8aabcc" }}>
                  {[abierta.nombre, abierta.direccion].filter(Boolean).join(" · ") || "—"}
                </p>
                {primero && (
                  <p style={{ margin: "2px 0 0", fontSize: 11, color: "#8aabcc" }}>
                    Confirmado el {fmtFechaHora(primero.confirmado_en)}
                    {primero.confirmado_por ? ` por ${primero.confirmado_por}` : ""}
                  </p>
                )}
              </div>
              <button
                onClick={cerrarPanel}
                style={{
                  border: "none",
                  background: "none",
                  color: "#4a8ab5",
                  cursor: "pointer",
                  fontSize: 18,
                  lineHeight: 1,
                }}
              >
                ✕
              </button>
            </div>

            <p style={{ margin: "8px 0 16px", fontSize: 12, color: "#4a8ab5" }}>
              Los cambios se guardan al salir de cada campo. Producto, grupo, color,
              código, medidas y cantidad se actualizan también en la fila de
              Producción vinculada; el módulo y las etapas de producción no se tocan.
            </p>

            <div style={{ margin: "0 0 14px" }}>
              <button
                onClick={() => setMostrarNuevo((v) => !v)}
                style={{
                  padding: "6px 12px",
                  fontSize: 12,
                  fontFamily: FUENTE,
                  fontWeight: 700,
                  border: "1.5px solid #0a3a5c",
                  borderRadius: 4,
                  background: mostrarNuevo ? "#0a3a5c" : "#fff",
                  color: mostrarNuevo ? "#fff" : "#0a3a5c",
                  cursor: "pointer",
                }}
              >
                {mostrarNuevo ? "− Cerrar" : "＋ Nuevo ítem"}
              </button>
              <button
                onClick={reenviarAProduccion}
                disabled={reenviando}
                title="Crea en Producción los ítems de esta obra que todavía no estén"
                style={{
                  marginLeft: 8,
                  padding: "6px 12px",
                  fontSize: 12,
                  fontFamily: FUENTE,
                  fontWeight: 700,
                  border: "1.5px solid #0a3a5c",
                  borderRadius: 4,
                  background: "#fff",
                  color: "#0a3a5c",
                  cursor: reenviando ? "default" : "pointer",
                  opacity: reenviando ? 0.5 : 1,
                }}
              >
                {reenviando ? "Enviando…" : "↻ Reenviar a Producción"}
              </button>
              <button
                onClick={abrirRemito}
                disabled={itemsLoading || items.length === 0}
                title="Genera un remito con los ítems confirmados de esta obra"
                style={{
                  marginLeft: 8,
                  padding: "6px 12px",
                  fontSize: 12,
                  fontFamily: FUENTE,
                  fontWeight: 700,
                  border: "1.5px solid #0a3a5c",
                  borderRadius: 4,
                  background: "#fff",
                  color: "#0a3a5c",
                  cursor: itemsLoading || items.length === 0 ? "default" : "pointer",
                  opacity: itemsLoading || items.length === 0 ? 0.5 : 1,
                }}
              >
                📦 Remito
              </button>

              {mostrarNuevo && (
                <div
                  style={{
                    marginTop: 10,
                    padding: 12,
                    border: "1px solid #b8d6ef",
                    borderRadius: 6,
                    background: "#f5faff",
                  }}
                >
                  <p style={{ margin: "0 0 10px", fontSize: 11, color: "#4a8ab5" }}>
                    Se agrega a esta obra y se envía a Producción como un ítem nuevo del
                    mismo cliente. No cambia el monto de la obra.
                  </p>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))",
                      gap: 8,
                    }}
                  >
                    {[
                      ["nombreart", "Producto *", 255],
                      ["codartint", "Cód. artículo", 50],
                    ].map(([campo, label, maxLength]) => (
                      <ArticuloCombo
                        key={campo}
                        label={label}
                        value={nuevo[campo]}
                        maxLength={maxLength}
                        catalogo={catalogo}
                        estadoCatalogo={estadoCatalogo}
                        errorCatalogo={errorCatalogo}
                        estiloInput={estiloInput("nuevo", campo, "100%")}
                        onTexto={(v) => setNuevo((n) => ({ ...n, [campo]: v }))}
                        onElegir={(a) =>
                          setNuevo((n) => ({
                            ...n,
                            nombreart: a.nombre,
                            codartint: a.codartint,
                          }))
                        }
                      />
                    ))}
                    <label style={{ fontSize: 11, color: "#5a86ab" }}>
                      Grupo
                      <input
                        type="text"
                        value={nuevo.grupo}
                        onChange={(e) => setNuevo((n) => ({ ...n, grupo: e.target.value }))}
                        style={{ ...estiloInput("nuevo", "grupo", "100%"), display: "block", marginTop: 2 }}
                      />
                    </label>
                    <div style={{ fontSize: 11, color: "#5a86ab" }}>
                      <span>Color</span>
                      <div style={{ marginTop: 2 }}>
                        <ColorCombo
                          value={nuevo.color}
                          opciones={coloresMelamina}
                          estiloInput={{ ...estiloInput("nuevo", "color", "100%"), display: "block" }}
                          onElegir={(valor) => setNuevo((n) => ({ ...n, color: valor }))}
                        />
                      </div>
                    </div>
                    {[
                      ["ancho", "Ancho"],
                      ["alto", "Alto"],
                      ["profundidad", "Prof."],
                      ["cantidad", "Cant."],
                    ].map(([campo, label]) => (
                      <label key={campo} style={{ fontSize: 11, color: "#5a86ab" }}>
                        {label}
                        <input
                          type="number"
                          step="any"
                          value={nuevo[campo]}
                          onChange={(e) => setNuevo((n) => ({ ...n, [campo]: e.target.value }))}
                          style={{ ...estiloInput("nuevo", campo, "100%"), display: "block", marginTop: 2 }}
                        />
                      </label>
                    ))}
                  </div>
                  {(articuloDelCatalogo || coincidePorNombre || esItemNuevo) && (
                    <p style={{ margin: "8px 0 0", fontSize: 11, color: "#4a8ab5" }}>
                      {articuloDelCatalogo
                        ? `✓ Artículo del catálogo: ${articuloDelCatalogo.codartint} — ${articuloDelCatalogo.nombre}`
                        : coincidePorNombre
                          ? "Hay un artículo con ese nombre en el catálogo: elegilo de la lista para completar el código."
                          : "＋ Ítem nuevo: no está en el catálogo de artículos, se envía tal cual lo escribiste."}
                    </p>
                  )}
                  <div style={{ marginTop: 10, display: "flex", alignItems: "center", gap: 12 }}>
                    <button
                      onClick={agregarItem}
                      disabled={agregando}
                      style={{
                        padding: "7px 14px",
                        fontSize: 12,
                        fontFamily: FUENTE,
                        fontWeight: 700,
                        border: "none",
                        borderRadius: 4,
                        background: "#0a3a5c",
                        color: "#fff",
                        cursor: agregando ? "wait" : "pointer",
                        opacity: agregando ? 0.6 : 1,
                      }}
                    >
                      {agregando ? "Agregando…" : "Agregar y enviar a Producción"}
                    </button>
                    {resultadoNuevo && (
                      <span style={{ fontSize: 12, color: resultadoNuevo.ok ? "#1a7a44" : "#c0392b" }}>
                        {resultadoNuevo.ok ? "" : "⚠ "}
                        {resultadoNuevo.texto}
                      </span>
                    )}
                  </div>
                </div>
              )}
            </div>

            {itemsLoading ? (
              <p style={{ color: "#4a8ab5", fontSize: 12 }}>⏳ Cargando ítems...</p>
            ) : itemsError ? (
              <p style={{ color: "#c0392b", fontSize: 12 }}>⚠ {itemsError}</p>
            ) : items.length === 0 ? (
              <p style={{ color: "#8aabb8", fontSize: 12 }}>
                Esta revisión no tiene ítems en confirmados.
              </p>
            ) : (
              <>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    margin: "0 0 10px",
                    padding: "8px 10px",
                    border: "1px solid #b8d6ef",
                    borderRadius: 6,
                    background: "#f5faff",
                    flexWrap: "wrap",
                  }}
                >
                  <span style={{ fontSize: 12, fontWeight: 700 }}>
                    🎨 Color a todo el amoblamiento
                  </span>
                  <div style={{ width: 280 }}>
                    <ColorCombo
                      value={colorMasivo}
                      opciones={coloresMelamina}
                      estiloInput={{ ...estiloInput("masivo", "color", "280px"), display: "block" }}
                      onElegir={(valor) => {
                        setColorMasivo(valor);
                        setResultadoColor(null);
                      }}
                      ariaLabel="Color para todo el amoblamiento"
                    />
                  </div>
                  <button
                    onClick={aplicarColorATodos}
                    disabled={!colorMasivo || aplicandoColor}
                    style={{
                      padding: "6px 12px",
                      fontSize: 12,
                      fontFamily: FUENTE,
                      fontWeight: 700,
                      border: "1.5px solid #0a3a5c",
                      borderRadius: 4,
                      background: "#0a3a5c",
                      color: "#fff",
                      cursor: !colorMasivo || aplicandoColor ? "default" : "pointer",
                      opacity: !colorMasivo || aplicandoColor ? 0.5 : 1,
                    }}
                  >
                    {aplicandoColor
                      ? "Aplicando…"
                      : `Aplicar a ${itemsFiltrados.length} ítem(s)`}
                  </button>
                  {filtroItems.trim() && (
                    <span style={{ fontSize: 11, color: "#4a8ab5" }}>
                      Solo a los ítems filtrados
                    </span>
                  )}
                  {resultadoColor && (
                    <span
                      style={{
                        fontSize: 11,
                        color: resultadoColor.ok ? "#1b7a3a" : "#c0392b",
                      }}
                    >
                      {resultadoColor.texto}
                    </span>
                  )}
                </div>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    margin: "0 0 10px",
                    flexWrap: "wrap",
                  }}
                >
                  <input
                    type="text"
                    value={filtroItems}
                    onChange={(e) => setFiltroItems(e.target.value)}
                    placeholder="🔍 Filtrar ítems (producto, grupo, color, código, medidas...)"
                    style={{
                      padding: "6px 10px",
                      fontSize: 12,
                      fontFamily: FUENTE,
                      border: "1.5px solid #b8d6ef",
                      borderRadius: 4,
                      minWidth: 320,
                      color: "#0a3a5c",
                    }}
                  />
                  {filtroItems && (
                    <button
                      onClick={() => setFiltroItems("")}
                      title="Limpiar filtro"
                      style={{
                        border: "none",
                        background: "none",
                        color: "#4a8ab5",
                        cursor: "pointer",
                        fontSize: 14,
                      }}
                    >
                      ✕
                    </button>
                  )}
                  {filtroItems.trim() && (
                    <span style={{ fontSize: 11, color: "#4a8ab5" }}>
                      {itemsFiltrados.length} de {items.length} ítems
                    </span>
                  )}
                </div>
                {itemsFiltrados.length === 0 ? (
                  <p style={{ color: "#8aabb8", fontSize: 12 }}>
                    Ningún ítem coincide con “{filtroItems}”.
                  </p>
                ) : (
                  <div style={{ overflowX: "auto" }}>
                    <DataTable
                      columns={columnasItems}
                      rows={itemsFiltrados}
                      selectedId={null}
                      onSelect={() => {}}
                      storageKey="confirmados-items"
                    />
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {modalRemito && abierta && (
        <div
          onClick={() => setModalRemito(false)}
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(10,58,92,0.55)",
            zIndex: 1250,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 16,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: "100%",
              maxWidth: 820,
              maxHeight: "85vh",
              overflowY: "auto",
              background: "#fff",
              borderRadius: 10,
              padding: "20px 22px",
              fontFamily: FUENTE,
              color: "#0a3a5c",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
              <div>
                <h3 style={{ margin: 0, fontSize: 16 }}>
                  Remito — Presupuesto N° {fmtNumPres(abierta.numeropres)} · Rev. {abierta.revision}
                </h3>
                <p style={{ margin: "2px 0 0", fontSize: 11, color: "#8aabcc" }}>
                  {[abierta.nombre, abierta.direccion].filter(Boolean).join(" · ") || "—"}
                </p>
              </div>
              <button
                onClick={() => setModalRemito(false)}
                style={{ border: "none", background: "none", color: "#4a8ab5", cursor: "pointer", fontSize: 18, lineHeight: 1 }}
              >
                ✕
              </button>
            </div>

            <div style={{ display: "flex", gap: 8, margin: "14px 0", flexWrap: "wrap" }}>
              {[
                ["traslado", "🚚 Remito de traslado (.docx)"],
                ["oficial", "📋 Remito oficial (talonario, PDF)"],
                ["excel", "📊 Remito en Excel (.xlsx)"],
              ].map(([valor, label]) => (
                <button
                  key={valor}
                  onClick={() => setTipoRemito(valor)}
                  style={{
                    padding: "7px 12px",
                    fontSize: 12,
                    fontFamily: FUENTE,
                    fontWeight: 700,
                    border: "1.5px solid #0a3a5c",
                    borderRadius: 4,
                    background: tipoRemito === valor ? "#0a3a5c" : "#fff",
                    color: tipoRemito === valor ? "#fff" : "#0a3a5c",
                    cursor: "pointer",
                  }}
                >
                  {label}
                </button>
              ))}
              <label style={{ fontSize: 11, color: "#5a86ab", marginLeft: "auto" }}>
                Fecha{" "}
                <input
                  type="date"
                  value={fechaRemito}
                  onChange={(e) => setFechaRemito(e.target.value)}
                  style={{ ...estiloInput("remito", "fecha", "150px"), marginLeft: 4 }}
                />
              </label>
            </div>

            {errorRemito && (
              <p style={{ color: "#c0392b", fontSize: 12, margin: "0 0 10px" }}>⚠ {errorRemito}</p>
            )}

            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
              <span style={{ fontSize: 11, color: "#4a8ab5" }}>
                Cantidad a entregar de cada ítem (0 lo deja fuera del remito).
              </span>
              <button
                onClick={() => {
                  const c = {};
                  items.forEach((it) => {
                    const n = Number(it.cantidad);
                    c[it.id] = Number.isFinite(n) && n > 0 ? String(n) : "1";
                  });
                  setCantidadesRemito(c);
                }}
                style={{
                  padding: "4px 10px",
                  fontSize: 11,
                  fontFamily: FUENTE,
                  border: "1.5px solid #b8d6ef",
                  borderRadius: 4,
                  background: "#fff",
                  color: "#0a3a5c",
                  cursor: "pointer",
                }}
              >
                Todo
              </button>
            </div>

            <div style={{ overflowX: "auto", marginBottom: 12 }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                <thead>
                  <tr style={{ textAlign: "left", color: "#4a8ab5", borderBottom: "1.5px solid #b8d6ef" }}>
                    <th style={{ padding: "6px 8px", width: 90 }}>Cant.</th>
                    <th style={{ padding: "6px 8px" }}>Código</th>
                    <th style={{ padding: "6px 8px" }}>Descripción</th>
                    <th style={{ padding: "6px 8px" }}>Material</th>
                    <th style={{ padding: "6px 8px" }}>Medidas</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((it) => (
                    <tr key={it.id} style={{ borderBottom: "1px solid #e3eef8" }}>
                      <td style={{ padding: "4px 8px" }}>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={cantidadesRemito[it.id] ?? ""}
                          onChange={(e) =>
                            setCantidadesRemito((prev) => ({ ...prev, [it.id]: e.target.value }))
                          }
                          style={{ ...estiloInput("remito", `cant-${it.id}`, "70px"), textAlign: "right" }}
                        />
                      </td>
                      <td style={{ padding: "4px 8px" }}>{it.codartint || it.codpro || "—"}</td>
                      <td style={{ padding: "4px 8px" }}>
                        {it.nombreart || "—"}
                      </td>
                      <td style={{ padding: "4px 8px" }}>{materialDe(it) || "—"}</td>
                      <td style={{ padding: "4px 8px", whiteSpace: "nowrap" }}>{fmtMedidas(it) || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {(tipoRemito === "traslado" || tipoRemito === "excel") && (
              <label style={{ display: "block", fontSize: 11, color: "#5a86ab", marginBottom: 12 }}>
                Observaciones (opcional)
                <textarea
                  value={observacionesRemito}
                  onChange={(e) => setObservacionesRemito(e.target.value)}
                  rows={2}
                  placeholder="Notas sobre esta entrega..."
                  style={{
                    display: "block",
                    width: "100%",
                    marginTop: 2,
                    padding: "6px 8px",
                    fontSize: 12,
                    fontFamily: FUENTE,
                    border: "1.5px solid #b8d6ef",
                    borderRadius: 4,
                    color: "#0a3a5c",
                    resize: "vertical",
                    boxSizing: "border-box",
                  }}
                />
              </label>
            )}

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button
                onClick={() => setModalRemito(false)}
                style={{
                  padding: "7px 14px",
                  fontSize: 12,
                  fontFamily: FUENTE,
                  fontWeight: 700,
                  border: "1.5px solid #b8d6ef",
                  borderRadius: 4,
                  background: "#fff",
                  color: "#0a3a5c",
                  cursor: "pointer",
                }}
              >
                Cancelar
              </button>
              <button
                onClick={generarRemito}
                style={{
                  padding: "7px 14px",
                  fontSize: 12,
                  fontFamily: FUENTE,
                  fontWeight: 700,
                  border: "none",
                  borderRadius: 4,
                  background: "#0a3a5c",
                  color: "#fff",
                  cursor: "pointer",
                }}
              >
                {tipoRemito === "oficial"
                  ? "Generar PDF"
                  : tipoRemito === "excel"
                    ? "Generar y descargar Excel"
                    : "Generar y descargar Word"}
              </button>
            </div>
          </div>
        </div>
      )}

      {aEliminar && (
        <ConfirmDelete
          item={aEliminar}
          title="¿Eliminar este ítem confirmado?"
          message={
            <>
              Vas a eliminar{" "}
              <strong>{aEliminar.nombreart || aEliminar.codartint || `#${aEliminar.id}`}</strong>{" "}
              de la obra confirmada. La fila de Producción vinculada{" "}
              <strong>no se borra</strong>: queda desvinculada para que decidas a
              mano qué hacer con ella. Esta acción no se puede deshacer.
            </>
          }
          onConfirm={handleDelete}
          onClose={() => !eliminando && setAEliminar(null)}
        />
      )}

      {revAEliminar && (
        <ConfirmDelete
          item={revAEliminar}
          title="¿Quitar esta revisión de Confirmados?"
          message={
            <>
              Vas a quitar de Confirmados el presupuesto{" "}
              <strong>{fmtNumPres(revAEliminar.numeropres)}</strong> revisión{" "}
              <strong>{revAEliminar.revision}</strong>
              {revAEliminar.nombre ? <> ({revAEliminar.nombre})</> : null}. Se borra su
              copia confirmada y la revisión <strong>vuelve a quedar sin confirmar</strong>{" "}
              (el presupuesto en sí no se borra). Las filas de Producción{" "}
              <strong>no se borran</strong>: quedan desvinculadas.
            </>
          }
          onConfirm={handleDeleteRevision}
          onClose={() => !eliminandoRev && setRevAEliminar(null)}
        />
      )}
    </>
  );
}
