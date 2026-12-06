import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

/** Открывает список статусов (StatusMenu) и возвращает его. */
export async function openStatus(combo: HTMLElement): Promise<HTMLElement> {
  await userEvent.click(combo)
  return screen.findByRole('listbox')
}

/** Выбирает статус в StatusMenu: открыть список и нажать пункт. */
export async function pickStatus(combo: HTMLElement, name: string): Promise<void> {
  const list = await openStatus(combo)
  await userEvent.click(await within(list).findByRole('option', { name }))
}
