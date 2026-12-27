import type { FoliateBook } from '../vendor/foliate-js/view.js';

/**
 * EPUB files larger than 4 MiB switch automatically to random-access range streaming
 * via Rust's lock-free `BookFileHandleCache`, avoiding full-file copies across IPC.
 * Chapter resources still load as same-origin `blob:` URLs inside `foliate-js`.
 */
export const EPUB_STREAMING_THRESHOLD_BYTES = 4 * 1024 * 1024;
export const EPUB_RANGE_BLOCK_BYTES = 256 * 1024;
export const EPUB_RANGE_CACHE_BLOCKS = 24; // 6 MiB bounded LRU block cache

export interface EpubByteRangeSource {
  fileSize: number;
  readRange: (offset: number, length: number) => Promise<Uint8Array>;
}

/**
 * Aligned 256 KiB LRU block cache with in-flight request coalescing.
 * Minimizes Tauri IPC round-trips when `zip.js` reads ZIP central directory headers,
 * OPF manifests, stylesheets, fonts, and individual XHTML chapters.
 */
export class AlignedBlockRangeReader {
  readonly size: number;
  readonly blockSize: number;
  readonly maxBlocks: number;
  initialized = true;
  chunkSize = 65536;

  private readonly source: EpubByteRangeSource;
  private readonly cache = new Map<number, Uint8Array>();
  private readonly inFlight = new Map<number, Promise<Uint8Array>>();
  private cacheHits = 0;
  private cacheMisses = 0;

  constructor(
    source: EpubByteRangeSource,
    blockSize = EPUB_RANGE_BLOCK_BYTES,
    maxBlocks = EPUB_RANGE_CACHE_BLOCKS,
  ) {
    this.source = source;
    this.size = Math.max(0, Math.floor(source.fileSize));
    this.blockSize = Math.max(4096, Math.floor(blockSize));
    this.maxBlocks = Math.max(4, Math.floor(maxBlocks));
  }

  get stats() {
    return {
      cachedBlocks: this.cache.size,
      cacheHits: this.cacheHits,
      cacheMisses: this.cacheMisses,
    };
  }

  async init(): Promise<void> {
    this.initialized = true;
  }

  private async fetchBlock(blockIndex: number): Promise<Uint8Array> {
    const cached = this.cache.get(blockIndex);
    if (cached) {
      // Refresh LRU recency
      this.cache.delete(blockIndex);
      this.cache.set(blockIndex, cached);
      this.cacheHits += 1;
      return cached;
    }

    const existing = this.inFlight.get(blockIndex);
    if (existing) {
      return existing;
    }

    this.cacheMisses += 1;
    const offset = blockIndex * this.blockSize;
    const length = Math.min(this.blockSize, Math.max(0, this.size - offset));
    if (length <= 0) {
      return new Uint8Array(0);
    }

    const promise = this.source
      .readRange(offset, length)
      .then((bytes) => {
        this.inFlight.delete(blockIndex);
        this.cache.set(blockIndex, bytes);
        while (this.cache.size > this.maxBlocks) {
          const oldestKey = this.cache.keys().next().value;
          if (oldestKey === undefined) break;
          this.cache.delete(oldestKey);
        }
        return bytes;
      })
      .catch((err) => {
        this.inFlight.delete(blockIndex);
        throw err;
      });

    this.inFlight.set(blockIndex, promise);
    return promise;
  }

