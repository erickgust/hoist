import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import {
  Config,
  Context,
  Effect,
  Formatter,
  Layer,
  Redacted,
  Schema,
} from 'effect'

export class SupabaseError extends Schema.TaggedError<SupabaseError>()(
  'SupabaseError',
  { operation: Schema.String, cause: Schema.Defect() },
) {
  override get message() {
    return `Could not ${this.operation}: ${Formatter.formatJson(this.cause)}`
  }
}

export class Supabase extends Context.Service<Supabase, SupabaseClient>()(
  'hoist/lib/Supabase',
) {
  static readonly layer = Layer.effect(
    Supabase,
    Effect.gen(function* () {
      const url = yield* Config.String('NEXT_PUBLIC_SUPABASE_URL')
      const secretKey = yield* Config.Redacted('SUPABASE_SECRET_KEY')

      return createClient(url, Redacted.value(secretKey))
    }),
  )
}

type Reply = { data: unknown; error: unknown }
type SuccessData<R extends Reply> = Extract<R, { error: null }>['data']

export const request = Effect.fn('supabase.request')(function* <
  R extends Reply,
>(operation: string, send: (client: SupabaseClient) => PromiseLike<R>) {
  const client = yield* Supabase
  const { data, error } = yield* Effect.tryPromise({
    try: () => send(client),
    catch: (cause) => new SupabaseError({ operation, cause }),
  })

  if (error) return yield* new SupabaseError({ operation, cause: error })

  return data as SuccessData<R>
})
