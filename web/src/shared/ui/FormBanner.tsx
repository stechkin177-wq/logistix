import { useEffect, useRef } from 'react'
import { Banner } from './Banner'

/** Ошибка уровня формы (не привязанная к полю): non_field_errors, 409, лимиты, подписка, сеть. Кнопка «Сохранить» внизу формы, поэтому сообщение само выезжает на экран. */
export function FormBanner({ message }: { message: string | undefined }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (message && 'scrollIntoView' in Element.prototype) ref.current?.scrollIntoView({ block: 'center' })
  }, [message])
  return message ? <div ref={ref}><Banner kind="error">{message}</Banner></div> : null
}
