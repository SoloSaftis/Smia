use super::*;
use std::fs;
fn setup() -> (tempfile::TempDir, App) {
    let tmp = tempfile::tempdir().unwrap();
    let p = tmp.path();
    git(p, &["init", "-b", "main"]).unwrap();
    git(p, &["config", "user.name", "Tester"]).unwrap();
    git(p, &["config", "user.email", "test@example.org"]).unwrap();
    let mut app = App::default();
    app.open(p.into());
    (tmp, app)
}
fn shortcut(app: &mut App, enabled: bool) {
    let ctx = Context::default();
    let modifiers = Modifiers {
        command: true,
        ctrl: true,
        ..Default::default()
    };
    let mut out = ctx.run_ui(
        RawInput {
            screen_rect: Some(Rect::from_min_size(Pos2::ZERO, vec2(1180., 740.))),
            events: vec![
                Event::ModifiersChanged(modifiers),
                Event::Key {
                    key: Key::Enter,
                    physical_key: None,
                    pressed: true,
                    repeat: false,
                    modifiers,
                },
            ],
            ..Default::default()
        },
        |ui| {
            ui.add_enabled_ui(enabled, |ui| app.workspace(ui));
        },
    );
    out.textures_delta.clear();
}
#[test]
fn disabled_window_blocks_commit_shortcut() {
    let (tmp, mut app) = setup();
    fs::write(tmp.path().join("note"), "first").unwrap();
    app.run(&["add", "-A"]);
    app.message = "First commit".into();
    shortcut(&mut app, false);
    assert!(app.history.is_empty());
    shortcut(&mut app, true);
    assert_eq!(app.history[0].subject, "First commit");
    assert!(app.message.is_empty());
}
#[test]
fn literal_paths_and_unborn_branch() {
    let (tmp, mut app) = setup();
    let p = tmp.path();
    for file in ["-*.txt", "-other.txt", "å space.txt"] {
        fs::write(p.join(file), file).unwrap()
    }
    app.run(&["add", "--", "-*.txt"]);
    assert_eq!(app.changes.iter().filter(|c| c.staged).count(), 1);
    app.run(&["rm", "--cached", "--", "-*.txt"]);
    assert!(app.changes.iter().all(|c| c.code == '?'));
    app.run(&["add", "-A"]);
    app.run(&["commit", "-m", "Create files"]);
    assert!(app.changes.is_empty());
    fs::remove_file(p.join("å space.txt")).unwrap();
    app.refresh();
    assert_eq!(app.changes[0].code, 'D');
    assert!(app.patch.contains("deleted file mode"));
}
/// Lets a job in the background end the way the window does.
fn wait(app: &mut App) {
    while let Some(rx) = app.worker.take() {
        let r = rx.recv_timeout(std::time::Duration::from_secs(20)).unwrap();
        app.done(r)
    }
}
/// Presses a button at the top, then Continue in the question, as the owner does.
fn press_and_continue(app: &mut App, what: &str, args: &[&str]) -> Vec<String> {
    app.press(what, args);
    let asked = app.confirm.clone().expect("it asks first");
    app.go(asked.clone());
    wait(app);
    asked
}
/// A project with a server (a bare repository) and someone else's copy of it.
fn with_server() -> (tempfile::TempDir, App, tempfile::TempDir, tempfile::TempDir) {
    let (tmp, mut app) = setup();
    let p = tmp.path();
    fs::write(p.join("note"), "first").unwrap();
    app.run(&["add", "-A"]);
    app.run(&["commit", "-m", "Initial"]);
    let remote = tempfile::tempdir().unwrap();
    let url = remote.path().canonicalize().unwrap();
    git(p, &["clone", "--bare", ".", url.to_str().unwrap()]).unwrap();
    git(p, &["remote", "add", "origin", url.to_str().unwrap()]).unwrap();
    git(p, &["fetch", "origin"]).unwrap();
    git(p, &["branch", "--set-upstream-to=origin/main"]).unwrap();
    let other = tempfile::tempdir().unwrap();
    git(other.path(), &["clone", "--", url.to_str().unwrap(), "."]).unwrap();
    for (k, v) in [("user.name", "Other"), ("user.email", "other@example.org")] {
        git(other.path(), &["config", k, v]).unwrap();
    }
    app.refresh();
    (tmp, app, remote, other)
}
#[test]
fn push_sends_only_this_branch_where_it_says() {
    let (tmp, mut app, remote, _other) = with_server();
    let p = tmp.path();
    // Private work on another branch the server also has: "matching" would send it along with a bare push.
    app.run(&["switch", "-c", "private"]);
    git(p, &["push", "origin", "private"]).unwrap();
    fs::write(p.join("secret"), "not for others").unwrap();
    app.run(&["add", "-A"]);
    app.run(&["commit", "-m", "Private work"]);
    app.run(&["switch", "--", "main"]);
    git(p, &["config", "push.default", "matching"]).unwrap();
    fs::write(p.join("note"), "second").unwrap();
    app.run(&["commit", "-am", "Update"]);
    app.refresh();
    let asked = press_and_continue(&mut app, "push", &["push"]);
    let head = git(p, &["rev-parse", "main"]).unwrap();
    assert_eq!(asked, ["push".to_string(), "origin".into(), format!("{}:refs/heads/main", head.trim())]);
    let words = plain(&asked);
    assert!(words.contains("main") && words.contains("origin"), "{words}");
    assert!(!app.failed, "{}", app.status);
    let server = |r: &str| git(remote.path(), &["rev-parse", r]).unwrap();
    assert_eq!(server("main"), git(p, &["rev-parse", "main"]).unwrap());
    assert_ne!(server("private"), git(p, &["rev-parse", "private"]).unwrap(), "the private branch stayed here");
    assert!(!asked.iter().any(|a| a.starts_with('+') || a.contains("force")));
}
#[test]
fn push_of_a_new_branch_goes_to_the_same_name() {
    let (tmp, mut app, remote, _other) = with_server();
    app.run(&["switch", "-c", "idea"]);
    fs::write(tmp.path().join("idea"), "idea").unwrap();
    app.run(&["add", "-A"]);
    app.run(&["commit", "-m", "Idea"]);
    let asked = press_and_continue(&mut app, "push", &["push"]);
    let head = git(tmp.path(), &["rev-parse", "HEAD"]).unwrap();
    assert_eq!(asked, ["push".to_string(), "--set-upstream".into(), "origin".into(), format!("{}:refs/heads/idea", head.trim())]);
    assert!(!app.failed, "{}", app.status);
    assert!(git(remote.path(), &["rev-parse", "--verify", "idea"]).is_ok());
    assert_eq!(upstream(tmp.path(), "idea").unwrap(), Some(("origin".into(), "refs/heads/idea".into())));
}
#[test]
fn push_follows_the_push_remote_not_the_followed_branch() {
    let (tmp, mut app, remote, _other) = with_server();
    let p = tmp.path();
    // feature follows origin/main (the project), but pushes go to the owner's fork, as Git would send them.
    let fork = tempfile::tempdir().unwrap();
    git(fork.path(), &["init", "-q", "--bare"]).unwrap();
    git(p, &["remote", "add", "fork", fork.path().to_str().unwrap()]).unwrap();
    git(p, &["switch", "-q", "-c", "feature", "--track", "origin/main"]).unwrap();
    git(p, &["commit", "-q", "--allow-empty", "-m", "Feature"]).unwrap();
    let before = git(remote.path(), &["rev-parse", "main"]).unwrap();
    for (key, value) in [("branch.feature.pushRemote", "fork"), ("remote.pushDefault", "fork")] {
        git(p, &["config", key, value]).unwrap();
        app.refresh();
        let asked = press_and_continue(&mut app, "push", &["push"]);
        assert_eq!(&asked[1], "fork", "{key}");
        assert!(asked[2].ends_with(":refs/heads/feature"), "the same name there, never the project's main: {asked:?}");
        assert!(!app.failed, "{}", app.status);
        assert_eq!(git(remote.path(), &["rev-parse", "main"]).unwrap(), before, "the project's main is untouched");
        assert_eq!(git(fork.path(), &["rev-parse", "feature"]).unwrap(), git(p, &["rev-parse", "HEAD"]).unwrap());
        git(p, &["config", "--unset", key]).unwrap();
        git(p, &["commit", "-q", "--allow-empty", "-m", "More"]).unwrap();
    }
    // Back on origin, where feature follows main: under its own name only with push.default=current.
    git(p, &["config", "push.default", "current"]).unwrap();
    app.press("push", &["push"]);
    assert!(app.confirm_urls.iter().any(|u| u.contains(remote.path().file_name().unwrap().to_str().unwrap())), "{:?}", app.confirm_urls);
}
#[test]
fn push_sends_the_confirmed_commit_or_nothing() {
    let (tmp, mut app, remote, _other) = with_server();
    let p = tmp.path();
    git(p, &["commit", "-q", "--allow-empty", "-m", "Confirmed"]).unwrap();
    app.refresh();
    app.press("push", &["push"]);
    let asked = app.confirm.clone().expect("it asks first");
    // Another session commits (or switches branch) while the question is open.
    git(p, &["commit", "-q", "--allow-empty", "-m", "Not looked at"]).unwrap();
    app.go(asked);
    wait(&mut app);
    assert!(app.failed && app.status.contains("changed after you confirmed"), "{}", app.status);
    assert_ne!(git(remote.path(), &["log", "-1", "--format=%s", "main"]).unwrap().trim(), "Not looked at");
}
#[test]
fn pull_with_both_sides_new_takes_in_the_latest() {
    let (tmp, mut app, _remote, other) = with_server();
    // fetch --all skips this remote: Pull must ask the followed branch's own remote.
    git(tmp.path(), &["config", "remote.origin.skipFetchAll", "true"]).unwrap();
    let o = other.path();
    let theirs = |text: &str| {
        fs::write(o.join("theirs"), text).unwrap();
        git(o, &["add", "-A"]).unwrap();
        git(o, &["commit", "-m", text]).unwrap();
        git(o, &["push", "origin", "HEAD:refs/heads/main"]).unwrap();
    };
    theirs("one");
    fs::write(tmp.path().join("mine"), "mine").unwrap();
    app.run(&["add", "-A"]);
    app.run(&["commit", "-m", "Mine"]);
    // Pull fetches by itself; it cannot fast-forward and says so plainly.
    press_and_continue(&mut app, "pull", &["pull", "--ff-only"]);
    assert!(app.failed && app.status.contains("Pull again"), "{}", app.status);
    assert_eq!(app.apart, (1, 1));
    // Meanwhile they send more. What was fetched is old now, yet Pull must take in all of it.
    theirs("two");
    let asked = press_and_continue(&mut app, "pull", &["pull", "--ff-only"]);
    assert_eq!(asked, ["merge", "--no-edit", "@{upstream}"]);
    assert!(!app.failed, "{}", app.status);
    assert_eq!(fs::read_to_string(tmp.path().join("theirs")).unwrap(), "two");
    assert_eq!(app.apart, (2, 0));
}
#[test]
fn merge_review_shows_incoming_changes() {
    let (tmp, mut app) = setup();
    let p = tmp.path();
    for (name, branch) in [("base", ""), ("feature-file", "feature"), ("local", "main")] {
        if branch == "feature" {
            app.run(&["switch", "-c", branch])
        }
        if branch == "main" {
            app.run(&["switch", "--", branch])
        }
        fs::write(p.join(name), name).unwrap();
        app.run(&["add", "-A"]);
        app.run(&["commit", "-m", name]);
    }
    app.run(&["merge", "--no-edit", "feature"]);
    app.select(app.history[0].id.clone());
    assert!(app.patch.contains("+feature-file"));
    app.filter = "refs/heads/feature".into();
    app.refresh();
    assert_eq!(app.history.len(), 2);
}

