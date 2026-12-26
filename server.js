// GRANDMA.EXE — the personal agent that knits your GitHub into the world's
// ugliest sweater, then tells you what to fix first.
// Built during Fly.io Hack-mas (26 Dec 2026 – 1 Jan 2027).
// Zero dependencies. Runs on a Fly.io Sprite. Uses Sprites connectors
// (GitHub for the yarn, OpenRouter for the verdict when configured) through
// the gateway — no API key or OAuth token ever enters the Sprite.
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');

const PORT = process.env.PORT || 8080;
const MEMORY_FILE = process.env.MEMORY_FILE || path.join(__dirname, 'grandma-memory.json');
const MODEL = process.env.OPENROUTER_MODEL || 'openai/gpt-4o-mini';

// ---------- persistent personal memory (the Sprite disk survives sleeps) ----------
function loadMemory() {
  try { return JSON.parse(fs.readFileSync(MEMORY_FILE, 'utf8')); }
  catch { return { sweaters: [], notes: [] }; }
}
function saveMemory(m) { try { fs.writeFileSync(MEMORY_FILE, JSON.stringify(m, null, 2)); } catch {} }

// ---------- Sprites connector discovery ----------
// Inside a Sprite: `sprite-env connectors find openrouter --json` returns the
// gateway base URL for this Sprite. Outside (local dev) it simply fails and
// Grandma falls back to her own knitting-basket wisdom, clearly labelled.
const connectorCache = {};
function discoverConnector(provider = 'openrouter') {
  const envUrl = process.env[provider.toUpperCase() + '_GATEWAY_URL'];
  if (envUrl) return Promise.resolve({ gateway: envUrl.replace(/\/$/, ''), source: 'env' });
  const hit = connectorCache[provider];
  if (hit && Date.now() - hit.at < 60_000) return Promise.resolve(hit.value);
  return (async () => {
    // Primary: gateway list endpoint inside the Sprite (Sprites 2).
    try {
      const r = await fetch('http://sprite.internal/v1/gateway/list', { signal: AbortSignal.timeout(5000) });
      if (r.ok) {
        const j = await r.json();
        const conn = (j.connections || []).find(c =>
          c.provider === provider || c.connector?.provider === provider ||
          (provider === 'google-gemini' && c.provider === 'gemini'));
        const gw = conn?.gateway_base_url || conn?.connector?.gateway_base_url;
        if (gw) {
          const value = { gateway: String(gw).replace(/\/$/, ''), source: 'gateway-list', match: 'connected' };
          connectorCache[provider] = { at: Date.now(), value };
          return value;
        }
      }
    } catch {}
    return new Promise((resolve) => {
    execFile('sprite-env', ['connectors', 'find', provider], { timeout: 6000 }, (err, stdout) => {
      let value = null;
      if (!err && stdout) {
        try {
          const j = JSON.parse(stdout);
          const cand = (j.candidates || []).find(x => x.match === 'connected');
          const c = cand?.connector || j.connector || j;
          const gw = c.gateway_base_url || c.gateway_url || j.gateway_base_url;
          if (((cand && cand.match === 'connected') || j.match === 'connected' || !j.match) && gw) {
            value = { gateway: String(gw).replace(/\/$/, ''), source: 'sprite-env', match: j.match || 'connected' };
          }
        } catch {}
      }
      connectorCache[provider] = { at: Date.now(), value };
      resolve(value);
    });
    });
  })();
}

