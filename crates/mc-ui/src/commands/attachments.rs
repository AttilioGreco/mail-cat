//! Saving received attachments to the downloads folder.

use mc_shared::tr;
use std::io::{self, Write};
use std::path::{Path, PathBuf};

use tauri::State;

use super::{AppState, compose_error, get_or_connect};

/// Longest file name kept, in bytes: file systems stop at 255, and a
/// " (n)" suffix may be added.
const MAX_NAME_BYTES: usize = 200;

/// Downloads an attachment into the downloads folder; returns the file's path.
#[tauri::command]
pub async fn save_attachment(
    message_id: String,
    attachment_id: String,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let dir = dirs::download_dir()
        .or_else(dirs::home_dir)
        .ok_or_else(|| {
            tr!(
                "Cartella dei download non trovata",
                "Downloads folder not found"
            )
        })?;
    let client = get_or_connect(&state).await?;
    let (filename, data) = client
        .download_attachment(&message_id, &attachment_id)
        .await
        .map_err(compose_error)?;
    let path = tokio::task::spawn_blocking(move || save_new(&dir, &filename, &data))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| {
            tr!(
                "Impossibile salvare l'allegato: {e}",
                "Could not save the attachment: {e}"
            )
        })?;
    Ok(path.to_string_lossy().into_owned())
}

/// The sender chooses the name: it must stay a plain, visible file name inside
/// the folder, and look like what it is (no direction overrides).
fn safe_name(name: &str) -> String {
    let clean: String = name
        .chars()
        .filter(|c| {
            !c.is_control()
                && !matches!(c, '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
        })
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            c => c,
        })
        .collect();
    let clean = clean.trim_matches(|c: char| c == '.' || c.is_whitespace());
    if clean.is_empty() {
        return "allegato".to_owned();
    }
    let (stem, ext) = split_ext(clean);
    let keep = MAX_NAME_BYTES.saturating_sub(ext.len());
    format!("{}{ext}", &stem[..stem.floor_char_boundary(keep)])
}

/// Splits off a (short) extension, dot included.
fn split_ext(name: &str) -> (&str, &str) {
    match name.rfind('.') {
        Some(dot) if dot > 0 && name.len() - dot <= 20 => name.split_at(dot),
        _ => (name, ""),
    }
}

/// Writes `data` under a name not taken yet: never over an existing file.
fn save_new(dir: &Path, filename: &str, data: &[u8]) -> io::Result<PathBuf> {
    std::fs::create_dir_all(dir)?;
    let name = safe_name(filename);
    let (stem, ext) = split_ext(&name);
    let mut n = 0;
    loop {
        let path = dir.join(match n {
            0 => name.clone(),
            n => format!("{stem} ({n}){ext}"),
        });
        match std::fs::File::create_new(&path) {
            Ok(mut file) => {
                if let Err(e) = file.write_all(data) {
                    drop(file);
                    let _ = std::fs::remove_file(&path);
                    return Err(e);
                }
                return Ok(path);
            }
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => n += 1,
            Err(e) => return Err(e),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_from_the_sender_stay_plain_file_names() {
        assert_eq!(safe_name("report.pdf"), "report.pdf");
        assert_eq!(safe_name("../../.bashrc"), "_.._.bashrc");
        assert_eq!(safe_name("C:\\a\\b.txt"), "C__a_b.txt");
        assert_eq!(safe_name("fattura\u{202e}fdp.exe"), "fatturafdp.exe");
        assert_eq!(safe_name(" .. "), "allegato");
        let long = safe_name(&format!("{}.pdf", "è".repeat(300)));
        assert!(long.len() <= MAX_NAME_BYTES && long.ends_with("è.pdf"));
    }

    #[test]
    fn saving_never_overwrites() {
        let dir = tempfile::tempdir().unwrap();
        let first = save_new(dir.path(), "a.pdf", b"one").unwrap();
        let second = save_new(dir.path(), "a.pdf", b"two").unwrap();
        assert_eq!(first, dir.path().join("a.pdf"));
        assert_eq!(second, dir.path().join("a (1).pdf"));
        assert_eq!(std::fs::read(first).unwrap(), b"one");
        assert_eq!(std::fs::read(second).unwrap(), b"two");
    }
}
