import { query } from './db';
import { hashPassword, normalizarUsername } from './password';

export type Rol = 'admin' | 'operador';

export interface UsuarioRow {
  id: number;
  username: string;
  nombre: string;
  password_hash: string;
  rol: Rol;
  activo: boolean;
  created_at: Date;
}

export interface UsuarioPublico {
  id: number;
  username: string;
  nombre: string;
  rol: Rol;
}

export const publico = (u: UsuarioRow): UsuarioPublico => ({
  id: u.id,
  username: u.username,
  nombre: u.nombre,
  rol: u.rol,
});

export async function buscarPorUsername(username: string): Promise<UsuarioRow | undefined> {
  const r = await query<UsuarioRow>('SELECT * FROM usuarios WHERE username = $1', [normalizarUsername(username)]);
  return r.rows[0];
}

export async function buscarPorId(id: number): Promise<UsuarioRow | undefined> {
  const r = await query<UsuarioRow>('SELECT * FROM usuarios WHERE id = $1', [id]);
  return r.rows[0];
}

/** Crea o actualiza (contraseña, nombre y rol) un usuario y lo deja activo. */
export async function guardarUsuario(
  username: string,
  password: string,
  nombre = '',
  rol: Rol = 'operador',
): Promise<UsuarioRow> {
  const u = normalizarUsername(username);
  if (!/^[a-z0-9._-]{3,64}$/.test(u)) {
    throw new Error('El usuario debe tener 3 a 64 caracteres: letras, números, punto, guion o guion bajo');
  }
  if (password.length < 8) throw new Error('La contraseña debe tener al menos 8 caracteres');
  if (password.length > 200) throw new Error('La contraseña es demasiado larga');
  if (rol !== 'admin' && rol !== 'operador') throw new Error('El rol debe ser admin u operador');
  const r = await query<UsuarioRow>(
    `INSERT INTO usuarios (username, nombre, password_hash, rol, activo)
     VALUES ($1, $2, $3, $4, TRUE)
     ON CONFLICT (username) DO UPDATE SET
       nombre = EXCLUDED.nombre, password_hash = EXCLUDED.password_hash, rol = EXCLUDED.rol, activo = TRUE
     RETURNING *`,
    [u, nombre.trim().slice(0, 200) || u, hashPassword(password), rol],
  );
  return r.rows[0]!;
}
