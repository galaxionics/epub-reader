use std::collections::VecDeque;
use std::fs::File;
use std::io;
use std::path::Path;
use std::sync::{Arc, Mutex};

const DEFAULT_HANDLE_CACHE_CAP: usize = 8;

#[derive(Debug)]
pub struct CachedBookFile {
    pub file: Arc<File>,
    pub file_len: u64,
    pub file_path: String,
}

/// Lightweight bounded LRU cache of open read-only book file handles.
/// Allows concurrent, lock-free random-access reads for large streaming PDFs
/// without locking SQLite or reopening files on every 256 KiB chunk.
#[derive(Debug)]
pub struct BookFileHandleCache {
    capacity: usize,
    entries: Mutex<VecDeque<(String, Arc<CachedBookFile>)>>,
}

impl Default for BookFileHandleCache {
    fn default() -> Self {
        Self::new(DEFAULT_HANDLE_CACHE_CAP)
    }
}

impl BookFileHandleCache {
    pub fn new(capacity: usize) -> Self {
        Self {
            capacity: capacity.max(1),
            entries: Mutex::new(VecDeque::with_capacity(capacity.max(1))),
        }
    }

    pub fn get(&self, book_id: &str) -> Option<Arc<CachedBookFile>> {
        let mut guard = self.entries.lock().ok()?;
        let pos = guard.iter().position(|(id, _)| id == book_id)?;
        let item = guard.remove(pos)?;
        let cloned = Arc::clone(&item.1);
        guard.push_front(item);
        Some(cloned)
    }

    pub fn open_and_cache(&self, book_id: &str, file_path: &str) -> io::Result<Arc<CachedBookFile>> {
        let file = File::open(Path::new(file_path))?;
        let file_len = file.metadata()?.len();
        let entry = Arc::new(CachedBookFile {
            file: Arc::new(file),
            file_len,
            file_path: file_path.to_string(),
        });
        if let Ok(mut guard) = self.entries.lock() {
            if let Some(pos) = guard.iter().position(|(id, _)| id == book_id) {
                guard.remove(pos);
            }
            guard.push_front((book_id.to_string(), Arc::clone(&entry)));
            while guard.len() > self.capacity {
                guard.pop_back();
            }
        }
        Ok(entry)
    }

    /// Drops the cached file handle for `book_id` immediately (critical on Windows
    /// before removing or replacing a managed library file).
    pub fn invalidate(&self, book_id: &str) {
        if let Ok(mut guard) = self.entries.lock() {
            if let Some(pos) = guard.iter().position(|(id, _)| id == book_id) {
                guard.remove(pos);
            }
        }
    }

    /// Drops all cached OS file handles (used before replacing library.db on backup restore).
    pub fn clear(&self) {
        if let Ok(mut guard) = self.entries.lock() {
            guard.clear();
        }
    }

    #[cfg(test)]
    pub fn len(&self) -> usize {
        self.entries.lock().map(|g| g.len()).unwrap_or(0)
    }
}

/// Stateless positional read from an open `File` handle (no shared cursor/seek mutex).
pub fn read_file_range_at(file: &File, offset: u64, to_read: usize) -> io::Result<Vec<u8>> {
    if to_read == 0 {
        return Ok(Vec::new());
    }
    let mut buf = vec![0u8; to_read];
    let mut total = 0usize;

    #[cfg(windows)]
    {
        use std::os::windows::fs::FileExt;
        while total < to_read {
            let n = file.seek_read(&mut buf[total..], offset + total as u64)?;
            if n == 0 {
                break;
            }
            total += n;
        }
    }

    #[cfg(unix)]
    {
        use std::os::unix::fs::FileExt;
        while total < to_read {
            let n = file.read_at(&mut buf[total..], offset + total as u64)?;
            if n == 0 {
                break;
            }
            total += n;
        }
    }

    #[cfg(not(any(windows, unix)))]
    {
        use std::io::{Read, Seek, SeekFrom};
        let mut cloned = file.try_clone()?;
        cloned.seek(SeekFrom::Start(offset))?;
        while total < to_read {
            let n = cloned.read(&mut buf[total..])?;
            if n == 0 {
                break;
            }
            total += n;
        }
    }

    buf.truncate(total);
    Ok(buf)
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    #[test]
    fn lru_cache_concurrent_positional_reads_and_invalidation_release_handle() {
        let root = std::env::temp_dir().join(format!("epub_fcache_{}", Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let f1 = root.join("book1.pdf");
        let f2 = root.join("book2.pdf");
        let f3 = root.join("book3.pdf");
        let data1 = b"%PDF-1.7-ABCDEFGHIJKLMNOPQRSTUVWXYZ-0123456789-END";
        std::fs::write(&f1, data1).unwrap();
        std::fs::write(&f2, b"SECOND_BOOK_PAYLOAD").unwrap();
        std::fs::write(&f3, b"THIRD_BOOK_PAYLOAD").unwrap();

        let cache = BookFileHandleCache::new(2);
        let h1 = cache
            .open_and_cache("b1", &f1.to_string_lossy())
            .unwrap();
        assert_eq!(h1.file_len, data1.len() as u64);

        // Concurrent lock-free positional reads from 4 threads on the exact same handle
        std::thread::scope(|s| {
            let t1 = s.spawn(|| read_file_range_at(&h1.file, 0, 8).unwrap());
            let t2 = s.spawn(|| read_file_range_at(&h1.file, 9, 6).unwrap());
            let t3 = s.spawn(|| read_file_range_at(&h1.file, 36, 10).unwrap());
            let t4 = s.spawn(|| read_file_range_at(&h1.file, 47, 3).unwrap());
            assert_eq!(&t1.join().unwrap(), b"%PDF-1.7");
            assert_eq!(&t2.join().unwrap(), b"ABCDEF");
            assert_eq!(&t3.join().unwrap(), b"0123456789");
            assert_eq!(&t4.join().unwrap(), b"END");
        });

        // LRU eviction keeps capacity bounded at 2
        cache.open_and_cache("b2", &f2.to_string_lossy()).unwrap();
        assert!(cache.get("b1").is_some()); // Promote b1 to MRU
        cache.open_and_cache("b3", &f3.to_string_lossy()).unwrap();
        assert_eq!(cache.len(), 2);
        assert!(cache.get("b1").is_some());
        assert!(cache.get("b2").is_none());

        // Drop local Arc and invalidate so Windows allows deleting the underlying file immediately
        drop(h1);
        cache.invalidate("b1");
        assert!(cache.get("b1").is_none());
        std::fs::remove_file(&f1).unwrap();

        let _ = std::fs::remove_dir_all(&root);
    }
}
