const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion } = require('@whiskeysockets/baileys');
const QRCode = require('qrcode');
const pino = require('pino');
const path = require('path');

const logger = pino({ level: 'silent' });
const SESSION_DIR = './whatsapp-session-baileys';
const WA_PHONE = (process.env.WA_PHONE_NUMBER || '').replace(/\D/g, '');

let socket = null;
let isReady = false;
let latestQrDataUrl = null;
let latestPairingCode = null;
let shuttingDown = false;

const initWhatsApp = async () => {
    try {
        const { state, saveCreds } = await useMultiFileAuthState(SESSION_DIR);

        let version;
        try {
            ({ version } = await fetchLatestBaileysVersion());
        } catch (_) {
            // sem internet ou serviço indisponível — usa versão padrão do Baileys
        }

        socket = makeWASocket({
            ...(version && { version }),
            auth: state,
            logger,
            browser: ['Ubuntu', 'Chrome', '120.0.0'],
            connectTimeoutMs: 60_000,
        });

        // Solicita pairing code se número configurado e sessão ainda não registrada
        if (WA_PHONE && !state.creds.registered) {
            setTimeout(async () => {
                try {
                    const code = await socket.requestPairingCode(WA_PHONE);
                    latestPairingCode = code;
                    console.log(`\n📱 CÓDIGO DE PAREAMENTO: ${code}`);
                    console.log('No WhatsApp: Configurações → Aparelhos conectados → Conectar com número de telefone\n');
                } catch (err) {
                    console.error('Erro ao solicitar código de pareamento:', err.message);
                }
            }, 3000);
        }

        socket.ev.on('creds.update', saveCreds);

        socket.ev.on('connection.update', async (update) => {
            const { connection, lastDisconnect, qr } = update;

            if (qr && !WA_PHONE) {
                console.log('QR Code disponível — escaneie no dashboard.');
                try {
                    await QRCode.toFile(path.join(process.cwd(), 'qrcode.png'), qr);
                    latestQrDataUrl = await QRCode.toDataURL(qr);
                } catch (err) {
                    console.error('Erro ao gerar QR Code:', err.message);
                }
            }

            if (connection === 'connecting') {
                console.log('WhatsApp conectando...');
            }

            if (connection === 'open') {
                console.log('✅ WhatsApp conectado.');
                isReady = true;
                latestQrDataUrl = null;
                latestPairingCode = null;
            }

            if (connection === 'close') {
                isReady = false;
                latestQrDataUrl = null;
                latestPairingCode = null;
                const code = lastDisconnect?.error?.output?.statusCode;
                const shouldReconnect = code !== DisconnectReason.loggedOut && !shuttingDown;
                console.log(`WhatsApp desconectado (código ${code}). ${shouldReconnect ? 'Reconectando em 3s...' : 'Sessão deslogada — reinicie para novo código.'}`);
                if (shouldReconnect) {
                    setTimeout(() => initWhatsApp(), 3000);
                }
            }
        });
    } catch (err) {
        console.error('Erro ao inicializar WhatsApp:', err.message);
        if (!shuttingDown) setTimeout(() => initWhatsApp(), 5000);
    }
};

const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\n[${signal}] Encerrando WhatsApp...`);
    try { if (socket) socket.end(undefined); } catch (_) { /* já fechado */ }
    process.exit(0);
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

const sendWhatsAppMessage = async (to, message, imageUrl) => {
    if (!isReady || !socket) {
        console.log('WhatsApp não pronto — envio ignorado.');
        return false;
    }
    try {
        const payload = imageUrl
            ? { image: { url: imageUrl }, caption: message }
            : { text: message };
        await socket.sendMessage(to, payload);
        console.log(`Mensagem enviada para ${to}${imageUrl ? ' (com imagem)' : ''}.`);
        return true;
    } catch (error) {
        console.error('Erro ao enviar mensagem:', error.message);
        if (imageUrl) {
            try {
                await socket.sendMessage(to, { text: message });
                console.log(`Mensagem enviada para ${to} (sem imagem, fallback).`);
                return true;
            } catch (err) {
                console.error('Fallback de texto também falhou:', err.message);
            }
        }
        return false;
    }
};

const checkGroupMembership = async (groupId) => {
    if (!isReady || !socket) {
        return { ok: false, reason: 'WhatsApp não conectado' };
    }
    try {
        const meta = await socket.groupMetadata(groupId);
        if (!meta) return { ok: false, reason: 'Grupo não encontrado' };
        return {
            ok: true,
            id: groupId,
            name: meta.subject,
            participants: meta.participants ? meta.participants.length : null,
        };
    } catch (err) {
        return { ok: false, reason: err.message };
    }
};

const listGroups = async () => {
    if (!isReady || !socket) return [];
    try {
        const groups = await socket.groupFetchAllParticipating();
        return Object.values(groups).map(g => ({ id: g.id, name: g.subject }));
    } catch {
        return [];
    }
};

module.exports = {
    initWhatsApp,
    sendWhatsAppMessage,
    getStatus: () => isReady,
    getQrCode: () => latestQrDataUrl,
    getPairingCode: () => latestPairingCode,
    checkGroupMembership,
    listGroups,
};
