export async function evaluationKey(key) {
  if (!key) {
    if (!process.stdin.isTTY) throw Error("Set DEEPSEEK_API_KEY or use a TTY")
    process.stdin.setRawMode(true)
    console.log("Enter DeepSeek API key (hidden), then press Enter.")
    key = ""
    try {
      for await (const buf of process.stdin.iterator({ destroyOnReturn: false })) {
        key += buf.toString()
        if (/[\r\n\x03]/.test(key)) break
      }
    } finally {
      process.stdin.setRawMode(false)
      process.stdin.pause()
    }
  }
  if (!key.trim() || key.includes("\x03")) throw Error("Cancelled")
  return key.trim()
}
