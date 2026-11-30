const mysql = require('mysql2/promise');
const { Pool } = require('pg');

async function ejecutar() {
  console.log('=== INICIANDO TRASPASO DE CLIENTES (MySQL -> PostgreSQL) ===\n');

  // 1. Conexión a MySQL
  const mysqlConn = await mysql.createConnection({
    host: 'localhost',
    port: 3306,
    user: 'app_admin',
    password: 'IJVE9800',
    database: 'clip26',
    charset: 'latin1'
  });
  console.log('✓ Conectado a MySQL (clip26)');

  // 2. Conexión a PostgreSQL
  const pgPool = new Pool({
    host: 'localhost',
    port: 5432,
    user: 'postgres',
    password: 'IJVE9800',
    database: 'comprobantes_db'
  });
  const pgClient = await pgPool.connect();
  console.log('✓ Conectado a PostgreSQL (comprobantes_db)');

  try {
    // 3. Crear la estructura exacta solicitada en PostgreSQL
    console.log('\n--- Creando tabla "clientes" en PostgreSQL ---');
    await pgClient.query(`
      DROP TABLE IF EXISTS clientes CASCADE;

      CREATE TABLE clientes (
        id SERIAL PRIMARY KEY,
        nro_cliente INT,
        nombre VARCHAR(255) NOT NULL,
        telefono VARCHAR(50),
        dni VARCHAR(50),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      CREATE INDEX idx_clientes_nombre ON clientes (nombre);
      CREATE INDEX idx_clientes_nro ON clientes (nro_cliente);
    `);
    console.log('✓ Tabla clientes creada en PostgreSQL (permite nombres duplicados con distinto nro_cliente).');

    // 4. Extraer clientes de MySQL trayendo el teléfono desde datos_personales si existe
    const [rows] = await mysqlConn.query(`
      SELECT 
        c.IdCliente as mysql_id,
        c.Nro as nro_cliente,
        TRIM(c.Nombre) as nombre,
        NULLIF(TRIM(COALESCE(c.Telefono, dp.tel_limpio, '')), '') as telefono
      FROM clientes c
      LEFT JOIN (
        SELECT Nro, MAX(TRIM(Telefono)) as tel_limpio 
        FROM datos_personales 
        WHERE Telefono IS NOT NULL AND TRIM(Telefono) <> ''
        GROUP BY Nro
      ) dp ON c.Nro = dp.Nro
      ORDER BY c.IdCliente ASC
    `);

    console.log(`\n✓ Se leyeron ${rows.length} registros desde MySQL clip26.clientes.`);

    // 5. Insertar en PostgreSQL
    let insertados = 0;
    let conTelefono = 0;

    for (const r of rows) {
      const nombreNorm = r.nombre ? r.nombre.toUpperCase().trim() : '';
      if (!nombreNorm) continue;

      const nroCliente = r.nro_cliente ? parseInt(r.nro_cliente, 10) : null;
      const telefono = r.telefono || null;
      if (telefono) conTelefono++;

      await pgClient.query(
        `INSERT INTO clientes (nro_cliente, nombre, telefono, dni)
         VALUES ($1, $2, $3, $4)`,
        [nroCliente, nombreNorm, telefono, null]
      );
      insertados++;
    }

    console.log(`✓ Insertados exitosamente en PostgreSQL: ${insertados} clientes.`);
    console.log(`✓ Clientes con teléfono vinculado: ${conTelefono}`);

    // 6. Verificar duplicados por nombre
    const { rows: dupes } = await pgClient.query(`
      SELECT nombre, count(*) as cantidad, array_agg(nro_cliente) as nros
      FROM clientes
      GROUP BY nombre
      HAVING count(*) > 1
      ORDER BY cantidad DESC, nombre ASC
      LIMIT 10
    `);

    console.log('\n--- Muestra de clientes con mismo nombre y diferente nro_cliente guardados ---');
    dupes.forEach(d => {
      console.log(`• ${d.nombre} (${d.cantidad} registros): Nros de cliente [${d.nros.join(', ')}]`);
    });

    // 7. Preview de los primeros 5 registros en PostgreSQL
    const { rows: preview } = await pgClient.query(`
      SELECT id, nro_cliente, nombre, telefono, dni
      FROM clientes
      ORDER BY id ASC
      LIMIT 5
    `);

    console.log('\n--- Vista previa de los primeros 5 registros en PostgreSQL ---');
    console.table(preview);

  } finally {
    pgClient.release();
    await pgPool.end();
    await mysqlConn.end();
  }
}

ejecutar().catch(err => {
  console.error('Error durante el traspaso:', err);
  process.exit(1);
});
