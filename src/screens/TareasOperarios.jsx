import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { useAuth } from "../context/AuthContext";

// Tareas de operarios
//  · Vista "Hoy" (tablero en vivo): cada operario con la tarea que tiene en la hora actual,
//    según la grilla del día.
//  · Vista "Planificar": se elige el día en un calendario y se ve una grilla con todos los
//    operarios (filas) y las horas de 8 a 18 (columnas). Se carga una tarea arrastrando sobre
//    las horas de la fila; clic sobre una tarea cargada la edita o la borra.
// Backend: /tareas-grilla (empleados/tareas-operarios.controller.js), una fila por operario/día/hora.

const API = "https://integral-backend-production.up.railway.app";

const HORA_INI = 8;
const HORA_FIN = 18; // última columna = 17 a 18 h
const HORAS = Array.from({ length: HORA_FIN - HORA_INI }, (_, i) => HORA_INI + i);

// Cada cuánto se vuelve a pedir al servidor (solo mientras la pestaña está visible)
const POLL_HOY_MS = 5_000;
const POLL_PRESENCIA_MS = 20_000;
const POLL_PLAN_MS = 20_000;

const pad = (n) => String(n).padStart(2, "0");

function fechaISO(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function hoy() {
  return fechaISO(new Date());
}
function sumarDias(iso, n) {
  const [y, m, d] = iso.split("-").map(Number);
  return fechaISO(new Date(y, m - 1, d + n));
}
// Próximo día hábil (lunes a viernes): sábado o domingo proponen el lunes
function proximoHabil() {
  const d = new Date();
  do { d.setDate(d.getDate() + 1); } while (d.getDay() === 0 || d.getDay() === 6);
  return fechaISO(d);
}
function mesDe(iso) {
  const [y, m] = iso.split("-").map(Number);
  return [y, m - 1];
}

const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const MESES = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio",
  "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];

function fmtFechaLarga(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  const f = new Date(y, m - 1, d);
  return `${DIAS[f.getDay()]} ${pad(d)}/${pad(m)}`;
}

// Igual que en Anviz.jsx: la primera fichada de cada usuario en el día es entrada y
// después alterna salida/entrada. Opera sobre las fichadas ordenadas por timestamp.
function asignarDirecciones(fichadas) {
  const estado = {};
  return [...fichadas]
    .sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp)))
    .map((f) => {
      const fecha = String(f.timestamp).slice(0, 10);
      const key = `${f.user_id}|${fecha}`;
      if (!estado[key]) estado[key] = "entrada";
      const dir = estado[key];
      estado[key] = dir === "entrada" ? "salida" : "entrada";
      return { ...f, direccion: dir };
    });
}

// filas del backend → { empleado_id: { hora: { tarea, asignada_por } } }
function aMapa(rows) {
  const mapa = {};
  (Array.isArray(rows) ? rows : []).forEach((r) => {
    if (!mapa[r.empleado_id]) mapa[r.empleado_id] = {};
    mapa[r.empleado_id][Number(r.hora)] = { tarea: r.tarea, asignada_por: r.asignada_por };
  });
  return mapa;
}

// Une las horas consecutivas con la misma tarea → [{ desde, hasta, tarea, asignadaPor }]
function bloquesDe(horas) {
  if (!horas) return [];
  const bloques = [];
  Object.keys(horas).map(Number).sort((a, b) => a - b).forEach((h) => {
    const t = horas[h];
    const ult = bloques[bloques.length - 1];
    if (ult && ult.hasta === h && ult.tarea === t.tarea) ult.hasta = h + 1;
    else bloques.push({ desde: h, hasta: h + 1, tarea: t.tarea, asignadaPor: t.asignada_por });
  });
  return bloques;
}

