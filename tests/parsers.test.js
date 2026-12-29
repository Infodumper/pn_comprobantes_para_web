const test = require('node:test');
const assert = require('node:assert/strict');
const {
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
} = require('../parsers.js');

test('Naranja X: no captura día de la fecha (23/NOV/2026) como importe cuando falta monto', () => {
  const rawSinMonto =
    'Naranja)( Comprobante de transferencia Enviaste 23/NOV/2026-13:16 h Cuenta origen Miguel Oscar Diaz Naranja X CBU 4530000800011329448439 CUIL 20-30336120-1 Cuenta destino Perla Negra Srl Banco Santander CBU 0720164220000001125540 CUIL 30-70865775-8 Código de transacción f352985f-a22f-4beb-8388-cbe793cd4e59';

  assert.equal(extractAmountFromText(rawSinMonto), null);
  assert.equal(detectBancoOrigenFromText(rawSinMonto), 'Naranja X');
  assert.equal(parseDestinatarioFromText(rawSinMonto), 'Empresa');
  assert.equal(extractRealizaFromText(rawSinMonto), 'Miguel Oscar Diaz');
  assert.equal(extractCodigoReferenciaFromText(rawSinMonto), 'f352985f-a22f-4beb-8388-cbe793cd4e59');
  assert.equal(extractDateFromText(rawSinMonto), '23/11/2026');
});

test('Naranja X: extrae importe con centavos en superíndice separados por espacio ($ 12.000 00)', () => {
  const rawConMonto =
    'Naranja)( Comprobante de transferencia Enviaste $ 12.000 00 23/NOV/2026-13:16 h Cuenta origen Miguel Oscar Diaz Naranja X';
  assert.equal(extractAmountFromText(rawConMonto), 12000);

  const rawConCentavos =
    'Comprobante de transferencia Enviaste $ 12.345 50 23/NOV/2026-13:16 h';
  assert.equal(extractAmountFromText(rawConCentavos), 12345.5);
});

test('BNA+ app móvil: extrae Número de transacción, fecha con espacio OCR y monto con o/0', () => {
  const rawBnaApp =
    'Transferencia BNA+ Destinatario PERLA NEGRA SRL CUIT 30708657758 Monto $20.ooo,oo CBU 0720164220000001 125540 Banco SANTANDER Motivo Varios Número de transacción 00586244 Fecha 20/1 1/2026 18:21';

  const fields = extractAllReceiptFields(rawBnaApp);
  assert.equal(fields.origen, 'Banco Nación');
  assert.equal(fields.destinatario, 'Empresa');
  assert.equal(fields.montoDoc, 20000);
  assert.equal(fields.codigoReferencia, '00586244');
  assert.equal(fields.fecha, '20/11/2026');
});

test('BNA+ PDF 2 páginas: prioriza Número de operación de 8 dígitos sobre UUID y extrae titular', () => {
  const rawBnaPdf =
    'Página 1 Operación Transferencia Inmediata Monto $ 50.700,00 De: Apellido y Nombre ONTIVEROS FLORENCIA CUIT/CUIL 23337542794 Cuenta Origen CA $ 20603021220989 Banco BANCO DE LA NACION ARGENTINA Para: Apellido y Nombre PERLA NEGRA SRL CUIT/CUIL 30708657758 CBU/CVU 0720164220000001125540 Banco BANCO SANTANDER RIO S.A. Página 2 Número de operación 00931777 Número de transacción 4059be13f3d14c638baa2583db6112de 18:13:53 23/11/2026';

  const fields = extractAllReceiptFields(rawBnaPdf);
  assert.equal(fields.origen, 'Banco Nación');
  assert.equal(fields.destinatario, 'Empresa');
  assert.equal(fields.montoDoc, 50700);
  assert.equal(fields.realiza, 'ONTIVEROS FLORENCIA');
  assert.equal(fields.codigoReferencia, '00931777');
  assert.equal(fields.fecha, '23/11/2026');
});

test('Brubank: extrae titular, fecha con "de", monto y entidad', () => {
  const rawBrubank =
    'brubonk Envío de dinero a PERLA NEGRA SRL 18 de noviembre de 2026 - 11:18 $ 136.550,00 @ Transferencia enviada Destino Entidad CBU / CVU CUIT / CUIL Origen Titular CUIT / CUIL Banco Origen Santander 0720164220000001125540 30-70865775-8 Maria Rosa Villegas 27-29045858-2 Brubank Caja de ahorro en Pesos';

  const fields = extractAllReceiptFields(rawBrubank);
  assert.equal(fields.origen, 'Brubank');
  assert.equal(fields.destinatario, 'Empresa');
  assert.equal(fields.montoDoc, 136550);
  assert.equal(fields.realiza, 'Maria Rosa Villegas');
  assert.equal(fields.fecha, '18/11/2026');
});

