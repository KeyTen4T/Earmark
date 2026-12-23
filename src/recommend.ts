// Personal "Surprise me" picks: sends the listener's history and a list of candidate books to an AI
// service the user has a key for, and gets back which candidate to suggest and why.
// The provider is recognised from the key itself, so Settings needs only one field.
import { fetchWithTimeout } from './fetch-timeout';
import { authorsShareSurname, titlesPlausiblyMatch } from './hardcover-api';
import { finishedGoneBooks, type FinishedMeta } from './shelf';

export type AiProvider = 'gemini' | 'groq' | 'xai';
export type HistoryItem = { title: string; author?: string; status: 'finished' | 'listening' | 'not started' | 'wants to listen'; percent?: number; rating?: number };
export type Candidate = { id: string; title: string; author?: string; genre?: string };
export type Recommendation = { id: string; reason: string };
export type KnownBook = { title: string; author?: string };

/** A library book as tasteHistory needs it: the per-book numbers and its title/author. */
export type TasteLibraryBook = {
  hash?: string;
  title: string;
  author?: string;
  status: 'finished' | 'listening' | 'not started';
  percent?: number;
};

export type TasteMeta = FinishedMeta;

/** Whether two books are the same title by the same author (missing authors leave the title to decide). */
function sameBook(a: KnownBook, b: KnownBook): boolean {
  if (!titlesPlausiblyMatch(a.title, b.title)) return false;
  if (!a.author || !b.author) return true;
  return authorsShareSurname(a.author, b.author);
}

/**
 * Whether a catalogue candidate is a book the listener already knows: same plausible title and, when
 * both sides name an author, a shared surname. "Dune Messiah" stays distinct from "Dune", while
 * "Dune (Unabridged)" matches "Dune".
 */
export function isKnownBook(candidate: KnownBook, known: KnownBook[]): boolean {
  return known.some((k) => sameBook(candidate, k));
}

/**
 * The listener's taste history for recommendations: library books being listened to or finished
 * (with their ratings), finished books that left TorBox (from meta), and books finished elsewhere.
 * Not-started books are left out, and duplicates (same title + author rule as isKnownBook) collapse
 * to the first source listed: library, then gone books, then read elsewhere.
 */
export function tasteHistory(input: {
  library: TasteLibraryBook[];
  meta: Record<string, TasteMeta>;
  readElsewhere: { title: string; author?: string; rating?: number }[];
  hiddenHashes?: string[];
}): HistoryItem[] {
  const { library, meta, readElsewhere, hiddenHashes = [] } = input;
  const out: HistoryItem[] = [];
  const add = (item: HistoryItem) => {
    if (!item.title.trim() || isKnownBook(item, out)) return;
    out.push(item);
  };

  for (const b of library) {
    if (b.status !== 'finished' && b.status !== 'listening') continue;
    const rating = meta[b.hash?.toLowerCase() ?? '']?.rating;
    add({
      title: b.title,
      author: b.author,
      status: b.status,
      ...(b.status === 'listening' && b.percent != null ? { percent: b.percent } : {}),
      ...(rating != null ? { rating } : {}),
    });
  }

  const libraryHashes = library.map((b) => b.hash ?? '').filter(Boolean);
  for (const gone of finishedGoneBooks(meta as Record<string, FinishedMeta>, libraryHashes, hiddenHashes)) {
    const rating = gone.meta.rating;
    add({
      title: gone.meta.title ?? '',
      author: gone.meta.author,
      status: 'finished',
      ...(rating != null ? { rating } : {}),
    });
  }

  for (const entry of readElsewhere) {
    const rating = entry.rating;
    add({
      title: entry.title,
      author: entry.author,
      status: 'finished',
      ...(rating != null ? { rating } : {}),
    });
  }

  return out;
}

/**
 * Without an AI key, prefer a random candidate whose author shares a surname with a finished or
 * listening book the listener rated 4+ (or left unrated); otherwise pick one at random from all.
 */
export function noKeyPick<T extends { author?: string }>(
  candidates: T[],
  history: HistoryItem[],
  random: () => number = Math.random,
): T | undefined {
  if (!candidates.length) return undefined;
  const loved = history.filter((h) =>
    (h.status === 'finished' || h.status === 'listening')
    && (h.rating == null || h.rating >= 4)
    && !!h.author);
  const preferred = candidates.filter((c) =>
    !!c.author && loved.some((h) => authorsShareSurname(c.author, h.author)));
  const list = preferred.length ? preferred : candidates;
  const i = Math.min(list.length - 1, Math.max(0, Math.floor(random() * list.length)));
  return list[i];
}

