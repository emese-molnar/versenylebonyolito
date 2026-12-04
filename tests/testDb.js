// tesztadatbázis: npm test -> SQLite, npm run test:mysql -> MySQL (a név tartalmazza: test)
const fs = require('fs');
const path = require('path');

const kind = (process.env.TEST_DB || 'sqlite').toLowerCase();
const isMysql = kind === 'mysql';
const testDbName = process.env.TEST_DB_NAME || 'versenylebonyolito_test';

if (isMysql) {
    if (!/test/i.test(testDbName) || !/^[A-Za-z0-9_]+$/.test(testDbName)) {
        throw new Error(`A tesztadatbázis neve (${testDbName}) csak betűt, számot és aláhúzást tartalmazhat, és szerepelnie kell benne a "test" szónak.`);
    }
    // a config.js betöltése előtt kell beállítani
    process.env.DB_NAME = testDbName;
}

const config = require('../config');
const db = require('../db');

let sqlite = null;
if (!isMysql) {
    const { createSqliteDb } = require('./sqliteDb');
    sqlite = createSqliteDb();
    db._setImplementation(sqlite);
}

// séma betöltése (csak MySQL)
async function prepare() {
    if (!isMysql) return;
    const mysql = require('mysql2/promise');
    const schema = fs.readFileSync(path.join(__dirname, '..', 'database', 'schema.sql'), 'utf8')
        .replace(/\bversenylebonyolito\b/g, testDbName);
    const conn = await mysql.createConnection({
        host: config.db.host,
        port: config.db.port,
        user: config.db.user,
        password: config.db.password,
        multipleStatements: true,
        charset: 'utf8mb4'
    });
    try {
        await conn.query(schema);
    } finally {
        await conn.end();
    }
}

// pool lezárása
async function finish() {
    await db.close();
}

module.exports = { db, kind, isMysql, testDbName, prepare, finish };
