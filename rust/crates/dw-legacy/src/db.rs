//! The old apps' SQLite stores: Android's Room database and address book, iOS's `store.db`.
//!
//! The files are never opened where they are: SQLite would write a `-shm` file beside one, or
//! roll back its journal. [`OldDb::open`] copies a database, with the journal that holds its
//! newest rows, into a private directory and reads the copy.
//!
//! Tables gained columns from version to version, so a column is looked up, and one that is
//! missing reads as `NULL`. A table that is missing has no rows. Only real tables and stored
//! columns are read, never a view, a virtual table or a generated column, so nothing in a
//! crafted schema runs.

use std::collections::BTreeSet;
use std::io::{self, Read};
use std::path::{Path, PathBuf};

use rusqlite::config::DbConfig;
use rusqlite::limits::Limit;
use rusqlite::types::ValueRef;
use rusqlite::{Connection, OpenFlags};

use crate::{LegacyError, Network, Secret};

/// Largest file copied. The old apps' largest, with their display caches, is tens of megabytes.
const MAX_FILE: u64 = 1024 * 1024 * 1024;
/// Largest row or string SQLite may build for us.
const MAX_ROW: i32 = 4 * 1024 * 1024;
/// Largest value taken from a row.
const MAX_VALUE: usize = 256 * 1024;
/// Most rows read from one table.
pub const MAX_ROWS: usize = 100_000;

/// The rows read from a table.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Rows<T> {
    pub rows: Vec<T>,
    /// Rows that hold something the old app does not write.
    pub unreadable: u64,
    /// `false`: the table is damaged or over [`MAX_ROWS`], and there are rows that were not read.
    pub complete: bool,
}

impl<T> Rows<T> {
    fn none() -> Self {
        Self {
            rows: Vec::new(),
            unreadable: 0,
            complete: true,
        }
    }
}

fn database(e: rusqlite::Error) -> LegacyError {
    // SQLite's own words may quote a schema; its code can't.
    LegacyError::Database(match e.sqlite_error() {
        Some(e) => format!("{:?}", e.code),
        None => "not readable".into(),
    })
}

/// A private copy of an old database, deleted when dropped.
pub struct OldDb {
    conn: Option<Connection>,
    files: Vec<PathBuf>,
}

