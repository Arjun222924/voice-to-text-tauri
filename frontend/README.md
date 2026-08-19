# Voice to Text Desktop Application (Tauri)

A lightweight desktop application that converts spoken voice into text in real time.  
Built using React, TypeScript, and Tauri, this app demonstrates real-world speech recognition, desktop packaging, and clean frontend architecture.

---

##  Features

- Real-time speech to text conversion
- Language support:
  - English
  - Hindi
  - Tamil
- Automatic microphone stop after speech
- Prevents duplicate transcriptions
- Download transcript as a `.txt` file
- Clear transcript functionality
- Persistent transcript storage (localStorage)
- Desktop executable (`.exe`) using Tauri

---

##  Tech Stack

- **Frontend:** React + TypeScript + Vite  
- **Speech Recognition:** Browser Speech Recognition API  
- **Desktop Framework:** Tauri  
- **Styling:** CSS  
- **Platform:** Windows (Desktop)

---
## How to Run

npm install
npm run dev

---
## Build Desktop Application (.exe)

cd frontend
npm run tauri build

---
##  Project Structure

voice-to-text-tauri/
├── frontend/
│   ├── src/
│   │   ├── App.tsx
│   │   ├── main.tsx
│   │   ├── index.css
│   ├── public/
│   ├── package.json
│   └── vite.config.ts
├── src-tauri/
│   ├── src/
│   │   └── main.rs
│   ├── tauri.conf.json
│   └── Cargo.toml
└── README.md
