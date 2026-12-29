// Lógica de cálculo de Unidades al 50% según reglas vigentes en pedidos.cantidades_ud_50

/**
 * Convierte un código de campaña nnAA (ej. "1026", "0127") en un entero ordenable cronológicamente (AA*100 + nn).
 * Devuelve -1 si el formato no es válido.
 */
function campanaToOrderKey(campana) {
  const m = String(campana || '').trim().match(/^(\d{2})(\d{2})$/);
  if (!m) return -1;
  return Number(m[2]) * 100 + Number(m[1]);
}

/**
 * Selecciona la regla activa de pedidos.cantidades_ud_50 vigente para una campaña dada:
 * la de mayor campana_inicio <= campana.
 */
function resolverReglaUd50(campana, reglas) {
  const targetKey = campanaToOrderKey(campana);
  if (targetKey < 0 || !Array.isArray(reglas) || !reglas.length) return null;

  let vigente = null;
  let vigenteKey = -1;
  for (const r of reglas) {
    if (!r || (r.estado && r.estado !== 'activo')) continue;
    const k = campanaToOrderKey(r.campana_inicio);
    if (k >= 0 && k <= targetKey && k > vigenteKey) {
      vigente = r;
      vigenteKey = k;
    }
  }
  return vigente;
}

/**
 * Calcula cuántas unidades al 50% corresponden según la cantidad de unidades pedidas y la regla vigente.
 * Ejemplo con regla 1026 (10 / 15 / 20 / rango 5):
 *   0..9 -> 0 | 10..14 -> 1 | 15..19 -> 2 | 20..24 -> 3 | 25..29 -> 4 | 30..34 -> 5 ...
 */
function calcularUd50Correspondientes(unidades, campana, reglas) {
  const u = Math.max(0, Math.floor(Number(unidades) || 0));
  const regla = resolverReglaUd50(campana, reglas);
  if (!regla) return { corresponden: 0, regla: null };

  const p1 = Number(regla.para_una_ud_50) || 0;
  const p2 = Number(regla.para_dos_ud_50) || 0;
  const p3 = Number(regla.para_tres_ud_50) || 0;
  const rango = Number(regla.rango_ud_50) || 0;

  let corresponden = 0;
  if (p1 > 0 && u >= p1) {
    if (p2 > 0 && u < p2) {
      corresponden = 1;
    } else if (p3 > 0 && u < p3) {
      corresponden = 2;
    } else if (p3 > 0 && u >= p3) {
      corresponden = 3 + (rango > 0 ? Math.floor((u - p3) / rango) : 0);
    } else {
      corresponden = 1;
    }
  }

  return {
    corresponden,
    regla: {
      id: regla.id,
      campana_inicio: regla.campana_inicio,
      para_una_ud_50: p1,
      para_dos_ud_50: p2,
      para_tres_ud_50: p3,
      rango_ud_50: rango
    }
  };
}

/**
 * Obtiene las unidades base de una campaña siguiendo la precedencia Factura > Empresa > Minipedido.
 */
function obtenerUnidadesBaseCampana(campObj) {
  if (!campObj) return { unidades: 0, fuente: 'Sin pedido' };

  const facturas = Array.isArray(campObj.facturas) ? campObj.facturas : [];
  const facsConUd = facturas.filter(f => f && f.unidades_pedidas != null && Number(f.unidades_pedidas) > 0);
  if (facsConUd.length) {
    const u = facsConUd.reduce((s, f) => s + (Number(f.unidades_pedidas) || 0), 0);
    return { unidades: u, fuente: 'Factura' };
  }

  const pedidos = Array.isArray(campObj.pedidos) ? campObj.pedidos : [];
  const empPeds = pedidos.filter(p => p && p.fuente === 'Empresa');
  if (empPeds.length) {
    const u = empPeds.reduce((s, p) => s + (Number(p.ud_pedidas) || 0), 0);
    return { unidades: u, fuente: 'Empresa' };
  }

  const mpPeds = pedidos.filter(p => p && p.fuente !== 'Empresa');
  if (mpPeds.length) {
    const u = mpPeds.reduce((s, p) => s + (Number(p.ud_pedidas) || 0), 0);
    return { unidades: u, fuente: 'Minipedido' };
  }

  return { unidades: 0, fuente: 'Sin pedido' };
}

module.exports = {
  campanaToOrderKey,
  resolverReglaUd50,
  calcularUd50Correspondientes,
  obtenerUnidadesBaseCampana
};
