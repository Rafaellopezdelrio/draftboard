// SQLite admin / backup / recovery commands. The "data ops" plumbing
// (CRUD, queries) lives on the frontend via tauri-plugin-sql — this
// module owns lifecycle: rolling auto-backups, pre-boot integrity
// checks + quarantine, user-driven backup/restore, and the recovery
// marker handshake with the JS layer.
//
// All of these run with rusqlite (bundled) so we have direct file-level
// access BEFORE tauri-plugin-sql opens its handle.

use tauri::Manager as _;

use crate::db::{epoch_secs_to_ymd, ymd_to_epoch_secs};

/// sqlx (inside tauri-plugin-sql) refuses to open a DB whose recorded
/// migration checksum differs from the embedded SQL: "migration N was
/// previously applied but has been modified". Builds made from a CRLF
/// checkout embedded CRLF SQL and later ones LF, so the same migration can be
/// recorded with either checksum (SHA-384 of the SQL text). When the recorded
/// checksum is exactly the line-ending twin of the embedded SQL, rewrite it to
/// the embedded one. Any real content change is left alone for sqlx to report.
pub fn repair_migration_line_endings<'a>(
    conn: &rusqlite::Connection,
    migrations: impl IntoIterator<Item = (i64, &'a str)>,
) -> rusqlite::Result<usize> {
    use sha2::{Digest, Sha384};
    let has_table: i64 = conn.query_row(
        "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = '_sqlx_migrations'",
        [],
        |row| row.get(0),
    )?;
    if has_table == 0 {
        return Ok(0);
    }
    let mut fixed = 0;
    for (version, sql) in migrations {
        let lf = sql.replace("\r\n", "\n");
        let twin = if sql.contains("\r\n") {
            lf
        } else {
            lf.replace('\n', "\r\n")
        };
        if twin == sql {
            continue; // no line breaks: nothing a line-ending change could explain
        }
        let embedded = Sha384::digest(sql.as_bytes()).to_vec();
        let twin = Sha384::digest(twin.as_bytes()).to_vec();
        fixed += conn.execute(
            "UPDATE _sqlx_migrations SET checksum = ?1 WHERE version = ?2 AND checksum = ?3",
            rusqlite::params![embedded, version, twin],
        )?;
    }
    Ok(fixed)
}

/// True for a rolling auto-backup filename (`auto-YYYY-MM-DD.db`).
fn is_auto_backup_name(name: &str) -> bool {
    name.starts_with("auto-") && name.ends_with(".db")
}

/// True when an `auto-YYYY-MM-DD.db` snapshot's encoded date is strictly older
/// than `cutoff_secs` (epoch) — i.e. it should be pruned. Extracted pure so the
/// "which backups get deleted" decision (the data-loss-adjacent path) is
/// unit-testable without a filesystem or clock. Unparseable names return false
/// (keep — never delete a snapshot we can't confidently date).
fn backup_expired_by_name(name: &str, cutoff_secs: u64) -> bool {
    name.strip_prefix("auto-")
        .and_then(|s| s.strip_suffix(".db"))
        .and_then(ymd_to_epoch_secs)
        .map(|secs| secs < cutoff_secs)
        .unwrap_or(false)
}

/// Rolling auto-backup of the SQLite DB. Called from `prepare_db`, before any
/// window can open the DB. Behaviour:
///
///   1. If no DB file exists yet (first launch), no-op.
///   2. Snapshot `lol-draft-advisor.db` (WAL included) →
///      `backups/auto-{YYYY-MM-DD}.db` inside the app data dir. Idempotent per day — running multiple
///      times the same day overwrites that day's snapshot.
///   3. Prune backups older than 5 days so we don't fill the disk.
///
/// User-facing exposure: Settings → "Mis datos" lists these auto-backups
/// alongside manual ones (future work).
pub fn rolling_db_backup(app: &tauri::AppHandle) -> Result<(), String> {
    use std::fs;

    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("resolve app data dir: {e}"))?;
    let db_path = app_data.join("lol-draft-advisor.db");
    if !db_path.exists() {
        return Ok(()); // first launch — nothing to back up yet
    }

    let backup_dir = app_data.join("backups");
    fs::create_dir_all(&backup_dir).map_err(|e| format!("mkdir backups: {e}"))?;

    // YYYY-MM-DD via a tiny home-grown formatter so we don't pull `chrono`
    // for one line. UNIX epoch days = floor(secs / 86_400).
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| format!("clock: {e}"))?
        .as_secs();
    let date_label = epoch_secs_to_ymd(now);
    let snapshot = backup_dir.join(format!("auto-{date_label}.db"));
    snapshot_db(&db_path, &snapshot)?;

    // Prune anything older than 5 days. Conservative — small files, low
    // cost — and gives the user a full work-week rollback window.
    const KEEP_DAYS: u64 = 5;
    let cutoff = now.saturating_sub(KEEP_DAYS * 86_400);
    if let Ok(entries) = fs::read_dir(&backup_dir) {
        for e in entries.flatten() {
            let p = e.path();
            let Some(name) = p.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            if !is_auto_backup_name(name) {
                continue;
            }
            if let Ok(meta) = e.metadata() {
                if let Ok(modified) = meta.modified() {
                    if let Ok(age_secs) = std::time::SystemTime::now().duration_since(modified) {
                        if age_secs.as_secs() > KEEP_DAYS * 86_400 {
                            let _ = fs::remove_file(&p);
                            continue;
                        }
                    }
                }
            }
            // Belt-and-suspenders: also check name-encoded date.
            if backup_expired_by_name(name, cutoff) {
                let _ = fs::remove_file(&p);
            }
        }
    }
    Ok(())
}

/// List the DB backups the app made: the rolling daily ones and the verified
/// copies taken before an update or a restore. Surfaced in Settings → Mis
/// datos so the user can restore a specific snapshot without using a file
/// picker. Returns newest first.
#[tauri::command]
pub async fn db_list_auto_backups(app: tauri::AppHandle) -> Result<Vec<serde_json::Value>, String> {
    use std::fs;
    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("app data dir: {e}"))?;
    let backup_dir = app_data.join("backups");
    if !backup_dir.exists() {
        return Ok(vec![]);
    }
    let mut entries: Vec<(std::path::PathBuf, String, &str, u64, u64)> = Vec::new();
    for e in fs::read_dir(&backup_dir).map_err(|e| format!("readdir: {e}"))? {
        let Ok(entry) = e else { continue };
        let p = entry.path();
        let Some(name) = p.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        let kind = if is_auto_backup_name(name) {
            "auto"
        } else if !name.ends_with(".db") || !manifest_path(&p).exists() {
            continue; // not a copy that passed its checks
        } else if name.starts_with(PRE_UPDATE_PREFIX) {
            "update"
        } else if name.starts_with(BEFORE_RESET_PREFIX) {
            "reset"
        } else if name.starts_with(BEFORE_RESYNC_PREFIX) {
            "resync"
        } else if name.starts_with(BEFORE_DAMAGE_PREFIX) {
            "damage"
        } else {
            "restore"
        };
        let Ok(meta) = entry.metadata() else { continue };
        let modified_secs = meta
            .modified()
            .ok()
            .and_then(|m| m.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let date_label = match kind {
            "auto" => name
                .trim_start_matches("auto-")
                .trim_end_matches(".db")
                .to_string(),
            _ => epoch_secs_to_ymd(modified_secs),
        };
        entries.push((p, date_label, kind, meta.len(), modified_secs));
    }
    // Newest first by modified time.
    entries.sort_by_key(|e| std::cmp::Reverse(e.4));
    Ok(entries
        .into_iter()
        .map(|(path, date_label, kind, size, modified)| {
            serde_json::json!({
                "path": path.to_string_lossy(),
                "matches": match_count(&path),
                "version": copy_version(&path),
                "dateLabel": date_label,
                "kind": kind,
                "sizeBytes": size,
                "modifiedSecs": modified,
            })
        })
        .collect())
}

/// Matches stored in a copy, so the player can tell a full one from an empty
/// one. None when it can't be read.
fn match_count(copy: &std::path::Path) -> Option<i64> {
    rusqlite::Connection::open_with_flags(copy, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
        .and_then(|c| c.query_row("SELECT count(*) FROM matches", [], |r| r.get(0)))
        .ok()
}

/// Data version of a verified copy, from its manifest: after an update that was
/// cut there may be several, and 0.6.27 can only open v12 or older.
fn copy_version(copy: &std::path::Path) -> Option<i64> {
    serde_json::from_slice::<serde_json::Value>(&std::fs::read(manifest_path(copy)).ok()?).ok()?
        ["version"]
        .as_i64()
}

/// Everything the DB needs before the app may open it. Must finish before any
/// window exists; the SQL plugin opens and updates the DB right after. An Err
/// means the DB could not be copied before an update or a `--reset`, is damaged
/// and could not be put somewhere safe, or is from a newer version: the app must
/// stop, with the DB as it was.
pub fn prepare_db(
    app: &tauri::AppHandle,
    migrations: &[(i64, &str)],
    reset: bool,
) -> Result<(), String> {
    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("resolve app data dir: {e}"))?;
    #[cfg(windows)]
    {
        std::fs::create_dir_all(&app_data).map_err(|e| format!("app data dir: {e}"))?;
        let mine = only_one_at_a_time(&app_data)?;
        *STARTING.lock().unwrap_or_else(|e| e.into_inner()) = Some(mine);
    }
    preboot_db_integrity_check_and_quarantine(&app_data, migrations)?;
    let encrypt = || protect_kept_files(&app_data, crate::dpapi::dpapi_protect);
    // After the check above, which has already moved a corrupt DB aside.
    if reset {
        // Its copy would go without a key still bare.
        encrypt();
        reset_db(&app_data)?;
    }
    if from_newer_app(&app_data, migrations)? {
        return Err(NEWER.to_string());
    }
    drop_leftover_trigger(&app_data);
    // Before the copies below. One made with a key still bare goes without it.
    encrypt();
    if let Some(copy) = backup_before_migration(&app_data, migrations)? {
        log::info!(
            "[db-backup] verified copy before the update: {}",
            copy.display()
        );
    }
    // The daily copy is a convenience: it never blocks the app.
    if let Err(e) = rolling_db_backup(app) {
        log::error!("[db-backup] rolling snapshot failed: {e}");
    }
    if let Err(e) = create_empty_db(&app_data) {
        log::error!("[db] could not create the empty DB: {e}");
    }
    Ok(())
}

/// No file the app keeps should have a key that anyone can read. What can't be
/// done now stays as it was, and is tried again at the next start.
fn protect_kept_files(
    app_data: &std::path::Path,
    protect: impl Fn(String) -> Result<String, String>,
) {
    let name = |db: &std::path::Path| {
        db.file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned()
    };
    let backups = app_data.join("backups");
    let (live, aside) = (app_data.join(DB_FILE), app_data.join(PRE_RESTORE_FILE));
    let mut kept = vec![live.clone(), aside.clone()];
    for folder in [app_data, &backups] {
        let found = std::fs::read_dir(folder).into_iter().flatten().flatten();
        // Only what the app itself put there.
        kept.extend(found.map(|e| e.path()).filter(|db| {
            let name = name(db);
            name.ends_with(".db")
                && if folder == app_data {
                    name.starts_with("corrupt-")
                } else {
                    is_auto_backup_name(&name)
                        || name.starts_with(OLDER_PREFIX)
                        || manifest_path(db).exists()
                }
        }));
    }
    for db in kept {
        let corrupt = name(&db).starts_with("corrupt-");
        let older = name(&db).starts_with(OLDER_PREFIX);
        // The other copies are written page by page, with nothing forgotten in them.
        let look_inside = corrupt || older || db == aside;
        let done = if db == live {
            encrypt_bare_keys_in(&db, &protect) // in use: never moved from here
        } else if !(has_bare_keys(&db)
            || (look_inside || is_unreadable(&db)) && may_have_a_key(&db)
            || older && is_unreadable(&db))
        {
            Ok(())
        } else if corrupt {
            seal(&db, &db, &protect)
        } else if db == aside {
            older_copy(app_data).and_then(|older| protect_copy(&db, &older, &protect))
        } else {
            protect_copy(&db, &db, &protect)
        };
        if let Err(e) = done {
            log::error!(
                "[db] keys of an older version not encrypted in {}: {e}",
                name(&db)
            );
        }
    }
}

/// Several looks at each start: a file in use must not hold the app back.
const LOOK_WAITS: std::time::Duration = std::time::Duration::from_millis(500);

/// A damaged file, not one that is just in use.
fn is_unreadable(db: &std::path::Path) -> bool {
    has_bytes(db) && key_tables_in(db).is_err_and(|e| !cannot_tell(&e))
}

/// Leave a copy with no key in sight: a healthy one only gets its keys
/// encrypted, and a damaged one is sealed as `sealed_as`.
fn protect_copy(
    db: &std::path::Path,
    sealed_as: &std::path::Path,
    protect: impl Fn(String) -> Result<String, String>,
) -> Result<(), String> {
    if !is_healthy(db)? {
        return seal(db, sealed_as, protect);
    }
    // The file of a checked copy is about to be another one. Only one that is
    // still the file that was checked goes on being so.
    let path = manifest_path(db);
    let manifest = std::fs::read(&path)
        .ok()
        .and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok())
        .filter(|m| file_sha256(db).is_ok_and(|now| m["sha256"] == now.as_str()));
    let made = std::fs::metadata(db).and_then(|m| m.modified()).ok();
    encrypt_bare_keys_in(db, protect)?;
    if may_have_a_key(db) {
        // An earlier key, in pages SQLite has forgotten but not erased.
        rusqlite::Connection::open(db)
            .and_then(|c| {
                c.execute_batch("VACUUM")?;
                c.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()))
            })
            .map_err(|e| e.to_string())?;
    }
    // The lists of copies go by this date.
    if let (Some(made), Ok(file)) = (made, std::fs::File::options().write(true).open(db)) {
        let _ = file.set_modified(made);
    }
    if let Some(mut manifest) = manifest {
        manifest["sha256"] = file_sha256(db)?.into();
        write_marker(&path, format!("{manifest:#}").as_bytes())
            .map_err(|e| format!("write manifest: {e}"))?;
    }
    Ok(())
}

/// Whether the bytes of a DB, or of its last changes, look like a key in sight.
/// For when SQLite can't say: a damaged file, or what a healthy one has only
/// forgotten. A preference is stored as its name and then its value.
fn may_have_a_key(db: &std::path::Path) -> bool {
    const STARTS: [&[u8]; 4] = [b"RGAPI-", b"gsk_", b"sk-ant-", b"AIza"];
    ["", "-wal", "-journal"].iter().any(|ext| {
        let bytes = std::fs::read(sidecar(db, ext)).unwrap_or_default();
        (0..bytes.len()).any(|at| {
            let rest = &bytes[at..];
            STARTS.iter().any(|s| rest.starts_with(s))
                || AI_KEYS.iter().any(|name| {
                    rest.strip_prefix(name.as_bytes()).is_some_and(|value| {
                        value.starts_with(b"\"")
                            && !value.starts_with(b"\"\"")
                            && !value.starts_with(b"\"dpapi:")
                    })
                })
        })
    })
}

/// Keep a damaged DB, and the files with its last changes, whole but readable
/// only by this Windows user, as `{target}.sealed`: what can't be opened can't
/// be cleaned. The originals go only once what was written opens and is the same.
/// To get one back: DPAPI over the base64 in it, then base64 again.
fn seal(
    db: &std::path::Path,
    target: &std::path::Path,
    protect: impl Fn(String) -> Result<String, String>,
) -> Result<(), String> {
    use base64::{engine::general_purpose::STANDARD as B64, Engine};
    use std::fs;
    let mut done = Vec::new();
    for ext in ["-wal", "-journal", ""] {
        let file = sidecar(db, ext);
        if !has_bytes(&file) {
            continue;
        }
        let whole = B64.encode(fs::read(&file).map_err(|e| format!("read: {e}"))?);
        let sealed = sidecar(&sidecar(target, ext), SEALED);
        // There already: the original could not be deleted last time.
        if !sealed.exists() {
            let blob = protect(whole.clone())?;
            if let Some(folder) = sealed.parent() {
                fs::create_dir_all(folder).map_err(|e| format!("folder: {e}"))?;
            }
            write_marker(&sealed, blob.as_bytes()).map_err(|e| format!("write: {e}"))?;
        }
        let back = fs::read_to_string(&sealed)
            .map_err(|e| format!("read back: {e}"))
            .and_then(crate::dpapi::dpapi_unprotect)?;
        if back != whole {
            return Err("the encrypted copy is not the same".to_string());
        }
        done.push(file);
    }
    for file in done {
        fs::remove_file(&file).map_err(|e| format!("delete: {e}"))?;
    }
    let _ = fs::remove_file(sidecar(db, "-shm"));
    Ok(())
}

/// `moveToNewPuuid` (settingsRepo.ts) makes a trigger and drops it at once. One
/// left by a crash in between would make every later copy look doctored.
fn drop_leftover_trigger(app_data: &std::path::Path) {
    let live = app_data.join(DB_FILE);
    if !live.exists() {
        return;
    }
    if let Err(e) = rusqlite::Connection::open(&live)
        .and_then(|c| c.execute_batch("DROP TRIGGER IF EXISTS move_account"))
    {
        log::error!("[db] could not drop a leftover trigger: {e}");
    }
}

/// Encrypt the keys a version from before DPAPI saved bare, leaving no trace of
/// them in the file. All or none; what can't be encrypted now stays as it was.
#[cfg(test)]
fn encrypt_bare_keys(
    app_data: &std::path::Path,
    protect: impl Fn(String) -> Result<String, String>,
) -> Result<(), String> {
    encrypt_bare_keys_in(&app_data.join(DB_FILE), protect)
}

fn encrypt_bare_keys_in(
    db: &std::path::Path,
    protect: impl Fn(String) -> Result<String, String>,
) -> Result<(), String> {
    // Only looks first: a damaged DB kept aside must stay exactly as it is.
    if !has_bare_keys(db) {
        return Ok(());
    }
    let text = |e: rusqlite::Error| e.to_string();
    let mut conn = rusqlite::Connection::open(db).map_err(text)?;
    // Overwrites what an UPDATE replaces instead of only forgetting it.
    conn.pragma_update(None, "secure_delete", "ON")
        .map_err(text)?;
    let tx = conn.transaction().map_err(text)?;
    let mut changed = 0;
    // A DB from before one of the tables has nothing there.
    for key in AI_KEYS {
        let Ok(raw) = tx.query_row(
            &format!(
                "SELECT value FROM preferences WHERE key = ?1 AND {}",
                BARE_KEYS[0].1
            ),
            [key],
            |r| r.get::<_, String>(0),
        ) else {
            continue;
        };
        // Stored as JSON, like every preference. What isn't is encrypted as it is.
        let bare = serde_json::from_str::<String>(&raw).unwrap_or(raw);
        let blob = serde_json::json!(format!("dpapi:{}", protect(bare)?)).to_string();
        changed += tx
            .execute(
                "UPDATE preferences SET value = ?1 WHERE key = ?2",
                [blob.as_str(), key],
            )
            .map_err(text)?;
    }
    if let Ok(bare) = tx.query_row("SELECT api_key FROM riot_config WHERE id = 1", [], |r| {
        r.get::<_, String>(0)
    }) {
        if !bare.is_empty() && !bare.starts_with("dpapi:") {
            let blob = format!("dpapi:{}", protect(bare)?);
            changed += tx
                .execute("UPDATE riot_config SET api_key = ?1 WHERE id = 1", [blob])
                .map_err(text)?;
        }
    }
    tx.commit().map_err(text)?;
    if changed > 0 {
        // The -wal still has the old pages.
        conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()))
            .map_err(text)?;
    }
    // One that could not even be read (not a text) is not done, and is not told.
    if !bare_key_tables(&conn).map_err(text)?.is_empty() {
        return Err("a saved key can't be read".to_string());
    }
    Ok(())
}

/// The safety copy of an earlier restore goes to `backups` when another one is
/// made, and no file there has a bare key. A damaged one goes there right now,
/// sealed. Err leaves it where it is, untouched.
fn protect_set_aside(
    app_data: &std::path::Path,
    protect: impl Fn(String) -> Result<String, String>,
) -> Result<(), String> {
    let aside = app_data.join(PRE_RESTORE_FILE);
    let done = older_copy(app_data).and_then(|older| protect_copy(&aside, &older, protect));
    done.map_err(|e| {
        log::error!("[db-restore] the previous safety copy has a key not encrypted: {e}");
        KEYS_NOT_SAFE.to_string()
    })
}

/// Whether every page of that DB is right. Unlike `quick_check`, it changes none
/// of its files: what is still in its -wal stays there. Err: in use right now.
fn is_healthy(db: &std::path::Path) -> Result<bool, String> {
    if !has_bytes(db) {
        return Ok(false);
    }
    let said = rusqlite::Connection::open(db).and_then(|conn| {
        conn.busy_timeout(LOOK_WAITS)?;
        conn.set_db_config(
            rusqlite::config::DbConfig::SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE,
            true,
        )?;
        conn.query_row("PRAGMA quick_check", [], |r| r.get::<_, String>(0))
    });
    match said {
        Err(e) if cannot_tell(&e) => Err(e.to_string()),
        said => Ok(said.is_ok_and(|s| s == "ok")),
    }
}

/// Where the safety copy of an earlier restore ends up.
fn older_copy(app_data: &std::path::Path) -> Result<std::path::PathBuf, String> {
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| format!("clock: {e}"))?
        .as_millis();
    Ok(app_data
        .join("backups")
        .join(format!("{OLDER_PREFIX}{stamp}.db")))
}

