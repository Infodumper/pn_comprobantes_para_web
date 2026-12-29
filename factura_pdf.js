const PDFDocument = require('pdfkit');

// Tabla Code 128B (valores 0..106) para generar código de barras vectorial real
const CODE128_PATTERNS = [
  '212222','222122','222221','121223','121322','131222','122213','122312','132212','221213',
  '221312','231212','112232','122132','122231','113222','123122','123221','223211','221132',
  '221231','213212','223112','312131','311222','321122','321221','312212','322112','322211',
  '212123','212321','232121','111323','131123','131321','112313','132113','132311','211313',
  '231113','231311','112133','112331','132131','113123','113321','133121','313121','211331',
  '231131','213113','213311','213131','311123','311321','331121','312113','312311','332111',
  '314111','221411','431111','111224','111422','121124','121421','141122','141221','112214',
  '112412','122114','122411','142112','142211','241211','221114','413111','241112','134111',
  '111242','121142','121241','114212','124112','124211','411212','421112','421211','212141',
  '214121','412121','111143','111341','131141','114113','114311','411113','411311','113141',
  '114131','311141','411131','211412','211214','211232','2331112'
];

function drawCode128B(doc, text, x, y, width, height) {
  const clean = String(text || '').replace(/[^\x20-\x7E]/g, '');
  if (!clean) return;
  const codes = [104]; // Start Code B
  let checksum = 104;
  for (let i = 0; i < clean.length; i++) {
    const val = clean.charCodeAt(i) - 32;
    codes.push(val);
    checksum += val * (i + 1);
  }
  codes.push(checksum % 103);
  codes.push(106); // Stop

  const bars = codes.map(c => CODE128_PATTERNS[c]).join('');
  let totalModules = 0;
  for (let i = 0; i < bars.length; i++) totalModules += Number(bars[i]);
  const modW = width / totalModules;

  let cx = x;
  doc.save();
  doc.fillColor('#111111');
  for (let i = 0; i < bars.length; i++) {
    const w = Number(bars[i]) * modW;
    if (i % 2 === 0) {
      doc.rect(cx, y, w, height).fill();
    }
    cx += w;
  }
  doc.restore();
}

function fmtMoneyAr(n) {
  const num = Number(n);
  if (isNaN(num)) return '$ 0,00';
  return '$ ' + num.toFixed(2).replace('.', ',');
}

function fmtFechaAr(val) {
  if (!val) return '';
  if (val instanceof Date && !isNaN(val.getTime())) {
    const dd = String(val.getDate()).padStart(2, '0');
    const mm = String(val.getMonth() + 1).padStart(2, '0');
    return `${dd}/${mm}/${val.getFullYear()}`;
  }
  const s = String(val).trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  return s;
}

function categoriaDeCodigo(codigo) {
  const c = String(codigo || '').trim().toUpperCase();
  if (c.startsWith('AN') || c.startsWith('AL')) return 'Anillos';
  if (c.startsWith('AR')) return 'Aros';
  if (c.startsWith('CA') || c.startsWith('GA') || c.startsWith('PU') || c.startsWith('TO')) return 'Cadenas y pulseras';
  if (c.startsWith('CJ')) return 'Conjuntos';
  if (c.startsWith('DI')) return 'Dijes';
  if (c.startsWith('RE')) return 'Relojes';
  return 'Semijoyas';
}

