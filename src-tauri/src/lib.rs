//! MF/1.2 Iris Studio — native layer.
//! Owns the single SQLite connection (rusqlite), exposes generic query
//! commands to the UI, and implements online backup / restore / integrity.

use rusqlite::{backup::Backup, params_from_iter, types::ValueRef, Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Number, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{Manager, State};

mod calendar;

const DB_FILE: &str = "studio.db";
/// MF12 Iris Studio (the original app): its data folder sits next to ours (same parent), under its own identifier.
const IRIS_IDENTIFIER: &str = "fr.mf12.irisstudio";
const IRIS_DB_FILE: &str = "iris_studio.db";

struct Db(Mutex<Connection>);

#[derive(Deserialize)]
struct Stmt {
    sql: String,
    #[serde(default)]
    params: Vec<Value>,
}

#[derive(Serialize)]
struct ExecResult {
    changes: usize,
    last_id: i64,
}

#[derive(Serialize)]
struct BackupInfo {
    path: String,
    name: String,
    size: u64,
    modified: u64,
}

fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

fn to_sql(v: &Value) -> rusqlite::types::Value {
    use rusqlite::types::Value as V;
    match v {
        Value::Null => V::Null,
        Value::Bool(b) => V::Integer(*b as i64),
        Value::Number(n) => n
            .as_i64()
            .map(V::Integer)
            .unwrap_or_else(|| V::Real(n.as_f64().unwrap_or(0.0))),
        Value::String(s) => V::Text(s.clone()),
        other => V::Text(other.to_string()),
    }
}

fn configure(conn: &Connection) -> Result<(), String> {
    conn.busy_timeout(Duration::from_secs(5)).map_err(err)?;
    conn.execute_batch(
        "PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA synchronous=NORMAL;",
    )
    .map_err(err)
}

fn data_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let d = app.path().app_data_dir().map_err(err)?;
    fs::create_dir_all(&d).map_err(err)?;
    Ok(d)
}

fn backups_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let d = data_dir(app)?.join("backups");
    fs::create_dir_all(&d).map_err(err)?;
    Ok(d)
}

fn run_select(conn: &Connection, s: &Stmt) -> Result<Vec<Value>, String> {
    let mut st = conn.prepare_cached(&s.sql).map_err(err)?;
    let cols: Vec<String> = st.column_names().iter().map(|c| c.to_string()).collect();
    let mut rows = st
        .query(params_from_iter(s.params.iter().map(to_sql)))
        .map_err(err)?;
    let mut out = Vec::new();
    while let Some(r) = rows.next().map_err(err)? {
        let mut m = Map::with_capacity(cols.len());
        for (i, c) in cols.iter().enumerate() {
            let v = match r.get_ref(i).map_err(err)? {
                ValueRef::Null => Value::Null,
                ValueRef::Integer(n) => Value::Number(n.into()),
                ValueRef::Real(f) => Number::from_f64(f).map(Value::Number).unwrap_or(Value::Null),
                ValueRef::Text(t) => Value::String(String::from_utf8_lossy(t).into_owned()),
                ValueRef::Blob(_) => Value::Null,
            };
            m.insert(c.clone(), v);
        }
        out.push(Value::Object(m));
    }
    Ok(out)
}

fn run_exec(conn: &Connection, s: &Stmt) -> Result<ExecResult, String> {
    let changes = conn
        .execute(&s.sql, params_from_iter(s.params.iter().map(to_sql)))
        .map_err(err)?;
    Ok(ExecResult { changes, last_id: conn.last_insert_rowid() })
}

#[tauri::command]
fn db_select(db: State<Db>, sql: String, params: Vec<Value>) -> Result<Vec<Value>, String> {
    let c = db.0.lock().map_err(err)?;
    run_select(&c, &Stmt { sql, params })
}

#[tauri::command]
fn db_execute(db: State<Db>, sql: String, params: Vec<Value>) -> Result<ExecResult, String> {
    let c = db.0.lock().map_err(err)?;
    run_exec(&c, &Stmt { sql, params })
}

/// Runs all statements atomically (single transaction, rollback on error).
#[tauri::command]
fn db_batch(db: State<Db>, stmts: Vec<Stmt>) -> Result<usize, String> {
    let mut c = db.0.lock().map_err(err)?;
    let tx = c.transaction().map_err(err)?;
    let mut total = 0;
    for s in &stmts {
        if s.params.is_empty() {
            tx.execute_batch(&s.sql).map_err(err)?;
        } else {
            total += tx
                .execute(&s.sql, params_from_iter(s.params.iter().map(to_sql)))
                .map_err(|e| format!("{e} — SQL: {}", s.sql.chars().take(120).collect::<String>()))?;
        }
    }
    tx.commit().map_err(err)?;
    Ok(total)
}

