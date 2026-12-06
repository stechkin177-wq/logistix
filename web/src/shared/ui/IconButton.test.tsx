import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { I18nextProvider } from 'react-i18next'
import { describe, expect, it, vi } from 'vitest'
import i18n from '../i18n'
import { IconButton } from './IconButton'
import { Trash2 } from './icons'

describe('IconButton', () => {
  it('имя и подсказка берутся из label, клик работает', async () => {
    const onClick = vi.fn()
    render(
      <I18nextProvider i18n={i18n}>
        <IconButton icon={Trash2} tone="danger" label="Удалить: Груз" onClick={onClick} />
      </I18nextProvider>,
    )
    const button = screen.getByRole('button', { name: 'Удалить: Груз' })
    expect(button).toHaveAttribute('title', 'Удалить: Груз')
    await userEvent.click(button)
    expect(onClick).toHaveBeenCalledTimes(1)
  })
})
