import { useState, useEffect, useRef, useMemo, useLayoutEffect } from "react";
import { createPortal } from "react-dom";
import DataTable from "../Component/DataTable";
import ActionBar from "../Component/ActionBar";
import ScreenHeader from "../Component/ScreenHeader";
import StatCards from "../Component/StatCards";
import ConfirmDelete from "../Component/ConfirmDelete";
import EscanerBarcode from "../Component/EscanerBarcode";
import VisorDWG from "./VisorDWG";

const API = "https://integral-backend-production.up.railway.app";
// Nombres para mostrar de los planos (cualquier otro tipo que suba DOMUS2 se muestra con su propio nombre).
const ETIQUETAS_PLANO = { cotas: "Imagen con cotas", explotado: "Vista explotada" };

// Tabla modulos-domus (una fila por pieza): se usa para saber si el CÓDIGO
// DE PRODUCCIÓN elegido en una fila (`row.codigo_produccion_id`) tiene
// fórmula asociada (botón CSV verde/azul vs rojo). Reemplaza al esquema
// viejo, donde `modulo` era un texto libre que se comparaba a mano contra
// `codartint`. Una pieza cuenta como "con fórmula" si tiene `formulax` o
// `formulay` cargada.
const tieneAlgunaFormula = (fila) =>
  ["formulax", "formulay"].some((k) => String(fila[k] ?? "").trim() !== "");
const normalizarCodigo = (c) => String(c ?? "").trim().toUpperCase();

// ── Componente ────────────────────────────────────────────────────────────
//
// Lista los ítems que caen en `produccion` al confirmar un presupuesto
// (ver PUT /tabla-presupuestos/confirmar/:numeropres/:revision en
// tabla-presupuestos_routes.js). Los campos pensados para editarse acá son
// `modulo` y las columnas de seguimiento de proceso (DOMUS/OP/PERFORADO/
// USPER/ARMADO/USARM/DESPACHO/USDES) — quedan vacíos al confirmar y se
// completan a mano, ítem por ítem, en esta pantalla.

// Campos SI-NO de seguimiento de proceso y el campo de usuario asociado a
// cada uno (queda vacío si el proceso todavía no se marcó). Se define acá
// para no repetir la lista en columnas + handlers.
const ETAPAS = [
  { campo: "DOMUS", label: "Domus", usuario: null },
  { campo: "PERFORADO", label: "Perforado", usuario: "USPER" },
  { campo: "ARMADO", label: "Armado", usuario: "USARM" },
  { campo: "DESPACHO", label: "Despacho", usuario: "USDES" },
];

// Decodifica el payload de un JWT (base64url) sin librerías externas, solo
// para leer el rol del usuario logueado y decidir qué columnas mostrar.
// Si el token no existe o no se puede parsear, devuelve null (fail-safe:
// nunca rompe el render, en el peor caso se ve la columna de más).
function decodeJWT(token) {
  if (!token) return null;
  try {
    const base64Url = token.split(".")[1];
    const base64 = base64Url.replace(/-/g, "+").replace(/_/g, "/");
    const json = decodeURIComponent(
      atob(base64)
        .split("")
        .map((c) => "%" + c.charCodeAt(0).toString(16).padStart(2, "0"))
        .join(""),
    );
    return JSON.parse(json);
  } catch {
    return null;
  }
}

// Detecta celular vs escritorio por JavaScript (ancho real de pantalla),
// en vez de depender de @media queries en CSS. Se recalcula si el usuario
// rota el celular o cambia el tamaño de la ventana.
function useIsMobile(breakpoint = 640) {
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth <= breakpoint : false,
  );

  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth <= breakpoint);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [breakpoint]);

  return isMobile;
}

// Código de producción "parecido": mayúsculas y sin los caracteres que se
// confunden al leerlo en la etiqueta o en pantalla (Z/2, O/0, I/L/1, S/5,
// B/8). Así "CN27" encuentra "CNZ7". Misma regla que el backend
// (modulo-imagenes.routes.js) al subir los planos desde DOMUS2.
const codSimil = (c) =>
  String(c ?? "")
    .trim()
    .toUpperCase()
    .replace(/Z/g, "2")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1")
    .replace(/S/g, "5")
    .replace(/B/g, "8");

// ── Buscador con debounce ─────────────────────────────────────────────────
//
// El texto que se tipea vive acá (estado local), no en Produccion: así cada
// tecla solo re-renderiza este componente chiquito y el input responde al
// instante. Recién cuando se deja de tipear `delay` ms se le avisa a
// Produccion (onSearch), que ahí sí filtra y re-renderiza la tabla UNA vez
// en vez de una por tecla (eso era lo que disparaba el aviso de INP).
function ActionBarConBusqueda({ search, onSearch, delay = 250, ...props }) {
  const [valor, setValor] = useState(search ?? "");

  useEffect(() => {
    if (valor === search) return;
    const t = setTimeout(() => onSearch(valor), delay);
    return () => clearTimeout(t);
  }, [valor, search, onSearch, delay]);

  return <ActionBar {...props} search={valor} onSearch={setValor} />;
}

// ── Segundo filtro (doble filtro) ─────────────────────────────────────────
// Se combina con el buscador principal: una fila se muestra solo si contiene
// el texto de los DOS (ej. principal = cliente, este = algo puntual de ese
// cliente). Mismo debounce que el buscador principal.
function SegundoFiltro({ valor: valorExterno, onCambio, delay = 250 }) {
  const [valor, setValor] = useState(valorExterno ?? "");

  useEffect(() => {
    if (valor === valorExterno) return;
    const t = setTimeout(() => onCambio(valor), delay);
    return () => clearTimeout(t);
  }, [valor, valorExterno, onCambio, delay]);

  useEffect(() => {
    if (valorExterno === "") setValor("");
  }, [valorExterno]);

  return (
    <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
      <input
        type="text"
        value={valor}
        onChange={(e) => setValor(e.target.value)}
        placeholder="➕ y además contiene..."
        title="Segundo filtro: se muestran solo las filas que coinciden con los dos buscadores"
        style={{
          padding: "7px 28px 7px 10px",
          fontSize: 13,
          border: `1.5px solid ${valor.trim() ? "#4a8ab5" : "#b8d6ef"}`,
          borderRadius: 4,
          minWidth: 200,
          color: "#0a3a5c",
          background: valor.trim() ? "#eef6fc" : "#fff",
        }}
      />
      {valor && (
        <button
          onClick={() => { setValor(""); onCambio(""); }}
          title="Limpiar segundo filtro"
          style={{
            position: "absolute", right: 4, background: "transparent", border: "none",
            cursor: "pointer", color: "#4a8ab5", fontSize: 14, padding: "0 4px",
          }}
        >
          ✕
        </button>
      )}
    </div>
  );
}

