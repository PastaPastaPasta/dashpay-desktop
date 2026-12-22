//! The databases, made from the old apps' own table definitions (`testdata/*.sql`).

use std::path::Path;

use dw_legacy::db::{AddressBook, AndroidDb, Direction, IosDb, OldDb, TaxCategory, TxNote};
use dw_legacy::{LegacyError, Network};
use rusqlite::{Connection, params};

const ROOM: [(u32, &str); 4] = [
    (12, include_str!("../testdata/room-12.sql")),
    (13, include_str!("../testdata/room-13.sql")),
    (18, include_str!("../testdata/room-18.sql")),
    (25, include_str!("../testdata/room-25.sql")),
];
const STORE_9: &str = include_str!("../testdata/store-9.1.sql");
const STORE_8: &str = include_str!("../testdata/store-8.6.sql");

struct Fixture {
    dir: tempfile::TempDir,
    /// Kept open, so its newest rows stay in the `-wal` file as after a kill.
    conn: Connection,
}

impl Fixture {
    fn new(schema: &str) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let conn = Connection::open(dir.path().join("old.db")).unwrap();
        conn.pragma_update(None, "journal_mode", "wal").unwrap();
        conn.execute_batch(schema).unwrap();
        Self { dir, conn }
    }

    fn open(&self) -> OldDb {
        let private = self.dir.path().join("private");
        (OldDb::open(&self.dir.path().join("old.db"), &private).unwrap()).expect("a database")
    }
}

fn id(first: u8, last: u8) -> [u8; 32] {
    let mut id = [0; 32];
    (id[0], id[31]) = (first, last);
    id
}

fn names(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = (std::fs::read_dir(dir).unwrap())
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    names.sort();
    names
}

#[test]
fn a_database_is_read_from_a_copy_with_its_newest_rows_and_left_as_it_was() {
    let f = Fixture::new(STORE_9);
    f.conn
        .execute(
            "INSERT INTO tx_userinfo (txHash, memo) VALUES (?1, 'in the wal')",
            [id(1, 2)],
        )
        .unwrap();
    let old = f.dir.path().join("old.db");
    let before = (names(f.dir.path()), std::fs::read(&old).unwrap());
    let wal = std::fs::read(f.dir.path().join("old.db-wal")).unwrap();
    assert!(!wal.is_empty());
    let db = IosDb(f.open());
    assert_eq!(db.notes().unwrap().rows.len(), 1);
    let private = f.dir.path().join("private");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt as _;
        let mode = |p: &Path| std::fs::metadata(p).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode(&private), 0o700);
        assert_eq!(mode(&private.join("old.db")), 0o600);
    }
    drop(db);
    assert_eq!(names(&private), Vec::<String>::new());
    std::fs::remove_dir(&private).unwrap();
    assert_eq!((names(f.dir.path()), std::fs::read(&old).unwrap()), before);
    assert_eq!(std::fs::read(f.dir.path().join("old.db-wal")).unwrap(), wal);
}

#[test]
fn a_missing_database_is_none_and_anything_else_an_error() {
    let dir = tempfile::tempdir().unwrap();
    let private = dir.path().join("private");
    let open = |name: &str| OldDb::open(&dir.path().join(name), &private).map(|db| db.is_some());
    assert_eq!(open("none.db"), Ok(false));
    std::fs::write(dir.path().join("text.db"), [b'x'; 5000]).unwrap();
    assert!(matches!(open("text.db"), Err(LegacyError::Database(_))));
    std::fs::create_dir(dir.path().join("dir.db")).unwrap();
    assert!(matches!(open("dir.db"), Err(LegacyError::Io(_))));
    assert_eq!(names(&private), Vec::<String>::new());
}

