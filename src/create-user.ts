import { aplicarEsquema, closePool } from './db';
import { Rol, guardarUsuario } from './usuarios';

const USO = 'Uso: npm run create-user -- <usuario> <contraseña> "<nombre>" [--rol=admin|operador]';

/** Crea o actualiza un usuario en Postgres (no hay registro público). */
async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const flags = args.filter((a) => a.startsWith('--'));
  const [usuario, password, nombre] = args.filter((a) => !a.startsWith('--'));
  if (!usuario || !password) {
    console.error(USO);
    process.exit(1);
  }
  const rolFlag = flags.find((f) => f.startsWith('--rol='))?.slice(6) ?? 'operador';
  await aplicarEsquema(); // crea la tabla `usuarios` si aún no existe
  const u = await guardarUsuario(usuario, password, nombre ?? '', rolFlag as Rol);
  console.log(`Usuario "${u.username}" (${u.rol}) listo: ${u.nombre}`);
}

main()
  .catch((e: Error) => {
    console.error(`Error: ${e.message}\n${USO}`);
    process.exitCode = 1;
  })
  .finally(() => closePool());
