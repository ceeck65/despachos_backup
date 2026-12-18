/** `YYYY-MM-DD` => límites del día en UTC; con hora/offset se respeta tal cual. */
export function limiteFecha(v: string, fin: boolean): Date | null {
  const soloDia = /^\d{4}-\d{2}-\d{2}$/.test(v);
  const d = new Date(soloDia ? `${v}T00:00:00Z` : v);
  if (Number.isNaN(d.getTime())) return null;
  if (soloDia && fin) d.setUTCDate(d.getUTCDate() + 1); // exclusivo: día siguiente 00:00Z
  return d;
}
