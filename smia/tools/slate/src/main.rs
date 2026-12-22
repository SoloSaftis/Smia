use eframe::egui::{
    text::{CCursor, CCursorRange, LayoutJob},
    *,
};
use regex::Regex;
#[cfg(not(target_arch = "wasm32"))]
use rfd::{FileDialog, MessageButtons, MessageDialog, MessageDialogResult};
#[cfg(not(target_arch = "wasm32"))]
use std::fs;
#[cfg(target_arch = "wasm32")]
use web::fs;
use std::{
    path::{Path, PathBuf},

};
mod appearance;
use appearance::{Appearance, Palette};
const MENUS: &[(&str, &[(&str, &str)])] = &[
    (
        "File",
        &[
            ("New File", "Ctrl+N"),
            ("Open File…", "Ctrl+O"),
            ("Open Folder…", ""),
            ("Save", "Ctrl+S"),
            ("Save As…", "Ctrl+Shift+S"),
            ("Set Encoding…", ""),
            ("Set Line Endings…", ""),
            ("Close File", "Ctrl+W"),
            ("Exit", ""),
        ],
    ),
    (
        "Edit",
        &[
            ("Undo", "Ctrl+Z"),
            ("Redo", "Ctrl+Shift+Z"),
            ("Cut", "Ctrl+X"),
            ("Copy", "Ctrl+C"),
            ("Paste", "Ctrl+V"),
            ("Duplicate Line", "Ctrl+Shift+D"),
        ],
    ),
    (
        "Selection",
        &[
            ("Select All", "Ctrl+A"),
            ("Select Line", "Ctrl+L"),
            ("Add Next Occurrence", "Ctrl+D"),
            ("Select All Occurrences", "Alt+F3"),
            ("Split into Lines", "Ctrl+Shift+L"),
        ],
    ),
    (
        "Find",
        &[
            ("Find…", "Ctrl+F"),
            ("Find in Files…", "Ctrl+Shift+F"),
            ("Find Next", "F3"),
            ("Replace…", "Ctrl+H"),
        ],
    ),
    (
        "View",
        &[
            ("Single Column", "Alt+Shift+1"),
            ("Two Columns", "Alt+Shift+2"),
            ("Side Bar", ""),
            ("Minimap", ""),
            ("Show Tabs", ""),
            ("Scroll Tabs", ""),
            ("Show Full Path", ""),
            ("Word Wrap", ""),
            ("Line Numbers", ""),
            ("Show Encoding", ""),
            ("Show Line Endings", ""),
            ("Indent Guides", ""),
            ("Solid Guides", ""),
            ("Show Selected Spaces", ""),
            ("Show Selected Tabs", ""),
            ("Underline Matching Brackets", ""),
            ("Larger Font", "Ctrl++"),
            ("Smaller Font", "Ctrl+-"),
            ("Reset Font", "Ctrl+0"),
        ],
    ),
    (
        "Goto",
        &[
            ("Goto Anything…", "Ctrl+P"),
            ("Goto Line…", "Ctrl+G"),
            ("Next File", "Ctrl+PageDown"),
            ("Previous File", "Ctrl+PageUp"),
        ],
    ),
    (
        "Tools",
        &[
            ("Command Palette…", "Ctrl+Shift+P"),
            ("Auto Complete", "Ctrl+Space"),
            ("Sort Lines", "F9"),
        ],
    ),
    ("Project", &[("Open Folder…", ""), ("Close Folder", "")]),
    (
        "Preferences",
        &[
            ("Theme…", ""),
            ("Colors…", ""),
            ("Indent Using Spaces", ""),
            ("Auto Indent", ""),
            ("Match Brackets", ""),
        ],
    ),
    ("Help", &[("Keyboard Shortcuts", ""), ("About Slate", "")]),
];
/// Inside Smia the project is chosen on the left, and there is no window of its own to close.
fn offered(s: &str) -> bool {
    !(cfg!(target_arch = "wasm32")
        && matches!(s, "Exit" | "Open Folder…" | "Close Folder" | "Show Full Path" | "Theme…"))
}
/// A browser keeps some keys for itself; there the ones that work are shown.
fn shortcut(s: &str, key: &'static str) -> &'static str {
    if cfg!(target_arch = "wasm32") {
        match s {
            "New File" => return "Alt+N",
            "Close File" => return "Alt+W",
            "Next File" => return "Alt+Q",
            "Previous File" => return "Alt+Shift+Q",
            _ => {}
        }
    }
    key
}
#[derive(Default)]
struct Doc {
    extra: Vec<std::ops::Range<usize>>,
    path: Option<PathBuf>,
    text: String,
    saved: String,
    /// The file's bytes this text was read from or saved as. None: not known (a recovered draft whose file changed
    /// meanwhile), so saving over the file always asks first, also when it is empty now.
    disk: Option<Vec<u8>>,
    /// A recovered draft of unknown project: its old name, shown in the tab; it belongs to no file until saved.
    recovered: Option<String>,
    /// A recovered draft: unsaved until it is saved or discarded, whatever its text (also an empty one), so it stays in
    /// the drafts and its record is never dropped before.
    held: bool,
    encoding: Encoding,
    original_encoding: Encoding,
    endings: Vec<u8>,
    force_ending: Option<usize>,
    id: u64,
    a: usize,
    b: usize,
}
const TAB_WIDTH: f32 = 180.;
const MIN_TAB_WIDTH: f32 = 48.;
const TAB_HEIGHT: f32 = 32.;
const TAB_OVERLAP: f32 = 10.;
const CONNECTOR: f32 = 2.;

fn tab_step(space: f32, count: usize, scroll: bool) -> f32 {
    let width = if scroll {
        TAB_WIDTH
    } else {
        ((space - TAB_OVERLAP) / count.max(1) as f32 + TAB_OVERLAP).clamp(MIN_TAB_WIDTH, TAB_WIDTH)
    };
    width - TAB_OVERLAP
}
impl Doc {
    fn title(&self, full: bool) -> String {
        if full && let Some(path) = &self.path {
            return std::path::absolute(path)
                .unwrap_or_else(|_| path.clone())
                .display()
                .to_string();
        }
        self.name()
    }
    fn name(&self) -> String {
        if self.path.is_none() && let Some(old) = &self.recovered {
            return format!("Recovered · {old}");
        }
        self.path
            .as_ref()
            .and_then(|p| p.file_name())
            .map_or("untitled".into(), |s| s.to_string_lossy().into_owned())
    }
    fn dirty(&self) -> bool {
        self.held
            || self.saved != self.text
            || self.encoding != self.original_encoding
            || self
                .force_ending
                .is_some_and(|i| self.endings.iter().any(|&n| usize::from(n) != i))
    }
    fn syntax(&self) -> usize {
        syntax::of(&self.name(), self.text.split('\n').next().unwrap_or(""))
    }
    fn lang(&self) -> &str {
        syntax::name(self.syntax())
    }
    fn range(&self) -> std::ops::Range<usize> {
        self.a.min(self.b)..self.a.max(self.b)
    }
    fn line(&self) -> std::ops::Range<usize> {
        let t = &self.text;
        t[..self.b].rfind('\n').map_or(0, |i| i + 1)
            ..t[self.b..].find('\n').map_or(t.len(), |i| self.b + i + 1)
    }
    fn select(&mut self, c: &Context, a: usize, b: usize) {
        self.extra.clear();
        self.a = a;
        self.b = b;
        let id = Id::unique(self.id);
        let mut st = TextEdit::load_state(c, id).unwrap_or_default();
        st.cursor.set_char_range(Some(CCursorRange::two(
            CCursor::new(self.text[..a].chars().count()),
            CCursor::new(self.text[..b].chars().count()),
        )));
        st.store(c, id);
    }
    fn insert(&mut self, c: &Context, s: &str, back: usize) {
        let r = self.range();
        let p = r.start + s.len() - back;
        self.text.replace_range(r, s);
        self.select(c, p, p)
    }
}
#[cfg_attr(target_arch = "wasm32", allow(dead_code))]
struct Editor {
    appearance: Appearance,
    colors: Palette,
    applied: Option<Palette>,
    persist_appearance: bool,
    completion: completion::Completion,
    project: project::Project,
    panes: Option<[u64; 2]>,
    active_side: usize,
    docs: Vec<Doc>,
    i: usize,
    seq: u64,
    root: Option<PathBuf>,
    side: bool,
    map: bool,
    numbers: bool,
    show_encoding: bool,
    show_tabs: bool,
    scroll_tabs: bool,
    full_path: bool,
    show_endings: bool,
    wrap: Option<bool>,
    spaces: bool,
    indent: bool,
    pairs: bool,
    brackets: bool,
    guides: bool,
    solid_guides: bool,
    whitespace: u8,
    size: f32,
    panel: String,
    q: String,
    repl: String,
    case: bool,
    rx: bool,
    focus: bool,
    query_focus: bool,
    jump: bool,
    msg: String,
    shot: Option<String>,
    ticks: u32,
    next: Option<&'static str>,
    waiting: Vec<Event>,
    offset: Option<f32>,
    tab: usize,
    /// The drafts' revision in the latest snapshot (see `draft_due`).
    drafted: u64,
    #[cfg(target_arch = "wasm32")]
    web: web::Web,
}
#[cfg(target_arch = "wasm32")]
use web::err;
#[cfg(not(target_arch = "wasm32"))]
fn err(e: impl ToString) {
    MessageDialog::new()
        .set_title("Slate")
        .set_description(e.to_string())
        .show();
}
impl Editor {
    fn new(shot: Option<String>) -> Self {
        Self {
            panes: None,
            appearance: Appearance::default(),
            colors: Appearance::default().resolve(true),
            applied: None,
            persist_appearance: false,
            completion: Default::default(),
            project: Default::default(),
            active_side: 0,
            docs: vec![Doc::default()],
            i: 0,
            seq: 0,
            root: None,
            side: false,
            map: true,
            numbers: true,
            show_encoding: false,
            show_tabs: true,
            scroll_tabs: true,
            full_path: true,
            show_endings: false,
            wrap: None,
            spaces: false,
            indent: true,
            pairs: true,
            brackets: true,
            guides: true,
            solid_guides: false,
            whitespace: 3,
            size: 10. * 96. / 72.,
            panel: String::new(),
            q: String::new(),
            repl: String::new(),
            case: false,
            rx: false,
            focus: true,
            query_focus: false,
            jump: false,
            msg: String::new(),
            shot,
            ticks: 0,
            next: None,
            waiting: vec![],
            offset: None,
            tab: 4,
            drafted: 0,
            #[cfg(target_arch = "wasm32")]
            web: Default::default(),
        }
    }
    /// What the drafts are now, as one number: any edit (typing, Enter, Tab, pairs, several cursors, paste, undo)
    /// changes it, whichever way it came in.
    fn drafts_revision(&self) -> u64 {
        use std::hash::{DefaultHasher, Hash, Hasher};
        let mut h = DefaultHasher::new();
        for d in self.docs.iter().filter(|d| d.dirty()) {
            (d.id, &d.path, &d.text, d.encoding as u8, d.force_ending, &d.recovered).hash(&mut h);
        }
        h.finish()
    }
    /// At the end of a frame: whether the drafts changed since the last snapshot, so it is taken again.
    #[cfg_attr(not(any(target_arch = "wasm32", test)), allow(dead_code))]
    fn draft_due(&mut self) -> bool {
        let now = self.drafts_revision();
        std::mem::replace(&mut self.drafted, now) != now
    }
    fn push(&mut self, mut d: Doc) {
        self.seq += 1;
        d.id = self.seq;
        self.i = self.docs.len();
        self.docs.push(d);
        self.focus = true
    }
    fn open(&mut self, p: PathBuf) {
        if is_dir(&p) {
            self.root = Some(p);
            self.side = true;
            return;
        }
        if let Some(i) = self.docs.iter().position(|d| {
            d.path
                .as_ref()
                .is_some_and(|existing| storage::same_file(existing, &p))
        }) {
            self.i = i;
            self.focus = true;
            return;
        }
        #[cfg(not(target_arch = "wasm32"))]
        if fs::metadata(&p).is_ok_and(|m| !m.is_file()) {
            return err("This is not an ordinary file."); // reading a pipe or device could wait forever
        }
        match fs::read(&p).and_then(|raw| formats::decode(&raw).map(|(enc, t)| (raw, enc, t))) {
            Ok((raw, enc, t)) => {
                let (text, endings) = formats::normalize(&t);
                if self.docs.len() == 1
                    && self.docs[0].path.is_none()
                    && self.docs[0].text.is_empty()
                    && !self.docs[0].held
                {
                    self.docs.clear()
                }
                self.push(Doc {
                    path: Some(p),
                    saved: text.clone(),
                    text,
                    disk: Some(raw),
                    encoding: enc,
                    original_encoding: enc,
                    endings,
                    ..Default::default()
                })
            }

            Err(e) => err(e),
        }
    }
    fn save(&mut self, as_new: bool) -> bool {
        let d = &self.docs[self.i];
        let known = d.path.clone().filter(|_| !as_new);
        #[cfg(target_arch = "wasm32")]
        if known.is_none() {
            self.ask_name();
            return false;
        }
        #[cfg(not(target_arch = "wasm32"))]
        let known =
            known.or_else(|| FileDialog::new().set_file_name(d.name()).save_file());
        known.is_some_and(|p| self.save_to(p, false))
    }
    /// Puts a draft a window kept into a tab (see recovery_tab). It stays unsaved until it is saved or discarded, also
    /// when its text is empty or the file's own, so the next snapshot keeps it. Gives whether it is on its file's own
    /// tab; None when the same text is there already.
    #[cfg_attr(not(any(target_arch = "wasm32", test)), allow(dead_code))]
    fn recover(&mut self, path: Option<&Path>, body: String, recovered: Option<String>, from: Option<&str>, encoding: Option<Encoding>, ending: Option<usize>) -> Option<bool> {
        // Two windows may have kept the same file: the second draft gets a tab of its own.
        let (at, opened) = self.recovery_tab(path, &body)?;
        self.i = at;
        let doc = &mut self.docs[self.i];
        if opened {
            doc.disk = draft_baseline(doc.disk.take(), from) // changed meanwhile: unknown, saving asks first
        }
        if path.is_none() && recovered.is_some() {
            doc.recovered = recovered
        }
        doc.text = body;
        doc.held = true;
        if let Some(e) = encoding {
            doc.encoding = e
        }
        doc.force_ending = ending;
        Some(opened)
    }
    /// Where a draft that a closed window kept goes: the file's own tab, or a new untitled one when that tab holds
    /// other unsaved text already (two windows changed the same file), so neither version is lost. Gives the tab
    /// and whether it is the file's own; None when the same text is there already.
    #[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
    fn recovery_tab(&mut self, path: Option<&Path>, text: &str) -> Option<(usize, bool)> {
        let blank = |e: &mut Self| {
            let d = &e.docs[e.i];
            if d.path.is_some() || !d.text.is_empty() || d.held {
                e.push(Doc::default())
            }
            e.i
        };
        let Some(p) = path else { return Some((blank(self), false)) };
        let had = self.docs.iter().position(|d| d.path.as_ref().is_some_and(|q| storage::same_file(q, p)));
        match had {
            Some(i) if self.docs[i].text == text => None,
            Some(i) if self.docs[i].dirty() => {
                self.msg = format!("Two windows changed {}. The other version is in an untitled tab.", self.docs[i].name());
                self.push(Doc::default());
                Some((self.i, false))
            }
            _ => {
                self.open(p.to_owned());
                let own = self.docs[self.i].path.as_ref().is_some_and(|q| storage::same_file(q, p));
                Some(if own { (self.i, true) } else { (blank(self), false) })
            }
        }
    }
    fn save_to(&mut self, p: PathBuf, sure: bool) -> bool {
        if self.docs.iter().enumerate().any(|(i, other)| {
            i != self.i
                && other
                    .path
                    .as_ref()
                    .is_some_and(|path| storage::same_file(path, &p))
        }) {
            err("This file is already open in another tab. Choose a different name.");
            return false;
        }
        #[cfg(target_arch = "wasm32")]
        let other = !self.docs[self.i].path.as_ref().is_some_and(|path| storage::same_file(path, &p));
        let d = &mut self.docs[self.i];
        let current = match fs::read(&p) {
            Ok(data) => Some(data),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
            Err(e) => {
                err(e);
                return false;
            }
        };
        // The system's own save window asks this by itself.
        #[cfg(target_arch = "wasm32")]
        if other && current.is_some() && !sure {
            self.overwrite(&p);
            return false;
        }
        if d.path
            .as_ref()
            .is_some_and(|path| storage::same_file(path, &p))
            && changed_meanwhile(d.disk.as_deref(), current.as_deref())
            && !sure
            && !self.overwrite(&p)
        {
            return false;
        }
        let d = &mut self.docs[self.i];
        let encoded = formats::restore(&d.text, &d.endings, d.force_ending);
        let output = match d.encoding.bytes(&encoded) {
            Ok(v) => v,
            Err(e) => {
                err(e);
                return false;
            }
        };
        if let Err(e) = storage::save(&p, &output, current.as_deref()) {
            err(e);
            return false;
        }
        d.disk = Some(output);
        d.recovered = None;
        d.held = false;
        d.original_encoding = d.encoding;
        d.endings = formats::normalize(&encoded).1;
        d.path = Some(p);
        d.saved = d.text.clone();
        self.msg = "Saved".into();
        true
    }
    #[cfg(not(target_arch = "wasm32"))]
    fn overwrite(&mut self, _: &Path) -> bool {
        MessageDialog::new()
            .set_description("File changed or was removed on disk. Save your version anyway?")
            .set_buttons(MessageButtons::YesNo)
            .show()
            == MessageDialogResult::Yes
    }
    #[cfg(not(target_arch = "wasm32"))]
    fn confirm(&mut self) -> bool {
        let d = &self.docs[self.i];
        if !d.dirty() {
            return true;
        }
        match MessageDialog::new()
            .set_description(format!(
                "Save changes to {} before closing? Choose No to discard.",
                d.name()
            ))
            .set_buttons(MessageButtons::YesNoCancel)
            .show()
        {
            MessageDialogResult::Yes => self.save(false),
            MessageDialogResult::No => true,
            _ => false,
        }
    }
    /// The state of a menu entry that is a switch.
    fn is_on(&self, s: &str) -> Option<bool> {
        Some(match s {
            "Side Bar" => self.side,
            "Minimap" => self.map,
            "Show Tabs" => self.show_tabs,
            "Scroll Tabs" => self.scroll_tabs,
            "Show Full Path" => self.full_path,
            "Word Wrap" => self.wrap.unwrap_or_else(|| rules::wraps(self.docs[self.i].lang())),
            "Line Numbers" => self.numbers,
            "Show Encoding" => self.show_encoding,
            "Show Line Endings" => self.show_endings,
            "Indent Guides" => self.guides,
            "Solid Guides" => self.solid_guides,
            "Show Selected Spaces" => self.whitespace & 2 != 0,
            "Show Selected Tabs" => self.whitespace & 1 != 0,
            "Underline Matching Brackets" => self.brackets,
            "Indent Using Spaces" => self.spaces,
            "Auto Indent" => self.indent,
            "Match Brackets" => self.pairs,
            "Single Column" => self.panes.is_none(),
            "Two Columns" => self.panes.is_some(),
            _ => return None,
        })
    }
    fn drop_tab(&mut self) {
        self.docs.remove(self.i);
        if self.docs.is_empty() {
            self.push(Doc::default())
        }
        self.i = self.i.min(self.docs.len() - 1)
    }
    fn pattern(&self) -> Option<Regex> {
        if self.q.is_empty() {
            return None;
        }
        regex::RegexBuilder::new(&if self.rx {
            self.q.clone()
        } else {
            regex::escape(&self.q)
        })
        .case_insensitive(!self.case)
        .build()
        .ok()
    }
    fn action(&mut self, c: &Context, s: &str) {
        self.msg.clear();
        self.completion.clear();
        if s == "Find in Files…" {
            self.project.stop();
            self.project = Default::default();
        }
        self.focus = true;
        let re = self.pattern();
        let d = &mut self.docs[self.i];
        match s {
            "Add Next Occurrence" | "Select All Occurrences" => {
                d.occurrences(c, s == "Select All Occurrences");
                self.jump = true
            }
            "Split into Lines" => d.split_lines(c),
            "Single Column" => {
                self.panes = None;
                self.active_side = 0
            }
            "Two Columns" => self.split(),
            "Theme…" | "Colors…" => {
                self.panel = s.into();
                self.q.clear();
                self.query_focus = true;
                self.focus = false
            }
            "Show Encoding" => self.show_encoding = !self.show_encoding,
            "Show Tabs" => self.show_tabs = !self.show_tabs,
            "Scroll Tabs" => self.scroll_tabs = !self.scroll_tabs,
            "Show Full Path" => self.full_path = !self.full_path,
            "Previous File" => {
                self.i = if self.i == 0 {
                    self.docs.len() - 1
                } else {
                    self.i - 1
                }
            }
            "Show Line Endings" => self.show_endings = !self.show_endings,
            "Set Encoding…" | "Set Line Endings…" => {
                self.panel = s.into();
                self.focus = false
            }
            "New File" => self.push(Doc::default()),
            "Open File…" => {
                #[cfg(target_arch = "wasm32")]
                self.action(c, "Goto Anything…");
                #[cfg(not(target_arch = "wasm32"))]
                if let Some(ps) = FileDialog::new().pick_files() {
                    for p in ps {
                        self.open(p)
                    }
                }
            }
            "Open Folder…" => {
                #[cfg(target_arch = "wasm32")]
                self.open(web::root());
                #[cfg(not(target_arch = "wasm32"))]
                if let Some(p) = FileDialog::new().pick_folder() {
                    self.open(p)
                }
            }
            "Close Folder" => {
                self.root = None;
                self.side = false
            }
            "Save" | "Save As…" => {
                self.save(s != "Save");
            }
            "Close File" => {
                if self.confirm() {
                    self.drop_tab()
                }
            }
            "Exit" => c.send_viewport_cmd(ViewportCommand::Close),
            "Next File" => self.i = (self.i + 1) % self.docs.len(),
            "Minimap" => self.map = !self.map,
            "Line Numbers" => self.numbers = !self.numbers,
            "Side Bar" => self.side = !self.side,
            "Word Wrap" => self.wrap = Some(!self.wrap.unwrap_or_else(|| rules::wraps(d.lang()))),
            "Auto Indent" => self.indent = !self.indent,
            "Solid Guides" => self.solid_guides = !self.solid_guides,
            "Show Selected Spaces" => self.whitespace ^= 2,
            "Show Selected Tabs" => self.whitespace ^= 1,
            "Indent Guides" => self.guides = !self.guides,
            "Underline Matching Brackets" => self.brackets = !self.brackets,
            "Match Brackets" => self.pairs = !self.pairs,
            "Indent Using Spaces" => self.spaces = !self.spaces,
            "Larger Font" => self.size = (self.size + 1.).min(60.),
            "Smaller Font" => self.size = (self.size - 1.).max(8.),
            "Reset Font" => self.size = 10. * 96. / 72.,
            "Select All" => d.select(c, 0, d.text.len()),
            "Select Line" => {
                let r = d.line();
                d.select(c, r.start, r.end)
            }
            "Duplicate Line" => {
                let r = d.line();
                let mut t = d.text[r.clone()].to_string();
                if !t.ends_with('\n') {
                    t.insert(0, '\n')
                }
                d.text.insert_str(r.end, &t);
                d.select(c, r.end + t.len(), r.end + t.len())
            }
            "Sort Lines" => {
                let mut lines = d.text.lines().collect::<Vec<_>>();
                lines.sort();
                d.text = lines.join("\n") + if d.text.ends_with('\n') { "\n" } else { "" };
                d.select(c, 0, 0)
            }
            "Undo" | "Redo" => c.input_mut(|i| {
                i.events.push(Event::Key {
                    key: Key::Z,
                    physical_key: None,
                    pressed: true,
                    repeat: false,
                    modifiers: Modifiers {
                        shift: s == "Redo",
                        ..Modifiers::COMMAND
                    },
                })
            }),
            "Copy" => c.input_mut(|i| i.events.push(Event::Copy)),
            "Cut" => c.input_mut(|i| i.events.push(Event::Cut)),
            #[cfg(target_arch = "wasm32")]
            "Paste" => web::paste(),
            #[cfg(not(target_arch = "wasm32"))]
            "Paste" => c.send_viewport_cmd(ViewportCommand::RequestPaste),
            "Auto Complete" => self.completion.suggest(c, d, true),
            "Find in Files…" | "Find…" | "Replace…" | "Goto Line…" | "Goto Anything…"
            | "Command Palette…" | "Keyboard Shortcuts" => {
                if s.starts_with("Find") || s.starts_with("Replace") {
                    if d.a != d.b {
                        self.q = d.text[d.range()].into()
                    }
                } else {
                    self.q.clear()
                }
                self.panel = s.into();
                self.query_focus = true;
                self.focus = false
            }
            "Go" => {
                if let Ok(n) = self.q.parse::<usize>() {
                    let pos = if n <= 1 {
                        0
                    } else {
                        d.text
                            .match_indices('\n')
                            .nth(n - 2)
                            .map_or(d.text.len(), |(i, _)| i + 1)
                    };
                    d.select(c, pos, pos);
                    self.jump = true;
                    self.panel.clear()
                }
            }
            "Find Next" | "Previous" | "Replace" | "Replace All" => {
                if let Some(re) = re {
                    if s == "Replace All" {
                        let count = re.find_iter(&d.text).count();
                        d.text = if self.rx {
                            re.replace_all(&d.text, self.repl.as_str())
                        } else {
                            re.replace_all(&d.text, regex::NoExpand(&self.repl))
                        }
                        .into_owned();
                        d.select(c, 0, 0);
                        self.msg = format!("{count} replaced")
                    } else {
                        if s == "Replace"
                            && d.a != d.b
                            && re
                                .find(&d.text[d.range()])
                                .is_some_and(|m| m.range() == (0..d.range().len()))
                        {
                            let t = if self.rx {
                                re.replace(&d.text[d.range()], self.repl.as_str())
                                    .into_owned()
                            } else {
                                self.repl.clone()
                            };
                            d.insert(c, &t, 0)
                        }
                        let m = if s == "Previous" {
                            re.find_iter(&d.text)
                                .filter(|m| m.end() <= d.range().start)
                                .last()
                                .or_else(|| re.find_iter(&d.text).last())
                        } else {
                            re.find_at(&d.text, d.range().end)
                                .or_else(|| re.find(&d.text))
                        };
                        if let Some(m) = m {
                            let r = m.range();
                            d.select(c, r.start, r.end);
                            self.jump = true
                        } else {
                            self.msg = "No matches".into()
                        }
                    }
                } else {
                    self.msg = "Enter a valid search".into()
                }
            }
            "About Slate" => err("Slate • Rust text editor"),
            _ => {}
        }
    }
}
#[cfg(target_arch = "wasm32")]
use web::{is_dir, list_dir};
#[cfg(not(target_arch = "wasm32"))]
fn is_dir(p: &Path) -> bool {
    p.is_dir()
}
/// Folders first, then files; the flag says it can be opened as a folder.
#[cfg(not(target_arch = "wasm32"))]
fn list_dir(p: &Path) -> Vec<(PathBuf, bool)> {
    let mut list = fs::read_dir(p)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .collect::<Vec<_>>();
    list.sort_by_key(|p| (!p.is_dir(), p.clone()));
    list.into_iter()
        .map(|p| {
            let folder = p.is_dir() && !p.is_symlink();
            (p, folder)
        })
        .collect()
}
fn tree(ui: &mut Ui, p: &Path, open: &mut Option<PathBuf>) {
    for (f, folder) in list_dir(p) {
        let label = f.file_name().unwrap().to_string_lossy();
        if folder {
            ui.collapsing(label.as_ref(), |ui| tree(ui, &f, open));
        } else if ui.selectable_label(false, label.as_ref()).clicked() {
            *open = Some(f)
        }
    }
}
/// A line for what was open before it, and what it leaves open: the same words can be a comment.
type Line = (syntax::State, syntax::State, std::sync::Arc<Galley>);
/// Text laid out before, for one way of showing it.
struct Laid {
    how: (u32, u32, u32, usize, Palette),
    text: String,
    galley: std::sync::Arc<Galley>,
    lines: std::collections::HashMap<String, Vec<Line>>,
}
#[derive(Default)]
struct Kept {
    fill: f32,
    list: Vec<Laid>,
}
thread_local! {
    static KEPT: std::cell::RefCell<Kept> = std::cell::RefCell::default();
}
/// The same text again, as in most frames, costs nothing; after a keypress only the changed line is
/// laid out.
fn layout(ui: &Ui, t: &str, w: f32, size: f32, lang: usize, colors: Palette) -> std::sync::Arc<Galley> {
    use std::{collections::HashMap, sync::Arc};
    let ppp = ui.ctx().pixels_per_point();
    let how = (w.to_bits(), size.to_bits(), ppp.to_bits(), lang, colors);
    KEPT.with_borrow_mut(|k| {
        let fill = ui.ctx().fonts(|f| f.font_atlas_fill_ratio());
        if fill < k.fill {
            k.list.clear() // the letters were drawn anew, the old places are gone
        }
        k.fill = fill;
        if let Some(l) = k.list.iter().find(|l| l.how == how && l.text == t) {
            return l.galley.clone();
        }
        // The version of the same file that is most alike: one line more or less, or none.
        let near = (0..k.list.len()).filter(|&i| k.list[i].how == how).min_by_key(|&i| k.list[i].text.len().abs_diff(t.len()));
        let old = near.map(|i| k.list.remove(i).lines).unwrap_or_default();
        let mut lines: HashMap<String, Vec<Line>> = HashMap::with_capacity(old.len() + 1);
        let mut state = syntax::State::default();
        let parts: Vec<Arc<Galley>> = t
            .split('\n')
            .map(|line| {
                let known = |all: &HashMap<String, Vec<Line>>| all.get(line)?.iter().find(|x| x.0 == state).cloned();
                if let Some((_, next, g)) = known(&lines) {
                    state = next;
                    return g;
                }
                let made = known(&old).unwrap_or_else(|| {
                    let mut next = state;
                    let job = line_job(lang, &mut next, line, w, size, colors);
                    (state, next, ui.ctx().fonts_mut(|f| f.layout_job(job)))
                });
                state = made.1;
                let g = made.2.clone();
                lines.entry(line.to_owned()).or_default().push(made);
                g
            })
            .collect();
        let mut job = LayoutJob::default();
        job.wrap.max_width = w;
        job.append(t, 0., TextFormat { font_id: FontId::monospace(size), color: colors.fg, ..Default::default() });
        let galley = Arc::new(Galley::concat(Arc::new(job), &parts, ppp));
        if k.list.len() > 3 {
            k.list.remove(0);
        }
        k.list.push(Laid { how, text: t.into(), galley: galley.clone(), lines });
        galley
    })
}
fn line_job(lang: usize, state: &mut syntax::State, t: &str, w: f32, size: f32, colors: Palette) -> LayoutJob {
    let mut job = LayoutJob::default();
    job.wrap.max_width = w;
    let mut from = 0;
    let mut add = |s: &str, color| job.append(s, 0., TextFormat { font_id: FontId::monospace(size), color, ..Default::default() });
    for (to, kind) in syntax::line(lang, state, t) {
        use syntax::Kind::*;
        let color = match kind {
            Plain => colors.fg,
            Comment => colors.muted,
            Text => colors.string,
            Number => colors.number,
            Keyword => colors.keyword,
            Type => colors.kind,
            Name => colors.function,
        };
        add(&t[std::mem::replace(&mut from, to)..to], color)
    }
    if t.is_empty() {
        add("", colors.fg)
    }
    job
}
impl Editor {
    fn keys(&mut self, c: &Context) {
        if self.completion.keys(c, &mut self.docs[self.i]) {
            return;
        }
        let mut cmd = None;
        c.input_mut(|i| {
            for (k, shift, s) in [
                (Key::P, true, "Command Palette…"),
                (Key::S, true, "Save As…"),
                (Key::D, true, "Duplicate Line"),
                (Key::D, false, "Add Next Occurrence"),
                (Key::L, true, "Split into Lines"),
                (Key::P, false, "Goto Anything…"),
                (Key::N, false, "New File"),
                (Key::O, false, "Open File…"),
                (Key::S, false, "Save"),
                (Key::W, false, "Close File"),
                (Key::Space, false, "Auto Complete"),
                (Key::F, true, "Find in Files…"),
                (Key::F, false, "Find…"),
                (Key::H, false, "Replace…"),
                (Key::G, false, "Goto Line…"),
                (Key::L, false, "Select Line"),
                (Key::Tab, false, "Next File"),
                (Key::PageDown, false, "Next File"),
                (Key::PageUp, false, "Previous File"),
                (Key::Plus, false, "Larger Font"),
                (Key::Equals, false, "Larger Font"),
                (Key::Minus, false, "Smaller Font"),
                (Key::Num0, false, "Reset Font"),
            ] {
                if i.consume_key(
                    Modifiers {
                        shift,
                        ..Modifiers::COMMAND
                    },
                    k,
                ) {
                    cmd = Some(s);
                    break;
                }
            }
            // A browser keeps these keys with Ctrl for itself.
            #[cfg(target_arch = "wasm32")]
            for (k, s) in [(Key::N, "New File"), (Key::W, "Close File"), (Key::Q, "Next File")] {
                if k == Key::Q && i.consume_key(Modifiers::ALT | Modifiers::SHIFT, k) {
                    cmd = Some("Previous File")
                }
                if i.consume_key(Modifiers::ALT, k) {
                    cmd = Some(s)
                }
            }
            if i.consume_key(Modifiers::ALT, Key::Slash) {
                cmd = Some("Auto Complete")
            }
            let layout = Modifiers::ALT | Modifiers::SHIFT;
            if i.consume_key(layout, Key::Num1) {
                cmd = Some("Single Column")
            }
            if i.consume_key(layout, Key::Num2) {
                cmd = Some("Two Columns")
            }
            if i.consume_key(Modifiers::ALT, Key::F3) {
                cmd = Some("Select All Occurrences")
            } else if i.consume_key(Modifiers::NONE, Key::F3) {
                cmd = Some("Find Next")
            }
            if i.consume_key(Modifiers::NONE, Key::F9) {
                cmd = Some("Sort Lines")
            }
            if i.consume_key(Modifiers::NONE, Key::Escape) {
                self.project.stop();
                self.docs[self.i].extra.clear();
                self.panel.clear();
                self.focus = true
            }
        });
        if let Some(s) = cmd {
            self.action(c, s);
            return;
        }
        let d = &mut self.docs[self.i];
        if !c.memory(|m| m.has_focus(Id::unique(d.id))) {
            return;
        }
        if !d.extra.is_empty()
            && d.multi_keys(
                c,
                &if self.spaces {
                    " ".repeat(self.tab)
                } else {
                    "\t".into()
                },
            )
        {
            self.jump = true;
            return;
        }
        if self.indent && c.input_mut(|i| i.consume_key(Modifiers::NONE, Key::Enter)) {
            let prefix = &d.text[d.line().start..d.b];
            let mut t = format!("\n{}", &prefix[..prefix.len() - prefix.trim_start().len()]);
            if prefix.trim_end().ends_with(['{', '[', '(', ':']) {
                t += &if self.spaces {
                    " ".repeat(self.tab.clamp(1, 1024))
                } else {
                    "\t".into()
                }
            }
            d.insert(c, &t, 0)
        }
        if self.spaces && c.input_mut(|i| i.consume_key(Modifiers::NONE, Key::Tab)) {
            let prefix = &d.text[..d.range().start]
                .rsplit('\n')
                .next()
                .unwrap_or_default();
            let col = rules::visual_column(prefix, self.tab);
            d.insert(c, &" ".repeat(rules::tab_advance(col, self.tab)), 0)
        }
        if self.pairs
            && c.input(|i| {
                i.events
                    .iter()
                    .filter(|e| matches!(e, Event::Text(_)))
                    .count()
                    == 1
            })
        {
            let mut pair = None;
            c.input_mut(|i| {
                i.events.retain(|e| {
                    if let Event::Text(t) = e {
                        if t.len() == 1 && "()[]{}\"'".contains(t) {
                            pair = Some(t.clone());
                            return false;
                        }
                    }
                    true
                })
            });
            if let Some(t) = pair {
                if d.a == d.b && d.text[d.b..].starts_with(&t) && ")]}\"'".contains(&t) {
                    d.select(c, d.b + 1, d.b + 1)
                } else if let Some(i) = "([{\"'".find(&t) {
                    let text = format!("{}{}{}", t, &d.text[d.range()], &")]}\"'"[i..i + 1]);
                    d.insert(c, &text, 1)
                } else {
                    d.insert(c, &t, 0)
                }
            }
        }
    }
    fn search(&mut self, ui: &mut Ui) {
        if self.panel == "Theme…" {
            return self.appearance_panel(ui);
        }
        if matches!(self.panel.as_str(), "Set Encoding…" | "Set Line Endings…") {
            let d = &mut self.docs[self.i];
            let mut close = false;
            ui.horizontal_wrapped(|ui| {
                ui.label("On save");
                if self.panel == "Set Encoding…" {
                    for enc in [
                        Encoding::Utf8,
                        Encoding::Bom,
                        Encoding::Le,
                        Encoding::Be,
                        Encoding::Western,
                    ] {
                        if ui
                            .selectable_label(enc == d.encoding, enc.label())
                            .clicked()
                        {
                            d.encoding = enc;
                            close = true
                        }
                    }
                } else {
                    if ui
                        .selectable_label(d.force_ending.is_none(), "Preserve")
                        .clicked()
                    {
                        d.force_ending = None;
                        close = true
                    }
                    for (i, label) in formats::NAMES.iter().enumerate() {
                        if ui
                            .selectable_label(d.force_ending == Some(i), *label)
                            .clicked()
                        {
                            d.force_ending = Some(i);
                            close = true
                        }
                    }
                }
                close |= ui.button("×").clicked();
            });
            if close {
                self.panel.clear();
                self.focus = true
            }
            return;
        }
        if self.panel == "Find in Files…" {
            return self.project_panel(ui);
        }
        let mut action = String::new();
        let mut file = None;
        let go = self.panel == "Goto Line…";
        let find = matches!(self.panel.as_str(), "Find…" | "Replace…");
        let mut enter = false;
        ui.horizontal(|ui| {
            ui.label(self.panel.trim_end_matches('…'));
            let r = ui
                .add(TextEdit::singleline(&mut self.q).desired_width(ui.available_width() * 0.48));
            if self.query_focus {
                r.request_focus();
                self.query_focus = false
            }
            enter = r.lost_focus() && ui.input(|i| i.key_pressed(Key::Enter));
            if find {
                ui.toggle_value(&mut self.case, "Aa").on_hover_text("Capital and small letters must match");
                ui.toggle_value(&mut self.rx, ".*").on_hover_text("Search with patterns (regular expression)");
                if ui.button("Previous").clicked() {
                    action = "Previous".into()
                }
                if ui.button("Find").clicked() || enter {
                    action = "Find Next".into()
                }
            }
            if go && (ui.button("Go").clicked() || enter) {
                action = "Go".into()
            }
            if ui.button("×").clicked() {
                self.panel.clear();
                self.focus = true
            }
        });
        if self.panel == "Replace…" {
            ui.horizontal(|ui| {
                ui.label("With");
                ui.text_edit_singleline(&mut self.repl);
                for s in ["Replace", "Replace All"] {
                    if ui.button(s).clicked() {
                        action = s.into()
                    }
                }
            });
        }
        if !find && !go && !self.panel.is_empty() {
            let q = self.q.to_lowercase();
            ScrollArea::vertical().max_height(190.).show(ui, |ui| {
                if self.panel == "Goto Anything…" {
                    let mut paths = self
                        .docs
                        .iter()
                        .filter_map(|d| d.path.clone())
                        .collect::<Vec<_>>();
                    #[cfg(target_arch = "wasm32")]
                    paths.extend(web::all_files());
                    #[cfg(not(target_arch = "wasm32"))]
                    if let Some(root) = &self.root {
                        let mut todo = vec![root.clone()];
                        let mut n = 0;
                        while let Some(p) = todo.pop() {
                            n += 1;
                            if n > 500 || paths.len() > 10000 {
                                break;
                            }
                            for e in fs::read_dir(p).into_iter().flatten().flatten() {
                                let f = e.path();
                                if f.is_dir() {
                                    if !f.is_symlink()
                                        && !matches!(
                                            e.file_name().to_str(),
                                            Some("target" | ".git" | "node_modules")
                                        )
                                    {
                                        todo.push(f)
                                    }
                                } else {
                                    paths.push(f)
                                }
                            }
                        }
                    }
                    paths.sort();
                    paths.dedup();
                    // The file whose own name fits comes first, then the one nearest the top.
                    paths.sort_by_cached_key(|p| {
                        let own = p.file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
                        (!own.starts_with(&q), !own.contains(&q), p.components().count())
                    });
                    for p in paths {
                        let name = p.to_string_lossy();
                        if name.to_lowercase().contains(&q)
                            && (ui.selectable_label(false, name.as_ref()).clicked() || enter)
                        {
                            file = Some(p);
                            break;
                        }
                    }
                } else {
                    for (group, entries) in MENUS {
                        for &(s, key) in *entries {
                            if !offered(s) {
                                continue;
                            }
                            let key = shortcut(s, key);
                            let name = format!("{group}    /    {s}      {key}");
                            if name.to_lowercase().contains(&q)
                                && (ui.selectable_label(false, name).clicked() || enter)
                            {
                                action = s.into();
                                enter = false
                            }
                        }
                    }
                }
            });
            if file.is_some() || !action.is_empty() {
                self.panel.clear()
            }
        }
        if let Some(p) = file {
            self.open(p)
        }
        if !action.is_empty() {
            self.action(ui.ctx(), &action)
        }
    }
    fn edit(&mut self, ui: &mut Ui, index: usize) {
        let colors = self.colors;
        let active = self.i == index;
        let d = &mut self.docs[index];
        let size = self.size;
        let code = d.syntax();
        let wrap = self.wrap.unwrap_or_else(|| rules::wraps(d.lang()));
        let full = ui.available_rect_before_wrap();
        let gutter = if self.numbers {
            (d.text.lines().count().to_string().len() as f32 * size * 0.65 + 28.).max(52.)
        } else {
            8.
        };
        let map = if self.map && full.width() > 460. && full.width() < 700. {
            72.
        } else if self.map && full.width() >= 700. {
            106.
        } else {
            0.
        };
        let rect = Rect::from_min_max(
            full.min + vec2(gutter, rules::MARGIN),
            full.max - vec2(map + rules::MARGIN, 0.),
        );
        let mut area = ScrollArea::new([!wrap, true])
            .id_salt(d.id)
            .auto_shrink([false, false]);
        if active && let Some(y) = self.offset.take() {
            area = area.vertical_scroll_offset(y)
        }
        let out = ui
            .scope_builder(UiBuilder::new().max_rect(rect), |ui| {
                area.show(ui, |ui| {
                    let mut lay = |u: &Ui, t: &dyn TextBuffer, w: f32| {
                        layout(
                            u,
                            t.as_str(),
                            if wrap { w } else { f32::INFINITY },
                            size,
                            code,
                            colors,
                        )
                    };
                    let id = Id::unique(d.id);
                    if active && self.focus {
                        // In the frame of a click elsewhere, a field gives its focus away again.
                        if ui.input(|i| i.pointer.any_click()) {
                            ui.ctx().request_repaint()
                        } else {
                            ui.memory_mut(|m| m.request_focus(id));
                            self.focus = false
                        }
                    }
                    let row = ui
                        .ctx()
                        .fonts_mut(|f| f.row_height(&FontId::monospace(size)));
                    ui.visuals_mut().selection.bg_fill = colors.selection;
                    ui.visuals_mut().text_cursor.stroke = Stroke::new(1., colors.caret);
                    // Replacing what is selected is a step of its own, also right after typing.
                    if d.a != d.b
                        && ui.input(|i| {
                            i.events.iter().any(|e| {
                                matches!(e, Event::Text(_) | Event::Paste(_) | Event::Cut)
                                    || matches!(e, Event::Key { key: Key::Backspace | Key::Delete | Key::Enter, pressed: true, .. })
                            })
                        })
                    {
                        if let Some(mut st) = TextEdit::load_state(ui.ctx(), id) {
                            if let Some(at) = st.cursor.char_range() {
                                let mut undo = st.undoer();
                                undo.add_undo(&(at, d.text.clone()));
                                st.set_undoer(undo);
                                st.store(ui.ctx(), id)
                            }
                        }
                    }
                    let res = TextEdit::multiline(&mut d.text)
                        .code_editor()
                        .font(FontId::monospace(size))
                        .frame(Frame::NONE)
                        .id(id)
                        .desired_width(rect.width() - 12.)
                        .min_size(vec2(rect.width() - 12., (ui.clip_rect().height() - 8.).max(row)))
                        .desired_rows(1)
                        .layouter(&mut lay)
                        .cursor_at_end(false)
                        .show(ui);
                    // A menu or the search field has the keys: what is selected stays selected.
                    if !res.response.has_focus() {
                        let n = |b: usize| CCursor::new(d.text.get(..b).map_or(0, |t| t.chars().count()));
                        let ours = CCursorRange::two(n(d.a), n(d.b));
                        if res.state.cursor.char_range() != Some(ours) {
                            let mut st = res.state.clone();
                            st.cursor.set_char_range(Some(ours));
                            st.store(ui.ctx(), id);
                        }
                    } else if let Some(r) = res.cursor_range.or_else(|| res.state.cursor.char_range()) {
                        let byte = |i: usize| {
                            d.text
                                .char_indices()
                                .nth(i)
                                .map_or(d.text.len(), |(n, _)| n)
                        };
                        if !d.extra.is_empty()
                            && (res.response.changed()
                                || res.response.clicked()
                                || d.a != byte(r.secondary.index.0)
                                || d.b != byte(r.primary.index.0))
                        {
                            d.extra.clear()
                        }
                        d.a = byte(r.secondary.index.0);
                        d.b = byte(r.primary.index.0);
                        if active && self.jump {
                            ui.scroll_to_rect(
                                res.galley
                                    .pos_from_cursor(r.primary)
                                    .translate(res.galley_pos.to_vec2()),
                                Some(Align::Center),
                            );
                            self.jump = false
                        }
                    }
                    let space = rules::scroll_room(rect.height(), row, 1.);
                    ui.add_space((space - ui.spacing().item_spacing.y).max(0.));
                    if res.response.changed() {
                        self.msg.clear()
                    }
                    res
                })
            })
            .inner;

        let res = out.inner;
        if active {
            if res.response.has_focus()
                && let Some(r) = res.cursor_range
            {
                let cursor = res
                    .galley
                    .pos_from_cursor(r.primary)
                    .translate(res.galley_pos.to_vec2());
                let [top, bottom, extra] = rules::caret(4, 4, 1, false);
                ui.painter_at(rect.expand2(vec2(1., rules::MARGIN)).intersect(full))
                    .vline(
                        cursor.left(),
                        cursor.top() - top..=cursor.bottom() + bottom,
                        Stroke::new(1. + extra, colors.caret),
                    );
            }
            self.completion.draw(ui, d, &res)
        }
        d.paint_extra(
            &ui.painter_at(rect),
            &res.galley,
            res.galley_pos,
            colors.caret,
        );
        self.indicators(ui, index, &res, rect, full);
        if map > 0. {
            let mr = Rect::from_min_max(pos2(rect.right(), full.top()), full.max);
            let p = ui.painter_at(mr);
            let response = ui.interact(
                mr,
                Id::unique(("map", self.docs[index].id)),
                Sense::click_and_drag(),
            );
            let h = out.content_size.y.max(1.);
            let scale = (mr.height() / h).min(2.7 / (size * 1.25));
            if response.hovered() || h > rect.height() + 2. {
                p.rect_filled(
                    Rect::from_min_size(
                        mr.min + vec2(0., out.state.clamped_offset().y * scale),
                        vec2(map, rect.height() * scale),
                    ),
                    0.,
                    self.colors.guide.gamma_multiply(0.3),
                );
            }
            let mut mesh = Mesh::default();
            let mut last = f32::MIN;
            let tone = self.colors.muted.gamma_multiply(0.55);
            let dots = |m: &mut Mesh, from: f32, to: f32, y: f32| {
                m.add_colored_rect(Rect::from_min_max(pos2(from, y), pos2(to, y + 1.5)), tone)
            };
            for row in &res.galley.rows {
                let y = mr.top() + row.pos.y * scale + 3.;
                let mut x = mr.left() + 4.;
                // One thin line for each word, and never two rows on the same dots.
                if y > mr.bottom() {
                    break;
                }
                if y < last + 1.5 {
                    continue;
                }
                last = y;
                let mut word = None;
                for g in &row.glyphs {
                    if x >= mr.right() {
                        break;
                    }
                    if g.chr.is_whitespace() {
                        if let Some(from) = word.take() {
                            dots(&mut mesh, from, x, y)
                        }
                    } else {
                        word.get_or_insert(x);
                    }
                    x += 1.35;
                }
                if let Some(from) = word {
                    dots(&mut mesh, from, x, y)
                }
            }
            p.add(mesh);
            if let Some(pt) = response.interact_pointer_pos() {
                self.offset = Some(((pt.y - mr.top()) / scale - rect.height() / 2.).max(0.));
                ui.ctx().request_repaint()
            }
        }
    }
}
/// Several keys can arrive at once when someone types quickly. Each gets its own turn, or a bracket
/// would land before the line break that was typed first. Gives back what has to wait.
fn one_key(events: &mut Vec<Event>) -> Vec<Event> {
    let (mut key, mut text) = (false, false);
    let at = events.iter().position(|e| match e {
        Event::Key { pressed: true, .. } | Event::Paste(_) | Event::Cut | Event::Copy | Event::Ime(_) => {
            std::mem::replace(&mut key, true) || text
        }
        Event::Text(_) => std::mem::replace(&mut text, true),
        _ => false,
    });
    at.map(|i| events.split_off(i)).unwrap_or_default()
}
impl eframe::App for Editor {
    fn raw_input_hook(&mut self, c: &Context, raw: &mut RawInput) {
        let mut all = std::mem::take(&mut self.waiting);
        all.append(&mut raw.events);
        self.waiting = one_key(&mut all);
        raw.events = all;
        if !self.waiting.is_empty() {
            c.request_repaint()
        }
    }
    fn ui(&mut self, ui: &mut Ui, _: &mut eframe::Frame) {
        self.draw(ui)
    }
}
impl Editor {
    #[cfg(not(target_arch = "wasm32"))]
    fn free(&self) -> bool {
        true
    }
    fn draw(&mut self, ui: &mut Ui) {
        let palette = self.appearance.palette(ui.ctx());
        self.colors = palette;
        if self.applied != Some(palette) || ui.visuals().dark_mode != palette.dark {
            palette.apply(ui.ctx());
            self.applied = Some(palette);
            ui.ctx().request_repaint();
        }
        let visual = ui.ctx().global_style().visuals.clone();
        *ui.visuals_mut() = visual;
        let c = ui.ctx().clone();
        #[cfg(target_arch = "wasm32")]
        self.poll_web(ui);
        #[cfg(not(target_arch = "wasm32"))]
        if c.input(|i| i.viewport().close_requested()) {
            let old = self.i;
            for j in 0..self.docs.len() {
                self.i = j;
                if !self.confirm() {
                    c.send_viewport_cmd(ViewportCommand::CancelClose);
                    break;
                }
            }
            self.i = old
        }
        #[cfg(not(target_arch = "wasm32"))]
        for p in c.input(|i| {
            i.raw
                .dropped_files
                .iter()
                .map(|f| f.path().to_owned())
                .collect::<Vec<_>>()
        }) {
            self.open(p)
        }
        if self.free() && !Popup::is_any_open(&c) {
            self.keys(&c)
        }
        if let Some(s) = self.next.take() {
            self.action(&c, s)
        }
        let current = &self.docs[self.i];
        c.send_viewport_cmd(ViewportCommand::Title(format!(
            "{}{} — Slate",
            current.title(self.full_path),
            if current.dirty() { " •" } else { "" }
        )));
        let mut action = None;
        Panel::top("menu")
            .exact_size(36.)
            .frame(
                Frame::NONE
                    .fill(self.colors.bar)
                    .inner_margin(Margin::symmetric(6, 4)),
            )
            .show(ui, |ui| {
                containers::menu::MenuBar::new().ui(ui, |ui| {
                    for &(name, items) in MENUS {
                        if items.iter().all(|(s, _)| !offered(s)) {
                            continue;
                        }
                        ui.menu_button(name, |ui| {
                            ui.set_min_width(260.);
                            for &(s, key) in items {
                                if !offered(s) {
                                    continue;
                                }
                                // Entries that are switches show a tick, and all names start in line.
                                let switches = items.iter().any(|(s, _)| self.is_on(s).is_some());
                                let pad = if switches { "      " } else { "" };
                                let row = ui.add(
                                    Button::new(format!("{pad}{s}")).shortcut_text(shortcut(s, key)),
                                );
                                let on = self.is_on(s);
                                row.widget_info(|| match on {
                                    Some(on) => WidgetInfo::selected(Role::MenuItemCheckBox, true, on, s),
                                    None => WidgetInfo::labeled(Role::MenuItem, true, s),
                                });
                                if on == Some(true) {
                                    let c = row.rect.left_center() + vec2(15., 0.);
                                    ui.painter().add(Shape::line(
                                        vec![c + vec2(-5., 0.), c + vec2(-1.5, 3.5), c + vec2(5., -4.)],
                                        Stroke::new(1.8, self.colors.accent),
                                    ));
                                }
                                if row.clicked() {
                                    ui.close();
                                    action = Some(s)
                                }
                            }
                        });
                    }
                });
            });
        if action.is_some() {
            self.next = action;
            c.request_repaint()
        }
        Panel::bottom("status")
            .exact_size(30.)
            .frame(
                Frame::NONE
                    .fill(self.colors.bar)
                    .inner_margin(Margin::symmetric(12, 1)),
            )
            .show(ui, |ui| {
                let d = &self.docs[self.i];
                let left = &d.text[..d.b];
                let line = left.matches('\n').count() + 1;
                let col = rules::visual_column(left.rsplit('\n').next().unwrap(), self.tab) + 1;
                ui.horizontal_centered(|ui| {
                    ui.label(
                        RichText::new(if !d.extra.is_empty() {
                            format!("{} selections", d.extra.len() + 1)
                        } else if d.a == d.b {
                            format!("Line {line}, Column {col}")
                        } else {
                            format!("{} characters selected", d.text[d.range()].chars().count())
                        })
                        .size(12.),
                    );
                    ui.label(&self.msg);
                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                        ui.label(RichText::new(d.lang()).size(12.));
                        if self.show_encoding {
                            ui.label(d.encoding.label());
                        }
                        if self.show_endings {
                            let n = d
                                .force_ending
                                .or_else(|| d.endings.first().copied().map(usize::from))
                                .unwrap_or(if cfg!(windows) { 0 } else { 2 });
                            ui.label(
                                if d.force_ending.is_none()
                                    && d.endings.iter().any(|&x| usize::from(x) != n)
                                {
                                    "Mixed"
                                } else {
                                    formats::NAMES[n]
                                },
                            );
                        }
                        ui.add_space(20.);
                        ui.menu_button(
                            format!(
                                "{}: {}",
                                if self.spaces { "Spaces" } else { "Tab Size" },
                                self.tab
                            ),
                            |ui| {
                                ui.checkbox(&mut self.spaces, "Indent Using Spaces");
                                for n in [2, 4, 8] {
                                    ui.selectable_value(&mut self.tab, n, n.to_string());
                                }
                            },
                        );
                    });
                });
            });
        if self.panel == "Colors…" {
            Panel::right("themes")
                .exact_size(270.)
                .frame(Frame::NONE.fill(self.colors.bar).inner_margin(12))
                .show(ui, |ui| self.theme_list(ui));
        } else if !self.panel.is_empty() {
            let panel = Panel::bottom("search").resizable(false);
            let panel = if self.panel == "Find in Files…" {
                panel.exact_size(self.search_height().min(ui.available_height() * 0.5))
            } else {
                panel
            };
            panel
                .frame(Frame::NONE.fill(self.colors.bar).inner_margin(8))
                .show(ui, |ui| self.search(ui));
        }
        if self.side {
            let mut path = None;
            Panel::left("files")
                .resizable(true)
                .default_size(210.)
                .frame(Frame::NONE.fill(self.colors.side).inner_margin(12))
                .show(ui, |ui| {
                    ScrollArea::vertical().show(ui, |ui| {
                        ui.strong("OPEN FILES");
                        ui.add_space(5.);
                        for (i, d) in self.docs.iter().enumerate() {
                            if ui.selectable_label(i == self.i, d.name()).clicked() {
                                self.i = i;
                                self.focus = true
                            }
                        }
                        ui.add_space(18.);
                        ui.strong("FOLDERS");
                        ui.add_space(5.);
                        if let Some(p) = &self.root {
                            CollapsingHeader::new(
                                p.file_name().unwrap_or_default().to_string_lossy().as_ref(),
                            )
                            .default_open(true)
                            .show(ui, |ui| tree(ui, p, &mut path));
                        } else if ui.button("Open Folder…").clicked() {
                            #[cfg(target_arch = "wasm32")]
                            {
                                path = Some(web::root())
                            }
                            #[cfg(not(target_arch = "wasm32"))]
                            {
                                path = FileDialog::new().pick_folder()
                            }
                        }
                    });
                });
            if let Some(p) = path {
                self.open(p)
            }
        }
        let mut close = None;
        if self.show_tabs {
            Panel::top("tabs")
                .exact_size(TAB_HEIGHT + CONNECTOR)
                .frame(Frame::NONE.fill(self.colors.side))
                .show(ui, |ui| {
                    ui.spacing_mut().item_spacing = Vec2::ZERO;
                    ui.horizontal(|ui| {
                        ui.add_space(6.);
                        let space = (ui.available_width() - 40.).max(1.);
                        let step = tab_step(space, self.docs.len(), self.scroll_tabs);
                        ScrollArea::horizontal()
                            .max_width(space)
                            .scroll_bar_visibility(scroll_area::ScrollBarVisibility::AlwaysHidden)
                            .show(ui, |ui| {
                                ui.add_space(TAB_OVERLAP / 2.);
                                for (j, d) in self.docs.iter().enumerate() {
                                    let (r, response) = ui.allocate_exact_size(
                                        vec2(step, TAB_HEIGHT + CONNECTOR),
                                        Sense::click(),
                                    );
                                    response.widget_info(|| WidgetInfo::selected(Role::Button, true, self.i == j, format!("Tab {}", d.name())));
                                    let r = r.expand2(vec2(TAB_OVERLAP / 2., 0.));
                                    let r = Rect::from_min_max(r.min + vec2(0., CONNECTOR), r.max);
                                    let p = ui.painter_at(r);
                                    if self.i == j || response.hovered() {
                                        p.rect_filled(
                                            r,
                                            CornerRadius { nw: 7, ne: 7, sw: 0, se: 0 },
                                            if self.i == j {
                                                self.colors.bg
                                            } else {
                                                self.colors.hover
                                            },
                                        );
                                    }
                                    p.with_clip_rect(
                                        Rect::from_min_max(
                                            r.min + vec2(9., 0.),
                                            r.max - vec2(27., 0.),
                                        )
                                        .intersect(ui.clip_rect()),
                                    )
                                    .text(
                                        r.center() - vec2(5., 0.),
                                        Align2::CENTER_CENTER,
                                        d.name(),
                                        FontId::proportional(13.),
                                        if j == self.i {
                                            self.colors.fg
                                        } else {
                                            self.colors.quiet
                                        },
                                    );
                                    // The cross: lights up under the pointer, turns red and small when pressed.
                                    let spot = Rect::from_center_size(r.right_center() - vec2(17., 0.), Vec2::splat(20.));
                                    let cross = ui
                                        .interact(spot, response.id.with("close"), Sense::click())
                                        .on_hover_cursor(CursorIcon::PointingHand)
                                        .on_hover_text(if d.dirty() { "Close (not saved yet)" } else { "Close" });
                                    cross.widget_info(|| WidgetInfo::labeled(Role::Button, true, format!("Close {}", d.name())));
                                    let glow = c.animate_bool(cross.id, cross.hovered());
                                    let down = c.animate_bool(cross.id.with("down"), cross.is_pointer_button_down_on());
                                    let red = Color32::from_rgb(226, 62, 78);
                                    p.rect_filled(spot.shrink(down * 1.5), 5., red.gamma_multiply(0.16 * glow + 0.6 * down));
                                    if d.dirty() && glow < 0.5 {
                                        p.circle_filled(spot.center(), 4., self.colors.accent);
                                    } else {
                                        let at = if self.i == j { self.colors.fg } else { self.colors.quiet };
                                        let line = Stroke::new(1.6, if down > 0.5 { Color32::WHITE } else { at.lerp_to_gamma(red, glow) });
                                        let h = 4.2 - down * 0.8;
                                        for x in [-h, h] {
                                            p.line_segment([spot.center() + vec2(-x, -h), spot.center() + vec2(x, h)], line);
                                        }
                                    }
                                    if response.clicked_by(PointerButton::Middle)
                                        || cross.clicked()
                                    {
                                        close = Some(j)
                                    } else if response.clicked() {
                                        self.i = j;
                                        self.focus = true
                                    }
                                    if self.focus && j == self.i {
                                        response.scroll_to_me(None)
                                    }
                                }
                            });
                        if ui
                            .add_sized([32., 32.], Button::new(RichText::new("+").size(17.)).frame_when_inactive(false))
                            .on_hover_text("New File")
                            .clicked()
                        {
                            self.push(Doc::default())
                        }
                    });
                });
        }
        if let Some(j) = close {
            self.i = j;
            self.action(&c, "Close File")
        }
        CentralPanel::no_frame()
            .frame(Frame::NONE.fill(self.colors.bg))
            .show(ui, |ui| self.workspace(ui));
        // After this frame's typing, so a draft is never one keystroke behind.
        #[cfg(target_arch = "wasm32")]
        self.after_frame(&c);
        #[cfg(not(target_arch = "wasm32"))]
        if self.shot.is_some() {
            self.ticks += 1;
            c.request_repaint();
            if self.ticks == 120 {
                let path = self.shot.take().unwrap();
                let ctx = c.clone();
                c.send_viewport_cmd(ViewportCommand::Screenshot(ScreenshotCallback::new(
                    move |im| {
                        let pixels: Vec<u8> = im.pixels.iter().flat_map(|p| p.to_array()).collect();
                        image::save_buffer(
                            path,
                            &pixels,
                            im.width() as u32,
                            im.height() as u32,
                            image::ColorType::Rgba8,
                        )
                        .unwrap();
                        ctx.send_viewport_cmd(ViewportCommand::Close);
                        ctx.request_repaint();
                    },
                )));
            }
        }
    }
}
#[cfg(target_arch = "wasm32")]
fn main() {
    web::start()
}
#[cfg(not(target_arch = "wasm32"))]
fn main() -> eframe::Result {
    let mut args = std::env::args_os().skip(1);
    let mut shot = None;
    let mut split = false;
    let mut files = vec![];
    while let Some(arg) = args.next() {
        if arg == "--split" {
            split = true
        } else if arg == "--screenshot" {
            shot = args.next().and_then(|a| a.into_string().ok())
        } else {
            files.push(PathBuf::from(arg))
        }
    }
    let mut opts = eframe::NativeOptions {
        viewport: ViewportBuilder::default()
            .with_inner_size([1100., 720.])
            .with_min_inner_size([620., 360.]),
        ..Default::default()
    };
    if shot.is_some() {
        opts.viewport = opts.viewport.with_active(false);
        #[cfg(target_os = "windows")]
        {
            opts.viewport = opts.viewport.with_window_level(WindowLevel::AlwaysOnBottom);
        }
        #[cfg(target_os = "macos")]
        {
            opts.event_loop_builder = Some(Box::new(|b| {
                use winit::platform::macos::EventLoopBuilderExtMacOS;
                b.with_activate_ignoring_other_apps(false);
            }));
        }
    }
    let fallback = shot.clone().map(|p| (p, files.clone()));
    let result = eframe::run_native(
        "Slate",
        opts,
        Box::new(move |cc| {
            style(&cc.egui_ctx);
            let mut app = Editor::new(shot);
            app.appearance = Appearance::load();
            app.persist_appearance = true;
            for p in files {
                app.open(p)
            }
            if split {
                app.i = 0;
                app.split()
            }
            Ok(Box::new(app))
        }),
    );
    if let (Err(e), Some((path, files))) = (&result, fallback) {
        eprintln!("Display unavailable ({e}), rendering offscreen");
        offscreen::save(path, files, split);
        return Ok(());
    }
    result
}
mod completion;
mod formats;
mod indicators;
#[cfg(not(target_arch = "wasm32"))]
mod offscreen;
mod panes;
mod project;
mod rules;
mod selection;
mod storage;
mod themes;
#[cfg(target_arch = "wasm32")]
mod web;
use formats::Encoding;
fn style(ctx: &Context) {
    look::fonts(ctx);
    Appearance::default().palette(ctx).apply(ctx)
}
/// Whether saving over the file must ask: it is not what this text was read from or saved as, or that is not known.
fn changed_meanwhile(disk: Option<&[u8]>, now: Option<&[u8]>) -> bool {
    disk.is_none() || disk != now
}
/// What a recovered draft was written on top of, as a print of those bytes.
#[cfg_attr(not(any(target_arch = "wasm32", test)), allow(dead_code))]
fn print_of(bytes: &[u8]) -> String {
    use std::hash::{DefaultHasher, Hash, Hasher};
    let mut h = DefaultHasher::new();
    bytes.hash(&mut h);
    format!("{:x}-{}", h.finish(), bytes.len())
}
/// A draft's baseline when it is opened on its file again: the file's bytes when the draft was made on them, otherwise
/// unknown (never "empty": an emptied file would then pass for the draft's own).
#[cfg_attr(not(any(target_arch = "wasm32", test)), allow(dead_code))]
fn draft_baseline(disk: Option<Vec<u8>>, from: Option<&str>) -> Option<Vec<u8>> {
    disk.filter(|b| from == Some(print_of(b).as_str()))
}
#[cfg(test)]
mod tests {
    use super::*;
    fn frame(app: &mut Editor, c: &Context, events: Vec<Event>) {
        let mut result = c.run_ui(
            RawInput {
                events,
                screen_rect: Some(Rect::from_min_size(Pos2::ZERO, vec2(1100., 720.))),
                ..Default::default()
            },
            |ui| app.draw(ui),
        );
        result.textures_delta.clear();
    }
    #[test]
    fn kept_lines_give_the_same_text_places() {
        let ctx = Context::default();
        let colors = Appearance::default().resolve(true);
        let texts = ["", "a\n", "fn a() { \"x\" }\n\n// note\nlet long = 1;\n", "fn a() { \"x\" }\n\n// note!\nlet long = 1;\nend"];
        let mut out = ctx.run_ui(RawInput::default(), |ui| {
            for w in [f32::INFINITY, 60.] {
                for t in texts {
                    let ours = layout(ui, t, w, 13., syntax::named("Rust"), colors);
                    let mut job = LayoutJob::default();
                    job.wrap.max_width = w;
                    job.append(t, 0., TextFormat { font_id: FontId::monospace(13.), ..Default::default() });
                    let whole = ui.ctx().fonts_mut(|f| f.layout_job(job));
                    assert_eq!(ours.text(), t);
                    assert_eq!(ours.rows.len(), whole.rows.len(), "{t:?} {w}");
                    for at in 0..=t.chars().count() {
                        assert_eq!(ours.pos_from_cursor(CCursor::new(at)), whole.pos_from_cursor(CCursor::new(at)), "{t:?} {at}");
                    }
                }
            }
        });
        out.textures_delta.clear();
    }
    #[test]
    fn recovered_drafts_stay_unsaved_until_saved_also_empty_ones() {
        let mut a = Editor::new(None);
        // An older draft of a file emptied before: nothing in it, yet it is the owner's and must not vanish.
        assert_eq!(a.recover(None, String::new(), Some("notes.txt".into()), None, None, None), Some(false));
        let i = a.i;
        assert!(a.docs[i].dirty(), "an empty recovered draft is still unsaved");
        // A second one gets its own tab, never the empty recovered one's.
        assert_eq!(a.recover(None, "more".into(), Some("other.txt".into()), None, None, None), Some(false));
        assert_ne!(a.i, i);
        assert_eq!(a.docs.iter().filter(|d| d.dirty()).count(), 2, "both are in the next snapshot");
        let p = std::env::temp_dir().join(format!("slate-recovered-{}.txt", std::process::id()));
        let _ = fs::remove_file(&p);
        a.i = i;
        assert!(a.save_to(p.clone(), true));
        assert!(!a.docs[i].dirty(), "saved: no draft any more");
        fs::remove_file(p).unwrap();
    }
    #[test]
    fn two_drafts_of_one_file_both_stay() {
        let p = std::env::temp_dir().join(format!("slate-drafts-{}.txt", std::process::id()));
        fs::write(&p, "disk").unwrap();
        let mut a = Editor::new(None);
        let (i, own) = a.recovery_tab(Some(&p), "first window").unwrap();
        assert!(own);
        a.docs[i].text = "first window".into();
        let (j, own) = a.recovery_tab(Some(&p), "second window").unwrap();
        assert!(!own && j != i && a.docs[j].path.is_none());
        a.docs[j].text = "second window".into();
        assert!(a.recovery_tab(Some(&p), "first window").is_none(), "the same text is not shown twice");
        let texts: Vec<_> = a.docs.iter().map(|d| d.text.as_str()).collect();
        assert!(texts.contains(&"first window") && texts.contains(&"second window"), "{texts:?}");
        assert!(a.docs.iter().all(|d| d.dirty()), "both are kept as drafts again");
        fs::remove_file(p).unwrap();
    }
    #[test]
    fn an_unknown_baseline_always_asks() {
        // A draft made on "old" while the file was emptied meanwhile: the empty file is no match for "unknown".
        let base = draft_baseline(Some(b"".to_vec()), Some(&print_of(b"old")));
        assert_eq!(base, None);
        assert!(changed_meanwhile(base.as_deref(), Some(b"")), "an emptied file still asks");
        assert!(changed_meanwhile(None, None), "a removed file asks too");
        assert_eq!(draft_baseline(Some(b"old".to_vec()), Some(&print_of(b"old"))), Some(b"old".to_vec()));
        assert_eq!(draft_baseline(Some(b"".to_vec()), None), None, "a draft that knew no baseline");
        assert!(!changed_meanwhile(Some(b""), Some(b"")), "a file that was empty and still is");
        assert!(changed_meanwhile(Some(b"a"), Some(b"")));
    }
    #[test]
    fn every_edit_is_in_the_next_snapshot() {
        let c = Context::default();
        let mut a = Editor::new(None);
        frame(&mut a, &c, vec![]);
        a.draft_due();
        // Enter, Tab and a paired bracket are taken by the editor itself, leaving no event behind.
        for (e, want) in [(key(Key::Enter, Modifiers::NONE), "\n"), (key(Key::Tab, Modifiers::NONE), "\n\t"), (Event::Text("(".into()), "\n\t()")] {
            frame(&mut a, &c, vec![e]);
            assert_eq!(a.docs[0].text, want);
            assert!(a.draft_due(), "after {want:?}");
            frame(&mut a, &c, vec![]);
            assert!(!a.draft_due(), "nothing new");
        }
        a.docs[0].text.push_str("by another way");
        assert!(a.draft_due());
    }
    #[test]
    fn a_click_beside_a_question_keeps_the_file() {
        let c = Context::default();
        let mut a = Editor::new(None);
        a.docs[0].text = "A".into();
        a.push(Doc { text: "B".into(), ..Default::default() });
        a.i = 0;
        a.split();
        let press = |pos: Pos2| vec![Event::PointerMoved(pos), Event::PointerButton { pos, button: PointerButton::Primary, pressed: true, modifiers: Modifiers::NONE }];
        let run = |a: &mut Editor, enabled: bool, events: Vec<Event>| {
            let mut out = c.run_ui(RawInput { events, screen_rect: Some(Rect::from_min_size(Pos2::ZERO, vec2(1100., 720.))), ..Default::default() }, |ui| {
                ui.add_enabled_ui(enabled, |ui| a.workspace(ui));
            });
            out.textures_delta.clear();
        };
        run(&mut a, true, vec![]);
        run(&mut a, false, press(pos2(900., 300.)));
        assert_eq!(a.i, 0, "a question is open: the other pane must not become the current file");
        run(&mut a, true, vec![Event::PointerButton { pos: pos2(900., 300.), button: PointerButton::Primary, pressed: false, modifiers: Modifiers::NONE }]);
        run(&mut a, true, press(pos2(900., 300.)));
        assert_eq!(a.i, 1, "without a question a click picks the pane");
    }
    #[test]
    fn typing_and_pairs() {
        let c = Context::default();
        let mut a = Editor::new(None);
        frame(&mut a, &c, vec![]);
        for t in ["é", "(", "x", ")"] {
            frame(&mut a, &c, vec![Event::Text(t.into())]);
        }
        assert_eq!(a.docs[0].text, "é(x)");
        a.action(&c, "New File");
        frame(&mut a, &c, vec![]);
        frame(&mut a, &c, vec![Event::Text("new".into())]);
        assert_eq!(a.docs[1].text, "new");
        assert_eq!(a.docs[0].text, "é(x)");
    }
    #[test]
    fn search_unicode_and_wrap() {
        let mut a = Editor::new(None);
        let c = Context::default();
        a.docs[0].text = "日 café CAFÉ".into();
        a.q = "café".into();
        for start in [4, 10, 4] {
            a.action(&c, "Find Next");
            assert_eq!(a.docs[0].a, start);
        }
        a.repl = "tea".into();
        a.action(&c, "Replace All");
        assert_eq!(a.docs[0].text, "日 tea tea");
    }
    #[test]
    fn preserve_line_endings() {
        let mut a = Editor::new(None);
        let p = std::env::temp_dir().join(format!("line-endings-{}.txt", std::process::id()));
        fs::write(&p, "a\r\nb\r\n").unwrap();
        a.open(p.clone());
        assert_eq!(a.docs[0].text, "a\nb\n");
        a.docs[0].text.push('c');
        assert!(a.save(false));
        assert_eq!(fs::read_to_string(&p).unwrap(), "a\r\nb\r\nc");
        fs::remove_file(p).unwrap();
    }
    fn key(key: Key, modifiers: Modifiers) -> Event {
        Event::Key {
            key,
            modifiers,
            physical_key: None,
            pressed: true,
            repeat: false,
        }
    }
    #[test]
    fn a_selection_outlives_other_fields() {
        let c = Context::default();
        let mut app = Editor::new(None);
        app.docs[0].text = "one two".into();
        for _ in 0..3 {
            frame(&mut app, &c, vec![]);
        }
        app.action(&c, "Select All");
        frame(&mut app, &c, vec![]);
        c.memory_mut(|m| m.request_focus(Id::unique("elsewhere")));
        for _ in 0..3 {
            frame(&mut app, &c, vec![]);
        }
        assert_eq!(app.docs[0].range(), 0..7);
    }
    #[test]
    fn undo_brings_back_what_was_just_replaced() {
        let c = Context::default();
        let mut app = Editor::new(None);
        for _ in 0..2 {
            frame(&mut app, &c, vec![]);
        }
        for t in ["one", " two"] {
            frame(&mut app, &c, vec![Event::Text(t.into())]);
        }
        app.action(&c, "Select All");
        frame(&mut app, &c, vec![]);
        frame(&mut app, &c, vec![Event::Text("z".into())]);
        assert_eq!(app.docs[0].text, "z");
        frame(&mut app, &c, vec![key(Key::Z, Modifiers::COMMAND)]);
        assert_eq!(app.docs[0].text, "one two");
    }
    #[test]
    fn quick_typing_keeps_its_order() {
        let c = Context::default();
        let mut app = Editor::new(None);
        frame(&mut app, &c, vec![]);
        let mut events = vec![];
        for t in "f() {(1)}|x".chars() {
            events.push(if t == '|' { key(Key::Enter, Modifiers::NONE) } else { Event::Text(t.into()) })
        }
        while !events.is_empty() {
            let rest = one_key(&mut events);
            frame(&mut app, &c, std::mem::replace(&mut events, rest));
        }
        assert_eq!(app.docs[0].text, "f() {(1)}\nx");
    }
    #[test]
    fn multiple_selections() {
        let c = Context::default();
        let mut app = Editor::new(None);
        app.docs[0].text = "café + café + café".into();
        frame(&mut app, &c, vec![]);
        for _ in 0..3 {
            frame(&mut app, &c, vec![key(Key::D, Modifiers::COMMAND)])
        }
        assert_eq!(app.docs[0].extra.len(), 2);
        for t in ["日", "a"] {
            frame(&mut app, &c, vec![Event::Text(t.into())])
        }
        assert_eq!(app.docs[0].text, "日a + 日a + 日a");
        frame(&mut app, &c, vec![key(Key::Backspace, Modifiers::NONE)]);
        assert_eq!(app.docs[0].text, "日 + 日 + 日");
        frame(&mut app, &c, vec![key(Key::Escape, Modifiers::NONE)]);
        assert!(app.docs[0].extra.is_empty());
    }
    #[test]
    fn tab_navigation_and_geometry() {
        assert_eq!(tab_step(300., 4, true), 170.);
        assert_eq!(tab_step(300., 4, false), 72.5);
        assert_eq!(tab_step(90., 10, false), 38.);
        let c = Context::default();
        let mut app = Editor::new(None);
        app.push(Doc::default());
        app.action(&c, "Show Tabs");
        assert!(!app.show_tabs);
        frame(&mut app, &c, vec![key(Key::PageDown, Modifiers::COMMAND)]);
        assert_eq!(app.i, 0);
        frame(&mut app, &c, vec![key(Key::PageUp, Modifiers::COMMAND)]);
        assert_eq!(app.i, 1);
        app.docs[1].path = Some("src/main.rs".into());
        assert_eq!(app.docs[1].title(false), "main.rs");
        assert!(Path::new(&app.docs[1].title(true)).is_absolute());
    }
    #[test]
    fn split_panes() {
        let c = Context::default();
        let mut app = Editor::new(None);
        frame(&mut app, &c, vec![]);
        frame(
            &mut app,
            &c,
            vec![key(Key::Num2, Modifiers::ALT | Modifiers::SHIFT)],
        );
        assert!(app.panes.is_some());
        frame(&mut app, &c, vec![Event::Text("left".into())]);
        app.action(&c, "Next File");
        frame(&mut app, &c, vec![]);
        frame(&mut app, &c, vec![Event::Text("right".into())]);
        assert_eq!(app.docs[0].text, "left");
        assert_eq!(app.docs[1].text, "right");
        app.docs[1].saved = "right".into();
        app.action(&c, "Close File");
        frame(&mut app, &c, vec![]);
        assert!(app.panes.is_none());
        assert_eq!(app.docs[0].text, "left");
    }
    #[test]
    fn split_lines() {
        let c = Context::default();
        let mut app = Editor::new(None);
        app.docs[0].text = "abc\nxyz\n".into();
        frame(&mut app, &c, vec![]);
        app.action(&c, "Select All");
        app.action(&c, "Split into Lines");
        frame(&mut app, &c, vec![Event::Paste("word".into())]);
        assert_eq!(app.docs[0].text, "word\nword\n");
    }
    #[test]
    fn completion_shortcuts() {
        for k in [Key::Tab, Key::Enter, Key::Escape] {
            let c = Context::default();
            let mut app = Editor::new(None);
            app.docs[0].path = Some("sample.rs".into());
            frame(&mut app, &c, vec![]);
            frame(&mut app, &c, vec![Event::Text("stru".into())]);
            frame(&mut app, &c, vec![key(Key::Space, Modifiers::COMMAND)]);
            frame(&mut app, &c, vec![key(k, Modifiers::NONE)]);
            assert_eq!(
                app.docs[0].text,
                if k == Key::Escape { "stru" } else { "struct" }
            );
        }
    }
    #[test]
    fn search_panel_shortcut() {
        let c = Context::default();
        let mut app = Editor::new(None);
        frame(&mut app, &c, vec![]);
        frame(
            &mut app,
            &c,
            vec![key(Key::F, Modifiers::COMMAND | Modifiers::SHIFT)],
        );
        assert_eq!(app.panel, "Find in Files…");
        frame(&mut app, &c, vec![Event::Text("needle".into())]);
        assert_eq!(app.q, "needle");
        frame(&mut app, &c, vec![key(Key::Escape, Modifiers::NONE)]);
        assert!(app.panel.is_empty());
    }

    #[test]
    fn automatic_completion_delay() {
        let c = Context::default();
        let mut app = Editor::new(None);
        app.docs[0].path = Some("sample.rs".into());
        frame(&mut app, &c, vec![]);
        frame(&mut app, &c, vec![Event::Text("stru".into())]);
        for _ in 0..6 {
            frame(&mut app, &c, vec![]);
        }
        frame(&mut app, &c, vec![key(Key::Tab, Modifiers::NONE)]);
        assert_eq!(app.docs[0].text, "struct");
    }
}
