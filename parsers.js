const path = require('path');

function normalizeDate(str) {
  if (!str) return "";
  const meses = {
    'enero': '01', 'ene': '01', 'jan': '01',
    'febrero': '02', 'feb': '02',
    'marzo': '03', 'mar': '03',
    'abril': '04', 'abr': '04', 'apr': '04',
    'mayo': '05', 'may': '05',
    'junio': '06', 'jun': '06',
    'julio': '07', 'jul': '07',
    'agosto': '08', 'ago': '08', 'aug': '08',
    'septiembre': '09', 'sep': '09', 'set': '09',
    'octubre': '10', 'oct': '10',
    'noviembre': '11', 'nov': '11',
    'diciembre': '12', 'dic': '12', 'dec': '12'
  };

  // 1. Formato DD/MM/AAAA o DD-MM-AAAA (tolerando espacio OCR en día o mes ej: "1 0/12/2026", "20/1 1/2026")
  let m = str.match(/\b([0-3]\s+\d|\d{1,2})\s*[\/\.-]\s*([0-1]\s+\d|\d{1,2})\s*[\/\.-]\s*(\d{2,4})\b/);
  if (m) {
    const dNum = parseInt(m[1].replace(/\s+/g, ''), 10);
    const moNum = parseInt(m[2].replace(/\s+/g, ''), 10);
    if (dNum >= 1 && dNum <= 31 && moNum >= 1 && moNum <= 12) {
      const d = String(dNum).padStart(2, '0');
      const mo = String(moNum).padStart(2, '0');
      let y = m[3];
      if (y.length === 2) y = '20' + y;
      return `${d}/${mo}/${y}`;
    }
  }

  // 2. Formato con nombre de mes: 21/octubre/2026, 20/OCT/2026, 18 de noviembre de 2026
  m = str.match(/\b(\d{1,2})(?:\s*\/\s*|\s+de\s+|\s+)([a-zA-ZáéíóúÁÉÍÓÚ]{3,12})(?:\s*\/\s*|\s+de\s+|\s+)(\d{2,4})\b/i);
  if (m) {
    const d = m[1].padStart(2, '0');
    const mesKey = m[2].toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const mo = meses[mesKey] || meses[mesKey.substring(0, 3)] || '';
    if (mo) {
      let y = m[3];
      if (y.length === 2) y = '20' + y;
      return `${d}/${mo}/${y}`;
    }
  }

  return str.trim();
}

function extractDateFromText(text) {
  if (!text) return "";
  const clean = text.replace(/\s+/g, ' ');

  // 1. Con meses en texto: 21/octubre/2026, 20/OCT/2026, 18 de noviembre de 2026
  let m = clean.match(/\b(\d{1,2}(?:\s*\/\s*|\s+de\s+|\s+)(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre|ene|feb|mar|abr|may|jun|jul|ago|sep|set|oct|nov|dic)[a-zA-Z]*(?:\s*\/\s*|\s+de\s+|\s+)\d{2,4})\b/i);
  if (m) return normalizeDate(m[1]);

  // 2. Formato numérico DD/MM/AAAA o DD/MM/AA (incluye "1 0/12/2026" Galicia y "24/1 1/2026" BNA+)
  const numRegex = /\b([0-3]\s+\d|\d{1,2})\s*[\/\.-]\s*([0-1]\s+\d|\d{1,2})\s*[\/\.-]\s*(\d{2,4})\b/g;
  let match;
  while ((match = numRegex.exec(clean)) !== null) {
    const dNum = parseInt(match[1].replace(/\s+/g, ''), 10);
    const moNum = parseInt(match[2].replace(/\s+/g, ''), 10);
    if (dNum >= 1 && dNum <= 31 && moNum >= 1 && moNum <= 12) {
      return normalizeDate(match[0]);
    }
  }

  return "";
}

