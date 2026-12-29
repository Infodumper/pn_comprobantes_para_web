/**
 * Módulo de Carga Manual v2.0
 * Comprobantes · Perla Negra SRL
 */

import {
  getApiBaseUrl,
  fetchDestinos,
  fetchLideres,
  fetchClientes,
  postNuevoCliente,
  fetchRegistrosManuales,
  postRegistroManual,
  deleteRegistroManual,
  cambiarEstadoRegistroManual
} from "./api-client.js?v=20261201_02";

import { API_URL, formatearMoneda, escaparHtml, escaparAtributo } from "./state.js?v=20261201_02";

const STORAGE_KEY_LAST_CAMPANA = "comprobantes_v2_last_campana";

/** Formatea una fecha YYYY-MM-DD a dd-mm-aa. */
function formatearFechaCorta(fechaStr) {
  if (!fechaStr) return "—";
  const m = String(fechaStr).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}-${m[2]}-${m[1].slice(2)}`;
  return fechaStr;
}

const manualState = {
  destinos: [],
  lideres: [],
  clientes: [],
  registros: [],
  filtros: {
    campana: "todas",
    lider: "todos",
    destino: "todos",
    archivo: "todos",
    estado: "todos",
    texto: ""
  },
  orden: {
    campo: "campana",
    asc: false
  }
};

export async function setupManualModule() {
  const form = document.getElementById("form-registro-manual");
  if (!form) return;

  const inputCampana = document.getElementById("manual-campana");
  const inputFecha = document.getElementById("manual-fecha");
  const inputNombre = document.getElementById("manual-nombre");
  const inputImporte = document.getElementById("manual-importe");
  const selectDestino = document.getElementById("manual-destino");
  const selectLider = document.getElementById("manual-lider");
  const selectEstado = document.getElementById("manual-estado");
  const inputObservaciones = document.getElementById("manual-observaciones");
  const btnLimpiar = document.getElementById("btn-limpiar-manual");
  const btnExportarExcel = document.getElementById("btn-exportar-excel-manual");
  const estadoAlerta = document.getElementById("estado-registro-manual");

  // Modal Nuevo Cliente
  const modalCliente = document.getElementById("modal-nuevo-cliente");
  const btnModalCliente = document.getElementById("btn-modal-nuevo-cliente");
  const btnCerrarModalCliente = document.getElementById("btn-cerrar-modal-cliente");
  const formNuevoCliente = document.getElementById("form-nuevo-cliente");
  const inputNuevoNombre = document.getElementById("nuevo-cliente-nombre");
  const inputNuevoDni = document.getElementById("nuevo-cliente-dni");
  const estadoNuevoCliente = document.getElementById("estado-nuevo-cliente");

  // Filtros
  const filtroCampana = document.getElementById("filtro-manual-campana");
  const filtroLider = document.getElementById("filtro-manual-lider");
  if (window.PncaMultiSelect) {
    if (filtroCampana) window.PncaMultiSelect.enhance(filtroCampana, { labelAll: "Todas las campañas" });
    if (filtroLider) window.PncaMultiSelect.enhance(filtroLider, { labelAll: "Todos los líderes", labelUnit: "líderes", maxInlineLabels: 1 });
  }
  const filtroDestino = document.getElementById("filtro-manual-destino");
  const filtroArchivo = document.getElementById("filtro-manual-archivo");
  const filtroEstado = document.getElementById("filtro-manual-estado");
  const filtroTexto = document.getElementById("filtro-manual-texto");
  const statBoxSinArchivo = document.getElementById("box-stat-sin-archivo");

  // Toggle colapsar / expandir tarjetas
  const btnToggleForm = document.getElementById("btn-toggle-form-manual");
  const headerForm = document.getElementById("header-form-manual");
  const bodyForm = document.getElementById("body-form-manual");
  const btnToggleTabla = document.getElementById("btn-toggle-tabla-manual");
  const headerTabla = document.getElementById("header-tabla-manual");
  const bodyTabla = document.getElementById("body-tabla-manual");
  const btnToggleFiltros = document.getElementById("btn-toggle-filtros-manual");
  const headerFiltros = document.getElementById("header-filtros-manual");
  const bodyFiltros = document.getElementById("body-filtros-manual");

  // Autocompletado interactivo de Clientes
  const dropdownClientes = document.getElementById("clientes-autocomplete-dropdown");
  let selectedIndex = -1;
  let currentMatches = [];

  // Pre-cargar valores por defecto
  const hoyIso = new Date().toISOString().split("T")[0];
  if (inputFecha && !inputFecha.value) inputFecha.value = hoyIso;

  const ultimaCampana = (localStorage.getItem(STORAGE_KEY_LAST_CAMPANA) || "1126").replace(/^C/i, "");
  if (inputCampana && !inputCampana.value) inputCampana.value = ultimaCampana;

  // Cargar datos iniciales desde el backend
  await cargarCatalogos();
  window.recargarRegistrosManuales = cargarRegistros;
  await cargarRegistros();

  function normalizarTexto(txt) {
    return (txt || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .trim();
  }

  function cerrarDropdown() {
    if (dropdownClientes) {
      dropdownClientes.hidden = true;
      dropdownClientes.innerHTML = "";
    }
    selectedIndex = -1;
    currentMatches = [];
  }

  function seleccionarCliente(nombre) {
    if (inputNombre) {
      inputNombre.value = nombre;
    }
    cerrarDropdown();
    if (inputImporte) {
      inputImporte.focus();
      inputImporte.select();
    }
  }

  function resaltarCoincidencia(texto, query) {
    if (!query) return escaparHtml(texto);
    const normTexto = normalizarTexto(texto);
    const normQuery = normalizarTexto(query);
    const idx = normTexto.indexOf(normQuery);
    if (idx === -1) return escaparHtml(texto);

    const antes = texto.substring(0, idx);
    const match = texto.substring(idx, idx + query.length);
    const despues = texto.substring(idx + query.length);
    return `${escaparHtml(antes)}<mark>${escaparHtml(match)}</mark>${escaparHtml(despues)}`;
  }

  function actualizarAutocompletadoClientes(forzarApertura = false) {
    if (!inputNombre || !dropdownClientes) return;
    const rawVal = (inputNombre.value || "").trim();
    const query = normalizarTexto(rawVal);

    if (query.length < 1 && !forzarApertura) {
      cerrarDropdown();
      return;
    }

    let starts = [];
    let contains = [];

    if (query.length === 0) {
      currentMatches = manualState.clientes.slice(0, 35);
    } else {
      for (const c of manualState.clientes) {
        const normNombre = normalizarTexto(c.nombre);
        const nroStr = c.nro_cliente ? String(c.nro_cliente) : "";
        if (normNombre.startsWith(query) || nroStr.startsWith(query)) {
          starts.push(c);
        } else if (normNombre.includes(query) || nroStr.includes(query)) {
          contains.push(c);
        }
        if (starts.length + contains.length >= 50) break;
      }
      currentMatches = [...starts, ...contains].slice(0, 35);
    }

    selectedIndex = -1;

    if (currentMatches.length === 0) {
      dropdownClientes.innerHTML = `
        <div class="autocomplete-empty">
          <div>No se encontró <strong>"${escaparHtml(rawVal)}"</strong> en la base de datos PostgreSQL.</div>
          <button type="button" class="autocomplete-empty-action" id="btn-crear-cliente-inline">
            ➕ Crear "${escaparHtml(rawVal.toUpperCase())}" como nuevo cliente
          </button>
        </div>
      `;
      dropdownClientes.hidden = false;

      const btnInline = document.getElementById("btn-crear-cliente-inline");
      if (btnInline) {
        btnInline.addEventListener("click", () => {
          cerrarDropdown();
          if (modalCliente) {
            modalCliente.hidden = false;
            if (inputNuevoNombre) {
              inputNuevoNombre.value = rawVal.toUpperCase();
              inputNuevoNombre.focus();
            }
          }
        });
      }
      return;
    }

    const headerHtml = `
      <div class="autocomplete-header">
        <span>${query.length === 0 ? `Catálogo (${manualState.clientes.length} clientes)` : `Resultados (${currentMatches.length})`}</span>
        <span class="autocomplete-hint">${query.length === 0 ? "Escribí nombre o nro de cuenta" : "Clic o Enter para elegir"}</span>
      </div>
    `;

    const itemsHtml = currentMatches.map((c, i) => `
      <div class="autocomplete-item" data-index="${i}" data-nombre="${escaparHtml(c.nombre)}">
        <div class="autocomplete-item-main">
          <span>${query.length > 0 ? resaltarCoincidencia(c.nombre, rawVal) : escaparHtml(c.nombre)}</span>
        </div>
        <div class="autocomplete-item-tags">
          ${c.nro_cliente ? `<span class="autocomplete-item-meta" title="Nro de Cliente">Cta: ${escaparHtml(String(c.nro_cliente))}</span>` : ""}
          ${c.telefono ? `<span class="autocomplete-item-meta autocomplete-item-meta--phone" title="Teléfono">📞 ${escaparHtml(c.telefono)}</span>` : ""}
          ${c.dni ? `<span class="autocomplete-item-meta" title="DNI">DNI: ${escaparHtml(c.dni)}</span>` : ""}
        </div>
      </div>
    `).join("");

    dropdownClientes.innerHTML = headerHtml + itemsHtml;
    dropdownClientes.hidden = false;

    dropdownClientes.querySelectorAll(".autocomplete-item").forEach((itemEl) => {
      itemEl.addEventListener("mousedown", (e) => {
        e.preventDefault();
        const nom = itemEl.getAttribute("data-nombre");
        if (nom) seleccionarCliente(nom);
      });
    });
  }

  function actualizarSeleccionVisual() {
    if (!dropdownClientes) return;
    const items = dropdownClientes.querySelectorAll(".autocomplete-item");
    items.forEach((itemEl, idx) => {
      if (idx === selectedIndex) {
        itemEl.classList.add("is-selected");
        itemEl.scrollIntoView({ block: "nearest" });
      } else {
        itemEl.classList.remove("is-selected");
      }
    });
  }

  const btnToggleClientes = document.getElementById("btn-toggle-clientes");
  if (btnToggleClientes) {
    btnToggleClientes.addEventListener("click", (e) => {
      e.stopPropagation();
      if (dropdownClientes && !dropdownClientes.hidden) {
        cerrarDropdown();
      } else {
        if (inputNombre) inputNombre.focus();
        actualizarAutocompletadoClientes(true);
      }
    });
  }

  if (inputNombre) {
    inputNombre.addEventListener("input", () => actualizarAutocompletadoClientes(true));
    inputNombre.addEventListener("focus", () => actualizarAutocompletadoClientes(true));
    inputNombre.addEventListener("click", () => actualizarAutocompletadoClientes(true));
    inputNombre.addEventListener("keydown", (e) => {
      if (!dropdownClientes || dropdownClientes.hidden || currentMatches.length === 0) {
        if (e.key === "ArrowDown") {
          actualizarAutocompletadoClientes(true);
        }
        return;
      }

      if (e.key === "ArrowDown") {
        e.preventDefault();
        selectedIndex = (selectedIndex + 1) % currentMatches.length;
        actualizarSeleccionVisual();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        selectedIndex = (selectedIndex - 1 + currentMatches.length) % currentMatches.length;
        actualizarSeleccionVisual();
      } else if (e.key === "Enter" || e.key === "Tab") {
        if (selectedIndex >= 0 && selectedIndex < currentMatches.length) {
          e.preventDefault();
          seleccionarCliente(currentMatches[selectedIndex].nombre);
        } else if (currentMatches.length === 1 && e.key === "Enter") {
          e.preventDefault();
          seleccionarCliente(currentMatches[0].nombre);
        }
      } else if (e.key === "Escape") {
        cerrarDropdown();
      }
    });
  }

  // Cerrar dropdown si se hace click fuera
  document.addEventListener("click", (e) => {
    if (!e.target.closest(".autocomplete-container")) {
      cerrarDropdown();
    }
  });

  // 1. Envío del Formulario de Registro
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    let campana = (inputCampana.value || "").trim().toUpperCase();
    if (campana.startsWith("C")) campana = campana.substring(1);
    const fecha = inputFecha.value || hoyIso;
    const nombre = (inputNombre.value || "").trim().toUpperCase();
    const importe = parseFloat(inputImporte.value);
    const destino = selectDestino ? selectDestino.value : "Empresa";
    const lider = (selectLider ? selectLider.value : "ESTEVEZ PAOLA") || "ESTEVEZ PAOLA";
    const estado = (selectEstado ? selectEstado.value : "activo") || "activo";
    const observaciones = (inputObservaciones?.value || "").trim();

    if (!campana || !nombre || isNaN(importe) || importe <= 0 || !destino) {
      mostrarAlerta("Por favor completá todos los campos obligatorios (*).", "warning");
      return;
    }

    try {
      const res = await postRegistroManual({
        campana,
        fecha,
        nombre,
        importe,
        destino,
        lider,
        observaciones,
        estado
      });

      if (res && res.ok && res.registro) {
        // Recordar la campaña para las próximas cargas automáticas
        localStorage.setItem(STORAGE_KEY_LAST_CAMPANA, campana);

        // Si el cliente no estaba en el catálogo, agregarlo en memoria
        if (!manualState.clientes.some((c) => c.nombre === nombre)) {
          manualState.clientes.push({ id: Date.now(), nombre });
          manualState.clientes.sort((a, b) => a.nombre.localeCompare(b.nombre));
        }

        // Si el líder no estaba en el catálogo, agregarlo
        if (!manualState.lideres.some((l) => l.nombre === lider)) {
          manualState.lideres.push({ id: Date.now(), nombre: lider });
          renderLideresSelect();
        }

        manualState.registros.unshift(res.registro);
        actualizarFiltrosSelectores();
        renderTablaManual();
        await cargarRegistros();
        window.dispatchEvent(new CustomEvent("comprobantes:manual-actualizado"));

        // Limpiar campos y cerrar dropdown sin enfocar inputNombre
        inputNombre.value = "";
        inputImporte.value = "";
        if (inputObservaciones) inputObservaciones.value = "";
        cerrarDropdown();

        if (typeof window.cerrarModalRegistrar === "function") {
          window.cerrarModalRegistrar();
        }

        const modalExito = document.getElementById("modal-registro-exito");
        const msgExito = document.getElementById("modal-registro-exito-msg");
        const btnCerrarExito = document.getElementById("btn-cerrar-modal-exito");
        if (modalExito && msgExito) {
          msgExito.textContent = `Comprobante de ${nombre} por ${formatearMoneda(importe)} registrado con éxito.`;
          modalExito.hidden = false;
          const cerrarExito = () => { modalExito.hidden = true; };
          if (btnCerrarExito) btnCerrarExito.onclick = cerrarExito;
          modalExito.onclick = (ev) => { if (ev.target === modalExito) cerrarExito(); };
        } else {
          mostrarAlerta(`✓ Comprobante de ${nombre} por ${formatearMoneda(importe)} registrado con éxito.`, "success");
        }
      } else {
        mostrarAlerta(`Error: ${res.error || "No se pudo guardar el registro"}`, "danger");
      }
    } catch (err) {
      console.error("Error guardando comprobante manual:", err);
      mostrarAlerta("Error al conectar con el servidor local.", "danger");
    }
  });

  // 2. Botón Limpiar
  if (btnLimpiar) {
    btnLimpiar.addEventListener("click", () => {
      inputNombre.value = "";
      inputImporte.value = "";
      if (inputObservaciones) inputObservaciones.value = "";
      if (selectEstado) selectEstado.value = "activo";
      inputFecha.value = hoyIso;
      if (selectLider) {
        const def = manualState.lideres.find((l) => l.nombre === "ESTEVEZ PAOLA") || manualState.lideres[0];
        if (def) selectLider.value = def.nombre;
      }
      cerrarDropdown();
      ocultarAlerta();
      inputNombre.focus();
    });
  }

  // 3. Modal Nuevo Cliente
  if (btnModalCliente && modalCliente) {
    btnModalCliente.addEventListener("click", () => {
      modalCliente.hidden = false;
      if (inputNuevoNombre) {
        inputNuevoNombre.value = (inputNombre.value || "").trim().toUpperCase();
        inputNuevoNombre.focus();
      }
      if (estadoNuevoCliente) estadoNuevoCliente.hidden = true;
    });
  }

  if (btnCerrarModalCliente && modalCliente) {
    btnCerrarModalCliente.addEventListener("click", () => {
      modalCliente.hidden = true;
    });
  }

  if (modalCliente) {
    modalCliente.addEventListener("click", (e) => {
      if (e.target === modalCliente) modalCliente.hidden = true;
    });
  }

  if (formNuevoCliente) {
    formNuevoCliente.addEventListener("submit", async (e) => {
      e.preventDefault();
      const nom = (inputNuevoNombre.value || "").trim().toUpperCase();
      const dni = (inputNuevoDni.value || "").trim();
      if (!nom) return;

      try {
        const res = await postNuevoCliente(nom, dni);
        if (res && res.ok && res.cliente) {
          if (!manualState.clientes.some((c) => c.nombre === nom)) {
            manualState.clientes.push(res.cliente);
            manualState.clientes.sort((a, b) => a.nombre.localeCompare(b.nombre));
          }
          if (inputNombre) {
            inputNombre.value = nom;
          }
          cerrarDropdown();
          modalCliente.hidden = true;
          inputImporte.focus();
        }
      } catch (err) {
        console.error("Error creando cliente:", err);
      }
    });
  }

  // 4. Filtros
  if (filtroCampana) {
    filtroCampana.addEventListener("change", (e) => {
      manualState.filtros.campana = e.target.value;
      actualizarFiltroLideresManual();
      renderTablaManual();
    });
  }

  if (filtroLider) {
    filtroLider.addEventListener("change", (e) => {
      manualState.filtros.lider = e.target.value;
      renderTablaManual();
    });
  }

  if (filtroDestino) {
    filtroDestino.addEventListener("change", (e) => {
      manualState.filtros.destino = e.target.value;
      renderTablaManual();
    });
  }

  if (filtroArchivo) {
    filtroArchivo.addEventListener("change", (e) => {
      manualState.filtros.archivo = e.target.value;
      renderTablaManual();
    });
  }

  if (filtroEstado) {
    filtroEstado.addEventListener("change", (e) => {
      manualState.filtros.estado = e.target.value;
      renderTablaManual();
    });
  }

  if (statBoxSinArchivo) {
    statBoxSinArchivo.addEventListener("click", () => {
      if (manualState.filtros.archivo === "sin_archivo") {
        manualState.filtros.archivo = "todos";
      } else {
        manualState.filtros.archivo = "sin_archivo";
      }
      if (filtroArchivo) filtroArchivo.value = manualState.filtros.archivo;
      renderTablaManual();
    });
  }

  if (filtroTexto) {
    filtroTexto.addEventListener("input", (e) => {
      manualState.filtros.texto = (e.target.value || "").toLowerCase().trim();
      renderTablaManual();
    });
  }

  // Colapsar y expandir Formulario
  function toggleFormCollapse() {
    if (!bodyForm) return;
    const isHidden = bodyForm.classList.toggle("is-collapsed");
    const icon = btnToggleForm ? btnToggleForm.querySelector(".toggle-icon") : null;
    if (icon) icon.textContent = isHidden ? "▼" : "▲";
  }
  if (btnToggleForm) btnToggleForm.addEventListener("click", (e) => { e.stopPropagation(); toggleFormCollapse(); });
  if (headerForm) headerForm.addEventListener("click", toggleFormCollapse);

  // Colapsar y expandir Tabla
  function toggleTablaCollapse() {
    if (!bodyTabla) return;
    const isHidden = bodyTabla.classList.toggle("is-collapsed");
    const icon = btnToggleTabla ? btnToggleTabla.querySelector(".toggle-icon") : null;
    if (icon) icon.textContent = isHidden ? "▼" : "▲";
  }
  if (btnToggleTabla) btnToggleTabla.addEventListener("click", (e) => { e.stopPropagation(); toggleTablaCollapse(); });
  if (headerTabla) headerTabla.addEventListener("click", toggleTablaCollapse);

  // Colapsar y expandir Filtros
  function toggleFiltrosCollapse() {
    if (!bodyFiltros) return;
    const isHidden = bodyFiltros.classList.toggle("is-collapsed");
    if (headerFiltros) headerFiltros.classList.toggle("is-collapsed", isHidden);
    const icon = btnToggleFiltros ? btnToggleFiltros.querySelector(".toggle-icon") : null;
    if (icon) icon.textContent = isHidden ? "▼" : "▲";
  }
  if (btnToggleFiltros) btnToggleFiltros.addEventListener("click", (e) => { e.stopPropagation(); toggleFiltrosCollapse(); });
  if (headerFiltros) headerFiltros.addEventListener("click", toggleFiltrosCollapse);

  // 4.1 Botón Exportar Excel con filtros y orden activo
  if (btnExportarExcel) {
    btnExportarExcel.addEventListener("click", () => {
      const selCamps = window.PncaMultiSelect ? window.PncaMultiSelect.getSelected("filtro-manual-campana") : [];
      const selLids = window.PncaMultiSelect ? window.PncaMultiSelect.getSelected("filtro-manual-lider") : [];
      const campana = selCamps.length > 0 ? selCamps.join(",") : ((filtroCampana ? filtroCampana.value : manualState.filtros.campana) || "todas");
      const lider = selLids.length > 0 ? selLids.join(",") : ((filtroLider ? filtroLider.value : manualState.filtros.lider) || "todos");
      const destino = (filtroDestino ? filtroDestino.value : manualState.filtros.destino) || "todos";
      const archivo = (filtroArchivo ? filtroArchivo.value : manualState.filtros.archivo) || "todos";
      const estado = (filtroEstado ? filtroEstado.value : manualState.filtros.estado) || "todos";
      const q = (filtroTexto ? filtroTexto.value : manualState.filtros.texto) || "";
      const orden = manualState.orden.campo || "campana";
      const asc = manualState.orden.asc !== false;

      const params = new URLSearchParams({
        campana,
        lider,
        destino,
        archivo,
        estado,
        q,
        orden,
        asc: asc ? "true" : "false"
      });
      window.location.href = `${getApiBaseUrl()}/api/exportar-excel-manual?${params.toString()}`;
    });
  }

  // 5. Botones de Orden Rápido
  document.querySelectorAll(".sort-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      const campo = btn.getAttribute("data-sort");
      if (manualState.orden.campo === campo) {
        manualState.orden.asc = !manualState.orden.asc;
      } else {
        manualState.orden.campo = campo;
        manualState.orden.asc = true;
      }
      actualizarIndicadoresOrden();
      renderTablaManual();
    });
  });

  // Cabeceras de tabla clickeables para ordenar
  document.querySelectorAll("#seccion-registrar .th-clickable").forEach((th) => {
    th.addEventListener("click", () => {
      const campo = th.getAttribute("data-sort");
      if (manualState.orden.campo === campo) {
        manualState.orden.asc = !manualState.orden.asc;
      } else {
        manualState.orden.campo = campo;
        manualState.orden.asc = true;
      }
      actualizarIndicadoresOrden();
      renderTablaManual();
    });
  });

  // Funciones internas auxiliares
  function mostrarAlerta(msg, tipo = "info") {
    if (!estadoAlerta) return;
    estadoAlerta.hidden = false;
    estadoAlerta.className = `alert-box alert-box--${tipo}`;
    estadoAlerta.textContent = msg;
  }

  function ocultarAlerta() {
    if (!estadoAlerta) return;
    estadoAlerta.hidden = true;
    estadoAlerta.textContent = "";
  }
}

async function cargarCatalogos() {
  try {
    const [resDestinos, resLideres, resClientes] = await Promise.all([
      fetchDestinos().catch(() => ({ destinos: [] })),
      fetchLideres().catch(() => ({ lideres: [] })),
      fetchClientes().catch(() => ({ clientes: [] }))
    ]);

    if (resDestinos && resDestinos.ok && resDestinos.destinos) {
      manualState.destinos = resDestinos.destinos;
      renderDestinosSelect();
    }

    if (resLideres && resLideres.ok && resLideres.lideres) {
      manualState.lideres = resLideres.lideres;
      renderLideresSelect();
    }

    if (resClientes && resClientes.ok && resClientes.clientes) {
      manualState.clientes = resClientes.clientes;
    }
  } catch (e) {
    console.warn("No se pudieron cargar todos los catálogos de carga manual:", e);
  }
}

async function cargarRegistros() {
  try {
    const res = await fetchRegistrosManuales();
    if (res && res.ok && Array.isArray(res.registros)) {
      manualState.registros = res.registros;
      actualizarFiltrosSelectores();
      renderTablaManual();
    }
  } catch (e) {
    console.warn("No se pudieron cargar los registros manuales:", e);
    const tbody = document.getElementById("tabla-manual-body");
    if (tbody) {
      tbody.innerHTML = `
        <tr>
          <td colspan="9" class="text-center" style="padding: 2rem 1rem; color: #DC2626;">
            <strong>No se pudo conectar con la API de Comprobantes v2 (${escaparHtml(getApiBaseUrl() || window.location.origin)}).</strong><br/>
            <span style="font-size: 0.85rem; color: var(--gris-medio);">Verificá que el servidor de comprobantes_v2 esté corriendo en el puerto 8086.</span>
          </td>
        </tr>
      `;
    }
  }
}

function renderDestinosSelect() {
  const sel = document.getElementById("manual-destino");
  if (!sel) return;
  const iconFor = (n) => n === "Empresa" ? "🏢 " : (/\(e\)/i.test(n) ? "💵 " : "🏦 ");
  sel.innerHTML = manualState.destinos.map((d) => `
    <option value="${escaparHtml(d.nombre)}">${iconFor(d.nombre)}${escaparHtml(d.nombre)}</option>
  `).join("");
}

function renderLideresSelect() {
  const sel = document.getElementById("manual-lider");
  if (!sel) return;
  const currentVal = sel.value;
  sel.innerHTML = manualState.lideres.map((l) => `
    <option value="${escaparHtml(l.nombre)}">${escaparHtml(l.nombre)}</option>
  `).join("");

  if (currentVal && manualState.lideres.some((l) => l.nombre === currentVal)) {
    sel.value = currentVal;
  } else if (manualState.lideres.length > 0) {
    const def = manualState.lideres.find((l) => l.nombre === "ESTEVEZ PAOLA") || manualState.lideres[0];
    if (def) sel.value = def.nombre;
  }
}

function actualizarFiltrosSelectores() {
  // 1. Selector de Campañas
  const selCamp = document.getElementById("filtro-manual-campana");
  if (selCamp) {
    const campanasUnicas = Array.from(new Set(manualState.registros.map((r) => r.campana).filter(Boolean))).sort();
    const actualVal = selCamp.value;
    selCamp.innerHTML = `
      <option value="todas">Todas las Campañas</option>
      ${campanasUnicas.map((c) => `<option value="${escaparHtml(c)}">${escaparHtml(c)}</option>`).join("")}
    `;
    if (campanasUnicas.includes(actualVal)) selCamp.value = actualVal;
  }

  // 2. Selector de Líderes (acotado a las campañas seleccionadas)
  actualizarFiltroLideresManual();
}

function actualizarFiltroLideresManual() {
  const selLider = document.getElementById("filtro-manual-lider");
  if (!selLider) return;

  const prevLids = window.PncaMultiSelect
    ? window.PncaMultiSelect.getSelected(selLider)
    : (selLider.value && selLider.value !== "todos" ? [selLider.value] : []);

  const base = window.PncaMultiSelect
    ? manualState.registros.filter((r) => window.PncaMultiSelect.matches("filtro-manual-campana", r.campana))
    : (manualState.filtros.campana && manualState.filtros.campana !== "todas"
        ? manualState.registros.filter((r) => r.campana === manualState.filtros.campana)
        : manualState.registros);

  const lideresUnicos = Array.from(new Set(
    base.map((r) => r.lider).filter(Boolean)
  )).sort((a, b) => a.localeCompare(b, "es"));

  selLider.innerHTML = `
    <option value="todos">Todos los Líderes</option>
    ${lideresUnicos.map((l) => `<option value="${escaparHtml(l)}">${escaparHtml(l)}</option>`).join("")}
  `;

  const validos = prevLids.filter((l) => lideresUnicos.includes(l));
  if (window.PncaMultiSelect) {
    window.PncaMultiSelect.setSelected(selLider, validos, true);
  } else {
    selLider.value = validos[0] || "todos";
  }
}

function actualizarIndicadoresOrden() {
  const campoActual = manualState.orden.campo;
  const asc = manualState.orden.asc;

  // Actualizar sort pills
  document.querySelectorAll(".sort-pill").forEach((btn) => {
    const campo = btn.getAttribute("data-sort");
    const esActivo = campo === campoActual;
    btn.classList.toggle("is-active", esActivo);
    const arrow = btn.querySelector(".sort-arrow");
    if (arrow) {
      arrow.textContent = esActivo ? (asc ? "▲" : "▼") : "⇅";
    }
  });

  // Actualizar th-clickable
  document.querySelectorAll("#seccion-registrar .th-clickable").forEach((th) => {
    const campo = th.getAttribute("data-sort");
    const esActivo = campo === campoActual;
    const ind = th.querySelector(".sort-indicator");
    if (ind) {
      ind.textContent = esActivo ? (asc ? "▲" : "▼") : "⇅";
      ind.style.color = esActivo ? "var(--azul-kaizuna)" : "";
      ind.style.fontWeight = esActivo ? "700" : "";
    }
  });
}

function renderTablaManual() {
  const tbody = document.getElementById("tabla-manual-body");
  const statTotal = document.getElementById("stat-manual-total");
  const statMonto = document.getElementById("stat-manual-monto");
  if (!tbody) return;

  // Filtrado
  const f = manualState.filtros;
  let filtrados = manualState.registros.filter((r) => {
    if (window.PncaMultiSelect) {
      if (!window.PncaMultiSelect.matches("filtro-manual-campana", r.campana)) return false;
      const selLids = window.PncaMultiSelect.getSelected("filtro-manual-lider");
      if (selLids.length > 0 && !selLids.includes(r.lider)) return false;
    } else {
      if (f.campana !== "todas" && r.campana !== f.campana) return false;
      if (f.lider !== "todos" && r.lider !== f.lider) return false;
    }
    if (f.destino !== "todos" && r.destino !== f.destino) return false;
    if (f.archivo === "sin_archivo" && r.tieneArchivo) return false;
    if (f.archivo === "con_archivo" && !r.tieneArchivo) return false;
    if (f.estado !== "todos") {
      const rEstado = String(r.estado || "activo").toLowerCase();
      if (rEstado !== f.estado) return false;
    }
    if (f.texto) {
      const txt = `${r.nombre} ${r.campana} ${r.lider} ${r.importe} ${r.observaciones || ''} ${r.estado || ''}`.toLowerCase();
      if (!txt.includes(f.texto)) return false;
    }
    return true;
  });

  // Ordenamiento
  const campo = manualState.orden.campo;
  const factor = manualState.orden.asc ? 1 : -1;

  filtrados.sort((a, b) => {
    let valA = a[campo] || "";
    let valB = b[campo] || "";

    if (campo === "importe") {
      return (Number(valA) - Number(valB)) * factor;
    }
    if (campo === "estado") {
      const estA = String(a.estado || "activo").toLowerCase();
      const estB = String(b.estado || "activo").toLowerCase();
      return estA.localeCompare(estB) * factor;
    }
    if (typeof valA === "string") {
      return valA.localeCompare(valB, "es", { sensitivity: "base" }) * factor;
    }
    return (valA > valB ? 1 : -1) * factor;
  });

  // Métricas: si se filtra solo inactivos, muestra la suma de inactivos; si es todos o activos, suma solo activos
  const activosFiltrados = filtrados.filter((r) => String(r.estado || "activo").toLowerCase() === "activo");
  const baseParaMonto = f.estado === "inactivo" ? filtrados : activosFiltrados;
  const totalImporte = baseParaMonto.reduce((acc, r) => acc + (Number(r.importe) || 0), 0);
  if (statTotal) statTotal.textContent = filtrados.length;
  if (statMonto) statMonto.textContent = formatearMoneda(totalImporte);

  const totalSinArchivo = manualState.registros.filter((r) => !r.tieneArchivo).length;
  const statSinArchivo = document.getElementById("stat-manual-sin-archivo");
  if (statSinArchivo) statSinArchivo.textContent = totalSinArchivo;

  if (filtrados.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="9" class="text-center" style="padding: 2.5rem 1rem; color: var(--gris-medio);">
          <div style="font-size: 1.8rem; margin-bottom: 0.5rem;">📋</div>
          <p style="font-weight: 500;">No hay comprobantes que coincidan con los filtros aplicados.</p>
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = filtrados.map((r) => {
    const esEmpresa = r.destino === "Empresa";
    const badgeClass = esEmpresa ? "dest-badge--empresa" : "dest-badge--paola";
    const badgeIcon = esEmpresa ? "🏢" : "👤";

    const tieneArchivo = Boolean(r.tieneArchivo);
    const esInactivo = String(r.estado || "activo").toLowerCase() === "inactivo";
    const badgeEstadoClass = esInactivo ? "badge-estado--inactivo" : "badge-estado--activo";
    const badgeEstadoTexto = esInactivo ? "Inactivo" : "Activo";

    let rowClass = tieneArchivo ? "" : "row--sin-archivo";
    if (esInactivo) rowClass += (rowClass ? " " : "") + "row--inactivo";

    const nombreHtml = `
      <div class="nombre-cliente-wrapper">
        <span class="nombre-cliente-text" style="cursor:pointer;" title="Clic para ver y editar la ficha completa" onclick="window.abrirFichaManual('${r.id}')">${escaparHtml(r.nombre)}</span>
        <div style="display:flex; flex-wrap:wrap; gap:0.35rem; align-items:center;">
          ${tieneArchivo
            ? `<span class="subtexto-con-archivo" title="Archivo coincidente en carpeta: ${escaparAtributo(r.archivoCoincidente || '')}">✓ En carpeta</span>`
            : `<span class="subtexto-sin-archivo" title="Sin archivo coincidente en carpeta (Campaña, Nombre, Importe o Destino)">⚠️ Sin Archivo</span>`
          }
          ${r.tienePedido === false
            ? (r.tieneBorrador
                ? `<button type="button" class="pnca-badge-borrador" style="font-family:inherit; font-size:0.7rem; font-weight:700; line-height:1.2; background:#fff7ed; color:#c2410c; border:1px solid #fdba74; padding:0.1rem 0.45rem; border-radius:4px; cursor:pointer;" onclick="window.verBorradorCliente('${escaparAtributo(r.nombre)}')" title="Clic para ver el borrador de este cliente">Borrador</button>`
                : `<span class="subtexto-sin-archivo" title="Sin pedido a su nombre en esta campaña">⚠️ Sin Pedido</span>`)
            : ``
          }
        </div>
      </div>
    `;

    return `
      <tr class="${rowClass}">
        <td style="white-space: nowrap;"><strong>${escaparHtml(formatearFechaCorta(r.fecha))}</strong></td>
        <td><span class="badge badge--accent">${escaparHtml(r.campana)}</span></td>
        <td title="${escaparHtml(r.lider || "ESTEVEZ PAOLA")}">${escaparHtml(window.pncaLiderCorto ? window.pncaLiderCorto(r.lider || "ESTEVEZ PAOLA") : (r.lider || "ESTEVEZ PAOLA"))}</td>
        <td>${nombreHtml}</td>
        <td>
          <span class="${badgeClass}">
            ${escaparHtml(r.destino)}
          </span>
        </td>
        <td class="text-right" style="font-weight: 700; color: var(--azul-kaizuna); font-size: 0.98rem; white-space: nowrap;">
          ${formatearMoneda(r.importe)}
        </td>
      </tr>
    `;
  }).join("");
}

// Acción de marcar como inactivo (borrado lógico: NUNCA se borra el registro)
window.eliminarRegistroManual = async function (id, nombre, importe) {
  const confirmMsg = `¿Deseas marcar como Inactivo el comprobante de ${nombre} por ${formatearMoneda(importe)}?\n(El registro se conservará siempre en la base de datos)`;
  if (!confirm(confirmMsg)) return;

  try {
    const res = await deleteRegistroManual(id);
    if (res && res.ok) {
      const reg = manualState.registros.find((r) => String(r.id) === String(id));
      if (reg) {
        reg.estado = "inactivo";
      }
      actualizarFiltrosSelectores();
      renderTablaManual();
    }
  } catch (err) {
    console.error("Error marcando como inactivo:", err);
    alert("No se pudo actualizar el estado del comprobante en el servidor.");
  }
};

// Acción de reactivar comprobante
window.cambiarEstadoRegistroManual = async function (id, nuevoEstado, nombre) {
  const confirmMsg = `¿Deseas reactivar el comprobante de ${nombre}?`;
  if (!confirm(confirmMsg)) return;

  try {
    const res = await cambiarEstadoRegistroManual(id, nuevoEstado);
    if (res && res.ok) {
      const reg = manualState.registros.find((r) => String(r.id) === String(id));
      if (reg) {
        reg.estado = nuevoEstado;
      }
      actualizarFiltrosSelectores();
      renderTablaManual();
    }
  } catch (err) {
    console.error("Error cambiando estado:", err);
    alert("No se pudo actualizar el estado en el servidor.");
  }
};


window.abrirFichaManual = function(id) {
  const lista = manualState.registros || [];
  const r = lista.find(x => String(x.id) === String(id));
  if (!r) return;

  let modal = document.getElementById("modal-ficha-manual");
  if (!modal) {
    modal = document.createElement("div");
    modal.id = "modal-ficha-manual";
    modal.style.cssText = "position:fixed;inset:0;background:rgba(15,23,42,0.55);display:flex;align-items:center;justify-content:center;z-index:9999;padding:1rem;";
    modal.addEventListener("click", (e) => { if (e.target === modal) modal.style.display = "none"; });
    document.body.appendChild(modal);
  }

  const field = (label, idInput, type, val) =>
    '<div style="display:flex;flex-direction:column;gap:0.25rem;">' +
      '<label for="' + idInput + '" style="font-size:0.8rem;font-weight:600;color:#475569;">' + label + '</label>' +
      '<input type="' + type + '" id="' + idInput + '" value="' + escaparAtributo(val ?? '') + '" style="padding:0.45rem 0.7rem;border:1px solid #CBD5E1;border-radius:0.45rem;font-size:0.88rem;width:100%;" />' +
    '</div>';

  const tienePreview = Boolean(r.tieneArchivo && r.archivoCoincidente);
  let previewHtml = '';
  if (tienePreview) {
    const urlPreview = getApiBaseUrl() + '/api/comprobante-preview?campana=' + encodeURIComponent(r.campana) + '&archivo=' + encodeURIComponent(r.archivoCoincidente);
    const esPdf = String(r.archivoCoincidente || '').toLowerCase().endsWith('.pdf');
    previewHtml = esPdf
      ? '<iframe src="' + urlPreview + '" title="Vista previa PDF" style="width:100%;height:70vh;border:1px solid #E2E8F0;border-radius:0.65rem;background:#F8FAFC;"></iframe>'
      : '<img src="' + urlPreview + '" alt="' + escaparAtributo(r.archivoCoincidente) + '" style="width:100%;max-height:70vh;object-fit:contain;border:1px solid #E2E8F0;border-radius:0.65rem;background:#F8FAFC;" />';
  }

  modal.innerHTML =
    '<div style="background:#fff;border-radius:1rem;max-width:' + (tienePreview ? '1080px' : '620px') + ';width:100%;max-height:90vh;overflow-y:auto;box-shadow:0 20px 40px rgba(0,0,0,0.2);padding:1.35rem;">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:1rem;margin-bottom:1rem;border-bottom:1px solid #E2E8F0;padding-bottom:0.75rem;">' +
        '<h3 style="margin:0;font-size:1.15rem;color:#0F172A;">Ficha Completa (Registro #' + escaparHtml(String(r.id)) + ')</h3>' +
        '<button type="button" onclick="document.getElementById(\'modal-ficha-manual\').style.display=\'none\'" style="border:none;background:#F1F5F9;border-radius:0.5rem;padding:0.35rem 0.7rem;cursor:pointer;font-weight:600;">✕</button>' +
      '</div>' +
      '<div style="' + (tienePreview ? 'display:grid;grid-template-columns:minmax(0,1.05fr) minmax(0,0.95fr);gap:1.25rem;align-items:start;' : '') + '">' +
        '<form id="form-ficha-manual" style="display:flex;flex-direction:column;gap:0.85rem;">' +
          '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:0.75rem;">' +
            field("Campaña", "fm-campana", "text", r.campana) +
            field("Fecha", "fm-fecha", "date", r.fecha) +
            field("Líder", "fm-lider", "text", r.lider || "ESTEVEZ PAOLA") +
            field("Nombre (Cliente)", "fm-nombre", "text", r.nombre) +
            '<div style="display:flex;flex-direction:column;gap:0.25rem;">' +
              '<label for="fm-destino" style="font-size:0.78rem;color:#64748b;font-weight:600;">Destino</label>' +
              '<select id="fm-destino" style="padding:0.45rem 0.65rem;border:1px solid #cbd5e1;border-radius:6px;font-size:0.9rem;">' +
                '<option value="Empresa"' + ((r.destino || "Empresa") === "Empresa" ? " selected" : "") + '>Empresa</option>' +
                '<option value="Paola (c)"' + (r.destino === "Paola (c)" || r.destino === "Paola" ? " selected" : "") + '>Paola (c)</option>' +
                '<option value="Paola (e)"' + (r.destino === "Paola (e)" ? " selected" : "") + '>Paola (e)</option>' +
              '</select>' +
            '</div>' +
            field("Importe ($)", "fm-importe", "number", r.importe) +
            '<div style="display:flex;flex-direction:column;gap:0.25rem;">' +
              '<label for="fm-estado" style="font-size:0.8rem;font-weight:600;color:#475569;">Estado</label>' +
              '<select id="fm-estado" style="padding:0.45rem 0.7rem;border:1px solid #CBD5E1;border-radius:0.45rem;font-size:0.88rem;background:#fff;">' +
                '<option value="activo" ' + (String(r.estado || "activo").toLowerCase() === "activo" ? "selected" : "") + '>Activo</option>' +
                '<option value="inactivo" ' + (String(r.estado || "").toLowerCase() === "inactivo" ? "selected" : "") + '>Inactivo</option>' +
              '</select>' +
            '</div>' +
          '</div>' +
          field("Observaciones", "fm-observaciones", "text", r.observaciones || "") +
          '<div style="font-size:0.8rem;color:#64748B;background:#F8FAFC;padding:0.55rem 0.75rem;border-radius:0.5rem;border:1px solid #E2E8F0;">' +
            '<strong>Archivo en carpeta:</strong> ' + (r.tieneArchivo ? escaparHtml(r.archivoCoincidente || "Sí") : "⚠️ Sin Archivo coincidente") +
          '</div>' +
          '<div id="fm-msg" style="font-size:0.85rem;color:#DC2626;display:none;"></div>' +
          '<div style="display:flex;justify-content:flex-end;gap:0.65rem;margin-top:0.25rem;">' +
            '<button type="button" onclick="document.getElementById(\'modal-ficha-manual\').style.display=\'none\'" style="padding:0.5rem 1rem;border:1px solid #CBD5E1;background:#fff;border-radius:0.5rem;cursor:pointer;font-weight:600;">Cancelar</button>' +
            '<button type="submit" style="padding:0.5rem 1.1rem;border:none;background:#0A7BA8;color:#fff;border-radius:0.5rem;cursor:pointer;font-weight:600;">Guardar Cambios</button>' +
          '</div>' +
        '</form>' +
        (tienePreview ? '<div style="position:sticky;top:0;">' + previewHtml + '</div>' : '') +
      '</div>' +
    '</div>';
  modal.style.display = "flex";

  document.getElementById("form-ficha-manual").addEventListener("submit", async (e) => {
    e.preventDefault();
    const msgEl = document.getElementById("fm-msg");
    msgEl.style.display = "none";
    try {
      const res = await fetch(getApiBaseUrl() + "/api/registros-manuales", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: r.id,
          campana: document.getElementById("fm-campana").value.trim(),
          fecha: document.getElementById("fm-fecha").value.trim(),
          lider: document.getElementById("fm-lider").value.trim(),
          nombre: document.getElementById("fm-nombre").value.trim(),
          destino: document.getElementById("fm-destino").value.trim(),
          importe: Number(document.getElementById("fm-importe").value),
          estado: document.getElementById("fm-estado").value,
          observaciones: document.getElementById("fm-observaciones").value.trim()
        })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "No se pudo guardar");
      modal.style.display = "none";
      if (typeof window.recargarRegistrosManuales === "function") await window.recargarRegistrosManuales();
    } catch (err) {
      msgEl.textContent = "Error: " + err.message;
      msgEl.style.display = "block";
    }
  });
};

window.verBorradorCliente = async function (nombreCliente) {
  try {
    const base = getApiBaseUrl() || window.location.origin;
    const res = await fetch(`${base}/api/borradores?q=${encodeURIComponent(nombreCliente)}`);
    const data = await res.json();
    const lista = Array.isArray(data.borradores) ? data.borradores : [];
    const borrador = lista.find(b => String(b.cliente || '').trim().toUpperCase() === String(nombreCliente).trim().toUpperCase()) || lista[0];
    if (!borrador) {
      alert(`No se encontró un borrador activo para ${nombreCliente}.`);
      return;
    }

    let modal = document.getElementById('modal-ver-borrador-cliente');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'modal-ver-borrador-cliente';
      modal.className = 'login-modal-overlay';
      modal.innerHTML = `
        <div class="login-modal-card" style="max-width: 640px; width: 95%; max-height: 85vh; overflow-y: auto; text-align: left;">
          <button type="button" class="login-modal-close" id="btn-cerrar-modal-borrador">&times;</button>
          <h2 class="login-title" style="font-size: 1.25rem; margin: 0 0 0.25rem 0;" id="mvb-titulo">Borrador</h2>
          <p style="margin: 0 0 1rem 0; color: #64748b; font-size: 0.9rem;" id="mvb-sub"></p>
          <div style="overflow-x: auto; border: 1px solid #e2e8f0; border-radius: 10px;">
            <table style="width:100%; border-collapse:collapse; font-size:0.88rem;">
              <thead>
                <tr style="background:#f8fafc; border-bottom:1px solid #e2e8f0;">
                  <th style="padding:0.5rem 0.65rem; text-align:left;">Código</th>
                  <th style="padding:0.5rem 0.65rem; text-align:left;">Descripción</th>
                  <th style="padding:0.5rem 0.65rem; text-align:right;">Uds</th>
                  <th style="padding:0.5rem 0.65rem; text-align:right;">PVP</th>
                </tr>
              </thead>
              <tbody id="mvb-tbody"></tbody>
            </table>
          </div>
          <p style="margin: 0.85rem 0 0 0; font-weight: 700; text-align: right; color: #0c4a6e;" id="mvb-total"></p>
        </div>
      `;
      document.body.appendChild(modal);
      modal.querySelector('#btn-cerrar-modal-borrador').onclick = () => { modal.hidden = true; };
      modal.onclick = (e) => { if (e.target === modal) modal.hidden = true; };
    }

    const items = Array.isArray(borrador.datos) ? borrador.datos : [];
    let total = 0;
    modal.querySelector('#mvb-titulo').textContent = `Borrador · ${borrador.cliente}`;
    modal.querySelector('#mvb-sub').textContent = `Campaña: ${borrador.campana} · ${items.length} ítems`;
    modal.querySelector('#mvb-tbody').innerHTML = items.map(it => {
      const sub = (Number(it.pvp) || 0) * (Number(it.cantidad) || 0);
      total += sub;
      return `
        <tr style="border-bottom:1px solid #f1f5f9;">
          <td style="padding:0.45rem 0.65rem;"><strong>${escaparHtml(it.codigo)}</strong></td>
          <td style="padding:0.45rem 0.65rem;">${escaparHtml(it.descripcion || '')}</td>
          <td style="padding:0.45rem 0.65rem; text-align:right;">${it.cantidad}</td>
          <td style="padding:0.45rem 0.65rem; text-align:right;">${formatearMoneda(sub)}</td>
        </tr>
      `;
    }).join('');
    modal.querySelector('#mvb-total').textContent = `Total PVP: ${formatearMoneda(total)}`;
    modal.hidden = false;
  } catch (err) {
    console.error('Error abriendo borrador:', err);
    alert('No se pudo cargar el borrador del cliente.');
  }
};
