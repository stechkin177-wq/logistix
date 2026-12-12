import { Overlay, type OverlayProps } from './Overlay'

/** Единый формат окон (добавление/правка/просмотр): по центру, на телефоне - во весь экран при fullOnMobile. */
export function Dialog(props: OverlayProps) {
  return <Overlay {...props} />
}
