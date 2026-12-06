# Directive: Módulo Registrar (`Comprobantes`)

Especificación funcional de las secciones y casillas de entrada de datos de la pestaña **Registrar** (`#seccion-registrar` en `Comprobantes/index.html`).

---

## 1. Secciones Principales

* **Tarjeta Formulario de Carga Manual (`#card-form-manual`)**: Panel colapsable principal para registrar pagos manuales en `comprobantes_manuales`.
* **Modal Agregar Nuevo Cliente (`#btn-modal-nuevo-cliente`)**: Permite dar de alta un cliente en `public.clientes` sin salir de la carga.
* **Tabla de Comprobantes Registrados**: Listado de registros manuales con filtro por campaña/estado, borrado lógico (`estado = 'inactivo'`), reactivación y exportación a `.xlsx`.
* **Sincronización con Drive (`llenar_comprobantes_carpeta.js`)**: Vincula automáticamente `id_compr_carpeta` cuando existe el archivo en Drive; los registros sin respaldo se marcan `⚠️ Sin Archivo`.

---

## 2. Casillas de Entrada de Datos

* **Campaña (`#manual-campana`)**: Código de campaña de 4 dígitos `nnAA` (ej. `1126`). Obligatorio, autocompletado con la campaña activa.
* **Fecha (`#manual-fecha`)**: Fecha del comprobante (`type="date"`). Obligatorio.
* **Nombre / Cliente (`#manual-nombre`)**: Buscador con autocompletado contra `public.clientes` (`#clientes-autocomplete-dropdown`) y botón desplegable (`#btn-toggle-clientes`). Obligatorio.
* **Importe (`#manual-importe`)**: Monto del comprobante en pesos (`$`). Obligatorio.
* **Destino (`#manual-destino`)**: Cuenta o destinatario del pago (catálogo `destinos`, ej. Empresa / Paola).
* **Líder (`#manual-lider`)**: Líder asociado al vendedor/comprobante (catálogo `lideres`).
* **Observaciones (`#manual-observaciones`)**: Notas adicionales opcionales sobre el registro.
