/**
 * ============================================================
 * Sistema de Gestión de Comprobantes Web
 * Perla Negra SRL
 * ============================================================
 */

import {
  API_URL,
  STORAGE_KEY_RECENT_DNI,
  STORAGE_KEY_CACHE,
  MESES,
  state,
  normalizarDni,
  dniEsConsultable,
  formatearDni,
  normalizarTexto,
  normalizarMonto,
  formatBytes,
  parseMonto,
  formatearMoneda,
  formatoTituloMes,
  formatearFecha,
  fechaHoyIso,
  enlaceSeguro,
  escaparHtml,
  escaparAtributo,
  traducirErrorConsulta
} from "./js/state.js?v=20261201_02";

import {
  consultarApi,
  getApiBaseUrl,
  fetchConfig,
  fetchVerificarCliente,
  fetchCampanas,
  fetchEscanearCampana,
  fetchUltimoEscaneo,
  fetchGenerarExcel,
  postActualizarDestinatario,
  postSubirComprobante
} from "./js/api-client.js?v=20261219_01";

const STORAGE_KEY_CARGAR_CAMPANA = "comprobantes_v2_cargar_campana";
const STORAGE_KEY_CARGAR_CACHE = "comprobantes_v2_cargar_cache";

import { setupManualModule } from "./js/manual-module.js?v=20261201_02";

/* Elementos del DOM */
const dom = {
  // Tabs
  navBtns: document.querySelectorAll(".nav__btn"),
  views: document.querySelectorAll(".view-panel"),

  // Vista 1: Consulta de Comprobantes
  formConsulta: document.getElementById("form-consulta"),
  inputDniConsulta: document.getElementById("input-dni-consulta"),
  btnConsultarBajar: document.getElementById("btn-consultar-bajar"),
  btnClearDni: document.getElementById("btn-clear-dni"),
  estadoConsulta: document.getElementById("estado-consulta"),
  quickDniContainer: document.getElementById("quick-dni-container"),
  quickTagsList: document.getElementById("quick-tags-list"),

  // Resultados Consulta
  contenedorResultados: document.getElementById("contenedor-resultados"),
  resultadoNombreCliente: document.getElementById("resultado-nombre-cliente"),
  resultadoDniCliente: document.getElementById("resultado-dni-cliente"),
  statTotalComprobantes: document.getElementById("stat-total-comprobantes"),
  statMontoTotal: document.getElementById("stat-monto-total"),
  statCampanasActivas: document.getElementById("stat-campanas-activas"),
  statMesesActivos: document.getElementById("stat-meses-activos"),
  btnExportarExcel: document.getElementById("btn-exportar-excel"),
  btnExportarJson: document.getElementById("btn-exportar-json"),
  filtroTexto: document.getElementById("filtro-texto-resultados"),
  filtroCampanaResultados: document.getElementById("filtro-campana-resultados"),
  quickCampanasBar: document.getElementById("quick-campanas-bar"),
  btnVistaAgrupada: document.getElementById("btn-vista-agrupada"),
  btnVistaTabla: document.getElementById("btn-vista-tabla"),
  vistaMesesContainer: document.getElementById("vista-meses-container"),
  vistaTablaContainer: document.getElementById("vista-tabla-container"),
  tablaBody: document.getElementById("tabla-comprobantes-body"),

  // Vista 2: Carga Automática por Campaña (Google Drive)
  driveBasePathDisplay: document.getElementById("drive-base-path-display"),
  inputCampanaCode: document.getElementById("input-campana-code"),
  btnEscanearCampana: document.getElementById("btn-escanear-campana"),
  campanasTagsList: document.getElementById("campanas-tags-list"),
  estadoEscanearCampana: document.getElementById("estado-escanear-campana"),

  // Resultados de Campaña
  contenedorResultadoCampana: document.getElementById("contenedor-resultado-campana"),
  resumenCampanaCodigo: document.getElementById("resumen-campana-codigo"),
  resumenCampanaCarpeta: document.getElementById("resumen-campana-carpeta"),
  statCampanaTotal: document.getElementById("stat-campana-total"),
  statCampanaSubidos: document.getElementById("stat-campana-subidos"),
  statCampanaFaltantes: document.getElementById("stat-campana-faltantes"),
  btnSubirTodo: document.getElementById("btn-subir-todo"),
  labelSubirTodo: document.getElementById("label-subir-todo"),
  btnSubirFaltantes: document.getElementById("btn-subir-faltantes"),
  labelSubirSeleccionados: document.getElementById("label-subir-seleccionados"),
  btnForzarSubida: document.getElementById("btn-forzar-subida"),
  labelForzarSubida: document.getElementById("label-forzar-subida"),
  btnGenerarExcelCampana: document.getElementById("btn-generar-excel-campana"),

  // Barra de progreso de subida
  progresoSubidaCard: document.getElementById("progreso-subida-card"),
  progresoTitulo: document.getElementById("progreso-titulo"),
  progresoPorcentaje: document.getElementById("progreso-porcentaje"),
  barraProgresoEnvio: document.getElementById("barra-progreso-envio"),
  progresoArchivoActual: document.getElementById("progreso-archivo-actual"),

  // Filtros, Lotes, Ordenamiento y Casilla Selección
  checkMarcarTodos: document.getElementById("check-marcar-todos"),
  filtroArchivosCampana: document.getElementById("filtro-archivos-campana"),
  filtroTabTodos: document.getElementById("filtro-tab-todos"),
  filtroTabFaltantes: document.getElementById("filtro-tab-faltantes"),
  filtroTabSubidos: document.getElementById("filtro-tab-subidos"),
  countBadgeTodos: document.getElementById("count-badge-todos"),
  countBadgeFaltantes: document.getElementById("count-badge-faltantes"),
  countBadgeSubidos: document.getElementById("count-badge-subidos"),

  // Filtros de Destinatario (PARA: Empresa vs No Empresa)
  destFilterToolbar: document.getElementById("dest-filter-toolbar"),
  filtroDestTodos: document.getElementById("filtro-dest-todos"),
  filtroDestEmpresa: document.getElementById("filtro-dest-empresa"),
  filtroDestNoEmpresa: document.getElementById("filtro-dest-no-empresa"),
  countDestTodos: document.getElementById("count-dest-todos"),
  countDestEmpresa: document.getElementById("count-dest-empresa"),
  countDestNoEmpresa: document.getElementById("count-dest-no-empresa"),

  tablaArchivosCampanaBody: document.getElementById("tabla-archivos-campana-body"),

  // Lotes Bar
  lotesBar: document.getElementById("lotes-bar"),
  lotesPillsList: document.getElementById("lotes-pills-list"),
  btnSeleccionar10: document.getElementById("btn-seleccionar-10"),

  // Cabeceras ordenables
  thSortNombre: document.getElementById("th-sort-nombre"),
  thSortLider: document.getElementById("th-sort-lider"),
  btnSortCliente: document.getElementById("btn-sort-cliente"),
  btnSortMonto: document.getElementById("btn-sort-monto"),
  sortIndNombre: document.getElementById("sort-ind-nombre"),
  sortIndLider: document.getElementById("sort-ind-lider"),
  sortIndCliente: document.getElementById("sort-ind-cliente"),
  sortIndMonto: document.getElementById("sort-ind-monto"),

  // Usuario configurado para subidas (.env)
  navUserNombre: document.getElementById("nav-user-nombre"),
  navUserDniVal: document.getElementById("nav-user-dni-val"),
  userSubidaNombre: document.getElementById("user-subida-nombre"),
  userSubidaDniBadge: document.getElementById("user-subida-dni-badge"),
  userSubidaDniText: document.getElementById("user-subida-dni-text"),
  resumenUsuarioNombre: document.getElementById("resumen-usuario-nombre"),
  resumenUsuarioDni: document.getElementById("resumen-usuario-dni")
};

/* -------------------------------------------------------------
   INICIALIZACIÓN
   ------------------------------------------------------------- */
document.addEventListener("DOMContentLoaded", () => {
  const activarTabPorHash = () => {
    const h = (window.location.hash || "").toLowerCase();
    const map = {
      "#registrar": "seccion-registrar",
      "#cargar": "seccion-cargar",
      "#ver": "seccion-consultar"
    };
    const targetId = map[h];
    if (targetId) {
      switchView(targetId);
    }
  };
  activarTabPorHash();
  window.addEventListener("hashchange", activarTabPorHash);

  setupNavigation();
  setupLoginModal();
  setupManualModule();
  setupConsultaModule();
  setupCampanaModule();
  renderRecentDnis();
});

/* -------------------------------------------------------------
   1. NAVEGACIÓN ENTRE SECCIONES
   ------------------------------------------------------------- */
function setupNavigation() {
  dom.navBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const targetId = btn.getAttribute("data-target");
      switchView(targetId);
    });
  });
}

function switchView(targetId) {
  state.activeView = targetId;

  const navBtns = document.querySelectorAll(".nav__btn");
  navBtns.forEach((btn) => {
    btn.classList.toggle("is-active", btn.getAttribute("data-target") === targetId);
  });

  const views = document.querySelectorAll(".view-panel");
  views.forEach((view) => {
    const isActive = view.id === targetId;
    view.classList.toggle("is-active", isActive);
    view.style.display = isActive ? "block" : "none";
  });

  const titleEl = document.querySelector(".header__title");
  if (titleEl) {
    const mapTitles = {
      "seccion-registrar": "Comprobantes / Registrar",
      "seccion-cargar": "Comprobantes / Cargar",
      "seccion-consultar": "Comprobantes / Ver"
    };
    titleEl.textContent = mapTitles[targetId] || "Comprobantes";
  }

  window.scrollTo({ top: 0, behavior: "smooth" });
}
window.switchView = switchView;

/* -------------------------------------------------------------
   2. MÓDULO DE CONSULTA Y VISUALIZACIÓN DE COMPROBANTES
   ------------------------------------------------------------- */
function guardarCacheConsultaAcreditados(dni, clientName, comprobantes) {
  if (!dni || !Array.isArray(comprobantes)) return;
  try {
    localStorage.setItem(
      STORAGE_KEY_CACHE,
      JSON.stringify({
        dni: String(dni),
        clientName: String(clientName || "Cliente Registrado").trim(),
        savedAt: Date.now(),
        comprobantes
      })
    );
  } catch (err) {
    console.warn("No se pudo guardar el caché de comprobantes acreditados en localStorage:", err);
  }
}

function restaurarUltimaConsultaLocal() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_CACHE);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.dni || !Array.isArray(parsed.comprobantes)) {
      return false;
    }

    const dni = String(parsed.dni);
    const clientName = String(parsed.clientName || "Cliente Registrado").trim();
    const comprobantes = parsed.comprobantes;

    comprobantes.forEach((item) => {
      if (!item._campana) item._campana = extraerCampanaDeItem(item);
      if (typeof item._lider !== "string") item._lider = item.lider || "";
    });

    state.currentDni = dni;
    state.clientName = clientName;
    state.comprobantes = comprobantes;

    if (dom.inputDniConsulta) {
      dom.inputDniConsulta.value = dni;
      if (dom.btnClearDni) dom.btnClearDni.hidden = false;
      if (dom.btnConsultarBajar) dom.btnConsultarBajar.disabled = !dniEsConsultable(normalizarDni(dni));
    }

    actualizarSelectorCampanas(state.comprobantes);

    if (state.comprobantes.length === 0) {
      return false;
    }

    renderResultados(state.clientName, dni, state.comprobantes);

    let fechaTxt = "";
    if (parsed.savedAt) {
      const d = new Date(parsed.savedAt);
      if (!Number.isNaN(d.getTime())) {
        const dd = String(d.getDate()).padStart(2, "0");
        const mm = String(d.getMonth() + 1).padStart(2, "0");
        const hh = String(d.getHours()).padStart(2, "0");
        const mi = String(d.getMinutes()).padStart(2, "0");
        fechaTxt = ` (${dd}/${mm} ${hh}:${mi})`;
      }
    }
    mostrarAlertaConsulta(
      `Mostrando últimos datos guardados${fechaTxt}: ${state.comprobantes.length} comprobante(s) de ${state.clientName}. Presioná "Consultar Comprobantes" para actualizar.`,
      "info"
    );
    return true;
  } catch (err) {
    console.warn("No se pudo restaurar la última consulta de acreditados desde localStorage:", err);
    return false;
  }
}

function setupConsultaModule() {
  // Restaurar inmediatamente la última consulta guardada para evitar pantalla vacía
  restaurarUltimaConsultaLocal();

  dom.inputDniConsulta.addEventListener("input", () => {
    const raw = dom.inputDniConsulta.value;
    dom.btnClearDni.hidden = !raw;
    dom.btnConsultarBajar.disabled = !dniEsConsultable(normalizarDni(raw));
  });

  dom.btnClearDni.addEventListener("click", () => {
    dom.inputDniConsulta.value = "";
    dom.btnClearDni.hidden = true;
    dom.btnConsultarBajar.disabled = true;
    dom.inputDniConsulta.focus();
  });

  dom.formConsulta.addEventListener("submit", async (e) => {
    e.preventDefault();
    const dni = normalizarDni(dom.inputDniConsulta.value);
    if (!dniEsConsultable(dni)) {
      mostrarAlertaConsulta("Por favor, ingresá un DNI válido (entre 6 y 11 dígitos numéricos).", "error");
      return;
    }

    await ejecutarConsultaComprobantes(dni);
  });

  dom.btnExportarExcel.addEventListener("click", exportarAExcel);
  dom.btnExportarJson.addEventListener("click", exportarAJson);

  dom.filtroTexto.addEventListener("input", () => {
    filtrarYRenderizarResultados();
  });

  if (dom.filtroCampanaResultados) {
    if (window.PncaMultiSelect) {
      window.PncaMultiSelect.enhance(dom.filtroCampanaResultados, { labelAll: "Todas las campañas" });
    }
    dom.filtroCampanaResultados.addEventListener("change", () => {
      const sel = window.PncaMultiSelect ? window.PncaMultiSelect.getSelected(dom.filtroCampanaResultados) : [];
      state.filtroCampanaResultados = sel.length ? sel.join(",") : "todas";
      filtrarYRenderizarResultados();
    });
  }

  dom.btnVistaAgrupada.addEventListener("click", () => {
    state.displayMode = "meses";
    dom.btnVistaAgrupada.classList.add("is-active");
    dom.btnVistaTabla.classList.remove("is-active");
    dom.vistaMesesContainer.hidden = false;
    dom.vistaTablaContainer.hidden = true;
  });

  dom.btnVistaTabla.addEventListener("click", () => {
    state.displayMode = "tabla";
    dom.btnVistaTabla.classList.add("is-active");
    dom.btnVistaAgrupada.classList.remove("is-active");
    dom.vistaMesesContainer.hidden = true;
    dom.vistaTablaContainer.hidden = false;
  });
}

