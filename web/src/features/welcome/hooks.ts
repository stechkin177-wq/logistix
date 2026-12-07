import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../../shared/api/client'
import { useSession } from '../../shared/auth/useSession'

export interface SetupStep { key: string; done: boolean }
export interface CompanySetup { profiles: string[]; steps: SetupStep[]; done_count: number; total: number; dismissed: boolean }

/** Состояние мастера «Настройка компании» (только для тех, кто может менять компанию). */
export function useCompanySetup() {
  const { hasPermission, session } = useSession()
  return useQuery({
    queryKey: ['company-setup', session?.company.id],
    queryFn: ({ signal }) => api.get<CompanySetup>('/company/setup/', undefined, { signal }),
    enabled: hasPermission('company.update'),
    retry: false,
  })
}

export function useDismissSetup() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => api.post<CompanySetup>('/company/setup/dismiss/'),
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ['company-setup'] }) },
  })
}
