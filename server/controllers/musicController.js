'use strict';

const ytdlp = require('../services/ytdlpService');
const cache = require('../services/cacheService');

// TTL Constants (in milliseconds)
const TTL_SEARCH   = 15 * 60 * 1000;        // 15 minutes
const TTL_STREAM   = 2  * 60 * 60 * 1000;   // 2 hours
const TTL_SIMILAR  = 2  * 60 * 60 * 1000;   // 2 hours  (was 12h — short so variety rotates)
const TTL_TRENDING = 24 * 60 * 60 * 1000;   // 24 hours

// ─── Similar Songs — Query Intelligence ──────────────────────────────────────

/**
 * Extract meaningful tokens from a track title for smarter query building.
 * Strips noise words, brackets, feat. tags, and pulls genre/mood/era signals.
 */
function extractTitleTokens(title = '') {
  // Remove bracketed extras: (Official Video), [HD], (Lyrics), (Full Song), etc.
  let clean = title
    .replace(/\((?:official|lyrics?|video|audio|hd|full|song|feat\.?.*?|ft\.?.*?|mv|visualizer|remaster.*?|explicit)[^)]*\)/gi, '')
    .replace(/\[(?:official|lyrics?|video|audio|hd|full|song|feat\.?.*?|ft\.?.*?|mv|visualizer|remaster.*?|explicit)[^\]]*\]/gi, '')
    .replace(/feat\.?\s+\S+/gi, '')
    .replace(/ft\.?\s+\S+/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  // Known genre/mood/era keywords to preserve
  const signalWords = [
    'lofi','lo-fi','chill','sad','happy','romantic','motivational','workout',
    'jazz','blues','rock','pop','hip hop','hiphop','rap','rnb','r&b','soul',
    'classical','folk','indie','metal','punk','reggae','country','disco','funk',
    'electronic','edm','house','techno','synthwave','acoustic','unplugged',
    'bollywood','hindi','punjabi','tamil','telugu','malayalam','bengali',
    'remix','mashup','cover','live','unplugged'
  ];

  const foundSignals = signalWords.filter(w =>
    title.toLowerCase().includes(w)
  );

  // Pull core words (3+ chars, not stopwords)
  const stopwords = new Set(['the','and','for','with','from','that','this','feat','official','video','audio','full','song','lyrics','music']);
  const coreWords = clean
    .toLowerCase()
    .replace(/[^\w\s]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length >= 3 && !stopwords.has(w))
    .slice(0, 4);

  return { clean, coreWords, signals: foundSignals };
}

/**
 * Detect likely language/region from artist name and title.
 * Returns a modifier string for search queries.
 */
function detectRegion(title = '', artist = '') {
  const combined = `${title} ${artist}`.toLowerCase();
  if (/\b(hindi|bollywood|kumar|singh|sharma|kishore|lata|rafi|arijit|armaan|jubin|neha|atif)\b/.test(combined)) return 'hindi bollywood';
  if (/\b(punjabi|diljit|sidhu|moosewala|ap dhillon)\b/.test(combined)) return 'punjabi';
  if (/\b(tamil|telugu|kannada|malayalam|kollywood|tollywood)\b/.test(combined)) return 'indian regional';
  if (/\b(k-pop|kpop|bts|blackpink|twice|stray kids|aespa|ive|nct)\b/.test(combined)) return 'k-pop';
  return '';
}

/**
 * Build 5 diverse search query angles for a given track.
 * Each angle targets a different discovery dimension.
 */
function buildSimilarityQueries(title, artist, duration) {
  const { clean, coreWords, signals } = extractTitleTokens(title);
  const region = detectRegion(title, artist);

  // Era/decade detection from title
  const decadeMatch = title.match(/\b(19[6-9]\d|20[0-2]\d)\b/);
  const era = decadeMatch ? decadeMatch[1] : '';

  // Duration bucket: short < 3min, long > 7min → affects "vibe"
  const durBucket = duration > 420 ? 'extended' : duration < 180 ? 'short' : '';

  const cleanArtist = artist.replace(/\s*-\s*Topic$/, '').trim();
  const titleCore   = coreWords.join(' ') || clean.split(' ').slice(0, 3).join(' ');
  const signalStr   = signals.slice(0, 2).join(' ');

  const queries = [];

  // Angle 1 — "Fans also liked" style: artist + mood/genre signals
  queries.push({
    q: [cleanArtist, signalStr || 'songs', 'playlist'].filter(Boolean).join(' '),
    weight: 3
  });

  // Angle 2 — Title-core similarity: search by the cleaned title keywords
  queries.push({
    q: [titleCore, cleanArtist, 'similar'].filter(Boolean).join(' '),
    weight: 3
  });

  // Angle 3 — Genre/mood discovery: signals or fallback to "music like"
  if (signalStr) {
    queries.push({
      q: [signalStr, region || '', 'songs mix'].filter(Boolean).join(' ').trim(),
      weight: 2
    });
  } else {
    queries.push({
      q: `songs like ${clean.split(' ').slice(0, 3).join(' ')}`,
      weight: 2
    });
  }

  // Angle 4 — Regional/era crossover
  const regionEra = [region, era, 'hits'].filter(Boolean).join(' ');
  queries.push({
    q: regionEra || `${cleanArtist} best songs`,
    weight: 2
  });

  // Angle 5 — Pure discovery: completely different angle — "people who like X also like"
  // Uses title core + a randomised discovery modifier to avoid echo-chamber
  const discoveryMods = ['vibes', 'mood', 'top tracks', 'essentials', 'hidden gems'];
  const mod = discoveryMods[Math.floor(Math.random() * discoveryMods.length)];
  queries.push({
    q: [signalStr || titleCore, region || '', mod].filter(Boolean).join(' ').trim(),
    weight: 1
  });

  return queries;
}

