import { api } from '../../../shared/api/client'

export interface Blocker {
  code: string
  detail: string
  modules: string[] | null
}

export interface CompanyModuleInfo {
  code: string
  name: string
  description: string
  status: 'available' | 'beta' | 'retired'
  is_core: boolean
  enabled: boolean
  available_in_plan: boolean
  effective: boolean
  requires: string[]
  enhances: string[]
  dependents: string[]
  can_enable: boolean
  can_disable: boolean
  blocker: Blocker | null
}

export interface ModulesResponse {
  plan_code: string | null
  modules: CompanyModuleInfo[]
}

export const getModules = (signal?: AbortSignal) => api.get<ModulesResponse>('/company/modules/', undefined, { signal })
export const enableModule = (code: string, reason: string) =>
  api.post<ModulesResponse>(`/company/modules/${code}/enable/`, { reason })
export const disableModule = (code: string, reason: string, cascade: boolean) =>
  api.post<ModulesResponse>(`/company/modules/${code}/disable/`, { reason, cascade })