function parseDestinatarioFromText(text) {
  if (!text) return "No legible";
  const clean = text.replace(/\s+/g, ' ');

  // Si contiene alguna variación de Perla Negra, CUIT o CBU, se unifica como "Empresa"
  if (/\b(?:perla\s*negra|ria\s*negra|negra\s*sr[li1]|perlanegra)\b/i.test(clean) ||
      /\b30-?70865775-?8\b/.test(clean) ||
      /\b0720164220000001\s*1?\s*25540\b/.test(clean)) {
    return "Empresa";
  }

  // Si contiene alguna variación de Paola Estévez (ej: "Paola Adriana,estevez"), se unifica como "Paola Estévez"
  if (/\b(?:paola\s+adriana[\s,]*est[eé]vez|paola\s+est[eé]vez|est[eé]vez[\s,]+paola(?:\s+adriana)?)\b/i.test(clean)) {
    return "Paola Estévez";
  }

  const normalizarDest = (val) => {
    let limpio = val.replace(/^(?:apellido\s*y\s*nombre|titular|nombre)[:\s]*/i, '').trim();
    if (/\b(?:perla\s*negra|ria\s*negra|negra\s*sr[li1]|perlanegra)\b/i.test(limpio) ||
        /\b30-?70865775-?8\b/.test(limpio) ||
        /\b0720164220000001125540\b/.test(limpio)) {
      return "Empresa";
    }
    return limpio;
  };

  // 1. Regex para "Beneficiario ..."
  let m = clean.match(/\bbeneficiari[oa][:s\s]+([^,]+?)(?=\s+(?:banco|cbu|cvu|cuit|cuil|\d{5,}|$))/i);
  if (m && m[1].trim().length > 2 && m[1].trim().length < 55) {
    return normalizarDest(m[1]);
  }

  // 2. Regex para "Cuenta destino ..."
  m = clean.match(/cuenta\s+destino[:\s]+([^,]+?)(?=\s+(?:banco|cbu|cvu|cuit|cuil|\d{5,}|$))/i);
  if (m && m[1].trim().length > 2 && m[1].trim().length < 55) {
    return normalizarDest(m[1]);
  }

  // 3. Regex para "Para ..."
  m = clean.match(/\bpara[:\s]+([^,]+?)(?=\s+(?:banco|cbu|cvu|cuit|cuil|\d{5,}|$))/i);
  if (m && m[1].trim().length > 2 && m[1].trim().length < 55) {
    return normalizarDest(m[1]);
  }

  // 4. Regex para "Destinatario ..."
  m = clean.match(/destinatari[oa][:s\s]+([^,]+?)(?=\s+(?:banco|cbu|cvu|cuit|cuil|\d{5,}|$))/i);
  if (m && m[1].trim().length > 2 && m[1].trim().length < 55) {
    return normalizarDest(m[1]);
  }

  // 5. Regex para "Transferencia enviada a ..."
  m = clean.match(/transferencia\s+enviada\s+a[:\s]+([^,]+?)(?=\s+(?:banco|cbu|cvu|cuit|cuil|\$|\d{5,}|$))/i);
  if (m && m[1].trim().length > 2 && m[1].trim().length < 55) {
    return normalizarDest(m[1]);
  }

  // 6. Regex para "Envío de dinero a ..."
  m = clean.match(/env[ií]o\s+de\s+dinero\s+a[:\s]+([^,]+?)(?=\s+(?:banco|cbu|cvu|cuit|cuil|\$|\d{5,}|$))/i);
  if (m && m[1].trim().length > 2 && m[1].trim().length < 55) {
    return normalizarDest(m[1]);
  }

  return "No identificado";
}

