import { inspect } from 'node:util'
import { fakeSupabase } from './fakeSupabase'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { POST } from '@/app/api/upload/route'

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]
const GIF = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61]
const WEBP = [0x52, 0x49, 0x46, 0x46, 0x00, 0x00]

const FOUR_MB = 4_194_304

function imageFile(bytes: number[], { type = 'image/png', size = 0 } = {}) {
  const content = new Uint8Array(Math.max(bytes.length, size))
  content.set(bytes)
  return new File([content], 'photo', { type })
}

function post(body: BodyInit) {
  return POST(
    new NextRequest('https://hoist.test/api/upload', { method: 'POST', body }),
  )
}

function upload(file: File | string) {
  const form = new FormData()
  form.append('file', file)
  return post(form)
}

async function expectError(response: Response, status: number, error: string) {
  expect(response.status).toBe(status)
  expect(await response.json()).toEqual({ error })
}

const logged = vi.spyOn(console, 'error')

beforeEach(() => {
  logged.mockReset().mockImplementation(() => {})
})

describe('POST /api/upload', () => {
  test('stores the image and returns its public url and short link', async () => {
    const response = await upload(imageFile(PNG))
    const { url, shortUrl } = await response.json()

    expect(response.status).toBe(200)
    expect(shortUrl).toMatch(/^https:\/\/hoist\.test\/[\w-]{8}$/)

    const [[path, stored]] = [...fakeSupabase.files]
    expect(path).toMatch(/^public\/[\w-]{21}\.png$/)
    expect(stored.includes(Buffer.from(PNG))).toBe(true)
    expect(url).toBe(fakeSupabase.publicUrl(path))
    expect(fakeSupabase.rows()).toMatchObject([
      { public_id: shortUrl.split('/').at(-1), url },
    ])
    expect(logged).not.toHaveBeenCalled()
  })

  test.each([
    ['png', PNG],
    ['jpeg', JPEG],
    ['gif', GIF],
  ])('names a %s by its bytes, not its claimed type', async (ext, bytes) => {
    const response = await upload(imageFile(bytes, { type: 'text/html' }))

    expect(response.status).toBe(200)
    expect([...fakeSupabase.files.keys()][0]).toMatch(new RegExp(`\\.${ext}$`))
  })

  test.each([
    ['image/png', PNG],
    ['image/jpeg', JPEG],
    ['image/gif', GIF],
  ])('stores it as %s, not as the claimed type', async (type, bytes) => {
    await upload(imageFile(bytes, { type: 'text/html' }))

    const [stored] = [...fakeSupabase.files.values()]
    expect(stored.toString('latin1').match(/content-type: (.*)\r/i)?.[1]).toBe(
      type,
    )
  })

  test('accepts an image of exactly 4 MB', async () => {
    const response = await upload(imageFile(PNG, { size: FOUR_MB }))

    expect(response.status).toBe(200)
  })

  test('rejects an image over 4 MB', async () => {
    const response = await upload(imageFile(PNG, { size: FOUR_MB + 1 }))

    await expectError(response, 400, 'Choose an image under 4 MB')
    expect(fakeSupabase.calls).toEqual([])
  })

  test('rejects a form without a file', async () => {
    const form = new FormData()
    form.append('other', 'value')

    await expectError(await post(form), 400, 'Choose an image to upload')
    expect(fakeSupabase.calls).toEqual([])
  })

  test('rejects a text value sent as the file', async () => {
    const response = await upload('not a file')

    await expectError(response, 400, 'Choose an image to upload')
  })

  test.each([
    ['another format claiming to be a png', WEBP],
    ['a file shorter than its signature', JPEG.slice(0, 2)],
    ['an empty file', []],
  ])('rejects %s', async (_case, bytes) => {
    const response = await upload(imageFile(bytes))

    await expectError(response, 400, 'Choose a JPG, PNG or GIF image')
    expect(fakeSupabase.calls).toEqual([])
  })

  test('reports a body that is not form data', async () => {
    const response = await post('plain text')

    await expectError(response, 500, 'Unable to upload. Try again.')
    expect(logged).toHaveBeenCalled()
  })

  test('reports a storage failure without creating a link', async () => {
    fakeSupabase.fail('storage.upload')

    const response = await upload(imageFile(PNG))

    await expectError(response, 500, 'Unable to upload. Try again.')
    expect(fakeSupabase.calls).toEqual(['storage.upload'])
    expect(logged).toHaveBeenCalled()
  })

  test('removes the stored file when the link cannot be saved', async () => {
    fakeSupabase.fail('images.insert')

    const response = await upload(imageFile(PNG))

    await expectError(response, 500, 'Unable to upload. Try again.')
    expect(fakeSupabase.calls).toEqual([
      'storage.upload',
      'images.insert',
      'storage.remove',
    ])
    expect(fakeSupabase.files.size).toBe(0)
    expect(logged).toHaveBeenCalled()
  })

  test('logs the database error code when the link cannot be saved', async () => {
    fakeSupabase.fail('images.insert')

    await upload(imageFile(PNG))

    expect(inspect(logged.mock.calls, { depth: null })).toContain('XX000')
  })

  test('still reports the failure when removing the file also fails', async () => {
    fakeSupabase.fail('images.insert')
    fakeSupabase.fail('storage.remove')

    const response = await upload(imageFile(PNG))

    await expectError(response, 500, 'Unable to upload. Try again.')
  })
})