test('Mercado Pago: extrae monto, operación, fecha y titular', () => {
  const rawMp =
    'mercado pago Comprobante de transferencia 24/noviembre/2026 a las 11:12. $ 7.500 Motivo: Varios Origen y destino Sandra Daniela Doglio Mercado Pago CVU: 0000003100003096133032 CUIT/CUIL: 27-22546746-9 Perla Negra Srl Banco Santander CBU: 0720164220000001125540 CUIT/CUIL: 30-70865775-8 N.0 de operación de Mercado Pago 190280330557 Código de identificación 318053038543A749DA';

  const fields = extractAllReceiptFields(rawMp);
  assert.equal(fields.origen, 'Mercado Pago');
  assert.equal(fields.destinatario, 'Empresa');
  assert.equal(fields.montoDoc, 7500);
  assert.equal(fields.realiza, 'Sandra Daniela Doglio');
  assert.equal(fields.codigoReferencia, '190280330557');
  assert.equal(fields.fecha, '24/11/2026');
});

test('Cuenta DNI: extrae código de referencia de 8 dígitos, importe y origen', () => {
  const rawCdni =
    'cuenta DNI Comprobante de transferencia Importe $ 25.500,00 Origen Agustina Juliette Tais Rodriguez 46.019.303 Para PERLA NEGRA SRL CBU: 0720164220000001125540 CUIL: 30708657758 Motivo Varios Referencia Varios Código de referencia 00084831 21/11/2026 -';

  const fields = extractAllReceiptFields(rawCdni);
  assert.equal(fields.origen, 'Cuenta DNI');
  assert.equal(fields.destinatario, 'Empresa');
  assert.equal(fields.montoDoc, 25500);
  assert.equal(fields.realiza, 'Agustina Juliette Tais Rodriguez');
  assert.equal(fields.codigoReferencia, '00084831');
  assert.equal(fields.fecha, '21/11/2026');
});

test('Personal Pay y Galicia: detección de entidad y operación', () => {
  const rawPpay =
    'personal pay Transferencia enviada a Perla Negra Srl $ 86.750 20/11/26 N° de operación 3393050912 Envía DELIA NOEMI GONZALEZ CUIT/CUIL 27-96321741-8';
  assert.equal(detectBancoOrigenFromText(rawPpay), 'Personal Pay');
  assert.equal(extractCodigoReferenciaFromText(rawPpay), '3393050912');
  assert.equal(extractRealizaFromText(rawPpay), 'DELIA NOEMI GONZALEZ');

  const rawGalicia =
    'Galicia Transferencia enviada $ 43.950 24/11/2026 • 16:38 h Para: Perla Negra Srl CUIT 30-70865775-8 Cuenta en SANTANDER NO de operación 43514020014';
  assert.equal(detectBancoOrigenFromText(rawGalicia), 'Galicia');
  assert.equal(extractCodigoReferenciaFromText(rawGalicia), '43514020014');
});

test('Destinatario No Empresa se identifica correctamente', () => {
  const rawTercero =
    'mercado pago Comprobante de transferencia $ 15.000 Para: Juan Carlos Perez Banco Galicia CBU: 0070000000000000000001';
  assert.equal(parseDestinatarioFromText(rawTercero), 'Juan Carlos Perez');
});

test('parseReceiptFilename, parseFilenameDetails y getLeaderFromSubfolder', () => {
  assert.deepEqual(parseReceiptFilename('1126 12000 DIZ VALERIA.jpeg'), {
    campana: '1126',
    monto: '12000',
    clienteOReferencia: 'DIZ VALERIA'
  });

  assert.deepEqual(parseFilenameDetails('C1026 6.500 soto.jpeg'), {
    campana: '1026',
    importe: 6500,
    revendedor: 'SOTO'
  });

  assert.equal(getLeaderFromSubfolder('C1126 TORRES/1126 12000 DIZ VALERIA.jpeg'), 'TORRES');
  assert.equal(getLeaderFromSubfolder('1226 TORRES/1226 12000 DIZ VALERIA.jpeg'), 'TORRES');
  assert.equal(getLeaderFromSubfolder('1126 12000 DIZ VALERIA.jpeg'), 'ESTEVEZ PAOLA');
});

test('normalizeAmount y normalizeDate edge cases', () => {
  assert.equal(normalizeAmount('12.000,00'), 12000);
  assert.equal(normalizeAmount('12.000,50'), 12000.5);
  assert.equal(normalizeAmount('20.ooo,oo'), 20000);
  assert.equal(normalizeAmount('6000'), 6000);
  assert.equal(normalizeDate('20/1 1/2026'), '20/11/2026');
  assert.equal(normalizeDate('18 de noviembre de 2026'), '18/11/2026');
});

test('parseCampanaNnAA y compareCampanasNnAA ordenan por mayor Año y mayor Campaña', () => {
  assert.deepEqual(parseCampanaNnAA('C1126'), { num: 11, year: 26 });
  assert.deepEqual(parseCampanaNnAA('C0126'), { num: 1, year: 26 });
  assert.deepEqual(parseCampanaNnAA('C1225'), { num: 12, year: 25 });
  assert.deepEqual(parseCampanaNnAA('1026'), { num: 10, year: 26 });

  const input = ['C0125', 'C0126', 'C1225', 'C1026', 'C0926', 'C1126'];
  input.sort(compareCampanasNnAA);

  assert.deepEqual(input, [
    'C1126',
    'C1026',
    'C0926',
    'C0126',
    'C1225',
    'C0125'
  ]);
});

