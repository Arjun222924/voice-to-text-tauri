use tauri::command;
use vosk::{Model, Recognizer};
use serde_json::Value;

#[command]
pub fn transcribe_audio(samples: Vec<i16>) -> Result<String, String> {
    // Path relative to src-tauri/
    let model_path = "models/vosk-en";

    // Model::new returns Option<Model>
    let model = Model::new(model_path)
        .ok_or("Failed to load Vosk model. Check model path.")?;

    // Recognizer::new returns Option<Recognizer>
    let mut recognizer = Recognizer::new(&model, 16000.0)
        .ok_or("Failed to create recognizer")?;

    // Feed PCM audio
    recognizer.accept_waveform(&samples);

    // Get JSON result
    let json = recognizer.final_result();

    // Parse safely
    let text = serde_json::from_str::<Value>(&json)
        .ok()
        .and_then(|v| v["text"].as_str())
        .unwrap_or("")
        .to_string();

    Ok(text)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![transcribe_audio])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
