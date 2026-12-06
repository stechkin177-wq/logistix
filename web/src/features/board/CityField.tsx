import { useId } from 'react'
import { TextField } from '../../shared/ui/TextField'
import { useCities } from './hooks'

/** Поле «Город» с подсказкой из справочника (datalist); свободный ввод тоже допустим. */
export function CityField({ label, value, onChange, required, hideLabel, placeholder }: { label: string; hideLabel?: boolean; placeholder?: string; value: string; onChange: (v: string) => void; required?: boolean }) {
  const id = useId()
  const cities = useCities(value.trim().length >= 1 ? value.trim() : '')
  return (
    <>
      <TextField label={label} hideLabel={hideLabel} placeholder={placeholder} required={required} list={id} value={value} maxLength={120} autoComplete="off" onChange={(e) => { onChange(e.target.value) }} />
      <datalist id={id}>
        {(cities.data?.results ?? []).map((c) => <option key={c.id} value={c.name}>{c.region}</option>)}
      </datalist>
    </>
  )
}