async function ejecutarConsultaComprobantes(dni) {
  if (state.isConsulting) return;
  state.isConsulting = true;
  setBotonConsultarCargando(true);
  mostrarAlertaConsulta("Conectando con la base de Perla Negra para obtener comprobantes...", "info");
  dom.contenedorResultados.hidden = true;

  try {
    const respuesta = await consultarApi({
      accion: "consultarComprobantes",
      dni: dni
    });

    if (!respuesta || respuesta.ok !== true) {
      const msg = traducirErrorConsulta(respuesta);
      mostrarAlertaConsulta(msg, "error");
      return;
    }

    state.currentDni = dni;
    state.clientName = String(respuesta.cliente || "Cliente Registrado").trim();
    state.comprobantes = Array.isArray(respuesta.comprobantes) ? respuesta.comprobantes : [];

    // Pre-procesar extracción de campaña en cada comprobante y resolver Líder desde BD local
    state.comprobantes.forEach((item) => {
      item._campana = extraerCampanaDeItem(item);
      item._lider = item.lider || "";
    });

    try {
      const nombresArch = state.comprobantes.map((i) => i.nombreArchivo).filter(Boolean);
      if (nombresArch.length) {
        const resLid = await fetch(`${getApiBaseUrl()}/api/comprobantes/resolver-lideres`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ archivos: nombresArch })
        });
        if (resLid.ok) {
          const dataLid = await resLid.json();
          if (dataLid && dataLid.ok && dataLid.lideres) {
            state.comprobantes.forEach((item) => {
              if (!item._lider && item.nombreArchivo && dataLid.lideres[item.nombreArchivo]) {
                item._lider = dataLid.lideres[item.nombreArchivo];
              }
            });
          }
        }
      }
    } catch (_) {}

    actualizarSelectorCampanas(state.comprobantes);

    guardarDniReciente(dni, state.clientName);
    renderRecentDnis();
    guardarCacheConsultaAcreditados(dni, state.clientName, state.comprobantes);

    if (state.comprobantes.length === 0) {
      mostrarAlertaConsulta(`Cliente "${state.clientName}" encontrado, pero aún no tiene comprobantes registrados.`, "info");
      return;
    }

    renderResultados(state.clientName, dni, state.comprobantes);
    mostrarAlertaConsulta(`Listado cargado: se encontraron ${state.comprobantes.length} comprobante(s) de ${state.clientName}.`, "success");

  } catch (error) {
    console.error("Error al consultar comprobantes:", error);
    mostrarAlertaConsulta("No pudimos conectar con el servidor de comprobantes. Verificá tu conexión a internet o intentá nuevamente.", "error");
  } finally {
    state.isConsulting = false;
    setBotonConsultarCargando(false);
  }
}

function renderResultados(nombre, dni, comprobantes) {
  dom.resultadoNombreCliente.textContent = nombre;
  dom.resultadoDniCliente.textContent = formatearDni(dni);
  dom.statTotalComprobantes.textContent = comprobantes.length;
  if (dom.statCampanasActivas) {
    dom.statCampanasActivas.textContent = state.campanasDetectadas.length;
  }

  let totalCentavos = 0;
  const mesesSet = new Set();

  comprobantes.forEach((item) => {
    if (item.fecha) mesesSet.add(item.fecha.slice(0, 7));
    const montoNum = parseMonto(item.monto);
    totalCentavos += montoNum;
  });

  dom.statMontoTotal.textContent = totalCentavos > 0 ? formatearMoneda(totalCentavos) : "$ —";
  dom.statMesesActivos.textContent = mesesSet.size || 1;

  dom.contenedorResultados.hidden = false;
  filtrarYRenderizarResultados();
}

function filtrarYRenderizarResultados() {
  const query = normalizarTexto(dom.filtroTexto.value);
  const selCamps = (window.PncaMultiSelect && dom.filtroCampanaResultados)
    ? window.PncaMultiSelect.getSelected(dom.filtroCampanaResultados)
    : (state.filtroCampanaResultados && state.filtroCampanaResultados !== "todas" ? [state.filtroCampanaResultados] : []);
  const campFiltro = selCamps.length ? selCamps.join(",") : "todas";

  const filtrados = state.comprobantes.filter((item) => {
    // 1. Filtro por Campaña (multi-selección)
    if (selCamps.length > 0) {
      const okCamp = selCamps.some((cf) => {
        if (cf === "sin_campana") return !item._campana;
        return item._campana === cf;
      });
      if (!okCamp) return false;
    }

    // 2. Filtro por Texto libre (archivo, campaña, líder, tipo, fecha, monto)
    if (!query) return true;
    const texto = normalizarTexto(`${item.nombreArchivo || ""} ${item._campana || ""} ${item._lider || ""} ${item.tipo || ""} ${item.fecha || ""} ${item.monto || ""}`);
    return texto.includes(query);
  });

  state.comprobantesFiltrados = filtrados;

  // Actualizar estadísticas dinámicas según filtros activos
  let totalCentavos = 0;
  const mesesSet = new Set();
  filtrados.forEach((item) => {
    if (item.fecha) mesesSet.add(item.fecha.slice(0, 7));
    totalCentavos += parseMonto(item.monto);
  });

  if (campFiltro !== "todas" || query) {
    dom.statTotalComprobantes.textContent = `${filtrados.length} / ${state.comprobantes.length}`;
  } else {
    dom.statTotalComprobantes.textContent = state.comprobantes.length;
  }
  dom.statMontoTotal.textContent = totalCentavos > 0 ? formatearMoneda(totalCentavos) : "$ —";
  dom.statMesesActivos.textContent = mesesSet.size || (filtrados.length ? 1 : 0);

  renderVistaMeses(filtrados);
  renderVistaTabla(filtrados);
}

function renderVistaMeses(comprobantes) {
  if (!comprobantes.length) {
    dom.vistaMesesContainer.innerHTML = `
      <div class="panel-card" style="text-align: center; color: var(--gris-medio);">
        No se encontraron comprobantes que coincidan con la búsqueda.
      </div>
    `;
    return;
  }

  const grupos = {};
  comprobantes.forEach((item) => {
    const clave = item.fecha && /^\d{4}-\d{2}-\d{2}$/.test(item.fecha)
      ? item.fecha.slice(0, 7)
      : "sin-fecha";
    if (!grupos[clave]) {
      grupos[clave] = { titulo: formatoTituloMes(clave), items: [] };
    }
    grupos[clave].items.push(item);
  });

  let html = "";
  for (const clave in grupos) {
    const grupo = grupos[clave];
    html += `
      <section class="month-group">
        <div class="month-group__header">
          <h3 class="month-group__title">${escaparHtml(grupo.titulo)}</h3>
          <span class="month-group__badge">${grupo.items.length} comprobante${grupo.items.length > 1 ? "s" : ""}</span>
        </div>
        <div class="comprobantes-grid">
          ${grupo.items.map(renderTarjetaComprobante).join("")}
        </div>
      </section>
    `;
  }

  dom.vistaMesesContainer.innerHTML = html;
}

function renderTarjetaComprobante(item) {
  const fechaStr = formatearFecha(item.fecha, item.hora);
  const enlace = enlaceSeguro(item.url);
  const monto = item.monto ? String(item.monto).trim() : "—";
  const tipo = item.tipo ? item.tipo : "Transferencia";
  const campana = item._campana || "";
  const lider = item._lider || "";

  return `
    <article class="receipt-card">
      <div>
        <div class="receipt-card__top">
          <h4 class="receipt-card__title">${escaparHtml(item.nombreArchivo || "Comprobante de Pago")}</h4>
          <div class="receipt-card__badges">
            ${campana ? `<span class="badge badge--campana"${item._campanaOriginal ? ` title="${escaparAtributo(`Corregida desde ${item._campanaOriginal} según fecha de ingreso`)}"` : ""}>${escaparHtml(campana)}${item._campanaOriginal ? " *" : ""}</span>` : ""}
            <span class="badge badge--accent">${escaparHtml(tipo)}</span>
          </div>
        </div>
        <p class="receipt-card__meta">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2">
            <rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>
            <line x1="16" y1="2" x2="16" y2="6"></line>
            <line x1="8" y1="2" x2="8" y2="6"></line>
            <line x1="3" y1="10" x2="21" y2="10"></line>
          </svg>
          <span>${escaparHtml(fechaStr)}</span>
        </p>
        ${lider ? `<p class="receipt-card__meta"><span><strong>Líder:</strong> ${escaparHtml(lider)}</span></p>` : ""}
        <p class="receipt-card__amount">
          <span>Monto:</span> ${escaparHtml(monto)}
        </p>
      </div>

      <div>
        ${enlace ? `
          <a href="${escaparAtributo(enlace)}" target="_blank" rel="noopener noreferrer" class="btn btn--outline btn--sm receipt-card__btn">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path>
              <polyline points="15 3 21 3 21 9"></polyline>
              <line x1="10" y1="14" x2="21" y2="3"></line>
            </svg>
            Abrir Comprobante
          </a>
        ` : `
          <span class="badge" style="background:#E5E7EB; color:#6B7280; width:100%; text-align:center;">Sin enlace digital</span>
        `}
      </div>
    </article>
  `;
}

function renderVistaTabla(comprobantes) {
  if (!comprobantes.length) {
    dom.tablaBody.innerHTML = `<tr><td colspan="7" class="text-center">No hay comprobantes para mostrar.</td></tr>`;
    return;
  }

  dom.tablaBody.innerHTML = comprobantes.map((item) => {
    const fecha = formatearFecha(item.fecha, item.hora);
    const monto = item.monto ? String(item.monto).trim() : "—";
    const enlace = enlaceSeguro(item.url);
    const campana = item._campana || "";
    const lider = item._lider || "";

    return `
      <tr>
        <td><strong>${escaparHtml(fecha)}</strong></td>
        <td>${campana ? `<span class="badge badge--campana"${item._campanaOriginal ? ` title="${escaparAtributo(`Corregida desde ${item._campanaOriginal} según fecha de ingreso`)}"` : ""}>${escaparHtml(campana)}${item._campanaOriginal ? " *" : ""}</span>` : `<span style="color:var(--gris-medio);">—</span>`}</td>
        <td>${lider ? escaparHtml(lider) : `<span style="color:var(--gris-medio);">—</span>`}</td>
        <td>${escaparHtml(item.nombreArchivo || "Comprobante")}</td>
        <td><span class="badge badge--accent">${escaparHtml(item.tipo || "Transferencia")}</span></td>
        <td class="text-right"><strong style="color:var(--verde-suave);">${escaparHtml(monto)}</strong></td>
        <td class="text-center">
          ${enlace ? `
            <a href="${escaparAtributo(enlace)}" target="_blank" rel="noopener noreferrer" class="btn btn--outline btn--sm">
              Ver Archivo ↗
            </a>
          ` : `—`}
        </td>
      </tr>
    `;
  }).join("");
}

/* -------------------------------------------------------------
   HELPERS DE FILTRADO POR CAMPAÑA EN CONSULTA
   ------------------------------------------------------------- */
function normalizarAnioCampanaPorFecha(campana, item, nombreArchivo) {
  const m = String(campana || "").match(/^C(\d{2})(\d{2})$/i);
  if (!m) return { campana, original: "" };

  const numCamp = m[1];
  const anioCamp = 2000 + parseInt(m[2], 10);

  let anioReal = null;
  const fStr = String(item?.fecha || "").trim();
  const mfIso = fStr.match(/^(\d{4})[\/\-]\d{1,2}[\/\-]\d{1,2}/);
  const mfLat = fStr.match(/^\d{1,2}[\/\-]\d{1,2}[\/\-](\d{4})/);
  const mfNom = String(nombreArchivo || "").match(/^(\d{4})-\d{2}-\d{2}[-_]/);
  if (mfIso) anioReal = parseInt(mfIso[1], 10);
  else if (mfLat) anioReal = parseInt(mfLat[1], 10);
  else if (mfNom) anioReal = parseInt(mfNom[1], 10);

  // Si el año del código se desvía en más de 1 año del ingreso (ej: 1229 en 2026 -> C1226)
  if (anioReal && Math.abs(anioCamp - anioReal) > 1) {
    const aa = String(anioReal % 100).padStart(2, "0");
    return { campana: `C${numCamp}${aa}`, original: campana.toUpperCase() };
  }
  return { campana, original: "" };
}