#[tauri::command]
fn app_paths(app: tauri::AppHandle) -> Result<Value, String> {
    let d = data_dir(&app)?;
    Ok(serde_json::json!({
        "dataDir": d.to_string_lossy(),
        "dbPath": d.join(DB_FILE).to_string_lossy(),
        "backupsDir": backups_dir(&app)?.to_string_lossy(),
    }))
}

/// Online backup through the SQLite backup API (safe on a live database),
/// followed by an integrity check of the produced file.
fn backup_to(conn: &Connection, dest: &Path) -> Result<(), String> {
    if let Some(p) = dest.parent() {
        fs::create_dir_all(p).map_err(err)?;
    }
    let tmp = dest.with_extension("tmp");
    let _ = fs::remove_file(&tmp);
    {
        let mut out = Connection::open(&tmp).map_err(err)?;
        let b = Backup::new(conn, &mut out).map_err(err)?;
        b.run_to_completion(256, Duration::from_millis(0), None).map_err(err)?;
        drop(b);
        // Self-contained file: no -wal/-shm companions.
        out.query_row("PRAGMA journal_mode=DELETE", [], |_| Ok(())).map_err(err)?;
    }
    let check = integrity_of(&tmp)?;
    if check != "ok" {
        let _ = fs::remove_file(&tmp);
        return Err(format!("Sauvegarde invalide : {check}"));
    }
    fs::rename(&tmp, dest).map_err(err)
}

fn integrity_of(p: &Path) -> Result<String, String> {
    let c = Connection::open_with_flags(p, OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(err)?;
    c.query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0)).map_err(err)
}

#[tauri::command]
fn db_backup(app: tauri::AppHandle, db: State<Db>, dest: Option<String>, prefix: Option<String>) -> Result<String, String> {
    let path = match dest {
        Some(d) => PathBuf::from(d),
        None => {
            let ts = chrono_like_now();
            backups_dir(&app)?.join(format!("{}-{ts}.db", prefix.unwrap_or_else(|| "manuel".into())))
        }
    };
    let c = db.0.lock().map_err(err)?;
    backup_to(&c, &path)?;
    Ok(path.to_string_lossy().into())
}

#[tauri::command]
fn db_integrity(db: State<Db>) -> Result<String, String> {
    let c = db.0.lock().map_err(err)?;
    let r: String = c.query_row("PRAGMA integrity_check", [], |r| r.get(0)).map_err(err)?;
    let fk: i64 = c
        .query_row("SELECT count(*) FROM pragma_foreign_key_check", [], |r| r.get(0))
        .map_err(err)?;
    Ok(if r == "ok" && fk == 0 { "ok".into() } else { format!("{r}; clés étrangères invalides: {fk}") })
}

/// Restores a backup into the live database (after saving the current one).
#[tauri::command]
fn db_restore(app: tauri::AppHandle, db: State<Db>, source: String) -> Result<String, String> {
    let src = PathBuf::from(&source);
    let check = integrity_of(&src).map_err(|_| "Fichier illisible ou non SQLite.".to_string())?;
    if check != "ok" {
        return Err(format!("La sauvegarde est corrompue : {check}"));
    }
    let mut c = db.0.lock().map_err(err)?;
    let safety = backups_dir(&app)?.join(format!("avant-restauration-{}.db", chrono_like_now()));
    backup_to(&c, &safety)?;
    c.restore(rusqlite::DatabaseName::Main, &src, None::<fn(rusqlite::backup::Progress)>)
        .map_err(err)?;
    configure(&c)?;
    Ok(safety.to_string_lossy().into())
}

fn iris_db(app: &tauri::AppHandle) -> Option<PathBuf> {
    let p = app.path().app_data_dir().ok()?.parent()?.join(IRIS_IDENTIFIER).join(IRIS_DB_FILE);
    p.exists().then_some(p)
}

/// Path of the MF12 Iris Studio database on this Mac, if any.
#[tauri::command]
fn iris_source(app: tauri::AppHandle) -> Option<String> {
    iris_db(&app).map(|p| p.to_string_lossy().into())
}

