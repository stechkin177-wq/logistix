const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/**
 * Тело правки: только поля, которые человек изменил в форме, и `was` - какими они были при открытии.
 * Если поле за это время изменил другой сотрудник, сервер ответит 409 и чужая правка не затрётся.
 */
export function changedOnly(before: Record<string, unknown>, after: Record<string, unknown>, source: object): Record<string, unknown> {
  const body = Object.fromEntries(Object.entries(after).filter(([key, value]) => !same(before[key], value)))
  const seen = source as Record<string, unknown>
  const was = Object.fromEntries(Object.keys(body).filter((key) => key in seen).map((key) => [key, seen[key]]))
  return Object.keys(was).length > 0 ? { ...body, was } : body
}