// Color estable por texto de tarea (la misma tarea siempre del mismo color)
const PALETA = [
  { bg: "#1e3a8a", border: "#3b82f6", text: "#dbeafe" },
  { bg: "#14532d", border: "#22c55e", text: "#dcfce7" },
  { bg: "#713f12", border: "#f59e0b", text: "#fef3c7" },
  { bg: "#581c87", border: "#a855f7", text: "#f3e8ff" },
  { bg: "#7f1d1d", border: "#ef4444", text: "#fee2e2" },
  { bg: "#134e4a", border: "#14b8a6", text: "#ccfbf1" },
  { bg: "#831843", border: "#ec4899", text: "#fce7f3" },
  { bg: "#3f3f46", border: "#a1a1aa", text: "#f4f4f5" },
];
function colorTarea(texto) {
  let h = 0;
  for (const ch of String(texto).trim().toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETA[h % PALETA.length];
}

// ─── Calendario (ventana) ────────────────────────────────────────────────────
// Lunes primero. Cada día muestra cuántos operarios tienen tareas cargadas.
function Calendario({ seleccion, onElegir, onCerrar, mes, onMes, conteos }) {
  const [y, m] = mes;
  const offset = (new Date(y, m, 1).getDay() + 6) % 7; // lunes = 0
  const diasMes = new Date(y, m + 1, 0).getDate();
  const hoyStr = hoy();

  const celdas = [];
  for (let i = 0; i < offset; i++) celdas.push(null);
  for (let d = 1; d <= diasMes; d++) celdas.push(`${y}-${pad(m + 1)}-${pad(d)}`);

  const mover = (delta) => {
    const f = new Date(y, m + delta, 1);
    onMes([f.getFullYear(), f.getMonth()]);
  };

  return (
    <div style={s.modalFondo} onPointerDown={(e) => { if (e.target === e.currentTarget) onCerrar(); }}>
      <div style={s.cal}>
        <div style={s.calHead}>
          <button style={s.calNav} onClick={() => mover(-1)} title="Mes anterior">◀</button>
          <div style={s.calTitulo}>{MESES[m]} {y}</div>
          <button style={s.calNav} onClick={() => mover(1)} title="Mes siguiente">▶</button>
        </div>
        <div style={s.calGrid}>
          {["L", "M", "M", "J", "V", "S", "D"].map((d, i) => (
            <div key={i} style={s.calDiaSemana}>{d}</div>
          ))}
          {celdas.map((f, i) => {
            if (!f) return <div key={`v${i}`} />;
            const sel = f === seleccion;
            const finde = i % 7 >= 5;
            const pasado = f < hoyStr;
            const cant = conteos[f] || 0;
            return (
              <button
                key={f}
                onClick={() => onElegir(f)}
                title={cant ? `${cant} operario${cant > 1 ? "s" : ""} con tareas` : ""}
                style={{
                  ...s.calDia,
                  ...(finde ? s.calFinde : null),
                  ...(pasado ? s.calPasado : null),
                  ...(f === hoyStr ? s.calHoy : null),
                  ...(sel ? s.calSel : null),
                }}
              >
                <span>{Number(f.slice(8))}</span>
                {cant > 0 && <span style={sel ? s.calBadgeSel : s.calBadge}>{cant}</span>}
              </button>
            );
          })}
        </div>
        <div style={s.calPie}>
          <button style={s.btnOff} onClick={() => onElegir(hoyStr)}>Hoy</button>
          <button style={s.btnOff} onClick={() => onElegir(proximoHabil())}>Próximo día hábil</button>
          <div style={{ flex: 1 }} />
          <button style={s.btnOff} onClick={onCerrar}>Cerrar</button>
        </div>
      </div>
    </div>
  );
}

export default function TareasOperarios({ onBack, puedoEditar = false }) {
  const { authFetch } = useAuth();
  // authFetch puede cambiar de identidad en cada render: se guarda en un ref para que los
  // intervalos de actualización no se reinicien solos.
  const authRef = useRef(authFetch);
  authRef.current = authFetch;

  const [empleados, setEmpleados] = useState([]);
  const [fichadasHoy, setFichadasHoy] = useState([]);
  const [grillaHoy, setGrillaHoy] = useState({});
  const [grillaPlan, setGrillaPlan] = useState({});
  const [sugerencias, setSugerencias] = useState([]);
  const [vista, setVista] = useState("hoy"); // "hoy" | "plan"
  const [fechaPlan, setFechaPlan] = useState(proximoHabil);
  const [calAbierto, setCalAbierto] = useState(false);
  const [mesCal, setMesCal] = useState(() => mesDe(proximoHabil()));
  const [conteos, setConteos] = useState({}); // "YYYY-MM-DD" → operarios con tareas
  const [soloPresentes, setSoloPresentes] = useState(false);
  const [drag, setDrag] = useState(null); // { emp, a, b } mientras se arrastra sobre las horas
  const [editor, setEditor] = useState(null); // { emp, nombre, desde, hasta, valor }
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState(null);
  const [ultimaAct, setUltimaAct] = useState(null);
  const [conectado, setConectado] = useState(true);
  const [ahora, setAhora] = useState(() => new Date());

  const pedir = useCallback(async (path) => {
    const res = await authRef.current(`${API}${path}`, { method: "GET" });
    if (!res.ok) throw new Error(`HTTP ${res.status} en ${path}`);
    return res.json();
  }, []);

  const cargarGrillaHoy = useCallback(async () => {
    try {
      const rows = await pedir(`/tareas-grilla?fecha=${hoy()}`);
      setGrillaHoy(aMapa(rows));
      setUltimaAct(new Date());
      setConectado(true);
    } catch {
      setConectado(false);
    }
  }, [pedir]);

  const cargarGrillaPlan = useCallback(async (fecha) => {
    try {
      const rows = await pedir(`/tareas-grilla?fecha=${fecha}`);
      setGrillaPlan(aMapa(rows));
    } catch (e) {
      setError(e.message);
    }
  }, [pedir]);

  const cargarConteos = useCallback(async ([y, m]) => {
    const desde = `${y}-${pad(m + 1)}-01`;
    const hasta = `${y}-${pad(m + 1)}-${pad(new Date(y, m + 1, 0).getDate())}`;
    try {
      const rows = await pedir(`/tareas-grilla/dias?desde=${desde}&hasta=${hasta}`);
      const mapa = {};
      (Array.isArray(rows) ? rows : []).forEach((r) => { mapa[r.fecha] = r.cant; });
      setConteos(mapa);
    } catch {}
  }, [pedir]);

  const cargarPresencia = useCallback(async () => {
    try {
      const params = new URLSearchParams({ fecha_desde: hoy(), fecha_hasta: hoy(), limit: 1000 });
      const data = await pedir(`/fichadas?${params}`);
      setFichadasHoy(asignarDirecciones(Array.isArray(data) ? data : []));
    } catch {}
  }, [pedir]);

  const cargarSugerencias = useCallback(async () => {
    try {
      const data = await pedir("/tareas-grilla/sugerencias");
      setSugerencias(Array.isArray(data) ? data : []);
    } catch {}
  }, [pedir]);

  // Empleados y sugerencias: una vez
  useEffect(() => {
    pedir("/empleados")
      .then((d) => setEmpleados(Array.isArray(d) ? d : []))
      .catch(() => {});
    cargarSugerencias();
  }, [pedir, cargarSugerencias]);

  // Tablero de hoy + presencia + reloj (se pausa si la pestaña está oculta)
  useEffect(() => {
    cargarGrillaHoy();
    cargarPresencia();
    const ivH = setInterval(() => { if (!document.hidden) cargarGrillaHoy(); }, POLL_HOY_MS);
    const ivP = setInterval(() => { if (!document.hidden) cargarPresencia(); }, POLL_PRESENCIA_MS);
    const ivR = setInterval(() => setAhora(new Date()), 30_000);
    const alVolver = () => {
      if (!document.hidden) { cargarGrillaHoy(); cargarPresencia(); setAhora(new Date()); }
    };
    document.addEventListener("visibilitychange", alVolver);
    return () => {
      clearInterval(ivH);
      clearInterval(ivP);
      clearInterval(ivR);
      document.removeEventListener("visibilitychange", alVolver);
    };
  }, [cargarGrillaHoy, cargarPresencia]);

  // Una fichada nueva actualiza la presencia al instante (mismo WebSocket que Anviz.jsx)
  useEffect(() => {
    let ws = null;
    try {
      ws = new WebSocket(API.replace(/^http/, "ws") + "/ws");
      ws.onmessage = (e) => {
        try {
          const msg = JSON.parse(e.data);
          if (msg.type === "fichada") cargarPresencia();
        } catch {}
      };
      ws.onerror = () => {};
    } catch {}
    return () => {
      try { ws && ws.close(); } catch {}
    };
  }, [cargarPresencia]);

  // Grilla del día elegido (se refresca por si otro supervisor la está cargando)
  useEffect(() => {
    if (vista !== "plan") return;
    setGrillaPlan({});
    cargarGrillaPlan(fechaPlan);
    const iv = setInterval(() => { if (!document.hidden) cargarGrillaPlan(fechaPlan); }, POLL_PLAN_MS);
    return () => clearInterval(iv);
  }, [vista, fechaPlan, cargarGrillaPlan]);

  // Marcas del calendario
  useEffect(() => {
    if (calAbierto) cargarConteos(mesCal);
  }, [calAbierto, mesCal, cargarConteos]);

  // Presentes = su última fichada de hoy es una entrada
  const presentes = useMemo(() => {
    const ultima = {};
    fichadasHoy.forEach((f) => { ultima[String(f.user_id)] = f; });
    const set = new Set();
    Object.keys(ultima).forEach((id) => { if (ultima[id].direccion === "entrada") set.add(id); });
    return set;
  }, [fichadasHoy]);

  const operarios = useMemo(() => (
    empleados
      .map((u) => ({
        id: u.id,
        nombre: `${u.apellido ?? ""} ${u.nombre ?? ""}`.trim() || `Empleado ${u.id}`,
        dentro: presentes.has(String(u.id)),
      }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre))
  ), [empleados, presentes]);

  const hoyStr = hoy();
  const hNow = ahora.getHours();
  const esPlan = vista === "plan";
  const planEsHoy = fechaPlan === hoyStr;
  const editable = esPlan && puedoEditar && fechaPlan >= hoyStr;

  // ── Vista Hoy: tarea de la hora actual ──
  const filasHoy = useMemo(() => (
    operarios
      .map((o) => {
        const bloques = bloquesDe(grillaHoy[o.id]);
        return {
          ...o,
          actual: bloques.find((b) => hNow >= b.desde && hNow < b.hasta) || null,
          siguiente: bloques.find((b) => b.desde > hNow) || null,
        };
      })
      .filter((f) => !soloPresentes || f.dentro)
      .sort((a, b) => (a.dentro !== b.dentro ? (a.dentro ? -1 : 1) : a.nombre.localeCompare(b.nombre)))
  ), [operarios, grillaHoy, hNow, soloPresentes]);

  const totalPresentes = operarios.filter((o) => o.dentro).length;
  const conTareaAhora = filasHoy.filter((f) => f.actual).length;

  // ── Vista Planificar ──
  const filasPlan = useMemo(() => (
    operarios.map((o) => ({ ...o, bloques: bloquesDe(grillaPlan[o.id]) }))
  ), [operarios, grillaPlan]);

  function elegirDia(f) {
    setFechaPlan(f);
    setMesCal(mesDe(f));
    setVista("plan");
    setCalAbierto(false);
    setEditor(null);
  }

  function abrirEditor(emp, desde, hasta, esClic) {
    const horas = grillaPlan[emp] || {};
    if (esClic) {
      const b = bloquesDe(horas).find((x) => desde >= x.desde && desde < x.hasta);
      if (b) { desde = Math.max(b.desde, HORA_INI); hasta = Math.min(b.hasta, HORA_FIN); }
    }
    const tareasRango = new Set();
    let vacias = 0;
    for (let h = desde; h < hasta; h++) {
      if (horas[h]) tareasRango.add(horas[h].tarea);
      else vacias++;
    }
    const valor = tareasRango.size === 1 && vacias === 0 ? [...tareasRango][0] : "";
    const nombre = operarios.find((o) => o.id === emp)?.nombre ?? "";
    setEditor({ emp, nombre, desde, hasta, valor });
  }

  // Arrastre: sigue al puntero por la fila (mouse o dedo) y al soltar abre el editor.
  // Los listeners se agregan en el mismo pointerdown (no en un efecto) para no perder un
  // pointerup rápido; el estado vivo del arrastre va en un ref.
  const dragRef = useRef(null);
  const abrirEditorRef = useRef(abrirEditor);
  abrirEditorRef.current = abrirEditor;

  function onCeldaDown(e, emp, h) {
    if (!editable || e.button > 0) return;
    e.preventDefault();
    dragRef.current = { emp, a: h, b: h };
    setDrag(dragRef.current);

    const mover = (ev) => {
      const d = dragRef.current;
      if (!d) return;
      const el = document.elementFromPoint(ev.clientX, ev.clientY);
      const c = el && el.closest ? el.closest("[data-celda]") : null;
      if (!c || Number(c.dataset.emp) !== d.emp) return;
      const nh = Number(c.dataset.h);
      if (nh !== d.b) {
        dragRef.current = { ...d, b: nh };
        setDrag(dragRef.current);
      }
    };
    const soltar = () => {
      window.removeEventListener("pointermove", mover);
      window.removeEventListener("pointerup", soltar);
      window.removeEventListener("pointercancel", soltar);
      const d = dragRef.current;
      dragRef.current = null;
      setDrag(null);
      if (d) abrirEditorRef.current(d.emp, Math.min(d.a, d.b), Math.max(d.a, d.b) + 1, d.a === d.b);
    };
    window.addEventListener("pointermove", mover);
    window.addEventListener("pointerup", soltar);
    window.addEventListener("pointercancel", soltar);
  }

  async function guardar(texto) {
    if (!editor) return;
    const tarea = String(texto ?? "").trim();
    setGuardando(true);
    setError(null);
    try {
      const res = await authRef.current(`${API}/tareas-grilla`, {
        method: "PUT",
        body: JSON.stringify({
          empleado_id: editor.emp,
          fecha: fechaPlan,
          desde: editor.desde,
          hasta: editor.hasta,
          tarea,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "No se pudo guardar la tarea");
      setEditor(null);
      await cargarGrillaPlan(fechaPlan);
      if (planEsHoy) cargarGrillaHoy();
      cargarSugerencias();
    } catch (e) {
      setError(e.message);
    } finally {
      setGuardando(false);
    }
  }

  const editorHayAlgo = editor
    ? HORAS.some((h) => h >= editor.desde && h < editor.hasta && grillaPlan[editor.emp]?.[h])
    : false;

  return (
    <div style={s.page}>
      <div style={s.header}>
        <div style={s.headerLeft}>
          <button style={s.btnVolver} onClick={esPlan ? () => { setVista("hoy"); setEditor(null); } : onBack}>
            ← {esPlan ? "Tablero" : "Volver"}
          </button>
          <div>
            <h2 style={s.titulo}>👷 {esPlan ? "Planificación de tareas" : "Tareas de operarios"}</h2>
            <div style={s.subtitulo}>
              <span style={{ color: conectado ? "#4ade80" : "#f87171" }}>●</span>{" "}
              {conectado ? "En vivo" : "Sin conexión con el servidor"}
              {!esPlan && ultimaAct && conectado
                ? ` · actualizado ${pad(ultimaAct.getHours())}:${pad(ultimaAct.getMinutes())}:${pad(ultimaAct.getSeconds())}`
                : ""}
              {!esPlan && ` · ${totalPresentes} presentes · ${conTareaAhora} con tarea ahora`}
            </div>
          </div>
        </div>

        <div style={s.headerRight}>
          {esPlan ? (
            <>
              <button style={s.btnOff} onClick={() => elegirDia(sumarDias(fechaPlan, -1))} title="Día anterior">◀</button>
              <button style={s.btnFecha} onClick={() => { setMesCal(mesDe(fechaPlan)); setCalAbierto(true); }}>
                📅 {fmtFechaLarga(fechaPlan)}{planEsHoy ? " (hoy)" : ""}
              </button>
              <button style={s.btnOff} onClick={() => elegirDia(sumarDias(fechaPlan, 1))} title="Día siguiente">▶</button>
            </>
          ) : (
            <>
              <button
                style={soloPresentes ? s.btnOn : s.btnOff}
                onClick={() => setSoloPresentes((v) => !v)}
                title="Alterna entre mostrar a todos o solo a quienes están fichados adentro"
              >
                {soloPresentes ? "Solo presentes" : "Mostrando todos"}
              </button>
              <button style={s.btnFecha} onClick={() => { setMesCal(mesDe(fechaPlan)); setCalAbierto(true); }}>
                📅 Planificar
              </button>
            </>
          )}
        </div>
      </div>

      {error && <div style={s.error} onClick={() => setError(null)}>⚠️ {error}</div>}

      <datalist id="tareas-sugeridas">
        {sugerencias.map((t) => <option key={t} value={t} />)}
      </datalist>

      {/* ───────────── Vista Hoy ───────────── */}
      {!esPlan && (
        <div style={s.tabla}>
          <div style={s.thead}>
            <div>OPERARIO</div>
            <div>TAREA AHORA · {pad(hNow)}:00 h</div>
          </div>

          {filasHoy.length === 0 && (
            <div style={s.vacio}>
              {empleados.length === 0
                ? "Cargando operarios..."
                : soloPresentes
                  ? "No hay operarios fichados adentro en este momento."
                  : "No hay operarios para mostrar."}
            </div>
          )}

          {filasHoy.map((f) => (
            <div key={f.id} style={{ ...s.fila, opacity: f.dentro ? 1 : 0.55 }}>
              <div style={s.celdaNombre}>
                <span style={{ color: f.dentro ? "#4ade80" : "#64748b", marginRight: 10 }}>●</span>
                {f.nombre}
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={f.actual ? s.tareaTexto : s.sinTarea}>
                  {f.actual ? f.actual.tarea : "— sin tarea —"}
                </div>
                {(f.actual || f.siguiente) && (
                  <div style={s.tareaMeta}>
                    {f.actual ? `${f.actual.desde} a ${f.actual.hasta} h` : ""}
                    {f.actual && f.actual.asignadaPor ? ` · asignó ${f.actual.asignadaPor}` : ""}
                    {f.actual && f.siguiente ? " · " : ""}
                    {f.siguiente ? `después: ${f.siguiente.tarea} (${f.siguiente.desde} h)` : ""}
                  </div>
                )}
              </div>
            </div>
          ))}

          {puedoEditar && (
            <div style={s.pieTabla}>
              <button style={s.btnOff} onClick={() => elegirDia(hoyStr)}>✏️ Editar la grilla de hoy</button>
            </div>
          )}
        </div>
      )}

      {/* ───────────── Vista Planificar ───────────── */}
      {esPlan && (
        <>
          <div style={s.aviso}>
            {fechaPlan < hoyStr
              ? "Día pasado: solo lectura."
              : editable
                ? "Arrastrá sobre las horas de un operario para cargarle una tarea. Clic sobre una tarea para cambiarla o borrarla."
                : "Solo lectura (no tenés permiso para editar tareas)."}
          </div>

          <div style={s.grillaWrap}>
            <div style={s.grilla}>
              <div style={s.gFila}>
                <div style={s.gHeadNombre}>OPERARIO</div>
                <div style={s.gTimeline}>
                  {HORAS.map((h) => (
                    <div
                      key={h}
                      style={{
                        ...s.gHeadHora,
                        gridColumn: h - HORA_INI + 1,
                        ...(planEsHoy && h === hNow ? { color: "#4ade80" } : null),
                      }}
                    >
                      {h}:00
                    </div>
                  ))}
                </div>
              </div>

              {filasPlan.length === 0 && (
                <div style={s.vacio}>{empleados.length === 0 ? "Cargando operarios..." : "No hay operarios."}</div>
              )}

              {filasPlan.map((f) => {
                const enDrag = drag && drag.emp === f.id;
                const dMin = enDrag ? Math.min(drag.a, drag.b) : 0;
                const dMax = enDrag ? Math.max(drag.a, drag.b) : 0;
                return (
                  <div key={f.id} style={s.gFila}>
                    <div style={s.gNombre}>
                      {planEsHoy && (
                        <span style={{ color: f.dentro ? "#4ade80" : "#64748b", marginRight: 8 }}>●</span>
                      )}
                      {f.nombre}
                    </div>
                    <div style={s.gTimeline}>
                      {HORAS.map((h) => (
                        <div
                          key={h}
                          data-celda="1"
                          data-emp={f.id}
                          data-h={h}
                          onPointerDown={(e) => onCeldaDown(e, f.id, h)}
                          style={{
                            ...s.gCelda,
                            gridColumn: h - HORA_INI + 1,
                            cursor: editable ? "pointer" : "default",
                            ...(planEsHoy && h === hNow ? s.gCeldaAhora : null),
                          }}
                        />
                      ))}

                      {f.bloques.map((b) => {
                        const d = Math.max(b.desde, HORA_INI);
                        const ha = Math.min(b.hasta, HORA_FIN);
                        if (ha <= d) return null;
                        const c = colorTarea(b.tarea);
                        return (
                          <div
                            key={b.desde}
                            title={`${b.tarea} · ${b.desde} a ${b.hasta} h${b.asignadaPor ? ` · ${b.asignadaPor}` : ""}`}
                            style={{
                              ...s.gBloque,
                              gridColumn: `${d - HORA_INI + 1} / ${ha - HORA_INI + 1}`,
                              background: c.bg,
                              borderColor: c.border,
                              color: c.text,
                            }}
                          >
                            {b.tarea}
                          </div>
                        );
                      })}

                      {enDrag && (
                        <div
                          style={{
                            ...s.gSeleccion,
                            gridColumn: `${dMin - HORA_INI + 1} / ${dMax - HORA_INI + 2}`,
                          }}
                        >
                          {dMin} a {dMax + 1} h
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}

      {/* ───────────── Editor de una tarea ───────────── */}
      {editor && (
        <div style={s.modalFondo} onPointerDown={(e) => { if (e.target === e.currentTarget) setEditor(null); }}>
          <div style={s.modal}>
            <div style={s.modalTitulo}>{editor.nombre}</div>
            <div style={s.modalSub}>{fmtFechaLarga(fechaPlan)}</div>
            <div style={s.modalHoras}>
              De
              <select
                style={s.select}
                value={editor.desde}
                onChange={(e) => {
                  const d = Number(e.target.value);
                  setEditor({ ...editor, desde: d, hasta: Math.max(editor.hasta, d + 1) });
                }}
              >
                {HORAS.map((h) => <option key={h} value={h}>{h}:00</option>)}
              </select>
              a
              <select
                style={s.select}
                value={editor.hasta}
                onChange={(e) => {
                  const ha = Number(e.target.value);
                  setEditor({ ...editor, hasta: ha, desde: Math.min(editor.desde, ha - 1) });
                }}
              >
                {HORAS.map((h) => <option key={h + 1} value={h + 1}>{h + 1}:00</option>)}
              </select>
              h
            </div>
            <input
              autoFocus
              list="tareas-sugeridas"
              style={s.input}
              value={editor.valor}
              placeholder="Tarea"
              maxLength={255}
              onChange={(e) => setEditor({ ...editor, valor: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === "Enter" && editor.valor.trim()) guardar(editor.valor);
                if (e.key === "Escape") setEditor(null);
              }}
            />
            <div style={s.modalBotones}>
              {editorHayAlgo && (
                <button style={s.btnBorrar} disabled={guardando} onClick={() => guardar("")}>
                  🗑 Borrar estas horas
                </button>
              )}
              <div style={{ flex: 1 }} />
              <button style={s.btnOff} onClick={() => setEditor(null)}>Cancelar</button>
              <button
                style={{ ...s.btnGuardar, opacity: !editor.valor.trim() || guardando ? 0.5 : 1 }}
                disabled={!editor.valor.trim() || guardando}
                onClick={() => guardar(editor.valor)}
              >
                {guardando ? "Guardando..." : "Guardar"}
              </button>
            </div>
          </div>
        </div>
      )}

      {calAbierto && (
        <Calendario
          seleccion={fechaPlan}
          onElegir={elegirDia}
          onCerrar={() => setCalAbierto(false)}
          mes={mesCal}
          onMes={setMesCal}
          conteos={conteos}
        />
      )}
    </div>
  );
}

// ─── Estilos (mismo look oscuro que Anviz.jsx) ───────────────────────────────
const COL_NOMBRE = "minmax(170px, 220px)";
const COL_HORA = "minmax(68px, 1fr)";

const s = {
  page: {
    minHeight: "100vh", background: "#0f172a", padding: 16,
    fontFamily: "'DM Sans','Helvetica Neue',sans-serif", color: "#f1f5f9",
  },
  header: {
    display: "flex", justifyContent: "space-between", alignItems: "center",
    marginBottom: 20, flexWrap: "wrap", gap: 12,
  },
  headerLeft: { display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" },
  headerRight: { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" },
  titulo: { margin: 0, fontSize: 21, fontWeight: 700, color: "#f1f5f9" },
  subtitulo: { fontSize: 12, color: "#64748b", marginTop: 2 },
  btnVolver: {
    background: "#1e293b", border: "1px solid #334155", borderRadius: 8,
    padding: "8px 14px", cursor: "pointer", color: "#94a3b8", fontSize: 13,
  },
  btnOff: {
    background: "#1e293b", border: "1px solid #334155", borderRadius: 8,
    padding: "8px 14px", cursor: "pointer", color: "#94a3b8", fontSize: 13, fontWeight: 600,
  },
  btnOn: {
    background: "#052e16", border: "1px solid #16a34a66", borderRadius: 8,
    padding: "8px 14px", cursor: "pointer", color: "#4ade80", fontSize: 13, fontWeight: 600,
  },
  btnFecha: {
    background: "#1e1b4b", border: "1px solid #4361ee", borderRadius: 8,
    padding: "8px 16px", cursor: "pointer", color: "#c7d2fe", fontSize: 14, fontWeight: 700,
  },
  btnGuardar: {
    background: "#4361ee", border: "1px solid #818cf8", borderRadius: 8,
    padding: "8px 18px", cursor: "pointer", color: "#fff", fontSize: 13, fontWeight: 700,
  },
  btnBorrar: {
    background: "#450a0a", border: "1px solid #f8717166", borderRadius: 8,
    padding: "8px 14px", cursor: "pointer", color: "#fca5a5", fontSize: 13, fontWeight: 600,
  },
  error: {
    background: "#450a0a80", border: "1px solid #f8717144", borderRadius: 8,
    padding: "10px 14px", fontSize: 13, color: "#fca5a5", marginBottom: 14, cursor: "pointer",
  },
  aviso: {
    background: "#1e1b4b80", border: "1px solid #4361ee55", borderRadius: 8,
    padding: "10px 14px", fontSize: 13, color: "#c7d2fe", marginBottom: 14,
  },

  // Vista Hoy
  tabla: { background: "#1e293b", border: "1px solid #334155", borderRadius: 12, overflow: "hidden" },
  thead: {
    display: "grid", gridTemplateColumns: "minmax(220px, 32%) 1fr",
    padding: "12px 20px", background: "#0b1220", color: "#64748b",
    fontSize: 12, fontWeight: 700, letterSpacing: 1.5,
  },
  fila: {
    display: "grid", gridTemplateColumns: "minmax(220px, 32%) 1fr",
    padding: "14px 20px", borderTop: "1px solid #334155", alignItems: "center",
  },
  celdaNombre: { fontSize: 20, fontWeight: 600, color: "#f1f5f9" },
  tareaTexto: { fontSize: 22, fontWeight: 700, color: "#fbbf24" },
  sinTarea: { fontSize: 16, color: "#475569", fontStyle: "italic" },
  tareaMeta: { fontSize: 12, color: "#64748b", marginTop: 2 },
  pieTabla: { padding: "12px 20px", borderTop: "1px solid #334155", display: "flex", justifyContent: "flex-end" },
  vacio: { padding: "28px 20px", color: "#64748b", fontSize: 15, textAlign: "center" },

  // Grilla de planificación
  grillaWrap: {
    background: "#1e293b", border: "1px solid #334155", borderRadius: 12, overflowX: "auto",
  },
  grilla: { minWidth: 220 + HORAS.length * 68 },
  gFila: {
    display: "grid", gridTemplateColumns: `${COL_NOMBRE} 1fr`,
    borderTop: "1px solid #334155", alignItems: "stretch",
  },
  gHeadNombre: {
    padding: "10px 14px", background: "#0b1220", color: "#64748b",
    fontSize: 12, fontWeight: 700, letterSpacing: 1.5,
  },
  gHeadHora: {
    gridRow: 1, padding: "10px 0", background: "#0b1220", color: "#64748b",
    fontSize: 12, fontWeight: 700, textAlign: "center", borderLeft: "1px solid #334155",
  },
  gNombre: {
    padding: "0 14px", fontSize: 15, fontWeight: 600, color: "#f1f5f9",
    display: "flex", alignItems: "center", minHeight: 46,
    position: "sticky", left: 0, background: "#1e293b", zIndex: 3,
  },
  gTimeline: {
    display: "grid", gridTemplateColumns: `repeat(${HORAS.length}, ${COL_HORA})`,
    gridTemplateRows: "46px",
  },
  gCelda: {
    gridRow: 1, borderLeft: "1px solid #334155", touchAction: "none", userSelect: "none",
  },
  gCeldaAhora: { background: "#052e1680" },
  gBloque: {
    gridRow: 1, zIndex: 1, pointerEvents: "none", margin: "5px 3px",
    border: "1px solid", borderRadius: 6, padding: "0 8px",
    display: "flex", alignItems: "center", overflow: "hidden",
    whiteSpace: "nowrap", textOverflow: "ellipsis", fontSize: 13, fontWeight: 700,
  },
  gSeleccion: {
    gridRow: 1, zIndex: 2, pointerEvents: "none", margin: "3px 1px",
    background: "#4361ee55", border: "2px dashed #818cf8", borderRadius: 6,
    display: "flex", alignItems: "center", justifyContent: "center",
    fontSize: 12, fontWeight: 700, color: "#e0e7ff",
  },

  // Ventanas (editor y calendario)
  modalFondo: {
    position: "fixed", inset: 0, background: "#020617b3", zIndex: 50,
    display: "flex", alignItems: "center", justifyContent: "center", padding: 16,
  },
  modal: {
    background: "#1e293b", border: "1px solid #334155", borderRadius: 12,
    padding: 18, width: "100%", maxWidth: 440, display: "flex", flexDirection: "column", gap: 12,
  },
  modalTitulo: { fontSize: 18, fontWeight: 700, color: "#f1f5f9" },
  modalSub: { fontSize: 13, color: "#94a3b8", marginTop: -8 },
  modalHoras: { display: "flex", alignItems: "center", gap: 8, fontSize: 14, color: "#cbd5e1" },
  modalBotones: { display: "flex", alignItems: "center", gap: 8 },
  select: {
    background: "#0f172a", border: "1px solid #334155", borderRadius: 6,
    color: "#f1f5f9", padding: "6px 8px", fontSize: 14, colorScheme: "dark",
  },
  input: {
    width: "100%", background: "#0f172a", border: "1px solid #4361ee", borderRadius: 8,
    padding: "9px 12px", color: "#f1f5f9", fontSize: 18, outline: "none", boxSizing: "border-box",
  },

  cal: {
    background: "#1e293b", border: "1px solid #334155", borderRadius: 12,
    padding: 16, width: "100%", maxWidth: 420,
  },
  calHead: { display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 },
  calTitulo: { fontSize: 17, fontWeight: 700, color: "#f1f5f9" },
  calNav: {
    background: "#0f172a", border: "1px solid #334155", borderRadius: 6,
    color: "#94a3b8", cursor: "pointer", padding: "4px 10px", fontSize: 12,
  },
  calGrid: { display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 4 },
  calDiaSemana: { textAlign: "center", fontSize: 11, fontWeight: 700, color: "#64748b", padding: "2px 0" },
  calDia: {
    height: 46, background: "#0f172a", border: "1px solid #334155",
    borderRadius: 8, color: "#f1f5f9", cursor: "pointer", fontSize: 14, fontWeight: 600,
    display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 2,
  },
  calFinde: { color: "#94a3b8", background: "#0b1220" },
  calPasado: { opacity: 0.45 },
  calHoy: { border: "1px solid #4ade80" },
  calSel: { background: "#4361ee", border: "1px solid #818cf8", color: "#fff", opacity: 1 },
  calBadge: {
    fontSize: 10, fontWeight: 700, color: "#fbbf24", background: "#422006",
    borderRadius: 8, padding: "0 6px", lineHeight: "14px",
  },
  calBadgeSel: {
    fontSize: 10, fontWeight: 700, color: "#1e1b4b", background: "#fbbf24",
    borderRadius: 8, padding: "0 6px", lineHeight: "14px",
  },
  calPie: { display: "flex", alignItems: "center", gap: 8, marginTop: 12 },
};
