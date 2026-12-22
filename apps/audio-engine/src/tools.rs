//! Finds mpv and ffmpeg, which run as separate programs.

use std::env;
use std::path::{Path, PathBuf};

/// The app packs them beside the engine.
pub fn find(name: &str) -> PathBuf {
    let beside = env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(Path::to_path_buf));
    beside
        .into_iter()
        .chain(["/opt/homebrew/bin".into(), "/usr/local/bin".into()])
        .map(|folder| folder.join(name))
        .find(|path| path.is_file())
        .unwrap_or_else(|| name.into())
}
