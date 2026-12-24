//! The soundboard: tiles a co-host fires by hand.
//!
//! The Mac app copies audio files into the tile folder, and this keeps the list of them. Short tiles
//! stay in memory, so a press is heard at once.

use crate::clips::{Clip, Frame, Sound, Voice, MAX_SECONDS, RATE, STUCK};
use crate::live::Live;
use crate::settings::{clamp_gain, write_json};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Instant;
use tracing::warn;

const LIST: &str = "board.json";
/// In every set together.
const MAX_TILES: usize = 500;
const MAX_SETS: usize = 50;
/// Far more squares than fit on a screen.
const MAX_CELL: usize = 2_000;
const MAX_NAME: usize = 100;
/// Room for two. The longest ones, such as families, take 25 to 35 bytes.
const MAX_EMOJI_BYTES: usize = 96;
/// How many can sound at once.
const VOICES: usize = 16;
/// Longer tiles are decoded when they are pressed.
const KEEP_FRAMES: usize = 30 * RATE;
/// About 270 MB for every tile together. Tiles past this are decoded when they are pressed.
const KEEP_ALL_FRAMES: usize = 12 * 60 * RATE;
const DEFAULT_COLOR: &str = "#3b82f6";
/// A level change while a tile plays takes this long, so it does not click.
const FADE_SECONDS: f64 = 0.005;

#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Mode {
    #[default]
    Once,
    Loop,
    /// Plays only while it is held down.
    Hold,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct TileSettings {
    /// A file in the tile folder. Also the tile's ID, because each tile has a copy of its own.
    pub file: String,
    pub name: String,
    pub color: String,
    /// Shown large on the tile. Empty for none.
    pub emoji: String,
    /// The ID of the set it is in.
    pub set: u32,
    /// Its square in the set, counted from 0 in rows. Squares may be left empty.
    pub cell: Option<usize>,
    pub gain: f32,
    pub duck_audio: bool,
    pub mode: Mode,
    /// Nil until it has been decoded once.
    pub seconds: Option<f64>,
}

impl Default for TileSettings {
    fn default() -> Self {
        Self {
            file: String::new(),
            name: String::new(),
            color: DEFAULT_COLOR.into(),
            emoji: String::new(),
            set: 0,
            cell: None,
            gain: 1.0,
            duck_audio: false,
            mode: Mode::Once,
            seconds: None,
        }
    }
}

impl TileSettings {
    fn sanitize(&mut self) {
        self.gain = clamp_gain(self.gain);
        self.name = self.name.trim().chars().take(MAX_NAME).collect();
        let hex = self.color.strip_prefix('#').unwrap_or("");
        if hex.len() != 6 || !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
            self.color = DEFAULT_COLOR.into();
        }
        self.emoji = self.emoji.trim().into();
        if self.emoji.len() > MAX_EMOJI_BYTES {
            self.emoji.clear();
        }
    }
}

/// A page of tiles.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Set {
    pub id: u32,
    pub name: String,
}