#[test]
fn android_gift_cards_are_read_from_every_schema() {
    for (version, schema) in ROOM {
        let f = Fixture::new(schema);
        let columns = |extra: &str, values: &str| {
            format!(
                "INSERT INTO gift_cards (txId, merchantName, price, number, pin, merchantUrl, note{extra}) \
                 VALUES (?1, 'Shop', 25.5, '6006 0000', '12', 'https://shop.example/c', '77'{values})"
            )
        };
        f.conn
            .execute(&columns("", ""), [id(0xaa, 0x01)])
            .unwrap_or_else(|_| {
                // `index` has no default from 18 on.
                f.conn
                    .execute(&columns(", \"index\"", ", 0"), [id(0xaa, 0x01)])
                    .unwrap()
            });
        if version >= 25 {
            let sql = columns(", \"index\", redeemUrlChallenge", ", 1, 'c'");
            f.conn.execute(&sql, [id(0xaa, 0x01)]).unwrap();
        }
        let cards = AndroidDb(f.open()).gift_cards().unwrap();
        assert!(cards.complete && cards.unreadable == 0, "{version}");
        assert_eq!(cards.rows.len(), if version >= 25 { 2 } else { 1 });
        let card = &cards.rows[0];
        // In the order it is stored in.
        assert!(card.txid.starts_with("aa00") && card.txid.ends_with("0001"));
        assert_eq!((card.index, card.price.as_str()), (0, "25.5"));
        assert_eq!(card.number.as_ref().unwrap().text(), Some("6006 0000"));
        assert_eq!(card.pin.as_ref().unwrap().text(), Some("12"));
        assert!(card.barcode.is_none() && card.provider.is_none());
        assert!(!format!("{card:?}").contains("6006"));
        if let Some(second) = cards.rows.get(1) {
            assert_eq!(second.index, 1);
            assert!(second.link_challenge.is_some());
        }
    }
}

#[test]
fn ios_gift_cards_are_read_with_and_without_the_newer_columns() {
    for schema in [STORE_8, STORE_9] {
        let f = Fixture::new(schema);
        f.conn
            .execute(
                "INSERT INTO gift_cards (txId, merchantName, price, barcodeValue, barcodeFormat) \
                 VALUES (?1, 'Shop', '10', '123', 'CODE128')",
                [id(0xaa, 0x01)],
            )
            .unwrap();
        let card = IosDb(f.open()).gift_cards().unwrap().rows.remove(0);
        // The reverse of the order it is stored in.
        assert!(card.txid.starts_with("0100") && card.txid.ends_with("00aa"));
        assert_eq!((card.index, card.price.as_str()), (0, "10"));
        assert_eq!(card.barcode_format.as_deref(), Some("CODE128"));
    }
}

#[test]
fn a_category_is_a_word_on_android_and_a_number_on_ios() {
    use TaxCategory::*;
    let expected = [Income, Expense, TransferIn, TransferOut];
    let f = Fixture::new(ROOM[3].1);
    let words = ["Income", "Expense", "TransferIn", "TransferOut"];
    for (i, word) in words.into_iter().chain(["Invalid", "Other"]).enumerate() {
        f.conn
            .execute(
                "INSERT INTO transaction_metadata (txId, timestamp, value, type, taxCategory, memo) \
                 VALUES (?1, 0, 0, 'Sent', ?2, '')",
                params![id(i as u8, 9), word],
            )
            .unwrap();
    }
    let android = AndroidDb(f.open()).notes().unwrap();
    assert_eq!(android.unreadable, 1);
    let f = Fixture::new(STORE_9);
    // 0 and 5 are the app's own, 6 is nothing it writes.
    for (i, n) in [1, 4, 2, 3, 0, 5, 6].into_iter().enumerate() {
        f.conn
            .execute(
                "INSERT INTO tx_userinfo (txHash, taxCategory) VALUES (?1, ?2)",
                params![id(9, i as u8), n],
            )
            .unwrap();
    }
    let ios = IosDb(f.open()).notes().unwrap();
    assert_eq!(ios.unreadable, 1);
    for notes in [android.rows, ios.rows] {
        let found: Vec<TaxCategory> = notes.iter().map(|n| n.category.unwrap()).collect();
        assert_eq!(found, expected);
    }
}

