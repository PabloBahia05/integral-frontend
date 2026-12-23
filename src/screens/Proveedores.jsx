import { useState, useEffect, useRef } from "react";
import ScreenHeader from "../Component/ScreenHeader";

const EMPTY = {
  provnombre: "",
  fantasia: "",
  domicilio: "",
  localidad: "",
  telefono: "",
  telefono1: "",
  wapp: "",
  domrem: "",
  ubicacion: "",
  cuit: "",
  rubro: "",
  tipo_fact: "",
  cod_postal: "",
  descuento: "",
  pers_IIBB: "",
  flete: false,
};

const TIPO_COLORS = {
  A: { bg: "#1a3a2a", color: "#4ade80", border: "#166534" },
  B: { bg: "#1e2a4a", color: "#60a5fa", border: "#1d4ed8" },
  C: { bg: "#3a1a2a", color: "#f472b6", border: "#9d174d" },
  E: { bg: "#3a2a1a", color: "#fb923c", border: "#c2410c" },
};

function Initials({ name }) {
  const words = (name || "?").trim().split(" ");
  const initials =
    words.length >= 2 ? words[0][0] + words[1][0] : words[0].slice(0, 2);
  const colors = ["#2563eb", "#7c3aed", "#0891b2", "#059669", "#d97706"];
  const color = colors[name?.charCodeAt(0) % colors.length] || colors[0];
  return (
    <div
      style={{
        width: 36,
        height: 36,
        borderRadius: "50%",
        background: color + "22",
        border: `1.5px solid ${color}55`,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        fontSize: "0.7rem",
        fontWeight: 700,
        color,
        flexShrink: 0,
        letterSpacing: "0.05em",
        textTransform: "uppercase",
      }}
    >
      {initials.toUpperCase()}
    </div>
  );
}

function TipoBadge({ tipo }) {
  if (!tipo)
    return <span style={{ color: "#475569", fontSize: "0.75rem" }}>—</span>;
  const s = TIPO_COLORS[tipo] || {
    bg: "#1e293b",
    color: "#94a3b8",
    border: "#334155",
  };
  return (
    <span
      style={{
        background: s.bg,
        color: s.color,
        border: `1px solid ${s.border}`,
        borderRadius: 6,
        padding: "2px 10px",
        fontSize: "0.75rem",
        fontWeight: 700,
        letterSpacing: "0.08em",
      }}
    >
      {tipo}
    </span>
  );
}

const inputStyle = {
  padding: "0.5rem 0.75rem",
  borderRadius: 8,
  border: "1px solid #1e3a5f",
  background: "#070f1a",
  color: "#e2e8f0",
  fontSize: "0.875rem",
  outline: "none",
  width: "100%",
  boxSizing: "border-box",
  transition: "border-color 0.2s",
};

const FIELDS = [
  {
    label: "Nombre *",
    name: "provnombre",
    placeholder: "Razón social",
    col: "1 / -1",
  },
  {
    label: "Nombre Fantasía",
    name: "fantasia",
    placeholder: "Nombre comercial",
  },
  { label: "Localidad", name: "localidad", placeholder: "" },
  { label: "Domicilio", name: "domicilio", placeholder: "" },
  { label: "Dom. Remito", name: "domrem", placeholder: "Domicilio de remito" },
  { label: "Código Postal", name: "cod_postal", placeholder: "" },
  { label: "CUIT", name: "cuit", placeholder: "20-12345678-9" },
  { label: "Teléfono", name: "telefono", placeholder: "" },
  { label: "Teléfono 2", name: "telefono1", placeholder: "" },
  { label: "WhatsApp", name: "wapp", placeholder: "" },
  {
    label: "Ubicación",
    name: "ubicacion",
    placeholder: "URL o descripción",
    col: "1 / -1",
  },
  { label: "Descuento (%)", name: "descuento", placeholder: "0.00" },
  { label: "Perc. IIBB (%)", name: "pers_IIBB", placeholder: "0.00" },
];

async function uploadImagenProveedor(file, token) {
  const formData = new FormData();
  formData.append("imagen", file);
  const res = await fetch(
    "https://integral-backend-production.up.railway.app/api/upload-imagen-proveedor",
    {
      method: "POST",
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      body: formData,
    },
  );
  if (!res.ok) throw new Error("Error al subir imagen");
  return (await res.json()).url;
}

