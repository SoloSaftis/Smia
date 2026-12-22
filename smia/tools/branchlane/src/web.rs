// Branchlane inside Smia: one project, chosen there, and the project's place on GitHub.
use super::*;
use std::sync::mpsc::Receiver;

#[derive(Default)]
pub struct GitHub {
    /// GitHub is asked only when the owner presses Check GitHub, never on opening or waking.
    asked: bool,
    waiting: Option<Receiver<bridge::Value>>,
    url: String,
    repo: String,
    note: String,
    lists: [Vec<(String, String)>; 2],
}
pub fn start() {
    bridge::start(|cc| {
        look::fonts(&cc.egui_ctx);
        theme(&cc.egui_ctx, bridge::dark());
        let mut app = App::default();
        app.open("/".into());
        Box::new(app)
    })
}
fn theme(c: &Context, dark: bool) {
    DARK.store(dark, std::sync::atomic::Ordering::Relaxed);
    look::apply(c, dark)
}
/// What was asked in the background: only the latest question counts.
#[derive(Default)]
pub struct News {
    overview: Option<Receiver<std::result::Result<bridge::Value, bridge::Failed>>>,
    patch: Option<(Receiver<std::result::Result<bridge::Value, bridge::Failed>>, bool)>,
}
const CUT: &str = "\n… Only the first part is shown.";
fn ask(route: &str, body: bridge::Value) -> Receiver<std::result::Result<bridge::Value, bridge::Failed>> {
    let (tx, rx) = mpsc::channel();
    bridge::ask_later(route, &body, move |r| {
        let _ = tx.send(r);
    });
    rx
}
impl App {
    pub fn refresh(&mut self) {
        let body = bridge::json!({ "overview": { "count": self.count, "filter": self.filter } });
        self.news.overview = Some(ask("git", body))
    }
    pub fn load_diff(&mut self, f: &Change) {
        if f.code == '?' {
            self.news.patch = Some((ask("edit", bridge::json!({ "op": "read", "name": f.file })), true))
        } else {
            self.load(bridge::json!({ "args": diff_args(f) }), false)
        }
    }
    pub fn load(&mut self, body: bridge::Value, file: bool) {
        self.news.patch = Some((ask("git", body), file))
    }
    /// Too long a change is cut, and a cut one cannot be taken in part.
    pub fn is_cut(&self) -> bool {
        self.patch.ends_with(CUT)
    }
    fn poll_news(&mut self) {
        if let Some(r) = self.news.overview.as_ref().and_then(|rx| rx.try_recv().ok()) {
            self.news.overview = None;
            match r {
                Ok(v) if v["ok"] == true => {
                    let text = |k: &str| v[k].as_str().unwrap_or_default();
                    self.show(Overview {
                        branch: text("branch").into(),
                        refs: text("refs").lines().map(String::from).collect(),
                        history: history(text("log")),
                        merging: v["merging"] == true,
                        changes: Some(match v["trouble"].as_str() {
                            Some(e) => Err(e.into()),
                            None => Ok(changes(text("status"))),
                        }),
                        remote: v["remote"] == true,
                        apart: apart(text("apart")),
                    })
                }
                Ok(v) => self.status = v["text"].as_str().unwrap_or_default().into(),
                Err(e) => self.status = e.text,
            }
        }
        let got = self.news.patch.as_ref().and_then(|(rx, f)| Some((rx.try_recv().ok()?, *f)));
        if let Some((r, file)) = got {
            self.news.patch = None;
            self.patch_lossy = matches!(&r, Ok(v) if !file && v["lossy"] == true);
            self.patch = match r {
                Err(e) => e.text,
                Ok(v) if file => String::from_utf8(bridge::decode(&v["data"]))
                    .unwrap_or_else(|_| "This file is not text, so it cannot be shown.".into()),
                Ok(v) => v["text"].as_str().unwrap_or_default().into(),
            };
            if self.patch.len() > 2_000_000 {
                let mut at = 2_000_000;
                while !self.patch.is_char_boundary(at) {
                    at -= 1
                }
                self.patch.truncate(at);
                self.patch += CUT
            }
        }
    }
    fn ask_github(&mut self) {
        let (tx, rx) = mpsc::channel();
        self.github.asked = true;
        self.github.waiting = Some(rx);
        bridge::ask_later("git", &bridge::json!({ "github": true }), move |r| {
            let _ = tx.send(r.unwrap_or_default());
        });
    }
    pub fn poll_web(&mut self, c: &Context) {
        self.poll_news();
        let dark = bridge::dark();
        if dark != DARK.load(std::sync::atomic::Ordering::Relaxed) {
            theme(c, dark)
        }
        if bridge::woken() && self.worker.is_none() && self.confirm.is_none() {
            if self.dir.is_some() {
                self.refresh()
            } else {
                self.open("/".into())
            }
        }
        let Some(v) = self.github.waiting.as_ref().and_then(|rx| rx.try_recv().ok()) else {
            return;
        };
        let text = |v: &bridge::Value| v.as_str().unwrap_or_default().to_owned();
        let list = |v: &bridge::Value| {
            v.as_array()
                .into_iter()
                .flatten()
                .map(|x| (format!("#{}  {}", x["number"], text(&x["title"])), text(&x["url"])))
                .collect()
        };
        self.github = GitHub {
            asked: true,
            waiting: None,
            url: text(&v["url"]),
            repo: text(&v["repo"]),
            note: text(&v["note"]),
            lists: [list(&v["pulls"]), list(&v["issues"])],
        };
    }
    pub fn github_list(&mut self, ui: &mut Ui) {
        if !self.remote {
            return;
        }
        if !self.github.asked {
            cap(ui, "GITHUB");
            if ui
                .button("Check GitHub")
                .on_hover_text("Ask GitHub for this project's pull requests and issues. Nothing goes to GitHub before you press it.")
                .clicked()
            {
                self.ask_github()
            }
            return;
        }
        if self.github.waiting.is_some() {
            cap(ui, "GITHUB");
            ui.colored_label(gray(), "Asking GitHub…");
            return;
        }
        if self.github.repo.is_empty() {
            return;
        }
        let open = |ui: &Ui, url: &str| ui.ctx().open_url(OpenUrl::new_tab(url));
        cap(ui, "GITHUB");
        if ui.link(&self.github.repo).clicked() {
            open(ui, &self.github.url)
        }
        if !matches!(self.branch.as_str(), "main" | "master" | "Detached HEAD") {
            if ui
                .button("Open pull request…")
                .on_hover_text("Push first. GitHub then shows the form in your browser.")
                .clicked()
            {
                // The branch Push really publishes (its own name on a fork), not only this one's name here.
                match self.dir.as_ref().map(|d| published_head(d, &self.branch, &self.github.repo)) {
                    Some(Ok(head)) => {
                        let branch = head.replace('%', "%25").replace('#', "%23");
                        open(ui, &format!("{}/compare/{branch}?expand=1", self.github.url))
                    }
                    Some(Err(e)) => {
                        self.failed = true;
                        self.status = e
                    }
                    None => {}
                }
            }
        }
        if ui.small_button("Check again").on_hover_text("Ask GitHub once more").clicked() {
            self.ask_github()
        }
        if !self.github.note.is_empty() {
            ui.colored_label(gray(), &self.github.note);
            return;
        }
        for (title, list) in ["PULL REQUESTS", "ISSUES"].iter().zip(&self.github.lists) {
            cap(ui, title);
            if list.is_empty() {
                ui.colored_label(gray(), "None open");
            }
            for (name, url) in list {
                if ui
                    .add(Label::new(RichText::new(name).color(blue())).truncate().sense(Sense::click()))
                    .on_hover_text(name)
                    .clicked()
                {
                    open(ui, url)
                }
            }
        }
    }
    pub fn welcome(&mut self, ui: &mut Ui) {
        ui.painter().rect_filled(ui.max_rect(), 0, paper());
        ui.vertical_centered(|ui| {
            ui.add_space(ui.available_height() * 0.3);
            ui.label(RichText::new("No versions yet").size(27.).strong().color(ink()));
            ui.add_space(8.);
            ui.label(
                RichText::new("Git remembers every version of this project, so you can look back and undo.")
                    .size(15.)
                    .color(gray()),
            );
            ui.add_space(20.);
            if primary(ui, "Start keeping versions") {
                match git(std::path::Path::new("/"), &["init"]) {
                    Ok(_) => self.open("/".into()),
                    Err(e) => self.status = e,
                }
            }
            ui.add_space(10.);
            ui.colored_label(blue(), &self.status);
        });
    }
}