impl OldDb {
    /// Copies `source` into `private` (created owner-only when missing) and opens the copy.
    /// `Ok(None)` when there is no such database.
    pub fn open(source: &Path, private: &Path) -> Result<Option<Self>, LegacyError> {
        let name = source.file_name().ok_or(LegacyError::Malformed("path"))?;
        let mut db = Self {
            conn: None,
            files: Vec::new(),
        };
        dw_fs::create_private_dir(private)?;
        for end in ["", "-wal", "-journal"] {
            let beside = |path: &Path| {
                let mut name = name.to_owned();
                name.push(end);
                path.with_file_name(name)
            };
            let from = beside(source);
            let mut file = match dw_fs::open_regular_read(&from) {
                Ok(file) => file,
                Err(e) if e.kind() == io::ErrorKind::NotFound && end.is_empty() => return Ok(None),
                Err(e) if e.kind() == io::ErrorKind::NotFound => continue,
                Err(e) => return Err(e.into()),
            };
            let to = beside(&private.join(name));
            // What a killed import left.
            match std::fs::remove_file(&to) {
                Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e.into()),
                _ => {}
            }
            let mut copy = dw_fs::create_new_owner_only(&to)?;
            db.files.push(to);
            let copied = io::copy(&mut (&mut file).take(MAX_FILE + 1), &mut copy)?;
            if copied > MAX_FILE {
                return Err(LegacyError::TooLarge("database"));
            }
        }
        let conn = Connection::open_with_flags(
            &db.files[0],
            OpenFlags::SQLITE_OPEN_READ_WRITE
                | OpenFlags::SQLITE_OPEN_NO_MUTEX
                | OpenFlags::SQLITE_OPEN_NOFOLLOW,
        )
        .map_err(database)?;
        guard(&conn).map_err(database)?;
        let conn = db.conn.insert(conn);
        // The first read of the file: whether it is a database, and its journal's rows.
        conn.query_row("SELECT count(*) FROM sqlite_schema", [], |r| {
            r.get::<_, i64>(0)
        })
        .map_err(database)?;
        Ok(Some(db))
    }

    fn conn(&self) -> &Connection {
        self.conn.as_ref().expect("open until dropped")
    }

    /// The stored columns of the ordinary table `name`; `None`: there is no such table.
    fn columns(&self, name: &str) -> Result<Option<BTreeSet<String>>, LegacyError> {
        let conn = self.conn();
        let read = || {
            let tables: i64 = conn.query_row(
                "SELECT count(*) FROM pragma_table_list \
                 WHERE schema = 'main' AND name = ?1 AND type = 'table'",
                [name],
                |r| r.get(0),
            )?;
            if tables == 0 {
                return Ok(None);
            }
            conn.prepare("SELECT name FROM pragma_table_xinfo(?1) WHERE hidden = 0")?
                .query_map([name], |r| r.get(0))?
                .collect::<rusqlite::Result<BTreeSet<String>>>()
                .map(Some)
        };
        read().map_err(database)
    }

    /// Reads `wanted` of every row of `table`, in that order.
    fn read<T>(
        &self,
        table: &str,
        wanted: &[&str],
        parse: impl Fn(&Row<'_>) -> Result<T, Bad>,
    ) -> Result<Rows<T>, LegacyError> {
        let Some(columns) = self.columns(table)? else {
            return Ok(Rows::none());
        };
        let list: Vec<String> = (wanted.iter())
            .map(|name| match columns.contains(*name) {
                true => format!("\"{name}\""),
                false => "NULL".into(),
            })
            .collect();
        let sql = format!("SELECT {} FROM \"{table}\"", list.join(", "));
        let mut statement = self.conn().prepare(&sql).map_err(database)?;
        let mut found = statement.query([]).map_err(database)?;
        let mut out = Rows::none();
        loop {
            match found.next() {
                Ok(None) => break,
                Ok(Some(_)) if out.rows.len() + out.unreadable as usize >= MAX_ROWS => {
                    out.complete = false;
                    break;
                }
                Ok(Some(row)) => match parse(&Row(row)) {
                    Ok(parsed) => out.rows.push(parsed),
                    Err(Bad) => out.unreadable += 1,
                },
                // A damaged page, or a row over the limit: what was read stands.
                Err(_) => {
                    out.complete = false;
                    break;
                }
            }
        }
        Ok(out)
    }
}

impl Drop for OldDb {
    fn drop(&mut self) {
        // Closed first: it removes the copy's own `-wal` and `-shm`.
        self.conn = None;
        for file in &self.files {
            let _ = std::fs::remove_file(file);
        }
        if let Some(main) = self.files.first() {
            let mut shm = main.clone().into_os_string();
            shm.push("-shm");
            let _ = std::fs::remove_file(shm);
        }
    }
}

fn guard(conn: &Connection) -> rusqlite::Result<()> {
    conn.set_db_config(DbConfig::SQLITE_DBCONFIG_DEFENSIVE, true)?;
    conn.set_db_config(DbConfig::SQLITE_DBCONFIG_TRUSTED_SCHEMA, false)?;
    conn.set_limit(Limit::SQLITE_LIMIT_LENGTH, MAX_ROW)?;
    conn.set_limit(Limit::SQLITE_LIMIT_ATTACHED, 0)?;
    conn.pragma_update(None, "query_only", true)
}

/// A value the old app would not have written.
struct Bad;

struct Row<'a>(&'a rusqlite::Row<'a>);