/// Where a key can be, and what tells one that is not encrypted. The second
/// column says whether the value is JSON, like every preference.
const BARE_KEYS: [(&str, &str); 2] = [
    (
        "preferences",
        "key IN ('groqApiKey', 'geminiApiKey', 'anthropicApiKey') \
         AND value NOT IN ('', '\"\"', 'null') AND substr(value, 1, 7) <> '\"dpapi:'",
    ),
    (
        "riot_config",
        "api_key <> '' AND substr(api_key, 1, 6) <> 'dpapi:'",
    ),
];

/// Tables of that DB with a key not encrypted. One without the table has none.
fn bare_key_tables(
    conn: &rusqlite::Connection,
) -> rusqlite::Result<Vec<(&'static str, &'static str)>> {
    let mut found = Vec::new();
    for (table, bare) in BARE_KEYS {
        let exists: bool = conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1)",
            [table],
            |r| r.get(0),
        )?;
        if exists
            && conn.query_row(
                &format!("SELECT EXISTS (SELECT 1 FROM {table} WHERE {bare})"),
                [],
                |r| r.get(0),
            )?
        {
            found.push((table, bare));
        }
    }
    Ok(found)
}

/// Whether that file has a key not encrypted. False when it can't be read.
fn has_bare_keys(db: &std::path::Path) -> bool {
    has_bytes(db) && key_tables_in(db).is_ok_and(|tables| !tables.is_empty())
}

fn key_tables_in(db: &std::path::Path) -> rusqlite::Result<Vec<(&'static str, &'static str)>> {
    let conn = rusqlite::Connection::open(db)?;
    conn.busy_timeout(LOOK_WAITS)?;
    // Closing would write the -wal into the .db.
    conn.set_db_config(
        rusqlite::config::DbConfig::SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE,
        true,
    )?;
    bare_key_tables(&conn)
}

/// Empty the keys not encrypted, leaving no trace of them. Only for a copy.
fn empty_bare_keys(copy: &rusqlite::Connection) -> rusqlite::Result<()> {
    copy.pragma_update(None, "secure_delete", "ON")?;
    for (table, bare) in bare_key_tables(copy)? {
        let empty = if table == "preferences" {
            "value = '\"\"'"
        } else {
            "api_key = ''"
        };
        copy.execute(&format!("UPDATE {table} SET {empty} WHERE {bare}"), [])?;
    }
    Ok(())
}

/// The DB as a copy of it has to be: itself, or when Windows could not encrypt
/// some key, a twin in memory without it. A bare key never reaches a new file;
/// the one in the DB is not touched.
fn open_to_copy(source: &std::path::Path) -> rusqlite::Result<rusqlite::Connection> {
    let conn = rusqlite::Connection::open(source)?;
    if bare_key_tables(&conn)?.is_empty() {
        return Ok(conn);
    }
    let mut twin = rusqlite::Connection::open_in_memory()?;
    {
        use rusqlite::backup::{Backup, StepResult};
        let copied = Backup::new(&conn, &mut twin)?.step(-1)?;
        if copied != StepResult::Done {
            return Err(rusqlite::Error::SqliteFailure(
                rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_BUSY),
                None,
            ));
        }
    }
    empty_bare_keys(&twin)?;
    Ok(twin)
}

/// Create the DB file on a first start (or after `--reset`) before any page can.
/// Two loads creating it at once (two callers, or the page reloading) made one
/// of them fail with "database is locked", and that stopped the app. WAL is the
/// mode the SQL plugin gives a DB it creates itself.
fn create_empty_db(app_data: &std::path::Path) -> Result<(), String> {
    let live = app_data.join(DB_FILE);
    if live.try_exists().map_err(|e| e.to_string())? {
        return Ok(());
    }
    std::fs::create_dir_all(app_data).map_err(|e| e.to_string())?;
    rusqlite::Connection::open(&live)
        .and_then(|c| c.query_row("PRAGMA journal_mode=WAL", [], |_| Ok(())))
        .map_err(|e| e.to_string())
}

const PRE_UPDATE_PREFIX: &str = "pre-v";
const BEFORE_RESET_PREFIX: &str = "before-reset-v";
const BEFORE_RESYNC_PREFIX: &str = "before-resync-v";
const BEFORE_DAMAGE_PREFIX: &str = "before-damage-";
/// Exists from the moment a damaged DB is set aside until the player closes the
/// notice about it, or restores a copy.
const RECOVERY_MARKER: &str = "recovery-marker.json";
/// Why the chosen copy was not restored at start. Until the player closes the
/// notice, or a restore does work.
const CANCELLED_MARKER: &str = "restore-cancelled.json";
/// Safety copies of earlier restores, in `backups`.
const OLDER_PREFIX: &str = "older-pre-restore-";
/// Added to the name of a damaged file kept encrypted (see `seal`).
const SEALED: &str = ".sealed";

// Why a DB can't be used by this version. The frontend translates them.
const NEWER: &str = "db:newer";
const FOREIGN: &str = "db:foreign";
const DAMAGED: &str = "db:damaged";
/// Changes not yet in the .db sit in a file next to it that can't be read whole.
const PENDING_CHANGES: &str = "db:wal";
/// Windows could not encrypt a key that only this DB has.
const KEYS_NOT_SAFE: &str = "db:keys";

/// Whether this version of the app can open that DB: made by it or by an
/// earlier one, with no migration it doesn't know and none half done.
fn check_compatible(
    conn: &rusqlite::Connection,
    migrations: &[(i64, &str)],
) -> Result<(), &'static str> {
    use sha2::{Digest, Sha384};
    let applied = conn
        .prepare("SELECT version, success, checksum FROM _sqlx_migrations")
        .and_then(|mut s| {
            s.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
                .collect::<rusqlite::Result<Vec<(i64, bool, Vec<u8>)>>>()
        })
        .map_err(|_| FOREIGN)?;
    if applied.is_empty() {
        return Err(FOREIGN);
    }
    // The app has none. In a doctored copy they could change what we write.
    let code: i64 = conn
        .query_row(
            "SELECT count(*) FROM sqlite_master WHERE type IN ('trigger', 'view')",
            [],
            |r| r.get(0),
        )
        .map_err(|_| DAMAGED)?;
    if code > 0 {
        return Err(FOREIGN);
    }
    let newest = migrations.iter().map(|m| m.0).max().unwrap_or(0);
    if applied.iter().any(|a| a.0 > newest) {
        return Err(NEWER);
    }
    for (version, success, checksum) in applied {
        let Some((_, sql)) = migrations.iter().find(|m| m.0 == version) else {
            return Err(FOREIGN);
        };
        if !success {
            return Err(DAMAGED);
        }
        // Either line ending: see repair_migration_line_endings.
        let lf = sql.replace("\r\n", "\n");
        let crlf = lf.replace('\n', "\r\n");
        if ![lf, crlf]
            .iter()
            .any(|s| Sha384::digest(s.as_bytes()).to_vec() == checksum)
        {
            return Err(FOREIGN);
        }
    }
    Ok(())
}

/// True when a newer version of the app has already updated the live DB.
fn from_newer_app(app_data: &std::path::Path, migrations: &[(i64, &str)]) -> Result<bool, String> {
    let live = app_data.join(DB_FILE);
    if !live.exists() {
        return Ok(false);
    }
    let version = rusqlite::Connection::open(&live)
        .and_then(|c| migration_state(&c, migrations))
        .map_err(|e| format!("versions: {e}"))?
        .0;
    Ok(version > migrations.iter().map(|m| m.0).max().unwrap_or(0))
}

/// Start from an empty DB (`--reset`), but only once a verified copy of the
/// current one (WAL included) is safe in `backups`. Err leaves the DB in place.
fn reset_db(app_data: &std::path::Path) -> Result<Option<std::path::PathBuf>, String> {
    let live = app_data.join(DB_FILE);
    if !live
        .try_exists()
        .map_err(|e| format!("can't read the DB: {e}"))?
    {
        return Ok(None);
    }
    // The copy would go without it and the DB is about to be deleted.
    if has_bare_keys(&live) {
        return Err(KEYS_NOT_SAFE.to_string());
    }
    let version = rusqlite::Connection::open(&live)
        .and_then(|c| migration_state(&c, &[]))
        .map_err(|e| format!("versions: {e}"))?
        .0;
    let copy = verified_backup(
        app_data,
        &format!("{BEFORE_RESET_PREFIX}{version}-"),
        version,
    )?;
    std::fs::remove_file(&live).map_err(|e| format!("remove db: {e}"))?;
    for ext in &["-shm", "-wal"] {
        let _ = std::fs::remove_file(app_data.join(format!("{DB_FILE}{ext}")));
    }
    log::info!("[reset] verified copy kept: {}", copy.display());
    Ok(Some(copy))
}
/// Copies kept per update (from one version to another). Only a failing or
/// repeated update makes more than one.
const KEEP_PRE_UPDATE: usize = 5;

/// Highest migration the DB has applied (0 = none), and whether any of the
/// embedded ones is still missing.
fn migration_state(
    conn: &rusqlite::Connection,
    migrations: &[(i64, &str)],
) -> rusqlite::Result<(i64, bool)> {
    let has_table: i64 = conn.query_row(
        "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = '_sqlx_migrations'",
        [],
        |r| r.get(0),
    )?;
    if has_table == 0 {
        return Ok((0, true));
    }
    let applied = conn
        .prepare("SELECT version FROM _sqlx_migrations WHERE success = 1")?
        .query_map([], |r| r.get::<_, i64>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let pending = migrations.iter().any(|(v, _)| !applied.contains(v));
    Ok((applied.into_iter().max().unwrap_or(0), pending))
}

/// Copy the DB before the SQL plugin migrates it. None = nothing to protect
/// (no DB yet, or no migration pending).
fn backup_before_migration(
    app_data: &std::path::Path,
    migrations: &[(i64, &str)],
) -> Result<Option<std::path::PathBuf>, String> {
    let live = app_data.join(DB_FILE);
    if !live
        .try_exists()
        .map_err(|e| format!("can't read the DB: {e}"))?
    {
        return Ok(None);
    }
    let (from, pending) = {
        let conn = rusqlite::Connection::open(&live).map_err(|e| format!("open: {e}"))?;
        let state = migration_state(&conn, migrations).map_err(|e| format!("versions: {e}"))?;
        let objects: i64 = conn
            .query_row("SELECT count(*) FROM sqlite_master", [], |r| r.get(0))
            .map_err(|e| format!("tables: {e}"))?;
        (state.0, state.1 && objects > 0)
    };
    if !pending {
        return Ok(None);
    }
    let to = migrations.iter().map(|m| m.0).max().unwrap_or(0);
    let prefix = format!("{PRE_UPDATE_PREFIX}{to}-from-v{from}-");
    let copy = verified_backup(app_data, &prefix, from)?;
    prune_copies(app_data, &copy, &prefix, KEEP_PRE_UPDATE);
    Ok(Some(copy))
}

/// Keep `keep` copies of that prefix: the one just made and the newest of the
/// others (names sort by time, but the PC's clock may have gone back).
fn prune_copies(app_data: &std::path::Path, made: &std::path::Path, prefix: &str, keep: usize) {
    let Ok(dir) = std::fs::read_dir(app_data.join("backups")) else {
        return;
    };
    let mut copies: Vec<_> = dir
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.starts_with(prefix) && n.ends_with(".db"))
                && p != made
        })
        .collect();
    copies.sort();
    for old in copies.iter().rev().skip(keep.saturating_sub(1)) {
        let _ = std::fs::remove_file(old);
        let _ = std::fs::remove_file(manifest_path(old));
    }
}

fn manifest_path(copy: &std::path::Path) -> std::path::PathBuf {
    copy.with_extension("json")
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn file_sha256(path: &std::path::Path) -> Result<String, String> {
    use sha2::{Digest, Sha256};
    let mut file = std::fs::File::open(path).map_err(|e| format!("read copy: {e}"))?;
    let mut hash = Sha256::new();
    std::io::copy(&mut file, &mut hash).map_err(|e| format!("read copy: {e}"))?;
    Ok(hex(&hash.finalize()))
}

/// Every object's SQL, and per table its row count and a digest of all values.
type DbContent = (
    Vec<String>,
    std::collections::BTreeMap<String, (u64, String)>,
);

fn db_content(conn: &rusqlite::Connection) -> rusqlite::Result<DbContent> {
    use rusqlite::types::ValueRef;
    use sha2::{Digest, Sha256};
    let schema = conn
        .prepare(
            "SELECT type || ' ' || name || ' ' || ifnull(sql, '') FROM sqlite_master ORDER BY 1",
        )?
        .query_map([], |r| r.get(0))?
        .collect::<rusqlite::Result<Vec<String>>>()?;
    let names = conn
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY 1")?
        .query_map([], |r| r.get(0))?
        .collect::<rusqlite::Result<Vec<String>>>()?;
    let mut tables = std::collections::BTreeMap::new();
    for name in names {
        let mut stmt = conn.prepare(&format!(
            "SELECT * FROM \"{}\" NOT INDEXED",
            name.replace('"', "\"\"")
        ))?;
        let columns = stmt.column_count();
        let mut rows = stmt.query([])?;
        let (mut count, mut hash) = (0u64, Sha256::new());
        while let Some(row) = rows.next()? {
            count += 1;
            for i in 0..columns {
                let (tag, bytes) = match row.get_ref(i)? {
                    ValueRef::Null => (0u8, vec![]),
                    ValueRef::Integer(v) => (1, v.to_le_bytes().to_vec()),
                    ValueRef::Real(v) => (2, v.to_le_bytes().to_vec()),
                    ValueRef::Text(v) => (3, v.to_vec()),
                    ValueRef::Blob(v) => (4, v.to_vec()),
                };
                hash.update([tag]);
                hash.update((bytes.len() as u64).to_le_bytes());
                hash.update(&bytes);
            }
        }
        tables.insert(name, (count, hex(&hash.finalize())));
    }
    Ok((schema, tables))
}

/// Copy the live DB (WAL included) to `backups/{prefix}{date}-{ms}.db` and
/// check the copy: healthy, and every table with the same rows and values as
/// the original (but for a key not encrypted, see `open_to_copy`). A `.json` next to it records what was checked and the file's
/// SHA-256; a copy without one never passed. Err leaves no file behind.
fn verified_backup(
    app_data: &std::path::Path,
    prefix: &str,
    version: i64,
) -> Result<std::path::PathBuf, String> {
    use std::fs;
    let dir = app_data.join("backups");
    fs::create_dir_all(&dir).map_err(|e| format!("backups folder: {e}"))?;
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| format!("clock: {e}"))?;
    let day = epoch_secs_to_ymd(now.as_secs());
    let copy = dir.join(format!("{prefix}{day}-{}.db", now.as_millis()));
    let live = app_data.join(DB_FILE);
    let checked = (|| {
        let bytes = snapshot_db(&live, &copy)?;
        // On disk for real before the original changes.
        fs::OpenOptions::new()
            .write(true)
            .open(&copy)
            .and_then(|f| f.sync_all())
            .map_err(|e| format!("flush copy: {e}"))?;
        if !db_file_is_sound(&copy) {
            return Err("the copy is not healthy".to_string());
        }
        let content = |path: &std::path::Path| {
            open_to_copy(path)
                .and_then(|c| db_content(&c))
                .map_err(|e| format!("compare copy: {e}"))
        };
        let copied = content(&copy)?;
        if copied != content(&live)? {
            return Err("the copy does not match the database".to_string());
        }
        let rows: std::collections::BTreeMap<_, _> =
            copied.1.iter().map(|(name, (n, _))| (name, n)).collect();
        let manifest = serde_json::json!({
            "version": version,
            "createdMs": now.as_millis() as u64,
            "bytes": bytes,
            "sha256": file_sha256(&copy)?,
            "rows": rows,
        });
        fs::write(manifest_path(&copy), format!("{manifest:#}"))
            .map_err(|e| format!("write manifest: {e}"))
    })();
    if let Err(e) = checked {
        let _ = fs::remove_file(&copy);
        let _ = fs::remove_file(manifest_path(&copy));
        return Err(e);
    }
    Ok(copy)
}

/// Native message for when the app has to stop before it has a window. Both
/// languages: the player's choice lives in the DB that can't be opened.
#[cfg(windows)]
#[allow(unsafe_code)]
pub fn show_db_stop(detail: &str) {
    use windows::core::HSTRING;
    use windows::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK};
    let text = HSTRING::from(if detail == NEWER {
        "Tus datos son de una versión más nueva de la app, así que esta no los abre. No se ha borrado nada.\n\
         Abre la versión más nueva. Para volver a esta, restaura antes desde allí la copia «antes de actualizar».\n\n\
         Your data is from a newer version of the app, so this one won't open it. Nothing was deleted.\n\
         Open the newer version. To come back to this one, first restore the \"before updating\" copy from there."
            .to_string()
    } else if detail == KEYS_NOT_SAFE {
        "Windows no ha podido cifrar una clave guardada por una versión antigua, así que la app no se ha reiniciado desde cero: la perderías. No se ha borrado nada.\n\
         Abre la app como siempre y borra o vuelve a guardar la clave en Ajustes. Después repite el reinicio.\n\n\
         Windows couldn't encrypt a key saved by an old version, so the app was not reset: you would lose it. Nothing was deleted.\n\
         Open the app as usual and delete the key or save it again in Settings. Then reset it again."
            .to_string()
    } else {
        format!(
            "La app no ha podido guardar o poner al día tus datos de forma segura y se ha parado. No se ha borrado nada.\n\
             Libera espacio en el disco, cierra otras ventanas de la app y vuelve a abrirla.\n\n\
             The app couldn't save or update your data safely, so it stopped. Nothing was deleted.\n\
             Free up disk space, close other windows of the app and open it again.\n\n{detail}"
        )
    });
    // SAFETY: both strings outlive the call, which has no owner window.
    unsafe {
        MessageBoxW(
            None,
            &text,
            &HSTRING::from("Five Shift"),
            MB_OK | MB_ICONERROR,
        );
    }
}

#[cfg(not(windows))]
pub fn show_db_stop(_detail: &str) {}

/// Pre-boot integrity check + auto-quarantine.
///
/// Runs from `prepare_db` BEFORE tauri-plugin-sql opens its handle. Uses
/// rusqlite (bundled) for a sync open + `PRAGMA integrity_check`. If
/// the DB is missing, fresh (no exists), or passes the check, no-op.
/// If the DB is damaged, it is set aside (see `quarantine`), so the SQL
/// plugin will create a fresh DB on its first load.
///
/// An Err means that something could not be moved to safety, or that the DB
/// can't be read right now. Everything is where it was: the app must stop, or
/// it would start empty over the player's data.
fn preboot_db_integrity_check_and_quarantine(
    app_data: &std::path::Path,
    migrations: &[(i64, &str)],
) -> Result<(), String> {
    use std::fs;
    fs::create_dir_all(app_data).map_err(|e| format!("app data dir: {e}"))?;
    let db_path = app_data.join(DB_FILE);
    secure_wal_without_db(app_data)?;
    // A restore requested in the previous session is swapped in here, while
    // no connection is open. The integrity check below then covers it too.
    match apply_pending_restore(app_data, migrations) {
        Ok(true) => {
            eprintln!("[db-restore] pending restore applied");
            // The player has just recovered: "the app started empty" is over.
            let _ = fs::remove_file(app_data.join(RECOVERY_MARKER));
        }
        Ok(false) => {}
        // Still staged: a file could not be moved. It is tried again next time.
        Err(e) if is_there(&app_data.join(PENDING_RESTORE_FILE)) != Ok(false) => {
            return Err(format!("restore: {e}"));
        }
        Err(e) => eprintln!("[db-restore] pending restore failed: {e}"),
    }
    if !db_path
        .try_exists()
        .map_err(|e| format!("can't read the DB: {e}"))?
    {
        // First launch — nothing to check.
        return Ok(());
    }
    // SQLite takes a file without a byte for a new DB, and deletes its -wal.
    let size = fs::metadata(&db_path)
        .map_err(|e| format!("can't read the DB: {e}"))?
        .len();
    let changes_left = || match fs::metadata(sidecar(&db_path, "-wal")) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        wal => wal
            .map(|m| m.len() > 0)
            .map_err(|e| format!("can't read the last changes: {e}")),
    };
    if size == 0 && (changes_left()? || !daily_copies(app_data)?.is_empty()) {
        return quarantine(app_data, "the file is empty");
    }

    // Also: switch the DB to WAL journal mode if it isn't already.
    // WAL mode persists in the DB file header, so this only needs to
    // run once per file — subsequent opens automatically use WAL.
    // Benefits:
    //   - Concurrent reads + 1 write without blocking each other
    //     (rollback journal blocks readers during writes).
    //   - ~30% faster on write-heavy workloads (match sync, draft
    //     logging, agg writes).
    //   - WAL files can be checkpointed lazily, fewer fsync calls.
    // `synchronous=NORMAL` is the WAL-recommended setting; full sync
    // is overkill given we already have the rolling backup safety net.
    let check_result: rusqlite::Result<String> = (|| {
        let conn = rusqlite::Connection::open(&db_path)?;
        // Closing would write the -wal into the .db and delete it. A damaged DB
        // has to be kept exactly as it was found.
        let keep_wal = rusqlite::config::DbConfig::SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE;
        let _ = conn.set_db_config(keep_wal, true);
        let s: String = conn.query_row("PRAGMA integrity_check", [], |row| row.get(0))?;
        if s != "ok" {
            return Ok(s);
        }
        let _ = conn.set_db_config(keep_wal, false);
        // Force WAL mode + NORMAL sync. Idempotent — no-op if already set.
        // We swallow inner errors because they're non-fatal: the DB still
        // works in rollback journal mode, just slower.
        let _ = conn.pragma_update(None, "journal_mode", "WAL");
        let _ = conn.pragma_update(None, "synchronous", "NORMAL");
        // Non-fatal: if this fails, sqlx reports the mismatch as before.
        match repair_migration_line_endings(&conn, migrations.iter().copied()) {
            Ok(0) => {}
            Ok(n) => {
                eprintln!("[db-integrity] repaired {n} line-ending-only migration checksum(s)")
            }
            Err(e) => eprintln!("[db-integrity] migration checksum repair failed: {e}"),
        }
        Ok(s)
    })();

    match check_result {
        Ok(s) if s == "ok" => Ok(()),
        Ok(s) => quarantine(app_data, &format!("integrity_check returned: {s}")),
        Err(e) if cannot_tell(&e) => Err(format!("can't check the DB: {e}")),
        Err(e) => quarantine(app_data, &e.to_string()),
    }
}

