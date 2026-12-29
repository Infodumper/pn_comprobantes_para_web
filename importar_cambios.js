const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');

const CAMBIOS_DIR = 'G:\\.shortcut-targets-by-id\\1TCwvDPYSvp6HJ_dn2uIPsV0AOxMGJPTA\\271026 Perla Negra\\04 CAMBIOS';
const MIN_LOTE_ENVIO = '20261101'; // Por ahora solo desde noviembre 2026 en adelante para pruebas

function parseYyyymmddToIso(folderName) {
  const m = String(folderName || '').trim().match(/^(\d{4})(\d{2})(\d{2})$/);
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return `${m[1]}-${m[2]}-${m[3]}`;
}

function campanaFromFilenameOrFolder(fileName, folderName) {
  const mFile = String(fileName || '').match(/(?:^|[^0-9])C?(\d{2})(\d{2})(?:[^0-9]|$)/i);
  if (mFile) {
    const nn = Number(mFile[1]);
    if (nn >= 1 && nn <= 18) return `${mFile[1]}${mFile[2]}`;
  }
  const mFold = String(folderName || '').match(/^(\d{4})(\d{2})(\d{2})$/);
  if (mFold) {
    return `${mFold[2]}${mFold[1].slice(2)}`;
  }
  return '';
}

function parseFechaTexto(txt) {
  const s = String(txt || '').trim();
  const m = s.match(/(\d{1,2})\s*\/\s*(\d{1,2})\s*\/\s*(\d{2,4})/);
  if (!m) return null;
  const dd = m[1].padStart(2, '0');
  const mm = m[2].padStart(2, '0');
  const yy = m[3].length === 2 ? '20' + m[3] : m[3];
  if (Number(mm) < 1 || Number(mm) > 12 || Number(dd) < 1 || Number(dd) > 31) return null;
  return `${yy}-${mm}-${dd}`;
}

function splitRevendedor(raw) {
  const s = String(raw || '').replace(/\s+/g, ' ').trim().toUpperCase();
  if (!s) return { revendedor: '', referencia: null };
  const m = s.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
  if (m) {
    return {
      revendedor: m[1].trim(),
      referencia: m[2].trim() || null
    };
  }
  return { revendedor: s, referencia: null };
}

function parseIntSafe(val, def = 1) {
  if (val === null || val === undefined || val === '') return def;
  const n = parseInt(String(val).replace(/[^\d-]/g, ''), 10);
  return isNaN(n) || n <= 0 ? def : n;
}