/// Replaces this app's data with a COPY of MF12 Iris Studio's data (its database is only read).
/// A safety backup of the current data is made first. Uses the SQLite backup API from a live
/// connection, so recent changes still in the WAL file are included.
#[tauri::command]
fn import_iris(app: tauri::AppHandle, db: State<Db>) -> Result<String, String> {
    let src_path = iris_db(&app).ok_or("Données de MF12 Iris Studio introuvables sur ce Mac.")?;
    let src = Connection::open_with_flags(&src_path, OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(err)?;
    src.busy_timeout(Duration::from_secs(10)).map_err(err)?;
    let check: String = src.query_row("PRAGMA integrity_check", [], |r| r.get(0)).map_err(err)?;
    if check != "ok" {
        return Err(format!("La base d’Iris Studio est endommagée : {check}"));
    }
    let mut c = db.0.lock().map_err(err)?;
    let safety = backups_dir(&app)?.join(format!("avant-import-iris-{}.db", chrono_like_now()));
    backup_to(&c, &safety)?;
    {
        let b = Backup::new(&src, &mut c).map_err(err)?;
        b.run_to_completion(256, Duration::from_millis(5), None).map_err(err)?;
    }
    configure(&c)?;
    Ok(safety.to_string_lossy().into())
}

#[tauri::command]
fn list_backups(app: tauri::AppHandle) -> Result<Vec<BackupInfo>, String> {
    let mut out = vec![];
    for e in fs::read_dir(backups_dir(&app)?).map_err(err)? {
        let e = e.map_err(err)?;
        let p = e.path();
        if p.extension().map(|x| x == "db").unwrap_or(false) {
            let m = e.metadata().map_err(err)?;
            let modified = m
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs())
                .unwrap_or(0);
            out.push(BackupInfo {
                path: p.to_string_lossy().into(),
                name: e.file_name().to_string_lossy().into(),
                size: m.len(),
                modified,
            });
        }
    }
    out.sort_by(|a, b| b.modified.cmp(&a.modified));
    Ok(out)
}

#[tauri::command]
fn prune_backups(app: tauri::AppHandle, prefix: String, keep: usize) -> Result<usize, String> {
    let mut removed = 0;
    for b in list_backups(app)?.iter().filter(|b| b.name.starts_with(&prefix)).skip(keep) {
        if fs::remove_file(&b.path).is_ok() {
            removed += 1;
        }
    }
    Ok(removed)
}

/// Opens a folder of the app data (root, previews, backups) in the Finder, creating it if needed.
#[tauri::command]
fn open_data_folder(app: tauri::AppHandle, sub: String) -> Result<(), String> {
    if !["", "apercus", "backups"].contains(&sub.as_str()) {
        return Err("Dossier inconnu".into());
    }
    let d = if sub.is_empty() { data_dir(&app)? } else { data_dir(&app)?.join(&sub) };
    fs::create_dir_all(&d).map_err(err)?;
    std::process::Command::new("open").arg(&d).status().map_err(err)?;
    Ok(())
}

#[tauri::command]
fn path_exists(path: String) -> bool {
    Path::new(&path).exists()
}

/// AppleScript run with arguments (no string escaping needed): new visible Mail message with attachments
/// (argv: to, subject, body, then one path per attachment).
const MAIL_SCRIPT: &str = r#"on run argv
  set toAddr to item 1 of argv
  set subj to item 2 of argv
  set bodyText to item 3 of argv
  set n to count of argv
  set atts to {}
  repeat with i from 4 to n
    set end of atts to POSIX file (item i of argv)
  end repeat
  tell application "Mail"
    set msg to make new outgoing message with properties {subject:subj, content:bodyText & return & return, visible:true}
    tell msg
      if toAddr is not "" then make new to recipient at end of to recipients with properties {address:toAddr}
      repeat with att in atts
        tell content to make new attachment with properties {file name:(contents of att)} at after last paragraph
      end repeat
    end tell
    activate
  end tell
end run"#;

#[derive(Deserialize)]
struct MailFile {
    name: String,
    bytes: Vec<u8>,
}

