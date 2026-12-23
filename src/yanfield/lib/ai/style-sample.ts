// Analyze rhythm locally. Only aggregate measurements go into the editable guide.
export function styleSample(sample: string) {
  const blocks = sample.trim().split(/\n+/).map(line => line.trim()).filter(Boolean)
  const units = (text: string) => text.match(/\p{Script=Han}|[\p{Script=Latin}\p{N}]+|[\p{L}]/gu)?.length ?? 0
  const sentences = blocks.flatMap(line => line.split(/[。！？.!?]+/)).map(units).filter(Boolean)
  if (!sentences.length) return null
  const size = sentences.reduce((sum, n) => sum + n, 0)
  const quoted = [...sample.matchAll(/“([^”]+)”|「([^」]+)」|"([^"\n]+)"/g)]
    .reduce((sum, match) => sum + units(match[0]), 0)
  return {
    sentence: Math.round(size / sentences.length),
    paragraph: Math.round(size / blocks.length),
    short: Math.round(100 * sentences.filter(n => n <= 8).length / sentences.length),
    dialogue: Math.min(100, Math.round(100 * quoted / size)),
    questions: Math.min(100, Math.round(100 * (sample.match(/[?？]+/g)?.length ?? 0) / sentences.length)),
  }
}