#[test]
fn keep_current_version_and_finish_merge() {
    let (tmp, mut app) = setup();
    let p = tmp.path();
    for branch in ["base", "feature", "main"] {
        match branch {
            "feature" => app.run(&["switch", "-c", branch]),
            "main" => app.run(&["switch", "--", branch]),
            _ => (),
        }
        fs::write(p.join("note"), branch).unwrap();
        app.run(&["add", "-A"]);
        app.run(&["commit", "-m", branch]);
    }
    app.select(app.history[0].id.clone());
    app.run(&["merge", "--no-edit", "feature"]);
    assert!(app.merging && app.selected.is_empty());
    assert!(!app.status.is_empty());
    assert_eq!(app.changes[0].code, 'U');
    app.message = "Keep main".into();
    shortcut(&mut app, true);
    assert!(app.merging);
    app.run(&["checkout", "--ours", "--", "note"]);
    app.run(&["add", "--", "note"]);
    assert!(app.changes.is_empty());
    shortcut(&mut app, true);
    assert!(!app.merging);
    assert_eq!(app.history[0].subject, "Keep main");
    assert_eq!(fs::read_to_string(p.join("note")).unwrap(), "main");
}

#[test]
fn stash_and_restore_from_nested_folder() {
    let (tmp, mut app) = setup();
    let nested = tmp.path().join("nested");
    fs::create_dir(&nested).unwrap();
    let file = nested.join("notes");
    fs::write(&file, "original").unwrap();
    app.run(&["add", "-A"]);
    app.run(&["commit", "-m", "Original"]);
    fs::write(&file, "work in progress").unwrap();
    app.open(nested);
    assert!(app.patch.contains("+work in progress"));
    app.run(&["stash", "push"]);
    assert!(app.changes.is_empty());
    assert_eq!(fs::read_to_string(&file).unwrap(), "original");
    app.run(&["stash", "apply"]);
    assert_eq!(fs::read_to_string(file).unwrap(), "work in progress");
}
#[test]
fn missing_repository_never_reports_clean() {
    let (tmp, mut app) = setup();
    app.dir = Some(tmp.path().join("missing"));
    app.refresh();
    assert!(app.status_failed && !app.status.is_empty());
}
#[test]
fn a_feature_branch_following_main_never_publishes_to_main_unless_upstream() {
    let (tmp, mut app, remote, _other) = with_server();
    let p = tmp.path();
    git(p, &["switch", "-q", "-c", "fix", "--track", "origin/main"]).unwrap();
    git(p, &["commit", "-q", "--allow-empty", "-m", "Fix"]).unwrap();
    let main = git(remote.path(), &["rev-parse", "main"]).unwrap();
    // simple (Git's default, also when set): refused, nothing asked.
    for mode in [None, Some("simple")] {
        if let Some(m) = mode {
            git(p, &["config", "push.default", m]).unwrap();
        }
        app.refresh();
        app.press("push", &["push"]);
        assert!(app.confirm.is_none() && app.failed && app.status.contains("another name"), "{mode:?}: {}", app.status);
    }
    // current: under its own name.
    git(p, &["config", "push.default", "current"]).unwrap();
    app.refresh();
    let asked = press_and_continue(&mut app, "push", &["push"]);
    assert!(asked[2].ends_with(":refs/heads/fix"), "{asked:?}");
    assert!(!app.failed, "{}", app.status);
    assert_eq!(git(remote.path(), &["rev-parse", "main"]).unwrap(), main, "main is untouched");
    assert!(git(remote.path(), &["rev-parse", "--verify", "fix"]).is_ok());
    // upstream: to main, and the question says so.
    git(p, &["config", "push.default", "upstream"]).unwrap();
    app.press("push", &["push"]);
    let asked = app.confirm.clone().expect("it asks first");
    assert!(asked[2].ends_with(":refs/heads/main") && plain(&asked).contains("branch main"), "{asked:?}");
}
#[test]
fn a_confirmed_push_goes_only_to_the_addresses_shown() {
    let (tmp, mut app, remote, _other) = with_server();
    let p = tmp.path();
    git(p, &["commit", "-q", "--allow-empty", "-m", "Seen"]).unwrap();
    app.refresh();
    app.press("push", &["push"]);
    let asked = app.confirm.clone().expect("it asks first");
    let other = tempfile::tempdir().unwrap();
    git(other.path(), &["init", "-q", "--bare"]).unwrap();
    git(p, &["remote", "set-url", "--push", "origin", other.path().to_str().unwrap()]).unwrap();
    app.go(asked);
    wait(&mut app);
    assert!(app.failed && app.status.contains("changed after you confirmed"), "{}", app.status);
    assert!(git(other.path(), &["rev-parse", "--verify", "main"]).is_err(), "nothing went to the new address");
    assert_ne!(git(remote.path(), &["log", "-1", "--format=%s", "main"]).unwrap().trim(), "Seen");
}
#[test]
fn ssh_fork_pull_requests_name_the_fork_or_nothing() {
    let (tmp, _app, _remote, _other) = with_server();
    let p = tmp.path();
    git(p, &["remote", "add", "fork", "ssh://git@github.com/alice/project.git"]).unwrap();
    git(p, &["switch", "-q", "-c", "feature"]).unwrap();
    git(p, &["config", "branch.feature.pushRemote", "fork"]).unwrap();
    assert_eq!(published_head(p, "feature", "company/project").as_deref(), Ok("alice:feature"));
    git(p, &["remote", "set-url", "fork", "git@github.com:alice/project.git"]).unwrap();
    assert_eq!(published_head(p, "feature", "company/project").as_deref(), Ok("alice:feature"));
    assert_eq!(published_head(p, "feature", "alice/project").as_deref(), Ok("feature"));
    // origin is a folder here: which repository the branch goes to is not known, so no pull request.
    git(p, &["config", "--unset", "branch.feature.pushRemote"]).unwrap();
    assert!(published_head(p, "feature", "company/project").is_err());
}
#[test]
fn pull_says_when_the_followed_branch_is_gone_from_the_server() {
    let (tmp, mut app, _remote, other) = with_server();
    let p = tmp.path();
    let o = other.path();
    git(o, &["switch", "-q", "-c", "topic"]).unwrap();
    git(o, &["commit", "-q", "--allow-empty", "-m", "Theirs"]).unwrap();
    git(o, &["push", "-q", "origin", "topic"]).unwrap();
    git(p, &["fetch", "-q", "origin"]).unwrap();
    git(p, &["switch", "-q", "-c", "topic", "origin/main"]).unwrap();
    git(p, &["branch", "-q", "--set-upstream-to=origin/topic"]).unwrap();
    git(p, &["commit", "-q", "--allow-empty", "-m", "Mine"]).unwrap();
    app.refresh();
    assert_eq!(app.apart, (1, 1));
    // They delete the branch on the server; what was fetched before still has it.
    git(o, &["push", "-q", "origin", "--delete", "topic"]).unwrap();
    let asked = press_and_continue(&mut app, "pull", &["pull", "--ff-only"]);
    assert_eq!(asked, ["merge", "--no-edit", "@{upstream}"]);
    assert!(app.failed && app.status.contains("gone from the server"), "{}", app.status);
    assert_eq!(git(p, &["log", "-1", "--format=%s"]).unwrap().trim(), "Mine", "nothing old was merged");
}
