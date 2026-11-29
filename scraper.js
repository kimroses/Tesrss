const fs = require('fs');
const crypto = require('crypto');

// sport diisi  -> semua berita feed ini pasti masuk olahraga tsb (feed niche).
// sport null   -> feed umum: pakai tag <category> lewat TAG_MAP, lalu kata kunci, lalu 'lainnya'.
const FEEDS = [
  { url: 'https://sindikasi.okezone.com/index.php/rss/2/RSS2.0', sport: null },
  { url: 'https://www.antaranews.com/rss/olahraga-bulutangkis.xml', sport: 'bulutangkis' },
  { url: 'https://www.antaranews.com/rss/sepakbola-liga-indonesia.xml', sport: 'sepakbola' }
];

// Chip tetap di web: sepakbola, bulutangkis, balap, basket, lainnya
const CHIPS = ['sepakbola', 'bulutangkis', 'balap', 'basket', 'lainnya'];

// Tag <category> dari feed umum -> chip. Tag baru akan dicatat di log ([TAG BARU]).
const TAG_MAP = {
  'motogp': 'balap',
  'netting': 'bulutangkis',
  'sport lain': 'lainnya',
  'basket': 'basket'
};

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
};

function extractTag(xml, tag) {
  const regex = new RegExp(`<${tag}[^>]*>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?<\\/${tag}>`, 'i');
  const match = xml.match(regex);
  return match ? match[1].trim() : '';
}

function extractMedia(itemXml, rawDesc) {
  const attrMatch = itemXml.match(/<(?:enclosure|media:content|media:thumbnail)[^>]*\burl=["']([^"']+)["']/i);
  if (attrMatch && attrMatch[1]) return attrMatch[1].trim();

  const imgMatch = rawDesc.match(/<img[^>]*\bsrc=["']([^"']+)["']/i);
  if (imgMatch && imgMatch[1]) return imgMatch[1].trim();

  return '';
}

function cleanText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

// Urutan penting: yang spesifik dulu ("bola basket" harus basket, bukan sepakbola)
function detectByKeyword(title, desc) {
  const text = `${title} ${desc}`.toLowerCase();
  if (/\b(bulu tangkis|badminton|bwf)\b/.test(text)) return 'bulutangkis';
  if (/\b(motogp|f1|formula 1|balap|rally|rallycross|circuit|sirkuit)\b/.test(text)) return 'balap';
  if (/\b(basketball|basket|nba|wnba|fiba)\b/.test(text)) return 'basket';
  if (/\b(sepakbola|sepak bola|bola|liga|timnas|football|soccer|premier league|laliga|serie a|champions)\b/.test(text)) return 'sepakbola';
  return 'lainnya';
}

function makeId(title) {
  return crypto.createHash('sha1').update(title.toLowerCase().replace(/\s+/g, ' ')).digest('hex').slice(0, 10);
}

async function run() {
  // Berita lama (hanya yang sudah berformat baru) dipakai untuk waktu pertama terlihat dan agar tidak hilang kalau satu feed gagal
  let prev = { articles: [] };
  try { prev = JSON.parse(fs.readFileSync('news.json', 'utf8')); } catch (e) { /* belum ada */ }
  const prevById = new Map(
    (prev.articles || [])
      .filter(a => a.id && a.ts && CHIPS.includes(a.category))
      .map(a => [a.id, a])
  );

  const fresh = [];
  const unmapped = new Set();

  for (const feed of FEEDS) {
    try {
      const res = await fetch(feed.url, { headers: HEADERS, signal: AbortSignal.timeout(8000) });
      if (!res.ok) {
        console.log(`[GAGAL] ${feed.url} -> HTTP ${res.status}`);
        continue;
      }

      const xml = await res.text();
      const items = xml.match(/<item>[\s\S]*?<\/item>/gi) || [];

      items.slice(0, 15).forEach(itemXml => {
        const title = cleanText(extractTag(itemXml, 'title'));
        if (!title) return;

        const rawDesc = extractTag(itemXml, 'description');
        const description = cleanText(rawDesc);
        const media = extractMedia(itemXml, rawDesc);

        let category = feed.sport;
        if (!category) {
          const rawCat = cleanText(extractTag(itemXml, 'category')).toLowerCase();
          category = TAG_MAP[rawCat];
          if (!category) {
            if (rawCat) unmapped.add(rawCat);
            category = detectByKeyword(title, description);
          }
        }

        const id = makeId(title);
        const pub = new Date(extractTag(itemXml, 'pubDate'));
        const old = prevById.get(id);
        const ts = !isNaN(pub) ? pub.toISOString() : (old && old.ts) || new Date().toISOString();

        fresh.push({
          id,
          title,
          // deskripsi sama dengan judul = tidak ada isi tambahan, kartu tidak bisa dibuka
          description: description === title ? '' : description,
          media,
          category,
          ts
        });
      });

      console.log(`[OK] ${feed.url}`);
    } catch (err) {
      console.log(`[ERROR] ${feed.url} -> ${err.message}`);
    }
  }

  if (unmapped.size) console.log(`[TAG BARU] belum ada di TAG_MAP: ${[...unmapped].join(', ')}`);

  if (!fresh.length) {
    console.log('Semua feed gagal, news.json tidak diubah');
    return;
  }

  // Gabung: lama + baru (baru menimpa), buang duplikat per id, terbaru dulu
  const merged = new Map(prevById);
  fresh.forEach(a => merged.set(a.id, a));
  const articles = [...merged.values()]
    .sort((a, b) => b.ts.localeCompare(a.ts))
    .slice(0, 60);

  // Tidak ada perubahan isi -> jangan tulis (updatedAt tetap, tidak ada commit)
  if (JSON.stringify(articles) === JSON.stringify(prev.articles)) {
    console.log('Tidak ada perubahan');
    return;
  }

  fs.writeFileSync('news.json', JSON.stringify({ updatedAt: new Date().toISOString(), articles }, null, 2));
  console.log(`Tersimpan ${articles.length} item ke news.json`);
}

run();
