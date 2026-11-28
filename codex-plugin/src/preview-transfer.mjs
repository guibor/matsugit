// Full previews are immutable for the life of their job. Offsets are UTF-16
// string indices, not byte counts, matching WorkspaceStore.chunk().
export async function readPreviewChunks(read, {length, chunkSize}, current) {
  const limit = 20 * 1024 * 1024, parts = [];
  if (length !== undefined && !(Number.isInteger(length) && length >= 0 && length <= limit &&
      Number.isInteger(chunkSize) && chunkSize >= 4096 && chunkSize <= 256 * 1024))
    throw Error('Invalid preview transfer size.');
  let next = 0;
  do {
    if (!current()) return null;
    const offsets = [next];
    // Older servers and incremental patches report only the next offset.
    while (offsets.length < 4 && offsets.at(-1) + chunkSize < length)
      offsets.push(offsets.at(-1) + chunkSize);
    const batch = await Promise.all(offsets.map(read));
    if (!current()) return null;
    for (const part of batch) {
      if (typeof part.chunk !== 'string' || part.next !== next + part.chunk.length ||
          (!part.done && !part.chunk.length) || part.next > limit ||
          (length !== undefined && (part.next !== Math.min(next + chunkSize, length) || part.done !== (part.next === length))))
        throw Error('Incomplete preview transfer.');
      parts.push(part.chunk);
      next = part.next;
      if (part.done) return parts.join('');
    }
  } while (true);
}