function parseSheetCambios(rows, meta) {
  let gerente = '';
  let distribuidor = '';
  let lider = '';
  let fechaSolicitud = null;
  let hojaLote = '';
  let headerIdx = -1;

  for (let i = 0; i < Math.min(rows.length, 20); i++) {
    const r = rows[i] || [];
    const joined = r.map(c => String(c ?? '').trim()).filter(Boolean);
    for (const cell of joined) {
      const mGer = cell.match(/^Gerente\s*:\s*(.+)$/i);
      if (mGer) gerente = mGer[1].trim().toUpperCase();
      const mDis = cell.match(/^Distribuidor\s*:\s*(.+)$/i);
      if (mDis) distribuidor = mDis[1].trim().toUpperCase();
      const mLid = cell.match(/^L[íi]der\s*:\s*(.+)$/i);
      if (mLid) lider = mLid[1].trim().toUpperCase();
      const mFec = cell.match(/^FECHA\s*:\s*(.+)$/i);
      if (mFec) fechaSolicitud = parseFechaTexto(mFec[1]);
      const mLot = cell.match(/^(Cambios\s+\d+\s*\/\s*\d+)$/i);
      if (mLot) hojaLote = mLot[1].replace(/\s+/g, ' ').trim();
    }
    const upperRow = r.map(c => String(c ?? '').trim().toUpperCase());
    if (upperRow.some(c => c.includes('REVENDEDOR')) && upperRow.some(c => c.includes('MOTIVO'))) {
      headerIdx = i;
      break;
    }
  }

  if (headerIdx < 0) return [];

  const hdr = (rows[headerIdx] || []).map(c => String(c ?? '').trim().toUpperCase());
  const idxRevHdr = hdr.findIndex(c => c.includes('REVENDEDOR'));
  const idxMotivo = hdr.findIndex(c => c.includes('MOTIVO'));

  // En el formato estándar, col 0 es nro de ítem (1, 2, 3...) y col 1 es REVENDEDOR (combinado con col 0 en cabecera)
  // Detectamos dinámicamente dónde empieza el nombre del revendedor en las primeras filas de datos
  let colRev = idxRevHdr >= 0 ? idxRevHdr : 0;
  let colDevArt = hdr.findIndex((c, i) => i > colRev && c.includes('ARTICULO'));
  if (colDevArt < 0) colDevArt = 2;

  // Si colRev=0 y colDevArt=2, el nombre suele venir en col 1 (y col 0 tiene el número de fila)
  const sampleData = rows.slice(headerIdx + 1, headerIdx + 8);
  if (colRev === 0 && colDevArt >= 2) {
    const hasNameInCol1 = sampleData.some(r => {
      const c1 = String((r && r[1]) ?? '').trim();
      return c1.length > 2 && !/^\d+$/.test(c1) && !c1.startsWith('(');
    });
    if (hasNameInCol1) colRev = 1;
  }

  const colDevMed = colDevArt + 1;
  const colDevCant = colDevArt + 2;
  const colMot = idxMotivo > colDevArt ? idxMotivo : colDevArt + 3;
  const colSolArt = colMot + 1;
  const colSolMed = colMot + 2;
  const colSolCant = colMot + 3;
  const colSolAlt = colMot + 4;
  const colObsPn = colMot + 5;

  const items = [];
  for (let i = headerIdx + 1; i < rows.length; i++) {
    const r = rows[i] || [];
    const revRaw = String(r[colRev] ?? '').trim();
    const devArt = String(r[colDevArt] ?? '').trim();
    // Saltar sub-cabecera "(USO EXCLUSIVO PERLA NEGRA)" o filas vacías
    if (!revRaw && !devArt) continue;
    if (revRaw.startsWith('(') || devArt.startsWith('(')) continue;
    if (/^TOTAL\b/i.test(revRaw)) continue;
    if (!revRaw || !devArt) continue;

    const { revendedor, referencia } = splitRevendedor(revRaw);
    if (!revendedor) continue;

    items.push({
      lote_envio: meta.lote_envio,
      fecha_envio_estimada: meta.fecha_envio_estimada,
      campana: meta.campana || null,
      fecha_solicitud: fechaSolicitud || meta.fecha_envio_estimada,
      hoja_lote: hojaLote || null,
      gerente: gerente || null,
      distribuidor: distribuidor || null,
      lider: lider || null,
      revendedor,
      referencia_cliente: referencia,
      dev_articulo: devArt.replace(/\s+/g, ' ').trim().toUpperCase(),
      dev_medida: String(r[colDevMed] ?? '').trim() || null,
      dev_cantidad: parseIntSafe(r[colDevCant], 1),
      motivo: String(r[colMot] ?? '').replace(/\s+/g, ' ').trim() || null,
      sol_articulo: String(r[colSolArt] ?? '').replace(/\s+/g, ' ').trim().toUpperCase() || null,
      sol_medida: String(r[colSolMed] ?? '').trim() || null,
      sol_cantidad: parseIntSafe(r[colSolCant], 1),
      sol_alternativo: String(r[colSolAlt] ?? '').replace(/\s+/g, ' ').trim().toUpperCase() || null,
      observaciones_pn: String(r[colObsPn] ?? '').replace(/\s+/g, ' ').trim() || null,
      archivo_origen: meta.archivo_origen,
      hoja_excel: meta.hoja_excel,
      fila_excel: i + 1
    });
  }
  return items;
}

