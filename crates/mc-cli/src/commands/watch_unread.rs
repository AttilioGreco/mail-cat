use std::io::{self, Write};
use std::time::Duration;

use anyhow::{Result, bail};
use mc_client::{MailCatClient, types::MailboxKind};
use serde::Serialize;
use tokio_stream::{StreamExt, StreamMap, StreamNotifyClose};

use super::Format;

#[derive(Debug, PartialEq, Eq, Serialize)]
struct AccountCount {
    name: String,
    count: u64,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
struct Snapshot {
    total: u64,
    accounts: Vec<AccountCount>,
}

impl Snapshot {
    fn new(mut accounts: Vec<AccountCount>) -> Self {
        accounts.sort_by(|a, b| b.count.cmp(&a.count).then(a.name.cmp(&b.name)));
        Self {
            total: accounts.iter().map(|a| a.count).sum(),
            accounts,
        }
    }
}

async fn read_counts(client: &MailCatClient) -> Result<(Vec<String>, Snapshot)> {
    let mut ids = Vec::new();
    let mut counts = Vec::new();
    for account in client.list_accounts().await? {
        let mut inboxes = client
            .list_mailboxes(&account.id)
            .await?
            .into_iter()
            .filter(|m| m.mailbox_type == MailboxKind::Inbox)
            .peekable();
        if inboxes.peek().is_none() {
            continue;
        }
        let mut count = 0;
        for inbox in inboxes {
            ids.push(inbox.id);
            count += u64::from(inbox.unread_messages);
        }
        counts.push(AccountCount {
            name: account.name,
            count,
        });
    }
    ids.sort();
    Ok((ids, Snapshot::new(counts)))
}

pub async fn run(client: MailCatClient, format: Format) -> Result<()> {
    if format == Format::Toon {
        bail!("watch-unread supports table and json output");
    }
    let (mut ids, _) = read_counts(&client).await?;
    let mut previous = None;
    loop {
        let mut streams = StreamMap::new();
        for (index, id) in ids.iter().enumerate() {
            let stream = client.watch_mailbox(id).await?;
            streams.insert(index, StreamNotifyClose::new(stream));
        }
        // Read after subscribing so changes during setup cannot be lost.
        let mut refresh = tokio::time::interval(Duration::from_secs(60));
        refresh.tick().await;
        let next_ids = loop {
            let (current_ids, state) = read_counts(&client).await?;
            if current_ids != ids {
                break current_ids;
            }
            if previous.as_ref() != Some(&state) {
                let mut out = io::stdout().lock();
                if format == Format::Json {
                    serde_json::to_writer(&mut out, &state)?;
                    writeln!(out)?;
                } else {
                    writeln!(out, "{}", state.total)?;
                }
                out.flush()?;
                previous = Some(state);
            }

            // Events invalidate the snapshot. Coalesce bursts during sync.
            // Periodic discovery also handles new accounts and missed events.
            tokio::select! {
                _ = refresh.tick() => (),
                event = streams.next(), if !streams.is_empty() => {
                    match event {
                        Some((_, Some(result))) => { result?; }
                        _ => bail!("mailbox stream closed"),
                    }
                    let until = tokio::time::Instant::now() + Duration::from_millis(100);
                    while tokio::time::Instant::now() < until {
                        tokio::select! {
                            _ = tokio::time::sleep_until(until) => break,
                            next = streams.next() => match next {
                                Some((_, Some(result))) => { result?; }
                                _ => bail!("mailbox stream closed"),
                            }
                        }
                    }
                }
            }
        };
        drop(streams);
        ids = next_ids;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_snapshot() {
        assert_eq!(
            serde_json::to_string(&Snapshot::new(vec![])).unwrap(),
            r#"{"total":0,"accounts":[]}"#
        );
    }

    #[test]
    fn stable_single_line_with_zero_counts_and_duplicate_names() {
        let make = |name: &str, count| AccountCount {
            name: name.into(),
            count,
        };
        let state = Snapshot::new(vec![make("B", 2), make("A\n", 2), make("B", 0)]);
        let line = serde_json::to_string(&state).unwrap();
        assert_eq!(
            line,
            r#"{"total":4,"accounts":[{"name":"A\n","count":2},{"name":"B","count":2},{"name":"B","count":0}]}"#
        );
    }
}
