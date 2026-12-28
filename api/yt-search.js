// api/yt-search.js
export default async function handler(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    if (req.method === 'OPTIONS') return res.status(200).end();

    const query = (req.query.q || '').trim();
    const limit = Math.min(parseInt(req.query.limit || '20', 10), 40);

    if (!query) {
        return res.status(400).json({ error: 'Missing query parameter q' });
    }

    try {
        const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
        const response = await fetch(searchUrl, {
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                'Accept-Language': 'en-US,en;q=0.9'
            }
        });

        const html = await response.text();
        const match = html.match(/var ytInitialData = ({.*?});<\/script>/);
        if (!match) {
            return res.status(502).json({ error: 'Could not parse YouTube results' });
        }

        const data = JSON.parse(match[1]);
        const contents =
            data?.contents?.twoColumnSearchResultsRenderer?.primaryContents
                ?.sectionListRenderer?.contents || [];

        const videos = [];
        for (const section of contents) {
            const items = section?.itemSectionRenderer?.contents || [];
            for (const item of items) {
                const v = item.videoRenderer;
                if (!v || !v.videoId) continue;

                const title = v.title?.runs?.map(r => r.text).join('') || 'Untitled';
                const lengthText = v.lengthText?.simpleText || '';
                if (!lengthText) continue; // skip live streams without fixed duration

                videos.push({
                    url: `https://www.youtube.com/watch?v=${v.videoId}`,
                    name: title.substring(0, 60),
                    duration: normalizeDuration(lengthText)
                });

                if (videos.length >= limit) break;
            }
            if (videos.length >= limit) break;
        }

        res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate');
        return res.status(200).json({ videos });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
}

function normalizeDuration(str) {
    const parts = str.split(':').map(p => p.padStart(2, '0'));
    if (parts.length === 2) return `00:${parts[0]}:${parts[1]}`;
    if (parts.length === 3) return `${parts[0]}:${parts[1]}:${parts[2]}`;
    return '00:00:00';
}

