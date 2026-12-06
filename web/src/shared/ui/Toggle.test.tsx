import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { Checkbox } from './Checkbox'
import { Toggle } from './Toggle'

function Flag() {
  const [on, setOn] = useState(false)
  return <Toggle label="Активен" checked={on} onChange={(e) => { setOn(e.target.checked) }} />
}

describe('Toggle', () => {
  it('включается кликом по подписи и клавишей Пробел', async () => {
    render(<Flag />)
    const box = screen.getByRole('checkbox', { name: 'Активен' })
    expect(box).not.toBeChecked()
    await userEvent.click(screen.getByText('Активен'))
    expect(box).toBeChecked()
    box.focus()
    await userEvent.keyboard(' ')
    expect(box).not.toBeChecked()
  })

  it('Checkbox по умолчанию - включатель, а без видимой подписи (выбор строки) - галочка', () => {
    const { container } = render(
      <>
        <Checkbox label="Флаг" onChange={() => undefined} />
        <Checkbox label="Выбрать строку" hideLabel onChange={() => undefined} />
        <Checkbox label="Флаг в списке" hideLabel variant="switch" onChange={() => undefined} />
      </>,
    )
    const inputs = container.querySelectorAll('input')
    expect(inputs[0]?.className).toContain('peer')
    expect(inputs[1]?.className).toContain('accent-brand-600')
    expect(inputs[2]?.className).toContain('peer')
  })

  it('отключённый включатель не переключается', async () => {
    render(<Toggle label="Недоступно" disabled checked={false} onChange={() => undefined} />)
    await userEvent.click(screen.getByText('Недоступно'))
    expect(screen.getByRole('checkbox')).not.toBeChecked()
  })
})
