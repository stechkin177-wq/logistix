/** Дата по часам пользователя («2026-10-31»): UTC-дата ночью отставала бы на день. shift - сдвиг в днях. */
export function localDate(shift = 0, from = new Date()): string {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + shift)
  return `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