function extraerCampanaDeItem(item) {
  if (!item) return "";
  const nombre = item.nombreArchivo || item.nombre || "";
  const aplicarCorreccion = (raw) => {
    const res = normalizarAnioCampanaPorFecha(raw, item, nombre);
    item._campanaOriginal = res.original;
    return res.campana;
  };

  if (item.campana && typeof item.campana === "string" && item.campana.trim()) {
    let c = item.campana.trim().toUpperCase();
    if (!c.startsWith("C") && /^\d{4}$/.test(c)) c = "C" + c;
    return aplicarCorreccion(c);
  }
  if (!nombre) return "";

  // 1. Quitar timestamp y nombre de cliente inicial si existe (ej: 2026-11-24_09-56_ESTEVEZ-PAOLA-ADRIANA_)
  const sinPrefijo = String(nombre).replace(/^\d{4}-\d{2}-\d{2}[-_]\d{2}[-_]\d{2}[-_][^_]+_/, "");

  // 2. Buscar patrón de campaña en el resto del nombre
  const m1 = sinPrefijo.match(/\b(C\d{4})\b/i);
  if (m1) return aplicarCorreccion(m1[1].toUpperCase());

  const m2 = sinPrefijo.match(/^(?:C)?(\d{4})[_\s-]/i);
  if (m2) return aplicarCorreccion("C" + m2[1]);

  const m3 = sinPrefijo.match(/[_\s-](?:C)?(\d{4})[_\s-]/i);
  if (m3) return aplicarCorreccion("C" + m3[1]);

  // 3. Fallback sobre el nombre completo
  const m4 = String(nombre).match(/_(C?\d{4})[_-]/i);
  if (m4) {
    let c = m4[1].toUpperCase();
    if (!c.startsWith("C")) c = "C" + c;
    return aplicarCorreccion(c);
  }

  item._campanaOriginal = "";
  return "";
}

function actualizarSelectorCampanas(comprobantes) {
  const conteoCampanas = new Map();
  let sinCampana = 0;

  comprobantes.forEach((item) => {
    const c = item._campana || "";
    if (c) {
      conteoCampanas.set(c, (conteoCampanas.get(c) || 0) + 1);
    } else {
      sinCampana++;
    }
  });

  // Guardar lista ordenada descendente (ej: C1326, C1226, C1126...)
  state.campanasDetectadas = Array.from(conteoCampanas.keys()).sort((a, b) => b.localeCompare(a));
  state.filtroCampanaResultados = "todas";

  // 1. Poblar el select
  if (dom.filtroCampanaResultados) {
    let optionsHtml = `<option value="todas">Todas las Campañas (${comprobantes.length})</option>`;
    state.campanasDetectadas.forEach((camp) => {
      const cant = conteoCampanas.get(camp);
      optionsHtml += `<option value="${escaparAtributo(camp)}">Campaña ${escaparHtml(camp)} (${cant})</option>`;
    });
    if (sinCampana > 0) {
      optionsHtml += `<option value="sin_campana">Otras / Sin Campaña (${sinCampana})</option>`;
    }
    dom.filtroCampanaResultados.innerHTML = optionsHtml;
    dom.filtroCampanaResultados.value = "todas";
  }

  // 2. Poblar la barra rápida de pastillas (pills)
  if (dom.quickCampanasBar) {
    if (state.campanasDetectadas.length > 0) {
      let pillsHtml = `
        <span class="campana-pills-bar__label">Filtrar:</span>
        <button type="button" class="campana-pill is-active" data-campana="todas">
          Todas <span class="campana-pill__count">${comprobantes.length}</span>
        </button>
      `;

      state.campanasDetectadas.forEach((camp) => {
        const cant = conteoCampanas.get(camp);
        pillsHtml += `
          <button type="button" class="campana-pill" data-campana="${escaparAtributo(camp)}">
            ${escaparHtml(camp)} <span class="campana-pill__count">${cant}</span>
          </button>
        `;
      });

      if (sinCampana > 0) {
        pillsHtml += `
          <button type="button" class="campana-pill" data-campana="sin_campana">
            Otras <span class="campana-pill__count">${sinCampana}</span>
          </button>
        `;
      }

      dom.quickCampanasBar.innerHTML = pillsHtml;
      dom.quickCampanasBar.hidden = false;

      // Event listeners para las pastillas rápidas
      dom.quickCampanasBar.querySelectorAll(".campana-pill").forEach((btn) => {
        btn.addEventListener("click", () => {
          const val = btn.getAttribute("data-campana") || "todas";
          seleccionarFiltroCampana(val);
        });
      });
    } else {
      dom.quickCampanasBar.hidden = true;
      dom.quickCampanasBar.innerHTML = "";
    }
  }
}

function seleccionarFiltroCampana(valor) {
  state.filtroCampanaResultados = valor;
  if (dom.filtroCampanaResultados) {
    if (window.PncaMultiSelect) {
      window.PncaMultiSelect.setSelected(dom.filtroCampanaResultados, valor && valor !== "todas" ? [valor] : [], true);
    } else if (dom.filtroCampanaResultados.value !== valor) {
      dom.filtroCampanaResultados.value = valor;
    }
  }
  if (dom.quickCampanasBar) {
    dom.quickCampanasBar.querySelectorAll(".campana-pill").forEach((btn) => {
      if (btn.getAttribute("data-campana") === valor) {
        btn.classList.add("is-active");
      } else {
        btn.classList.remove("is-active");
      }
    });
  }
  filtrarYRenderizarResultados();
}

/* -------------------------------------------------------------
   3. EXPORTACIÓN DE COMPROBANTES
   ------------------------------------------------------------- */
async function descargarExcelXlsx({ nombreArchivo, nombreHoja, filas, colWidths }) {
  try {
    const res = await fetch(`${getApiBaseUrl()}/api/exportar-xlsx`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ nombreArchivo, nombreHoja, filas, colWidths })
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const blob = await res.blob();
    descargarBlob(blob, nombreArchivo);
  } catch (err) {
    console.error("Error generando Excel nativo (.xlsx):", err);
    alert("No se pudo generar el archivo Excel (.xlsx). Verificá que el servidor de Comprobantes v2 (puerto 8086) esté activo.");
  }
}

async function exportarAExcel() {
  const lista = state.comprobantesFiltrados && state.comprobantesFiltrados.length
    ? state.comprobantesFiltrados
    : state.comprobantes;
  if (!lista.length) return;

  const filas = [
    ["Cliente", state.clientName],
    ["DNI", state.currentDni],
    ["Campaña", state.filtroCampanaResultados !== "todas" ? state.filtroCampanaResultados : "Todas"],
    ["Fecha de Exportación", new Date().toLocaleString("es-AR")],
    [],
    ["Fecha", "Hora", "Campaña", "Líder", "Comprobante", "Tipo", "Monto", "Enlace al Archivo"]
  ];

  lista.forEach((item) => {
    filas.push([
      item.fecha || "",
      item.hora || "",
      item._campana || "",
      item._lider || "",
      item.nombreArchivo || "Comprobante",
      item.tipo || "Transferencia",
      item.monto || "",
      item.url || ""
    ]);
  });

  const sufijoCamp = state.filtroCampanaResultados !== "todas" ? `_${state.filtroCampanaResultados}` : "";
  await descargarExcelXlsx({
    nombreArchivo: `comprobantes_${state.currentDni}${sufijoCamp}_${fechaHoyIso()}.xlsx`,
    nombreHoja: "Comprobantes",
    filas,
    colWidths: [14, 10, 12, 22, 34, 16, 16, 48]
  });
}

function exportarAJson() {
  const lista = state.comprobantesFiltrados && state.comprobantesFiltrados.length
    ? state.comprobantesFiltrados
    : state.comprobantes;
  if (!lista.length) return;

  const data = {
    sistema: "Comprobantes Costa Atlántica",
    cliente: state.clientName,
    dni: state.currentDni,
    campanaFiltrada: state.filtroCampanaResultados,
    exportadoEl: new Date().toISOString(),
    totalComprobantes: lista.length,
    comprobantes: lista
  };

  const jsonStr = JSON.stringify(data, null, 2);
  const blob = new Blob([jsonStr], { type: "application/json;charset=utf-8" });
  const sufijoCamp = state.filtroCampanaResultados !== "todas" ? `_${state.filtroCampanaResultados}` : "";
  descargarBlob(blob, `comprobantes_${state.currentDni}${sufijoCamp}_${fechaHoyIso()}.json`);
}

function generarSpreadsheetXml(filas) {
  const rowsXml = filas.map((fila) => {
    const cellsXml = fila.map((val) => {
      const text = escaparHtml(String(val || ""));
      return `<Cell><Data ss:Type="String">${text}</Data></Cell>`;
    }).join("");
    return `<Row>${cellsXml}</Row>`;
  }).join("");

  return `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:o="urn:schemas-microsoft-com:office:office"
 xmlns:x="urn:schemas-microsoft-com:office:excel"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Worksheet ss:Name="Comprobantes">
  <Table>
   ${rowsXml}
  </Table>
 </Worksheet>
</Workbook>`;
}

function descargarBlob(blob, nombreArchivo) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = nombreArchivo;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/* -------------------------------------------------------------
   4. MÓDULO DE CARGA AUTOMÁTICA POR CAMPAÑA (GOOGLE DRIVE)
   ------------------------------------------------------------- */
async function cargarConfiguracionUsuario() {
  try {
    const data = await fetchConfig();
    if (data && data.ok && data.config) {
      if (data.config.nombreUsuario) state.usuarioSubida.nombre = data.config.nombreUsuario;
      state.usuarioSubida.dni = data.config.dniUsuario || "";
    }
  } catch (e) {
    console.warn("No se pudo cargar la configuración de usuario desde el backend:", e);
  }
  renderUsuarioSubida();

  // Si hay DNI configurado, pre-cargar en la casilla de consulta y validar cliente en la web
  if (state.usuarioSubida.dni) {
    if (dom.inputDniConsulta && !dom.inputDniConsulta.value) {
      dom.inputDniConsulta.value = state.usuarioSubida.dni;
      if (dom.btnConsultarBajar) dom.btnConsultarBajar.disabled = false;
    }
    try {
      const verifData = await fetchVerificarCliente(state.usuarioSubida.dni);
      if (verifData && verifData.ok && verifData.encontrado) {
        state.usuarioSubida.verificadoEnWeb = true;
        state.usuarioSubida.nombreWeb = verifData.vendedor || state.usuarioSubida.nombre;
        renderUsuarioSubida();
      }
    } catch (errVerif) {
      console.warn("No se pudo pre-verificar cliente:", errVerif);
    }
  }
}

/* -------------------------------------------------------------
   0. MODAL DE LOGIN SIMULADO (POSTGRESQL / SUPABASE READY)
   ------------------------------------------------------------- */
function setupLoginModal() {
  const modal = document.getElementById("modal-login");
  const userBadge = document.getElementById("header-user-badge");
  const btnCerrar = document.getElementById("btn-cerrar-login");
  const formLogin = document.getElementById("form-login");
  const inputUsername = document.getElementById("login-username");

  if (!modal) return;

  const savedUser = localStorage.getItem("comprobantes_v2_user");
  if (savedUser) {
    state.usuarioSubida.nombre = savedUser;
    state.usuarioSubida.nombreWeb = savedUser;
    if (inputUsername) inputUsername.value = savedUser;
    renderUsuarioSubida();
  }

  if (userBadge) {
    userBadge.addEventListener("click", () => {
      modal.hidden = false;
      if (inputUsername) {
        inputUsername.focus();
        inputUsername.select();
      }
    });
  }

  if (btnCerrar) {
    btnCerrar.addEventListener("click", () => {
      modal.hidden = true;
    });
  }

  modal.addEventListener("click", (e) => {
    if (e.target === modal) {
      modal.hidden = true;
    }
  });

  if (formLogin) {
    formLogin.addEventListener("submit", async (e) => {
      e.preventDefault();
      const username = (inputUsername?.value || "").trim();
      const password = (document.getElementById("login-password")?.value || "").trim();

      try {
        const res = await fetch("/api/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username, password })
        });
        const data = await res.json();
        if (data.ok && data.usuario) {
          state.usuarioSubida.nombre = data.usuario.nombre;
          state.usuarioSubida.nombreWeb = data.usuario.nombre;
          state.usuarioSubida.dni = data.usuario.dni;
          state.usuarioSubida.rol = data.usuario.rol;
          localStorage.setItem("comprobantes_v2_user", data.usuario.nombre);
          localStorage.setItem("comprobantes_v2_user_dni", data.usuario.dni);
          renderUsuarioSubida();
          modal.hidden = true;
        } else {
          alert(data.error || "Usuario o contraseña inválidos");
        }
      } catch (err) {
        const nuevoUsuario = username || "Paola Estévez";
        state.usuarioSubida.nombre = nuevoUsuario;
        state.usuarioSubida.nombreWeb = nuevoUsuario;
        localStorage.setItem("comprobantes_v2_user", nuevoUsuario);
        renderUsuarioSubida();
        modal.hidden = true;
      }
    });
  }
}

function obtenerNombreUsuarioActivo() {
  try {
    const portalUser = (localStorage.getItem("pnca_usuario_conectado") || "").trim();
    if (portalUser) return portalUser;
    const gestionObj = JSON.parse(localStorage.getItem("pnca_gestion_user") || "null");
    if (gestionObj && gestionObj.nombre_completo) return String(gestionObj.nombre_completo).trim();
  } catch (_) {}
  return localStorage.getItem("comprobantes_v2_user") || state.usuarioSubida.nombre || "Paola Estévez";
}

