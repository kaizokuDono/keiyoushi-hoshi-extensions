/// <reference path="../../hoshi.d.ts" />

// MangaDex: JSON REST API example (converted from Keiyoushi's MangaDex.kt).
//
// Shows how a Hoshi extension talks to a clean JSON API instead of scraping
// HTML: pagination via offset/limit, language selection via settings.language,
// relationship flattening for covers/authors, chapter feed filtering, and
// MangaDex@Home image server resolution.

var API_BASE = 'https://api.mangadex.org';
var WEB_BASE = 'https://mangadex.org';
var COVERS_BASE = 'https://uploads.mangadex.org/covers';
var PAGE_SIZE = 20; // MangaDex.kt: MANGA_LIMIT
var FEED_PAGE_SIZE = 500; // MangaDex.kt: the chapter feed's limit
var MAX_FEED_PAGES = 20; // a guard, so a huge title cannot loop forever

var DEFAULT_HEADERS = {
  Accept: 'application/json',
  Referer: WEB_BASE + '/',
  // MangaDex's API answers a browser-shaped User-Agent with a redirect to a
  // block page, and asks clients to name themselves instead.
  'User-Agent': 'Hoshi/1.0 (+https://github.com/Abenezer-Fekadu/Hoshi)',
};

// Map Hoshi/BCP-47 lowercase tags to MangaDex API codes (mirrors MangaDex.kt).
var DEX_LANG_MAP = {
  'zh-hans': 'zh',
  'zh-hant': 'zh-hk',
  fil: 'tl',
  'es-419': 'es-la',
};

function getDexLang() {
  var lang = (typeof settings !== 'undefined' && settings && settings.language)
    ? String(settings.language).toLowerCase()
    : 'en';
  if (!lang || lang === 'all') return null;
  return DEX_LANG_MAP[lang] || lang;
}

function encodeParams(pairs) {
  var parts = [];
  for (var i = 0; i < pairs.length; i++) {
    parts.push(encodeURIComponent(pairs[i][0]) + '=' + encodeURIComponent(String(pairs[i][1])));
  }
  return parts.join('&');
}

function pickLocalized(obj, preferred) {
  if (!obj || typeof obj !== 'object') return '';
  if (preferred && obj[preferred]) return obj[preferred];
  if (obj.en) return obj.en;
  if (obj['ja-ro']) return obj['ja-ro'];
  if (obj['ko-ro']) return obj['ko-ro'];
  var keys = Object.keys(obj);
  return keys.length ? obj[keys[0]] : '';
}

function extractTitle(attrs, dexLang) {
  var t = pickLocalized(attrs.title, dexLang);
  if (t) return t;
  var alts = attrs.altTitles || [];
  for (var i = 0; i < alts.length; i++) {
    if (dexLang && alts[i][dexLang]) return alts[i][dexLang];
    if (alts[i].en) return alts[i].en;
  }
  return 'Untitled';
}

function findCoverUrl(manga) {
  var rels = manga.relationships || [];
  for (var i = 0; i < rels.length; i++) {
    if (rels[i].type === 'cover_art' && rels[i].attributes && rels[i].attributes.fileName) {
      return COVERS_BASE + '/' + manga.id + '/' + rels[i].attributes.fileName + '.512.jpg';
    }
  }
  return undefined;
}

function findAuthors(manga) {
  var names = [];
  var rels = manga.relationships || [];
  for (var i = 0; i < rels.length; i++) {
    var rel = rels[i];
    if ((rel.type === 'author' || rel.type === 'artist') && rel.attributes && rel.attributes.name) {
      if (names.indexOf(rel.attributes.name) < 0) {
        names.push(rel.attributes.name);
      }
    }
  }
  return names.length ? names.join(', ') : undefined;
}

function mapStatus(status) {
  if (status === 'ongoing') return 'ongoing';
  if (status === 'completed') return 'completed';
  if (status === 'hiatus') return 'hiatus';
  return 'unknown';
}

function mapMangaEntry(manga, dexLang) {
  var entry = {
    id: manga.id,
    type: 'manga',
    title: extractTitle(manga.attributes || {}, dexLang),
  };
  var cover = findCoverUrl(manga);
  if (cover) entry.cover = cover;
  return entry;
}

