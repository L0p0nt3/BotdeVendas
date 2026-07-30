require('dotenv').config();
const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const {
    initWhatsApp,
    sendWhatsAppMessage,
    getStatus,
    getQrCode,
    getPairingCode,
    checkGroupMembership,
    listGroups,
} = require('./services/whatsapp.service');
const { sequelize } = require('./database/database');
const Product = require('./models/Product');
const { scrapeMagalu, fetchProductCoupons } = require('./services/scrapers/magalu.service');
const { scrapeML } = require('./services/scrapers/mercadolivre.service');

const app = express();
const PORT = process.env.PORT || 3001;
let TARGET_GROUP_ID = process.env.WHATSAPP_TARGET_ID || '';

const ENV_PATH = path.resolve(__dirname, '../.env');
const saveTargetGroup = (groupId) => {
    TARGET_GROUP_ID = groupId;
    try {
        let env = fs.readFileSync(ENV_PATH, 'utf8');
        env = env.replace(/^WHATSAPP_TARGET_ID=.*/m, `WHATSAPP_TARGET_ID=${groupId}`);
        fs.writeFileSync(ENV_PATH, env, 'utf8');
    } catch (err) {
        console.error('Erro ao salvar grupo no .env:', err.message);
    }
};
const BOT_INTERVAL_MS = 60 * 60 * 1000;
const MAX_PRODUCTS = 1000;
const SEND_DELAY_MS = 3000;

const ENABLE_MAGALU = process.env.ENABLE_MAGALU !== 'false';
const ENABLE_ML = process.env.ENABLE_ML !== 'false';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let botRunning = false;
let lastRunAt = null;
let lastRunSummary = null;

app.use(cors());
app.use(express.json());

// ─── Rotas da API ────────────────────────────────────────────────────────────

app.get('/api/status', (req, res) => {
    res.json({
        api: 'online',
        whatsapp: getStatus() ? 'connected' : 'disconnected',
        botRunning,
        lastRunAt,
        lastRunSummary,
        sources: { magalu: ENABLE_MAGALU, mercadolivre: ENABLE_ML },
    });
});

app.get('/api/whatsapp/qr', (req, res) => {
    res.json({
        connected: getStatus(),
        qr: getStatus() ? null : getQrCode(),
        pairingCode: getStatus() ? null : getPairingCode(),
    });
});

app.get('/api/whatsapp/group/:id', async (req, res) => {
    const result = await checkGroupMembership(req.params.id);
    res.json(result);
});

app.get('/api/whatsapp/groups', async (req, res) => {
    if (!getStatus()) return res.json({ ok: false, reason: 'WhatsApp não conectado' });
    try {
        res.json({ ok: true, groups: await listGroups() });
    } catch (err) {
        res.json({ ok: false, reason: err.message });
    }
});

app.get('/api/whatsapp/target-group', (req, res) => {
    res.json({ groupId: TARGET_GROUP_ID || null });
});

app.post('/api/whatsapp/target-group', (req, res) => {
    const { groupId } = req.body;
    if (!groupId) return res.status(400).json({ error: 'groupId obrigatório' });
    saveTargetGroup(groupId);
    res.json({ ok: true, groupId });
});

// Suporta ?source=magalu | mercadolivre | all
app.get('/api/products', async (req, res) => {
    const { source } = req.query;
    const where = source && source !== 'all' ? { source } : {};
    const products = await Product.findAll({
        where,
        order: [['createdAt', 'DESC']],
        limit: MAX_PRODUCTS,
    });
    res.json(products);
});

// Suporta body { source: 'magalu' | 'mercadolivre' | 'all' }
app.post('/api/run-bot', (req, res) => {
    if (botRunning) {
        return res.status(409).json({ message: 'Já existe um ciclo em execução.', botRunning: true });
    }
    const source = req.body?.source || 'all';
    runBot(source);
    res.json({ message: `Ciclo do robô iniciado (${source}) em background.`, botRunning: true });
});

