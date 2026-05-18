import { io, Socket } from 'socket.io-client';

export interface FreeshowConfig {
  enabled: boolean;
  url: string;
  method: 'GET' | 'POST' | 'SOCKET' | 'WEBSOCKET' | 'TCP_SOCKET';
  payloadTemplate: string;
}

export const defaultFreeshowConfig: FreeshowConfig = {
  enabled: false,
  url: '127.0.0.1:5505',
  method: 'TCP_SOCKET',
  payloadTemplate: '{\n  "action": "start_scripture",\n  "reference": "{{bookNumber}}.{{chapter}}.{{verse}}"\n}'
};

let currentSocket: Socket | null = null;
let currentSocketUrl: string | null = null;

function getSocket(url: string): Socket {
  if (currentSocket && currentSocketUrl === url) {
    return currentSocket;
  }
  
  if (currentSocket) {
    currentSocket.disconnect();
  }
  
  currentSocketUrl = url;
  currentSocket = io(url, { reconnection: true, transports: ['websocket', 'polling'] });
  
  currentSocket.on('connect', () => {
    console.log('Connected to FreeShow via Socket.IO!');
  });
  
  currentSocket.on('disconnect', () => {
    console.log('Disconnected from FreeShow');
  });
  
  currentSocket.on('error', (err) => {
    console.error('FreeShow Socket error:', err);
  });
  
  return currentSocket;
}

const BIBLE_BOOK_NUMBERS: Record<string, number> = {
  "Genesis": 1, "Exodus": 2, "Leviticus": 3, "Numbers": 4, "Deuteronomy": 5, "Joshua": 6, "Judges": 7, "Ruth": 8,
  "1 Samuel": 9, "2 Samuel": 10, "1 Kings": 11, "2 Kings": 12, "1 Chronicles": 13, "2 Chronicles": 14, "Ezra": 15, "Nehemiah": 16, "Esther": 17,
  "Job": 18, "Psalms": 19, "Psalm": 19, "Proverbs": 20, "Ecclesiastes": 21, "Song of Solomon": 22, "Isaiah": 23, "Jeremiah": 24, "Lamentations": 25,
  "Ezekiel": 26, "Daniel": 27, "Hosea": 28, "Joel": 29, "Amos": 30, "Obadiah": 31, "Jonah": 32, "Micah": 33, "Nahum": 34, "Habakkuk": 35, "Zephaniah": 36,
  "Haggai": 37, "Zechariah": 38, "Malachi": 39,
  "Matthew": 40, "Mark": 41, "Luke": 42, "John": 43, "Acts": 44, "Romans": 45, "1 Corinthians": 46, "2 Corinthians": 47, "Galatians": 48, "Ephesians": 49,
  "Philippians": 50, "Colossians": 51, "1 Thessalonians": 52, "2 Thessalonians": 53, "1 Timothy": 54, "2 Timothy": 55, "Titus": 56, "Philemon": 57,
  "Hebrews": 58, "James": 59, "1 Peter": 60, "2 Peter": 61, "1 John": 62, "2 John": 63, "3 John": 64, "Jude": 65, "Revelation": 66
};

