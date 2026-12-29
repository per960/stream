// api/fetch-news.js
export default async function handler(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    if (req.method === 'OPTIONS') return res.status(200).end();

    const rawUrl = (req.query.url || '').trim();
    const keyword = (req.query.q || '').trim().toLowerCase();
    const limit = Math.min(parseInt(req.query.limit || '10', 10), 30);

    if (!rawUrl) {
        return res.status(400).json({ error: 'Missing url parameter' });
    }

    const targetUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : 'https://' + rawUrl;

    try {
        const response = await fetch(targetUrl, {
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                'Accept-Language': 'te,en-US;q=0.9,en;q=0.8'
            }
        });

        const body = await response.text();
        let headlines = [];

        // 1. Check if it's an RSS / XML feed
        if (body.includes('<item>') && body.includes('<title>')) {
            const itemMatches = body.match(/<item[\s\S]*?<\/item>/gi) || [];
            for (const item of itemMatches) {
                const titleMatch = item.match(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/i);
                if (titleMatch && titleMatch[1]) {
                    const clean = decodeEntities(stripTags(titleMatch[1])).trim();
                    if (isValidHeadline(clean)) headlines.push(clean);
                }
            }
        } else {
            // 2. Standard HTML headline extraction (h1, h2, h3, or anchor titles)
            const tagRegex = /<(?:h1|h2|h3)[^>]*>([\s\S]*?)<\/(?:h1|h2|h3)>/gi;
            let m;
            while ((m = tagRegex.exec(body)) !== null) {
                const clean = decodeEntities(stripTags(m[1])).trim();
                if (isValidHeadline(clean)) headlines.push(clean);
            }
        }

        // Deduplicate
        headlines = [...new Set(headlines)];

        // Optional keyword filter
        if (keyword) {
            const filtered = headlines.filter(h => h.toLowerCase().includes(keyword));
            if (filtered.length > 0) headlines = filtered;
        }

        res.setHeader('Cache-Control', 's-maxage=180, stale-while-revalidate');
        return res.status(200).json({ headlines: headlines.slice(0, limit) });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
}

function stripTags(str) {
    return str
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ');
}

function decodeEntities(str) {
    return str
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&nbsp;/g, ' ');
}

function isValidHeadline(text) {
    if (!text) return false;
    if (text.length < 18 || text.length > 220) return false;
    const bad = /^(home|menu|latest news|read more|videos|photos|sports|cricket|login|sign in|subscribe|advertisement)$/i;
    return !bad.test(text);
}