impl Row<'_> {
    fn value(&self, at: usize) -> Result<ValueRef<'_>, Bad> {
        self.0.get_ref(at).map_err(|_| Bad)
    }

    /// `None` for `NULL` and for an empty string.
    fn text(&self, at: usize) -> Result<Option<String>, Bad> {
        match self.value(at)? {
            ValueRef::Null => Ok(None),
            ValueRef::Text(t) if t.len() <= MAX_VALUE => match std::str::from_utf8(t) {
                Ok("") => Ok(None),
                Ok(t) => Ok(Some(t.to_owned())),
                Err(_) => Err(Bad),
            },
            _ => Err(Bad),
        }
    }

    fn need(&self, at: usize) -> Result<String, Bad> {
        self.text(at)?.ok_or(Bad)
    }

    fn secret(&self, at: usize) -> Result<Option<Secret>, Bad> {
        match self.value(at)? {
            ValueRef::Null | ValueRef::Text([]) => Ok(None),
            ValueRef::Text(t) if t.len() <= MAX_VALUE && std::str::from_utf8(t).is_ok() => {
                Ok(Some(Secret::new(t.to_vec())))
            }
            _ => Err(Bad),
        }
    }

    fn integer(&self, at: usize) -> Result<Option<i64>, Bad> {
        match self.value(at)? {
            ValueRef::Null => Ok(None),
            ValueRef::Integer(n) => Ok(Some(n)),
            _ => Err(Bad),
        }
    }

    fn blob32(&self, at: usize) -> Result<Option<[u8; 32]>, Bad> {
        match self.value(at)? {
            ValueRef::Null => Ok(None),
            ValueRef::Blob(b) => b.try_into().map(Some).map_err(|_| Bad),
            _ => Err(Bad),
        }
    }

    /// An Android transaction id: stored in the order it is shown in.
    fn shown_txid(&self, at: usize) -> Result<Option<String>, Bad> {
        Ok(self.blob32(at)?.map(hex::encode))
    }

    /// An iOS transaction id: stored in the network's order, the reverse of the one shown.
    fn wire_txid(&self, at: usize) -> Result<Option<String>, Bad> {
        Ok(self.blob32(at)?.map(|mut id| {
            id.reverse();
            hex::encode(id)
        }))
    }
}

/// A bought gift card. Everything that spends it is a [`Secret`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GiftCard {
    /// The payment for it, as shown to users.
    pub txid: String,
    /// Which of the cards this payment bought.
    pub index: u32,
    pub merchant: String,
    /// The card's value in the shop's currency, as the old app stored it.
    pub price: String,
    pub number: Option<Secret>,
    pub pin: Option<Secret>,
    pub barcode: Option<Secret>,
    pub barcode_format: Option<String>,
    /// The page that claims or shows the card.
    pub link: Option<Secret>,
    pub link_challenge: Option<Secret>,
    /// The shop's order number.
    pub note: Option<String>,
    /// iOS only.
    pub provider: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TaxCategory {
    Income,
    Expense,
    TransferIn,
    TransferOut,
}

/// What the user wrote about a transaction; at least one of the two.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TxNote {
    pub txid: String,
    pub note: Option<String>,
    pub category: Option<TaxCategory>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Direction {
    Sell,
    Buy,
}

/// A swap that had not finished.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Swap {
    /// The Dash payment of a sale, as shown to users; the deposit address of a purchase.
    pub id: String,
    pub direction: Direction,
    pub service: String,
    pub provider: Option<String>,
    pub from_asset: String,
    pub to_asset: String,
    pub to_address: String,
    pub deposit_address: Option<String>,
    /// iOS purchases: the memo the deposit must carry.
    pub deposit_memo: Option<String>,
    pub from_amount: Option<String>,
    pub expected_amount: Option<String>,
    /// The old app's word for its state, in lower case.
    pub status: String,
    /// Milliseconds since 1970.
    pub created_ms: i64,
}

/// An invitation this wallet made and nobody had used: its link holds the money.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SentInvitation {
    pub link: Secret,
    pub memo: Option<String>,
    /// Milliseconds since 1970.
    pub created_ms: i64,
    pub txid: Option<String>,
}

/// A voting key the user brought into the Android wallet.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VotingKey {
    pub pro_tx_hash: String,
    pub key: Secret,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AddressLabel {
    pub address: String,
    pub label: String,
}

/// Android's Room database: `databases/dash-wallet-database`, versions 12 to 25.
pub struct AndroidDb(pub OldDb);

impl AndroidDb {
    pub fn gift_cards(&self) -> Result<Rows<GiftCard>, LegacyError> {
        gift_cards(
            &self.0,
            |row| row.shown_txid(0),
            |row| match row.value(3)? {
                ValueRef::Real(price) if price.is_finite() => Ok(price.to_string()),
                ValueRef::Integer(price) => Ok(price.to_string()),
                _ => Err(Bad),
            },
        )
    }