/// Saves the attachments in <data>/envois and opens a ready-to-send message in Mail (nothing is sent).
/// Falls back to revealing the files + opening the mailto link (default mail app) if Mail can't be scripted.
#[tauri::command]
fn compose_mail(app: tauri::AppHandle, to: String, subject: String, body: String, files: Vec<MailFile>, mailto: String) -> Result<String, String> {
    let dir = data_dir(&app)?.join("envois");
    fs::create_dir_all(&dir).map_err(err)?;
    let mut paths: Vec<String> = Vec::new();
    for f in &files {
        let safe: String = f.name.chars().map(|c| if c == '/' || c == ':' { '-' } else { c }).collect();
        let path = dir.join(safe);
        fs::write(&path, &f.bytes).map_err(err)?;
        paths.push(path.to_string_lossy().to_string());
    }
    let mut args: Vec<&str> = vec!["-e", MAIL_SCRIPT, &to, &subject, &body];
    args.extend(paths.iter().map(|p| p.as_str()));
    let ok = std::process::Command::new("osascript").args(&args).output().map(|o| o.status.success()).unwrap_or(false);
    if ok {
        return Ok("mail".into());
    }
    if let Some(first) = paths.first() {
        let _ = std::process::Command::new("open").args(["-R", first]).status();
    }
    std::process::Command::new("open").arg(&mailto).status().map_err(err)?;
    Ok("fallback".into())
}

fn chrono_like_now() -> String {
    // YYYYMMDD-HHMMSS in UTC without extra dependency.
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    let (days, rem) = (secs.div_euclid(86400), secs.rem_euclid(86400));
    let z = days + 719468;
    let era = z.div_euclid(146097);
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    format!("{y:04}{m:02}{d:02}-{:02}{:02}{:02}", rem / 3600, (rem % 3600) / 60, rem % 60)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            let path = data_dir(app.handle())?.join(DB_FILE);
            let conn = Connection::open(&path)?;
            configure(&conn)?;
            app.manage(Db(Mutex::new(conn)));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            db_select, db_execute, db_batch, db_backup, db_integrity, db_restore,
            app_paths, list_backups, prune_backups, path_exists, compose_mail, iris_source, import_iris, open_data_folder,
            calendar::calendar_status, calendar::calendar_request, calendar::calendar_list, calendar::calendar_events
        ])
        .run(tauri::generate_context!())
        .expect("error while running MF/1.2 Iris Studio");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn import_copies_wal_content_from_a_read_only_source() {
        let dir = std::env::temp_dir().join(format!("iris-import-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        // « Iris Studio » still open: data only in the WAL, not checkpointed
        let iris = Connection::open(dir.join("iris.db")).unwrap();
        configure(&iris).unwrap();
        iris.execute_batch("PRAGMA wal_autocheckpoint=0; CREATE TABLE invoices(number TEXT); INSERT INTO invoices VALUES ('F2026-0007');").unwrap();
        let src = Connection::open_with_flags(dir.join("iris.db"), OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
        let mut studio = Connection::open(dir.join("studio.db")).unwrap();
        configure(&studio).unwrap();
        {
            let b = Backup::new(&src, &mut studio).unwrap();
            b.run_to_completion(256, Duration::from_millis(1), None).unwrap();
        }
        let n: String = studio.query_row("SELECT number FROM invoices", [], |r| r.get(0)).unwrap();
        assert_eq!(n, "F2026-0007");
        // the source is untouched
        let still: i64 = iris.query_row("SELECT count(*) FROM invoices", [], |r| r.get(0)).unwrap();
        assert_eq!(still, 1);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn backup_and_restore_roundtrip() {
        let dir = std::env::temp_dir().join(format!("iris-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let live = Connection::open(dir.join("live.db")).unwrap();
        configure(&live).unwrap();
        live.execute_batch("CREATE TABLE orders(id TEXT PRIMARY KEY, total INTEGER); INSERT INTO orders VALUES ('a', 1234);").unwrap();
        // online backup while the connection is open
        let bk = dir.join("bk.db");
        backup_to(&live, &bk).unwrap();
        assert_eq!(integrity_of(&bk).unwrap(), "ok");
        assert!(!dir.join("bk.db-wal").exists() && !dir.join("bk.tmp-wal").exists());
        // modify live data, then restore the backup into the live connection
        live.execute("UPDATE orders SET total=0", []).unwrap();
        live.execute("INSERT INTO orders VALUES ('b', 1)", []).unwrap();
        let mut live = live;
        live.restore(rusqlite::DatabaseName::Main, &bk, None::<fn(rusqlite::backup::Progress)>).unwrap();
        let (n, t): (i64, i64) = live.query_row("SELECT count(*), sum(total) FROM orders", [], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
        assert_eq!((n, t), (1, 1234));
        // a non-SQLite file is rejected
        let bad = dir.join("bad.db");
        fs::write(&bad, b"not a database at all, definitely not sqlite........................................................").unwrap();
        assert!(integrity_of(&bad).is_err() || integrity_of(&bad).unwrap() != "ok");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn timestamp_format() {
        let s = chrono_like_now();
        assert_eq!(s.len(), 15);
        assert_eq!(&s[8..9], "-");
    }
}
