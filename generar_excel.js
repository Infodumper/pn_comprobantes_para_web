const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');
const XLSX = require('xlsx');
const {
  extractDateFromText,
  parseDestinatarioFromText,
  detectBancoOrigenFromText,
  extractRealizaFromText,
  extractCodigoReferenciaFromText,
  parseFilenameDetails,
  getLeaderFromSubfolder
} = require('./parsers.js');

const BASE_DIR = __dirname;
const CONFIG_FILE = path.join(BASE_DIR, 'config.json');
const EXCELS_DIR = path.join(BASE_DIR, 'Excels');
const OCR_CACHE_FILE = path.join(BASE_DIR, 'ocr_full_cache.json');

function writeJsonAtomic(filePath, data) {
  const json = JSON.stringify(data, null, 2);
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tmpPath, json, 'utf-8');
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch (_) {}
    fs.writeFileSync(filePath, json, 'utf-8');
  }
}

function getOcrCache() {
  try {
    if (fs.existsSync(OCR_CACHE_FILE)) {
      return JSON.parse(fs.readFileSync(OCR_CACHE_FILE, 'utf-8'));
    }
  } catch (e) {}
  return {};
}

function saveOcrCache(cache) {
  try {
    writeJsonAtomic(OCR_CACHE_FILE, cache);
  } catch (e) {}
}

if (!fs.existsSync(EXCELS_DIR)) {
  fs.mkdirSync(EXCELS_DIR, { recursive: true });
}

function getConfig() {
  const defaultConfig = {
    driveBasePath: 'G:\\Mi unidad\\Perla Negra Drive\\Perla Negra\\02 PAGOS'
  };
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      return Object.assign(defaultConfig, JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf-8')));
    }
  } catch (e) {
    console.error("Error leyendo config:", e);
  }
  return defaultConfig;
}

async function extractPdfText(filePath) {
  try {
    const { PDFParse } = require('pdf-parse');
    const buf = fs.readFileSync(filePath);
    const parser = new PDFParse(new Uint8Array(buf));
    const result = await parser.getText();
    return result.text || '';
  } catch (e) {
    console.error(`Error leyendo PDF ${filePath}:`, e.message);
    return '';
  }
}

function runOcrOnFiles(filePaths) {
  if (!filePaths || filePaths.length === 0) return {};
  const scriptPath = path.join(BASE_DIR, 'extract_ocr.ps1');
  if (!fs.existsSync(scriptPath)) return {};
  const tmpListPath = path.join(os.tmpdir(), `ocr_excel_${process.pid}_${Date.now()}.json`);
  try {
    fs.writeFileSync(tmpListPath, JSON.stringify(filePaths), 'utf-8');
    const out = execFileSync('powershell.exe', ['-ExecutionPolicy', 'Bypass', '-File', scriptPath, '-FileListPath', tmpListPath], {
      encoding: 'utf-8',
      maxBuffer: 50 * 1024 * 1024,
      timeout: Math.max(60000, filePaths.length * 4000)
    });
    const jsonStart = out.indexOf('{');
    if (jsonStart !== -1) {
      return JSON.parse(out.slice(jsonStart));
    }
  } catch (err) {
    console.warn('Error ejecutando OCR incremental:', err.message);
  } finally {
    try { if (fs.existsSync(tmpListPath)) fs.unlinkSync(tmpListPath); } catch (_) {}
  }
  return {};
}

function listAllFiles(dir, extensions = ['.jpg', '.jpeg', '.png', '.pdf']) {
  let results = [];
  if (!fs.existsSync(dir)) return results;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results = results.concat(listAllFiles(full, extensions));
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (extensions.includes(ext)) {
        results.push(full);
      }
    }
  }
  return results;
}

