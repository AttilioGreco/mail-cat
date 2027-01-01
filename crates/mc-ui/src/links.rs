//! Links in a mail open outside the app, and only after the user has seen where
//! they go: the webview is stopped here and the frontend asks.
//!
//! This is the one place that sees them. Mail is drawn in an iframe without
//! scripts, and WebKit does not deliver its clicks to the page around it.
//!
//! ponytail: WebView2 (Windows) reports the main frame only, so links in HTML
//! mail are not caught there; add a click listener if Windows gets packaged.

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
