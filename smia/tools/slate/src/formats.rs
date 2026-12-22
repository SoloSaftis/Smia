use std::io;
#[derive(Default, Clone, Copy, PartialEq, Eq, Debug)]
#[repr(u8)]
pub enum Encoding {
    Western = 25,
    Be = 35,
    Le = 37,
    #[default]
    Utf8 = 38,
    Bom = 39,
}
pub const BREAKS: [&str; 4] = ["\r\n", "\n\r", "\n", "\r"];
pub const NAMES: [&str; 4] = ["CRLF", "LFCR", "LF", "CR"];
const WESTERN: &str = "€\u{81}‚ƒ„…†‡ˆ‰Š‹Œ\u{8d}Ž\u{8f}\u{90}‘’“”•–—˜™š›œ\u{9d}žŸ";
fn invalid() -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, "Invalid or binary text file")
}
impl Encoding {
    #[cfg(target_arch = "wasm32")]
    pub fn from_number(n: u8) -> Option<Self> {
        [Self::Western, Self::Be, Self::Le, Self::Utf8, Self::Bom].into_iter().find(|e| *e as u8 == n)
    }
    pub fn label(self) -> &'static str {
        match self {
            Self::Western => "Windows-1252",
            Self::Be => "UTF-16 BE with BOM",
            Self::Le => "UTF-16 LE with BOM",
            Self::Utf8 => "UTF-8",
            Self::Bom => "UTF-8 with BOM",
        }
    }
    pub fn bytes(self, s: &str) -> io::Result<Vec<u8>> {
        match self {
            Self::Utf8 => Ok(s.as_bytes().to_vec()),
            Self::Bom => Ok([b"\xef\xbb\xbf".as_slice(), s.as_bytes()].concat()),
            Self::Le | Self::Be => {
                let units = std::iter::once(0xfeff).chain(s.encode_utf16());
                Ok(units
                    .flat_map(|w| match self {
                        Self::Le => w.to_le_bytes(),
                        _ => w.to_be_bytes(),
                    })
                    .collect())
            }
            Self::Western => s.chars().map(western_byte).collect(),
        }
    }
}
fn western_byte(ch: char) -> io::Result<u8> {
    match ch as u32 {
        0..=127 | 160..=255 => Ok(ch as u8),
        _ => WESTERN
            .chars()
            .position(|c| c == ch)
            .map(|i| 128 + i as u8)
            .ok_or_else(|| {
                io::Error::other(
                    "This text cannot be saved in Windows-1252. Choose UTF-8 from the File menu.",
                )
            }),
    }
}
pub fn decode(raw: &[u8]) -> io::Result<(Encoding, String)> {
    use Encoding::*;
    let (enc, s) = if raw.starts_with(&[255, 254]) || raw.starts_with(&[254, 255]) {
        if raw.len() % 2 != 0 {
            return Err(invalid());
        }
        let le = raw[0] == 255;
        let words = raw[2..].chunks_exact(2).map(|p| {
            if le {
                u16::from_le_bytes([p[0], p[1]])
            } else {
                u16::from_be_bytes([p[0], p[1]])
            }
        });
        (
            if le { Le } else { Be },
            char::decode_utf16(words)
                .collect::<Result<String, _>>()
                .map_err(|_| invalid())?,
        )
    } else if let Some(body) = raw.strip_prefix(b"\xef\xbb\xbf") {
        (
            Bom,
            std::str::from_utf8(body).map_err(|_| invalid())?.to_owned(),
        )
    } else if let Ok(text) = std::str::from_utf8(raw) {
        (Utf8, text.to_owned())
    } else {
        if raw.iter().any(|v| matches!(v,0..=8|14..=31)) {
            return Err(invalid());
        }
        (
            Western,
            raw.iter()
                .map(|&v| {
                    if (128..160).contains(&v) {
                        WESTERN.chars().nth((v - 128) as usize).unwrap()
                    } else {
                        char::from(v)
                    }
                })
                .collect(),
        )
    };
    if s.contains('\0') {
        return Err(invalid());
    }
    Ok((enc, s))
}
pub fn normalize(text: &str) -> (String, Vec<u8>) {
    let mut out = String::with_capacity(text.len());
    let mut endings = vec![];
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        let kind = match (c, chars.peek()) {
            ('\r', Some('\n')) => {
                chars.next();
                0
            }
            ('\n', Some('\r')) => {
                chars.next();
                1
            }
            ('\n', _) => 2,
            ('\r', _) => 3,
            _ => {
                out.push(c);
                continue;
            }
        };
        endings.push(kind);
        out.push('\n')
    }
    (out, endings)
}
pub fn restore(text: &str, ends: &[u8], force: Option<usize>) -> String {
    let mut out = String::with_capacity(text.len());
    let first = ends
        .first()
        .copied()
        .unwrap_or(if cfg!(windows) { 0 } else { 2 }) as usize;
    for (i, line) in text.split_inclusive('\n').enumerate() {
        if let Some(body) = line.strip_suffix('\n') {
            out.push_str(body);
            out.push_str(
                BREAKS[force
                    .or_else(|| ends.get(i).copied().map(usize::from))
                    .unwrap_or(first)],
            )
        } else {
            out.push_str(line)
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn known_bytes() {
        for (encoding, bytes) in [
            (Encoding::Utf8, &b"a\xc3\xa9"[..]),
            (Encoding::Bom, &b"\xef\xbb\xbfa\xc3\xa9"[..]),
            (Encoding::Le, &b"\xff\xfea\0\xe9\0"[..]),
            (Encoding::Be, &b"\xfe\xff\0a\0\xe9"[..]),
            (Encoding::Western, &b"a\xe9"[..]),
        ] {
            assert_eq!(decode(bytes).unwrap(), (encoding, "aé".into()));
            assert_eq!(encoding.bytes("aé").unwrap(), bytes);
        }
        assert_eq!(
            Encoding::Western.bytes("“€”—").unwrap(),
            [147, 128, 148, 151]
        );
        assert!(Encoding::Western.bytes("東京").is_err());
        assert!(decode(b"\xff\xfe\x00").is_err());
        assert!(decode(b"\xfe\xff\xd8\x00").is_err());
    }
    #[test]
    fn file_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("note.txt");
        for enc in [
            Encoding::Utf8,
            Encoding::Bom,
            Encoding::Le,
            Encoding::Be,
            Encoding::Western,
        ] {
            for ending in BREAKS {
                let sample = format!("café{ending}€{ending}two  ");
                let raw = enc.bytes(&sample).unwrap();
                std::fs::write(&p, &raw).unwrap();
                let mut app = crate::Editor::new(None);
                app.open(p.clone());
                assert_eq!(app.docs[0].text, "café\n€\ntwo  ");
                assert!(app.save(false));
                assert_eq!(std::fs::read(&p).unwrap(), raw);
            }
        }
    }
    #[test]
    fn conversion_and_dirty_tracking() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("note.txt");
        std::fs::write(&p, b"\x80\r\n").unwrap();
        let mut app = crate::Editor::new(None);
        app.open(p.clone());
        app.docs[0].encoding = Encoding::Utf8;
        app.docs[0].force_ending = Some(2);
        assert!(app.docs[0].dirty());
        assert!(app.save(false));
        assert!(!app.docs[0].dirty());
        assert_eq!(std::fs::read_to_string(p).unwrap(), "€\n");
    }
}