async function generarExcelCampana(campanaCode) {
  const normalizedCode = campanaCode.toUpperCase().trim();
  const cfg = getConfig();
  const basePath = cfg.driveBasePath;

  if (!fs.existsSync(basePath)) {
    throw new Error(`La ruta base de Drive no existe: ${basePath}`);
  }

  const entries = fs.readdirSync(basePath, { withFileTypes: true });
  let campaignFolder = null;
  for (const entry of entries) {
    if (entry.isDirectory()) {
      const upper = entry.name.toUpperCase();
      if (upper.startsWith(normalizedCode) || upper.includes(normalizedCode)) {
        campaignFolder = path.join(basePath, entry.name);
        break;
      }
    }
  }

  if (!campaignFolder) {
    throw new Error(`No se encontró la carpeta para la campaña ${normalizedCode} en ${basePath}`);
  }

  console.log(`Procesando campaña ${normalizedCode} en: ${campaignFolder}`);
  const allFiles = listAllFiles(campaignFolder);
  console.log(`Total archivos encontrados: ${allFiles.length}`);

  const ocrCache = getOcrCache();
  let hayNuevosOcr = false;

  // Identificar solo imágenes que necesiten OCR (incremental)
  const imagenesPendientes = allFiles.filter(fp => {
    const ext = path.extname(fp).toLowerCase();
    if (ext === '.pdf') return false;
    const fname = path.basename(fp);
    return !ocrCache[fname] || !ocrCache[fname].rawText;
  });

  if (imagenesPendientes.length > 0) {
    console.log(`Ejecutando OCR incremental sobre ${imagenesPendientes.length} imágenes nuevas/pendientes...`);
    const ocrResults = runOcrOnFiles(imagenesPendientes);
    for (const [fname, item] of Object.entries(ocrResults)) {
      if (item && item.rawText) {
        ocrCache[fname] = {
          rawText: item.rawText,
          destinatario: parseDestinatarioFromText(item.rawText),
          origen: detectBancoOrigenFromText(item.rawText)
        };
        hayNuevosOcr = true;
      }
    }
    if (hayNuevosOcr) {
      saveOcrCache(ocrCache);
    }
  } else {
    console.log(`Caché de OCR al día para todos los archivos.`);
  }

  const rows = [];
  let nro = 1;

  for (const fullPath of allFiles) {
    const fileName = path.basename(fullPath);
    const relPath = path.relative(campaignFolder, fullPath).replace(/\\/g, '/');
    const ext = path.extname(fileName).toLowerCase();

    const parsedFile = parseFilenameDetails(fileName, normalizedCode);
    const lider = getLeaderFromSubfolder(relPath);

    let rawText = "";
    if (ext === '.pdf') {
      if (ocrCache[fileName] && ocrCache[fileName].rawText && /p[aá]gina\s+2|transacci[oó]n|operaci[oó]n/i.test(ocrCache[fileName].rawText)) {
        rawText = ocrCache[fileName].rawText;
      } else {
        const pdfText = await extractPdfText(fullPath);
        if (pdfText) {
          rawText = (ocrCache[fileName] && ocrCache[fileName].rawText)
            ? (ocrCache[fileName].rawText + "\n" + pdfText)
            : pdfText;
          ocrCache[fileName] = { ...(ocrCache[fileName] || {}), rawText };
          hayNuevosOcr = true;
        } else if (ocrCache[fileName] && ocrCache[fileName].rawText) {
          rawText = ocrCache[fileName].rawText;
        }
      }
    } else {
      const cached = ocrCache[fileName];
      if (cached && cached.rawText) {
        rawText = cached.rawText;
      }
    }

    const fecha = extractDateFromText(rawText);
    const desde = detectBancoOrigenFromText(rawText);
    const para = parseDestinatarioFromText(rawText);
    let realiza = extractRealizaFromText(rawText);

    if (!realiza || realiza.trim() === '') {
      realiza = parsedFile.revendedor || "";
    }

    const codigoRef = extractCodigoReferenciaFromText(rawText);

    rows.push({
      "CAMPAÑA": parsedFile.campana || normalizedCode,
      "NRO": nro++,
      "FECHA": fecha,
      "IMPORTE": parsedFile.importe,
      "LIDER": lider,
      "REVENDEDOR": parsedFile.revendedor,
      "DESDE": desde,
      "PARA": para,
      "REALIZA": realiza,
      "CODIGO DE REFERENCIA": codigoRef,
      "OBSERVACION": ""
    });
  }

  // Detectar códigos de referencia duplicados dentro de la campaña
  const refCounts = new Map();
  for (const r of rows) {
    const ref = (r["CODIGO DE REFERENCIA"] || "").trim();
    if (!ref) continue;
    refCounts.set(ref, (refCounts.get(ref) || 0) + 1);
  }
  for (const r of rows) {
    const ref = (r["CODIGO DE REFERENCIA"] || "").trim();
    if (ref && refCounts.get(ref) > 1) {
      r["OBSERVACION"] = `⚠️ DUPLICADO REF (${refCounts.get(ref)}x)`;
    }
  }

  if (hayNuevosOcr) {
    saveOcrCache(ocrCache);
  }

  // Crear libro de trabajo Excel
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(rows, {
    header: [
      "CAMPAÑA",
      "NRO",
      "FECHA",
      "IMPORTE",
      "LIDER",
      "REVENDEDOR",
      "DESDE",
      "PARA",
      "REALIZA",
      "CODIGO DE REFERENCIA",
      "OBSERVACION"
    ]
  });

  const colWidths = [
    { wch: 12 }, // CAMPAÑA
    { wch: 8 },  // NRO
    { wch: 14 }, // FECHA
    { wch: 14 }, // IMPORTE
    { wch: 18 }, // LIDER
    { wch: 28 }, // REVENDEDOR
    { wch: 20 }, // DESDE
    { wch: 20 }, // PARA
    { wch: 32 }, // REALIZA
    { wch: 28 }, // CODIGO DE REFERENCIA
    { wch: 22 }  // OBSERVACION
  ];
  ws['!cols'] = colWidths;

  XLSX.utils.book_append_sheet(wb, ws, normalizedCode);

  const outputFileName = `comprobantes_${normalizedCode.toLowerCase()}.xlsx`;
  const outputPath = path.join(EXCELS_DIR, outputFileName);
  XLSX.writeFile(wb, outputPath);

  console.log(`Excel generado con éxito en: ${outputPath}`);
  return {
    outputPath,
    totalProcesados: rows.length,
    rows
  };
}

module.exports = {
  generarExcelCampana,
  extractDateFromText,
  extractRealizaFromText,
  extractCodigoReferenciaFromText,
  parseFilenameDetails,
  getLeaderFromSubfolder
};

if (require.main === module) {
  const campana = process.argv[2] || 'C1026';
  generarExcelCampana(campana)
    .then(res => {
      console.log(`Proceso completado. ${res.totalProcesados} comprobantes exportados.`);
      console.log("Muestra de los primeros 5 registros:");
      console.log(res.rows.slice(0, 5));
    })
    .catch(err => {
      console.error("Error:", err);
      process.exit(1);
    });
}
