import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { buildGeo, buildIndex } from '@/lib/atlas'
import type { AtlasGeo, AtlasIndex } from '@/lib/atlas'

export const ATLAS_KEY = ['atlas'] as const

/**
 * The single fetch the app makes for its data.
 *
 * The payload is small enough (a lifetime of travel is a few hundred KB) that
 * pulling it once and deriving everything locally beats paginating: panning,
 * zooming and scrubbing the timeline then never touch the network.
 */
export function useAtlas() {
  const query = useQuery({ queryKey: ATLAS_KEY, queryFn: api.atlas })

  const index: AtlasIndex | null = useMemo(
    () => (query.data ? buildIndex(query.data) : null),
    [query.data],
  )

  const geo: AtlasGeo | null = useMemo(() => (index ? buildGeo(index) : null), [index])

  return { ...query, index, geo }
}