// Fetch GitHub data through the Sprites GitHub connector when granted
// (OAuth token stays in the org, never on the Sprite); public API otherwise.
async function githubJSON(pathname) {
  const conn = await discoverConnector('github');
  const attempts = [];
  if (conn?.gateway) attempts.push({ url: conn.gateway + pathname, via: 'Sprites connector (GitHub OAuth, token never on Sprite)' });
  attempts.push({ url: 'https://api.github.com' + pathname, via: 'GitHub public API (connector not granted to this Sprite)' });
  let last = null;
  for (const a of attempts) {
    try {
      const r = await fetch(a.url, {
        headers: { 'User-Agent': 'grandma-exe-hackmas', Accept: 'application/vnd.github+json' },
        signal: AbortSignal.timeout(12000),
      });
      last = { status: r.status, via: a.via };
      if (r.ok) return { status: r.status, data: await r.json(), via: a.via };
      if (r.status === 404 && a.via.includes('connector')) continue;
      if (r.status === 404) return last;
    } catch (e) { last = { status: 0, via: a.via, error: String(e.message || e) }; }
  }
  return last;
}

// File each finished sweater pattern in Box through the Sprites Box connector
// (Hack-mas partner; OAuth token stays in the org, never on the Sprite).
async function savePatternToBox(login, payload) {
  const conn = await discoverConnector('box');
  if (!conn?.gateway) return { saved: false, via: 'Box connector not granted to this Sprite' };
  try {
    const name = `grandma-sweater-${login}-${new Date().toISOString().slice(0, 10)}.json`;
    const form = new FormData();
    form.append('attributes', JSON.stringify({ name, parent: { id: '0' } }));
    form.append('file', new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }), name);
    for (const suffix of ['/2.0/files/content', '/files/content']) {
      const r = await fetch(conn.gateway + suffix, { method: 'POST', body: form, signal: AbortSignal.timeout(15000) });
      if (r.status === 404 || r.status === 405) continue;
      const text = await r.text();
      if (r.ok || r.status === 409) {
        let id = null; try { id = JSON.parse(text).entries?.[0]?.id || null; } catch {}
        return { saved: true, via: 'Sprites connector (Box OAuth, token never on Sprite)', file: name, box_file_id: id, status: r.status };
      }
      return { saved: false, via: 'Box connector', status: r.status, error: text.slice(0, 200) };
    }
    return { saved: false, via: 'Box connector', error: 'upload path not found on gateway' };
  } catch (e) { return { saved: false, via: 'Box connector', error: String(e.message || e) }; }
}

// Same filing cabinet, Google Drive edition, through the Sprites connector.
async function savePatternToDrive(login, payload) {
  for (const provider of ['google-drive', 'google_drive', 'drive', 'google']) {
    const conn = await discoverConnector(provider);
    if (!conn?.gateway) continue;
    try {
      const name = `grandma-sweater-${login}-${new Date().toISOString().slice(0, 10)}.json`;
      const boundary = 'grandma' + Date.now();
      const body =
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
        JSON.stringify({ name, mimeType: 'application/json' }) +
        `\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n` +
        JSON.stringify(payload, null, 2) + `\r\n--${boundary}--`;
      for (const suffix of ['/upload/drive/v3/files?uploadType=multipart', '/drive/v3/files?uploadType=multipart', '/upload/v3/files?uploadType=multipart']) {
        const r = await fetch(conn.gateway + suffix, {
          method: 'POST',
          headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
          body, signal: AbortSignal.timeout(15000),
        });
        if (r.status === 404 || r.status === 405) continue;
        const text = await r.text();
        if (r.ok) {
          let id = null; try { id = JSON.parse(text).id || null; } catch {}
          return { saved: true, via: 'Sprites connector (Google Drive OAuth, token never on Sprite)', file: name, drive_file_id: id, status: r.status };
        }
        return { saved: false, via: 'Google Drive connector', status: r.status, error: text.slice(0, 200) };
      }
      return { saved: false, via: 'Google Drive connector', error: 'upload path not found on gateway' };
    } catch (e) { return { saved: false, via: 'Google Drive connector', error: String(e.message || e) }; }
  }
  return { saved: false, via: 'Google Drive connector not granted to this Sprite' };
}

