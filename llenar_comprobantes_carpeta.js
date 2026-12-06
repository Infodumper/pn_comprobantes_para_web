const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pool } = require('./db.js');
const {
  extractDateFromText,
  parseDestinatarioFromText,
  detectBancoOrigenFromText,
  extractAmountFromText,
  extractRealizaFromText,
  extractCodigoReferenciaFromText,
  parseFilenameDetails,
  getLeaderFromSubfolder
} = require('./parsers.js');

function extractTimeFromText(text) {
  if (!text) return null;
  // 1. "a las 12:06", "17:45 hs", "hora 15:30"
  let m = text.match(/(?:a\s+las|hora|hs)\s*[:\s]*([012]?\d:[0-5]\d(?::[0-5]\d)?)/i);
  if (m) return m[1];
  // 2. Fecha seguida de hora: "21/11/2026 12:30:15"
  m = text.match(/\d{1,2}[\/\.-]\d{1,2}[\/\.-]\d{2,4}\s+([012]?\d:[0-5]\d(?::[0-5]\d)?)/);
  if (m) return m[1];
  // 3. "12:06:45"
  m = text.match(/\b([012]?\d:[0-5]\d:[0-5]\d)\b/);
  if (m) return m[1];
  // 4. "12:06"
  m = text.match(/\b([012]\d:[0-5]\d)\b/);
  if (m) return m[1];
  return null;
}

function parseDateToSql(dateStr) {
  if (!dateStr) return null;
  const parts = String(dateStr).split(/[\/\.-]/);
  if (parts.length === 3) {
    let d = parts[0].padStart(2, '0');
    let m = parts[1].padStart(2, '0');
    let y = parts[2];
    if (y.length === 2) y = '20' + y;
    const mNum = parseInt(m, 10);
    const dNum = parseInt(d, 10);
    if (mNum >= 1 && mNum <= 12 && dNum >= 1 && dNum <= 31) {
      return `${y}-${m}-${d}`;
    }
  }
  return null;
}

function formatDateDisk(mtime) {
  if (!(mtime instanceof Date) || isNaN(mtime)) return { fecha: null, hora: null };
  const y = mtime.getFullYear();
  const m = String(mtime.getMonth() + 1).padStart(2, '0');
  const d = String(mtime.getDate()).padStart(2, '0');
  const hh = String(mtime.getHours()).padStart(2, '0');
  const mm = String(mtime.getMinutes()).padStart(2, '0');
  return { fecha: `${y}-${m}-${d}`, hora: `${hh}:${mm}` };
}

function listFilesRecursively(dir, extensions = ['.jpg', '.jpeg', '.png', '.pdf']) {
  let results = [];
  if (!fs.existsSync(dir)) return results;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results = results.concat(listFilesRecursively(full, extensions));
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (extensions.includes(ext)) {
        const stats = fs.statSync(full);
        results.push({
          name: entry.name,
          ext,
          fullPath: full,
          size: stats.size,
          mtime: stats.mtime
        });
      }
    }
  }
  return results;
}