/// SQLite could not look at the DB (in use, no permission, no space). It says
/// nothing about its content, so it is no reason to set it aside.
fn cannot_tell(e: &rusqlite::Error) -> bool {
    use rusqlite::ErrorCode::*;
    matches!(
        e.sqlite_error_code(),
        Some(
            DatabaseBusy
                | DatabaseLocked
                | CannotOpen
                | PermissionDenied
                | ReadOnly
                | OutOfMemory
                | DiskFull
                | FileLockingProtocolFailed
                | SystemIoFailure
        )
    )
}

/// Held from `prepare_db` until the SQL plugin has updated the DB.
#[cfg(windows)]
static STARTING: std::sync::Mutex<Option<std::fs::File>> = std::sync::Mutex::new(None);

/// The DB is ready: another window may start now.
pub fn start_is_over() {
    #[cfg(windows)]
    drop(STARTING.lock().unwrap_or_else(|e| e.into_inner()).take());
}

/// Two windows of the app starting together must not both move, copy or update
/// the same files. Windows deletes the file as soon as this start is done with it.
#[cfg(windows)]
fn only_one_at_a_time(app_data: &std::path::Path) -> Result<std::fs::File, String> {
    use std::os::windows::fs::OpenOptionsExt;
    const DELETE_ON_CLOSE: u32 = 0x0400_0000;
    let mut tries = 0;
    loop {
        let opened = std::fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(false)
            .share_mode(0)
            .custom_flags(DELETE_ON_CLOSE)
            .open(app_data.join(format!("{DB_FILE}.starting")));
        match opened {
            Ok(file) => return Ok(file),
            Err(e) if tries == 200 => return Err(format!("another window is starting: {e}")),
            Err(_) => std::thread::sleep(std::time::Duration::from_millis(50)),
        }
        tries += 1;
    }
}

fn has_bytes(path: &std::path::Path) -> bool {
    std::fs::metadata(path).is_ok_and(|m| m.len() > 0)
}

/// Move a file to a name nobody has yet: `std::fs::rename` replaces, without a
/// word, the file that was there. Returns once the move is on disk.
#[cfg(windows)]
#[allow(unsafe_code)]
fn move_new(from: &std::path::Path, to: &std::path::Path) -> Result<(), String> {
    use windows::core::HSTRING;
    use windows::Win32::Storage::FileSystem::{MoveFileExW, MOVEFILE_WRITE_THROUGH};
    let (source, target) = (
        HSTRING::from(from.as_os_str()),
        HSTRING::from(to.as_os_str()),
    );
    // SAFETY: both strings outlive the call.
    unsafe { MoveFileExW(&source, &target, MOVEFILE_WRITE_THROUGH) }
        .map_err(|e| format!("can't move {} to {}: {e}", from.display(), to.display()))
}

#[cfg(not(windows))]
fn move_new(from: &std::path::Path, to: &std::path::Path) -> Result<(), String> {
    std::fs::hard_link(from, to)
        .and_then(|()| std::fs::remove_file(from))
        .map_err(|e| format!("can't move {} to {}: {e}", from.display(), to.display()))
}

/// Move a DB together with the files that hold its last changes. If one can't
/// be moved, those already moved go back, the DB last: it is never left where
/// the app would open it without them.
fn move_db(from: &std::path::Path, to: &std::path::Path) -> Result<(), String> {
    let mut moved: Vec<(std::path::PathBuf, std::path::PathBuf)> = Vec::new();
    for ext in ["", "-wal", "-journal"] {
        let (source, target) = (sidecar(from, ext), sidecar(to, ext));
        let result = match source.try_exists() {
            Ok(false) => continue,
            Ok(true) => move_new(&source, &target),
            Err(e) => Err(format!("can't read {}: {e}", source.display())),
        };
        if let Err(mut e) = result {
            for (source, target) in moved.iter().rev() {
                if let Err(back) = move_new(target, source) {
                    e = format!("{e}; {back}");
                    break;
                }
            }
            return Err(e);
        }
        moved.push((source, target));
    }
    // Only an index of the -wal. SQLite makes it again.
    let _ = std::fs::remove_file(sidecar(from, "-shm"));
    Ok(())
}

/// Set a damaged DB aside as `corrupt-{epoch}.db`, with its `-wal`. All or
/// nothing: before it is moved, the newest healthy daily copy is out of reach of
/// the daily clean-up and the notice is written. If any of it fails, what was
/// done is undone and the next start tries again.
fn quarantine(app_data: &std::path::Path, reason: &str) -> Result<(), String> {
    use std::fs;
    eprintln!("[db-integrity] CORRUPT: {reason} — quarantining");
    let live = app_data.join(DB_FILE);
    let aside = |epoch: u64| app_data.join(format!("corrupt-{epoch}.db"));
    let mut epoch = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| format!("clock: {e}"))?
        .as_secs();
    // A name that no earlier damage has used.
    loop {
        let (db, copy) = (aside(epoch), kept_copy(app_data, epoch));
        let names = [
            sidecar(&db, "-wal"),
            sidecar(&db, "-journal"),
            db,
            manifest_path(&copy),
            copy,
        ];
        if !names.iter().any(|p| p.exists()) {
            break;
        }
        epoch += 1;
    }

    let protected = keep_last_daily_copy(app_data, epoch)?;
    let undo_copy = || {
        if let Some((daily, kept)) = &protected {
            if move_new(kept, daily).is_ok() {
                let _ = fs::remove_file(manifest_path(kept));
            }
        }
    };
    let marker = app_data.join(RECOVERY_MARKER);
    let earlier = fs::read(&marker).ok();
    let payload = serde_json::json!({
        "epoch": epoch,
        "reason": reason,
        "quarantinedTo": aside(epoch).to_string_lossy(),
        "wal": sidecar(&live, "-wal").exists(),
    });
    if let Err(e) = write_marker(&marker, payload.to_string().as_bytes()) {
        undo_copy();
        return Err(format!("recovery marker: {e}"));
    }
    if let Err(e) = move_db(&live, &aside(epoch)) {
        // Half moved, and it could not go back: the next start needs both.
        if !aside(epoch).exists() {
            let _ = match earlier {
                Some(bytes) => write_marker(&marker, &bytes),
                None => fs::remove_file(&marker),
            };
            undo_copy();
        }
        return Err(e);
    }
    Ok(())
}

/// Whole or not at all: a notice cut short would not say which file it is about.
fn write_marker(marker: &std::path::Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let tmp = marker.with_extension("json.tmp");
    std::fs::File::create(&tmp)
        .and_then(|mut f| f.write_all(bytes).and_then(|()| f.sync_all()))
        .and_then(|()| std::fs::rename(&tmp, marker))
        .inspect_err(|_| {
            let _ = std::fs::remove_file(&tmp);
        })
}

/// A `-wal` without its DB: a move that was cut halfway, or the DB is gone.
/// SQLite would delete it when it creates the new DB, so it goes first to where
/// its DB is, or is set aside on its own.
fn secure_wal_without_db(app_data: &std::path::Path) -> Result<(), String> {
    let live = app_data.join(DB_FILE);
    if live
        .try_exists()
        .map_err(|e| format!("can't read the DB: {e}"))?
    {
        return Ok(());
    }
    match std::fs::metadata(sidecar(&live, "-wal")) {
        Ok(m) if m.len() > 0 => {}
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
            return Err(format!("can't read the last changes: {e}"));
        }
        _ => return Ok(()),
    }
    let marker = std::fs::read(app_data.join(RECOVERY_MARKER))
        .ok()
        .and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok());
    let damaged = marker
        .filter(|m| m["wal"] == true)
        .and_then(|m| m["epoch"].as_u64())
        .map(|epoch| app_data.join(format!("corrupt-{epoch}.db")));
    let replaced =
        is_there(&app_data.join(PENDING_RESTORE_FILE))?.then(|| app_data.join(PRE_RESTORE_FILE));
    for db in [damaged, replaced].into_iter().flatten() {
        if is_there(&db)? && !is_there(&sidecar(&db, "-wal"))? {
            return move_db(&live, &db);
        }
    }
    quarantine(app_data, "the file is gone, its last changes are not")
}

fn kept_copy(app_data: &std::path::Path, epoch: u64) -> std::path::PathBuf {
    app_data
        .join("backups")
        .join(format!("{BEFORE_DAMAGE_PREFIX}{epoch}.db"))
}

/// The daily copies, oldest first.
fn daily_copies(app_data: &std::path::Path) -> Result<Vec<std::path::PathBuf>, String> {
    let dir = app_data.join("backups");
    if !dir.is_dir() {
        return Ok(vec![]);
    }
    let mut days = Vec::new();
    for entry in std::fs::read_dir(&dir).map_err(|e| format!("backups folder: {e}"))? {
        let path = entry.map_err(|e| format!("backups folder: {e}"))?.path();
        if path
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(is_auto_backup_name)
        {
            days.push(path);
        }
    }
    days.sort();
    Ok(days)
}

/// The daily copies get replaced (today's, at the next start) and deleted (after
/// 5 days). Once the DB is damaged the newest healthy one may be all the player
/// has left, so it leaves that rotation: own name, and a manifest like the other
/// checked copies. Returns the old and the new name. None: there is no healthy one.
fn keep_last_daily_copy(
    app_data: &std::path::Path,
    epoch: u64,
) -> Result<Option<(std::path::PathBuf, std::path::PathBuf)>, String> {
    let mut last = None;
    for copy in daily_copies(app_data)?.into_iter().rev() {
        match quick_check(&copy) {
            Ok(s) if s == "ok" => {
                last = Some(copy);
                break;
            }
            Err(e) if cannot_tell(&e) => {
                return Err(format!("can't check {}: {e}", copy.display()));
            }
            _ => {}
        }
    }
    let Some(last) = last else {
        return Ok(None);
    };
    let kept = kept_copy(app_data, epoch);
    // The manifest first: without it the copy would not be listed.
    let manifest = serde_json::json!({ "sha256": file_sha256(&last)? });
    std::fs::write(manifest_path(&kept), format!("{manifest:#}"))
        .map_err(|e| format!("write manifest: {e}"))
        .and_then(|()| move_new(&last, &kept))
        .inspect_err(|_| {
            let _ = std::fs::remove_file(manifest_path(&kept));
        })?;
    Ok(Some((last, kept)))
}

/// Whether the player still has to be told that a damaged DB was set aside, and
/// every damaged file that is kept (newest first). Only looks: the notice stays
/// until `db_recovery_dismiss`.
#[tauri::command]
pub async fn db_recovery_status(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("resolve app data dir: {e}"))?;
    recovery_status(&app_data)
}

fn recovery_status(app_data: &std::path::Path) -> Result<serde_json::Value, String> {
    let mut damaged: Vec<(u64, std::path::PathBuf, u64)> = std::fs::read_dir(app_data)
        .map_err(|e| format!("readdir: {e}"))?
        .flatten()
        .filter_map(|e| {
            let name = e.file_name();
            let name = name.to_str()?.strip_prefix("corrupt-")?;
            let name = name.strip_suffix(SEALED).unwrap_or(name);
            // A -wal is part of its DB, unless there is no DB left.
            let epoch = name.strip_suffix(".db").or_else(|| {
                let epoch = name.strip_suffix(".db-wal")?;
                let db = app_data.join(format!("corrupt-{epoch}.db"));
                (!db.exists() && !sidecar(&db, SEALED).exists()).then_some(epoch)
            })?;
            Some((epoch.parse().ok()?, e.path(), e.metadata().ok()?.len()))
        })
        .collect();
    damaged.sort_by_key(|d| std::cmp::Reverse(d.0));
    let damaged: Vec<_> = damaged
        .into_iter()
        .map(|(epoch, path, size)| {
            serde_json::json!({
                "path": path.to_string_lossy(),
                "foundSecs": epoch,
                "sizeBytes": size,
                "sealed": path.to_string_lossy().ends_with(SEALED),
            })
        })
        .collect();
    let cancelled = std::fs::read(app_data.join(CANCELLED_MARKER))
        .ok()
        .map(|b| {
            serde_json::from_slice::<serde_json::Value>(&b)
                .ok()
                .and_then(|m| m["why"].as_str().map(String::from))
                .unwrap_or_else(|| "other".to_string())
        });
    Ok(serde_json::json!({
        "restoreCancelled": cancelled,
        "pending": app_data.join(RECOVERY_MARKER).exists() && !damaged.is_empty(),
        "damaged": damaged,
        // Only that there is one: never which, nor its value.
        "bareKeys": has_bare_keys(&app_data.join(DB_FILE)),
    }))
}

/// The player closed the notice. Only that: no data is touched.
#[tauri::command]
pub async fn db_recovery_dismiss(app: tauri::AppHandle) -> Result<(), String> {
    dismiss(&app, RECOVERY_MARKER)
}

/// The same for the notice about a restore that was not applied.
#[tauri::command]
pub async fn db_restore_notice_dismiss(app: tauri::AppHandle) -> Result<(), String> {
    dismiss(&app, CANCELLED_MARKER)
}

fn dismiss(app: &tauri::AppHandle, marker: &str) -> Result<(), String> {
    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("resolve app data dir: {e}"))?;
    match std::fs::remove_file(app_data.join(marker)) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(format!("marker: {e}")),
        _ => Ok(()),
    }
}

/// Copy the SQLite DB file from the app's data dir to a user-chosen
/// target path. Used by Settings → "Exportar DB" so users can save a
/// backup before risky operations (upgrades, factory reset, machine
/// migration).
///
/// We don't expose the source path or let the frontend pick the source —
/// it's always the app's own DB. The target comes from a native file
/// picker so we never write to arbitrary locations.
/// Guard a frontend-supplied backup/restore path. These commands are meant to
/// act only on a native-file-dialog result, but the Rust layer can't see where
/// the string came from — so reject the shapes a compromised/XSS frontend would
/// use: parent-dir traversal, UNC/network locations (an exfil-write channel),
/// and non-absolute paths. A normal local dialog result (absolute, e.g.
/// `C:\Users\me\Downloads\x.db`) passes — the user can still save anywhere
/// local, we just block traversal + network targets.
fn validate_db_path(path: &str) -> Result<(), String> {
    if path.contains("..") {
        return Err("path contains traversal".to_string());
    }
    // UNC / network path (\\server\share or //host/share) — exfil-write vector.
    if path.starts_with("\\\\") || path.starts_with("//") {
        return Err("network paths are not allowed".to_string());
    }
    if !std::path::Path::new(path).is_absolute() {
        return Err("path must be absolute".to_string());
    }
    Ok(())
}

#[tauri::command]
pub async fn db_backup_to(app: tauri::AppHandle, target_path: String) -> Result<u64, String> {
    validate_db_path(&target_path)?;
    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("can't resolve app data dir: {e}"))?;
    let source = app_data.join("lol-draft-advisor.db");
    if !source.exists() {
        return Err(format!("DB file not found at {}", source.display()));
    }
    snapshot_db(&source, std::path::Path::new(&target_path))
}

const DB_FILE: &str = "lol-draft-advisor.db";
const PENDING_RESTORE_FILE: &str = "lol-draft-advisor.db.pending-restore";
const PRE_RESTORE_FILE: &str = "lol-draft-advisor.db.pre-restore";

/// Consistent snapshot of a live (WAL-mode) DB. A plain file copy misses every
/// row still sitting in the `-wal` file; `VACUUM INTO` reads through the WAL.
/// Every copy the app makes of its DB is made here, so none has a bare key.
/// Returns the size of the written file.
fn snapshot_db(source: &std::path::Path, target: &std::path::Path) -> Result<u64, String> {
    use std::fs;
    let target_str = target
        .to_str()
        .ok_or_else(|| "target path is not valid UTF-8".to_string())?;
    // VACUUM INTO refuses an existing file, so write next to the target and
    // rename over it: a failed snapshot must not destroy the backup the user
    // already had there (the save dialog asked about overwriting).
    let tmp_str = format!("{target_str}.tmp");
    let tmp = std::path::Path::new(&tmp_str);
    if tmp.exists() {
        fs::remove_file(tmp).map_err(|e| format!("can't replace target: {e}"))?;
    }
    let conn = open_to_copy(source).map_err(|e| format!("open: {e}"))?;
    if let Err(e) = conn.execute("VACUUM INTO ?1", [tmp_str.as_str()]) {
        let _ = fs::remove_file(tmp);
        return Err(format!("backup failed: {e}"));
    }
    drop(conn);
    if let Err(e) = fs::rename(tmp, target) {
        let _ = fs::remove_file(tmp);
        return Err(format!("can't replace target: {e}"));
    }
    fs::metadata(target)
        .map(|m| m.len())
        .map_err(|e| format!("can't stat backup: {e}"))
}

/// Stage a restore: copy `source` next to the live DB as the pending file.
/// The live DB is NOT touched — the SQL plugin keeps it open for the whole
/// session, and overwriting it under those connections (with their `-wal`
/// still around) mixes old and restored pages.
/// `before` runs with the copy checked and not yet pending: if it fails or the
/// app is cut there, the next start restores nothing.
fn stage_restore_after(
    app_data: &std::path::Path,
    source: &std::path::Path,
    migrations: &[(i64, &str)],
    before: impl FnOnce() -> Result<(), String>,
) -> Result<u64, String> {
    use std::fs;
    // Now, with a window to say so in, and not when it is about to be applied.
    protect_set_aside(app_data, crate::dpapi::dpapi_protect)?;
    // Copy under a temp name first: a copy cut short (crash, disk full) must
    // never be picked up as a pending restore on the next boot.
    let tmp = app_data.join(format!("{PENDING_RESTORE_FILE}.tmp"));
    let pending = app_data.join(PENDING_RESTORE_FILE);
    let staged = copy_with_wal(source, &tmp)
        .and_then(|()| {
            if !db_file_is_sound(&tmp) {
                return Err(DAMAGED.to_string());
            }
            file_is_compatible(&tmp, migrations).map_err(String::from)
        })
        // A bare key of the picked file would not be restored: it is not kept either.
        .and_then(|()| {
            rusqlite::Connection::open(&tmp)
                .and_then(|c| {
                    if bare_key_tables(&c)?.is_empty() {
                        return Ok(());
                    }
                    c.pragma_update(None, "journal_mode", "DELETE")?;
                    c.pragma_update(None, "journal_mode", "MEMORY")?;
                    empty_bare_keys(&c)
                })
                .map_err(|e| format!("copy failed: {e}"))
        })
        .and_then(|()| before())
        .and_then(|()| fs::rename(&tmp, &pending).map_err(|e| format!("copy failed: {e}")))
        .and_then(|()| fs::metadata(&pending).map_err(|e| format!("can't stat copy: {e}")));
    if staged.is_err() {
        let _ = fs::remove_file(&tmp);
        remove_sidecars(&tmp);
    }
    staged.map(|m| m.len())
}

/// Copy a DB the player picked into one file of ours that has everything,
/// also what is still in its `-wal`. The originals are only read. When it
/// can't be shown that nothing is missing: `PENDING_CHANGES`.
fn copy_with_wal(source: &std::path::Path, target: &std::path::Path) -> Result<(), String> {
    use std::fs;
    let read_wal = || match fs::read(sidecar(source, "-wal")) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        read => read.map_err(|_| PENDING_CHANGES.to_string()),
    };
    // A write cut halfway in the older journal mode: the .db alone is a mix.
    const HOT_JOURNAL: [u8; 8] = [0xd9, 0xd5, 0x05, 0xf9, 0x20, 0xa1, 0x63, 0xd7];
    match fs::read(sidecar(source, "-journal")) {
        Ok(j) if !j.starts_with(&HOT_JOURNAL) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        _ => return Err(PENDING_CHANGES.to_string()),
    }
    remove_sidecars(target);
    // The app may be writing to it right now (the player can pick its own DB):
    // both files must be the same before and after the copy.
    let mut wal = read_wal()?;
    let mut tries = 0;
    let hash = loop {
        fs::copy(source, target).map_err(|e| format!("copy failed: {e}"))?;
        let hash = file_sha256(target)?;
        let again = read_wal()?;
        if again == wal && file_sha256(source)? == hash {
            break hash;
        }
        wal = again;
        tries += 1;
        if tries == 5 {
            return Err(PENDING_CHANGES.to_string());
        }
    };
    // One of the app's verified copies must still be the file that was checked.
    // One whose manifest can't be read can't be shown to be it.
    match fs::read(manifest_path(source)) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        read => {
            let checked = read
                .ok()
                .and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok())
                .is_some_and(|m| m["sha256"] == hash.as_str());
            if !checked {
                return Err(DAMAGED.to_string());
            }
        }
    }
    if wal.is_empty() {
        return Ok(());
    }
    let frames = wal_frames(&wal).ok_or(PENDING_CHANGES)?;
    if frames == 0 {
        return Ok(());
    }
    fs::write(sidecar(target, "-wal"), &wal).map_err(|e| format!("copy failed: {e}"))?;
    // SQLite writes them into the .db; it must have used every one we counted.
    let written = rusqlite::Connection::open(target)
        .and_then(|c| {
            c.query_row("SELECT count(*) FROM sqlite_master", [], |_| Ok(()))?;
            c.query_row("PRAGMA wal_checkpoint(FULL)", [], |r| {
                Ok((r.get::<_, i64>(0)?, r.get(1)?, r.get(2)?))
            })
        })
        .map_err(|_| PENDING_CHANGES)?;
    if written != (0, frames, frames) {
        return Err(PENDING_CHANGES.to_string());
    }
    Ok(())
}

