# AGENTS · Módulo Comprobantes

Las reglas y la arquitectura de todo PNCA2027 están en [`../AGENTS.md`](../AGENTS.md). Este archivo solo agrega lo propio del módulo.

* **Repositorio:** esta carpeta es un repositorio git independiente; sus commits van por separado del repositorio raíz.
* **API:** `api.js` es la API de **todo** el sistema (no solo de Comprobantes). Cualquier ruta nueva (`/api/pedidos/*`, `/api/gestion/*`, `/api/borradores/*`) se agrega acá.
* **Directivas de este módulo:** `directives/DIR-01` a `DIR-04` (cada una con sus 3 skills; ver `../AGENTS.md` §6).
* **Documentación:** [`MANUAL_TECNICO.md`](MANUAL_TECNICO.md) y [`MANUAL_USUARIO.md`](MANUAL_USUARIO.md).
* **Antes de cerrar un cambio en `api.js`:** `node --check api.js` y, si hace falta, reiniciar `:8086`.