/**
 * Score, deduplicate, and diversify a pool of results from multiple queries.
 * - Max 2 tracks per artist
 * - Exclude the currently playing track (currentId)
 * - Weighted sort so higher-confidence angle results rank higher
 * - Shuffle within same-weight tier for variety across sessions
 */
function buildDiversePool(pools, currentId, maxResults = 20) {
  const seen    = new Set();
  const byArtist = new Map();
  const scored  = [];

  // Flatten with scores
  for (const { results, weight } of pools) {
    for (const track of results) {
      if (!track?.id || seen.has(track.id)) continue;
      if (track.id === currentId) continue;
      seen.add(track.id);

      const artistKey = (track.author || '').toLowerCase().replace(/\s*-\s*topic$/i, '').trim();
      const artistCount = byArtist.get(artistKey) || 0;
      if (artistCount >= 2) continue;          // Max 2 per artist
      byArtist.set(artistKey, artistCount + 1);

      // Small random jitter within weight tier prevents identical order on re-fetch
      scored.push({ track, score: weight + Math.random() * 0.5 });
    }
  }

  // Sort by score descending
  scored.sort((a, b) => b.score - a.score);

  return scored.slice(0, maxResults).map(s => s.track);
}

// ─── Controller Functions ─────────────────────────────────────────────────────

