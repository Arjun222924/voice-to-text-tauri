#![cfg_attr(
    all(not(debug_assertions), target_os = "windows"),
    windows_subsystem = "windows"
)]

use std::sync::Mutex;
use vosk::{Model, Recognizer};

static VOSK_MODEL: Mutex<Option<Model>> = Mutex::new(None);

#[tauri::command]
fn init_vosk(language: String) -> Result<(), String> {
    let model_path = match language.as_str() {
        "en-US" => "models/voska-en",
        "hi-IN" => "models/vosk-hi",
        "ta-IN" => "models/vosk-ta",
        _ => return Err("Unsupported language".into()),
    };

    let model = Model::new(model_path)
        .ok_or_else(|| format!("Failed to load Vosk model: {}", model_path))?;

    *VOSK_MODEL.lock().unwrap() = Some(model);

    Ok(())
}

#[tauri::command]
fn transcribe_audio(samples: Vec<i16>) -> Result<String, String> {
    let model_guard = VOSK_MODEL.lock().unwrap();

    let model = model_guard
        .as_ref()
        .ok_or_else(|| "VOSK not initialized".to_string())?;

    let mut recognizer = Recognizer::new(model, 16000.0)
        .ok_or_else(|| "Failed to create VOSK recognizer".to_string())?;

    recognizer
        .accept_waveform(&samples)
        .map_err(|e| format!("Audio processing error: {:?}", e))?;

    let result = recognizer.final_result();

    let text = result
        .single()
        .map(|r| r.text.to_string())
        .unwrap_or_default();

    Ok(text)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![init_vosk, transcribe_audio])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
