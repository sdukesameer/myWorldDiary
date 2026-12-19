import { describe, expect, it } from 'vitest'
import { sharedPlace } from '../share'

describe('sharedPlace', () => {
  it('reads a Google Maps place link with its coordinates', () => {
    expect(
      sharedPlace({ url: 'https://www.google.com/maps/place/Jantar+Mantar/@28.6271,77.2166,17z/data=x' }),
    ).toEqual({ query: 'Jantar Mantar', coordinate: { lat: 28.6271, lng: 77.2166 } })
  })

  it('uses the name next to a short link it cannot expand', () => {
    expect(sharedPlace({ text: 'Hawa Mahal\nhttps://maps.app.goo.gl/AbC123' })).toEqual({ query: 'Hawa Mahal' })
  })

  it('reads Apple Maps', () => {
    expect(sharedPlace({ url: 'https://maps.apple.com/?q=Gateway%20of%20India&ll=18.922,72.8347' })).toEqual({
      query: 'Gateway of India',
      coordinate: { lat: 18.922, lng: 72.8347 },
    })
  })

  it('turns a bare coordinate query into a coordinate', () => {
    expect(sharedPlace({ url: 'https://maps.google.com/?q=48.8584,2.2945' })).toEqual({
      query: '',
      coordinate: { lat: 48.8584, lng: 2.2945 },
    })
  })

  it('ignores impossible coordinates', () => {
    expect(sharedPlace({ title: 'x', url: 'https://maps.google.com/?q=948.8,2.2' })).toEqual({ query: 'x' })
  })

  it('falls back to the title, and returns null for nothing', () => {
    expect(sharedPlace({ title: '  Eiffel   Tower ' })).toEqual({ query: 'Eiffel Tower' })
    expect(sharedPlace({})).toBeNull()
  })

  it('survives a malformed escape instead of crashing the app', () => {
    expect(sharedPlace({ url: 'https://a/maps/place/%E0' })).toEqual({ query: '%E0' })
  })

  it('caps the query length', () => {
    expect(sharedPlace({ text: 'a'.repeat(500) })!.query).toHaveLength(120)
  })
})
