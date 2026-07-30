require('dotenv').config();
const { launchBrowser, STEALTH_SCRIPT } = require('./browser');

const ML_AFFILIATE_ID = process.env.ML_AFFILIATE_ID || null;
const MIN_DISCOUNT_PCT = parseInt(process.env.MIN_DISCOUNT_PCT || '10', 10);
const OFFERS_URL = 'https://www.mercadolivre.com.br/ofertas';

const USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const toAffiliateUrl = (originalUrl) => {
    if (!ML_AFFILIATE_ID) return originalUrl;
    try {
        const u = new URL(originalUrl);
        u.searchParams.set('matt_tool', ML_AFFILIATE_ID);
        u.searchParams.set('matt_from', 'affiliate');
        return u.toString();
    } catch {
        return originalUrl;
    }
};

const extractMlId = (url) => {
    try {
        const u = new URL(url);
        const match = u.pathname.match(/(MLB[-\d]+)/i);
        if (match) return match[1].toUpperCase();
        return Buffer.from(url).toString('base64').substring(0, 20);
    } catch {
        return Buffer.from(url).toString('base64').substring(0, 20);
    }
};

const parseBRPrice = (str) => {
    if (!str) return null;
    const cleaned = str.replace(/\./g, '').replace(',', '.').replace(/[^\d.]/g, '');
    const val = parseFloat(cleaned);
    return isNaN(val) ? null : val;
};

