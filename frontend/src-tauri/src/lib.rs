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
        "en-US" => "models/vosk-en",
        "hi-IN" => "models/vosk-hi",
        "ta-IN" => "models/vosk-ta",
        _ => return Err("Unsupported language".into()),
    };

    let model =
        Model::new(model_path).map_err(|e| format!("Model load error: {e}"))?;

    *VOSK_MODEL.lock().unwrap() = Some(model);
    Ok(())
}

#[tauri::command]
fn transcribe_audio(samples: Vec<i16>) -> Result<String, String> {
    let model_guard = VOSK_MODEL.lock().unwrap();
    let model = model_guard.as_ref().ok_or("VOSK not initialized")?;

    let mut recognizer =
        Recognizer::new(model, 16000.0).map_err(|e| e.to_string())?;

    recognizer.accept_waveform_i16(&samples);

    let result = recognizer.final_result();
    let json: serde_json::Value =
        serde_json::from_str(&result).map_err(|e| e.to_string())?;

    Ok(json["text"].as_str().unwrap_or("").to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            init_vosk,
            transcribe_audio
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
