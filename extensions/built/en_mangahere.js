/// <reference path="../../hoshi.d.ts" />

// MangaHere — ported from Keiyoushi's Mangahere.kt + Filters.kt.
//
// How the Kotlin source maps onto Hoshi:
//
//   getPopularMangaList(page) -> browse({ listing: 'popular' })  /directory/<page>.htm
//   getLatestMangaList(page)  -> browse({ listing: 'latest' })   /directory/<page>.htm?latest
//   getSearchMangaList()      -> search()                        /search?title=…&page=…
//   getFilterList()           -> filters()
//   getMangaUpdate()          -> details()
//   getPageList()             -> pages()
//   getMangaByUrl()           -> locate()
//
// Pages come from the mobile reader, which hands over the whole chapter at
// once, exactly as the Kotlin now does. Only when the mobile site does not have
// a chapter (it carries no adult series) does this fall back to the desktop
// reader, whose image list is hidden inside a "packed" script.

const base = 'https://www.mangahere.cc';
const mobile = 'https://m.mangahere.cc';
// Kotlin sets an isAdult cookie on the client; Hoshi sends it per request.
const siteHeaders = { Cookie: 'isAdult=1' };
// The image CDN only serves a picture to someone who came from the site.
const fileHeaders = { Referer: base + '/' };

// ---------------------------------------------------------------------------
// Unpacking the desktop reader's script
// ---------------------------------------------------------------------------

/**
 * The code inside a packed <script>, or null when it is not packed.
 *
 * A packed script looks like
 *   eval(function(p,a,c,k,e,d){...}('0 1=2',10,3,'var|x|5'.split('|'),0,{}))
 * Every word of the code was replaced by its index in the list, written in
 * base a. Putting the words back gives the original: var x=5
 */