#[test]
fn rows_that_say_nothing_are_left_out() {
    let f = Fixture::new(STORE_9);
    for (i, memo) in [None, Some(""), Some("rent")].into_iter().enumerate() {
        f.conn
            .execute(
                "INSERT INTO tx_userinfo (txHash, taxCategory, memo) VALUES (?1, 0, ?2)",
                params![id(1, i as u8), memo],
            )
            .unwrap();
    }
    let notes = IosDb(f.open()).notes().unwrap().rows;
    let [TxNote { note, category, .. }] = notes.as_slice() else {
        panic!("{} notes", notes.len());
    };
    assert_eq!((note.as_deref(), *category), (Some("rent"), None));
}

#[test]
fn only_unfinished_swaps_are_kept() {
    let f = Fixture::new(ROOM[3].1);
    for (i, status) in ["PENDING", "COMPLETED", "SWAPPING", "REFUNDED"]
        .into_iter()
        .enumerate()
    {
        f.conn
            .execute(
                "INSERT INTO swap_orders (txId, service, fromAsset, toAsset, toAddress, \
                 depositAddress, status, timestamp, lastChecked) \
                 VALUES (?1, 'maya', 'DASH', 'BTC.BTC', 'to', 'vault', ?2, 5, 0)",
                params![id(i as u8, 1), status],
            )
            .unwrap();
    }
    let swaps = AndroidDb(f.open()).unfinished_swaps().unwrap().rows;
    let states: Vec<&str> = swaps.iter().map(|s| s.status.as_str()).collect();
    assert_eq!(states, ["pending", "swapping"]);
    assert_eq!(swaps[0].direction, Direction::Sell);

    let f = Fixture::new(STORE_9);
    f.conn
        .execute(
            "INSERT INTO swap_orders (id, direction, service, fromAsset, toAsset, toAddress, \
             status, timestamp, finalisedAt, lastChecked, depositMemo, ownerNetwork) \
             VALUES ('deposit', 'buy', 'swapkit', 'BTC.BTC', 'DASH', 'mine', 'not_started', \
             5, -1, 0, 'memo', '1')",
            [],
        )
        .unwrap();
    let swaps = IosDb(f.open()).unfinished_swaps().unwrap().rows;
    let [(swap, network)] = swaps.as_slice() else {
        panic!("{} swaps", swaps.len());
    };
    assert_eq!(*network, Some(Network::Testnet));
    assert_eq!(swap.deposit_memo.as_deref(), Some("memo"));
    // 8.6 had no swaps.
    let none = IosDb(Fixture::new(STORE_8).open()).unfinished_swaps();
    assert!(none.unwrap().rows.is_empty());
}

#[test]
fn sent_invitations_are_those_nobody_used() {
    let f = Fixture::new(ROOM[3].1);
    for (i, (accepted, link)) in [
        (0, Some("https://i.example/?pk=k")),
        (7, Some("x")),
        (0, None),
    ]
    .into_iter()
    .enumerate()
    {
        f.conn
            .execute(
                "INSERT INTO invitation_table (fundingAddress, userId, createdAt, memo, sentAt, \
                 acceptedAt, dynamicLink) VALUES (?1, '', 5, '', 0, ?2, ?3)",
                params![i.to_string(), accepted, link],
            )
            .unwrap();
    }
    let sent = AndroidDb(f.open()).sent_invitations().unwrap().rows;
    assert_eq!(sent.len(), 1);
    assert!(!format!("{sent:?}").contains("pk="));
}

