//! Configuration management for mail-cat server.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// Server configuration.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ServerConfig {
    /// Local socket the gRPC server listens on (named pipe on Windows).
    /// Unset: `mc_shared::ipc::default_socket_path()`.
    #[serde(default)]
    pub socket_path: Option<PathBuf>,

    /// Path to the SQLite database file.
    #[serde(default = "default_db_path")]
    pub db_path: String,

    /// Path to Tantivy search index directory.
    #[serde(default = "default_index_path")]
    pub index_path: String,

    /// Email accounts configuration.
    #[serde(default)]
    pub accounts: Vec<AccountConfig>,

    /// Path to the mail-cat-ui binary, launched when the user clicks
    /// "Apri Mail Cat" in a desktop notification.
    /// Defaults to the UI next to the server executable, else `~/.local/bin/mail-cat-ui`.
    #[serde(default = "default_ui_bin")]
    pub ui_bin: String,

    /// `tracing_subscriber::EnvFilter` directive, e.g. `"info"` or
    /// `"mc_server=debug,tower=warn"`. Overridden by the `RUST_LOG` env var
    /// when set. Defaults to `mc_server=info,mc_application=debug,mc_infrastructure=debug`.
    #[serde(default)]
    pub log_level: Option<String>,
}

/// SMTP security mode in the config file.
///
/// ```toml
/// [accounts.smtp]
/// host     = "mail.example.com"
/// port     = 587
/// security = "start_tls"   # or "smtps"
/// ```
#[derive(Debug, Clone, Copy, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum SmtpSecurityConfig {
    Smtps,
    #[default]
    StartTls,
}

/// Optional SMTP sub-section inside an `[[accounts]]` block.
///
/// `username` and `password` are optional; when absent the account-level
/// `username`/`password` are used as SMTP credentials.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SmtpAccountConfig {
    pub host: String,
    pub port: u16,
    #[serde(default)]
    pub security: SmtpSecurityConfig,
    pub username: Option<String>,
    pub password: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AccountConfig {
    pub name: String,
    pub email: String,
    pub provider_type: ProviderTypeConfig,
    // ── IMAP ─────────────────────────────────────────────────────────────────
    #[serde(default)]
    pub imap_host: String,
    #[serde(default)]
    pub imap_port: u16,
    #[serde(default)]
    pub use_tls: bool,
    /// JMAP session URL, or just the domain (`/.well-known/jmap` is tried).
    /// Only for `provider_type = "jmap"`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub jmap_url: Option<String>,
    pub username: String,
    /// Plaintext password. Present only transiently: on startup the daemon
    /// moves it into the OS keychain and rewrites the file without it (see
    /// `secret_ingest`). Absent (`None`) means "already in the keychain".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub password: Option<String>,
    /// Present only for accounts authenticating via OAuth2. When set,
    /// `password`/smtp `password` are irrelevant — the XOAUTH2 token comes
    /// from the keychain's `AccountSecrets.oauth` instead.
    #[serde(default)]
    pub oauth_provider: Option<OAuthProviderConfig>,
    // ── SMTP ─────────────────────────────────────────────────────────────────
    /// Dedicated SMTP configuration. Without this block the account cannot
    /// send messages.
    #[serde(default)]
    pub smtp: Option<SmtpAccountConfig>,
    /// Megabytes this account may download per 24 h; the background body
    /// download paces itself to stay under it. Absent: 2000 for Gmail, whose
    /// cap is 2.5 GB/day, unlimited elsewhere. `0` = unlimited.
    #[serde(default)]
    pub daily_download_mb: Option<u32>,
}