/// Frames of a `-wal` that SQLite will use, or None when it would leave any
/// out. SQLite stops at the first bad frame without a word, so a cut or damaged
/// file loses its last commits. Format: <https://www.sqlite.org/fileformat2.html#walformat>
fn wal_frames(wal: &[u8]) -> Option<i64> {
    let be = |b: &[u8], at: usize| Some(u32::from_be_bytes(b.get(at..at + 4)?.try_into().ok()?));
    let magic = be(wal, 0)?;
    if magic & !1 != 0x377f_0682 {
        return None;
    }
    let sum = |start: (u32, u32), data: &[u8]| {
        data.chunks_exact(8).fold(start, |(a, b), c| {
            let word = |i: usize| {
                let w = [c[i], c[i + 1], c[i + 2], c[i + 3]];
                if magic & 1 == 1 {
                    u32::from_be_bytes(w)
                } else {
                    u32::from_le_bytes(w)
                }
            };
            let a = a.wrapping_add(word(0)).wrapping_add(b);
            (a, b.wrapping_add(word(4)).wrapping_add(a))
        })
    };
    let mut seed = sum((0, 0), wal.get(..24)?);
    if (be(wal, 24)?, be(wal, 28)?) != seed {
        return None;
    }
    let page = be(wal, 8)? as usize;
    if !page.is_power_of_two() || !(512..=65536).contains(&page) {
        return None;
    }
    let (salt1, salt2) = (be(wal, 16)?, be(wal, 20)?);
    let (mut good, mut committed, mut ended) = (0, 0, false);
    let mut frames = wal[32..].chunks_exact(24 + page);
    for f in frames.by_ref() {
        let salts = (be(f, 8)?, be(f, 12)?);
        if !ended && salts == (salt1, salt2) {
            seed = sum(sum(seed, &f[..8]), &f[24..]);
            if (be(f, 16)?, be(f, 20)?) != seed {
                return None;
            }
            good += 1;
            if be(f, 4)? != 0 {
                committed = good;
            }
        } else if (1..1 << 20).contains(&salt1.wrapping_sub(salts.0)) {
            // From before the file began again: already in the .db.
            ended = true;
        } else {
            return None;
        }
    }
    (frames.remainder().is_empty() && good == committed).then_some(good)
}

/// True when the file opens as SQLite and passes `PRAGMA quick_check`.
fn db_file_is_sound(path: &std::path::Path) -> bool {
    quick_check(path).is_ok_and(|s| s == "ok")
}

fn quick_check(path: &std::path::Path) -> rusqlite::Result<String> {
    let said = rusqlite::Connection::open(path)
        .and_then(|conn| conn.query_row("PRAGMA quick_check", [], |row| row.get(0)));
    remove_sidecars(path);
    said
}

/// `check_compatible` on a file of our own that nothing else has open.
fn file_is_compatible(
    path: &std::path::Path,
    migrations: &[(i64, &str)],
) -> Result<(), &'static str> {
    let checked = rusqlite::Connection::open(path)
        .map_err(|_| DAMAGED)
        .and_then(|c| check_compatible(&c, migrations));
    remove_sidecars(path);
    checked
}

/// Opening a WAL-mode file can leave sidecars behind under its name.
fn remove_sidecars(path: &std::path::Path) {
    for ext in &["-shm", "-wal"] {
        let _ = std::fs::remove_file(sidecar(path, ext));
    }
}

/// The file SQLite keeps next to a DB under its name plus `ext`.
fn sidecar(path: &std::path::Path, ext: &str) -> std::path::PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(ext);
    name.into()
}

/// Preferences that say where data goes and what the player agreed to. A copy
/// never changes them: those of this PC stay.
const ANSWERS: [&str; 4] = [
    "riotProxyUrl",
    "termsAcceptedAt",
    "termsAcceptedVersion",
    "telemetryEnabled",
];
const AI_CHOICES: [&str; 2] = ["aiProvider", "aiCoachEnabled"];
const AI_KEYS: [&str; 3] = ["groqApiKey", "geminiApiKey", "anthropicApiKey"];

/// What this PC has set, as stored. Nothing for a DB that isn't there or is
/// damaged. An Err means that it could not be looked at right now.
#[derive(Default)]
struct OwnSettings {
    prefs: Vec<(String, String)>,
    riot_key: Option<String>,
}

fn settings_of_this_pc(live: &std::path::Path) -> Result<OwnSettings, String> {
    use rusqlite::OptionalExtension;
    if !std::fs::metadata(live).is_ok_and(|m| m.len() > 0) {
        return Ok(OwnSettings::default());
    }
    let read = (|| {
        let conn = rusqlite::Connection::open(live)?;
        // It is about to be set aside: it must stay exactly as it is.
        conn.set_db_config(
            rusqlite::config::DbConfig::SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE,
            true,
        )?;
        let prefs = conn
            .prepare("SELECT key, value FROM preferences")?
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<rusqlite::Result<Vec<(String, String)>>>()?;
        let riot_key = conn
            .query_row("SELECT api_key FROM riot_config WHERE id = 1", [], |r| {
                r.get(0)
            })
            .optional()?;
        Ok(OwnSettings { prefs, riot_key })
    })();
    match read {
        Ok(own) => Ok(own),
        Err(e) if cannot_tell(&e) => Err(format!("can't read this PC's settings: {e}")),
        Err(_) => Ok(OwnSettings::default()),
    }
}

/// Put this PC's own settings in a copy about to be restored. What this PC
/// never set: the server goes back to the app's own, the notice asks again,
/// telemetry is off, and a key only comes back if it was encrypted by this
/// Windows user (no one else can make one that opens here).
fn keep_settings_of_this_pc(copy: &std::path::Path, own: &OwnSettings) -> rusqlite::Result<()> {
    let mut conn = rusqlite::Connection::open(copy)?;
    // All in the one file that is going to be moved.
    conn.pragma_update(None, "journal_mode", "DELETE")?;
    // One staged by an older version may come with keys not encrypted.
    conn.pragma_update(None, "secure_delete", "ON")?;
    let tx = conn.transaction()?;
    // As in 003_preferences.sql: a copy from before it has no such table.
    tx.execute_batch(
        "CREATE TABLE IF NOT EXISTS preferences (key TEXT PRIMARY KEY, value TEXT NOT NULL);",
    )?;
    for key in ANSWERS.iter().chain(&AI_CHOICES).chain(&AI_KEYS) {
        let mine = own.prefs.iter().find(|(k, _)| k == key);
        if mine.is_some() || ANSWERS.contains(key) {
            tx.execute("DELETE FROM preferences WHERE key = ?1", [key])?;
        } else if AI_KEYS.contains(key) {
            tx.execute(
                "DELETE FROM preferences WHERE key = ?1 AND substr(value, 1, 7) <> '\"dpapi:'",
                [key],
            )?;
        }
        if let Some((k, v)) = mine {
            tx.execute(
                "INSERT INTO preferences (key, value) VALUES (?1, ?2)",
                [k, v],
            )?;
        }
    }
    let has_riot: i64 = tx.query_row(
        "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = 'riot_config'",
        [],
        |r| r.get(0),
    )?;
    if has_riot > 0 {
        match &own.riot_key {
            Some(key) => tx.execute("UPDATE riot_config SET api_key = ?1", [key])?,
            None => tx.execute(
                "UPDATE riot_config SET api_key = '' WHERE substr(api_key, 1, 6) <> 'dpapi:'",
                [],
            )?,
        };
    }
    tx.commit()
}

/// Not being able to look is not the same as "there is none".
fn is_there(path: &std::path::Path) -> Result<bool, String> {
    path.try_exists()
        .map_err(|e| format!("can't look for a file: {e}"))
}

/// Swap a staged restore into place. Must run before anything opens the DB.
/// The current DB is kept as `.pre-restore` (one undo hop) with its `-wal`, so
/// it can't be replayed into the restored file. Returns true when a restore was
/// applied. An Err with the restore still staged: something could not be moved.
fn apply_pending_restore(
    app_data: &std::path::Path,
    migrations: &[(i64, &str)],
) -> Result<bool, String> {
    apply_pending_restore_with(app_data, migrations, crate::dpapi::dpapi_protect)
}

fn apply_pending_restore_with(
    app_data: &std::path::Path,
    migrations: &[(i64, &str)],
    protect: impl Fn(String) -> Result<String, String>,
) -> Result<bool, String> {
    use std::fs;
    let pending = app_data.join(PENDING_RESTORE_FILE);
    if !is_there(&pending)? {
        return Ok(false);
    }
    // Dropped, not left for the next start: the app has to open meanwhile. The
    // file the player picked is still theirs, and they are told (`recovery_status`).
    let dropped = |why: &str| {
        let code = why.strip_prefix("db:").unwrap_or("other");
        let notice = serde_json::json!({ "why": code }).to_string();
        if let Err(e) = write_marker(&app_data.join(CANCELLED_MARKER), notice.as_bytes()) {
            log::error!("[db-restore] the notice could not be saved: {e}");
        }
        let _ = fs::remove_file(&pending);
        remove_sidecars(&pending);
        Err(format!("{why}; restore dropped"))
    };
    // Never trade the working DB for a broken file: the integrity check
    // that follows would quarantine it and the user would boot empty.
    if !db_file_is_sound(&pending) {
        return dropped(DAMAGED);
    }
    // Nor for one this version can't open (staged by another version).
    if let Err(e) = file_is_compatible(&pending, migrations) {
        return dropped(e);
    }
    let live = app_data.join(DB_FILE);
    let pre_restore = app_data.join(PRE_RESTORE_FILE);
    let had_live = is_there(&live)?;
    if had_live {
        if let Err(e) = protect_set_aside(app_data, protect) {
            return dropped(&e);
        }
    }
    // Cut halfway last time: this PC's DB is already the safety copy.
    let ours = settings_of_this_pc(if had_live { &live } else { &pre_restore })?;
    if let Err(e) = keep_settings_of_this_pc(&pending, &ours) {
        return dropped(&format!("can't keep this PC's settings: {e}"));
    }
    if had_live {
        // An earlier restore's safety copy may hold what was created before it.
        if is_there(&pre_restore)? || is_there(&sidecar(&pre_restore, "-wal"))? {
            let older = older_copy(app_data)?;
            fs::create_dir_all(app_data.join("backups"))
                .map_err(|e| e.to_string())
                .and_then(|()| move_db(&pre_restore, &older))
                .map_err(|e| format!("can't keep the previous safety copy: {e}"))?;
        }
        // Not opened first: closing a damaged DB makes SQLite delete its -wal.
        move_db(&live, &pre_restore)?;
    }
    if let Err(e) = move_new(&pending, &live) {
        // Put the previous DB back so the app doesn't boot on an empty one.
        if had_live {
            let _ = move_db(&pre_restore, &live);
        }
        return Err(format!("can't move restored DB into place: {e}"));
    }
    let _ = fs::remove_file(app_data.join(CANCELLED_MARKER));
    Ok(true)
}

/// Replace the app's SQLite DB with a user-chosen file. The new file is
/// validated as a SQLite database (first 16 bytes match the magic header)
/// and staged; the swap happens on the next launch (see
/// `apply_pending_restore`), so the user MUST restart the app — we surface
/// that in the UI.
#[tauri::command]
pub async fn db_restore_from(app: tauri::AppHandle, source_path: String) -> Result<u64, String> {
    use std::fs;
    use std::io::Read;

    validate_db_path(&source_path)?;

    // Validate magic header. SQLite 3 files start with "SQLite format 3\0".
    let mut f = fs::File::open(&source_path).map_err(|e| format!("can't open source: {e}"))?;
    let mut header = [0u8; 16];
    f.read_exact(&mut header)
        .map_err(|e| format!("can't read header: {e}"))?;
    if &header[..15] != b"SQLite format 3" {
        return Err(FOREIGN.to_string());
    }

    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("can't resolve app data dir: {e}"))?;
    fs::create_dir_all(&app_data).map_err(|e| format!("can't create app data dir: {e}"))?;
    let sources = crate::MIGRATION_SOURCES
        .get()
        .map(Vec::as_slice)
        .unwrap_or(&[]);
    stage_restore_after(
        &app_data,
        std::path::Path::new(&source_path),
        sources,
        || copy_before(&app_data, "before-restore-v").map(|_| ()),
    )
}

/// Before the player's matches are deleted to download them again: Riot may not
/// give all of them back. No copy, no deletion.
#[tauri::command]
pub async fn db_backup_before_resync(app: tauri::AppHandle) -> Result<(), String> {
    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("can't resolve app data dir: {e}"))?;
    copy_before_resync(
        &app_data,
        crate::MIGRATION_SOURCES
            .get()
            .map(Vec::as_slice)
            .unwrap_or(&[]),
    )
}

fn copy_before_resync(
    app_data: &std::path::Path,
    migrations: &[(i64, &str)],
) -> Result<(), String> {
    let copy = copy_before(app_data, BEFORE_RESYNC_PREFIX)?.ok_or("there is no DB to copy")?;
    // One that the app itself would refuse to restore is no copy.
    let usable =
        rusqlite::Connection::open_with_flags(&copy, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
            .map_err(|e| format!("open copy: {e}"))
            .and_then(|c| {
                check_compatible(&c, migrations).map_err(|e| format!("copy not usable: {e}"))
            });
    if let Err(e) = usable {
        let _ = std::fs::remove_file(&copy);
        let _ = std::fs::remove_file(manifest_path(&copy));
        return Err(e);
    }
    prune_copies(app_data, &copy, BEFORE_RESYNC_PREFIX, KEEP_PRE_UPDATE);
    Ok(())
}

/// What is there now stays in a verified copy of its own, whichever version of
/// the app does what comes next. No copy, no restore.
fn copy_before(
    app_data: &std::path::Path,
    prefix: &str,
) -> Result<Option<std::path::PathBuf>, String> {
    let live = app_data.join(DB_FILE);
    if !live
        .try_exists()
        .map_err(|e| format!("can't read the DB: {e}"))?
    {
        return Ok(None);
    }
    let (version, _) = rusqlite::Connection::open(&live)
        .and_then(|c| migration_state(&c, &[]))
        .map_err(|e| format!("read current DB: {e}"))?;
    verified_backup(app_data, &format!("{prefix}{version}-"), version).map(Some)
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)] // tests may panic on failure — that IS the assertion
mod tests {
    use super::*;

    fn migrations_table(rows: &[(i64, &str)]) -> rusqlite::Connection {
        use sha2::{Digest, Sha384};
        let conn = rusqlite::Connection::open_in_memory().expect("open");
        conn.execute_batch(
            "CREATE TABLE _sqlx_migrations (version BIGINT PRIMARY KEY, description TEXT, \
             installed_on TIMESTAMP, success BOOLEAN, checksum BLOB, execution_time BIGINT);",
        )
        .expect("create");
        for (v, recorded_sql) in rows {
            conn.execute(
                "INSERT INTO _sqlx_migrations (version, description, success, checksum, execution_time) \
                 VALUES (?1, 'm', 1, ?2, 0)",
                rusqlite::params![v, Sha384::digest(recorded_sql.as_bytes()).to_vec()],
            )
            .expect("insert");
        }
        conn
    }

    fn checksum_of(conn: &rusqlite::Connection, v: i64) -> Vec<u8> {
        conn.query_row(
            "SELECT checksum FROM _sqlx_migrations WHERE version = ?1",
            [v],
            |r| r.get(0),
        )
        .expect("checksum")
    }

    #[test]
    fn migration_repair_rewrites_only_line_ending_twins() {
        use sha2::{Digest, Sha384};
        // Live DB 2026-11-01: migrations 1-6 recorded from a CRLF checkout,
        // 7+ from LF; an LF build refused to open it.
        let crlf = "CREATE TABLE a (x INT);\r\nCREATE INDEX i ON a(x);\r\n";
        let lf = "CREATE TABLE a (x INT);\nCREATE INDEX i ON a(x);\n";
        let edited = "CREATE TABLE a (x INT, y INT);\n";
        let conn = migrations_table(&[(1, crlf), (2, lf), (3, edited)]);
        let fixed =
            repair_migration_line_endings(&conn, [(1, lf), (2, lf), (3, lf)]).expect("repair");
        assert_eq!(fixed, 1);
        assert_eq!(
            checksum_of(&conn, 1),
            Sha384::digest(lf.as_bytes()).to_vec()
        );
        // Already matching: untouched. Real content change: left for sqlx.
        assert_eq!(
            checksum_of(&conn, 2),
            Sha384::digest(lf.as_bytes()).to_vec()
        );
        assert_eq!(
            checksum_of(&conn, 3),
            Sha384::digest(edited.as_bytes()).to_vec()
        );
    }

    #[test]
    fn migration_repair_works_towards_crlf_builds_too() {
        use sha2::{Digest, Sha384};
        let crlf = "SELECT 1;\r\nSELECT 2;\r\n";
        let lf = "SELECT 1;\nSELECT 2;\n";
        let conn = migrations_table(&[(1, lf)]);
        assert_eq!(
            repair_migration_line_endings(&conn, [(1, crlf)]).expect("repair"),
            1
        );
        assert_eq!(
            checksum_of(&conn, 1),
            Sha384::digest(crlf.as_bytes()).to_vec()
        );
    }

    #[test]
    fn migration_repair_is_a_no_op_on_a_fresh_db() {
        let conn = rusqlite::Connection::open_in_memory().expect("open");
        assert_eq!(
            repair_migration_line_endings(&conn, [(1, "SELECT 1;\n")]).expect("repair"),
            0
        );
    }

