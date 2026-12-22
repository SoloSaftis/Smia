use std::path::Path;
#[cfg(not(target_arch = "wasm32"))]
use std::{
    io::Write,
    process::{Command, Stdio},
};
pub type Result = std::result::Result<String, String>;
pub fn git(dir: &Path, args: &[&str]) -> Result {
    execute(dir, args, None)
}
#[cfg(target_arch = "wasm32")]
fn execute(_: &Path, args: &[&str], patch: Option<&str>) -> Result {
    let mut body = bridge::json!({ "args": args });
    if let Some(p) = patch {
        body["patch"] = p.into()
    }
    answer(bridge::ask("git", &body))
}
#[cfg(target_arch = "wasm32")]
pub fn answer(r: std::result::Result<bridge::Value, bridge::Failed>) -> Result {
    let v = r.map_err(|e| e.text)?;
    let text = v["text"].as_str().unwrap_or_default().to_owned();
    if v["ok"] == true { Ok(text) } else { Err(text) }
}
#[cfg(not(target_arch = "wasm32"))]
fn execute(dir: &Path, args: &[&str], patch: Option<&str>) -> Result {
    let mut child = Command::new("git")
        .current_dir(dir)
        .args(["--literal-pathspecs", "-c", "color.ui=false"])
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_EDITOR", "true")
        // Only the server buttons talk to a server: looking (git show in a partial clone) never fetches missing objects.
        .env("GIT_NO_LAZY_FETCH", if matches!(args.first(), Some(&("fetch" | "pull" | "push"))) { "0" } else { "1" })
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    if let Some(body) = patch {
        child
            .stdin
            .take()
            .unwrap()
            .write_all(body.as_bytes())
            .map_err(|e| e.to_string())?;
    }
    let o = child.wait_with_output().map_err(|e| e.to_string())?;
    if !o.status.success() {
        let message = [o.stderr, o.stdout]
            .into_iter()
            .map(|data| String::from_utf8_lossy(&data).trim().to_owned())
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join("\n");
        return Err(if message.is_empty() {
            format!("Git operation failed ({})", o.status)
        } else {
            message
        });
    }
    String::from_utf8(o.stdout).map_err(|_| "Cannot display non-UTF-8 data safely".into())
}
pub fn apply(dir: &Path, patch: &str, reverse: bool) -> Result {
    let mut args = vec!["apply", "--cached", "--whitespace=nowarn"];
    if reverse {
        args.push("-R");
    }
    execute(dir, &args, Some(patch))
}
/// What Git knows of where this branch goes: the branch it follows (remote and branch there), and the remote Push
/// sends it to, which Git resolves as branch.<b>.pushRemote, then remote.pushDefault, then the followed one's remote.
/// An error when Git could not be asked: then nothing is sent, as the guess could be the wrong place.
pub struct Places {
    pub upstream: Option<(String, String)>,
    pub push_remote: String,
}
pub fn places(dir: &Path, branch: &str) -> std::result::Result<Places, String> {
    let own = format!("refs/heads/{branch}");
    let text = git(dir, &["for-each-ref", "--format=%(refname)%09%(upstream:remotename)%09%(upstream:remoteref)%09%(push:remotename)", &own])?;
    Ok(text.lines().find_map(|l| {
        let f: Vec<&str> = l.split('\t').collect();
        (f.first() == Some(&own.as_str())).then_some(())?;
        let (remote, at, push) = (*f.get(1)?, *f.get(2)?, *f.get(3).unwrap_or(&""));
        Some(Places {
            upstream: (!remote.is_empty() && !at.is_empty()).then(|| (remote.to_owned(), at.to_owned())),
            push_remote: push.to_owned(),
        })
    }).unwrap_or(Places { upstream: None, push_remote: String::new() }))
}
pub fn upstream(dir: &Path, branch: &str) -> std::result::Result<Option<(String, String)>, String> {
    Ok(places(dir, branch)?.upstream)
}
fn plain_word(s: &str) -> bool {
    !s.is_empty() && !s.starts_with(['-', '+', ':']) && !s.contains(char::is_whitespace) && !s.contains(':')
}
/// Git's push.default here ("simple" when it is not set).
pub fn push_default(dir: &Path) -> String {
    git(dir, &["config", "--get", "push.default"]).map(|s| s.trim().to_ascii_lowercase()).unwrap_or_default()
}
/// Where the one Push goes, as Git would push it: the remote Git pushes this branch to (or origin, the first time),
/// and there, by push.default, "simple" (Git's default) and "current" the same name, "simple" refusing when it follows
/// a branch of another name on that remote; only "upstream" the followed branch, and only on its own remote; "nothing"
/// nothing. Never more than this branch, also with "matching". With "true" this branch follows it afterwards, as it
/// followed nothing yet. Never forced. The error says why nothing goes.
pub fn push_destination(branch: &str, up: Option<(String, String)>, push_remote: &str, mode: &str) -> std::result::Result<(String, String, bool), String> {
    const NONE: &str = "Only a branch can be sent. Go to one first.";
    if !plain_word(branch) || branch == "Detached HEAD" {
        return Err(NONE.into());
    }
    let remote = if !push_remote.is_empty() { push_remote.to_owned() } else { up.as_ref().map_or("origin".into(), |u| u.0.clone()) };
    if remote == "." {
        return Err("This branch follows another branch on this computer, which is no place to send to.".into());
    }
    if !plain_word(&remote) {
        return Err(NONE.into());
    }
    let mode = if mode.is_empty() { "simple" } else { mode };
    // The remote's own name for the followed branch, when it is on this remote; never a tag.
    let theirs = match &up {
        Some((r, at)) if *r == remote => Some(at.strip_prefix("refs/heads/").ok_or_else(|| format!("This branch follows a place Branchlane does not send to ({r} {at}). Send it from a terminal."))?.to_owned()),
        _ => None,
    };
    let dest = match mode {
        "nothing" => return Err("Git is set to push nothing without a named branch here (push.default=nothing), so nothing was sent. Send it from a terminal.".into()),
        "upstream" | "tracking" => match (&up, theirs) {
            (Some((r, _)), None) => return Err(format!("This branch follows {r}, but it would go to {remote}: with push.default={mode} Git does not push it. Send it from a terminal.")),
            (_, t) => t.unwrap_or_else(|| branch.to_owned()),
        },
        "simple" => match theirs {
            Some(t) if t != branch => return Err(format!("This branch {branch} follows {t} on {remote}, a branch of another name, so Git (push.default=simple) does not push it, and neither does Branchlane. Set push.default to \"current\" to send it as {branch}, or to \"upstream\" to send it to {t}.")),
            _ => branch.to_owned(),
        },
        _ => branch.to_owned(), // current, and matching for this one branch
    };
    if !plain_word(&dest) {
        return Err(NONE.into());
    }
    Ok((remote, dest, up.is_none()))
}
/// The Push as it is confirmed and sent: the commit that was there when the owner looked, never the moving HEAD.
pub fn push_args(remote: &str, commit: &str, dest: &str, set_upstream: bool) -> Vec<String> {
    let mut a = vec!["push".to_string()];
    if set_upstream {
        a.push("--set-upstream".into());
    }
    a.extend([remote.to_owned(), format!("{commit}:refs/heads/{dest}")]);
    a
}
/// The confirmed Push for this branch, or why it goes nowhere Branchlane sends to.
pub fn push_plan(dir: &Path, branch: &str) -> std::result::Result<Vec<String>, String> {
    let p = places(dir, branch).map_err(|e| format!("Nothing was sent: where this branch goes could not be read. {e}"))?;
    let (remote, dest, set) = push_destination(branch, p.upstream, &p.push_remote, &push_default(dir))?;
    let commit = git(dir, &["rev-parse", "--verify", "HEAD"])?.trim().to_owned();
    if commit.is_empty() || !commit.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("Only a branch with a commit can be sent.".into());
    }
    Ok(push_args(&remote, &commit, &dest, set))
}
/// Where a remote sends to, as Git has it: what a confirmed push is bound to.
pub fn raw_push_urls(dir: &Path, remote: &str) -> Vec<String> {
    git(dir, &["remote", "get-url", "--push", "--all", remote]).unwrap_or_default().lines().map(|l| l.trim().to_owned()).filter(|u| !u.is_empty()).collect()
}
/// A remote's address for the question, without any password or token in it.
pub fn shown_url(url: &str) -> String {
    let url = url.trim();
    match url.split_once("://") {
        Some((scheme, rest)) => {
            let host = rest.split('/').next().unwrap_or_default();
            let tail = &rest[host.len()..];
            format!("{scheme}://{}{tail}", host.rsplit_once('@').map_or(host, |h| h.1))
        }
        None => url.to_owned(),
    }
}
/// The GitHub repository ("owner/name") a remote URL points at, if it is on GitHub: https://, ssh:// and scp-like
/// git@github.com:owner/name, read from the URL as Git has it (never from the one shown).
#[cfg_attr(not(any(target_arch = "wasm32", test)), allow(dead_code))] // the window has no GitHub list
pub fn github_repo(url: &str) -> Option<String> {
    let url = url.trim();
    let rest = match url.split_once("://") {
        Some((scheme, rest)) => {
            let host = rest.split('/').next()?;
            let (user, name) = host.rsplit_once('@').map_or((None, host), |(u, h)| (Some(u), h));
            let ok = match scheme.to_ascii_lowercase().as_str() {
                "https" => true,
                "ssh" | "git+ssh" | "ssh+git" => user.is_none_or(|u| u == "git"),
                _ => false,
            };
            (ok && name.eq_ignore_ascii_case("github.com")).then(|| rest[host.len()..].trim_start_matches('/'))?
        }
        None => {
            let (host, path) = url.split_once(':')?;
            let name = host.strip_prefix("git@").unwrap_or(host);
            (name.eq_ignore_ascii_case("github.com") && !path.starts_with('/')).then_some(path)?
        }
    };
    let rest = rest.trim_end_matches('/');
    let rest = rest.strip_suffix(".git").unwrap_or(rest);
    let (owner, name) = rest.split_once('/')?;
    let word = |s: &str| !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c));
    (word(owner) && word(name)).then(|| format!("{owner}/{name}"))
}
/// The branch a pull request asks to take in: the one Push really publishes, as "owner:branch" when that is
/// another repository (a fork) than the one shown. An error when that repository is not known: then no pull request
/// is opened, as it could ask for the wrong branch.
#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))] // the window has no GitHub list
pub fn published_head(dir: &Path, branch: &str, repo: &str) -> std::result::Result<String, String> {
    let p = places(dir, branch)?;
    let (remote, dest, _) = push_destination(branch, p.upstream, &p.push_remote, &push_default(dir))?;
    let urls = raw_push_urls(dir, &remote);
    let there = urls.first().and_then(|u| github_repo(u)).ok_or_else(|| format!("This branch goes to {remote}, and which GitHub repository that is could not be told, so no pull request was opened. Open it on GitHub yourself."))?;
    Ok(if there.eq_ignore_ascii_case(repo) { dest } else { format!("{}:{dest}", there.split('/').next().unwrap_or_default()) })
}
/// For the confirmation: the remote, the branch there and the commit a push sends.
pub fn push_target(a: &[String]) -> Option<(&str, &str, &str)> {
    let rest = if a.get(1).is_some_and(|s| s == "--set-upstream") { &a[2..] } else { &a[1..] };
    let (remote, spec) = (rest.first()?, rest.get(1)?);
    let (commit, to) = spec.split_once(':')?;
    Some((remote, to.strip_prefix("refs/heads/")?, commit))
}
/// Sends a confirmed Push from the window (inside Smia the board's server does the same): only when HEAD is still
/// the confirmed commit, to that remote and branch, and the first time it makes the branch follow it.
#[cfg(not(target_arch = "wasm32"))]
pub fn send(dir: &Path, a: &[String], urls: &[String]) -> Result {
    let Some((remote, dest, commit)) = push_target(a) else { return Err("That is no push Branchlane sends.".into()) };
    let set = a.get(1).is_some_and(|s| s == "--set-upstream");
    if git(dir, &["rev-parse", "--verify", "HEAD"])?.trim() != commit {
        return Err(MOVED.into());
    }
    let branch = git(dir, &["symbolic-ref", "--quiet", "--short", "HEAD"]).unwrap_or_default().trim().to_owned();
    if set && (branch != dest || upstream(dir, &branch)?.is_some()) {
        return Err(MOVED.into());
    }
    // Still where Git would push this branch, and to the very addresses the question showed.
    if push_plan(dir, &branch).ok().as_deref() != Some(a) {
        return Err(MOVED.into());
    }
    if raw_push_urls(dir, remote) != urls {
        return Err(format!("Where {remote} sends to changed after you confirmed, so nothing was sent. Press Push again."));
    }
    let said = git(dir, &["push", "--", remote, &format!("{commit}:refs/heads/{dest}")])?;
    if set {
        git(dir, &["config", &format!("branch.{branch}.remote"), remote])?;
        git(dir, &["config", &format!("branch.{branch}.merge"), &format!("refs/heads/{dest}")])?;
    }
    Ok(said)
}
#[cfg(not(target_arch = "wasm32"))]
pub const MOVED: &str = "This branch changed after you confirmed (a new commit or another branch), so nothing was sent. Press Push again.";
pub fn hunks(diff: &str) -> Vec<(&str, String)> {
    let mut points: Vec<_> = diff.match_indices("\n@@ ").map(|(i, _)| i + 1).collect();
    if points.is_empty() {
        return vec![];
    }
    let header = &diff[..points[0]];
    points.push(diff.len());
    points
        .windows(2)
        .map(|p| {
            let h = &diff[p[0]..p[1]];
            (h, format!("{header}{h}"))
        })
        .collect()
}
#[derive(Default)]
pub struct Commit {
    pub id: String,
    pub subject: String,
    pub info: String,
    pub refs: String,
    pub incoming: usize,
    pub lane: usize,
    pub edges: Vec<(usize, usize)>,
}
/// What the pages show, read in one go.
#[derive(Default)]
pub struct Overview {
    pub branch: String,
    pub refs: Vec<String>,
    pub history: Vec<Commit>,
    pub merging: bool,
    pub changes: Option<std::result::Result<Vec<Change>, String>>,
    pub remote: bool,
    /// Commits only here, and only on the server.
    pub apart: (usize, usize),
}
pub fn apart(text: &str) -> (usize, usize) {
    let mut n = text.split_whitespace().map(|n| n.parse().unwrap_or(0));
    let behind = n.next().unwrap_or(0);
    (n.next().unwrap_or(0), behind)
}
#[cfg(not(target_arch = "wasm32"))]
pub fn log(dir: &Path, n: usize, reference: &str) -> Result {
    let count = format!("-{n}");
    let mut a = vec!["log"];
    // What was put aside has its own place in the list and is no version.
    match reference {
        "" => a.extend(["--exclude=refs/stash", "--all"]),
        r => a.push(r),
    }
    a.extend(["--date-order", &count, "--format=%H%x1f%P%x1f%s%x1f%an  ·  %ar%x1f%D"]);
    git(dir, &a)
}
pub fn history(log: &str) -> Vec<Commit> {
    let mut lanes: Vec<String> = vec![];
    log
    .lines()
    .filter_map(|line| {
        let mut parts = line.splitn(5, '\x1f');
        let id = parts.next()?.to_string();
        let parents = parts.next()?;
        let incoming = lanes.len();
        let lane = lanes.iter().position(|i| i == &id).unwrap_or_else(|| {
            lanes.push(id.clone());
            lanes.len() - 1
        });
        let before = lanes.clone();
        lanes.remove(lane);
        for p in parents.split_whitespace().rev() {
            if !lanes.iter().any(|v| v == p) {
                lanes.insert(lane, p.into())
            }
        }
        let mut edges = vec![];
        for (i, v) in before.iter().enumerate() {
            for (j, w) in lanes.iter().enumerate() {
                if v == w || (i == lane && parents.split_whitespace().any(|p| p == w)) {
                    edges.push((i, j))
                }
            }
        }
        Some(Commit {
            id,
            subject: parts.next()?.into(),
            info: parts.next()?.into(),
            refs: parts.next()?.into(),
            incoming,
            lane,
            edges,
        })
    })
    .collect()
}
#[derive(Clone, PartialEq)]
pub struct Change {
    pub file: String,
    pub staged: bool,
    pub code: char,
}
#[cfg(not(target_arch = "wasm32"))]
pub fn status(dir: &Path) -> Result {
    git(
        dir,
        &["status", "--porcelain=v1", "-z", "--no-renames", "-uall"],
    )
}
pub fn changes(raw: &str) -> Vec<Change> {
    let mut list = vec![];
    for row in raw.split_terminator('\0') {
        let xy = &row[..2];
        let mut add = |code, staged| {
            list.push(Change {
                file: row[3..].to_string(),
                staged,
                code,
            })
        };
        if xy.contains('U') || matches!(xy, "AA" | "DD") {
            add('U', false);
            continue;
        }
        for (i, c) in xy.chars().enumerate() {
            if c != ' ' && !(i == 0 && c == '?') {
                add(c, i == 0)
            }
        }
    }
    list
}
pub fn diff_args(c: &Change) -> Vec<&str> {
    let mut a = vec!["diff", "--no-ext-diff", "--no-textconv", "--no-renames"];
    if c.staged {
        a.push("--cached")
    }
    a.extend(["--", &c.file]);
    a
}
#[cfg(not(target_arch = "wasm32"))]
pub fn diff(dir: &Path, c: &Change) -> Result {
    if c.code == '?' {
        let path = dir.join(&c.file);
        if !path
            .symlink_metadata()
            .is_ok_and(|m| m.is_file() && m.len() < 2_000_000)
        {
            return Ok("Preview unavailable".into());
        }
        return std::fs::read_to_string(path).map_err(|e| e.to_string());
    }
    git(dir, &diff_args(c))
}