function detectBancoOrigenFromText(text) {
  if (!text) return "No identificado";
  const clean = text.replace(/\s+/g, ' ');

  // 1. Bancos y Billeteras específicas de origen
  if (/\b(?:credicoop|banco\s*credicoop)\b/i.test(clean)) return "Banco Credicoop";
  if (/\b(?:mercado\s*pago|mercadopago)\b/i.test(clean)) return "Mercado Pago";
  if (/\b(?:naranja\s*x|naranjax|naranja\)\(|naranja\s*digital)\b/i.test(clean)) return "Naranja X";
  if (/\b(?:cuenta\s*dni|cuenta\s+comprobante|banco\s*provincia|bapro)\b/i.test(clean) || /c[oó]digo\s+de\s+referencia\s+\d{8}/i.test(clean)) return "Cuenta DNI";
  if (/\b(?:personal\s*pay|personalpay)\b/i.test(clean)) return "Personal Pay";
  if (/\b(?:banco\s*(?:de\s+la\s+)?naci[oó]n|bna\+?)\b/i.test(clean)) return "Banco Nación";
  if (/\bgalicia\b/i.test(clean) && !/(?:destino|beneficiario|para)[^.]*galicia/i.test(clean)) return "Galicia";
  if (/\b(?:bbva|franc[eé]s)\b/i.test(clean) && !/(?:destino|beneficiario|para)[^.]*bbva/i.test(clean)) return "BBVA";
  if (/\b(?:brubank|brubonk|brub@nk)\b/i.test(clean)) return "Brubank";
  if (/\bual[aá]\b/i.test(clean)) return "Ualá";
  if (/\b(?:macro\s*bma|banco\s*macro|macro\s*online)\b/i.test(clean)) return "Banco Macro";
  if (/\bpatagonia\b/i.test(clean)) return "Banco Patagonia";
  if (/\b(?:banco\s*ciudad)\b/i.test(clean)) return "Banco Ciudad";
  if (/\bcomafi\b/i.test(clean)) return "Banco Comafi";
  if (/\bsupervielle\b/i.test(clean)) return "Supervielle";

  // 2. Detección por CBU / CVU de origen
  if (/\b00000031\d{14}\b/.test(clean)) return "Mercado Pago";
  if (/\b453\d{19}\b/.test(clean)) return "Naranja X";
  if (/\b00000062\d{14}\b/.test(clean)) return "Personal Pay";
  if (/\b00000079\d{14}\b/.test(clean)) return "Ualá";

  // 3. Santander SOLO si es el emisor y no simplemente el destino donde Perla Negra cobra
  if (/\bonline\s+banking\s+personas\b/i.test(clean) || /\bcuenta\s+d[eé]bito\b/i.test(clean) || /\bimporte\s+debitado\b/i.test(clean)) {
    return "Santander";
  }

  const sinDestino = clean.replace(/(?:beneficiario|para|destino|banco\s+de\s+destino|banco\s+destino)[^.]*(?:santander|perla\s*negra)/gi, '');
  if (/\bsantander\b/i.test(sinDestino)) {
    return "Santander";
  }

  return "No identificado";
}

function normalizeAmount(str) {
  if (str === null || str === undefined || str === '') return null;
  // Tolerar OCR que lee '0' como 'o' en centavos o miles (ej. "$20.ooo,oo" en BNA+)
  const cleaned = String(str).replace(/[oO](?=[oO.,\d]|$)/g, '0').replace(/[^\d.,]/g, '');
  let m = cleaned.match(/^(\d{1,3}(?:\.\d{3})+),(\d{2})$/);
  if (m) {
    const ent = m[1].replace(/\./g, '');
    return m[2] === '00' ? parseInt(ent, 10) : parseFloat(ent + '.' + m[2]);
  }
  m = cleaned.match(/^(\d{1,3}(?:\.\d{3})+)$/);
  if (m) return parseInt(m[1].replace(/\./g, ''), 10);
  m = cleaned.match(/^(\d+),(\d{2})$/);
  if (m) return m[2] === '00' ? parseInt(m[1], 10) : parseFloat(m[1] + '.' + m[2]);
  m = cleaned.match(/^(\d+)\.(\d{2})$/);
  if (m) return m[2] === '00' ? parseInt(m[1], 10) : parseFloat(m[1] + '.' + m[2]);
  m = cleaned.match(/^\d+$/);
  if (m) return parseInt(cleaned, 10);
  return null;
}

