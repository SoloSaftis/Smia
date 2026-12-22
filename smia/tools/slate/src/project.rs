use super::*;
use std::{
    collections::HashSet,
    ops::Range,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
        mpsc::{self, Receiver},
    },
};
#[cfg(not(target_arch = "wasm32"))]
const FILE_LIMIT: u64 = 104857600;
const RESULT_LIMIT: usize = 16777216;

#[derive(Clone)]
struct Hit {
    path: Option<PathBuf>,
    id: Option<u64>,
    range: Range<usize>,
    label: String,
    context: String,
}
#[derive(Default)]
struct Results {
    hits: Vec<Hit>,
    bytes: usize,
    skipped: usize,
    limited: bool,
}
#[derive(Default)]
pub struct Project {
    results: Results,
    pending: Option<Receiver<Results>>,
    cancel: Arc<AtomicBool>,
    note: String,
    #[cfg(target_arch = "wasm32")]
    web: Option<Walk>,
}
impl Results {
    fn scan(
        &mut self,
        re: &Regex,
        path: Option<PathBuf>,
        id: Option<u64>,
        text: &str,
        cancel: &AtomicBool,
    ) {
        let mut prev = 0;
        let mut line = 1;
        let mut cached_line = 0;
        let mut cached_context = String::new();
        let mut start = 0;
        let name = path
            .as_deref()
            .unwrap_or(Path::new("untitled"))
            .to_string_lossy();
        for m in re.find_iter(text) {
            if cancel.load(Ordering::Relaxed) {
                break;
            }
            let segment = &text[prev..m.start()];
            line += segment.matches('\n').count();
            if let Some(n) = segment.rfind('\n') {
                start = prev + n + 1
            }
            prev = m.start();
            let excerpt_start = text[start..prev]
                .char_indices()
                .rev()
                .nth(99)
                .map_or(start, |(i, _)| start + i);
            let preview: String = text[excerpt_start..]
                .chars()
                .take_while(|c| *c != '\n')
                .take(300)
                .collect();
            if cached_line != line {
                cached_line = line;
                let before = text[..start]
                    .rsplit_terminator('\n')
                    .take(2)
                    .map(|s| s.chars().take(300).collect::<String>())
                    .collect::<Vec<_>>();
                let mut context = before.into_iter().rev().collect::<Vec<_>>();
                context.extend(
                    text[start..]
                        .lines()
                        .take(3)
                        .map(|s| s.chars().take(300).collect::<String>()),
                );
                cached_context = context.join("\n");
            }
            let context = cached_context.clone();
            let label = format!("{name}  •  {line}     {}", preview.trim());
            self.bytes += label.len() + context.len() + std::mem::size_of::<Hit>() + name.len();
            if self.bytes > RESULT_LIMIT {
                self.limited = true;
                break;
            }
            self.hits.push(Hit {
                path: path.clone(),
                id,
                range: m.range(),
                label,
                context,
            });
        }
    }
}
impl Project {
    pub fn stop(&mut self) {
        self.cancel.store(true, Ordering::Relaxed);
        self.pending = None;
        #[cfg(target_arch = "wasm32")]
        {
            self.web = None
        }
    }
    fn run(&mut self, ctx: &Context, re: Regex, root: Option<PathBuf>, docs: &[Doc]) {
        self.stop();
        *self = Self::default();
        #[cfg(target_arch = "wasm32")]
        return self.begin(ctx, re, root.is_some(), docs);
        #[cfg(not(target_arch = "wasm32"))]
        self.walk(ctx, re, root, docs)
    }
    #[cfg(not(target_arch = "wasm32"))]
    fn walk(&mut self, ctx: &Context, re: Regex, root: Option<PathBuf>, docs: &[Doc]) {
        let (send, recv) = mpsc::channel();
        self.pending = Some(recv);
        let ctx = ctx.clone();
        let cancel = self.cancel.clone();
        let buffers = docs
            .iter()
            .map(|d| {
                (
                    d.path.clone(),
                    d.id,
                    (d.text.len() as u64 <= FILE_LIMIT).then(|| d.text.clone()),
                )
            })
            .collect::<Vec<_>>();
        std::thread::spawn(move || {
            let mut results = Results::default();
            let mut opened = HashSet::new();
            for (p, id, t) in buffers {
                if let Some(p) = &p {
                    opened.insert(p.canonicalize().unwrap_or_else(|_| p.clone()));
                }
                if let Some(t) = t {
                    results.scan(&re, p, Some(id), &t, &cancel)
                } else {
                    results.skipped += 1
                }
                if results.limited || cancel.load(Ordering::Relaxed) {
                    break;
                }
            }
            let mut dirs = root.into_iter().collect::<Vec<_>>();
            'walk: while let Some(dir) = dirs.pop() {
                let Ok(entries) = fs::read_dir(dir) else {
                    results.skipped += 1;
                    continue;
                };
                for item in entries.flatten() {
                    if results.limited || cancel.load(Ordering::Relaxed) {
                        break 'walk;
                    }
                    let path = item.path();
                    let Ok(kind) = item.file_type() else { continue };
                    if kind.is_dir() {
                        let name = item.file_name();
                        let name = name.to_string_lossy();
                        if !matches!(
                            &*name,
                            ".svn" | ".git" | ".hg" | "CVS" | ".Trash" | "target" | "node_modules"
                        ) && !name.starts_with(".Trash-")
                        {
                            dirs.push(path)
                        }
                        continue;
                    }
                    if !kind.is_file()
                        || opened.contains(&path.canonicalize().unwrap_or_else(|_| path.clone()))
                    {
                        continue;
                    }
                    if item.metadata().map_or(true, |m| m.len() > FILE_LIMIT) {
                        results.skipped += 1;
                        continue;
                    }
                    match fs::read(&path).and_then(|raw| formats::decode(&raw)) {
                        Ok((_, t)) => {
                            results.scan(&re, Some(path), None, &formats::normalize(&t).0, &cancel)
                        }
                        _ => results.skipped += 1,
                    }
                }
            }
            let _ = send.send(results);
            ctx.request_repaint();
        });
    }
    fn poll(&mut self) {
        #[cfg(target_arch = "wasm32")]
        self.step();
        if let Some(rx) = &self.pending {
            match rx.try_recv() {
                Ok(results) => {
                    self.note = format!(
                        "{} matches{} · {} skipped",
                        results.hits.len(),
                        if results.limited {
                            " (limit reached)"
                        } else {
                            ""
                        },
                        results.skipped
                    );
                    self.results = results;
                    self.pending = None
                }
                Err(mpsc::TryRecvError::Disconnected) => {
                    self.note = "Search interrupted".into();
                    self.pending = None
                }
                _ => {}
            }
        }
    }
}
#[cfg(target_arch = "wasm32")]
/// Inside Smia: a part of the project for each frame, so the page stays alive.
struct Walk {
    ctx: Context,
    re: Regex,
    send: mpsc::Sender<Results>,
    results: Results,
    opened: HashSet<PathBuf>,
    next: Option<u64>,
}
#[cfg(target_arch = "wasm32")]
impl Project {
    fn begin(&mut self, ctx: &Context, re: Regex, folder: bool, docs: &[Doc]) {
        let (send, recv) = mpsc::channel();
        self.pending = Some(recv);
        let mut results = Results::default();
        let mut opened = HashSet::new();
        for d in docs {
            opened.extend(d.path.clone());
            if !results.limited {
                results.scan(&re, d.path.clone(), Some(d.id), &d.text, &self.cancel)
            }
        }
        let next = folder.then_some(0);
        self.web = Some(Walk { ctx: ctx.clone(), re, send, results, opened, next });
        ctx.request_repaint()
    }
    fn step(&mut self) {
        let Some(w) = &mut self.web else { return };
        if let Some(from) = w.next.filter(|_| !w.results.limited) {
            let (files, skipped, next) = super::web::batch(from);
            w.results.skipped += skipped;
            w.next = next;
            for (path, raw) in files {
                if w.results.limited || w.opened.contains(&path) {
                    continue;
                }
                match formats::decode(&raw) {
                    Ok((_, t)) => {
                        let t = formats::normalize(&t).0;
                        w.results.scan(&w.re, Some(path), None, &t, &self.cancel)
                    }
                    _ => w.results.skipped += 1,
                }
            }
            w.ctx.request_repaint()
        } else if let Some(w) = self.web.take() {
            let _ = w.send.send(w.results);
        }
    }
}
impl Editor {
    fn visit(&mut self, c: &Context, h: Hit) {
        if let Some(i) = self.docs.iter().position(|d| Some(d.id) == h.id) {
            self.i = i
        } else if let Some(path) = h.path {
            self.open(path.clone());
            if !self.docs[self.i]
                .path
                .as_ref()
                .is_some_and(|p| storage::same_file(p, &path))
            {
                return;
            }
        } else {
            return;
        }
        let pattern = self.pattern();
        let d = &mut self.docs[self.i];
        if d.text.get(h.range.clone()).is_some()
            && pattern.is_some_and(|re| {
                re.find_at(&d.text, h.range.start)
                    .is_some_and(|m| m.range() == h.range)
            })
        {
            d.select(c, h.range.start, h.range.end);
            self.jump = true;
            self.focus = true
        } else {
            self.project.note = "File changed. Search again.".into()
        }
    }
    pub fn search_height(&self) -> f32 {
        76. + 25. * self.project.results.hits.len().min(7) as f32
    }
    pub fn project_panel(&mut self, ui: &mut Ui) {
        self.project.poll();
        let mut run = false;
        ui.horizontal(|ui| {
            ui.label("Find");
            let r = ui
                .add(TextEdit::singleline(&mut self.q).desired_width(ui.available_width() * 0.48));
            if self.query_focus {
                r.request_focus();
                self.query_focus = false
            }
            let changed = ui.toggle_value(&mut self.case, "Aa").on_hover_text("Capital and small letters must match").changed()
                | ui.toggle_value(&mut self.rx, ".*").on_hover_text("Search with patterns (regular expression)").changed()
                | r.changed();
            if changed {
                self.project.stop();
                self.project = Project::default()
            }
            run = ui.button("Find All").clicked()
                || (r.lost_focus() && ui.input(|i| i.key_pressed(Key::Enter)));
            if ui.button("×").clicked() {
                self.panel.clear();
                self.focus = true;
                self.project.stop()
            }
        });
        ui.horizontal(|ui| {
            ui.label("Where");
            if ui
                .button(
                    self.root
                        .as_ref()
                        .map_or_else(|| "Open tabs".into(), |p| p.display().to_string()),
                )
                .on_hover_text("Choose a folder")
                .clicked()
            {
                #[cfg(target_arch = "wasm32")]
                let picked = Some(super::web::root());
                #[cfg(not(target_arch = "wasm32"))]
                let picked = FileDialog::new().pick_folder();
                if let Some(p) = picked {
                    self.open(p);
                    run = true
                }
            }
            if self.project.pending.is_some() {
                ui.spinner();
                if ui.button("Stop").clicked() {
                    self.project.stop()
                }
            } else {
                ui.label(&self.project.note);
            }
        });
        if run {
            if let Some(re) = self.pattern() {
                self.project
                    .run(ui.ctx(), re, self.root.clone(), &self.docs)
            } else {
                self.project.note = "Enter a valid search".into()
            }
        }
        let mut hit = None;
        let hits = &self.project.results.hits;
        if !hits.is_empty() {
            ScrollArea::vertical()
                .max_height(172.)
                .show_rows(ui, 22., hits.len(), |ui, range| {
                    for h in &hits[range] {
                        let (rect, response) =
                            ui.allocate_exact_size(vec2(ui.available_width(), 22.), Sense::click());
                        let painter = ui.painter_at(rect);
                        if response.hovered() {
                            painter.rect_filled(rect, 5., self.colors.hover);
                        }
                        painter.text(
                            rect.left_center() + vec2(6., 0.),
                            Align2::LEFT_CENTER,
                            &h.label,
                            FontId::monospace(13.),
                            self.colors.label,
                        );
                        if response.on_hover_text(&h.context).clicked() {
                            hit = Some(h.clone())
                        }
                    }
                });
        }
        if let Some(h) = hit {
            self.visit(ui.ctx(), h)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn folder_and_modified_tabs() {
        let root = std::env::temp_dir().join(format!("search-test-{}", std::process::id()));
        fs::create_dir(&root).unwrap();
        fs::write(root.join("a.txt"), "disk only").unwrap();
        fs::write(root.join("b.txt"), "first\r\n日本語 needle\r\nlast").unwrap();
        fs::write(root.join("binary"), "needle\0binary").unwrap();
        let mut app = Editor::new(None);
        let c = Context::default();
        app.open(root.join("a.txt"));
        app.docs[0].text = "NEEDLE".into();
        app.q = "needle".into();
        app.project
            .run(&c, app.pattern().unwrap(), Some(root.clone()), &app.docs);
        let result = app
            .project
            .pending
            .take()
            .unwrap()
            .recv_timeout(std::time::Duration::from_secs(5))
            .unwrap();
        assert_eq!(result.hits.len(), 2);
        assert_eq!(result.skipped, 1);
        assert!(result.hits[1].context.contains("last"));
        app.visit(&c, result.hits[1].clone());
        let d = &app.docs[app.i];
        assert_eq!(&d.text[d.range()], "needle");
        app.visit(&c, result.hits[0].clone());
        assert_eq!(app.i, 0);
        app.docs[0].text = "edited".into();
        app.visit(&c, result.hits[0].clone());
        assert!(app.project.note.contains("changed"));
        for name in ["a.txt", "b.txt", "binary"] {
            fs::remove_file(root.join(name)).unwrap()
        }
        fs::remove_dir(root).unwrap();
    }

    #[test]
    fn encoded_search_offsets_match_the_editor() {
        let root = tempfile::tempdir().unwrap();
        let c = Context::default();
        for enc in [Encoding::Western, Encoding::Bom, Encoding::Be, Encoding::Le] {
            let mut app = Editor::new(None);
            let path = root.path().join("example.txt");
            fs::write(&path, enc.bytes("café\r\n€ needle").unwrap()).unwrap();
            app.q = "needle".into();
            app.project.run(
                &c,
                app.pattern().unwrap(),
                Some(root.path().to_owned()),
                &app.docs,
            );
            let result = app
                .project
                .pending
                .take()
                .unwrap()
                .recv_timeout(std::time::Duration::from_secs(5))
                .unwrap();
            assert_eq!(result.hits.len(), 1);
            app.visit(&c, result.hits[0].clone());
            let d = &app.docs[app.i];
            assert_eq!(d.encoding, enc);
            assert_eq!(&d.text[d.range()], "needle");
        }
    }

    #[test]
    fn render_project_results() {
        let mut app = Editor::new(None);
        let ctx = Context::default();
        style(&ctx);
        app.open(PathBuf::from("src/completion.rs"));
        app.root = Some("src".into());
        app.action(&ctx, "Find in Files…");
        app.q = "Completion".into();
        app.project
            .run(&ctx, app.pattern().unwrap(), app.root.clone(), &app.docs);
        let path = std::env::temp_dir().join("slate-search-preview.png");
        let path = path.to_str().unwrap();
        offscreen::render(ctx, app, path.into());
        assert!(fs::metadata(path).unwrap().len() > 10000);
    }
}
