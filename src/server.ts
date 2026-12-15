import { createApp } from './app';
import { getConfig } from './config';

const cfg = getConfig();
createApp().listen(cfg.port, () => {
  console.log(`DespachosExpress Backup escuchando en el puerto ${cfg.port} (storage: ${cfg.storageDriver})`);
});