export async function sendToFreeshow(config: FreeshowConfig, reference: any) {
  if (!config.enabled || !config.url) return;

  try {
    const book = reference.book || "";
    const chapter = reference.chapters?.[0] || "";
    const verse = reference.verses?.[0]?.[0] || "";
    const bookNumber = BIBLE_BOOK_NUMBERS[book] || 1;

    const replacePlaceholders = (str: string) => {
      // By default, FreeShow uses JSON Bible format which supports text queries like "John 3:16"
      // or "1.1.1" index format (bookNumber.chapter.verse).
      // We send "Book Chapter:Verse" as a readable text query.
      const readableReference = `${book} ${chapter}:${verse}`.trim();
      return str
        .replace(/{{book}}/g, book)
        .replace(/{{bookNumber}}/g, String(bookNumber))
        .replace(/{{chapter}}/g, String(chapter))
        .replace(/{{verse}}/g, String(verse))
        .replace(/{{reference}}/g, readableReference);
    };

    const finalUrl = config.method === 'GET' 
      ? replacePlaceholders(config.url) 
      : config.url;

    if (config.method === 'SOCKET') {
      const socket = getSocket(finalUrl);
      const payloadStr = replacePlaceholders(config.payloadTemplate);
      console.log("Sending via FreeShow socket.io:", payloadStr);
      // Bitfocus companion sends the JSON data as a string inside the 'data' event!
      socket.emit('data', payloadStr);
      return "OK";
    }

    if (config.method === 'TCP_SOCKET') {
      const payloadStr = replacePlaceholders(config.payloadTemplate);
      console.log("Sending via raw TCP socket:", payloadStr);
      // @ts-ignore
      const net = typeof window !== 'undefined' && window.require ? window.require('net') : undefined;
      if (net) {
        const client = new net.Socket();
        
        let host = '127.0.0.1';
        let port = 5505;
        const match = config.url.match(/(?:tcp:\/\/)?([a-zA-Z0-9.-]+):(\d+)/i);
        if (match) {
          host = match[1];
          port = parseInt(match[2], 10);
        }
        
        client.on('error', (err: any) => console.error("TCP Socket Error:", err));
        client.connect(port, host, () => {
           console.log("Connected to FreeShow TCP socket.");
           client.write(payloadStr + "\n");
           client.end();
        });
      } else {
        console.warn("TCP socket requires Electron to work. Since this is in browser, TCP is disabled. Please run via 'npm run electron:dev' or use the built exe.");
        alert("TCP Socket requires running inside the AutoScripture Desktop app (Electron), not the web browser.");
      }
      return "OK";
    }

    if (config.method === 'WEBSOCKET') {
      const payloadStr = replacePlaceholders(config.payloadTemplate);
      const wsUrl = finalUrl.replace(/^http/, 'ws'); 
      console.log("Sending via FreeShow raw WebSocket:", wsUrl, payloadStr);
      try {
        const ws = new WebSocket(wsUrl);
        ws.onopen = () => {
          ws.send(payloadStr);
          setTimeout(() => ws.close(), 1000);
        };
        ws.onerror = (e) => {
          console.error("FreeShow raw WebSocket error:", e);
        };
      } catch (err) {
        console.error("FreeShow raw WebSocket connection failed:", err);
      }
      return "OK";
    }

    const requestInit: RequestInit = {
      method: config.method,
      headers: {},
      mode: 'cors',
    };

    if (config.method === 'POST' && config.payloadTemplate) {
      requestInit.body = replacePlaceholders(config.payloadTemplate);
      requestInit.headers = {
        'Content-Type': 'application/json',
      };
    }

    let response;
    try {
      response = await fetch(finalUrl, requestInit);
    } catch (err) {
      console.warn("Standard fetch failed, possibly CORS. Attempting no-cors mode...", err);
      const fallbackInit: RequestInit = {
        method: config.method,
        mode: 'no-cors',
      };
      if (config.method === 'POST' && config.payloadTemplate) {
        fallbackInit.body = replacePlaceholders(config.payloadTemplate);
        fallbackInit.headers = {
          'Content-Type': 'text/plain',
        };
      }
      try {
        response = await fetch(finalUrl, fallbackInit);
      } catch (fallbackErr) {
        console.error("FreeShow fallback API error:", fallbackErr);
        throw fallbackErr;
      }
    }

    if (response.type === 'opaque') {
      return "OK";
    }

    if (!response.ok) {
      console.error("FreeShow API error:", response.status, response.statusText);
      throw new Error(`FreeShow API returned ${response.status}`);
    }
    
    return await response.text();
  } catch (error) {
    console.error("Failed to trigger FreeShow integration:", error);
    throw error;
  }
}