function unpack(script) {
  const packed = new RegExp(
    'eval\\(function\\(p,a,c,k,e,[dr]\\)[\\s\\S]*?' +
      "\\}\\('([\\s\\S]*?)',\\s*(\\d+),\\s*\\d+,\\s*'([^']*)'\\.split\\('\\|'\\)",
  ).exec(script);
  if (!packed) return null;
  // The code is a string literal, so \' means ' and \\ means \
  const code = packed[1].replace(/\\(['\\])/g, '$1');
  const radix = parseInt(packed[2], 10);
  const words = packed[3].split('|');

  /** How the packer writes the number i. */
  function ident(i) {
    const c = i % radix;
    return (
      (i < radix ? '' : ident(Math.floor(i / radix))) +
      (c > 35 ? String.fromCharCode(c + 29) : c.toString(36))
    );
  }

  // A Map, because {} already has words such as "constructor".
  const dict = new Map();
  for (let i = 0; i < words.length; i++) {
    // An empty word means that the code has the word itself.
    if (words[i]) dict.set(ident(i), words[i]);
  }
  return code.replace(/\b\w+\b/g, function (word) {
    return dict.has(word) ? dict.get(word) : word;
  });
}

/** The text of the first <script> on the page that holds a pattern. */
function findScript(doc, pattern) {
  for (const script of doc.select('script')) {
    if (script.rawText.indexOf(pattern) >= 0) return script.rawText;
  }
  return null;
}

/** The number in "var name = 123" of any script on the page, or null. */
function scriptNumber(doc, name) {
  const pattern = new RegExp('var\\s+' + name + '\\s*=\\s*(\\d+)');
  for (const script of doc.select('script')) {
    const match = pattern.exec(script.rawText);
    if (match) return match[1];
  }
  return null;
}

// ---------------------------------------------------------------------------
// Entries
// ---------------------------------------------------------------------------

/** The site path of a link, which is what an id is here: /manga/goblin_slayer/ */
function pathOf(link) {
  const href = link.absUrl('href');
  if (!href) return null;
  const match = /^https?:\/\/[^/]+(\/[^?#]*)/.exec(href);
  return match ? match[1] : null;
}

/**
 * Kotlin's getDirectory(): each li of .manga-list-1-list holds one title, whose
 * name is the link's `title` attribute, not its text.
 */
function directoryEntries(doc) {
  const entries = [];
  for (const item of doc.select('.manga-list-1-list li')) {
    const link = item.selectOne('a');
    if (!link) continue;
    const id = pathOf(link);
    const title = link.attr('title');
    if (!id || !title) continue;
    const cover = item.selectOne('img.manga-list-1-cover');
    entries.push({
      id: id,
      type: 'manga',
      title: title,
      cover: cover ? { url: cover.absUrl('src'), headers: fileHeaders } : undefined,
    });
  }
  return entries;
}

/** The search results use a different layout from the directory. */
function searchEntries(doc) {
  const entries = [];
  for (const item of doc.select('.manga-list-4-list > li')) {
    const link = item.selectOne('.manga-list-4-item-title > a');
    if (!link) continue;
    const id = pathOf(link);
    const title = link.attr('title');
    if (!id || !title) continue;
    const cover = item.selectOne('img.manga-list-4-cover');
    entries.push({
      id: id,
      type: 'manga',
      title: title,
      cover: cover ? { url: cover.absUrl('src'), headers: fileHeaders } : undefined,
    });
  }
  return entries;
}

/** Kotlin's Document.hasNextPage(). */
function hasNextPage(doc) {
  return doc.selectOne('div.pager-list-left a:last-child') !== null;
}

// ---------------------------------------------------------------------------
// Details
// ---------------------------------------------------------------------------

/**
 * The site writes "Nov 30,2026" with no space after the comma, which is not
 * quite a shape Hoshi knows. "Today", "Yesterday" and "3 days ago" are handed
 * over as they are, because Hoshi reads those itself.
 */
function publishedAt(text) {
  const clean = String(text || '').trim();
  if (!clean) return undefined;
  const match = /^([A-Za-z]{3,})\s+(\d{1,2}),\s*(\d{4})$/.exec(clean);
  return match ? match[1] + ' ' + match[2] + ', ' + match[3] : clean;
}

// ---------------------------------------------------------------------------
// Filters — Filters.kt
// ---------------------------------------------------------------------------

// Filters.kt's `types` map. Kotlin shows the names sorted, and sends the
// number the site gave each one.
const types = [
  { value: '5', label: 'American Manga' },
  { value: '0', label: 'Any' },
  { value: '3', label: 'Chinese Manhua' },
  { value: '4', label: 'European Manga' },
  { value: '6', label: 'Hong Kong Manga' },
  { value: '1', label: 'Japanese Manga' },
  { value: '2', label: 'Korean Manhwa' },
  { value: '7', label: 'Other Manga' },
];

// Filters.kt's `completions`. Here the site wants the position in the list,
// not a name, so the order matters: Either=0, No=1, Yes=2.
const completions = [
  { value: '0', label: 'Either' },
  { value: '1', label: 'No' },
  { value: '2', label: 'Yes' },
];

// Filters.kt's `ratings`, also sent as a position. Paired with
// rating_method=gt it means "this many stars or more".
const ratings = [
  { value: '0', label: 'No Stars' },
  { value: '1', label: '1 Star' },
  { value: '2', label: '2 Stars' },
  { value: '3', label: '3 Stars' },
  { value: '4', label: '4 Stars' },
  { value: '5', label: '5 Stars' },
];

// Filters.kt's genres(): the site asks for them by number.
const genres = [
  ['1', 'Action'], ['2', 'Adventure'], ['3', 'Comedy'], ['4', 'Fantasy'],
  ['5', 'Historical'], ['6', 'Horror'], ['7', 'Martial Arts'], ['8', 'Mystery'],
  ['9', 'Romance'], ['10', 'Shounen Ai'], ['11', 'Supernatural'], ['12', 'Drama'],
  ['13', 'Shounen'], ['14', 'School Life'], ['15', 'Shoujo'], ['16', 'Gender Bender'],
  ['17', 'Josei'], ['18', 'Psychological'], ['19', 'Seinen'], ['20', 'Slice of Life'],
  ['21', 'Sci-fi'], ['22', 'Ecchi'], ['23', 'Harem'], ['24', 'Shoujo Ai'],
  ['25', 'Yuri'], ['26', 'Mature'], ['27', 'Tragedy'], ['28', 'Yaoi'],
  ['29', 'Doujinshi'], ['30', 'Sports'], ['31', 'Adult'], ['32', 'One Shot'],
  ['33', 'Smut'], ['34', 'Mecha'], ['35', 'Shotacon'], ['36', 'Lolicon'],
  ['37', 'Webtoons'],
].map(function (pair) {
  return { value: pair[0], label: pair[1] };
});

// ---------------------------------------------------------------------------
// The source
// ---------------------------------------------------------------------------

registerSource({
  browse: async function ({ listing, page }) {
    // Kotlin: "$baseUrl/directory/$page.htm" and the same with "?latest".
    const url = base + '/directory/' + page + '.htm' + (listing === 'latest' ? '?latest' : '');
    const doc = (await http.get(url, { headers: siteHeaders })).document();
    return { entries: directoryEntries(doc), hasNextPage: hasNextPage(doc) };
  },

  filters: function () {
    return [
      { key: 'type', title: 'Type', kind: 'one', options: types },
      { key: 'artist', title: 'Artist', kind: 'text' },
      { key: 'author', title: 'Author', kind: 'text' },
      // The site can rule genres out too, which Hoshi sends back as "not:genre".
      { key: 'genre', title: 'Genres', kind: 'many', options: genres, exclude: true },
      { key: 'rating', title: 'Minimum rating', kind: 'one', options: ratings },
      { key: 'year', title: 'Year released', kind: 'text' },
      { key: 'completed', title: 'Completed series', kind: 'one', options: completions },
    ];
  },

  search: async function ({ query, page, filters }) {
    const chosen = filters || {};
    const search = { page: String(page), title: query || '', stype: '1' };

    const type = (chosen.type || [])[0];
    if (type) search.type = type;

    const completed = (chosen.completed || [])[0];
    if (completed) search.st = completed;

    const rating = (chosen.rating || [])[0];
    if (rating && rating !== '0') {
      search.rating_method = 'gt';
      search.rating = rating;
    }

    const artist = (chosen.artist || [])[0];
    if (artist) {
      search.artist_method = 'cw';
      search.artist = artist;
    }

    const author = (chosen.author || [])[0];
    if (author) {
      search.author_method = 'cw';
      search.author = author;
    }

    const year = (chosen.year || [])[0];
    if (year) {
      search.released_method = 'eq';
      search.released = year;
    }

    // Genres that were asked for come back as the value, ones that were ruled
    // out as "not:<value>".
    const included = [];
    const excluded = [];
    for (const value of chosen.genre || []) {
      if (String(value).indexOf('not:') === 0) excluded.push(String(value).slice(4));
      else included.push(value);
    }
    if (included.length) search.genres = included.join(',');
    if (excluded.length) search.nogenres = excluded.join(',');

    const doc = (await http.get(base + '/search', {
      headers: siteHeaders,
      query: search,
    })).document();
    return { entries: searchEntries(doc), hasNextPage: hasNextPage(doc) };
  },

  details: async function ({ id }) {
    const doc = (await http.get(base + id, { headers: siteHeaders })).document();
    const info = doc.selectOne('.detail-info-right');
    if (!info) throw new Error('MangaHere has no page for ' + id + '.');

    const titleEl = info.selectOne('.detail-info-right-title-font');
    const coverEl = doc.selectOne('img.detail-info-cover-img');

    const authors = info.select('.detail-info-right-say > a').map(function (a) {
      return a.text;
    });

    const statusText = (info.selectOne('.detail-info-right-title-tip') || { text: '' }).text
      .toLowerCase();

    const genreNames = info.select('.detail-info-right-tag-list > a').map(function (a) {
      return a.text;
    });

    const descEl = info.selectOne('.fullcontent');

    // Kotlin: document.select("ul.detail-main-list > li"), newest first.
    const units = [];
    for (const item of doc.select('ul.detail-main-list > li')) {
      const link = item.selectOne('a');
      if (!link) continue;
      const path = pathOf(link);
      if (!path) continue;
      const name = link.selectOne('p.title3');
      const date = link.selectOne('p.title2');
      units.push({
        id: path,
        title: name ? name.text : 'Chapter',
        publishedAt: date ? publishedAt(date.text) : undefined,
        // The shared reader picks "Ch.030" and "Vol.02 Ch.006" out of the name.
      });
    }
    // Hoshi wants the first chapter first.
    units.reverse();

    return {
      id: id,
      type: 'manga',
      title: titleEl ? titleEl.text : id,
      cover: coverEl ? { url: coverEl.absUrl('src'), headers: fileHeaders } : undefined,
      description: descEl && descEl.text ? descEl.text : undefined,
      author: authors.length ? authors.join(', ') : undefined,
      genres: genreNames.length ? genreNames : undefined,
      status:
        statusText === 'ongoing' ? 'ongoing'
        : statusText === 'completed' ? 'completed'
        : 'unknown',
      webUrl: base + id,
      units: units,
    };
  },

  pages: async function ({ id }) {
    // The mobile reader shows a whole chapter on one page, so one request is
    // enough. Kotlin builds its address by dropping "/manga/" and the file name:
    //   /manga/goblin_slayer/c001/1.html  ->  /roll_manga/goblin_slayer/c001/
    const chapterPath = String(id).replace(/^\/manga\//, '').replace(/\/[^/]*$/, '');
    const mobileUrl = mobile + '/roll_manga/' + chapterPath + '/';

    const onMobile = await http.get(mobileUrl, { headers: siteHeaders, allowErrors: true });
    // A series the mobile site lacks answers 404; a chapter it lacks sends the
    // reader somewhere else entirely.
    if (onMobile.ok && onMobile.url.indexOf('/roll_manga/') >= 0) {
      const images = onMobile.document().select('img[data-original]');
      if (images.length) {
        return images.map(function (image) {
          return { url: image.absUrl('data-original'), headers: fileHeaders };
        });
      }
    }

    return desktopPages(id);
  },

  locate: function ({ url }) {
    // Kotlin: the domain has to match and the path has to be /manga/<slug>.
    const match = /^https?:\/\/(?:www\.|m\.)?mangahere\.(?:cc|co)\/manga\/([^/?#]+)/.exec(url || '');
    return match ? { id: '/manga/' + match[1] + '/', type: 'manga' } : null;
  },
});

// ---------------------------------------------------------------------------
// The desktop reader, for what the mobile one does not carry
// ---------------------------------------------------------------------------

/** Kotlin's getDesktopPageList(). */
async function desktopPages(id) {
  const response = await http.get(base + id, { headers: siteHeaders });
  const doc = response.document();

  const imageCount = parseInt(scriptNumber(doc, 'imagecount') || '0', 10);
  if (!imageCount) throw new Error("This chapter's images are not available on MangaHere.");

  // Long strip chapters list their images in the page itself.
  const inline = extractInlineImages(doc);
  if (inline && inline.length) {
    return inline.map(function (url) {
      return { url: url, headers: fileHeaders };
    });
  }

  const urls = await fetchAjaxImages(doc, response.url, imageCount);
  if (!urls || !urls.length) {
    throw new Error("This chapter's images are not available on MangaHere.");
  }
  return urls.map(function (url) {
    return { url: url, headers: fileHeaders };
  });
}

/** The bare image addresses of a long strip chapter. */
function extractInlineImages(doc) {
  const script = findScript(doc, 'newImgs');
  if (!script) return null;
  const unpacked = unpack(script) || '';
  const match = /newImgs\s*=\s*\[([\s\S]*?)\]/.exec(unpacked);
  if (!match) return null;

  const images = [];
  const pattern = /'([^']*)'/g;
  let found;
  while ((found = pattern.exec(match[1])) !== null) {
    let url = found[1];
    // Addresses without a scheme get the one they need.
    if (url.indexOf('//') === 0) url = 'https:' + url;
    images.push(url);
  }
  return images;
}

/**
 * Asks the site for the address of one page. The answer usually has that of the
 * page after it too, so this gives a list. Empty when there is none.
 */
async function fetchImagesFrom(chapterUrl, chapterId, page) {
  const response = await http.get(resolveUrl(chapterUrl, 'chapterfun.ashx'), {
    query: { cid: chapterId, page: page, key: '' },
    headers: { Referer: chapterUrl, 'X-Requested-With': 'XMLHttpRequest', Cookie: 'isAdult=1' },
  });
  const code = unpack(response.text) || '';
  const folder = /pix\s*=\s*"([^"]+)"/.exec(code);
  const names = /pvalue\s*=\s*\[([^\]]*)\]/.exec(code);
  if (!folder || !names) return [];
  return (names[1].match(/"[^"]+"/g) || []).map(function (name) {
    return resolveUrl(chapterUrl, folder[1] + name.slice(1, -1));
  });
}

/** The address n pages after this one, if the files are simply numbered. */
function numberedUrl(url, n) {
  const match = /^(.*?)(\d+)(\.\w+)$/.exec(url.slice(url.lastIndexOf('/')));
  if (!match) return null;
  let number = String(parseInt(match[2], 10) + n);
  while (number.length < match[2].length) number = '0' + number;
  return url.slice(0, url.lastIndexOf('/')) + match[1] + number + match[3];
}

/** For chapters that hand over their images one by one. */
async function fetchAjaxImages(doc, chapterUrl, imageCount) {
  const chapterId = scriptNumber(doc, 'chapterid');
  if (!chapterId) return null;

  let images = await fetchImagesFrom(chapterUrl, chapterId, 1);
  if (!images.length) return null;
  if (images.length >= imageCount) return images.slice(0, imageCount);

  // Files are mostly numbered: u001.jpg, u002.jpg… When the last page is where
  // that says it is, there is no need to ask for all those in between.
  const last = await fetchImagesFrom(chapterUrl, chapterId, imageCount);
  if (last.length && last[0] === numberedUrl(images[0], imageCount - 1)) {
    const first = images[0];
    images = [];
    for (let i = 0; i < imageCount; i++) images.push(numberedUrl(first, i));
    return images;
  }

  while (images.length < imageCount) {
    const more = await fetchImagesFrom(chapterUrl, chapterId, images.length + 1);
    // Better to say that it failed than to show a chapter with pages missing.
    if (!more.length) return null;
    images = images.concat(more);
  }
  return images.slice(0, imageCount);
}