function renderUsuarioSubida() {
  const nombre = obtenerNombreUsuarioActivo();

  if (dom.navUserNombre) dom.navUserNombre.textContent = nombre;
  if (dom.navUserDniVal) dom.navUserDniVal.textContent = "";

  if (dom.userSubidaNombre) dom.userSubidaNombre.textContent = nombre;
  if (dom.userSubidaDniText) dom.userSubidaDniText.textContent = "";
  if (dom.userSubidaDniBadge) dom.userSubidaDniBadge.style.display = "none";

  if (dom.resumenUsuarioNombre) dom.resumenUsuarioNombre.textContent = nombre;
  if (dom.resumenUsuarioDni) dom.resumenUsuarioDni.textContent = "";
}

function guardarCacheEscaneoCampana(data) {
  if (!data || !data.campana || !Array.isArray(data.archivos)) return;
  try {
    localStorage.setItem(STORAGE_KEY_CARGAR_CAMPANA, String(data.campana));
    localStorage.setItem(
      STORAGE_KEY_CARGAR_CACHE,
      JSON.stringify({
        campana: String(data.campana),
        savedAt: Date.now(),
        data
      })
    );
  } catch (err) {
    console.warn("No se pudo guardar el caché del escaneo en localStorage:", err);
  }
}

function restaurarUltimoEscaneoLocal() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_CARGAR_CACHE);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.data || !parsed.data.ok || !Array.isArray(parsed.data.archivos)) {
      return false;
    }
    state.campanaActual = String(parsed.campana || parsed.data.campana || "");
    state.campanaData = parsed.data;
    state.loteActual = 1;
    renderResumenCampana(parsed.data);
    seleccionarSiguientes10Pendientes();
    return true;
  } catch (err) {
    console.warn("No se pudo restaurar el último escaneo desde localStorage:", err);
    return false;
  }
}

function setupCampanaModule() {
  // Restaurar inmediatamente el último escaneo guardado para evitar pantalla vacía
  restaurarUltimoEscaneoLocal();

  // Cargar usuario configurado en .env y campañas disponibles en Google Drive al inicio
  cargarConfiguracionUsuario();
  cargarCampanasDisponibles();

  // Escanear al hacer clic en el botón
  dom.btnEscanearCampana.addEventListener("click", () => {
    ejecutarEscaneoCampana();
  });

  // Escanear al presionar Enter en el selector de campaña
  if (dom.inputCampanaCode) {
    dom.inputCampanaCode.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        ejecutarEscaneoCampana();
      }
    });
  }

  // Checkbox maestro: Marcar / Desmarcar comprobantes pendientes del lote visible (hasta 10)
  if (dom.checkMarcarTodos) {
    dom.checkMarcarTodos.addEventListener("change", () => {
      alternarSeleccionarTodos();
    });
  }

  // Botón para Subir Todo (todos los pendientes de la campaña en lotes de 10)
  if (dom.btnSubirTodo) {
    dom.btnSubirTodo.addEventListener("click", async () => {
      await subirComprobantesFaltantes(true);
    });
  }

  // Botón para subir únicamente los comprobantes seleccionados con checkbox
  if (dom.btnSubirFaltantes) {
    dom.btnSubirFaltantes.addEventListener("click", async () => {
      await subirComprobantesFaltantes(false, false);
    });
  }

  // Botón para exportar comprobantes de la campaña a Excel (.xlsx nativo) con filtros activos
  if (dom.btnGenerarExcelCampana) {
    dom.btnGenerarExcelCampana.addEventListener("click", async () => {
      const campana = state.campanaActual || (state.campanaData && state.campanaData.campana) || (dom.inputCampanaCode.value || "").toUpperCase().trim().replace(/^C/, "");
      if (!campana) {
        alert("Por favor ingresá o escaneá una campaña primero.");
        return;
      }

      const lista = getTodosArchivosFiltradosYSort();
      if (!lista || !lista.length) {
        alert("No hay comprobantes visibles para exportar con los filtros actualmente aplicados.");
        return;
      }

      const filas = [
        ["Campaña", campana],
        ["Filtro Estado", state.filtroCampanaTab ? state.filtroCampanaTab.toUpperCase() : "TODOS"],
        ["Filtro Destino", state.filtroDestinatarioTab ? state.filtroDestinatarioTab.toUpperCase() : "TODOS"],
        ["Búsqueda Activa", dom.filtroArchivosCampana ? dom.filtroArchivosCampana.value.trim() || "(ninguna)" : "(ninguna)"],
        ["Total Registros Filtrados", lista.length],
        ["Fecha de Exportación", new Date().toLocaleString("es-AR")],
        [],
        ["NRO", "CAMPAÑA", "FECHA", "LÍDER", "CLIENTE (ARCHIVO)", "IMPORTE ($)", "BANCO ORIGEN", "DESTINO", "EMISOR OCR", "CÓDIGO REFERENCIA", "ESTADO", "ARCHIVO"]
      ];

      lista.forEach((item, idx) => {
        const montoNum = normalizarMonto(item.monto) || 0;
        filas.push([
          idx + 1,
          campana,
          item.fecha || "",
          item.lider || "",
          item.cliente || item.nombre || "",
          montoNum,
          item.origen || "No identificado",
          item.destinatario || "Empresa",
          item.realiza || "",
          item.codigoReferencia || "",
          item.estado || "PENDIENTE",
          item.nombre || ""
        ]);
      });

      const sufijoTab = state.filtroCampanaTab && state.filtroCampanaTab !== "todos" ? `_${state.filtroCampanaTab}` : "";
      const sufijoDest = state.filtroDestinatarioTab && state.filtroDestinatarioTab !== "todos" ? `_${state.filtroDestinatarioTab}` : "";
      await descargarExcelXlsx({
        nombreArchivo: `comprobantes_campana_${campana}${sufijoTab}${sufijoDest}_${fechaHoyIso()}.xlsx`,
        nombreHoja: `Campana_${campana}`,
        filas,
        colWidths: [8, 12, 14, 22, 34, 16, 22, 16, 28, 24, 14, 42]
      });
    });
  }

  // Filtro de búsqueda en la tabla de campaña
  dom.filtroArchivosCampana.addEventListener("input", () => {
    state.loteActual = 1;
    renderLotesPills();
    renderTablaArchivosCampana();
  });

  // Tabs de filtro: Todos / Faltantes / Ya Subidos
  dom.filtroTabTodos.addEventListener("click", () => {
    cambiarTabFiltroCampana("todos", dom.filtroTabTodos);
  });
  dom.filtroTabFaltantes.addEventListener("click", () => {
    cambiarTabFiltroCampana("faltantes", dom.filtroTabFaltantes);
  });
  dom.filtroTabSubidos.addEventListener("click", () => {
    cambiarTabFiltroCampana("subidos", dom.filtroTabSubidos);
  });

  // Tabs de filtro de Destinatario: Todos / Solo Empresa / No Empresa
  if (dom.filtroDestTodos) {
    dom.filtroDestTodos.addEventListener("click", () => {
      cambiarTabFiltroDestinatario("todos", dom.filtroDestTodos);
    });
  }
  if (dom.filtroDestEmpresa) {
    dom.filtroDestEmpresa.addEventListener("click", () => {
      cambiarTabFiltroDestinatario("empresa", dom.filtroDestEmpresa);
    });
  }
  if (dom.filtroDestNoEmpresa) {
    dom.filtroDestNoEmpresa.addEventListener("click", () => {
      cambiarTabFiltroDestinatario("no_empresa", dom.filtroDestNoEmpresa);
    });
  }

  // Botón "Marcar 10 Pendientes"
  if (dom.btnSeleccionar10) {
    dom.btnSeleccionar10.addEventListener("click", () => {
      seleccionarSiguientes10Pendientes();
    });
  }

  // Ordenamiento por Nombre del Archivo
  if (dom.thSortNombre) {
    dom.thSortNombre.addEventListener("click", () => {
      alternarOrdenCampana("nombre");
    });
  }

  // Ordenamiento por Líder
  if (dom.thSortLider) {
    dom.thSortLider.addEventListener("click", () => {
      alternarOrdenCampana("lider");
    });
  }

  // Ordenamiento por Cliente
  if (dom.btnSortCliente) {
    dom.btnSortCliente.addEventListener("click", (e) => {
      e.stopPropagation();
      alternarOrdenCampana("cliente");
    });
  }

  // Ordenamiento por Importe
  if (dom.btnSortMonto) {
    dom.btnSortMonto.addEventListener("click", (e) => {
      e.stopPropagation();
      alternarOrdenCampana("monto");
    });
  }
}

/**
 * Alterna el campo o la dirección de ordenamiento
 */
function alternarOrdenCampana(campo) {
  if (state.ordenCampana.campo === campo) {
    state.ordenCampana.direccion = state.ordenCampana.direccion === "asc" ? "desc" : "asc";
  } else {
    state.ordenCampana.campo = campo;
    state.ordenCampana.direccion = "asc";
  }
  actualizarIndicadoresOrden();
  renderLotesPills();
  renderTablaArchivosCampana();
}

/**
 * Actualiza los íconos de orden (▲, ▼, ⇅) y estados visuales en los encabezados
 */
function actualizarIndicadoresOrden() {
  const { campo, direccion } = state.ordenCampana;
  const iconoAsc = "▲";
  const iconoDesc = "▼";
  const iconoNeutro = "⇅";

  if (dom.sortIndNombre) {
    dom.sortIndNombre.textContent = campo === "nombre" ? (direccion === "asc" ? iconoAsc : iconoDesc) : iconoNeutro;
    dom.sortIndNombre.className = `sort-indicator ${campo === "nombre" ? "sort-indicator--active" : ""}`;
  }

  if (dom.sortIndLider) {
    dom.sortIndLider.textContent = campo === "lider" ? (direccion === "asc" ? iconoAsc : iconoDesc) : iconoNeutro;
    dom.sortIndLider.className = `sort-indicator ${campo === "lider" ? "sort-indicator--active" : ""}`;
  }

  if (dom.btnSortCliente && dom.sortIndCliente) {
    const esActivo = campo === "cliente";
    dom.btnSortCliente.classList.toggle("is-active", esActivo);
    dom.sortIndCliente.textContent = esActivo ? (direccion === "asc" ? iconoAsc : iconoDesc) : iconoNeutro;
    dom.sortIndCliente.className = `sort-indicator ${esActivo ? "sort-indicator--active" : ""}`;
  }

  if (dom.btnSortMonto && dom.sortIndMonto) {
    const esActivo = campo === "monto";
    dom.btnSortMonto.classList.toggle("is-active", esActivo);
    dom.sortIndMonto.textContent = esActivo ? (direccion === "asc" ? iconoAsc : iconoDesc) : iconoNeutro;
    dom.sortIndMonto.className = `sort-indicator ${esActivo ? "sort-indicator--active" : ""}`;
  }
}

/**
 * Retorna todos los archivos filtrados por búsqueda y tab, ordenados según la configuración activa
 */
function getTodosArchivosFiltradosYSort() {
  if (!state.campanaData || !state.campanaData.archivos) return [];
  const query = normalizarTexto(dom.filtroArchivosCampana ? dom.filtroArchivosCampana.value : "");
  const tab = state.filtroCampanaTab;
  const destTab = state.filtroDestinatarioTab;

  let filtrados = state.campanaData.archivos.filter(item => {
    if (tab === "faltantes" && item.estado !== "PENDIENTE") return false;
    if (tab === "subidos" && item.estado !== "SUBIDO" && item.estado !== "VERIFICADO") return false;

    // Filtro por destinatario (PARA: Empresa vs No Empresa)
    const isEmp = esDestinoEmpresa(item);
    if (destTab === "empresa" && !isEmp) return false;
    if (destTab === "no_empresa" && isEmp) return false;

    if (!query) return true;
    const searchString = normalizarTexto(`${item.nombre} ${item.cliente || ""} ${item.lider || ""} ${item.monto || ""} ${item.destinatario || ""} ${item.origen || ""}`);
    return searchString.includes(query);
  });

  // Ordenamiento por campo y dirección
  const { campo, direccion } = state.ordenCampana;

  filtrados.sort((a, b) => {
    let cmp = 0;
    if (campo === "nombre") {
      cmp = a.nombre.localeCompare(b.nombre, undefined, { numeric: true, sensitivity: "base" });
    } else if (campo === "lider") {
      const la = (a.lider || "").trim();
      const lb = (b.lider || "").trim();
      cmp = la.localeCompare(lb, "es", { sensitivity: "base" });
    } else if (campo === "cliente") {
      const ca = (a.cliente || "").trim();
      const cb = (b.cliente || "").trim();
      cmp = ca.localeCompare(cb, undefined, { sensitivity: "base" });
    } else if (campo === "monto") {
      const ma = normalizarMonto(a.monto) || 0;
      const mb = normalizarMonto(b.monto) || 0;
      cmp = ma - mb;
    }
    return direccion === "asc" ? cmp : -cmp;
  });

  return filtrados;
}

/**
 * Obtiene los archivos que deben verse en la tabla según el bloque activo o todos
 */
function getArchivosVisibles() {
  const todos = getTodosArchivosFiltradosYSort();
  if (!state.loteActual || state.loteActual === 0) return todos;
  const inicio = (state.loteActual - 1) * state.tamanoLote;
  return todos.slice(inicio, inicio + state.tamanoLote);
}

/**
 * Renderiza los botones de bloques (lotes de hasta 10 comprobantes)
 */