export default function Proveedores({
  proveedores = [],
  selected,
  modal,
  token,
  onAdd,
  onEdit,
  onDelete,
  onSelect,
  onOpenModal,
  onCloseModal,
}) {
  const [form, setForm] = useState(EMPTY);
  const [search, setSearch] = useState("");
  const [focusedField, setFocusedField] = useState(null);
  const [rubros, setRubros] = useState([]);
  const [rubroEsNuevo, setRubroEsNuevo] = useState(false);
  const [nuevoRubro, setNuevoRubro] = useState("");
  const [recalculando, setRecalculando] = useState(false);
  const [recalculandoTodos, setRecalculandoTodos] = useState(false);
  const [progresoRecalculo, setProgresoRecalculo] = useState(null);

  const API = "https://integral-backend-production.up.railway.app";

  useEffect(() => {
    if (!token) return;
    fetch(`${API}/proveedores/rubros`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => r.json())
      .then((data) => setRubros(Array.isArray(data) ? data : []))
      .catch(() => {});
  }, [token]);

  const abrirCrear = () => {
    setForm(EMPTY);
    setRubroEsNuevo(false);
    setNuevoRubro("");
    onOpenModal("crear");
  };
  const abrirEditar = (prov) => {
    setForm({ ...prov });
    setRubroEsNuevo(false);
    setNuevoRubro("");
    onSelect(prov);
    onOpenModal("editar");
  };
  const abrirEliminar = (prov) => {
    onSelect(prov);
    onOpenModal("eliminar");
  };
  const handleChange = (e) => {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value }));
  };
  const handleAgregarRubro = () => {
    const r = nuevoRubro.trim().toUpperCase();
    if (!r) return;
    if (!rubros.includes(r)) setRubros((prev) => [...prev, r].sort());
    setForm((f) => ({ ...f, rubro: r }));
    setNuevoRubro("");
    setRubroEsNuevo(false);
  };

  // Recalcula en lote costosi/costosicf/costocicf (y precio/precio_un donde
  // corresponda) de todos los artículos de este proveedor. Necesario porque
  // el backend solo aplica flete/descuento del proveedor cuando el artículo
  // en sí se guarda — si acá cambiás flete o descuento, los artículos ya
  // cargados quedan con los costos viejos hasta que se re-guardan.
  // Llama al endpoint para un único proveedor. No maneja loading ni alerts:
  // eso queda a cargo de quien la invoque (recalcularUnProveedor o
  // recalcularTodosLosProveedores), para poder reusarla en ambos casos.
  const recalcularPorProveedorRaw = async (provnombre) => {
    const r = await fetch(`${API}/articulos/recalcular-por-proveedor`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ proveedor: provnombre }),
    });
    const data = await r.json();
    if (!r.ok) throw new Error(data?.error || "Error al recalcular");
    return data;
  };

  const recalcularArticulosDelProveedor = async (provnombre) => {
    if (!provnombre) return;
    setRecalculando(true);
    try {
      const data = await recalcularPorProveedorRaw(provnombre);
      alert(
        `Precios recalculados: ${data.actualizados} de ${data.total} artículos` +
          (data.sinValorlista
            ? ` (${data.sinValorlista} sin valor de lista, no se tocaron)`
            : ""),
      );
    } catch (e) {
      alert(`No se pudieron recalcular los precios del proveedor: ${e.message}`);
    } finally {
      setRecalculando(false);
    }
  };

  // Recorre TODOS los proveedores y recalcula sus artículos uno por uno
  // (el backend solo expone el endpoint por-proveedor). Secuencial, no en
  // paralelo, para no saturar el backend ni perder el orden de los logs.
  const recalcularTodosLosProveedores = async () => {
    if (!proveedores.length) return;
    const ok = window.confirm(
      `Esto va a recalcular los precios de los artículos de los ${proveedores.length} proveedores. Puede tardar. ¿Continuar?`,
    );
    if (!ok) return;

    setRecalculandoTodos(true);
    let totalActualizados = 0;
    let totalArticulos = 0;
    const errores = [];

    for (const prov of proveedores) {
      if (!prov.provnombre) continue;
      setProgresoRecalculo(prov.provnombre);
      try {
        const data = await recalcularPorProveedorRaw(prov.provnombre);
        totalActualizados += data.actualizados || 0;
        totalArticulos += data.total || 0;
      } catch (e) {
        errores.push(`${prov.provnombre}: ${e.message}`);
      }
    }

    setProgresoRecalculo(null);
    setRecalculandoTodos(false);
    alert(
      `Recálculo finalizado.\nArtículos actualizados: ${totalActualizados} de ${totalArticulos}.` +
        (errores.length
          ? `\n\nHubo errores en ${errores.length} proveedor(es):\n${errores.join("\n")}`
          : ""),
    );
  };

  const handleGuardar = async () => {
    if (!form.provnombre?.trim())
      return alert("El nombre del proveedor es obligatorio.");
    const payload = {
      ...form,
      cuit: form.cuit || null,
    };
    // Si cambió el flete o el descuento del proveedor, los artículos ya
    // guardados quedan con costos viejos hasta que se re-guardan — se
    // recalculan automáticamente acá, después de guardar el proveedor.
    const fleteODescuentoCambio =
      modal === "editar" &&
      (String(form.flete ? 1 : 0) !== String(selected?.flete ? 1 : 0) ||
        String(form.descuento ?? "") !== String(selected?.descuento ?? ""));

    if (modal === "crear") {
      onAdd(payload);
    } else {
      await onEdit({ ...selected, ...payload });
      if (fleteODescuentoCambio) {
        recalcularArticulosDelProveedor(form.provnombre);
      }
    }
    onCloseModal();
  };
  const handleEliminar = () => {
    onDelete(selected.id);
    onCloseModal();
  };

  const filtrados = proveedores.filter((p) => {
    const q = search.toLowerCase();
    return (
      p.provnombre?.toLowerCase().includes(q) ||
      p.fantasia?.toLowerCase().includes(q) ||
      p.localidad?.toLowerCase().includes(q) ||
      p.cuit?.toString().includes(q)
    );
  });

  return (
    <div style={{ fontFamily: "'DM Sans', system-ui, sans-serif" }}>
      <ScreenHeader
        icon="🏭"
        title="Proveedores"
        subtitle="Gestión de proveedores"
      />

      {/* Toolbar */}
      <div
        style={{
          display: "flex",
          gap: "0.75rem",
          alignItems: "center",
          margin: "1.5rem 0 1rem",
        }}
      >
        <div style={{ position: "relative", flex: 1, maxWidth: 420 }}>
          <span
            style={{
              position: "absolute",
              left: 12,
              top: "50%",
              transform: "translateY(-50%)",
              color: "#475569",
              fontSize: "1rem",
              pointerEvents: "none",
            }}
          >
            🔍
          </span>
          <input
            style={{
              ...inputStyle,
              paddingLeft: "2.25rem",
              background: "#0a1628",
              border: "1px solid #1e3a5f",
              borderRadius: 10,
            }}
            placeholder="Buscar por nombre, fantasía, localidad o CUIT..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div
          style={{ color: "#475569", fontSize: "0.8rem", whiteSpace: "nowrap" }}
        >
          {filtrados.length} proveedor{filtrados.length !== 1 ? "es" : ""}
        </div>
        <button
          onClick={recalcularTodosLosProveedores}
          disabled={recalculandoTodos}
          title="Recalcula los precios de los artículos de todos los proveedores, uno por uno"
          style={{
            background: "transparent",
            border: "1px solid #1e3a5f",
            color: recalculandoTodos ? "#475569" : "#94a3b8",
            borderRadius: 10,
            padding: "0.6rem 1.1rem",
            fontSize: "0.875rem",
            fontWeight: 500,
            cursor: recalculandoTodos ? "default" : "pointer",
            whiteSpace: "nowrap",
          }}
        >
          {recalculandoTodos
            ? `Recalculando… ${progresoRecalculo ?? ""}`
            : "🔄 Recalcular todos"}
        </button>
        <button
          onClick={abrirCrear}
          style={{
            background: "linear-gradient(135deg, #2563eb, #1d4ed8)",
            color: "#fff",
            border: "none",
            borderRadius: 10,
            padding: "0.6rem 1.25rem",
            fontSize: "0.875rem",
            fontWeight: 600,
            cursor: "pointer",
            display: "flex",
            alignItems: "center",
            gap: "0.4rem",
            boxShadow: "0 4px 15px rgba(37,99,235,0.35)",
            whiteSpace: "nowrap",
          }}
        >
          <span style={{ fontSize: "1.1rem", lineHeight: 1 }}>＋</span> Nuevo
          proveedor
        </button>
      </div>

      {/* Tabla */}
      <div
        style={{
          background: "#0a1628",
          border: "1px solid #1e3a5f",
          borderRadius: 14,
          overflow: "hidden",
          boxShadow: "0 4px 24px rgba(0,0,0,0.3)",
        }}
      >
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead>
            <tr
              style={{
                background: "#0d1f3c",
                borderBottom: "1px solid #1e3a5f",
              }}
            >
              {[
                "Proveedor",
                "Localidad",
                "Rubro",
                "Contacto",
                "CUIT",
                "Tipo Fact.",
                "Descuento",
                "Flete",
                "Acciones",
              ].map((h) => (
                <th
                  key={h}
                  style={{
                    padding: "0.85rem 1rem",
                    textAlign: "left",
                    fontSize: "0.7rem",
                    fontWeight: 700,
                    letterSpacing: "0.1em",
                    textTransform: "uppercase",
                    color: "#475569",
                  }}
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filtrados.length === 0 ? (
              <tr>
                <td
                  colSpan={9}
                  style={{
                    textAlign: "center",
                    padding: "3rem",
                    color: "#334155",
                  }}
                >
                  <div style={{ fontSize: "2rem", marginBottom: "0.5rem" }}>
                    🏭
                  </div>
                  <div style={{ fontSize: "0.9rem" }}>
                    No hay proveedores registrados
                  </div>
                </td>
              </tr>
            ) : (
              filtrados.map((prov, i) => (
                <tr
                  key={prov.id}
                  onClick={() =>
                    onSelect(prov?.id === selected?.id ? null : prov)
                  }
                  style={{
                    borderBottom: "1px solid #0f2240",
                    background:
                      selected?.id === prov.id ? "#0f2a4a" : "transparent",
                    cursor: "pointer",
                    transition: "background 0.15s",
                  }}
                  onMouseEnter={(e) => {
                    if (selected?.id !== prov.id)
                      e.currentTarget.style.background = "#0d1f3a";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background =
                      selected?.id === prov.id ? "#0f2a4a" : "transparent";
                  }}
                >
                  <td style={{ padding: "0.85rem 1rem" }}>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "0.65rem",
                      }}
                    >
                      <Initials name={prov.provnombre} />
                      <div>
                        <div
                          style={{
                            color: "#e2e8f0",
                            fontWeight: 600,
                            fontSize: "0.875rem",
                          }}
                        >
                          {prov.provnombre}
                        </div>
                        {prov.fantasia && (
                          <div
                            style={{
                              color: "#475569",
                              fontSize: "0.75rem",
                              marginTop: 1,
                            }}
                          >
                            {prov.fantasia}
                          </div>
                        )}
                      </div>
                    </div>
                  </td>
                  <td
                    style={{
                      padding: "0.85rem 1rem",
                      color: "#94a3b8",
                      fontSize: "0.85rem",
                    }}
                  >
                    {prov.localidad || (
                      <span style={{ color: "#334155" }}>—</span>
                    )}
                  </td>
                  <td
                    style={{
                      padding: "0.85rem 1rem",
                      color: "#94a3b8",
                      fontSize: "0.85rem",
                    }}
                  >
                    {prov.rubro || <span style={{ color: "#334155" }}>—</span>}
                  </td>
                  <td style={{ padding: "0.85rem 1rem" }}>
                    <div
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: 2,
                      }}
                    >
                      {prov.telefono && (
                        <span style={{ color: "#94a3b8", fontSize: "0.8rem" }}>
                          📞 {prov.telefono}
                        </span>
                      )}
                      {prov.wapp && (
                        <span style={{ color: "#4ade80", fontSize: "0.8rem" }}>
                          💬 {prov.wapp}
                        </span>
                      )}
                      {!prov.telefono && !prov.wapp && (
                        <span style={{ color: "#334155", fontSize: "0.8rem" }}>
                          —
                        </span>
                      )}
                    </div>
                  </td>
                  <td
                    style={{
                      padding: "0.85rem 1rem",
                      color: "#64748b",
                      fontSize: "0.82rem",
                      fontFamily: "monospace",
                    }}
                  >
                    {prov.cuit || <span style={{ color: "#334155" }}>—</span>}
                  </td>
                  <td style={{ padding: "0.85rem 1rem" }}>
                    <TipoBadge tipo={prov.tipo_fact} />
                  </td>
                  <td
                    style={{
                      padding: "0.85rem 1rem",
                      color: "#94a3b8",
                      fontSize: "0.85rem",
                    }}
                  >
                    {prov.descuento != null && prov.descuento !== "" ? (
                      <span style={{ color: "#4ade80", fontWeight: 600 }}>
                        {prov.descuento}%
                      </span>
                    ) : (
                      <span style={{ color: "#334155" }}>—</span>
                    )}
                  </td>
                  <td style={{ padding: "0.85rem 1rem", textAlign: "center" }}>
                    {prov.flete ? (
                      <span style={{ color: "#4ade80", fontSize: "1rem" }}>
                        ✓
                      </span>
                    ) : (
                      <span style={{ color: "#334155" }}>—</span>
                    )}
                  </td>
                  <td style={{ padding: "0.85rem 1rem" }}>
                    <div style={{ display: "flex", gap: "0.4rem" }}>
                      <button
                        title="Editar"
                        onClick={(e) => {
                          e.stopPropagation();
                          abrirEditar(prov);
                        }}
                        style={{
                          background: "#1e3a5f",
                          border: "1px solid #2563eb33",
                          color: "#60a5fa",
                          borderRadius: 8,
                          width: 32,
                          height: 32,
                          cursor: "pointer",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          fontSize: "0.85rem",
                          transition: "all 0.15s",
                        }}
                        onMouseEnter={(e) => {
                          e.currentTarget.style.background = "#2563eb";
                          e.currentTarget.style.color = "#fff";
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.background = "#1e3a5f";
                          e.currentTarget.style.color = "#60a5fa";
                        }}
                      >
                        ✏️
                      </button>
                      <button
                        title="Eliminar"
                        onClick={(e) => {
                          e.stopPropagation();
                          abrirEliminar(prov);
                        }}
                        style={{
                          background: "#3a1a1a",
                          border: "1px solid #7f1d1d44",
                          color: "#f87171",
                          borderRadius: 8,
                          width: 32,
                          height: 32,
                          cursor: "pointer",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          fontSize: "0.85rem",
                          transition: "all 0.15s",
                        }}
                        onMouseEnter={(e) => {
                          e.currentTarget.style.background = "#dc2626";
                          e.currentTarget.style.color = "#fff";
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.background = "#3a1a1a";
                          e.currentTarget.style.color = "#f87171";
                        }}
                      >
                        🗑️
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Modal Crear / Editar */}
      {(modal === "crear" || modal === "editar") && (
        <div
          onClick={onCloseModal}
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,10,25,0.75)",
            backdropFilter: "blur(4px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1000,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: "#0a1628",
              border: "1px solid #1e3a5f",
              borderRadius: 16,
              padding: "2rem",
              width: "min(680px, 95vw)",
              maxHeight: "90vh",
              overflowY: "auto",
              boxShadow: "0 25px 80px rgba(0,0,0,0.6)",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "0.75rem",
                marginBottom: "1.5rem",
                paddingBottom: "1rem",
                borderBottom: "1px solid #1e3a5f",
              }}
            >
              <div style={{ fontSize: "1.5rem" }}>🏭</div>
              <h2
                style={{
                  margin: 0,
                  fontSize: "1.1rem",
                  fontWeight: 700,
                  color: "#e2e8f0",
                }}
              >
                {modal === "crear" ? "Nuevo Proveedor" : "Editar Proveedor"}
              </h2>
            </div>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: "1rem",
              }}
            >
              {FIELDS.map(({ label, name, placeholder, col }) => (
                <label
                  key={name}
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.35rem",
                    gridColumn: col,
                  }}
                >
                  <span
                    style={{
                      fontSize: "0.75rem",
                      fontWeight: 600,
                      color: focusedField === name ? "#60a5fa" : "#475569",
                      letterSpacing: "0.05em",
                      textTransform: "uppercase",
                      transition: "color 0.2s",
                    }}
                  >
                    {label}
                  </span>
                  <input
                    name={name}
                    value={form[name]}
                    onChange={handleChange}
                    placeholder={placeholder}
                    onFocus={() => setFocusedField(name)}
                    onBlur={() => setFocusedField(null)}
                    style={{
                      ...inputStyle,
                      borderColor:
                        focusedField === name ? "#2563eb" : "#1e3a5f",
                      boxShadow:
                        focusedField === name
                          ? "0 0 0 3px rgba(37,99,235,0.15)"
                          : "none",
                    }}
                  />
                </label>
              ))}
              {/* Rubro — desplegable con opción agregar nuevo */}
              <label
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.35rem",
                }}
              >
                <span
                  style={{
                    fontSize: "0.75rem",
                    fontWeight: 600,
                    color: focusedField === "rubro" ? "#60a5fa" : "#475569",
                    letterSpacing: "0.05em",
                    textTransform: "uppercase",
                    transition: "color 0.2s",
                  }}
                >
                  Rubro
                </span>
                {!rubroEsNuevo ? (
                  <select
                    name="rubro"
                    value={form.rubro ?? ""}
                    onChange={(e) => {
                      if (e.target.value === "__nuevo__") {
                        setRubroEsNuevo(true);
                        return;
                      }
                      setForm((f) => ({ ...f, rubro: e.target.value }));
                    }}
                    onFocus={() => setFocusedField("rubro")}
                    onBlur={() => setFocusedField(null)}
                    style={{
                      ...inputStyle,
                      borderColor:
                        focusedField === "rubro" ? "#2563eb" : "#1e3a5f",
                      cursor: "pointer",
                    }}
                  >
                    <option value="">— Sin rubro —</option>
                    {rubros.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                    <option value="__nuevo__">＋ Agregar nuevo...</option>
                  </select>
                ) : (
                  <div style={{ display: "flex", gap: "0.4rem" }}>
                    <input
                      autoFocus
                      value={nuevoRubro}
                      onChange={(e) => setNuevoRubro(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") handleAgregarRubro();
                        if (e.key === "Escape") {
                          setRubroEsNuevo(false);
                          setNuevoRubro("");
                        }
                      }}
                      placeholder="Nombre del rubro"
                      style={{ ...inputStyle, borderColor: "#2563eb", flex: 1 }}
                    />
                    <button
                      onClick={handleAgregarRubro}
                      style={{
                        background: "#2563eb",
                        color: "#fff",
                        border: "none",
                        borderRadius: 8,
                        padding: "0 14px",
                        cursor: "pointer",
                        fontWeight: 700,
                        fontSize: "1rem",
                      }}
                    >
                      ✓
                    </button>
                    <button
                      onClick={() => {
                        setRubroEsNuevo(false);
                        setNuevoRubro("");
                      }}
                      style={{
                        background: "#1e3a5f",
                        color: "#94a3b8",
                        border: "none",
                        borderRadius: 8,
                        padding: "0 12px",
                        cursor: "pointer",
                        fontSize: "0.85rem",
                      }}
                    >
                      ✕
                    </button>
                  </div>
                )}
              </label>

              <label
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.35rem",
                }}
              >
                <span
                  style={{
                    fontSize: "0.75rem",
                    fontWeight: 600,
                    color: focusedField === "tipo_fact" ? "#60a5fa" : "#475569",
                    letterSpacing: "0.05em",
                    textTransform: "uppercase",
                    transition: "color 0.2s",
                  }}
                >
                  Tipo Facturación
                </span>
                <select
                  name="tipo_fact"
                  value={form.tipo_fact}
                  onChange={handleChange}
                  onFocus={() => setFocusedField("tipo_fact")}
                  onBlur={() => setFocusedField(null)}
                  style={{
                    ...inputStyle,
                    borderColor:
                      focusedField === "tipo_fact" ? "#2563eb" : "#1e3a5f",
                    cursor: "pointer",
                  }}
                >
                  <option value="">— Seleccionar —</option>
                  <option value="A">A</option>
                  <option value="B">B</option>
                  <option value="C">C</option>
                  <option value="E">E</option>
                </select>
              </label>
              {/* Flete — tinyint(1) */}
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "0.6rem",
                  cursor: "pointer",
                  gridColumn: "1 / -1",
                  marginTop: "0.25rem",
                }}
              >
                <input
                  type="checkbox"
                  name="flete"
                  checked={!!form.flete}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      flete: e.target.checked ? 1 : 0,
                    }))
                  }
                  style={{
                    width: 18,
                    height: 18,
                    accentColor: "#2563eb",
                    cursor: "pointer",
                  }}
                />
                <span
                  style={{
                    fontSize: "0.875rem",
                    color: "#94a3b8",
                    fontWeight: 500,
                  }}
                >
                  Tiene flete
                </span>
              </label>
            </div>

            {/* Cuentas bancarias (tabla proveedor_cuentas) */}
            {modal === "editar" && selected?.id ? (
              <CuentasBancarias proveedorId={selected.id} token={token} api={API} />
            ) : (
              <div style={{ marginTop: "1.5rem", fontSize: "0.8rem", color: "#64748b" }}>
                🏦 Las cuentas bancarias se cargan después de crear el proveedor (entrando a editarlo).
              </div>
            )}

            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                gap: "0.75rem",
                marginTop: "1.75rem",
                paddingTop: "1rem",
                borderTop: "1px solid #1e3a5f",
              }}
            >
              {modal === "editar" && (
                <button
                  type="button"
                  onClick={() => recalcularArticulosDelProveedor(form.provnombre)}
                  disabled={recalculando}
                  title="Recalcula costosi/costosicf/costocicf de todos los artículos de este proveedor con el flete/descuento actuales"
                  style={{
                    background: "transparent",
                    border: "1px solid #1e3a5f",
                    color: recalculando ? "#475569" : "#94a3b8",
                    borderRadius: 10,
                    padding: "0.6rem 1.2rem",
                    fontSize: "0.875rem",
                    cursor: recalculando ? "default" : "pointer",
                    fontWeight: 500,
                    marginRight: "auto",
                  }}
                >
                  {recalculando ? "Recalculando…" : "🔄 Recalcular precios"}
                </button>
              )}
              <button
                onClick={onCloseModal}
                style={{
                  background: "transparent",
                  border: "1px solid #1e3a5f",
                  color: "#64748b",
                  borderRadius: 10,
                  padding: "0.6rem 1.2rem",
                  fontSize: "0.875rem",
                  cursor: "pointer",
                  fontWeight: 500,
                }}
              >
                Cancelar
              </button>
              <button
                onClick={handleGuardar}
                style={{
                  background: "linear-gradient(135deg, #2563eb, #1d4ed8)",
                  color: "#fff",
                  border: "none",
                  borderRadius: 10,
                  padding: "0.6rem 1.5rem",
                  fontSize: "0.875rem",
                  fontWeight: 600,
                  cursor: "pointer",
                  boxShadow: "0 4px 15px rgba(37,99,235,0.4)",
                }}
              >
                {modal === "crear" ? "Crear proveedor" : "Guardar cambios"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Eliminar */}
      {modal === "eliminar" && selected && (
        <div
          onClick={onCloseModal}
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,10,25,0.75)",
            backdropFilter: "blur(4px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1000,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: "#0a1628",
              border: "1px solid #7f1d1d66",
              borderRadius: 16,
              padding: "2rem",
              width: "min(400px, 95vw)",
              boxShadow: "0 25px 80px rgba(0,0,0,0.6)",
            }}
          >
            <div style={{ textAlign: "center", marginBottom: "1.25rem" }}>
              <div style={{ fontSize: "2.5rem", marginBottom: "0.5rem" }}>
                ⚠️
              </div>
              <h2
                style={{
                  margin: "0 0 0.5rem",
                  fontSize: "1.1rem",
                  color: "#f87171",
                  fontWeight: 700,
                }}
              >
                Eliminar proveedor
              </h2>
              <p style={{ color: "#64748b", fontSize: "0.875rem", margin: 0 }}>
                ¿Estás seguro que querés eliminar a{" "}
                <strong style={{ color: "#e2e8f0" }}>
                  {selected.provnombre}
                </strong>
                ?
                <br />
                Esta acción no se puede deshacer.
              </p>
            </div>
            <div style={{ display: "flex", gap: "0.75rem" }}>
              <button
                onClick={onCloseModal}
                style={{
                  flex: 1,
                  background: "transparent",
                  border: "1px solid #1e3a5f",
                  color: "#64748b",
                  borderRadius: 10,
                  padding: "0.65rem",
                  fontSize: "0.875rem",
                  cursor: "pointer",
                  fontWeight: 500,
                }}
              >
                Cancelar
              </button>
              <button
                onClick={handleEliminar}
                style={{
                  flex: 1,
                  background: "linear-gradient(135deg, #dc2626, #b91c1c)",
                  color: "#fff",
                  border: "none",
                  borderRadius: 10,
                  padding: "0.65rem",
                  fontSize: "0.875rem",
                  fontWeight: 600,
                  cursor: "pointer",
                  boxShadow: "0 4px 15px rgba(220,38,38,0.4)",
                }}
              >
                Eliminar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Cuentas bancarias del proveedor ─────────────────────────────────────────