async function fetchMangaList(params, page, contentRatings) {
  var dexLang = getDexLang();
  var offset = Math.max(0, (page - 1) * PAGE_SIZE);
  // Kotlin's default preference is "up to erotica"; a chosen rating wins.
  var ratings = (contentRatings && contentRatings.length)
    ? contentRatings
    : ['safe', 'suggestive', 'erotica'];
  var query = [
    ['limit', PAGE_SIZE],
    ['offset', offset],
    ['includes[]', 'cover_art'],
    ['hasAvailableChapters', 'true'],
  ];
  for (var r = 0; r < ratings.length; r++) query.push(['contentRating[]', ratings[r]]);
  query = query.concat(params);

  if (dexLang) {
    query.push(['availableTranslatedLanguage[]', dexLang]);
  }

  var resp = await http.get(API_BASE + '/manga?' + encodeParams(query), {
    headers: DEFAULT_HEADERS,
  });
  var json = resp.json();
  var items = json.data || [];
  var entries = [];
  for (var i = 0; i < items.length; i++) {
    entries.push(mapMangaEntry(items[i], dexLang));
  }
  var total = typeof json.total === 'number' ? json.total : offset + items.length;
  return {
    entries: entries,
    hasNextPage: offset + items.length < total,
  };
}

function buildChapterLabel(attrs) {
  var parts = [];
  if (attrs.volume) parts.push('Vol.' + attrs.volume);
  if (attrs.chapter) parts.push('Ch.' + attrs.chapter);
  var head = parts.length ? parts.join(' ') : 'Oneshot';
  if (attrs.title) return head + ' - ' + attrs.title;
  return head;
}

async function fetchChapters(mangaId, dexLang) {
  var units = [];
  for (var page = 0; page < MAX_FEED_PAGES; page++) {
    var offset = page * FEED_PAGE_SIZE;
    // chapterFeedUrl() in MangaDex.kt. Kotlin orders newest first and the app
    // flips it; Hoshi wants the first chapter first, so it is asked for that
    // way round. Every content rating is allowed here: the title has already
    // been chosen, so its own chapters are not filtered again.
    var query = [
      ['limit', FEED_PAGE_SIZE],
      ['offset', offset],
      ['order[volume]', 'asc'],
      ['order[chapter]', 'asc'],
      ['includeFuturePublishAt', '0'],
      ['includeUnavailable', '0'],
      ['contentRating[]', 'safe'],
      ['contentRating[]', 'suggestive'],
      ['contentRating[]', 'erotica'],
      ['contentRating[]', 'pornographic'],
    ];
    if (dexLang) {
      query.push(['translatedLanguage[]', dexLang]);
    }
    var resp = await http.get(
      API_BASE + '/manga/' + encodeURIComponent(mangaId) + '/feed?' + encodeParams(query),
      { headers: DEFAULT_HEADERS },
    );
    var json = resp.json();
    var data = json.data || [];
    for (var i = 0; i < data.length; i++) {
      var ch = data[i];
      var attrs = ch.attributes || {};
      if (attrs.externalUrl || attrs.pages === 0) continue;
      var unit = {
        id: ch.id,
        title: buildChapterLabel(attrs),
      };
      var chNum = parseFloat(attrs.chapter);
      if (!isNaN(chNum)) unit.number = chNum;
      var volNum = parseFloat(attrs.volume);
      if (!isNaN(volNum)) unit.volume = volNum;
      if (attrs.publishAt) unit.publishedAt = String(attrs.publishAt).slice(0, 10);
      units.push(unit);
    }
    var total = typeof json.total === 'number' ? json.total : 0;
    if (offset + data.length >= total || data.length === 0) break;
  }
  return units;
}

// ---------------------------------------------------------------------------
// Filters — Filters.kt
// ---------------------------------------------------------------------------

// The tag ids are uuids, so they are read from the API rather than written out
// here: the list then stays right when MangaDex adds a tag.
var tagCache = null;

