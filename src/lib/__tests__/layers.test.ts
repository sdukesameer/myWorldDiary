import { describe, expect, it } from 'vitest'
import { LAYERS, applyTier, cityLayers, countryLayers, legEndLayers, pinLayers, spotLayers, wishLayers } from '../layers'

/** Just the layer list of a map: bottom first, as MapLibre keeps it. */
function fakeMap() {
  const specs = [countryLayers, cityLayers, spotLayers, wishLayers, pinLayers, legEndLayers].flatMap((make) => [...make('dark')])
  const labels = specs.filter((s) => s.type === 'symbol').map((s) => s.id)
  const order = [...labels.filter((id) => id !== LAYERS.legEndLabel), 'basemap-label', LAYERS.legEndLabel]
  const opacity = new Map<string, unknown>()
  return {
    order,
    opacity,
    getLayer: (id: string) => specs.find((s) => s.id === id) as never,
    moveLayer(id: string, before?: string) {
      order.splice(order.indexOf(id), 1)
      order.splice(before ? order.indexOf(before) : order.length, 0, id)
      return this as never
    },
    setPaintProperty(id: string, property: string, value: unknown) {
      opacity.set(`${id} ${property}`, value)
      return this as never
    },
  }
}

describe('applyTier', () => {
  it('leaves the label order alone when nothing is filtered, so wishes keep theirs', () => {
    const map = fakeMap()
    const before = [...map.order]
    applyTier(map, null, 'dark')
    expect(map.order).toEqual(before)
  })

  it('lifts the names of the tier on show to the top, and puts them back after', () => {
    const map = fakeMap()
    const before = [...map.order]
    applyTier(map, 'cities', 'dark')
    expect(map.order.slice(-2)).toEqual([LAYERS.cityLabel, LAYERS.legEndLabel])
    expect(map.opacity.get(`${LAYERS.cityLabel} text-opacity`)).toBe(1)
    expect(map.opacity.get(`${LAYERS.countryLabel} text-opacity`)).toBe(0)
    applyTier(map, null, 'dark')
    expect(map.order).toEqual(before)
  })
})