// Lista + alta/edición/baja de las cuentas de un proveedor ya guardado.
// Backend: proveedores/proveedor-cuentas.routes.js (tabla proveedor_cuentas).
// Cada cuenta se guarda al apretar "Guardar cuenta", independiente del botón
// "Guardar cambios" del proveedor.
const CUENTA_VACIA = {
  banco: "", titular: "", cuit_titular: "", tipo_cuenta: "Caja de ahorro",
  moneda: "ARS", numero_cuenta: "", cbu: "", alias: "", principal: false, observaciones: "",
};
const TIPOS_CUENTA = ["Caja de ahorro", "Cuenta corriente", "Cuenta virtual (CVU)"];

function CuentasBancarias({ proveedorId, token, api }) {
  const [cuentas, setCuentas] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [editando, setEditando] = useState(null); // null | "nueva" | id de la cuenta
  const [form, setForm] = useState(CUENTA_VACIA);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState(null);
  const [copiado, setCopiado] = useState(null);

  const headers = {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };

  const cargar = async () => {
    setCargando(true);
    try {
      const r = await fetch(`${api}/proveedores/${proveedorId}/cuentas`, { headers });
      const data = await r.json().catch(() => []);
      if (!r.ok) throw new Error(data?.error || `HTTP ${r.status}`);
      setCuentas(Array.isArray(data) ? data : []);
    } catch (e) {
      setError(e.message);
    } finally {
      setCargando(false);
    }
  };

  useEffect(() => {
    setEditando(null);
    setError(null);
    cargar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [proveedorId]);

  const nueva = () => {
    setForm({ ...CUENTA_VACIA, principal: cuentas.length === 0 });
    setEditando("nueva");
    setError(null);
  };
  const editar = (c) => {
    const f = { ...CUENTA_VACIA };
    Object.keys(CUENTA_VACIA).forEach((k) => { if (c[k] != null) f[k] = c[k]; });
    f.principal = !!c.principal;
    setForm(f);
    setEditando(c.id);
    setError(null);
  };
  const cambiar = (e) => {
    const { name, value, type, checked } = e.target;
    setForm((f) => ({ ...f, [name]: type === "checkbox" ? checked : value }));
  };

  const guardar = async () => {
    const cbu = String(form.cbu || "").replace(/\D/g, "");
    if (!cbu && !form.alias.trim() && !form.numero_cuenta.trim())
      return setError("Cargá al menos CBU/CVU, alias o número de cuenta.");
    if (cbu && cbu.length !== 22) return setError("El CBU/CVU debe tener 22 dígitos.");
    setGuardando(true);
    setError(null);
    try {
      const esNueva = editando === "nueva";
      const r = await fetch(
        esNueva ? `${api}/proveedores/${proveedorId}/cuentas` : `${api}/proveedor-cuentas/${editando}`,
        { method: esNueva ? "POST" : "PUT", headers, body: JSON.stringify({ ...form, cbu }) },
      );
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data?.error || "No se pudo guardar la cuenta");
      setEditando(null);
      await cargar();
    } catch (e) {
      setError(e.message);
    } finally {
      setGuardando(false);
    }
  };

  const borrar = async (c) => {
    if (!window.confirm(`¿Borrar la cuenta ${c.banco || ""} ${c.alias || c.cbu || ""}?`)) return;
    try {
      const r = await fetch(`${api}/proveedor-cuentas/${c.id}`, { method: "DELETE", headers });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data?.error || "No se pudo borrar la cuenta");
      if (editando === c.id) setEditando(null);
      await cargar();
    } catch (e) {
      setError(e.message);
    }
  };

  const copiar = async (texto, clave) => {
    try {
      await navigator.clipboard.writeText(texto);
      setCopiado(clave);
      setTimeout(() => setCopiado(null), 1500);
    } catch {}
  };

  const est = {
    caja: {
      marginTop: "1.5rem", paddingTop: "1rem", borderTop: "1px solid #1e3a5f",
    },
    titulo: { fontSize: "0.95rem", fontWeight: 700, color: "#e2e8f0", margin: 0 },
    tarjeta: {
      background: "#0f1f38", border: "1px solid #1e3a5f", borderRadius: 10,
      padding: "0.75rem 0.9rem", marginTop: "0.6rem",
    },
    label: { display: "flex", flexDirection: "column", gap: "0.3rem", fontSize: "0.75rem", color: "#94a3b8" },
    input: {
      background: "#0f1f38", border: "1px solid #1e3a5f", borderRadius: 8,
      padding: "0.5rem 0.7rem", color: "#e2e8f0", fontSize: "0.875rem", outline: "none",
    },
    btn: {
      background: "transparent", border: "1px solid #1e3a5f", color: "#94a3b8",
      borderRadius: 8, padding: "0.35rem 0.8rem", fontSize: "0.8rem", cursor: "pointer",
    },
    btnPrim: {
      background: "#2563eb", border: "none", color: "#fff", borderRadius: 8,
      padding: "0.45rem 1rem", fontSize: "0.8rem", fontWeight: 600, cursor: "pointer",
    },
    dato: { fontSize: "0.8rem", color: "#cbd5e1", display: "flex", gap: 6, alignItems: "center" },
    etiqueta: { color: "#64748b", minWidth: 62 },
  };

  const Copiable = ({ etiqueta, valor, clave }) =>
    valor ? (
      <div style={est.dato}>
        <span style={est.etiqueta}>{etiqueta}</span>
        <span style={{ fontFamily: "monospace", color: "#e2e8f0" }}>{valor}</span>
        <button type="button" style={{ ...est.btn, padding: "0 6px", fontSize: "0.7rem" }}
          onClick={() => copiar(valor, clave)} title="Copiar">
          {copiado === clave ? "✓" : "⧉"}
        </button>
      </div>
    ) : null;

  const formulario = (
    <div style={{ ...est.tarjeta, borderColor: "#2563eb" }}>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.7rem" }}>
        <label style={est.label}>Banco
          <input style={est.input} name="banco" value={form.banco} onChange={cambiar} placeholder="Ej.: Banco Nación" />
        </label>
        <label style={est.label}>Tipo de cuenta
          <select style={est.input} name="tipo_cuenta" value={form.tipo_cuenta} onChange={cambiar}>
            {TIPOS_CUENTA.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </label>
        <label style={est.label}>Titular
          <input style={est.input} name="titular" value={form.titular} onChange={cambiar} />
        </label>
        <label style={est.label}>CUIT del titular
          <input style={est.input} name="cuit_titular" value={form.cuit_titular} onChange={cambiar} placeholder="20-12345678-9" />
        </label>
        <label style={{ ...est.label, gridColumn: "1 / -1" }}>CBU / CVU (22 dígitos)
          <input style={{ ...est.input, fontFamily: "monospace" }} name="cbu" value={form.cbu} onChange={cambiar} maxLength={30} />
        </label>
        <label style={est.label}>Alias
          <input style={est.input} name="alias" value={form.alias} onChange={cambiar} placeholder="nombre.alias.banco" />
        </label>
        <label style={est.label}>N° de cuenta
          <input style={est.input} name="numero_cuenta" value={form.numero_cuenta} onChange={cambiar} />
        </label>
        <label style={est.label}>Moneda
          <select style={est.input} name="moneda" value={form.moneda} onChange={cambiar}>
            <option value="ARS">Pesos (ARS)</option>
            <option value="USD">Dólares (USD)</option>
          </select>
        </label>
        <label style={{ ...est.label, flexDirection: "row", alignItems: "center", gap: 8, marginTop: 18 }}>
          <input type="checkbox" name="principal" checked={!!form.principal} onChange={cambiar} />
          Cuenta principal
        </label>
        <label style={{ ...est.label, gridColumn: "1 / -1" }}>Observaciones
          <input style={est.input} name="observaciones" value={form.observaciones} onChange={cambiar} />
        </label>
      </div>
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: "0.8rem" }}>
        <button type="button" style={est.btn} onClick={() => { setEditando(null); setError(null); }}>Cancelar</button>
        <button type="button" style={{ ...est.btnPrim, opacity: guardando ? 0.6 : 1 }} disabled={guardando} onClick={guardar}>
          {guardando ? "Guardando..." : "Guardar cuenta"}
        </button>
      </div>
    </div>
  );

  return (
    <div style={est.caja}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <h3 style={est.titulo}>🏦 Cuentas bancarias</h3>
        {editando === null && (
          <button type="button" style={est.btn} onClick={nueva}>+ Agregar cuenta</button>
        )}
      </div>

      {error && (
        <div style={{ marginTop: "0.6rem", fontSize: "0.8rem", color: "#fca5a5" }}>⚠️ {error}</div>
      )}

      {editando === "nueva" && formulario}

      {cargando ? (
        <div style={{ marginTop: "0.6rem", fontSize: "0.8rem", color: "#64748b" }}>Cargando cuentas...</div>
      ) : cuentas.length === 0 && editando !== "nueva" ? (
        <div style={{ marginTop: "0.6rem", fontSize: "0.8rem", color: "#64748b" }}>Sin cuentas cargadas.</div>
      ) : (
        cuentas.map((c) =>
          editando === c.id ? (
            <div key={c.id}>{formulario}</div>
          ) : (
            <div key={c.id} style={est.tarjeta}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                <div style={{ fontSize: "0.875rem", fontWeight: 600, color: "#e2e8f0" }}>
                  {c.banco || "Banco sin nombre"}
                  <span style={{ fontWeight: 400, color: "#64748b" }}>
                    {" "}· {c.tipo_cuenta || "—"} · {c.moneda || "ARS"}
                  </span>
                  {!!c.principal && (
                    <span style={{
                      marginLeft: 8, fontSize: "0.7rem", color: "#4ade80", border: "1px solid #166534",
                      borderRadius: 6, padding: "1px 6px",
                    }}>principal</span>
                  )}
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  <button type="button" style={est.btn} onClick={() => editar(c)} disabled={editando !== null}>✏️</button>
                  <button type="button" style={{ ...est.btn, color: "#fca5a5" }} onClick={() => borrar(c)}>🗑</button>
                </div>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 3, marginTop: 6 }}>
                {(c.titular || c.cuit_titular) && (
                  <div style={est.dato}>
                    <span style={est.etiqueta}>Titular</span>
                    {[c.titular, c.cuit_titular].filter(Boolean).join(" · ")}
                  </div>
                )}
                <Copiable etiqueta="CBU/CVU" valor={c.cbu} clave={`cbu${c.id}`} />
                <Copiable etiqueta="Alias" valor={c.alias} clave={`alias${c.id}`} />
                <Copiable etiqueta="N° cuenta" valor={c.numero_cuenta} clave={`num${c.id}`} />
                {c.observaciones && (
                  <div style={{ ...est.dato, color: "#94a3b8" }}>
                    <span style={est.etiqueta}>Obs.</span>{c.observaciones}
                  </div>
                )}
              </div>
            </div>
          ),
        )
      )}
    </div>
  );
}
