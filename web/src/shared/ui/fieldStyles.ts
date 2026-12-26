export const FIELD_CLASS =
  'h-9 max-md:min-h-10 w-full rounded-control border border-line bg-surface px-3 text-sm text-slate-600 placeholder:text-slate-400 dark:text-slate-300 dark:placeholder:text-slate-500 outline-brand-500 transition-colors hover:border-slate-300 focus:border-brand-500 focus:outline-2 disabled:opacity-60 aria-[invalid=true]:border-red-500 dark:hover:border-slate-500'

/** Нативный select: свой шеврон вместо системной стрелки (используется вместе с SelectBox). */
export const SELECT_CLASS = `${FIELD_CLASS} appearance-none pr-9`

/** Подпись над полем: темнее и плотнее значения в поле (значение светлее, подпись читается первой). Легенды групп - тем же классом. */
export const LABEL_CLASS = 'block w-fit max-w-full text-[13px] font-medium text-slate-800 dark:text-slate-100'
