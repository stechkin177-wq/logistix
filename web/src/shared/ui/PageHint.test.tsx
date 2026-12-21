import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { I18nextProvider } from 'react-i18next'
import { describe, expect, it } from 'vitest'
import i18n from '../i18n'
import { HintButton } from './HintButton'
import { PageHint } from './PageHint'

describe('подсказка к разделу', () => {
  it('спрятана; «?» есть только на странице с подсказкой и открывает/прячет её', async () => {
    const { rerender } = render(<I18nextProvider i18n={i18n}><HintButton /></I18nextProvider>)
    expect(screen.queryByRole('button', { name: 'Подсказка к разделу' })).not.toBeInTheDocument()
    rerender(<I18nextProvider i18n={i18n}><HintButton /><PageHint hint="orders" /></I18nextProvider>)
    const button = screen.getByRole('button', { name: 'Подсказка к разделу' })
    expect(button).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument()
    await userEvent.click(button)
    expect(button).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('complementary')).toHaveTextContent(i18n.t('hints.orders.title'))
    await userEvent.click(screen.getByRole('button', { name: 'Закрыть' }))
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument()
  })
})
