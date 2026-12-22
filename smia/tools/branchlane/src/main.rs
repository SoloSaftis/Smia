#[cfg(not(target_arch = "wasm32"))]
mod log;
#[cfg(not(target_arch = "wasm32"))]
mod offscreen;
mod repo;
#[cfg(target_arch = "wasm32")]
mod web;
use eframe::egui::*;
use repo::*;
#[cfg(not(target_arch = "wasm32"))]
use std::process::ExitCode;
use std::{path::PathBuf, sync::mpsc};
const BLUE: Color32 = look::MAIN;
#[cfg(not(target_arch = "wasm32"))]
const INK: Color32 = look::DARK.side;
#[cfg(not(target_arch = "wasm32"))]
const GRAY: Color32 = look::LIGHT.muted;
#[cfg(not(target_arch = "wasm32"))]
const PAPER: Color32 = look::LIGHT.bg;
#[cfg(not(target_arch = "wasm32"))]
const MINT: Color32 = look::DARK.on;
#[cfg(target_arch = "wasm32")]
fn main() {
    web::start()
}
#[cfg(not(target_arch = "wasm32"))]
fn main() -> ExitCode {
    let mut app = App::default();
    let mut args = std::env::args_os().skip(1);
    while let Some(a) = args.next() {
        if a == "--log" {
            return log::run();
        } else if a == "--screenshot" {
            app.shot = args.next().map(Into::into)
        } else {
            app.open(a.into())
        }
    }
    if app.dir.is_none()
        && app.status.is_empty()
        && git(std::path::Path::new("."), &["rev-parse", "--show-toplevel"]).is_ok()
    {
        app.open(".".into())
    }
    let mut viewport = ViewportBuilder::default()
        .with_inner_size([1180., 740.])
        .with_min_inner_size([900., 560.]);
    if app.shot.is_some() {
        viewport = viewport.with_active(false);
        #[cfg(windows)]
        {
            viewport = viewport.with_window_level(WindowLevel::AlwaysOnBottom);
        }
    }
    #[allow(unused_mut)]
    let mut opts = eframe::NativeOptions {
        viewport,
        ..Default::default()
    };
    #[cfg(target_os = "macos")]
    if app.shot.is_some() {
        opts.event_loop_builder = Some(Box::new(|b| {
            use winit::platform::macos::EventLoopBuilderExtMacOS;
            b.with_activate_ignoring_other_apps(false);
        }));
    }
    let fallback = (app.shot.clone(), app.dir.clone(), app.status.clone());
    if let Err(e) = eframe::run_native(
        "Branchlane",
        opts,
        Box::new(move |cc| {
            look::fonts(&cc.egui_ctx);
            look::apply(&cc.egui_ctx, false);
            Ok(Box::new(app))
        }),
    ) {
        eprintln!("{e}");
        if let (Some(path), dir, status) = fallback {
            let mut preview = App::default();
            preview.status = status;
            if let Some(dir) = dir {
                preview.open(dir)
            }
            return offscreen::save(preview, path);
        }
        return ExitCode::FAILURE;
    }
    ExitCode::SUCCESS
}
#[derive(Default)]
#[cfg_attr(target_arch = "wasm32", allow(dead_code))]
struct App {
    dir: Option<PathBuf>,
    shot: Option<PathBuf>,
    frame: u32,
    status: String,
    branch: String,
    refs: Vec<String>,
    history: Vec<Commit>,
    changes: Vec<Change>,
    status_failed: bool,
    merging: bool,
    selected: String,
    file: Option<Change>,
    patch: String,
    query: String,
    message: String,
    new_branch: String,
    url: String,
    cloning: bool,
    count: usize,
    filter: String,
    confirm: Option<Vec<String>>,
    /// For a Push question: where that remote really sends to, as shown, and as Git has it (the push is bound to it).
    confirm_urls: Vec<String>,
    confirm_raw_urls: Vec<String>,
    /// Inside Smia: Git's output for this change was no UTF-8, so the text shown is not the bytes (no parts then).
    #[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
    patch_lossy: bool,
    /// What runs once the job going on now ends well: the merge after Pull has looked at the server.
    then: Option<Vec<String>>,
    worker: Option<mpsc::Receiver<Result>>,
    destination: Option<PathBuf>,
    focus_search: bool,
    running: String,
    /// Show the newest commit when the news is there.
    newest: bool,
    failed: bool,
    opening: bool,
    remote: bool,
    apart: (usize, usize),
    #[cfg(target_arch = "wasm32")]
    news: web::News,
    #[cfg(target_arch = "wasm32")]
    github: web::GitHub,
}
/// Light, or dark when Smia around it is dark.
static DARK: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
fn tone(light: Color32, dark: Color32) -> Color32 {
    if DARK.load(std::sync::atomic::Ordering::Relaxed) {
        dark
    } else {
        light
    }
}
fn colors() -> look::Colors {
    look::colors(DARK.load(std::sync::atomic::Ordering::Relaxed))
}
fn ink() -> Color32 {
    colors().fg
}
fn gray() -> Color32 {
    colors().muted
}
fn blue() -> Color32 {
    colors().on
}
fn paper() -> Color32 {
    colors().side
}
fn sheet() -> Color32 {
    colors().bg
}
/// The colours of the branches in the picture of the history.
fn lane(i: usize) -> Color32 {
    let c = colors();
    [
        c.on,
        tone(Color32::from_rgb(107, 63, 196), Color32::from_rgb(188, 162, 255)),
        c.warn,
        tone(Color32::from_rgb(10, 105, 120), Color32::from_rgb(105, 205, 214)),
    ][i % 4]
}
const SERVER: &str = "This project has no place on a server, such as GitHub, yet";
const SIDES: [f32; 2] = if cfg!(target_arch = "wasm32") { [180., 270.] } else { [192., 355.] };
const GONE: &str = "The branch this one follows is gone from the server (deleted there), so there is nothing to pull. Push sends this branch there again.";
/// What a Git command does, in everyday words.
/// What happened, in plain words; Git's own words only when nothing better is known.
fn said(what: &str, r: Result) -> String {
    let (ok, text) = match &r {
        Ok(s) => (true, s.trim()),
        Err(s) => (false, s.trim()),
    };
    let low = text.to_lowercase();
    let has = |s: &str| low.contains(s);
    let known = if ok {
        match what {
            "push" if has("up-to-date") => "The server has everything already.",
            "push" => "Sent to the server.",
            "pull" if has("already up to date") => "Nothing new on the server.",
            "pull" => "The server's news is here now.",
            "fetch" => "Looked at the server.",
            "commit" => "Saved as a new version.",
            "merge" if has("already up to date") => "All of it is in this branch already.",
            "merge" => "Merged.",
            "switch" => "You are on the other branch now.",
            "stash" => "Done.",
            "cherry-pick" => "Copied onto this branch.",
            "revert" => "Undone with a new commit.",
            _ => "Done",
        }
    } else if has("not possible to fast-forward") || has("diverging branches") || has("have diverged") {
        "The server has new commits and so do you. Press Pull again to bring them together."
    } else if text == GONE || has("no such ref was fetched") {
        GONE
    } else if has("fetch first") || has("non-fast-forward") {
        "The server has commits you do not have yet. Press Pull first."
    } else if has("would be overwritten") || has("commit your changes or stash") {
        "Your unfinished changes are in the way. Commit them or put them aside first."
    } else if has("conflict") {
        "Both sides changed the same lines. Open the marked files, choose what stays, then stage them."
    } else if has("already exists") {
        "That name is taken already."
    } else if has("could not read username") || has("authentication failed") || has("permission denied") {
        "The server did not let you in. Sign in to GitHub first (gh auth login)."
    } else if has("could not resolve host") || has("unable to access") {
        "The server cannot be reached. Is the internet on?"
    } else {
        ""
    };
    if !known.is_empty() {
        return known.into();
    }
    let own: Vec<_> = text.lines().filter(|l| !l.starts_with("hint:") && !l.trim().is_empty()).collect();
    own.join("\n")
}
fn plain(a: &[String]) -> String {
    let last = a.last().map_or("", |s| s.trim_start_matches("refs/heads/"));
    match (a[0].as_str(), a.get(1).map_or("", |s| s.as_str())) {
        ("push", _) => match push_target(a) {
            Some((remote, to, commit)) => format!("Send this branch up to commit {} to the branch {to} on {remote}, where others may see them. No other branch is sent.", &commit[..commit.len().min(10)]),
            None => "Send this branch and its commits to the server, where others may see them.".into(),
        },
        ("pull", _) => "Take in what is new on the server. Stops when it collides with your work.".into(),
        ("fetch", _) => "Look what is new on the server. Your files stay as they are.".into(),
        ("stash", "push") => "Put your unfinished changes aside. You find them on the left, under Put aside.".into(),
        ("stash", _) => "Bring back the changes you put aside.".into(),
        ("switch", "-c") => format!("Make the new branch {last} and go to it."),
        ("switch", _) => format!("Go to the branch {last}. The files change to how they are there."),
        ("merge", _) if last == "@{upstream}" => "Look what is new on the server, then bring its new commits together with yours, as one more commit. Your work stays.".into(),
        ("merge", _) if last.starts_with("refs/remotes/") => "Bring the new commits from the server together with yours, as one more commit. Your work stays.".into(),
        ("merge", _) => format!("Bring the work of {last} into this branch."),
        ("add", _) => "Put all changes in the next commit.".into(),
        ("reset", _) => "Take everything out of the next commit. Your files stay as they are.".into(),
        ("checkout", "--ours") => format!("Keep this branch's version of {last}."),
        ("checkout", _) => format!("Take the other branch's version of {last}."),
        ("cherry-pick", _) => "Copy this commit onto the branch you are on.".into(),
        ("revert", _) => "Undo this commit with a new one. The old one stays in the history.".into(),
        _ => "Run this Git command.".into(),
    }
}
fn primary(ui: &mut Ui, label: &str) -> bool {
    ui.add(
        Button::new(RichText::new(label).color(Color32::WHITE).strong())
            .fill(BLUE)
            .min_size(vec2(88., 29.)),
    )
    .clicked()
}
fn cap(ui: &mut Ui, s: &str) {
    ui.add_space(9.);
    ui.label(RichText::new(s).size(11.).strong().color(gray()));
    ui.add_space(4.);
}
fn panel(c: Color32) -> Frame {
    Frame::new().fill(c).inner_margin(12)
}
impl App {
    fn open(&mut self, path: PathBuf) {
        match git(&path, &["rev-parse", "--show-toplevel"]) {
            Ok(root) => {
                self.dir = Some(root.trim_end_matches('\n').into());
                self.count = 300;
                self.selected.clear();
                self.query.clear();
                self.filter.clear();
                self.message.clear();
                self.new_branch.clear();
                self.file = None;
                self.status.clear();
                self.opening = true;
                self.refresh();
            }
            Err(e) => self.status = e,
        }
    }
    #[cfg(not(target_arch = "wasm32"))]
    fn pick(&mut self, init: bool) {
        if let Some(p) = rfd::FileDialog::new().pick_folder() {
            if init {
                if let Err(e) = git(&p, &["init"]) {
                    self.status = e;
                    return;
                }
            }
            self.open(p)
        }
    }
    /// Git's news. Inside Smia it comes in the background and what is shown stays until then.
    #[cfg(not(target_arch = "wasm32"))]
    fn refresh(&mut self) {
        let Some(d) = self.dir.clone() else { return };
        let all = Overview {
            branch: git(&d, &["symbolic-ref", "--short", "HEAD"]).unwrap_or_default(),
            refs: git(
                &d,
                &[
                    "for-each-ref",
                    "--format=%(refname)",
                    "refs/heads",
                    "refs/remotes",
                    "refs/tags",
                    "refs/stash",
                ],
            )
            .unwrap_or_default()
            .lines()
            .map(String::from)
            .collect(),
            history: history(&log(&d, self.count, &self.filter).unwrap_or_default()),
            merging: git(&d, &["rev-parse", "--verify", "--quiet", "MERGE_HEAD"]).is_ok(),
            changes: Some(status(&d).map(|s| changes(&s))),
            remote: git(&d, &["remote"]).is_ok_and(|r| !r.trim().is_empty()),
            apart: git(&d, &["rev-list", "--left-right", "--count", "@{upstream}...HEAD"])
                .map(|t| apart(&t))
                .unwrap_or_default(),
        };
        self.show(all)
    }
    fn show(&mut self, all: Overview) {
        self.branch = match all.branch.trim() {
            "" => "Detached HEAD".into(),
            b => b.into(),
        };
        self.refs = all.refs;
        self.history = all.history;
        self.merging = all.merging;
        self.remote = all.remote;
        self.apart = all.apart;
        self.status_failed = false;
        self.changes = match all.changes {
            Some(Ok(c)) => c,
            Some(Err(e)) => {
                self.status_failed = true;
                self.status = e;
                vec![]
            }
            None => vec![],
        };
        let opening = std::mem::take(&mut self.opening) && self.changes.is_empty();
        if std::mem::take(&mut self.newest) || opening {
            if let Some(c) = self.history.first() {
                return self.select(c.id.clone());
            }
        }
        if self.selected.is_empty() {
            self.working(
                self.file
                    .clone()
                    .filter(|c| self.changes.contains(c))
                    .or_else(|| self.changes.iter().find(|c| c.code != '?').cloned())
                    .or_else(|| self.changes.first().cloned()),
            )
        }
    }
    fn working(&mut self, c: Option<Change>) {
        self.selected.clear();
        if self.file != c {
            self.patch.clear()
        }
        self.file = c;
        match self.file.clone() {
            Some(f) => self.load_diff(&f),
            None => self.patch.clear(),
        }
    }
    #[cfg(not(target_arch = "wasm32"))]
    fn load_diff(&mut self, f: &Change) {
        self.patch = diff(self.dir.as_ref().unwrap(), f).unwrap_or_else(|e| e)
    }
    fn select(&mut self, id: String) {
        if self.selected != id {
            self.patch = "Loading…".into() // never the last commit's changes under this one's name
        }
        self.selected = id;
        self.file = None;
        let id = self.selected.clone();
        let args = [
            "show",
            "--no-ext-diff",
            "--no-textconv",
            "--format=%s%n%an  <%ae>%n%ad%n%b",
            "--date=short",
            "--diff-merges=first-parent",
            "--stat",
            "-p",
            &id,
        ];
        #[cfg(target_arch = "wasm32")]
        self.load(bridge::json!({ "args": args }), false);
        #[cfg(not(target_arch = "wasm32"))]
        {
            self.patch = git(self.dir.as_ref().unwrap(), &args).unwrap_or_else(|e| e)
        }
    }
    fn finish(&mut self, what: &str, r: Result) {
        self.failed = r.is_err();
        self.status = said(what, r);
        self.refresh()
    }
    fn run(&mut self, a: &[&str]) {
        // Inside Smia a hook or a slow disk must not hold up the whole page.
        #[cfg(target_arch = "wasm32")]
        return self.network(
            a.iter().map(|s| s.to_string()).collect(),
            self.dir.clone().unwrap(),
        );
        #[cfg(not(target_arch = "wasm32"))]
        {
            let r = git(self.dir.as_ref().unwrap(), a);
            self.after(a[0], r)
        }
    }
    fn after(&mut self, what: &str, r: Result) {
        if !matches!(what, "push" | "pull" | "fetch") && (r.is_ok() || what == "merge") {
            if what == "commit" {
                self.message.clear()
            }
            if what == "switch" && r.is_ok() {
                self.new_branch.clear();
                self.filter.clear()
            }
            self.selected.clear()
        }
        self.finish(what, r)
    }
    /// Push, Pull and the other buttons at the top: each asks before it does anything.
    fn press(&mut self, what: &str, args: &[&str]) {
        match what {
            "push" => {
                let dir = self.dir.clone().unwrap();
                let plan = match self.branch.as_str() {
                    "Detached HEAD" => Err("Only a branch can be sent. Go to one first.".to_string()),
                    b => push_plan(&dir, b),
                };
                match plan {
                    Ok(a) => {
                        self.confirm_raw_urls = push_target(&a).map(|t| raw_push_urls(&dir, t.0)).unwrap_or_default();
                        self.confirm_urls = self.confirm_raw_urls.iter().map(|u| shown_url(u)).collect();
                        self.confirm = Some(a)
                    }
                    Err(e) => {
                        self.failed = true;
                        self.status = e
                    }
                }
            }
            // New commits on both sides: Pull alone would refuse. "apart" counts against the branch this
            // one follows, so that is the one to merge, after looking at the server again (see go).
            "pull" if self.apart.0 > 0 && self.apart.1 > 0 => self.ask(&["merge", "--no-edit", "@{upstream}"]),
            _ => self.ask(args),
        }
    }
    /// What Continue in the question does.
    fn go(&mut self, a: Vec<String>) {
        self.confirm = None;
        let dir = self.dir.clone().unwrap();
        if a == ["merge", "--no-edit", "@{upstream}"] {
            // What was last fetched may be old: look at the followed branch's own remote first (fetch --all can
            // skip it), so the merge takes in everything there is now.
            match upstream(&dir, &self.branch) {
                Ok(Some((remote, _))) => {
                    self.then = Some(a);
                    // --prune: a followed branch deleted on the server is gone here too, and Pull says so.
                    self.network(vec!["fetch".into(), "--prune".into(), "--".into(), remote], dir)
                }
                Ok(None) => {
                    self.failed = true;
                    self.status = "This branch follows no branch on a server, so there is nothing to pull.".into()
                }
                Err(e) => {
                    self.failed = true;
                    self.status = format!("Nothing was pulled: which branch this one follows could not be read. {e}")
                }
            }
        } else if a[0] == "push" {
            let urls = std::mem::take(&mut self.confirm_raw_urls);
            self.send_later(a, dir, urls)
        } else if matches!(a[0].as_str(), "pull" | "fetch") {
            self.network(a, dir)
        } else {
            self.run(&a.iter().map(String::as_str).collect::<Vec<_>>())
        }
    }
    /// A job in the background has ended.
    fn done(&mut self, r: Result) {
        let what = std::mem::take(&mut self.running);
        if let Some(next) = self.then.take() {
            if r.is_ok() {
                // Count again after looking: only merge when the server really has something new.
                let dir = self.dir.clone().unwrap();
                match git(&dir, &["rev-list", "--left-right", "--count", "@{upstream}...HEAD"]) {
                    Ok(t) if apart(&t).1 == 0 => return self.after("pull", Ok("Already up to date.".into())),
                    Ok(t) => self.apart = apart(&t),
                    Err(_) if upstream(&dir, &self.branch).is_ok_and(|u| u.is_some()) => return self.after("pull", Err(GONE.into())),
                    Err(e) => return self.after("merge", Err(e)),
                }
                return self.run(&next.iter().map(String::as_str).collect::<Vec<_>>());
            }
        }
        self.after(&what, r)
    }
    fn ask(&mut self, a: &[&str]) {
        self.confirm = Some(a.iter().map(|s| s.to_string()).collect())
    }
    fn network(&mut self, args: Vec<String>, dir: PathBuf) {
        self.send_later(args, dir, vec![])
    }
    /// A job in the background; a push is sent only to the addresses its question showed.
    fn send_later(&mut self, args: Vec<String>, dir: PathBuf, urls: Vec<String>) {
        let (tx, rx) = mpsc::channel();
        self.worker = Some(rx);
        self.status = format!("{}…", match args[0].as_str() { "push" => "Sending", "pull" | "fetch" => "Asking the server", "commit" => "Saving the commit", _ => "Working" });
        self.running = args[0].clone();
        self.failed = false;
        #[cfg(target_arch = "wasm32")]
        {
            let _ = dir;
            bridge::ask_later("git", &bridge::json!({ "args": args, "urls": urls }), move |r| {
                let _ = tx.send(answer(r));
            });
        }
        #[cfg(not(target_arch = "wasm32"))]
        std::thread::spawn(move || {
            let _ = tx.send(if args[0] == "push" {
                send(&dir, &args, &urls)
            } else {
                git(&dir, &args.iter().map(String::as_str).collect::<Vec<_>>())
            });
        });
    }
    #[cfg(not(target_arch = "wasm32"))]
    fn welcome(&mut self, ui: &mut Ui) {
        let rect = ui.max_rect();
        let p = ui.painter();
        p.rect_filled(rect, 0, PAPER);
        let size = vec2(804., 432.);
        let r = Rect::from_center_size(rect.center(), size);
        p.rect_filled(r.translate(vec2(0., 5.)), 16, Color32::from_black_alpha(9));
        p.rect_filled(r, 16, Color32::WHITE);
        let left = Rect::from_min_size(r.min, vec2(345., 432.));
        p.rect_filled(
            left,
            CornerRadius {
                nw: 16,
                sw: 16,
                ..Default::default()
            },
            INK,
        );
        let at = |x, y| left.min + vec2(x, y);
        let label = |x, y, s: &str, n, c| {
            p.text(at(x, y), Align2::LEFT_TOP, s, FontId::proportional(n), c);
        };
        label(36., 41., "Branchlane", 36., Color32::WHITE);
        label(
            38.,
            94.,
            "A workspace for Git",
            17.,
            Color32::from_rgb(173, 198, 225),
        );
        for (k, col) in [
            (0, MINT),
            (1, Color32::from_rgb(98, 159, 255)),
            (2, Color32::from_rgb(248, 180, 90)),
        ] {
            let y = 315.;
            let dy = [0., -79., 66.][k];
            let x = [0., 36., 112.][k];
            let end = [345., 277., 320.][k];
            let pts = (0..=100)
                .map(|i| {
                    let t = i as f32 / 100.;
                    let f = (t.min(1. - t) * 4.).min(1.);
                    at(x + t * (end - x), y + dy * f * f * (3. - 2. * f))
                })
                .collect();
            p.add(Shape::line(pts, Stroke::new(4., col)));
            for t in [0.32, 0.64] {
                let c = at(x + t * (end - x), y + dy);
                p.circle_filled(c, 9., INK);
                p.circle_stroke(c, 8., Stroke::new(4., col));
            }
        }
        for x in [36., 277.] {
            p.circle_filled(at(x, 315.), 8., MINT);
        }
        ui.scope_builder(
            UiBuilder::new().max_rect(Rect::from_min_size(at(389., 45.), vec2(370., 360.))),
            |ui| {
                ui.label(RichText::new("Repositories").size(27.).strong().color(INK));
                ui.add_space(6.);
                ui.label(
                    RichText::new("Choose how you’d like to get started.")
                        .size(15.)
                        .color(GRAY),
                );
                ui.add_space(28.);
                for (i, title) in [
                    "Open repository                      Ctrl+O",
                    "Create repository                   Ctrl+N",
                    "Clone repository",
                ]
                .iter()
                .enumerate()
                {
                    let b = Button::new(RichText::new(*title).size(16.).color(if i == 0 {
                        Color32::WHITE
                    } else {
                        INK
                    }))
                    .fill(if i == 0 { BLUE } else { PAPER })
                    .corner_radius(7);
                    if ui.add_sized([370., 52.], b).clicked() {
                        match i {
                            0 => self.pick(false),
                            1 => self.pick(true),
                            _ => self.cloning = true,
                        }
                    }
                    ui.add_space(8.);
                }
                ui.add_space(10.);
                ui.colored_label(GRAY, "You can also drop a repository folder here.");
                ui.colored_label(BLUE, &self.status);
            },
        );
    }
    fn workspace(&mut self, ui: &mut Ui) {
        let d = self.dir.clone().unwrap();
        Panel::top("tools").frame(panel(paper())).show(ui, |ui| {
            ui.horizontal(|ui| {
                ui.label(
                    RichText::new("Branchlane")
                        .color(ink())
                        .size(19.)
                        .strong(),
                );
                ui.separator();
                #[cfg(not(target_arch = "wasm32"))]
                if ui.button("Open…").clicked() {
                    self.pick(false)
                }
                ui.colored_label(gray(), d.file_name().unwrap_or_default().to_string_lossy());
                ui.colored_label(blue(), &self.branch);
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    let count = |name: &str, n| if n > 0 { format!("{name}  {n}") } else { name.into() };
                    for (name, args, able, no) in [
                        (count("Push", self.apart.0), vec!["push"], self.remote, SERVER),
                        (count("Pull", self.apart.1), vec!["pull", "--ff-only"], self.remote, SERVER),
                        ("Fetch".into(), vec!["fetch", "--all"], self.remote, SERVER),
                        ("Put aside".into(), vec!["stash", "push"], self.changes.iter().any(|c| c.code != '?'), "Nothing has changed"),
                    ] {
                        let words: Vec<_> = args.iter().map(|s| s.to_string()).collect();
                        if ui
                            .add_enabled(able, Button::new(name))
                            .on_hover_text(plain(&words))
                            .on_disabled_hover_text(no)
                            .clicked()
                        {
                            self.press(args[0], &args)
                        }
                    }
                    if ui.button("Refresh").on_hover_text("Look again (F5)").clicked() {
                        self.refresh()
                    }
                });
            });
        });
        Panel::bottom("status").frame(panel(paper())).show(ui, |ui| {
            ui.horizontal(|ui| {
                ui.label(format!(
                    "{} change{}",
                    self.changes.len(),
                    if self.changes.len() == 1 { "" } else { "s" }
                ));
                ui.separator();
                let s = if self.status.is_empty() {
                    format!("{} commits loaded   ·   F5 to refresh", self.history.len())
                } else {
                    self.status.clone()
                };
                let words = RichText::new(s.replace('\n', "  ")).color(if self.failed { colors().warn } else { ink() });
                ui.add(Label::new(words).truncate()).on_hover_text(&s);
            });
        });
        Panel::left("locations")
            .default_size(SIDES[0])
            .frame(panel(paper()))
            .show(ui, |ui| {
                ui.heading("Locations");
                ui.add_space(8.);
                if ui
                    .selectable_label(
                        self.selected.is_empty(),
                        format!("Changes   {}", self.changes.len()),
                    )
                    .clicked()
                {
                    self.working(None);
                    self.refresh()
                }
                if ui
                    .selectable_label(
                        self.filter.is_empty() && !self.selected.is_empty(),
                        "All commits",
                    )
                    .clicked()
                {
                    self.filter.clear();
                    self.newest = true;
                    self.refresh()
                }
                ui.separator();
                ui.add(TextEdit::singleline(&mut self.new_branch).hint_text("New branch name"));
                if ui.add_enabled(!self.new_branch.trim().is_empty(), Button::new("+ Create branch")).on_hover_text("A place to try something without touching the rest").on_disabled_hover_text("Give it a name first").clicked() {
                    self.ask(&["switch", "-c", &self.new_branch.trim().replace(' ', "-")])
                }
                ScrollArea::vertical().show(ui, |ui| {
                    #[cfg(target_arch = "wasm32")]
                    self.github_list(ui);
                    for (prefix, name) in [
                        ("refs/heads/", "BRANCHES"),
                        ("refs/remotes/", "ON THE SERVER"),
                        ("refs/tags/", "TAGS"),
                        ("refs/stash", "PUT ASIDE"),
                    ] {
                        if !self.refs.iter().any(|r| r.starts_with(prefix)) {
                            continue;
                        }
                        let many = self.refs.iter().filter(|r| r.starts_with(prefix) && !r.ends_with("/HEAD")).count();
                        ui.add_space(6.);
                        CollapsingHeader::new(RichText::new(format!("{name}  {many}")).size(11.).strong().color(gray()))
                            .id_salt(name)
                            .default_open(many <= 12)
                            .show(ui, |ui| {
                        for full in self.refs.clone() {
                            if let Some(short) = full.strip_prefix(prefix).filter(|s| !s.ends_with("/HEAD")) {
                                let title = if short.is_empty() { "Your changes put aside" } else { short };
                                let res = ui.selectable_label(
                                    self.filter == full,
                                    if title == self.branch {
                                        format!("{title}  (current)")
                                    } else {
                                        title.to_string()
                                    },
                                );
                                if res.clicked() {
                                    self.filter = full.clone();
                                    self.newest = true;
                                    self.refresh()
                                }
                                if res.double_clicked() && name == "BRANCHES" {
                                    self.ask(&["switch", "--", short])
                                }
                                res.context_menu(|ui| {
                                    if name == "BRANCHES" && title != self.branch {
                                        if ui.button("Switch branch").clicked() {
                                            self.ask(&["switch", "--", short]);
                                            ui.close()
                                        }
                                        if ui.button("Merge into current branch").clicked() {
                                            self.ask(&["merge", "--no-edit", full.as_str()]);
                                            ui.close()
                                        }
                                    }
                                    if name == "PUT ASIDE" && ui.button("Bring back").clicked() {
                                        self.ask(&["stash", "apply"]);
                                        ui.close()
                                    }
                                });
                            }
                        }
                            });
                    }
                });
            });
        Panel::left("history")
            .default_size(SIDES[1])
            .frame(panel(sheet()))
            .show(ui, |ui| {
                ui.heading("History");
                ui.add_space(7.);
                let input = ui.add(
                    TextEdit::singleline(&mut self.query)
                        .desired_width(f32::INFINITY)
                        .hint_text("Search commits, authors, hashes"),
                );
                if std::mem::take(&mut self.focus_search) {
                    input.request_focus()
                }
                ui.add_space(6.);
                if !self.filter.is_empty() {
                    // The same as the right mouse button in the list, in plain sight.
                    let full = self.filter.clone();
                    let short = full.trim_start_matches("refs/heads/").trim_start_matches("refs/remotes/").trim_start_matches("refs/tags/").to_string();
                    let aside = full == "refs/stash";
                    ui.horizontal_wrapped(|ui| {
                        if ui.button(format!("×  {}", if aside { "Put aside" } else { &short })).on_hover_text("Show all commits again").clicked() {
                            self.filter.clear();
                            self.newest = true;
                            self.refresh()
                        }
                        if aside && ui.button("Bring back").clicked() {
                            self.ask(&["stash", "apply"])
                        }
                        if full.starts_with("refs/heads/") && short != self.branch && ui.button("Switch to it").clicked() {
                            self.ask(&["switch", "--", &short])
                        }
                        if !aside && !full.starts_with("refs/tags/") && short != self.branch && ui.button(format!("Merge into {}", self.branch)).clicked() {
                            self.ask(&["merge", "--no-edit", full.as_str()])
                        }
                    });
                    ui.add_space(6.);
                }
                let q = self.query.to_lowercase();
                let mut id = None;
                ScrollArea::vertical().show(ui, |ui| {
                    for c in &self.history {
                        if !q.is_empty()
                            && !format!("{} {} {} {}", c.id, c.subject, c.refs, c.info)
                                .to_lowercase()
                                .contains(&q)
                        {
                            continue;
                        }
                        let (r, response) =
                            ui.allocate_exact_size(vec2(ui.available_width(), 62.), Sense::click());
                        response.widget_info(|| WidgetInfo::selected(Role::Button, true, self.selected == c.id, format!("Commit {}", c.subject)));
                        if response.clicked() {
                            id = Some(c.id.clone())
                        }
                        if !ui.is_rect_visible(r) {
                            continue;
                        }
                        let p = ui
                            .painter()
                            .with_clip_rect(r.expand2(vec2(0., ui.spacing().item_spacing.y)));
                        if self.selected == c.id || response.hovered() {
                            p.rect_filled(r, 4, if self.selected == c.id { colors().on_bg } else { colors().hover });
                        }
                        let point = |i: usize, y| pos2(r.left() + 12. + 14. * i as f32, y);
                        let color =
                            lane;
                        let mut lanes = c.lane;
                        if q.is_empty() {
                            for i in 0..c.incoming {
                                p.line_segment(
                                    [point(i, r.top()), point(i, r.center().y)],
                                    Stroke::new(2., color(i)),
                                );
                            }
                            for &(i, j) in &c.edges {
                                lanes = lanes.max(i).max(j);
                                let st = Stroke::new(2., color(j));
                                p.line_segment(
                                    [
                                        point(i, r.center().y),
                                        point(j, r.bottom() + ui.spacing().item_spacing.y),
                                    ],
                                    st,
                                );
                            }
                        }
                        p.circle_filled(point(c.lane, r.center().y), 5., color(c.lane));
                        let x = point(lanes, 0.).x + 16.;
                        for (y, t, size, col) in [
                            (5., c.subject.clone(), 15., ink()),
                            (25., c.info.clone(), 12., gray()),
                            (42., format!("{}  {}", &c.id[..8], c.refs), 11., blue()),
                        ] {
                            let mut job = text::LayoutJob::simple_singleline(t, FontId::proportional(size), col);
                            job.wrap = text::TextWrapping::truncate_at_width((r.right() - x - 4.).max(20.));
                            p.galley(pos2(x, r.top() + y), ui.ctx().fonts_mut(|f| f.layout_job(job)), col);
                        }
                        response.on_hover_text(&c.subject);
                    }
                    if self.history.len() == self.count && ui.button("Load more").clicked() {
                        self.count += 300;
                        self.refresh()
                    }
                });
                if let Some(id) = id {
                    self.select(id)
                }
            });
        CentralPanel::default()
            .frame(panel(sheet()))
            .show(ui, |ui| {
                if self.selected.is_empty() {
                    ui.heading("Your changes");
                    let ready = !self.status_failed
                        && (self.merging || self.changes.iter().any(|c| c.staged))
                        && !self.changes.iter().any(|c| c.code == 'U');
                    let shortcut = ui.is_enabled()
                        && ready
                        && !self.message.trim().is_empty()
                        && ui.input_mut(|i| i.consume_key(Modifiers::COMMAND, Key::Enter));
                    ui.add(
                        TextEdit::multiline(&mut self.message)
                            .desired_rows(2)
                            .desired_width(f32::INFINITY)
                            .hint_text("Commit message"),
                    );
                    ui.horizontal_wrapped(|ui| {
                        ui.add_enabled_ui(ready && !self.message.trim().is_empty(), |ui| {
                            if primary(ui, "Commit") || shortcut {
                                self.run(&["commit", "-m", &self.message.clone()])
                            }
                        });
                        if ui.button("Stage all").clicked() {
                            self.ask(&["add", "-A"])
                        }
                        if self.changes.iter().any(|c| c.staged)
                            && ui.button("Unstage all").clicked()
                        {
                            self.ask(&["reset", "--"])
                        }
                    });
                    if self.status_failed {
                        ui.label("Could not read changes. Check the status below.");
                    } else if self.merging {
                        ui.label(if ready {
                            "Ready to finish the merge."
                        } else {
                            "Resolve conflicts and stage each file to finish the merge."
                        });
                    } else if self.changes.is_empty() {
                        ui.label(RichText::new("Nothing has changed since the last commit.").color(gray()));
                    }
                    ScrollArea::vertical()
                        .id_salt("files")
                        .max_height(190.)
                        .show(ui, |ui| {
                            for staged in [true, false] {
                                let files: Vec<_> = self
                                    .changes
                                    .iter()
                                    .filter(|c| c.staged == staged)
                                    .cloned()
                                    .collect();
                                if files.is_empty() {
                                    continue;
                                }
                                cap(ui, if staged { "STAGED" } else { "UNSTAGED" });
                                for c in files {
                                    ui.horizontal(|ui| {
                                        if ui
                                            .small_button(if staged { "Unstage" } else { "Stage" })
                                            .clicked()
                                        {
                                            if !staged {
                                                self.run(&["add", "--", &c.file])
                                            } else if git(&d, &["rev-parse", "--verify", "HEAD"])
                                                .is_ok()
                                            {
                                                self.run(&["restore", "--staged", "--", &c.file])
                                            } else {
                                                self.run(&["rm", "--cached", "--", &c.file])
                                            }
                                        }
                                        if ui
                                            .selectable_label(
                                                self.file.as_ref() == Some(&c),
                                                format!("{}   {}", c.code, c.file),
                                            )
                                            .clicked()
                                        {
                                            self.working(Some(c.clone()))
                                        }
                                    });
                                }
                            }
                        });
                    if let Some(c) = self.file.clone().filter(|c| c.code == 'U') {
                        ui.horizontal(|ui| {
                            ui.label("Resolve, then stage");
                            for mode in ["--ours", "--theirs"] {
                                if ui.button(format!("Use {}", &mode[2..])).clicked() {
                                    self.ask(&["checkout", mode, "--", &c.file])
                                }
                            }
                        });
                    }
                } else {
                    ui.horizontal(|ui| {
                        ui.heading("Commit");
                        if ui.button("Copy ID").on_hover_text("The commit's full number").clicked() {
                            ui.ctx().copy_text(self.selected.clone())
                        }
                        if ui.button("Cherry-pick").on_hover_text("Copy this commit onto the branch you are on").clicked() {
                            self.ask(&["cherry-pick", &self.selected.clone()])
                        }
                        if ui.button("Revert").on_hover_text("Undo this commit with a new one").clicked() {
                            self.ask(&["revert", "--no-edit", &self.selected.clone()])
                        }
                    });
                }
                ui.separator();
                let mut action = None;
                ScrollArea::both()
                    .id_salt((
                        "patch",
                        &self.selected,
                        &self.file.as_ref().map(|c| &c.file),
                    ))
                    .show(ui, |ui| {
                        ui.spacing_mut().item_spacing.y = 1.;
                        #[cfg(target_arch = "wasm32")]
                        let whole = !self.is_cut() && !self.patch_lossy;
                        #[cfg(not(target_arch = "wasm32"))]
                        let whole = true;
                        let name = self.file.as_ref().map(|c| c.file.clone()).unwrap_or_default();
                        let whole_file = self.file.as_ref().is_some_and(|c| c.code == '?');
                        let parts = if whole && self.file.as_ref().is_some_and(|c| c.code == 'M') {
                            hunks(&self.patch)
                        } else {
                            vec![]
                        };
                        if let Some(c) = self.file.as_ref().filter(|c| {
                            c.code == 'M' && !parts.is_empty() && !self.patch.contains("old mode ")
                        }) {
                            for (h, body) in parts {
                                if ui
                                    .button(if c.staged {
                                        "Unstage hunk"
                                    } else {
                                        "Stage hunk"
                                    })
                                    .on_hover_text("Only this part of the file")
                                    .clicked()
                                {
                                    action = Some((body, c.staged))
                                }
                                draw(ui, h, &name, false)
                            }
                        } else {
                            draw(ui, &self.patch, &name, whole_file)
                        }
                    });
                if let Some((body, rev)) = action {
                    self.finish("apply", apply(&d, &body, rev))
                }
            });
    }
}
/// For each line of a change: its language and what is still open before it.
type Marks = Vec<(u8, syntax::State)>;
thread_local! {
    static MARKS: std::cell::RefCell<Vec<(String, String, std::rc::Rc<Marks>)>> = std::cell::RefCell::default();
}
fn is_head(line: &str) -> bool {
    ["diff ", "index ", "--- ", "+++ ", "new file ", "deleted file ", "similarity ", "rename ", "old mode ", "new mode ", "Binary files "].iter().any(|x| line.starts_with(x))
}
/// `file`: the one it is about; `whole`: the text is the file itself and not a change of it.
fn marks(s: &str, file: &str, whole: bool) -> std::rc::Rc<Marks> {
    MARKS.with_borrow_mut(|kept| {
        if let Some(x) = kept.iter().find(|x| x.0.len() == s.len() && x.1 == file && x.0 == s) {
            return x.2.clone();
        }
        let mut lang = if file.is_empty() { 0 } else { syntax::of(file, s.lines().next().filter(|_| whole).unwrap_or("")) };
        // The old lines and the new ones each have their own thread.
        let (mut new, mut old) = (syntax::State::default(), syntax::State::default());
        let long = s.len() > 700_000;
        let mut all = Marks::with_capacity(s.len() / 40);
        for line in s.lines() {
            if !whole && (line.starts_with("diff ") || line.starts_with("@@")) {
                (new, old) = Default::default();
                if let Some((_, name)) = line.strip_prefix("diff ").and_then(|l| l.rsplit_once(" b/")) {
                    lang = syntax::of(name, "")
                }
            }
            let gone = !whole && line.starts_with('-');
            all.push((lang as u8, if gone { old } else { new }));
            if long || lang == 0 || (!whole && (is_head(line) || line.starts_with("@@"))) {
                continue;
            }
            let text = if whole { line } else { line.get(1..).unwrap_or("") };
            if gone {
                syntax::line(lang, &mut old, text);
            } else {
                syntax::line(lang, &mut new, text);
                if whole || !line.starts_with('+') {
                    old = new
                }
            }
        }
        let all = std::rc::Rc::new(all);
        if kept.len() > 300 {
            kept.clear()
        }
        kept.push((s.into(), file.into(), all.clone()));
        all
    })
}
fn draw(ui: &mut Ui, s: &str, file: &str, whole: bool) {
    let height = ui.text_style_height(&TextStyle::Monospace);
    let step = height + ui.spacing().item_spacing.y;
    let marks = marks(s, file, whole);
    let count = marks.len();
    let start = (((ui.clip_rect().top() - ui.cursor().top()) / step).max(0.) as usize).min(count);
    let end = (start + (ui.clip_rect().height() / step).ceil() as usize + 2).min(count);
    let paints = look::code(DARK.load(std::sync::atomic::Ordering::Relaxed));
    let font = TextStyle::Monospace.resolve(ui.style());
    ui.add_space(start as f32 * step);
    for (n, line) in s.lines().enumerate().skip(start).take(end - start) {
        let (lang, mut state) = marks[n];
        let mut job = text::LayoutJob::default();
        let mut add = |t: &str, color, background| job.append(t, 0., TextFormat { font_id: font.clone(), color, background, ..Default::default() });
        let clear = Color32::TRANSPARENT;
        let body = if whole || (lang > 0 && !is_head(line)) { true } else { !is_head(line) && line.starts_with(['+', '-']) };
        let mut from = 0;
        let mut bg = clear;
        if !whole && is_head(line) {
            add(line, gray(), clear)
        } else if !whole && line.starts_with("@@") {
            add(line, blue(), paper())
        } else if body {
            if !whole {
                let sign = match line.as_bytes().first() {
                    Some(b'+') if !line.starts_with("+++ ") => {
                        bg = tone(Color32::from_rgb(219, 248, 233), Color32::from_rgb(20, 54, 42));
                        tone(Color32::from_rgb(14, 104, 74), Color32::from_rgb(126, 220, 168))
                    }
                    Some(b'-') if line != "---" => {
                        bg = tone(Color32::from_rgb(255, 230, 232), Color32::from_rgb(70, 30, 38));
                        tone(Color32::from_rgb(171, 48, 63), Color32::from_rgb(255, 160, 166))
                    }
                    _ => ink(),
                };
                from = line.chars().next().map_or(0, char::len_utf8);
                add(&line[..from], sign, bg)
            }
            let text = &line[from..];
            let mut at = 0;
            for (to, kind) in syntax::line(lang as usize, &mut state, text) {
                add(&text[std::mem::replace(&mut at, to)..to], paints[kind as usize], bg)
            }
        } else {
            add(line, ink(), clear)
        }
        if line.is_empty() {
            add(" ", ink(), clear)
        }
        ui.add(Label::new(job).extend());
    }
    ui.add_space((count - end) as f32 * step);
}
impl eframe::App for App {
    fn ui(&mut self, ui: &mut Ui, _: &mut eframe::Frame) {
        let ctx = ui.ctx().clone();
        #[cfg(target_arch = "wasm32")]
        self.poll_web(&ctx);
        #[cfg(not(target_arch = "wasm32"))]
        if let Some(path) = &self.shot {
            self.frame += 1;
            ctx.request_repaint();
            if self.frame == 120 {
                let path = path.clone();
                let win = ctx.clone();
                ctx.send_viewport_cmd(ViewportCommand::Screenshot(ScreenshotCallback::new(
                    move |image| {
                        let bytes: Vec<_> =
                            image.pixels.iter().flat_map(|p| p.to_array()).collect();
                        image::save_buffer(
                            path,
                            &bytes,
                            image.width() as u32,
                            image.height() as u32,
                            image::ColorType::Rgba8,
                        )
                        .unwrap();
                        win.send_viewport_cmd(ViewportCommand::Close);
                        win.request_repaint();
                    },
                )));
            }
        }
        if let Some(rx) = &self.worker {
            ctx.request_repaint_after(std::time::Duration::from_millis(100));
            if let Ok(r) = rx.try_recv() {
                self.worker = None;
                let dest = self.destination.take();
                if let Some(d) = dest.filter(|_| r.is_ok()) {
                    self.open(d)
                } else {
                    self.done(r)
                }
            }
        }
        let free = self.confirm.is_none() && !self.cloning && self.worker.is_none();
        if free {
            #[cfg(not(target_arch = "wasm32"))]
            if let Some(p) = ctx.input(|i| i.raw.dropped_files.first().map(|f| f.path().to_owned()))
            {
                self.open(p)
            }
            if ctx.input(|i| i.key_pressed(Key::F5)) {
                self.refresh()
            }
            #[cfg(not(target_arch = "wasm32"))]
            for (k, init) in [(Key::O, false), (Key::N, true)] {
                if ctx.input(|i| i.modifiers.command && i.key_pressed(k)) {
                    self.pick(init)
                }
            }
            if ctx.input(|i| i.modifiers.command && i.key_pressed(Key::F)) {
                self.focus_search = true
            }
        }
        ui.add_enabled_ui(free, |ui| {
            if self.dir.is_none() {
                self.welcome(ui)
            } else {
                self.workspace(ui)
            }
        });
        #[cfg(not(target_arch = "wasm32"))]
        if self.cloning {
            Window::new("Clone repository")
                .collapsible(false)
                .show(&ctx, |ui| {
                    ui.label("Repository address");
                    ui.text_edit_singleline(&mut self.url);
                    if ui.button("Choose empty destination…").clicked() && !self.url.is_empty() {
                        if let Some(d) = rfd::FileDialog::new().pick_folder() {
                            self.destination = Some(d.clone());
                            self.network(
                                vec!["clone".into(), "--".into(), self.url.clone(), ".".into()],
                                d,
                            );
                            self.cloning = false
                        }
                    }
                    if ui.button("Cancel").clicked() {
                        self.cloning = false
                    }
                });
        }
        if let Some(a) = self.confirm.clone() {
            Window::new("Go ahead?")
                .collapsible(false)
                .resizable(false)
                .anchor(Align2::CENTER_CENTER, Vec2::ZERO)
                .show(&ctx, |ui| {
                    ui.label(RichText::new(plain(&a)).size(15.));
                    if a[0] == "push" && !self.confirm_urls.is_empty() {
                        ui.label(format!("That place is {}.", self.confirm_urls.join(" and ")));
                    }
                    if let Some((_, to, _)) = push_target(&a).filter(|t| a[0] == "push" && t.1 != self.branch) {
                        ui.label(RichText::new(format!("Note: this goes to {to} there, not to a branch called {}, as push.default=upstream says.", self.branch)).strong());
                    }
                    ui.label(RichText::new(format!("git {}", a.join(" "))).small().color(gray()));
                    ui.add_space(6.);
                    if a[0] == "checkout" {
                        ui.label("This replaces edits in the conflicted file.");
                    }
                    ui.horizontal(|ui| {
                        if ui.button("Cancel").clicked() {
                            self.confirm = None
                        }
                        if primary(ui, "Continue") {
                            self.go(a)
                        }
                    });
                });
        }
    }
}

#[cfg(test)]
mod workflow_tests;
