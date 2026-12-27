import { describe, expect, it } from 'vitest'
import { ValidationError, parsePlaceInput } from '../validate.ts'

const place = (photoUrl: string | null) => ({ name: 'Hawa Mahal', lat: 26.9239, lng: 75.8267, photoUrl })

describe('place photo URLs', () => {
  it('accepts every form the app itself stores, uploads included', () => {
    for (const url of [
      'https://upload.wikimedia.org/a.jpg',
      '/photos/mine.jpg',
      '/api/photo/file?key=plc_1%2Fimg_1.jpg',
    ]) {
      expect(parsePlaceInput(place(url)).photoUrl).toBe(url)
    }
  })

  it('refuses anything that could run code or downgrade the page', () => {
    for (const url of ['javascript:alert(1)', 'data:image/png;base64,AA', 'http://a.com/b.jpg', '/api/export']) {
      expect(() => parsePlaceInput(place(url))).toThrow(ValidationError)
    }
  })
})
