use std::path::Path;
#[cfg(not(target_arch = "wasm32"))]
use std::{
    fs,
    io::{self, Write},
};
#[cfg(not(target_arch = "wasm32"))]
use tempfile::NamedTempFile;

pub fn same_file(a: &Path, b: &Path) -> bool {
    a == b || matches!((a.canonicalize(),b.canonicalize()),(Ok(left),Ok(right)) if left==right)
}

#[cfg(target_arch = "wasm32")]
pub use super::web::save;
#[cfg(not(target_arch = "wasm32"))]
pub fn save(path: &Path, bytes: &[u8], expected: Option<&[u8]>) -> io::Result<()> {
    let dest = if path.is_symlink() {
        path.canonicalize()?
    } else {
        path.to_owned()
    };
    let dir = dest
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    let mut pending = NamedTempFile::new_in(dir)?;
    pending.write_all(bytes)?;
    if let Some(previous) = expected {
        let meta = fs::metadata(&dest)?;
        if meta.permissions().readonly() {
            return Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                "File is read-only. Use Save As to create a copy.",
            ));
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            if meta.nlink() > 1 {
                return Err(io::Error::other(
                    "File has multiple hard links. Use Save As to preserve them.",
                ));
            }
        }
        pending.as_file().set_permissions(meta.permissions())?;
        pending.as_file().sync_all()?;
        if fs::read(&dest)? != previous {
            return Err(io::Error::other(
                "File changed during save. Review it before saving again.",
            ));
        }
        pending.persist(dest)?;
    } else {
        pending.as_file().sync_all()?;
        pending.persist_noclobber(dest)?;
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn protects_newer_contents() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("note");
        save(&path, b"newer", None).unwrap();
        assert!(save(&path, b"lost", Some(b"older")).is_err());
        assert!(save(&path, b"lost", None).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"newer");
        assert_eq!(fs::read_dir(root.path()).unwrap().count(), 1);
    }
    #[test]
    fn mixed_endings() {
        assert_eq!(
            crate::formats::restore(
                "one\ntwo\nthree\n",
                &crate::formats::normalize("a\r\nb\nc").1,
                None
            ),
            "one\r\ntwo\nthree\r\n"
        );
    }
    #[cfg(unix)]
    #[test]
    fn keeps_symlink_and_permissions() {
        use std::os::unix::fs::{PermissionsExt, symlink};
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("test");
        let link = root.path().join("link");
        fs::write(&path, "old").unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o750)).unwrap();
        symlink("test", &link).unwrap();
        assert!(same_file(&path, &link));
        save(&link, b"updated", Some(b"old")).unwrap();
        assert!(link.is_symlink());
        assert_eq!(fs::read(&path).unwrap(), b"updated");
        assert_eq!(
            fs::metadata(&path).unwrap().permissions().mode() & 0o777,
            0o750
        );
    }
}