impl AccountConfig {
    /// Daily download cap in bytes, `None` when unlimited.
    pub fn daily_download_limit(&self) -> Option<u64> {
        let gmail = self.imap_host.eq_ignore_ascii_case("imap.gmail.com");
        let mb = self.daily_download_mb.or(gmail.then_some(2000))?;
        (mb > 0).then(|| u64::from(mb) << 20)
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ProviderTypeConfig {
    Imap,
    Jmap,
}

impl From<ProviderTypeConfig> for mc_domain::ProviderType {
    fn from(config: ProviderTypeConfig) -> Self {
        match config {
            ProviderTypeConfig::Imap => Self::Imap,
            ProviderTypeConfig::Jmap => Self::Jmap,
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum OAuthProviderConfig {
    Google,
    Microsoft,
}

impl From<OAuthProviderConfig> for mc_domain::OAuthProvider {
    fn from(provider: OAuthProviderConfig) -> Self {
        match provider {
            OAuthProviderConfig::Google => Self::Google,
            OAuthProviderConfig::Microsoft => Self::Microsoft,
        }
    }
}

impl Default for ServerConfig {
    fn default() -> Self {
        Self {
            socket_path: None,
            db_path: default_db_path(),
            index_path: default_index_path(),
            accounts: vec![],
            ui_bin: default_ui_bin(),
            log_level: None,
        }
    }
}

fn default_db_path() -> String {
    data_path("mail-cat.db")
}

fn default_index_path() -> String {
    data_path("index")
}

/// Resolves the UI next to the running server first (bundle, deb/rpm and
/// `just install` all ship them side by side; on macOS the .app keeps both in
/// `Contents/MacOS`), then the historical `~/.local/bin` location.
fn default_ui_bin() -> String {
    let name = format!("mail-cat-ui{}", std::env::consts::EXE_SUFFIX);
    let beside_server = std::env::current_exe()
        .ok()
        .and_then(|exe| Some(exe.parent()?.join(&name)))
        .filter(|p| p.exists());
    beside_server
        .or_else(|| dirs::home_dir().map(|h| h.join(".local/bin/mail-cat-ui")))
        .map_or_else(|| "mail-cat-ui".to_string(), |p| p.display().to_string())
}

/// `<local data dir>/mail-cat`: `~/.local/share/mail-cat` on Linux,
/// `~/Library/Application Support/mail-cat` on macOS, `%LOCALAPPDATA%\mail-cat`
/// on Windows. Local, not roaming: the database must not follow the user
/// profile around a domain.
pub fn app_data_dir() -> Option<PathBuf> {
    Some(dirs::data_local_dir()?.join("mail-cat"))
}

fn data_path(subdir: &str) -> String {
    app_data_dir().map_or_else(
        || format!("./data/{subdir}"),
        |d| d.join(subdir).display().to_string(),
    )
}

/// Write `config.toml`, creating its directory: on a fresh install nothing else does.
pub fn write_config(path: &Path, contents: &str) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(path, contents)
}

impl ServerConfig {
    /// Load configuration from TOML file.
    pub fn from_file(path: impl AsRef<Path>) -> anyhow::Result<Self> {
        let contents = std::fs::read_to_string(path)?;
        let config = toml::from_str(&contents)?;
        Ok(config)
    }

    /// Returns the default config file path: `$MAIL_CAT_CONFIG` →
    /// `<config dir>/mail-cat/config.toml` (`~/.config` on Linux) → `./config.toml`.
    /// A missing file is fine: `load_or_default` then yields an empty config.
    pub fn default_path() -> String {
        std::env::var("MAIL_CAT_CONFIG").unwrap_or_else(|_| {
            dirs::config_dir().map_or_else(
                || "./config.toml".to_string(),
                |d| d.join("mail-cat/config.toml").display().to_string(),
            )
        })
    }

    /// Load from file, logging clearly if the file is missing or unparseable.
    /// Returns default config (no accounts) only as a last resort.
    pub fn load_or_default(path: impl AsRef<Path>) -> Self {
        let path = path.as_ref();
        match Self::from_file(path) {
            Ok(cfg) => cfg,
            Err(e) => {
                if path.exists() {
                    // File exists but failed to parse — this is almost certainly a bug.
                    eprintln!(
                        "[mail-cat] ERROR: config file '{}' exists but could not be parsed: {e}\n\
                         Falling back to empty configuration (no accounts will be synced).",
                        path.display()
                    );
                } else {
                    eprintln!(
                        "[mail-cat] WARN: config file '{}' not found.\n\
                         Create it to configure email accounts. \
                         Falling back to empty configuration.",
                        path.display()
                    );
                }
                Self::default()
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_config() {
        let config = ServerConfig::default();
        assert_eq!(config.socket_path, None);
        assert!(config.db_path.ends_with("mail-cat.db"));
    }

    #[test]
    fn parse_smtp_sub_table() {
        let toml = r#"
[[accounts]]
name = "Test"
email = "test@example.com"
provider_type = "imap"
imap_host = "imap.example.com"
imap_port = 993
use_tls = true
username = "test@example.com"
password = "secret"

[accounts.smtp]
host = "smtp.example.com"
port = 587
security = "start_tls"
"#;
        let config: ServerConfig = toml::from_str(toml).unwrap();
        assert_eq!(config.accounts.len(), 1);
        let smtp = config.accounts[0]
            .smtp
            .as_ref()
            .expect("smtp should be Some");
        assert_eq!(smtp.host, "smtp.example.com");
        assert_eq!(smtp.port, 587);
        assert!(matches!(smtp.security, SmtpSecurityConfig::StartTls));
    }

    #[test]
    fn serialize_deserialize() {
        let config = ServerConfig {
            socket_path: Some("/run/custom.sock".into()),
            db_path: "/var/lib/mail-cat".into(),
            index_path: "/var/lib/mail-cat/index".into(),
            accounts: vec![AccountConfig {
                name: "Test Account".into(),
                email: "test@example.com".into(),
                provider_type: ProviderTypeConfig::Imap,
                imap_host: "imap.example.com".into(),
                imap_port: 993,
                use_tls: true,
                jmap_url: None,
                username: "test@example.com".into(),
                password: Some("secret".into()),
                smtp: Some(SmtpAccountConfig {
                    host: "smtp.example.com".into(),
                    port: 587,
                    security: SmtpSecurityConfig::StartTls,
                    username: None,
                    password: None,
                }),
                oauth_provider: None,
                daily_download_mb: Some(10),
            }],
            ui_bin: "/usr/local/bin/mail-cat-ui".into(),
            log_level: Some("debug".into()),
        };

        let toml = toml::to_string_pretty(&config).unwrap();
        let parsed: ServerConfig = toml::from_str(&toml).unwrap();

        assert_eq!(parsed.socket_path, config.socket_path);
        assert_eq!(parsed.accounts.len(), 1);
        assert_eq!(parsed.accounts[0].name, "Test Account");
    }

    const OAUTH_ACCOUNT_TOML: &str = r#"
[[accounts]]
name = "Work Gmail"
email = "me@gmail.com"
provider_type = "imap"
imap_host = "imap.gmail.com"
imap_port = 993
use_tls = true
username = "me@gmail.com"
oauth_provider = "google"

[accounts.smtp]
host = "smtp.gmail.com"
port = 587
security = "start_tls"
"#;

    #[test]
    fn account_config_parses_oauth_provider() {
        let config: ServerConfig = toml::from_str(OAUTH_ACCOUNT_TOML).unwrap();
        assert_eq!(config.accounts.len(), 1);
        assert_eq!(
            config.accounts[0].oauth_provider,
            Some(OAuthProviderConfig::Google)
        );
        assert!(config.accounts[0].password.is_none());
    }

    #[test]
    fn account_config_without_oauth_provider_defaults_to_none() {
        let config: ServerConfig = toml::from_str(
            r#"
[[accounts]]
name = "Plain"
email = "me@example.com"
provider_type = "imap"
imap_host = "imap.example.com"
imap_port = 993
use_tls = true
username = "me@example.com"
"#,
        )
        .unwrap();
        assert_eq!(config.accounts[0].oauth_provider, None);
    }
}