async function savePattern(login, payload) {
  const box = await savePatternToBox(login, payload);
  if (box.saved) return box;
  const drive = await savePatternToDrive(login, payload);
  return drive.saved ? drive : { saved: false, attempts: [box, drive] };
}

async function askGrandmaGemini(prompt) {
  for (const provider of ['gemini', 'google-gemini', 'google']) {
    const conn = await discoverConnector(provider);
    if (!conn?.gateway) continue;
    const models = [process.env.GEMINI_MODEL || 'gemini-3.8-flash', 'gemini-3.5-flash-lite'];
    for (const model of models) {
      for (const prefix of ['/v1beta', '']) {
        try {
          const r = await fetch(`${conn.gateway}${prefix}/models/${model}:generateContent`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: 'You are GRANDMA.EXE, a gloriously tacky holiday-sweater knitting personal agent. Be warm, funny, specific, and genuinely useful. Max 110 words.' }] },
              contents: [{ parts: [{ text: prompt }] }],
              generationConfig: { maxOutputTokens: 300, temperature: 0.9 },
            }),
            signal: AbortSignal.timeout(20000),
          });
          if (r.status === 404) continue;
          if (!r.ok) break;
          const j = await r.json();
          const text = j.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('').trim();
          if (text) return { text, model, via: 'Sprites connector (Google Gemini, key never on Sprite)' };
        } catch { break; }
      }
    }
    return { error: 'gemini connector reachable but model call failed' };
  }
  return null;
}

async function askGrandmaLLM(prompt) {
  const gemini = await askGrandmaGemini(prompt);
  if (gemini?.text) return gemini;
  const conn = await discoverConnector();
  if (!conn || !conn.gateway) return null;
  // Gateway forwards the path after the connection id to the provider.
  // OpenRouter's API is /api/v1/chat/completions; connectors usually expose
  // the versioned base, so try the short path first, then the long one.
  for (const suffix of ['/chat/completions', '/v1/chat/completions', '/api/v1/chat/completions']) {
    try {
      const r = await fetch(conn.gateway + suffix, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }, // NO Authorization: gateway attaches it
        body: JSON.stringify({
          model: MODEL, max_tokens: 260, temperature: 0.9,
          messages: [
            { role: 'system', content: 'You are GRANDMA.EXE, a gloriously tacky holiday-sweater knitting personal agent. Be warm, funny, specific, and genuinely useful. Never mention you are an AI model. Max 110 words.' },
            { role: 'user', content: prompt },
          ],
        }),
        signal: AbortSignal.timeout(20000),
      });
      if (r.status === 404) continue;
      if (!r.ok) return { error: `connector HTTP ${r.status}` };
      const j = await r.json();
      const text = j.choices?.[0]?.message?.content?.trim();
      if (text) return { text, model: j.model || MODEL, via: 'Sprites connector (OpenRouter, key never on Sprite)' };
    } catch (e) { return { error: String(e.message || e) }; }
  }
  return { error: 'connector gateway path not found' };
}

