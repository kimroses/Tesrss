const fs = require('fs');

const FEEDS = [
'https://sindikasi.okezone.com/index.php/rss/2/RSS2.0',
'https://www.antaranews.com/rss/olahraga-bulutangkis.xml',
'https://www.antaranews.com/rss/sepakbola-liga-indonesia.xml',
'https://www.espn.com/espn/rss/news'
];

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

function detectFallbackCategory(title, desc) {
  const text = `${title} ${desc}`.toLowerCase();
  if (/\b(sepakbola|sepak bola|bola|liga|timnas|football|soccer|premier league|laliga|serie a|champions)\b/.test(text)) {
    return 'sepakbola';
  }
  if (/\b(basketball|basket|nba|wnba)\b/.test(text)) {
    return 'basketball';
  }
  if (/\b(motogp|f1|formula 1|balap|rally|circuit|sirkuit)\b/.test(text)) {
    return 'balap';
  }
  if (/\b(bulu tangkis|badminton|tenis|tennis|golf|ufc|mma|boxing|tinju)\b/.test(text)) {
    return 'olahraga';
  }
  return 'general';
}

async function run() {
  let articles = [];

  for (const url of FEEDS) {
    try {
      const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(8000) });
      if (!res.ok) {
        console.log(`[GAGAL] ${url} -> HTTP ${res.status}`);
        continue;
      }

      const xml = await res.text();
      const items = xml.match(/<item>[\s\S]*?<\/item>/gi) || [];

      items.slice(0, 15).forEach(itemXml => {
        const title = cleanText(extractTag(itemXml, 'title'));
        const rawDesc = extractTag(itemXml, 'description');
        const description = cleanText(rawDesc);
        const media = extractMedia(itemXml, rawDesc);

        const rawCat = cleanText(extractTag(itemXml, 'category'));
        const category = (rawCat || detectFallbackCategory(title, description)).toLowerCase();

        if (title) {
          articles.push({
            title,
            description,
            media,
            category
          });
        }
      });

      console.log(`[OK] ${url}`);
    } catch (err) {
      console.log(`[ERROR] ${url} -> ${err.message}`);
    }
  }

  const output = {
    updatedAt: new Date().toISOString(),
    articles: articles.slice(0, 60)
  };

  fs.writeFileSync('news.json', JSON.stringify(output, null, 2));
  console.log(`Tersimpan ${output.articles.length} item ke news.json`);
}

run();
