const fs = require("fs");
const path = require("path");

const TARGET_DIR = path.join(process.cwd(), "src", "frontend", "components", "drawer", "bible");
const TARGET_COMPONENT = path.join(TARGET_DIR, "AutoScriptureTab.svelte");

const TABS_FILE = path.join(process.cwd(), "src", "frontend", "values", "tabs.ts");
const TYPES_FILE = path.join(process.cwd(), "src", "types", "Tabs.ts");
const CONTENT_FILE = path.join(process.cwd(), "src", "frontend", "components", "drawer", "Content.svelte");
const NAV_FILE = path.join(process.cwd(), "src", "frontend", "components", "drawer", "Navigation.svelte");

const EN_JSON = path.join(process.cwd(), "public", "lang", "en.json");

console.log("Starting AutoScripture Integration Fix...");

try {
  // 1. Create directory if not exists
  if (!fs.existsSync(TARGET_DIR)) {
    fs.mkdirSync(TARGET_DIR, { recursive: true });
  }

  // 2. Write the NEW, non-freezing Component directly
  console.log("Creating AutoScriptureTab.svelte...");
  const svelteContent = `<script lang="ts">
import { onMount, onDestroy } from "svelte";
import { getReferenceFromSearchString } from "json-bible/lib/reference";
import { openScripture } from "../../../stores";

export let active: string = "";
export let searchValue: string = "";

let listening = false;
let transcript = "";
let lastVerseTime = Date.now();
let recognition: any;
let lastMatchedVerse = "";

let deviceId = "default";
let devices: MediaDeviceInfo[] = [];

onMount(async () => {
    try {
        const d = await navigator.mediaDevices.enumerateDevices();
        devices = d.filter(device => device.kind === 'audioinput');
        if (devices.length > 0 && deviceId === "default") {
            deviceId = devices[0].deviceId;
        }
    } catch (err) { }
    
    const SpeechRecognition = window.SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (SpeechRecognition) {
        recognition = new SpeechRecognition();
        recognition.continuous = true;
        recognition.interimResults = true;
        
        recognition.onresult = (event: any) => {
            let finalTranscript = '';
            for (let i = event.resultIndex; i < event.results.length; ++i) {
                if (event.results[i].isFinal) finalTranscript += event.results[i][0].transcript;
            }
            if (finalTranscript) {
                transcript = finalTranscript.trim();
                detectScripture(transcript);
            }
        };

        recognition.onend = () => {
            if (listening) {
                // Prevent freezing loop!
                setTimeout(() => {
                    if (listening && recognition) {
                        try { recognition.start(); } catch(e){}
                    }
                }, 500);
            }
        };
        
        recognition.onerror = (event: any) => {
            console.error("Speech recognition error", event.error);
            if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
                listening = false; 
            }
        };
    } else {
        transcript = "Speech Recognition API not supported in this browser.";
    }
});

onDestroy(() => {
    listening = false;
    if (recognition) {
        try { recognition.stop(); } catch(e){}
    }
});

function toggleListening() {
    if (!recognition) return;
    
    listening = !listening;
    if (listening) {
        try { recognition.start(); } catch(e){}
    } else {
        try { recognition.stop(); } catch(e){}
    }
}

function detectScripture(text: string) {
    if (Date.now() - lastVerseTime < 2000) return; 
    
    // Simple regex to catch Book Chapter:Verse
    const match = text.match(/\\b([1-3]?\\s*[A-Za-z]+)\\s+(\\d+)\\s*:\\s*(\\d+)\\b/i);
    
    if (match) {
        const reference = \`\${match[1]} \${match[2]}:\${match[3]}\`;
        
        if (reference !== lastMatchedVerse) {
            lastMatchedVerse = reference;
            lastVerseTime = Date.now();
            
            const parsed = getReferenceFromSearchString(reference);
            if (parsed && parsed.reference) {
                openScripture.set({
                    play: true,
                    book: parsed.reference.book,
                    chapter: parsed.reference.chapter,
                    verses: parsed.reference.verses
                });
            }
        }
    }
}
</script>

<div class="h-full flex flex-col p-6 gap-4 text-[var(--color)]">
    <div class="flex items-center justify-between">
        <h2 class="text-2xl font-bold">Voice to Scripture</h2>
        <div class="flex gap-2">
            <button 
                class="px-4 py-2 rounded text-white font-semibold transition-colors
                {listening ? 'bg-red-500 hover:bg-red-600' : 'bg-green-500 hover:bg-green-600'}"
                on:click={toggleListening}
            >
                {listening ? "Stop Listening" : "Start Listening"}
            </button>
        </div>
    </div>
    
    <div class="flex-1 bg-[var(--bg-1)] border border-[var(--border-color)] rounded-lg p-4 font-mono text-lg" style="overflow-y: auto;">
        {#if !transcript && !listening}
            <span style="opacity: 0.5;">Click "Start Listening" and speak a verse clearly (e.g. "John 3:16")</span>
        {:else if !transcript && listening}
            <span style="opacity: 0.5;">Listening via microphone...</span>
        {:else}
            {transcript}
        {/if}
    </div>
    
    {#if lastMatchedVerse}
        <div class="p-4 rounded-lg" style="background-color: var(--primary); color: white;">
            <strong>Playing:</strong> {lastMatchedVerse}
        </div>
    {/if}
</div>`;
  fs.writeFileSync(TARGET_COMPONENT, svelteContent);

  // 3. Update values/tabs.ts to properly label "AutoScripture" without "tabs." prefix!
  console.log("Patching values/tabs.ts...");
  let tabsContent = fs.readFileSync(TABS_FILE, "utf-8");
  // Overwrite if it exists from previous run, or add it
  if (tabsContent.includes("autoscripture:")) {
      tabsContent = tabsContent.replace(/autoscripture:\s*{[^}]+},?\n/, "");
  }
  tabsContent = tabsContent.replace(
      /functions:\s*{[^}]+}/,
      `autoscripture: { name: "AutoScripture", icon: "scripture", title: "Speech to text generation" },\n    $&`
  );
  fs.writeFileSync(TABS_FILE, tabsContent);

  // 4. Update types/Tabs.ts safely
  console.log("Patching types/Tabs.ts...");
  let typesContent = fs.readFileSync(TYPES_FILE, "utf-8");
  if (!typesContent.includes(`"autoscripture"`)) {
    typesContent = typesContent.replace(
      /export type DrawerTabIds =[^]+?\n/,
      (match) => match.replace(/\n$/, ` | "autoscripture"\n`)
    );
    fs.writeFileSync(TYPES_FILE, typesContent);
  }

  // 5. Update Content.svelte safely
  console.log("Patching Content.svelte...");
  let contentSvelte = fs.readFileSync(CONTENT_FILE, "utf-8");
  if (!contentSvelte.includes("AutoScriptureTab")) {
    contentSvelte = contentSvelte.replace(
      /import Timers from "\.\/timers\/Timers\.svelte"\n/,
      `import Timers from "./timers/Timers.svelte"\n    import AutoScriptureTab from "./bible/AutoScriptureTab.svelte"\n`
    );
    contentSvelte = contentSvelte.replace(
      /{:else if id === "functions"}/,
      `{:else if id === "autoscripture"}\n        <AutoScriptureTab {active} {searchValue} />\n    {:else if id === "functions"}`
    );
    fs.writeFileSync(CONTENT_FILE, contentSvelte);
  }

  // 6. Update Navigation.svelte safely
  console.log("Patching Navigation.svelte...");
  let navSvelte = fs.readFileSync(NAV_FILE, "utf-8");
  if (!navSvelte.includes("autoscripture")) {
    navSvelte = navSvelte.replace(
      /export let id: [^\n]+/,
      (match) => match + ` | "autoscripture"`
    );
    navSvelte = navSvelte.replace(
      /{:else if id === "functions"}/,
      `{:else if id === "autoscripture"}\n            <!-- No sub-navigation for AutoScripture -->\n        {:else if id === "functions"}`
    );
    fs.writeFileSync(NAV_FILE, navSvelte);
  }

  console.log("\\n✅ Integration FIX complete! Restart your FreeShow server (npm start).");
} catch (e) {
  console.error("❌ Error during integration:", e);
}
