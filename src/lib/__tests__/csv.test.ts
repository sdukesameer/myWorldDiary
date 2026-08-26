import { describe, expect, it } from 'vitest'
import { dateFromParts, looksLikeHeader, mapColumns, parseCsv, parseFuzzyDate } from '../csv'

describe('parseCsv', () => {
  it('reads a simple comma sheet', () => {
    expect(parseCsv('a,b\n1,2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ])
  })

  it('strips a UTF-8 BOM so the first header still matches', () => {
    const rows = parseCsv('﻿Place,Date\nAgra,2026')
    expect(rows[0]![0]).toBe('Place')
  })

  it('handles CRLF line endings', () => {
    expect(parseCsv('a,b\r\n1,2\r\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ])
  })

  it('keeps delimiters inside quotes', () => {
    expect(parseCsv('name,note\n"Delhi, India","a, b"')).toEqual([
      ['name', 'note'],
      ['Delhi, India', 'a, b'],
    ])
  })

  it('unescapes doubled quotes', () => {
    expect(parseCsv('note\n"he said ""hi"""')).toEqual([['note'], ['he said "hi"']])
  })

  it('keeps newlines inside a quoted field', () => {
    const rows = parseCsv('note\n"line one\nline two"')
    expect(rows).toHaveLength(2)
    expect(rows[1]![0]).toBe('line one\nline two')
  })

  it('detects semicolons', () => {
    expect(parseCsv('a;b\n1;2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ])
  })

  it('detects tabs', () => {
    expect(parseCsv('a\tb\n1\t2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ])
  })

  it('does not pick a delimiter that only appears inside quotes', () => {
    // The semicolons are all inside quoted text; comma is the real delimiter.
    const rows = parseCsv('name,note\n"A","x; y; z"')
    expect(rows[1]).toEqual(['A', 'x; y; z'])
  })

  it('drops a trailing newline instead of emitting a blank record', () => {
    expect(parseCsv('a,b\n1,2\n')).toHaveLength(2)
  })

  it('drops entirely blank rows', () => {
    expect(parseCsv('a,b\n1,2\n,,\n3,4')).toEqual([
      ['a', 'b'],
      ['1', '2'],
      ['3', '4'],
    ])
  })

  it('returns nothing for empty input', () => {
    expect(parseCsv('')).toEqual([])
    expect(parseCsv('\n\n')).toEqual([])
  })
})

describe('mapColumns', () => {
  it('finds the canonical names', () => {
    const m = mapColumns(['Place', 'Date', 'City', 'Country', 'Tags'])
    expect(m.name).toBe(0)
    expect(m.date).toBe(1)
    expect(m.city).toBe(2)
  })

  it('accepts the documented synonyms', () => {
    expect(mapColumns(['Location']).name).toBe(0)
    expect(mapColumns(['Destination']).name).toBe(0)
  })

  it('is case- and space-insensitive', () => {
    expect(mapColumns(['  PLACE  ']).name).toBe(0)
  })
})

describe('looksLikeHeader', () => {
  it('recognises a header row', () => {
    expect(looksLikeHeader(['Place', 'Date'])).toBe(true)
  })

  it('does not mistake data for a header', () => {
    expect(looksLikeHeader(['Agra Fort', '2026-03-27'])).toBe(false)
  })
})

describe('parseFuzzyDate', () => {
  it('reads ISO days', () => {
    expect(parseFuzzyDate('2026-03-14')).toEqual({ visitedOn: '2026-03-14', precision: 'day' })
  })

  it('reads an ISO month as a month', () => {
    expect(parseFuzzyDate('2019-03')).toEqual({ visitedOn: '2019-03-01', precision: 'month' })
  })

  it('reads a bare year as a year', () => {
    expect(parseFuzzyDate('1998')).toEqual({ visitedOn: '1998-01-01', precision: 'year' })
  })

  it('reads slash dates day-first', () => {
    expect(parseFuzzyDate('14/03/2019')).toEqual({ visitedOn: '2019-03-14', precision: 'day' })
    // The ambiguous one: 3rd of April, not 4th of March.
    expect(parseFuzzyDate('03/04/2019')).toEqual({ visitedOn: '2019-04-03', precision: 'day' })
  })

  it('reads month/year with a four-digit year', () => {
    expect(parseFuzzyDate('03/2019')).toEqual({ visitedOn: '2019-03-01', precision: 'month' })
  })

  it('expands two-digit years the way a spreadsheet does', () => {
    expect(parseFuzzyDate('14/03/24')?.visitedOn).toBe('2024-03-14')
    expect(parseFuzzyDate('14/03/99')?.visitedOn).toBe('1999-03-14')
  })

  it('reads named months in either order', () => {
    expect(parseFuzzyDate('March 2019')).toEqual({ visitedOn: '2019-03-01', precision: 'month' })
    expect(parseFuzzyDate('14 March 2019')).toEqual({ visitedOn: '2019-03-14', precision: 'day' })
    expect(parseFuzzyDate('Mar 14, 2019')).toEqual({ visitedOn: '2019-03-14', precision: 'day' })
    expect(parseFuzzyDate('Mar-2019')).toEqual({ visitedOn: '2019-03-01', precision: 'month' })
  })

  it('tolerates ordinal suffixes', () => {
    expect(parseFuzzyDate('14th March 2019')?.visitedOn).toBe('2019-03-14')
  })

  it('rejects impossible dates rather than rolling them over', () => {
    expect(parseFuzzyDate('31/02/2019')).toBeNull()
    expect(parseFuzzyDate('2019-13-01')).toBeNull()
    expect(parseFuzzyDate('32/01/2019')).toBeNull()
  })

  it('accepts a real leap day and rejects a fake one', () => {
    expect(parseFuzzyDate('29/02/2024')?.visitedOn).toBe('2024-02-29')
    expect(parseFuzzyDate('29/02/2023')).toBeNull()
  })

  it('returns null for junk', () => {
    for (const junk of ['', '   ', 'sometime', 'last summer', 'n/a', '—']) {
      expect(parseFuzzyDate(junk)).toBeNull()
    }
  })
})

describe('dateFromParts', () => {
  it('uses only what was filled in', () => {
    expect(dateFromParts('2019', '', '')).toEqual({ visitedOn: '2019-01-01', precision: 'year' })
    expect(dateFromParts('2019', 'March', '')).toEqual({
      visitedOn: '2019-03-01',
      precision: 'month',
    })
    expect(dateFromParts('2019', '3', '14')).toEqual({ visitedOn: '2019-03-14', precision: 'day' })
  })

  it('needs a usable year', () => {
    expect(dateFromParts('', '3', '14')).toBeNull()
    expect(dateFromParts('99', '3', '14')).toBeNull()
  })

  it('rejects an out-of-range day instead of silently shifting the month', () => {
    expect(dateFromParts('2019', '2', '31')).toBeNull()
  })
})