function extractAmountFromText(text) {
  if (!text) return null;
  const clean = text.replace(/\s+/g, ' ');

  // 1. Patrones explícitos con palabras clave y signo $ o s/S
  let m = clean.match(/(?:importe\s*total|importe\s*debitado|monto|enviaste|transferiste|importe)[:\s]*[\$sS]\s*([\d.,oO]+(?:\s+\d{2})?)/i);
  if (m) {
    const raw = m[1].trim();
    // Si tiene espacio antes de 2 dígitos finales (centavos en superíndice ej. "12.000 00")
    const superMatch = raw.match(/^([\d.,oO]+)\s+(\d{2})$/);
    const n = superMatch
      ? normalizeAmount(superMatch[1] + ',' + superMatch[2])
      : normalizeAmount(raw.replace(/\s+/g, ''));
    if (n && n > 0) return n;
  }

  // 1b. Patrones explícitos sin signo $, pero que NO sean una fecha (evita capturar "23" de "23/NOV/2026" o "23/11")
  m = clean.match(/(?:importe\s*total|importe\s*debitado|monto|enviaste|transferiste|importe)[:\s]*([\d]{1,3}(?:\.[\d]{3})+(?:,[\d]{2})?|\d{3,}(?:,[\d]{2})?)(?!\s*[\/-]|\s*(?:de\s+)?(?:ene|feb|mar|abr|may|jun|jul|ago|sep|oct|nov|dic))/i);
  if (m) {
    const n = normalizeAmount(m[1]);
    if (n && n > 0) return n;
  }

  // 2. Mercado Pago: "$ 114.400 Motivo:" o similar
  m = clean.match(/[\$sS]\s*([\d]{1,3}(?:\.[\d]{3})+(?:,[\d]{2})?)\s*(?:motivo|para|origen|\.)/i);
  if (m) {
    const n = normalizeAmount(m[1]);
    if (n && n > 0) return n;
  }

  // 3. $ seguido de miles con punto
  m = clean.match(/[\$sS]\s*([\d]{1,3}(?:\.[\d]{3})+(?:,[\d]{2})?)/i);
  if (m) {
    const n = normalizeAmount(m[1]);
    if (n && n > 0) return n;
  }

  // 4. $ seguido de números de al menos 4 cifras
  m = clean.match(/[\$sS]\s*(\d{4,}(?:,[\d]{2})?)/i);
  if (m) {
    const n = normalizeAmount(m[1]);
    if (n && n > 0) return n;
  }

  return null;
}

