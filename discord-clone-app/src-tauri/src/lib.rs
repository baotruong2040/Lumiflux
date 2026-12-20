use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{
  menu::{Menu, MenuItem},
  tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
  AppHandle, Manager, WindowEvent,
};
use tauri_plugin_store::StoreExt;

const DESKTOP_PREFS_STORE: &str = "lumiflux-desktop-prefs.json";
const CLOSE_TO_TRAY_KEY: &str = "closeToTray";
const TRAY_ID: &str = "lumiflux-tray";
#[cfg(windows)]
const TOAST_ICON_BYTES: &[u8] = include_bytes!("../icons/icon.png");
#[cfg(windows)]
const TOAST_ICON_FILENAME: &str = "lumiflux-toast-icon.png";

fn normalize_windows_icon_path(raw: &str) -> String {
  raw.strip_prefix(r"\\?\").unwrap_or(raw).to_owned()
}

#[cfg(windows)]
fn ensure_windows_aumid(app: &AppHandle) -> Option<String> {
  use std::fs;
  use winreg::{enums::HKEY_CURRENT_USER, RegKey};

  let identifier = app.config().identifier.clone();
  let display_name = app
    .config()
    .product_name
    .clone()
    .unwrap_or_else(|| "Lumiflux".to_owned());

  let icon_path = app
    .path()
    .app_local_data_dir()
    .ok()
    .and_then(|dir| {
      fs::create_dir_all(&dir).ok()?;
      let target = dir.join(TOAST_ICON_FILENAME);
      fs::write(&target, TOAST_ICON_BYTES).ok()?;
      let resolved = fs::canonicalize(&target).unwrap_or(target);
      Some(normalize_windows_icon_path(&resolved.display().to_string()))
    });

  let hkcu = RegKey::predef(HKEY_CURRENT_USER);
  let reg_path = format!(r"Software\Classes\AppUserModelId\{identifier}");
  match hkcu.create_subkey(&reg_path) {
    Ok((key, _)) => {
      if let Err(err) = key.set_value("DisplayName", &display_name) {
        log::warn!("failed to write AUMID DisplayName: {err}");
      }
      if let Some(ref icon_uri) = icon_path {
        if let Err(err) = key.set_value("IconUri", icon_uri) {
          log::warn!("failed to write AUMID IconUri: {err}");
        }
      }
      Some(identifier)
    }
    Err(err) => {
      log::warn!("failed to register Windows AUMID {identifier}: {err}");
      None
    }
  }
}

pub struct TrayBehaviorState(pub AtomicBool);

impl Default for TrayBehaviorState {
  fn default() -> Self {
    Self(AtomicBool::new(true))
  }
}

impl TrayBehaviorState {
  pub fn is_enabled(&self) -> bool {
    self.0.load(Ordering::Relaxed)
  }

  pub fn set_enabled(&self, enabled: bool) {
    self.0.store(enabled, Ordering::Relaxed);
  }
}

fn restore_main_window(app: &AppHandle) {
  if let Some(window) = app.get_webview_window("main") {
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
  }
}

#[tauri::command]
fn get_close_to_tray(state: tauri::State<'_, TrayBehaviorState>) -> bool {
  state.is_enabled()
}

#[tauri::command]
fn set_close_to_tray(
  app: AppHandle,
  state: tauri::State<'_, TrayBehaviorState>,
  enabled: bool,
) -> Result<(), String> {
  state.set_enabled(enabled);
  let store = app.store(DESKTOP_PREFS_STORE).map_err(|e| e.to_string())?;
  store.set(CLOSE_TO_TRAY_KEY, serde_json::json!(enabled));
  store.save().map_err(|e| e.to_string())?;
  Ok(())
}

#[tauri::command]
fn show_native_notification(
  app: AppHandle,
  title: String,
  body: String,
  sound: bool,
) -> Result<(), String> {
  #[cfg(windows)]
  {
    let app_id = ensure_windows_aumid(&app).unwrap_or_else(|| app.config().identifier.clone());
    let app_handle = app.clone();
    std::thread::spawn(move || {
      let mut toast = tauri_winrt_notification::Toast::new(&app_id)
        .title(&title)
        .text1(&body)
        .sound(if sound {
          Some(tauri_winrt_notification::Sound::Default)
        } else {
          None
        })
        .on_activated(move |_| {
          restore_main_window(&app_handle);
          Ok(())
        });
      if let Ok(dir) = app.path().app_local_data_dir() {
        let icon_file = dir.join(TOAST_ICON_FILENAME);
        if icon_file.exists() {
          toast = toast.icon(
            &icon_file,
            tauri_winrt_notification::IconCrop::Square,
            "Lumiflux",
          );
        }
      }
      if let Err(err) = toast.show() {
        log::warn!("failed to show native Windows toast: {err}");
      }
    });
    return Ok(());
  }

  #[cfg(not(windows))]
  {
    use tauri_plugin_notification::NotificationExt;
    let mut builder = app.notification().builder().title(title).body(body);
    if sound {
      builder = builder.sound("Default");
    }
    builder.show().map_err(|e| e.to_string())
  }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .manage(TrayBehaviorState::default())
    .plugin(tauri_plugin_notification::init())
    .plugin(tauri_plugin_store::Builder::new().build())
    .invoke_handler(tauri::generate_handler![
      get_close_to_tray,
      set_close_to_tray,
      show_native_notification
    ])
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }

      #[cfg(windows)]
      {
        let _ = ensure_windows_aumid(app.handle());
      }

      let initial_close_to_tray = app
        .store(DESKTOP_PREFS_STORE)
        .ok()
        .and_then(|store| store.get(CLOSE_TO_TRAY_KEY))
        .and_then(|value| value.as_bool())
        .unwrap_or(true);
      app
        .state::<TrayBehaviorState>()
        .set_enabled(initial_close_to_tray);

      #[cfg(desktop)]
      {
        let show_item = MenuItem::with_id(app, "show", "Mở Lumiflux", true, None::<&str>)?;
        let quit_item = MenuItem::with_id(app, "quit", "Thoát hẳn", true, None::<&str>)?;
        let menu = Menu::with_items(app, &[&show_item, &quit_item])?;

        let mut tray_builder = TrayIconBuilder::with_id(TRAY_ID)
          .tooltip("Lumiflux")
          .menu(&menu)
          .show_menu_on_left_click(false)
          .on_menu_event(|app_handle, event| match event.id.as_ref() {
            "show" => restore_main_window(app_handle),
            "quit" => app_handle.exit(0),
            _ => {}
          })
          .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
              button: MouseButton::Left,
              button_state: MouseButtonState::Up,
              ..
            } = event
            {
              restore_main_window(tray.app_handle());
            }
          });

        if let Some(icon) = app.default_window_icon().cloned() {
          tray_builder = tray_builder.icon(icon);
        }

        tray_builder.build(app)?;
      }

      Ok(())
    })
    .on_window_event(|window, event| {
      if let WindowEvent::CloseRequested { api, .. } = event {
        if window.state::<TrayBehaviorState>().is_enabled() {
          api.prevent_close();
          let _ = window.hide();
        }
      }
    })
    .run(tauri::generate_context!())
    .expect("error while building tauri application");
}

#[cfg(test)]
mod tests {
  use super::{normalize_windows_icon_path, TrayBehaviorState};

  #[test]
  fn tray_behavior_defaults_to_enabled_and_toggles() {
    let state = TrayBehaviorState::default();
    assert!(state.is_enabled());
    state.set_enabled(false);
    assert!(!state.is_enabled());
    state.set_enabled(true);
    assert!(state.is_enabled());
  }

  #[test]
  fn normalize_windows_icon_path_strips_verbatim_prefix() {
    assert_eq!(
      normalize_windows_icon_path(r"\\?\C:\Users\Demo\lumiflux-toast-icon.png"),
      r"C:\Users\Demo\lumiflux-toast-icon.png"
    );
    assert_eq!(
      normalize_windows_icon_path(r"C:\Users\Demo\lumiflux-toast-icon.png"),
      r"C:\Users\Demo\lumiflux-toast-icon.png"
    );
  }
}
