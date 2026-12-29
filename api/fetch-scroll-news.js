// api/fetch-scroll-news.js
export default async function handler(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    if (req.method === 'OPTIONS') return res.status(200).end();

    const rawUrl = (req.query.url || '').trim();
    const rawQuery = (req.query.q || '').trim();
    const parts = rawQuery.split(/[+,]/).map(s => s.trim()).filter(Boolean);
    const section = (req.query.section || (parts.length > 1 ? parts[0] : '')).trim();
    const keyword = (parts.length > 1 ? parts[parts.length - 1] : rawQuery).trim();
    const limit = Math.min(parseInt(req.query.limit || '5', 10), 10);

    if (!rawUrl) return res.status(400).json({ error: 'Missing url parameter' });

    const headers = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept-Language': 'te,en-US;q=0.9,en;q=0.8'
    };

    try {
        let currentUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : 'https://' + rawUrl;
        let currentHtml = await (await fetch(currentUrl, { headers })).text();
        const origin = new URL(currentUrl).origin;

        // Hop 1: follow section link (e.g., "ఆంధ్రప్రదేశ్" or "andhra-pradesh")
        if (section) {
            const secLink = findMatchingLink(currentHtml, origin, section);
            if (secLink) {
                currentUrl = secLink;
                currentHtml = await (await fetch(currentUrl, { headers })).text();
            }
        }

        // Hop 2: follow sub-category link (e.g., "అమరావతి" or "amaravati")
        if (keyword) {
            const subLink = findMatchingLink(currentHtml, origin, keyword);
            if (subLink) {
                currentUrl = subLink;
                currentHtml = await (await fetch(currentUrl, { headers })).text();
            }
        }

        // Hop 3: collect article headline links on the final page
        const candidates = collectArticleLinks(currentHtml, origin, keyword);
        const picked = candidates.slice(0, limit);

        // Open each headline in parallel and extract detailed paragraphs
        const items = await Promise.all(picked.map(async (c) => {
            try {
                const artHtml = await (await fetch(c.url, { headers })).text();
                const detail = extractArticleText(artHtml);
                return {
                    category: keyword || section || 'NEWS',
                    text: detail || c.title
                };
            } catch (e) {
                return { category: keyword || section || 'NEWS', text: c.title };
            }
        }));

        const validItems = items.filter(i => i.text && i.text.length >= 25);
        res.setHeader('Cache-Control', 's-maxage=180, stale-while-revalidate');
        return res.status(200).json({ resolvedUrl: currentUrl, items: validItems });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
}

function findMatchingLink(html, origin, term) {
    const t = term.toLowerCase();
    const regex = /<a[^>]+href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let m;
    while ((m = regex.exec(html)) !== null) {
        let link = m[1].trim();
        const text = decodeEntities(stripTags(m[2])).trim().toLowerCase();
        if (!link || link.startsWith('javascript:') || link.startsWith('mailto:')) continue;
        if (link.startsWith('/')) link = origin + link;
        if (!link.startsWith(origin)) continue;
        if (text === t || text.includes(t) || link.toLowerCase().includes(t)) {
            return link;
        }
    }
    return null;
}

function collectArticleLinks(html, origin, keyword) {
    const regex = /<a[^>]+href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    const list = [];
    const seen = new Set();
    let m;
    while ((m = regex.exec(html)) !== null) {
        let link = m[1].trim();
        const title = decodeEntities(stripTags(m[2])).trim();
        if (!link || link.startsWith('javascript:') || link.startsWith('mailto:')) continue;
        if (link.startsWith('/')) link = origin + link;
        if (!link.startsWith(origin) || seen.has(link)) continue;
        if (/\.(jpg|jpeg|png|webp|css|js)$/i.test(link)) continue;
        if (/\/(videos|photos|web-stories|category|tag|author)\//i.test(link)) continue;
        if (title.length < 20 && !/-\d{5,}\.html/i.test(link)) continue;
        seen.add(link);
        list.push({ url: link, title });
    }
    if (keyword) {
        const kw = keyword.toLowerCase();
        list.sort((a, b) => {
            const am = (a.title.toLowerCase().includes(kw) || a.url.toLowerCase().includes(kw)) ? 1 : 0;
            const bm = (b.title.toLowerCase().includes(kw) || b.url.toLowerCase().includes(kw)) ? 1 : 0;
            return bm - am;
        });
    }
    return list;
}

function extractArticleText(html) {
    const pRegex = /<p[^>]*>([\s\S]*?)<\/p>/gi;
    const paras = [];
    let pm;
    while ((pm = pRegex.exec(html)) !== null) {
        const txt = decodeEntities(stripTags(pm[1])).trim();
        if (txt.length >= 45 && !/copyright|all rights reserved|follow us|subscribe/i.test(txt)) {
            paras.push(txt);
        }
        if (paras.length >= 4) break;
    }
    return paras.join(' ');
}

function stripTags(str) {
    return str.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
}
function decodeEntities(str) {
    return str.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ');
}