function renderLotesPills() {
  if (!dom.lotesPillsList) return;
  if (!state.campanaData || !state.campanaData.archivos) {
    if (dom.lotesBar) dom.lotesBar.style.display = "none";
    return;
  }
  const todos = getTodosArchivosFiltradosYSort();
  const total = todos.length;
  if (total === 0) {
    if (dom.lotesBar) dom.lotesBar.style.display = "none";
    return;
  }
  if (dom.lotesBar) dom.lotesBar.style.display = "flex";

  const numLotes = Math.ceil(total / state.tamanoLote);
  let html = "";
  for (let i = 1; i <= numLotes; i++) {
    const inicio = (i - 1) * state.tamanoLote;
    const fin = Math.min(inicio + state.tamanoLote, total);
    const slice = todos.slice(inicio, fin);
    const pendientesEmpresa = slice.filter(a => a.estado === "PENDIENTE" && esDestinoEmpresa(a)).length;
    const noEmpresaPend = slice.filter(a => a.estado === "PENDIENTE" && !esDestinoEmpresa(a)).length;
    const esActivo = state.loteActual === i;
    const esCompleto = pendientesEmpresa === 0;

    const badgeLabel = esCompleto ? (noEmpresaPend > 0 ? `⚠️ ${noEmpresaPend} no emp.` : "✓") : `${pendientesEmpresa} pend.`;

    html += `
      <button type="button" class="lote-pill ${esActivo ? "is-active" : ""} ${esCompleto ? "is-complete" : ""}" onclick="window.seleccionarLote(${i})" title="Bloque ${i}: comprobantes ${inicio + 1} a ${fin}">
        Bloque ${i} <span class="lote-pill__badge">${badgeLabel}</span>
      </button>
    `;
  }

  // Opción "Ver Todos"
  html += `
    <button type="button" class="lote-pill ${state.loteActual === 0 ? "is-active" : ""}" onclick="window.seleccionarLote(0)" title="Ver todos los comprobantes">
      Ver Todos <span class="lote-pill__badge">${total}</span>
    </button>
  `;

  dom.lotesPillsList.innerHTML = html;
}

window.seleccionarLote = function (k) {
  state.loteActual = k;
  renderLotesPills();

  // Si el usuario cambia de bloque, auto-seleccionamos los pendientes de este bloque QUE SEAN PARA EMPRESA y no duplicados secundarios (máx. 10)
  const visiblesPendientesEmpresa = getArchivosVisibles().filter(a => a.estado === "PENDIENTE" && esDestinoEmpresa(a) && !a.esDuplicadoSecundario);
  state.selectedFiles.clear();
  visiblesPendientesEmpresa.slice(0, state.tamanoLote).forEach(a => state.selectedFiles.add(a.nombre));

  renderTablaArchivosCampana();
  actualizarEstadoBotonSubir();
};

/**
 * Selecciona los primeros 10 comprobantes pendientes dondequiera que estén (excluyendo No Empresa y duplicados secundarios)
 */
function seleccionarSiguientes10Pendientes() {
  if (!state.campanaData || !state.campanaData.archivos) return;
  const todos = getTodosArchivosFiltradosYSort();
  const pendientesEmpresa = todos.filter(a => a.estado === "PENDIENTE" && esDestinoEmpresa(a) && !a.esDuplicadoSecundario);

  if (!pendientesEmpresa.length) {
    mostrarAlertaCampana("No quedan comprobantes pendientes para Empresa por subir.", "info");
    return;
  }

  state.selectedFiles.clear();
  const diez = pendientesEmpresa.slice(0, state.tamanoLote);
  diez.forEach(a => state.selectedFiles.add(a.nombre));

  // Ajustar bloque activo al bloque que contiene el primer archivo pendiente
  const primerIdx = todos.findIndex(a => a.nombre === diez[0].nombre);
  if (primerIdx !== -1 && state.loteActual !== 0) {
    state.loteActual = Math.floor(primerIdx / state.tamanoLote) + 1;
  }

  renderLotesPills();
  renderTablaArchivosCampana();
  actualizarEstadoBotonSubir();
  mostrarAlertaCampana(`Se seleccionaron ${diez.length} comprobantes pendientes para Empresa (máximo de 10 por bloque).`, "info");
}

function alternarSeleccionarTodos() {
  if (!state.campanaData || !state.campanaData.archivos) return;

  const marcar = dom.checkMarcarTodos.checked;
  const visiblesPendientes = getArchivosVisibles().filter(a => a.estado === "PENDIENTE");
  const esTabNoEmpresa = state.filtroDestinatarioTab === "no_empresa";
  const disponibles = esTabNoEmpresa
    ? visiblesPendientes
    : visiblesPendientes.filter(a => esDestinoEmpresa(a) && !a.esDuplicadoSecundario);
  const excluidosCount = visiblesPendientes.length - disponibles.length;

  if (!marcar) {
    visiblesPendientes.forEach(item => state.selectedFiles.delete(item.nombre));
  } else {
    // Respetar límite seguro de hasta 10 comprobantes por bloque
    state.selectedFiles.clear();
    const aMarcar = disponibles.slice(0, state.tamanoLote);
    aMarcar.forEach(item => state.selectedFiles.add(item.nombre));
    if (excluidosCount > 0 && !esTabNoEmpresa) {
      mostrarAlertaCampana(`Se seleccionaron ${aMarcar.length} comprobantes válidos. Se excluyeron ${excluidosCount} comprobante(s) por destino No Empresa o posible duplicado.`, "info");
    } else if (disponibles.length > state.tamanoLote) {
      mostrarAlertaCampana(`Se seleccionaron los primeros 10 comprobantes para respetar el límite de seguridad por bloque.`, "info");
    }
  }

  renderTablaArchivosCampana();
  actualizarEstadoBotonSubir();
}

function actualizarEstadoBotonSubir() {
  if (!state.campanaData) return;

  const seleccionadosPendientes = state.campanaData.archivos.filter(
    a => a.estado === "PENDIENTE" && state.selectedFiles.has(a.nombre)
  );

  const cantSeleccionados = seleccionadosPendientes.length;
  const pendientesTotalesEmpresa = state.campanaData.archivos.filter(
    a => a.estado === "PENDIENTE" && esDestinoEmpresa(a)
  ).length;
  const haySeleccionadosNoEmpresa = seleccionadosPendientes.some(a => !esDestinoEmpresa(a));
  const esTabNoEmpresa = state.filtroDestinatarioTab === "no_empresa";

  // 1. Botón "Subir Todo" (en bloques de 10 con pausas preventivas)
  if (dom.btnSubirTodo) {
    dom.btnSubirTodo.disabled = pendientesTotalesEmpresa === 0 || state.isUploadingBatch;
    if (dom.labelSubirTodo) {
      if (pendientesTotalesEmpresa > 0) {
        dom.labelSubirTodo.textContent = `Subir Todo (${pendientesTotalesEmpresa} Empresa en bloques de 10)`;
      } else {
        dom.labelSubirTodo.textContent = "Todos los de Empresa subidos ✓";
      }
    }
  }

  // 2. Botón "Subir Bloque Seleccionado" (hasta 10) - Cuando todos los seleccionados son de Empresa
  if (dom.btnSubirFaltantes) {
    if (cantSeleccionados > 0 && !haySeleccionadosNoEmpresa) {
      dom.btnSubirFaltantes.style.display = "inline-flex";
      dom.btnSubirFaltantes.disabled = state.isUploadingBatch;
      if (dom.labelSubirSeleccionados) {
        dom.labelSubirSeleccionados.textContent = `Subir Bloque (${cantSeleccionados} comprobante${cantSeleccionados > 1 ? "s" : ""})`;
      }
    } else {
      dom.btnSubirFaltantes.style.display = "none";
    }
  }

  // Actualizar checkbox maestro
  if (dom.checkMarcarTodos) {
    const visiblesPendientes = getArchivosVisibles().filter(a => a.estado === "PENDIENTE");
    if (visiblesPendientes.length === 0) {
      dom.checkMarcarTodos.checked = false;
      dom.checkMarcarTodos.indeterminate = false;
      dom.checkMarcarTodos.disabled = true;
    } else {
      dom.checkMarcarTodos.disabled = false;
      const cantMarcadosVisibles = visiblesPendientes.filter(a => state.selectedFiles.has(a.nombre)).length;
      if (cantMarcadosVisibles === visiblesPendientes.length && cantMarcadosVisibles > 0) {
        dom.checkMarcarTodos.checked = true;
        dom.checkMarcarTodos.indeterminate = false;
      } else if (cantMarcadosVisibles > 0) {
        dom.checkMarcarTodos.checked = false;
        dom.checkMarcarTodos.indeterminate = true;
      } else {
        dom.checkMarcarTodos.checked = false;
        dom.checkMarcarTodos.indeterminate = false;
      }
    }
  }
}

function cambiarTabFiltroCampana(tipo, btnActivo) {
  state.filtroCampanaTab = tipo;
  state.loteActual = 1;
  [dom.filtroTabTodos, dom.filtroTabFaltantes, dom.filtroTabSubidos].forEach(b => {
    if (b) b.classList.remove("is-active");
  });
  if (btnActivo) btnActivo.classList.add("is-active");
  renderLotesPills();
  renderTablaArchivosCampana();
  actualizarEstadoBotonSubir();
}

function cambiarTabFiltroDestinatario(tipo, btnActivo) {
  state.filtroDestinatarioTab = tipo;
  state.loteActual = 1;
  [dom.filtroDestTodos, dom.filtroDestEmpresa, dom.filtroDestNoEmpresa].forEach(b => {
    if (b) b.classList.remove("is-active");
  });
  if (btnActivo) btnActivo.classList.add("is-active");
  renderLotesPills();
  renderTablaArchivosCampana();
  actualizarEstadoBotonSubir();
}

/**
 * Determina si el comprobante está destinado a la Empresa (Perla Negra)
 */
function esDestinoEmpresa(item) {
  if (!item) return false;
  const rawDest = String(item.destinatario || "").trim();
  if (!rawDest) return false;
  return /perla\s*negra/i.test(rawDest) || rawDest.toLowerCase() === "empresa";
}

async function toggleDestinatarioManual(nombreArchivo, nuevoDest) {
  try {
    const data = await postActualizarDestinatario(nombreArchivo, nuevoDest);
    if (!data.ok) {
      alert("Error al actualizar destinatario: " + (data.error || "desconocido"));
      return;
    }
    // Actualizar en el estado local
    if (state.campanaData && state.campanaData.archivos) {
      const item = state.campanaData.archivos.find(a => a.nombre === nombreArchivo);
      if (item) {
        item.destinatario = nuevoDest;
      }
      renderLotesPills();
      renderTablaArchivosCampana();
      actualizarEstadoBotonSubir();
      guardarCacheEscaneoCampana(state.campanaData);
    }
  } catch (err) {
    console.error("Error al actualizar destinatario:", err);
  }
}
window.toggleDestinatarioManual = toggleDestinatarioManual;

function parseCampanaNnAA(code) {
  if (!code) return { year: -1, num: -1 };
  const m = String(code).trim().toUpperCase().match(/^[A-Z]?(\d{1,2})(\d{2})$/);
  if (!m) return { year: -1, num: -1 };
  return { num: parseInt(m[1], 10), year: parseInt(m[2], 10) };
}

function compareCampanasNnAA(a, b) {
  const codeA = typeof a === 'string' ? a : (a?.codigo || a?.carpeta || '');
  const codeB = typeof b === 'string' ? b : (b?.codigo || b?.carpeta || '');
  const pA = parseCampanaNnAA(codeA);
  const pB = parseCampanaNnAA(codeB);
  if (pB.year !== pA.year) return pB.year - pA.year;
  if (pB.num !== pA.num) return pB.num - pA.num;
  return codeB.localeCompare(codeA);
}

/**
 * Consulta a la API local de Node las campañas detectadas en Google Drive
 */
async function cargarCampanasDisponibles() {
  try {
    const data = await fetchCampanas();

    if (data && data.ok && Array.isArray(data.campanas) && data.campanas.length) {
      data.campanas.sort(compareCampanasNnAA);

      if (dom.inputCampanaCode) {
        dom.inputCampanaCode.innerHTML = [
          `<option value="">-- Seleccionar Campaña --</option>`,
          ...data.campanas.map((c) => {
            const extra = c.carpeta && c.carpeta !== c.codigo ? ` (${c.carpeta})` : '';
            return `<option value="${c.codigo}">📁 ${c.codigo}${extra}</option>`;
          })
        ].join("");

        // Priorizar campaña restaurada/guardada; si no existe, seleccionar la más reciente
        const savedCampana = state.campanaActual || localStorage.getItem(STORAGE_KEY_CARGAR_CAMPANA);
        const tieneGuardada = savedCampana && Array.from(dom.inputCampanaCode.options).some(o => o.value === savedCampana);
        if (tieneGuardada) {
          dom.inputCampanaCode.value = savedCampana;
        } else if (data.campanas.length > 0) {
          dom.inputCampanaCode.value = data.campanas[0].codigo;
        }
      }

      if (dom.campanasTagsList) {
        dom.campanasTagsList.innerHTML = "";
      }
      
      if (data.basePath && dom.driveBasePathDisplay) {
        dom.driveBasePathDisplay.textContent = `📁 Drive: ${data.basePath}`;
      }

      // Si no había caché local restaurado, intentar recuperar el último escaneo persistido en el servidor
      if (!state.campanaData) {
        let restauradoServidor = false;
        try {
          const srv = await fetchUltimoEscaneo();
          if (srv && srv.ok && srv.data && srv.data.ok && Array.isArray(srv.data.archivos)) {
            state.campanaActual = String(srv.campana || srv.data.campana || "");
            state.campanaData = srv.data;
            state.loteActual = 1;
            if (dom.inputCampanaCode && state.campanaActual && Array.from(dom.inputCampanaCode.options).some(o => o.value === state.campanaActual)) {
              dom.inputCampanaCode.value = state.campanaActual;
            }
            renderResumenCampana(srv.data);
            seleccionarSiguientes10Pendientes();
            restauradoServidor = true;
          }
        } catch (errSrv) {
          console.warn("No se pudo leer último escaneo del servidor:", errSrv);
        }

        if (!restauradoServidor && dom.inputCampanaCode && dom.inputCampanaCode.value) {
          ejecutarEscaneoCampana();
        }
      }
    } else {
      if (dom.inputCampanaCode) {
        dom.inputCampanaCode.innerHTML = `<option value="">No se detectaron carpetas de campaña en Drive</option>`;
      }
      if (dom.campanasTagsList) {
        dom.campanasTagsList.innerHTML = `<span style="font-size:0.8rem; color:var(--gris-medio);">No se detectaron carpetas de campaña en ${data.basePath || "Drive"}.</span>`;
      }
    }
  } catch (err) {
    console.warn("Servidor API local no disponible en puerto 8086:", err);
    if (dom.inputCampanaCode) {
      dom.inputCampanaCode.innerHTML = `
        <option value="">⚠️ Error: no se pudo conectar con el servidor local (puerto 8086)</option>
      `;
    }
    mostrarAlertaCampana("No se pudo conectar con el servidor Node local (puerto 8086). Asegurate de que el servidor esté iniciado ejecutando iniciar_servidor.bat.", "error");
  }
}