async function fetchTags() {
  if (tagCache) return tagCache;
  var resp = await http.get(API_BASE + '/manga/tag', { headers: DEFAULT_HEADERS });
  var groups = { genre: [], theme: [], format: [], content: [] };
  var data = resp.json().data || [];
  for (var i = 0; i < data.length; i++) {
    var attrs = data[i].attributes || {};
    var name = pickLocalized(attrs.name, 'en');
    if (!name || !groups[attrs.group]) continue;
    groups[attrs.group].push({ value: data[i].id, label: name });
  }
  for (var key in groups) {
    groups[key].sort(function (a, b) { return a.label < b.label ? -1 : a.label > b.label ? 1 : 0; });
  }
  tagCache = groups;
  return groups;
}

var ORIGINAL_LANGUAGES = [
  { value: 'ja', label: 'Japanese (manga)' },
  { value: 'zh', label: 'Chinese (manhua)' },
  { value: 'ko', label: 'Korean (manhwa)' },
];

var CONTENT_RATINGS = [
  { value: 'safe', label: 'Safe' },
  { value: 'suggestive', label: 'Suggestive' },
  { value: 'erotica', label: 'Erotica' },
  { value: 'pornographic', label: 'Pornographic' },
];

var DEMOGRAPHICS = [
  { value: 'none', label: 'None' },
  { value: 'shounen', label: 'Shounen' },
  { value: 'shoujo', label: 'Shoujo' },
  { value: 'seinen', label: 'Seinen' },
  { value: 'josei', label: 'Josei' },
];

var STATUSES = [
  { value: 'ongoing', label: 'Ongoing' },
  { value: 'completed', label: 'Completed' },
  { value: 'hiatus', label: 'Hiatus' },
  { value: 'cancelled', label: 'Cancelled' },
];

var SORTS = [
  { value: 'followedCount', label: 'Number of follows' },
  { value: 'relevance', label: 'Relevance' },
  { value: 'latestUploadedChapter', label: 'Chapter uploaded at' },
  { value: 'title', label: 'Alphabetic' },
  { value: 'createdAt', label: 'Content created at' },
  { value: 'updatedAt', label: 'Content info updated at' },
  { value: 'year', label: 'Year' },
  { value: 'rating', label: 'Rating' },
];

var TAG_MODES = [
  { value: 'AND', label: 'All of them' },
  { value: 'OR', label: 'Any of them' },
];

/** Turns the chosen filters into query pairs, as Filters.kt's UrlQueryFilter does. */
function filterParams(chosen) {
  var params = [];
  var push = function (name, values) {
    for (var i = 0; i < (values || []).length; i++) params.push([name, values[i]]);
  };

  push('originalLanguage[]', chosen.originalLanguage);
  // zh covers both zh and zh-hk, the way Kotlin groups them.
  if ((chosen.originalLanguage || []).indexOf('zh') >= 0) {
    params.push(['originalLanguage[]', 'zh-hk']);
  }
  push('publicationDemographic[]', chosen.demographic);
  push('status[]', chosen.status);

  var included = [];
  var excluded = [];
  var tagKeys = ['genre', 'theme', 'format', 'contentTag'];
  for (var k = 0; k < tagKeys.length; k++) {
    var values = chosen[tagKeys[k]] || [];
    for (var v = 0; v < values.length; v++) {
      // Hoshi sends a ruled-out option back as "not:<value>".
      if (String(values[v]).indexOf('not:') === 0) excluded.push(String(values[v]).slice(4));
      else included.push(values[v]);
    }
  }
  push('includedTags[]', included);
  push('excludedTags[]', excluded);
  if (included.length) {
    params.push(['includedTagsMode', (chosen.includedTagsMode || ['AND'])[0]]);
  }
  if (excluded.length) {
    params.push(['excludedTagsMode', (chosen.excludedTagsMode || ['OR'])[0]]);
  }

  var author = (chosen.author || [])[0];
  if (author) params.push(['authorOrArtist', author]);

  return params;
}

