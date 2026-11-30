# Comparativa de Alcance y Valor Agregado
## La Empresa (Central) vs. Perla Negra Costa Atlántica + Sistemas (Infodumper)
*Sistema de Comprobantes Web · Versión Noviembre 2026*

---

## 1. Definición de Actores y Responsabilidades

Para entender el verdadero impacto de este sistema, es imprescindible diferenciar los tres niveles de responsabilidad que intervienen en el flujo:

```
┌──────────────────────────────────────────────────────────────────────────────────┐
│ 1. LA EMPRESA (Perla Negra Central)                                              │
│    SÓLO facilita dos páginas web básicas:                                        │
│    • Página A: Formulario para subir comprobantes.                               │
│    • Página B: Consulta básica para ver los comprobantes subidos.                │
│    (Sin validaciones, sin OCR, sin ordenamiento, con límites estrictos de cuota) │
└────────────────────────┬─────────────────────────────────────────────────────────┘
                         │
                         ▼
┌──────────────────────────────────────────────────────────────────────────────────┐
│ 2. PERLA NEGRA COSTA ATLÁNTICA (Procesos y Calidad)                             │
│    Diseño operativo del circuito y estandarización del trabajo:                  │
│    • Organización en Google Drive por carpetas de Campaña (CnnAA).               │
│    • Regla de nomenclatura estándar: [Campaña] [Importe] [Cliente].[ext]        │
│    • Criterio de auditoría de destino (el pago debe ser a la Empresa).           │
│    • Detección de necesidades de control de calidad y prevención de errores.     │
└────────────────────────┬─────────────────────────────────────────────────────────┘
                         │
                         ▼
┌──────────────────────────────────────────────────────────────────────────────────┐
│ 3. SISTEMAS (Infodumper + Asistente Antigravity)                                 │
│    Desarrollo técnico, automatización integral y capa inteligente local:         │
│    • Servidor local en Node.js (Puerto 80, arranque silencioso en Windows 11).   │
│    • Escaneo desatendido de las carpetas de Google Drive de Costa Atlántica.     │
│    • Motor OCR nativo ultrarrápido (WinRT + pdf-parse) sin costos de nube.       │
│    • Detección automática de Destinatario (Empresa vs No Empresa) y Banco.       │
│    • Triple cotejo automático de importes con alertas en rojo.                   │
│    • Orquestador de subida en lotes de 10 con protección anti-saturación.        │
│    • Base de datos local de persistencia (anti-duplicados y caché).              │
│    • Nueva interfaz unificada (SPA) con métricas, zoom y exportación a Excel.   │
└──────────────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Cuadro Comparativo Integral

| Dimensión Operativa | 🏢 Lo que facilita "La Empresa" (Central) | 🌊 Lo que aportó "Costa Atlántica" (Procesos y Calidad) | 💻 Lo que construyó "Sistemas" (Infodumper + Antigravity) |
| :--- | :--- | :--- | :--- |
| **Punto de Entrada** | Una página web simple para enviar un comprobante a la vez (o en bloque sin control). | Organización física de archivos en carpetas compartidas de Google Drive (`C:\PerlaNegra\02 PAGOS`). | **Escaneo desatendido** de carpetas locales de Drive. Detección automática de campañas y archivos sin interacción manual. |
| **Identificación de Archivos** | Ninguna. La empresa recibe el archivo con cualquier nombre que tenga. | **Protocolo de nomenclatura estricto**: `CnnAA [Monto] [Nombre Cliente]` (ej: `C1026 10000 clara nieto.jpeg`). | **Parser inteligente** que descompone el nombre, extrae campaña, cliente y monto presupuestado, vinculándolo a la fila correspondiente. |
| **Lectura del Documento** | Nula. La página central recibe el archivo como una "caja negra" en Base64. | Revisión visual humana abriendo foto por foto antes de cargar. | **Motor OCR Nativo Híbrido** (Windows Media OCR WinRT + `pdf-parse`): lee imágenes y PDFs a más de 20 archivos/seg 100% offline. |
| **Seguridad de Destinatario (Cuenta de Destino)** | Ninguna. La página de la empresa acepta cualquier comprobante, incluso si el cliente transfirió a otra persona. | Pauta de calidad: exigir que el comprobante sea a favor de la cuenta recaudadora oficial de Perla Negra SRL. | **Auditoría automática de receptor (`PARA: Empresa` vs `No Empresa`)**: identifica CUIT, CBU Santander y razón social. Alerta en **ROJO** y bloquea la subida de comprobantes ajenos. |
| **Detección del Banco Emisor** | Inexistente. | Observación visual en caso de reclamos. | **Detección automática (`DESDE:`)**: clasifica Mercado Pago, Naranja X, Cuenta DNI, BNA, Credicoop, Santander, Galicia, etc. |
| **Auditoría de Importes** | La página sube el comprobante con `monto: ""` (vacío). La administración debe revisarlo y tipear el valor a mano más tarde. | Validación manual cruzando lo que figura en la planilla/nombre contra la imagen. | **Triple Cotejo en Tiempo Real**: compara (1) Nombre de archivo = (2) Fila/Cliente = (3) OCR del comprobante. Alerta en **ROJO** si difiere un centavo. |
| **Control de Duplicados** | Ninguno. Si el operador sube el mismo comprobante dos veces, la empresa lo registra duplicado. | Registro manual en planillas para evitar reenvíos. | **Registro de persistencia (`registro_subidos.json`)**: el sistema recuerda qué archivos ya se enviaron, impidiendo físicamente subirlos de nuevo. |
| **Manejo de Saturación y Errores de Red** | La página oficial se cuelga o da error de `límite` (Google Apps Script) si se mandan varios comprobantes seguidos. | Frustración operativa: reintentar a mano, sin saber cuáles entraron y cuáles fallaron. | **Orquestador Anti-Saturación**: Lotes de 10, validación única de DNI, pausas de 2.5s entre archivos, descanso de 10s y auto-recuperación de 35s si salta el límite. |
| **Consulta de Comprobantes Cargados** | Una página web básica que muestra una lista plana de registros por DNI. | Necesidad de saber totales, campañas aportadas y evolución del cliente. | **Centro de Consulta Avanzado**: tarjetas agrupadas por mes, pastillas dinámicas por campaña (`C1026`, etc.), métricas de totales y exportación limpia a **Excel (.xls)** y **JSON**. |
| **Previsualización** | Abrir links externos lentos o buscar el archivo en el Explorador de Windows. | Apertura individual de imágenes en visor de fotos. | **Miniaturas interactivas con Zoom al pasar el cursor** y visor directo de PDFs embebidos en el navegador. |
| **Disponibilidad y Despliegue** | Depende de enlaces y pestañas abiertas por separado. | Trabajo sobre una PC de escritorio con carpetas locales de Drive. | **Servidor Web Local (Puerto 80)**: arranca solo al encender la máquina (VBS silencioso) y permite acceso desde cualquier PC de la red (`192.168.0.x`). |

---

## 3. Desglose del Valor Aportado por Cada Parte Propia

### A. El Aporte de Perla Negra Costa Atlántica (Procesos y Calidad)
Sin un método operativo, la automatización no tiene sobre qué apoyarse. La dirección de Procesos y Calidad aportó:
1. **Normalización del flujo de campañas:** Creó el concepto de carpetas `CnnAA TOTAL` en Google Drive, evitando que los comprobantes queden dispersos en WhatsApp o correos.
2. **Gramática y nomenclatura estricta de archivos:** Estableció la regla `[Campaña] [Importe] [Cliente]`, sentando la base de datos previa necesaria para cualquier cotejo.
3. **Criterios de control de calidad:** Fijó las reglas de negocio críticas:
   - Todo pago debe ir a la cuenta oficial de la Empresa (evitar desvíos o estafas).
   - Todo monto registrado debe coincidir exactamente con el comprobante bancario.

### B. El Aporte de Sistemas (Infodumper + Antigravity)
Sistemas tomó las dos páginas rudimentarias de la Empresa y el proceso estructurado de Costa Atlántica para construir un **sistema integral que elimina la carga manual y blinda la operación**:

1. **Reemplazo total de la experiencia de usuario:**  
   Se eliminó la necesidad de usar las dos páginas aisladas de la Empresa. El operador trabaja en una sola aplicación web moderna (SPA), conectada directamente a la API de la Empresa pero con una interfaz ágil, reactiva y guiada.

2. **Capa de Inteligencia Documental (OCR local sin costo):**  
   Implementó la lectura automática de comprobantes utilizando la aceleración por hardware de Windows 11 (`Windows.Media.Ocr`), abstrayendo al usuario de tener que tipear montos, bancos o destinatarios.

3. **Blindaje contra Errores (Triple Cotejo y Filtro No Empresa):**  
   El software vigila activamente cada archivo: si el destinatario no es Perla Negra SRL, lo pinta de **rojo** y lo desmarca; si el monto del nombre no coincide con el del papel bancario, lo pinta de **rojo** y explica la diferencia.

4. **Automatización de Subida Resiliente (Anti-Crash):**  
   Transformó la frágil API de Apps Script de la Empresa en un flujo estable: segmenta en lotes de 10, respeta los tiempos de descanso necesarios para no saturar el servidor y reintenta de forma transparente si hay bloqueos de cuota.

5. **Auditoría, Trazabilidad y Exportación Gerencial:**  
   Convirtió la simple consulta por DNI en un tablero de control con filtros por campaña, agrupación cronológica y descarga en Excel para liquidaciones o conciliaciones contables.

---

## 4. Conclusión

* **La Empresa:** Pone a disposición únicamente la **puerta de entrada y salida** (las dos páginas web que conectan a su base central en Google Apps Script/Sheets).
* **Perla Negra Costa Atlántica:** Creó el **método, la disciplina y las reglas de calidad** para ordenar los pagos y carpetas.
* **Sistemas (Infodumper + Antigravity):** Creó la **maquinaria tecnológica** que automatiza el método, lee los documentos, previene fraudes/errores y dialoga con la plataforma de la Empresa de forma rápida, segura y desatendida.