function generarFacturaPdfBuffer(fac, extra = {}) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 34 });
    const chunks = [];
    doc.on('data', c => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const ML = 34;
    const W = 595.28 - ML * 2; // 527.28
    const BORDER = '#2b2b2b';
    const ZEBRA = '#e5e7eb';

    // === 1. CABECERA CLIENTE ===
    let y = 32;
    doc.roundedRect(ML, y, W, 24, 5).fillAndStroke('#f3f4f6', BORDER);
    doc.fillColor('#111111').font('Helvetica-Bold').fontSize(9.5);
    const nroTxt = fac.nro_cliente != null ? String(fac.nro_cliente) : '';
    const cliTxt = String(fac.cliente || '').trim().toUpperCase();
    const dniTxt = fac.dni ? ` - DNI ${fac.dni}` : '';
    doc.text('CLIENTE  Nro :', ML + 8, y + 7, { continued: true });
    doc.text(`   ${nroTxt}      ${cliTxt}${dniTxt}`, { width: W - 16, ellipsis: true });

    // === 2. BLOQUE LÍDER / DISTRIB / GERENTE / PEDIDO + CÓDIGO DE BARRAS ===
    y += 34;
    const leftW = 374;
    const rightX = ML + leftW + 14;
    const rightW = W - leftW - 14;

    const liderNombre = String(fac.lider || 'ESTEVEZ PAOLA ADRIANA').trim().toUpperCase();
    const distribText = extra.distrib || 'ESTEVEZ PAOLA ADRIANA - TE 2233012095';
    const gerenteText = extra.gerente || 'ESTEVEZ PAOLA ADRIANA - TE 2233012095';

    const drawMetaRow = (rowY, label, value) => {
      doc.roundedRect(ML, rowY, leftW, 17, 4).lineWidth(0.75).strokeColor(BORDER).stroke();
      doc.moveTo(ML + 56, rowY).lineTo(ML + 56, rowY + 17).stroke();
      doc.fillColor('#222222').font('Helvetica').fontSize(8.2);
      doc.text(label, ML + 5, rowY + 4.5, { width: 48 });
      doc.fillColor('#111111').font('Helvetica').fontSize(8.2);
      doc.text(value, ML + 62, rowY + 4.5, { width: leftW - 68, ellipsis: true });
    };

    drawMetaRow(y, 'LIDER:', liderNombre);
    drawMetaRow(y + 20, 'DISTRIB.:', distribText);
    drawMetaRow(y + 40, 'GERENTE:', gerenteText);

    // Fila Pedido N° + Fecha pedido
    const pedY = y + 60;
    doc.roundedRect(ML, pedY, leftW, 18, 4).lineWidth(0.75).strokeColor(BORDER).stroke();
    doc.fillColor('#111111').font('Helvetica').fontSize(8.3);
    doc.text(`Pedido N°   ${fac.nro_pedido || ''}`, ML + 7, pedY + 5);
    doc.text(`Fecha pedido: ${fmtFechaAr(fac.fecha_pedido)}`, ML + 190, pedY + 5);

    // Código de barras a la derecha
    const barcodeVal = fac.nro_pedido ? `P${fac.nro_pedido}` : (fac.nro_cliente ? `C${fac.nro_cliente}` : 'PNCA');
    drawCode128B(doc, barcodeVal, rightX + 10, y + 6, rightW - 20, 32);
    doc.fillColor('#111111').font('Helvetica').fontSize(8);
    doc.text(barcodeVal, rightX, y + 41, { width: rightW, align: 'center' });

    // Provincia (arriba a la derecha de la tabla)
    y = pedY + 24;
    doc.fillColor('#111111').font('Helvetica-Bold').fontSize(9);
    doc.text('Semijoyas', ML + 4, y + 2);
    if (fac.provincia) {
      doc.font('Helvetica-Bold').fontSize(8.5);
      doc.text(String(fac.provincia).trim().toUpperCase(), ML, y + 2, { width: W - 4, align: 'right' });
    }

    // === 3. TABLA PRINCIPAL DE SEMIJOYAS ===
    y += 16;
    const cols = {
      codigo: { x: ML, w: 96 },
      entreg: { x: ML + 96, w: 46 },
      pedido: { x: ML + 142, w: 46 },
      articulo: { x: ML + 188, w: 199 },
      cu: { x: ML + 387, w: 70 },
      total: { x: ML + 457, w: 70 }
    };

    // Cabecera de tabla
    const thH = 20;
    doc.roundedRect(ML, y, W, thH, 4).fillAndStroke('#eef0f3', BORDER);
    doc.strokeColor(BORDER).lineWidth(0.7);
    [cols.entreg.x, cols.pedido.x, cols.articulo.x, cols.cu.x, cols.total.x].forEach(vx => {
      doc.moveTo(vx, y).lineTo(vx, y + thH).stroke();
    });
    doc.fillColor('#111111').font('Helvetica-Bold').fontSize(8.3);
    doc.text('Código', cols.codigo.x + 10, y + 6);
    doc.text('Entreg.', cols.entreg.x, y + 6, { width: cols.entreg.w, align: 'center' });
    doc.text('Pedido', cols.pedido.x, y + 6, { width: cols.pedido.w, align: 'center' });
    doc.text('Artículo', cols.articulo.x + 8, y + 6);
    doc.text('c/u', cols.cu.x, y + 6, { width: cols.cu.w - 8, align: 'right' });
    doc.text('Total item', cols.total.x, y + 6, { width: cols.total.w - 8, align: 'right' });

    y += thH + 3;

    // Agrupar ítems por categoría manteniendo orden de aparición
    const items = Array.isArray(fac.items_json) ? fac.items_json : [];
    const groupsOrder = [];
    const groupsMap = new Map();
    for (const it of items) {
      const cat = categoriaDeCodigo(it.codigo);
      if (!groupsMap.has(cat)) {
        groupsMap.set(cat, []);
        groupsOrder.push(cat);
      }
      groupsMap.get(cat).push(it);
    }

    const rowH = 15;
    const catH = 16;
    const tableTopY = y;
    let curY = y + 3;

    // Calcular alto total de la tabla para dibujar el recuadro exterior limpio
    let bodyHeight = 6;
    for (const cat of groupsOrder) {
      bodyHeight += catH + groupsMap.get(cat).length * rowH + 4;
    }
    if (!groupsOrder.length) bodyHeight = 28;

    // Dibujar contenido por grupo
    let rowIdx = 0;
    for (let g = 0; g < groupsOrder.length; g++) {
      const cat = groupsOrder[g];
      const list = groupsMap.get(cat);
      if (g > 0) {
        doc.moveTo(ML, curY - 2).lineTo(ML + W, curY - 2).lineWidth(0.6).strokeColor('#555555').stroke();
      }
      // Encabezado de categoría subrayado
      doc.fillColor('#111111').font('Helvetica-Bold').fontSize(8.4);
      doc.text(cat, cols.codigo.x + 6, curY + 2, { underline: true });
      curY += catH;

      for (const it of list) {
        const isShaded = rowIdx % 2 === 0;
        if (isShaded) {
          doc.save();
          doc.fillColor(ZEBRA);
          doc.rect(cols.codigo.x + 1, curY - 1, cols.codigo.w + cols.entreg.w - 1, rowH).fill();
          doc.restore();
        }
        const ent = it.entregado != null ? Number(it.entregado) : 1;
        const ped = it.pedido != null ? Number(it.pedido) : 1;
        const totalItem = Number(it.precio ?? it.total ?? 0);
        const unitPrice = ent > 0 ? totalItem / ent : totalItem;

        doc.fillColor('#111111').font('Helvetica').fontSize(8.2);
        doc.text(String(it.codigo || ''), cols.codigo.x + 6, curY + 2, { width: cols.codigo.w - 10, ellipsis: true });
        doc.text(String(ent), cols.entreg.x, curY + 2, { width: cols.entreg.w, align: 'center' });
        doc.text(String(ped), cols.pedido.x, curY + 2, { width: cols.pedido.w, align: 'center' });
        doc.text(String(it.descripcion || ''), cols.articulo.x + 8, curY + 2, { width: cols.articulo.w - 12, ellipsis: true });
        doc.text(fmtMoneyAr(unitPrice), cols.cu.x, curY + 2, { width: cols.cu.w - 8, align: 'right' });
        doc.text(fmtMoneyAr(totalItem), cols.total.x, curY + 2, { width: cols.total.w - 8, align: 'right' });

        curY += rowH;
        rowIdx++;
      }
      curY += 4;
    }

    if (!groupsOrder.length) {
      doc.fillColor('#666666').font('Helvetica-Oblique').fontSize(8.5);
      doc.text('Sin detalle de artículos cargado.', ML + 10, curY + 5);
    }

    // Recuadro exterior y líneas verticales de columnas
    const tableFinalH = Math.max(bodyHeight, curY - tableTopY + 2);
    doc.roundedRect(ML, tableTopY, W, tableFinalH, 4).lineWidth(0.8).strokeColor(BORDER).stroke();
    doc.lineWidth(0.6).strokeColor(BORDER);
    doc.moveTo(cols.entreg.x, tableTopY).lineTo(cols.entreg.x, tableTopY + tableFinalH).stroke();
    doc.moveTo(cols.pedido.x, tableTopY).lineTo(cols.pedido.x, tableTopY + tableFinalH).stroke();
    doc.moveTo(cols.articulo.x, tableTopY).lineTo(cols.articulo.x, tableTopY + tableFinalH).stroke();

    // === 4. BLOQUE INFERIOR: UNIDADES + FALTANTES (IZQ) Y TOTALES (DER) ===
    y = tableTopY + tableFinalH + 10;
    const summaryStartY = y;

    // Izquierda: unidades + Detalle de Faltantes
    doc.fillColor('#111111').font('Helvetica').fontSize(8.4);
    doc.text(`Unidades pedidas ${fac.unidades_pedidas ?? ''}`, ML + 4, y);
    doc.text(`Unidades entregadas ${fac.unidades_entregadas ?? ''}`, ML + 4, y + 14);

    const faltantes = Array.isArray(fac.faltantes_json) ? fac.faltantes_json : [];
    if (faltantes.length > 0) {
      const fY = y + 32;
      const fW = 148;
      const fH = 22 + faltantes.length * 14 + 18;
      doc.rect(ML + 4, fY, fW, fH).lineWidth(0.75).strokeColor(BORDER).stroke();
      doc.fillColor('#111111').font('Helvetica-Bold').fontSize(8.2);
      doc.text('DETALLE DE FALTANTES', ML + 10, fY + 6, { underline: true });
      doc.font('Helvetica').fontSize(8.2);
      let fyCur = fY + 21;
      let totalFalt = 0;
      for (const fl of faltantes) {
        const cant = Number(fl.cantidad) || 1;
        totalFalt += cant;
        doc.text(String(fl.codigo || ''), ML + 10, fyCur, { width: 95 });
        doc.text(String(cant), ML + 10, fyCur, { width: fW - 18, align: 'right' });
        fyCur += 14;
      }
      doc.font('Helvetica-Bold').fontSize(8.2);
      doc.text('Total faltantes :', ML + 28, fyCur + 2);
      doc.text(String(totalFalt), ML + 10, fyCur + 2, { width: fW - 18, align: 'right' });
    }

    // Derecha: Totales financieros
    const lblX = ML + 315;
    const lblW = 128;
    const valX = ML + 445;
    const valW = 80;

    const drawTotalLine = (ly, label, value, boldVal = true) => {
      doc.fillColor('#111111').font('Helvetica-Bold').fontSize(8.5);
      doc.text(label, lblX, ly, { width: lblW, align: 'right' });
      doc.font(boldVal ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5);
      if (value !== null && value !== undefined && value !== '') {
        doc.text(value, valX, ly, { width: valW, align: 'right' });
      }
    };

    const subSemijoyas = fac.subtotal_semijoyas != null ? Number(fac.subtotal_semijoyas) : Number(fac.total_pvp || 0);
    const voucher = fac.voucher_incorp != null ? Number(fac.voucher_incorp) : 0;
    const totalPvp = fac.total_pvp != null ? Number(fac.total_pvp) : subSemijoyas;
    const ganPct = fac.ganancia_pct != null ? Number(fac.ganancia_pct).toFixed(2).replace('.', ',') : '0,00';
    const ganMonto = fac.ganancia_monto != null ? Number(fac.ganancia_monto) : 0;
    const totalPagar = fac.total_a_pagar != null ? Number(fac.total_a_pagar) : Math.max(0, totalPvp - ganMonto);

    drawTotalLine(summaryStartY, 'SubTotal Semijoyas :', fmtMoneyAr(subSemijoyas));
    drawTotalLine(summaryStartY + 15, 'Voucher Por Incorp :', fmtMoneyAr(voucher));
    drawTotalLine(summaryStartY + 38, 'Total PVP :', fmtMoneyAr(totalPvp));
    drawTotalLine(summaryStartY + 53, 'OFERTAS :', '');
    drawTotalLine(summaryStartY + 68, 'Unidad al 50 % :', extra.ud50 > 0 ? fmtMoneyAr(extra.ud50) : '');
    drawTotalLine(summaryStartY + 86, `Ganancia ${ganPct} % :`, fmtMoneyAr(ganMonto));

    // Caja destacada Total a pagar con sombra sutil (estilo original)
    const boxY = summaryStartY + 114;
    const boxX = ML + 335;
    const boxW = W - 335;
    const boxH = 24;
    doc.save();
    doc.roundedRect(boxX + 2.5, boxY + 2.5, boxW, boxH, 4).fill('#222222');
    doc.roundedRect(boxX, boxY, boxW, boxH, 4).fillAndStroke('#ffffff', '#111111');
    doc.restore();
    doc.fillColor('#111111').font('Helvetica-Bold').fontSize(10.2);
    doc.text('Total a pagar :', boxX + 10, boxY + 6.5);
    doc.text(fmtMoneyAr(totalPagar), boxX + 10, boxY + 6.5, { width: boxW - 18, align: 'right' });

    // === 4b. LIQUIDACIÓN FINAL (SEÑA, UD 50%, ENVÍO, A PAGAR) EN LA MISMA FUENTE ===
    const senaVal = Number(extra.sena) || 0;
    const ud50Val = Number(extra.ud50) || 0;
    const envioVal = extra.envio != null && !isNaN(Number(extra.envio)) ? Number(extra.envio) : null;
    const aPagarFinal = Math.round((totalPagar + ud50Val + (envioVal || 0) - senaVal) * 100) / 100;

    let liqY = boxY + boxH + 18;
    const drawLiqRow = (label, valueStr) => {
      doc.fillColor('#111111').font('Helvetica-Bold').fontSize(9.2);
      doc.text(label, boxX + 4, liqY, { width: 84, align: 'right' });
      doc.font('Helvetica').fontSize(9.2);
      doc.text(valueStr, boxX + 92, liqY, { width: boxW - 100, align: 'right' });
      liqY += 16;
    };

    drawLiqRow('SEÑA :', senaVal > 0 ? `- ${fmtMoneyAr(senaVal)}` : fmtMoneyAr(0));
    if (ud50Val > 0) {
      drawLiqRow('UD 50% :', fmtMoneyAr(ud50Val));
    }
    if (envioVal !== null) {
      drawLiqRow('ENVÍO :', fmtMoneyAr(envioVal));
    }

    // Caja destacada A PAGAR final
    liqY += 4;
    const finH = 24;
    doc.save();
    doc.roundedRect(boxX, liqY, boxW, finH, 4).fillAndStroke('#eef0f3', '#111111');
    doc.restore();
    doc.fillColor('#111111').font('Helvetica-Bold').fontSize(10.2);
    doc.text('A PAGAR :', boxX + 10, liqY + 6.5);
    doc.text(fmtMoneyAr(aPagarFinal), boxX + 10, liqY + 6.5, { width: boxW - 18, align: 'right' });

    // === 5. PIE DE PÁGINA ===
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const impTxt = `${pad(now.getDate())}/${pad(now.getMonth() + 1)}/${now.getFullYear()} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
    const footY = 782;
    doc.fillColor('#333333').font('Helvetica').fontSize(7.5);
    doc.text(`Impreso: ${impTxt}`, ML, footY);
    doc.fillColor('#111111').font('Helvetica-Bold').fontSize(8.5);
    doc.text('Documento no válido como factura', ML, footY + 12, { width: W, align: 'center' });

    doc.end();
  });
}

module.exports = { generarFacturaPdfBuffer };