// ---------- sweater maths: your GitHub, knitted ----------
const YARN = { JavaScript:'#f7df1e', TypeScript:'#3178c6', Python:'#3776ab', Rust:'#dea584', Go:'#00add8', Ruby:'#cc342d', Java:'#b07219', 'C++':'#f34b7d', C:'#555555', Shell:'#89e051', HTML:'#e34c26', CSS:'#663399', PHP:'#4F5D95', Swift:'#f05138', Kotlin:'#a97bff', Solidity:'#aa6746', Vue:'#41b883' };
function hash(s) { let h = 2166136261; for (const ch of s) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
function rng(seed) { let a = seed; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

function knitPattern(user, repos) {
  const langs = {};
  let stars = 0, forks = 0, issues = 0;
  for (const r of repos) {
    stars += r.stargazers_count || 0; forks += r.forks_count || 0; issues += r.open_issues_count || 0;
    if (r.language) langs[r.language] = (langs[r.language] || 0) + 1;
  }
  const topLangs = Object.entries(langs).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const rand = rng(hash(user.login + ':' + repos.length + ':' + stars));
  const palette = ['#c8102e', '#0b6e2f', '#ffd700', '#7b2d8b', '#ff6b35', '#00a8a8', '#ff2e88'];
  const rows = [];
  const motifs = ['🦌', '⛄', '🎄', '🔔', '⭐', '🍬', '🧦', '🕯️', '🦃', '🎅'];
  for (let i = 0; i < 9; i++) {
    const lang = topLangs[i % Math.max(1, topLangs.length)];
    rows.push({
      bg: palette[Math.floor(rand() * palette.length)],
      motif: motifs[Math.floor(rand() * motifs.length)],
      yarn: lang ? (YARN[lang[0]] || '#eeeeee') : '#eeeeee',
      label: lang ? lang[0] : 'mystery yarn',
      sequins: Math.floor(rand() * 14),
    });
  }
  const ugliness = Math.min(100, Math.round(
    38 + topLangs.length * 7 + Math.min(20, issues) + Math.min(12, forks) + (stars > 100 ? 8 : stars / 12)
  ));
  const mothHoles = Math.min(12, issues);
  const priorities = [...repos]
    .filter(r => (r.open_issues_count || 0) > 0)
    .sort((a, b) => (b.open_issues_count - a.open_issues_count) || (b.stargazers_count - a.stargazers_count))
    .slice(0, 3)
    .map(r => ({ repo: r.name, issues: r.open_issues_count, stars: r.stargazers_count, url: r.html_url }));
  return { stars, forks, issues, topLangs, rows, ugliness, mothHoles, priorities, repoCount: repos.length };
}

function fallbackVerdict(user, k) {
  const lang = k.topLangs[0]?.[0] || 'mystery yarn';
  const fix = k.priorities[0]
    ? `First, darn the biggest moth hole: ${k.priorities[0].issues} open issues on ${k.priorities[0].repo}.`
    : 'No moth holes at all — suspiciously tidy. Go start something gloriously unfinished.';
  return `Oh, ${user.login}. ${k.repoCount} repos, ${k.stars} sequin-stars, and a whole skein of ${lang}. ` +
    `I knitted every language into clashing rows and the ugliness meter screamed ${k.ugliness}/100. ` +
    `${fix} Wear it to the office party. Tell them Grandma made it. Tell them Grandma is watching.`;
}

// ---------- HTTP ----------
function send(res, code, body, type = 'application/json') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}
function readBody(req) {
  return new Promise((resolve) => {
    let d = ''; req.on('data', c => { d += c; if (d.length > 20000) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(d || '{}')); } catch { resolve({}); } });
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname === '/api/health') {
      const [gh, or, box, drive, gemini] = await Promise.all([discoverConnector('github'), discoverConnector('openrouter'), discoverConnector('box'), discoverConnector('google-drive'), discoverConnector('gemini')]);
      return send(res, 200, {
        ok: true, agent: 'GRANDMA.EXE', built_during: 'Fly.io Hack-mas 26 Dec 2026 – 1 Jan 2027',
        connectors: {
          github: gh ? { connected: true, source: gh.source } : { connected: false },
          openrouter: or ? { connected: true, source: or.source } : { connected: false },
          box: box ? { connected: true, source: box.source } : { connected: false },
          google_drive: drive ? { connected: true, source: drive.source } : { connected: false },
          google_gemini: gemini ? { connected: true, source: gemini.source } : { connected: false },
        },
        connector: (gemini || drive || box || gh) ? { provider: gemini ? 'google-gemini' : drive ? 'google-drive' : box ? 'box' : 'github', connected: true, source: (gemini || drive || box || gh).source }
          : { provider: 'box', connected: false, note: 'connector not granted to this Sprite yet — public API + basket wisdom active' },
        memory_sweaters: loadMemory().sweaters.length,
      });
    }
    if (url.pathname === '/api/knit' && req.method === 'POST') {
      const { username } = await readBody(req);
      const clean = String(username || '').trim().replace(/^@/, '');
      if (!/^[A-Za-z0-9-]{1,39}$/.test(clean)) return send(res, 400, { error: 'Give Grandma a real GitHub username, dear.' });
      const [uRes, rRes] = await Promise.all([
        githubJSON(`/users/${clean}`),
        githubJSON(`/users/${clean}/repos?per_page=100&sort=updated`),
      ]);
      if (uRes.status === 404) return send(res, 404, { error: `No GitHub user called ${clean}. Grandma checked twice.` });
      if (!uRes.data || !rRes.data) return send(res, 502, { error: `GitHub said ${uRes.status}/${rRes.status}. The yarn is tangled; try again.` });
      const user = uRes.data; const repos = rRes.data;
      const k = knitPattern(user, repos);
      const llm = await askGrandmaLLM(
        `Knit a verdict for GitHub user ${user.login}: ${k.repoCount} public repos, ${k.stars} total stars, ` +
        `top languages ${k.topLangs.map(l => l[0]).join(', ') || 'none'}, ${k.issues} open issues (moth holes), ` +
        `ugliness score ${k.ugliness}/100. Name the single most useful next action` +
        (k.priorities[0] ? ` (biggest moth hole: ${k.priorities[0].repo} with ${k.priorities[0].issues} open issues)` : '') +
        `. End with one line they can post with the sweater photo.`);
      const verdict = llm?.text || fallbackVerdict(user, k);
      const mem = loadMemory();
      const previous = mem.sweaters.filter(s => s.login === user.login).slice(-1)[0] || null;
      mem.sweaters.push({ login: user.login, at: new Date().toISOString(), ugliness: k.ugliness, stars: k.stars, issues: k.issues });
      saveMemory(mem);
      const boxSave = await savePattern(user.login, { agent: 'GRANDMA.EXE', user: user.login, knit: k, verdict });
      return send(res, 200, {
        user: { login: user.login, name: user.name, avatar: user.avatar_url, followers: user.followers, public_repos: user.public_repos },
        knit: k, verdict, data_source: uRes.via, pattern_filed: boxSave,
        verdict_source: llm?.text ? llm.via : 'Grandma\'s own basket (LLM connector not configured)',
        model: llm?.model || null,
        memory: previous ? `Grandma remembers: last sweater for ${user.login} scored ${previous.ugliness}/100 on ${previous.at.slice(0, 10)}. ${k.ugliness >= previous.ugliness ? 'Uglier than ever. Growth.' : 'Slightly tasteful now. We can fix that.'}` : `First sweater Grandma has knitted for ${user.login}. It will not be the last.`,
      });
    }
    if (url.pathname === '/api/remember' && req.method === 'POST') {
      const { note } = await readBody(req);
      const clean = String(note || '').trim().slice(0, 280);
      if (!clean) return send(res, 400, { error: 'Empty note, dear.' });
      const mem = loadMemory(); mem.notes.push({ at: new Date().toISOString(), note: clean }); saveMemory(mem);
      return send(res, 200, { ok: true, notes: mem.notes.length, reply: 'Pinned to the fridge with a magnet shaped like a reindeer. Grandma will remember — this Sprite disk survives sleeps.' });
    }
    if (url.pathname === '/' || url.pathname === '/index.html') {
      return send(res, 200, fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8'), 'text/html; charset=utf-8');
    }
    return send(res, 404, { error: 'Grandma has no such drawer.' });
  } catch (e) { return send(res, 500, { error: String(e.message || e) }); }
});
if (require.main === module) server.listen(PORT, () => console.log(`GRANDMA.EXE knitting on :${PORT}`));
module.exports = { knitPattern, fallbackVerdict, hash };
