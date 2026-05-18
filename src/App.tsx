/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState, useRef } from "react";
import { Mic, MicOff, BookOpen, Activity, AlertCircle, Sparkles, Check, ChevronRight, Settings, X, Send } from "lucide-react";
import { parseBibleReference, normalizeTranscript } from "./parser";
import { detectVerseFromContext } from "./ai";
import { FreeshowConfig, defaultFreeshowConfig, sendToFreeshow } from "./freeshow";

export default function App() {
  const [isListening, setIsListening] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [lastDetected, setLastDetected] = useState<any>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isAiProcessing, setIsAiProcessing] = useState(false);
  const [suggestions, setSuggestions] = useState<any[]>([]);
  
  // FreeShow settings
  const [config, setConfig] = useState<FreeshowConfig>(defaultFreeshowConfig);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [integrationStatus, setIntegrationStatus] = useState<'idle' | 'sending' | 'success' | 'error'>('idle');

  const [microphones, setMicrophones] = useState<MediaDeviceInfo[]>([]);
  const [selectedMicId, setSelectedMicId] = useState<string>('');
  
  // Load config from local storage
  useEffect(() => {
    const saved = localStorage.getItem('freeshow_config');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
          // Automatic migration from old default to new FreeShow default
          if (parsed.url === 'http://localhost:5506' || parsed.url === 'http://127.0.0.1:8080/api/action' || (parsed.payloadTemplate && parsed.payloadTemplate.includes('"{{reference}}"'))) {
             saveConfig(defaultFreeshowConfig);
          } else {
             setConfig(parsed);
          }
      } catch (e) {
        console.error("Failed to parse saved config");
      }
    }
  }, []);

  // Save config to local storage
  const saveConfig = (newConfig: FreeshowConfig) => {
    setConfig(newConfig);
    localStorage.setItem('freeshow_config', JSON.stringify(newConfig));
  };
  
  // We use a ref to store the recognition instance so we can stop it
  const recognitionRef = useRef<any>(null);
  const lastResolvedMatchIndexRef = useRef<number>(0);
  const transcriptRef = useRef(transcript);

  // Keep transcriptRef up to date across renders for setInterval
  useEffect(() => {
    transcriptRef.current = transcript;
  }, [transcript]);

  // Load available microphones
  useEffect(() => {
    async function fetchMicrophones() {
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const audioInputs = devices.filter(device => device.kind === 'audioinput');
        setMicrophones(audioInputs);
        if (audioInputs.length > 0 && !selectedMicId) {
          // If there's a default, try to select it, otherwise the first one
          const defaultMic = audioInputs.find(d => d.deviceId === 'default');
          setSelectedMicId(defaultMic ? defaultMic.deviceId : audioInputs[0].deviceId);
        }
      } catch (err) {
        console.error("Error enumerating devices:", err);
      }
    }
    
    // Request permission once to ensure we get labels instead of empty strings
    if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
      navigator.mediaDevices.getUserMedia({ audio: true })
        .then((stream) => {
          fetchMicrophones();
          stream.getTracks().forEach(t => t.stop());
        })
        .catch(() => {
          // Fallback if permission is denied, still try to fetch what we can
          fetchMicrophones();
        });
    }
  }, []);

  // Hook to send to FreeShow when lastDetected changes
  useEffect(() => {
    if (lastDetected && config.enabled) {
      setIntegrationStatus('sending');
      sendToFreeshow(config, lastDetected.reference)
        .then(() => setIntegrationStatus('success'))
        .catch(() => setIntegrationStatus('error'));
    }
  }, [lastDetected, config]);

  useEffect(() => {
    // Stage 3 Contextual Buffering & AI trigger
    // Instead of waiting for a pause (debounce), we check every second
    // so we catch verses continuously while the speaker is talking.
    if (!isListening) return;
    
    let isFetching = false;
    
    const interval = setInterval(async () => {
      if (isFetching) return;
      
      const currentTranscript = transcriptRef.current;
      if (!currentTranscript) return;

      const startIndex = lastResolvedMatchIndexRef.current || 0;
      const unprocessedTranscript = currentTranscript.substring(startIndex);
      
      const words = unprocessedTranscript.split(/\s+/).filter(Boolean);
      // Grab the last ~30 words to send to AI if we have at least a few words
      const recentWords = words.slice(-30).join(" ");
      
      if (recentWords.length > 20) {
        const aiCheckPoint = currentTranscript.length;
        
        isFetching = true;
        setIsAiProcessing(true);
        
        try {
          const aiResult = await detectVerseFromContext(recentWords);
          
          if (aiResult) {
            // If regex matched something newer while AI was thinking, ignore AI result
            if (lastResolvedMatchIndexRef.current > aiCheckPoint) {
              return;
            }

            if (aiResult.confidence && aiResult.confidence >= 75) {
              setLastDetected((prevDetected: any) => {
                if (
                  !prevDetected || 
                  JSON.stringify(prevDetected.reference) !== JSON.stringify(aiResult.reference)
                ) {
                  console.log("HIGH CONFIDENCE SEMANTIC TRIGGER! Set activeScripture to:", aiResult.reference);
                  // Mark this portion of transcript as resolved
                  lastResolvedMatchIndexRef.current = Math.max(lastResolvedMatchIndexRef.current, aiCheckPoint);
                  return aiResult;
                }
                return prevDetected;
              });
            } else {
              setSuggestions((prev) => {
                const exists = prev.some(
                  (s) => JSON.stringify(s.reference) === JSON.stringify(aiResult.reference)
                );
                if (exists) return prev;
                // Add new suggestion to the top, keep max 5
                return [aiResult, ...prev].slice(0, 5);
              });
            }
          }
        } catch (err) {
          console.error(err);
        } finally {
          setIsAiProcessing(false);
          isFetching = false;
        }
      }
    }, 1500); // Check every 1.5 seconds

    return () => clearInterval(interval);
  }, [isListening]);

  useEffect(() => {
    // Setup SpeechRecognition
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setErrorMsg("Speech Recognition not supported in this browser. Try Chrome or Edge.");
      return;
    }

    const recognition = new SpeechRecognition();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = "en-US";

    recognition.onstart = () => {
      setIsListening(true);
      setErrorMsg(null);
    };
    recognition.onend = () => setIsListening(false);
    
    recognition.onerror = (event: any) => {
      console.error("Speech recognition error", event.error);
      setIsListening(false);
      setErrorMsg(`Browser blocked microphone. Please ensure permissions are granted in your browser settings (look for the camera/mic icon in the URL bar), then refresh the page.`);
    };
    
    recognition.onresult = (event: any) => {
      let fullTranscript = "";
      for (let i = 0; i < event.results.length; i++) {
        fullTranscript += event.results[i][0].transcript;
      }
      
      setTranscript(fullTranscript);
      
      // --- STAGE 1 & 2 PARSING MAGIC ---
      const detectedVerse = parseBibleReference(fullTranscript);
      if (detectedVerse) {
        setLastDetected((prevDetected: any) => {
          // Deduplication logic (Stage 3): Only update if it's a new verse
          if (
            !prevDetected || 
            JSON.stringify(prevDetected.reference) !== JSON.stringify(detectedVerse.reference)
          ) {
            console.log("MAGICAL TRIGGER! Set activeScripture to:", detectedVerse.reference);
            // Mark transcript as resolved up to this point so AI doesn't duplicate analysis
            lastResolvedMatchIndexRef.current = fullTranscript.length;
            return detectedVerse;
          }
          return prevDetected;
        });
      }
    };

    recognitionRef.current = recognition;

    return () => {
      recognition.stop();
    };
  }, []);

  const toggleListening = async () => {
    if (isListening) {
      recognitionRef.current?.stop();
    } else {
      try {
        // Explicitly request microphone permission to reliably trigger the browser prompt
        // as webkitSpeechRecognition sometimes fails to trigger it and throws 'not-allowed'.
        if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
          const constraints: MediaStreamConstraints = { 
            audio: selectedMicId ? { deviceId: { exact: selectedMicId } } : true 
          };
          const stream = await navigator.mediaDevices.getUserMedia(constraints);
          // Stop the stream immediately, since SpeechRecognition uses its own internal stream.
          // Getting this stream beforehand helps ensure permissions are granted and may hint
          // the browser to prioritize this device if possible.
          stream.getTracks().forEach(track => track.stop());
        }

        setErrorMsg(null);
        setTranscript("");
        setLastDetected(null);
        setSuggestions([]);
        lastResolvedMatchIndexRef.current = 0;
        
        recognitionRef.current?.start();
      } catch (err: any) {
        console.error("Microphone error:", err);
        setErrorMsg(`Microphone access blocked. Please click the icon in your browser URL bar to allow microphone access, then try again.`);
      }
    }
  };

  const clearAndRestart = () => {
    setTranscript("");
    setLastDetected(null);
    setSuggestions([]);
    lastResolvedMatchIndexRef.current = 0;
    if (isListening) {
      recognitionRef.current?.stop();
      setTimeout(() => {
        try {
          recognitionRef.current?.start();
        } catch (e) {
          console.error("Could not restart immediately:", e);
        }
      }, 300);
    }
  };

  return (
    <div className="min-h-screen bg-neutral-50 text-neutral-900 p-8 flex flex-col items-center">
      <div className="max-w-2xl w-full">
        <header className="mb-10 flex items-center justify-between">
          <div>
            <h1 className="text-3xl font-bold tracking-tight mb-2">Stage 1, 2 & 3: The "Brain" Sandbox</h1>
            <p className="text-neutral-500">
              Test the regex and AI semantic extraction logic independently.
            </p>
          </div>
          <button 
            onClick={() => setIsSettingsOpen(true)}
            className="p-2 bg-white border border-neutral-200 rounded-full text-neutral-500 hover:text-neutral-800 hover:bg-neutral-50 shadow-sm transition-all"
            title="Integration Settings"
          >
            <Settings size={20} />
          </button>
        </header>

        <div className="bg-white rounded-2xl shadow-sm border border-neutral-200 p-8 mb-6">
          <div className="flex items-center justify-between mb-8">
            <div className="flex items-center space-x-3">
              <div className={`p-3 rounded-full ${isListening ? 'bg-red-50 text-red-500 animate-pulse' : 'bg-neutral-100 text-neutral-400'}`}>
                {isListening ? <Activity size={24} /> : <MicOff size={24} />}
              </div>
              <div>
                <h2 className="text-lg font-semibold">{isListening ? "Listening..." : "Microphone Off"}</h2>
                <div className="flex items-center space-x-2 text-sm text-neutral-500">
                  <p>Try saying: "Let's open to John chapter three verse sixteen"</p>
                  {isAiProcessing && (
                    <span className="flex items-center space-x-1 text-purple-600 animate-pulse">
                      <Sparkles size={14} />
                      <span>AI Thinking...</span>
                    </span>
                  )}
                </div>
              </div>
            </div>
            
            <div className="flex items-center space-x-2">
              <button
                onClick={clearAndRestart}
                className="px-4 py-2.5 rounded-full font-medium transition-all bg-white border border-neutral-200 hover:bg-neutral-50 text-neutral-700 shadow-sm"
              >
                Clear
              </button>
              <button
                onClick={toggleListening}
                className={`px-6 py-2.5 rounded-full font-medium transition-all shadow-sm ${
                  isListening 
                    ? "bg-red-50 text-red-600 hover:bg-red-100 border border-red-100" 
                    : "bg-black hover:bg-neutral-800 text-white"
                }`}
              >
                {isListening ? "Stop listening" : "Start listening"}
              </button>
            </div>
          </div>

          {errorMsg && (
            <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-xl flex items-start space-x-3 text-red-700">
              <AlertCircle size={20} className="mt-0.5 shrink-0" />
              <div>
                <h3 className="font-semibold text-sm">Microphone Issue</h3>
                <p className="text-sm opacity-90">{errorMsg}</p>
                <p className="text-sm mt-2 opacity-80 leading-relaxed font-medium">To fix this, click the microphone/camera icon or "Site Information" icon in the very top left of your browser's URL address bar. Change "Microphone" to "Allow", and then refresh the page.</p>
                <p className="text-xs mt-2 opacity-70 italic">If you are inside the AI Studio preview window, open the preview in a new tab first.</p>
              </div>
            </div>
          )}

          <div className="space-y-6">
            {/* Live Transcript Box */}
            <div className="bg-neutral-50 rounded-xl p-4 border border-neutral-100">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-neutral-400">Live Transcript</span>
              </div>
              <p className="text-lg min-h-[4rem] text-neutral-700 font-medium">
                {transcript || (
                  <span className="text-neutral-300 italic">Words will appear here...</span>
                )}
              </p>
              
              {transcript && (
                 <div className="mt-4 pt-3 border-t border-neutral-200">
                    <span className="text-xs font-semibold uppercase tracking-wider text-neutral-400 block mb-1">Normalized Internal String (Stage 1)</span>
                    <p className="text-sm text-neutral-500 font-mono">
                      "{normalizeTranscript(transcript)}"
                    </p>
                 </div>
              )}
            </div>

            {/* Extracted Data Box */}
            <div className={`rounded-xl p-4 border transition-colors ${
              lastDetected 
                ? (lastDetected.debug?.confidence?.includes("AI") ? "bg-purple-50 border-purple-200" : "bg-blue-50 border-blue-200")
                : "bg-neutral-50 border-neutral-100"
            }`}>
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center space-x-2">
                  {lastDetected?.debug?.confidence?.includes("AI") ? (
                     <Sparkles size={18} className="text-purple-500" />
                  ) : (
                     <BookOpen size={18} className={lastDetected ? "text-blue-500" : "text-neutral-400"} />
                  )}
                  <span className={`text-xs font-semibold uppercase tracking-wider ${
                    lastDetected 
                      ? (lastDetected.debug?.confidence?.includes("AI") ? "text-purple-600" : "text-blue-600") 
                      : "text-neutral-400"
                  }`}>
                    FreeShow Data Payload ({lastDetected?.debug?.confidence || "Stage 2"})
                  </span>
                </div>

                {config.enabled && lastDetected && (
                  <div className="flex items-center space-x-1.5 text-xs font-medium">
                    {integrationStatus === 'sending' && (
                      <span className="text-amber-500 flex items-center"><Activity size={12} className="animate-pulse mr-1" /> Sending...</span>
                    )}
                    {integrationStatus === 'success' && (
                      <span className="text-green-600 flex items-center"><Check size={12} className="mr-1" /> Sent to FreeShow</span>
                    )}
                    {integrationStatus === 'error' && (
                      <div className="flex flex-col items-end">
                        <span className="text-red-500 flex items-center"><X size={12} className="mr-1" /> API Error</span>
                        <span className="text-red-400 text-[10px] mt-0.5 max-w-[200px] text-right">
                          (Failed to fetch: Your browser may be blocking HTTPS-to-HTTP local requests. See settings.)
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>
              
              {lastDetected ? (
                <div className="space-y-3">
                  <div className="flex items-baseline space-x-2">
                    <span className={`text-2xl font-bold ${lastDetected.debug?.confidence?.includes("AI") ? "text-purple-900" : "text-blue-900"}`}>
                      {lastDetected.reference.book} {lastDetected.reference.chapters[0]}:{lastDetected.reference.verses?.[0]?.[0]}
                    </span>
                  </div>
                  <pre className="bg-white/60 p-3 rounded-lg text-sm text-blue-800 font-mono overflow-x-auto">
                    {JSON.stringify(lastDetected.reference, null, 2)}
                  </pre>
                </div>
              ) : (
                <p className="text-sm text-neutral-500 py-2">
                  Waiting to detect a Bible reference...
                </p>
              )}
            </div>

            {/* AI Suggestions Box (Stage 3) */}
            {suggestions.length > 0 && (
              <div className="rounded-xl p-4 border transition-colors bg-purple-50 border-purple-200">
                <div className="flex items-center space-x-2 mb-3">
                  <Sparkles size={18} className="text-purple-500" />
                  <span className="text-xs font-semibold uppercase tracking-wider text-purple-600">
                    AI Paraphrase Suggestions (Select one)
                  </span>
                </div>
                <div className="space-y-2">
                  {suggestions.map((suggestion, index) => {
                    const isSelected = 
                      lastDetected && 
                      JSON.stringify(lastDetected.reference) === JSON.stringify(suggestion.reference);

                    return (
                      <button
                        key={index}
                        onClick={() => setLastDetected(suggestion)}
                        className={`w-full text-left flex items-center justify-between p-3 rounded-lg border transition-all ${
                          isSelected
                            ? "bg-purple-600 outline-none border-transparent text-white shadow-md"
                            : "bg-white border-purple-100 hover:border-purple-300 text-purple-900 hover:shadow-sm"
                        }`}
                      >
                        <div>
                          <p className={`font-semibold ${isSelected ? "text-white" : "text-purple-900"}`}>
                            {suggestion.reference.book} {suggestion.reference.chapters[0]}:{suggestion.reference.verses[0]?.[0]}
                          </p>
                          <p className={`text-xs mt-0.5 ${isSelected ? "text-purple-200" : "text-purple-500"} line-clamp-1`}>
                            {suggestion.confidence ? `${suggestion.confidence}% confidence. ` : ''}Matched from: "{suggestion.debug.originalMatch}"
                          </p>
                        </div>
                        {isSelected ? (
                          <div className="flex-shrink-0 ml-2 flex items-center justify-center bg-white/20 rounded-full w-6 h-6">
                            <Check size={14} className="text-white" />
                          </div>
                        ) : (
                          <ChevronRight size={18} className="text-purple-400 flex-shrink-0 ml-2" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Settings Modal */}
      {isSettingsOpen && (
        <div className="fixed inset-0 z-50 flex flex-col">
          {/* Backdrop */}
          <div 
            className="absolute inset-0 bg-neutral-900/60 backdrop-blur-sm transition-opacity cursor-pointer" 
            onClick={() => setIsSettingsOpen(false)}
          ></div>
          
          <div className="flex-1 overflow-y-auto p-0 sm:p-6 flex flex-col justify-end sm:justify-center items-center relative z-10 pointer-events-none">
            <div 
              className="bg-white sm:rounded-2xl shadow-xl w-full max-w-lg flex flex-col border-t sm:border border-neutral-200 animate-in slide-in-from-bottom sm:slide-in-from-bottom-0 sm:fade-in sm:zoom-in-95 duration-200 max-h-[90vh] sm:max-h-full pointer-events-auto rounded-t-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-5 py-4 border-b border-neutral-100 flex items-center justify-between bg-neutral-50/50 rounded-t-2xl flex-shrink-0">
                <h2 className="text-lg font-semibold flex items-center text-neutral-800">
                  <Send size={18} className="mr-2 text-blue-500" />
                  API Integration Settings
                </h2>
                <button 
                  onClick={(e) => {
                    e.preventDefault();
                    setIsSettingsOpen(false);
                  }}
                  className="p-2 -mr-2 text-neutral-500 hover:text-neutral-800 hover:bg-neutral-100 rounded-full transition-colors flex items-center justify-center"
                  aria-label="Close"
                >
                  <X size={24} />
                </button>
              </div>
              
              <div className="p-5 sm:p-6 space-y-6 overflow-y-auto overscroll-contain">
              <div className="bg-blue-50 border border-blue-100 rounded-xl p-4 text-sm text-blue-900 leading-relaxed">
                <p className="font-semibold mb-2">How to connect to FreeShow:</p>
                <ol className="list-decimal pl-5 space-y-1">
                  <li>Open <strong>FreeShow</strong> on this computer.</li>
                  <li>Go to <strong>Settings</strong> &gt; <strong>Connections</strong>.</li>
                  <li>Enable the <strong>WebSocket/REST API</strong>.</li>
                  <li>Use the default settings below or adjust if your FreeShow port is different.</li>
                </ol>
                <div className="mt-3 bg-red-100/50 border border-red-200 rounded p-3 text-red-800">
                  <p className="font-semibold mb-1 text-sm">⚠️ Fixing "Failed to fetch" (Mixed Content)</p>
                  <div className="text-xs">
                    Because this preview is hosted securely on the web (HTTPS), browsers block it from talking to FreeShow (HTTP/localhost) for security. 
                    <strong className="block mt-1">To connect to FreeShow natively, export this app and run it locally:</strong>
                    <ol className="list-decimal pl-5 mt-1 space-y-0.5 font-medium">
                      <li>Click the "Settings" or "Export" icon (top right).</li>
                      <li>Click "Download ZIP".</li>
                      <li>Extract it and open your terminal.</li>
                      <li>Run <code>npm install</code> then <code>npm run dev</code>.</li>
                      <li>Open the `http://localhost` link in your browser!</li>
                    </ol>
                  </div>
                </div>
              </div>

              <div className="space-y-4">
                <div>
                  <h3 className="font-semibold text-neutral-800 text-sm mb-1">Microphone Input</h3>
                  <select
                    value={selectedMicId}
                    onChange={(e) => setSelectedMicId(e.target.value)}
                    className="w-full px-3 py-2 border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 bg-white shadow-sm text-sm"
                  >
                    {microphones.length === 0 && <option value="">Default Microphone</option>}
                    {microphones.map(mic => (
                      <option key={mic.deviceId} value={mic.deviceId}>
                        {mic.label || `Microphone ${mic.deviceId.substring(0, 5)}...`}
                      </option>
                    ))}
                  </select>
                  <p className="text-xs text-neutral-500 mt-1">
                    Note: The browser's speech recognition engine may ignore this and use your system default audio input. If you have issues, change your system's default microphone.
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-between p-4 border border-neutral-200 rounded-xl">
                <div>
                  <h3 className="font-semibold text-blue-900">Enable Webhook API</h3>
                  <p className="text-sm text-blue-700 mt-1">Send a REST request to FreeShow (or others) when a verse is detected.</p>
                </div>
                <label className="relative inline-flex items-center cursor-pointer">
                  <input 
                    type="checkbox" 
                    className="sr-only peer"
                    checked={config.enabled}
                    onChange={(e) => saveConfig({...config, enabled: e.target.checked})}
                  />
                  <div className="w-11 h-6 bg-neutral-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-blue-600"></div>
                </label>
              </div>

              <div className={config.enabled ? "opacity-100" : "opacity-50 pointer-events-none"}>
                <div className="space-y-4">
                  <div>
                    <label className="block text-sm font-medium text-neutral-700 mb-1">
                      Endpoint URL
                    </label>
                    <input 
                      type="text" 
                      value={config.url}
                      onChange={(e) => saveConfig({...config, url: e.target.value})}
                      className="w-full px-3 py-2 border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 font-mono text-sm"
                      placeholder="http://127.0.0.1:5505"
                    />
                    <p className="text-xs text-neutral-500 mt-1">Variables available for GET URLs: {'{{book}}'}, {'{{chapter}}'}, {'{{verse}}'}</p>
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-neutral-700 mb-1">
                      HTTP Method / Connection
                    </label>
                    <select
                      value={config.method}
                      onChange={(e) => saveConfig({...config, method: e.target.value as any})}
                      className="w-full px-3 py-2 border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 bg-white"
                    >
                      <option value="TCP_SOCKET">TCP Socket (Default FreeShow port 5505)</option>
                      <option value="SOCKET">Socket.IO</option>
                      <option value="WEBSOCKET">WebSocket (ws://)</option>
                      <option value="POST">POST (REST)</option>
                      <option value="GET">GET</option>
                    </select>
                  </div>

                  {(config.method === 'POST' || config.method === 'SOCKET' || config.method === 'WEBSOCKET' || config.method === 'TCP_SOCKET') && (
                    <div>
                      <label className="block text-sm font-medium text-neutral-700 mb-1">
                        JSON Payload Template
                      </label>
                      <textarea 
                        value={config.payloadTemplate}
                        onChange={(e) => saveConfig({...config, payloadTemplate: e.target.value})}
                        rows={6}
                        className="w-full px-3 py-2 border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 font-mono text-sm leading-relaxed"
                        placeholder={`{\n  "action": "start_scripture",\n  "reference": "{{bookNumber}}.{{chapter}}.{{verse}}"\n}`}
                      />
                      <p className="text-xs text-neutral-500 mt-1">
                        Use {'{{bookNumber}}'}, {'{{book}}'}, {'{{chapter}}'}, {'{{verse}}'} or {'{{reference}}'} to inject verse details into the JSON body.
                      </p>
                    </div>
                  )}

                </div>
              </div>
            </div>

              <div className="px-5 py-4 sm:px-6 bg-neutral-50 border-t border-neutral-100 flex justify-end flex-shrink-0 sm:rounded-b-2xl pb-8 sm:pb-4">
                <button 
                  onClick={(e) => {
                    e.preventDefault();
                    setIsSettingsOpen(false);
                  }}
                  className="w-full sm:w-auto px-6 py-3 sm:py-2.5 bg-neutral-900 text-white rounded-lg sm:rounded-md hover:bg-neutral-800 font-medium transition-colors text-base sm:text-sm shadow-sm"
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
