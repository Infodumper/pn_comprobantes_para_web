const fs = require('fs');
const path = require('path');
const { pool } = require('./db.js');
const {
  extractDateFromText,
  parseDestinatarioFromText,
  detectBancoOrigenFromText,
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

function parseDateToSql(dateStr, fallbackDate) {
  if (dateStr) {
    const parts = dateStr.split(/[\/\.-]/);
    if (parts.length === 3) {
      let d = parts[0].padStart(2, '0');
      let m = parts[1].padStart(2, '0');
      let y = parts[2];
      if (y.length === 2) y = '20' + y;
      if (parseInt(m, 10) >= 1 && parseInt(m, 10) <= 12 && parseInt(d, 10) >= 1 && parseInt(d, 10) <= 31) {
        return `${y}-${m}-${d}`;
      }
    }
  }
  if (fallbackDate instanceof Date && !isNaN(fallbackDate)) {
    return fallbackDate.toISOString().split('T')[0];
  }
  return null;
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
  console.log(`Iniciando llenado de comprobantes_carpeta: Campaña ${targetCampana}`);
  console.log(`====================================================`);

  // Asegurar restricción única para (campana, archivo) y evitar duplicados en re-escaneos
  await pool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'uq_comprobantes_carpeta_campana_archivo'
      ) THEN
        ALTER TABLE comprobantes_carpeta ADD CONSTRAINT uq_comprobantes_carpeta_campana_archivo UNIQUE (campana, archivo);
      END IF;
    END $$;
  `);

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
  const normCode = targetCampana.toUpperCase().replace(/^C/, '');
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
    // Buscar si contiene el código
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
  try {
    if (fs.existsSync('ocr_full_cache.json')) {
      ocrCache = JSON.parse(fs.readFileSync('ocr_full_cache.json', 'utf-8'));
    }
  } catch (e) {}

  try {
    if (fs.existsSync('destinatarios_cache.json')) {
      destCache = JSON.parse(fs.readFileSync('destinatarios_cache.json', 'utf-8'));
    }
  } catch (e) {}

  let insertados = 0;
  let actualizados = 0;
  let conError = 0;

  for (const f of files) {
    const fileName = f.name;
    const relPath = path.relative(campaignFullPath, f.fullPath).replace(/\\/g, '/');

    // 1. Datos del nombre de archivo
    const parsedFile = parseFilenameDetails(fileName, normCode);
    const nombre = parsedFile.revendedor || parsedFile.clienteOReferencia || fileName;
    const importe = (typeof parsedFile.importe === 'number' && !isNaN(parsedFile.importe)) ? parsedFile.importe : null;
    const liderSubcarpeta = getLeaderFromSubfolder(relPath);

    // 2. Datos de la lectura del propio comprobante (OCR / texto)
    const ocrItem = ocrCache[fileName] || {};
    const destItem = destCache[fileName] || {};
    const rawText = ocrItem.rawText || '';

    // Fecha
    let fechaLeida = destItem.fecha || extractDateFromText(rawText);
    let fechaSql = parseDateToSql(fechaLeida, f.mtime);

    // Hora
    let horaLeida = extractTimeFromText(rawText);
    if (!horaLeida && f.mtime instanceof Date) {
      horaLeida = f.mtime.toTimeString().split(' ')[0].substring(0, 5); // ej: "11:49"
    }

    // Origen (banco/billetera)
    let origen = destItem.origen || detectBancoOrigenFromText(rawText);
    if (!origen || origen === 'No identificado') {
      origen = detectBancoOrigenFromText(rawText) || 'No identificado';
    }

    // Destino (Empresa / Tercero)
    let destino = destItem.destinatario || parseDestinatarioFromText(rawText) || 'Empresa';
    if (/perla\s*negra/i.test(destino) || destino === 'No identificado') {
      destino = 'Empresa';
    }

    // Código de referencia
    let codigo = destItem.codigoReferencia || extractCodigoReferenciaFromText(rawText) || '';

    // Observaciones construidas con lógica de negocio
    const obsParts = [];
    if (liderSubcarpeta && liderSubcarpeta !== 'ESTEVEZ PAOLA') {
      obsParts.push(`Líder: ${liderSubcarpeta}`);
    }
    if (destItem.montoDoc && importe && Math.abs(destItem.montoDoc - importe) > 1) {
      obsParts.push(`Discrepancia OCR: $${destItem.montoDoc} vs Archivo: $${importe}`);
    }
    if (destItem.realiza && destItem.realiza.toUpperCase() !== nombre.toUpperCase()) {
      obsParts.push(`Emisor OCR: ${destItem.realiza}`);
    }
    const observaciones = obsParts.join(' | ');

    // Nombre de archivo a guardar (relPath si está en subcarpeta, o fileName)
    const archivoGuardar = relPath;

    try {
      const q = `
        INSERT INTO comprobantes_carpeta (
          campana, fecha, hora, nombre, importe, origen, destino, codigo, observaciones, archivo
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9, $10
        )
        ON CONFLICT (campana, archivo) DO UPDATE SET
          fecha = EXCLUDED.fecha,
          hora = EXCLUDED.hora,
          nombre = EXCLUDED.nombre,
          importe = EXCLUDED.importe,
          origen = EXCLUDED.origen,
          destino = EXCLUDED.destino,
          codigo = EXCLUDED.codigo,
          observaciones = EXCLUDED.observaciones
        RETURNING (xmax = 0) AS es_insert;
      `;
      const res = await pool.query(q, [
        normCode,
        fechaSql,
        horaLeida,
        nombre,
        importe,
        origen,
        destino,
        codigo,
        observaciones,
        archivoGuardar
      ]);

      if (res.rows[0].es_insert) {
        insertados++;
      } else {
        actualizados++;
      }
    } catch (errDb) {
      console.error(`Error guardando archivo ${fileName}:`, errDb.message);
      conError++;
    }
  }

  console.log(`\n--- Resumen de Proceso para Campaña ${normCode} ---`);
  console.log(`✓ Insertados nuevos: ${insertados}`);
  console.log(`✓ Actualizados:      ${actualizados}`);
  console.log(`✗ Con error:         ${conError}`);
  console.log(`Total procesados:    ${files.length}`);
}

if (require.main === module) {
  const campanaArg = process.argv[2] || '1126';
  llenarComprobantesCarpeta(campanaArg)
    .then(() => pool.end())
    .catch(err => {
      console.error('Error fatal:', err);
      pool.end();
    });
}

module.exports = { llenarComprobantesCarpeta };