#[cfg(test)]
mod tests {
    #[test]
    fn push_goes_where_git_would_push() {
        let up = |r: &str, b: &str| Some((r.to_string(), b.to_string()));
        let d = |r: &str, b: &str, set: bool| Ok((r.to_string(), b.to_string(), set));
        assert_eq!(push_destination("main", up("origin", "refs/heads/main"), "origin", ""), d("origin", "main", false));
        assert_eq!(push_destination("idea", None, "", ""), d("origin", "idea", true));
        // feature follows upstream/main, but pushRemote (or pushDefault) is the owner's fork: the same name there, never upstream's main.
        assert_eq!(push_destination("feature", up("upstream", "refs/heads/main"), "origin", ""), d("origin", "feature", false));
        assert_eq!(push_destination("ünï", None, "équipe", ""), d("équipe", "ünï", true), "any valid remote name");
        assert!(push_destination("Detached HEAD", None, "", "").is_err());
        assert!(push_destination("main", up("-oops", "refs/heads/main"), "", "").is_err());
        assert!(push_destination("main", up(".", "refs/heads/main"), "", "").is_err(), "a branch on this computer is no server");
        assert!(push_destination("main", up("origin", "refs/tags/v1"), "", "upstream").is_err());
        let a = push_args("backup", "abc123", "main", false);
        assert_eq!(a, ["push", "backup", "abc123:refs/heads/main"]);
        assert_eq!(push_target(&a), Some(("backup", "main", "abc123")));
        assert_eq!(push_target(&push_args("origin", "abc", "x", true)), Some(("origin", "x", "abc")));
    }
    #[test]
    fn a_feature_branch_following_main_goes_where_push_default_says() {
        let main = || Some(("origin".to_string(), "refs/heads/main".to_string()));
        let d = |b: &str| Ok(("origin".to_string(), b.to_string(), false));
        for mode in ["current", "matching"] {
            assert_eq!(push_destination("fix", main(), "", mode), d("fix"), "{mode}: the same name, never main");
        }
        for mode in ["", "simple"] {
            let e = push_destination("fix", main(), "", mode).unwrap_err();
            assert!(e.contains("another name") && e.contains("main"), "{mode}: {e}");
        }
        assert_eq!(push_destination("fix", main(), "", "upstream"), d("main"), "only upstream goes to main");
        assert_eq!(push_destination("fix", main(), "", "tracking"), d("main"));
        assert!(push_destination("fix", main(), "fork", "upstream").is_err(), "upstream on another remote: Git refuses too");
        assert!(push_destination("fix", main(), "", "nothing").unwrap_err().contains("nothing"));
    }
    #[test]
    fn no_passwords_in_the_question() {
        assert_eq!(shown_url("https://me:ghp_secret@github.com/me/x.git"), "https://github.com/me/x.git");
        assert_eq!(shown_url("ssh://git@host/x@y"), "ssh://host/x@y");
        assert_eq!(shown_url("git@github.com:me/x.git"), "git@github.com:me/x.git");
        assert_eq!(github_repo("https://tok@github.com/me/x.git").as_deref(), Some("me/x"));
        assert_eq!(github_repo("git@github.com:me/x").as_deref(), Some("me/x"));
        assert_eq!(github_repo("https://example.com/me/x"), None);
        // SSH, as Git has the URL: the display drops "git@", the repository is still read from it.
        assert_eq!(github_repo("ssh://git@github.com/alice/project.git").as_deref(), Some("alice/project"));
        assert_eq!(github_repo("git@github.com:alice/project.git").as_deref(), Some("alice/project"));
        assert_eq!(github_repo("ssh://git@github.com:22/alice/project.git"), None, "a port: not told, so no pull request");
        assert_eq!(github_repo("git@example.com:alice/project.git"), None);
        assert_eq!(github_repo("/srv/git/project.git"), None);
    }
    use super::*;
    fn fixture() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        git(d, &["init", "-b", "main"]).unwrap();
        git(d, &["config", "user.name", "Branchlane test"]).unwrap();
        git(d, &["config", "user.email", "sample@example.org"]).unwrap();
        std::fs::write(
            d.join("sample file"),
            (1..=30).map(|n| format!("line {n}\n")).collect::<String>(),
        )
        .unwrap();
        git(d, &["add", "."]).unwrap();
        git(d, &["commit", "-m", "Initial"]).unwrap();
        dir
    }
    #[test]
    fn partial_staging() {
        let dir = fixture();
        let d = dir.path();
        let path = d.join("sample file");
        let s = std::fs::read_to_string(&path)
            .unwrap()
            .replace("line 2\n", "changed\n")
            .replace("line 28\n", "later\n");
        std::fs::write(path, &s).unwrap();
        let raw = diff(d, &changes(&status(d).unwrap())[0]).unwrap();
        let blocks = hunks(&raw);
        assert_eq!(blocks.len(), 2);
        apply(d, &blocks[1].1, false).unwrap();
        let files = changes(&status(d).unwrap());
        assert_eq!(files.len(), 2);
        let cached = diff(d, &files[0]).unwrap();
        assert!(cached.contains("+later"));
        assert!(!cached.contains("+changed"));
        apply(d, &hunks(&cached)[0].1, true).unwrap();
        assert_eq!(diff(d, &changes(&status(d).unwrap())[0]).unwrap(), raw);
    }
    #[test]
    fn conflict() {
        let dir = fixture();
        let d = dir.path();
        git(d, &["switch", "-c", "feature"]).unwrap();
        for branch in ["feature", "main"] {
            git(d, &["switch", "--", branch]).unwrap();
            std::fs::write(d.join("sample file"), branch).unwrap();
            git(d, &["commit", "-am", branch]).unwrap();
        }
        assert!(git(d, &["merge", "feature"]).is_err());
        assert_eq!(changes(&status(d).unwrap())[0].code, 'U');
        git(d, &["checkout", "--theirs", "--", "sample file"]).unwrap();
        git(d, &["add", "--", "sample file"]).unwrap();
        git(d, &["commit", "-m", "Resolve"]).unwrap();
        assert!(changes(&status(d).unwrap()).is_empty());
        let commits = history(&log(d, 300, "").unwrap());
        assert_eq!(commits.len(), 4);
        assert_eq!(commits[0].edges.len(), 2);
        assert_eq!(
            std::fs::read_to_string(d.join("sample file")).unwrap(),
            "feature"
        );
    }
}
