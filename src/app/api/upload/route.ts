import { runtime } from '@/lib/runtime'
import { request, Supabase } from '@/lib/supabase'
import { MAX_FILE_SIZE } from '@/lib/upload'
import { Effect, Schema } from 'effect'
import { nanoid } from 'nanoid'
import { NextRequest } from 'next/server'

const SIGNATURES = [
  { type: 'image/png', ext: 'png', bytes: [0x89, 0x50, 0x4e, 0x47] },
  { type: 'image/jpeg', ext: 'jpeg', bytes: [0xff, 0xd8, 0xff] },
  { type: 'image/gif', ext: 'gif', bytes: [0x47, 0x49, 0x46, 0x38] },
]

class InvalidUpload extends Schema.TaggedError<InvalidUpload>()(
  'InvalidUpload',
  { message: Schema.String },
) {}

const readImage = Effect.fn('readImage')(function* (req: NextRequest) {
  const formData = yield* Effect.tryPromise(() => req.formData())
  const file = formData.get('file')

  if (!(file instanceof File)) {
    return yield* new InvalidUpload({ message: 'Choose an image to upload' })
  }

  if (file.size > MAX_FILE_SIZE) {
    return yield* new InvalidUpload({ message: 'Choose an image under 4 MB' })
  }

  const header = new Uint8Array(
    yield* Effect.tryPromise(() => file.slice(0, 4).arrayBuffer()),
  )
  const format = SIGNATURES.find((signature) =>
    signature.bytes.every((byte, i) => header[i] === byte),
  )

  if (!format) {
    return yield* new InvalidUpload({
      message: 'Choose a JPG, PNG or GIF image',
    })
  }

  return { file, format }
})

const storeImage = Effect.fn('storeImage')(function* ({
  file,
  format,
}: Effect.Success<ReturnType<typeof readImage>>) {
  const { path } = yield* request('upload file', (client) =>
    client.storage
      .from('images')
      .upload(
        `public/${nanoid()}.${format.ext}`,
        file.slice(0, file.size, format.type),
        { upsert: false },
      ),
  )

  const supabase = yield* Supabase
  const { publicUrl } = supabase.storage.from('images').getPublicUrl(path).data
  const id = nanoid(8)

  yield* request('save link', (client) =>
    client.from('images').insert({ public_id: id, url: publicUrl }),
  ).pipe(
    Effect.onError(() =>
      request('remove unlinked file', (client) =>
        client.storage.from('images').remove([path]),
      ).pipe(Effect.ignore),
    ),
  )

  return { id, url: publicUrl }
})

export async function POST(req: NextRequest) {
  return readImage(req).pipe(
    Effect.flatMap(storeImage),
    Effect.map(({ id, url }) =>
      Response.json({
        url,
        shortUrl: new URL(id, req.nextUrl.origin).toString(),
      }),
    ),
    Effect.catchTag('InvalidUpload', ({ message }) =>
      Effect.succeed(Response.json({ error: message }, { status: 400 })),
    ),
    Effect.catchCause((cause) =>
      Effect.logError('Upload failed', cause).pipe(
        Effect.as(
          Response.json(
            { error: 'Unable to upload. Try again.' },
            { status: 500 },
          ),
        ),
      ),
    ),
    runtime.runPromise,
  )
}
