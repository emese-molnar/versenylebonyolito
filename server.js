// szerver belépési pont
const path = require('path');
const express = require('express');
const config = require('./config');
const db = require('./db');
const apiRoutes = require('./routes/api');
const { attachUser } = require('./middleware/auth');
const { AppError } = require('./utils/errors');

function createApp() {
    const app = express();
    app.use(express.json({ limit: '100kb' }));
    app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

    app.use('/api', attachUser, apiRoutes);

    // publikus link: /v/<kód>
    app.get('/v/:code', (req, res) => res.sendFile(path.join(__dirname, 'public', 'nezet.html')));

    // ismeretlen API végpont
    app.use('/api', (req, res) => res.status(404).json({ error: 'Ismeretlen végpont.' }));

    // hibakezelés: AppError szövege megy vissza, a többi naplózva
    app.use((err, req, res, next) => {
        if (err instanceof AppError) return res.status(err.status).json({ error: err.message });
        if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Hibás JSON a kérésben.' });
        console.error(err);
        res.status(500).json({ error: 'Váratlan szerverhiba történt. Próbáld újra.' });
    });
    return app;
}

if (require.main === module) {
    const app = createApp();
    db.ping()
        .then(() => console.log('Sikeres csatlakozás a MySQL adatbázishoz!'))
        .catch(err => console.error('Hiba az adatbázis csatlakozáskor – ellenőrizd a .env beállításait:', err.message));
    app.listen(config.port, () => {
        console.log(`A Node.js szerver fut a http://localhost:${config.port} címen`);
    });
}

module.exports = { createApp };
