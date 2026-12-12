import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useRef, useState } from 'react'
import { describe, expect, it } from 'vitest'
import { FloatingPanel } from './FloatingPanel'

function Demo() {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLSpanElement>(null)
  return (
    <div style={{ overflow: 'hidden' }} data-testid="clip">
      <span ref={root}>
        <button type="button" onClick={() => { setOpen(!open) }}>открыть</button>
      </span>
      <FloatingPanel open={open} anchor={root} onClose={() => { setOpen(false) }} role="menu">
        <button type="button" role="menuitem" onClick={() => { setOpen(false) }}>пункт</button>
      </FloatingPanel>
      <p>снаружи</p>
    </div>
  )
}

describe('FloatingPanel', () => {
  it('рендерится порталом в body (вне overflow-контейнера) c position: fixed', async () => {
    render(<Demo />)
    await userEvent.click(screen.getByRole('button', { name: 'открыть' }))
    const menu = screen.getByRole('menu')
    expect(screen.getByTestId('clip').contains(menu)).toBe(false)
    expect(menu.parentElement).toBe(document.body)
    expect(menu.style.position).toBe('fixed')
  })

  it('клик внутри не закрывает, снаружи и Escape закрывают, фокус возвращается на якорь', async () => {
    render(<Demo />)
    const trigger = screen.getByRole('button', { name: 'открыть' })
    await userEvent.click(trigger)
    await userEvent.click(screen.getByRole('menu'))
    expect(screen.getByRole('menu')).toBeInTheDocument()
    await userEvent.click(screen.getByText('снаружи'))
    expect(screen.queryByRole('menu')).toBeNull()
    await userEvent.click(trigger)
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('menu')).toBeNull()
    await userEvent.click(trigger)
    await userEvent.click(screen.getByRole('menuitem'))
    expect(screen.queryByRole('menu')).toBeNull()
    expect(trigger).toHaveFocus()
  })
})