registerSource({
  browse: async function ({ listing, page }) {
    var orderKey = listing === 'latest' ? 'order[latestUploadedChapter]' : 'order[followedCount]';
    return fetchMangaList([[orderKey, 'desc']], page || 1);
  },

  filters: async function () {
    var tags = await fetchTags();
    return [
      { key: 'author', title: 'Author or artist', kind: 'text' },
      { key: 'originalLanguage', title: 'Original language', kind: 'many', options: ORIGINAL_LANGUAGES },
      { key: 'contentRating', title: 'Content rating', kind: 'many', options: CONTENT_RATINGS },
      { key: 'demographic', title: 'Publication demographic', kind: 'many', options: DEMOGRAPHICS },
      { key: 'status', title: 'Status', kind: 'many', options: STATUSES },
      { key: 'sort', title: 'Sort by', kind: 'one', options: SORTS },
      { key: 'includedTagsMode', title: 'Include tags', kind: 'one', options: TAG_MODES },
      { key: 'excludedTagsMode', title: 'Exclude tags', kind: 'one', options: TAG_MODES },
      { key: 'genre', title: 'Genre', kind: 'many', options: tags.genre, exclude: true },
      { key: 'theme', title: 'Theme', kind: 'many', options: tags.theme, exclude: true },
      { key: 'format', title: 'Format', kind: 'many', options: tags.format, exclude: true },
      { key: 'contentTag', title: 'Content', kind: 'many', options: tags.content, exclude: true },
    ];
  },

  search: async function ({ query, page, filters }) {
    var q = (query || '').trim();
    var chosen = filters || {};
    var params = filterParams(chosen);

    if (q) params.push(['title', q]);

    // One sort only: the chosen one, else relevance for a search and follows
    // for a bare browse, which is what Kotlin defaults to.
    var sort = (chosen.sort || [])[0] || (q ? 'relevance' : 'followedCount');
    params.push(['order[' + sort + ']', 'desc']);

    return fetchMangaList(params, page || 1, chosen.contentRating);
  },

  details: async function ({ id }) {
    var dexLang = getDexLang();
    var query = [
      ['includes[]', 'author'],
      ['includes[]', 'artist'],
      ['includes[]', 'cover_art'],
    ];
    var resp = await http.get(
      API_BASE + '/manga/' + encodeURIComponent(id) + '?' + encodeParams(query),
      { headers: DEFAULT_HEADERS },
    );
    var json = resp.json();
    var manga = json.data;
    if (!manga) {
      throw new Error('MangaDex did not return details for ' + id);
    }
    var attrs = manga.attributes || {};
    var genres = [];
    var tags = attrs.tags || [];
    for (var i = 0; i < tags.length; i++) {
      var tagName = pickLocalized((tags[i].attributes || {}).name, 'en');
      if (tagName) genres.push(tagName);
    }

    var details = {
      id: manga.id,
      type: 'manga',
      title: extractTitle(attrs, dexLang),
      description: pickLocalized(attrs.description, dexLang) || undefined,
      author: findAuthors(manga),
      genres: genres.length ? genres : undefined,
      status: mapStatus(attrs.status),
      webUrl: WEB_BASE + '/title/' + manga.id,
      units: await fetchChapters(manga.id, dexLang),
    };
    var cover = findCoverUrl(manga);
    if (cover) details.cover = cover;
    return details;
  },

  pages: async function ({ id }) {
    var resp = await http.get(
      API_BASE + '/at-home/server/' + encodeURIComponent(id),
      { headers: DEFAULT_HEADERS },
    );
    var json = resp.json();
    var baseUrl = json.baseUrl;
    var chapter = json.chapter || {};
    var files = chapter.data || [];
    if (!baseUrl || !chapter.hash || !files.length) {
      throw new Error('No hosted pages found for this chapter (it may be external-only).');
    }
    var out = [];
    for (var i = 0; i < files.length; i++) {
      out.push({
        url: baseUrl + '/data/' + chapter.hash + '/' + files[i],
        headers: { Referer: WEB_BASE + '/' },
      });
    }
    return out;
  },

  locate: function ({ url }) {
    var m = /mangadex\.org\/title\/([0-9a-f-]{36})/i.exec(url || '');
    if (m) return { id: m[1], type: 'manga' };
    return null;
  },
});
