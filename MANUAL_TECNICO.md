# Manual Técnico de Arquitectura y Mantenimiento
## Sistema de Comprobantes Web v2 · Costa Atlántica / Perla Negra SRL

Este documento detalla la arquitectura técnica, el modelo relacional en PostgreSQL, el flujo de extracción OCR/PDF, los endpoints REST y los procedimientos de mantenimiento de **Comprobantes Web v2** (`c:\TGPN\comprobantes_v2`).

---

## 1. Arquitectura General del Sistema

**Comprobantes v2** corre de forma independiente y en paralelo con la versión de producción (`comprobantes_para_web`), sin interferencia de puertos ni de datos:

```
[ Navegador Web (Local o Red LAN 192.168.0.9) ]
        │
        ├── Estáticos vía Apache (Puerto 80: /comprobantes_v2/, con .htaccess no-cache)
        │   o directo vía Node.js (Puerto 8086: http://localhost:8086/)
        ▼
[ comprobantes_v2\server.js ] (HTTP Node.js · Puerto 8086 · Hot-reload de api.js y parsers.js)
        │
        └── Delegación de API (/api/*) ──► [ comprobantes_v2\api.js ]
                                                   │
                                                   ├── Base de Datos: PostgreSQL (comprobantes_db)
                                                   │     • comprobantes_manuales
                                                   │     • comprobantes_carpeta (eje)
                                                   │     • comprobantes_ocr (1:1 con carpeta)
                                                   │     • comprobantes_portal
                                                   │     • clientes / lideres / destinos / usuarios
                                                   │
                                                   ├── Parsers de negocio: parsers.js
                                                   ├── Lector PDF: pdf-parse (Node.js)
                                                   ├── Lector OCR Imágenes: extract_ocr.ps1 (WinRT)
                                                   ├── Exportador Excel nativo: xlsx (.xlsx)
                                                   ├── Google Drive local: DRIVE_BASE_PATH (.env)
                                                   └── Portal Remoto: Google Apps Script Webhook
```