// ── Modal de detalle (se abre al clickear el código) ───────────────────────
//
// Solo muestra datos que ya vienen en la fila de `produccion` (no pega a
// ningún endpoint nuevo): cliente, grupo, producto, módulo, color resuelto,
// y el estado de las 4 etapas con su usuario y OP.
//
// El layout mobile vs desktop se resuelve acá mismo por JS (useIsMobile),
// no con clases + @media: cada estilo de acá abajo ya es el valor final
// para el dispositivo actual, sin depender de que ninguna cascada CSS
// externa lo pise ni de que el navegador respete el media query.
// ── Input de campo con buffer local ───────────────────────────────────────
// Antes cada tecla hacía setRows en Produccion y se re-renderizaban las 220
// filas (~230 ms por tecla → aviso "INP Issue"). Ahora lo que se tipea vive
// en el estado local de ESTE input y recién al salir del campo (blur) se le
// avisa al padre con onGuardar(valorNuevo), que actualiza rows y hace el PUT.
//   - Si no cambió nada, no se guarda (evita un PUT y 2 renders de balde),
//     salvo que `reintentar` sea true (el último guardado de ese campo falló).
//   - onSalir() se llama SIEMPRE al salir del campo, haya o no cambios.
function InputCampo({ valor, onGuardar, onSalir, reintentar = false, onFocus, ...props }) {
  const [local, setLocal] = useState(valor ?? "");
  const enfocado = useRef(false);
  const inicial = useRef(valor ?? "");

  // Si el valor cambia desde afuera (recarga, otro guardado) y no se está
  // escribiendo acá, se actualiza el buffer.
  useEffect(() => {
    if (!enfocado.current) setLocal(valor ?? "");
  }, [valor]);

  return (
    <input
      {...props}
      value={local}
      onFocus={(e) => {
        enfocado.current = true;
        inicial.current = local;
        if (onFocus) onFocus(e);
      }}
      onChange={(e) => setLocal(e.target.value)}
      onBlur={() => {
        enfocado.current = false;
        if (onSalir) onSalir();
        if (local === inicial.current && !reintentar) return;
        inicial.current = local;
        onGuardar(local);
      }}
    />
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
// La lista se dibuja en un portal con position: fixed porque en la tabla
// el contenedor tiene scroll (overflow) y recortaría una lista
// absoluta. Va definido a nivel módulo por la misma razón que ArticuloCombo
// (si no, el input perdería el foco en cada tecla).

const MAX_OPCIONES = 50;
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
    fontFamily: "'Space Mono',monospace",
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

// ── Selector de subcódigo (variante) ─────────────────────────────────────
// Antes era un <input list=datalist>: el navegador filtra las sugerencias por
// lo que ya está escrito, así que con un subcódigo cargado solo aparecía ESE
// y no se podía cambiar a otra variante sin borrar el texto. Ahora, si el
// código tiene variantes, es un <select> con todas (siempre) + "Sin variante"
// + "Otra (escribir)…" para cargar una nueva a mano. Sin variantes cargadas
// queda el campo de texto libre de siempre.
//   onElegir(valor)  → guarda directo el valor elegido (puede ser "").
//   onTerminar(valor) → modo texto libre: se llama al salir del campo, solo
//   si el texto cambió, con el valor final.
const SUBCODIGO_OTRA = "__otra__";
function SubcodigoSelector({
  valor,
  opciones,
  placeholder,
  style,
  onElegir,
  onTerminar,
}) {
  const [escribiendo, setEscribiendo] = useState(false);

  if (opciones.length === 0 || escribiendo) {
    return (
      <InputCampo
        type="text"
        valor={valor}
        placeholder={placeholder}
        autoFocus={escribiendo}
        onFocus={(e) => escribiendo && e.target.select()}
        onClick={(e) => e.stopPropagation()}
        onGuardar={(v) => onTerminar(v)}
        onSalir={() => setEscribiendo(false)}
        maxLength={50}
        style={style}
      />
    );
  }

  // Si el valor actual no está entre las variantes cargadas (escrito a mano),
  // se agrega igual para que el select lo muestre.
  const lista = valor && !opciones.includes(valor) ? [...opciones, valor] : opciones;

  return (
    <select
      value={valor}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => {
        const v = e.target.value;
        if (v === SUBCODIGO_OTRA) {
          setEscribiendo(true);
          return;
        }
        // El error ya se marca en el campo (errorCampo) dentro del guardado.
        Promise.resolve(onElegir(v)).catch(() => {});
      }}
      style={style}
    >
      <option value="">Sin variante</option>
      {lista.map((sub) => (
        <option key={sub} value={sub}>
          {sub}
        </option>
      ))}
      <option value={SUBCODIGO_OTRA}>✏️ Otra (escribir)…</option>
    </select>
  );
}

function DetalleProduccion({
  row,
  melaminas,
  subcodigosDisponibles,
  codigosProduccionDisponibles,
  codigosConFormula,
  onClose,
  onCodigoProduccionChange,
  onCrearYVincularCodigo,
  onColorChange,
  onTextoCampoBlur,
  onSubcodigoGuardar,
  onEtapaChange,
  guardandoId,
  errorGuardadoId,
  guardandoColorId,
  errorColorId,
  guardandoCampo,
  errorCampo,
}) {
  const isMobile = useIsMobile();

  if (!row) return null;

  const fuente = "'Space Mono', monospace";

  // Estilo común para los inputs/selects editables del modal — mismo
  // criterio visual que estiloInput() de la tabla (amarillo mientras
  // guarda, rojo si falló), adaptado al layout de dos columnas del modal.
  const estiloInputModal = (activo, error) => ({
    width: "100%",
    boxSizing: "border-box",
    padding: isMobile ? "10px 12px" : "6px 8px",
    fontSize: isMobile ? "16px" : "13px",
    fontFamily: fuente,
    border: `1.5px solid ${error ? "#e57373" : "#b8d6ef"}`,
    borderRadius: "4px",
    background: activo ? "#fffbe6" : "#fff",
    color: "#0a3a5c",
    textAlign: "right",
  });

  // Fila label + valor/control, mismo layout para lectura y edición: el
  // valor puede ser texto plano o un input/select.
  const fila = (label, contenido) => (
    <div
      style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        gap: isMobile ? "12px" : "16px",
        padding: isMobile ? "16px 0" : "8px 0",
        borderBottom: "1px solid #eaf3fb",
        fontSize: isMobile ? "19px" : "13px",
        boxSizing: "border-box",
        width: "100%",
      }}
    >
      <span
        style={{
          color: "#4a8ab5",
          fontFamily: fuente,
          flexShrink: 0,
          fontSize: isMobile ? "17px" : "13px",
        }}
      >
        {label}
      </span>
      <div
        style={{
          color: "#0a3a5c",
          fontWeight: 600,
          textAlign: "right",
          minWidth: 0,
          maxWidth: isMobile ? "60%" : "180px",
          width: "100%",
          overflowWrap: "break-word",
        }}
      >
        {contenido}
      </div>
    </div>
  );

  const subTexto = {
    fontSize: isMobile ? "15px" : "11px",
    color: "#8aabb8",
    fontFamily: fuente,
  };

  return (
    <div
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(10,58,92,0.35)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 1000,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          background: "#fff",
          borderRadius: isMobile ? 0 : "8px",
          padding: isMobile ? "32px 20px" : "24px",
          width: isMobile ? "100%" : "90%",
          maxWidth: isMobile ? "100%" : "420px",
          height: isMobile ? "100%" : "auto",
          maxHeight: isMobile ? "100%" : "85vh",
          boxSizing: "border-box",
          overflowY: "auto",
          boxShadow: isMobile ? "none" : "0 8px 30px rgba(10,58,92,0.25)",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: "12px",
          }}
        >
          <span
            style={{
              display: "inline-block",
              background: "#0a3a5c",
              color: "#fff",
              borderRadius: "4px",
              padding: isMobile ? "6px 14px" : "2px 10px",
              fontSize: isMobile ? "18px" : "13px",
              fontWeight: 700,
              letterSpacing: "0.5px",
              fontFamily: fuente,
            }}
          >
            {row.codpro ?? "—"}
          </span>
          <button
            onClick={onClose}
            style={{
              background: "none",
              border: "none",
              fontSize: isMobile ? "30px" : "20px",
              lineHeight: 1,
              cursor: "pointer",
              color: "#8aabb8",
            }}
            aria-label="Cerrar"
          >
            ×
          </button>
        </div>

        <p style={{ ...subTexto, marginTop: 0, marginBottom: "16px" }}>
          Presupuesto N° {row.numeropres ? String(row.numeropres).padStart(4, "0") : "—"}
          {" · "}Rev. {row.revision ?? 0}
        </p>

        {fila("Cliente", row.cliente_nombre ?? "(sin cliente)")}
        {fila("Grupo", row.grupo ?? "—")}
        {fila("Producto", row.producto ?? "—")}

        {fila(
          "Cód. Producción",
          (() => {
            const valorActual = row.codigo_produccion_id ?? "";
            const tieneActual = codigosProduccionDisponibles.some(
              (o) => String(o.id) === String(valorActual),
            );
            return (
              <select
                value={valorActual}
                onChange={(e) => {
                  if (e.target.value === "__nuevo__") {
                    onCrearYVincularCodigo(row);
                    return;
                  }
                  onCodigoProduccionChange(row, e.target.value);
                }}
                style={estiloInputModal(
                  guardandoId === row.id,
                  errorGuardadoId === row.id,
                )}
              >
                <option value="">Sin código</option>
                {!tieneActual && valorActual && (
                  <option value={valorActual}>
                    {row.modulo || valorActual} (vínculo no vigente)
                  </option>
                )}
                {codigosProduccionDisponibles.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.codigo}
                    {o.descripcion ? ` — ${o.descripcion}` : ""}
                    {codigosConFormula?.has(Number(o.id)) ? " ✓" : ""}
                  </option>
                ))}
                <option value="__nuevo__">+ Nuevo código…</option>
              </select>
            );
          })(),
        )}

        {fila(
          "Art. vinculado",
          <InputCampo
            type="text"
            valor={row.codartint ?? ""}
            placeholder="Ej: KITMP000"
            onGuardar={(val) => onTextoCampoBlur(row, "codartint", val)}
            reintentar={errorCampo === `${row.id}-codartint`}
            maxLength={50}
            style={estiloInputModal(
              guardandoCampo === `${row.id}-codartint`,
              errorCampo === `${row.id}-codartint`,
            )}
          />,
        )}

        {["ancho", "profundidad", "alto"].map((campoMedida) => {
          const key = `${row.id}-${campoMedida}`;
          return fila(
            campoMedida.charAt(0).toUpperCase() + campoMedida.slice(1),
            <InputCampo
              type="number"
              step="0.1"
              valor={row[campoMedida] ?? ""}
              placeholder="—"
              onGuardar={(val) => onTextoCampoBlur(row, campoMedida, val)}
              reintentar={errorCampo === key}
              style={estiloInputModal(
                guardandoCampo === key,
                errorCampo === key,
              )}
            />,
          );
        })}

        {fila(
          "Subcódigo",
          <SubcodigoSelector
            valor={row.subcodigo ?? ""}
            opciones={subcodigosDisponibles}
            placeholder={row.codartint ? "Sin variante" : "Sin artículo"}
            onElegir={(v) => onSubcodigoGuardar(row, v)}
            onTerminar={(v) => onTextoCampoBlur(row, "subcodigo", v)}
            style={estiloInputModal(
              guardandoCampo === `${row.id}-subcodigo`,
              errorCampo === `${row.id}-subcodigo`,
            )}
          />,
        )}

        {fila(
          "Color",
          <ColorCombo
            value={row.color ?? ""}
            opciones={melaminas}
            onElegir={(v) => onColorChange(row, v)}
            estiloInput={estiloInputModal(
              guardandoColorId === row.id,
              errorColorId === row.id,
            )}
          />,
        )}

        {fila(
          "OP",
          <InputCampo
            type="text"
            valor={row.OP ?? ""}
            placeholder="—"
            onGuardar={(val) => onTextoCampoBlur(row, "OP", val)}
            reintentar={errorCampo === `${row.id}-OP`}
            maxLength={10}
            style={estiloInputModal(
              guardandoCampo === `${row.id}-OP`,
              errorCampo === `${row.id}-OP`,
            )}
          />,
        )}

        <p style={{ ...subTexto, marginTop: "16px", marginBottom: "8px" }}>
          ETAPAS DE PROCESO
        </p>

        {ETAPAS.map(({ campo, label, usuario }) => {
          const keyEtapa = `${row.id}-${campo}`;
          const keyUsuario = usuario ? `${row.id}-${usuario}` : null;
          return (
            <div
              key={campo}
              style={{
                padding: isMobile ? "16px 0" : "8px 0",
                borderBottom: "1px solid #eaf3fb",
              }}
            >
              <div
                style={{
                  color: "#4a8ab5",
                  fontFamily: fuente,
                  fontSize: isMobile ? "17px" : "13px",
                  marginBottom: "6px",
                }}
              >
                {label}
              </div>
              <div style={{ display: "flex", gap: "8px" }}>
                <select
                  value={row[campo] ?? "NO"}
                  onChange={(e) => onEtapaChange(row, campo, e.target.value)}
                  style={{
                    ...estiloInputModal(
                      guardandoCampo === keyEtapa,
                      errorCampo === keyEtapa,
                    ),
                    maxWidth: "90px",
                    textAlign: "center",
                    flexShrink: 0,
                  }}
                >
                  <option value="NO">NO</option>
                  <option value="SI">SI</option>
                </select>
                {usuario && (
                  <InputCampo
                    type="text"
                    valor={row[usuario] ?? ""}
                    placeholder="Usuario"
                    onGuardar={(val) => onTextoCampoBlur(row, usuario, val)}
                    reintentar={errorCampo === keyUsuario}
                    maxLength={50}
                    style={{
                      ...estiloInputModal(
                        guardandoCampo === keyUsuario,
                        errorCampo === keyUsuario,
                      ),
                      flex: 1,
                      textAlign: "left",
                    }}
                  />
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// `onInicio` (opcional): función que lleva a la pantalla de inicio. Si el
// padre no la pasa, el botón "Inicio" navega a la raíz del sitio ("/").
export default function Produccion({ authFetch, token, onInicio }) {
  const isMobile = useIsMobile();

  // Rol del usuario logueado (viene del JWT). El botón CSV (descarga de
  // resultados de fórmulas) queda oculto para operarios; el resto de la
  // pantalla se comporta igual para todos los roles.
  const rol = decodeJWT(token)?.rol;
  const esOperario = rol === "operario";
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [search2, setSearch2] = useState(""); // segundo filtro (se combina con search)
  const [selected, setSelected] = useState(null);

  // Guardado de `modulo` por fila: id de la fila que se está guardando en
  // este momento (para mostrar feedback) y último error de guardado, si lo
  // hubo (para marcar el input en rojo).
  const [guardandoId, setGuardandoId] = useState(null);
  const [errorGuardadoId, setErrorGuardadoId] = useState(null);

  const [aEliminar, setAEliminar] = useState(null);
  const [eliminando, setEliminando] = useState(false);

  // Fila que se está mostrando en el modal de detalle (se abre al
  // clickear el código de producción, ver columna `codpro` más abajo).
  const [detalle, setDetalle] = useState(null);

  // Modal de escaneo de código de barras (ver EscanerBarcode.jsx). Al
  // detectar un código busca la fila por `codpro` y abre el mismo modal
  // de detalle que se abre al clickear la columna "Cód.".
  const [escaneando, setEscaneando] = useState(false);

  // Fila para la que está abierto el modal del visor 3D (columna "🧊 Ver").
  // El visor guarda/lee el modelo por codpro contra la tabla modelos_3d
  // (independiente de produccion, ver modelos3d.routes.js).
  const [modelo3D, setModelo3D] = useState(null);
  // Planos del módulo (imagen con cotas + vista explotada) que sube DOMUS2 al
  // exportar el DXF, relacionados por código de producción (columna "Planos").
  // { row, cargando, items: [{ tipo, src }], error } o null si el modal está cerrado.
  const [planos, setPlanos] = useState(null);

  const abrirPlanos = async (row) => {
    setPlanos({ row, cargando: true, items: [], error: "" });
    try {
      const res = await authFetch(`${API}/produccion/${row.id}/planos`);
      if (!res.ok) throw new Error("No se pudieron leer los planos.");
      const lista = await res.json();
      const items = [];
      for (const p of lista) {
        const r = await authFetch(`${API}${p.url}`);
        if (!r.ok) continue;
        items.push({ tipo: p.tipo, src: URL.createObjectURL(await r.blob()) });
      }
      setPlanos({
        row,
        cargando: false,
        items,
        error: items.length ? "" : "Este código de producción no tiene planos cargados.",
      });
    } catch (e) {
      setPlanos({ row, cargando: false, items: [], error: e.message });
    }
  };

  const cerrarPlanos = () => {
    (planos?.items || []).forEach((i) => URL.revokeObjectURL(i.src));
    setPlanos(null);
  };


  // Fila para la que se está generando/descargando el CSV de resultados de
  // fórmulas (columna "CSV"). Pide GET /produccion/:id/formulas-csv — el
  // backend resuelve las fórmulas de producción asociadas al artículo de
  // esa fila (vía Asociación de Fórmulas) y devuelve un CSV con los
  // resultados (Valor 1 / Valor 2 de cada fórmula).
  const [generandoCSV, setGenerandoCSV] = useState(null);

  // Ids de las filas cuyo CSV ya se descargó (el botón pasa a azul). Se
  // guarda en localStorage para que sobreviva a recargar la pantalla; es
  // por navegador. Si el backend manda `csv_descargado` en la fila, también
  // se respeta (ver estadoBotonCSV).
  const [csvDescargados, setCsvDescargados] = useState(() => {
    try {
      const guardado = JSON.parse(
        localStorage.getItem("produccion_csv_descargados") || "[]",
      );
      return new Set(Array.isArray(guardado) ? guardado : []);
    } catch {
      return new Set();
    }
  });

  const marcarCSVDescargado = (id) => {
    setCsvDescargados((prev) => {
      const next = new Set(prev).add(id);
      try {
        localStorage.setItem(
          "produccion_csv_descargados",
          JSON.stringify([...next]),
        );
      } catch {
        /* sin storage: el azul dura hasta recargar */
      }
      return next;
    });
  };

  // Estado del botón CSV de una fila:
  //  - "sinFormula": no tiene código de producción elegido, o el código
  //    elegido no tiene fórmula cargada en modulos-domus → rojo,
  //    deshabilitado.
  //  - "descargado": ya se descargó el CSV de esa fila → azul.
  //  - "conFormula": tiene fórmula y todavía no se descargó → verde.
  // Si modulos-domus no pudo cargarse, se usa `row.tiene_formula` (si el
  // backend lo manda) o se asume que sí tiene fórmula.
  const estadoBotonCSV = (row) => {
    if (!row.codigo_produccion_id) return "sinFormula";
    const tieneFormula = codigosConFormula
      ? codigosConFormula.has(Number(row.codigo_produccion_id))
      : row.tiene_formula !== false;
    if (!tieneFormula) return "sinFormula";
    if (row.csv_descargado || csvDescargados.has(row.id)) return "descargado";
    return "conFormula";
  };

  const ESTILO_BOTON_CSV = {
    conFormula: {
      background: "#eafbf0",
      color: "#1a7a44",
      border: "#a5d6a7",
      title: "Descargar CSV con resultados de fórmulas",
    },
    descargado: {
      background: "#e3f0ff",
      color: "#1565c0",
      border: "#90caf9",
      title: "CSV ya descargado — click para volver a descargarlo",
    },
    sinFormula: {
      background: "#fdf0f0",
      color: "#c0392b",
      border: "#f0a0a0",
      title: "Este módulo no tiene fórmula de producción asociada",
    },
  };

  // Panel provisorio: se abre cuando el backend responde 422 (a la fila le
  // falta codartint/ancho/alto para poder calcular las fórmulas asociadas).
  // Carga esos 3 datos a mano, los guarda en produccion, y reintenta la
  // descarga del CSV.
  const [panelCSV, setPanelCSV] = useState(null);
  const [guardandoPanelCSV, setGuardandoPanelCSV] = useState(false);

  // Elegir variante antes de generar el CSV: cuando el artículo de la fila
  // tiene más de un código de producción vinculado (ver articulo_produccion),
  // clickear "CSV" ya no genera directo con el código que haya quedado
  // guardado en la fila — abre este selector para que se elija ahí mismo
  // cuál de los códigos vinculados aplica a ESTE ítem. Guarda `row` (la fila
  // de origen), `opciones` (los códigos vinculados al artículo) y
  // `seleccionado` (id elegido en el <select>, arranca en el que ya tuviera
  // la fila si es uno de los vinculados, si no en el primero).
  const [selectorCodigoCSV, setSelectorCodigoCSV] = useState(null);
  const [confirmandoCodigoCSV, setConfirmandoCodigoCSV] = useState(false);

  // Igual que selectorCodigoCSV pero para el subcódigo (variante puntual):
  // cuando el código de producción ya resuelto para el ítem tiene alguna
  // variante cargada en Módulos Domus, no se asume "sin variante" (ni lo
  // que ya tuviera guardado la fila) — se pregunta acá mismo antes de
  // generar el CSV, para no errar de variante al picar. Guarda `row`,
  // `opciones` (subcódigos ya usados para ese codigo_produccion_id) y
  // `seleccionado` ("" = sin variante, o el subcódigo elegido).
  const [selectorSubcodigoCSV, setSelectorSubcodigoCSV] = useState(null);
  const [confirmandoSubcodigoCSV, setConfirmandoSubcodigoCSV] = useState(false);

  // Melaminas disponibles para el desplegable de `color` (ver
  // GET /productos/melaminas en articulos_controller.js — filtra
  // articulos por rubro "melamina"/"MELAMINA"). Se guarda el `codartint`
  // en produccion.color, pero en pantalla siempre se muestra `articulo`
  // (el nombre), vía este mapa.
  const [melaminas, setMelaminas] = useState([]);

  // Ids de código de producción que tienen fórmula asociada en la tabla
  // modulos-domus (alguna pieza con formulax/formulay cargada). `null` =
  // todavía no cargó o falló la carga; en ese caso el botón CSV usa
  // `row.tiene_formula` como respaldo.
  const [codigosConFormula, setCodigosConFormula] = useState(null);

  // Vínculos artículo↔código de producción (N a N, ver articulo_produccion
  // en el backend), agrupados por codartint normalizado — mismo criterio
  // que subcodigosPorCodigoProduccion más abajo: se carga la tabla completa una
  // sola vez y se agrupa acá, en vez de pedir por artículo bajo demanda.
  const [codigosPorArticulo, setCodigosPorArticulo] = useState(new Map());

  // Lista COMPLETA de códigos de producción existentes (no solo los ya
  // vinculados al artículo de la fila) — para poder aplicar cualquier
  // código a cualquier ítem, tenga o no artículo asociado (ej. renglones
  // de servicio como "Colocación", sin codartint).
  const [todosLosCodigosProduccion, setTodosLosCodigosProduccion] = useState([]);

  // Subcódigos (variantes puntuales, ej. "02BAJO10MDF") ya cargados en
  // piezas de modulos-domus, agrupados por `codigo_produccion_id` — para
  // sugerir opciones (datalist) en el campo `subcodigo` de esta pantalla
  // sin obligar a escribirlo de memoria. Antes se agrupaba por `codartint`
  // de la pieza, pero ese campo casi siempre viene vacío (las piezas
  // cuelgan de codigo_produccion_id, el vínculo a artículos es aparte) —
  // por eso nunca aparecían sugerencias. Un código de producción sin
  // ninguna variante cargada todavía no aparece en el mapa (el campo sigue
  // siendo editable a mano igual).
  const [subcodigosPorCodigoProduccion, setSubcodigosPorCodigoProduccion] = useState(
    new Map(),
  );
  const nombreMelamina = (codartint) =>
    melaminas.find((m) => m.codartint === codartint)?.articulo ?? codartint;

  // Guardado de `color` por fila: mismo patrón de feedback que `modulo`.
  const [guardandoColorId, setGuardandoColorId] = useState(null);
  const [errorColorId, setErrorColorId] = useState(null);

  // Guardado de las columnas de seguimiento de proceso (DOMUS/OP/PERFORADO/
  // USPER/ARMADO/USARM/DESPACHO/USDES). Mismo patrón de feedback que
  // `modulo`/`color`, pero indexado por "id-campo" porque hay varias
  // columnas editables de este tipo en la misma fila.
  const [guardandoCampo, setGuardandoCampo] = useState(null); // `${id}-${campo}`
  const [errorCampo, setErrorCampo] = useState(null);

  // Filtro por etapa de proceso (los 3 botones DOMUS/PERFORADO/ARMADO arriba
  // de la tabla). `null` = sin filtro (se ven todos los ítems). Cada botón
  // muestra la "cola" de esa etapa: lo que ya pasó la etapa anterior (SI)
  // pero todavía no pasó la propia (NO). DOMUS es la primera etapa, así que
  // su cola es simplemente todo lo que sigue en NO.
  const [filtroEtapa, setFiltroEtapa] = useState(null);

  // Filtro por grupo (select al lado de los botones de etapa). "" = todos
  // los grupos. SIN_GRUPO filtra los ítems que no tienen grupo cargado.
  // Se combina con el filtro de etapa y con el buscador.
  const [filtroGrupo, setFiltroGrupo] = useState("");

  // ── Fetch ──────────────────────────────────────────────────────────────

  const [errorCarga, setErrorCarga] = useState(null);

  const fetchProduccion = () => {
    setLoading(true);
    setErrorCarga(null);
    authFetch(`${API}/produccion`)
      .then(async (r) => {
        const data = await r.json().catch(() => null);
        if (!r.ok) {
          throw new Error(data?.error || `HTTP ${r.status}`);
        }
        setRows(Array.isArray(data) ? data : []);
      })
      .catch((e) => {
        console.error(e);
        setErrorCarga(e.message);
        setRows([]);
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchProduccion();
    authFetch(`${API}/productos/melaminas`)
      .then((r) => r.json())
      .then((data) => setMelaminas(Array.isArray(data) ? data : []))
      .catch(console.error);
    authFetch(`${API}/modulos-domus`)
      .then(async (r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const data = await r.json();
        // Acepta un array directo o un objeto que envuelva el array
        const lista = Array.isArray(data)
          ? data
          : Object.values(data ?? {}).find(Array.isArray) ?? [];
        const codigos = new Set(
          lista
            .filter(tieneAlgunaFormula)
            .filter((m) => m.codigo_produccion_id != null)
            .map((m) => Number(m.codigo_produccion_id)),
        );
        setCodigosConFormula(codigos);

        // Subcódigos ya usados por código de producción (para el datalist
        // del campo `subcodigo` más abajo) — de TODAS las piezas, tengan o
        // no fórmula asignada todavía. Se agrupa por `codigo_produccion_id`
        // (la pieza no tiene codartint cargado).
        const porCodigo = new Map();
        lista.forEach((m) => {
          const sub = String(m.subcodigo ?? "").trim();
          if (!sub || m.codigo_produccion_id == null) return;
          const codigoId = Number(m.codigo_produccion_id);
          if (!porCodigo.has(codigoId)) porCodigo.set(codigoId, new Set());
          porCodigo.get(codigoId).add(sub);
        });
        setSubcodigosPorCodigoProduccion(
          new Map([...porCodigo].map(([k, v]) => [k, [...v].sort()])),
        );
      })
      .catch((e) => console.error("Error cargando modulos-domus:", e));
    // Vínculos artículo↔código de producción (ver articulo_produccion en el
    // backend): se traen todos de una y se agrupan acá por codartint, mismo
    // criterio que subcodigosPorCodigoProduccion de arriba.
    authFetch(`${API}/articulo-produccion`)
      .then(async (r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const data = await r.json();
        const lista = Array.isArray(data) ? data : [];
        const porArticulo = new Map();
        lista.forEach((v) => {
          const codigo = normalizarCodigo(v.codartint);
          if (!porArticulo.has(codigo)) porArticulo.set(codigo, []);
          porArticulo.get(codigo).push({
            id: v.codigo_produccion_id,
            codigo: v.codigo,
            descripcion: v.descripcion,
          });
        });
        setCodigosPorArticulo(porArticulo);
      })
      .catch((e) => console.error("Error cargando articulo-produccion:", e));
    authFetch(`${API}/codigos-produccion`)
      .then(async (r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const data = await r.json();
        setTodosLosCodigosProduccion(Array.isArray(data) ? data : []);
      })
      .catch((e) => console.error("Error cargando codigos-produccion:", e));
  }, []);

  // ── Edición del código de producción ────────────────────────────────────
  //
  // Reemplaza a `modulo` como texto libre: ahora se elige de los códigos
  // vinculados al artículo de la fila (ver articulo_produccion). Se guarda
  // al cambiar (no hay blur, es un <select>), mismo patrón que handleColorChange.
  // El backend sincroniza `modulo` solo (texto legacy, usado en el CSV y en
  // el buscador de esta pantalla) — acá se actualiza también en optimista
  // para que se vea al toque sin esperar el refetch.
  const handleCodigoProduccionChange = async (row, valorId) => {
    const nuevoId = valorId ? Number(valorId) : null;
    const codigoTexto = nuevoId
      ? todosLosCodigosProduccion.find((c) => c.id === nuevoId)?.codigo ?? row.modulo
      : null;
    setRows((prev) =>
      prev.map((r) =>
        r.id === row.id
          ? { ...r, codigo_produccion_id: nuevoId, modulo: codigoTexto, subcodigo: null }
          : r,
      ),
    );
    setGuardandoId(row.id);
    setErrorGuardadoId(null);
    try {
      const res = await authFetch(`${API}/produccion/${row.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        // El subcódigo pertenece al código anterior: se borra al cambiar de
        // código para que el campo ofrezca las variantes del código nuevo.
        body: JSON.stringify({ codigo_produccion_id: nuevoId, subcodigo: null }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } catch (e) {
      console.error("Error guardando código de producción:", e);
      setErrorGuardadoId(row.id);
    } finally {
      setGuardandoId(null);
    }
  };

  // Ids de fila para los que ya se intentó la auto-asignación de más abajo
  // (con éxito o no) — evita reintentar en cada render mientras se espera
  // la respuesta del PUT, y evita re-disparar sobre una fila donde el
  // usuario ya eligió "Sin código" a propósito.
  const autoAsignados = useRef(new Set());

  // Auto-selección del código de producción "correcto" cuando el ítem
  // llega desde el presupuesto SIN ninguno elegido (codigo_produccion_id
  // null) y el artículo tiene varios códigos vinculados (ver
  // articulo_produccion): en vez de dejar el botón CSV en rojo hasta que
  // alguien adivine cuál de todos elegir a mano, se busca — entre los
  // códigos vinculados a ESE artículo — cuál es el único que ya tiene
  // piezas con fórmula cargada en Módulos Domus (`codigosConFormula`, el
  // mismo criterio que usa el botón CSV para pintarse verde). Si hay
  // exactamente uno así, se asigna solo. Si hay cero o más de uno sigue
  // ambiguo — no se adivina, queda para elegir a mano en el desplegable
  // (que ahora marca con ✓ cuáles tienen fórmula, ver columna "Cód.
  // Producción").
  useEffect(() => {
    if (!codigosConFormula || codigosPorArticulo.size === 0) return;
    rows.forEach((row) => {
      if (row.codigo_produccion_id || !row.codartint) return;
      if (autoAsignados.current.has(row.id)) return;
      const vinculados = codigosPorArticulo.get(normalizarCodigo(row.codartint)) ?? [];
      const conFormula = vinculados.filter((o) => codigosConFormula.has(Number(o.id)));
      if (conFormula.length !== 1) return;
      autoAsignados.current.add(row.id);
      handleCodigoProduccionChange(row, conFormula[0].id);
    });
  }, [rows, codigosPorArticulo, codigosConFormula]);

  // Alta rápida: crea un código de producción nuevo y, si el ítem tiene
  // artículo (codartint), lo vincula también vía articulo_produccion — si
  // no tiene (ej. renglones de servicio como "Colocación"), se salta ese
  // paso y el código queda igual asignado directo en produccion.codigo_produccion_id.
  const handleCrearYVincularCodigo = async (row) => {
    const codigo = window.prompt("Código de producción nuevo (ej: PRD-00123):");
    if (!codigo || !codigo.trim()) return;
    try {
      const resCod = await authFetch(`${API}/codigos-produccion`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ codigo: codigo.trim() }),
      });
      const nuevoCodigo = await resCod.json().catch(() => null);
      if (!resCod.ok) {
        throw new Error(nuevoCodigo?.error || `HTTP ${resCod.status}`);
      }
      if (row.codartint) {
        const resVinculo = await authFetch(`${API}/articulo-produccion`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            codartint: row.codartint,
            codigo_produccion_id: nuevoCodigo.id,
          }),
        });
        if (!resVinculo.ok) throw new Error(`HTTP ${resVinculo.status}`);
        setCodigosPorArticulo((prev) => {
          const next = new Map(prev);
          const codigoArt = normalizarCodigo(row.codartint);
          const lista = next.get(codigoArt) ?? [];
          next.set(codigoArt, [
            ...lista,
            {
              id: nuevoCodigo.id,
              codigo: nuevoCodigo.codigo,
              descripcion: nuevoCodigo.descripcion ?? null,
            },
          ]);
          return next;
        });
      }
      setTodosLosCodigosProduccion((prev) => [
        ...prev,
        {
          id: nuevoCodigo.id,
          codigo: nuevoCodigo.codigo,
          descripcion: nuevoCodigo.descripcion ?? null,
        },
      ]);
      handleCodigoProduccionChange(row, String(nuevoCodigo.id));
    } catch (e) {
      console.error("Error creando código de producción:", e);
      alert(e.message || "No se pudo crear/vincular el código de producción.");
    }
  };

  const handleColorChange = async (row, valor) => {
    setRows((prev) =>
      prev.map((r) => (r.id === row.id ? { ...r, color: valor } : r)),
    );
    setGuardandoColorId(row.id);
    setErrorColorId(null);
    try {
      const res = await authFetch(`${API}/produccion/${row.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ color: valor || null }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } catch (e) {
      console.error("Error guardando color:", e);
      setErrorColorId(row.id);
    } finally {
      setGuardandoColorId(null);
    }
  };

  // ── Edición de las columnas de seguimiento de proceso ───────────────────

  // Select SI/NO (DOMUS, PERFORADO, ARMADO, DESPACHO): se guarda al cambiar,
  // igual que `color`.
  const handleEtapaChange = async (row, campo, valor) => {
    setRows((prev) =>
      prev.map((r) => (r.id === row.id ? { ...r, [campo]: valor } : r)),
    );
    const key = `${row.id}-${campo}`;
    setGuardandoCampo(key);
    setErrorCampo(null);
    try {
      const res = await authFetch(`${API}/produccion/${row.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [campo]: valor }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } catch (e) {
      console.error(`Error guardando ${campo}:`, e);
      setErrorCampo(key);
    } finally {
      setGuardandoCampo(null);
    }
  };

  // Input de texto (OP, USPER, USARM, USDES): se guarda al salir del campo,
  // igual que `modulo`.
  const handleTextoCampoChange = (id, campo, valor) => {
    setRows((prev) =>
      prev.map((r) => (r.id === id ? { ...r, [campo]: valor } : r)),
    );
  };

  // Campos numéricos (medidas): a diferencia de OP/USPER/etc, acá "0" es un
  // valor válido y hay que mandar Number, no string, para que coincida con
  // el tipo DECIMAL de la columna en MySQL.
  const CAMPOS_NUMERICOS = ["ancho", "profundidad", "alto", "cantidad"];

  // `valorNuevo` (lo que devuelve InputCampo al salir del campo) se usa en vez
  // de row[campo]: el buffer local ya no actualiza rows por tecla, así que
  // `row` todavía tiene el valor viejo. También lo vuelca a rows.
  const handleTextoCampoBlur = async (row, campo, valorNuevo) => {
    const key = `${row.id}-${campo}`;
    if (valorNuevo !== undefined) handleTextoCampoChange(row.id, campo, valorNuevo);
    setGuardandoCampo(key);
    setErrorCampo(null);
    const esNumerico = CAMPOS_NUMERICOS.includes(campo);
    const valorCrudo = valorNuevo !== undefined ? valorNuevo : row[campo];
    const valor = esNumerico
      ? valorCrudo === "" || valorCrudo === null || valorCrudo === undefined
        ? null
        : Number(valorCrudo)
      : valorCrudo || null;
    try {
      const res = await authFetch(`${API}/produccion/${row.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [campo]: valor }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } catch (e) {
      console.error(`Error guardando ${campo}:`, e);
      setErrorCampo(key);
    } finally {
      setGuardandoCampo(null);
    }
  };

  // ── Descarga de CSV con resultados de fórmulas de producción ───────────
  // NOTA: el endpoint /produccion/:id/formulas-csv todavía no existe en el
  // backend — falta construirlo cuando esté lista la pantalla de Asociación
  // de Fórmulas (qué fórmulas aplican a qué artículo).

  // Guarda `subcodigo` con un valor explícito (no depende de que `rows` ya
  // se haya actualizado antes del blur) — mismo PUT que usa el campo de
  // texto de la columna, para el selector de variante previo al CSV.
  const handleSubcodigoGuardar = async (row, valor) => {
    const key = `${row.id}-subcodigo`;
    setGuardandoCampo(key);
    setErrorCampo(null);
    try {
      const res = await authFetch(`${API}/produccion/${row.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subcodigo: valor || null }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      handleTextoCampoChange(row.id, "subcodigo", valor || "");
    } catch (e) {
      console.error("Error guardando subcodigo:", e);
      setErrorCampo(key);
      throw e;
    } finally {
      setGuardandoCampo(null);
    }
  };

  // Paso intermedio entre "ya se sabe qué código de producción aplica" y
  // "generar el CSV": si ese código tiene alguna variante (subcódigo)
  // cargada en Módulos Domus, no se asume "sin variante" — se pregunta acá
  // mismo (ver selectorSubcodigoCSV). Sin ninguna variante cargada no hay
  // nada que elegir, sigue directo.
  const continuarHaciaSubcodigoOEjecutar = (row) => {
    const opciones =
      row.codigo_produccion_id != null
        ? subcodigosPorCodigoProduccion.get(Number(row.codigo_produccion_id)) ?? []
        : [];
    if (opciones.length > 0) {
      setSelectorSubcodigoCSV({
        row,
        opciones,
        seleccionado: opciones.includes(row.subcodigo ?? "") ? row.subcodigo : "",
      });
      return;
    }
    ejecutarDescargaCSV(row);
  };

  // Confirmación del selector de subcódigo: si la elección difiere de lo
  // que ya tenía guardado la fila, primero la persiste y recién con eso
  // hecho pide el CSV (mismo motivo que handleConfirmarCodigoCSV: el
  // backend arma las piezas a partir de lo guardado en `produccion`).
  const handleConfirmarSubcodigoCSV = async () => {
    if (!selectorSubcodigoCSV) return;
    const { row, seleccionado } = selectorSubcodigoCSV;
    setConfirmandoSubcodigoCSV(true);
    try {
      let filaParaCSV = row;
      if ((seleccionado || "") !== (row.subcodigo ?? "")) {
        await handleSubcodigoGuardar(row, seleccionado);
        filaParaCSV = { ...row, subcodigo: seleccionado || null };
      }
      setSelectorSubcodigoCSV(null);
      await ejecutarDescargaCSV(filaParaCSV);
    } finally {
      setConfirmandoSubcodigoCSV(false);
    }
  };

  const handleDescargarCSV = (row) => {
    // Si el artículo de esta fila tiene más de un código de producción
    // vinculado, no se asume cuál usar (ni siquiera el que ya tuviera
    // guardado la fila) — se pregunta acá mismo. Con 0 o 1 vinculado no hay
    // nada que elegir, sigue directo (0 → el backend va a pedir que se
    // vincule uno, mismo mensaje de siempre).
    const opciones = codigosPorArticulo.get(normalizarCodigo(row.codartint)) ?? [];
    if (opciones.length > 1) {
      const actualEsValido = opciones.some(
        (o) => String(o.id) === String(row.codigo_produccion_id ?? ""),
      );
      setSelectorCodigoCSV({
        row,
        opciones,
        seleccionado: actualEsValido ? row.codigo_produccion_id : opciones[0].id,
      });
      return;
    }
    continuarHaciaSubcodigoOEjecutar(row);
  };

  // Confirmación del selector de variante: si la elección difiere de lo que
  // ya tenía guardado la fila, primero la persiste (mismo PUT que usa el
  // desplegable "Cód. Producción" de la tabla) y recién con eso hecho pide
  // el CSV — el backend arma las piezas a partir del codigo_produccion_id
  // guardado en `produccion`, así que tiene que estar guardado ANTES de
  // pedir /formulas-csv.
  const handleConfirmarCodigoCSV = async () => {
    if (!selectorCodigoCSV) return;
    const { row, seleccionado } = selectorCodigoCSV;
    setConfirmandoCodigoCSV(true);
    try {
      let filaParaCSV = row;
      if (String(seleccionado) !== String(row.codigo_produccion_id ?? "")) {
        await handleCodigoProduccionChange(row, seleccionado);
        filaParaCSV = { ...row, codigo_produccion_id: Number(seleccionado), subcodigo: null };
      }
      setSelectorCodigoCSV(null);
      continuarHaciaSubcodigoOEjecutar(filaParaCSV);
    } finally {
      setConfirmandoCodigoCSV(false);
    }
  };

  const ejecutarDescargaCSV = async (row) => {
    setGenerandoCSV(row.id);
    try {
      const res = await authFetch(`${API}/produccion/${row.id}/formulas-csv`);
      if (res.status === 422) {
        const data = await res.json().catch(() => ({}));
        const faltantes = Array.isArray(data.faltantes) ? data.faltantes : [];
        // El panel provisorio solo carga codartint/ancho/alto. Si lo que
        // falta es el código de producción, se lo pide acá mismo (se elige
        // en la columna "Cód. Producción") — el panel no maneja ese campo.
        if (faltantes.includes("codigo_produccion")) {
          alert(
            'A este ítem le falta elegir un código de producción (columna "Cód. Producción").',
          );
          if (faltantes.every((f) => f === "codigo_produccion")) return;
        }
        // Faltan codartint/ancho/alto — pedirlos con el panel provisorio.
        setPanelCSV({
          row,
          codartint: row.codartint ?? "",
          ancho: row.ancho ?? "",
          alto: row.alto ?? "",
        });
        return;
      }
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.detail || `HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${row.codpro || row.id}-formulas.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
      marcarCSVDescargado(row.id);
    } catch (e) {
      console.error("Error generando CSV:", e);
      alert(e.message || "No se pudo generar el CSV.");
    } finally {
      setGenerandoCSV(null);
    }
  };

  // Guarda codartint/ancho/alto cargados en el panel provisorio y reintenta
  // la descarga del CSV con esos datos ya puestos en la fila.
  const handleGuardarPanelCSV = async () => {
    if (!panelCSV) return;
    const { row, codartint, ancho, alto } = panelCSV;
    setGuardandoPanelCSV(true);
    try {
      const body = {
        codartint: codartint || null,
        ancho: ancho === "" ? null : Number(ancho),
        alto: alto === "" ? null : Number(alto),
      };
      const res = await authFetch(`${API}/produccion/${row.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const filaActualizada = { ...row, ...body };
      setRows((prev) =>
        prev.map((r) => (r.id === row.id ? { ...r, ...body } : r)),
      );
      setPanelCSV(null);
      handleDescargarCSV(filaActualizada);
    } catch (e) {
      console.error("Error guardando datos para el CSV:", e);
      alert("No se pudieron guardar los datos. Probá de nuevo.");
    } finally {
      setGuardandoPanelCSV(false);
    }
  };

  // ── Escaneo de código de barras ─────────────────────────────────────────

  const handleCodigoDetectado = (codigo) => {
    setEscaneando(false);
    const limpio = codigo.trim();
    const fila =
      rows.find((r) => (r.codpro ?? "").toLowerCase() === limpio.toLowerCase()) ??
      rows.find((r) => codSimil(r.codpro) === codSimil(limpio));
    if (fila) {
      setDetalle(fila);
    } else {
      alert(`No se encontró ningún ítem con el código "${limpio}".`);
    }
  };

  // ── Filtro ────────────────────────────────────────────────────────────

  // Evalúa si una fila cae dentro de la "cola" de la etapa seleccionada.
  // DOMUS: todo lo que sigue en NO (primera etapa, sin requisito previo).
  // PERFORADO: DOMUS=SI y PERFORADO=NO (ya pasó Domus, falta perforar).
  // ARMADO: DOMUS=SI, PERFORADO=SI y ARMADO=NO (ya pasó las dos anteriores,
  // falta armar).
  const cumpleEtapa = (r) => {
    if (!filtroEtapa) return true;
    if (filtroEtapa === "DOMUS") return (r.DOMUS ?? "NO") !== "SI";
    if (filtroEtapa === "PERFORADO")
      return r.DOMUS === "SI" && (r.PERFORADO ?? "NO") !== "SI";
    if (filtroEtapa === "ARMADO")
      return (
        r.DOMUS === "SI" &&
        r.PERFORADO === "SI" &&
        (r.ARMADO ?? "NO") !== "SI"
      );
    return true;
  };

  // Grupos distintos presentes en `rows` (para las opciones del select).
  // Se comparan recortados para que "A " y "A" no aparezcan como dos grupos.
  const SIN_GRUPO = "__sin_grupo__";
  const grupoDe = (r) => String(r.grupo ?? "").trim();
  const gruposDisponibles = [
    ...new Set(rows.map(grupoDe).filter((g) => g !== "")),
  ].sort((a, b) => a.localeCompare(b, "es", { numeric: true }));
  const haySinGrupo = rows.some((r) => grupoDe(r) === "");

  // Si el grupo elegido ya no existe (ej: se recargó la lista y desapareció),
  // se ignora el filtro en vez de dejar la tabla vacía sin explicación.
  const grupoActivo =
    filtroGrupo === SIN_GRUPO
      ? haySinGrupo
        ? SIN_GRUPO
        : ""
      : gruposDisponibles.includes(filtroGrupo)
        ? filtroGrupo
        : "";

  const cumpleGrupo = (r) => {
    if (!grupoActivo) return true;
    if (grupoActivo === SIN_GRUPO) return grupoDe(r) === "";
    return grupoDe(r) === grupoActivo;
  };

  // Texto del código de producción elegido en cada fila (código + descripción),
  // tomado de la tabla de códigos por `codigo_produccion_id`: así el buscador
  // lo encuentra aunque `row.modulo` (texto guardado en la fila) esté
  // desactualizado o vacío.
  const textoCodigoPorId = new Map(
    todosLosCodigosProduccion.map((o) => [
      String(o.id),
      `${o.codigo ?? ""} ${o.descripcion ?? ""}`.toLowerCase(),
    ]),
  );
  // ¿La fila contiene este texto en alguna de sus columnas? (vacío = sí)
  const coincide = (r, texto) => {
    const q = String(texto ?? "").trim().toLowerCase();
    if (!q) return true;
    const qSimil = codSimil(q);
    return (
      (r.codpro ?? "").toLowerCase().includes(q) ||
      (qSimil !== "" && codSimil(r.codpro).includes(qSimil)) ||
      (r.codartint ?? "").toLowerCase().includes(q) ||
      (textoCodigoPorId.get(String(r.codigo_produccion_id)) ?? "").includes(q) ||
      (r.cliente_nombre ?? "").toLowerCase().includes(q) ||
      String(r.numeropres ?? "").includes(q) ||
      (r.grupo ?? "").toLowerCase().includes(q) ||
      (r.producto ?? "").toLowerCase().includes(q) ||
      (r.modulo ?? "").toLowerCase().includes(q) ||
      (r.color ? nombreMelamina(r.color) : "").toLowerCase().includes(q) ||
      (r.subcodigo ?? "").toLowerCase().includes(q) ||
      (r.OP ?? "").toLowerCase().includes(q) ||
      (r.USPER ?? "").toLowerCase().includes(q) ||
      (r.USARM ?? "").toLowerCase().includes(q) ||
      (r.USDES ?? "").toLowerCase().includes(q)
    );
  };
  // Doble filtro: la fila tiene que coincidir con el buscador principal Y con el segundo
  const filtered = rows.filter(
    (r) => cumpleEtapa(r) && cumpleGrupo(r) && coincide(r, search) && coincide(r, search2),
  );

  const pendientes = rows.filter((r) => !r.modulo || !r.modulo.trim()).length;

  // Cantidades para los badges de los 3 botones de etapa (siempre contadas
  // sobre `rows` completo, no sobre `filtered`, para que el número no
  // cambie según qué botón esté activo).
  // Sí respetan el grupo elegido (así el número del botón coincide con lo
  // que se ve al apretarlo), pero no el buscador ni la etapa activa.
  const rowsDelGrupo = rows.filter(cumpleGrupo);
  const countDomus = rowsDelGrupo.filter(
    (r) => (r.DOMUS ?? "NO") !== "SI",
  ).length;
  const countPerforado = rowsDelGrupo.filter(
    (r) => r.DOMUS === "SI" && (r.PERFORADO ?? "NO") !== "SI",
  ).length;
  const countArmado = rowsDelGrupo.filter(
    (r) =>
      r.DOMUS === "SI" && r.PERFORADO === "SI" && (r.ARMADO ?? "NO") !== "SI",
  ).length;

  // ── Selección ─────────────────────────────────────────────────────────

  const handleSelect = (row) => {
    setSelected(row?.id === selected?.id ? null : row);
  };

  // ── DELETE fila puntual ──────────────────────────────────────────────

  const handleDelete = async () => {
    if (!aEliminar) return;
    setEliminando(true);
    try {
      const res = await authFetch(`${API}/produccion/${aEliminar.id}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setRows((prev) => prev.filter((r) => r.id !== aEliminar.id));
      if (selected?.id === aEliminar.id) setSelected(null);
      setAEliminar(null);
    } catch (e) {
      console.error("Error borrando fila de producción:", e);
      alert("No se pudo borrar la fila. Revisá la consola.");
    } finally {
      setEliminando(false);
    }
  };

  // ── Estilos compartidos por los campos editables de la tabla ───────────

  const estiloInput = (row, campo, guardandoId, errorId) => ({
    width: "100%",
    maxWidth: "140px",
    padding: "4px 8px",
    fontSize: "12px",
    fontFamily: "'Space Mono',monospace",
    border: `1.5px solid ${errorId === (campo ? `${row.id}-${campo}` : row.id) ? "#e57373" : "#b8d6ef"}`,
    borderRadius: "4px",
    background: guardandoId === (campo ? `${row.id}-${campo}` : row.id) ? "#fffbe6" : "#fff",
    color: "#0a3a5c",
  });

  // ── Columnas ──────────────────────────────────────────────────────────

  // Columnas base: siempre se muestran (código, presupuesto, cliente,
  // producto, módulo y color) sin importar qué botón de etapa esté activo.
  const columnasBase = [
    {
      key: "codpro",
      label: "Cód.",
      render: (v, row) => (
        <span
          onClick={(e) => {
            e.stopPropagation();
            setDetalle(row);
          }}
          title="Ver detalle"
          style={{
            display: "inline-block",
            background: "#0a3a5c",
            color: "#fff",
            borderRadius: "4px",
            padding: "1px 8px",
            fontSize: "11px",
            fontWeight: 700,
            letterSpacing: "0.5px",
            fontFamily: "'Space Mono', monospace",
            cursor: "pointer",
          }}
        >
          {v ?? "—"}
        </span>
      ),
    },
    {
      key: "numeropres",
      label: "N°",
      render: (v) => (v ? String(v).padStart(4, "0") : "—"),
    },
    {
      key: "revision",
      label: "Rev.",
      render: (v) => (
        <span
          style={{
            display: "inline-block",
            background: Number(v) === 0 ? "#eaf3fb" : "#fff3cd",
            color: Number(v) === 0 ? "#2d7fc1" : "#856404",
            border: `1px solid ${Number(v) === 0 ? "#b8d6ef" : "#ffc107"}`,
            borderRadius: "4px",
            padding: "1px 8px",
            fontSize: "11px",
            fontWeight: 700,
            fontFamily: "'Space Mono', monospace",
          }}
        >
          Rev. {v ?? 0}
        </span>
      ),
    },
    {
      key: "cliente_nombre",
      label: "Cliente",
      render: (v) => v ?? "(sin cliente)",
    },
    { key: "grupo", label: "Grupo", render: (v) => v ?? "—" },
    { key: "producto", label: "Producto", render: (v) => v ?? "—" },
    {
      key: "cantidad",
      label: "Cant.",
      render: (v, row) => (
        <InputCampo
          type="number"
          step="0.1"
          valor={row.cantidad ?? ""}
          placeholder="—"
          onClick={(e) => e.stopPropagation()}
          onGuardar={(val) => handleTextoCampoBlur(row, "cantidad", val)}
          reintentar={errorCampo === `${row.id}-cantidad`}
          style={{
            ...estiloInput(row, "cantidad", guardandoCampo, errorCampo),
            maxWidth: "70px",
          }}
        />
      ),
    },
    {
      key: "modulo",
      label: "Cód. Producción",
      render: (v, row) => {
        const opciones = todosLosCodigosProduccion;
        const valorActual = row.codigo_produccion_id ?? "";
        // Si el código actual no está entre los existentes (p.ej. se borró),
        // se agrega como opción suelta para no perder la selección visualmente.
        const tieneActual = opciones.some(
          (o) => String(o.id) === String(valorActual),
        );
        return (
          <select
            value={valorActual}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => {
              if (e.target.value === "__nuevo__") {
                handleCrearYVincularCodigo(row);
                return;
              }
              handleCodigoProduccionChange(row, e.target.value);
            }}
            style={{
              width: "100%",
              maxWidth: "180px",
              padding: "4px 8px",
              fontSize: "12px",
              fontFamily: "'Space Mono',monospace",
              border: `1.5px solid ${
                errorGuardadoId === row.id ? "#e57373" : "#b8d6ef"
              }`,
              borderRadius: "4px",
              background: guardandoId === row.id ? "#fffbe6" : "#fff",
              color: "#0a3a5c",
            }}
          >
            <option value="">Sin código</option>
            {!tieneActual && valorActual && (
              <option value={valorActual}>
                {row.modulo || valorActual} (vínculo no vigente)
              </option>
            )}
            {opciones.map((o) => (
              <option key={o.id} value={o.id}>
                {o.codigo}
                {o.descripcion ? ` — ${o.descripcion}` : ""}
                {codigosConFormula?.has(Number(o.id)) ? " ✓" : ""}
              </option>
            ))}
            <option value="__nuevo__">+ Nuevo código…</option>
          </select>
        );
      },
    },
    // Artículo vinculado (codartint): junto con ancho/alto, es lo que pide
    // el panel provisorio del CSV cuando el backend responde 422 (ver
    // ejecutarDescargaCSV). No tenía columna propia en la tabla, así que no
    // había forma de ver ni cargar este dato salvo que fallara el CSV -
    // se agrega acá, editado igual que OP/Subcódigo (texto libre, se guarda
    // al salir del campo, vía el mismo PUT /produccion/:id genérico). Al
    // cargarlo acá también dispara el useEffect de auto-asignación de
    // código de producción (ver más arriba) si el artículo tiene un único
    // código vinculado con fórmula.
    {
      key: "codartint",
      label: "Art. vinculado",
      render: (v, row) => (
        <InputCampo
          type="text"
          valor={row.codartint ?? ""}
          placeholder="Ej: KITMP000"
          onClick={(e) => e.stopPropagation()}
          onGuardar={(val) => handleTextoCampoBlur(row, "codartint", val)}
          reintentar={errorCampo === `${row.id}-codartint`}
          maxLength={50}
          style={{
            ...estiloInput(row, "codartint", guardandoCampo, errorCampo),
            maxWidth: "130px",
          }}
        />
      ),
    },
    // Medidas del módulo (mm), usadas también para calcular las fórmulas
    // del CSV de producción (ver handleDescargarCSV/panelCSV más abajo).
    // Se editan igual que OP/USPER/etc.: inline, se guardan al salir del
    // campo, vía el mismo PUT /produccion/:id genérico.
    ...["ancho", "profundidad", "alto"].map((campoMedida) => ({
      key: campoMedida,
      label: campoMedida.charAt(0).toUpperCase() + campoMedida.slice(1),
      render: (v, row) => (
        <InputCampo
          type="number"
          step="0.1"
          valor={row[campoMedida] ?? ""}
          placeholder="—"
          onClick={(e) => e.stopPropagation()}
          onGuardar={(val) => handleTextoCampoBlur(row, campoMedida, val)}
          reintentar={errorCampo === `${row.id}-${campoMedida}`}
          style={{
            ...estiloInput(row, campoMedida, guardandoCampo, errorCampo),
            maxWidth: "90px",
          }}
        />
      ),
    })),
    // Variante puntual del código de producción (ej. "02BAJO10MDF"):
    // determina qué piezas de modulos-domus se usan al armar el CSV de
    // fórmulas (ver handleDescargarCSV). El datalist sugiere las variantes
    // ya cargadas para ese codigo_produccion_id en Módulos Domus, pero el
    // campo admite escribir una nueva libremente.
    {
      key: "subcodigo",
      label: "Subcódigo",
      render: (v, row) => {
        const opciones =
          row.codigo_produccion_id != null
            ? subcodigosPorCodigoProduccion.get(Number(row.codigo_produccion_id)) ?? []
            : [];
        return (
          <SubcodigoSelector
            valor={row.subcodigo ?? ""}
            opciones={opciones}
            placeholder={row.codigo_produccion_id ? "Sin variante" : "Sin código"}
            onElegir={(val) => handleSubcodigoGuardar(row, val)}
            onTerminar={(val) => handleTextoCampoBlur(row, "subcodigo", val)}
            style={{
              ...estiloInput(row, "subcodigo", guardandoCampo, errorCampo),
              maxWidth: "150px",
            }}
          />
        );
      },
    },
    {
      key: "color",
      label: "Color",
      render: (v, row) => (
        <div onClick={(e) => e.stopPropagation()}>
          <ColorCombo
            value={row.color ?? ""}
            opciones={melaminas}
            onElegir={(v) => handleColorChange(row, v)}
            estiloInput={{
              width: "100%",
              maxWidth: "200px",
              boxSizing: "border-box",
              padding: "4px 8px",
              fontSize: "12px",
              fontFamily: "'Space Mono',monospace",
              border: `1.5px solid ${
                errorColorId === row.id ? "#e57373" : "#b8d6ef"
              }`,
              borderRadius: "4px",
              background: guardandoColorId === row.id ? "#fffbe6" : "#fff",
              color: "#0a3a5c",
            }}
          />
        </div>
      ),
    },
    {
      key: "modelo3d",
      label: "3D",
      render: (v, row) => (
        <button
          onClick={(e) => {
            e.stopPropagation();
            setModelo3D(row);
          }}
          title="Ver módulo en 3D"
          style={{
            background: "#eaf3fb",
            color: "#0a3a5c",
            border: "1px solid #b8d6ef",
            borderRadius: "4px",
            padding: "3px 10px",
            fontSize: "12px",
            fontWeight: 700,
            cursor: "pointer",
            fontFamily: "'Space Mono', monospace",
          }}
        >
          🧊 Ver
        </button>
      ),
    },
    {
      key: "cant_planos",
      label: "Planos",
      render: (v, row) => {
        const hay = Number(row.cant_planos) > 0;
        return (
          <button
            onClick={(e) => {
              e.stopPropagation();
              if (hay) abrirPlanos(row);
            }}
            disabled={!hay}
            title={
              hay
                ? "Ver planos del módulo (cotas y explotado)"
                : row.codigo_produccion_id
                  ? "Este código de producción todavía no tiene planos (se suben al Exportar DXF desde DOMUS2)"
                  : "Elegí primero el código de producción"
            }
            style={{
              background: hay ? "#eaf3fb" : "#f1f1f1",
              color: hay ? "#0a3a5c" : "#9aa5ae",
              border: `1px solid ${hay ? "#b8d6ef" : "#ddd"}`,
              borderRadius: "4px",
              padding: "3px 10px",
              fontSize: "12px",
              fontWeight: 700,
              cursor: hay ? "pointer" : "not-allowed",
              fontFamily: "'Space Mono', monospace",
            }}
          >
            📐 {hay ? "Ver" : "—"}
          </button>
        );
      },
    },
    {
      key: "csv",
      label: "CSV",
      render: (v, row) => {
        const estado = estadoBotonCSV(row);
        const est = ESTILO_BOTON_CSV[estado];
        const sinFormula = estado === "sinFormula";
        const generando = generandoCSV === row.id;
        return (
          <button
            onClick={(e) => {
              e.stopPropagation();
              handleDescargarCSV(row);
            }}
            disabled={sinFormula || generando}
            title={
              sinFormula
                ? `${est.title} (código: "${row.modulo || ""}")`
                : est.title
            }
            style={{
              background: est.background,
              color: est.color,
              border: `1px solid ${est.border}`,
              borderRadius: "4px",
              padding: "3px 10px",
              fontSize: "12px",
              fontWeight: 700,
              cursor: generando ? "wait" : sinFormula ? "not-allowed" : "pointer",
              fontFamily: "'Space Mono', monospace",
              opacity: generando ? 0.6 : 1,
            }}
          >
            {generando ? "…" : "📄 CSV"}
          </button>
        );
      },
    },
  ];

  const columnaOP = {
    key: "OP",
    label: "OP",
    render: (v, row) => (
      <InputCampo
        type="text"
        valor={row.OP ?? ""}
        placeholder="—"
        onClick={(e) => e.stopPropagation()}
        onGuardar={(val) => handleTextoCampoBlur(row, "OP", val)}
        reintentar={errorCampo === `${row.id}-OP`}
        maxLength={10}
        style={estiloInput(row, "OP", guardandoCampo, errorCampo)}
      />
    ),
  };

  // Columnas de cada etapa (Domus/Perforado/Armado/Despacho), agrupadas por
  // etapa para poder elegir cuáles mostrar según el filtro activo.
  //
  // El select SI/NO de Domus/Perforado/Armado se sacó de la tabla (siguen
  // editables desde el modal de detalle o quedan solo como filtro arriba);
  // Despacho conserva su select porque no se pidió sacarlo. Los campos de
  // usuario (Perforado/Armado/Despacho) se mantienen igual.
  const ETAPAS_SIN_SELECT = ["DOMUS", "PERFORADO", "ARMADO"];
  const columnasPorEtapa = {};
  ETAPAS.forEach(({ campo, label, usuario }) => {
    const cols = [];
    if (!ETAPAS_SIN_SELECT.includes(campo)) {
      cols.push({
        key: campo,
        label,
        render: (v, row) => (
          <select
            value={row[campo] ?? "NO"}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => handleEtapaChange(row, campo, e.target.value)}
            style={estiloInput(row, campo, guardandoCampo, errorCampo)}
          >
            <option value="NO">NO</option>
            <option value="SI">SI</option>
          </select>
        ),
      });
    }
    if (usuario) {
      cols.push({
        key: usuario,
        label: `Usuario (${label})`,
        render: (v, row) => (
          <InputCampo
            type="text"
            valor={row[usuario] ?? ""}
            placeholder="—"
            onClick={(e) => e.stopPropagation()}
            onGuardar={(val) => handleTextoCampoBlur(row, usuario, val)}
            reintentar={errorCampo === `${row.id}-${usuario}`}
            maxLength={50}
            style={estiloInput(row, usuario, guardandoCampo, errorCampo)}
          />
        ),
      });
    }
    columnasPorEtapa[campo] = cols;
  });

  // Qué columnas de etapa se agregan después de las base, según el botón
  // activo. Sin filtro: todo (OP + las 4 etapas). Con un filtro activo, solo
  // se muestran las etapas YA completadas (para confirmar que están en SI)
  // — nunca la etapa que se está filtrando ni las siguientes, porque ahí
  // todavía no hay nada cargado.
  //   DOMUS      → solo columnas base (hasta Color)
  //   PERFORADO  → base + Domus
  //   ARMADO     → base + Domus + Perforado
  const columnasEtapasSegunFiltro = {
    DOMUS: [],
    PERFORADO: [...columnasPorEtapa.DOMUS],
    ARMADO: [...columnasPorEtapa.DOMUS, ...columnasPorEtapa.PERFORADO],
  };

  // A los operarios no se les muestra la columna CSV (descarga de
  // resultados de fórmulas) — se filtra acá, después de armar
  // columnasBase, para no tocar el resto de la lógica de columnas.
  const columnasBaseSegunRol = esOperario
    ? columnasBase.filter((c) => c.key !== "csv")
    : columnasBase;

  const columns = filtroEtapa
    ? [...columnasBaseSegunRol, ...columnasEtapasSegunFiltro[filtroEtapa]]
    : [
        ...columnasBaseSegunRol,
        columnaOP,
        ...ETAPAS.flatMap(({ campo }) => columnasPorEtapa[campo]),
      ];

  // ── Render ────────────────────────────────────────────────────────────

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
          fontFamily: "'Space Mono', monospace",
          margin: "0 0 12px",
        }}
      >
        ← Inicio
      </button>

      <ScreenHeader
        icon="🏭"
        title="Producción"
        subtitle="Ítems de presupuestos confirmados — completar módulo"
      />

      <StatCards
        stats={[
          { label: "Total ítems", value: rows.length },
          { label: "Sin módulo", value: pendientes },
          { label: "Filtrados", value: filtered.length },
        ]}
      />

      <button
        type="button"
        onClick={() => setEscaneando(true)}
        style={{
          WebkitAppearance: "none",
          appearance: "none",
          boxSizing: "border-box",
          position: "relative",
          zIndex: 1,
          display: "flex",
          alignItems: "center",
          justifyContent: "flex-start",
          gap: "10px",

          width: "100%",
          height: isMobile ? "52px" : "56px",
          minHeight: isMobile ? "52px" : "56px",
          maxHeight: isMobile ? "52px" : "56px",

          margin: "10px 0",
          padding: isMobile ? "0 12px" : "0 20px",

          borderRadius: "6px",
          border: "1.5px solid #0a3a5c",
          background: "#0a3a5c",
          cursor: "pointer",
          overflow: "hidden",
        }}
        title="Escanear código de barras"
      >
        <span
          style={{
            display: "block",
            width: "100%",
            maxWidth: "100%",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
            textAlign: "left",
            color: "#ffffff",
            fontWeight: 700,
            lineHeight: "1.2",
            fontFamily: "'Space Mono', monospace",
            fontSize: isMobile ? "clamp(10px, 3.6vw, 14px)" : "18px",
            letterSpacing: isMobile ? "0.2px" : "0.5px",
          }}
        >
          📷 ESCANEAR CÓDIGO DE BARRAS
        </span>
      </button>

      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "8px",
          margin: "12px 0",
          flexWrap: "wrap",
        }}
      >
        {[
          { etapa: "DOMUS", label: "Domus", count: countDomus },
          { etapa: "PERFORADO", label: "Perforado", count: countPerforado },
          { etapa: "ARMADO", label: "Armado", count: countArmado },
        ].map(({ etapa, label, count }) => {
          const activo = filtroEtapa === etapa;
          return (
            <button
              key={etapa}
              onClick={() => setFiltroEtapa(activo ? null : etapa)}
              style={{
                padding: "6px 14px",
                fontSize: "12px",
                fontWeight: 700,
                letterSpacing: "0.5px",
                fontFamily: "'Space Mono', monospace",
                borderRadius: "4px",
                border: `1.5px solid ${activo ? "#0a3a5c" : "#b8d6ef"}`,
                background: activo ? "#0a3a5c" : "#fff",
                color: activo ? "#fff" : "#0a3a5c",
                cursor: "pointer",
              }}
              title={`Ver ítems pendientes de ${label}`}
            >
              {label} ({count})
            </button>
          );
        })}

        <select
          value={grupoActivo}
          onChange={(e) => setFiltroGrupo(e.target.value)}
          title="Filtrar por grupo"
          style={{
            padding: "6px 10px",
            fontSize: isMobile ? "16px" : "12px",
            fontWeight: 700,
            fontFamily: "'Space Mono', monospace",
            borderRadius: "4px",
            border: `1.5px solid ${grupoActivo ? "#0a3a5c" : "#b8d6ef"}`,
            background: grupoActivo ? "#0a3a5c" : "#fff",
            color: grupoActivo ? "#fff" : "#0a3a5c",
            cursor: "pointer",
            maxWidth: isMobile ? "100%" : "260px",
          }}
        >
          <option value="">Grupo: todos</option>
          {gruposDisponibles.map((g) => (
            <option key={g} value={g}>
              {g}
            </option>
          ))}
          {haySinGrupo && <option value={SIN_GRUPO}>Sin grupo</option>}
        </select>
        {grupoActivo && (
          <button
            type="button"
            onClick={() => setFiltroGrupo("")}
            title="Quitar filtro de grupo"
            style={{
              padding: "6px 10px",
              fontSize: "12px",
              fontWeight: 700,
              fontFamily: "'Space Mono', monospace",
              borderRadius: "4px",
              border: "1.5px solid #b8d6ef",
              background: "#fff",
              color: "#4a8ab5",
              cursor: "pointer",
            }}
          >
            ✕
          </button>
        )}
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
        <ActionBarConBusqueda
          selected={selected}
          onNew={null}
          onEdit={selected ? () => setDetalle(selected) : null}
          onDelete={selected ? () => setAEliminar(selected) : null}
          search={search}
          onSearch={setSearch}
        />
        <SegundoFiltro valor={search2} onCambio={setSearch2} />
      </div>

      {loading ? (
        <p
          style={{
            padding: "24px",
            color: "#4a8ab5",
            fontFamily: "'Space Mono',monospace",
          }}
        >
          ⏳ Cargando producción...
        </p>
      ) : errorCarga ? (
        <p
          style={{
            padding: "24px",
            color: "#c0392b",
            fontFamily: "'Space Mono',monospace",
          }}
        >
          ⚠ No se pudo cargar producción: {errorCarga}
        </p>
      ) : filtered.length === 0 ? (
        <p
          style={{
            padding: "24px",
            color: "#8aabb8",
            fontFamily: "'Space Mono',monospace",
          }}
        >
          {rows.length > 0
            ? "Ningún ítem coincide con los filtros aplicados."
            : "No hay ítems en producción todavía. Se cargan solos al confirmar un presupuesto."}
        </p>
      ) : (
        <DataTable
          columns={columns}
          rows={filtered}
          selectedId={selected?.id}
          onSelect={handleSelect}
          storageKey={`produccion-${filtroEtapa ?? "todos"}`}
        />
      )}

      {aEliminar && (
        <ConfirmDelete
          item={aEliminar}
          title="¿Eliminar ítem de producción?"
          message={
            <>
              Vas a eliminar de producción el ítem{" "}
              <strong>{aEliminar.producto ?? "sin nombre"}</strong> del
              presupuesto{" "}
              <strong>
                N° {String(aEliminar.numeropres).padStart(4, "0")}
              </strong>
              . Esta acción no se puede deshacer.
            </>
          }
          onConfirm={handleDelete}
          onClose={() => !eliminando && setAEliminar(null)}
        />
      )}

      {detalle && (
        <DetalleProduccion
          row={rows.find((r) => r.id === detalle.id) ?? detalle}
          melaminas={melaminas}
          subcodigosDisponibles={(() => {
            const codigoId = (rows.find((r) => r.id === detalle.id) ?? detalle)
              .codigo_produccion_id;
            return codigoId != null
              ? subcodigosPorCodigoProduccion.get(Number(codigoId)) ?? []
              : [];
          })()}
          codigosProduccionDisponibles={todosLosCodigosProduccion}
          codigosConFormula={codigosConFormula}
          onClose={() => setDetalle(null)}
          onCodigoProduccionChange={handleCodigoProduccionChange}
          onCrearYVincularCodigo={handleCrearYVincularCodigo}
          onColorChange={handleColorChange}
          onTextoCampoBlur={handleTextoCampoBlur}
          onSubcodigoGuardar={handleSubcodigoGuardar}
          onEtapaChange={handleEtapaChange}
          guardandoId={guardandoId}
          errorGuardadoId={errorGuardadoId}
          guardandoColorId={guardandoColorId}
          errorColorId={errorColorId}
          guardandoCampo={guardandoCampo}
          errorCampo={errorCampo}
        />
      )}

      {escaneando && (
        <EscanerBarcode
          onDetected={handleCodigoDetectado}
          onClose={() => setEscaneando(false)}
        />
      )}

      {modelo3D && (
        <div
          onClick={() => setModelo3D(null)}
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(10,58,92,0.55)",
            zIndex: 1100,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: "90%",
              maxWidth: 900,
              height: "80vh",
              background: "#0f1115",
              borderRadius: 10,
              overflow: "hidden",
              position: "relative",
            }}
          >
            <button
              onClick={() => setModelo3D(null)}
              style={{
                position: "absolute",
                top: 10,
                right: 10,
                zIndex: 10,
                background: "rgba(20,22,28,0.65)",
                color: "#fff",
                border: "none",
                borderRadius: 6,
                padding: "6px 10px",
                cursor: "pointer",
              }}
            >
              ✕
            </button>
            <VisorDWG
              codigo={modelo3D.codpro}
              modelosApiUrl={API}
              apiUrl={`${API}/api/dwg`}
              token={token}
            />
          </div>
        </div>
      )}
      {planos && (
        <div
          onClick={cerrarPlanos}
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(10,58,92,0.55)",
            zIndex: 1100,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: "96%",
              maxWidth: 1000,
              maxHeight: "90vh",
              overflow: "auto",
              background: "#fff",
              borderRadius: 10,
              padding: "16px 18px",
              fontFamily: "'Space Mono', monospace",
              color: "#0a3a5c",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: 10,
              }}
            >
              <h3 style={{ margin: 0, fontSize: 15 }}>
                Planos — {planos.row.modulo || planos.row.producto || planos.row.codpro}
              </h3>
              <button
                onClick={cerrarPlanos}
                style={{
                  background: "#eaf3fb",
                  color: "#0a3a5c",
                  border: "1px solid #b8d6ef",
                  borderRadius: 6,
                  padding: "4px 10px",
                  cursor: "pointer",
                }}
              >
                ✕
              </button>
            </div>
            {planos.cargando && <div style={{ fontSize: 13 }}>Cargando planos…</div>}
            {planos.error && <div style={{ fontSize: 13, color: "#b3261e" }}>{planos.error}</div>}
            {planos.items.map((p) => (
              <div key={p.tipo} style={{ marginBottom: 16 }}>
                <div style={{ fontSize: 12, fontWeight: 700, margin: "0 0 6px" }}>
                  {ETIQUETAS_PLANO[p.tipo] || p.tipo.replace(/_/g, " ")}
                </div>
                <a href={p.src} target="_blank" rel="noreferrer" title="Abrir en otra pestaña">
                  <img
                    src={p.src}
                    alt={p.tipo}
                    style={{ width: "100%", height: "auto", border: "1px solid #b8d6ef", borderRadius: 6 }}
                  />
                </a>
              </div>
            ))}
          </div>
        </div>
      )}
      {panelCSV && (
        <div
          onClick={() => !guardandoPanelCSV && setPanelCSV(null)}
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(10,58,92,0.55)",
            zIndex: 1100,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: "90%",
              maxWidth: 420,
              background: "#fff",
              borderRadius: 10,
              padding: "20px 22px",
              fontFamily: "'Space Mono', monospace",
              color: "#0a3a5c",
            }}
          >
            <h3 style={{ margin: "0 0 6px", fontSize: 15 }}>
              Faltan datos para calcular las fórmulas
            </h3>
            <p style={{ margin: "0 0 16px", fontSize: 12, color: "#4a8ab5" }}>
              Cargá el artículo vinculado y las medidas de{" "}
              <strong>{panelCSV.row.producto ?? panelCSV.row.codpro}</strong>{" "}
              para poder generar el CSV. Se guardan en este ítem de
              producción.
            </p>

            <label style={{ fontSize: 11, display: "block", marginBottom: 4 }}>
              Artículo vinculado (código interno)
            </label>
            <input
              type="text"
              value={panelCSV.codartint}
              onChange={(e) =>
                setPanelCSV((p) => ({ ...p, codartint: e.target.value }))
              }
              placeholder="Ej: KITMP000"
              style={{
                width: "100%",
                boxSizing: "border-box",
                padding: "6px 8px",
                fontSize: 13,
                fontFamily: "'Space Mono',monospace",
                border: "1.5px solid #b8d6ef",
                borderRadius: 4,
                marginBottom: 12,
              }}
            />

            <div style={{ display: "flex", gap: 10, marginBottom: 16 }}>
              <div style={{ flex: 1 }}>
                <label style={{ fontSize: 11, display: "block", marginBottom: 4 }}>
                  Ancho
                </label>
                <input
                  type="number"
                  value={panelCSV.ancho}
                  onChange={(e) =>
                    setPanelCSV((p) => ({ ...p, ancho: e.target.value }))
                  }
                  style={{
                    width: "100%",
                    boxSizing: "border-box",
                    padding: "6px 8px",
                    fontSize: 13,
                    fontFamily: "'Space Mono',monospace",
                    border: "1.5px solid #b8d6ef",
                    borderRadius: 4,
                  }}
                />
              </div>
              <div style={{ flex: 1 }}>
                <label style={{ fontSize: 11, display: "block", marginBottom: 4 }}>
                  Alto
                </label>
                <input
                  type="number"
                  value={panelCSV.alto}
                  onChange={(e) =>
                    setPanelCSV((p) => ({ ...p, alto: e.target.value }))
                  }
                  style={{
                    width: "100%",
                    boxSizing: "border-box",
                    padding: "6px 8px",
                    fontSize: 13,
                    fontFamily: "'Space Mono',monospace",
                    border: "1.5px solid #b8d6ef",
                    borderRadius: 4,
                  }}
                />
              </div>
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button
                onClick={() => setPanelCSV(null)}
                disabled={guardandoPanelCSV}
                style={{
                  padding: "8px 14px",
                  borderRadius: 4,
                  border: "1.5px solid #b8d6ef",
                  background: "#fff",
                  color: "#4a8ab5",
                  cursor: "pointer",
                  fontFamily: "'Space Mono', monospace",
                  fontSize: 12,
                  fontWeight: 700,
                }}
              >
                Cancelar
              </button>
              <button
                onClick={handleGuardarPanelCSV}
                disabled={
                  guardandoPanelCSV ||
                  !panelCSV.codartint ||
                  panelCSV.ancho === "" ||
                  panelCSV.alto === ""
                }
                style={{
                  padding: "8px 14px",
                  borderRadius: 4,
                  border: "none",
                  background: "#1a7a44",
                  color: "#fff",
                  cursor: guardandoPanelCSV ? "wait" : "pointer",
                  fontFamily: "'Space Mono', monospace",
                  fontSize: 12,
                  fontWeight: 700,
                  opacity: guardandoPanelCSV ? 0.6 : 1,
                }}
              >
                {guardandoPanelCSV ? "Generando…" : "Guardar y generar CSV"}
              </button>
            </div>
          </div>
        </div>
      )}
      {selectorCodigoCSV && (
        <div
          onClick={() => !confirmandoCodigoCSV && setSelectorCodigoCSV(null)}
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(10,58,92,0.55)",
            zIndex: 1100,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: "90%",
              maxWidth: 420,
              background: "#fff",
              borderRadius: 10,
              padding: "20px 22px",
              fontFamily: "'Space Mono', monospace",
              color: "#0a3a5c",
            }}
          >
            <h3 style={{ margin: "0 0 6px", fontSize: 15 }}>
              ¿Qué variante aplica?
            </h3>
            <p style={{ margin: "0 0 16px", fontSize: 12, color: "#4a8ab5" }}>
              <strong>
                {selectorCodigoCSV.row.producto ?? selectorCodigoCSV.row.codpro}
              </strong>{" "}
              tiene más de un código de producción vinculado. Elegí cuál
              aplica a este ítem antes de generar el CSV — los marcados con
              ✓ ya tienen piezas con fórmula cargada en Módulos Domus.
            </p>

            <label style={{ fontSize: 11, display: "block", marginBottom: 4 }}>
              Código de producción
            </label>
            <select
              value={selectorCodigoCSV.seleccionado}
              onChange={(e) =>
                setSelectorCodigoCSV((s) => ({ ...s, seleccionado: e.target.value }))
              }
              disabled={confirmandoCodigoCSV}
              style={{
                width: "100%",
                boxSizing: "border-box",
                padding: "6px 8px",
                fontSize: 13,
                fontFamily: "'Space Mono',monospace",
                border: "1.5px solid #b8d6ef",
                borderRadius: 4,
                marginBottom: 16,
              }}
            >
              {selectorCodigoCSV.opciones.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.codigo}
                  {o.descripcion ? ` — ${o.descripcion}` : ""}
                  {codigosConFormula?.has(Number(o.id)) ? " ✓" : ""}
                </option>
              ))}
            </select>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button
                onClick={() => setSelectorCodigoCSV(null)}
                disabled={confirmandoCodigoCSV}
                style={{
                  padding: "8px 14px",
                  borderRadius: 4,
                  border: "1.5px solid #b8d6ef",
                  background: "#fff",
                  color: "#4a8ab5",
                  cursor: "pointer",
                  fontFamily: "'Space Mono', monospace",
                  fontSize: 12,
                  fontWeight: 700,
                }}
              >
                Cancelar
              </button>
              <button
                onClick={handleConfirmarCodigoCSV}
                disabled={confirmandoCodigoCSV}
                style={{
                  padding: "8px 14px",
                  borderRadius: 4,
                  border: "none",
                  background: "#1a7a44",
                  color: "#fff",
                  cursor: confirmandoCodigoCSV ? "wait" : "pointer",
                  fontFamily: "'Space Mono', monospace",
                  fontSize: 12,
                  fontWeight: 700,
                  opacity: confirmandoCodigoCSV ? 0.6 : 1,
                }}
              >
                {confirmandoCodigoCSV ? "Generando…" : "Generar CSV"}
              </button>
            </div>
          </div>
        </div>
      )}

      {selectorSubcodigoCSV && (
        <div
          onClick={() => !confirmandoSubcodigoCSV && setSelectorSubcodigoCSV(null)}
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(10,58,92,0.55)",
            zIndex: 1100,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: "90%",
              maxWidth: 420,
              background: "#fff",
              borderRadius: 10,
              padding: "20px 22px",
              fontFamily: "'Space Mono', monospace",
              color: "#0a3a5c",
            }}
          >
            <h3 style={{ margin: "0 0 6px", fontSize: 15 }}>
              ¿Qué subcódigo aplica?
            </h3>
            <p style={{ margin: "0 0 16px", fontSize: 12, color: "#4a8ab5" }}>
              <strong>
                {selectorSubcodigoCSV.row.producto ?? selectorSubcodigoCSV.row.codpro}
              </strong>{" "}
              tiene variantes (subcódigos) cargadas en Módulos Domus para este
              código de producción. Elegí cuál aplica a este ítem antes de
              generar el CSV — "Sin variante" usa las piezas compartidas.
            </p>

            <label style={{ fontSize: 11, display: "block", marginBottom: 4 }}>
              Subcódigo
            </label>
            <select
              value={selectorSubcodigoCSV.seleccionado}
              onChange={(e) =>
                setSelectorSubcodigoCSV((s) => ({ ...s, seleccionado: e.target.value }))
              }
              disabled={confirmandoSubcodigoCSV}
              style={{
                width: "100%",
                boxSizing: "border-box",
                padding: "6px 8px",
                fontSize: 13,
                fontFamily: "'Space Mono',monospace",
                border: "1.5px solid #b8d6ef",
                borderRadius: 4,
                marginBottom: 16,
              }}
            >
              <option value="">Sin variante (compartidas)</option>
              {selectorSubcodigoCSV.opciones.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button
                onClick={() => setSelectorSubcodigoCSV(null)}
                disabled={confirmandoSubcodigoCSV}
                style={{
                  padding: "8px 14px",
                  borderRadius: 4,
                  border: "1.5px solid #b8d6ef",
                  background: "#fff",
                  color: "#4a8ab5",
                  cursor: "pointer",
                  fontFamily: "'Space Mono', monospace",
                  fontSize: 12,
                  fontWeight: 700,
                }}
              >
                Cancelar
              </button>
              <button
                onClick={handleConfirmarSubcodigoCSV}
                disabled={confirmandoSubcodigoCSV}
                style={{
                  padding: "8px 14px",
                  borderRadius: 4,
                  border: "none",
                  background: "#1a7a44",
                  color: "#fff",
                  cursor: confirmandoSubcodigoCSV ? "wait" : "pointer",
                  fontFamily: "'Space Mono', monospace",
                  fontSize: 12,
                  fontWeight: 700,
                  opacity: confirmandoSubcodigoCSV ? 0.6 : 1,
                }}
              >
                {confirmandoSubcodigoCSV ? "Generando…" : "Generar CSV"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
