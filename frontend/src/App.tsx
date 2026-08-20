import { useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";

/* =========================================================
   Browser Speech API Types
   ========================================================= */

type SpeechRecognitionConstructor = new () => SpeechRecognition;

interface SpeechRecognition extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start(): void;
  stop(): void;

  onresult:
    | ((event: SpeechRecognitionEvent) => void)
    | null;

  onerror:
    | ((event: SpeechRecognitionErrorEvent) => void)
    | null;

  onend:
    | (() => void)
    | null;
}

interface SpeechRecognitionEvent extends Event {
  readonly resultIndex: number;
  readonly results: SpeechRecognitionResultList;
}

interface SpeechRecognitionErrorEvent extends Event {
  readonly error: string;
  readonly message: string;
}

interface SpeechRecognitionResultList {
  readonly length: number;

  [index: number]: SpeechRecognitionResult;
}

interface SpeechRecognitionResult {
  readonly isFinal: boolean;

  readonly 0: {
    transcript: string;
  };
}

declare global {
  interface Window {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  }
}

/* =========================================================
   App
   ========================================================= */

export default function App() {
  const recognitionRef =
    useRef<SpeechRecognition | null>(null);

  const audioCtxRef =
    useRef<AudioContext | null>(null);

  const sourceRef =
    useRef<MediaStreamAudioSourceNode | null>(null);

  const processorRef =
    useRef<ScriptProcessorNode | null>(null);

  const streamRef =
    useRef<MediaStream | null>(null);

  /*
   * Audio is accumulated into small chunks and sent to Vosk
   * while the user is speaking.
   */
  const pendingSamplesRef =
    useRef<number[]>([]);

  /*
   * Text already finalized into the transcript.
   */
  const committedTextRef =
    useRef("");

  const [recording, setRecording] =
    useState(false);

  const [loadingModel, setLoadingModel] =
    useState(true);

  const [processing, setProcessing] =
    useState(false);

  const [language, setLanguage] =
    useState("en-US");

  const [transcript, setTranscript] =
    useState(
      () => localStorage.getItem("transcript") ?? ""
    );

  const [liveText, setLiveText] =
    useState("");

  const [error, setError] =
    useState("");

  const runningInTauri = isTauri();

  /* =========================================================
     Persist transcript
     ========================================================= */

  useEffect(() => {
    localStorage.setItem(
      "transcript",
      transcript
    );
  }, [transcript]);

  /* =========================================================
     Initialize Vosk BEFORE user presses Start
     ========================================================= */

  useEffect(() => {
    if (!runningInTauri) {
      setLoadingModel(false);
      return;
    }

    let cancelled = false;

    const initialize = async () => {
      try {
        setLoadingModel(true);
        setError("");

        await invoke("init_vosk", {
          language: "en-US",
        });

        if (!cancelled) {
          console.log("Vosk ready.");
        }
      } catch (err) {
        console.error(
          "Vosk initialization failed:",
          err
        );

        if (!cancelled) {
          setError(
            `Vosk initialization failed: ${String(err)}`
          );
        }
      } finally {
        if (!cancelled) {
          setLoadingModel(false);
        }
      }
    };

    initialize();

    return () => {
      cancelled = true;
    };
  }, [runningInTauri]);

  /* =========================================================
     Reinitialize Vosk when language changes
     ========================================================= */

  const changeLanguage = async (
    newLanguage: string
  ) => {
    if (recording || processing) {
      return;
    }

    setLanguage(newLanguage);

    if (!runningInTauri) {
      return;
    }

    try {
      setLoadingModel(true);
      setError("");

      await invoke("init_vosk", {
        language: newLanguage,
      });

      console.log(
        "Vosk model loaded:",
        newLanguage
      );
    } catch (err) {
      console.error(
        "Failed to load Vosk language:",
        err
      );

      setError(
        `Failed to load ${newLanguage}: ${String(err)}`
      );
    } finally {
      setLoadingModel(false);
    }
  };

  /* =========================================================
     ONLINE BROWSER MODE
     ========================================================= */

  const startOnlineRecording = () => {
    setError("");

    const API =
      window.SpeechRecognition ||
      window.webkitSpeechRecognition;

    if (!API) {
      setError(
        "Browser speech recognition is not supported."
      );
      return;
    }

    try {
      const recognition = new API();

      recognitionRef.current = recognition;

      recognition.lang = language;
      recognition.continuous = true;
      recognition.interimResults = true;

      recognition.onresult = (event) => {
        let finalText = "";

        for (
          let i = event.resultIndex;
          i < event.results.length;
          i++
        ) {
          const result =
            event.results[i];

          const text =
            result[0].transcript.trim();

          if (result.isFinal && text) {
            finalText +=
              (finalText ? " " : "") + text;
          }
        }

        if (finalText) {
          setTranscript((prev) =>
            prev
              ? `${prev} ${finalText}`
              : finalText
          );
        }
      };

      recognition.onerror = (event) => {
        console.error(
          "Speech recognition error:",
          event.error
        );

        setError(
          `Browser speech error: ${event.error}`
        );

        setRecording(false);
      };

      recognition.onend = () => {
        if (
          recognitionRef.current ===
          recognition
        ) {
          recognitionRef.current = null;
          setRecording(false);
        }
      };

      recognition.start();

      setRecording(true);
    } catch (err) {
      setError(
        `Failed to start speech recognition: ${String(err)}`
      );

      setRecording(false);
    }
  };

  /* =========================================================
     Cleanup microphone
     ========================================================= */

  const cleanupAudio = async () => {
    try {
      processorRef.current?.disconnect();
    } catch {}

    try {
      sourceRef.current?.disconnect();
    } catch {}

    if (audioCtxRef.current) {
      try {
        await audioCtxRef.current.close();
      } catch {}
    }

    streamRef.current
      ?.getTracks()
      .forEach((track) => track.stop());

    processorRef.current = null;
    sourceRef.current = null;
    audioCtxRef.current = null;
    streamRef.current = null;
  };

  /* =========================================================
     Send one audio chunk to Vosk
     ========================================================= */

  const sendAudioChunk = async () => {
    if (
      pendingSamplesRef.current.length === 0
    ) {
      return;
    }

    /*
     * Send a copy so recording can continue while
     * Tauri processes it.
     */
    const samples = [
      ...pendingSamplesRef.current,
    ];

    pendingSamplesRef.current = [];

    try {
      const partial =
        await invoke<string>(
          "process_audio",
          { samples }
        );

      if (partial.trim()) {
        setLiveText(partial.trim());
      }
    } catch (err) {
      console.error(
        "Vosk chunk processing failed:",
        err
      );

      setError(
        `Vosk processing error: ${String(err)}`
      );
    }
  };

  /* =========================================================
     START LOCAL/VOSK RECORDING
     ========================================================= */

  const startOfflineRecording =
    async () => {
      if (
        loadingModel ||
        processing
      ) {
        return;
      }

      try {
        setError("");
        setLiveText("");

        pendingSamplesRef.current =
          [];

        /*
         * Ask for microphone only.
         * Vosk model is ALREADY initialized.
         */
        const stream =
          await navigator.mediaDevices.getUserMedia(
            {
              audio: {
                channelCount: 1,
                echoCancellation: false,
                noiseSuppression: false,
                autoGainControl: false,
              },
            }
          );

        streamRef.current = stream;

        const audioContext =
          new AudioContext({
            sampleRate: 16000,
          });

        audioCtxRef.current =
          audioContext;

        if (
          audioContext.state ===
          "suspended"
        ) {
          await audioContext.resume();
        }

        const source =
          audioContext.createMediaStreamSource(
            stream
          );

        sourceRef.current = source;

        const processor =
          audioContext.createScriptProcessor(
            4096,
            1,
            1
          );

        processorRef.current =
          processor;

        /*
         * 4096 samples ~= 256ms at 16kHz.
         *
         * This gives Vosk frequent updates without
         * calling invoke for every single audio callback.
         */
        processor.onaudioprocess =
          (event) => {
            const input =
              event.inputBuffer.getChannelData(
                0
              );

            for (
              let i = 0;
              i < input.length;
              i++
            ) {
              const sample =
                Math.max(
                  -1,
                  Math.min(1, input[i])
                );

              pendingSamplesRef.current.push(
                Math.round(
                  sample * 32767
                )
              );
            }

            /*
             * Send chunks once enough audio exists.
             */
            if (
              pendingSamplesRef.current
                .length >= 4096
            ) {
              void sendAudioChunk();
            }
          };

        source.connect(processor);

        /*
         * Keep audio processing alive.
         */
        processor.connect(
          audioContext.destination
        );

        setRecording(true);
      } catch (err) {
        console.error(
          "Failed to start microphone:",
          err
        );

        setError(
          `Microphone error: ${String(err)}`
        );

        await cleanupAudio();

        setRecording(false);
      }
    };

  /* =========================================================
     START RECORDING
     ========================================================= */

  const startRecording = async () => {
    if (
      recording ||
      loadingModel ||
      processing
    ) {
      return;
    }

    if (runningInTauri) {
      await startOfflineRecording();
    } else {
      startOnlineRecording();
    }
  };

  /* =========================================================
     STOP RECORDING
     ========================================================= */

  const stopRecording = async () => {
    if (!recording) {
      return;
    }

    setRecording(false);
    setProcessing(true);
    setError("");

    /*
     * Browser mode
     */
    if (!runningInTauri) {
      try {
        recognitionRef.current?.stop();
      } catch {}

      recognitionRef.current = null;
      setProcessing(false);

      return;
    }

    /*
     * LOCAL/VOSK MODE
     */

    await cleanupAudio();

    /*
     * Send the final small audio chunk.
     */
    await sendAudioChunk();

    try {
      /*
       * Flush Vosk immediately.
       */
      const finalText =
        await invoke<string>(
          "finish_transcription"
        );

      const cleanText =
        finalText.trim();

      if (cleanText) {
        setTranscript((prev) =>
          prev
            ? `${prev} ${cleanText}`
            : cleanText
        );
      }

      setLiveText("");
    } catch (err) {
      console.error(
        "Final Vosk transcription failed:",
        err
      );

      setError(
        `Final transcription failed: ${String(err)}`
      );
    } finally {
      pendingSamplesRef.current =
        [];

      setProcessing(false);
    }
  };

  /* =========================================================
     DOWNLOAD / SAVE TRANSCRIPT
     ========================================================= */

  const downloadTranscript =
    async () => {
      if (!transcript.trim()) {
        setError(
          "There is no transcript to save."
        );
        return;
      }

      try {
        setError("");

        /*
         * Native Windows Save As dialog.
         */
        const filePath = await save({
          title: "Save Transcript",
          defaultPath:
            "transcript.txt",
          filters: [
            {
              name: "Text File",
              extensions: ["txt"],
            },
          ],
        });

        /*
         * User cancelled.
         */
        if (!filePath) {
          return;
        }

        await invoke(
          "save_transcript",
          {
            path: filePath,
            text: transcript,
          }
        );

        setError(
          `Saved to: ${filePath}`
        );
      } catch (err) {
        console.error(
          "Save failed:",
          err
        );

        setError(
          `Save failed: ${String(err)}`
        );
      }
    };

  /* =========================================================
     CLEAR
     ========================================================= */

  const clearTranscript = () => {
    setTranscript("");
    setLiveText("");

    committedTextRef.current =
      "";

    localStorage.removeItem(
      "transcript"
    );

    setError("");
  };

  /* =========================================================
     DISPLAY
     ========================================================= */

  const displayText =
    liveText
      ? `${transcript}${
          transcript ? " " : ""
        }${liveText}`
      : transcript;

  /* =========================================================
     UI
     ========================================================= */

  return (
    <div className="app-wrapper">
      <div className="card">
        <h2>🎙️ Voice to Text</h2>

        <p style={{ fontSize: 14 }}>
          Mode:{" "}
          {runningInTauri
            ? "Local (VOSK)"
            : "Browser Speech"}
        </p>

        <p
          style={{
            fontSize: 12,
            opacity: 0.7,
          }}
        >
          {runningInTauri
            ? "Speech is processed locally on your computer."
            : "Speech is processed by the browser speech service."}
        </p>

        <select
          value={language}
          onChange={(e) =>
            void changeLanguage(
              e.target.value
            )
          }
          disabled={
            recording ||
            processing ||
            loadingModel
          }
        >
          <option value="en-US">
            English
          </option>

          <option value="hi-IN">
            Hindi
          </option>

          <option value="ta-IN">
            Tamil
          </option>
        </select>

        {loadingModel && (
          <p
            style={{
              fontSize: 13,
            }}
          >
            Loading speech model...
          </p>
        )}

        <div className="buttons">
          <button
            className={
              recording
                ? "danger"
                : "primary"
            }
            onClick={
              recording
                ? stopRecording
                : startRecording
            }
            disabled={
              loadingModel ||
              processing
            }
          >
            {loadingModel
              ? "Loading Model..."
              : processing
                ? "Finalizing..."
                : recording
                  ? "Stop Recording"
                  : "Start Recording"}
          </button>

          <button
            className="success"
            onClick={
              downloadTranscript
            }
            disabled={
              recording ||
              processing ||
              !transcript.trim()
            }
          >
            Save Transcript
          </button>

          <button
            className="warning"
            onClick={clearTranscript}
            disabled={
              recording ||
              processing
            }
          >
            Clear
          </button>
        </div>

        {error && (
          <div
            style={{
              marginTop: 12,
              padding: 10,
              borderRadius: 8,
              fontSize: 13,
              background: "#f3f4f6",
              wordBreak: "break-word",
            }}
          >
            {error}
          </div>
        )}

        <div className="output">
          {displayText ||
            "Speak to see transcription…"}
        </div>
      </div>
    </div>
  );
}