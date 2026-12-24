//! Values the audio callback reads without locking.

use arc_swap::{ArcSwap, Guard};
use std::sync::{Arc, Mutex};

/// A callback can be the last to let go of a replaced value, and freeing memory there can cause a
/// dropout. Replaced values are kept here until no callback holds them, and are freed by the writer.
pub struct Live<T> {
    current: ArcSwap<T>,
    replaced: Mutex<Vec<Arc<T>>>,
}

impl<T> Live<T> {
    pub fn new(value: T) -> Self {
        Self {
            current: ArcSwap::from_pointee(value),
            replaced: Mutex::new(Vec::new()),
        }
    }

    pub fn load(&self) -> Guard<Arc<T>> {
        self.current.load()
    }

    pub fn store(&self, value: T) {
        let old = self.current.swap(Arc::new(value));
        self.replaced.lock().unwrap().push(old);
        self.free_replaced();
    }

    /// Free what no callback holds any more. Storing does this too, but large values should not wait
    /// for the next one.
    pub fn free_replaced(&self) {
        self.replaced
            .lock()
            .unwrap()
            .retain(|v| Arc::strong_count(v) > 1);
    }

    #[cfg(test)]
    pub fn waiting(&self) -> usize {
        self.replaced.lock().unwrap().len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_reader_never_frees_replaced_values() {
        let live = Live::new(1);
        let held = live.load();
        live.store(2);
        assert_eq!(live.waiting(), 1);
        drop(held);
        live.free_replaced();
        assert_eq!(live.waiting(), 0);
    }
}
