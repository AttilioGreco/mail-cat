//! Links in a mail open outside the app, and only after the user has seen where
//! they go: the webview is stopped here and the frontend asks.
//!
//! Mail is drawn in an iframe without scripts, and WebKit does not deliver its
//! clicks to the page around it, so this is where Linux and macOS see them. The
//! CSP must let frames go to these addresses there (`tauri.linux.conf.json`,
//! `tauri.macos.conf.json`): what it blocks never gets here. WebView2 reports
//! only the main frame; on Windows the frontend catches the clicks
//! (`mail-frame.tsx`) and the CSP stays closed.

use tauri::plugin::{Builder, TauriPlugin};
use tauri::{Emitter, Runtime, Url};

/// Carries the address of the link the user clicked.
const OPEN_LINK_EVENT: &str = "open-link";

#[derive(Debug, PartialEq, Eq)]
enum Navigation {
    /// The app's own page, or the frame a mail is drawn in.
    Internal,
    /// Something the system can open, once the user agrees.
    Ask,
    Refuse,
}

fn classify(url: &Url) -> Navigation {
    match url.scheme() {
        "tauri" | "about" => Navigation::Internal,
        "http" | "https" => match url.host_str() {
            // Where Tauri serves the app on Windows, and the Vite server of `just ui`.
            Some("tauri.localhost") => Navigation::Internal,
            Some("localhost") if cfg!(debug_assertions) && url.port() == Some(5173) => {
                Navigation::Internal
            }
            _ => Navigation::Ask,
        },
        "mailto" | "tel" => Navigation::Ask,
        _ => Navigation::Refuse,
    }
}

pub fn plugin<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("links")
        .on_navigation(|webview, url| match classify(url) {
            Navigation::Internal => true,
            Navigation::Ask => {
                if let Err(e) = webview.emit(OPEN_LINK_EVENT, url.as_str()) {
                    tracing::warn!("Failed to emit {OPEN_LINK_EVENT}: {e}");
                }
                false
            }
            Navigation::Refuse => false,
        })
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Without this the CSP stops a clicked link before the plugin hears of it.
    #[test]
    fn the_csp_lets_webkit_ask_about_links() {
        for config in [
            include_str!("../tauri.linux.conf.json"),
            include_str!("../tauri.macos.conf.json"),
        ] {
            let config: serde_json::Value = serde_json::from_str(config).unwrap();
            let csp = config["app"]["security"]["csp"].as_str().unwrap();
            assert!(csp.contains("frame-src 'self' http: https: mailto: tel:"));
        }
    }

    fn of(url: &str) -> Navigation {
        classify(&Url::parse(url).unwrap())
    }

    #[test]
    fn the_app_and_the_mail_frame_load() {
        assert_eq!(of("tauri://localhost/"), Navigation::Internal);
        assert_eq!(of("about:srcdoc"), Navigation::Internal);
        assert_eq!(of("http://tauri.localhost/"), Navigation::Internal);
    }

    #[test]
    fn what_a_mail_links_to_is_asked_about() {
        for url in [
            "https://example.com/a?b=c",
            "http://example.com",
            "https://tauri.localhost.example.com/",
            "https://tauri.localhost@example.com/",
            "http://localhost:8080/",
            "mailto:anna@example.com",
            "tel:+39021234",
        ] {
            assert_eq!(of(url), Navigation::Ask, "{url}");
        }
    }

    #[test]
    fn files_scripts_and_unknown_programs_are_refused() {
        for url in [
            "file:///etc/passwd",
            "javascript:alert(1)",
            "data:text/html,x",
            "smb://host/share",
        ] {
            assert_eq!(of(url), Navigation::Refuse, "{url}");
        }
    }
}
