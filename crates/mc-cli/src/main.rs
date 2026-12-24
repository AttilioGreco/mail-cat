mod commands;
mod toon;

use anyhow::Result;
use clap::{Parser, Subcommand};
use mc_client::MailCatClient;

#[derive(Parser)]
#[command(
    name = "mc",
    about = "mail-cat CLI — debug and explore the gRPC server",
    version,
    long_version = concat!(
        env!("CARGO_PKG_VERSION"),
        "\ncommit: ", env!("BUILD_GIT_SHA"),
        "\nbuilt:  ", env!("BUILD_DATE"),
        "\n",        env!("BUILD_RUSTC"),
    ),
)]
struct Cli {
    /// Server socket path (default: the per-user mail-cat socket)
    #[arg(long, env = "MAILCAT_SOCKET")]
    socket: Option<std::path::PathBuf>,

    /// Print list/show results as JSON instead of tables (same as --format json)
    #[arg(long, global = true)]
    json: bool,

    /// Output format: table, json or toon (compact, for assistants; the `labels`,
    /// `calendars`, `events` and synced `contacts` commands print it by default, the others print tables)
    #[arg(long, global = true, value_enum)]
    format: Option<commands::Format>,

    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand)]
enum Command {
    /// Manage email accounts
    #[command(subcommand)]
    Accounts(commands::accounts::AccountsCmd),

    /// Manage contacts and the contact search index
    #[command(subcommand)]
    Contacts(commands::contacts::ContactsCmd),

    /// Calendars synced with a server, and their sync health
    #[command(subcommand)]
    Calendars(commands::calendars::CalendarsCmd),

    /// List, read and edit calendar events
    #[command(subcommand)]
    Events(commands::calendars::EventsCmd),

    /// List mailboxes for an account
    #[command(subcommand)]
    Mailboxes(commands::mailboxes::MailboxesCmd),

    /// Label suggestion: evaluate the classifier
    #[command(subcommand)]
    Labels(commands::labels::LabelsCmd),

    /// List and read messages
    #[command(subcommand)]
    Messages(commands::messages::MessagesCmd),

    /// List and explore email conversations (threads)
    #[command(subcommand)]
    Conversations(commands::conversations::ConversationsCmd),

    /// Sync an account with the mail server
    Sync {
        /// Account ID to sync
        account_id: String,
        /// Force full sync instead of incremental
        #[arg(long)]
        full: bool,
        /// Sync only this mailbox (ID, path or display name)
        #[arg(long)]
        mailbox: Option<String>,
    },

    /// Stream Inbox unread counts across accounts (one snapshot per line with --json)
    WatchUnread,

    /// Watch a mailbox for real-time IMAP IDLE events
    Watch {
        /// Mailbox ID to watch
        mailbox_id: String,
    },
}

#[tokio::main]
async fn main() -> Result<()> {
    let cli = Cli::parse();
    let format = if cli.json {
        commands::Format::Json
    } else {
        cli.format.unwrap_or(commands::Format::Table)
    };
    let json = format == commands::Format::Json;

    let socket = cli
        .socket
        .unwrap_or_else(mc_shared::ipc::default_socket_path);
    let client = MailCatClient::connect(&socket).await.map_err(|e| {
        anyhow::anyhow!(
            "Cannot connect to server at {}: {}\nIs `just server` running?",
            socket.display(),
            e
        )
    })?;

    match cli.command {
        Command::Accounts(cmd) => commands::accounts::run(cmd, client, json).await,
        Command::Contacts(cmd) => commands::contacts::run(cmd, client, format).await,
        Command::Calendars(cmd) => commands::calendars::run_calendars(cmd, client, format).await,
        Command::Events(cmd) => commands::calendars::run_events(cmd, client, format).await,
        Command::Mailboxes(cmd) => commands::mailboxes::run(cmd, client, json).await,
        Command::Labels(cmd) => commands::labels::run(cmd, client, format).await,
        Command::Messages(cmd) => commands::messages::run(cmd, client, json).await,
        Command::Conversations(cmd) => commands::conversations::run(cmd, client, json).await,
        Command::Sync {
            account_id,
            full,
            mailbox,
        } => commands::sync::run(account_id, full, mailbox, client).await,
        Command::WatchUnread => commands::watch_unread::run(client, format).await,
        Command::Watch { mailbox_id } => commands::watch::run(mailbox_id, client).await,
    }
}
