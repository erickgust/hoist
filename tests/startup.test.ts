import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

beforeEach(() => {
  vi.resetModules()
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe.each(['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SECRET_KEY'])(
  'starting without %s',
  (variable) => {
    test.each([
      ['upload', () => import('@/app/api/upload/route')],
      ['cleanup', () => import('@/app/api/cleanup/route')],
      ['image page', () => import('@/app/[id]/page')],
    ])('fails to load the %s', async (_name, load) => {
      vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:1')
      vi.stubEnv('SUPABASE_SECRET_KEY', 'test-secret-key')
      vi.stubEnv(variable, undefined)

      await expect(load()).rejects.toThrow(variable)
    })
  },
)
