//! `mc labels rules`: the suggestion rules the user switched off. A rule is
//! switched off from a message it matches (in the app); here it is listed and
//! switched back on. See docs/mc-labels-cli.md.

use anyhow::Result;
use clap::{Args, Subcommand, ValueEnum};
use mc_client::MailCatClient;
use serde_json::json;
use tabled::{Table, Tabled};

use super::super::accounts::find_account;
use super::super::{Format, print_json};
use super::render;

#[derive(Args)]
#[command(args_conflicts_with_subcommands = true, subcommand_negates_reqs = true)]
pub struct RulesArgs {
    /// Account ID, name or email; its training group's rules are listed
    #[arg(required = true)]
    account: Option<String>,
    #[command(subcommand)]
    cmd: Option<RulesCmd>,
}

#[derive(Subcommand)]
enum RulesCmd {
    /// Switch a rule back on
    On {
        /// Account ID, name or email
        account: String,
        /// Label key, as `mc labels rules <account>` prints it
        label: String,
        #[arg(value_enum)]
        kind: KindArg,
        /// The sender address, List-Id or other label of the rule
        value: String,
    },
}

#[derive(Clone, Copy, ValueEnum)]
enum KindArg {
    Sender,
    List,
    #[value(name = "goes_with")]
    GoesWith,
}

impl KindArg {
    fn as_str(self) -> &'static str {
        match self {
            Self::Sender => "sender",
            Self::List => "list",
            Self::GoesWith => "goes_with",
        }
    }
}

#[derive(Tabled)]
struct Row {
    #[tabled(rename = "Label")]
    label: String,
    #[tabled(rename = "Kind")]
    kind: String,
    #[tabled(rename = "Value")]
    value: String,
}

pub async fn run(args: RulesArgs, client: MailCatClient, fmt: Format) -> Result<()> {
    if let Some(RulesCmd::On {
        account,
        label,
        kind,
        value,
    }) = args.cmd
    {
        let id = find_account(&client, &account).await?.id;
        client
            .unblock_rule(&id, &label, kind.as_str(), &value)
            .await?;
        if fmt == Format::Json {
            return print_json(&json!({"label": label, "kind": kind.as_str(), "value": value}));
        }
        println!("Rule switched back on for {label}");
        return Ok(());
    }
    // clap requires the account without a subcommand.
    let id = find_account(&client, &args.account.unwrap_or_default())
        .await?
        .id;
    let rules = client.list_blocked_rules(&id).await?;
    match fmt {
        Format::Json => return print_json(&rules),
        Format::Toon => render::rules(&rules).print(),
        Format::Table if rules.is_empty() => println!("No rule is switched off."),
        Format::Table => println!(
            "{}",
            Table::new(rules.into_iter().map(|r| Row {
                label: r.label,
                kind: r.kind,
                value: r.value,
            }))
        ),
    }
    Ok(())
}
