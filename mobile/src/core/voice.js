// Optional dictation through the Web Speech API. Not every Android/iOS WebView
// exposes it, so the composer hides the button when unsupported.

export function speechSupported() {
  return Boolean(globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition);
}

export function createDictation({ onResult, onEnd, onError, language = navigator.language || 'en-US' } = {}) {
  const Recognition = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
  if (!Recognition) return null;
  const recognition = new Recognition();
  recognition.lang = language;
  recognition.interimResults = true;
  recognition.continuous = false;
  recognition.onresult = (event) => {
    let text = '';
    let final = false;
    for (let i = event.resultIndex; i < event.results.length; i++) {
      text += event.results[i][0].transcript;
      if (event.results[i].isFinal) final = true;
    }
    if (onResult) onResult(text, final);
  };
  recognition.onerror = (event) => {
    if (onError) onError(event.error || 'dictation failed');
  };
  recognition.onend = () => {
    if (onEnd) onEnd();
  };
  return {
    start() {
      try {
        recognition.start();
        return true;
      } catch {
        return false;
      }
    },
    stop() {
      try {
        recognition.stop();
      } catch {}
    },
    abort() {
      try {
        recognition.abort();
      } catch {}
    },
  };
}
