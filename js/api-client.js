/**
 * Cliente HTTP para API local Node.js y Google Apps Script
 * Comprobantes Web · Perla Negra SRL
 */
import { API_URL } from "./state.js?v=20261201_02";

export async function consultarApi(payload) {
  // 1. Intentar primero a través del backend local Node.js (evita bloqueos de Brave Shields / CORS en script.google.com)
  if (payload && payload.accion === "consultarComprobantes") {
    try {
      const res = await fetch(`${getApiBaseUrl()}/api/consultar-comprobantes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      if (res.ok) {
        return await res.json();
      }
    } catch (err) {
      console.warn("Fallo proxy backend para consultar comprobantes, intentando directo:", err);
    }
  }

  // 2. Fallback directo a Google Apps Script
  const respuesta = await fetch(API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "text/plain;charset=utf-8"
    },
    body: JSON.stringify(payload)
  });

  const texto = await respuesta.text();
  try {
    return JSON.parse(texto);
  } catch (e) {
    console.error("Respuesta no parseable:", texto);
    throw new Error("Respuesta inválida del servidor");
  }
}

/**
 * Obtiene la URL base de la API local Node.js.
 * Si la app se sirve desde el propio puerto 8086, usa ruta relativa ("").
 * Si se accede desde Apache (puerto 80), file:// o red local, redirige las peticiones al puerto 8086.
 */
export function getApiBaseUrl() {
  if (typeof window !== "undefined" && window.location) {
    if (window.location.port === "8086") {
      return "";
    }
    const host = window.location.hostname || "localhost";
    return `http://${host}:8086`;
  }
  return "http://localhost:8086";
}

export async function fetchConfig() {
  const res = await fetch(`${getApiBaseUrl()}/api/config`);
  return res.json();
}

export async function fetchVerificarCliente(dni) {
  const res = await fetch(`${getApiBaseUrl()}/api/verificar-cliente?dni=${encodeURIComponent(dni)}`);
  return res.json();
}

export async function fetchCampanas() {
  const res = await fetch(`${getApiBaseUrl()}/api/campanas`);
  return res.json();
}

export async function fetchEscanearCampana(campana) {
  const res = await fetch(`${getApiBaseUrl()}/api/escanear-campana?campana=${encodeURIComponent(campana)}`);
  return res.json();
}

export async function fetchUltimoEscaneo() {
  const res = await fetch(`${getApiBaseUrl()}/api/ultimo-escaneo`);
  return res.json();
}

export async function fetchGenerarExcel(campana) {
  const res = await fetch(`${getApiBaseUrl()}/api/generar-excel?campana=${encodeURIComponent(campana)}`);
  return res.json();
}

export async function postActualizarDestinatario(archivo, destinatario) {
  const res = await fetch(`${getApiBaseUrl()}/api/actualizar-destinatario`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ archivo, destinatario })
  });
  return res.json();
}

export async function postSubirComprobante(payload) {
  const res = await fetch(`${getApiBaseUrl()}/api/subir-comprobante`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  return res.json();
}

/* ============================================================
   API CLIENT v2.0: MÓDULO DE CARGA MANUAL
   ============================================================ */

export async function fetchDestinos() {
  const res = await fetch(`${getApiBaseUrl()}/api/destinos`);
  return res.json();
}

export async function fetchLideres() {
  const res = await fetch(`${getApiBaseUrl()}/api/lideres`);
  return res.json();
}

export async function postNuevoLider(nombre) {
  const res = await fetch(`${getApiBaseUrl()}/api/lideres`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ nombre })
  });
  return res.json();
}

export async function fetchClientes() {
  const res = await fetch(`${getApiBaseUrl()}/api/clientes`);
  return res.json();
}

export async function postNuevoCliente(nombre, dni = "") {
  const res = await fetch(`${getApiBaseUrl()}/api/clientes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ nombre, dni })
  });
  return res.json();
}

export async function fetchRegistrosManuales() {
  const res = await fetch(`${getApiBaseUrl()}/api/registros-manuales`);
  return res.json();
}

export async function postRegistroManual(payload) {
  const res = await fetch(`${getApiBaseUrl()}/api/registros-manuales`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  return res.json();
}

export async function deleteRegistroManual(id) {
  const res = await fetch(`${getApiBaseUrl()}/api/registros-manuales?id=${encodeURIComponent(id)}&estado=inactivo`, {
    method: "DELETE"
  });
  return res.json();
}

export async function cambiarEstadoRegistroManual(id, estado) {
  const res = await fetch(`${getApiBaseUrl()}/api/cambiar-estado-manual`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, estado })
  });
  return res.json();
}
