import { inspect } from 'node:util'
import { fakeSupabase } from './fakeSupabase'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { GET } from '@/app/api/cleanup/route'

const DAY = 86_400_000

function daysAgo(days: number) {
  return new Date(Date.now() - days * DAY)
}

function cleanup(authorization?: string) {
  return GET(
    new NextRequest('https://hoist.test/api/cleanup', {
      headers: authorization ? { authorization } : {},
    }),
  )
}

async function expectCleanupFailed(response: Response) {
  expect(response.status).toBe(500)
  expect(await response.json()).toEqual({ error: 'Cleanup failed' })
  expect(logged).toHaveBeenCalled()
}

const logged = vi.spyOn(console, 'error')

beforeEach(() => {
  process.env.CRON_SECRET = 'cron-secret'
  logged.mockReset().mockImplementation(() => {})
})

describe('GET /api/cleanup', () => {
  test.each([
    ['no authorization header', undefined],
    ['the wrong secret', 'Bearer nope'],
    ['the secret without a scheme', 'cron-secret'],
  ])('rejects %s', async (_case, authorization) => {
    fakeSupabase.seed({ publicId: 'expired', createdAt: daysAgo(31) })

    const response = await cleanup(authorization)

    expect(response.status).toBe(401)
    expect(await response.json()).toEqual({ error: 'Unauthorized' })
    expect(fakeSupabase.calls).toEqual([])
  })

  test.each([
    ['unset', undefined, 'Bearer undefined'],
    ['empty', '', 'Bearer '],
  ])(
    'rejects everyone when CRON_SECRET is %s',
    async (_case, secret, authorization) => {
      if (secret === undefined) delete process.env.CRON_SECRET
      else process.env.CRON_SECRET = secret

      const response = await cleanup(authorization)

      expect(response.status).toBe(401)
      expect(await response.json()).toEqual({ error: 'Unauthorized' })
      expect(fakeSupabase.calls).toEqual([])
    },
  )

  test('deletes images older than 30 days and keeps the rest', async () => {
    fakeSupabase.seed({ publicId: 'older', createdAt: daysAgo(90) })
    fakeSupabase.seed({ publicId: 'expired', createdAt: daysAgo(30.01) })
    fakeSupabase.seed({ publicId: 'recent', createdAt: daysAgo(29.99) })

    const response = await cleanup('Bearer cron-secret')

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ deleted: 2 })
    expect(fakeSupabase.rows().map((row) => row.public_id)).toEqual(['recent'])
    expect([...fakeSupabase.files.keys()]).toEqual(['public/recent.png'])
  })

  test('deletes nothing when no image has expired', async () => {
    fakeSupabase.seed({ publicId: 'recent' })

    const response = await cleanup('Bearer cron-secret')

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ deleted: 0 })
    expect(fakeSupabase.calls).toEqual(['images.select'])
  })

  test('reports a failure to list expired images', async () => {
    fakeSupabase.fail('images.select')

    await expectCleanupFailed(await cleanup('Bearer cron-secret'))
    expect(fakeSupabase.calls).toEqual(['images.select'])
  })

  test('logs the database error code when a query fails', async () => {
    fakeSupabase.fail('images.select')

    await cleanup('Bearer cron-secret')

    expect(inspect(logged.mock.calls, { depth: null })).toContain('XX000')
  })

  test('keeps the rows for the next run when files cannot be removed', async () => {
    fakeSupabase.seed({ publicId: 'expired', createdAt: daysAgo(31) })
    fakeSupabase.fail('storage.remove')

    await expectCleanupFailed(await cleanup('Bearer cron-secret'))
    expect(fakeSupabase.calls).toEqual(['images.select', 'storage.remove'])
    expect(fakeSupabase.rows()).toHaveLength(1)
  })

  test('reports a failure to delete the rows', async () => {
    fakeSupabase.seed({ publicId: 'expired', createdAt: daysAgo(31) })
    fakeSupabase.fail('images.delete')

    await expectCleanupFailed(await cleanup('Bearer cron-secret'))
  })
})