function extractRealizaFromText(text) {
  if (!text) return "";
  const clean = text.replace(/\s+/g, ' ');

  const isEmpresa = (name) => /\b(?:perla\s*negra|ria\s*negra|negra\s*sr[li1]|perlanegra)\b/i.test(name);
  const cleanName = (val) => {
    let res = val.replace(/^(?:origen\s+y\s+destino|y\s+destino|apellido\s*y\s*nombre|titular|nombre|cuenta|de|desde|origen)[:\s]+/i, '').trim();
    res = res.replace(/^(?:y\s+destino|de|desde|cuenta|origen)[:\s]+/i, '').trim();
    // quitar sufijos comunes
    res = res.replace(/\s+(?:mercado\s*pago|naranja\s*x|cuenta\s*dni|santander|banco|personal\s*pay|brubank).*$/i, '').trim();
    // rechazar etiquetas sueltas que no son nombres reales
    if (/^(?:titular|nombre|cuenta|origen|destino|entidad|banco|cuit|cuil|cbu|cvu|cbu\s+emisor)$/i.test(res)) return '';
    return res;
  };

  // 1. Mercado Pago con "Origen y destino ...":
  let m = clean.match(/origen\s+y\s+destino[:\s]+([A-Za-zÁ-ú\s]{3,45}?)(?=\s+(?:mercado\s*pago|cvu|cuit|cuil|perla|\$|$))/i);
  if (m && !isEmpresa(m[1])) {
    const res = cleanName(m[1]);
    if (res.length > 2 && !isEmpresa(res) && !/(?:comprobante|ejecuci[oó]n|plazo)/i.test(res)) return res;
  }

  // 2. Cuenta DNI: "Origen Maria Gabriela Soto 21.442.873 Para..."
  m = clean.match(/\borigen[:\s]+([A-Za-zÁ-ú\s]{3,45}?)(?=\s+(?:\d{1,2}\.\d{3}\.\d{3}|\d{7,8}|para|cbu|cvu|cuil|cuit|cuenta|banco|\$|$))/i);
  if (m && !isEmpresa(m[1])) {
    const res = cleanName(m[1]);
    if (res.length > 2 && !isEmpresa(res) && !/(?:comprobante|ejecuci[oó]n|plazo)/i.test(res)) return res;
  }

  // 3. Brubank: "... 30-70865775-8 Maria Rosa Villegas 27-29045858-2 Brubank"
  m = clean.match(/\b30-?70865775-?8\s+([A-Za-zÁ-ú\s]{3,40}?)\s+\d{2}-\d{8}-\d/i);
  if (m && !isEmpresa(m[1])) {
    const res = cleanName(m[1]);
    if (res.length > 2 && !isEmpresa(res)) return res;
  }

  // 4. Titular genérico (Brubank, Santander, etc.): "Titular: Juan Perez"
  m = clean.match(/\btitular[:\s]+([A-Za-zÁ-ú\s]{3,45}?)(?=\s+(?:cuit|cuil|cbu|cvu|banco|cuenta|para|origen|destinatario|\$|$))/i);
  if (m && !isEmpresa(m[1])) {
    const res = cleanName(m[1]);
    if (res.length > 2 && !isEmpresa(res)) return res;
  }

  // 5. BNA+ PDF: "De: Apellido y Nombre ONTIVEROS FLORENCIA CUIT/CUIL..."
  m = clean.match(/\bde[:\s]+apellido\s*y\s*nombre[:\s]+([A-Za-zÁ-ú\s]{3,45}?)(?=\s+(?:cuit|cuil|cuenta|banco|para|\$|$))/i);
  if (m && !isEmpresa(m[1])) {
    const res = cleanName(m[1]);
    if (res.length > 2 && !isEmpresa(res)) return res;
  }

  // 6. Naranja X: "Cuenta origen Ruth Brenda Silvano Naranja X..."
  m = clean.match(/cuenta\s+origen[:\s]+([A-Za-zÁ-ú\s]{3,45}?)(?=\s+(?:naranja\s*x|cbu|cuil|cuit|cuenta\s+destino|\$|$))/i);
  if (m && !isEmpresa(m[1])) {
    const res = cleanName(m[1]);
    if (res.length > 2 && !isEmpresa(res) && !/(?:comprobante|ejecuci[oó]n|plazo)/i.test(res)) return res;
  }

  // 7. Macro: "Desde ..2554 VAZQUEZ Y RANURI ESTELLA MARIS Cuenta Banco Macro..."
  m = clean.match(/desde\s+(?:\.{1,4}\d+|\d+)?\s*([A-Za-zÁ-ú\s]{3,45}?)(?=\s+(?:cuenta|banco|cuil|cuit|monto|\$|$))/i);
  if (m && !isEmpresa(m[1])) {
    const res = cleanName(m[1]);
    if (res.length > 2 && !isEmpresa(res) && !/(?:comprobante|ejecuci[oó]n|plazo)/i.test(res)) return res;
  }

  // 8. Personal Pay / otros: "Envía JUDIT ELIZABET ESPINOZA CUIT/CUIL..."
  m = clean.match(/\b(?:env[ií]a|emisor|ordenante|titular\s+origen)[:\s]+([A-Za-zÁ-ú\s]{3,45}?)(?=\s+(?:cuit|cuil|cbu|cvu|banco|cuenta|para|destinatario|\$|$))/i);
  if (m && !isEmpresa(m[1])) {
    const res = cleanName(m[1]);
    if (res.length > 2 && !isEmpresa(res) && !/(?:comprobante|ejecuci[oó]n|plazo)/i.test(res)) return res;
  }

  // 9. Genérico: "De: Juan Perez"
  m = clean.match(/\bde[:\s]+([A-Za-zÁ-ú\s]{3,40}?)(?=\s+(?:para|a\s+la\s+cuenta|cuit|cuil|cbu|cvu|\$|$))/i);
  if (m && !isEmpresa(m[1])) {
    const res = cleanName(m[1]);
    if (res.length > 2 && !isEmpresa(res) && !/(?:comprobante|ejecuci[oó]n|plazo)/i.test(res)) return res;
  }

  // 10. Santander sin nombre: extraer cuenta débito
  m = clean.match(/cuenta\s+d[eé]bito[^\d]*(?:CTA|CC)?\s*\$?\s*([\d\/\-]+)/i);
  if (m) {
    return `Cuenta débito ${m[1]}`;
  }

  return "";
}