async function searchMusic(req, res) {
  try {
    const { q } = req.query;
    if (!q || !q.trim()) {
      return res.status(400).json({ success: false, error: 'Query parameter "q" is required.' });
    }

    const queryKey = q.trim().toLowerCase();
    const cacheKey = `search:${queryKey}`;
    const cachedData = cache.get(cacheKey);

    if (cachedData) {
      console.log(`[Music-Cache] Hit for search: "${queryKey}"`);
      return res.json({ success: true, data: cachedData, cached: true });
    }

    console.log(`[Music] Searching for: "${q}"`);
    const results = await ytdlp.searchYouTube(q.trim(), 20);
    cache.set(cacheKey, results, TTL_SEARCH);
    res.json({ success: true, data: results });
  } catch (err) {
    console.error('[Music] searchMusic error:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
}

async function trendingMusic(req, res) {
  try {
    const today = new Date().toISOString().split('T')[0];
    const cacheKey = `music:recommendations:${today}`;
    const cachedTrending = cache.get(cacheKey);

    if (cachedTrending) {
      console.log('[Music-Cache] Hit for curated daily recommendations');
      return res.json({ success: true, data: cachedTrending, cached: true });
    }

    console.log('[Music] Fetching curated daily recommendations...');

    const queries = [
      'Mukesh, Rafi, Kishore Kumar, Lata Mangeshkar, Asha Bhosle hits',
      'Kumar Sanu, Udit Narayan, Alka Yagnik hits',
      'Arijit Singh, Armaan Malik, Jubin Nautiyal hits'
    ];

    const fetchPromises = queries.map(async (query) => {
      try {
        const results = await ytdlp.searchYouTube(query, 15);
        const shuffled = results.sort(() => 0.5 - Math.random());
        return shuffled.slice(0, 4).map(item => ({ ...item, category: query }));
      } catch (e) {
        console.error(`[Music] Failed to fetch for ${query}:`, e.message);
        return [];
      }
    });

    const resultsArray = await Promise.all(fetchPromises);
    const finalList = resultsArray.flat();
    cache.set(cacheKey, finalList, TTL_TRENDING);
    res.json({ success: true, data: finalList });
  } catch (err) {
    console.error('[Music] trendingMusic error:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
}

async function streamMusic(req, res) {
  try {
    const { id, browser } = req.query;
    if (!id || !id.trim()) {
      return res.status(400).json({ success: false, error: 'Video ID parameter "id" is required.' });
    }

    const videoId  = id.trim();
    const browserId = browser ? browser.trim() : '';
    const cacheKey  = `stream:${videoId}:${browserId}`;
    const cachedUrl = cache.get(cacheKey);

    if (cachedUrl) {
      console.log(`[Music-Cache] Hit for stream ID: ${videoId}`);
      return res.json({ success: true, url: cachedUrl, cached: true });
    }

    console.log(`[Music] Extracting stream URL for ID: ${videoId}`);
    const streamUrl = await ytdlp.getStreamUrl(videoId, browserId);
    cache.set(cacheKey, streamUrl, TTL_STREAM);
    res.json({ success: true, url: streamUrl });
  } catch (err) {
    console.error('[Music] streamMusic error:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
}

/**
 * GET /api/music/similar
 * Query params: title, artist, id (current video id to exclude), duration (seconds)
 *
 * Algorithm:
 *   1. Build 5 diverse search queries from title/artist/signals (parallel fan-out)
 *   2. Run all queries concurrently with Promise.allSettled
 *   3. Score + deduplicate + diversity-enforce (max 2 per artist)
 *   4. Return top 20 recommendations
 */
async function getSimilarSongs(req, res) {
  try {
    const { title, artist, id: currentId, duration } = req.query;

    if (!title || !title.trim()) {
      return res.status(400).json({ success: false, error: 'Query parameter "title" is required.' });
    }

    const titleStr    = title.trim();
    const artistStr   = (artist || '').trim();
    const durationSec = parseFloat(duration) || 0;

    // Cache key includes title+artist — duration not included so minor metadata
    // variance doesn't bust the cache unnecessarily
    const cacheKey = `similar:v2:${titleStr.toLowerCase()}:${artistStr.toLowerCase()}`;
    const cached   = cache.get(cacheKey);

    if (cached) {
      console.log(`[Music-Cache] Hit for similar: "${titleStr}"`);
      // Return a freshly shuffled slice of the cached pool for variety on repeated calls
      const shuffled = [...cached].sort(() => 0.5 - Math.random());
      return res.json({ success: true, data: shuffled.slice(0, 20), cached: true });
    }

    // Build query angles
    const angles = buildSimilarityQueries(titleStr, artistStr, durationSec);
    console.log(`[Music-Similar] Fan-out for "${titleStr}" by "${artistStr}":`);
    angles.forEach((a, i) => console.log(`  [${i + 1}] (w=${a.weight}) "${a.q}"`));

    // Run all angles concurrently — 8 results each (5×8 = up to 40 raw candidates)
    const settled = await Promise.allSettled(
      angles.map(({ q }) => ytdlp.searchYouTube(q, 8))
    );

    // Pair results with their weights, skip failed angles gracefully
    const pools = angles.map(({ weight }, i) => ({
      weight,
      results: settled[i].status === 'fulfilled' ? (settled[i].value || []) : []
    }));

    const totalRaw = pools.reduce((sum, p) => sum + p.results.length, 0);
    console.log(`[Music-Similar] Raw candidates: ${totalRaw} from ${pools.filter(p => p.results.length).length} angles`);

    const recommendations = buildDiversePool(pools, currentId || '', 20);
    console.log(`[Music-Similar] Final diverse pool: ${recommendations.length} tracks`);

    // Cache the full pool; clients get a shuffled slice each call
    cache.set(cacheKey, recommendations, TTL_SIMILAR);

    res.json({ success: true, data: recommendations });
  } catch (err) {
    console.error('[Music] getSimilarSongs error:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
}

async function streamVideo(req, res) {
  try {
    const { id, format, browser } = req.query;
    if (!id || !id.trim()) {
      return res.status(400).json({ success: false, error: 'Video ID parameter "id" is required.' });
    }

    const videoId   = id.trim();
    const formatId  = format  ? format.trim()  : '';
    const browserId = browser ? browser.trim() : '';
    const cacheKey  = `video-stream:${videoId}:${formatId}:${browserId}`;
    const cachedUrl = cache.get(cacheKey);

    if (cachedUrl) {
      console.log(`[Music-Cache] Hit for video stream ID: ${videoId}`);
      return res.json({ success: true, url: cachedUrl, cached: true });
    }

    console.log(`[Music] Extracting video stream URL for ID: ${videoId}`);
    const streamUrl = await ytdlp.getVideoStreamUrl(videoId, formatId, browserId);
    cache.set(cacheKey, streamUrl, TTL_STREAM);
    res.json({ success: true, url: streamUrl });
  } catch (err) {
    console.error('[Music] streamVideo error:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
}

module.exports = {
  searchMusic,
  trendingMusic,
  streamMusic,
  streamVideo,
  getSimilarSongs
};
