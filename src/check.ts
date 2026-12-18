import { closePool, query } from './db';
import { getConfig } from './config';
import { getStorage } from './storage/storage';

/** Verifica Neon Postgres y el bucket antes de desplegar. Uso: `npm run check`. */
async function main(): Promise<void> {
  const cfg = getConfig();
  let fallos = 0;
  const paso = async (nombre: string, fn: () => Promise<string>): Promise<void> => {
    try {
      console.log(`OK    ${nombre}: ${await fn()}`);
    } catch (e) {
      fallos++;
      console.log(`FALLO ${nombre}: ${(e as Error).message}`);
    }
  };

  await paso('Postgres', async () => {
    const r = await query<{ v: string }>('SELECT version() AS v');
    return r.rows[0]?.v.split(',')[0] ?? 'conectado';
  });
  await paso('Tablas', async () => {
    const r = await query<{ t: string }>(
      `SELECT table_name AS t FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name IN ('envios','incidentes','configuracion','predespachos','usuarios')`,
    );
    const faltan = ['envios', 'incidentes', 'configuracion', 'predespachos', 'usuarios'].filter((t) => !r.rows.some((x) => x.t === t));
    if (faltan.length) throw new Error(`faltan ${faltan.join(', ')} (ejecuta npm run migrate)`);
    return 'envios, incidentes, configuracion, predespachos, usuarios';
  });
  await paso('Índice único agencia+tracking', async () => {
    const r = await query(`SELECT 1 FROM pg_indexes WHERE indexname = 'envios_agencia_tracking_norm_idx'`);
    if (!r.rowCount) throw new Error('no existe (ejecuta npm run migrate)');
    return 'envios_agencia_tracking_norm_idx';
  });

  if (cfg.storageDriver === 's3') {
    const st = getStorage();
    const key = `envios/_check/prueba-${Date.now()}.png`;
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
      'base64',
    );
    await paso(`Bucket ${cfg.s3.bucket}: subir`, async () => {
      await st.put(key, png, 'image/png');
      return key;
    });
    await paso('Bucket: URL pública', async () => {
      const url = st.urlFor(key);
      const r = await fetch(url);
      if (!r.ok) throw new Error(`${url} respondió ${r.status} (¿el bucket es público?)`);
      return url;
    });
    await paso('Bucket: borrar', async () => {
      await st.delete(key);
      return 'prueba eliminada';
    });
  } else {
    console.log('AVISO STORAGE_DRIVER=local: no se prueba el bucket.');
  }

  await closePool();
  if (fallos) process.exit(1);
  console.log('Todo listo para desplegar.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
