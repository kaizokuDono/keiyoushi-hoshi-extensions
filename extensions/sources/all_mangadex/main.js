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

async function fetchMangaList(params, page) {
  var dexLang = getDexLang();
  var offset = Math.max(0, (page - 1) * PAGE_SIZE);
  var query = [
    ['limit', PAGE_SIZE],
    ['offset', offset],
    ['includes[]', 'cover_art'],
    ['contentRating[]', 'safe'],
    ['contentRating[]', 'suggestive'],
    ['contentRating[]', 'erotica'],
    ['hasAvailableChapters', 'true'],
  ].concat(params);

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

registerSource({
  browse: async function ({ listing, page }) {
    var orderKey = listing === 'latest' ? 'order[latestUploadedChapter]' : 'order[followedCount]';
    return fetchMangaList([[orderKey, 'desc']], page || 1);
  },

  search: async function ({ query, page }) {
    var q = (query || '').trim();
    var params = [];
    if (q) {
      params.push(['title', q]);
      params.push(['order[relevance]', 'desc']);
    } else {
      params.push(['order[followedCount]', 'desc']);
    }
    return fetchMangaList(params, page || 1);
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