// ─── Formatação das mensagens ─────────────────────────────────────────────────

const formatPrice = (n) => n.toFixed(2).replace('.', ',');

const buildMagaluMessage = (prod, coupon) => {
    const savings = prod.originalPrice - prod.discountPrice;
    const pct = prod.discountPct || Math.round((savings / prod.originalPrice) * 100);

    const couponLine = coupon
        ? `🎟️ *Cupom ${coupon.discount}* — código \`${coupon.code}\` (cole na revisão)\n`
        : '';

    return (
        `🟡 *OFERTA MAGAZINE LUIZA* 🟡\n` +
        `━━━━━━━━━━━━━━━\n\n` +
        `🛒 *${prod.title}*\n\n` +
        `🏷️ De: ~R$ ${formatPrice(prod.originalPrice)}~\n` +
        `💚 *Por: R$ ${formatPrice(prod.discountPrice)}*\n` +
        `📉 Desconto de *${pct}%* — economize *R$ ${formatPrice(savings)}* 🤑\n\n` +
        `💳 ${prod.installmentText || 'À vista'}\n` +
        couponLine +
        `\n🛍️ *Garanta a sua agora:*\n` +
        `${prod.url}\n\n` +
        `_⏰ Oferta válida enquanto durar o estoque._`
    );
};

const buildMLMessage = (prod) => {
    const savings = prod.originalPrice - prod.discountPrice;
    const savingsLine =
        prod.originalPrice > prod.discountPrice
            ? `\n💰 Economia de *R$ ${formatPrice(savings)}* (${prod.discountPct}% OFF)`
            : `\n🏷️ *${prod.discountPct}% OFF*`;

    const installLine = prod.installmentText ? `\n💳 ${prod.installmentText}` : '';

    const originalLine =
        prod.originalPrice > prod.discountPrice
            ? `\n🏷️ De: ~R$ ${formatPrice(prod.originalPrice)}~`
            : '';

    return (
        `🔵 *OFERTA MERCADO LIVRE* 🔵\n` +
        `━━━━━━━━━━━━━━━\n\n` +
        `🛒 *${prod.title}*` +
        originalLine +
        `\n💚 *Por: R$ ${formatPrice(prod.discountPrice)}*` +
        savingsLine +
        installLine +
        `\n\n🛍️ *Garanta agora:*\n` +
        `${prod.url}\n\n` +
        `_⏰ Oferta válida enquanto durar o estoque._`
    );
};

// ─── Processamento de produtos (comum para ambos os scrapers) ─────────────────

const processProducts = async (products, buildMessage, couponMap = null) => {
    let newCount = 0;
    let sentCount = 0;

    for (const [i, prod] of products.entries()) {
        const exists = await Product.findOne({ where: { uid: prod.uid } });
        if (exists) continue;

        newCount++;
        let delivered = false;

        const message = couponMap
            ? buildMessage(prod, couponMap.get(prod.uid))
            : buildMessage(prod);

        if (getStatus() && TARGET_GROUP_ID) {
            delivered = await sendWhatsAppMessage(TARGET_GROUP_ID, message, prod.imageUrl);
            if (delivered) sentCount++;
        } else {
            const reason = !getStatus()
                ? 'WhatsApp desconectado'
                : 'WHATSAPP_TARGET_ID não configurado';
            console.log(`⚠️  ${reason} — "${prod.title}" salva sem envio.`);
        }

        await Product.create({
            uid: prod.uid,
            source: prod.source,
            title: prod.title,
            originalPrice: prod.originalPrice,
            discountPrice: prod.discountPrice,
            discountPct: prod.discountPct || 0,
            installmentText: prod.installmentText || '',
            imageUrl: prod.imageUrl || null,
            url: prod.url,
            sentToWhatsApp: delivered,
        });

        if (delivered && i < products.length - 1) {
            await sleep(SEND_DELAY_MS);
        }
    }

    return { newCount, sentCount };
};

