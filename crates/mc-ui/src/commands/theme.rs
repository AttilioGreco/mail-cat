//! The theme file shared by the desktop apps.

use std::path::Path;

/// `~/.config/mail-cat/theme.json`, or else `~/.config/desktop-theme.json`.
/// `None` when there is neither, or when the file is not JSON.
#[tauri::command]
pub fn desktop_theme() -> Option<serde_json::Value> {
    read(&dirs::config_dir()?)
}

fn read(config: &Path) -> Option<serde_json::Value> {
    for name in ["mail-cat/theme.json", "desktop-theme.json"] {
        let path = config.join(name);
        match std::fs::read_to_string(&path) {
            Ok(text) => {
                return serde_json::from_str(&text)
                    .inspect_err(|e| tracing::warn!("{}: {e}", path.display()))
                    .ok();
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => tracing::warn!("{}: {e}", path.display()),
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_app_file_wins_over_the_shared_one() {
        let dir = std::env::temp_dir().join(format!("mc-ui-theme-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("mail-cat")).unwrap();
        assert_eq!(read(&dir), None);
        std::fs::write(dir.join("desktop-theme.json"), r#"{"name":"shared"}"#).unwrap();
        assert_eq!(read(&dir).unwrap()["name"], "shared");
        std::fs::write(dir.join("mail-cat/theme.json"), r#"{"name":"own"}"#).unwrap();
        assert_eq!(read(&dir).unwrap()["name"], "own");
        std::fs::write(dir.join("mail-cat/theme.json"), "not json").unwrap();
        assert_eq!(read(&dir), None);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