    pub fn notes(&self) -> Result<Rows<TxNote>, LegacyError> {
        let wanted = ["txId", "memo", "taxCategory"];
        let rows = self.0.read("transaction_metadata", &wanted, |row| {
            Ok(TxNote {
                txid: row.shown_txid(0)?.ok_or(Bad)?,
                note: row.text(1)?,
                category: match row.text(2)?.as_deref() {
                    None | Some("Invalid") => None,
                    Some("Income") => Some(TaxCategory::Income),
                    Some("Expense") => Some(TaxCategory::Expense),
                    Some("TransferIn") => Some(TaxCategory::TransferIn),
                    Some("TransferOut") => Some(TaxCategory::TransferOut),
                    Some(_) => return Err(Bad),
                },
            })
        })?;
        Ok(with_content(rows))
    }

    pub fn unfinished_swaps(&self) -> Result<Rows<Swap>, LegacyError> {
        let wanted = [
            "txId",
            "service",
            "provider",
            "fromAsset",
            "toAsset",
            "toAddress",
            "depositAddress",
            "expectedToAmount",
            "status",
            "timestamp",
        ];
        let rows = self.0.read("swap_orders", &wanted, |row| {
            Ok(Swap {
                id: row.shown_txid(0)?.ok_or(Bad)?,
                direction: Direction::Sell,
                service: row.need(1)?,
                provider: row.text(2)?,
                from_asset: row.need(3)?,
                to_asset: row.need(4)?,
                to_address: row.need(5)?,
                deposit_address: row.text(6)?,
                deposit_memo: None,
                from_amount: None,
                expected_amount: row.text(7)?,
                status: row.need(8)?.to_ascii_lowercase(),
                created_ms: row.integer(9)?.ok_or(Bad)?,
            })
        })?;
        Ok(unfinished(rows))
    }

    /// Invitations made here that nobody had used, and that still have their link.
    pub fn sent_invitations(&self) -> Result<Rows<SentInvitation>, LegacyError> {
        let wanted = [
            "dynamicLink",
            "shortDynamicLink",
            "memo",
            "createdAt",
            "txid",
            "acceptedAt",
        ];
        let read = self.0.read("invitation_table", &wanted, |row| {
            let used = row.integer(5)?.unwrap_or(0) > 0;
            // The short link leads to the long one, which holds the key.
            let Some(link) = row.secret(0)?.or(row.secret(1)?).filter(|_| !used) else {
                return Ok(None);
            };
            Ok(Some(SentInvitation {
                link,
                memo: row.text(2)?,
                created_ms: row.integer(3)?.unwrap_or(0),
                txid: row.shown_txid(4)?,
            }))
        })?;
        Ok(Rows {
            rows: read.rows.into_iter().flatten().collect(),
            unreadable: read.unreadable,
            complete: read.complete,
        })
    }

    pub fn voting_keys(&self) -> Result<Rows<VotingKey>, LegacyError> {
        let wanted = ["proTxHash", "votingPrivateKey"];
        self.0.read("imported_masternode_keys", &wanted, |row| {
            Ok(VotingKey {
                pro_tx_hash: row.shown_txid(0)?.ok_or(Bad)?,
                key: match row.value(1)? {
                    ValueRef::Blob(key) if key.len() == 32 => Secret::new(key.to_vec()),
                    _ => return Err(Bad),
                },
            })
        })
    }
}

/// Android's address book: `databases/address_book`.
pub struct AddressBook(pub OldDb);

impl AddressBook {
    pub fn labels(&self) -> Result<Rows<AddressLabel>, LegacyError> {
        let read = self.0.read("address_book", &["address", "label"], |row| {
            let address = row.need(0)?;
            Ok(row.text(1)?.map(|label| AddressLabel { address, label }))
        })?;
        Ok(Rows {
            rows: read.rows.into_iter().flatten().collect(),
            unreadable: read.unreadable,
            complete: read.complete,
        })
    }
}

/// iOS's `Documents/store.db`.
pub struct IosDb(pub OldDb);

impl IosDb {
    pub fn gift_cards(&self) -> Result<Rows<GiftCard>, LegacyError> {
        gift_cards(&self.0, |row| row.wire_txid(0), |row| row.need(3))
    }

