// teszt szerver SQLite-tal és demo adatokkal: node tests/devServer.js
const db = require('../db');
const { createSqliteDb } = require('./sqliteDb');
db._setImplementation(createSqliteDb());
const { createApp } = require('../server');
const { seed } = require('../scripts/demo');

const port = Number(process.env.PORT || 3100);
seed().then(() => {
    createApp().listen(port, () => console.log(`Teszt szerver: http://localhost:${port}  (demo / demo1234)`));
});
