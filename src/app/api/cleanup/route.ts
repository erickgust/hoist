import { runtime } from '@/lib/runtime'
import { request } from '@/lib/supabase'
import { RETENTION_DAYS } from '@/lib/upload'
import { Config, DateTime, Effect, Option, Redacted, Schema } from 'effect'
import { NextRequest } from 'next/server'

class Unauthorized extends Schema.TaggedError<Unauthorized>()(
  'Unauthorized',
  {},
) {}

const authorize = Effect.fn('authorize')(function* (req: NextRequest) {
  const secret = yield* Config.option(Config.Redacted('CRON_SECRET'))

  if (
    Option.isNone(secret) ||
    req.headers.get('authorization') !==
      `Bearer ${Redacted.value(secret.value)}`
  ) {
    return yield* new Unauthorized()
  }
})

const deleteExpiredImages = Effect.fn('deleteExpiredImages')(function* () {
  const cutoff = DateTime.subtract(yield* DateTime.now, {
    days: RETENTION_DAYS,
  })

  const rows = yield* request('select expired images', (client) =>
    client
      .from('images')
      .select('id, url')
      .lt('created_at', DateTime.formatIso(cutoff))
      .limit(1000),
  )

  if (rows.length === 0) return 0

  yield* request('remove expired files', (client) =>
    client.storage
      .from('images')
      .remove(rows.map((row) => row.url.split('/object/public/images/')[1])),
  )

  yield* request('delete expired rows', (client) =>
    client
      .from('images')
      .delete()
      .in(
        'id',
        rows.map((row) => row.id),
      ),
  )

  return rows.length
})

export async function GET(req: NextRequest) {
  return authorize(req).pipe(
    Effect.andThen(deleteExpiredImages()),
    Effect.map((deleted) => Response.json({ deleted })),
    Effect.catchTag('Unauthorized', () =>
      Effect.succeed(Response.json({ error: 'Unauthorized' }, { status: 401 })),
    ),
    Effect.catchCause((cause) =>
      Effect.logError('Cleanup failed', cause).pipe(
        Effect.as(Response.json({ error: 'Cleanup failed' }, { status: 500 })),
      ),
    ),
    runtime.runPromise,
  )
}
