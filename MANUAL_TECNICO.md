# Manual Técnico de Arquitectura y Mantenimiento
## Sistema de Comprobantes Web v2 · Costa Atlántica / Perla Negra SRL

Este documento detalla la arquitectura técnica, el modelo relacional en PostgreSQL, el flujo de extracción OCR/PDF, los endpoints REST y los procedimientos de mantenimiento de **Comprobantes Web v2** (`c:\TGPN\comprobantes_v2`).

---

## 1. Arquitectura General del Sistema

**Comprobantes v2** corre integrado al portal PNCA2027 sobre Node.js (`:8086`) y PostgreSQL (`:5433`):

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
* **Puerto `80`**: Apache (`C:\xampp\apache`, DocumentRoot `C:\TGPN`). Sirve estáticos en la LAN (`http://192.168.0.9/PNCA2027/`). Incluye `.htaccess` con `Cache-Control: no-cache, no-store, must-revalidate` para `.html`, `.js` y `.css`.
* **Puerto `8086`**: `C:\TGPN\PNCA2027\Comprobantes\server.js` (API única con PostgreSQL y exportación `.xlsx`).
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
| `db.js` | Backend | Pool de conexión a PostgreSQL (`comprobantes_db`, puerto `5433`). |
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
WshShell.Run "python -m uvicorn main:app --host 0.0.0.0 --port 8000", 0, False

WshShell.CurrentDirectory = "C:\TGPN\PNCA2027\Comprobantes"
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

### Verificar servidores activos (`:8000` y `:8086`)
```powershell
Get-NetTCPConnection -LocalPort 8000,8086 -State Listen | Select-Object LocalAddress, LocalPort, State, OwningProcess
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
* **Cuenta Corriente (`GET /api/cta-cte-perlanegra`)**: Nueva tabla `public.comprobantes_cta_cte_perlanegra` y vista `Comprobantes/cuenta_corriente.html` para conciliar el Excel de progreso de Perla Negra contra los comprobantes locales.
* **Panel de Control (`GET /api/comprobantes/dashboard`)**: Nueva pantalla principal `Comprobantes/dashboard.html` con filtros multi-campaña/líder, cruce 1:1 con Cuenta Corriente, control *Empresa → Acreditados* (con `normalizePortalKey` sobre `path.basename` + prefijo ≥ 20 chars para nombres truncados) y gestión inline.

---

## 11. Circuito Completo de Comprobantes, Verificaciones y Relaciones de Tablas

> [!NOTE]
> Este módulo hoy corre integrado dentro de **`C:\TGPN\PNCA2027\Comprobantes`** (API única en `:8086`, PostgreSQL `comprobantes_db` en puerto **`5433`**). Las secciones históricas anteriores conservan referencias a `comprobantes_v2` por compatibilidad.

### 11.1 Flujo Técnico Extremo a Extremo

```mermaid
flowchart TD
    A["1. Archivo en Google Drive\n02 PAGOS/nnAA TOTAL/nnAA xxxx nombre.ext"] --> B["2. Registro Manual\nPOST /api/registros-manuales\n-> public.comprobantes_manuales"]
    A --> C["3. Escaneo + OCR/PDF\nGET /api/escanear-campana\n-> llenar_comprobantes_carpeta.js"]
    C --> D["public.comprobantes_carpeta\n(eje · PK id_compr_carpeta · SHA-256)"]
    C --> E["public.comprobantes_ocr\n(1:1 · FK id_compr_carpeta)"]
    D -. "UPDATE retroactivo\nid_compr_carpeta" .-> B
    C --> F["4a. Subida en lotes de 10\nPOST /api/subir-comprobante\n-> Apps Script Perla Negra"]
    F --> G["public.comprobantes_portal\n(fuente = subida_local)"]
    H["4b. Consulta por DNI (Ver)\nPOST /api/consultar-comprobantes\n-> Apps Script Perla Negra"] --> I["public.comprobantes_portal\n(fuente = consulta_portal)"]
    I -. "normalizePortalKey()\nimporte > 0 -> estado V" .-> C
    J["5. Excel Cuenta Corriente\n(ej. Progreso 1.xls)"] --> K["public.comprobantes_cta_cte_perlanegra"]
    D & E & B -. "GET /api/cta-cte-perlanegra\ncruce campaña + fecha + monto" .-> K