/// What is on disk.
#[derive(Serialize, Deserialize)]
struct Saved {
    sets: Vec<Set>,
    tiles: Vec<TileSettings>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SetChange {
    pub name: Option<String>,
    /// Its new place among the sets.
    pub index: Option<usize>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NewTile {
    /// Already copied into the tile folder.
    pub file: String,
    pub name: String,
    pub color: Option<String>,
    /// The first set if none is given.
    pub set: Option<u32>,
    /// Where to put it. Goes to the next empty square if that one is taken, or after the last tile if
    /// none is given.
    pub cell: Option<usize>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TileChange {
    pub name: Option<String>,
    pub color: Option<String>,
    /// Empty takes it off.
    pub emoji: Option<String>,
    /// Moves it to another set, to the same square or the next empty one.
    pub set: Option<u32>,
    pub gain: Option<f32>,
    pub duck_audio: Option<bool>,
    pub mode: Option<Mode>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardState {
    /// Where to copy files before adding them. Nil when tiles cannot be kept.
    pub folder: Option<PathBuf>,
    /// Never empty.
    pub sets: Vec<Set>,
    pub tiles: Vec<TileState>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TileState {
    #[serde(flatten)]
    pub settings: TileSettings,
    pub playing: bool,
    pub position_seconds: f64,
    /// Why it cannot be played.
    pub problem: Option<String>,
}

struct Tile {
    settings: TileSettings,
    /// Kept in memory, or on its way there.
    sound: Option<Arc<Sound>>,
    /// Looked at since the engine started.
    checked: bool,
    problem: Option<String>,
}

impl Tile {
    fn new(settings: TileSettings) -> Self {
        let long = settings
            .seconds
            .is_some_and(|s| s * RATE as f64 > KEEP_FRAMES as f64);
        Self {
            settings,
            sound: None,
            checked: long,
            problem: None,
        }
    }
}

/// A tile that is playing.
struct Slot {
    file: String,
    clip: Arc<Clip>,
    /// Where it was, and when it got there.
    seen: (usize, Instant),
}

/// What the audio callback needs to know about a slot.
#[derive(Clone)]
pub struct Sounding {
    clip: Arc<Clip>,
    gain: f32,
    duck_audio: bool,
    looping: bool,
}

pub type SoundingSlots = [Option<Sounding>; VOICES];

#[derive(Default)]
struct Inner {
    sets: Vec<Set>,
    tiles: Vec<Tile>,
    /// One at a time, so a big board does not start dozens of decoders.
    loading: Option<(String, Arc<Sound>)>,
    slots: [Option<Slot>; VOICES],
    next_slot: usize,
}

impl Inner {
    fn has_set(&self, id: u32) -> Result<u32, String> {
        let known = self.sets.iter().any(|s| s.id == id);
        known
            .then_some(id)
            .ok_or_else(|| "That set no longer exists".into())
    }

    /// The first empty square of a set from `wanted` on, or the one after its last tile.
    fn free_cell(&self, set: u32, wanted: Option<usize>) -> usize {
        let tiles = self.tiles.iter().map(|t| &t.settings);
        let taken: HashSet<usize> = tiles
            .filter(|t| t.set == set)
            .filter_map(|t| t.cell)
            .collect();
        let first = wanted.unwrap_or_else(|| taken.iter().max().map_or(0, |last| last + 1));
        let free = |from: usize| (from..MAX_CELL).find(|cell| !taken.contains(cell));
        // There are more squares than tiles, so the second search always finds one.
        free(first).or_else(|| free(0)).unwrap_or(0)
    }

    /// Kept in the order they are seen, which is also the order VoiceOver reads them in.
    fn sort(&mut self) {
        let sets = &self.sets;
        let place = |set| sets.iter().position(|s| s.id == set);
        self.tiles
            .sort_by_key(|t| (place(t.settings.set), t.settings.cell));
    }

    fn tile(&mut self, file: &str) -> Result<&mut Tile, String> {
        self.tiles
            .iter_mut()
            .find(|t| t.settings.file == file)
            .ok_or_else(|| "That tile is no longer on the board".into())
    }

    fn slot(&self, file: &str) -> Option<usize> {
        self.slots
            .iter()
            .position(|s| s.as_ref().is_some_and(|s| s.file == file))
    }

    fn clear(&mut self, slot: usize) {
        let Some(old) = self.slots[slot].take() else {
            return;
        };
        let sound = &old.clip.sound;
        let kept = |t: &Tile| t.sound.as_ref().is_some_and(|s| Arc::ptr_eq(s, sound));
        if !self.tiles.iter().any(kept) {
            sound.cancel();
        }
    }
}

pub struct Board {
    mpv: PathBuf,
    folder: Option<PathBuf>,
    inner: Mutex<Inner>,
    live: Live<SoundingSlots>,
}

impl Board {
    pub fn load(mpv: PathBuf, folder: Option<PathBuf>) -> Self {
        let folder = folder.filter(|folder| match fs::create_dir_all(folder) {
            Ok(()) => true,
            Err(e) => {
                warn!("cannot keep soundboard tiles: {e}");
                false
            }
        });
        let saved = folder.as_deref().and_then(read);
        let (sets, tiles) = saved.map_or_else(Default::default, |s| (s.sets, s.tiles));
        let mut inner = Inner {
            sets,
            ..Inner::default()
        };
        if inner.sets.is_empty() {
            inner.sets.push(Set {
                id: 1,
                name: "Set 1".into(),
            });
        }
        for mut settings in tiles {
            // Boards saved before there were sets or squares fill the first set in order.
            settings.set = inner.has_set(settings.set).unwrap_or(inner.sets[0].id);
            settings.cell = Some(inner.free_cell(settings.set, settings.cell));
            inner.tiles.push(Tile::new(settings));
        }
        inner.sort();
        Self {
            mpv,
            folder,
            inner: Mutex::new(inner),
            live: Live::new(SoundingSlots::default()),
        }
    }

    pub fn state(&self) -> BoardState {
        let inner = self.inner.lock().unwrap();
        let tiles = inner.tiles.iter().map(|tile| {
            let slot = inner.slot(&tile.settings.file);
            let at = slot
                .and_then(|i| inner.slots[i].as_ref())
                .map_or(0, |s| s.clip.position.load(Ordering::Acquire));
            TileState {
                settings: tile.settings.clone(),
                playing: slot.is_some(),
                position_seconds: at as f64 / RATE as f64,
                problem: tile.problem.clone(),
            }
        });
        BoardState {
            tiles: tiles.collect(),
            sets: inner.sets.clone(),
            folder: self.folder.clone(),
        }
    }

    /// Plays only while it is held down.
    pub fn is_held(&self, file: &str) -> bool {
        let mut inner = self.inner.lock().unwrap();
        inner
            .tile(file)
            .is_ok_and(|t| t.settings.mode == Mode::Hold)
    }

    pub fn playing(&self) -> bool {
        self.inner.lock().unwrap().slots.iter().any(Option::is_some)
    }

    pub fn add(&self, new: NewTile) -> Result<(), String> {
        let folder = self
            .folder
            .as_ref()
            .ok_or("The soundboard has no folder to keep tiles in")?;
        let plain = |b: u8| b.is_ascii_alphanumeric() || b == b'-' || b == b'.';
        if new.file.starts_with('.') || new.file == LIST || !new.file.bytes().all(plain) {
            return Err("That file name cannot be used".into());
        }
        if !folder.join(&new.file).is_file() {
            return Err("The file was not copied to the soundboard's folder".into());
        }
        let mut inner = self.inner.lock().unwrap();
        if inner.tile(&new.file).is_ok() {
            return Err("That file is already on the board".into());
        }
        if inner.tiles.len() >= MAX_TILES {
            return Err(format!("The board is full. It holds {MAX_TILES} tiles"));
        }
        let set = inner.has_set(new.set.unwrap_or(inner.sets[0].id))?;
        let mut settings = TileSettings {
            file: new.file,
            name: new.name,
            color: new.color.unwrap_or_default(),
            set,
            cell: Some(inner.free_cell(set, new.cell)),
            // Not the general default, which would change saved tiles that do not say.
            duck_audio: true,
            ..TileSettings::default()
        };
        settings.sanitize();
        inner.tiles.push(Tile::new(settings));
        inner.sort();
        self.save(&inner);
        Ok(())
    }

    pub fn change(&self, file: &str, change: TileChange) -> Result<(), String> {
        let mut inner = self.inner.lock().unwrap();
        let from = inner.tile(file)?.settings.clone();
        if let Some(set) = change.set.filter(|set| *set != from.set) {
            let set = inner.has_set(set)?;
            let cell = inner.free_cell(set, from.cell);
            let tile = &mut inner.tile(file)?.settings;
            (tile.set, tile.cell) = (set, Some(cell));
            inner.sort();
        }
        let tile = &mut inner.tile(file)?.settings;
        // A tile without a name cannot be told apart.
        if let Some(name) = change.name.filter(|n| !n.trim().is_empty()) {
            tile.name = name;
        }
        tile.color = change.color.unwrap_or(std::mem::take(&mut tile.color));
        tile.emoji = change.emoji.unwrap_or(std::mem::take(&mut tile.emoji));
        tile.gain = change.gain.unwrap_or(tile.gain);
        tile.duck_audio = change.duck_audio.unwrap_or(tile.duck_audio);
        tile.mode = change.mode.unwrap_or(tile.mode);
        tile.sanitize();
        self.publish(&inner);
        self.save(&inner);
        Ok(())
    }

    /// Moves tiles to other squares of their set, all at once because one can push others aside. Tiles that are not
    /// named stay where they are.
    pub fn arrange(&self, cells: &HashMap<String, usize>) -> Result<(), String> {
        let mut inner = self.inner.lock().unwrap();
        for file in cells.keys() {
            inner.tile(file)?;
        }
        let moved = |t: &Tile| cells.get(&t.settings.file).copied().or(t.settings.cell);
        let mut taken = HashSet::new();
        for tile in &inner.tiles {
            let cell = moved(tile).unwrap_or(0);
            if cell >= MAX_CELL || !taken.insert((tile.settings.set, cell)) {
                return Err("Two tiles cannot share a square".into());
            }
        }
        for tile in &mut inner.tiles {
            tile.settings.cell = moved(tile);
        }
        inner.sort();
        self.save(&inner);
        Ok(())
    }

    pub fn add_set(&self, name: &str) -> Result<(), String> {
        let name = set_name(name).ok_or("A set needs a name")?;
        let mut inner = self.inner.lock().unwrap();
        if inner.sets.len() >= MAX_SETS {
            return Err(format!("There can be {MAX_SETS} sets"));
        }
        let id = inner.sets.iter().map(|s| s.id).max().unwrap_or(0) + 1;
        inner.sets.push(Set { id, name });
        self.save(&inner);
        Ok(())
    }

    pub fn change_set(&self, id: u32, change: SetChange) -> Result<(), String> {
        let mut inner = self.inner.lock().unwrap();
        inner.has_set(id)?;
        let from = inner.sets.iter().position(|s| s.id == id).unwrap_or(0);
        if let Some(name) = change.name.as_deref().and_then(set_name) {
            inner.sets[from].name = name;
        }
        if let Some(to) = change.index {
            let set = inner.sets.remove(from);
            let to = to.min(inner.sets.len());
            inner.sets.insert(to, set);
            inner.sort();
        }
        self.save(&inner);
        Ok(())
    }

    /// Only an empty set, so the app has put every file in the Trash first.
    pub fn remove_set(&self, id: u32) -> Result<(), String> {
        let mut inner = self.inner.lock().unwrap();
        inner.has_set(id)?;
        if inner.tiles.iter().any(|t| t.settings.set == id) {
            return Err("That set still has sounds in it".into());
        }
        if inner.sets.len() == 1 {
            return Err("The board needs one set".into());
        }
        inner.sets.retain(|s| s.id != id);
        self.save(&inner);
        Ok(())
    }

    /// The file stays, for the app to put in the Trash.
    pub fn remove(&self, file: &str) -> Result<(), String> {
        let mut inner = self.inner.lock().unwrap();
        inner.tile(file)?;
        inner.tiles.retain(|t| t.settings.file != file);
        if inner.loading.as_ref().is_some_and(|(f, _)| f == file) {
            if let Some((_, sound)) = inner.loading.take() {
                sound.cancel();
            }
        }
        if let Some(slot) = inner.slot(file) {
            inner.clear(slot);
        }
        self.publish(&inner);
        self.save(&inner);
        Ok(())
    }

    /// Starts a tile, or stops it when it is already playing. Decided here, because the app's view of
    /// what is playing can be a moment old.
    pub fn press(&self, file: &str) -> Result<(), String> {
        let mut inner = self.inner.lock().unwrap();
        let playing = inner.slot(file);
        let tile = inner.tile(file)?;
        let hold = tile.settings.mode == Mode::Hold;
        let kept = tile.sound.clone().filter(|s| !s.failed());
        if let Some(slot) = playing {
            inner.clear(slot);
            if !hold {
                self.publish(&inner);
                return Ok(());
            }
        }
        // The slot after the last one used, so that one still fading out is left alone.
        let first = inner.next_slot;
        let Some(slot) = (0..VOICES)
            .map(|i| (first + i) % VOICES)
            .find(|i| inner.slots[*i].is_none())
        else {
            return Err(format!("{VOICES} sounds are already playing"));
        };
        let sound = match kept {
            Some(sound) => sound,
            None => self.decode(file)?,
        };
        inner.next_slot = (slot + 1) % VOICES;
        inner.slots[slot] = Some(Slot {
            file: file.into(),
            clip: Arc::new(Clip::new(sound)),
            seen: (0, Instant::now()),
        });
        inner.tile(file)?.problem = None;
        self.publish(&inner);
        Ok(())
    }

    pub fn stop(&self, file: &str) -> Result<(), String> {
        let mut inner = self.inner.lock().unwrap();
        inner.tile(file)?;
        if let Some(slot) = inner.slot(file) {
            inner.clear(slot);
            self.publish(&inner);
        }
        Ok(())
    }

    pub fn stop_all(&self) {
        let mut inner = self.inner.lock().unwrap();
        (0..VOICES).for_each(|slot| inner.clear(slot));
        self.publish(&inner);
    }

    /// Stops the decoders too, which would otherwise outlive the engine.
    pub fn close(&self) {
        self.stop_all();
        if let Some((_, sound)) = &self.inner.lock().unwrap().loading {
            sound.cancel();
        }
    }

    fn decode(&self, file: &str) -> Result<Arc<Sound>, String> {
        let folder = self.folder.as_ref().ok_or("The soundboard has no folder")?;
        let sound = Arc::new(Sound::new(&folder.join(file).to_string_lossy()));
        let (mpv, decoding) = (self.mpv.clone(), sound.clone());
        thread::spawn(move || decoding.decode(&mpv));
        Ok(sound)
    }

    /// Notices what ended and brings tiles into memory, off the audio thread.
    pub fn tick(&self) {
        self.live.free_replaced();
        let mut inner = self.inner.lock().unwrap();
        self.end_finished(&mut inner);
        self.finish_loading(&mut inner);
        if inner.loading.is_none() {
            let next = inner.tiles.iter_mut().find(|t| !t.checked);
            if let Some(tile) = next {
                tile.checked = true;
                let file = tile.settings.file.clone();
                if let Ok(sound) = self.decode(&file) {
                    tile.sound = Some(sound.clone());
                    inner.loading = Some((file, sound));
                }
            }
        }
    }

    fn end_finished(&self, inner: &mut Inner) {
        let mut ended = false;
        for i in 0..VOICES {
            let Some(slot) = &mut inner.slots[i] else {
                continue;
            };
            let position = slot.clip.position.load(Ordering::Acquire);
            if position != slot.seen.0 {
                slot.seen = (position, Instant::now());
            }
            let failed = slot.clip.sound.failed();
            // A sound that carries on when the headphones come back would be a surprise.
            let stuck = slot.seen.1.elapsed() > STUCK;
            if !failed && !stuck && !slot.clip.at_end() {
                continue;
            }
            if failed {
                let file = slot.file.clone();
                if let Ok(tile) = inner.tile(&file) {
                    tile.problem = Some(NOT_AUDIO.into());
                }
            }
            inner.clear(i);
            ended = true;
        }
        if ended {
            self.publish(inner);
        }
    }

    fn finish_loading(&self, inner: &mut Inner) {
        let done = |(_, sound): &(String, Arc<Sound>)| sound.ready().1;
        if !inner.loading.as_ref().is_some_and(done) {
            return;
        }
        let Some((file, sound)) = inner.loading.take() else {
            return;
        };
        let (frames, _) = sound.ready();
        let in_memory: usize = inner
            .tiles
            .iter()
            .filter_map(|t| t.sound.as_ref())
            .map(|s| s.ready().0)
            .sum();
        let Ok(tile) = inner.tile(&file) else {
            return;
        };
        let seconds = (frames > 0).then_some(frames as f64 / RATE as f64);
        tile.problem = if frames == 0 {
            Some(NOT_AUDIO.into())
        } else if frames >= MAX_SECONDS * RATE {
            Some(format!("Only the first {} minutes play", MAX_SECONDS / 60))
        } else {
            None
        };
        // `in_memory` counts this one too.
        if frames == 0 || frames > KEEP_FRAMES || in_memory > KEEP_ALL_FRAMES {
            tile.sound = None;
        }
        if tile.settings.seconds != seconds {
            tile.settings.seconds = seconds;
            self.save(inner);
        }
    }

    fn publish(&self, inner: &Inner) {
        self.live.store(std::array::from_fn(|i| {
            let slot = inner.slots[i].as_ref()?;
            let tile = inner.tiles.iter().find(|t| t.settings.file == slot.file)?;
            Some(Sounding {
                clip: slot.clip.clone(),
                gain: tile.settings.gain,
                duck_audio: tile.settings.duck_audio,
                looping: tile.settings.mode == Mode::Loop,
            })
        }));
    }

    fn save(&self, inner: &Inner) {
        let Some(folder) = &self.folder else { return };
        let saved = Saved {
            sets: inner.sets.clone(),
            tiles: inner.tiles.iter().map(|t| t.settings.clone()).collect(),
        };
        if let Err(e) = write_json(&folder.join(LIST), &saved) {
            warn!("could not save the soundboard: {e}");
        }
    }

    pub fn sounding(&self) -> arc_swap::Guard<Arc<SoundingSlots>> {
        self.live.load()
    }
}

const NOT_AUDIO: &str = "This file could not be played";

fn set_name(name: &str) -> Option<String> {
    let name: String = name.trim().chars().take(MAX_NAME).collect();
    (!name.is_empty()).then_some(name)
}

fn read(folder: &Path) -> Option<Saved> {
    let file = folder.join(LIST);
    let text = fs::read_to_string(&file).ok()?;
    // Before there were sets, the file was only a list of tiles.
    let saved = if text.trim_start().starts_with('[') {
        serde_json::from_str(&text).map(|tiles| Saved {
            sets: Vec::new(),
            tiles,
        })
    } else {
        serde_json::from_str::<Saved>(&text)
    };
    match saved {
        Ok(mut saved) => {
            saved.tiles.iter_mut().for_each(TileSettings::sanitize);
            Some(saved)
        }
        Err(e) => {
            // Kept, because the next change writes a new list.
            let kept = file.with_extension("unreadable.json");
            warn!("kept an unreadable soundboard as {}: {e}", kept.display());
            let _ = fs::rename(&file, kept);
            None
        }
    }
}

/// The audio callback's side. Nothing here allocates, locks, or frees.
pub struct BoardFeed {
    voices: [TileVoice; VOICES],
    fade: f32,
}

struct TileVoice {
    voice: Voice,
    /// Kept after the tile stops, for the few milliseconds it takes to die away.
    gain: f32,
    target: f32,
    duck_audio: bool,
    active: bool,
}

impl BoardFeed {
    pub fn new(sample_rate: f64) -> Self {
        Self {
            voices: std::array::from_fn(|_| TileVoice {
                voice: Voice::new(sample_rate),
                gain: 0.0,
                target: 0.0,
                duck_audio: false,
                active: false,
            }),
            fade: (1.0 - (-1.0 / (FADE_SECONDS * sample_rate)).exp()) as f32,
        }
    }

    pub fn begin(&mut self, slots: &SoundingSlots, frames: usize) {
        for (tile, slot) in self.voices.iter_mut().zip(slots) {
            if let Some(slot) = slot {
                tile.target = slot.gain;
                tile.duck_audio = slot.duck_audio;
                tile.voice.looping = slot.looping;
                if tile.voice.silent() {
                    tile.gain = slot.gain;
                }
            }
            tile.voice
                .begin(slot.as_ref().map(|s| s.clip.as_ref()), frames);
            tile.active = !tile.voice.silent();
        }
    }

    /// One frame of the tiles that leave the music alone, and one of those that duck it.
    #[inline]
    pub fn next(&mut self, slots: &SoundingSlots) -> [Frame; 2] {
        let mut out = [[0.0; 2]; 2];
        for (tile, slot) in self.voices.iter_mut().zip(slots) {
            if !tile.active {
                continue;
            }
            tile.gain += self.fade * (tile.target - tile.gain);
            let frame = tile.voice.next(slot.as_ref().map(|s| s.clip.as_ref()));
            let to = &mut out[usize::from(tile.duck_audio)];
            to[0] += frame[0] * tile.gain;
            to[1] += frame[1] * tile.gain;
        }
        out
    }

    pub fn end(&mut self, slots: &SoundingSlots) {
        for (tile, slot) in self.voices.iter_mut().zip(slots) {
            tile.voice.end(slot.as_ref().map(|s| s.clip.as_ref()));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    const LEN: usize = 5_000;

    /// A board whose tiles are already in memory.
    fn board(names: &[&str]) -> Board {
        let board = Board::load("/usr/bin/true".into(), None);
        let frames = vec![[0.5, -0.25]; LEN];
        board.inner.lock().unwrap().tiles = names
            .iter()
            .enumerate()
            .map(|(i, name)| Tile {
                sound: Some(Arc::new(Sound::of(&frames))),
                checked: true,
                ..Tile::new(TileSettings {
                    file: (*name).into(),
                    name: (*name).into(),
                    set: 1,
                    cell: Some(i),
                    ..TileSettings::default()
                })
            })
            .collect();
        board
    }

    fn run(board: &Board, feed: &mut BoardFeed, frames: usize) -> Vec<[Frame; 2]> {
        let mut out = Vec::new();
        for _ in 0..frames.div_ceil(128) {
            let slots = board.sounding();
            feed.begin(&slots, 128);
            out.extend((0..128).map(|_| feed.next(&slots)));
            feed.end(&slots);
        }
        out
    }

    fn set(board: &Board, file: &str, change: TileChange) {
        board.change(file, change).unwrap();
    }

    fn order(board: &Board) -> String {
        let tiles = board.state().tiles;
        tiles.into_iter().map(|t| t.settings.name).collect()
    }

    fn biggest_jump(out: &[[Frame; 2]]) -> f32 {
        out.windows(2)
            .map(|w| (w[1][0][0] - w[0][0][0]).abs())
            .fold(0.0, f32::max)
    }

    #[test]
    fn a_tile_plays_whole_from_the_first_sample_every_time() {
        let board = board(&["a"]);
        let mut feed = BoardFeed::new(48_000.0);
        for _ in 0..3 {
            board.press("a").unwrap();
            assert!(board.playing());
            let out = run(&board, &mut feed, LEN);
            assert!(out[..LEN].iter().all(|f| f[0] == [0.5, -0.25]));
            assert!(out.iter().all(|f| f[1] == [0.0; 2]));
            board.tick();
            assert!(!board.playing(), "it ends by itself");
            // This sound stops at full level, so let its last sample die away.
            run(&board, &mut feed, 2_560);
        }
    }

    #[test]
    fn pressing_again_stops_without_a_click() {
        let board = board(&["a"]);
        let mut feed = BoardFeed::new(48_000.0);
        board.press("a").unwrap();
        let mut out = run(&board, &mut feed, 1_280);
        board.press("a").unwrap();
        assert!(!board.playing());
        out.extend(run(&board, &mut feed, 2_560));
        assert!(biggest_jump(&out) < 0.02);
        assert_eq!(out.last().unwrap()[0], [0.0; 2]);
    }

    #[test]
    fn a_loop_has_no_gap_and_plays_until_stopped() {
        let board = board(&["a"]);
        let mode = Some(Mode::Loop);
        set(
            &board,
            "a",
            TileChange {
                mode,
                ..TileChange::default()
            },
        );
        let mut feed = BoardFeed::new(48_000.0);
        board.press("a").unwrap();
        for _ in 0..4 {
            let out = run(&board, &mut feed, LEN);
            assert!(out.iter().all(|f| f[0] == [0.5, -0.25]));
            board.tick();
            assert!(board.playing());
        }
        board.stop_all();
        assert!(!board.playing());
    }

    #[test]
    fn holding_starts_over_each_time_and_letting_go_stops() {
        let board = board(&["a"]);
        let mode = Some(Mode::Hold);
        set(
            &board,
            "a",
            TileChange {
                mode,
                ..TileChange::default()
            },
        );
        let mut feed = BoardFeed::new(48_000.0);
        board.press("a").unwrap();
        run(&board, &mut feed, 1_280);
        board.press("a").unwrap();
        assert!(board.playing(), "a missed release does not turn it around");
        assert_eq!(board.state().tiles[0].position_seconds, 0.0);
        board.stop("a").unwrap();
        assert!(!board.playing());
        board.stop("a").unwrap();
    }

    #[test]
    fn tiles_mix_and_only_some_duck_the_music() {
        let board = board(&["a", "b"]);
        set(
            &board,
            "b",
            TileChange {
                duck_audio: Some(true),
                gain: Some(0.5),
                ..TileChange::default()
            },
        );
        let mut feed = BoardFeed::new(48_000.0);
        board.press("a").unwrap();
        board.press("b").unwrap();
        let out = run(&board, &mut feed, 1_280);
        assert_eq!(out[1_000], [[0.5, -0.25], [0.25, -0.125]]);

        // A level change while it plays glides.
        set(
            &board,
            "a",
            TileChange {
                gain: Some(0.0),
                ..TileChange::default()
            },
        );
        let out = run(&board, &mut feed, 2_560);
        assert!(biggest_jump(&out) < 0.005);
        assert!(out[2_500][0][0] < 0.001);
    }

    #[test]
    fn only_so_many_play_at_once() {
        let names: Vec<String> = (0..=VOICES).map(|i| i.to_string()).collect();
        let board = board(&names.iter().map(String::as_str).collect::<Vec<_>>());
        for name in &names[..VOICES] {
            board.press(name).unwrap();
        }
        assert!(board.press(&names[VOICES]).is_err());
        board.press("3").unwrap();
        board.press(&names[VOICES]).unwrap();
    }

    #[test]
    fn a_tile_that_cannot_move_is_let_go() {
        let board = board(&["a"]);
        board.press("a").unwrap();
        board.tick();
        assert!(board.playing());
        board.inner.lock().unwrap().slots[0]
            .as_mut()
            .unwrap()
            .seen
            .1 = Instant::now().checked_sub(STUCK * 2).unwrap();
        board.tick();
        assert!(!board.playing());
    }

    #[test]
    fn tiles_move_together_and_leave_gaps() {
        let board = board(&["a", "b", "c"]);
        let places = || -> Vec<_> {
            let tiles = board.state().tiles.into_iter();
            tiles
                .map(|t| (t.settings.name, t.settings.cell.unwrap()))
                .collect()
        };
        let arrange = |to: &[(&str, usize)]| {
            board.arrange(&to.iter().map(|(f, c)| ((*f).into(), *c)).collect())
        };
        arrange(&[("a", 1), ("b", 9)]).unwrap();
        assert_eq!(order(&board), "acb");
        arrange(&[("a", 2), ("c", 1)]).expect("two can trade places");
        let before = places();
        for wrong in [("a", 9), ("a", MAX_CELL), ("gone", 30)] {
            assert!(arrange(&[wrong]).is_err(), "{wrong:?}");
        }
        assert_eq!(places(), before);

        board.press("c").unwrap();
        board.remove("c").unwrap();
        assert_eq!(places(), [("a".to_string(), 2), ("b".to_string(), 9)]);
        assert!(!board.playing());
        assert!(board.press("c").is_err());

        let inner = board.inner.lock().unwrap();
        assert_eq!(inner.free_cell(1, None), 10, "after the last tile");
        assert_eq!(inner.free_cell(1, Some(0)), 0);
        assert_eq!(inner.free_cell(1, Some(2)), 3, "past a taken square");
    }

    #[test]
    fn sets_have_squares_of_their_own() {
        let board = board(&["a", "b", "c"]);
        let tile = |name: &str| {
            let tiles = board.state().tiles.into_iter().map(|t| t.settings);
            let tile = tiles.into_iter().find(|t| t.name == name).unwrap();
            (tile.set, tile.cell.unwrap())
        };
        let to = |file: &str, id: u32| {
            let set = Some(id);
            board.change(
                file,
                TileChange {
                    set,
                    ..TileChange::default()
                },
            )
        };
        board.add_set("Two").unwrap();
        assert!(board.add_set("  ").is_err());
        board.press("b").unwrap();
        to("b", 2).unwrap();
        assert_eq!(tile("b"), (2, 1), "on the same square");
        assert!(board.playing(), "it plays on");
        let one = HashMap::from([("a".into(), 1)]);
        board.arrange(&one).expect("free in this set");
        to("a", 2).unwrap();
        assert_eq!(tile("a"), (2, 2), "past the tile that is there");
        assert!(to("a", 5).is_err());

        assert_eq!(order(&board), "cba", "set by set");
        let index = Some(0);
        board
            .change_set(2, SetChange { name: None, index })
            .unwrap();
        assert_eq!(order(&board), "bac");

        assert!(board.remove_set(2).is_err(), "it has tiles");
        to("c", 2).unwrap();
        board.remove_set(1).unwrap();
        for file in ["a", "b", "c"] {
            board.remove(file).unwrap();
        }
        assert!(board.remove_set(2).is_err(), "the last one stays");
    }

    #[test]
    fn the_board_is_kept_and_bad_files_are_refused() {
        let folder = std::env::temp_dir().join(format!("lr-board-{}", std::process::id()));
        let open = || Board::load("/usr/bin/false".into(), Some(folder.clone()));
        let board = open();
        fs::write(folder.join("1.wav"), b"x").unwrap();
        let new = |file: &str| NewTile {
            file: file.into(),
            name: " Horn ".into(),
            color: Some("red".into()),
            set: None,
            cell: Some(4),
        };
        for file in ["", "../engine.json", "2.wav", "board.json", ".wav", "/a"] {
            assert!(board.add(new(file)).is_err(), "{file}");
        }
        board.add(new("1.wav")).unwrap();
        assert!(
            board.state().tiles[0].settings.duck_audio,
            "new tiles duck the music"
        );
        assert!(board.add(new("1.wav")).is_err(), "twice");
        set(
            &board,
            "1.wav",
            TileChange {
                name: Some(" ".into()),
                gain: Some(1.0e9),
                mode: Some(Mode::Loop),
                ..TileChange::default()
            },
        );
        let tile = open().state().tiles.remove(0).settings;
        assert_eq!(
            (tile.name.as_str(), tile.color.as_str()),
            ("Horn", DEFAULT_COLOR)
        );
        assert_eq!((tile.gain, tile.mode), (4.0, Mode::Loop));
        assert_eq!(tile.cell, Some(4));

        // A decoder that gives no audio.
        let started = Instant::now();
        while board.state().tiles[0].problem.is_none() {
            assert!(started.elapsed() < Duration::from_secs(10));
            board.tick();
            thread::sleep(Duration::from_millis(5));
        }

        let old = br#"[{"file":"x","name":"x"},{"file":"y","cell":1},{"file":"z","cell":1}]"#;
        fs::write(folder.join(LIST), old).unwrap();
        let cells = open().state().tiles.into_iter().map(|t| t.settings.cell);
        assert_eq!(cells.collect::<Vec<_>>(), [Some(0), Some(1), Some(2)]);

        // Saved with sets from now on, and tiles of a lost set go to the first.
        let board = open();
        assert_eq!(board.state().sets[0].name, "Set 1");
        board.add_set(" Late show ").unwrap();
        let change = TileChange {
            set: Some(2),
            emoji: Some("👩🏻‍❤️‍💋‍👨🏿👨‍👩‍👧‍👦".into()),
            ..TileChange::default()
        };
        set(&board, "y", change);
        let again = open().state();
        assert_eq!(again.sets, board.state().sets);
        assert_eq!(again.sets[1].name, "Late show");
        let y = &again.tiles[2].settings;
        assert_eq!((y.file.as_str(), y.set, y.cell), ("y", 2, Some(1)));
        assert_eq!(y.emoji, "👩🏻‍❤️‍💋‍👨🏿👨‍👩‍👧‍👦");
        let lost = br#"{"sets":[{"id":7,"name":"A"}],"tiles":[{"file":"x","set":9}]}"#;
        fs::write(folder.join(LIST), lost).unwrap();
        assert_eq!(open().state().tiles[0].settings.set, 7);

        fs::write(folder.join(LIST), b"{").unwrap();
        assert!(open().state().tiles.is_empty());
        assert!(folder.join("board.unreadable.json").exists());
        fs::remove_dir_all(folder).unwrap();
    }
}