async function llenarComprobantesCarpeta(targetCampana = '1126') {
  console.log(`====================================================`);
  console.log(`Sincronizando comprobantes_carpeta + comprobantes_ocr: Campaña ${targetCampana}`);
  console.log(`====================================================`);

  // Buscar carpeta base
  let driveBasePath = 'G:\\.shortcut-targets-by-id\\1TCwvDPYSvp6HJ_dn2uIPsV0AOxMGJPTA\\271026 Perla Negra\\02 PAGOS';
  const envPath = path.join(__dirname, '.env');
  if (fs.existsSync(envPath)) {
    const envContent = fs.readFileSync(envPath, 'utf-8');
    const m = envContent.match(/DRIVE_BASE_PATH=["']?([^"'\r\n]+)/);
    if (m) driveBasePath = m[1].trim();
  }

  if (!fs.existsSync(driveBasePath)) {
    throw new Error(`Ruta base de Drive no encontrada: ${driveBasePath}`);
  }

  // Buscar carpeta de la campaña (ej: C1126 TOTAL o 1126 TOTAL o C1126)
  const normCode = String(targetCampana).toUpperCase().trim().replace(/^C/, '');
  const dirEntries = fs.readdirSync(driveBasePath, { withFileTypes: true });
  let campaignDirName = null;
  for (const de of dirEntries) {
    if (de.isDirectory()) {
      const u = de.name.toUpperCase();
      if (u === `C${normCode} TOTAL` || u === `${normCode} TOTAL` || u === `C${normCode}` || u === normCode) {
        campaignDirName = de.name;
        break;
      }
    }
  }
  if (!campaignDirName) {
    for (const de of dirEntries) {
      if (de.isDirectory() && de.name.toUpperCase().includes(normCode)) {
        campaignDirName = de.name;
        break;
      }
    }
  }

  if (!campaignDirName) {
    throw new Error(`No se encontró carpeta para la campaña ${targetCampana} en ${driveBasePath}`);
  }

  const campaignFullPath = path.join(driveBasePath, campaignDirName);
  console.log(`Carpeta detectada: ${campaignFullPath}`);

  const files = listFilesRecursively(campaignFullPath);
  console.log(`Total de archivos encontrados: ${files.length}`);

  // Cargar cachés de OCR existentes
  let ocrCache = {};
  let destCache = {};
  const ocrPath = path.join(__dirname, 'ocr_full_cache.json');
  const destPath = path.join(__dirname, 'destinatarios_cache.json');
  try {
    if (fs.existsSync(ocrPath)) {
      ocrCache = JSON.parse(fs.readFileSync(ocrPath, 'utf-8'));
    }
  } catch (e) {}
  try {
    if (fs.existsSync(destPath)) {
      destCache = JSON.parse(fs.readFileSync(destPath, 'utf-8'));
    }
  } catch (e) {}

  let carpetaInsertados = 0;
  let carpetaActualizados = 0;
  let ocrProcesados = 0;
  let conError = 0;

  for (const f of files) {
    const fileName = f.name;
    const relPath = path.relative(campaignFullPath, f.fullPath).replace(/\\/g, '/');
    const diskDate = formatDateDisk(f.mtime);
    let hashArchivo = null;
    try {
      const fileBuf = fs.readFileSync(f.fullPath);
      hashArchivo = crypto.createHash('sha256').update(fileBuf).digest('hex');
    } catch (eHash) {}

    // --------------------------------------------------------
    // 1. TABLA comprobantes_carpeta (SOLO carpeta + nombre + disco)
    // --------------------------------------------------------
    const parsedFile = parseFilenameDetails(fileName, normCode);
    const nombre = parsedFile.revendedor || parsedFile.clienteOReferencia || fileName;
    const importeArchivo = (typeof parsedFile.importe === 'number' && !isNaN(parsedFile.importe)) ? parsedFile.importe : null;
    const liderSubcarpeta = getLeaderFromSubfolder(relPath);
    const obsCarpeta = importeArchivo === null ? 'Sin importe en nombre de archivo' : '';

    // --------------------------------------------------------
    // 2. TABLA comprobantes_ocr (SOLO lectura OCR / PDF)
    // --------------------------------------------------------
    const ocrItem = ocrCache[fileName] || {};
    const destItem = destCache[fileName] || {};
    const rawText = ocrItem.rawText || '';

    const metodo = f.ext === '.pdf' ? 'pdf_parse' : 'winrt_ocr';
    const fechaOcrRaw = destItem.fecha || extractDateFromText(rawText) || '';
    const fechaOcrSql = parseDateToSql(fechaOcrRaw);
    const horaOcr = extractTimeFromText(rawText);

    const importeOcrRaw = destItem.montoDoc !== undefined && destItem.montoDoc !== null
      ? Number(destItem.montoDoc)
      : extractAmountFromText(rawText);
    const importeOcr = (typeof importeOcrRaw === 'number' && !isNaN(importeOcrRaw)) ? importeOcrRaw : null;

    let origenOcr = destItem.origen || detectBancoOrigenFromText(rawText) || 'No identificado';
    if (origenOcr === 'No identificado' && rawText) {
      origenOcr = detectBancoOrigenFromText(rawText) || 'No identificado';
    }

    let destinoOcr = destItem.destinatario || parseDestinatarioFromText(rawText) || 'No identificado';
    if (/perla\s*negra/i.test(destinoOcr)) {
      destinoOcr = 'Empresa';
    }

    const emisorOcr = destItem.realiza || extractRealizaFromText(rawText) || '';
    const codigoOcr = destItem.codigoReferencia || extractCodigoReferenciaFromText(rawText) || '';
    const leidoOk = Boolean(rawText.trim().length > 10 || importeOcr !== null || (destinoOcr && destinoOcr !== 'No legible' && destinoOcr !== 'No identificado'));

    const obsOcrParts = [];
    if (importeOcr !== null && importeArchivo !== null && Math.abs(importeOcr - importeArchivo) > 1) {
      obsOcrParts.push(`Discrepancia monto: OCR $${importeOcr} vs Archivo $${importeArchivo}`);
    }
    if (emisorOcr && emisorOcr.toUpperCase() !== nombre.toUpperCase()) {
      obsOcrParts.push(`Emisor distinto al cliente: ${emisorOcr}`);
    }
    if (!leidoOk) {
      obsOcrParts.push('Sin lectura OCR disponible');
    }
    const obsOcr = obsOcrParts.join(' | ');

    try {
      const resCarp = await pool.query(
        `INSERT INTO comprobantes_carpeta (
          campana, lider_subcarpeta, nombre, importe, archivo, extension, tamano_bytes, fecha_archivo, hora_archivo, hash_archivo, observaciones, updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, CURRENT_TIMESTAMP)
        ON CONFLICT (campana, archivo) DO UPDATE SET
          lider_subcarpeta = EXCLUDED.lider_subcarpeta,
          nombre = EXCLUDED.nombre,
          importe = EXCLUDED.importe,
          extension = EXCLUDED.extension,
          tamano_bytes = EXCLUDED.tamano_bytes,
          fecha_archivo = EXCLUDED.fecha_archivo,
          hora_archivo = EXCLUDED.hora_archivo,
          hash_archivo = COALESCE(EXCLUDED.hash_archivo, comprobantes_carpeta.hash_archivo),
          observaciones = EXCLUDED.observaciones,
          updated_at = CURRENT_TIMESTAMP
        RETURNING id_compr_carpeta, (xmax = 0) AS es_insert;`,
        [
          normCode,
          liderSubcarpeta,
          nombre,
          importeArchivo,
          relPath,
          f.ext,
          f.size,
          diskDate.fecha,
          diskDate.hora,
          hashArchivo,
          obsCarpeta
        ]
      );

      const idCarpeta = resCarp.rows[0].id_compr_carpeta;
      if (resCarp.rows[0].es_insert) carpetaInsertados++;
      else carpetaActualizados++;

      await pool.query(
        `INSERT INTO comprobantes_ocr (
          id_compr_carpeta, metodo, fecha, hora, importe, origen, destino, emisor, codigo, texto_crudo, leido_ok, observaciones, updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, CURRENT_TIMESTAMP)
        ON CONFLICT (id_compr_carpeta) DO UPDATE SET
          metodo = EXCLUDED.metodo,
          fecha = EXCLUDED.fecha,
          hora = EXCLUDED.hora,
          importe = EXCLUDED.importe,
          origen = EXCLUDED.origen,
          destino = EXCLUDED.destino,
          emisor = EXCLUDED.emisor,
          codigo = EXCLUDED.codigo,
          texto_crudo = CASE WHEN EXCLUDED.texto_crudo <> '' THEN EXCLUDED.texto_crudo ELSE comprobantes_ocr.texto_crudo END,
          leido_ok = EXCLUDED.leido_ok,
          observaciones = EXCLUDED.observaciones,
          updated_at = CURRENT_TIMESTAMP;`,
        [
          idCarpeta,
          metodo,
          fechaOcrSql,
          horaOcr,
          importeOcr,
          origenOcr,
          destinoOcr,
          emisorOcr,
          codigoOcr,
          rawText,
          leidoOk,
          obsOcr
        ]
      );
      ocrProcesados++;
    } catch (errDb) {
      console.error(`Error guardando archivo ${fileName}:`, errDb.message);
      conError++;
    }
  }

  // 3. Vincular automáticamente registros manuales que aún no tengan id_compr_carpeta
  const resVinculo = await pool.query(`
    UPDATE comprobantes_manuales m
    SET id_compr_carpeta = sub.id_compr_carpeta
    FROM (
      SELECT DISTINCT ON (m2.id_compr_manual)
        m2.id_compr_manual,
        c.id_compr_carpeta
      FROM comprobantes_manuales m2
      JOIN comprobantes_carpeta c
        ON REGEXP_REPLACE(UPPER(c.campana), '^C', '') = REGEXP_REPLACE(UPPER(m2.campana), '^C', '')
      LEFT JOIN comprobantes_ocr o ON o.id_compr_carpeta = c.id_compr_carpeta
      WHERE m2.id_compr_carpeta IS NULL
        AND ABS(COALESCE(c.importe, o.importe, -1) - m2.importe) < 1
        AND (
          LOWER(TRIM(COALESCE(o.destino, 'Empresa'))) = LOWER(TRIM(m2.destino))
          OR (LOWER(TRIM(m2.destino)) = 'empresa' AND (LOWER(COALESCE(o.destino, 'Empresa')) LIKE '%empresa%' OR LOWER(COALESCE(o.destino, '')) LIKE '%perla%'))
        )
        AND (
          LOWER(TRIM(c.nombre)) = LOWER(TRIM(m2.nombre))
          OR LOWER(TRIM(c.nombre)) LIKE '%' || LOWER(TRIM(m2.nombre)) || '%'
          OR LOWER(TRIM(m2.nombre)) LIKE '%' || LOWER(TRIM(c.nombre)) || '%'
        )
      ORDER BY m2.id_compr_manual,
        CASE WHEN LOWER(TRIM(c.nombre)) = LOWER(TRIM(m2.nombre)) THEN 1 ELSE 2 END
    ) sub
    WHERE m.id_compr_manual = sub.id_compr_manual;
  `);

  console.log(`\n--- Resumen Campaña ${normCode} ---`);
  console.log(`✓ comprobantes_carpeta: ${carpetaInsertados} insertados, ${carpetaActualizados} actualizados`);
  console.log(`✓ comprobantes_ocr:     ${ocrProcesados} registros sincronizados`);
  console.log(`✓ manuales vinculados:  ${resVinculo.rowCount || 0}`);
  console.log(`✗ Con error:            ${conError}`);

  return { campana: normCode, carpetaInsertados, carpetaActualizados, ocrProcesados, vinculados: resVinculo.rowCount || 0, conError };
}

async function sincronizarPortalDesdeRegistroSubidos() {
  const regPath = path.join(__dirname, 'registro_subidos.json');
  if (!fs.existsSync(regPath)) return { migrados: 0 };

  let data = {};
  try {
    data = JSON.parse(fs.readFileSync(regPath, 'utf-8'));
  } catch (e) {
    return { migrados: 0 };
  }

  let migrados = 0;
  for (const [campKey, campObj] of Object.entries(data)) {
    const campNorm = String(campKey).toUpperCase().replace(/^C/, '');
    const archivos = (campObj && campObj.archivos) || {};
    for (const [nombreArchivo, info] of Object.entries(archivos)) {
      const parsed = parseFilenameDetails(nombreArchivo, campNorm);
      const importe = (typeof parsed.importe === 'number' && !isNaN(parsed.importe)) ? parsed.importe : null;
      const cliente = parsed.revendedor || parsed.clienteOReferencia || '';
      const fechaSubida = info && info.subidoEl ? new Date(info.subidoEl) : new Date();
      const estadoEnvio = info && info.resultado === 'subido_exitoso' ? 'ENVIADO' : 'PENDIENTE';

      // Buscar vínculo en comprobantes_carpeta
      const carpRes = await pool.query(
        `SELECT id_compr_carpeta FROM comprobantes_carpeta WHERE campana = $1 AND (archivo = $2 OR archivo LIKE '%/' || $2) LIMIT 1`,
        [campNorm, nombreArchivo]
      );
      const idCarpeta = carpRes.rows.length ? carpRes.rows[0].id_compr_carpeta : null;

      await pool.query(
        `INSERT INTO comprobantes_portal (
          id_compr_carpeta, fuente, campana, cliente, importe, destino, nombre_archivo, estado_envio, fecha_subida
        ) VALUES ($1, 'subida_local', $2, $3, $4, 'Empresa', $5, $6, $7)
        ON CONFLICT (fuente, campana, nombre_archivo) DO UPDATE SET
          id_compr_carpeta = COALESCE(EXCLUDED.id_compr_carpeta, comprobantes_portal.id_compr_carpeta),
          estado_envio = EXCLUDED.estado_envio,
          fecha_subida = EXCLUDED.fecha_subida;`,
        [idCarpeta, campNorm, cliente, importe, nombreArchivo, estadoEnvio, fechaSubida]
      );
      migrados++;
    }
  }
  console.log(`✓ comprobantes_portal:  ${migrados} registros migrados desde registro_subidos.json`);
  return { migrados };
}

if (require.main === module) {
  const campanaArg = process.argv[2] || '1126';
  llenarComprobantesCarpeta(campanaArg)
    .then(() => sincronizarPortalDesdeRegistroSubidos())
    .then(() => pool.end())
    .catch(err => {
      console.error('Error fatal:', err);
      pool.end();
    });
}

module.exports = { llenarComprobantesCarpeta, sincronizarPortalDesdeRegistroSubidos };