async function importarCambiosDesdeDrive(db, baseDir = CAMBIOS_DIR, loteFiltro = '') {
  if (!fs.existsSync(baseDir)) {
    return { ok: false, error: `No existe la carpeta de Cambios: ${baseDir}` };
  }

  const entries = fs.readdirSync(baseDir, { withFileTypes: true });
  const subcarpetas = entries
    .filter(e => e.isDirectory() && /^\d{8}$/.test(e.name))
    .map(e => e.name)
    .filter(name => (!loteFiltro ? name >= MIN_LOTE_ENVIO : name === String(loteFiltro).trim()))
    .sort()
    .reverse();

  let archivosLeidos = 0;
  let filasImportadas = 0;
  const errores = [];

  for (const lote of subcarpetas) {
    const folderPath = path.join(baseDir, lote);
    const fechaEstimada = parseYyyymmddToIso(lote);
    let files = [];
    try {
      files = fs.readdirSync(folderPath).filter(f => /\.(xlsx?|xlsm)$/i.test(f) && !f.startsWith('~$'));
    } catch (e) {
      errores.push(`${lote}: ${e.message}`);
      continue;
    }

    for (const fileName of files) {
      const fullPath = path.join(folderPath, fileName);
      try {
        const wb = XLSX.readFile(fullPath);
        archivosLeidos++;
        const campana = campanaFromFilenameOrFolder(fileName, lote);

        for (const sheetName of wb.SheetNames) {
          const ws = wb.Sheets[sheetName];
          const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
          const parsed = parseSheetCambios(rows, {
            lote_envio: lote,
            fecha_envio_estimada: fechaEstimada,
            campana,
            archivo_origen: fileName,
            hoja_excel: sheetName
          });

          for (const it of parsed) {
            await db.query(
              `INSERT INTO pedidos.cambios (
                 lote_envio, fecha_envio_estimada, campana, fecha_solicitud, hoja_lote,
                 gerente, distribuidor, lider, revendedor, referencia_cliente,
                 dev_articulo, dev_medida, dev_cantidad, motivo,
                 sol_articulo, sol_medida, sol_cantidad, sol_alternativo,
                 observaciones_pn, archivo_origen, hoja_excel, fila_excel
               ) VALUES (
                 $1,$2,$3,$4,$5,
                 $6,$7,$8,$9,$10,
                 $11,$12,$13,$14,
                 $15,$16,$17,$18,
                 $19,$20,$21,$22
               )
               ON CONFLICT (lote_envio, archivo_origen, hoja_excel, fila_excel)
               WHERE archivo_origen IS NOT NULL
               DO UPDATE SET
                 fecha_envio_estimada = EXCLUDED.fecha_envio_estimada,
                 campana = COALESCE(pedidos.cambios.campana, EXCLUDED.campana),
                 fecha_solicitud = COALESCE(EXCLUDED.fecha_solicitud, pedidos.cambios.fecha_solicitud),
                 hoja_lote = COALESCE(EXCLUDED.hoja_lote, pedidos.cambios.hoja_lote),
                 gerente = COALESCE(EXCLUDED.gerente, pedidos.cambios.gerente),
                 distribuidor = COALESCE(EXCLUDED.distribuidor, pedidos.cambios.distribuidor),
                 lider = COALESCE(EXCLUDED.lider, pedidos.cambios.lider),
                 revendedor = EXCLUDED.revendedor,
                 referencia_cliente = EXCLUDED.referencia_cliente,
                 dev_articulo = EXCLUDED.dev_articulo,
                 dev_medida = EXCLUDED.dev_medida,
                 dev_cantidad = EXCLUDED.dev_cantidad,
                 motivo = EXCLUDED.motivo,
                 sol_articulo = EXCLUDED.sol_articulo,
                 sol_medida = EXCLUDED.sol_medida,
                 sol_cantidad = EXCLUDED.sol_cantidad,
                 sol_alternativo = EXCLUDED.sol_alternativo,
                 observaciones_pn = COALESCE(NULLIF(pedidos.cambios.observaciones_pn, ''), EXCLUDED.observaciones_pn),
                 updated_at = NOW()`,
              [
                it.lote_envio, it.fecha_envio_estimada, it.campana, it.fecha_solicitud, it.hoja_lote,
                it.gerente, it.distribuidor, it.lider, it.revendedor, it.referencia_cliente,
                it.dev_articulo, it.dev_medida, it.dev_cantidad, it.motivo,
                it.sol_articulo, it.sol_medida, it.sol_cantidad, it.sol_alternativo,
                it.observaciones_pn, it.archivo_origen, it.hoja_excel, it.fila_excel
              ]
            );
            filasImportadas++;
          }
        }
      } catch (err) {
        errores.push(`${lote}/${fileName}: ${err.message}`);
      }
    }
  }

  return {
    ok: true,
    carpetas: subcarpetas.length,
    archivos: archivosLeidos,
    filas: filasImportadas,
    errores
  };
}

module.exports = { CAMBIOS_DIR, importarCambiosDesdeDrive, parseSheetCambios };