// ─── Ciclo principal do Bot ───────────────────────────────────────────────────

const runBot = async (source = 'all') => {
    if (botRunning) {
        console.log('Ciclo já em execução — ignorando novo gatilho.');
        return;
    }
    botRunning = true;
    const startedAt = Date.now();
    const summary = { magalu: null, mercadolivre: null, reset: false };

    try {
        const currentCount = await Product.count();
        if (currentCount >= MAX_PRODUCTS) {
            await Product.destroy({ where: {}, truncate: true });
            summary.reset = true;
            console.log(`Banco atingiu ${currentCount}/${MAX_PRODUCTS} — limpo para novo ciclo.`);
        }

        const runMagalu = ENABLE_MAGALU && (source === 'all' || source === 'magalu');
        const runML = ENABLE_ML && (source === 'all' || source === 'mercadolivre');

        // ── Magalu ───────────────────────────────────────────────────────────
        if (runMagalu) {
            console.log('\n🤖 Iniciando ciclo Magalu...');
            const products = await scrapeMagalu();
            const freshProducts = [];
            for (const p of products) {
                const exists = await Product.findOne({ where: { uid: p.uid } });
                if (!exists) freshProducts.push(p);
            }
            const couponMap = await fetchProductCoupons(freshProducts);
            const { newCount, sentCount } = await processProducts(
                freshProducts,
                buildMagaluMessage,
                couponMap
            );
            summary.magalu = {
                scraped: products.length,
                newProducts: newCount,
                sent: sentCount,
            };
            console.log(`✅ [Magalu] scraped=${products.length} novos=${newCount} enviados=${sentCount}`);
        }

        // ── Mercado Livre ─────────────────────────────────────────────────────
        if (runML) {
            console.log('\n🤖 Iniciando ciclo Mercado Livre...');
            const products = await scrapeML();
            const freshProducts = [];
            for (const p of products) {
                const exists = await Product.findOne({ where: { uid: p.uid } });
                if (!exists) freshProducts.push(p);
            }
            const { newCount, sentCount } = await processProducts(freshProducts, buildMLMessage);
            summary.mercadolivre = {
                scraped: products.length,
                newProducts: newCount,
                sent: sentCount,
            };
            console.log(`✅ [ML] scraped=${products.length} novos=${newCount} enviados=${sentCount}`);
        }

        const durationSec = ((Date.now() - startedAt) / 1000).toFixed(1);
        summary.durationSec = Number(durationSec);
        lastRunSummary = summary;
        console.log(`\n🏁 Ciclo finalizado em ${durationSec}s${summary.reset ? ' (banco resetado)' : ''}`);
    } catch (err) {
        console.error('❌ Erro no ciclo do robô:', err.message);
        lastRunSummary = { error: err.message };
    } finally {
        botRunning = false;
        lastRunAt = new Date().toISOString();
    }
};

// ─── Inicialização ────────────────────────────────────────────────────────────

const startServer = async () => {
    try {
        await sequelize.authenticate();
        console.log('🗄️  Banco de dados SQLite conectado.');
        await sequelize.sync();

        initWhatsApp();

        app.listen(PORT, () => {
            console.log(`\n🚀 Multi AutoBot rodando na porta ${PORT}`);
            console.log(`📡 Status:   http://localhost:${PORT}/api/status`);
            console.log(`🔗 Frontend: http://localhost:5173`);
            console.log(
                `🛒 Scrapers ativos: ${[
                    ENABLE_MAGALU ? 'Magalu' : null,
                    ENABLE_ML ? 'Mercado Livre' : null,
                ]
                    .filter(Boolean)
                    .join(' + ')}\n`
            );
        });

        setInterval(() => runBot('all'), BOT_INTERVAL_MS);
    } catch (error) {
        console.error('❌ Erro fatal ao iniciar:', error);
        process.exit(1);
    }
};

startServer();