    pub fn notes(&self) -> Result<Rows<TxNote>, LegacyError> {
        let wanted = ["txHash", "memo", "taxCategory"];
        let rows = self.0.read("tx_userinfo", &wanted, |row| {
            Ok(TxNote {
                txid: row.wire_txid(0)?.ok_or(Bad)?,
                note: row.text(1)?,
                category: match row.integer(2)? {
                    // Never chosen; 5 is the app's own word for a move within the wallet.
                    None | Some(0 | 5) => None,
                    Some(1) => Some(TaxCategory::Income),
                    Some(2) => Some(TaxCategory::TransferIn),
                    Some(3) => Some(TaxCategory::TransferOut),
                    Some(4) => Some(TaxCategory::Expense),
                    Some(_) => return Err(Bad),
                },
            })
        })?;
        Ok(with_content(rows))
    }

    /// Unfinished swaps, each with the network of the wallet a purchase was made in.
    pub fn unfinished_swaps(&self) -> Result<Rows<(Swap, Option<Network>)>, LegacyError> {
        let wanted = [
            "id",
            "direction",
            "service",
            "provider",
            "fromAsset",
            "toAsset",
            "toAddress",
            "depositAddress",
            "depositMemo",
            "fromAmount",
            "expectedToAmount",
            "status",
            "timestamp",
            "ownerNetwork",
        ];
        let read = self.0.read("swap_orders", &wanted, |row| {
            let swap = Swap {
                id: row.need(0)?,
                direction: match row.need(1)?.as_str() {
                    "sell" => Direction::Sell,
                    "buy" => Direction::Buy,
                    _ => return Err(Bad),
                },
                service: row.need(2)?,
                provider: row.text(3)?,
                from_asset: row.need(4)?,
                to_asset: row.need(5)?,
                to_address: row.need(6)?,
                deposit_address: row.text(7)?,
                deposit_memo: row.text(8)?,
                from_amount: row.text(9)?,
                expected_amount: row.text(10)?,
                status: row.need(11)?.to_ascii_lowercase(),
                created_ms: row.integer(12)?.ok_or(Bad)?,
            };
            let network = match row.text(13)?.as_deref() {
                Some("0") => Some(Network::Mainnet),
                Some("1") => Some(Network::Testnet),
                _ => None,
            };
            Ok((swap, network))
        })?;
        Ok(Rows {
            rows: (read.rows.into_iter())
                .filter(|(swap, _)| !swap.finished())
                .collect(),
            unreadable: read.unreadable,
            complete: read.complete,
        })
    }
}

fn gift_cards(
    db: &OldDb,
    txid: impl Fn(&Row<'_>) -> Result<Option<String>, Bad>,
    price: impl Fn(&Row<'_>) -> Result<String, Bad>,
) -> Result<Rows<GiftCard>, LegacyError> {
    let wanted = [
        "txId",
        "index",
        "merchantName",
        "price",
        "number",
        "pin",
        "barcodeValue",
        "barcodeFormat",
        "merchantUrl",
        "redeemUrlChallenge",
        "note",
        "provider",
    ];
    db.read("gift_cards", &wanted, |row| {
        Ok(GiftCard {
            txid: txid(row)?.ok_or(Bad)?,
            index: row.integer(1)?.unwrap_or(0).try_into().map_err(|_| Bad)?,
            merchant: row.text(2)?.unwrap_or_default(),
            price: price(row)?,
            number: row.secret(4)?,
            pin: row.secret(5)?,
            barcode: row.secret(6)?,
            barcode_format: row.text(7)?,
            link: row.secret(8)?,
            link_challenge: row.secret(9)?,
            note: row.text(10)?,
            provider: row.text(11)?,
        })
    })
}

/// Both apps keep a row for every transaction they showed; most say nothing.
fn with_content(mut rows: Rows<TxNote>) -> Rows<TxNote> {
    rows.rows
        .retain(|n| n.note.is_some() || n.category.is_some());
    rows
}

impl Swap {
    fn finished(&self) -> bool {
        matches!(
            self.status.as_str(),
            "completed" | "refunded" | "failed" | "expired"
        )
    }
}

fn unfinished(mut rows: Rows<Swap>) -> Rows<Swap> {
    rows.rows.retain(|swap| !swap.finished());
    rows
}
