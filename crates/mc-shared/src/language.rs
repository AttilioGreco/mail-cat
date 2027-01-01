//! The language of what the user reads from this process: notifications, errors,
//! the line above a quoted mail. The window picks it and tells the server, which
//! remembers it for when no window is open.
//!
//! Logs and the `mc` command line are not translated.

use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Language {
    Italian,
    English,
}

static ENGLISH: AtomicBool = AtomicBool::new(false);

/// Italian until [`set_current`] says otherwise.
pub fn current() -> Language {
    if ENGLISH.load(Ordering::Relaxed) {
        Language::English
    } else {
        Language::Italian
    }
}

pub fn set_current(language: Language) {
    ENGLISH.store(language == Language::English, Ordering::Relaxed);
}

impl Language {
    pub fn code(self) -> &'static str {
        match self {
            Self::Italian => "it",
            Self::English => "en",
        }
    }

    pub fn from_code(code: &str) -> Option<Self> {
        match code {
            "it" => Some(Self::Italian),
            "en" => Some(Self::English),
            _ => None,
        }
    }

    pub fn pick<T>(self, italian: T, english: T) -> T {
        match self {
            Self::Italian => italian,
            Self::English => english,
        }
    }

    /// The one saved in `file`, or else the system's.
    pub fn load(file: &Path) -> Self {
        std::fs::read_to_string(file)
            .ok()
            .and_then(|code| Self::from_code(code.trim()))
            .unwrap_or_else(|| {
                let locale = ["LC_ALL", "LC_MESSAGES", "LANG"]
                    .iter()
                    .filter_map(|name| std::env::var(name).ok())
                    .find(|value| !value.is_empty());
                Self::of_locale(locale.as_deref())
            })
    }

    pub fn save(self, file: &Path) -> std::io::Result<()> {
        std::fs::write(file, self.code())
    }

    fn of_locale(locale: Option<&str>) -> Self {
        match locale {
            Some(l) if l == "it" || l.starts_with("it_") => Self::Italian,
            _ => Self::English,
        }
    }
}

/// `format!` in the current language: `tr!("Ciao {name}", "Hello {name}")`.
#[macro_export]
macro_rules! tr {
    ($italian:literal, $english:literal $(, $($arg:tt)*)?) => {
        match $crate::language::current() {
            $crate::language::Language::Italian => format!($italian $(, $($arg)*)?),
            $crate::language::Language::English => format!($english $(, $($arg)*)?),
        }
    };
}

#[cfg(test)]
mod tests {
    use super::Language::{self, English, Italian};

    #[test]
    fn the_saved_language_wins_over_the_systems() {
        let file = std::env::temp_dir().join(format!("mail-cat-language-{}", std::process::id()));
        for language in [Italian, English] {
            language.save(&file).unwrap();
            assert_eq!(Language::load(&file), language);
        }
        std::fs::remove_file(&file).unwrap();
    }

    #[test]
    fn an_italian_system_speaks_italian_any_other_english() {
        assert_eq!(Language::of_locale(Some("it_IT.UTF-8")), Italian);
        assert_eq!(Language::of_locale(Some("it")), Italian);
        for other in [Some("en_US.UTF-8"), Some("de_DE"), Some("C"), None] {
            assert_eq!(Language::of_locale(other), English);
        }
    }

    #[test]
    fn tr_formats_in_the_current_language() {
        let n = 2;
        assert_eq!(crate::tr!("{n} di {}", "{n} of {}", 3), "2 di 3");
    }
}
