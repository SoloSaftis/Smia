//! Colours for code. The languages are described in smia/web/languages.json, which Smia's own pages
//! read too: smia/web/syntax.js does the same as this file, and both must give the results in
//! tests/syntax.json. A line needs only what was still open at the end of the one before, so an
//! editor looks again at changed lines alone.
//!
//! In the table: n name, e endings, f file names, x programs in a first line "#!", l comments to the
//! end of the line, b comments with an end ("n": they nest), s strings ("e": \ escapes, "m": over
//! several lines), k keywords, t types, c constants, ci: capitals do not matter, mode for languages
//! that are not made of words, and p, one letter for each habit: see `code`.
use std::{collections::HashSet, sync::LazyLock};

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum Kind {
    Plain,
    Comment,
    Text,
    Number,
    Keyword,
    Type,
    Name,
}
/// What a line leaves open for the next one.
#[derive(Clone, Copy, Default, PartialEq, Eq, Hash, Debug)]
pub struct State {
    open: u8,
    depth: u8,
    tag: u8,
    lang: u8,
    open2: u8,
    depth2: u8,
}
#[derive(Default)]
struct Lang {
    name: String,
    ends: Vec<String>,
    files: Vec<String>,
    runs: Vec<String>,
    line: Vec<String>,
    /// Comments first, then strings: open, close, habits.
    pairs: Vec<(String, String, String)>,
    comments: usize,
    words: [HashSet<String>; 3],
    ci: bool,
    mode: String,
    has: String,
}
impl Lang {
    fn is(&self, c: char) -> bool {
        self.has.contains(c)
    }
}
static LANGS: LazyLock<Vec<Lang>> = LazyLock::new(|| {
    let all: Vec<serde_json::Value> = serde_json::from_str(include_str!("../../../web/languages.json")).unwrap();
    all.iter()
        .map(|v| {
            let list = |k: &str| -> Vec<String> { v[k].as_array().into_iter().flatten().filter_map(|x| x.as_str()).map(String::from).collect() };
            let split = |k: &str| -> Vec<String> { v[k].as_str().unwrap_or_default().split_whitespace().map(String::from).collect() };
            let pairs = |k: &str| -> Vec<(String, String, String)> {
                let at = |p: &serde_json::Value, i: usize| p[i].as_str().unwrap_or_default().to_string();
                v[k].as_array().into_iter().flatten().map(|p| (at(p, 0), at(p, 1), at(p, 2))).collect()
            };
            let mut all = pairs("b");
            let comments = all.len();
            all.extend(pairs("s"));
            Lang {
                name: v["n"].as_str().unwrap_or_default().into(),
                ends: list("e"),
                files: list("f"),
                runs: split("x"),
                line: list("l"),
                pairs: all,
                comments,
                words: ["k", "t", "c"].map(|k| split(k).into_iter().collect()),
                ci: v["ci"] == 1,
                mode: v["mode"].as_str().unwrap_or_default().into(),
                has: v["p"].as_str().unwrap_or_default().into(),
            }
        })
        .collect()
});
/// The language of a file by its name, or by its first line. 0 is plain text.
pub fn of(file: &str, first: &str) -> usize {
    let name = file.rsplit(['/', '\\']).next().unwrap_or("").to_lowercase();
    if let Some(i) = LANGS.iter().position(|l| l.files.contains(&name)) {
        return i;
    }
    if let Some((_, end)) = name.rsplit_once('.') {
        if let Some(i) = LANGS.iter().position(|l| l.ends.iter().any(|e| e == end)) {
            return i;
        }
    }
    let start = name.split('.').next().unwrap_or("");
    if start.len() > 3 {
        if let Some(i) = LANGS.iter().position(|l| l.files.iter().any(|f| f == start)) {
            return i; // Dockerfile.dev
        }
    }
    if name.starts_with(".env") {
        return named("INI");
    }
    if let Some(run) = first.strip_prefix("#!") {
        let mut parts = run.split_whitespace().map(|p| p.rsplit('/').next().unwrap_or(p)).filter(|p| *p != "env" && !p.starts_with('-'));
        let program = parts.next().unwrap_or("").trim_end_matches(|c: char| c.is_ascii_digit() || c == '.');
        if let Some(i) = LANGS.iter().position(|l| l.runs.iter().any(|r| r == program)) {
            return i;
        }
        if matches!(program, "node" | "deno" | "bun") {
            return named("JavaScript");
        }
    }
    if first.starts_with("<?xml") { named("XML") } else { 0 }
}
pub fn named(name: &str) -> usize {
    LANGS.iter().position(|l| l.name == name).unwrap_or(0)
}
/// "ts", "TypeScript" or "typescript", as after ``` in Markdown.
pub fn called(word: &str) -> usize {
    let w = word.to_lowercase();
    LANGS.iter().position(|l| l.name.to_lowercase() == w || l.ends.contains(&w) || l.runs.contains(&w)).unwrap_or(0)
}
pub fn name(lang: usize) -> &'static str {
    &LANGS[lang].name
}
pub fn count() -> usize {
    LANGS.len()
}
/// Words to offer while typing.
pub fn words(lang: usize) -> impl Iterator<Item = &'static str> {
    LANGS[lang].words.iter().flatten().map(String::as_str)
}
/// The pieces of one line, each as where it ends and what it is.
pub fn line(lang: usize, state: &mut State, s: &str) -> Vec<(usize, Kind)> {
    let l = &LANGS[lang];
    let mut out = Out(vec![]);
    match l.mode.as_str() {
        "plain" => out.to(s.len(), Kind::Plain),
        "markup" => markup(l, state, s, &mut out),
        "markdown" => markdown(l, state, s, &mut out),
        "diff" => out.to(
            s.len(),
            match s.as_bytes().first() {
                _ if ["diff ", "index ", "--- ", "+++ "].iter().any(|x| s.starts_with(x)) => Kind::Comment,
                Some(b'+') => Kind::Text,
                Some(b'-') => Kind::Keyword,
                Some(b'@') => Kind::Name,
                _ => Kind::Plain,
            },
        ),
        _ => code(l, &mut state.open, &mut state.depth, s, 0, &mut out),
    }
    out.0
}
struct Out(Vec<(usize, Kind)>);
impl Out {
    fn to(&mut self, end: usize, kind: Kind) {
        let from = self.0.last().map_or(0, |x| x.0);
        if end <= from {
            return;
        }
        match self.0.last_mut() {
            Some(x) if x.1 == kind => x.0 = end,
            _ => self.0.push((end, kind)),
        }
    }
}
fn letter(c: char) -> bool {
    c.is_alphabetic() || c == '_'
}
fn part(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}
fn first(s: &str) -> char {
    s.chars().next().unwrap_or('\0')
}
fn run(s: &str, fits: impl Fn(char) -> bool) -> usize {
    s.find(|c| !fits(c)).unwrap_or(s.len())
}
fn begins(s: &str, with: &str, ci: bool) -> bool {
    if ci { s.get(..with.len()).is_some_and(|x| x.eq_ignore_ascii_case(with)) } else { s.starts_with(with) }
}
/// Goes on in an open comment or string; gives where it ends, or the end of the line.
fn finish(l: &Lang, open: &mut u8, depth: &mut u8, s: &str, mut i: usize) -> usize {
    let (from, to, how) = &l.pairs[*open as usize - 1];
    let (nests, escapes) = (how.contains('n'), how.contains('e'));
    while i < s.len() {
        let r = &s[i..];
        if r.starts_with(to.as_str()) {
            i += to.len();
            *depth = depth.saturating_sub(1);
            if *depth == 0 || !nests {
                *open = 0;
                return i;
            }
        } else if nests && r.starts_with(from.as_str()) {
            i += from.len();
            *depth = depth.saturating_add(1)
        } else {
            i += first(r).len_utf8();
            if escapes && r.starts_with('\\') && i < s.len() {
                i += first(&s[i..]).len_utf8()
            }
        }
    }
    s.len()
}
fn key(l: &Lang, s: &str, end: usize) -> bool {
    let r = s[end..].trim_start();
    if l.is('q') {
        return r.starts_with(':');
    }
    l.is('y') && (r == ":" || r.starts_with(": ") || r.starts_with(":=") || (r.starts_with('=') && !r.starts_with("==")))
}
/// Languages made of words. The habits: ! macros!, ' Rust's 'a and 'x', # lines for the compiler,
/// @ and $ and % and : and \ and ` before a name, - and . inside names, w a comment sign needs space
/// before it, y "name: value" and "name = value", q the same for text in quotes, [ headings of parts,
/// k CSS, ( the name after a bracket is called.
fn code(l: &Lang, open: &mut u8, depth: &mut u8, s: &str, base: usize, out: &mut Out) {
    let (mut i, mut word) = (0, 0);
    if *open > 0 {
        let kind = if (*open as usize) <= l.comments { Kind::Comment } else { Kind::Text };
        i = finish(l, open, depth, s, 0);
        out.to(base + i, kind)
    }
    let start = s.len() - s.trim_start().len();
    let css = l.is('k');
    'next: while i < s.len() {
        let (r, before, long) = (&s[i..], s[..i].chars().next_back(), std::mem::take(&mut word));
        let c = first(r);
        let after = &r[c.len_utf8()..];
        for (n, (from, _, how)) in l.pairs.iter().enumerate() {
            if !r.starts_with(from.as_str()) || (from.starts_with('=') && i > 0) || (from == "'" && long > 2) {
                continue;
            }
            // A comment sign that is a whole word's end, such as x# or a url's //, is still one here.
            *open = n as u8 + 1;
            *depth = 1;
            i = finish(l, open, depth, s, i + from.len());
            if n < l.comments {
                out.to(base + i, Kind::Comment)
            } else {
                if !how.contains('m') {
                    *open = 0
                }
                out.to(base + i, if key(l, s, i) { Kind::Name } else { Kind::Text })
            }
            continue 'next;
        }
        for x in &l.line {
            let named = first(x).is_alphabetic();
            if begins(r, x, l.ci)
                && !(l.is('w') && before.is_some_and(|b| !b.is_whitespace()))
                && !(named && (before.is_some_and(part) || r[x.len()..].starts_with(part)))
            {
                return out.to(base + s.len(), Kind::Comment);
            }
        }
        if c == '\'' && l.is('\'') {
            let quoted = if after.starts_with('\\') { after.get(2..).and_then(|x| x.find('\'')).map(|x| x + 4) } else { Some(first(after).len_utf8() + 2).filter(|n| r.get(n - 1..*n) == Some("'")) };
            let (n, kind) = match quoted {
                Some(n) => (n, Kind::Text),
                None => (1 + run(after, part), Kind::Type),
            };
            i += n;
            out.to(base + i, kind);
            continue;
        }
        if i == start && c == '#' && l.is('#') {
            let inner = after.trim_start_matches('!');
            if inner.starts_with('[') {
                i += r.find(']').map_or(r.len(), |n| n + 1);
                out.to(base + i, Kind::Name)
            } else {
                let gap = after.len() - after.trim_start().len();
                let n = run(&after[gap..], part);
                i += 1 + gap + n;
                out.to(base + i, Kind::Keyword);
                let rest = &s[i..];
                if after[gap..].starts_with("inc") && rest.trim_start().starts_with('<') {
                    out.to(base + i + rest.find('<').unwrap_or(0), Kind::Plain);
                    i += rest.find('>').map_or(rest.len(), |n| n + 1);
                    out.to(base + i, Kind::Text)
                }
            }
            continue;
        }
        if i == start && c == '[' && l.is('[') {
            i += r.rfind(']').map_or(r.len(), |n| n + 1);
            out.to(base + i, Kind::Keyword);
            continue;
        }
        let next = first(after);
        let sign = match c {
            '@' if l.is('@') && letter(next) => Some(if css { Kind::Keyword } else { Kind::Name }),
            '\\' if l.is('\\') && letter(next) => Some(Kind::Keyword),
            '`' if l.is('`') && letter(next) => Some(Kind::Keyword),
            ':' if l.is(':') && letter(next) && before != Some(':') && !before.is_some_and(part) => Some(Kind::Number),
            '$' if l.is('$') && letter(next) => Some(Kind::Type),
            '.' if css && letter(next) => Some(Kind::Type),
            '#' if css && part(next) => Some(if [3, 4, 6, 8].contains(&run(after, |c| c.is_ascii_hexdigit())) && !after[run(after, |c| c.is_ascii_hexdigit())..].starts_with(|c| part(c) || c == '-') { Kind::Number } else { Kind::Type }),
            _ => None,
        };
        if let Some(kind) = sign {
            i += 1 + run(after, |c| part(c) || (c == '-' && (css || l.is('('))) || (c == '.' && l.is('@') && !css));
            out.to(base + i, kind);
            continue;
        }
        if c == '$' && l.is('$') && (next == '{' || next == '(') {
            let n = run(&after[1..], |c| part(c) || c == '-');
            if n > 0 && after[1 + n..].starts_with(if next == '{' { '}' } else { ')' }) {
                i += n + 3;
                out.to(base + i, Kind::Type);
                continue;
            }
        }
        if c == '%' && l.is('%') {
            let n = run(after, part);
            if n > 0 && after[n..].starts_with('%') {
                i += n + 2;
                out.to(base + i, Kind::Type);
                continue;
            }
        }
        if c.is_ascii_digit() || (c == '.' && before != Some('.') && next.is_ascii_digit()) {
            let mut n = 1;
            loop {
                let x = &r[n..];
                let (a, b) = (first(x), first(x.get(1..).unwrap_or("")));
                if part(a) || (a == '%' && css) {
                    n += a.len_utf8()
                } else if (a == '.' && b.is_ascii_digit() && c != '.') || (a == '\'' && l.is('#') && b.is_ascii_digit()) {
                    n += 2
                } else {
                    break;
                }
            }
            i += n;
            out.to(base + i, Kind::Number);
            continue;
        }
        if letter(c) || (c == '-' && css && (letter(next) || next == '-') && !before.is_some_and(part)) {
            let mut n = c.len_utf8();
            loop {
                n += run(&r[n..], part);
                let (a, b) = (first(&r[n..]), first(r[n..].get(1..).unwrap_or("")));
                if (a == '-' && l.is('-') && (part(b) || b == '-')) || (a == '.' && l.is('.') && !css && part(b)) { n += 1 } else { break }
            }
            let (w, rest) = (&r[..n], &r[n..]);
            word = w.chars().count();
            let low = if l.ci { w.to_lowercase() } else { w.to_string() };
            let member = before == Some('.') && low != "await";
            i += n;
            let kind = if key(l, s, i) || (css && rest.trim_start().starts_with(':') && !rest.trim_start().starts_with("::") && !rest.contains('{')) {
                Kind::Name
            } else if l.is('!') && rest.starts_with('!') && !rest.starts_with("!=") {
                i += 1;
                Kind::Name
            } else if !member && l.words[2].contains(&low) {
                Kind::Number
            } else if !member && l.words[0].contains(&low) {
                Kind::Keyword
            } else if !member && l.words[1].contains(&low) {
                Kind::Type
            } else if rest.starts_with('(') || (l.is('(') && before == Some('(')) {
                Kind::Name
            } else if !l.ci && !l.has.contains(['q', 'w', 'k', '\\']) && !(l.is('y') && l.words[0].is_empty()) && word > 1 && c.is_uppercase() {
                if w.contains(char::is_lowercase) { Kind::Type } else { Kind::Number }
            } else {
                Kind::Plain
            };
            out.to(base + i, kind);
            continue;
        }
        i += c.len_utf8();
        out.to(base + i, Kind::Plain)
    }
}
fn markup(l: &Lang, st: &mut State, s: &str, out: &mut Out) {
    let mut i = 0;
    while i < s.len() {
        let r = &s[i..];
        if st.lang > 0 {
            let inner = &LANGS[st.lang as usize];
            let low = r.to_ascii_lowercase();
            let end = low.find(if inner.name == "CSS" { "</style" } else { "</script" });
            let n = end.unwrap_or(r.len());
            code(inner, &mut st.open2, &mut st.depth2, &r[..n], i, out);
            i += n;
            if end.is_none() {
                return;
            }
            (st.lang, st.open2, st.depth2) = (0, 0, 0);
        } else if st.open > 0 {
            i = finish(l, &mut st.open, &mut st.depth, s, i);
            out.to(i, Kind::Comment)
        } else if st.tag > 0 {
            let c = first(r);
            if st.tag > 3 || c == '"' || c == '\'' {
                let (q, from) = if st.tag > 3 { (if st.tag & 8 > 0 { '"' } else { '\'' }, 0) } else { (c, 1) };
                let end = r[from..].find(q);
                i += end.map_or(r.len(), |n| from + n + 1);
                st.tag = st.tag & 3 | if end.is_some() { 0 } else if q == '"' { 8 } else { 4 };
                out.to(i, Kind::Text)
            } else if c == '>' || r.starts_with("/>") || r.starts_with("?>") {
                i += if c == '>' { 1 } else { 2 };
                out.to(i, Kind::Keyword);
                if c == '>' && st.tag > 1 {
                    st.lang = named(if st.tag == 2 { "TypeScript" } else { "CSS" }) as u8
                }
                st.tag = 0
            } else if letter(c) || c == '@' || c == ':' || c == '#' {
                i += c.len_utf8() + run(&r[c.len_utf8()..], |c| part(c) || "-:.".contains(c));
                out.to(i, Kind::Name)
            } else {
                i += c.len_utf8();
                out.to(i, Kind::Plain)
            }
        } else if r.starts_with("<!--") {
            (st.open, st.depth) = (1, 1);
            i = finish(l, &mut st.open, &mut st.depth, s, i + 4);
            out.to(i, Kind::Comment)
        } else if r.starts_with('<') && r[1..].trim_start_matches(['/', '!', '?']).starts_with(letter) {
            let sign = r.len() - r[1..].trim_start_matches(['/', '!', '?']).len();
            let n = sign + run(&r[sign..], |c| part(c) || "-:.".contains(c));
            let name = r[sign..n].to_ascii_lowercase();
            st.tag = match name.as_str() {
                "script" if sign == 1 => 2,
                "style" if sign == 1 => 3,
                _ => 1,
            };
            i += n;
            out.to(i, Kind::Keyword)
        } else if r.starts_with('&') && r[1..].starts_with(|c| c == '#' || letter(c)) {
            let one = 1 + first(&r[1..]).len_utf8();
            let n = one + run(&r[one..], part);
            let end = r[n..].starts_with(';');
            i += n + usize::from(end);
            out.to(i, if end { Kind::Number } else { Kind::Plain })
        } else {
            i += first(r).len_utf8();
            out.to(i, Kind::Plain)
        }
    }
}
fn markdown(l: &Lang, st: &mut State, s: &str, out: &mut Out) {
    if st.tag == 0 && st.open == 0 && s.len() > 20000 {
        out.to(s.len(), Kind::Plain); // looking for links in it would take seconds
        return;
    }
    let t = s.trim_start();
    let start = s.len() - t.len();
    if st.tag > 0 {
        if t.starts_with(if st.tag == 1 { "```" } else { "~~~" }) {
            *st = State::default();
            return out.to(s.len(), Kind::Comment);
        }
        let inner = &LANGS[st.lang as usize];
        if inner.mode.is_empty() { code(inner, &mut st.open2, &mut st.depth2, s, 0, out) } else { out.to(s.len(), Kind::Plain) }
        return;
    }
    let mut i = 0;
    if st.open > 0 {
        i = finish(l, &mut st.open, &mut st.depth, s, 0);
        out.to(i, Kind::Comment)
    } else if t.starts_with("```") || t.starts_with("~~~") {
        st.tag = if t.starts_with('`') { 1 } else { 2 };
        st.lang = called(t[3..].split(|c: char| !(part(c) || "+#-".contains(c))).next().unwrap_or("")) as u8;
        return out.to(s.len(), Kind::Comment);
    } else if t.starts_with('#') && t.trim_start_matches('#').starts_with(' ') {
        return out.to(s.len(), Kind::Keyword);
    } else if t.starts_with('>') {
        return out.to(s.len(), Kind::Comment);
    } else {
        let digits = run(t, |c| c.is_ascii_digit());
        let mark = if ["- ", "* ", "+ "].iter().any(|x| t.starts_with(x)) { 1 } else if digits > 0 && t[digits..].starts_with(". ") { digits + 1 } else { 0 };
        if mark > 0 {
            out.to(start, Kind::Plain);
            i = start + mark;
            out.to(i, Kind::Number)
        }
    }
    while i < s.len() {
        let r = &s[i..];
        let closed = |from: &str, to: &str| r.strip_prefix(from).and_then(|x| x.find(to)).filter(|n| *n > 0).map(|n| from.len() + n + to.len());
        if r.starts_with("<!--") {
            (st.open, st.depth) = (1, 1);
            i = finish(l, &mut st.open, &mut st.depth, s, i + 4);
            out.to(i, Kind::Comment)
        } else if let Some(n) = closed("`", "`") {
            i += n;
            out.to(i, Kind::Text)
        } else if let Some(n) = closed("**", "**") {
            i += n;
            out.to(i, Kind::Type)
        } else if let Some((a, b)) = closed("[", "](").and_then(|a| r[a..].find(')').map(|b| (a, a + b + 1))) {
            out.to(i + a - 1, Kind::Name);
            i += b;
            out.to(i, Kind::Text)
        } else {
            i += first(r).len_utf8();
            out.to(i, Kind::Plain)
        }
    }
}
/// All of a text as "what:piece", for comparing with the other half in smia/web/syntax.js.
pub fn pieces(lang: usize, text: &str) -> Vec<Vec<String>> {
    let mut st = State::default();
    text.split('\n')
        .map(|s| {
            let mut from = 0;
            line(lang, &mut st, s)
                .into_iter()
                .map(|(to, kind)| {
                    let piece = &s[std::mem::replace(&mut from, to)..to];
                    format!("{}:{piece}", ["-", "c", "s", "n", "k", "t", "f"][kind as usize])
                })
                .collect()
        })
        .collect()
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn the_same_as_smias_pages() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../../tests/syntax.json");
        let mut all: Vec<serde_json::Value> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        let write = std::env::var_os("SYNTAX_WRITE").is_some();
        for x in &mut all {
            let (file, text) = (x["file"].as_str().unwrap(), x["text"].as_str().unwrap().to_string());
            let lang = of(file, text.split('\n').next().unwrap());
            let made = serde_json::json!(pieces(lang, &text));
            if write {
                x["lang"] = name(lang).into();
                x["gives"] = made
            } else {
                assert_eq!(x["lang"], name(lang), "{file}");
                assert_eq!(x["gives"], made, "{file}")
            }
        }
        if write {
            let lines: Vec<_> = all.iter().map(|x| x.to_string()).collect();
            std::fs::write(path, format!("[\n{}\n]\n", lines.join(",\n"))).unwrap()
        }
    }
    #[test]
    fn nothing_is_lost_in_any_language() {
        let odd = ["", "'", "\"", "'\\", "#", "$", "${", "@", "<", "</", "&", "&#", "`", "```", "é'é\"日本 #é", "a /* b", "*/ c \\", "<a b='", "0x1.2.3..4", "%a%", "-- [[ x ]] =begin", "#[", "[", "--", "😀 \"😀"];
        for lang in 0..count() {
            let mut st = State::default();
            for _ in 0..3 {
                for s in odd {
                    let got = line(lang, &mut st, s);
                    assert_eq!(got.last().map_or(0, |x| x.0), s.len(), "{} {s:?}", name(lang));
                    assert!(got.iter().all(|x| s.is_char_boundary(x.0)))
                }
            }
        }
    }
}
