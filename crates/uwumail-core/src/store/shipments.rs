//! The tables for the shipments earlier versions kept. UwUMail no longer follows parcels, so nothing
//! reads or writes these rows; what is saved stays (it goes only with its account).

/// Released with 0.12.0-beta.10 as an entry of `MIGRATIONS`. A database counts the entries it has
/// run (`user_version`), so this one stays in its place, unchanged; new installs run it too.
pub(super) const MIGRATION: &str = r#"
CREATE TABLE shipments (
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    json TEXT NOT NULL,
    PRIMARY KEY (account_id, id)
);
-- A status of a shipment that notified once (or was already there when notifying began).
CREATE TABLE shipment_notices (
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    shipment_id TEXT NOT NULL,
    status TEXT NOT NULL,
    PRIMARY KEY (account_id, shipment_id, status)
);
"#;

#[cfg(test)]
mod tests {
    use std::path::Path;

    use rusqlite::Connection;

    use super::super::{MIGRATIONS, Store};
    use super::MIGRATION;

    /// The parcel tables as released, written out a second time so a changed `MIGRATION` is noticed.
    const RELEASED: &str = r#"
CREATE TABLE shipments (
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    json TEXT NOT NULL,
    PRIMARY KEY (account_id, id)
);
-- A status of a shipment that notified once (or was already there when notifying began).
CREATE TABLE shipment_notices (
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    shipment_id TEXT NOT NULL,
    status TEXT NOT NULL,
    PRIMARY KEY (account_id, shipment_id, status)
);
"#;
    /// The place of that entry in `MIGRATIONS`: a database that ran it says `user_version` 28.
    const PLACE: usize = 27;

    /// A database as an earlier version left it, with one mailbox: before parcels, or with the
    /// released parcel tables.
    fn earlier_database(path: &Path, parcels: bool) -> Connection {
        let conn = Connection::open(path).unwrap();
        for migration in &MIGRATIONS[..PLACE] {
            conn.execute_batch(migration).unwrap();
        }
        if parcels {
            conn.execute_batch(RELEASED).unwrap();
        }
        let version = PLACE + usize::from(parcels);
        conn.pragma_update(None, "user_version", version as i64).unwrap();
        conn.execute_batch(
            "INSERT INTO accounts (id, name, email, display_name, color, auth, username, imap_host,
                 imap_port, imap_security, smtp_host, smtp_port, smtp_security, created_at)
             VALUES ('acc', 'Leni', 'leni@example.org', 'Leni', 'pink', 'password', 'leni@example.org',
                 'imap.example.org', 993, 'tls', 'smtp.example.org', 465, 'tls', 1);",
        )
        .unwrap();
        conn
    }

    /// Every row of `query`, its text columns joined.
    fn rows(conn: &Connection, query: &str) -> Vec<String> {
        let mut statement = conn.prepare(query).unwrap();
        let columns = statement.column_count();
        statement
            .query_map([], |row| {
                let values: rusqlite::Result<Vec<String>> = (0..columns).map(|column| row.get(column)).collect();
                Ok(values?.join("|"))
            })
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap()
    }

    /// The schema and the schema version.
    fn schema(path: &Path) -> (Vec<String>, i64) {
        let conn = Connection::open(path).unwrap();
        let tables = rows(&conn, "SELECT name, IFNULL(sql, '') FROM sqlite_master ORDER BY name");
        let version = conn.query_row("PRAGMA user_version", [], |row| row.get(0)).unwrap();
        (tables, version)
    }

    #[test]
    fn saved_parcels_stay_when_a_released_database_opens() {
        assert_eq!(MIGRATIONS.iter().position(|migration| *migration == MIGRATION), Some(PLACE));
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("mail.db");
        let conn = earlier_database(&path, true);
        conn.execute_batch(
            r#"INSERT INTO shipments (account_id, id, json) VALUES ('acc', 'l1', '{"id":"l1","title":"Schuhe"}');
               INSERT INTO shipment_notices (account_id, shipment_id, status) VALUES ('acc', 'l1', 'delivered');
               INSERT INTO sync_state (account_id, kind, state) VALUES ('acc', 'shipmentNotify', '1');"#,
        )
        .unwrap();
        drop(conn);

        // The first start of the new version, and the next one.
        for _ in 0..2 {
            let store = Store::open(&path).unwrap();
            assert_eq!(store.accounts().unwrap().len(), 1);
            drop(store);
            let conn = Connection::open(&path).unwrap();
            assert_eq!(
                rows(&conn, "SELECT account_id, id, json FROM shipments"),
                [r#"acc|l1|{"id":"l1","title":"Schuhe"}"#]
            );
            assert_eq!(
                rows(&conn, "SELECT account_id, shipment_id, status FROM shipment_notices"),
                ["acc|l1|delivered"]
            );
            assert_eq!(rows(&conn, "SELECT account_id, kind, state FROM sync_state"), ["acc|shipmentNotify|1"]);
        }
    }

    #[test]
    fn new_and_updated_databases_have_the_same_schema() {
        let dir = tempfile::tempdir().unwrap();
        let new = dir.path().join("new.db");
        drop(Store::open(&new).unwrap());
        let expected = schema(&new);
        assert_eq!(expected.1, MIGRATIONS.len() as i64);
        for table in ["shipment_notices|", "shipments|"] {
            assert!(expected.0.iter().any(|row| row.starts_with(table)), "{table}");
        }
        for parcels in [false, true] {
            let path = dir.path().join(format!("earlier-{parcels}.db"));
            drop(earlier_database(&path, parcels));
            let store = Store::open(&path).unwrap();
            assert_eq!(store.accounts().unwrap().len(), 1);
            drop(store);
            assert_eq!(schema(&path), expected, "with parcels before: {parcels}");
        }
    }
}
