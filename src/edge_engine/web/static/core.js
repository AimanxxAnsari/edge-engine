// Shared pieces for every page: React handles, the server call and small formatters.
// React, ReactDOM and htm come from pinned <script> tags in index.html (D-045).

// False when the CDN scripts did not load; app.js then shows the offline note.
export const ready = Boolean(window.React && window.ReactDOM && window.htm);
export const html = ready ? htm.bind(React.createElement) : null;
export const { useState, useEffect, useRef, useMemo, useCallback } = window.React || {};

// The engine adapter (D-044): a Pyodide version would replace only this function.
export async function api(path, body) {
  const init = body === undefined
    ? {}
    : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
  let res;
  try {
    res = await fetch(path, init);
  } catch (e) {
    throw new Error("The server is not answering. Is edge-engine serve still running?");
  }
  const data = await res.json().catch(() => ({ error: `bad reply (${res.status})` }));
  if (!res.ok) throw new Error(data.error || `request failed (${res.status})`);
  return data;
}

// Move prompts list every legal move for the terminal; the page shows the first line only.
export const shortPrompt = (p) => p.split("\n")[0].split(" Legal:")[0];

export const fmtPoints = (x) => (Math.round(x * 100) / 100).toFixed(2);