```

### 11.2 Reglas de Parseo del Nombre de Archivo (`parsers.js`)
* **Regex principal (`parseReceiptFilename`)**: `/^([a-zA-Z]?\d{4})\s+([\d.]+)\s+(.+)$/i` sobre el nombre sin extensión.
  * Grupo 1 → `campana` (se elimina prefijo `C` si existe, quedando `nnAA`).
  * Grupo 2 → `monto` (`parseFilenameDetails` quita puntos de miles y convierte a entero en `importe`).
  * Grupo 3 → `clienteOReferencia` (`revendedor` en mayúsculas).
* **Líder por subcarpeta (`getLeaderFromSubfolder`)**: toma el primer segmento de la ruta relativa (quitando prefijo `CnnAA` si lo tiene); si el archivo está en la raíz de la campaña, devuelve `ESTEVEZ PAOLA`.
* **Huella física**: `llenar_comprobantes_carpeta.js` calcula `hash_archivo` (`SHA-256`), `tamano_bytes`, `extension`, `fecha_archivo` y `hora_archivo` desde disco.

### 11.3 Modelo Relacional Completo (Comprobantes + Verificaciones + Pedidos)

```mermaid
erDiagram
    comprobantes_carpeta ||--o| comprobantes_ocr : "FK 1:1 (ON DELETE CASCADE)"
    comprobantes_carpeta ||--o{ comprobantes_manuales : "FK 1:N opcional"
    comprobantes_carpeta ||--o{ comprobantes_portal : "FK 1:N opcional (ON DELETE SET NULL)"
    comprobantes_carpeta }o..o{ comprobantes_cta_cte_perlanegra : "cruce dinamico (campana+fecha+monto)"
    comprobantes_manuales }o..o{ comprobantes_cta_cte_perlanegra : "cruce dinamico (si sin archivo)"
    comprobantes_manuales }o..o{ pedidos_pedidos : "cruce logico (campana+nombre)"
    comprobantes_manuales }o..o{ pedidos_borradores : "cruce logico (nombre)"
    comprobantes_carpeta }o..o{ pedidos_pedidos : "cruce logico en Cargar (exacto/tokens)"

    comprobantes_carpeta {
        serial id_compr_carpeta PK
        varchar campana "UNIQUE(campana, archivo)"
        varchar archivo "UNIQUE(campana, archivo)"
        varchar hash_archivo "SHA-256"
        boolean en_drive "true si vigente en Drive"
        varchar nombre "cliente del nombre"
        numeric importe "importe del nombre"
        varchar lider_subcarpeta
        varchar extension
        bigint tamano_bytes
        date fecha_archivo
        varchar hora_archivo
        text observaciones
    }

    comprobantes_ocr {
        serial id_compr_ocr PK
        int id_compr_carpeta FK "UNIQUE"
        varchar metodo "winrt_ocr | pdf_parse"
        date fecha "fecha del ticket"
        varchar hora
        numeric importe "importe leido"
        varchar origen "banco/billetera"
        varchar destino "Empresa | Paola Estevez | otro"
        varchar emisor "quien transfiere"
        varchar codigo "referencia bancaria"
        text texto_crudo
        boolean leido_ok
        text observaciones
    }

    comprobantes_manuales {
        serial id_compr_manual PK
        int id_compr_carpeta FK "nullable"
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
        int id_compr_carpeta FK "nullable"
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

    comprobantes_cta_cte_perlanegra {
        serial id PK
        varchar campana
        date fecha
        varchar para "forma/destino en Excel"
        numeric monto
        varchar archivo_origen
        timestamp created_at
    }

    pedidos_pedidos {
        serial id_pedido PK
        varchar campana
        int nro_cliente
        varchar nombre
        int ud_pedidas
        numeric pvp
        varchar nombre_lider
        varchar estado
    }

    pedidos_borradores {
        serial id_borrador PK
        varchar cliente
        varchar campana
        jsonb datos
        varchar estado
    }
```

### 11.4 Mapa de Relaciones: Vínculos Físicos (FK) vs. Cruces Lógicos Dinámicos (SQL)

| Origen | Destino | Tipo de relación | Regla exacta de unión | Dónde se ejecuta |
| :--- | :--- | :--- | :--- | :--- |
| `comprobantes_ocr` | `comprobantes_carpeta` | **FK física 1:1** (`UNIQUE`, `ON DELETE CASCADE`) | `o.id_compr_carpeta = c.id_compr_carpeta` | `llenar_comprobantes_carpeta.js` |
| `comprobantes_manuales` | `comprobantes_carpeta` | **FK física 1:N** (nullable) + cruce dinámico | Al insertar (`POST`) y al sincronizar (`llenar_comprobantes_carpeta.js`): misma campaña normalizada + `ABS(COALESCE(c.importe, o.importe, -1) - m.importe) < 1` + destino equivalente + nombre exacto o `LIKE '%...%'`. En `GET /api/registros-manuales` además se re-evalúa con `LEFT JOIN LATERAL` tolerando `o.destino` en `('no identificado', 'no legible', 'pendiente de sincronizar')`. | `api.js` (`GET/POST /api/registros-manuales`), `llenar_comprobantes_carpeta.js` |
| `comprobantes_portal` (`subida_local`) | `comprobantes_carpeta` | **FK física 1:N** (`ON DELETE SET NULL`) | Busca `c.campana = campana AND (c.archivo = nombre OR c.archivo LIKE '%/' || nombre)`. | `api.js` (`POST /api/subir-comprobante`), `sincronizarPortalDesdeRegistroSubidos()` |
| `comprobantes_portal` (`consulta_portal`) | Archivos en `Cargar` | **Cruce lógico** (sin FK al insertar) | `normalizePortalKey(nombre_archivo)` (quita extensión, prefijo `YYYY-MM-DD_HH-MM_cliente_` y no alfanuméricos) con `fuente = 'consulta_portal' AND importe > 0` → estado `VERIFICADO` (`V`). | `api.js` (`GET /api/escanear-campana`) |
| `comprobantes_cta_cte_perlanegra` | `carpeta + ocr + manuales` | **Cruce lógico** (sin FK) | CTE `todos_comp` (`COALESCE(o.fecha, m.fecha)` y `ROUND(COALESCE(o.importe, m.importe), 2)`) + manuales activos sin archivo. 1º `LEFT JOIN LATERAL` por `campana + fecha + monto` → `coincide`; 2º `LEFT JOIN LATERAL` por `campana + monto` (menor diferencia de días) → `solo_monto`; resto → `sin_comprobante`. | `api.js` (`GET /api/cta-cte-perlanegra`) |
| `comprobantes_manuales` | `pedidos.pedidos` / `pedidos.borradores` | **Cruce lógico** (`EXISTS`) | `pedidos.pedidos`: `estado = 'activo'`, misma campaña normalizada y `LOWER(TRIM(p.nombre)) = LOWER(TRIM(m.nombre))`. `pedidos.borradores`: `estado = 'activo'` y `LOWER(TRIM(b.cliente)) = LOWER(TRIM(m.nombre))`. | `api.js` (`GET /api/registros-manuales`) |
| Archivos en `Cargar` | `pedidos.pedidos` (o `*Gerencia_Original*.xlsx`) / `pedidos.borradores` | **Cruce lógico** en memoria | 1º exacto en `pedidos.pedidos` (si está vacío, fallback a `*Gerencia_Original*.xlsx`) → `verde`; 2º ≥ 2 tokens normalizados en común → `azul`; 3º exacto en `pedidos.borradores` activos → `naranja`; 4º resto → `rojo`. | `api.js` (`GET /api/escanear-campana`) |
| `comprobantes_manuales` | `public.clientes` | **Sincronización unidireccional** (sin FK) | Al crear manual (`POST`), inserta en `clientes (nombre)` si no existe por `LOWER(nombre)`. | `api.js` (`POST /api/registros-manuales`) |

### 11.5 Vista Unificada `public.v_comprobantes_trazabilidad`
Reúne en una sola consulta las 4 tablas con FK sobre `comprobantes_carpeta`:
```sql
SELECT c.id_compr_carpeta, c.campana, c.archivo, c.hash_archivo,
       c.nombre AS cliente_archivo, c.importe AS importe_archivo, c.lider_subcarpeta,
       o.id_compr_ocr, o.metodo AS ocr_metodo, o.fecha AS ocr_fecha, o.hora AS ocr_hora,
       o.importe AS ocr_importe, o.origen AS ocr_banco_origen, o.destino AS ocr_destino,
       o.emisor AS ocr_emisor, o.codigo AS ocr_codigo, o.leido_ok AS ocr_leido_ok,
       m.id_compr_manual, m.fecha AS manual_fecha, m.nombre AS manual_cliente,
       m.importe AS manual_importe, m.destino AS manual_destino, m.lider AS manual_lider, m.estado AS manual_estado,
       p.id_compr_portal, p.fuente AS portal_fuente, p.estado_envio AS portal_estado,
       p.fecha_subida AS portal_fecha_subida, p.url_remota AS portal_url
FROM comprobantes_carpeta c
LEFT JOIN comprobantes_ocr o ON o.id_compr_carpeta = c.id_compr_carpeta
LEFT JOIN comprobantes_manuales m ON m.id_compr_carpeta = c.id_compr_carpeta AND m.estado = 'activo'
LEFT JOIN comprobantes_portal p ON p.id_compr_carpeta = c.id_compr_carpeta;
```
> [!IMPORTANT]
> Esta vista tiene como tabla base `comprobantes_carpeta`, por lo que **no incluye** registros manuales sin archivo (`id_compr_carpeta IS NULL`), consultas del portal sin `id_compr_carpeta` ni filas de `comprobantes_cta_cte_perlanegra`.

### 11.6 Controles Anti-Duplicados y Vigencia en Drive (Implementado 16/12/2026)

Para impedir físicamente la duplicación tanto de archivos en `comprobantes_carpeta` como de registros en `comprobantes_manuales`, rigen 4 controles simultáneos:

1. **Índice único parcial en PostgreSQL (`uq_manuales_activo_carpeta`)**:
   ```sql
   CREATE UNIQUE INDEX uq_manuales_activo_carpeta
   ON public.comprobantes_manuales (id_compr_carpeta)
   WHERE estado = 'activo' AND id_compr_carpeta IS NOT NULL;
   ```
   Un mismo archivo físico (`id_compr_carpeta`) **no puede** tener más de un registro manual activo.
2. **Validación `409 Conflict` en `POST /api/registros-manuales`**:
   * Si el comprobante coincide con un `id_compr_carpeta` que ya tiene un registro activo, rechaza la inserción con HTTP `409`.
   * Si es un registro sin archivo, rechaza con `409` si ya existe otro activo con igual `(campana, nombre, importe, destino)` (salvo confirmación explícita `forzarDuplicado: true`).
3. **Resolución de subcarpetas en `GET /api/escanear-campana`**:
   * `registradosManualesSet` compara tanto `relPath` (ej. `1226 TORRES/1226 63500 ...`) como `path.basename(archivo)`, asegurando que el punto de **Registrado** sea verde también para archivos dentro de subcarpetas de líderes.
4. **Deduplicación por `hash_archivo` (SHA-256) y baja lógica `en_drive` en `llenar_comprobantes_carpeta.js`**:
   * `comprobantes_carpeta.en_drive` (`boolean NOT NULL DEFAULT true`): al sincronizar una campaña, todo archivo que ya no existe en Drive pasa a `en_drive = false` (sin `DELETE` físico) y queda excluido de Dashboard, Registrar, Cargar y Cuenta Corriente.
   * Si un archivo en Drive fue renombrado o movido de subcarpeta (mismo `hash_archivo` en la misma campaña y la ruta vieja ya no existe), se **actualiza la fila existente** en lugar de crear una nueva. Si existen dos copias físicas idénticas (mismo SHA-256) en la misma carpeta, la copia secundaria se omite.

### 11.7 Brechas Técnicas Detectadas y Oportunidades de Mejora

| # | Área | Situación actual verificada en código / BD | Mejora recomendada |
| :-: | :--- | :--- | :--- |
| 1 | **Importación de Cta. Cte.** | `public.comprobantes_cta_cte_perlanegra` no tiene endpoint `POST` de importación desde UI, ni `UNIQUE` anti-duplicados, ni botón de exportar `.xlsx` en `cuenta_corriente.html`. | Agregar `POST /api/cta-cte-perlanegra/importar` (parser `.xls/.xlsx` con deduplicación) + exportación `.xlsx`. |
| 2 | **Conciliación bidireccional y 1:1** | `GET /api/cta-cte-perlanegra` solo cruza *Excel → comprobantes* con `LEFT JOIN LATERAL ... LIMIT 1` (dos pagos idénticos el mismo día matchean contra el mismo comprobante) y no usa `c.importe` como fallback si `o.importe` y `m.importe` son `NULL`. | Implementar emparejamiento 1:1 (consumiendo `id_compr_carpeta` / `id_compr_manual`), agregar pestaña/vista inversa (*Comprobantes `Empresa` sin acreditar en Cta. Cte.*) y fallback a `c.importe`. |
| 3 | **Persistencia del cruce de Cta. Cte.** | `comprobantes_cta_cte_perlanegra` no tiene FK ni estado de conciliación manual. | Agregar `id_compr_carpeta` (FK nullable) y `conciliado_manual` para fijar casos `solo_monto` y sumarlos a `v_comprobantes_trazabilidad`. |
| 4 | **Vínculo en `consulta_portal`** | `POST /api/consultar-comprobantes` inserta en `comprobantes_portal` sin resolver `id_compr_carpeta`. | Resolver `id_compr_carpeta` usando `normalizePortalKey()` al guardar o en `llenar_comprobantes_carpeta.js` para completar `v_comprobantes_trazabilidad`. |
| 5 | **Cruce con Pedidos y Borradores** | `Registrar` solo hace igualdad exacta contra `pedidos.pedidos` (no usa tokens/parecidos ni `*Gerencia_Original*.xlsx` ni `pedidos.pedidos_pn`). Además, el cruce con `pedidos.borradores` no filtra por `campana`. | Unificar la lógica de cruce de pedidos (migrando a `pedidos_mp` / `pedidos_pn`) y filtrar `borradores` por `campana`. |
| 6 | **Falsos positivos en `LIKE '%...%'`** | La vinculación `comprobantes_manuales` ↔ `comprobantes_carpeta` usa `LIKE` bidireccional por nombre y `LIMIT 1`, lo que puede enlazar el archivo equivocado ante nombres cortos o dos pagos iguales del mismo cliente. | Reemplazar por coincidencia por tokens (o `pg_trgm`) y evitar asignar un mismo `id_compr_carpeta` a dos registros manuales activos distintos. |
| 7 | **Doble fuente JSON + PostgreSQL** | `ocr_full_cache.json`, `destinatarios_cache.json` y `registro_subidos.json` conviven con PostgreSQL y pueden desincronizarse. | Migrar la lectura de `/api/escanear-campana` para apoyarse directamente en `comprobantes_ocr` y `comprobantes_portal` como fuente única. |
| 8 | **Tabla de control de cuentas destino** | La cuenta oficial de la Empresa (**PERLA NEGRA SRL**, Banco Santander, CBU `0720164220000001125540`, CUIT/CUIL `30-70865775-8` / `30708657758`, reflejada como `Santander/Trans` en el Excel de Cta. Cte.) está hardcodeada en `parsers.js`. | Crear una **tabla de control** (o extender `public.destinos`) con `titular`, `banco`, `cbu_cvu`, `cuit`, `codigo_cta_cte` (ej. `Santander/Trans`), `tipo` (`Empresa`/`Paola`) y `activo`, para validar OCR y Cta. Cte. desde BD. |


---

## Módulo Pedidos · Submódulo Borradores

### Base de Datos (`esquema pedidos`)
- **`pedidos.borradores`**: `id_borrador` (PK), `id_usuario`, `usuario_nombre`, `cliente`, `campana`, `datos` (`JSONB`), `estado` (`'activo' | 'inactivo'`), `created_at`, `updated_at`.
- **`pedidos.borradores_log`**: `id_log` (PK), `id_borrador` (FK `ON DELETE CASCADE`), `id_usuario`, `datos` (`JSONB`), `created_at`.
- **`pedidos.catalogo_descripcion`**: `id_producto` (PK), `codigo` (`UNIQUE`), `descripcion`, `precio`, `updated_at`.

### Endpoints API (`/api/borradores/*`, puerto `8086`)
- `GET /api/borradores`: Lista borradores activos (filtros opcionales `q`, `campana`, `id`).
- `GET /api/borradores/check-existente`: Verifica si existe un borrador activo para `cliente` y `campana`.
- `GET /api/borradores/clientes-autocomplete`: Autocompletado desde `public.clientes`.
- `GET /api/borradores/check-cliente`: Verifica si el cliente existe en `public.clientes`.
- `GET /api/borradores/productos-autocomplete`: Autocompletado desde `pedidos.catalogo_descripcion`.
- `GET /api/borradores/producto`: Obtiene un producto por `codigo`.
- `POST /api/borradores`: Crea o actualiza un borrador y registra versión en `pedidos.borradores_log`.
- `PATCH /api/borradores/estado`: Archivado lógico (`estado = 'inactivo'`).

---

## Actualización Técnica (20/12/2026)

* **`GET /api/resumen-actividad` (`Comprobantes/api.js`):** devuelve `resumen_campana` (`personas_con_comprobantes`, `personas_con_pedidos`, `total_comprobantes`, `total_pedidos`) y `diferencias`, excluyendo a los clientes activos de `public.clientes_sin_sena` (`GET/POST/DELETE /api/clientes-sin-sena`).
* **`Comprobantes/facturas_parser.js`:** extracción de códigos de facturas asistida por `pedidos.catalogo_descripcion` (código exacto + distancia OCR difusa + rescate por descripción y precio unitario).
* **Mantenimiento BD:** ejecutado `VACUUM ANALYZE` sobre `public.clientes_sin_sena`, `pedidos.historial_facturas`, `pedidos.catalogo_descripcion`, `public.comprobantes_manuales` y `public.comprobantes_carpeta`.
