import { useState, useEffect, useRef } from "react";
import { useAuth } from "../context/AuthContext";

const API = "https://integral-backend-production.up.railway.app";

export default function PresupuestoDespensero({ modelo: modeloRaw, onVolver }) {
  const { authFetch } = useAuth();
  const modelo = modeloRaw
    ? {
        ...modeloRaw,
        codart:
          modeloRaw.codartint ??
          modeloRaw.CODARTINT ??
          modeloRaw.codart ??
          modeloRaw.codtipdes ??
          null,
      }
    : null;
  const [presupuestoId, setPresupuestoId] = useState("");

  const [form, setForm] = useState({
    cliente: "",
    cantidad: 1,
    ancho: 60,
    alto: 50,
    profundo: 45,
    colocacion: 0,
    material: "",
    materialPrecio: 0,
    materialBlanco: "",
    materialBlancoPrecio: 0,
    bisagra: "",
    bisagraPrecio: 0,
    bisagraCantidad: 2,
    // Cantidad de estantes: llega a las fórmulas como variable "estantes" (y "cant_estantes")
    estantes: 4,
    lateralDer: "COLOR",
    lateralIzq: "COLOR",
    base: "COLOR",
    techo: "COLOR",
    corredera: "",
    correderaPrecio: 0,
    correderaCantidad: 1,
    margen: 0,
  });

  const [calculando, setCalculando] = useState(false);
  const [errorCalc, setErrorCalc] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [guardadoOk, setGuardadoOk] = useState(false);
  const [colocacionBD, setColocacionBD] = useState(null);
  const [margenBD, setMargenBD] = useState(null);

  // Listas de materiales (rubro MUEBLES, familia INSUMOS) y correderas (guias de HERRAJES)
  const [insumosMuebles, setInsumosMuebles] = useState([]);
  const [herrajes, setHerrajes] = useState([]);
  const [cargandoInsumos, setCargandoInsumos] = useState(false);

  // ── Artículos asociados (tabla `asociaciones`, igual que mamparas) ─────────
  // Cada slot: { slot, art, cod, precio, cant, codform, directo, margen,
  //              resultadoBase, resultado, parciales, error }
  const [asociados, setAsociados] = useState([]);
  const [cargandoAsociados, setCargandoAsociados] = useState(false);
  const [parcialesExpandidos, setParcialesExpandidos] = useState({});
  // Estado para búsqueda de material
  const [materialSearch, setMaterialSearch] = useState("");
  const [materialDropdown, setMaterialDropdown] = useState(false);
  const materialRef = useRef(null);
  const [materialBlancoSearch, setMaterialBlancoSearch] = useState("");
  const [materialBlancoDropdown, setMaterialBlancoDropdown] = useState(false);
  const materialBlancoRef = useRef(null);
  const [bisagras, setBisagras] = useState([]);
  // Próximo número de presupuesto
  useEffect(() => {
    authFetch(`${API}/presupuestos-despensero/proximo-numero`)
      .then((r) => r.json())
      .then((d) => {
        const n = d?.proximo ?? null;
        if (n != null) setPresupuestoId(String(n).padStart(4, "0"));
      })
      .catch(() => setPresupuestoId("0001"));
  }, []);

  // Cargar colocación desde BD cuando hay modelo con codart
  useEffect(() => {
    if (!modelo?.codart) return;
    authFetch(
      `${API}/colocacion/buscar?codart=${encodeURIComponent(modelo.codart)}`,
    )
      .then((r) => r.json())
      .then((d) => {
        const precio = d?.precio != null ? parseFloat(d.precio) : null;
        if (precio !== null && !isNaN(precio)) {
          setColocacionBD(precio);
          setForm((prev) => ({ ...prev, colocacion: precio }));
        } else {
          setColocacionBD(null);
        }
      })
      .catch(() => setColocacionBD(null));
  }, [modelo?.codart]);

  // Cargar margen desde BD cuando hay modelo con codart
  useEffect(() => {
    if (!modelo?.codart) return;
    console.log("[Despensero] Buscando margen para codart:", modelo.codart);

    const parseMargenRow = (row) => {
      if (!row) return null;
      // Primero buscar por CODART exacto, luego por ARTICULO (ambos están en la tabla margen)
      for (const k of Object.keys(row)) {
        if (/margen|margin/i.test(k)) {
          const v = parseFloat(row[k]);
          if (!isNaN(v)) return v;
        }
      }
      return null;
    };

    // Ruta correcta del backend: /margen/por-codart?codart=...
    authFetch(
      `${API}/margen/por-codart?codart=${encodeURIComponent(modelo.codart)}`,
    )
      .then((r) => r.json())
      .then(async (d) => {
        console.log("[Despensero] Margen BD raw:", d);
        let row = Array.isArray(d) ? d[0] : d;

        if (!row) {
          setMargenBD(null);
          return;
        }
        const raw = parseMargenRow(row);
        console.log(
          "[Despensero] Margen raw value:",
          raw,
          "| row keys:",
          Object.keys(row),
        );
        if (raw === null) {
          setMargenBD(null);
          return;
        }
        // BD guarda multiplicador: 1.30 = 30%, 1.50 = 50%
        // Si raw <= 10 es multiplicador; si > 10 ya es porcentaje directo
        const margen =
          raw > 10
            ? Math.round(raw * 100) / 100
            : Math.round((raw - 1) * 10000) / 100;
        console.log(
          "[Despensero] Margen calculado:",
          margen,
          "% (raw BD:",
          raw,
          ")",
        );
        setMargenBD(margen);
        setForm((prev) => ({ ...prev, margen }));
      })
      .catch((err) => {
        console.error("[Despensero] Error cargando margen:", err);
        setMargenBD(null);
      });
  }, [modelo?.codart]);
  // ── Cargar artículos asociados al elegir el modelo ──────────────────────────
  // Mismo flujo que PresupuestoMamparas:
  //   1. GET /asociaciones → fila del modelo (por codart o por nombre) con
  //      art1..10, cod1..10, cant1..10, margen1..10, form1..10.
  //   2. Slots SIN fórmula: precio del artículo hijo desde /articulos/:cod
  //      (se calcula precio × cant del slot × cantidad del pedido).
  //   3. Slots CON fórmula: se calculan en el backend (/formulas/calcular)
  //      con las variables del despensero (ver variablesDespensero).
  // El margen de cada slot sale de margen${n} de la asociación (default 1 =
  // sin margen). El margen general del modelo (form.margen) se aplica después
  // sobre el total, como siempre en el despensero.
  useEffect(() => {
    if (!modelo?.codart) {
      setAsociados([]);
      return;
    }
    setCargandoAsociados(true);
    setAsociados([]);

    authFetch(`${API}/asociaciones`)
      .then((r) => r.json())
      .catch(() => [])
      .then(async (dataAsoc) => {
        if (!Array.isArray(dataAsoc)) return;

        const codartLower = String(modelo.codart).toLowerCase().trim();
        const nombresModelo = [modelo.articulo, modelo.nombre, modelo.descripcion]
          .filter(Boolean)
          .map((s) => String(s).toLowerCase().trim());

        const fila = dataAsoc.find(
          (a) =>
            (a.codart ?? "").toLowerCase().trim() === codartLower ||
            nombresModelo.includes((a.articulo ?? "").toLowerCase().trim()),
        );
        if (!fila) return;

        const slotsCrudos = [];
        for (let n = 1; n <= 10; n++) {
          const art = fila[`art${n}`];
          const cod = fila[`cod${n}`];
          const codform = fila[`form${n}`] || null;
          if (!art && !cod) continue;
          slotsCrudos.push({ n, art, cod, codform });
        }

        // Precio real de cada artículo hijo (solo se usa en los sin fórmula)
        const datosPorSlot = {};
        await Promise.all(
          slotsCrudos
            .filter((s) => s.cod)
            .map((s) =>
              authFetch(`${API}/articulos/${encodeURIComponent(s.cod)}`)
                .then((r) => (r.ok ? r.json() : null))
                .then((data) => {
                  const row = Array.isArray(data) ? data[0] : data;
                  if (row) datosPorSlot[s.n] = row;
                })
                .catch(() => {}),
            ),
        );

        const num = (v) => parseFloat(String(v ?? "").replace(",", "."));

        const slots = slotsCrudos.map(({ n, art, cod, codform }) => {
          const datos = datosPorSlot[n];
          const precio = codform ? 0 : num(datos?.precio) || 0;
          const margen = num(fila[`margen${n}`]) || 1;
          return {
            slot: n,
            art: art ?? cod,
            cod,
            precio,
            cant: num(fila[`cant${n}`]) || 1,
            codform,
            directo: !codform,
            margen,
            resultadoBase: 0,
            resultado: 0,
            parciales: {},
            error:
              codform || precio > 0 ? "" : "Sin fórmula ni precio en Artículos",
          };
        });

        setAsociados(slots);
      })
      .finally(() => setCargandoAsociados(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelo?.codart]);

  useEffect(() => {
    setCargandoInsumos(true);

    // Helper: la tabla articulos ya tiene columnas articulo, codartint y precio directamente
    const normalizar = (p) => ({
      ...p,
      articulo: p.articulo ?? p.ARTICULO ?? "",
      codart: p.codartint ?? p.CODARTINT ?? p.codart ?? "",
      codartint: p.codartint ?? p.CODARTINT ?? p.codart ?? "",
      precio: parseFloat(p.precio ?? p.PRECIO ?? 0) || 0,
      precio_un: parseFloat(p.precio_un ?? p.PRECIO_UN ?? p.precio ?? 0) || 0,
    });

    const fetchDebug = (url, label) =>
      authFetch(url)
        .then((r) => {
          console.log(`[Despensero] ${label} → status ${r.status}`, url);
          if (!r.ok) throw new Error(`HTTP ${r.status} en ${url}`);
          return r.json();
        })
        .then((data) => {
          if (!Array.isArray(data)) {
            console.error(`[Despensero] ${label}: respuesta no es array:`, data);
            return [];
          }
          return data.map(normalizar);
        })
        .catch((err) => {
          console.error(`[Despensero] ${label} FALLÓ:`, err.message);
          return [];
        });

    Promise.all([
      fetchDebug(`${API}/productos/placas-muebles-esp`, "Materiales"),
      fetchDebug(`${API}/productos/bisagras-muebles-esp`, "Bisagras"),
      fetchDebug(`${API}/productos/guias-muebles-esp`, "Guías"),
    ])
      .then(([mats, bis, her]) => {
        setInsumosMuebles(mats);
        setBisagras(bis);
        setHerrajes(her);
        // Precargar material blanco con PMDFBL18
        const blanco = mats.find(
          (p) => (p.codart ?? p.codartint ?? "").toUpperCase() === "PMDFBL18",
        );
        if (blanco) {
          setForm((prev) => ({
            ...prev,
            materialBlanco: blanco.articulo,
            materialBlancoPrecio:
              parseFloat(blanco.precio_un ?? blanco.precio) || 0,
          }));
        }
        // Precargar material color con PMDFCL18
        const color = mats.find(
          (p) => (p.codart ?? p.codartint ?? "").toUpperCase() === "PLMDF18CL",
        );
        if (color) {
          setForm((prev) => ({
            ...prev,
            material: color.articulo,
            materialPrecio: parseFloat(color.precio_un ?? color.precio) || 0,
          }));
        }
        console.log(
          "[Despensero] Placas:",
          mats.length,
          "| Guías:",
          her.length,
        );
        if (mats.length > 0)
          console.log("[Despensero] Ejemplo placa:", mats[0]);
      })
      .finally(() => setCargandoInsumos(false));
  }, []);

  // ── Variables que reciben las fórmulas de las asociaciones ──────────────────
  const precioSegun = (opcion) =>
    opcion === "COLOR"
      ? Number(form.materialPrecio) || 0
      : opcion === "BLANCO"
        ? Number(form.materialBlancoPrecio) || 0
        : 0;

  const variablesDespensero = () => ({
    ancho: Number(form.ancho) || 0,
    alto: Number(form.alto) || 0,
    profundo: Number(form.profundo) || 0,
    profundidad: Number(form.profundo) || 0,
    cantidad: Number(form.cantidad) || 1,
    colocacion: Number(form.colocacion) || 0,
    estantes: Number(form.estantes) || 0,
    cant_estantes: Number(form.estantes) || 0,
    precio_material: Number(form.materialPrecio) || 0,
    precio_material_blanco: Number(form.materialBlancoPrecio) || 0,
    precio_lateral_der: precioSegun(form.lateralDer),
    precio_lateral_izq: precioSegun(form.lateralIzq),
    precio_base: precioSegun(form.base),
    precio_techo: precioSegun(form.techo),
    precio_bisagra: Number(form.bisagraPrecio) || 0,
    cant_bisagras: Number(form.bisagraCantidad) || 0,
  });

  // ── Calcular asociados (copiado de PresupuestoMamparas) ─────────────────────
  const calcular = async (slotsActuales) => {
    const slots = slotsActuales ?? asociados;
    if (!modelo?.codart || slots.length === 0) return;

    setErrorCalc("");
    setCalculando(true);

    try {
      const vars = variablesDespensero();
      const cantTotal = vars.cantidad;

      // Directos (sin fórmula): precio × cant del slot × cantidad del pedido
      let nuevos = slots.map((a) => {
        if (a.codform) return { ...a };
        const base = (Number(a.precio) || 0) * (Number(a.cant) || 1) * cantTotal;
        return {
          ...a,
          resultadoBase: base,
          resultado: Math.round(base * (Number(a.margen) || 1)),
          parciales: {},
          error: base > 0 ? "" : "Sin fórmula ni precio",
        };
      });

      const slotsConFormula = nuevos.filter((a) => a.codform);
      if (slotsConFormula.length > 0) {
        // Textos de fórmulas para resolver dependencias FORM_XXX
        const resFormulas = await authFetch(`${API}/formulas`)
          .then((r) => r.json())
          .catch(() => []);
        const formulasTexto = {};
        if (Array.isArray(resFormulas))
          resFormulas.forEach((f) => {
            formulasTexto[f.codform] = f.formula ?? "";
          });
        const getDeps = (cf) =>
          (formulasTexto[cf] ?? "")
            .match(/FORM_([A-Z0-9]+)/g)
            ?.map((m) => m.replace("FORM_", "")) ?? [];

        // Orden topológico para que FORM_XXX esté calculada antes de usarse
        const codformsList = [...new Set(slotsConFormula.map((a) => a.codform))];
        const ordenados = [];
        const visitados = new Set();
        const visitar = (cf) => {
          if (visitados.has(cf)) return;
          visitados.add(cf);
          getDeps(cf).forEach((dep) => {
            if (codformsList.includes(dep)) visitar(dep);
          });
          ordenados.push(cf);
        };
        codformsList.forEach(visitar);

        const resultadosMap = {};
        for (const codform of ordenados) {
          for (let idx = 0; idx < nuevos.length; idx++) {
            const asoc = nuevos[idx];
            if (asoc.codform !== codform) continue;
            const variables = {
              ...vars,
              precio: asoc.precio,
              ...Object.fromEntries(
                Object.entries(resultadosMap).map(([cf, v]) => [`FORM_${cf}`, v]),
              ),
            };
            const res = await authFetch(`${API}/formulas/calcular`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ codform, codart_modelo: asoc.cod, variables }),
            })
              .then((r) => r.json())
              .catch((err) => ({ error: err.message }));

            if (res.error) {
              nuevos[idx] = { ...asoc, resultadoBase: 0, resultado: 0, parciales: {}, error: res.error };
            } else {
              const base = res.resultado ?? 0;
              resultadosMap[codform] = base;
              nuevos[idx] = {
                ...asoc,
                resultadoBase: base,
                resultado: Math.round(base * (Number(asoc.margen) || 1)),
                parciales: res.parciales ?? {},
                error: "",
              };
            }
          }
        }
      }

      setAsociados(nuevos);
    } catch (err) {
      setErrorCalc(err.message);
    } finally {
      setCalculando(false);
    }
  };

  // Recalcular cuando cambian los datos del form o se cargan los asociados
  useEffect(() => {
    if (!modelo?.codart || asociados.length === 0 || cargandoInsumos) return;
    calcular();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    modelo?.codart,
    asociados.length,
    cargandoInsumos,
    form.ancho,
    form.alto,
    form.profundo,
    form.cantidad,
    form.colocacion,
    form.estantes,
    form.materialPrecio,
    form.materialBlancoPrecio,
    form.lateralDer,
    form.lateralIzq,
    form.base,
    form.techo,
    form.bisagraPrecio,
    form.bisagraCantidad,
  ]);

  // Totales
  const totalAsociados = asociados.reduce((acc, a) => acc + (a.resultado || 0), 0);
  const totalMaterial = Number(form.materialPrecio) || 0;
  const totalCorredera =
    (Number(form.correderaPrecio) || 0) * (Number(form.correderaCantidad) || 1);
  const totalBisagra =
    (Number(form.bisagraPrecio) || 0) * (Number(form.bisagraCantidad) || 0);
  // El margen general se aplica a TODO (asociados + material + correderas + bisagras) ANTES de la colocación
  const baseMargen =
    totalAsociados + totalMaterial + totalCorredera + totalBisagra;
  const totalMargen = (baseMargen * (Number(form.margen) || 0)) / 100;
  const total = baseMargen + totalMargen + Number(form.colocacion);

  const formatPeso = (n) =>
    "$" + Number(n).toLocaleString("es-AR").replace(/,/g, ".");

  // Guardar
  const handleGuardar = async () => {
    setGuardando(true);
    setErrorCalc("");
    setGuardadoOk(false);

    const payload = {
      NOMBRE: form.cliente,
      FECHA: new Date().toISOString().slice(0, 10),
      CANTIDAD: Number(form.cantidad),
      MODELO: modelo?.nombre ?? "Personalizado",
      ANCHO: Number(form.ancho),
      ALTO: Number(form.alto),
      PROFUNDO: Number(form.profundo),
      COLOCACION: Number(form.colocacion),
      MATERIAL: form.material || null,
      MATERIAL_PRECIO: Number(form.materialPrecio) || 0,
      CORREDERA: form.corredera || null,
      CORREDERA_PRECIO: Number(form.correderaPrecio) || 0,
      CORREDERA_CANTIDAD: Number(form.correderaCantidad) || 1,
      MARGEN: Number(form.margen) || 0,
      PRECIO: Number(total),
      REVISION: 0,
    };

    try {
      const res = await authFetch(`${API}/presupuestos-despensero`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Error al guardar");
      setGuardadoOk(true);
      authFetch(`${API}/presupuestos-despensero/proximo-numero`)
        .then((r) => r.json())
        .then((d) => {
          const n = d?.proximo ?? null;
          if (n != null) setPresupuestoId(String(n).padStart(4, "0"));
        })
        .catch(() => {});

      // ── También guardar en tabla_presupuestos (igual que mamparas) ──
      const filaTabla = {
        nombre: form.cliente,
        fecha: new Date().toISOString().slice(0, 10),
        items: [
          {
            descripcion: modelo?.nombre ?? modelo?.codtipdes ?? "Despensero",
            nombreart: modelo?.descripcion ?? "",
            seccion: "Despensero",
            cantidad: Number(form.cantidad),
            precio: Number(total),
            margen: Number(form.margen) || 0,
          },
        ],
        ...(data.NUMERO != null
          ? { numero: Number(data.NUMERO ?? data.id) }
          : {}),
      };
      authFetch(`${API}/tabla-presupuestos`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(filaTabla),
      }).catch(() => {}); // silencioso — no bloquea el flujo principal

      setTimeout(() => setGuardadoOk(false), 3000);
    } catch (err) {
      setErrorCalc(err.message);
    } finally {
      setGuardando(false);
    }
  };

  const handlePDF = () => {
    const fecha = new Date().toLocaleDateString("es-AR", {
      day: "2-digit",
      month: "long",
      year: "numeric",
    });
    const nro = presupuestoId ? presupuestoId.padStart(4, "0") : "----";

    const html = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8"/>
  <title>Presupuesto Despensero N° ${nro}</title>
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Rajdhani:wght@500;600;700&family=Source+Sans+3:wght@300;400;600;700&display=swap');
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: 'Source Sans 3', Arial, sans-serif; background: #fff; color: #1a2a3a; font-size: 13px; }
    .page { width: 794px; min-height: 1123px; margin: 0 auto; display: flex; flex-direction: column; }
    .header { background: #0f2944; color: #fff; padding: 32px 48px 28px; display: flex; justify-content: space-between; align-items: flex-start; }
    .company-name { font-family: 'Rajdhani', sans-serif; font-size: 28px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; }
    .header-right { text-align: right; }
    .doc-title { font-family: 'Rajdhani', sans-serif; font-size: 24px; font-weight: 700; color: #60b4f0; text-transform: uppercase; letter-spacing: 0.1em; }
    .doc-nro { font-family: 'Rajdhani', sans-serif; font-size: 40px; font-weight: 700; color: #fff; }
    .doc-fecha { font-size: 11px; color: #7ab2d4; margin-top: 6px; }
    .accent-bar { height: 4px; background: linear-gradient(90deg, #2d7fc1, #60b4f0, #2d7fc1); }
    .body { padding: 36px 48px; flex: 1; }
    .info-box { border: 1px solid #d0dde8; border-radius: 6px; padding: 16px 20px; margin-bottom: 24px; }
    .info-box-title { font-family: 'Rajdhani', sans-serif; font-size: 10px; font-weight: 700; letter-spacing: 0.18em; text-transform: uppercase; color: #2d7fc1; margin-bottom: 10px; border-bottom: 1px solid #e8f0f7; padding-bottom: 6px; }
    .info-row { display: flex; justify-content: space-between; padding: 4px 0; font-size: 13px; }
    .info-label { color: #6a8aa0; }
    .info-value { font-weight: 600; color: #0f2944; }
    .totals-wrap { display: flex; justify-content: flex-end; margin-top: 24px; }
    .totals-box { width: 280px; }
    .totals-row { display: flex; justify-content: space-between; padding: 8px 14px; font-size: 13px; border-bottom: 1px solid #e8f0f7; }
    .totals-total { display: flex; justify-content: space-between; padding: 13px 16px; background: #0f2944; border-radius: 4px; margin-top: 4px; }
    .totals-total .t-label { color: #a8c4d8; font-family: 'Rajdhani', sans-serif; font-size: 13px; font-weight: 700; letter-spacing: 0.14em; }
    .totals-total .t-value { color: #fff; font-family: 'Rajdhani', sans-serif; font-size: 20px; font-weight: 700; }
    .footer { background: #f0f6fb; border-top: 2px solid #d0dde8; padding: 20px 48px; display: flex; justify-content: space-between; align-items: center; margin-top: auto; }
    .footer-brand { font-family: 'Rajdhani', sans-serif; font-size: 14px; font-weight: 700; color: #0f2944; }
  </style>
</head>
<body>
<div class="page">
  <div class="header">
    <div>
      <div class="company-name">🗄️ Despenseros & Muebles</div>
      <div style="font-size:11px; color:#7ab2d4; margin-top:6px;">Bahía Blanca, Buenos Aires · 291-000-0000</div>
    </div>
    <div class="header-right">
      <div class="doc-title">Presupuesto</div>
      <div class="doc-nro">N° ${nro}</div>
      <div class="doc-fecha">Fecha: ${fecha}</div>
    </div>
  </div>
  <div class="accent-bar"></div>
  <div class="body">
    <div class="info-box">
      <div class="info-box-title">Detalle del pedido</div>
      <div class="info-row"><span class="info-label">Cliente</span><span class="info-value">${form.cliente || "—"}</span></div>
      <div class="info-row"><span class="info-label">Modelo</span><span class="info-value">${modelo?.nombre ?? "Personalizado"}</span></div>
      <div class="info-row"><span class="info-label">Cantidad</span><span class="info-value">${form.cantidad} unidad(es)</span></div>
      <div class="info-row"><span class="info-label">Medidas</span><span class="info-value">${form.ancho} × ${form.alto} × ${form.profundo} cm</span></div>
      <div class="info-row"><span class="info-label">Estantes</span><span class="info-value">${Number(form.estantes) || 0}</span></div>
      ${form.material ? `<div class="info-row"><span class="info-label">Material</span><span class="info-value">${form.material}</span></div>` : ""}
      ${form.corredera ? `<div class="info-row"><span class="info-label">Correderas</span><span class="info-value">${form.corredera} × ${form.correderaCantidad} u.</span></div>` : ""}
    </div>
    <div class="totals-wrap">
      <div class="totals-box">
        ${asociados
          .filter((a) => a.resultado > 0)
          .map((a) => `<div class="totals-row"><span style="color:#6a8aa0">${a.art}</span><span style="font-weight:600">${formatPeso(a.resultado)}</span></div>`)
          .join("")}
        ${totalMaterial > 0 ? `<div class="totals-row"><span style="color:#6a8aa0">Material</span><span style="font-weight:600">${formatPeso(totalMaterial)}</span></div>` : ""}
        ${totalBisagra > 0 ? `<div class="totals-row"><span style="color:#6a8aa0">Bisagras</span><span style="font-weight:600">${formatPeso(totalBisagra)}</span></div>` : ""}
        ${Number(form.colocacion) > 0 ? `<div class="totals-row"><span style="color:#6a8aa0">Colocación</span><span style="font-weight:600">${formatPeso(form.colocacion)}</span></div>` : ""}

        ${totalCorredera > 0 ? `<div class="totals-row"><span style="color:#6a8aa0">Correderas</span><span style="font-weight:600">${formatPeso(totalCorredera)}</span></div>` : ""}
        ${totalMargen > 0 ? `<div class="totals-row"><span style="color:#6a8aa0">Margen (${form.margen}%)</span><span style="font-weight:600">${formatPeso(totalMargen)}</span></div>` : ""}
        <div class="totals-total">
          <span class="t-label">TOTAL</span>
          <span class="t-value">${formatPeso(total)}</span>
        </div>
      </div>
    </div>
  </div>
  <div class="footer">
    <div><div class="footer-brand">Despenseros & Muebles</div>Bahía Blanca, Buenos Aires · 291-000-0000</div>
    <div style="text-align:right;font-size:11px;color:#6a8aa0">Presupuesto N° ${nro}<br/>Emitido el ${fecha}</div>
  </div>
</div>
</body>
</html>`;

    const win = window.open("", "_blank");
    if (!win) {
      alert("Habilitá las ventanas emergentes para generar el PDF.");
      return;
    }
    win.document.write(html);
    win.document.close();
    win.focus();
    setTimeout(() => win.print(), 800);
  };

  // ─── UI ───────────────────────────────────────────────────
  return (
    <>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Rajdhani:wght@500;600;700&family=Source+Sans+3:wght@300;400;600&display=swap');
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body { background: #e8f0f7; font-family: 'Source Sans 3', sans-serif; }
        .pv-layout { min-height: 100vh; background: #e8f0f7; }
        .pv-main { display: flex; align-items: flex-start; justify-content: center; padding: 40px 24px; gap: 24px; flex-wrap: wrap; }
        .pv-form-col { flex: 1; min-width: 320px; max-width: 560px; }
        .pv-card { background: #fff; border-radius: 10px; padding: 32px 36px; width: 100%; box-shadow: 0 2px 16px rgba(15,41,68,0.08); }
        .pv-back { background: none; border: none; cursor: pointer; color: #4a8ab5; font-size: 13px;
          font-family: 'Rajdhani', sans-serif; font-weight: 700; letter-spacing: 0.08em;
          margin-bottom: 20px; display: flex; align-items: center; gap: 6px; padding: 0; }
        .pv-back:hover { color: #0f2944; }
        .field { margin-bottom: 20px; }
        .label-text { display: block; font-family: 'Rajdhani', sans-serif; font-size: 11px; font-weight: 700;
          letter-spacing: 0.14em; color: #4a8ab5; margin-bottom: 6px; }
        .input { width: 100%; border: 1.5px solid #d0dde8; border-radius: 6px; padding: 10px 14px;
          font-size: 15px; color: #0f2944; outline: none; transition: border-color 0.15s;
          font-family: 'Source Sans 3', sans-serif; }
        .input:focus { border-color: #2d7fc1; }
        .row { display: flex; gap: 16px; }
        .row .field { flex: 1; }
        .presup-badge { display: flex; align-items: center; justify-content: space-between;
          margin-bottom: 24px; padding-bottom: 18px; border-bottom: 1.5px solid #e0eaf2; }
        .presup-badge-title { font-family: 'Rajdhani', sans-serif; font-size: 18px; font-weight: 700;
          color: #0f2944; letter-spacing: 0.06em; text-transform: uppercase; }
        .presup-badge-num { font-family: 'Rajdhani', sans-serif; font-size: 22px; font-weight: 700;
          color: #2d7fc1; background: #eaf3fb; border: 1.5px solid #b8d6ef; border-radius: 6px;
          padding: 4px 16px; min-width: 100px; text-align: center; }
        .breakdown { background: #f4f8fb; border-radius: 8px; overflow: hidden; margin-bottom: 24px; }
        .breakdown-row { display: flex; justify-content: space-between; padding: 12px 16px;
          font-size: 14px; color: #4a6a80; border-bottom: 1px solid #e0eaf2; }
        .total-row { display: flex; justify-content: space-between; align-items: center;
          padding: 14px 16px; background: #0f2944; color: #fff; }
        .total-label { font-family: 'Rajdhani', sans-serif; font-size: 13px; font-weight: 700; letter-spacing: 0.14em; }
        .total-value { font-family: 'Rajdhani', sans-serif; font-size: 22px; font-weight: 700; }
        .actions { display: flex; gap: 10px; flex-wrap: wrap; justify-content: flex-end; }
        .btn { padding: 11px 20px; border-radius: 6px; border: none; cursor: pointer;
          font-family: 'Rajdhani', sans-serif; font-size: 14px; font-weight: 700;
          letter-spacing: 0.06em; display: flex; align-items: center; gap: 7px; transition: all 0.15s; }
        .btn-cancel { background: transparent; border: 1.5px solid #d0dde8; color: #4a6a80; }
        .btn-cancel:hover { border-color: #4a8ab5; color: #0f2944; }
        .btn-save { background: #16a34a; color: #fff; }
        .btn-save:hover { background: #15803d; }
        .btn-pdf { background: #dc2626; color: #fff; }
        .btn-pdf:hover { background: #b91c1c; }
        .btn-print { background: #7c3aed; color: #fff; }
        .btn-print:hover { background: #6d28d9; }
        /* Foto panel */
        .foto-panel { background: #fff; border-radius: 10px; box-shadow: 0 2px 16px rgba(15,41,68,0.08);
          padding: 24px; display: flex; flex-direction: column; align-items: center;
          min-width: 220px; max-width: 280px; align-self: flex-start; position: sticky; top: 40px; }
        .foto-panel-title { font-family: 'Rajdhani', sans-serif; font-size: 11px; font-weight: 700;
          letter-spacing: 0.14em; color: #4a8ab5; text-transform: uppercase; margin-bottom: 14px; align-self: flex-start; }
        .foto-panel-img { width: 100%; max-height: 220px; object-fit: contain; border-radius: 8px;
          border: 1px solid #e0eaf2; background: #f7fafd; }
        .foto-panel-empty { width: 100%; height: 180px; border: 2px dashed #d0dde8; border-radius: 8px;
          display: flex; flex-direction: column; align-items: center; justify-content: center; color: #b0c8d8; }
        .foto-info-row { display: flex; justify-content: space-between; padding: 6px 0;
          border-bottom: 1px solid #f0f4f8; font-size: 12px; width: 100%; }
        .foto-info-label { color: #6a8aa0; }
        .foto-info-value { font-weight: 600; color: #0f2944; }
        .asociado-empty { font-size: 12px; color: #8aabb8; font-style: italic; padding: 8px 0; }
      `}</style>

      <div className="pv-layout">
        <main className="pv-main">
          <div className="pv-form-col">
            <div className="pv-card">
              <button className="pv-back" onClick={onVolver}>
                ← Volver a modelos
              </button>

              {/* Header */}
              <div className="presup-badge">
                <span className="presup-badge-title">
                  🗄️ Presupuesto Despensero
                </span>
                <span className="presup-badge-num">
                  {presupuestoId ? `N° ${presupuestoId}` : "N° —"}
                </span>
              </div>

              {/* Material */}
              <div
                className="field"
                style={{ position: "relative" }}
                ref={materialRef}
              >
                <span className="label-text">
                  🪵 MATERIAL
                  {form.material && (
                    <span
                      style={{
                        marginLeft: 8,
                        fontSize: "10px",
                        color: "#2d7fc1",
                        fontWeight: 600,
                      }}
                    >
                      {formatPeso(totalMaterial)}
                    </span>
                  )}
                </span>
                {cargandoInsumos ? (
                  <div
                    style={{
                      fontSize: "12px",
                      color: "#4a8ab5",
                      fontStyle: "italic",
                      padding: "10px 0",
                    }}
                  >
                    ⏳ Cargando...
                  </div>
                ) : (
                  <>
                    <div
                      style={{ display: "flex", gap: 6, alignItems: "center" }}
                    >
                      <input
                        className="input"
                        style={{ flex: 1 }}
                        placeholder="Escribí para buscar material..."
                        value={
                          materialSearch !== "" || materialDropdown
                            ? materialSearch
                            : form.material
                        }
                        onFocus={() => {
                          setMaterialSearch("");
                          setMaterialDropdown(true);
                        }}
                        onChange={(e) => {
                          setMaterialSearch(e.target.value);
                          setMaterialDropdown(true);
                        }}
                        onBlur={() =>
                          setTimeout(() => setMaterialDropdown(false), 150)
                        }
                      />
                      {form.material && (
                        <button
                          type="button"
                          onClick={() => {
                            setForm((prev) => ({
                              ...prev,
                              material: "",
                              materialPrecio: 0,
                            }));
                            setMaterialSearch("");
                          }}
                          style={{
                            padding: "0 10px",
                            height: 38,
                            borderRadius: 4,
                            border: "1px solid #d0dde8",
                            background: "#f5f8fa",
                            color: "#c0392b",
                            cursor: "pointer",
                            fontSize: 14,
                            fontWeight: 700,
                          }}
                          title="Quitar material"
                        >
                          ✕
                        </button>
                      )}
                    </div>
                    {materialDropdown && (
                      <div
                        style={{
                          position: "absolute",
                          zIndex: 999,
                          left: 0,
                          right: 0,
                          background: "#fff",
                          border: "1px solid #b8d6ef",
                          borderRadius: 6,
                          boxShadow: "0 4px 18px rgba(0,40,80,0.13)",
                          maxHeight: 220,
                          overflowY: "auto",
                          marginTop: 2,
                        }}
                      >
                        {/* Opción vaciar */}
                        <div
                          style={{
                            padding: "9px 14px",
                            fontSize: 12,
                            color: "#6a8aa0",
                            cursor: "pointer",
                            borderBottom: "1px solid #e8f0f7",
                          }}
                          onMouseDown={() => {
                            setForm((prev) => ({
                              ...prev,
                              material: "",
                              materialPrecio: 0,
                            }));
                            setMaterialSearch("");
                            setMaterialDropdown(false);
                          }}
                        >
                          — Sin material —
                        </div>
                        {insumosMuebles
                          .filter(
                            (p) =>
                              !materialSearch ||
                              (p.articulo ?? "")
                                .toLowerCase()
                                .includes(materialSearch.toLowerCase()) ||
                              (p.codart ?? "")
                                .toLowerCase()
                                .includes(materialSearch.toLowerCase()),
                          )
                          .slice(0, 60)
                          .map((p, i) => (
                            <div
                              key={p.id ?? p.codart ?? i}
                              style={{
                                padding: "9px 14px",
                                fontSize: 13,
                                cursor: "pointer",
                                background:
                                  form.material === p.articulo
                                    ? "#e8f4fb"
                                    : "transparent",
                                borderBottom: "1px solid #f0f5fa",
                                display: "flex",
                                justifyContent: "space-between",
                                alignItems: "center",
                              }}
                              onMouseDown={() => {
                                const pu = parseFloat(
                                  p.precio_un ?? p.precio ?? 0,
                                );
                                setForm((prev) => ({
                                  ...prev,
                                  material: p.articulo,
                                  materialPrecio: pu,
                                }));
                                setMaterialSearch("");
                                setMaterialDropdown(false);
                              }}
                            >
                              <span>
                                {p.codart ? (
                                  <span
                                    style={{
                                      color: "#4a8ab5",
                                      fontFamily: "monospace",
                                      marginRight: 6,
                                    }}
                                  >
                                    [{p.codart}]
                                  </span>
                                ) : null}
                                {p.articulo}
                              </span>
                              {p.precio != null && (
                                <span
                                  style={{
                                    color: "#2d7fc1",
                                    fontWeight: 700,
                                    fontSize: 12,
                                    marginLeft: 8,
                                  }}
                                >
                                  $
                                  {parseFloat(p.precio).toLocaleString("es-AR")}
                                </span>
                              )}
                            </div>
                          ))}
                        {insumosMuebles.filter(
                          (p) =>
                            !materialSearch ||
                            (p.articulo ?? "")
                              .toLowerCase()
                              .includes(materialSearch.toLowerCase()) ||
                            (p.codart ?? "")
                              .toLowerCase()
                              .includes(materialSearch.toLowerCase()),
                        ).length === 0 && (
                          <div
                            style={{
                              padding: "12px 14px",
                              fontSize: 12,
                              color: "#b0c0d0",
                              fontStyle: "italic",
                            }}
                          >
                            Sin resultados
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Material BLANCO */}
              <div
                className="field"
                style={{ position: "relative" }}
                ref={materialBlancoRef}
              >
                <span className="label-text">
                  🪵 MATERIAL BLANCO
                  {form.materialBlanco && (
                    <span
                      style={{
                        marginLeft: 8,
                        fontSize: "10px",
                        color: "#2d7fc1",
                        fontWeight: 600,
                      }}
                    >
                      {formatPeso(form.materialBlancoPrecio)}
                    </span>
                  )}
                </span>
                {cargandoInsumos ? (
                  <div
                    style={{
                      fontSize: "12px",
                      color: "#4a8ab5",
                      fontStyle: "italic",
                      padding: "10px 0",
                    }}
                  >
                    ⏳ Cargando...
                  </div>
                ) : (
                  <>
                    <div
                      style={{ display: "flex", gap: 6, alignItems: "center" }}
                    >
                      <input
                        className="input"
                        style={{ flex: 1 }}
                        placeholder="Escribí para buscar material blanco..."
                        value={
                          materialBlancoSearch !== "" || materialBlancoDropdown
                            ? materialBlancoSearch
                            : form.materialBlanco
                        }
                        onFocus={() => {
                          setMaterialBlancoSearch("");
                          setMaterialBlancoDropdown(true);
                        }}
                        onChange={(e) => {
                          setMaterialBlancoSearch(e.target.value);
                          setMaterialBlancoDropdown(true);
                        }}
                        onBlur={() =>
                          setTimeout(
                            () => setMaterialBlancoDropdown(false),
                            150,
                          )
                        }
                      />
                      {form.materialBlanco && (
                        <button
                          type="button"
                          onClick={() => {
                            setForm((prev) => ({
                              ...prev,
                              materialBlanco: "",
                              materialBlancoPrecio: 0,
                            }));
                            setMaterialBlancoSearch("");
                          }}
                          style={{
                            padding: "0 10px",
                            height: 38,
                            borderRadius: 4,
                            border: "1px solid #d0dde8",
                            background: "#f5f8fa",
                            color: "#c0392b",
                            cursor: "pointer",
                            fontSize: 14,
                            fontWeight: 700,
                          }}
                          title="Quitar material blanco"
                        >
                          ✕
                        </button>
                      )}
                    </div>
                    {materialBlancoDropdown && (
                      <div
                        style={{
                          position: "absolute",
                          zIndex: 999,
                          left: 0,
                          right: 0,
                          background: "#fff",
                          border: "1px solid #b8d6ef",
                          borderRadius: 6,
                          boxShadow: "0 4px 18px rgba(0,40,80,0.13)",
                          maxHeight: 220,
                          overflowY: "auto",
                          marginTop: 2,
                        }}
                      >
                        <div
                          style={{
                            padding: "9px 14px",
                            fontSize: 12,
                            color: "#6a8aa0",
                            cursor: "pointer",
                            borderBottom: "1px solid #e8f0f7",
                          }}
                          onMouseDown={() => {
                            setForm((prev) => ({
                              ...prev,
                              materialBlanco: "",
                              materialBlancoPrecio: 0,
                            }));
                            setMaterialBlancoSearch("");
                            setMaterialBlancoDropdown(false);
                          }}
                        >
                          — Sin material blanco —
                        </div>
                        {insumosMuebles
                          .filter(
                            (p) =>
                              !materialBlancoSearch ||
                              (p.articulo ?? "")
                                .toLowerCase()
                                .includes(materialBlancoSearch.toLowerCase()) ||
                              (p.codart ?? "")
                                .toLowerCase()
                                .includes(materialBlancoSearch.toLowerCase()),
                          )
                          .slice(0, 60)
                          .map((p, i) => (
                            <div
                              key={p.id ?? p.codart ?? i}
                              style={{
                                padding: "9px 14px",
                                fontSize: 13,
                                cursor: "pointer",
                                background:
                                  form.materialBlanco === p.articulo
                                    ? "#e8f4fb"
                                    : "transparent",
                                borderBottom: "1px solid #f0f5fa",
                                display: "flex",
                                justifyContent: "space-between",
                                alignItems: "center",
                              }}
                              onMouseDown={() => {
                                const pu = parseFloat(
                                  p.precio_un ?? p.precio ?? 0,
                                );
                                setForm((prev) => ({
                                  ...prev,
                                  materialBlanco: p.articulo,
                                  materialBlancoPrecio: pu,
                                }));
                                setMaterialBlancoSearch("");
                                setMaterialBlancoDropdown(false);
                              }}
                            >
                              <span>
                                {p.codart ? (
                                  <span
                                    style={{
                                      color: "#4a8ab5",
                                      fontFamily: "monospace",
                                      marginRight: 6,
                                    }}
                                  >
                                    [{p.codart}]
                                  </span>
                                ) : null}
                                {p.articulo}
                              </span>
                              {p.precio != null && (
                                <span
                                  style={{
                                    color: "#2d7fc1",
                                    fontWeight: 700,
                                    fontSize: 12,
                                    marginLeft: 8,
                                  }}
                                >
                                  $
                                  {parseFloat(p.precio).toLocaleString("es-AR")}
                                </span>
                              )}
                            </div>
                          ))}
                        {insumosMuebles.filter(
                          (p) =>
                            !materialBlancoSearch ||
                            (p.articulo ?? "")
                              .toLowerCase()
                              .includes(materialBlancoSearch.toLowerCase()),
                        ).length === 0 && (
                          <div
                            style={{
                              padding: "12px 14px",
                              fontSize: 12,
                              color: "#b0c0d0",
                              fontStyle: "italic",
                            }}
                          >
                            Sin resultados
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Correderas */}
              <div className="field">
                <span className="label-text">
                  🔩 CORREDERAS
                  {form.corredera && (
                    <span
                      style={{
                        marginLeft: 8,
                        fontSize: "10px",
                        color: "#2d7fc1",
                        fontWeight: 600,
                      }}
                    >
                      {formatPeso(totalCorredera)}
                    </span>
                  )}
                </span>
                {cargandoInsumos ? (
                  <div
                    style={{
                      fontSize: "12px",
                      color: "#4a8ab5",
                      fontStyle: "italic",
                      padding: "10px 0",
                    }}
                  >
                    ⏳ Cargando...
                  </div>
                ) : (
                  <select
                    className="input"
                    style={{ cursor: "pointer" }}
                    value={form.corredera}
                    onChange={(e) => {
                      const sel = herrajes.find(
                        (p) => p.articulo === e.target.value,
                      );
                      setForm((prev) => ({
                        ...prev,
                        corredera: e.target.value,
                        correderaPrecio: sel ? parseFloat(sel.precio) || 0 : 0,
                      }));
                    }}
                  >
                    <option value="">— Sin correderas —</option>
                    {herrajes.map((p, i) => (
                      <option key={p.id ?? p.codart ?? i} value={p.articulo}>
                        {p.articulo}
                        {p.precio != null
                          ? ` — $${parseFloat(p.precio).toLocaleString("es-AR")}`
                          : ""}
                      </option>
                    ))}
                  </select>
                )}
                {form.corredera && (
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 10,
                      marginTop: 8,
                    }}
                  >
                    <span className="label-text" style={{ margin: 0 }}>
                      CANTIDAD
                    </span>
                    <input
                      className="input"
                      type="number"
                      min="1"
                      style={{ width: 80, textAlign: "center" }}
                      value={form.correderaCantidad}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          correderaCantidad: Math.max(
                            1,
                            Number(e.target.value),
                          ),
                        }))
                      }
                    />
                    <span style={{ fontSize: "12px", color: "#6a8aa0" }}>
                      × {formatPeso(form.correderaPrecio)} c/u
                    </span>
                  </div>
                )}
              </div>

              {/* Bisagras */}
              <div className="field">
                <span className="label-text">
                  🔧 BISAGRAS
                  {totalBisagra > 0 && (
                    <span
                      style={{
                        marginLeft: 8,
                        fontSize: "10px",
                        color: "#2d7fc1",
                        fontWeight: 600,
                      }}
                    >
                      {formatPeso(totalBisagra)}
                    </span>
                  )}
                </span>
                {cargandoInsumos ? (
                  <div
                    style={{
                      fontSize: "12px",
                      color: "#4a8ab5",
                      fontStyle: "italic",
                      padding: "10px 0",
                    }}
                  >
                    ⏳ Cargando...
                  </div>
                ) : (
                  <select
                    className="input"
                    style={{ cursor: "pointer" }}
                    value={form.bisagra}
                    onChange={(e) => {
                      const sel = bisagras.find(
                        (p) => p.articulo === e.target.value,
                      );
                      setForm((prev) => ({
                        ...prev,
                        bisagra: e.target.value,
                        bisagraPrecio: sel ? parseFloat(sel.precio) || 0 : 0,
                      }));
                    }}
                  >
                    <option value="">— Sin bisagras —</option>
                    {bisagras.map((p, i) => (
                      <option key={p.id ?? p.codart ?? i} value={p.articulo}>
                        {p.articulo}
                        {p.precio != null
                          ? ` — ${parseFloat(p.precio).toLocaleString("es-AR")}`
                          : ""}
                      </option>
                    ))}
                  </select>
                )}
                {form.bisagra && (
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 10,
                      marginTop: 8,
                    }}
                  >
                    <span className="label-text" style={{ margin: 0 }}>
                      CANTIDAD
                    </span>
                    <input
                      className="input"
                      type="number"
                      min="1"
                      style={{ width: 80, textAlign: "center" }}
                      value={form.bisagraCantidad}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          bisagraCantidad: Math.max(1, Number(e.target.value)),
                        }))
                      }
                    />
                    <span style={{ fontSize: "12px", color: "#6a8aa0" }}>
                      × {formatPeso(form.bisagraPrecio)} c/u
                    </span>
                  </div>
                )}
              </div>

              {/* Estantes: cantidad que usan las fórmulas (variable "estantes") */}
              <div className="field">
                <span className="label-text">📚 ESTANTES</span>
                <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 6 }}>
                  <button
                    type="button"
                    className="input"
                    style={{ width: 40, cursor: "pointer", textAlign: "center" }}
                    onClick={() => setForm((prev) => ({ ...prev, estantes: Math.max(0, (Number(prev.estantes) || 0) - 1) }))}
                  >
                    −
                  </button>
                  <input
                    className="input"
                    type="number"
                    min="0"
                    style={{ width: 80, textAlign: "center" }}
                    value={form.estantes}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        estantes: e.target.value === "" ? "" : Math.max(0, Math.round(Number(e.target.value))),
                      }))
                    }
                  />
                  <button
                    type="button"
                    className="input"
                    style={{ width: 40, cursor: "pointer", textAlign: "center" }}
                    onClick={() => setForm((prev) => ({ ...prev, estantes: (Number(prev.estantes) || 0) + 1 }))}
                  >
                    +
                  </button>
                  <span style={{ fontSize: "12px", color: "#6a8aa0" }}>
                    en las fórmulas: <b>estantes</b>
                  </span>
                </div>
              </div>

              {/* Laterales y Base */}
              <div className="field">
                <span className="label-text">🎨 LATERALES Y BASE</span>
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                    marginTop: 6,
                  }}
                >
                  {[
                    { label: "LATERAL DERECHO", key: "lateralDer" },
                    { label: "LATERAL IZQUIERDO", key: "lateralIzq" },
                    { label: "BASE", key: "base" },
                    { label: "TECHO", key: "techo" },
                  ].map(({ label, key }) => (
                    <div
                      key={key}
                      style={{ display: "flex", alignItems: "center", gap: 10 }}
                    >
                      <span
                        style={{
                          fontSize: "11px",
                          color: "#6a8aa0",
                          width: 140,
                          flexShrink: 0,
                        }}
                      >
                        {label}
                      </span>
                      <select
                        className="input"
                        style={{ cursor: "pointer", flex: 1 }}
                        value={form[key]}
                        onChange={(e) =>
                          setForm((prev) => ({
                            ...prev,
                            [key]: e.target.value,
                          }))
                        }
                      >
                        <option value="COLOR">COLOR</option>
                        <option value="BLANCO">BLANCO</option>
                        <option value="SIN">SIN</option>
                      </select>
                    </div>
                  ))}
                </div>
              </div>

              {/* Cantidad */}
              <div className="field">
                <span className="label-text">CANTIDAD</span>
                <input
                  className="input"
                  type="number"
                  min="1"
                  value={form.cantidad}
                  onChange={(e) =>
                    setForm({ ...form, cantidad: Number(e.target.value) })
                  }
                />
              </div>

              {/* Dimensiones */}
              <div className="row">
                <div className="field">
                  <span className="label-text">ANCHO (CM)</span>
                  <input
                    className="input"
                    type="number"
                    value={form.ancho}
                    onChange={(e) =>
                      setForm({ ...form, ancho: Number(e.target.value) })
                    }
                  />
                </div>
                <div className="field">
                  <span className="label-text">ALTO (CM)</span>
                  <input
                    className="input"
                    type="number"
                    value={form.alto}
                    onChange={(e) =>
                      setForm({ ...form, alto: Number(e.target.value) })
                    }
                  />
                </div>
                <div className="field">
                  <span className="label-text">PROF. (CM)</span>
                  <input
                    className="input"
                    type="number"
                    value={form.profundo}
                    onChange={(e) =>
                      setForm({ ...form, profundo: Number(e.target.value) })
                    }
                  />
                </div>
              </div>

              {/* ── Artículos asociados al modelo (tabla asociaciones) ── */}
              {modelo?.codart && (
                <div
                  style={{
                    background: "#f4f8fb",
                    borderRadius: 10,
                    padding: "14px 16px",
                    marginBottom: 20,
                    border: "1px solid #e0eaf2",
                  }}
                >
                  {/* Header */}
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      background: "#0f2944",
                      borderRadius: 7,
                      padding: "9px 14px",
                      marginBottom: 12,
                    }}
                  >
                    <span
                      style={{
                        fontFamily: "'Rajdhani',sans-serif",
                        fontWeight: 700,
                        fontSize: 13,
                        letterSpacing: "0.12em",
                        textTransform: "uppercase",
                        color: "#fff",
                      }}
                    >
                      🔗 Artículos asociados
                    </span>
                    {cargandoAsociados && (
                      <span
                        style={{
                          fontSize: "11px",
                          color: "#7ab2d4",
                          fontStyle: "italic",
                        }}
                      >
                        ⏳ Calculando...
                      </span>
                    )}
                    {!cargandoAsociados && asociados.length > 0 && (
                      <span
                        style={{
                          fontFamily: "'Rajdhani',sans-serif",
                          fontSize: 11,
                          color: "#7ab2d4",
                          letterSpacing: "0.08em",
                        }}
                      >
                        {asociados.length} ítem
                        {asociados.length !== 1 ? "s" : ""}
                      </span>
                    )}
                  </div>

                  {/* Sin datos */}
                  {!cargandoAsociados && asociados.length === 0 && (
                    <p
                      style={{
                        fontSize: "12px",
                        color: "#8aabb8",
                        fontStyle: "italic",
                        padding: "6px 2px",
                      }}
                    >
                      Sin artículos asociados para este modelo (cargalo en Asociaciones).
                    </p>
                  )}

                  {/* Filas de artículos asociados */}
                  {asociados.map((a, i) => {
                    const tieneParciales =
                      a.parciales && Object.keys(a.parciales).length > 0;
                    const expandido = parcialesExpandidos[a.slot];
                    return (
                      <div
                        key={a.slot ?? i}
                        style={{
                          background: "#fff",
                          borderRadius: 7,
                          border: "1px solid #e0eaf2",
                          marginBottom: 7,
                          padding: "10px 12px",
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 8,
                            cursor: tieneParciales ? "pointer" : "default",
                          }}
                          onClick={() =>
                            tieneParciales &&
                            setParcialesExpandidos((p) => ({
                              ...p,
                              [a.slot]: !p[a.slot],
                            }))
                          }
                        >
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div
                              style={{
                                fontWeight: 700,
                                fontSize: 13,
                                color: "#0f2944",
                                overflowWrap: "anywhere",
                              }}
                            >
                              {tieneParciales && (
                                <span style={{ marginRight: 5, color: "#2d7fc1", fontSize: 11 }}>
                                  {expandido ? "▾" : "▸"}
                                </span>
                              )}
                              {a.art}
                            </div>
                            <div
                              style={{
                                fontSize: "10px",
                                color: "#6a8aa0",
                                fontFamily: "monospace",
                                marginTop: 2,
                              }}
                            >
                              {a.cod}
                              {a.codform ? (
                                <span style={{ marginLeft: 6, background: "#fef3c7", color: "#92400e", borderRadius: 3, padding: "1px 5px", fontWeight: 700 }}>
                                  {a.codform}
                                </span>
                              ) : a.precio > 0 ? (
                                <span
                                  style={{ marginLeft: 6, background: "#eff4ff", color: "#2563eb", borderRadius: 3, padding: "1px 5px", fontWeight: 700 }}
                                  title="Sin fórmula: precio × cantidad"
                                >
                                  directo × {a.cant ?? 1}
                                </span>
                              ) : null}
                              {Number(a.margen) !== 1 && (
                                <span style={{ marginLeft: 6, color: "#059669", fontWeight: 700 }}>
                                  × {a.margen}
                                </span>
                              )}
                            </div>
                            {a.error && (
                              <div style={{ fontSize: 11, color: "#c0392b", fontStyle: "italic", marginTop: 2 }}>
                                ⚠️ {a.error}
                              </div>
                            )}
                          </div>
                          <div
                            style={{
                              fontFamily: "'Rajdhani',sans-serif",
                              fontWeight: 700,
                              fontSize: 16,
                              color: a.resultado > 0 ? "#0f2944" : "#b0c8d8",
                              minWidth: 100,
                              textAlign: "right",
                              flexShrink: 0,
                            }}
                          >
                            {a.resultado > 0 ? formatPeso(a.resultado) : "—"}
                          </div>
                        </div>
                        {tieneParciales && expandido && (
                          <div style={{ marginTop: 7, padding: "4px 8px", background: "#eaf3fb", border: "1px solid #b8d6ef", borderRadius: 5 }}>
                            {Object.entries(a.parciales).map(([nombre, valor]) => (
                              <div key={nombre} style={{ display: "flex", justifyContent: "space-between", fontSize: 11, fontFamily: "monospace", padding: "2px 0" }}>
                                <span style={{ color: "#4a8ab5" }}>{nombre}</span>
                                <span style={{ fontWeight: 600 }}>
                                  {typeof valor === "number" ? formatPeso(Math.round(valor)) : String(valor)}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {/* Margen + Subtotal — justo debajo del último artículo */}
                  {asociados.length > 0 && (
                    <div
                      style={{
                        marginTop: 8,
                        padding: "10px 14px",
                        background: "#f0f7f0",
                        border: "1px solid #b8dfc8",
                        borderRadius: 7,
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          marginBottom: 6,
                        }}
                      >
                        <span
                          style={{
                            fontFamily: "'Rajdhani',sans-serif",
                            fontWeight: 700,
                            fontSize: 11,
                            letterSpacing: "0.14em",
                            color: "#16a34a",
                            textTransform: "uppercase",
                          }}
                        >
                          📈 MARGEN (%)
                        </span>
                        {margenBD !== null && (
                          <span
                            style={{
                              fontSize: "10px",
                              fontWeight: 600,
                              background:
                                Number(form.margen) !== margenBD
                                  ? "#fff3cd"
                                  : "#eaf3fb",
                              color:
                                Number(form.margen) !== margenBD
                                  ? "#856404"
                                  : "#2d7fc1",
                              border: `1px solid ${Number(form.margen) !== margenBD ? "#ffc107" : "#b8d6ef"}`,
                              borderRadius: "4px",
                              padding: "1px 7px",
                              cursor:
                                Number(form.margen) !== margenBD
                                  ? "pointer"
                                  : "default",
                            }}
                            onClick={() =>
                              Number(form.margen) !== margenBD &&
                              setForm((p) => ({ ...p, margen: margenBD }))
                            }
                            title={
                              Number(form.margen) !== margenBD
                                ? `Restaurar BD (${margenBD}%)`
                                : "Valor de BD"
                            }
                          >
                            {Number(form.margen) !== margenBD
                              ? `⚠️ BD: ${margenBD}% — restaurar`
                              : `📊 BD: ${margenBD}%`}
                          </span>
                        )}
                      </div>
                      <input
                        className="input"
                        type="number"
                        min="0"
                        step="0.5"
                        value={form.margen}
                        onChange={(e) =>
                          setForm({ ...form, margen: Number(e.target.value) })
                        }
                        style={{ marginBottom: 10 }}
                      />
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          marginTop: 4,
                          padding: "8px 12px",
                          background: "linear-gradient(90deg,#1a3a5c,#0f2944)",
                          borderRadius: 5,
                        }}
                      >
                        <span
                          style={{
                            fontFamily: "'Rajdhani',sans-serif",
                            fontWeight: 700,
                            fontSize: 11,
                            letterSpacing: "0.14em",
                            color: "#7ab2d4",
                            textTransform: "uppercase",
                          }}
                        >
                          Subtotal
                        </span>
                        <span
                          style={{
                            fontFamily: "'Rajdhani',sans-serif",
                            fontWeight: 700,
                            fontSize: 20,
                            color: "#60b4f0",
                          }}
                        >
                          {formatPeso(baseMargen + totalMargen)}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Colocación */}
              <div className="field">
                <span
                  className="label-text"
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                  }}
                >
                  <span>COLOCACIÓN ($)</span>
                  {colocacionBD !== null && (
                    <span
                      style={{
                        fontSize: "10px",
                        fontWeight: 600,
                        background:
                          Number(form.colocacion) !== colocacionBD
                            ? "#fff3cd"
                            : "#eaf3fb",
                        color:
                          Number(form.colocacion) !== colocacionBD
                            ? "#856404"
                            : "#2d7fc1",
                        border: `1px solid ${Number(form.colocacion) !== colocacionBD ? "#ffc107" : "#b8d6ef"}`,
                        borderRadius: "4px",
                        padding: "1px 7px",
                        cursor:
                          Number(form.colocacion) !== colocacionBD
                            ? "pointer"
                            : "default",
                      }}
                      onClick={() =>
                        Number(form.colocacion) !== colocacionBD &&
                        setForm((p) => ({ ...p, colocacion: colocacionBD }))
                      }
                      title={
                        Number(form.colocacion) !== colocacionBD
                          ? `Restaurar BD ($${colocacionBD})`
                          : "Valor de BD"
                      }
                    >
                      {Number(form.colocacion) !== colocacionBD
                        ? `⚠️ BD: $${colocacionBD} — restaurar`
                        : `📊 BD: $${colocacionBD}`}
                    </span>
                  )}
                </span>
                <input
                  className="input"
                  type="number"
                  min="0"
                  value={form.colocacion}
                  onChange={(e) =>
                    setForm({ ...form, colocacion: Number(e.target.value) })
                  }
                />
              </div>

              {/* Breakdown */}
              <div className="breakdown">
                {calculando && (
                  <div
                    style={{
                      padding: "8px 16px",
                      fontSize: "12px",
                      color: "#4a8ab5",
                      fontStyle: "italic",
                      borderBottom: "1px solid #e0eaf2",
                    }}
                  >
                    ⏳ Recalculando...
                  </div>
                )}
                {totalCorredera > 0 && (
                  <div className="breakdown-row" style={{ color: "#d97706" }}>
                    <span>
                      🔩 {form.corredera} × {form.correderaCantidad}
                    </span>
                    <span>{formatPeso(totalCorredera)}</span>
                  </div>
                )}
                <div className="breakdown-row" style={{ fontWeight: 600 }}>
                  <span>Subtotal</span>
                  <span>{formatPeso(baseMargen + totalMargen)}</span>
                </div>
                {Number(form.colocacion) > 0 && (
                  <div
                    className="breakdown-row"
                    style={{ borderTop: "1px solid #e0eaf3", paddingTop: 6 }}
                  >
                    <span>Colocación</span>
                    <span>{formatPeso(form.colocacion)}</span>
                  </div>
                )}
                <div className="total-row">
                  <span className="total-label">TOTAL</span>
                  <span className="total-value">{formatPeso(total)}</span>
                </div>
              </div>

              {/* Acciones */}
              <div className="actions">
                <button className="btn btn-cancel" onClick={onVolver}>
                  Cancelar
                </button>
                {errorCalc && (
                  <p
                    style={{
                      color: "#dc2626",
                      fontSize: "12px",
                      width: "100%",
                      textAlign: "right",
                      marginBottom: 4,
                    }}
                  >
                    ⚠️ {errorCalc}
                  </p>
                )}
                {guardadoOk && (
                  <p
                    style={{
                      color: "#16a34a",
                      fontSize: "12px",
                      width: "100%",
                      textAlign: "right",
                      marginBottom: 4,
                    }}
                  >
                    ✅ Presupuesto guardado correctamente
                  </p>
                )}
                <button
                  className="btn btn-save"
                  onClick={handleGuardar}
                  disabled={guardando}
                >
                  {guardando ? "⏳ Guardando..." : "💾 Guardar"}
                </button>
                <button className="btn btn-pdf" onClick={handlePDF}>
                  📄 PDF
                </button>
                <button
                  className="btn btn-print"
                  onClick={() => window.print()}
                >
                  🖨️ Imprimir
                </button>
              </div>
            </div>
          </div>

          {/* Panel foto del modelo */}
          <div className="foto-panel">
            <div className="foto-panel-title">🗄️ Modelo seleccionado</div>
            {modelo?.foto && modelo.foto !== "null" ? (
              <img
                className="foto-panel-img"
                src={modelo.foto}
                alt={modelo.nombre}
              />
            ) : (
              <div className="foto-panel-empty">
                <span style={{ fontSize: 48 }}>🗄️</span>
                <small style={{ marginTop: 8 }}>
                  {modelo?.custom ? "Personalizado" : "Sin imagen"}
                </small>
              </div>
            )}
            {modelo && (
              <div style={{ width: "100%", marginTop: 16 }}>
                <div className="foto-info-row">
                  <span className="foto-info-label">Modelo</span>
                  <span className="foto-info-value">
                    {modelo.nombre ?? "Personalizado"}
                  </span>
                </div>
                {modelo.codtipdes && (
                  <div className="foto-info-row">
                    <span className="foto-info-label">Código</span>
                    <span className="foto-info-value">{modelo.codtipdes}</span>
                  </div>
                )}
                {modelo.descripcion && (
                  <div className="foto-info-row">
                    <span className="foto-info-label">Descripción</span>
                    <span className="foto-info-value" style={{ fontSize: 11 }}>
                      {modelo.descripcion}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>
        </main>
      </div>
    </>
  );
}
