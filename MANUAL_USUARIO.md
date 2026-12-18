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
* **Cuenta Corriente**: Nuevo submódulo `Comprobantes › Cuenta Corriente` para cruzar los pagos imputados en el Excel de Perla Negra contra los comprobantes cargados en el sistema.
* **Panel de Control (`Comprobantes/dashboard.html`)**: Nueva pantalla principal del módulo con filtros multi-campaña/líder, 4 fichas interactivas (Drive, Registrados/Cargados, Empresa → Acreditados, Empresa → Cuenta Corriente), matriz de gestión inline arriba y 4 gráficos comparativos abajo.
* **Sección Acreditados**: La pestaña *Ver* fue renombrada a **Acreditados** (`#acreditados`, manteniendo compatibilidad con `#ver`).

---

## 11. Ciclo de Vida Completo de un Comprobante y Verificaciones

Esta sección resume el recorrido completo de un comprobante desde que se guarda en Google Drive hasta su conciliación final contra el Excel de Cuenta Corriente de Perla Negra, indicando qué valida el sistema en cada paso y qué conviene mejorar.

### 11.1 Etapa 1 · Guardado del archivo en Google Drive
1. **Ubicación**: Carpeta de la campaña dentro de `02 PAGOS\` en Google Drive (formato actual `nnAA TOTAL`, ej. `1226 TOTAL`; también se reconocen históricas `CnnAA TOTAL`, `nnAA` o `CnnAA`).
   * Si se guarda dentro de una subcarpeta con nombre de líder, el sistema deduce automáticamente el líder desde esa subcarpeta; si está en la raíz de la campaña, asigna `ESTEVEZ PAOLA`.
2. **Formato obligatorio del nombre**:
   ```text
   nnAA xxxx nombre.ext
   ```
   * **`nnAA`**: 4 dígitos de campaña + año (ej. `1226`; tolera `C` histórica adelante como `C1126`).
   * **`xxxx`**: importe numérico del pago (sin signo `$` ni centavos; admite separador de miles con punto, ej. `45000` o `45.000`).
   * **`nombre`**: nombre del cliente / revendedor (ej. `MARIA LOPEZ`).
   * **`.ext`**: imagen (`.jpg`, `.jpeg`, `.png`) o documento (`.pdf`).
   * **Ejemplo válido**: `1226 45000 MARIA LOPEZ.jpg`.
3. **Regla clave**: El archivo debe quedar guardado en Drive **antes** de registrarlo manualmente para que la auditoría pueda vincularlo automáticamente.

### 11.2 Etapa 2 · Registro Manual (`Comprobantes › Registrar`)
1. El operador carga el pago en **`+ Registrar Comprobante`**: Campaña (`nnAA`), Fecha, Cliente (autocompletado desde `clientes`), Importe, Destino (`Empresa` o `Paola`), Líder, Estado (`Activo`) y Observaciones.
2. Al guardar:
   * Se registra la fecha y hora del alta en `comprobantes_manuales`.
   * Si el cliente no existía en el catálogo `clientes`, se crea automáticamente.
   * El sistema busca inmediatamente un archivo coincidente en `comprobantes_carpeta` (misma campaña, importe con tolerancia < `$1`, destino equivalente y nombre exacto o contenido).
3. **Verificaciones visibles en la tabla**:
   * **Respaldo en Drive**: `✓ En carpeta` (vinculado) o **`⚠️ Sin Archivo`** (fila rojiza si todavía no está el archivo o no coinciden campaña/importe/destino/nombre).
   * **Cruce con Pedidos / Borradores**:
     * Sin alerta: el cliente tiene pedido activo en la campaña.
     * **`Borrador`** *(naranja)*: no figura en pedidos pero tiene un borrador activo.
     * **`⚠️ Sin Pedido`** *(rojo)*: no tiene pedido ni borrador activo.
   * **Borrado lógico**: Eliminar (`🗑️`) nunca borra el dato; pasa a `Inactivo`, deja de sumar y se puede reactivar con `↺`.
   * **Bloqueo anti-duplicados**: El sistema impide registrar dos veces el mismo archivo (avisa con error de duplicado) y, al escanear Drive, detecta archivos renombrados por su huella digital (SHA-256) y marca automáticamente como fuera de Drive los archivos que ya fueron eliminados de la carpeta (sin borrar historial).

### 11.3 Etapa 3 · Carga desde Carpeta y Lectura OCR (`Comprobantes › Cargar`)
1. Se selecciona la campaña y se ejecuta **Escanear Carpeta de Campaña**.
2. El sistema lee todos los archivos de la carpeta en Drive, extrae los datos del nombre (`nnAA`, importe, cliente) y ejecuta lectura automática del contenido (**`pdf-parse`** para PDFs y **OCR WinRT** offline para imágenes) obteniendo: **fecha real del ticket**, **hora**, **importe impreso**, **banco/billetera origen (`DESDE:`)**, **cuenta destino (`PARA:`)**, **emisor real** y **código de referencia**.
3. En paralelo, sincroniza la carpeta en PostgreSQL (`comprobantes_carpeta` + `comprobantes_ocr`) y **vincula retroactivamente** los registros manuales que habían quedado sin archivo.
4. **Verificaciones automáticas en la grilla**:
   * **Triple cotejo de importes (`⚠️ Importe`)**: compara importe del nombre de archivo vs. importe de la fila vs. importe leído por OCR/PDF. Si difieren o no se pudo leer, marca en rojo.
   * **Control de Destino (`PARA:`)**: unifica Perla Negra / CUIT `30-70865775-8` / CBU Santander como **`Empresa`**, y detecta `Paola Estévez` u otros terceros como **`⚠️ No Empresa`** (alerta roja para evitar subir pagos ajenos).
   * **Control de Duplicados**: detecta códigos de referencia repetidos dentro de la campaña o ya subidos anteriormente.
   * **Columna Pedido** *(cuadrado)*:
     * **Verde**: cliente exacto en pedidos de la campaña (o en el Excel `*Gerencia_Original*.xlsx`).
     * **Azul**: coincidencia por parecido (≥ 2 palabras del nombre coinciden con un pedido).
     * **Naranja**: solo tiene borrador activo.
     * **Rojo**: sin pedido ni borrador.
   * **Columna Registrado** *(punto)*: **Verde** si ya está vinculado a un comprobante manual activo; **Rojo** si falta registrarlo (clic para abrir el formulario precargado).

### 11.4 Etapa 4 · Subida al Portal de Perla Negra y Verificación (`Cargar` → `Acreditados`)
1. Desde **Cargar**, se seleccionan hasta **10 comprobantes** por lote y se envían al portal de Perla Negra (Apps Script).
   * Al enviarse, quedan guardados como **`E` (Enviado)** y no pueden volver a seleccionarse.
2. En **Comprobantes › Acreditados**, al consultar por **DNI del cliente**, el sistema trae lo que ya auditó Perla Negra y lo guarda localmente (`comprobantes_portal`).
   * Cuando un comprobante aparece en esa consulta con **importe auditado mayor a 0**, al volver a escanear en *Cargar* pasa automáticamente de `E` (Enviado) a **`V` (Verificado)**.

### 11.5 Etapa 5 · Verificación de Cuenta Corriente con Excel (`Comprobantes › Cuenta Corriente`)
1. Perla Negra envía un Excel de progreso / cuenta corriente de la campaña (ej. `20261215 1226 Estevez Progreso 1.xls`) con los pagos imputados (`Fecha`, `Forma / Para`, `Monto`).
   * **Pauta general de destino (`Empresa` ↔ `Santander/Trans`)**: Actualmente la cuenta recaudadora oficial de la Empresa es **PERLA NEGRA SRL** · **Banco Santander** · **CBU `0720164220000001125540`** · **CUIT/CUIL `30-70865775-8` (`30708657758`)**. Por ese motivo, en el Excel de Cuentas Corrientes los pagos transferidos a esa cuenta figuran en la columna `Forma (Para)` como **`Santander/Trans`** (*Transferencia a Santander*).
2. Esos pagos se cargan en la tabla `comprobantes_cta_cte_perlanegra` y se consultan en **`Comprobantes › Cuenta Corriente`**.
3. El sistema cruza automáticamente cada pago del Excel contra **todos nuestros comprobantes** (carpeta + OCR + manuales activos, incluso los manuales sin archivo), clasificando cada fila en uno de 3 estados:
   * **`Coincide`** *(verde)*: misma campaña, **misma fecha** y **mismo monto exacto** (muestra el cliente asociado).
   * **`Solo monto`** *(amarillo)*: misma campaña y **mismo monto**, pero con **fecha distinta** (muestra la fecha real de nuestro comprobante entre paréntesis para revisar rápido si fue demora bancaria o fecha de carga).
   * **`Sin comprobante`** *(rojo)*: pago imputado por Perla Negra que no coincide con ningún comprobante registrado para esa campaña y monto.
4. La pantalla muestra los totales acumulados (cantidad de pagos, total `$`, coinciden, solo monto, sin comprobante), filtros por **Campaña**, **Estado de cruce** y buscador libre, y ordenamiento por columna.

### 11.6 Resumen de Verificaciones por Etapa

| Etapa | Pantalla | Qué verifica | Señal en pantalla |
| :--- | :--- | :--- | :--- |
| **1. Archivo** | Google Drive | Nomenclatura `nnAA xxxx nombre.ext` y carpeta de campaña | Carpeta detectada en desplegable |
| **2. Registro** | `Comprobantes › Registrar` | Existencia en Drive + pedido/borrador + borrado lógico | `✓ En carpeta` / `⚠️ Sin Archivo`, `Borrador` / `⚠️ Sin Pedido` |
| **3. Escaneo** | `Comprobantes › Cargar` | Triple cotejo de importes, destino `Empresa`, duplicados por referencia, pedido y registro manual | `⚠️ Importe`, `⚠️ No Empresa`, duplicado, cuadrado Pedido (V/A/N/R), punto Registrado (V/R) |
| **4. Portal** | `Cargar` y `Acreditados` | Envío sin duplicar (lotes de 10) + importe auditado por la Empresa | Estado `P` → `E` → `V` (o `F`) |
| **5. Cta. Cte.** | `Comprobantes › Cuenta Corriente` | Pagos del Excel de Perla Negra contra nuestros comprobantes por campaña + fecha + monto | `Coincide` (verde), `Solo monto` (amarillo), `Sin comprobante` (rojo) |

### 11.7 Qué falta y qué conviene mejorar (Vista Operativa)
* **Subir el Excel de Cuenta Corriente desde la pantalla**: hoy la importación del `.xls` de Progreso se realiza por fuera (script) y no hay botón de "Importar Excel" ni exportación `.xlsx` en `Cuenta Corriente`.
* **Ver el cruce inverso en Cuenta Corriente**: hoy se ven los pagos que imputó Perla Negra y si tienen comprobante nuestro, pero todavía **no se listan los comprobantes nuestros destinados a `Empresa` que NO aparecen acreditados** en la Cuenta Corriente.
* **Cruce 1 a 1 en pagos repetidos**: si hubo dos pagos del mismo monto el mismo día, conviene que cada pago del Excel consuma un comprobante distinto (sin repetir el mismo cliente en dos filas).
* **Unificar el cruce de Pedidos en Registrar**: *Cargar* ya detecta nombres parecidos (azul) y usa el Excel `*Gerencia_Original*.xlsx` como respaldo; *Registrar* hoy solo busca coincidencia exacta en `pedidos.pedidos`.
* **Tabla de control de cuentas destino oficiales**: hoy la cuenta oficial de Perla Negra (`Santander · CBU 0720164220000001125540 · CUIT 30-70865775-8`) está fija en el código; conviene pasarla a una **tabla de control en BD** (con titular, banco, CBU/CVU, CUIT, alias/etiqueta del Excel como `Santander/Trans` y vigencia) para administrar cambios o múltiples cuentas sin tocar código.
* **Confirmación manual de conciliación**: poder marcar un caso `Solo monto` como "Conciliado" o asociarlo manualmente a un comprobante puntual.


---

## Módulo Pedidos · Borradores

1. **Inicio**: Elegí **Nuevo Borrador** para simular un pedido o **Mis Borradores** para ver y editar los guardados.
2. **Simulador**:
   - Ingresá el **Cliente** (con autocompletado desde la base) y la **Campaña**.
   - Agregá productos buscando por **Código o Descripción** (trae el PVP automáticamente) y elegí entre 1 y 3 unidades.
   - El sistema calcula automáticamente los descuentos (1, 3 o 4 unidades al 50% al llegar a 10, 15 o 20+ unidades, y 25% o 30% al resto), el **Total PVP**, la **Seña (50%)** y la **Ganancia Estimada**.
   - Podés **Guardar Borrador**, **Descargar Imagen** o **Enviar por WhatsApp**.
3. **Mis Borradores**: Alterná entre vista de **Tarjetas**, **Tabla** o **Resumen**, abrí cualquier borrador para editarlo o archivalo sin borrarlo definitivamente.
