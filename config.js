// beállítások a .env fájlból és a környezeti változókból
const fs = require('fs');
const path = require('path');

const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
        const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
        if (m && process.env[m[1]] === undefined) {
            process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
        }
    }
}

const config = {
    port: Number(process.env.PORT || 3000),
    db: {
        host: process.env.DB_HOST || 'localhost',
        port: Number(process.env.DB_PORT || 3306),
        user: process.env.DB_USER || 'root',
        password: process.env.DB_PASSWORD || '',
        database: process.env.DB_NAME || 'versenylebonyolito'
    },
    // tokenek aláíró kulcsa
    appSecret: process.env.APP_SECRET || 'fejlesztoi-kulcs-csereld-le',
    tokenLifetimeHours: 24 * 7
};

if (config.appSecret === 'fejlesztoi-kulcs-csereld-le') {
    console.warn('Figyelem: az APP_SECRET nincs beállítva a .env fájlban, az alapértelmezett fejlesztői kulcs van használatban.');
}

module.exports = config;
