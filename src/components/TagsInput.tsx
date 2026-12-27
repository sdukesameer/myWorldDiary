import { useState } from 'react'
import { parseTags } from '@/lib/tags'

/**
 * A comma-separated tag box you can actually type in.
 *
 * The obvious implementation — `value={tags.join(', ')}` with an `onChange` that
 * parses back to an array — is subtly broken, and was shipped that way on the
 * entries page. Every keystroke round-trips through
 * `split(/[,;|]/).map(trim).filter(Boolean)`, and that pipeline destroys exactly
 * the characters you need in order to start a new tag:
 *
 *   type ","  ->  the empty trailing token is filtered out, value unchanged
 *   type " "  ->  trimmed away, value unchanged
 *   type "e"  ->  lands on the END of the previous tag
 *
 * so "railway, station" + ", beach" came out as "railway, stationbeach". A second
 * tag could not be added by typing at all.
 *
 * The fix is to keep what you typed as its own state and only *report* the parsed
 * array upward. The draft text is the truth while the box has focus; the parsed
 * tags are the truth for everything else.
 */
export default function TagsInput({
  tags,
  onChange,
  ...rest
}: {
  tags: string[]
  onChange: (tags: string[]) => void
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'tags'>) {
  const canonical = tags.join(', ')
  const [text, setText] = useState(canonical)
  const [adopted, setAdopted] = useState(canonical)

  /**
   * Adopts a change that came from somewhere else — a save landing, or a bulk
   * action stamping this row — without ever fighting the user mid-word. If what
   * is in the box already means the same set of tags, the text is left exactly as
   * typed, trailing comma and all.
   */
  if (adopted !== canonical) {
    setAdopted(canonical)
    if (parseTags(text).join(', ') !== canonical) setText(canonical)
  }

  return (
    <input
      {...rest}
      value={text}
      onChange={(e) => {
        setText(e.target.value)
        onChange(parseTags(e.target.value))
      }}
    />
  )
}
