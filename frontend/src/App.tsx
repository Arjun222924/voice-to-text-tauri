import { useRef, useState, useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";

/* ---------- Speech API Types ---------- */
type SpeechRecognitionConstructor = new () => SpeechRecognition;

interface SpeechRecognition extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start(): void;
  stop(): void;
  onresult: ((event: SpeechRecognitionEvent) => void) | null;
  onerror: ((event: Event) => void) | null;
}

interface SpeechRecognitionEvent extends Event {
  readonly results: SpeechRecognitionResultList;
}

interface SpeechRecognitionResultList {
  readonly length: number;
  [index: number]: SpeechRecognitionResult;
}

interface SpeechRecognitionResult {
  readonly isFinal: boolean;
  readonly 0: { transcript: string };
}

declare global {
  interface Window {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
    __TAURI__?: unknown;
  }
}

/* ---------- App ---------- */
export default function App() {
  const recognitionRef = useRef<SpeechRecognition | null>(null);

  // Offline audio refs
  const audioCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const pcmBufferRef = useRef<number[]>([]);

  const [recording, setRecording] = useState(false);
  const [language, setLanguage] = useState("en-US");
  const [transcript, setTranscript] = useState(
    () => localStorage.getItem("transcript") ?? ""
  );

  const isTauri = Boolean(window.__TAURI__);

  /* ---------- Persist transcript ---------- */
  useEffect(() => {
    localStorage.setItem("transcript", transcript);
  }, [transcript]);

  /* =====================================================
     ONLINE MODE — Browser Speech API
  ====================================================== */
  const startOnlineRecording = () => {
    const API =
      window.SpeechRecognition || window.webkitSpeechRecognition;

    if (!API) {
      alert("Speech recognition not supported");
      return;
    }

    const recognition = new API();
    recognitionRef.current = recognition;

    recognition.lang = language;
    recognition.continuous = true;
    recognition.interimResults = false;

    recognition.onresult = (event) => {
      const result = event.results[event.results.length - 1];
      if (!result.isFinal) return;

      const text = result[0].transcript.trim();
      setTranscript((prev) => (prev ? `${prev} ${text}` : text));
    };

    recognition.onerror = stopRecording;

    recognition.start();
    setRecording(true);
  };

  /* =====================================================
     OFFLINE MODE — Rust + VOSK
  ====================================================== */
  const startOfflineRecording = async () => {
    setRecording(true);
    pcmBufferRef.current = [];

    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    streamRef.current = stream;

    const audioCtx = new AudioContext({ sampleRate: 16000 });
    audioCtxRef.current = audioCtx;

    const source = audioCtx.createMediaStreamSource(stream);
    const processor = audioCtx.createScriptProcessor(4096, 1, 1);
    processorRef.current = processor;

    processor.onaudioprocess = (e) => {
      const input = e.inputBuffer.getChannelData(0);
      for (let i = 0; i < input.length; i++) {
        pcmBufferRef.current.push(
          Math.max(-1, Math.min(1, input[i])) * 32767
        );
      }
    };

    source.connect(processor);
    processor.connect(audioCtx.destination);
  };

  /* =====================================================
     START / STOP
  ====================================================== */
  const startRecording = () => {
    if (isTauri) {
      startOfflineRecording();
    } else {
      startOnlineRecording();
    }
  };

  const stopRecording = async () => {
    setRecording(false);

    // Stop browser speech
    recognitionRef.current?.stop();
    recognitionRef.current = null;

    // Stop offline capture
    processorRef.current?.disconnect();
    audioCtxRef.current?.close();
    streamRef.current?.getTracks().forEach((t) => t.stop());

    processorRef.current = null;
    audioCtxRef.current = null;
    streamRef.current = null;

    if (isTauri && pcmBufferRef.current.length > 0) {
      const text = await invoke<string>("transcribe_audio", {
        samples: pcmBufferRef.current,
      });

      setTranscript((prev) => (prev ? `${prev} ${text}` : text));
    }
  };

  /* ---------- Download ---------- */
  const downloadTranscript = () => {
    const blob = new Blob([transcript], { type: "text/plain" });
    const url = URL.createObjectURL(blob);

    const a = document.createElement("a");
    a.href = url;
    a.download = "transcript.txt";
    a.click();

    URL.revokeObjectURL(url);
  };

  /* ---------- Clear ---------- */
  const clearTranscript = () => {
    setTranscript("");
    localStorage.removeItem("transcript");
  };

  return (
    <div className="app-wrapper">
      <div className="card">
        <h2>🎙️ Voice to Text</h2>

        <p style={{ fontSize: 14 }}>
          Mode: {isTauri ? "Offline (VOSK)" : "Online (Browser)"}
        </p>

        {!isTauri && (
          <select
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
          >
            <option value="en-US">English</option>
            <option value="hi-IN">Hindi</option>
            <option value="ta-IN">Tamil</option>
          </select>
        )}

        <div className="buttons">
          <button
            className={recording ? "danger" : "primary"}
            onClick={recording ? stopRecording : startRecording}
          >
            {recording ? "Stop Recording" : "Start Recording"}
          </button>

          <button className="success" onClick={downloadTranscript}>
            Download
          </button>

          <button className="warning" onClick={clearTranscript}>
            Clear
          </button>
        </div>

        <div className="output">
          {transcript || "Speak to see transcription…"}
        </div>
      </div>
    </div>
  );
}
