require('dotenv').config();
const { launchBrowser, STEALTH_SCRIPT } = require('./browser');

const STORE_ID = process.env.MAGALU_STORE_ID || 'magazinecunhaseletro';

const URLS_TO_SCRAPE = [
    'https://www.magazineluiza.com.br/selecao/ofertasdodia/?sortOrientation=desc&sortType=soldQuantity&filters=review---4',
];

const USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const toAffiliateUrl = (originalUrl) => {
    try {
        const u = new URL(originalUrl);
        const isMagalu =
            u.hostname.endsWith('magazineluiza.com.br') ||
            u.hostname.endsWith('magazinevoce.com.br');
        if (!isMagalu) return originalUrl;

        const idMatch = u.pathname.match(/\/p\/([^\/]+)/);
        if (!idMatch) return originalUrl;
        const productId = idMatch[1];

        const sellerId = u.searchParams.get('seller_id');
        const query = sellerId ? `?seller_id=${encodeURIComponent(sellerId)}` : '';

        return `https://www.magazinevoce.com.br/${STORE_ID}/p/${productId}/${query}`;
    } catch {
        return originalUrl;
    }
};

const scrapeMagalu = async (urls = URLS_TO_SCRAPE) => {
    let browser;
    let allProducts = [];

    try {
        browser = await launchBrowser();

        const page = await browser.newPage();
        await page.setUserAgent(USER_AGENT);
        await page.setExtraHTTPHeaders({
            'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
        });
        await page.evaluateOnNewDocument(STEALTH_SCRIPT);

        for (const url of urls) {
            console.log(`\n🔎 [Magalu] Scraping: ${url}`);
            try {
                await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
                await new Promise((r) => setTimeout(r, 5000));

                const products = await page.evaluate(() => {
                    const results = [];
                    const items = document.querySelectorAll('a[href*="/p/"]');
                    const seenIds = new Set();

                    items.forEach((linkEl) => {
                        const text = linkEl.innerText;
                        if (!text || !text.includes('R$')) return;

                        const lines = text.split('\n').map((l) => l.trim()).filter((l) => l.length > 0);
                        const titleIndex = lines.findIndex(
                            (l) => !['Full'].includes(l) && l.length > 5
                        );
                        if (titleIndex === -1) return;
                        const title = lines[titleIndex];
                        if (title.toLowerCase().includes('adicionar')) return;

                        const installmentLine = lines.find(
                            (l) =>
                                l.toLowerCase().includes('x de') ||
                                l.toLowerCase().includes('vez de') ||
                                l.toLowerCase().includes('vezes de')
                        );
                        const installmentText = installmentLine
                            ? installmentLine.replace('vez de', 'x de')
                            : 'À vista';

                        const priceLines = lines.filter(
                            (l) =>
                                l.includes('R$') &&
                                !l.toLowerCase().includes('x de') &&
                                !l.toLowerCase().includes('vez de') &&
                                !l.toLowerCase().includes('vezes de') &&
                                !l.toLowerCase().includes('sem juros')
                        );

                        const prices = [];
                        const regex = /R\$\s?([\d\.,]+)/g;
                        priceLines.forEach((priceLine) => {
                            let match;
                            while ((match = regex.exec(priceLine)) !== null) {
                                const val = parseFloat(
                                    match[1].replace(/\./g, '').replace(',', '.')
                                );
                                prices.push(val);
                            }
                        });

                        if (prices.length >= 2) {
                            const discountPrice = Math.min(...prices);
                            const originalPrice = Math.max(...prices);

                            if (
                                originalPrice <= discountPrice ||
                                (originalPrice - discountPrice) / originalPrice < 0.01
                            )
                                return;

                            const productUrl = linkEl.href;
                            const magaluIdMatch = productUrl.match(/\/p\/([^\/]+)\//);
                            const magaluId = magaluIdMatch
                                ? magaluIdMatch[1]
                                : Buffer.from(productUrl).toString('base64').substring(0, 15);

                            let imageUrl = null;
                            const img = linkEl.querySelector('img');
                            if (img) {
                                const candidates = [
                                    img.getAttribute('src'),
                                    img.getAttribute('data-src'),
                                    img.getAttribute('data-original'),
                                ].filter(Boolean);
                                imageUrl = candidates.find((u) => !u.startsWith('data:')) || null;
                            }

                            if (!seenIds.has(magaluId)) {
                                seenIds.add(magaluId);
                                results.push({
                                    magaluId,
                                    title,
                                    originalPrice,
                                    discountPrice,
                                    installmentText,
                                    url: productUrl,
                                    imageUrl,
                                });
                            }
                        }
                    });
                    return results;
                });

                const withAffiliate = products.map((p) => ({
                    uid: `magalu:${p.magaluId}`,
                    source: 'magalu',
                    productId: p.magaluId,
                    title: p.title,
                    originalPrice: p.originalPrice,
                    discountPrice: p.discountPrice,
                    discountPct: Math.round(
                        ((p.originalPrice - p.discountPrice) / p.originalPrice) * 100
                    ),
                    installmentText: p.installmentText,
                    imageUrl: p.imageUrl,
                    url: toAffiliateUrl(p.url),
                }));

                console.log(`✅ [Magalu] ${withAffiliate.length} produtos encontrados.`);
                allProducts = [...allProducts, ...withAffiliate];
            } catch (pageError) {
                console.error(`❌ [Magalu] Erro ao ler ${url}:`, pageError.message);
            }
        }
    } catch (error) {
        console.error('❌ [Magalu] Erro geral:', error.message);
    } finally {
        if (browser) await browser.close();
    }

    return allProducts;
};

const fetchProductCoupons = async (products) => {
    const map = new Map();
    if (!products || products.length === 0) return map;

    let browser;
    try {
        browser = await launchBrowser();
        const page = await browser.newPage();
        await page.setUserAgent(USER_AGENT);
        await page.evaluateOnNewDocument(STEALTH_SCRIPT);

        console.log(`🎟️  [Magalu] Verificando cupons em ${products.length} produto(s)...`);

        let i = 0;
        for (const prod of products) {
            i++;
            try {
                await page.goto(prod.url, { waitUntil: 'networkidle2', timeout: 30000 });
                await new Promise((r) => setTimeout(r, 1500));

                const coupon = await page.evaluate(() => {
                    const text = document.body.innerText || '';
                    const badgeMatch = text.match(/(\d{1,3})\s*%\s*off|r\$\s*(\d{1,4}(?:[.,]\d+)?)\s*off/i);
                    if (!badgeMatch) return null;
                    const discount = badgeMatch[1]
                        ? `${badgeMatch[1]}% OFF`
                        : `R$ ${badgeMatch[2]} OFF`;

                    const isCupomCode = (v) => /^[A-Z][A-Z0-9]{4,}$/.test(v);

                    const inputs = [...document.querySelectorAll('input')];
                    for (const inp of inputs) {
                        if (inp.type === 'hidden' || inp.offsetParent === null) continue;
                        const v = (inp.value || '').trim();
                        if (isCupomCode(v)) return { discount, code: v };
                    }

                    const end = badgeMatch.index + badgeMatch[0].length;
                    const after = text.substring(end, end + 250);
                    const codes = [...after.matchAll(/\b([A-Z][A-Z0-9]{4,})\b/g)].map((m) => m[1]);
                    const code = codes.find((c) => /\d/.test(c) || c.length >= 8);
                    if (code) return { discount, code };

                    return null;
                });

                if (coupon) {
                    map.set(prod.uid, coupon);
                    console.log(`  ✓ cupom: ${coupon.discount} ${coupon.code} — ${prod.title.slice(0, 50)}`);
                }
            } catch (_) {
                // sem cupom, timeout ou bloqueio — segue
            }

            if (i % 10 === 0 || i === products.length) {
                console.log(`  ${i}/${products.length} verificados — cupons encontrados: ${map.size}`);
            }
        }
    } catch (err) {
        console.error('❌ [Magalu] Erro ao buscar cupons:', err.message);
    } finally {
        if (browser) await browser.close();
    }

    return map;
};

module.exports = { scrapeMagalu, fetchProductCoupons };
