//! The same colours as smia/web/app.css, so the tools look like the pages around them.
use eframe::egui::{
    Color32, Context, CornerRadius, FontData, FontDefinitions, FontFamily, FontId, Margin, Shadow,
    Stroke, TextStyle, Theme, Visuals, style::WidgetVisuals, vec2,
};
#[derive(Clone, Copy, PartialEq, Eq)]
pub struct Colors {
    pub bg: Color32,
    pub side: Color32,
    pub card: Color32,
    pub line: Color32,
    pub fg: Color32,
    pub muted: Color32,
    pub on: Color32,
    pub on_bg: Color32,
    pub warn: Color32,
    pub bad: Color32,
    pub hover: Color32,
}
/// For code: plain, comment, text in quotes, number, keyword, type, name.
pub fn code(dark: bool) -> [Color32; 7] {
    let c = colors(dark);
    let t = |light: (u8, u8, u8), night: (u8, u8, u8)| {
        let x = if dark { night } else { light };
        Color32::from_rgb(x.0, x.1, x.2)
    };
    [c.fg, c.muted, c.warn, c.bad, t((107, 63, 196), (188, 162, 255)), c.on, t((10, 105, 120), (105, 205, 214))]
}
/// Behind white words on a main button, light and dark.
pub const MAIN: Color32 = Color32::from_rgb(11, 122, 80);
const fn c(n: u32) -> Color32 {
    Color32::from_rgb((n >> 16) as u8, (n >> 8) as u8, n as u8)
}
pub const LIGHT: Colors = Colors {
    bg: c(0xf4f5f7),
    side: c(0xfbfbfc),
    card: c(0xffffff),
    line: c(0xd9dce1),
    fg: c(0x1c1e22),
    muted: c(0x5d646f),
    on: c(0x0b7a50),
    on_bg: c(0xdff2e9),
    warn: c(0x9a4a00),
    bad: c(0xb3263a),
    hover: c(0xeef0f3),
};
pub const DARK: Colors = Colors {
    bg: c(0x131416),
    side: c(0x17181b),
    card: c(0x1f2125),
    line: c(0x34373d),
    fg: c(0xf2f3f5),
    muted: c(0xa6adb8),
    on: c(0x3fd193),
    on_bg: c(0x14362a),
    warn: c(0xffb45c),
    bad: c(0xff8593),
    hover: c(0x2a2d32),
};
pub const fn colors(dark: bool) -> Colors {
    if dark { DARK } else { LIGHT }
}
pub fn fonts(ctx: &Context) {
    let mut f = FontDefinitions::default();
    f.font_data.insert(
        "Noto Sans".into(),
        FontData::from_static(include_bytes!("../fonts/NotoSans.ttf")).into(),
    );
    f.families.entry(FontFamily::Proportional).or_default().insert(0, "Noto Sans".into());
    f.families.entry(FontFamily::Monospace).or_default().push("Noto Sans".into());
    ctx.set_fonts(f)
}
pub fn apply(ctx: &Context, dark: bool) {
    let k = colors(dark);
    let mut v = if dark { Visuals::dark() } else { Visuals::light() };
    let round = CornerRadius::same(7);
    let widget = |fill, edge, words| WidgetVisuals {
        bg_fill: fill,
        weak_bg_fill: fill,
        bg_stroke: Stroke::new(1., edge),
        corner_radius: round,
        fg_stroke: Stroke::new(1., words),
        expansion: 0.,
    };
    v.widgets.noninteractive = widget(k.bg, k.line, k.fg);
    v.widgets.inactive = widget(k.card, k.line, k.fg);
    v.widgets.hovered = widget(k.hover, k.muted.gamma_multiply(0.6), k.fg);
    v.widgets.active = widget(k.on_bg, k.on, k.fg);
    v.widgets.open = widget(k.hover, k.line, k.fg);
    v.selection.bg_fill = k.on_bg;
    v.selection.stroke = Stroke::new(1., k.on);
    v.hyperlink_color = k.on;
    v.warn_fg_color = k.warn;
    v.error_fg_color = k.bad;
    v.weak_text_color = Some(k.muted);
    v.panel_fill = k.bg;
    v.window_fill = k.card;
    v.window_stroke = Stroke::new(1., k.line);
    v.window_corner_radius = CornerRadius::same(10);
    v.menu_corner_radius = CornerRadius::same(9);
    v.extreme_bg_color = k.card;
    v.text_edit_bg_color = Some(k.card);
    v.faint_bg_color = k.side;
    v.code_bg_color = k.side;
    v.popup_shadow = Shadow { offset: [0, 6], blur: 18, spread: 0, color: Color32::from_black_alpha(if dark { 110 } else { 38 }) };
    v.window_shadow = Shadow { offset: [0, 10], blur: 30, ..v.popup_shadow };
    v.window_highlight_topmost = false;
    v.striped = false;
    v.indent_has_left_vline = false;
    ctx.set_theme(if dark { Theme::Dark } else { Theme::Light });
    ctx.global_style_mut(|s| {
        s.visuals = v;
        s.spacing.item_spacing = vec2(8., 5.);
        s.spacing.button_padding = vec2(9., 4.);
        s.spacing.interact_size.y = 27.;
        s.spacing.menu_margin = Margin::same(6);
        s.spacing.window_margin = Margin::same(14);
        s.spacing.indent = 16.;
        s.spacing.scroll.floating = true;
        s.animation_time = 0.1;
        for (style, size) in [
            (TextStyle::Small, 12.),
            (TextStyle::Body, 14.),
            (TextStyle::Button, 14.),
            (TextStyle::Heading, 16.),
        ] {
            s.text_styles.insert(style, FontId::proportional(size));
        }
        s.text_styles.insert(TextStyle::Monospace, FontId::monospace(13.));
    });
}
