# Manual de Usuario
## Sistema de Comprobantes Web v2 · Costa Atlántica / Perla Negra SRL

Bienvenido al **Sistema de Comprobantes Web v2**. Esta plataforma permite registrar comprobantes manualmente con auditoría automática contra Google Drive, consultar el historial de comprobantes cargados en Perla Negra por DNI y automatizar la lectura OCR, verificación y carga masiva de comprobantes por campaña.

---

## 1. Acceso al Sistema

### 1.1 Inicio Automático y Convivencia de Versiones
Al encender o reiniciar Windows 11, el sistema levanta automáticamente en segundo plano **ambas versiones en paralelo** sin interferirse:

| Versión | Entorno | Puerto | Acceso Local / Red |
| :--- | :--- | :---: | :--- |
| **Comprobantes v2** *(este manual)* | Nuevo / Mejora (PostgreSQL) | **`8086`** | `http://localhost:8086/` o `http://192.168.0.9/comprobantes_v2/` |
| **Comprobantes Web (v1)** | Producción actual | **`8085`** | `http://localhost:8085/` o `http://192.168.0.9/comprobantes_para_web/` |

### 1.2 Formas de Ingresar a Comprobantes v2
* **En el equipo servidor**: Abrí [http://localhost:8086/](http://localhost:8086/) (o ejecutá `iniciar_servidor.bat` si lo cerraste manualmente).
* **Desde cualquier equipo de la red local**: Ingresá a `http://192.168.0.9/comprobantes_v2/` o directamente a `http://192.168.0.9:8086/`.

---

## 2. Navegación Principal

En la barra superior encontrarás los **tres módulos principales**:

1. 📝 **Registrar Comprobantes**: Carga manual rápida de comprobantes en PostgreSQL, control automático contra los archivos de Drive (`Sin Archivo` / `En carpeta`), borrado lógico (`Activo` / `Inactivo`) y exportación a Excel `.xlsx`.
2. 📄 **Ver Comprobantes Cargados**: Consulta histórica de comprobantes registrados en Perla Negra por DNI.
3. 📤 **Cargar Comprobantes**: Escaneo automático de carpetas de campaña en Google Drive, lectura OCR, verificación de importes y subida por lotes de hasta 10 comprobantes.

En el extremo superior derecho, el indicador **API Conectada** confirma el enlace operativo con el servidor.

---

## 3. Módulo 1: Registrar Comprobantes (Carga Manual)

Permite registrar los pagos a medida que ingresan y auditarlos contra los comprobantes reales guardados en las carpetas de Google Drive.

### 3.1 Tarjeta "Registrar Comprobante" (Colapsable `▲ / ▼`)
* **Campaña**: Código de 4 dígitos `nnAA` (ej. `1126`, `1226`). Se autocompleta recordando la última utilizada.
* **Fecha**: Pre-cargada con la fecha actual (modificable).
* **Nombre (Cliente)**: Campo con **autocompletado inteligente** conectado al catálogo de clientes. Si el cliente no existe, hacé clic en **`+ Agregar nuevo cliente`** para darlo de alta sin salir de la pantalla.
* **Importe ($)**: Monto de la transferencia.
* **Destino**: Desplegable cerrado (`🏢 Empresa` o `👤 Paola`).
* **Líder**: Desplegable con el catálogo de líderes comerciales.
* **Estado**: `Activo` (predeterminado) o `Inactivo`.
* **Observaciones**: Notas libres opcionales.
* **Carga rápida consecutiva**: Al pulsar **Guardar Registro**, solo se limpian Cliente, Importe y Observaciones (conservando Campaña, Fecha, Destino y Líder) para agilizar cargas múltiples.

### 3.2 Tarjeta "Comprobantes Registrados" (Colapsable `▲ / ▼`)
* **Botón de contraer/expandir (`▲ / ▼`)**: Ubicado en la esquina superior derecha de ambas tarjetas, para ganar espacio en pantalla cuando trabajás solo con el formulario o solo con la tabla.
* **Filtros combinables**:
  * **Campaña**, **Líder**, **Destino** (`Empresa` / `Paola`), **Archivo** (`Todos`, `⚠️ Sin Archivo`, `✓ Con Archivo`), **Estado** (`Todos`, `Solo Activos`, `Solo Inactivos`) y **Buscar** (texto libre).
  * Hacer clic en la caja métrica roja **`Sin Archivo`** filtra directamente los registros sin respaldo en Drive.
* **Ordenamiento**: Hacé clic en cualquier encabezado de la tabla (`Fecha`, `Campaña`, `Líder`, `Nombre`, `Destino`, `Importe`, `Estado`) para ordenar ascendente o descendente.
* **Auditoría automática contra Drive (`⚠️ Sin Archivo`)**:
  * Cada comprobante manual se cruza automáticamente contra la carpeta de la campaña (comparando **Campaña**, **Nombre**, **Importe** y **Destino**).
  * Si existe el archivo coincidente, debajo del nombre se muestra **`✓ En carpeta`**.
  * Si **no** existe archivo coincidente, la fila completa se resalta con **fondo rojizo suave** y debajo del nombre aparece **`⚠️ Sin Archivo`**.
* **Borrado lógico (nunca se borra un registro)**:
  * Al hacer clic en la papelera (`🗑️`), el registro **no se elimina de la base de datos**: pasa a estado **`Inactivo`**, su nombre aparece tachado/atenuado y deja de sumar en el total acumulado.
  * Los registros inactivos muestran el botón **`↺` (Reactivar)** para volver a ponerlos como `Activo` en cualquier momento.
* **Exportar Excel (`.xlsx`)**: Descarga una planilla nativa de Microsoft Excel con exactamente los registros filtrados y el orden activo, incluyendo estado del registro y estado del archivo.

---

## 4. Módulo 2: Ver Comprobantes Cargados

Permite consultar el listado histórico de pagos registrados para un cliente en la base central de Perla Negra SRL.

### 4.1 Cómo realizar una consulta
1. Hacé clic en **Ver Comprobantes Cargados**.
2. Ingresá el **DNI del Cliente** (con o sin puntos) y pulsá **Consultar Comprobantes**.

### 4.2 Visualización y Exportación
* **Ficha del Cliente**: Nombre, DNI, cantidad de comprobantes, monto total, campañas y meses detectados.
* **Filtro por Campaña**: Selector desplegable y pastillas rápidas con contador por campaña.
* **Vistas**: **Por Meses** (tarjetas cronológicas) o **Tabla** (listado tabular con acceso directo al comprobante original).
* **Exportación**:
  * **Descargar Excel (`.xlsx`)**: Genera un archivo Excel nativo (sin advertencias de formato) respetando el filtro de campaña y búsqueda activa.
  * **Descargar JSON**: Exporta los datos completos en formato JSON.

---

## 5. Módulo 3: Cargar Comprobantes (Automatización por Campaña)

Automatiza la lectura, verificación OCR y carga masiva de comprobantes desde las carpetas locales sincronizadas de Google Drive.

### 5.1 Formato de Campañas
* Las campañas se identifican con 4 dígitos **`nnAA`** (dos dígitos de campaña + dos de año, ej. `1126`, `1226`, `1326`).
* El sistema reconoce automáticamente tanto carpetas históricas con **`C` delante** (`C1126 TOTAL`, `C1026 TOTAL`) como las nuevas carpetas sin `C` (`1226 TOTAL`).

### 5.2 Escaneo y Tabla de Comprobantes
1. Seleccioná la campaña en el desplegable y pulsá **Escanear Carpeta de Campaña**.
2. El sistema inspecciona los archivos (`.jpg`, `.jpeg`, `.png`, `.pdf`), ejecuta OCR cuando es necesario y muestra: **Encontrados**, **Ya Subidos**, **Faltan Subir** y **Duplicados**.
3. La tabla permite filtrar por estado, destino (`Empresa` / `No Empresa`) o texto libre, ordenar haciendo clic en los encabezados, y **exportar a Excel nativo (`.xlsx`)** respetando los filtros activos.

| Columna | Descripción |
| :--- | :--- |
| **Casilla (☑)** | Selecciona los comprobantes a subir en el lote activo (máximo 10). Los ya subidos quedan desactivados. |
| **Nombre del Archivo ⇅** | Muestra el archivo y su lectura OCR: `DESDE: (Banco emisor) • PARA: Empresa`. Si el destino **NO es Empresa**, se destaca en rojo con `⚠️ No Empresa`. |
| **Cliente ⇅ / Importe ⇅** | Nombre del cliente extraído del archivo e importe en verde. |
| **Imagen** | Miniatura con ampliación automática al pasar el cursor (o botón para abrir si es PDF). |
| **Estado** | Indicador normado: **P** (Pendiente, naranja), **E** (Enviado desde esta app, verde), **V** (Verificado con importe en el portal vía *Ver*, azul) y **F** (Fallido, rojo). Los estados **E** y **V** se contabilizan en *Ya Subidos* y no se vuelven a subir. |

---

## 6. Organización en Lotes de hasta 10 Comprobantes

Como el portal central admite hasta **10 comprobantes por envío**, la pantalla agrupa los archivos automáticamente en lotes de 10:

1. **Barra de Lotes (`Lote 1`, `Lote 2`... `Ver Todos`)**: Muestra pendientes por lote o tilde verde (`✓`) si el lote está completo.
2. **Límite Estricto de 10**: Impide marcar más de 10 archivos simultáneamente.
3. **Botón `⚡ Marcar 10 Pendientes`**: Marca los siguientes 10 comprobantes listos para subir con un solo clic.
4. **Avance Automático**: Al finalizar un lote, prepara el siguiente automáticamente.

---

## 7. Auditoría y Verificación de Importes (`⚠️ Importe`)

El sistema realiza un **triple cotejo de importes** para detectar errores de tipeo o discrepancias:

1. **Importe del Nombre**: Número escrito en el nombre del archivo tras la campaña (ej. `100000` en `c1126 100000 hilda cruz.jpeg`).
2. **Importe de Fila**: Valor mostrado en la columna *Cliente / Importe*.
3. **Importe del Comprobante (OCR/PDF)**: Monto real leído dentro de la imagen o del PDF.

Si alguno no coincide (o no pudo leerse), el nombre del archivo se tiñe de **ROJO** con la insignia **`⚠️ Importe`** y al pasar el cursor detalla la diferencia exacta.

---

## 8. Lectura de Banco Origen (`DESDE:`) y Cuenta Destino (`PARA:`)

* **`DESDE:`**: Identifica el banco o billetera emisora (**Mercado Pago**, **Cuenta DNI**, **Naranja X**, **Personal Pay**, **Banco Nación**, **Credicoop**, **Santander**, **Galicia**, **BBVA**, **Brubank**, **Ualá**, **Macro**, **Patagonia**, etc.).
* **`PARA:`**: Unifica cualquier variante de la empresa (*Perla Negra SRL*, CUIT o CBU de Perla Negra) bajo la etiqueta verde **`Empresa`**. Si el dinero fue enviado a un tercero particular, muestra el nombre detectado y resalta la alerta **`⚠️ No Empresa`**.

---

## 9. Preguntas Frecuentes

### ¿Qué hago si un archivo dice "Pendiente de sincronizar"?
Ocurre cuando Google Drive para Escritorio todavía no descargó el archivo localmente. Abrí la carpeta en el Explorador de Windows para que Drive lo descargue y volvé a escanear.

### ¿Si "elimino" un comprobante en la página Registrar, se borra para siempre?
No. Solo se marca como **`Inactivo`** para preservar el historial completo de auditoría. Podés verlo filtrando por `Solo Inactivos` y reactivarlo con el botón **`↺`**.

### ¿Puedo usar la versión vieja (`comprobantes_para_web`) y la nueva (`comprobantes_v2`) al mismo tiempo?
Sí. La versión de producción funciona en el puerto **`8085`** sin tocar PostgreSQL, y `comprobantes_v2` funciona en el puerto **`8086`** con su propia base PostgreSQL.

---

## 10. Mapa Completo de Información de Comprobantes (por Origen)

Para ordenar y auditar la información sin mezclar fuentes, **Comprobantes v2** separa los datos según su origen en **4 tablas puras de comprobantes** (más catálogos maestros y cruces automáticos):

### 10.1 Registro Manual → Tabla `comprobantes_manuales`
Información cargada por el operador en la página **Registrar**:
* **Campaña**, **Fecha**, **Hora** (automática al guardar), **Nombre (Cliente)**, **Importe ($)**, **Destino** (`Empresa` / `Paola`), **Líder**, **Estado** (`activo` / `inactivo`), **Observaciones** y vínculo `id_compr_carpeta` si coincidió con un archivo.

### 10.2 Carpeta + Nombre de Archivo → Tabla `comprobantes_carpeta`
Información deducida exclusivamente de Google Drive por ubicación, nombre del archivo (`[C]nnAA <importe> <cliente>.<ext>`) y metadatos de disco:
* **Campaña** (carpeta/prefijo), **Líder por subcarpeta**, **Nombre del cliente**, **Importe del nombre**, **Archivo / ruta relativa**, **Extensión**, **Tamaño en bytes**, **Fecha y hora del archivo en disco**.

### 10.3 Lectura OCR / PDF → Tabla `comprobantes_ocr`
Información "leída" del interior de la imagen o PDF (relación 1 a 1 con `comprobantes_carpeta`):
* **Método** (`winrt_ocr` / `pdf_parse`), **Fecha y hora reales de la operación**, **Importe real impreso**, **Banco/Billetera de Origen (`DESDE:`)**, **Cuenta Destino (`PARA:`)**, **Emisor real (quien transfiere)**, **Código de referencia / operación**, **Texto crudo completo**, **Estado de lectura (`leido_ok`)** y **Observaciones de discrepancias**.

### 10.4 Portal Externo Perla Negra → Tabla `comprobantes_portal`
Información intercambiada con la API central de Perla Negra (Google Apps Script):
* **Fuente** (`subida_local` desde *Cargar* o `consulta_portal` desde *Consultar*), **Campaña**, **DNI y Cliente**, **Fecha/Hora**, **Importe**, **Tipo**, **Destino**, **Nombre de archivo**, **URL remota**, **Código de referencia**, **Estado de envío** (`PENDIENTE` / `ENVIADO` / `FALLIDO`), **Usuario** y **Fecha de subida**.

### 10.5 Datos Derivados (Cruces Automáticos) y Catálogos Maestros
* **Cruces automáticos**: Coincidencia `comprobantes_manuales` ↔ `comprobantes_carpeta` + `comprobantes_ocr` (`⚠️ Sin Archivo`), triple cotejo de importes (`⚠️ Importe`), alerta `⚠️ No Empresa` y detección de duplicados.
* **Catálogos maestros**: `clientes` (nombre, DNI, teléfono, nro_cliente), `lideres`, `destinos` y `usuarios`.

### 10.6 Cuadro Resumen: Matriz Dato vs Origen

| Dato | `comprobantes_manuales` | `comprobantes_carpeta` | `comprobantes_ocr` | `comprobantes_portal` | Cruce / Auditoría |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Campaña** | ✔ | ✔ | *(vía FK)* | ✔ | ✔ coteja |
| **Fecha / Hora** | ✔ (carga) | ✔ (disco) | ✔ (ticket real) | ✔ | — |
| **Cliente (Revendedor)** | ✔ (catálogo) | ✔ (archivo) | — | ✔ | ✔ coteja |
| **Emisor real (quien paga)** | — | — | ✔ | — | ✔ avisa si difiere |
| **Importe ($)** | ✔ | ✔ | ✔ | ✔ | ✔ triple cotejo |
| **Banco / Billetera Origen** | — | — | ✔ | — | — |
| **Destino (`Empresa` / otro)** | ✔ | — | ✔ | ✔ | ✔ coteja / alerta |
| **Líder** | ✔ | ✔ (subcarpeta) | — | — | — |
| **Código de Referencia** | — | — | ✔ | ✔ | ✔ duplicados |
| **Archivo físico / Enlace** | FK `id_compr_carpeta` | ✔ (ruta local) | FK 1:1 | ✔ (URL remota) | ✔ `Sin Archivo` |
| **Estado** | ✔ (`activo`/`inactivo`) | — | ✔ (`leido_ok`) | ✔ (`ENVIADO`, etc.) | — |
| **Observaciones** | ✔ (manuales) | ✔ (archivo) | ✔ (discrepancias) | — | — |

---

## Actualización (Diciembre 2026)

* **Ficha Completa en Cargar**: Al hacer clic sobre el nombre de un comprobante se abre un pop-up con todos sus datos (OCR, Drive, Portal, duplicados) y un desplegable para cambiar su **Destino (Para)**.
* **Ficha Completa Editable en Registrar**: Al hacer clic sobre el nombre del cliente en *Comprobantes Registrados* se abre un pop-up donde se pueden modificar todos los campos del registro (`Campaña`, `Fecha`, `Líder`, `Nombre`, `Destino`, `Importe`, `Estado`, `Observaciones`).
* **Carpetas de Campaña sin `C`**: Se soporta la nomenclatura `nnAA TOTAL` (ej. `1226 TOTAL`) además de las carpetas históricas `CnnAA TOTAL`.