### 1.1 Convivencia de Servidores en Windows 11
* **Puerto `80`**: Apache (`C:\xampp\apache`, DocumentRoot `C:\TGPN`). Sirve estáticos en la LAN (`http://192.168.0.9/comprobantes_v2/`). Incluye [.htaccess](file:///c:/TGPN/comprobantes_v2/.htaccess) con `Cache-Control: no-cache, no-store, must-revalidate` para `.html`, `.js` y `.css`.
* **Puerto `8085`**: `C:\TGPN\comprobantes_para_web\server.js` (producción v1, sin PostgreSQL).
* **Puerto `8086`**: `C:\TGPN\comprobantes_v2\server.js` (v2 con PostgreSQL y exportación `.xlsx`).
* **Puerto `8000`**: `C:\TGPN\minipedido` (Uvicorn/FastAPI).

---

## 2. Componentes y Archivos del Proyecto

Ruta base del proyecto: `c:\TGPN\comprobantes_v2\`

| Archivo / Carpeta | Capa | Rol y Responsabilidad |
| :--- | :--- | :--- |
| `index.html` | Frontend | SPA con 3 vistas (Registrar, Consultar, Cargar), tarjetas colapsables, modales y cache-busting `?v=YYYYMMDD_XX`. |
| `styles.css` | Frontend | Estilos institucionales (`#0B2545`, `#2E7D32`, `#D97706`, `#DC2626`), estados `Activo`/`Inactivo`, fila `Sin Archivo` (`#FFF1F2`). |
| `app.js` | Frontend | Orquestación SPA, vistas Consulta y Carga Automática, lotes de 10, triple cotejo y descarga `.xlsx`. |
| `js/state.js` | Frontend | Estado global compartido y utilidades de formato/sanitización. |
| `js/api-client.js` | Frontend | Cliente HTTP; `getApiBaseUrl()` resuelve automáticamente el puerto **`8086`** tanto desde Apache (`:80`) como en acceso directo (`:8086`). |
| `js/manual-module.js` | Frontend | Módulo de Carga Manual: autocompletado de clientes, filtros (`archivo`, `estado`, etc.), borrado lógico (`inactivo`/reactivar) y exportación `.xlsx`. |
| `server.js` | Backend | Servidor HTTP nativo en puerto **`8086`**, recarga en caliente de `api.js` y `parsers.js`, cabeceras `Cache-Control: no-cache`. |
| `api.js` | Backend | Controlador REST completo (`/api/*`), CORS (`GET, POST, DELETE, OPTIONS`), cruces SQL y generación de `.xlsx`. |
| `db.js` | Backend | Pool de conexión a PostgreSQL (`comprobantes_db`, puerto `5432`). |
| `parsers.js` | Backend | Reglas puras de parseo de nombres de archivo, fechas, importes, bancos emisores, destinatarios, emisor y códigos de referencia. |
| `llenar_comprobantes_carpeta.js` | Backend / CLI | Escanea una campaña en Drive y sincroniza por separado `comprobantes_carpeta` + `comprobantes_ocr` (y migración de `registro_subidos.json` → `comprobantes_portal`). |
| `extract_ocr.ps1` | Backend (PS) | Motor OCR WinRT (`Windows.Media.Ocr`) por lotes para imágenes `.jpg`, `.jpeg`, `.png`. |
| `.htaccess` | Apache | Desactiva caché del navegador en `.html`, `.js`, `.mjs`, `.css` al servir desde Apache. |
| `iniciar_servidor.bat` | Operación | Arranque manual local del servidor v2 en puerto `8086`. |
| `tests/parsers.test.js` | QA | Suite de pruebas unitarias de `parsers.js`. |
| `config.json` / `.env` | Config | Ruta de Drive (`DRIVE_BASE_PATH`), credenciales DB y usuario predeterminado. |
| `ocr_full_cache.json` / `destinatarios_cache.json` / `registro_subidos.json` | Caché local | Cachés JSON atómicos de respaldo y aceleración de escaneo. |

---

## 3. Inicio Automático en Windows 11

El arranque automático ejecuta `C:\Users\Administrador\AppData\Roaming\Microsoft\Windows\Start Menu\Programs\Startup\servidor_tgpn_startup.vbs`, que invoca a `C:\TGPN\iniciar_servidor_tgpn.vbs`:

```vbscript
Set WshShell = CreateObject("WScript.Shell")

WshShell.CurrentDirectory = "C:\TGPN\minipedido"
WshShell.Run "python -m uvicorn main:app --host 127.0.0.1 --port 8000", 0, False

WshShell.CurrentDirectory = "C:\TGPN\comprobantes_para_web"
WshShell.Run "node server.js", 0, False

WshShell.CurrentDirectory = "C:\TGPN\comprobantes_v2"
WshShell.Run "node server.js", 0, False
```

---

## 4. Motor de Reconocimiento y Extracción de Datos

### 4.1 Extracción de Texto en PDFs (`pdf-parse`)
Para archivos `.pdf`, Node.js extrae el flujo de texto directamente en memoria (5–10 ms por archivo).

### 4.2 Extracción OCR en Imágenes (`extract_ocr.ps1`)
Para `.jpg`, `.jpeg`, `.png`, se invoca PowerShell con WinRT (`Windows.Graphics.Imaging.BitmapDecoder` + `Windows.Media.Ocr.OcrEngine::TryCreateFromUserProfileLanguages()`), 100% offline. Captura excepciones de archivos no hidratados de Google Drive sin interrumpir el lote.

---

## 5. Algoritmos de Detección (`parsers.js`)

### 5.1 Detección del Banco Emisor (`detectBancoOrigenFromText`)
Evita el falso positivo de **Santander** (banco recaudador de Perla Negra: `CBU 0720164220000001125540`) evaluando en orden:
1. Firmas explícitas de entidades (**Credicoop**, **Mercado Pago**, **Naranja X**, **Cuenta DNI**, **Personal Pay**, **Banco Nación**, **Galicia**, **BBVA**, **Brubank**, **Ualá**, **Macro**, **Patagonia**, **Ciudad**, **Comafi**, **Supervielle**).
2. Prefijos de CBU/CVU (`00000031` MP, `453` Naranja X, `00000062` Personal Pay, `00000079` Ualá).
3. **Santander** únicamente cuando presenta marcas de débito propio (`Online Banking Personas`, `Cuenta débito`, `Importe debitado`) o fuera de bloques de `Beneficiario` / `Destino`.

### 5.2 Detección de Destino (`parseDestinatarioFromText`)
Cualquier mención a `Perla Negra`, CUIT `30-70865775-8` o CBU `0720164220000001125540` se unifica automáticamente como **`Empresa`**. Si fue a un tercero, se conserva el nombre detectado.

### 5.3 Normalización de Importes (`normalizeAmount` y `extractAmountFromText`)
Estandariza formatos argentinos (`101.600,00` → `101600`, tolerando `o`/`O` por `0` en OCR y centavos en superíndice) y evita confundir fechas con montos.

---

## 6. Triple Cotejo de Importes y Nomenclatura de Campañas

* **Campañas**: El backend y frontend aceptan tanto `nnAA` (`1126`, `1226`) como `CnnAA` (`C1126`), normalizando internamente a 4 dígitos sin `C` y buscando carpetas `CnnAA TOTAL`, `nnAA TOTAL`, `CnnAA` o `nnAA`.
* **Triple Cotejo**: Compara importe del nombre (`/^C?\d{4}\s+([\d.]+)/i`), importe de fila y `montoDoc` (OCR). Cualquier diferencia o falta de lectura marca la fila en rojo (`⚠️ Importe`) con tooltip explicativo.

---

## 7. Organización en Lotes de 10 y Exportación `.xlsx`

* **Lotes de 10**: `state.tamanoLote = 10` controla paginación, selección máxima de 10 comprobantes y envío secuencial hacia Google Apps Script.
* **Excel Nativo (`.xlsx`)**: Todas las exportaciones del sistema (**Registrar**, **Consultar** y **Cargar**) se generan en backend con la librería `xlsx` en formato OpenXML real (`application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`), respetando los filtros y el orden activo sin advertencias de Microsoft Excel.

---

## 8. Endpoints de la API (Puerto `8086`)

Prefijos admitidos: `/api/*`, `/comprobantes_v2/api/*` y `/comprobantes_para_web/api/*`.

| Método y Ruta | Descripción |
| :--- | :--- |
| `GET /api/config` / `POST /api/config` | Lee/actualiza configuración local y verifica existencia de Drive. |
| `GET /api/campanas` | Lista carpetas de campañas detectadas en Drive (ordenadas por año/campaña descendente). |
| `GET /api/escanear-campana?campana=1126` | Escanea Drive, corre OCR/PDF si falta caché, detecta duplicados, cruza contra `registro_subidos.json` (`SUBIDO`) y `comprobantes_portal` (`fuente = 'consulta_portal'` con `importe > 0` vía `normalizePortalKey()`, asignando `VERIFICADO`), y sincroniza PostgreSQL en segundo plano. |
| `GET /api/comprobante-preview?campana=...&archivo=...` | Streaming de imagen/PDF para miniatura y vista previa. |
| `POST /api/subir-comprobante` | Envía comprobante en Base64 a Google Apps Script y persiste en `registro_subidos.json` + `comprobantes_portal`. |
| `POST /api/actualizar-destinatario` | Actualiza destino en `destinatarios_cache.json` y en `comprobantes_ocr.destino`. |
| `POST /api/consultar-comprobantes` | Proxy a Google Apps Script por DNI; persiste resultados en `comprobantes_portal` (`fuente = 'consulta_portal'`). |
| `GET /api/registros-manuales` | Lista `comprobantes_manuales` cruzados (`LEFT JOIN LATERAL`) contra `comprobantes_carpeta` + `comprobantes_ocr` (`tieneArchivo`, `archivoCoincidente`). |
| `POST /api/registros-manuales` | Inserta en `comprobantes_manuales`, vincula `id_compr_carpeta` si hay coincidencia y da de alta al cliente si no existía. |
| `DELETE /api/registros-manuales?id=...` | Borrado lógico: marca `estado = 'inactivo'` (nunca ejecuta `DELETE` físico). |
| `POST /api/cambiar-estado-manual` | Cambia `estado` entre `'activo'` e `'inactivo'`. |
| `GET /api/comprobantes-carpeta?campana=...` | Consulta tabla pura `comprobantes_carpeta`. |
| `GET /api/comprobantes-ocr?campana=...` | Consulta tabla pura `comprobantes_ocr` (unida con campaña/archivo). |
| `GET /api/comprobantes-portal?campana=...&fuente=...` | Consulta tabla `comprobantes_portal`. |
| `POST /api/sincronizar-comprobantes-carpeta` | Ejecuta `llenarComprobantesCarpeta(campana)` bajo demanda. |
| `GET /api/exportar-excel-manual?...` | Genera `.xlsx` de `comprobantes_manuales` con todos los filtros y orden activos. |
| `POST /api/exportar-xlsx` | Genera `.xlsx` nativo genérico desde las filas filtradas en **Cargar** y **Consultar**. |
| `GET /api/clientes`, `POST /api/clientes`, `GET /api/lideres`, `GET /api/destinos` | Catálogos maestros en PostgreSQL. |

---

## 9. Modelo de Datos y Origen de la Información (`comprobantes_db`)

En PostgreSQL (`comprobantes_db`), cada forma de adquirir información de un comprobante tiene su **propia tabla pura**, con **`comprobantes_carpeta`** como eje relacional:

```mermaid
erDiagram
    comprobantes_carpeta ||--o| comprobantes_ocr : "1:1 (FK ON DELETE CASCADE)"
    comprobantes_carpeta ||--o{ comprobantes_manuales : "1:N opcional (FK)"
    comprobantes_carpeta ||--o{ comprobantes_portal : "1:N opcional (FK ON DELETE SET NULL)"

    comprobantes_carpeta {
        serial id_compr_carpeta PK
        varchar campana "UNIQUE(campana, archivo)"
        varchar lider_subcarpeta
        varchar nombre
        numeric importe
        varchar archivo "UNIQUE(campana, archivo)"
        varchar extension
        bigint tamano_bytes
        date fecha_archivo
        varchar hora_archivo
        text observaciones
    }

    comprobantes_ocr {
        serial id_compr_ocr PK
        int id_compr_carpeta FK "UNIQUE"
        varchar metodo
        date fecha
        varchar hora
        numeric importe
        varchar origen
        varchar destino
        varchar emisor
        varchar codigo
        text texto_crudo
        boolean leido_ok
        text observaciones
    }

    comprobantes_manuales {
        serial id_compr_manual PK
        int id_compr_carpeta FK
        varchar campana
        date fecha
        varchar hora
        varchar nombre
        numeric importe
        varchar destino
        varchar lider
        varchar estado "CHECK(activo|inactivo)"
        text observaciones
    }

    comprobantes_portal {
        serial id_compr_portal PK
        int id_compr_carpeta FK
        varchar fuente "UNIQUE(fuente,campana,nombre_archivo)"
        varchar campana
        varchar dni_cliente
        varchar cliente
        date fecha
        varchar hora
        numeric importe
        varchar tipo
        varchar destino
        varchar nombre_archivo
        text url_remota
        varchar codigo_referencia
        varchar estado_envio
        varchar subido_por
        timestamp fecha_subida
    }
```

### 9.1 Claves Primarias, Foráneas y Restricciones Verificadas
| Tabla | PK | FK | `UNIQUE` / `CHECK` |
| :--- | :--- | :--- | :--- |
| **`comprobantes_carpeta`** | `id_compr_carpeta` | *(eje)* | `UNIQUE (campana, archivo)` |
| **`comprobantes_manuales`** | `id_compr_manual` | `id_compr_carpeta` → `comprobantes_carpeta` | `CHECK (estado IN ('activo', 'inactivo'))` |
| **`comprobantes_ocr`** | `id_compr_ocr` | `id_compr_carpeta` → `comprobantes_carpeta` (`ON DELETE CASCADE`) | `UNIQUE (id_compr_carpeta)` |
| **`comprobantes_portal`** | `id_compr_portal` | `id_compr_carpeta` → `comprobantes_carpeta` (`ON DELETE SET NULL`) | `UNIQUE (fuente, campana, nombre_archivo)` |
| **`clientes`** | `id` | — | — |
| **`lideres`** | `id` | — | `UNIQUE (nombre)` |
| **`destinos`** | `id` | — | `UNIQUE (nombre)` |
| **`usuarios`** | `id` | — | `UNIQUE (username)` |

### 9.2 Cruce de Auditoría (`comprobantes_manuales` ↔ `comprobantes_carpeta` + `comprobantes_ocr`)
En `GET /api/registros-manuales`, `POST /api/registros-manuales` y `GET /api/exportar-excel-manual`, se ejecuta un `LEFT JOIN LATERAL` desde `comprobantes_manuales m` hacia `comprobantes_carpeta c LEFT JOIN comprobantes_ocr o ON o.id_compr_carpeta = c.id_compr_carpeta`, validando:
1. Misma campaña normalizada (sin prefijo `C`).
2. `ABS(COALESCE(c.importe, o.importe, -1) - m.importe) < 1`.
3. Destino equivalente (`COALESCE(o.destino, 'Empresa')`).
4. Coincidencia exacta o parcial de nombre (`c.nombre` vs `m.nombre`, priorizando exacta).

---

## 10. Diagnóstico y Comandos de Mantenimiento

### Verificar servidores activos (v1 en `8085` y v2 en `8086`)
```powershell
Get-NetTCPConnection -LocalPort 8085,8086 -State Listen | Select-Object LocalAddress, LocalPort, State, OwningProcess
```

### Sincronizar manualmente una campaña hacia PostgreSQL (`comprobantes_carpeta` + `comprobantes_ocr` + `comprobantes_portal`)
```powershell
cd C:\TGPN\comprobantes_v2
node llenar_comprobantes_carpeta.js 1126
```

### Ejecutar pruebas unitarias de parsers
```powershell
cd C:\TGPN\comprobantes_v2
node tests/parsers.test.js
```

### Probar OCR manualmente en una carpeta
```powershell
powershell -ExecutionPolicy Bypass -File C:\TGPN\comprobantes_v2\extract_ocr.ps1 -FolderPath "G:\.shortcut-targets-by-id\1TCwvDPYSvp6HJ_dn2uIPsV0AOxMGJPTA\271026 Perla Negra\02 PAGOS\C1126 TOTAL"
```

### Limpiar caché de OCR (para forzar relectura)
```powershell
Remove-Item "C:\TGPN\comprobantes_v2\destinatarios_cache.json" -ErrorAction SilentlyContinue
```

---

## Actualización (Diciembre 2026)

* **`PUT /api/registros-manuales`**: Nuevo endpoint para editar todos los campos de un registro en `comprobantes_manuales` desde el modal `window.abrirFichaManual` (`Comprobantes/js/manual-module.js`).
* **Modal Ficha Completa en Cargar (`window.abrirFichaComprobante`)**: Muestra la metadata completa del archivo escaneado en `Comprobantes/app.js` y permite cambiar el destino vía `/api/actualizar-destinatario`.
* **Vinculación en Registrar con OCR pendiente**: `GET /api/registros-manuales` permite vincular archivos de `comprobantes_carpeta` cuando `comprobantes_ocr.destino` es `'No identificado'`, `'No legible'` o `'Pendiente de sincronizar'`.
