const fs = require('fs');
const puppeteer = require('puppeteer');

const CHROME_PATHS = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    `C:\\Users\\${process.env.USERNAME}\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe`,
    'C:\\Program Files\\Google\\Chrome Beta\\Application\\chrome.exe',
    'C:\\Program Files\\Chromium\\Application\\chrome.exe',
];

const findChrome = () => {
    if (process.env.PUPPETEER_EXECUTABLE_PATH) return process.env.PUPPETEER_EXECUTABLE_PATH;
    return CHROME_PATHS.find((p) => fs.existsSync(p)) || null;
};

const LAUNCH_ARGS = [
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--disable-dev-shm-usage',
    '--disable-blink-features=AutomationControlled',
    '--no-first-run',
    '--no-default-browser-check',
];

const STEALTH_SCRIPT = () => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false });
    Object.defineProperty(navigator, 'plugins', { get: () => [1, 2, 3, 4, 5] });
    window.chrome = { runtime: {} };
};

const launchBrowser = async () => {
    const executablePath = findChrome();
    if (executablePath) {
        console.log(`[Browser] Usando Chrome do sistema: ${executablePath}`);
    } else {
        console.log('[Browser] Chrome do sistema não encontrado — usando Chromium do Puppeteer.');
    }
    return puppeteer.launch({
        headless: true,
        ...(executablePath && { executablePath }),
        args: LAUNCH_ARGS,
    });
};

module.exports = { launchBrowser, STEALTH_SCRIPT };