#[test]
fn voting_keys_and_the_address_book() {
    let f = Fixture::new(ROOM[3].1);
    for (i, key) in [vec![5u8; 32], vec![5; 31]].into_iter().enumerate() {
        f.conn
            .execute(
                "INSERT INTO imported_masternode_keys (proTxHash, address, votingPrivateKey, \
                 votingPublicKey, votingPubKeyHash) VALUES (?1, 'a', ?2, x'', x'')",
                params![id(i as u8, 3), key],
            )
            .unwrap();
    }
    let keys = AndroidDb(f.open()).voting_keys().unwrap();
    assert_eq!((keys.rows.len(), keys.unreadable), (1, 1));
    assert_eq!(keys.rows[0].key.expose(), [5; 32]);

    let f = Fixture::new(
        "CREATE TABLE address_book (_id INTEGER PRIMARY KEY AUTOINCREMENT, \
         address TEXT NOT NULL, label TEXT NULL);
         INSERT INTO address_book (address, label) VALUES ('Xa', 'Rent'), ('Xb', NULL);",
    );
    let labels = AddressBook(f.open()).labels().unwrap().rows;
    assert_eq!(labels.len(), 1);
    assert_eq!((&*labels[0].address, &*labels[0].label), ("Xa", "Rent"));
}

#[test]
fn a_crafted_schema_runs_nothing() {
    for schema in [
        // A view, a virtual table, and a computed column where the note should be.
        "CREATE VIEW tx_userinfo AS WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n) \
         SELECT randomblob(32) AS txHash, i AS taxCategory, 'x' AS memo FROM n;",
        "CREATE VIRTUAL TABLE tx_userinfo USING fts5(txHash, taxCategory, memo);",
        "CREATE TABLE tx_userinfo (txHash BLOB, taxCategory int, \
         memo TEXT AS (hex(zeroblob(100000000))) VIRTUAL);
         INSERT INTO tx_userinfo (txHash, taxCategory) VALUES (zeroblob(32), 1);",
    ] {
        let f = Fixture::new(schema);
        let notes = IosDb(f.open()).notes().unwrap();
        assert!(notes.rows.iter().all(|n| n.note.is_none()), "{schema}");
        assert!(notes.rows.len() <= 1);
    }
}

#[test]
fn values_of_the_wrong_kind_or_size_are_counted() {
    let f = Fixture::new(STORE_9);
    f.conn
        .execute_batch(
            "INSERT INTO tx_userinfo (txHash, memo) VALUES
               (zeroblob(32), 'good'),
               (zeroblob(31), 'short id'),
               ('text', 'text id'),
               (x'0000000000000000000000000000000000000000000000000000000000000001', x'00'),
               (x'0000000000000000000000000000000000000000000000000000000000000002', hex(zeroblob(200000))),
               (x'0000000000000000000000000000000000000000000000000000000000000003', CAST(x'ff' AS TEXT));",
        )
        .unwrap();
    let notes = IosDb(f.open()).notes().unwrap();
    assert_eq!((notes.rows.len(), notes.unreadable), (1, 5));
    assert!(notes.complete);
    // A row over the limit ends the read, and says so.
    f.conn
        .execute_batch("INSERT INTO tx_userinfo (txHash, memo) VALUES (randomblob(32), hex(zeroblob(3000000)));")
        .unwrap();
    assert!(!IosDb(f.open()).notes().unwrap().complete);
}

#[test]
fn a_damaged_page_leaves_what_was_read() {
    let f = Fixture::new(STORE_9);
    for i in 0..200u8 {
        f.conn
            .execute(
                "INSERT INTO tx_userinfo (txHash, memo) VALUES (?1, ?2)",
                params![id(i, 1), "m".repeat(500)],
            )
            .unwrap();
    }
    f.conn
        .pragma_update(None, "wal_checkpoint", "TRUNCATE")
        .unwrap();
    let path = f.dir.path().join("old.db");
    let whole = std::fs::read(&path).unwrap();
    let mut seen_partial = false;
    for page in 1..whole.len() / 4096 {
        let mut cut = whole.clone();
        cut[page * 4096..(page + 1) * 4096].fill(0xff);
        std::fs::write(&path, &cut).unwrap();
        let private = f.dir.path().join("private");
        if let Ok(Some(db)) = OldDb::open(&path, &private)
            && let Ok(notes) = IosDb(db).notes()
        {
            assert!(notes.rows.len() <= 200);
            seen_partial |= !notes.complete;
        }
    }
    assert!(seen_partial);
}