const PROVIDERS: Record<AiProvider, { name: string; base: string; prefer: RegExp[] }> = {
  gemini: { name: 'Gemini', base: 'https://generativelanguage.googleapis.com/v1beta', prefer: [/^gemini-flash-latest$/, /^gemini-[\d.]+-flash$/, /^gemini-.*flash/] },
  groq: { name: 'Groq', base: 'https://api.groq.com/openai/v1', prefer: [/gpt-oss-120b/, /gpt-oss-20b/, /llama-3\.3-70b/, /qwen/, /llama/] },
  xai: { name: 'Grok', base: 'https://api.x.ai/v1', prefer: [/^grok-[\d.]+-fast(?!.*reason)/, /^grok-[\d.]+$/, /^grok/] },
};
export const providerName = (p: AiProvider) => PROVIDERS[p].name;

/** Strips what tends to come along with a pasted key: spaces, line breaks, quotes, a "Bearer " prefix. */
export const cleanKey = (key: string) => key.replace(/^\s*bearer\s+/i, '').replace(/[\s"'`]+/g, '');

/**
 * Groq and Grok keys have fixed prefixes. Google's don't (older ones start "AIza", newer ones differ),
 * so anything else is treated as a Gemini key and Google gets to say whether it's valid.
 */
export function providerFor(key: string): AiProvider | null {
  const k = cleanKey(key);
  if (!k) return null;
  if (/^gsk_/.test(k)) return 'groq';
  if (/^xai-/.test(k)) return 'xai';
  return 'gemini';
}

type Fetcher = typeof fetch;

async function getJson(fetcher: Fetcher, url: string, init: RequestInit, who: string) {
  let res: Response;
  // An AI reply can take a while to generate, so this limit is deliberately longer than a plain API.
  try { res = await fetchWithTimeout(url, init, 60_000, fetcher); } catch { throw new Error(`Could not reach ${who}. Check your connection.`); }
  const json: any = await res.json().catch(() => null);
  if (!res.ok) {
    const said = typeof json?.error?.message === 'string' ? json.error.message.trim() : '';
    if (res.status === 401 || /API key not valid/i.test(said)) throw new Error(`${who} says that API key isn’t valid. Make a new one and paste it under Settings → Recommendations.`);
    // Not the key's fault, or not surely: a model blocked in the account, or a network the service won't serve.
    if (res.status === 403) throw new Error(`${who} refused the request. ${said || 'A VPN or a blocked network can cause this.'}`);
    if (res.status === 429) throw Object.assign(new Error(`${who} says you’ve hit its usage limit. Try again in a minute.`), { status: 429 });
    throw Object.assign(new Error(json?.error?.message ?? `${who} error (HTTP ${res.status})`), { status: res.status });
  }
  return json;
}

// The key goes in a header, never in the URL.
const authHeaders = (p: AiProvider, key: string): Record<string, string> =>
  p === 'gemini' ? { 'x-goog-api-key': key } : { Authorization: `Bearer ${key}` };

const modelCache = new Map<string, { model: string; light: string }>();
/** Gemini models that refused a thinking level, so it isn't sent to them again. */
const noThinkingLevel = new Set<string>();

/** A second, smaller model for checks. It answers sooner, and usage limits are counted per model. */
function lightModel(provider: AiProvider, usable: string[]): string | undefined {
  if (provider === 'groq') return usable.find((id) => /gpt-oss-20b/.test(id));
  if (provider !== 'gemini') return undefined;
  if (usable.includes('gemini-flash-lite-latest')) return 'gemini-flash-lite-latest';
  const version = (id: string) => Number(/^gemini-(\d+(?:\.\d+)?)-flash-lite$/.exec(id)?.[1] ?? 0);
  return usable.filter((id) => version(id) > 0).sort((a, b) => version(b) - version(a))[0];
}

/** Asks the service which models the key can use and picks a fast general one. Doubles as the key check. */
export async function pickModel(rawKey: string, fetcher: Fetcher = fetch): Promise<{ provider: AiProvider; model: string; light: string }> {
  const key = cleanKey(rawKey);
  const provider = providerFor(key);
  if (!provider) throw new Error('Paste an API key first.');
  const cached = modelCache.get(key);
  if (cached) return { provider, ...cached };
  const { base, prefer, name } = PROVIDERS[provider];
  const json = await getJson(fetcher, `${base}/models${provider === 'gemini' ? '?pageSize=200' : ''}`, { headers: authHeaders(provider, key) }, name);
  const ids: string[] = provider === 'gemini'
    ? (json?.models ?? []).filter((m: any) => (m.supportedGenerationMethods ?? []).includes('generateContent')).map((m: any) => String(m.name).replace(/^models\//, ''))
    : (json?.data ?? []).map((m: any) => String(m.id));
  const usable = ids.filter((id) => !/embed|whisper|tts|orpheus|guard|image|vision-preview|audio|live/i.test(id));
  const model = prefer.map((re) => usable.find((id) => re.test(id))).find(Boolean) ?? usable[0];
  if (!model) throw new Error(`${name} didn’t list any model this key can use.`);
  const light = lightModel(provider, usable) ?? model;
  modelCache.set(key, { model, light });
  return { provider, model, light };
}

export function buildPrompt(history: HistoryItem[], candidates: Candidate[], avoid: string[]) {
  const line = (h: HistoryItem) => {
    const bits: string[] = [h.status];
    if (h.status === 'listening' && h.percent != null) bits.push(`${Math.round(h.percent)}% through`);
    if (h.rating != null) bits.push(`rated ${h.rating}/5`);
    return `- ${h.title}${h.author ? ` by ${h.author}` : ''} (${bits.join(', ')})`;
  };
  return [
    'You recommend audiobooks. Choose exactly ONE book from CANDIDATES that this listener is most likely to love, judging by HISTORY.',
    'Favour authors and kinds of books the listener rated highly (4/5 or more) and is listening to now; books barely started and abandoned count for less.',
    'Never suggest a book they have finished or are listening to, nor another edition of one. Never choose a book that is already in HISTORY. Prefer something a little unexpected over the most obvious choice.',
    avoid.length ? `Do not choose any of these ids, they were just suggested: ${avoid.join(', ')}.` : '',
    'Answer with JSON only: {"id": "<candidate id>", "reason": "<one or two warm sentences to the listener saying why, naming a book from their history it connects to>"}',
    '',
    'HISTORY:',
    history.length ? history.slice(0, 80).map(line).join('\n') : '(nothing yet)',
    '',
    'CANDIDATES:',
    candidates.map((c) => `${c.id} | ${c.title}${c.author ? ` | ${c.author}` : ''}${c.genre ? ` | ${c.genre}` : ''}`).join('\n'),
  ].filter((l, i) => l !== '' || i > 3).join('\n');
}

/** Sends one prompt that asks for a JSON object. `out` is null when the answer holds no readable one. */
export async function askJson(rawKey: string, prompt: string, fetcher: Fetcher = fetch, temperature = 1, effort: 'low' | 'medium' = 'low', light = false): Promise<{ out: any; name: string }> {
  const key = cleanKey(rawKey);
  const picked = await pickModel(key, fetcher);
  const { provider } = picked;
  const model = light ? picked.light : picked.model;
  const { base, name } = PROVIDERS[provider];
  const headers = { 'Content-Type': 'application/json', ...authHeaders(provider, key) };
  let text: string;
  if (provider === 'gemini') {
    // Left alone, Gemini thinks at medium or high, which is slow. Every Gemini 3+ chat model takes LOW and MEDIUM
    // (not all take MINIMAL); older ones may refuse a level, so a refused request is sent once more without it.
    // No temperature: Google advises against lowering it on Gemini 3, and newer models ignore it.
    const send = (level: boolean) => getJson(fetcher, `${base}/models/${model}:generateContent`, {
      method: 'POST', headers,
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: 'application/json', ...(level ? { thinkingConfig: { thinkingLevel: effort.toUpperCase() } } : {}) },
      }),
    }, name);
    let json: any;
    if (noThinkingLevel.has(model)) json = await send(false);
    else {
      try { json = await send(true); } catch (e: any) {
        if (e?.status !== 400) throw e;
        json = await send(false);
        noThinkingLevel.add(model);
      }
    }
    text = (json?.candidates?.[0]?.content?.parts ?? []).map((p: any) => p?.text ?? '').join('');
  } else {
    const json = await getJson(fetcher, `${base}/chat/completions`, {
      method: 'POST', headers,
      // Reasoning counts against Groq's small per-minute token limit, so a long prompt asks for little of it.
      body: JSON.stringify({ model, temperature, response_format: { type: 'json_object' }, ...(/gpt-oss/.test(model) ? { reasoning_effort: effort } : {}), messages: [{ role: 'user', content: prompt }] }),
    }, name);
    text = json?.choices?.[0]?.message?.content ?? '';
  }
  const m = /\{[\s\S]*\}/.exec(text);
  let out: any = null;
  try { out = m ? JSON.parse(m[0]) : null; } catch { /* the caller says what was wrong */ }
  return { out, name };
}

/** Picks one candidate for this listener. Throws with a readable message if the service fails or answers nonsense. */
export async function recommend(key: string, history: HistoryItem[], candidates: Candidate[], avoid: string[] = [], fetcher: Fetcher = fetch): Promise<Recommendation> {
  if (!candidates.length) throw new Error('Nothing to choose from');
  key = cleanKey(key);
  const { out, name } = await askJson(key, buildPrompt(history, candidates, avoid), fetcher);
  const id = String(out?.id ?? '').trim();
  if (!candidates.some((c) => c.id === id)) throw new Error(`${name} didn’t pick a book from the list. Try again.`);
  return { id, reason: String(out?.reason ?? '').trim() };
}