function extractCodigoReferenciaFromText(text) {
  if (!text) return "";
  const clean = text.replace(/\s+/g, ' ');

  // 1. Cuenta DNI: "Código de referencia 00929838"
  let m = clean.match(/c[oó]digo\s+de\s+referencia[:\s]*(\w+)/i);
  if (m) return m[1];

  // 2. BNA+ / Naranja X / Santander / General: "Número de transacción 00586244", "Código de transacción 31c40194..."
  m = clean.match(/(?:n[úu]mero|n[.°0ºoO]*|c[oó]digo)\s+de\s+transacci[oó]n[:\s]*([a-zA-Z0-9\-]+)/i);
  if (m) {
    const val = m[1];
    // En BNA+ PDF el número de transacción puede ser un UUID pero también incluye "Número de operación 00931777" (8 dígitos)
    if (val.length > 15) {
      const opMatch = clean.match(/(?:n[úu]mero|n[.°0ºoO]*)\s+de\s+operaci[oó]n[:\s]*(\d{6,10})/i);
      if (opMatch) return opMatch[1];
    }
    return val;
  }

  // 3. Mercado Pago / BNA+ / General: "N° de operación 3261170095", "Número de operación 00931777"
  m = clean.match(/(?:n[úu]mero|n[.°0ºoO]*)\s+de\s+operaci[oó]n(?:\s+de\s+mercado\s+pago)?[:\s]*([a-zA-Z0-9\-]+)/i);
  if (m) return m[1];

  // 4. Código de identificación / Coelsa ID / Id Bancario
  m = clean.match(/(?:id\s+bancario|coelsa\s+id|c[oó]digo\s+de\s+identificaci[oó]n)[:\s]*([a-zA-Z0-9\-]+)/i);
  if (m) return m[1];

  // 5. Santander / Online Banking: "19/10/2026 23585461 Recuerde" o "Número de comprobante ... 23585461"
  m = clean.match(/n[úu]mero\s+de\s+comprobante[^\d]*(\d{6,12})/i);
  if (m) return m[1];
  m = clean.match(/\b\d{1,2}\/\d{1,2}\/\d{2,4}\s+(\d{7,10})\s+Recuerde/i);
  if (m) return m[1];

  // 6. Comprobante N° / Transacción N° / Referencia N°
  m = clean.match(/(?:comprobante|transacci[oó]n|referencia|control)[:\s]*n[.°0ºoO]*\s*(\d+)/i);
  if (m) return m[1];

  m = clean.match(/(?:comprobante|referencia|control)[:\s]*(\d{4,})/i);
  if (m) return m[1];

  // Fallback sin acentos por problemas de codificación UTF-8
  const norm = clean.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  m = norm.match(/(?:numero|n[.°0ºoo]*|codigo)\s+de\s+transaccion[:\s]*([a-z0-9\-]+)/i);
  if (m) return m[1];

  m = norm.match(/(?:numero|n[.°0ºoo]*)\s+de\s+operacion(?:\s+de\s+mercado\s+pago)?[:\s]*([a-z0-9\-]+)/i);
  if (m) return m[1];

  return "";
}

