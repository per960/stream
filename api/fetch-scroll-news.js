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

        // Hop 3: collect real article links (skip menus, login, AQI, videos, photos)
        const candidates = collectArticleLinks(currentHtml, origin, keyword);
        const picked = candidates.slice(0, limit);

        const preferTelugu = /[\u0C00-\u0C7F]/.test(rawQuery) || /telugu/i.test(rawUrl);

        // Open each article and extract only the clean article body paragraphs
        const items = await Promise.all(picked.map(async (c) => {
            try {
                const artHtml = await (await fetch(c.url, { headers })).text();
                const detail = extractArticleText(artHtml, preferTelugu);
                return {
                    category: keyword || section || 'NEWS',
                    text: detail || ''
                };
            } catch (e) {
                return { category: keyword || section || 'NEWS', text: '' };
            }
        }));

        const validItems = items.filter(i => i.text && i.text.length >= 60);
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
    // Strip header/nav/footer so menu links are not picked as articles
    const bodyOnly = html
        .replace(/<header[\s\S]*?<\/header>/gi, ' ')
        .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
        .replace(/<footer[\s\S]*?<\/footer>/gi, ' ');

    const regex = /<a[^>]+href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    const list = [];
    const seen = new Set();
    let m;
    while ((m = regex.exec(bodyOnly)) !== null) {
        let link = m[1].trim();
        const title = decodeEntities(stripTags(m[2])).trim();
        if (!link || link.startsWith('javascript:') || link.startsWith('mailto:')) continue;
        if (link.startsWith('/')) link = origin + link;
        if (!link.startsWith(origin) || seen.has(link)) continue;
        if (/\.(jpg|jpeg|png|webp|css|js|xml)$/i.test(link)) continue;
        if (/\/(videos|photos|web-stories|category|tag|author|login|signin|aqi|weather|privacy|terms)\b/i.test(link)) continue;

        // Require either a real article URL pattern (e.g. -123456.html) or a long headline
        const looksLikeArticle = /-\d{5,}\.html/i.test(link) || /\/\d{6,}/.test(link);
        if (!looksLikeArticle && title.length < 30) continue;

        seen.add(link);
        list.push({ url: link, title, score: looksLikeArticle ? 2 : 1 });
    }

    list.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        if (keyword) {
            const kw = keyword.toLowerCase();
            const am = (a.title.toLowerCase().includes(kw) || a.url.toLowerCase().includes(kw)) ? 1 : 0;
            const bm = (b.title.toLowerCase().includes(kw) || b.url.toLowerCase().includes(kw)) ? 1 : 0;
            return bm - am;
        }
        return 0;
    });
    return list;
}

function extractArticleText(html, preferTelugu) {
    // 1. Remove non-article sections completely
    let cleaned = html
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<header[\s\S]*?<\/header>/gi, ' ')
        .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
        .replace(/<footer[\s\S]*?<\/footer>/gi, ' ')
        .replace(/<aside[\s\S]*?<\/aside>/gi, ' ')
        .replace(/<form[\s\S]*?<\/form>/gi, ' ');

    // 2. Narrow down to <article> tag if present
    const articleMatch = cleaned.match(/<article[^>]*>([\s\S]*?)<\/article>/i);
    if (articleMatch && articleMatch[1]) {
        cleaned = articleMatch[1];
    }

    // 3. Extract clean <p> paragraphs
    const pRegex = /<p[^>]*>([\s\S]*?)<\/p>/gi;
    const paras = [];
    const junkRegex = /(sign in|continue with google|privacy policy|terms & conditions|associated broadcasting|copyright|all rights reserved|follow us|subscribe|temperature level|aqi|bookmark stories|discover our newsletters|see more from us)/i;

    let pm;
    while ((pm = pRegex.exec(cleaned)) !== null) {
        const txt = decodeEntities(stripTags(pm[1])).trim();
        if (txt.length < 45) continue;
        if (junkRegex.test(txt)) continue;
        // For Telugu sites/queries, require Telugu script so English UI text is skipped
        if (preferTelugu && !/[\u0C00-\u0C7F]/.test(txt)) continue;
        paras.push(txt);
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
