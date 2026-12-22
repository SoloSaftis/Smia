// Native addresses and packaged defaults are documented in MECHANICS.md.
pub const MARGIN: f32 = 4.;
pub fn wraps(language: &str) -> bool {
    matches!(language, "Plain Text" | "Markdown" | "HTML")
}
pub fn caret(top: i32, bottom: i32, width: i32, wide: bool) -> [f32; 3] {
    [top, bottom, width.saturating_add(i32::from(wide))].map(|x| x.clamp(0, 10) as f32)
}
pub fn scroll_room(view: f32, row: f32, fraction: f32) -> f32 {
    (view - row).max(0.) * fraction.clamp(0., 1.)
}
pub fn tab_advance(col: usize, width: usize) -> usize {
    let width = width.clamp(1, 1024);
    width - col % width
}
pub fn visual_column(prefix: &str, width: usize) -> usize {
    prefix.chars().fold(0, |col, ch| {
        col + if ch == '\t' {
            tab_advance(col, width)
        } else {
            1
        }
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn layout_limits() {
        assert!(wraps("HTML") && wraps("Markdown") && !wraps("Rust"));
        assert_eq!(caret(-1, 11, 9, true), [0., 10., 10.]);
        assert_eq!(scroll_room(500., 20., 1.4), 480.);
        assert_eq!(scroll_room(500., 20., -0.5), 0.);
        assert_eq!(visual_column("é\t  \t", 4), 8);
        assert_eq!(tab_advance(3, 4), 1);
        assert_eq!(tab_advance(4, 4), 4);
    }
}
