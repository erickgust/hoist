import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { buffer } from 'node:stream/consumers'
import { beforeEach } from 'vitest'

type Row = { id: number; public_id: string; url: string; created_at: string }

type Operation =
  | 'storage.upload'
  | 'storage.remove'
  | 'images.select'
  | 'images.insert'
  | 'images.delete'

const OBJECT_PATH = '/storage/v1/object/images'
const TABLE_PATH = '/rest/v1/images'

const files = new Map<string, Buffer>()
const calls: Operation[] = []
const failing = new Set<Operation>()
let rows: Row[] = []

function matches(row: Row, params: URLSearchParams) {
  const publicId = params.get('public_id')
  const createdAt = params.get('created_at')
  const id = params.get('id')

  return (
    (!publicId || publicId === `eq.${row.public_id}`) &&
    (!createdAt ||
      Date.parse(row.created_at) < Date.parse(createdAt.slice('lt.'.length))) &&
    (!id || id.slice('in.('.length, -1).split(',').includes(String(row.id)))
  )
}

const operations: Record<
  Operation,
  (req: Request, url: URL) => Promise<Response>
> = {
  'storage.upload': async (req, url) => {
    const path = url.pathname.slice(OBJECT_PATH.length + 1)
    files.set(path, Buffer.from(await req.arrayBuffer()))
    return Response.json({ Key: `images/${path}`, Id: crypto.randomUUID() })
  },
  'storage.remove': async (req) => {
    const { prefixes } = (await req.json()) as { prefixes: string[] }
    const removed = prefixes.filter((path) => files.delete(path))
    return Response.json(removed.map((name) => ({ name })))
  },
  'images.select': async (_req, url) => {
    const columns = url.searchParams.get('select')!.split(',')
    const limit = Number(url.searchParams.get('limit') ?? Infinity)
    const selected = rows
      .filter((row) => matches(row, url.searchParams))
      .slice(0, limit)
      .map((row) =>
        Object.fromEntries(
          columns.map((column) => [column, row[column as keyof Row]]),
        ),
      )
    return Response.json(selected)
  },
  'images.insert': async (req) => {
    const values = (await req.json()) as Pick<Row, 'public_id' | 'url'>
    rows.push({
      id: rows.length + 1,
      created_at: new Date().toISOString(),
      ...values,
    })
    return new Response(null, { status: 201 })
  },
  'images.delete': async (_req, url) => {
    rows = rows.filter((row) => !matches(row, url.searchParams))
    return new Response(null, { status: 204 })
  },
}

function resolveOperation(method: string, pathname: string): Operation {
  if (method === 'POST' && pathname.startsWith(`${OBJECT_PATH}/`)) {
    return 'storage.upload'
  }
  if (method === 'DELETE' && pathname === OBJECT_PATH) return 'storage.remove'
  if (method === 'GET' && pathname === TABLE_PATH) return 'images.select'
  if (method === 'POST' && pathname === TABLE_PATH) return 'images.insert'
  if (method === 'DELETE' && pathname === TABLE_PATH) return 'images.delete'
  throw new Error(`Unexpected Supabase request: ${method} ${pathname}`)
}

function failure(operation: Operation) {
  const body = operation.startsWith('storage.')
    ? { statusCode: '500', error: 'Internal', message: 'storage is down' }
    : { code: 'XX000', message: 'db is down', details: null, hint: null }
  return Response.json(body, { status: 500 })
}

async function handle(req: Request) {
  const url = new URL(req.url)
  const operation = resolveOperation(req.method, url.pathname)
  calls.push(operation)
  return failing.has(operation)
    ? failure(operation)
    : operations[operation](req, url)
}

const server = createServer(async (incoming, outgoing) => {
  const body = await buffer(incoming)
  const response = await handle(
    new Request(new URL(incoming.url!, origin), {
      method: incoming.method,
      body: body.length > 0 ? new Uint8Array(body) : undefined,
    }),
  )
  outgoing.writeHead(response.status, Object.fromEntries(response.headers))
  outgoing.end(Buffer.from(await response.arrayBuffer()))
})
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
server.unref()

const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

process.env.NEXT_PUBLIC_SUPABASE_URL = origin
process.env.SUPABASE_SECRET_KEY = 'test-secret-key'

beforeEach(() => {
  files.clear()
  failing.clear()
  calls.length = 0
  rows = []
})

export const fakeSupabase = {
  files,
  calls,
  publicUrl: (path: string) =>
    `${origin}/storage/v1/object/public/images/${path}`,
  rows: () => rows,
  fail: (operation: Operation) => failing.add(operation),
  seed(image: { publicId: string; createdAt?: Date }) {
    const path = `public/${image.publicId}.png`
    files.set(path, Buffer.from('image'))
    rows.push({
      id: rows.length + 1,
      public_id: image.publicId,
      url: fakeSupabase.publicUrl(path),
      created_at: (image.createdAt ?? new Date()).toISOString(),
    })
  },
}
