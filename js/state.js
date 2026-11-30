/**
 * Estado global y utilidades puras de normalización y formato
 * Comprobantes Web · Perla Negra SRL
 */

export const API_URL = "https://script.google.com/macros/s/AKfycbxMpLnqYvBR7A9OyliThTVm0VclyNIgRVflD9l3cM_2ry34971Z4lk5oJFT6Uw3S6ln/exec";
export const STORAGE_KEY_RECENT_DNI = "pn_recent_dni";
export const STORAGE_KEY_CACHE = "pn_cache_comprobantes";

export const MESES = [
  "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
  "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"
];

export const state = {
  activeView: "seccion-consultar",
  currentDni: "",
  clientName: "",
  comprobantes: [],
  comprobantesFiltrados: [],
  campanasDetectadas: [],
  filtroCampanaResultados: "todas", // "todas" | "C1126" | ... | "sin_campana"
  isConsulting: false,
  displayMode: "meses", // "meses" | "tabla"

  // Estado de Campaña (Google Drive)
  campanaActual: "",
  campanaData: null,
  filtroCampanaTab: "todos", // "todos" | "faltantes" | "subidos"
  filtroDestinatarioTab: "todos", // "todos" | "empresa" | "no_empresa"
  selectedFiles: new Set(), // Nombres de archivos seleccionados con checkbox (máx. 10)
  tamanoLote: 10,
  loteActual: 1, // 1, 2, ... o 0 para 'todos'
  ordenCampana: {
    campo: "nombre", // "nombre" | "cliente" | "monto"
    direccion: "asc" // "asc" | "desc"
  },
  isScanning: false,
  isUploadingBatch: false,

  // Usuario configurado para la subida de comprobantes (.env)
  usuarioSubida: {
    nombre: "Paola Estévez",
    dni: ""
  }
};

export function normalizarDni(valor) {
  return String(valor || "").replace(/[\s.\-_/\\,]/g, "").trim();
}

export function dniEsConsultable(dni) {
  return /^\d{6,11}$/.test(dni);
}

export function formatearDni(dni) {
  const s = String(dni || "");
  if (s.length === 8) return `${s.slice(0, 2)}.${s.slice(2, 5)}.${s.slice(5)}`;
  if (s.length === 7) return `${s.slice(0, 1)}.${s.slice(1, 4)}.${s.slice(4)}`;
  return s;
}

export function normalizarTexto(texto) {
  return String(texto || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
}

export function normalizarMonto(valor) {
  if (valor === null || valor === undefined || valor === "") return null;
  const cleaned = String(valor).replace(/[^\d.,]/g, "").trim();
  let m = cleaned.match(/^(\d{1,3}(?:\.\d{3})+),(\d{2})$/);
  if (m) {
    const ent = m[1].replace(/\./g, "");
    return m[2] === "00" ? parseInt(ent, 10) : parseFloat(ent + "." + m[2]);
  }
  m = cleaned.match(/^(\d{1,3}(?:\.\d{3})+)$/);
  if (m) return parseInt(m[1].replace(/\./g, ""), 10);
  m = cleaned.match(/^(\d+),(\d{2})$/);
  if (m) return m[2] === "00" ? parseInt(m[1], 10) : parseFloat(m[1] + "." + m[2]);
  m = cleaned.match(/^(\d+)\.(\d{2})$/);
  if (m) return m[2] === "00" ? parseInt(m[1], 10) : parseFloat(m[1] + "." + m[2]);
  m = cleaned.match(/^\d+$/);
  if (m) return parseInt(cleaned, 10);
  return null;
}

export function formatBytes(bytes) {
  if (bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + " " + sizes[i];
}

export function parseMonto(montoStr) {
  if (!montoStr) return 0;
  const limpio = String(montoStr).replace(/[^0-9,.-]/g, "").replace(/\./g, "").replace(",", ".");
  const num = parseFloat(limpio);
  return isNaN(num) ? 0 : num;
}

export function formatearMoneda(monto) {
  return new Intl.NumberFormat("es-AR", {
    style: "currency",
    currency: "ARS",
    maximumFractionDigits: 2
  }).format(monto);
}

export function formatoTituloMes(clave) {
  if (!/^\d{4}-\d{2}$/.test(clave)) return "Sin fecha";
  const mes = Number(clave.slice(5, 7));
  const anio = clave.slice(0, 4);
  const nombreMes = MESES[mes - 1] || "Mes";
  return `${nombreMes} ${anio}`;
}

export function formatearFecha(fecha, hora) {
  const f = String(fecha || "").trim();
  const h = String(hora || "").trim().slice(0, 5);
  if (/^\d{4}-\d{2}-\d{2}$/.test(f)) {
    const visible = `${f.slice(8, 10)}/${f.slice(5, 7)}/${f.slice(0, 4)}`;
    return h ? `${visible} ${h}` : visible;
  }
  return h ? `${f} ${h}` : (f || "—");
}

export function fechaHoyIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function enlaceSeguro(url) {
  const texto = String(url || "").trim();
  return texto.startsWith("https://") && texto.length <= 500 ? texto : "";
}

export function escaparHtml(valor) {
  return String(valor == null ? "" : valor)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function escaparAtributo(valor) {
  return escaparHtml(valor);
}

export function traducirErrorConsulta(datos) {
  const codigo = datos && datos.codigo;
  if (codigo === "dni_invalido") return "El DNI ingresado no es válido.";
  if (codigo === "no_encontrado") return "No se encontró ningún cliente registrado con ese DNI.";
  if (codigo === "ambiguo") return "Ese DNI figura registrado más de una vez en el padrón.";
  if (codigo === "limite") return "Límite de consultas alcanzado. Aguardá unos segundos.";
  return "No se pudieron obtener los comprobantes. Verificá el DNI e intentá nuevamente.";
}
