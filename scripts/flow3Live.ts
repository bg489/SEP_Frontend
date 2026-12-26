import { open, readdir, type FileHandle } from 'node:fs/promises'
import { join } from 'node:path'

const maxPage = 1024 * 1024

async function read(file: FileHandle, position: number, length: number) {
  const buffer = Buffer.allocUnsafe(length)
  const { bytesRead } = await file.read(buffer, 0, length, position)
  return buffer.subarray(0, bytesRead)
}

// The recorder flushes each newline. Cursors are byte offsets, even when a
// multibyte character is split across writes. Never consume an unfinished line.
export async function readLive(directory: string, runId: string, after: number) {
  const empty = { records: [], next: 0 }
  try {
    const files = await readdir(directory, { withFileTypes: true })
    for (const entry of files) {
      // The recorder uses only eight digits in the filename. Confirm the full
      // identity on the same open handle before serving any part of the file.
      if (!entry.isFile() || !entry.name.endsWith(`_${runId.slice(0, 8)}.jsonl`)) continue
      const file = await open(join(directory, entry.name), 'r')
      try {
        const { size } = await file.stat()
        let first = await read(file, 0, Math.min(size, after ? 8192 : maxPage))
        if (!first.includes(10) && size > first.length) first = await read(file, 0, Math.min(size, maxPage))
        const newline = first.indexOf(10)
        if (newline < 0) continue
        const header = JSON.parse(first.toString('utf8', 0, newline))
        if (header?.kind !== 'header' || header.format !== 'asx.telemetry/1' || header.run_id !== runId) continue
        if (after > size) return empty
        const page = after ? await read(file, after, Math.min(size - after, maxPage)) : first
        const consumed = page.lastIndexOf(10) + 1
        if (!consumed) {
          if (page.length === maxPage) throw new Error('Telemetry record exceeds the live page size.')
          return { records: [], next: after }
        }
        const records = page.toString('utf8', 0, consumed - 1).split('\n').map(line => JSON.parse(line))
        return { records, next: after + consumed }
      } finally {
        await file.close()
      }
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  return empty
}