const scrapeML = async () => {
    let browser;
    const allProducts = [];

    try {
        browser = await launchBrowser();

        const page = await browser.newPage();
        await page.setUserAgent(USER_AGENT);
        await page.setViewport({ width: 1366, height: 768 });
        await page.setExtraHTTPHeaders({
            'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
        });
        await page.evaluateOnNewDocument(STEALTH_SCRIPT);

        await page.setRequestInterception(true);
        page.on('request', (req) => {
            if (['font', 'stylesheet', 'image', 'media'].includes(req.resourceType())) {
                req.abort();
            } else {
                req.continue();
            }
        });

        console.log(`\n🔎 [ML] Acessando ofertas: ${OFFERS_URL}`);
        await page.goto(OFFERS_URL, { waitUntil: 'networkidle2', timeout: 60000 });

        await page
            .waitForSelector('.promotion-item, .slp-card-highlight, [class*="promotion"]', {
                timeout: 15000,
            })
            .catch(() =>
                console.warn('⚠️  [ML] Seletor principal não encontrado — tentando extração geral.')
            );

        await page.evaluate(async () => {
            await new Promise((resolve) => {
                let totalHeight = 0;
                const distance = 400;
                const timer = setInterval(() => {
                    window.scrollBy(0, distance);
                    totalHeight += distance;
                    if (totalHeight >= document.body.scrollHeight - window.innerHeight) {
                        clearInterval(timer);
                        resolve();
                    }
                }, 150);
            });
        });

        await new Promise((r) => setTimeout(r, 2000));

        const rawProducts = await page.evaluate(() => {
            const results = [];
            const seen = new Set();

            // Estratégia 1: Cards .promotion-item
            const promoCards = document.querySelectorAll('.promotion-item');
            promoCards.forEach((card) => {
                try {
                    const linkEl =
                        card.querySelector('a[href*="mercadolivre"]') || card.closest('a');
                    const href = linkEl ? linkEl.href : null;
                    if (!href) return;

                    const titleEl = card.querySelector(
                        '.promotion-item__title, [class*="title"], h2, h3'
                    );
                    const title = titleEl ? titleEl.innerText.trim() : null;
                    if (!title || title.length < 5) return;

                    const priceEl = card.querySelector(
                        '.andes-money-amount--cents-superscript .andes-money-amount__fraction,' +
                        '.promotion-item__prices .andes-money-amount__fraction,' +
                        '.price-tag-fraction'
                    );
                    const centEl = card.querySelector(
                        '.andes-money-amount--cents-superscript .andes-money-amount__cents,' +
                        '.price-tag-cents'
                    );
                    const originalEl = card.querySelector(
                        '.andes-money-amount--previous .andes-money-amount__fraction,' +
                        '.promotion-item__price--original .andes-money-amount__fraction,' +
                        'del .price-tag-fraction, s .price-tag-fraction'
                    );
                    const originalCentEl = card.querySelector(
                        '.andes-money-amount--previous .andes-money-amount__cents'
                    );

                    if (!priceEl) return;

                    const discountStr =
                        (priceEl.innerText || '0') + ',' + ((centEl && centEl.innerText) || '00');
                    const originalStr = originalEl
                        ? (originalEl.innerText || '0') +
                          ',' +
                          ((originalCentEl && originalCentEl.innerText) || '00')
                        : null;

                    const badgeEl = card.querySelector(
                        '.promotion-item__discount-label, [class*="discount"], .badge-discount'
                    );
                    const badgeText = badgeEl ? badgeEl.innerText.trim() : '';
                    const badgePct = parseInt(
                        (badgeText.match(/(\d+)\s*%/) || [])[1] || '0',
                        10
                    );

                    const imgEl = card.querySelector('img');
                    let imageUrl = null;
                    if (imgEl) {
                        imageUrl =
                            imgEl.getAttribute('src') ||
                            imgEl.getAttribute('data-src') ||
                            imgEl.getAttribute('data-original') ||
                            null;
                        if (imageUrl && imageUrl.startsWith('data:')) imageUrl = null;
                    }

                    const installEl = card.querySelector(
                        '[class*="installment"], [class*="parcela"], .promotion-item__installments'
                    );
                    const installmentText = installEl ? installEl.innerText.trim() : '';

                    if (!seen.has(href)) {
                        seen.add(href);
                        results.push({
                            href,
                            title,
                            discountStr,
                            originalStr,
                            badgePct,
                            imageUrl,
                            installmentText,
                        });
                    }
                } catch (_) {}
            });

            // Estratégia 2: fallback por links <a>
            if (results.length === 0) {
                const anchors = document.querySelectorAll('a[href*="mercadolivre.com.br"]');
                anchors.forEach((a) => {
                    try {
                        const href = a.href;
                        if (!href.includes('/p/') && !href.match(/MLB/i)) return;
                        const text = a.innerText || '';
                        if (!text.includes('R$')) return;
                        if (seen.has(href)) return;

                        const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
                        const title = lines.find(
                            (l) => l.length > 10 && !l.includes('R$') && !l.includes('%')
                        );
                        if (!title) return;

                        const priceLines = lines.filter((l) => l.includes('R$'));
                        const prices = [];
                        priceLines.forEach((pl) => {
                            const rx = /R\$\s?([\d.,]+)/g;
                            let m;
                            while ((m = rx.exec(pl)) !== null) prices.push(m[1]);
                        });
                        if (prices.length < 1) return;

                        const badgeMatch = text.match(/(\d+)\s*%\s*off/i);
                        const badgePct = badgeMatch ? parseInt(badgeMatch[1], 10) : 0;

                        const imgEl = a.querySelector('img');
                        let imageUrl = null;
                        if (imgEl) {
                            imageUrl =
                                imgEl.getAttribute('src') || imgEl.getAttribute('data-src') || null;
                            if (imageUrl && imageUrl.startsWith('data:')) imageUrl = null;
                        }

                        seen.add(href);
                        results.push({
                            href,
                            title,
                            discountStr: prices[prices.length - 1] || '0,00',
                            originalStr: prices.length > 1 ? prices[0] : null,
                            badgePct,
                            imageUrl,
                            installmentText: '',
                        });
                    } catch (_) {}
                });
            }

            return results;
        });

        console.log(`📦 [ML] ${rawProducts.length} cards encontrados — processando...`);

        for (const raw of rawProducts) {
            const discountPrice = parseBRPrice(raw.discountStr);
            const originalPrice = raw.originalStr ? parseBRPrice(raw.originalStr) : null;
            if (!discountPrice) continue;

            let pct = raw.badgePct;
            if (pct === 0 && originalPrice && originalPrice > discountPrice) {
                pct = Math.round(((originalPrice - discountPrice) / originalPrice) * 100);
            }
            if (pct < MIN_DISCOUNT_PCT) continue;
            if (pct === 0) continue;

            const mlId = extractMlId(raw.href);
            allProducts.push({
                uid: `ml:${mlId}`,
                source: 'mercadolivre',
                productId: mlId,
                title: raw.title,
                originalPrice: originalPrice || discountPrice,
                discountPrice,
                discountPct: pct,
                installmentText: raw.installmentText,
                imageUrl: raw.imageUrl || null,
                url: toAffiliateUrl(raw.href),
            });
        }

        console.log(
            `✅ [ML] ${allProducts.length} produto(s) com desconto ≥ ${MIN_DISCOUNT_PCT}% extraídos.`
        );
    } catch (err) {
        console.error('❌ [ML] Erro geral:', err.message);
    } finally {
        if (browser) await browser.close();
    }

    return allProducts;
};

module.exports = { scrapeML };