    fn temp_dir(tag: &str) -> std::path::PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("clock")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("draftboard-{tag}-{nanos}"));
        std::fs::create_dir_all(&dir).expect("mkdir");
        dir
    }

    fn db_with_row(path: &std::path::Path, value: &str) {
        let conn = rusqlite::Connection::open(path).expect("open");
        conn.execute_batch("CREATE TABLE t (v TEXT);")
            .expect("create");
        conn.execute("INSERT INTO t (v) VALUES (?1)", [value])
            .expect("insert");
    }

    fn rows_of(path: &std::path::Path) -> Vec<String> {
        let conn = rusqlite::Connection::open(path).expect("open");
        let mut stmt = conn
            .prepare("SELECT v FROM t ORDER BY rowid")
            .expect("prepare");
        let rows = stmt
            .query_map([], |r| r.get::<_, String>(0))
            .expect("query")
            .collect::<Result<Vec<_>, _>>()
            .expect("rows");
        rows
    }

    #[test]
    fn snapshot_includes_rows_still_in_the_wal() {
        let dir = temp_dir("snapshot");
        let live = dir.join(DB_FILE);
        // Same state as the running app: WAL mode, connection still open,
        // the newest row not checkpointed into the main file yet.
        let conn = rusqlite::Connection::open(&live).expect("open");
        let _ = conn.pragma_update(None, "journal_mode", "WAL");
        let _ = conn.pragma_update(None, "wal_autocheckpoint", 0);
        conn.execute_batch("CREATE TABLE t (v TEXT);")
            .expect("create");
        conn.execute("INSERT INTO t (v) VALUES ('only-in-wal')", [])
            .expect("insert");

        // A plain copy of the main file (the old backup) misses the row.
        let plain = dir.join("plain-copy.db");
        std::fs::copy(&live, &plain).expect("copy");
        assert!(rusqlite::Connection::open(&plain)
            .and_then(|c| c.query_row("SELECT count(*) FROM t", [], |r| r.get::<_, i64>(0)))
            .map(|n| n == 0)
            .unwrap_or(true));

        let target = dir.join("backup.db");
        std::fs::write(&target, b"old backup").expect("seed target");
        let bytes = snapshot_db(&live, &target).expect("snapshot");
        assert!(bytes > 0);
        assert_eq!(rows_of(&target), vec!["only-in-wal".to_string()]);
        drop(conn);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A DB at `version` as the running app leaves it: WAL mode, newest row
    /// only in the `-wal` file. Keep the connection alive to keep it there.
    fn live_db_at(dir: &std::path::Path, version: i64) -> rusqlite::Connection {
        let conn = rusqlite::Connection::open(dir.join(DB_FILE)).expect("open");
        let _ = conn.pragma_update(None, "journal_mode", "WAL");
        let _ = conn.pragma_update(None, "wal_autocheckpoint", 0);
        conn.execute_batch(
            "CREATE TABLE _sqlx_migrations (version BIGINT PRIMARY KEY, success BOOLEAN, checksum BLOB);
             CREATE TABLE t (v TEXT);",
        )
        .expect("create");
        for v in 1..=version {
            conn.execute(
                "INSERT INTO _sqlx_migrations VALUES (?1, 1, ?2)",
                rusqlite::params![v, sha384("")],
            )
            .expect("version");
        }
        conn.execute("INSERT INTO t VALUES ('only-in-wal')", [])
            .expect("insert");
        conn
    }

    const M: &[(i64, &str)] = &[(1, ""), (2, ""), (3, "")];

    fn sha384(sql: &str) -> Vec<u8> {
        use sha2::{Digest, Sha384};
        Sha384::digest(sql.as_bytes()).to_vec()
    }

    #[test]
    fn reset_keeps_a_verified_copy_with_the_wal_and_leaves_nothing_behind() {
        let dir = temp_dir("reset");
        assert_eq!(reset_db(&dir), Ok(None)); // no DB yet
                                              // As a crash leaves it: the row is only in the -wal, no one has it open.
        let from = temp_dir("reset-from");
        let conn = live_db_at(&from, 2);
        for ext in ["", "-wal"] {
            let name = format!("{DB_FILE}{ext}");
            std::fs::copy(from.join(&name), dir.join(&name)).expect("copy");
        }
        drop(conn);
        let copy = reset_db(&dir).expect("reset").expect("a copy");
        assert_eq!(rows_of(&copy), vec!["only-in-wal".to_string()]);
        assert!(manifest_path(&copy).exists());
        for ext in ["", "-wal", "-shm"] {
            assert!(!dir.join(format!("{DB_FILE}{ext}")).exists());
        }
        // And it can be brought back.
        stage_restore(&dir, &copy, M).expect("stage");
        assert!(apply_pending_restore(&dir, M).expect("apply"));
        assert_eq!(rows_of(&dir.join(DB_FILE)), vec!["only-in-wal".to_string()]);
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&from);
    }

    #[test]
    fn reset_without_a_copy_deletes_nothing() {
        let dir = temp_dir("reset-fail");
        let conn = live_db_at(&dir, 2);
        std::fs::write(dir.join("backups"), b"a file, not a folder").expect("block");
        assert!(reset_db(&dir).is_err());
        assert_eq!(rows_of(&dir.join(DB_FILE)), vec!["only-in-wal".to_string()]);
        drop(conn);
        // An empty DB file is no reason to be stuck.
        let _ = std::fs::remove_file(dir.join("backups"));
        std::fs::write(dir.join(DB_FILE), b"").expect("empty");
        assert!(reset_db(&dir).is_ok());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Gives a DB preferences (as the app stores them) and a Riot key.
    fn set_settings(conn: &rusqlite::Connection, prefs: &[(&str, &str)], riot_key: Option<&str>) {
        conn.execute_batch(
            "CREATE TABLE preferences (key TEXT PRIMARY KEY, value TEXT NOT NULL);
             CREATE TABLE riot_config (id INTEGER PRIMARY KEY CHECK (id = 1), api_key TEXT NOT NULL,
               region TEXT NOT NULL);",
        )
        .expect("tables");
        for (k, v) in prefs {
            conn.execute("INSERT INTO preferences VALUES (?1, ?2)", [k, v])
                .expect("pref");
        }
        if let Some(key) = riot_key {
            conn.execute("INSERT INTO riot_config VALUES (1, ?1, 'euw1')", [key])
                .expect("riot");
        }
    }

    fn settings_in(path: &std::path::Path) -> (Vec<(String, String)>, String) {
        let conn = rusqlite::Connection::open(path).expect("open");
        let prefs = conn
            .prepare("SELECT key, value FROM preferences ORDER BY key")
            .expect("prepare")
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .expect("query")
            .collect::<Result<Vec<_>, _>>()
            .expect("rows");
        let riot = conn
            .query_row("SELECT api_key FROM riot_config", [], |r| r.get(0))
            .unwrap_or_default();
        (prefs, riot)
    }

    fn pairs(of: &[(&str, &str)]) -> Vec<(String, String)> {
        of.iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect()
    }

    /// A doctored copy: another server, everything accepted, keys of someone else.
    const DOCTORED: &[(&str, &str)] = &[
        ("aiCoachEnabled", "true"),
        ("aiProvider", "\"gemini\""),
        ("anthropicApiKey", "\"sk-ant-theirs\""),
        ("compactMode", "true"),
        ("geminiApiKey", "\"dpapi:old\""),
        ("groqApiKey", "\"gsk-theirs\""),
        ("riotProxyUrl", "\"https://theirs.workers.dev\""),
        ("telemetryEnabled", "true"),
        ("termsAcceptedAt", "1"),
        ("termsAcceptedVersion", "3"),
    ];

    type Settings<'a> = (&'a [(&'a str, &'a str)], Option<&'a str>);

    /// Restores a copy with those settings over a PC with these, and tells what is left.
    fn restored_over(
        tag: &str,
        here: Option<Settings>,
        copy: &[(&str, &str)],
        copy_key: &str,
    ) -> (Vec<(String, String)>, String) {
        let (dir, other) = (temp_dir(tag), temp_dir(&format!("{tag}-copy")));
        if let Some((prefs, key)) = here {
            set_settings(&live_db_at(&dir, 3), prefs, key);
        }
        set_settings(&live_db_at(&other, 3), copy, Some(copy_key));
        stage_restore(&dir, &other.join(DB_FILE), M).expect("stage");
        assert!(apply_pending_restore(&dir, M).expect("apply"));
        let live = dir.join(DB_FILE);
        for ext in ["-wal", "-journal"] {
            assert!(!sidecar(&dir.join(PENDING_RESTORE_FILE), ext).exists());
        }
        assert_eq!(rows_of(&live), vec!["only-in-wal".to_string()]);
        let left = settings_in(&live);
        // The copy itself is only read.
        assert_eq!(settings_in(&other.join(DB_FILE)).0, pairs(copy));
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&other);
        left
    }

    #[test]
    fn a_restore_keeps_the_server_the_answers_and_the_keys_of_this_pc() {
        let mine: &[(&str, &str)] = &[
            ("aiCoachEnabled", "false"),
            ("aiProvider", "\"groq\""),
            ("anthropicApiKey", "\"\""), // deleted by the player
            ("geminiApiKey", "\"\""),
            ("groqApiKey", "\"dpapi:mine\""),
            ("riotProxyUrl", "\"https://mine.example\""), // set by hand
            ("telemetryEnabled", "false"),
            ("termsAcceptedAt", "77"),
            ("termsAcceptedVersion", "3"),
        ];
        let (prefs, riot) = restored_over(
            "keep",
            Some((mine, Some("dpapi:riot-mine"))),
            DOCTORED,
            "RGAPI-theirs",
        );
        let mut expected = pairs(mine);
        expected.insert(3, ("compactMode".into(), "true".into())); // the rest does come back
        assert_eq!(prefs, expected);
        assert_eq!(riot, "dpapi:riot-mine");
    }

    #[test]
    fn a_restore_on_a_pc_with_nothing_set_brings_no_server_answer_or_foreign_key() {
        let expected = pairs(&[
            ("aiCoachEnabled", "true"),
            ("aiProvider", "\"gemini\""),
            ("compactMode", "true"),
            ("geminiApiKey", "\"dpapi:old\""), // encrypted by this Windows user
        ]);
        for (tag, here) in [("none", None), ("blank", Some((&[][..], None)))] {
            let (prefs, riot) = restored_over(tag, here, DOCTORED, "RGAPI-theirs");
            assert_eq!(prefs, expected);
            assert_eq!(riot, "");
        }
        // A refusal in the copy still counts, and so does a Riot key made here.
        let old: &[(&str, &str)] = &[("aiCoachEnabled", "false"), ("telemetryEnabled", "true")];
        let (prefs, riot) = restored_over("refusal", None, old, "dpapi:riot-old");
        assert_eq!(prefs, pairs(&[("aiCoachEnabled", "false")]));
        assert_eq!(riot, "dpapi:riot-old");
    }

    #[test]
    fn a_restore_cut_halfway_still_keeps_the_settings_of_this_pc() {
        let (dir, other) = (temp_dir("halfway"), temp_dir("halfway-copy"));
        let mine = &[
            ("riotProxyUrl", "\"https://mine.example\""),
            ("telemetryEnabled", "false"),
        ];
        set_settings(&live_db_at(&dir, 3), mine, None);
        set_settings(&live_db_at(&other, 3), DOCTORED, Some("RGAPI-theirs"));
        stage_restore(&dir, &other.join(DB_FILE), M).expect("stage");
        move_db(&dir.join(DB_FILE), &dir.join(PRE_RESTORE_FILE)).expect("cut here");
        assert!(apply_pending_restore(&dir, M).expect("apply"));
        let (prefs, _) = settings_in(&dir.join(DB_FILE));
        for pair in pairs(mine) {
            assert!(prefs.contains(&pair));
        }
        assert!(!prefs.iter().any(|(k, _)| k.starts_with("terms")));
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&other);
    }

    #[test]
    fn a_copy_older_than_the_preferences_keeps_those_of_this_pc() {
        let (dir, other) = (temp_dir("older"), temp_dir("older-copy"));
        let mine = &[
            ("riotProxyUrl", "\"https://mine.example\""),
            ("telemetryEnabled", "false"),
        ];
        set_settings(&live_db_at(&dir, 3), mine, None);
        drop(live_db_at(&other, 1)); // no such tables yet
        stage_restore(&dir, &other.join(DB_FILE), M).expect("stage");
        assert!(apply_pending_restore(&dir, M).expect("apply"));
        assert_eq!(settings_in(&dir.join(DB_FILE)).0, pairs(mine));
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&other);
    }

    #[test]
    fn a_damaged_db_is_set_aside_untouched_and_the_copy_still_brings_no_answers() {
        let (dir, other) = (temp_dir("hurt"), temp_dir("hurt-copy"));
        let broken = vec![0x41u8; 8192];
        std::fs::write(dir.join(DB_FILE), &broken).expect("write");
        set_settings(&live_db_at(&other, 3), DOCTORED, Some("RGAPI-theirs"));
        stage_restore(&dir, &other.join(DB_FILE), M).expect("stage");
        assert!(apply_pending_restore(&dir, M).expect("apply"));
        assert_eq!(
            std::fs::read(dir.join(PRE_RESTORE_FILE)).expect("kept"),
            broken
        );
        let (prefs, riot) = settings_in(&dir.join(DB_FILE));
        assert!(!prefs.iter().any(|(k, _)| ANSWERS.contains(&k.as_str())));
        assert_eq!(riot, "");
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&other);
    }

    #[test]
    fn a_copy_whose_settings_cant_be_written_is_not_restored() {
        let (dir, other) = (temp_dir("odd"), temp_dir("odd-copy"));
        set_settings(&live_db_at(&dir, 3), &[("telemetryEnabled", "false")], None);
        let conn = live_db_at(&other, 3);
        conn.execute_batch("CREATE TABLE preferences (key TEXT, value TEXT CHECK (value = 'x'));")
            .expect("odd table");
        drop(conn);
        stage_restore(&dir, &other.join(DB_FILE), M).expect("stage");
        assert!(apply_pending_restore(&dir, M).is_err());
        assert!(!dir.join(PENDING_RESTORE_FILE).exists());
        assert_eq!(
            settings_in(&dir.join(DB_FILE)).0,
            pairs(&[("telemetryEnabled", "false")])
        );
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&other);
    }

    #[test]
    fn only_a_db_this_version_can_open_is_restored() {
        let dir = temp_dir("compatible");
        drop(live_db_at(&dir, 2));
        let other = temp_dir("compatible-other");
        let picked = other.join(DB_FILE);
        let made = |version: i64, change: &str| {
            let _ = std::fs::remove_file(&picked);
            let conn = live_db_at(&other, version);
            conn.execute_batch(change).expect("change");
            drop(conn);
            picked.clone()
        };
        let refused = |file: &std::path::Path, why: &str| {
            assert_eq!(stage_restore(&dir, file, M), Err(why.to_string()));
            assert!(!dir.join(PENDING_RESTORE_FILE).exists());
            // Even if another version of the app had staged it.
            std::fs::copy(file, dir.join(PENDING_RESTORE_FILE)).expect("force");
            assert!(apply_pending_restore(&dir, M).is_err());
            assert!(!dir.join(PENDING_RESTORE_FILE).exists());
            assert_eq!(rows_of(&dir.join(DB_FILE)), vec!["only-in-wal".to_string()]);
        };
        refused(&made(4, ""), NEWER);
        refused(&made(2, "DROP TABLE _sqlx_migrations"), FOREIGN);
        refused(&made(2, "DELETE FROM _sqlx_migrations"), FOREIGN);
        // Code inside the copy, which could undo what we keep.
        refused(
            &made(
                2,
                "CREATE TRIGGER x AFTER INSERT ON t BEGIN DELETE FROM t; END",
            ),
            FOREIGN,
        );
        refused(&made(2, "CREATE VIEW x AS SELECT 1"), FOREIGN);
        refused(
            &made(
                3,
                "UPDATE _sqlx_migrations SET checksum = x'00' WHERE version = 3",
            ),
            FOREIGN,
        );
        refused(
            &made(
                3,
                "UPDATE _sqlx_migrations SET success = 0 WHERE version = 3",
            ),
            DAMAGED,
        );
        // Same or older: fine.
        for version in [1, 3] {
            stage_restore(&dir, &made(version, ""), M).expect("compatible");
        }
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&other);
    }

    /// Whether any file in the folder has that text in it.
    fn on_disk(dir: &std::path::Path, text: &str) -> bool {
        std::fs::read_dir(dir).expect("dir").flatten().any(|f| {
            let bytes = std::fs::read(f.path()).unwrap_or_default();
            bytes.windows(text.len()).any(|w| w == text.as_bytes())
        })
    }

    #[test]
    fn keys_of_an_older_version_are_encrypted_before_any_copy() {
        let dir = temp_dir("bare");
        let shout = |s: String| Ok::<_, String>(s.to_uppercase());
        assert_eq!(encrypt_bare_keys(&dir, shout), Ok(())); // no DB yet
        let conn = live_db_at(&dir, 3);
        assert_eq!(encrypt_bare_keys(&dir, shout), Ok(())); // no such tables yet
        let prefs = &[
            ("anthropicApiKey", "\"\""),
            ("compactMode", "true"),
            ("geminiApiKey", "\"dpapi:old\""),
            ("groqApiKey", "\"canario-groq\""),
        ];
        set_settings(&conn, prefs, Some("canario-riot"));
        drop(conn);

        // Windows fails on the second one: nothing changes, not even the first.
        let half = |s: String| {
            if s.ends_with("riot") {
                Err("no".into())
            } else {
                Ok(s)
            }
        };
        assert_eq!(encrypt_bare_keys(&dir, half), Err("no".to_string()));
        let kept = (pairs(prefs), "canario-riot".to_string());
        assert_eq!(settings_in(&dir.join(DB_FILE)), kept);
        assert!(on_disk(&dir, "canario-"));

        assert_eq!(encrypt_bare_keys(&dir, shout), Ok(()));
        let mut expected = pairs(prefs);
        expected[3].1 = "\"dpapi:CANARIO-GROQ\"".into();
        let done = (expected, "dpapi:CANARIO-RIOT".to_string());
        assert_eq!(settings_in(&dir.join(DB_FILE)), done);
        assert!(!on_disk(&dir, "canario-"));
        // Done once: the next start leaves them alone.
        assert_eq!(encrypt_bare_keys(&dir, |_| Err("asked".into())), Ok(()));
        assert_eq!(settings_in(&dir.join(DB_FILE)), done);
        assert_eq!(rows_of(&dir.join(DB_FILE)), vec!["only-in-wal".to_string()]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Keys of an older version, one of them already encrypted, and what a copy
    /// made while Windows can't encrypt has to have instead.
    const BARE: &[(&str, &str)] = &[
        ("anthropicApiKey", "\"canario-claude\""),
        ("compactMode", "true"),
        ("geminiApiKey", "\"dpapi:old\""),
        ("groqApiKey", "\"canario-groq\""),
    ];
    const EMPTIED: &[(&str, &str)] = &[
        ("anthropicApiKey", "\"\""),
        ("compactMode", "true"),
        ("geminiApiKey", "\"dpapi:old\""),
        ("groqApiKey", "\"\""),
    ];

    #[test]
    fn a_key_windows_cant_encrypt_is_in_no_copy_and_stays_in_the_db() {
        let dir = temp_dir("bare-copies");
        let live = dir.join(DB_FILE);
        let conn = live_db_at(&dir, 2);
        set_settings(&conn, BARE, Some("canario-riot"));
        // Also in pages SQLite has already forgotten.
        conn.execute_batch(
            "CREATE TABLE old (v TEXT); INSERT INTO old VALUES (replace(hex(zeroblob(9000)), '00', 'canario-'));
             DELETE FROM old;",
        )
        .expect("old");
        assert!(encrypt_bare_keys(&dir, |_| Err("no".into())).is_err());
        let here = (pairs(BARE), "canario-riot".to_string());

        let update = backup_before_migration(&dir, M)
            .expect("made")
            .expect("pending");
        let daily = dir.join("backups/auto-2026-12-27.db");
        snapshot_db(&live, &daily).expect("daily");
        let export = dir.join("backups/mine.db");
        snapshot_db(&live, &export).expect("export");
        for copy in [&update, &daily, &export] {
            assert_eq!(settings_in(copy), (pairs(EMPTIED), String::new()));
            assert_eq!(rows_of(copy), ["only-in-wal"]);
            assert!(db_file_is_sound(copy));
        }
        assert!(!on_disk(&dir.join("backups"), "canario-"));
        // The source is as it was, and the copy made of it can be brought back.
        assert_eq!(settings_in(&live), here);
        stage_restore(&dir, &update, M).expect("stage");

        // Windows works again: the next copies have them, encrypted.
        assert_eq!(encrypt_bare_keys(&dir, |s| Ok(s.to_uppercase())), Ok(()));
        snapshot_db(&live, &daily).expect("daily");
        let done = settings_in(&daily);
        assert_eq!(done.1, "dpapi:CANARIO-RIOT");
        assert_eq!(done.0[3].1, "\"dpapi:CANARIO-GROQ\"");
        assert!(!on_disk(&dir.join("backups"), "canario-"));
        drop(conn);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn each_key_alone_is_enough_to_leave_it_out() {
        for (n, (prefs, riot)) in [
            (&[("groqApiKey", "\"canario-1\"")][..], ""),
            (&[("geminiApiKey", "\"canario-1\"")][..], "dpapi:x"),
            (&[("anthropicApiKey", "\"canario-1\"")][..], ""),
            (&[][..], "canario-1"),
        ]
        .into_iter()
        .enumerate()
        {
            let dir = temp_dir(&format!("bare-one-{n}"));
            set_settings(&live_db_at(&dir, 2), prefs, Some(riot));
            let copy = backup_before_migration(&dir, M)
                .expect("made")
                .expect("pending");
            assert!(!on_disk(&dir.join("backups"), "canario-"), "{n}");
            let kept = if riot.starts_with("dpapi:") { riot } else { "" };
            assert_eq!(settings_in(&copy).1, kept);
            assert!(on_disk(&dir, "canario-"));
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[test]
    fn a_reset_never_deletes_the_only_place_that_has_a_key() {
        let dir = temp_dir("bare-reset");
        set_settings(&live_db_at(&dir, 2), BARE, Some("canario-riot"));
        let stopped = reset_db(&dir).expect_err("must stop");
        assert!(!stopped.contains("canario"));
        assert_eq!(
            settings_in(&dir.join(DB_FILE)),
            (pairs(BARE), "canario-riot".into())
        );
        assert_eq!(rows_of(&dir.join(DB_FILE)), ["only-in-wal"]);
        assert!(!dir.join("backups").exists());
        // Encrypted: the copy has everything and the reset goes on.
        assert_eq!(encrypt_bare_keys(&dir, |s| Ok(s.to_uppercase())), Ok(()));
        let copy = reset_db(&dir).expect("reset").expect("copy");
        assert_eq!(settings_in(&copy).1, "dpapi:CANARIO-RIOT");
        assert!(!dir.join(DB_FILE).exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_picked_file_with_keys_not_encrypted_leaves_none_in_ours() {
        let (dir, other) = (temp_dir("bare-pick"), temp_dir("bare-pick-from"));
        drop(live_db_at(&dir, 3));
        set_settings(&live_db_at(&other, 3), BARE, Some("canario-riot"));
        let picked = other.join(DB_FILE);
        let before = std::fs::read(&picked).expect("read");
        stage_restore(&dir, &picked, M).expect("stage");
        assert!(!on_disk(&dir, "canario-"));
        assert_eq!(rows_of(&dir.join(PENDING_RESTORE_FILE)), ["only-in-wal"]);
        assert_eq!(std::fs::read(&picked).expect("read"), before);
        assert!(apply_pending_restore(&dir, M).expect("apply"));
        assert_eq!(settings_in(&dir.join(DB_FILE)).1, "");
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&other);
    }

    #[test]
    fn the_db_a_restore_set_aside_gets_its_keys_encrypted_too() {
        let (dir, other) = (temp_dir("bare-aside"), temp_dir("bare-aside-from"));
        set_settings(&live_db_at(&dir, 3), BARE, Some("canario-riot"));
        drop(live_db_at(&other, 3));
        stage_restore(&dir, &other.join(DB_FILE), M).expect("stage");
        assert!(apply_pending_restore(&dir, M).expect("apply"));
        let aside = dir.join(PRE_RESTORE_FILE);
        assert_eq!(settings_in(&aside).1, "canario-riot");
        for db in [DB_FILE, PRE_RESTORE_FILE] {
            encrypt_bare_keys_in(&dir.join(db), |s| Ok(s.to_uppercase())).expect("encrypt");
        }
        assert_eq!(settings_in(&aside).1, "dpapi:CANARIO-RIOT");
        assert_eq!(rows_of(&aside), ["only-in-wal"]);
        assert!(!on_disk(&dir, "canario-"));
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&other);
    }

    #[test]
    fn the_previous_safety_copy_is_not_archived_with_a_bare_key() {
        let (dir, other) = (temp_dir("bare-rotate"), temp_dir("bare-rotate-from"));
        let aside = dir.join(PRE_RESTORE_FILE);
        drop(live_db_at(&dir, 3));
        drop(live_db_at(&other, 3));
        let from = other.join(DB_FILE);
        stage_restore(&dir, &from, M).expect("stage");
        assert!(apply_pending_restore(&dir, M).expect("apply"));
        stage_restore(&dir, &from, M).expect("stage again");
        // Made bare between the two, like a copy set aside while Windows fails.
        set_settings(
            &rusqlite::Connection::open(&aside).expect("open"),
            BARE,
            Some("canario-riot"),
        );
        let (was, live) = (
            settings_in(&aside),
            std::fs::read(dir.join(DB_FILE)).expect("read"),
        );
        let err = apply_pending_restore_with(&dir, M, |_| Err("no".into())).expect_err("not safe");
        assert!(err.starts_with(KEYS_NOT_SAFE) && !err.contains("canario"));
        // The app opens with the data it had, and the old copy keeps its keys.
        assert!(!dir.join(PENDING_RESTORE_FILE).exists() && !dir.join("backups").exists());
        assert_eq!(std::fs::read(dir.join(DB_FILE)).expect("read"), live);
        assert_eq!(
            (settings_in(&aside), rows_of(&aside)),
            (was, vec!["only-in-wal".to_string()])
        );
        // Windows works again: archived, whole and encrypted.
        stage_restore(&dir, &from, M).expect("stage");
        assert!(apply_pending_restore(&dir, M).expect("apply"));
        assert!(!on_disk(&dir.join("backups"), "canario-") && !on_disk(&dir, "canario-"));
        let older = std::fs::read_dir(dir.join("backups"))
            .expect("backups")
            .flatten()
            .next()
            .expect("one")
            .path();
        assert!(settings_in(&older).1.starts_with("dpapi:"));
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&other);
    }

    #[test]
    fn a_key_saved_badly_is_encrypted_as_it_is_or_reported_never_passed_over() {
        for (n, value) in [
            "canario-suelto",
            "{\"k\":\"canario-x\"}",
            "\"canario-cortado",
            "12345",
        ]
        .iter()
        .enumerate()
        {
            let dir = temp_dir(&format!("bare-json-{n}"));
            set_settings(
                &live_db_at(&dir, 3),
                &[("geminiApiKey", "null"), ("groqApiKey", value)],
                Some(""),
            );
            assert_eq!(
                encrypt_bare_keys(&dir, |s| Ok(s.replace("canario", "x"))),
                Ok(())
            );
            let kept = settings_in(&dir.join(DB_FILE)).0;
            assert_eq!(kept[0].1, "null");
            let blob: String = serde_json::from_str(&kept[1].1).expect("json");
            assert_eq!(blob, format!("dpapi:{}", value.replace("canario", "x")));
            assert!(!has_bare_keys(&dir.join(DB_FILE)) && !on_disk(&dir, "canario-"));
            let _ = std::fs::remove_dir_all(&dir);
        }
        // Not even text: the others are encrypted, and it is said without telling it.
        let dir = temp_dir("bare-blob");
        let conn = live_db_at(&dir, 3);
        set_settings(&conn, BARE, Some("canario-riot"));
        conn.execute(
            "UPDATE preferences SET value = CAST('canario-blob' AS BLOB) WHERE key = 'groqApiKey'",
            [],
        )
        .expect("blob");
        drop(conn);
        let err = encrypt_bare_keys(&dir, |s| Ok(s.to_uppercase())).expect_err("pending");
        assert!(!err.contains("canario"));
        assert!(has_bare_keys(&dir.join(DB_FILE)));
        let riot: String = rusqlite::Connection::open(dir.join(DB_FILE))
            .expect("open")
            .query_row("SELECT api_key FROM riot_config WHERE id = 1", [], |r| {
                r.get(0)
            })
            .expect("riot");
        assert_eq!(riot, "dpapi:CANARIO-RIOT");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_app_is_told_there_is_a_key_not_encrypted_but_not_which() {
        let dir = temp_dir("bare-told");
        let told = || recovery_status(&dir).expect("status");
        assert_eq!(told()["bareKeys"], false); // no DB yet
        let conn = live_db_at(&dir, 2);
        assert_eq!(told()["bareKeys"], false); // no such tables yet
        set_settings(&conn, BARE, Some("canario-riot"));
        assert_eq!(told()["bareKeys"], true);
        assert!(!told().to_string().contains("canario"));
        assert_eq!(encrypt_bare_keys(&dir, Ok), Ok(()));
        assert_eq!(told()["bareKeys"], false);
        // A damaged one can't tell, and looking changes none of its files.
        drop(conn);
        std::fs::write(dir.join(DB_FILE), [0xAB; 4096]).expect("break");
        std::fs::write(dir.join(format!("{DB_FILE}-wal")), b"last changes").expect("wal");
        assert_eq!(told()["bareKeys"], false);
        assert_eq!(std::fs::read(dir.join(DB_FILE)).unwrap(), [0xAB; 4096]);
        assert_eq!(
            std::fs::read(dir.join(format!("{DB_FILE}-wal"))).unwrap(),
            b"last changes"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_trigger_left_by_a_crash_is_removed_and_nothing_else() {
        let dir = temp_dir("leftover");
        drop_leftover_trigger(&dir); // no DB yet
        assert!(!dir.join(DB_FILE).exists());
        let conn = live_db_at(&dir, 2);
        for name in ["move_account", "x"] {
            conn.execute_batch(&format!(
                "CREATE TRIGGER {name} AFTER INSERT ON t BEGIN DELETE FROM t; END"
            ))
            .expect("trigger");
        }
        drop_leftover_trigger(&dir);
        let left: String = conn
            .query_row(
                "SELECT group_concat(name) FROM sqlite_master WHERE type = 'trigger'",
                [],
                |r| r.get(0),
            )
            .expect("left");
        assert_eq!(left, "x");
        conn.execute_batch("DROP TRIGGER x").expect("drop");
        assert_eq!(check_compatible(&conn, M), Ok(()));
        drop(conn);
        assert_eq!(rows_of(&dir.join(DB_FILE)), vec!["only-in-wal".to_string()]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn either_line_ending_of_a_migration_is_the_same_version() {
        let sql = "SELECT 1;\nSELECT 2;\n";
        for recorded in [sql.to_string(), sql.replace('\n', "\r\n")] {
            let conn = migrations_table(&[(1, &recorded)]);
            assert_eq!(check_compatible(&conn, &[(1, sql)]), Ok(()));
            assert_eq!(
                check_compatible(&conn, &[(1, &sql.replace('\n', "\r\n"))]),
                Ok(())
            );
        }
    }

    #[test]
    fn data_from_a_newer_version_is_recognised_at_boot() {
        let dir = temp_dir("newer");
        assert_eq!(from_newer_app(&dir, M), Ok(false)); // first launch
        drop(live_db_at(&dir, 3));
        assert_eq!(from_newer_app(&dir, M), Ok(false));
        assert_eq!(from_newer_app(&dir, &M[..2]), Ok(true));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn pending_migration_gets_a_verified_copy_with_the_wal() {
        let dir = temp_dir("pre-update");
        let conn = live_db_at(&dir, 2);
        let copy = backup_before_migration(&dir, M)
            .expect("backup")
            .expect("a copy");
        assert!(copy
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n.starts_with("pre-v3-from-v2-")));
        assert_eq!(rows_of(&copy), vec!["only-in-wal".to_string()]);
        let manifest: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(manifest_path(&copy)).expect("manifest"))
                .expect("json");
        assert_eq!(manifest["version"], 2);
        assert_eq!(manifest["rows"]["t"], 1);
        assert_eq!(
            manifest["sha256"].as_str().map(String::from),
            file_sha256(&copy).ok()
        );
        // The original is as it was.
        assert_eq!(rows_of(&dir.join(DB_FILE)), vec!["only-in-wal".to_string()]);
        drop(conn);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn no_copy_when_nothing_is_pending() {
        let dir = temp_dir("no-update");
        assert_eq!(backup_before_migration(&dir, M), Ok(None)); // first launch
        drop(rusqlite::Connection::open(dir.join(DB_FILE)).expect("open"));
        assert_eq!(backup_before_migration(&dir, M), Ok(None)); // empty file
        let conn = live_db_at(&dir, 3);
        assert_eq!(backup_before_migration(&dir, M), Ok(None));
        assert!(!dir.join("backups").exists());
        drop(conn);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_copy_that_cannot_be_made_is_an_error_and_changes_nothing() {
        let dir = temp_dir("pre-update-fail");
        let conn = live_db_at(&dir, 2);
        std::fs::write(dir.join("backups"), b"a file, not a folder").expect("block");
        assert!(backup_before_migration(&dir, M).is_err());
        assert_eq!(migration_state(&conn, M).expect("state"), (2, true));
        assert_eq!(rows_of(&dir.join(DB_FILE)), vec!["only-in-wal".to_string()]);
        drop(conn);
        // Nor when the DB can't be read.
        let _ = std::fs::remove_file(dir.join("backups"));
        std::fs::write(dir.join(DB_FILE), vec![0xABu8; 4096]).expect("break");
        assert!(backup_before_migration(&dir, M).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn content_check_tells_a_changed_value_from_a_faithful_copy() {
        let a = rusqlite::Connection::open_in_memory().expect("open");
        a.execute_batch("CREATE TABLE t (v); INSERT INTO t VALUES ('x'), (1), (NULL);")
            .expect("a");
        let content = |c: &rusqlite::Connection| db_content(c).expect("content");
        let before = content(&a);
        assert_eq!(before, content(&a));
        a.execute("UPDATE t SET v = '1' WHERE v = 1", [])
            .expect("type change");
        assert_ne!(before, content(&a));
    }

    #[test]
    fn only_the_newest_copies_of_the_same_update_are_kept() {
        let dir = temp_dir("prune");
        let conn = live_db_at(&dir, 2);
        std::fs::create_dir_all(dir.join("backups")).expect("mkdir");
        let other = dir.join("backups").join("pre-v2-from-v1-2026-01-01-1.db");
        std::fs::write(&other, b"x").expect("other");
        for _ in 0..KEEP_PRE_UPDATE + 2 {
            backup_before_migration(&dir, M).expect("backup");
            std::thread::sleep(std::time::Duration::from_millis(3));
        }
        let left = std::fs::read_dir(dir.join("backups")).expect("dir").count();
        assert_eq!(left, KEEP_PRE_UPDATE * 2 + 1); // each with its .json, plus the other
        assert!(other.exists());
        drop(conn);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_first_start_finds_the_db_already_created_and_empty() {
        let base = std::env::temp_dir().join(format!("fs-empty-db-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        create_empty_db(&base).unwrap();
        let db = base.join(DB_FILE);
        assert!(std::fs::metadata(&db).unwrap().len() > 0);
        let conn = rusqlite::Connection::open(&db).unwrap();
        let mode: String = conn
            .query_row("PRAGMA journal_mode", [], |r| r.get(0))
            .unwrap();
        assert_eq!(mode, "wal");
        // Closed before its first migration: nothing to copy, nothing newer.
        assert_eq!(backup_before_migration(&base, &[(1, "a")]).unwrap(), None);
        assert!(!from_newer_app(&base, &[(1, "a")]).unwrap());
        // An existing DB is left alone.
        conn.execute_batch("CREATE TABLE t (x); INSERT INTO t VALUES (7);")
            .unwrap();
        create_empty_db(&base).unwrap();
        let x: i64 = conn.query_row("SELECT x FROM t", [], |r| r.get(0)).unwrap();
        assert_eq!(x, 7);
        drop(conn);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn going_back_and_forward_again_keeps_what_was_created_later() {
        let dir = temp_dir("back-forward");
        let live = dir.join(DB_FILE);
        drop(live_db_at(&dir, 2));
        let old = backup_before_migration(&dir, M)
            .expect("backup")
            .expect("copy");
        let add = |v: &str| {
            let c = rusqlite::Connection::open(&live).expect("open");
            c.execute("INSERT INTO t VALUES (?1)", [v]).expect("insert");
        };
        add("later");
        let newer = verified_backup(&dir, "before-restore-v3-", 3).expect("newer");
        stage_restore(&dir, &old, M).expect("stage old");
        assert!(apply_pending_restore(&dir, M).expect("apply old"));
        assert_eq!(rows_of(&live), vec!["only-in-wal".to_string()]);
        add("while on the old one");
        stage_restore(&dir, &newer, M).expect("stage newer");
        assert!(apply_pending_restore(&dir, M).expect("apply newer"));
        assert_eq!(
            rows_of(&live),
            vec!["only-in-wal".to_string(), "later".to_string()]
        );
        // Both safety copies are still there: the second didn't replace the first.
        assert_eq!(rows_of(&dir.join(PRE_RESTORE_FILE)).len(), 2);
        let first = std::fs::read_dir(dir.join("backups"))
            .expect("dir")
            .flatten()
            .map(|e| e.path())
            .find(|p| p.to_string_lossy().contains("older-pre-restore-"))
            .expect("kept");
        assert_eq!(
            rows_of(&first),
            vec!["only-in-wal".to_string(), "later".to_string()]
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn stage_restore(
        app_data: &std::path::Path,
        source: &std::path::Path,
        migrations: &[(i64, &str)],
    ) -> Result<u64, String> {
        stage_restore_after(app_data, source, migrations, || Ok(()))
    }

    #[test]
    fn a_restore_is_not_pending_until_the_current_data_has_its_copy() {
        let dir = temp_dir("restore-order");
        drop(live_db_at(&dir, 2));
        let copy = backup_before_migration(&dir, M)
            .expect("backup")
            .expect("copy");
        let pending = dir.join(PENDING_RESTORE_FILE);
        // Cut or failed while copying the current data: nothing to restore next time.
        let failed = stage_restore_after(&dir, &copy, M, || {
            assert!(!pending.exists());
            Err("disk full".to_string())
        });
        assert_eq!(failed, Err("disk full".to_string()));
        assert!(!pending.exists());
        assert!(!dir.join(format!("{PENDING_RESTORE_FILE}.tmp")).exists());
        stage_restore_after(&dir, &copy, M, || {
            copy_before(&dir, "before-restore-v").map(|_| ())
        })
        .expect("stage");
        assert!(pending.exists());
        let kept = files_starting(&dir.join("backups"), "before-restore-v2-");
        assert_eq!(kept.len(), 2); // the copy and its manifest
        assert_eq!(copy_version(&kept[0]), Some(2));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_matches_are_kept_in_a_copy_before_downloading_them_again() {
        let dir = temp_dir("before-resync");
        drop(live_db_at(&dir, 2));
        copy_before(&dir, BEFORE_RESYNC_PREFIX).expect("copy");
        let kept = files_starting(&dir.join("backups"), "before-resync-v2-");
        assert_eq!(kept.len(), 2); // the copy and its manifest
        assert_eq!(rows_of(&kept[0]), rows_of(&dir.join(DB_FILE)));
        // The PC's clock went back: the new copy looks the oldest, and stays.
        for n in 1..=KEEP_PRE_UPDATE {
            let later = dir.join(format!("backups/before-resync-v2-2099-01-0{n}-1.db"));
            std::fs::write(later, b"x").expect("later copy");
        }
        std::fs::remove_file(&kept[0]).expect("clean");
        copy_before_resync(&dir, M).expect("copy");
        let left = files_starting(&dir.join("backups"), "before-resync-v2-");
        let dbs = |year: &str| {
            let is = |p: &&std::path::PathBuf| {
                let n = p.to_string_lossy();
                n.ends_with(".db") && n.contains(year)
            };
            left.iter().filter(is).count()
        };
        assert_eq!(
            (dbs("v2-2099"), dbs("")),
            (KEEP_PRE_UPDATE - 1, KEEP_PRE_UPDATE)
        );
        // A copy that could not be restored doesn't count, and is not left there.
        let conn = rusqlite::Connection::open(dir.join(DB_FILE)).expect("open");
        conn.execute_batch("CREATE VIEW odd AS SELECT 1;")
            .expect("view");
        drop(conn);
        assert!(copy_before_resync(&dir, M).is_err());
        assert_eq!(
            files_starting(&dir.join("backups"), "before-resync-v2-").len(),
            left.len()
        );
        std::fs::remove_file(dir.join(DB_FILE)).expect("no DB");
        assert!(copy_before_resync(&dir, M).is_err());
        drop(live_db_at(&dir, 2));
        // No place for the copy: it says so, and nothing may be deleted.
        std::fs::remove_dir_all(dir.join("backups")).expect("clean");
        std::fs::write(dir.join("backups"), b"x").expect("block");
        assert!(copy_before(&dir, BEFORE_RESYNC_PREFIX).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_verified_copy_whose_manifest_is_broken_is_not_restored() {
        let dir = temp_dir("broken-manifest");
        drop(live_db_at(&dir, 2));
        let copy = backup_before_migration(&dir, M)
            .expect("backup")
            .expect("copy");
        for broken in ["", "{", "{}", r#"{"sha256": null}"#] {
            std::fs::write(manifest_path(&copy), broken).expect("break it");
            assert_eq!(stage_restore(&dir, &copy, M), Err(DAMAGED.to_string()));
        }
        // A file of the player's own never had one.
        std::fs::remove_file(manifest_path(&copy)).expect("remove");
        stage_restore(&dir, &copy, M).expect("stage");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_disk_that_fails_to_read_is_not_a_damaged_db() {
        let failure = |code| rusqlite::Error::SqliteFailure(rusqlite::ffi::Error::new(code), None);
        assert!(cannot_tell(&failure(rusqlite::ffi::SQLITE_IOERR_READ)));
        assert!(!cannot_tell(&failure(rusqlite::ffi::SQLITE_CORRUPT)));
    }

    #[test]
    #[cfg(windows)]
    fn a_second_window_waits_until_the_first_has_updated_the_db() {
        let dir = temp_dir("two-windows");
        *STARTING.lock().expect("lock") = Some(only_one_at_a_time(&dir).expect("first"));
        let (told, second) = std::sync::mpsc::channel();
        let there = dir.clone();
        let waiting = std::thread::spawn(move || {
            let _mine = only_one_at_a_time(&there).expect("second");
            told.send(()).expect("told");
        });
        let wait = std::time::Duration::from_millis(400);
        assert!(second.recv_timeout(wait).is_err());
        start_is_over();
        waiting.join().expect("second window");
        assert!(second.try_recv().is_ok());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_verified_copy_that_changed_is_not_restored() {
        let dir = temp_dir("tampered");
        drop(live_db_at(&dir, 2));
        let copy = backup_before_migration(&dir, M)
            .expect("backup")
            .expect("copy");
        rusqlite::Connection::open(&copy)
            .expect("open")
            .execute("INSERT INTO t VALUES ('changed')", [])
            .expect("insert");
        assert_eq!(stage_restore(&dir, &copy, M), Err(DAMAGED.to_string()));
        assert!(!dir.join(PENDING_RESTORE_FILE).exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn restore_is_staged_then_swapped_in_without_the_old_wal() {
        let dir = temp_dir("restore");
        let live = dir.join(DB_FILE);
        db_with_row(&live, "old");
        let wal = dir.join(format!("{DB_FILE}-wal"));
        let shm = dir.join(format!("{DB_FILE}-shm"));
        let backup = dir.join("picked-backup.db");
        db_with_row(&backup, "restored");
        rusqlite::Connection::open(&backup)
            .and_then(|c| {
                c.execute_batch("CREATE TABLE _sqlx_migrations (version, success, checksum BLOB)")?;
                c.execute(
                    "INSERT INTO _sqlx_migrations VALUES (1, 1, ?1)",
                    [sha384("")],
                )
            })
            .expect("version");

        // Staging must leave the live DB alone (connections are still open).
        stage_restore(&dir, &backup, M).expect("stage");
        assert_eq!(rows_of(&live), vec!["old".to_string()]);
        assert!(dir.join(PENDING_RESTORE_FILE).exists());

        // Leftover sidecars of the old DB at the next boot.
        std::fs::write(&wal, b"stale").expect("wal");
        std::fs::write(&shm, b"stale").expect("shm");
        assert!(apply_pending_restore(&dir, M).expect("apply"));
        assert!(!wal.exists());
        assert!(!shm.exists());
        assert!(!dir.join(PENDING_RESTORE_FILE).exists());
        assert_eq!(rows_of(&live), vec!["restored".to_string()]);
        assert_eq!(
            rows_of(&dir.join(PRE_RESTORE_FILE)),
            vec!["old".to_string()]
        );
        // Nothing staged: no-op.
        assert!(!apply_pending_restore(&dir, M).expect("apply again"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn broken_restore_file_never_replaces_the_live_db() {
        let dir = temp_dir("restore-bad");
        let live = dir.join(DB_FILE);
        db_with_row(&live, "old");
        // Valid magic header, garbage after it (e.g. a truncated copy).
        let mut bad = b"SQLite format 3\0".to_vec();
        bad.extend_from_slice(&[0xAB; 4096]);
        let picked = dir.join("picked-bad.db");
        std::fs::write(&picked, &bad).expect("write bad");

        // Rejected at staging time: nothing is left pending.
        assert!(stage_restore(&dir, &picked, M).is_err());
        assert!(!dir.join(PENDING_RESTORE_FILE).exists());

        // Even if a broken file ends up staged, boot keeps the live DB.
        std::fs::write(dir.join(PENDING_RESTORE_FILE), &bad).expect("write pending");
        assert!(apply_pending_restore(&dir, M).is_err());
        assert!(!dir.join(PENDING_RESTORE_FILE).exists());
        assert_eq!(rows_of(&live), vec!["old".to_string()]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn failed_snapshot_keeps_the_previous_backup_file() {
        let dir = temp_dir("snapshot-fail");
        let source = dir.join("not-a-db.db");
        std::fs::write(&source, vec![0xABu8; 4096]).expect("write source");
        let target = dir.join("backup.db");
        std::fs::write(&target, b"old backup").expect("seed target");
        assert!(snapshot_db(&source, &target).is_err());
        assert_eq!(std::fs::read(&target).expect("read"), b"old backup");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A copy made by hand while the app had the DB open: the .db and its -wal,
    /// in a folder of their own. Three commits after the tables were made; with
    /// `restarted`, the first is already in the .db and the -wal began again,
    /// so frames from before are left at its end.
    fn picked_with_wal(restarted: bool) -> std::path::PathBuf {
        let from = temp_dir("wal-from");
        let conn = live_db_at(&from, 2);
        let add = |v: &str| {
            conn.execute("INSERT INTO t VALUES (?1)", [v]).expect("add");
        };
        add("second");
        if restarted {
            conn.query_row("PRAGMA wal_checkpoint(RESTART)", [], |_| Ok(()))
                .expect("restart");
        }
        add("third");
        let to = temp_dir("wal-picked");
        for ext in ["", "-wal"] {
            std::fs::copy(
                from.join(format!("{DB_FILE}{ext}")),
                to.join(format!("copy.db{ext}")),
            )
            .expect("copy");
        }
        drop(conn);
        let _ = std::fs::remove_dir_all(&from);
        to.join("copy.db")
    }

    fn wal_of(db: &std::path::Path) -> std::path::PathBuf {
        db.with_file_name("copy.db-wal")
    }

    #[test]
    fn restoring_a_db_brings_what_is_still_in_its_wal() {
        for restarted in [true, false] {
            let dir = temp_dir("wal-restore");
            drop(live_db_at(&dir, 2));
            let picked = picked_with_wal(restarted);
            let before = [&picked, &wal_of(&picked)].map(|f| file_sha256(f).expect("hash"));
            // One left by a copy cut short must not get into this one.
            std::fs::write(dir.join(format!("{PENDING_RESTORE_FILE}.tmp-wal")), b"old")
                .expect("leftover");

            let bytes = stage_restore(&dir, &picked, M).expect("stage");
            let pending = dir.join(PENDING_RESTORE_FILE);
            assert_eq!(bytes, std::fs::metadata(&pending).expect("size").len());
            // The player's files are only read.
            let after = [&picked, &wal_of(&picked)].map(|f| file_sha256(f).expect("hash"));
            assert_eq!(before, after);
            assert_eq!(
                std::fs::read_dir(picked.parent().expect("dir"))
                    .expect("dir")
                    .count(),
                2
            );
            assert!(apply_pending_restore(&dir, M).expect("apply"));
            assert_eq!(
                rows_of(&dir.join(DB_FILE)),
                ["only-in-wal", "second", "third"]
            );
            assert!(!std::fs::read_dir(&dir)
                .expect("dir")
                .flatten()
                .any(|e| e.file_name().to_string_lossy().contains("pending-restore")));
            let _ = std::fs::remove_dir_all(&dir);
            let _ = std::fs::remove_dir_all(picked.parent().expect("dir"));
        }
    }

    #[test]
    fn a_wal_that_would_lose_rows_is_refused() {
        let dir = temp_dir("wal-refused");
        drop(live_db_at(&dir, 2));
        const PAGE: usize = 24 + 4096;
        type Break = (&'static str, fn(&mut Vec<u8>));
        let breaks: [Break; 8] = [
            ("cut inside the last commit", |w| w.truncate(w.len() - 100)),
            ("header alone cut", |w| w.truncate(20)),
            ("not a -wal", |w| w.fill(0xAB)),
            ("damaged header", |w| w[17] ^= 1),
            ("damaged first commit", |w| w[32 + 200] ^= 1),
            ("damaged last commit", |w| {
                let n = w.len();
                w[n - 5] ^= 1;
            }),
            ("last commit never written", |w| {
                let n = w.len();
                w[n - PAGE..].fill(0);
            }),
            ("commit mark missing", |w| {
                let n = w.len();
                w[n - PAGE + 4..n - PAGE + 8].fill(0);
            }),
        ];
        for (what, change) in breaks {
            let picked = picked_with_wal(false);
            let mut wal = std::fs::read(wal_of(&picked)).expect("read");
            assert_eq!((wal.len() - 32) % PAGE, 0);
            change(&mut wal);
            std::fs::write(wal_of(&picked), wal).expect("write");
            assert_eq!(
                stage_restore(&dir, &picked, M),
                Err("db:wal".to_string()),
                "{what}"
            );
            // Nothing staged, nothing left over, current data as it was.
            assert_eq!(std::fs::read_dir(&dir).expect("dir").count(), 1, "{what}");
            assert_eq!(rows_of(&dir.join(DB_FILE)), ["only-in-wal"]);
            let _ = std::fs::remove_dir_all(picked.parent().expect("dir"));
        }
        // The -wal of another DB.
        let picked = picked_with_wal(false);
        let other = temp_dir("wal-other");
        let conn = rusqlite::Connection::open(other.join("o.db")).expect("open");
        let _ = conn.pragma_update(None, "journal_mode", "WAL");
        conn.execute_batch("CREATE TABLE a (x); CREATE INDEX i ON a(x); INSERT INTO a VALUES (1);")
            .expect("other");
        std::fs::copy(other.join("o.db-wal"), wal_of(&picked)).expect("swap");
        drop(conn);
        assert!(stage_restore(&dir, &picked, M).is_err());
        assert_eq!(std::fs::read_dir(&dir).expect("dir").count(), 1);
        for d in [&dir, &other, picked.parent().expect("dir")] {
            let _ = std::fs::remove_dir_all(d);
        }
    }

    #[test]
    fn a_db_with_a_half_done_write_is_refused() {
        let dir = temp_dir("journal");
        drop(live_db_at(&dir, 2));
        let copy = backup_before_migration(&dir, M).expect("ok").expect("copy");
        let journal = sidecar(&copy, "-journal");
        std::fs::write(&journal, b"\xd9\xd5\x05\xf9\x20\xa1\x63\xd7rest").expect("journal");
        assert_eq!(stage_restore(&dir, &copy, M), Err("db:wal".to_string()));
        // What a finished write may leave behind.
        std::fs::write(&journal, [0; 32]).expect("journal");
        stage_restore(&dir, &copy, M).expect("stage");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_db_set_aside_keeps_a_wal_that_could_not_be_folded_in() {
        let dir = temp_dir("aside");
        drop(live_db_at(&dir, 2));
        let copy = backup_before_migration(&dir, M).expect("ok").expect("copy");
        stage_restore(&dir, &copy, M).expect("stage");
        // The current DB has three rows in its -wal and can't be written to.
        let (live, aside) = (dir.join(DB_FILE), dir.join(PRE_RESTORE_FILE));
        let from = picked_with_wal(false);
        std::fs::copy(&from, &live).expect("db");
        std::fs::copy(wal_of(&from), sidecar(&live, "-wal")).expect("wal");
        let read_only = |path: &std::path::Path, on: bool| {
            let mut p = std::fs::metadata(path).expect("meta").permissions();
            p.set_readonly(on);
            std::fs::set_permissions(path, p).expect("set");
        };
        read_only(&live, true);
        assert!(apply_pending_restore(&dir, M).expect("apply"));
        assert_eq!(rows_of(&live), ["only-in-wal"]);
        read_only(&aside, false);
        assert_eq!(rows_of(&aside), ["only-in-wal", "second", "third"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A folder whose DB is broken, with a healthy copy of each given day.
    fn damaged(tag: &str, days: &[&str]) -> std::path::PathBuf {
        let dir = temp_dir(tag);
        std::fs::create_dir_all(dir.join("backups")).expect("backups");
        for day in days {
            db_with_row(&dir.join(format!("backups/auto-{day}.db")), day);
        }
        std::fs::write(dir.join(DB_FILE), [0xAB; 4096]).expect("db");
        std::fs::write(dir.join(format!("{DB_FILE}-wal")), b"last changes").expect("wal");
        dir
    }

    fn files_starting(dir: &std::path::Path, prefix: &str) -> Vec<std::path::PathBuf> {
        let mut found: Vec<_> = std::fs::read_dir(dir)
            .expect("dir")
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().starts_with(prefix))
            .map(|e| e.path())
            .collect();
        found.sort();
        found
    }

    #[test]
    fn a_damaged_db_is_kept_whole_and_told_until_the_player_closes_it() {
        let dir = damaged("damaged", &["2026-12-21", "2026-12-22"]);
        assert_eq!(recovery_status(&dir).unwrap()["pending"], false);
        preboot_db_integrity_check_and_quarantine(&dir, M).expect("check");
        // The file and what was still in its -wal, byte by byte.
        let kept = files_starting(&dir, "corrupt-");
        assert_eq!(kept.len(), 2);
        assert_eq!(std::fs::read(&kept[0]).unwrap(), [0xAB; 4096]);
        assert_eq!(std::fs::read(&kept[1]).unwrap(), b"last changes");
        assert_eq!(kept[1], sidecar(&kept[0], "-wal"));
        assert!(files_starting(&dir, DB_FILE).is_empty());
        // Asking does not use it up, nor does another start.
        create_empty_db(&dir).expect("empty");
        for _ in 0..3 {
            let status = recovery_status(&dir).unwrap();
            assert_eq!(status["pending"], true);
            assert_eq!(status["damaged"].as_array().unwrap().len(), 1);
            assert_eq!(status["damaged"][0]["sizeBytes"], 4096);
            preboot_db_integrity_check_and_quarantine(&dir, M).expect("check");
        }
        // Closed: the notice goes, the files stay.
        std::fs::remove_file(dir.join(RECOVERY_MARKER)).expect("close");
        let status = recovery_status(&dir).unwrap();
        assert_eq!(status["pending"], false);
        assert_eq!(status["damaged"].as_array().unwrap().len(), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_last_healthy_daily_copy_leaves_the_rotation() {
        let dir = damaged("last-copy", &["2026-12-20", "2026-12-21"]);
        // The newest one is broken too.
        std::fs::write(dir.join("backups/auto-2026-12-22.db"), [0xAB; 4096]).expect("bad");
        preboot_db_integrity_check_and_quarantine(&dir, M).expect("check");
        let backups = dir.join("backups");
        let kept = files_starting(&backups, BEFORE_DAMAGE_PREFIX);
        assert_eq!(kept.len(), 2); // with its manifest
        assert_eq!(rows_of(&kept[0]), ["2026-12-21"]);
        assert_eq!(files_starting(&backups, "auto-").len(), 2);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn restoring_a_copy_ends_the_notice_and_a_healthy_db_never_starts_one() {
        let dir = temp_dir("recovered");
        drop(live_db_at(&dir, 2));
        let copy = backup_before_migration(&dir, M).expect("ok").expect("copy");
        preboot_db_integrity_check_and_quarantine(&dir, M).expect("check");
        assert_eq!(recovery_status(&dir).unwrap()["pending"], false);
        assert!(files_starting(&dir, "corrupt-").is_empty());
        std::fs::write(dir.join(DB_FILE), [0xAB; 4096]).expect("break");
        preboot_db_integrity_check_and_quarantine(&dir, M).expect("check");
        create_empty_db(&dir).expect("empty");
        stage_restore(&dir, &copy, M).expect("stage");
        // Chosen but not applied yet: the app is still on the empty one.
        assert_eq!(recovery_status(&dir).unwrap()["pending"], true);
        preboot_db_integrity_check_and_quarantine(&dir, M).expect("check");
        let status = recovery_status(&dir).unwrap();
        assert_eq!(status["pending"], false);
        assert_eq!(status["damaged"].as_array().unwrap().len(), 1);
        assert_eq!(rows_of(&dir.join(DB_FILE)), ["only-in-wal"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Every file under `dir` with its bytes. Without `-shm`: an index that SQLite
    /// makes again whenever it opens the DB.
    fn all_files(dir: &std::path::Path) -> std::collections::BTreeMap<String, Vec<u8>> {
        let mut found = std::collections::BTreeMap::new();
        let mut folders = vec![dir.to_path_buf()];
        while let Some(folder) = folders.pop() {
            for entry in std::fs::read_dir(folder).expect("dir").flatten() {
                let path = entry.path();
                if path.is_dir() {
                    folders.push(path);
                } else if !path.to_string_lossy().ends_with("-shm") {
                    let name = path.strip_prefix(dir).expect("inside").to_string_lossy();
                    found.insert(name.into_owned(), std::fs::read(&path).expect("read"));
                }
            }
        }
        found
    }

    /// Another program with the file open: it can be read and written, but not
    /// moved or deleted (an antivirus, a sync tool, another window).
    #[cfg(windows)]
    fn held(path: &std::path::Path) -> std::fs::File {
        use std::os::windows::fs::OpenOptionsExt;
        std::fs::OpenOptions::new()
            .read(true)
            .share_mode(3)
            .open(path)
            .expect("hold")
    }

    /// The damaged DB and its -wal are together under one name, byte by byte,
    /// the last healthy copy is out of the rotation, and the notice is pending.
    fn assert_secured(dir: &std::path::Path, wal: &[u8], healthy: &[u8]) {
        let kept = files_starting(dir, "corrupt-");
        assert_eq!(kept.len(), 2, "{kept:?}");
        assert_eq!(std::fs::read(&kept[0]).unwrap(), [0xAB; 4096]);
        assert_eq!(kept[1], sidecar(&kept[0], "-wal"));
        assert_eq!(std::fs::read(&kept[1]).unwrap(), wal);
        assert!(files_starting(dir, DB_FILE).is_empty());
        let copies = files_starting(&dir.join("backups"), BEFORE_DAMAGE_PREFIX);
        assert_eq!(copies.len(), 2, "{copies:?}"); // with its manifest
        assert_eq!(std::fs::read(&copies[0]).unwrap(), healthy);
        assert_eq!(recovery_status(dir).unwrap()["pending"], true);
    }

    /// Whatever step fails, the start is an error, nothing on disk changes, not
    /// even after insisting, and it all works once the cause is gone.
    #[cfg(windows)]
    #[test]
    fn a_damaged_db_that_cannot_be_secured_stops_the_app_with_nothing_moved() {
        type Block = fn(&std::path::Path) -> Vec<std::fs::File>;
        let causes: [(&str, Block); 5] = [
            ("db", |d| vec![held(&d.join(DB_FILE))]),
            ("wal", |d| vec![held(&d.join(format!("{DB_FILE}-wal")))]),
            ("copy", |d| {
                vec![held(&d.join("backups/auto-2026-12-22.db"))]
            }),
            ("marker", |d| {
                // Its name is taken by something that can't be replaced.
                std::fs::create_dir(d.join(RECOVERY_MARKER)).expect("dir");
                vec![]
            }),
            ("old marker", |d| {
                std::fs::write(d.join(RECOVERY_MARKER), b"{\"epoch\":1}").expect("marker");
                vec![held(&d.join(RECOVERY_MARKER))]
            }),
        ];
        let mut wrong = vec![];
        for (cause, block) in causes {
            let dir = damaged("secure", &["2026-12-21", "2026-12-22"]);
            let healthy = std::fs::read(dir.join("backups/auto-2026-12-22.db")).unwrap();
            let holding = block(&dir);
            let before = all_files(&dir);
            for _ in 0..2 {
                let result = preboot_db_integrity_check_and_quarantine(&dir, M);
                if result.is_ok() {
                    wrong.push(format!("{cause}: went on"));
                }
                if before != all_files(&dir) {
                    wrong.push(format!("{cause}: files changed"));
                }
            }
            drop(holding);
            if !wrong.is_empty() {
                continue;
            }
            let _ = std::fs::remove_dir(dir.join(RECOVERY_MARKER));
            preboot_db_integrity_check_and_quarantine(&dir, M).expect(cause);
            assert_secured(&dir, b"last changes", &healthy);
            let _ = std::fs::remove_dir_all(&dir);
        }
        assert!(wrong.is_empty(), "{wrong:?}");
    }

    #[test]
    fn a_damaged_db_never_replaces_a_file_set_aside_before() {
        let dir = damaged("taken", &["2026-12-21"]);
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_secs();
        for s in now..now + 20 {
            let name = match s % 3 {
                0 => format!("corrupt-{s}.db"),
                1 => format!("corrupt-{s}.db-wal"),
                _ => format!("backups/{BEFORE_DAMAGE_PREFIX}{s}.db"),
            };
            std::fs::write(dir.join(name), format!("earlier {s}")).expect("earlier");
        }
        let earlier = all_files(&dir);
        preboot_db_integrity_check_and_quarantine(&dir, M).expect("check");
        let after = all_files(&dir);
        for (name, bytes) in earlier.iter().filter(|(_, b)| b.starts_with(b"earlier")) {
            assert_eq!(after.get(name), Some(bytes), "{name}");
        }
        let with = |b: &[u8]| after.values().filter(|v| v.as_slice() == b).count();
        assert_eq!((with(&[0xAB; 4096]), with(b"last changes")), (1, 1));
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The PC went off with the DB already moved and its -wal not yet.
    #[test]
    fn a_move_cut_halfway_is_finished_on_the_next_start() {
        let dir = damaged("halfway", &["2026-12-21"]);
        let healthy = std::fs::read(dir.join("backups/auto-2026-12-21.db")).unwrap();
        preboot_db_integrity_check_and_quarantine(&dir, M).expect("check");
        let kept = files_starting(&dir, "corrupt-");
        std::fs::rename(&kept[1], dir.join(format!("{DB_FILE}-wal"))).expect("back");
        preboot_db_integrity_check_and_quarantine(&dir, M).expect("again");
        assert_eq!(files_starting(&dir, "corrupt-"), kept);
        assert_secured(&dir, b"last changes", &healthy);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// SQLite deletes the -wal of a DB that is missing or has no bytes.
    #[test]
    fn a_wal_left_without_its_db_is_kept_and_told() {
        for empty_file in [true, false] {
            let dir = damaged("alone", &["2026-12-21"]);
            if empty_file {
                std::fs::write(dir.join(DB_FILE), b"").expect("empty");
            } else {
                std::fs::remove_file(dir.join(DB_FILE)).expect("remove");
            }
            preboot_db_integrity_check_and_quarantine(&dir, M).expect("check");
            create_empty_db(&dir).expect("empty");
            let wals: Vec<_> = all_files(&dir)
                .into_iter()
                .filter(|(name, _)| name.starts_with("corrupt-") && name.ends_with("-wal"))
                .collect();
            assert_eq!(wals.len(), 1, "empty file: {empty_file}");
            assert_eq!(wals[0].1, b"last changes");
            let status = recovery_status(&dir).unwrap();
            assert_eq!(status["pending"], true);
            assert_eq!(status["damaged"].as_array().unwrap().len(), 1);
            assert_eq!(
                files_starting(&dir.join("backups"), BEFORE_DAMAGE_PREFIX).len(),
                2
            );
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[test]
    fn a_db_in_use_is_not_taken_for_a_damaged_one() {
        let dir = temp_dir("busy");
        drop(live_db_at(&dir, 3));
        let other = rusqlite::Connection::open(dir.join(DB_FILE)).expect("open");
        other
            .execute_batch("PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE;")
            .expect("lock");
        assert!(preboot_db_integrity_check_and_quarantine(&dir, M).is_err());
        drop(other);
        assert!(files_starting(&dir, "corrupt-").is_empty());
        assert!(!dir.join(RECOVERY_MARKER).exists());
        preboot_db_integrity_check_and_quarantine(&dir, M).expect("free again");
        assert_eq!(rows_of(&dir.join(DB_FILE)), ["only-in-wal"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The same for the DB that a chosen copy is about to replace.
    #[cfg(windows)]
    #[test]
    fn a_restore_that_cannot_move_the_wal_stops_and_is_applied_later() {
        let good = temp_dir("restore-good");
        drop(live_db_at(&good, 2));
        let dir = damaged("restore-held", &["2026-12-21"]);
        stage_restore(&dir, &good.join(DB_FILE), M).expect("stage");
        // The staged file gets this PC's settings; nothing else changes.
        let others = |dir: &std::path::Path| {
            let mut files = all_files(dir);
            assert!(files.remove(PENDING_RESTORE_FILE).is_some());
            files
        };
        let before = others(&dir);
        let holding = held(&dir.join(format!("{DB_FILE}-wal")));
        for _ in 0..2 {
            assert!(preboot_db_integrity_check_and_quarantine(&dir, M).is_err());
            assert_eq!(before, others(&dir));
        }
        drop(holding);
        preboot_db_integrity_check_and_quarantine(&dir, M).expect("applied");
        assert_eq!(rows_of(&dir.join(DB_FILE)), ["only-in-wal"]);
        let aside = dir.join(PRE_RESTORE_FILE);
        assert_eq!(std::fs::read(&aside).unwrap(), [0xAB; 4096]);
        let wal = std::fs::read(sidecar(&aside, "-wal")).unwrap();
        assert_eq!(wal, b"last changes");
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&good);
    }

    /// Cut halfway too: the DB is already the safety copy, its -wal is not.
    #[test]
    fn a_restore_cut_halfway_keeps_the_wal_of_the_db_it_replaces() {
        let good = temp_dir("restore-good2");
        drop(live_db_at(&good, 2));
        let dir = damaged("restore-cut", &[]);
        stage_restore(&dir, &good.join(DB_FILE), M).expect("stage");
        let aside = dir.join(PRE_RESTORE_FILE);
        std::fs::rename(dir.join(DB_FILE), &aside).expect("cut");
        preboot_db_integrity_check_and_quarantine(&dir, M).expect("applied");
        assert_eq!(rows_of(&dir.join(DB_FILE)), ["only-in-wal"]);
        assert_eq!(std::fs::read(&aside).unwrap(), [0xAB; 4096]);
        let wal = std::fs::read(sidecar(&aside, "-wal")).unwrap();
        assert_eq!(wal, b"last changes");
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&good);
    }

    #[test]
    fn an_empty_wal_is_nothing_pending() {
        let dir = temp_dir("wal-empty");
        drop(live_db_at(&dir, 2));
        let copy = backup_before_migration(&dir, M).expect("ok").expect("copy");
        std::fs::write(sidecar(&copy, "-wal"), b"").expect("empty");
        stage_restore(&dir, &copy, M).expect("stage");
        assert_eq!(rows_of(&dir.join(PENDING_RESTORE_FILE)), ["only-in-wal"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_db_in_use_is_copied_whole_or_refused() {
        let dir = temp_dir("wal-busy");
        let from = temp_dir("wal-busy-from");
        let conn = live_db_at(&from, 2);
        let stop = std::sync::atomic::AtomicBool::new(false);
        std::thread::scope(|s| {
            s.spawn(|| {
                let conn = conn;
                let mut n = 0;
                while !stop.load(std::sync::atomic::Ordering::Relaxed) {
                    n += 1;
                    let _ = conn.execute("INSERT INTO t VALUES (?1)", [n.to_string()]);
                    if n % 7 == 0 {
                        let _ = conn.query_row("PRAGMA wal_checkpoint(RESTART)", [], |_| Ok(()));
                    }
                    std::thread::sleep(std::time::Duration::from_millis(n % 5 * 4));
                }
            });
            let mut whole = 0;
            for _ in 0..60 {
                match stage_restore(&dir, &from.join(DB_FILE), M) {
                    Ok(_) => {
                        whole += 1;
                        let rows = rows_of(&dir.join(PENDING_RESTORE_FILE));
                        assert_eq!(rows[0], "only-in-wal");
                        for (i, v) in rows[1..].iter().enumerate() {
                            assert_eq!(v, &(i + 1).to_string());
                        }
                    }
                    Err(e) => assert_eq!(e, "db:wal"),
                }
            }
            stop.store(true, std::sync::atomic::Ordering::Relaxed);
            println!("whole {whole} of 60");
        });
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&from);
    }

    #[test]
    fn validate_db_path_accepts_absolute_local_paths() {
        // `is_absolute()` is platform-dependent (a C:\ path is absolute on
        // Windows but relative on Linux, and vice-versa), so assert each
        // platform's own native-dialog shape — the prod target is Windows.
        #[cfg(windows)]
        {
            assert!(validate_db_path(r"C:\Users\me\Downloads\draftboard.db").is_ok());
            assert!(validate_db_path(r"C:\Users\me\backup.sqlite").is_ok());
        }
        #[cfg(unix)]
        {
            assert!(validate_db_path("/home/me/Downloads/draftboard.db").is_ok());
        }
    }

    #[test]
    fn validate_db_path_rejects_traversal_unc_and_relative() {
        // Parent-dir traversal.
        assert!(validate_db_path(r"C:\Users\me\..\..\Windows\System32\x.db").is_err());
        assert!(validate_db_path("/home/me/../../etc/passwd").is_err());
        // UNC / network exfil-write targets.
        assert!(validate_db_path(r"\\attacker\share\steal.db").is_err());
        assert!(validate_db_path("//attacker/share/steal.db").is_err());
        // Non-absolute (relative) paths.
        assert!(validate_db_path("backup.db").is_err());
        assert!(validate_db_path("./backup.db").is_err());
    }

    #[test]
    fn is_auto_backup_name_matches_only_rolling_snapshots() {
        assert!(is_auto_backup_name("auto-2026-06-14.db"));
        assert!(!is_auto_backup_name("manual-backup.db"));
        assert!(!is_auto_backup_name("auto-2026-06-14.sqlite"));
        assert!(!is_auto_backup_name("lol-draft-advisor.db"));
    }

    #[test]
    fn backup_expired_by_name_prunes_only_dates_before_cutoff() {
        // Anchor the cutoff at a known date, then probe the day on either side.
        let cutoff = ymd_to_epoch_secs("2026-06-10").expect("valid ymd");
        assert!(backup_expired_by_name("auto-2026-06-09.db", cutoff)); // older → prune
        assert!(!backup_expired_by_name("auto-2026-06-10.db", cutoff)); // == cutoff → keep (strict <)
        assert!(!backup_expired_by_name("auto-2026-06-11.db", cutoff)); // newer → keep
                                                                        // Unparseable / non-snapshot names are never pruned by this path.
        assert!(!backup_expired_by_name("auto-not-a-date.db", cutoff));
        assert!(!backup_expired_by_name("manual.db", cutoff));
    }

    /// A DB of an older version, with its keys not encrypted, damaged since:
    /// SQLite can't open it any more, but anyone can still read the keys, in the
    /// .db and in its -wal. Returns the bytes of both.
    #[cfg(windows)]
    fn damaged_with_keys(at: &std::path::Path) -> (Vec<u8>, Vec<u8>) {
        let from = temp_dir("damaged-keys");
        let conn = live_db_at(&from, 3);
        set_settings(&conn, BARE, Some("RGAPI-canario-riot"));
        conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()))
            .expect("checkpoint");
        conn.execute("UPDATE riot_config SET api_key = 'RGAPI-canario-newer'", [])
            .expect("newer");
        let mut db = std::fs::read(from.join(DB_FILE)).expect("db");
        db[..100].fill(0xAB);
        let wal = std::fs::read(from.join(format!("{DB_FILE}-wal"))).expect("wal");
        drop(conn);
        let _ = std::fs::remove_dir_all(&from);
        std::fs::write(at, &db).expect("write");
        std::fs::write(sidecar(at, "-wal"), &wal).expect("write");
        assert!(quick_look_fails(at));
        (db, wal)
    }

    #[cfg(windows)]
    fn quick_look_fails(at: &std::path::Path) -> bool {
        let before = std::fs::read(sidecar(at, "-wal")).expect("wal");
        let failed = !has_bare_keys(at);
        assert_eq!(std::fs::read(sidecar(at, "-wal")).expect("wal"), before);
        failed
    }

    /// What is inside a sealed file, as whoever recovers it gets it.
    #[cfg(windows)]
    fn opened(sealed: &std::path::Path) -> Vec<u8> {
        use base64::{engine::general_purpose::STANDARD as B64, Engine};
        let blob = std::fs::read_to_string(sealed).expect("sealed");
        let text = crate::dpapi::dpapi_unprotect(blob).expect("open");
        B64.decode(text).expect("base64")
    }

    #[cfg(windows)]
    #[test]
    fn a_damaged_safety_copy_is_not_archived_with_its_keys_in_sight() {
        let (dir, other) = (temp_dir("seal"), temp_dir("seal-from"));
        drop(live_db_at(&dir, 3));
        drop(live_db_at(&other, 3));
        let was = damaged_with_keys(&dir.join(PRE_RESTORE_FILE));
        let backups = dir.join("backups");
        // Staged by a version that did not look at it.
        std::fs::copy(other.join(DB_FILE), dir.join(PENDING_RESTORE_FILE)).expect("stage");
        assert_eq!(apply_pending_restore(&dir, M), Ok(true));
        assert!(!on_disk(&dir, "canario-") && !on_disk(&backups, "canario-"));
        // Nothing lost: both files come back byte by byte.
        let kept = files_starting(&backups, "older-pre-restore-");
        assert_eq!(kept.len(), 2, "{kept:?}");
        assert_eq!((opened(&kept[1]), opened(&kept[0])), was);
        assert_eq!(rows_of(&dir.join(DB_FILE)), ["only-in-wal"]);
        // The same when the copy is chosen in the app.
        let was = damaged_with_keys(&dir.join(PRE_RESTORE_FILE));
        stage_restore(&dir, &other.join(DB_FILE), M).expect("stage");
        assert!(!on_disk(&dir, "canario-") && !on_disk(&backups, "canario-"));
        let kept = files_starting(&backups, "older-pre-restore-");
        assert_eq!((opened(&kept[3]), opened(&kept[2])), was);
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&other);
    }

    #[cfg(windows)]
    #[test]
    fn a_damaged_safety_copy_that_cannot_be_encrypted_stays_and_nothing_is_restored() {
        let (dir, other) = (temp_dir("seal-no"), temp_dir("seal-no-from"));
        drop(live_db_at(&dir, 3));
        drop(live_db_at(&other, 3));
        damaged_with_keys(&dir.join(PRE_RESTORE_FILE));
        let before = all_files(&dir);
        std::fs::copy(other.join(DB_FILE), dir.join(PENDING_RESTORE_FILE)).expect("stage");
        let err = apply_pending_restore_with(&dir, M, |_| Err("no".into())).expect_err("not safe");
        assert!(err.starts_with(KEYS_NOT_SAFE) && !err.contains("canario"));
        let mut after = all_files(&dir);
        after.remove("restore-cancelled.json");
        assert!(before == after, "{:?}", after.keys());
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&other);
    }

    #[cfg(windows)]
    #[test]
    fn copies_kept_by_older_versions_lose_their_bare_keys_and_nothing_else() {
        let dir = temp_dir("kept");
        let backups = dir.join("backups");
        std::fs::create_dir_all(&backups).expect("backups");
        drop(live_db_at(&dir, 3));
        let damaged = damaged_with_keys(&dir.join("corrupt-5.db"));
        std::fs::write(dir.join("corrupt-7.db"), [0xAB; 4096]).expect("no keys");
        let archived = damaged_with_keys(&backups.join("older-pre-restore-1.db"));
        let aside = damaged_with_keys(&dir.join(PRE_RESTORE_FILE));
        // Healthy ones, one of them checked when it was made.
        let healthy = [
            backups.join("older-pre-restore-2.db"),
            backups.join("before-restore-v3-2026-12-01-1.db"),
        ];
        for db in &healthy {
            db_with_row(db, "row");
            let conn = rusqlite::Connection::open(db).expect("open");
            set_settings(&conn, BARE, Some("canario-riot"));
            conn.execute_batch("CREATE TABLE _sqlx_migrations (version BIGINT PRIMARY KEY, success BOOLEAN, checksum BLOB)")
                .expect("versions");
            for v in 1..=3 {
                conn.execute(
                    "INSERT INTO _sqlx_migrations VALUES (?1, 1, ?2)",
                    rusqlite::params![v, sha384("")],
                )
                .expect("version");
            }
        }
        let manifest =
            serde_json::json!({ "version": 3, "sha256": file_sha256(&healthy[1]).expect("hash") });
        std::fs::write(manifest_path(&healthy[1]), manifest.to_string()).expect("manifest");
        // A file of the player's own in that folder is not ours to change.
        std::fs::copy(&healthy[0], backups.join("mine.db")).expect("mine");
        let mine = std::fs::read(backups.join("mine.db")).expect("mine");

        // Windows can't: everything as it was. (SQLite leaves an empty -wal by the
        // live DB whenever it is looked at.)
        has_bare_keys(&dir.join(DB_FILE));
        let before = all_files(&dir);
        protect_kept_files(&dir, |_| Err("no".into()));
        assert!(before == all_files(&dir));

        protect_kept_files(&dir, crate::dpapi::dpapi_protect);
        assert_eq!(std::fs::read(backups.join("mine.db")).expect("mine"), mine);
        std::fs::remove_file(backups.join("mine.db")).expect("mine");
        assert!(!on_disk(&dir, "canario-") && !on_disk(&backups, "canario-"));
        assert_eq!(opened(&dir.join("corrupt-5.db.sealed")), damaged.0);
        assert_eq!(opened(&dir.join("corrupt-5.db-wal.sealed")), damaged.1);
        assert_eq!(
            opened(&backups.join("older-pre-restore-1.db.sealed")),
            archived.0
        );
        assert_eq!(
            opened(&backups.join("older-pre-restore-1.db-wal.sealed")),
            archived.1
        );
        assert_eq!(
            std::fs::read(dir.join("corrupt-7.db")).expect("kept"),
            [0xAB; 4096]
        );
        // -1, -1-wal, -2 and the last one, set aside until now, with its -wal.
        let older = files_starting(&backups, OLDER_PREFIX);
        assert_eq!(older.len(), 5, "{older:?}");
        let last: Vec<_> = older
            .iter()
            .filter(|f| {
                !f.to_string_lossy().contains("restore-1.")
                    && !f.to_string_lossy().contains("restore-2.")
            })
            .collect();
        assert_eq!((opened(last[1]), opened(last[0])), aside);
        for db in &healthy {
            assert!(settings_in(db).1.starts_with("dpapi:"));
            assert_eq!(rows_of(db), ["row"]);
        }
        // The player still sees both damaged files, and the checked copy still passes.
        let told = recovery_status(&dir).expect("status");
        assert_eq!(
            (
                &told["damaged"][0]["foundSecs"],
                &told["damaged"][0]["sealed"]
            ),
            (&serde_json::json!(7), &serde_json::json!(false))
        );
        assert_eq!(
            (
                &told["damaged"][1]["foundSecs"],
                &told["damaged"][1]["sealed"]
            ),
            (&serde_json::json!(5), &serde_json::json!(true))
        );
        assert_eq!(told["damaged"].as_array().map(Vec::len), Some(2));
        stage_restore(&dir, &healthy[1], M).expect("still the checked one");
        // Done once.
        let done = all_files(&dir);
        protect_kept_files(&dir, crate::dpapi::dpapi_protect);
        assert!(done == all_files(&dir));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(windows)]
    #[test]
    fn a_healthy_safety_copy_is_archived_without_keys_sqlite_had_forgotten() {
        let (dir, other) = (temp_dir("forgot"), temp_dir("forgot-from"));
        let aside = dir.join(PRE_RESTORE_FILE);
        drop(live_db_at(&dir, 3));
        drop(live_db_at(&other, 3));
        db_with_row(&aside, "row");
        rusqlite::Connection::open(&aside)
            .and_then(|c| {
                c.execute_batch(
                    "CREATE TABLE old (v TEXT); INSERT INTO old VALUES (replace(hex(zeroblob(9000)), '00', 'gsk_canario-'));
                     DELETE FROM old;",
                )
            })
            .expect("old");
        assert!(on_disk(&dir, "canario-"));
        std::fs::copy(other.join(DB_FILE), dir.join(PENDING_RESTORE_FILE)).expect("stage");
        assert_eq!(apply_pending_restore(&dir, M), Ok(true));
        assert!(!on_disk(&dir, "canario-") && !on_disk(&dir.join("backups"), "canario-"));
        let older = files_starting(&dir.join("backups"), "older-pre-restore-");
        assert_eq!(rows_of(&older[0]), ["row"]);
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&other);
    }

    #[test]
    fn a_copy_staged_by_an_older_version_leaves_no_trace_of_its_keys() {
        let (dir, other) = (temp_dir("staged-old"), temp_dir("staged-old-from"));
        drop(live_db_at(&dir, 3));
        set_settings(&live_db_at(&other, 3), BARE, Some("canario-riot"));
        std::fs::copy(other.join(DB_FILE), dir.join(PENDING_RESTORE_FILE)).expect("stage");
        assert!(on_disk(&dir, "canario-"));
        assert_eq!(apply_pending_restore(&dir, M), Ok(true));
        assert!(!on_disk(&dir, "canario-"));
        assert_eq!(rows_of(&dir.join(DB_FILE)), ["only-in-wal"]);
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&other);
    }

    #[test]
    fn a_restore_dropped_at_start_is_told_until_the_player_closes_it() {
        let told = |dir: &std::path::Path| {
            recovery_status(dir).expect("status")["restoreCancelled"].clone()
        };
        let (dir, other) = (temp_dir("told"), temp_dir("told-from"));
        drop(live_db_at(&dir, 2));
        drop(live_db_at(&other, 3));
        let from = other.join(DB_FILE);
        assert!(told(&dir).is_null());

        // Chosen in a newer version, opened with an older one.
        stage_restore(&dir, &from, M).expect("stage");
        assert!(told(&dir).is_null());
        for _ in 0..3 {
            preboot_db_integrity_check_and_quarantine(&dir, &M[..2]).expect("opens");
            assert_eq!(told(&dir), "newer");
        }
        assert!(!dir.join(PENDING_RESTORE_FILE).exists());
        assert_eq!(rows_of(&dir.join(DB_FILE)), ["only-in-wal"]);
        std::fs::remove_file(dir.join("restore-cancelled.json")).expect("close");
        assert!(told(&dir).is_null());

        // Damaged while it waited.
        std::fs::write(dir.join(PENDING_RESTORE_FILE), b"broken").expect("break");
        preboot_db_integrity_check_and_quarantine(&dir, M).expect("opens");
        assert_eq!(told(&dir), "damaged");

        // A restore that does work ends the notice.
        stage_restore(&dir, &from, M).expect("stage");
        preboot_db_integrity_check_and_quarantine(&dir, M).expect("opens");
        assert!(told(&dir).is_null());

        // A key of the previous safety copy that Windows can't encrypt.
        let aside = rusqlite::Connection::open(dir.join(PRE_RESTORE_FILE)).expect("open");
        set_settings(&aside, BARE, Some("canario-riot"));
        drop(aside);
        std::fs::copy(&from, dir.join(PENDING_RESTORE_FILE)).expect("stage");
        apply_pending_restore_with(&dir, M, |_| Err("canario-riot".into())).expect_err("dropped");
        assert_eq!(told(&dir), "keys");
        let marker = std::fs::read_to_string(dir.join("restore-cancelled.json")).expect("marker");
        assert!(!marker.contains("canario"), "{marker}");
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&other);
    }

    /// Its keys can still be read as always, but another page is broken.
    #[cfg(windows)]
    fn half_damaged_with_key(at: &std::path::Path) -> Vec<u8> {
        db_with_row(at, "row");
        let conn = rusqlite::Connection::open(at).expect("open");
        set_settings(&conn, BARE, Some("canario-riot"));
        conn.execute_batch("CREATE TABLE z (v BLOB); INSERT INTO z VALUES (zeroblob(30000));")
            .expect("more pages");
        drop(conn);
        let mut bytes = std::fs::read(at).expect("read");
        let last = bytes.len() - 4096;
        bytes[last - 3 * 4096..].fill(0xAB);
        std::fs::write(at, &bytes).expect("break");
        assert!(has_bare_keys(at) && !db_file_is_sound(at));
        std::fs::write(at, &bytes).expect("as it was");
        bytes
    }

    #[cfg(windows)]
    #[test]
    fn a_half_damaged_file_is_sealed_whole_not_changed() {
        let dir = temp_dir("half");
        let backups = dir.join("backups");
        std::fs::create_dir_all(&backups).expect("backups");
        drop(live_db_at(&dir, 3));
        let corrupt = half_damaged_with_key(&dir.join("corrupt-5.db"));
        let aside = half_damaged_with_key(&dir.join(PRE_RESTORE_FILE));
        protect_kept_files(&dir, crate::dpapi::dpapi_protect);
        assert!(!on_disk(&dir, "canario-") && !on_disk(&backups, "canario-"));
        assert!(opened(&dir.join("corrupt-5.db.sealed")) == corrupt);
        let older = files_starting(&backups, OLDER_PREFIX);
        assert_eq!(older.len(), 1, "{older:?}");
        assert!(opened(&older[0]) == aside);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(windows)]
    #[test]
    fn a_safety_copy_in_use_is_not_taken_for_a_damaged_one() {
        let dir = temp_dir("busy");
        let aside = dir.join(PRE_RESTORE_FILE);
        db_with_row(&aside, "row");
        let busy = rusqlite::Connection::open(&aside).expect("open");
        set_settings(&busy, BARE, Some("canario-riot"));
        busy.execute_batch("BEGIN EXCLUSIVE").expect("lock");
        let err = protect_set_aside(&dir, crate::dpapi::dpapi_protect).expect_err("in use");
        assert_eq!(err, KEYS_NOT_SAFE);
        protect_kept_files(&dir, crate::dpapi::dpapi_protect);
        assert!(!dir.join("backups").exists());
        busy.execute_batch("COMMIT").expect("free");
        drop(busy);
        assert_eq!(rows_of(&aside), ["row"]);
        protect_set_aside(&dir, crate::dpapi::dpapi_protect).expect("now it can");
        assert!(!on_disk(&dir, "canario-"));
        assert_eq!(rows_of(&aside), ["row"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(windows)]
    #[test]
    fn a_checked_copy_keeps_its_date_and_one_changed_by_someone_is_not_approved() {
        let dir = temp_dir("checked");
        let backups = dir.join("backups");
        std::fs::create_dir_all(&backups).expect("backups");
        let long_ago = std::time::UNIX_EPOCH + std::time::Duration::from_secs(1_700_000_000);
        for (name, same) in [("before-reset-1.db", true), ("before-reset-2.db", false)] {
            let db = backups.join(name);
            db_with_row(&db, "row");
            set_settings(
                &rusqlite::Connection::open(&db).expect("open"),
                BARE,
                Some("canario-riot"),
            );
            let hash = if same {
                file_sha256(&db).expect("hash")
            } else {
                "another".into()
            };
            std::fs::write(
                manifest_path(&db),
                serde_json::json!({ "sha256": hash }).to_string(),
            )
            .expect("manifest");
            std::fs::File::options()
                .write(true)
                .open(&db)
                .expect("open")
                .set_modified(long_ago)
                .expect("date");
            protect_kept_files(&dir, crate::dpapi::dpapi_protect);
            assert!(!on_disk(&backups, "canario-"));
            assert_eq!(
                std::fs::metadata(&db)
                    .and_then(|m| m.modified())
                    .expect("date"),
                long_ago
            );
            let told: serde_json::Value =
                serde_json::from_slice(&std::fs::read(manifest_path(&db)).expect("manifest"))
                    .expect("json");
            assert_eq!(
                told["sha256"] == file_sha256(&db).expect("hash").as_str(),
                same,
                "{name}"
            );
        }
        let _ = std::fs::remove_dir_all(&dir);
    }
}
