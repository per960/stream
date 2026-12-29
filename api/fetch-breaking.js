// api/fetch-breaking.js
export default async function handler(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    if (req.method === 'OPTIONS') return res.status(200).end();

    const rawUrl = (req.query.url || '').trim();
    const rawQuery = (req.query.q || '').trim();
    const parts = rawQuery.split(/[+,]/).map(s => s.trim()).filter(Boolean);
    const section = (req.query.section || (parts.length > 1 ? parts[0] : '')).trim();
    const keyword = (parts.length > 1 ? parts[parts.length - 1] : rawQuery).trim();
    const limit = Math.min(parseInt(req.query.limit || '10', 10), 25);

    if (!rawUrl) return res.status(400).json({ error: 'Missing url parameter' });

    const headers = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept-Language': 'te,en-US;q=0.9,en;q=0.8'
    };

    try {
        let currentUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : 'https://' + rawUrl;
        let currentHtml = await (await fetch(currentUrl, { headers })).text();
        const origin = new URL(currentUrl).origin;
        const preferTelugu = /[\u0C00-\u0C7F]/.test(rawQuery) || /telugu/i.test(rawUrl);

        // Hop 1: follow section link (e.g., "ఆంధ్రప్రదేశ్")
        if (section) {
            const secLink = findMatchingLink(currentHtml, origin, section);
            if (secLink) {
                currentUrl = secLink;
                currentHtml = await (await fetch(currentUrl, { headers })).text();
            }
        }

        // Hop 2: follow sub-category link (e.g., "తిరుపతి")
        let navigatedToSub = false;
        if (keyword) {
            const subLink = findMatchingLink(currentHtml, origin, keyword);
            if (subLink) {
                currentUrl = subLink;
                currentHtml = await (await fetch(currentUrl, { headers })).text();
                navigatedToSub = true;
            }
        }

        let headlines = [];

        // 1. Check if it's an RSS / XML feed
        if (currentHtml.includes('<item>') && currentHtml.includes('<title>')) {
            const items = currentHtml.match(/<item[\s\S]*?<\/item>/gi) || [];
            for (const item of items) {
                const m = item.match(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/i);
                if (m && m[1]) {
                    const clean = decodeEntities(stripTags(m[1])).trim();
                    if (isValidHeadline(clean, preferTelugu)) headlines.push(clean);
                }
            }
        } else {
            // 2. Strip header/nav/footer/aside/form before extracting headlines
            const bodyOnly = currentHtml
                .replace(/<script[\s\S]*?<\/script>/gi, ' ')
                .replace(/<style[\s\S]*?<\/style>/gi, ' ')
                .replace(/<header[\s\S]*?<\/header>/gi, ' ')
                .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
                .replace(/<footer[\s\S]*?<\/footer>/gi, ' ')
                .replace(/<aside[\s\S]*?<\/aside>/gi, ' ')
                .replace(/<form[\s\S]*?<\/form>/gi, ' ');

            const tagRegex = /<(?:h1|h2|h3)[^>]*>([\s\S]*?)<\/(?:h1|h2|h3)>/gi;
            let m;
            while ((m = tagRegex.exec(bodyOnly)) !== null) {
                const clean = decodeEntities(stripTags(m[1])).trim();
                if (isValidHeadline(clean, preferTelugu)) headlines.push(clean);
            }

            // Fallback: if no h1-h3 headlines found, grab long article link titles
            if (headlines.length === 0) {
                const aRegex = /<a[^>]+href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
                while ((m = aRegex.exec(bodyOnly)) !== null) {
                    const link = m[1].trim();
                    const clean = decodeEntities(stripTags(m[2])).trim();
                    if (/-\d{5,}\.html/i.test(link) && isValidHeadline(clean, preferTelugu)) {
                        headlines.push(clean);
                    }
                }
            }
        }

        // Deduplicate
        headlines = [...new Set(headlines)];

        // If we couldn't hop directly to a dedicated sub-category URL, filter by keyword
        if (keyword && !navigatedToSub) {
            const kw = keyword.toLowerCase();
            const filtered = headlines.filter(h => h.toLowerCase().includes(kw));
            if (filtered.length > 0) headlines = filtered;
        }

        res.setHeader('Cache-Control', 's-maxage=180, stale-while-revalidate');
        return res.status(200).json({ resolvedUrl: currentUrl, headlines: headlines.slice(0, limit) });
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

function isValidHeadline(text, preferTelugu) {
    if (!text || text.length < 18 || text.length > 220) return false;
    const junk = /^(home|menu|latest news|read more|videos|photos|sports|cricket|login|sign in|subscribe|advertisement)$/i;
    if (junk.test(text)) return false;
    if (/(sign in|continue with google|privacy policy|terms & conditions|associated broadcasting|aqi|temperature level)/i.test(text)) return false;
    if (preferTelugu && !/[\u0C00-\u0C7F]/.test(text)) return false;
    return true;
}
