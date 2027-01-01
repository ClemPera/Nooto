use std::env;
use std::fs;

use tauri_plugin_biometric::BiometricExt;
use tauri_plugin_log::log::info;
use tokio::sync::Mutex;

use rusqlite::Connection;
use tauri::Manager;
use tauri_plugin_log::log::LevelFilter;

mod commands;
mod crypt;
mod db;
mod sync;

/// Global application state shared across Tauri commands via a `Mutex`.
#[derive(Debug)]
pub struct AppState {
    database: Mutex<Connection>,
    workspace: Option<db::schema::Workspace>,
    is_biometric_available: bool,
}

/// Bootstraps the Tauri app: initialises the database, spawns the sync service,
/// registers all commands, and starts the event loop.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let log_level = env::var("NOOTO_LOG")
        .ok()
        .and_then(|s| s.parse::<LevelFilter>().ok())
        .unwrap_or(LevelFilter::Info);

    tauri::Builder::default()
        .plugin(tauri_plugin_biometric::init())
        .plugin(tauri_plugin_log::Builder::new().level(log_level).build())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            // Debug builds (`tauri dev`) use a separate database file so running the dev
            // build alongside an installed release build on the same device doesn't
            // corrupt either one's data.
            let db_filename = if cfg!(debug_assertions) {
                "nooto-dev.db"
            } else {
                "nooto.db"
            };

            let db_path = app
                .path()
                .app_data_dir()
                .map_err(|e| anyhow::anyhow!("Failed to get app data directory: {e}"))?
                .join(db_filename);

            fs::create_dir_all(db_path.parent().unwrap())
                .map_err(|e| anyhow::anyhow!("Failed to create db parent directory: {e:#}"))?;

            let database = db::init(db_path)
                .map_err(|e| anyhow::anyhow!("Failed to initialise database: {e:#}"))?;

            let bio_status = app.app_handle().biometric().status()?;
            if let Some(bio_error) = bio_status.error {
                info!(
                    "Biometric Authentication is not available due to: {}",
                    bio_error
                )
            }

            let app_state = Mutex::new(AppState {
                database,
                workspace: None,
                is_biometric_available: bio_status.is_available,
            });

            app.manage(app_state);

            let app_handle_clone = app.app_handle().clone();
            tauri::async_runtime::spawn(sync::service::run(app_handle_clone));

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::init,
            commands::create_note,
            commands::get_note,
            commands::edit_note,
            commands::get_all_notes_metadata,
            commands::create_workspace,
            commands::get_workspaces,
            commands::set_logged_workspace,
            commands::get_logged_workspace,
            commands::sync_create_account,
            commands::sync_login,
            commands::sync_logout,
            commands::logout,
            commands::get_version,
            commands::delete_note,
            commands::restore_note,
            commands::create_folder,
            commands::get_latest_note_id,
            commands::handle_conflict,
            commands::note_biometric_lock,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
