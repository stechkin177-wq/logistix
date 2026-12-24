import { ApiError } from '../../shared/api/errors'

export function loginErrorKey(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'network_error') return 'errors.network'
    if (error.status === 401) return 'auth.invalidCredentials'
    if (error.status === 429) return 'errors.tooMany'
    if (error.status >= 500) return 'errors.server'
    if (error.status === 403) return 'auth.noCompany'
  }
  return 'errors.unknown'
}