function parseReceiptFilename(filename, defaultCampana = "") {
  const ext = path.extname(filename);
  const baseName = path.basename(filename, ext).trim();
  // Formato nnAA sin letra C (ej: 1126, 1026, 0526)
  const regex = /^([a-zA-Z]?\d{4})\s+([\d.]+)\s+(.+)$/i;
  const m = baseName.match(regex);
  if (m) {
    let cod = m[1].toUpperCase();
    if (cod.startsWith('C')) cod = cod.substring(1);
    return {
      campana: cod,
      monto: m[2],
      clienteOReferencia: m[3].trim()
    };
  }
  let def = defaultCampana ? String(defaultCampana).trim().toUpperCase() : "";
  if (def.startsWith('C')) def = def.substring(1);
  return {
    campana: def,
    monto: "",
    clienteOReferencia: baseName
  };
}

function parseFilenameDetails(filename, defaultCampana = "") {
  const parsed = parseReceiptFilename(filename, defaultCampana);
  if (parsed.monto) {
    let impRaw = parsed.monto.replace(/\./g, '');
    let importeNum = parseInt(impRaw, 10);
    if (isNaN(importeNum)) importeNum = parsed.monto;
    return {
      campana: parsed.campana,
      importe: importeNum,
      revendedor: parsed.clienteOReferencia.toUpperCase()
    };
  }
  return {
    campana: parsed.campana,
    importe: "",
    revendedor: parsed.clienteOReferencia
  };
}

function getLeaderFromSubfolder(relativePath) {
  const dir = path.dirname(relativePath);
  if (!dir || dir === '.' || dir === '') return "ESTEVEZ PAOLA";

  const parts = dir.split(/[\\\/]/);
  const firstSub = parts[0].trim();
  const cleaned = firstSub.replace(/^[a-zA-Z]?\d{4}\s*[-_]?\s*/i, '').trim();
  return (cleaned || firstSub).toUpperCase() || "ESTEVEZ PAOLA";
}

function extractAllReceiptFields(rawText) {
  return {
    destinatario: parseDestinatarioFromText(rawText),
    origen: detectBancoOrigenFromText(rawText),
    montoDoc: extractAmountFromText(rawText),
    fecha: extractDateFromText(rawText),
    realiza: extractRealizaFromText(rawText),
    codigoReferencia: extractCodigoReferenciaFromText(rawText)
  };
}

function parseCampanaNnAA(code) {
  if (!code) return { year: -1, num: -1 };
  const str = String(code).trim().toUpperCase();
  const m = str.match(/^[A-Z]?(\d{1,2})(\d{2})$/);
  if (!m) return { year: -1, num: -1 };
  return {
    num: parseInt(m[1], 10),
    year: parseInt(m[2], 10)
  };
}

function compareCampanasNnAA(a, b) {
  const codeA = typeof a === 'string' ? a : (a?.codigo || a?.carpeta || '');
  const codeB = typeof b === 'string' ? b : (b?.codigo || b?.carpeta || '');
  const pA = parseCampanaNnAA(codeA);
  const pB = parseCampanaNnAA(codeB);

  // Mayor Año primero (ej: 26 antes que 25)
  if (pB.year !== pA.year) {
    return pB.year - pA.year;
  }
  // Mayor Campaña disponible dentro del mismo año (ej: 11 antes que 10)
  if (pB.num !== pA.num) {
    return pB.num - pA.num;
  }
  return codeB.localeCompare(codeA);
}

module.exports = {
  normalizeDate,
  extractDateFromText,
  parseDestinatarioFromText,
  detectBancoOrigenFromText,
  normalizeAmount,
  extractAmountFromText,
  extractRealizaFromText,
  extractCodigoReferenciaFromText,
  parseReceiptFilename,
  parseFilenameDetails,
  getLeaderFromSubfolder,
  extractAllReceiptFields,
  parseCampanaNnAA,
  compareCampanasNnAA
};
