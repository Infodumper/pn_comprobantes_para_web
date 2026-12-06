# PNCA2027 · Sistema Modular Perla Negra SRL / Costa Atlántica

> Documento maestro de contexto, arquitectura y reglas de negocio para el workspace `C:\TGPN\PNCA2027`.

---

## 1. Arquitectura Modular y Convivencia de Servidores

* **Producción actual (v1, INTACTA):** `C:\TGPN\comprobantes_para_web\` corriendo en puerto **`8085`** (usa JSON locales, NO usa PostgreSQL).
* **Sistema Modular nuevo (`PNCA2027`):**
  * **`Comprobantes/`** (`C:\TGPN\PNCA2027\Comprobantes\`): Puerto **`8086`**, conectado a PostgreSQL (`comprobantes_db`).
  * **`Pedidos/`** *(próximo módulo)*: Carpeta independiente conectada a la misma base PostgreSQL (`pedidos.pedidos`).
  * **Página Principal (`Index`)**: Portal modular en raíz para enlazar `Comprobantes`, `Pedidos`, etc.
* **Apache (puerto `80`)**: Sirve estáticos en LAN (`http://192.168.0.9/PNCA2027/Comprobantes/`). `Comprobantes/.htaccess` desactiva caché del navegador para `.html`, `.js`, `.mjs` y `.css`.
* **Inicio automático Windows 11:** `C:\TGPN\iniciar_servidor_tgpn.vbs` levanta en paralelo `:8000` (minipedido), `:8085` (producción v1) y `:8086` (`C:\TGPN\PNCA2027\Comprobantes`).

---

## 2. Base de Datos Única en PostgreSQL (`comprobantes_db`)

Se usa **una sola base de datos** (`comprobantes_db`, puerto `5432`) organizada por módulos/esquemas:

### 2.1 Módulo Comprobantes (4 tablas puras por origen + vista unificada)
* **`comprobantes_carpeta`** *(eje central, PK `id_compr_carpeta`)*: Solo datos de Drive (`campana`, `lider_subcarpeta`, `nombre`, `importe`, `archivo`, `extension`, `tamano_bytes`, `fecha_archivo`, `hora_archivo`, `hash_archivo` SHA-256, `observaciones`). `UNIQUE (campana, archivo)`.
* **`comprobantes_ocr`** *(1:1 con carpeta, PK `id_compr_ocr`, FK `id_compr_carpeta` `ON DELETE CASCADE`)*: Lectura WinRT OCR / `pdf-parse` (`metodo`, `fecha`, `hora`, `importe`, `origen`, `destino`, `emisor`, `codigo`, `texto_crudo`, `leido_ok`, `observaciones`).
* **`comprobantes_manuales`** *(PK `id_compr_manual`, FK `id_compr_carpeta`)*: Carga manual en página *Registrar* (`campana`, `fecha`, `hora`, `nombre`, `importe`, `destino`, `lider`, `estado` `'activo'|'inactivo'`, `observaciones`).
* **`comprobantes_portal`** *(PK `id_compr_portal`, FK `id_compr_carpeta` `ON DELETE SET NULL`)*: Subidas y consultas al portal de Perla Negra (`fuente`: `'subida_local'|'consulta_portal'`). `UNIQUE (fuente, campana, nombre_archivo)`.
* **Vista unificada `v_comprobantes_trazabilidad`**: Une las 4 tablas por `id_compr_carpeta`.
* **Catálogos (`public`)**: `clientes`, `lideres`, `destinos`, `usuarios`.

### 2.2 Módulo Pedidos (esquema `pedidos`)
* **`pedidos.pedidos`** (`id_pedido` PK, `campana`, `nro_cliente` `INTEGER`, `nombre`, `ud_pedidas`, `faltantes`, `pvp`, `extras`, `nombre_lider`, `observaciones`, `estado` `'activo'|'inactivo'`, `created_at`). `UNIQUE (campana, nro_cliente, nombre_lider)`.
* Script de importación: `Comprobantes/importar_pedidos.js`. Carpeta raíz de reportes: `G:\.shortcut-targets-by-id\1TCwvDPYSvp6HJ_dn2uIPsV0AOxMGJPTA\271026 Perla Negra\11 NACHO ADMINISTRATIVO\03 Reportes\Minipedido`.

---

## 3. Reglas de Negocio Clave

1. **Nunca se borran registros:** Tanto en `comprobantes_manuales` como en `pedidos.pedidos` se usa borrado lógico (`estado = 'inactivo'`, reactivable).
2. **Flujo aprobado de comprobantes:** El archivo debe estar en la carpeta de Drive **antes** de registrarse manualmente; al escanear/sincronizar (`llenar_comprobantes_carpeta.js`) se vincula `id_compr_carpeta` automáticamente y registros sin respaldo se marcan `⚠️ Sin Archivo`.
3. **Campañas:** Se normalizan a 4 dígitos `nnAA` (ej. `1126`, `1226`), aceptando carpetas históricas con `C` (`C1126 TOTAL`).
4. **Pedidos (Resumen Distribuidor vs Líder):** Los archivos de *Resumen Distribuidor* (ej. `1126 Estevez.xls`) no se cargan como pedidos individuales, sino que sirven como **validación de totales** contra la suma de los archivos de cada *Líder*.
5. **Exportación Excel:** Todas las descargas usan `.xlsx` nativo (OpenXML vía librería `xlsx` en backend) respetando filtros y orden activo.
6. **Documentación detallada:** Ver `Comprobantes/MANUAL_TECNICO.md` y `Comprobantes/MANUAL_USUARIO.md`.