window.seleccionarCampanaRapida = function (codigo) {
  if (dom.inputCampanaCode) {
    dom.inputCampanaCode.value = codigo;
  }
  ejecutarEscaneoCampana();
};

/**
 * Escanea la carpeta correspondiente a la campaña ingresada
 */
async function ejecutarEscaneoCampana() {
  const rawCode = (dom.inputCampanaCode ? dom.inputCampanaCode.value : "").trim().toUpperCase();
  if (!rawCode) {
    mostrarAlertaCampana("Por favor seleccioná una campaña del desplegable para escanear.", "error");
    if (dom.inputCampanaCode) dom.inputCampanaCode.focus();
    return;
  }

  let cleanCode = rawCode;
  if (cleanCode.startsWith('C')) cleanCode = cleanCode.substring(1);

  if (!/^\d{4}$/.test(cleanCode)) {
    mostrarAlertaCampana(`El formato "${rawCode}" no es válido. Debe contener 4 dígitos de campaña y año (ej: 1026 o 1126).`, "error");
    return;
  }

  state.isScanning = true;
  dom.btnEscanearCampana.classList.add("is-loading");
  dom.btnEscanearCampana.disabled = true;
  ocultarAlertaCampana();

  try {
    const data = await fetchEscanearCampana(cleanCode);

    if (!data || !data.ok) {
      mostrarAlertaCampana(data.error || `No se pudo escanear la campaña ${cleanCode}.`, "error");
      return;
    }

    state.campanaActual = cleanCode;
    localStorage.setItem(STORAGE_KEY_CARGAR_CAMPANA, cleanCode);
    state.campanaData = data;
    state.loteActual = 1;

    renderResumenCampana(data);
    seleccionarSiguientes10Pendientes();
    mostrarAlertaCampana(`Campaña ${rawCode}: ${data.totalArchivos} comprobantes encontrados. ${data.totalSubidos} ya registrados, ${data.totalPendientes} pendientes de subir. Lote 1 (10 comprobantes) seleccionado para subir.`, "info");

  } catch (err) {
    console.error("Error al escanear campaña:", err);
    mostrarAlertaCampana("Error al comunicarse con el servidor local para escanear la carpeta de Google Drive.", "error");
  } finally {
    state.isScanning = false;
    dom.btnEscanearCampana.classList.remove("is-loading");
    dom.btnEscanearCampana.disabled = false;
  }
}

window.addEventListener("comprobantes:manual-actualizado", async () => {
  if (!state.campanaActual || state.isScanning) return;
  try {
    const data = await fetchEscanearCampana(state.campanaActual);
    if (data && data.ok) {
      state.campanaData = data;
      renderResumenCampana(data);
    }
  } catch (err) {
    console.warn("No se pudo refrescar la campaña actual tras actualizar registro manual:", err);
  }
});

function renderResumenCampana(data) {
  dom.resumenCampanaCodigo.textContent = data.campana;
  const mesEl = document.getElementById("resumen-campana-mes");
  if (mesEl && /^\d{4}$/.test(String(data.campana || ""))) {
    const meses = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
    const mm = parseInt(String(data.campana).slice(0, 2), 10);
    const aa = String(data.campana).slice(2, 4);
    if (mm >= 1 && mm <= 12) {
      mesEl.textContent = `${meses[mm - 1]} 20${aa}`;
    } else {
      mesEl.textContent = "";
    }
  }
  const carpetaCorta = String(data.carpeta || "").replace(/\.shortcut-targets-by-id[\\/][^\\/]+/i, "Google-Drive");
  dom.resumenCampanaCarpeta.textContent = `Carpeta: ${carpetaCorta}`;

  if (dom.resumenUsuarioNombre) dom.resumenUsuarioNombre.textContent = obtenerNombreUsuarioActivo();
  if (dom.resumenUsuarioDni) dom.resumenUsuarioDni.textContent = "";

  guardarCacheEscaneoCampana(data);

  dom.statCampanaTotal.textContent = data.totalArchivos;
  dom.statCampanaSubidos.textContent = data.totalSubidos;
  dom.statCampanaFaltantes.textContent = data.totalPendientes;

  // Actualizar badges en los tabs de filtro
  dom.countBadgeTodos.textContent = data.totalArchivos;
  dom.countBadgeFaltantes.textContent = data.totalPendientes;
  dom.countBadgeSubidos.textContent = data.totalSubidos;

  // Actualizar badges en los tabs de filtro de Destinatario (PARA)
  if (data.archivos) {
    const totalArchivos = data.archivos.length;
    const countEmpresa = data.archivos.filter(a => esDestinoEmpresa(a)).length;
    const countNoEmpresa = totalArchivos - countEmpresa;

    if (dom.countDestTodos) dom.countDestTodos.textContent = totalArchivos;
    if (dom.countDestEmpresa) dom.countDestEmpresa.textContent = countEmpresa;
    if (dom.countDestNoEmpresa) dom.countDestNoEmpresa.textContent = countNoEmpresa;
  }

  dom.contenedorResultadoCampana.hidden = false;
  actualizarIndicadoresOrden();
  renderLotesPills();
  renderTablaArchivosCampana();
  actualizarEstadoBotonSubir();
}

