use std::env;
use std::path::PathBuf;

fn main() {
    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap());

    let vosk_lib = manifest_dir
        .join("native")
        .join("windows")
        .join("vosk-win64-0.3.45");

    println!("cargo:rustc-link-search=native={}", vosk_lib.display());
    println!("cargo:rustc-link-lib=dylib=vosk");

    tauri_build::build();
}
