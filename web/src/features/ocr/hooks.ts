import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  getExpenseLines, transferToExpenses, archiveOcrDocument, createOcrDocType, deleteOcrDocType, deleteOcrDocument, getOcrImage, getOcrSettings, listOcrByTrip, listOcrDocTypes, listOcrDocuments,
  listOcrGroups, reviewOcrDocument, saveOcrReview, saveOcrSettings, testOcrSettings, updateOcrDocType, updateOcrDocument, uploadOcrDocument, type OcrFilters,
} from './api'
import type { OcrDocType } from './types'

export const useOcrDocuments = (f: OcrFilters, enabled = true) =>
  useQuery({ queryKey: ['ocr', 'documents', f], queryFn: ({ signal }) => listOcrDocuments(f, signal), placeholderData: keepPreviousData, enabled })
export const useOcrByTrip = (f: OcrFilters & { pageSize: number }) =>
  useQuery({ queryKey: ['ocr', 'by-trip', f], queryFn: ({ signal }) => listOcrByTrip(f, signal), placeholderData: keepPreviousData })
export const useOcrGroups = (by: 'driver' | 'vehicle', archived: boolean, enabled = true) =>
  useQuery({ queryKey: ['ocr', 'groups', by, archived], queryFn: ({ signal }) => listOcrGroups(by, archived, signal), enabled })
export const useOcrSettings = () => useQuery({ queryKey: ['ocr', 'settings'], queryFn: ({ signal }) => getOcrSettings(signal) })
export const useOcrDocTypes = () => useQuery({ queryKey: ['ocr', 'doc-types'], queryFn: ({ signal }) => listOcrDocTypes(signal) })
export const useOcrImage = (id: number | null) => useQuery({ queryKey: ['ocr', 'image', id], queryFn: () => getOcrImage(id as number), enabled: id !== null, staleTime: 5 * 60_000, retry: false })

function useInvalidateOcr() {
  const qc = useQueryClient()
  return () => qc.invalidateQueries({ queryKey: ['ocr'] })
}
export function useUploadOcr() {
  const invalidate = useInvalidateOcr()
  return useMutation({ meta: { toast: 'toasts.ocr.uploaded' }, mutationFn: ({ file, name, docType }: { file: Blob; name: string; docType: OcrDocType }) => uploadOcrDocument(file, name, docType), onSuccess: invalidate })
}
export function useUpdateOcr() {
  const invalidate = useInvalidateOcr()
  return useMutation({ meta: { toast: 'toasts.ocr.saved' }, mutationFn: ({ id, body }: { id: number; body: Parameters<typeof updateOcrDocument>[1] }) => updateOcrDocument(id, body), onSuccess: invalidate })
}
export function useDeleteOcr() {
  const invalidate = useInvalidateOcr()
  return useMutation({ meta: { toast: 'toasts.ocr.deleted' }, mutationFn: deleteOcrDocument, onSuccess: invalidate })
}
export function useArchiveOcr() {
  const invalidate = useInvalidateOcr()
  return useMutation({ meta: { toast: (_d, v: { archived: boolean }) => (v.archived ? 'toasts.ocr.archived' : 'toasts.ocr.unarchived') }, mutationFn: ({ id, archived }: { id: number; archived: boolean }) => archiveOcrDocument(id, archived), onSuccess: invalidate })
}
export function useReviewOcr() {
  const invalidate = useInvalidateOcr()
  return useMutation({ meta: { toast: (_d, v: { reviewed: boolean }) => (v.reviewed ? 'toasts.ocr.reviewed' : 'toasts.ocr.unreviewed') }, mutationFn: ({ id, reviewed }: { id: number; reviewed: boolean }) => reviewOcrDocument(id, reviewed), onSuccess: invalidate })
}
export function useSaveOcrReview() {
  const invalidate = useInvalidateOcr()
  return useMutation({ meta: { toast: (_d, v: { done: boolean }) => (v.done ? 'toasts.ocr.reviewDone' : 'toasts.ocr.reviewSaved') }, mutationFn: ({ id, review, done }: { id: number; review: Parameters<typeof saveOcrReview>[1]; done: boolean }) => saveOcrReview(id, review, done), onSuccess: invalidate })
}
export function useSaveOcrSettings() {
  const invalidate = useInvalidateOcr()
  return useMutation({ meta: { toast: 'toasts.ocr.settingsSaved' }, mutationFn: saveOcrSettings, onSuccess: invalidate })
}
export const useTestOcrSettings = () => useMutation({ mutationFn: testOcrSettings })
export function useCreateOcrDocType() {
  const invalidate = useInvalidateOcr()
  return useMutation({ meta: { toast: 'toasts.ocr.typeCreated' }, mutationFn: createOcrDocType, onSuccess: invalidate })
}
export function useUpdateOcrDocType() {
  const invalidate = useInvalidateOcr()
  return useMutation({ meta: { toast: 'toasts.ocr.typeSaved' }, mutationFn: ({ id, body }: { id: number; body: Parameters<typeof updateOcrDocType>[1] }) => updateOcrDocType(id, body), onSuccess: invalidate })
}
export function useDeleteOcrDocType() {
  const invalidate = useInvalidateOcr()
  return useMutation({ meta: { toast: 'toasts.ocr.typeDeleted' }, mutationFn: deleteOcrDocType, onSuccess: invalidate })
}

export const useExpenseLines = (id: number) => useQuery({ queryKey: ['ocr', 'expense-lines', id], queryFn: ({ signal }) => getExpenseLines(id, signal) })
export function useTransferExpenses() {
  const qc = useQueryClient()
  const invalidate = () => qc.invalidateQueries() // новые расходы меняют и финансы, и прибыль рейса
  return useMutation({ mutationFn: ({ id, lines }: { id: number; lines: Parameters<typeof transferToExpenses>[1] }) => transferToExpenses(id, lines), onSuccess: invalidate })
}
