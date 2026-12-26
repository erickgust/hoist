import { fakeSupabase } from './fakeSupabase'
import { describe, expect, test } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import FullImagePage, { generateMetadata } from '@/app/[id]/page'

function props(id: string) {
  return { params: Promise.resolve({ id }) }
}

describe('/[id]', () => {
  test('shows the image behind the link', async () => {
    fakeSupabase.seed({ publicId: 'other' })
    fakeSupabase.seed({ publicId: 'abc12345' })

    const html = renderToStaticMarkup(await FullImagePage(props('abc12345')))

    expect(html).toContain(
      encodeURIComponent(fakeSupabase.publicUrl('public/abc12345.png')),
    )
  })

  test('is not found for an unknown link', async () => {
    fakeSupabase.seed({ publicId: 'other' })

    await expect(FullImagePage(props('missing'))).rejects.toMatchObject({
      digest: 'NEXT_HTTP_ERROR_FALLBACK;404',
    })
  })

  test('surfaces a database failure instead of a 404', async () => {
    fakeSupabase.fail('images.select')

    await expect(FullImagePage(props('abc12345'))).rejects.toMatchObject({
      message: 'db is down',
    })
  })

  test('previews the image when the link is shared', async () => {
    fakeSupabase.seed({ publicId: 'abc12345' })
    const url = fakeSupabase.publicUrl('public/abc12345.png')

    expect(await generateMetadata(props('abc12345'))).toEqual({
      robots: { index: false },
      openGraph: { images: [url] },
      twitter: { card: 'summary_large_image', images: [url] },
    })
  })

  test('has no preview for an unknown link', async () => {
    expect(await generateMetadata(props('missing'))).toEqual({
      robots: { index: false },
    })
  })
})
