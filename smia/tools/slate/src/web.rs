// Slate inside Smia: the project's own files, reached through the board's server. What is not saved
// yet is kept in the browser, so changing page or project loses nothing.
use super::*;
use bridge::json;
use std::{cell::RefCell, collections::HashMap, io};

type Listing = (f64, Vec<(PathBuf, bool)>);
thread_local! {
    static NOTICE: RefCell<Option<String>> = const { RefCell::new(None) };
    static STAMPS: RefCell<HashMap<PathBuf, String>> = RefCell::new(HashMap::new());
    static LISTS: RefCell<HashMap<PathBuf, Listing>> = RefCell::new(HashMap::new());
    static FILES: RefCell<Option<(f64, Vec<PathBuf>)>> = const { RefCell::new(None) };
    static PASTED: RefCell<Option<String>> = const { RefCell::new(None) };
    static NOW: RefCell<f64> = const { RefCell::new(0.) };
    /// The drafts as they are after the latest frame, written at once when the page is hidden or left.
    static LATEST: RefCell<Option<String>> = const { RefCell::new(None) };
    /// The version of a file the owner agreed to save over: the save sends exactly this one ("" = no file).
    static PINNED: RefCell<Option<(PathBuf, String)>> = const { RefCell::new(None) };
}
const FRESH: f64 = 5.;
/// Each question is about one tab, by its id, whichever tab is current when it is answered.
enum Ask {
    Name { doc: u64, text: String, then_close: bool },
    /// `stamp` is what lay on the disk when the question came ("" when nothing): a newer change, a removal or a
    /// new file there is a new question.
    Overwrite { doc: u64, path: PathBuf, stamp: String, other: bool, then_close: bool },
    Close { doc: u64 },
}
#[derive(Default)]
pub struct Web {
    ask: Option<Ask>,
    closing: bool,
    kept: f64,
    seen: String,
    looked: f64,
    said: f64,
    /// Drafts of closed windows, removed once they are kept as this window's own.
    taken: Vec<String>,
}
pub fn err(e: impl ToString) {
    NOTICE.set(Some(e.to_string()))
}
fn error(e: bridge::Failed) -> io::Error {
    io::Error::new(
        if e.missing { io::ErrorKind::NotFound } else { io::ErrorKind::Other },
        e.text,
    )
}
/// The project's folder, by its name: all paths in the editor start there.
pub fn root() -> PathBuf {
    PathBuf::from(format!("/{}", bridge::name().replace('/', " ")))
}
fn inside(p: &Path) -> String {
    p.strip_prefix(root()).unwrap_or(p).to_string_lossy().trim_start_matches('/').to_owned()
}
pub fn is_dir(p: &Path) -> bool {
    p == root()
}
fn call(op: &str, p: &Path) -> io::Result<bridge::Value> {
    bridge::ask("edit", &json!({ "op": op, "name": inside(p) })).map_err(error)
}
pub mod fs {
    use super::*;
    pub fn read(p: impl AsRef<Path>) -> io::Result<Vec<u8>> {
        let p = p.as_ref();
        let v = call("read", p).inspect_err(|e| {
            if e.kind() == io::ErrorKind::NotFound {
                STAMPS.with_borrow_mut(|s| s.insert(p.into(), String::new()));
            }
        })?;
        STAMPS.with_borrow_mut(|s| s.insert(p.into(), v["stamp"].as_str().unwrap_or("").into()));
        Ok(bridge::decode(&v["data"]))
    }
}
/// The server compares what is on the disk with what was read here last.
pub fn save(p: &Path, bytes: &[u8], expected: Option<&[u8]>) -> io::Result<()> {
    let mut body = json!({ "op": "save", "name": inside(p), "data": bridge::encode(bytes) });
    // After "Save mine" the server takes only the version the owner was asked about, never a newer one.
    let pinned = PINNED.with_borrow(|v| v.as_ref().filter(|(q, _)| q == p).map(|(_, s)| s.clone()));
    let stamp = match pinned {
        Some(s) => Some(s).filter(|s| !s.is_empty()),
        None => expected.map(|_| STAMPS.with_borrow(|s| s.get(p).cloned()).unwrap_or_default()),
    };
    let new = stamp.is_none();
    if let Some(s) = stamp {
        body["stamp"] = s.into()
    }
    let v = bridge::ask("edit", &body).map_err(error)?;
    STAMPS.with_borrow_mut(|s| s.insert(p.into(), v["stamp"].as_str().unwrap_or("").into()));
    if new {
        forget_lists()
    }
    Ok(())
}
fn stamp_of(p: &Path) -> String {
    STAMPS.with_borrow(|s| s.get(p).cloned()).unwrap_or_default()
}
pub fn paste() {
    bridge::paste(|t| match t {
        Some(t) => PASTED.set(Some(t)),
        None => err("The browser did not allow it. Press Ctrl+V to paste."),
    })
}
fn forget_lists() {
    LISTS.with_borrow_mut(|l| l.clear());
    FILES.set(None)
}
pub fn list_dir(p: &Path) -> Vec<(PathBuf, bool)> {
    let now = NOW.with_borrow(|n| *n);
    if let Some(l) = LISTS.with_borrow(|l| {
        l.get(p).filter(|(at, _)| now - at < FRESH).map(|(_, l)| l.clone())
    }) {
        return l;
    }
    let mut list: Vec<(PathBuf, bool)> = call("list", p)
        .ok()
        .as_ref()
        .and_then(|v| v["items"].as_array())
        .into_iter()
        .flatten()
        .filter(|e| !(e["folder"] == true && e["link"] == true))
        .map(|e| (p.join(e["name"].as_str().unwrap_or("?")), e["folder"] == true))
        .collect();
    list.sort_by_key(|(p, folder)| (!folder, p.clone()));
    LISTS.with_borrow_mut(|l| l.insert(p.into(), (now, list.clone())));
    list
}
pub fn all_files() -> Vec<PathBuf> {
    let now = NOW.with_borrow(|n| *n);
    if let Some(l) = FILES.with_borrow(|f| {
        f.as_ref().filter(|(at, _)| now - at < 30.).map(|(_, l)| l.clone())
    }) {
        return l;
    }
    let list: Vec<PathBuf> = call("files", &root())
        .ok()
        .as_ref()
        .and_then(|v| v["files"].as_array())
        .into_iter()
        .flatten()
        .filter_map(|f| f.as_str().map(|f| root().join(f)))
        .collect();
    FILES.set(Some((now, list.clone())));
    list
}
pub fn batch(from: u64) -> (Vec<(PathBuf, Vec<u8>)>, usize, Option<u64>) {
    let Ok(v) = bridge::ask("edit", &json!({ "op": "batch", "from": from })) else {
        return (vec![], 1, None);
    };
    let files = v["files"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|f| (root().join(f["name"].as_str().unwrap_or("?")), bridge::decode(&f["data"])))
        .collect();
    (files, v["skipped"].as_u64().unwrap_or(0) as usize, v["next"].as_u64())
}
/// Each window keeps its own drafts, so two of them never write over each other. A window that was
/// closed marks its drafts as free (time 0), and the next one takes them up; so does one that has been
/// silent for a while, after a crash.
fn drafts_start() -> String {
    let id = Some(bridge::list()).filter(|l| !l.is_empty()).unwrap_or_else(bridge::project);
    format!("smia-drafts-{id}/")
}
fn drafts_key() -> String {
    drafts_start() + &bridge::session()
}
const SILENT: f64 = 120_000.;
/// Writes the drafts as they are now; `at` 0 frees them for the next window.
fn flush(at: f64) -> bool {
    let Some(text) = LATEST.with_borrow(|l| l.clone()) else { return false };
    if text.is_empty() {
        bridge::remember(&drafts_key(), None)
    } else {
        bridge::remember(&drafts_key(), Some(&format!("{{\"at\":{at},\"drafts\":{text}}}")))
    }
}
/// The page goes away (reload, another project, the window closed): what was typed last goes with the drafts.
fn leave() {
    if flush(0.) {
        return;
    }
    if let Some(mut v) = bridge::recall(&drafts_key()).and_then(|t| t.parse::<bridge::Value>().ok()) {
        v["at"] = 0.into();
        bridge::remember(&drafts_key(), Some(&v.to_string()));
    }
}
pub fn start() {
    bridge::start(|cc| {
        style(&cc.egui_ctx);
        let mut app = Editor::new(None);
        app.appearance = Appearance::load();
        app.persist_appearance = true;
        app.open(root());
        app.restore_drafts();
        bridge::on_leave(leave);
        bridge::on_hidden(|| {
            flush(bridge::clock());
        });
        Box::new(app)
    })
}
impl Editor {
    pub fn free(&self) -> bool {
        self.web.ask.is_none() && NOTICE.with_borrow(|n| n.is_none())
    }
    pub fn ask_name(&mut self) {
        let d = &self.docs[self.i];
        let text = d.path.as_ref().map_or_else(String::new, |p| inside(p));
        self.web.ask = Some(Ask::Name { doc: d.id, text, then_close: self.web.closing })
    }
    /// `stamp_of` is what was read last: a file that was not there is "".
    pub fn overwrite(&mut self, p: &Path) -> bool {
        let d = &self.docs[self.i];
        let other = !d.path.as_ref().is_some_and(|path| path == p);
        self.web.ask = Some(Ask::Overwrite { doc: d.id, path: p.into(), stamp: stamp_of(p), other, then_close: self.web.closing });
        false
    }
    pub fn confirm(&mut self) -> bool {
        if self.docs[self.i].dirty() {
            self.web.ask = Some(Ask::Close { doc: self.docs[self.i].id });
            return false;
        }
        true
    }
    fn drafts_text(&self) -> String {
        let drafts: Vec<_> = self
            .docs
            .iter()
            .filter(|d| d.dirty())
            .map(|d| {
                json!({ "name": d.path.as_ref().map(|p| inside(p)), "text": d.text, "from": d.disk.as_deref().map(print_of), "encoding": d.encoding as u8, "ending": d.force_ending, "recovered": d.recovered })
            })
            .collect();
        if drafts.is_empty() { String::new() } else { json!(drafts).to_string() }
    }
    /// At the end of each frame: what was typed in it is in the snapshot, and now and then on the disk.
    pub fn after_frame(&mut self, c: &Context) {
        let now = c.input(|i| i.time);
        // Compared by revision, not by events left over: Enter, Tab, pairs and several cursors take theirs.
        if self.draft_due() || LATEST.with_borrow(|l| l.is_none()) {
            LATEST.set(Some(self.drafts_text()))
        }
        if now - self.web.kept > 0.3 {
            self.web.kept = now;
            self.keep_drafts()
        } else if self.docs.iter().any(|d| d.dirty()) {
            c.request_repaint_after(std::time::Duration::from_millis(320))
        }
    }
    fn keep_drafts(&mut self) {
        let text = self.drafts_text();
        LATEST.set(Some(text.clone()));
        let now = bridge::clock();
        // Said again now and then, so that other windows see this one is still here.
        if text == self.web.seen && self.web.taken.is_empty() && (text.is_empty() || now - self.web.said < 20_000.) {
            return;
        }
        self.web.said = now;
        let kept = format!("{{\"at\":{now},\"drafts\":{text}}}");
        if !bridge::remember(&drafts_key(), Some(kept.as_str()).filter(|_| !text.is_empty())) {
            self.msg = "Too big to keep as a draft. Save before you leave this page.".into()
        } else {
            for key in self.web.taken.drain(..) {
                bridge::remember(&key, None);
            }
        }
        self.web.seen = text
    }
    fn restore_drafts(&mut self) {
        let mine = drafts_key();
        let mut drafts = vec![];
        for key in bridge::kept(&drafts_start()) {
            let Some(v) = bridge::recall(&key).and_then(|t| t.parse::<bridge::Value>().ok()) else { continue };
            if key == mine || bridge::clock() - v["at"].as_f64().unwrap_or(0.) > SILENT {
                drafts.extend(v["drafts"].as_array().cloned().unwrap_or_default());
                if key != mine {
                    self.web.taken.push(key)
                }
            }
        }
        // As they were kept before each window had its own. Their project is not known (a project's key can have
        // been given to another folder since), so they are recovered copies of their own, never put on this
        // project's files: the owner saves one under a name if it belongs here.
        let old = format!("smia-drafts-{}", bridge::project());
        if let Some(text) = bridge::recall(&old) {
            drafts.extend(json_list(&text).into_iter().map(|mut d| {
                let name = d["name"].as_str().map(String::from).or_else(|| d["recovered"].as_str().map(String::from));
                d["recovered"] = name.unwrap_or_else(|| "older draft".into()).into();
                d["name"] = bridge::Value::Null;
                d
            }));
            self.web.taken.push(old)
        }
        for d in drafts {
            let body = d["text"].as_str().unwrap_or_default().to_owned();
            let path = d["name"].as_str().map(|name| root().join(name));
            let recovered = d["recovered"].as_str().map(String::from);
            let encoding = d["encoding"].as_u64().and_then(|n| Encoding::from_number(n as u8));
            let ending = d["ending"].as_u64().map(|n| n as usize).filter(|n| *n < 4);
            let Some(opened) = self.recover(path.as_deref(), body, recovered.clone(), d["from"].as_str(), encoding, ending) else { continue };
            if !opened {
                NOTICE.set(None) // the file is gone; its text is not
            }
            if path.is_none() && recovered.is_some() {
                self.msg = "An older draft whose project is not known is in its own tab, marked Recovered. Save it under a name if it belongs here.".into()
            }
        }
    }
    /// Agents change files too: a tab without changes of your own follows the disk.
    fn follow(&mut self, c: &Context) {
        let d = &self.docs[self.i];
        let Some(p) = d.path.clone() else { return };
        let before = STAMPS.with_borrow(|s| s.get(&p).cloned()).unwrap_or_default();
        let Ok(v) = bridge::ask("edit", &json!({ "op": "read", "name": inside(&p), "seen": before })) else {
            return;
        };
        if v["same"] == true {
            return;
        }
        if d.dirty() {
            self.msg = "This file was changed somewhere else meanwhile".into();
            return;
        }
        let raw = bridge::decode(&v["data"]);
        let Ok((enc, t)) = formats::decode(&raw) else { return };
        let (text, endings) = formats::normalize(&t);
        STAMPS.with_borrow_mut(|s| s.insert(p, v["stamp"].as_str().unwrap_or("").into()));
        let d = &mut self.docs[self.i];
        let mut at = d.b.min(text.len());
        while !text.is_char_boundary(at) {
            at -= 1
        }
        d.saved = text.clone();
        d.text = text;
        d.disk = Some(raw);
        d.encoding = enc;
        d.original_encoding = enc;
        d.endings = endings;
        d.select(c, at, at);
        self.msg = "Updated from the disk".into()
    }
    pub fn poll_web(&mut self, ui: &mut Ui) {
        self.look_around(ui);
        if !self.free() {
            ui.disable()
        }
    }
    fn look_around(&mut self, ui: &mut Ui) {
        let c = ui.ctx().clone();
        let now = c.input(|i| i.time);
        NOW.set(now);
        c.request_repaint_after(std::time::Duration::from_secs(3));
        let woken = bridge::woken();
        if woken {
            forget_lists()
        }
        if woken || now - self.web.looked > 3. {
            self.web.looked = now;
            if self.free() {
                self.follow(&c)
            }
        }
        if let Some(t) = PASTED.take() {
            c.input_mut(|i| i.events.push(Event::Paste(t)));
            self.focus = true
        }
        // A question on the screen is about the file that is open: another one waits for it.
        if self.free()
            && let Some(name) = bridge::asked_file()
        {
            self.open(root().join(name))
        }
        if let Some(text) = NOTICE.with_borrow(|n| n.clone()) {
            let mut done = false;
            dialog(&c, "Slate", |ui| {
                ui.label(text);
                ui.add_space(8.);
                done = ui.button("OK").clicked() || ui.input(|i| i.key_pressed(Key::Escape))
            });
            if done {
                NOTICE.set(None)
            }
            return;
        }
        self.ask_web(&c)
    }
    fn ask_web(&mut self, c: &Context) {
        let Some(mut ask) = self.web.ask.take() else { return };
        // The tab the question is about; when it is gone, so is the question.
        let (Ask::Name { doc, .. } | Ask::Overwrite { doc, .. } | Ask::Close { doc }) = &ask;
        let Some(at) = self.docs.iter().position(|d| d.id == *doc) else {
            self.web.closing = false;
            return;
        };
        let (mut yes, mut no, mut cancel) = (false, false, c.input(|i| i.key_pressed(Key::Escape)));
        match &mut ask {
            Ask::Name { text, .. } => dialog(c, "Save as", |ui| {
                ui.label("Name in the project, such as notes.txt or src/main.rs");
                let r = ui.add(TextEdit::singleline(text).desired_width(380.));
                if !r.has_focus() && !r.lost_focus() {
                    r.request_focus()
                }
                yes = r.lost_focus() && ui.input(|i| i.key_pressed(Key::Enter));
                ui.add_space(8.);
                ui.horizontal(|ui| {
                    yes |= ui.button("Save").clicked();
                    cancel |= ui.button("Cancel").clicked()
                });
                yes &= !text.trim().is_empty()
            }),
            Ask::Overwrite { other, path, .. } => dialog(c, if *other { "There is a file with that name" } else { "Changed meanwhile" }, |ui| {
                ui.label(if *other {
                    format!("{} exists already.\nReplace it with this text?", inside(path))
                } else {
                    "This file was changed or removed somewhere else, for example by an agent.\nSave your version over it?".into()
                });
                ui.add_space(8.);
                ui.horizontal(|ui| {
                    yes = ui.button(if *other { "Replace it" } else { "Save mine" }).clicked();
                    cancel |= ui.button("Cancel").clicked()
                });
            }),
            Ask::Close { .. } => {
                let name = self.docs[at].name();
                dialog(c, "Not saved yet", |ui| {
                    ui.label(format!("Save changes to {name} before closing?"));
                    ui.add_space(8.);
                    ui.horizontal(|ui| {
                        yes = ui.button("Save").clicked();
                        no = ui.button("Don't save").clicked();
                        cancel |= ui.button("Cancel").clicked()
                    });
                })
            }
        }
        if cancel {
            self.web.closing = false;
            self.focus = true;
            return;
        }
        if !yes && !no {
            self.web.ask = Some(ask);
            return;
        }
        self.i = at; // whatever was clicked meanwhile, the answer is for this tab
        let (saved, close) = match ask {
            Ask::Name { text, then_close, .. } => {
                self.web.closing = then_close;
                let p = root().join(text.trim().trim_start_matches('/'));
                (self.save_to(p, false), then_close)
            }
            Ask::Overwrite { path, stamp, then_close, .. } => {
                self.web.closing = then_close;
                match fs::read(&path) {
                    Err(e) if e.kind() != io::ErrorKind::NotFound => {
                        err(e);
                        (false, then_close)
                    }
                    // Changed, removed or made anew since the question: ask about what is there now.
                    _ if stamp_of(&path) != stamp => {
                        self.overwrite(&path);
                        (false, then_close)
                    }
                    _ => {
                        PINNED.set(Some((path.clone(), stamp)));
                        let saved = self.save_to(path, true);
                        PINNED.set(None);
                        (saved, then_close)
                    }
                }
            }
            Ask::Close { .. } if no => (true, true),
            Ask::Close { .. } => {
                self.web.closing = true;
                (self.save(false), true)
            }
        };
        if saved && close {
            self.drop_tab()
        }
        if self.web.ask.is_none() {
            self.web.closing = false
        }
        self.focus = true
    }
}
fn json_list(text: &str) -> Vec<bridge::Value> {
    text.parse::<bridge::Value>().ok().and_then(|v| v.as_array().cloned()).unwrap_or_default()
}
fn dialog(c: &Context, title: &str, add: impl FnOnce(&mut Ui)) {
    Window::new(title)
        .collapsible(false)
        .resizable(false)
        .anchor(Align2::CENTER_CENTER, Vec2::ZERO)
        .show(c, |ui| add(ui));
}