  async readUint8Array(offset: number, length: number): Promise<Uint8Array> {
    const safeOffset = Math.max(0, Math.floor(offset));
    if (safeOffset >= this.size || length <= 0) {
      return new Uint8Array(0);
    }
    const clampedLen = Math.min(Math.floor(length), this.size - safeOffset);
    const firstBlock = Math.floor(safeOffset / this.blockSize);
    const lastBlock = Math.floor((safeOffset + clampedLen - 1) / this.blockSize);

    if (firstBlock === lastBlock) {
      const block = await this.fetchBlock(firstBlock);
      const relStart = safeOffset - firstBlock * this.blockSize;
      // Use `.slice()` (not `.subarray()`) because `foliate-js/vendor/zip.js` wraps
      // returned Uint8Arrays with `new DataView(u8.buffer)` assuming `byteOffset === 0`.
      return block.slice(relStart, Math.min(block.byteLength, relStart + clampedLen));
    }

    const blockPromises: Promise<Uint8Array>[] = [];
    for (let b = firstBlock; b <= lastBlock; b++) {
      blockPromises.push(this.fetchBlock(b));
    }
    const blocks = await Promise.all(blockPromises);

    const out = new Uint8Array(clampedLen);
    let writePos = 0;
    for (let i = 0; i < blocks.length; i++) {
      const blockIndex = firstBlock + i;
      const block = blocks[i];
      const blockStart = blockIndex * this.blockSize;
      const sliceStart = Math.max(0, safeOffset - blockStart);
      const remaining = clampedLen - writePos;
      const sliceEnd = Math.min(block.byteLength, sliceStart + remaining);
      if (sliceEnd > sliceStart) {
        out.set(block.subarray(sliceStart, sliceEnd), writePos);
        writePos += sliceEnd - sliceStart;
      }
    }
    return writePos === clampedLen ? out : out.slice(0, writePos);
  }

  /**
   * Required by `foliate-js/vendor/zip.js` `Entry.getData()`: zip.js assigns
   * `{ offset, size, diskNumberStart }` on the returned `ReadableStream` before pulling chunks.
   */
  get readable(): ReadableStream<Uint8Array> {
    const reader = this;
    const chunkStep = this.chunkSize || 65536;
    const stream = new ReadableStream<Uint8Array>({
      start() {
        (this as unknown as { chunkOffset: number }).chunkOffset = 0;
      },
      async pull(controller) {
        const meta = stream as unknown as { offset?: number; size?: number };
        const baseOffset = meta.offset ?? 0;
        const totalSize = meta.size;
        const state = this as unknown as { chunkOffset: number };
        const chunkOffset = state.chunkOffset;
        const reqLen =
          totalSize === undefined ? chunkStep : Math.min(chunkStep, Math.max(0, totalSize - chunkOffset));

        if (reqLen <= 0) {
          controller.close();
          return;
        }
        const chunk = await reader.readUint8Array(baseOffset + chunkOffset, reqLen);
        if (chunk.byteLength > 0) {
          controller.enqueue(chunk);
        }
        state.chunkOffset += chunk.byteLength;
        if (
          chunk.byteLength === 0 ||
          (totalSize !== undefined && state.chunkOffset >= totalSize)
        ) {
          controller.close();
        }
      },
    });
    return stream;
  }

  clear(): void {
    this.cache.clear();
    this.inFlight.clear();
  }
}

export interface StreamingEpubHandle {
  book: FoliateBook;
  dispose: () => void;
}

/**
 * Opens an EPUB directly via `foliate-js`'s `EPUB` parser backed by `AlignedBlockRangeReader`,
 * without touching the `src/vendor/foliate-js` git submodule and without loading the entire
 * `.epub` archive into RAM.
 */
export async function openStreamingEpubBook(
  source: EpubByteRangeSource,
): Promise<StreamingEpubHandle> {
  const [zipMod, epubMod] = await Promise.all([
    import('../vendor/foliate-js/vendor/zip.js'),
    import('../vendor/foliate-js/epub.js'),
  ]);

  zipMod.configure({ useWebWorkers: false });
  const rangeReader = new AlignedBlockRangeReader(source);
  const zipReader = new zipMod.ZipReader(rangeReader);
  const entries = await zipReader.getEntries();
  const entryMap = new Map<string, (typeof entries)[number]>(
    entries.map((entry) => [entry.filename, entry]),
  );

  const loadText = async (name: string): Promise<string | null> => {
    const entry = entryMap.get(name);
    if (!entry) return null;
    return entry.getData(new zipMod.TextWriter());
  };

  const loadBlob = async (name: string, type?: string): Promise<Blob | null> => {
    const entry = entryMap.get(name);
    if (!entry) return null;
    return entry.getData(new zipMod.BlobWriter(type));
  };

  const getSize = (name: string): number => entryMap.get(name)?.uncompressedSize ?? 0;

  const epub = new epubMod.EPUB({ entries, loadText, loadBlob, getSize });
  const book = (await epub.init()) as FoliateBook;

  return {
    book,
    dispose: () => {
      rangeReader.clear();
      void zipReader.close().catch(() => {});
    },
  };
}