function renderTablaArchivosCampana() {
  if (!state.campanaData || !state.campanaData.archivos) return;

  const filtrados = getArchivosVisibles();

  if (!filtrados.length) {
    dom.tablaArchivosCampanaBody.innerHTML = `<tr><td colspan="8" class="text-center" style="padding: 2rem; color: var(--gris-medio);">No hay archivos para el filtro seleccionado.</td></tr>`;
    actualizarEstadoBotonSubir();
    return;
  }

  dom.tablaArchivosCampanaBody.innerHTML = filtrados.map(item => {
    const isSubido = item.estado === "SUBIDO";
    const isError = item.estado === "ERROR" || item.estado === "FALLIDO";
    const isChecked = !isSubido && state.selectedFiles.has(item.nombre);
    const isEmpresa = esDestinoEmpresa(item);
    const rowClass = isSubido ? "row--subido" : (isChecked ? "row--selected" : (!isEmpresa ? "row--no-empresa" : ""));
    const ext = (item.nombre.split(".").pop() || "").toLowerCase();
    const isPdf = ext === "pdf";

    const urlPreview = `${getApiBaseUrl()}/api/comprobante-preview?campana=${encodeURIComponent(state.campanaActual)}&archivo=${encodeURIComponent(item.nombre)}`;

    // Casilla de la fila: desactivada en gris si ya está subido, interactiva si está pendiente
    const checkboxHtml = isSubido
      ? `<input type="checkbox" class="form-checkbox" disabled title="Comprobante ya subido al sistema" />`
      : `<input type="checkbox" class="form-checkbox check-archivo-item" data-nombre="${escaparAtributo(item.nombre)}" ${isChecked ? "checked" : ""} onchange="window.toggleSeleccionArchivo('${escaparAtributo(item.nombre)}', this.checked)" title="${isEmpresa ? 'Seleccionar para subir' : 'Atención: Destino NO es Empresa (en principio NO enviar)'}" />`;

    // Miniatura (Imagen) o ícono PDF
    const imagenHtml = isPdf
      ? `<a href="${urlPreview}" target="_blank" rel="noopener noreferrer" class="receipt-thumb-pdf" title="Abrir PDF en pantalla completa">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline></svg>
          <span>PDF</span>
        </a>`
      : `<a href="${urlPreview}" target="_blank" rel="noopener noreferrer" title="Clic para ver comprobante completo">
          <img src="${urlPreview}" alt="${escaparAtributo(item.nombre)}" class="receipt-thumb" loading="lazy" onerror="this.parentElement.innerHTML='<span style=\\'font-size:0.7rem;color:#94A3B8;\\'>DOC</span>'" />
        </a>`;

    // Destinatario leído del comprobante ("Cuenta destino" o "Para")
    // Cualquier variante de Perla Negra SRL se unifica como "Empresa"
    const dest = isEmpresa ? "Empresa" : (item.destinatario || "No identificado");
    const destClase = isEmpresa ? "dest-perla" : "dest-no-empresa";

    // Comprobación de importe (soporta tanto C1126 como 1126 sin la C):
    const matchNombre = item.nombre.match(/^[a-zA-Z]?\d{4}\s+([\d.]+)/i);
    const montoNombre = matchNombre ? normalizarMonto(matchNombre[1]) : normalizarMonto(item.monto);
    const montoDoc = (item.montoDoc !== undefined && item.montoDoc !== null) ? normalizarMonto(item.montoDoc) : null;

    // Solo se considera discrepancia si AMBOS importes fueron leídos y son numéricamente diferentes
    // (ej: si el nombre dice 6000 y el comprobante pone 6.000, ambos se normalizan a 6000 y coinciden)
    const hayDiscrepanciaReal = Boolean(
      montoNombre !== null &&
      montoDoc !== null &&
      montoNombre !== montoDoc
    );

    const claseTitulo = hayDiscrepanciaReal ? "receipt-file-title--mismatch" : "";
    const colorTitulo = hayDiscrepanciaReal 
      ? "#DC2626" 
      : (isSubido ? "#6B7280" : "var(--azul-kaizuna)");

    let motivoTooltip = "Importe correcto";
    if (hayDiscrepanciaReal) {
      motivoTooltip = `⚠️ Discrepancia real: El nombre dice $${montoNombre} pero el comprobante dice $${montoDoc}.`;
    } else if (montoNombre) {
      motivoTooltip = `Importe: $${montoNombre}`;
    }

    // Estado con inicial única y color: P (naranja), E (verde), F (rojo), V (azul)
    let badgeEstadoHtml = "";
    if (item.estado === "VERIFICADO") {
      const montoTxt = item.verificadoInfo && item.verificadoInfo.monto != null ? ` ($${Number(item.verificadoInfo.monto).toLocaleString("es-AR")})` : "";
      badgeEstadoHtml = `<span class="status-badge-initial status-badge--V" title="V: Verificado con Monto en la página de la empresa${montoTxt}">V</span>`;
    } else if (isSubido) {
      badgeEstadoHtml = `<span class="status-badge-initial status-badge--E" title="E: Enviado / Ya subido">E</span>`;
    } else if (isError) {
      badgeEstadoHtml = `<span class="status-badge-initial status-badge--F" title="F: Fallido / Error al subir">F</span>`;
    } else if (!isEmpresa) {
      badgeEstadoHtml = `<span class="status-badge-initial status-badge--B" title="B: Bloqueado (no es para la Empresa, no se sube)">B</span>`;
    } else {
      badgeEstadoHtml = `<span class="status-badge-initial status-badge--P" title="P: Pendiente de subir">P</span>`;
    }

    const esDuplicado = Boolean(item.duplicadoEnCampana || item.yaSubidoPorRef);
    let dupTooltip = "";
    if (item.yaSubidoPorRef) {
      dupTooltip = `⚠️ Posible duplicado: el código ${item.codigoReferencia} ya fue subido en ${item.yaSubidoPorRef.archivo} (${item.yaSubidoPorRef.campana}).`;
    } else if (item.duplicadoEnCampana) {
      dupTooltip = `⚠️ Posible duplicado: comparte código ${item.codigoReferencia} con ${(item.duplicadoConArchivos || []).join(", ")}.`;
    }

    return `
      <tr class="${rowClass}">
        <td class="text-center" style="width: 44px;">
          ${checkboxHtml}
        </td>
        <td>
          <div>
            <span class="${claseTitulo}" style="color: ${colorTitulo}; font-weight: 600; font-size: 0.92rem; cursor: pointer;" title="Clic para ver la ficha completa del comprobante" onclick="window.abrirFichaComprobante('${escaparAtributo(item.nombre)}')">
              ${escaparHtml(item.nombre)}
            </span>
            ${hayDiscrepanciaReal ? `<span class="mismatch-badge" title="${escaparAtributo(motivoTooltip)}">⚠️ Importe</span>` : ''}
            ${esDuplicado ? `<span class="dup-badge" title="${escaparAtributo(dupTooltip)}">⚠️ Duplicado</span>` : ''}
          </div>
          <div class="receipt-file-destinatario">
            <span class="destinatario-label">DESDE:</span>
            <span class="origen-val" title="${escaparAtributo(item.origen || 'No identificado')}">${escaparHtml(item.origen || 'No identificado')}</span>
            <span class="destinatario-divider">•</span>
            <span class="destinatario-label">PARA:</span>
            <span class="destinatario-val ${destClase}" title="${escaparAtributo(dest)}">
              ${escaparHtml(dest)} ${!isEmpresa ? "⚠️" : ""}
            </span>
          </div>
        </td>
        <td>
          <div style="font-weight: 500;">${escaparHtml(item.cliente || "—")}</div>
          ${item.monto ? `<div class="receipt-amount">$ ${escaparHtml(item.monto)}</div>` : ""}
        </td>
        <td class="text-center" style="font-size: 0.83rem; color: #334155; width: 110px;" title="${escaparHtml(item.lider || '')}">
          ${escaparHtml(item.lider ? (window.pncaLiderCorto ? window.pncaLiderCorto(item.lider) : item.lider) : "—")}
        </td>
        <td class="text-center" style="width: 64px;">
          <div class="receipt-thumb-wrap">
            ${imagenHtml}
          </div>
        </td>
        <td class="text-center" style="width: 64px;">
          ${(() => {
            const ep = item.estadoPedido || 'rojo';
            const color = ep === 'verde' ? '#16A34A' : (ep === 'azul' ? '#2563EB' : (ep === 'naranja' ? '#F97316' : '#DC2626'));
            const title = ep === 'verde'
              ? 'Tiene pedido en la campaña'
              : (ep === 'azul'
                ? `Pedido parecido: ${item.pedidoParecido || ''}`
                : (ep === 'naranja'
                  ? 'Tiene borrador en el sistema, pero no figura en pedidos'
                  : 'Sin pedido ni borrador en esta campaña'));
            if (ep === 'naranja') {
              return `<button type="button" onclick="window.verBorradorCliente('${escaparAtributo(item.cliente || '')}')" style="display: inline-block; width: 13px; height: 13px; border-radius: 3px; background-color: ${color}; border: none; padding: 0; cursor: pointer; vertical-align: middle;" title="Tiene borrador en el sistema — Clic para ver"></button>`;
            }
            return `<span style="display: inline-block; width: 13px; height: 13px; border-radius: 3px; background-color: ${color}; vertical-align: middle;" title="${escaparAtributo(title)}"></span>`;
          })()}
        </td>
        <td class="text-center" style="width: 82px;">
          ${item.registradoManual
            ? `<span style="display: inline-block; width: 12px; height: 12px; border-radius: 50%; background-color: #16A34A;" title="Cargado manualmente en la pestaña Registrados"></span>`
            : `<button type="button" onclick="abrirModalRegistrarDesdeArchivo('${escaparHtml(item.nombre).replace(/'/g, "\\'")}')" style="display: inline-block; width: 12px; height: 12px; border-radius: 50%; background-color: #DC2626; border: none; padding: 0; cursor: pointer; vertical-align: middle;" title="No registrado manualmente — Clic para registrar"></button>`}
        </td>
        <td class="text-center" style="width: 68px;">
          ${badgeEstadoHtml}
        </td>
      </tr>
    `;
  }).join("");

  actualizarEstadoBotonSubir();
}

window.toggleDestinatarioManual = toggleDestinatarioManual;

window.toggleSeleccionArchivo = function (nombre, checked) {
  if (checked) {
    if (state.selectedFiles.size >= state.tamanoLote) {
      mostrarAlertaCampana(`Solo podés seleccionar hasta ${state.tamanoLote} comprobantes por bloque para evitar saturar el servidor.`, "warning");
      const cb = document.querySelector(`.check-archivo-item[data-nombre="${CSS.escape(nombre)}"]`);
      if (cb) cb.checked = false;
      return;
    }
    state.selectedFiles.add(nombre);

    const item = state.campanaData?.archivos?.find(a => a.nombre === nombre);
    if (item && !esDestinoEmpresa(item)) {
      mostrarAlertaCampana(`⚠️ Advertencia: Seleccionaste "${nombre}" cuyo destino no es Empresa ("${item.destinatario || 'No identificado'}"). Recordá que los que no van a Empresa en principio no deben enviarse.`, "warning");
    } else if (item && (item.duplicadoEnCampana || item.yaSubidoPorRef)) {
      mostrarAlertaCampana(`⚠️ Posible duplicado: "${nombre}" comparte código de referencia (${item.codigoReferencia}) con otro comprobante. Verificá antes de subir.`, "warning");
    }
  } else {
    state.selectedFiles.delete(nombre);
  }

  // Reflejar cambio de fila seleccionada sin re-renderizar todo
  const tr = document.querySelector(`.check-archivo-item[data-nombre="${CSS.escape(nombre)}"]`)?.closest("tr");
  if (tr) {
    tr.classList.toggle("row--selected", checked);
  }

  actualizarEstadoBotonSubir();
};

function abrirModalRegistrar(preload = null) {
  const modal = document.getElementById("modal-registrar-comprobante");
  if (!modal) return;

  if (preload) {
    const elCampana = document.getElementById("manual-campana");
    const elNombre = document.getElementById("manual-nombre");
    const elImporte = document.getElementById("manual-importe");
    const elDestino = document.getElementById("manual-destino");
    const elLider = document.getElementById("manual-lider");
    const elFecha = document.getElementById("manual-fecha");

    if (elCampana && preload.campana) elCampana.value = preload.campana;
    if (elNombre && preload.cliente) elNombre.value = preload.cliente;
    if (elImporte && preload.monto) {
      const num = parseFloat(String(preload.monto).replace(/[^0-9.,]/g, "").replace(",", "."));
      if (!isNaN(num) && num > 0) elImporte.value = num;
    }
    if (elDestino && preload.destinatario) {
      const dest = /paola/i.test(preload.destinatario) ? "Paola (c)" : "Empresa";
      elDestino.value = dest;
    }
    if (elLider && preload.lider) {
      const opt = Array.from(elLider.options).find(o => o.value.toUpperCase() === String(preload.lider).toUpperCase());
      if (opt) elLider.value = opt.value;
    }
    if (elFecha && preload.fecha) {
      const m = String(preload.fecha).match(/(\d{4}-\d{2}-\d{2})/);
      if (m) elFecha.value = m[1];
    }
  }

  const previewBox = document.getElementById("modal-registrar-preview");
  const previewBody = document.getElementById("modal-registrar-preview-body");
  const previewLink = document.getElementById("modal-registrar-preview-link");
  const modalCard = document.getElementById("modal-registrar-card");

  if (previewBox && previewBody) {
    if (preload && preload.urlPreview) {
      previewBox.hidden = false;
      previewBox.style.display = "flex";
      if (previewLink) previewLink.href = preload.urlPreview;
      if (modalCard) modalCard.style.maxWidth = "1120px";

      if (preload.isPdf) {
        previewBody.innerHTML = `<iframe src="${preload.urlPreview}" style="width: 100%; height: 58vh; border: none; border-radius: 8px;"></iframe>`;
      } else {
        previewBody.innerHTML = `<img src="${preload.urlPreview}" alt="Comprobante" style="max-width: 100%; max-height: 60vh; object-fit: contain; border-radius: 6px;" />`;
      }
    } else {
      previewBox.hidden = true;
      previewBox.style.display = "none";
      previewBody.innerHTML = "";
      if (modalCard) modalCard.style.maxWidth = "820px";
    }
  }

  modal.hidden = false;
}

function cerrarModalRegistrar() {
  const modal = document.getElementById("modal-registrar-comprobante");
  if (modal) modal.hidden = true;
}

window.abrirModalRegistrar = abrirModalRegistrar;
window.cerrarModalRegistrar = cerrarModalRegistrar;

window.abrirModalRegistrarDesdeArchivo = function (nombre) {
  const item = state.campanaData?.archivos?.find(a => a.nombre === nombre);
  if (!item) {
    abrirModalRegistrar();
    return;
  }
  const ext = (item.nombre.split(".").pop() || "").toLowerCase();
  const isPdf = ext === "pdf";
  const campana = state.campanaActual || state.campanaData?.campana || "";
  const urlPreview = `${getApiBaseUrl()}/api/comprobante-preview?campana=${encodeURIComponent(campana)}&archivo=${encodeURIComponent(item.nombre)}`;

  abrirModalRegistrar({
    campana,
    cliente: item.cliente || "",
    monto: item.monto || "",
    destinatario: item.destinatario || "",
    lider: item.lider || "",
    fecha: item.fecha || "",
    urlPreview,
    isPdf,
  });
};

document.addEventListener("DOMContentLoaded", () => {
  const btnAbrir = document.getElementById("btn-abrir-registrar-comprobante");
  const btnCerrar = document.getElementById("btn-cerrar-modal-registrar");
  const modal = document.getElementById("modal-registrar-comprobante");

  if (btnAbrir) btnAbrir.addEventListener("click", () => abrirModalRegistrar());
  if (btnCerrar) btnCerrar.addEventListener("click", cerrarModalRegistrar);
  if (modal) {
    modal.addEventListener("click", (e) => {
      if (e.target === modal) cerrarModalRegistrar();
    });
  }
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && modal && !modal.hidden) {
      cerrarModalRegistrar();
    }
  });
});

/**
 * Procesa y sube comprobantes pendientes en bloques de hasta 10,
 * validando el DNI una sola vez para el bloque y aplicando pausas preventivas
 * para evitar saturar el servidor de Google Apps Script.
 * @param {boolean} forzarTodo Si es true, procesa todos los bloques pendientes de la campaña
 */
async function subirComprobantesFaltantes(forzarTodo = false, forzarNoEmpresa = false) {
  if (!state.campanaData || state.isUploadingBatch) return;

  let aSubir = [];
  if (!forzarTodo && state.selectedFiles.size > 0) {
    aSubir = state.campanaData.archivos.filter(
      a => a.estado === "PENDIENTE" && state.selectedFiles.has(a.nombre)
    );
    if (!forzarNoEmpresa) {
      aSubir = aSubir.filter(a => esDestinoEmpresa(a));
    }
  } else {
    // Si estamos viendo un bloque específico (ej: Bloque 1) y no se presiona "Subir Todo", subir los pendientes de ese bloque
    if (!forzarTodo && state.loteActual > 0) {
      aSubir = getArchivosVisibles().filter(a => a.estado === "PENDIENTE" && (forzarNoEmpresa || esDestinoEmpresa(a)));
    } else {
      // Subir Todo: todos los comprobantes pendientes de la campaña cuyo destino SEA Empresa (a menos que se fuerce)
      aSubir = state.campanaData.archivos.filter(a => a.estado === "PENDIENTE" && (forzarNoEmpresa || esDestinoEmpresa(a)));
    }
  }

  const omitidosNoEmpresa = state.campanaData.archivos.filter(a => a.estado === "PENDIENTE" && !esDestinoEmpresa(a)).length;

  if (!aSubir.length) {
    if (omitidosNoEmpresa > 0) {
      mostrarAlertaCampana(`No quedan comprobantes pendientes para Empresa por subir. Hay ${omitidosNoEmpresa} comprobante(s) pendiente(s) pero su destino NO es Empresa (están en ROJO y no deben enviarse).`, "warning");
    } else {
      mostrarAlertaCampana("No quedan comprobantes pendientes por subir en este bloque o campaña.", "info");
    }
    return;
  }

  // 1. Verificar si el DNI del usuario está configurado en .env
  const dni = (state.usuarioSubida.dni || "").replace(/[\s.\-_/\\,]/g, "").trim();
  if (!dni) {
    mostrarAlertaCampana(`⚠️ Falta configurar DNI_USUARIO en el archivo .env para el usuario ${state.usuarioSubida.nombre || "Paola Estévez"}. Editá el .env con el número de DNI y volvé a presionar Subir.`, "warning");
    return;
  }

  state.isUploadingBatch = true;
  if (dom.btnSubirTodo) {
    dom.btnSubirTodo.disabled = true;
    dom.btnSubirTodo.classList.add("is-loading");
  }
  if (dom.btnSubirFaltantes) {
    dom.btnSubirFaltantes.disabled = true;
    dom.btnSubirFaltantes.classList.add("is-loading");
  }
  if (dom.btnForzarSubida) {
    dom.btnForzarSubida.disabled = true;
    dom.btnForzarSubida.classList.add("is-loading");
  }
  dom.progresoSubidaCard.hidden = false;

  // 2. VERIFICACIÓN ÚNICA DEL DNI (igual que en catalogoperlanegra.com.ar/comprobantes)
  dom.progresoTitulo.textContent = `Validando DNI ${dni} en la web central...`;
  dom.progresoPorcentaje.textContent = `...`;
  dom.progresoArchivoActual.textContent = `Poniendo el DNI una sola vez para autorizar la subida del bloque...`;

  let clienteNombreVerificado = state.usuarioSubida.nombre || "Paola Estévez";
  try {
    const verifData = await fetchVerificarCliente(dni);
    if (verifData && verifData.ok && verifData.encontrado) {
      clienteNombreVerificado = verifData.vendedor || clienteNombreVerificado;
      state.usuarioSubida.nombreWeb = clienteNombreVerificado;
      state.usuarioSubida.verificadoEnWeb = true;
      renderUsuarioSubida();
    } else if (verifData && verifData.codigo === "no_encontrado") {
      dom.progresoSubidaCard.hidden = true;
      state.isUploadingBatch = false;
      if (dom.btnSubirTodo) dom.btnSubirTodo.classList.remove("is-loading");
      if (dom.btnSubirFaltantes) dom.btnSubirFaltantes.classList.remove("is-loading");
      mostrarAlertaCampana(`⚠️ El DNI ${dni} no figura en el padrón web de Perla Negra. Verificalo en el archivo .env`, "warning");
      return;
    }
  } catch (e) {
    console.warn("Verificación previa de DNI omitida por red:", e);
  }

  const total = aSubir.length;
  let exitosos = 0;
  let fallidos = 0;
  let procesados = 0;

  // Procesar en bloques de hasta 10 comprobantes
  const CHUNK_SIZE = state.tamanoLote;
  const totalLotes = Math.ceil(total / CHUNK_SIZE);

  for (let loteIdx = 0; loteIdx < totalLotes; loteIdx++) {
    const inicio = loteIdx * CHUNK_SIZE;
    const lote = aSubir.slice(inicio, inicio + CHUNK_SIZE);
    const nroLote = loteIdx + 1;

    for (let itemIdx = 0; itemIdx < lote.length; itemIdx++) {
      const item = lote[itemIdx];
      procesados++;
      const porcentaje = Math.round(((procesados - 1) / total) * 100);

      dom.progresoTitulo.textContent = `Subiendo comprobante ${procesados} de ${total} (Bloque ${nroLote}/${totalLotes}) • Cliente: ${clienteNombreVerificado}...`;
      dom.progresoPorcentaje.textContent = `${porcentaje}%`;
      dom.barraProgresoEnvio.style.width = `${porcentaje}%`;
      dom.progresoArchivoActual.textContent = `Archivo actual: ${item.nombre}`;

      // Reintento automático inteligente si Google Apps Script responde con "Demasiadas consultas" (código 'limite')
      let exito = false;
      let reintentos = 0;
      const MAX_REINTENTOS = 2;

      while (!exito && reintentos <= MAX_REINTENTOS) {
        try {
          const resJson = await postSubirComprobante({
            campana: state.campanaActual,
            rutaCompleta: item.rutaCompleta,
            nombreArchivo: item.nombre,
            dni: dni
          });

          if (resJson && resJson.ok) {
            exitosos++;
            exito = true;
            item.estado = "SUBIDO";
            item.subidoInfo = { subidoEl: new Date().toISOString() };
            state.selectedFiles.delete(item.nombre);

            state.campanaData.totalSubidos++;
            state.campanaData.totalPendientes--;
            renderResumenCampana(state.campanaData);
          } else if (resJson && resJson.codigo === "limite") {
            reintentos++;
            for (let s = 35; s > 0; s--) {
              dom.progresoArchivoActual.textContent = `⏳ Servidor ocupado (Demasiadas consultas). Esperando ${s}s para reintentar ${item.nombre} (intento ${reintentos}/${MAX_REINTENTOS})...`;
              await new Promise(r => setTimeout(r, 1000));
            }
          } else {
            console.warn(`Error al subir ${item.nombre}:`, resJson);
            break;
          }
        } catch (subidaErr) {
          console.error(`Error de red al subir ${item.nombre}:`, subidaErr);
          break;
        }
      }

      if (!exito) {
        fallidos++;
        item.estado = "ERROR";
      }

      // Pausa preventiva de seguridad de 2.5 segundos entre archivos del bloque (evita saturar el servidor)
      if (itemIdx < lote.length - 1) {
        dom.progresoArchivoActual.textContent = `Pausa preventiva anti-saturación (2.5s)...`;
        await new Promise(r => setTimeout(r, 2500));
      }
    }

    // Actualizar tabla al terminar este bloque de 10
    renderTablaArchivosCampana();
    renderLotesPills();

    // Pausa de enfriamiento de 10 segundos entre bloques de 10 (si quedan más bloques por procesar)
    if (loteIdx < totalLotes - 1) {
      for (let s = 10; s > 0; s--) {
        dom.progresoArchivoActual.textContent = `Bloque ${nroLote} completado. Pausa de seguridad de ${s}s antes del Bloque ${nroLote + 1}...`;
        await new Promise(r => setTimeout(r, 1000));
      }
    }
  }

  // Progreso completado al 100%
  dom.progresoPorcentaje.textContent = "100%";
  dom.barraProgresoEnvio.style.width = "100%";
  dom.progresoArchivoActual.textContent = `Subida finalizada: ${exitosos} subidos con éxito${fallidos > 0 ? `, ${fallidos} con error` : ""}.`;

  setTimeout(() => {
    dom.progresoSubidaCard.hidden = true;
  }, 4000);

  state.isUploadingBatch = false;
  if (dom.btnSubirTodo) dom.btnSubirTodo.classList.remove("is-loading");
  if (dom.btnSubirFaltantes) dom.btnSubirFaltantes.classList.remove("is-loading");
  if (dom.btnForzarSubida) dom.btnForzarSubida.classList.remove("is-loading");
  renderResumenCampana(state.campanaData);
  renderTablaArchivosCampana();
  renderLotesPills();
  actualizarEstadoBotonSubir();

  if (fallidos === 0) {
    const extraMsg = omitidosNoEmpresa > 0 ? ` (Se mantuvieron sin subir ${omitidosNoEmpresa} comprobante(s) por tener destino NO Empresa).` : "";
    mostrarAlertaCampana(`¡Éxito! Se subieron los ${exitosos} comprobantes para Empresa correctamente para ${clienteNombreVerificado} (DNI ${dni})${extraMsg}.`, "success");
  } else {
    mostrarAlertaCampana(`Subida finalizada: ${exitosos} exitosos, ${fallidos} con error o duplicados.`, "warning");
  }
}

function mostrarAlertaCampana(mensaje, tipo) {
  dom.estadoEscanearCampana.hidden = false;
  dom.estadoEscanearCampana.className = `alert-box alert-box--${tipo}`;
  dom.estadoEscanearCampana.textContent = mensaje;
}

function ocultarAlertaCampana() {
  dom.estadoEscanearCampana.hidden = true;
  dom.estadoEscanearCampana.textContent = "";
}

function setBotonConsultarCargando(cargando) {
  dom.btnConsultarBajar.classList.toggle("is-loading", cargando);
  dom.btnConsultarBajar.disabled = cargando;
}

function mostrarAlertaConsulta(mensaje, tipo) {
  dom.estadoConsulta.hidden = false;
  dom.estadoConsulta.className = `alert-box alert-box--${tipo}`;
  dom.estadoConsulta.textContent = mensaje;
}

function ocultarAlertaConsulta() {
  dom.estadoConsulta.hidden = true;
  dom.estadoConsulta.textContent = "";
}

/* Guardar DNI consultados recientemente */
function guardarDniReciente(dni, nombre) {
  try {
    let lista = JSON.parse(localStorage.getItem(STORAGE_KEY_RECENT_DNI) || "[]");
    lista = lista.filter((item) => item.dni !== dni);
    lista.unshift({ dni: dni, nombre: nombre });
    if (lista.length > 5) lista = lista.slice(0, 5);
    localStorage.setItem(STORAGE_KEY_RECENT_DNI, JSON.stringify(lista));
  } catch (e) {}
}

function renderRecentDnis() {
  try {
    const lista = JSON.parse(localStorage.getItem(STORAGE_KEY_RECENT_DNI) || "[]");
    if (!lista.length) {
      dom.quickDniContainer.hidden = true;
      return;
    }
    dom.quickDniContainer.hidden = false;
    dom.quickTagsList.innerHTML = lista.map((it) => `
      <button type="button" class="tag-btn" onclick="window.consultarDniRapido('${it.dni}')">
        ${it.dni} · ${escaparHtml(it.nombre.split(" ")[0])}
      </button>
    `).join("");
  } catch (e) {}
}

window.consultarDniRapido = function (dni) {
  dom.inputDniConsulta.value = dni;
  dom.btnConsultarBajar.disabled = false;
  dom.formConsulta.dispatchEvent(new Event("submit"));
};

window.abrirFichaComprobante = function(nombreArchivo) {
  const lista = (state.campanaData && state.campanaData.archivos) ? state.campanaData.archivos : [];
  const item = lista.find(a => a.nombre === nombreArchivo);
  if (!item) return;

  let modal = document.getElementById('modal-ficha-comprobante');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'modal-ficha-comprobante';
    modal.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,0.55);display:flex;align-items:center;justify-content:center;z-index:9999;padding:1rem;';
    modal.addEventListener('click', (e) => { if (e.target === modal) modal.style.display = 'none'; });
    document.body.appendChild(modal);
  }

  const destActual = item.destinatario || 'No identificado';
  const fmtBytes = (b) => b ? (b / 1024).toFixed(1) + ' KB' : '—';
  const fmtFecha = (f) => f ? new Date(f).toLocaleString('es-AR') : '—';
  const row = (label, val) => '<tr><th style="text-align:left;padding:0.45rem 0.75rem;background:#F8FAFC;color:#475569;font-size:0.82rem;border-bottom:1px solid #E2E8F0;width:38%;">' + label + '</th><td style="padding:0.45rem 0.75rem;font-size:0.85rem;border-bottom:1px solid #E2E8F0;word-break:break-word;">' + val + '</td></tr>';

  const urlPreview = `${getApiBaseUrl()}/api/comprobante-preview?campana=${encodeURIComponent(state.campanaActual)}&archivo=${encodeURIComponent(item.nombre)}`;
  const esPdf = String(item.nombre || '').toLowerCase().endsWith('.pdf');
  const previewHtml = esPdf
    ? '<iframe src="' + urlPreview + '" title="Vista previa PDF" style="width:100%;height:70vh;border:1px solid #E2E8F0;border-radius:0.65rem;background:#F8FAFC;"></iframe>'
    : '<img src="' + urlPreview + '" alt="' + escaparAtributo(item.nombre) + '" style="width:100%;max-height:70vh;object-fit:contain;border:1px solid #E2E8F0;border-radius:0.65rem;background:#F8FAFC;" />';

  modal.innerHTML =
    '<div style="background:#fff;border-radius:1rem;max-width:1080px;width:100%;max-height:90vh;overflow-y:auto;box-shadow:0 20px 40px rgba(0,0,0,0.2);padding:1.35rem;">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:1rem;margin-bottom:1rem;border-bottom:1px solid #E2E8F0;padding-bottom:0.75rem;">' +
        '<h3 style="margin:0;font-size:1.15rem;color:#0F172A;">Ficha Completa del Comprobante</h3>' +
        '<button type="button" onclick="document.getElementById(\'modal-ficha-comprobante\').style.display=\'none\'" style="border:none;background:#F1F5F9;border-radius:0.5rem;padding:0.35rem 0.7rem;cursor:pointer;font-weight:600;">✕</button>' +
      '</div>' +
      '<div style="display:grid;grid-template-columns:minmax(0,1.05fr) minmax(0,0.95fr);gap:1.25rem;align-items:start;">' +
        '<div>' +
          '<div style="margin-bottom:1rem;padding:0.75rem;background:#F8FAFC;border:1px solid #E2E8F0;border-radius:0.65rem;display:flex;align-items:center;justify-content:space-between;gap:0.75rem;flex-wrap:wrap;">' +
            '<label for="ficha-select-destino" style="font-weight:600;font-size:0.88rem;color:#1E293B;">Destino (Para):</label>' +
            '<select id="ficha-select-destino" style="padding:0.45rem 0.75rem;border:1px solid #CBD5E1;border-radius:0.5rem;font-size:0.88rem;background:#fff;min-width:200px;">' +
              '<option value="Empresa" ' + (destActual === 'Empresa' ? 'selected' : '') + '>Empresa (Perla Negra)</option>' +
              '<option value="Paola Estévez" ' + (destActual === 'Paola Estévez' ? 'selected' : '') + '>Paola Estévez</option>' +
              '<option value="No identificado" ' + (destActual !== 'Empresa' && destActual !== 'Paola Estévez' ? 'selected' : '') + '>No identificado</option>' +
            '</select>' +
          '</div>' +
          '<table style="width:100%;border-collapse:collapse;border:1px solid #E2E8F0;border-radius:0.5rem;overflow:hidden;"><tbody>' +
            row('Archivo', escaparHtml(item.nombre)) +
            row('Ruta Relativa', escaparHtml(item.rutaRelativa || '—')) +
            row('Estado', escaparHtml(item.estado || 'PENDIENTE')) +
            row('Líder', escaparHtml(item.lider ? (window.pncaLiderCorto ? window.pncaLiderCorto(item.lider) : item.lider) : '—')) +
            row('Cliente (Archivo)', escaparHtml(item.cliente || '—')) +
            row('Importe (Archivo)', item.monto != null ? '$ ' + escaparHtml(String(item.monto)) : '—') +
            row('Importe (OCR)', item.montoDoc != null ? '$ ' + escaparHtml(String(item.montoDoc)) : '—') +
            row('Banco Origen (OCR)', escaparHtml(item.origen || 'No identificado')) +
            row('Destino (Para)', escaparHtml(destActual)) +
            row('Código Referencia', escaparHtml(item.codigoReferencia || '—')) +
            row('Fecha Comprobante', escaparHtml(item.fecha || '—')) +
            row('Emisor / Realiza', escaparHtml(item.realiza || '—')) +
            row('Tamaño', fmtBytes(item.tamano)) +
            row('Modificado en Drive', fmtFecha(item.fechaModificacion)) +
            row('Verificado en Portal', item.verificadoInfo ? 'Sí ($' + Number(item.verificadoInfo.monto).toLocaleString('es-AR') + ')' : 'No') +
            row('Duplicados', (item.duplicadoConArchivos && item.duplicadoConArchivos.length) ? escaparHtml(item.duplicadoConArchivos.join(', ')) : 'Ninguno') +
          '</tbody></table>' +
        '</div>' +
        '<div style="position:sticky;top:0;">' +
          previewHtml +
        '</div>' +
      '</div>' +
    '</div>';
  modal.style.display = 'flex';
  document.getElementById('ficha-select-destino').addEventListener('change', (e) => {
    if (typeof window.toggleDestinatarioManual === 'function') {
      window.toggleDestinatarioManual(item.nombre, e.target.value);
    }
  });
};
