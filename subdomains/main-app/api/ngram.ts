// Relays Google Books Ngram, whose JSON address sends no CORS header, so the /words page cannot ask it directly.
// Vercel runs this file as the function /api/ngram; it imports nothing so it needs no bundling.

// The corpus ends in 2022, so a word's answer does not change: the edge and the phone both keep it for a year.
const YEAR = 'public, max-age=31536000, s-maxage=31536000'
const WORD = /^\p{L}+(?:[ '-]\p{L}+)*$/u

const answer = (status: number, body: unknown, cache: string) => Response.json(body, { status, headers: { 'cache-control': cache } })

export async function GET(request: Request): Promise<Response> {
  const word = (new URL(request.url).searchParams.get('word') ?? '').toLowerCase()
  // Commas and wildcards would ask Google for several series at once.
  if (word.length > 50 || !WORD.test(word)) return answer(400, { error: 'not a word' }, 'no-store')
  const url = new URL('https://books.google.com/ngrams/json')
  url.search = new URLSearchParams({ content: word, year_start: '1800', year_end: '2022', corpus: 'en', smoothing: '3' }).toString()
  try {
    const upstream = await fetch(url, { signal: AbortSignal.timeout(8000) })
    if (!upstream.ok) throw new Error('ngram ' + upstream.status)
    const series = (await upstream.json()) as { timeseries: number[] }[]
    return answer(200, { values: series[0]?.timeseries ?? [] }, YEAR)
  } catch {
    return answer(502, { error: 'usage unavailable' }, 'no-store')
  }
}
