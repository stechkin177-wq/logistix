import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  createTemplate, deleteTemplate, getCapabilities, getPlaceholders, getTemplate, issueDocument, listIssued, listTemplates,
  listVersions, patchTemplate, resetTemplate, restoreVersion,
} from './api'
import type { DocTemplateDetail, DocumentKind, IssuedFilters, IssuePayload, TemplatePatch } from './types'

export function useTemplates(enabled = true) {
  return useQuery({ queryKey: ['documents', 'templates'], queryFn: ({ signal }) => listTemplates(signal), enabled })
}

export function useTemplate(id: number) {
  return useQuery({
    queryKey: ['documents', 'template', id],
    queryFn: ({ signal }) => getTemplate(id, signal),
    // правки живут в черновике страницы: фоновое обновление не должно их перетирать
    refetchOnWindowFocus: false,
    staleTime: Infinity,
  })
}

/** После сохранения: свежий объект шаблона в кеш, список и история - перечитать. */
function useTemplateSaved() {
  const qc = useQueryClient()
  return (saved: DocTemplateDetail) => {
    qc.setQueryData(['documents', 'template', saved.id], saved)
    void qc.invalidateQueries({ queryKey: ['documents', 'templates'] })
    void qc.invalidateQueries({ queryKey: ['documents', 'versions', saved.id] })
  }
}

export function useCreateTemplate() {
  const saved = useTemplateSaved()
  return useMutation({ meta: { toast: 'toasts.documents.templateCreated' }, mutationFn: createTemplate, onSuccess: saved })
}

export function useSaveTemplate() {
  const saved = useTemplateSaved()
  return useMutation({ meta: { toast: 'toasts.documents.templateSaved' }, mutationFn: ({ id, body }: { id: number; body: TemplatePatch }) => patchTemplate(id, body), onSuccess: saved })
}

export function useResetTemplate() {
  const saved = useTemplateSaved()
  return useMutation({ meta: { toast: 'toasts.documents.templateReset' }, mutationFn: (id: number) => resetTemplate(id), onSuccess: saved })
}

export function useRestoreVersion() {
  const saved = useTemplateSaved()
  return useMutation({
    meta: { toast: (_data, v: { number: number }) => ({ key: 'toasts.documents.versionRestored', params: { number: v.number } }) },
    mutationFn: ({ id, number }: { id: number; number: number }) => restoreVersion(id, number), onSuccess: saved })
}

export function useDeleteTemplate() {
  const qc = useQueryClient()
  return useMutation({
    meta: { toast: 'toasts.documents.templateDeleted', trash: true },
    mutationFn: (id: number) => deleteTemplate(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['documents', 'templates'] }),
  })
}

export function useVersions(id: number, enabled = true) {
  return useQuery({ queryKey: ['documents', 'versions', id], queryFn: ({ signal }) => listVersions(id, signal), enabled })
}

export function usePlaceholders(kind: DocumentKind | null, language = 'ru') {
  return useQuery({
    queryKey: ['documents', 'placeholders', kind, language],
    queryFn: ({ signal }) => getPlaceholders(kind as DocumentKind, language, signal),
    enabled: kind !== null,
    staleTime: 5 * 60_000,
  })
}

export function useIssued(filters: IssuedFilters, enabled = true) {
  return useQuery({
    queryKey: ['documents', 'issued', filters],
    queryFn: ({ signal }) => listIssued(filters, signal),
    placeholderData: keepPreviousData,
    enabled,
  })
}

export function useIssueDocument() {
  const qc = useQueryClient()
  return useMutation({
    meta: { toast: (_data, v: IssuePayload) => (v.kind === 'letter' ? 'toasts.documents.letterCreated' : 'toasts.documents.issued') },
    mutationFn: (body: IssuePayload) => issueDocument(body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['documents', 'issued'] }),
  })
}

export function useCapabilities() {
  return useQuery({
    queryKey: ['documents', 'capabilities'],
    queryFn: ({ signal }) => getCapabilities(signal),
    staleTime: 5 * 60_000,
  })
}
