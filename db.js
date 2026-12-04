// MySQL kapcsolatkészlet és tranzakciók
const config = require('./config');

let pool = null;

function getPool() {
    if (!pool) {
        // csak első használatkor töltjük be (a tesztek SQLite-ot használnak)
        const mysql = require('mysql2/promise');
        pool = mysql.createPool({
            ...config.db,
            waitForConnections: true,
            connectionLimit: 10,
            charset: 'utf8mb4',
            dateStrings: true
        });
    }
    return pool;
}

// lekérdezés: SELECT-nél a sorok, egyébként {insertId, affectedRows}
async function query(sql, params = []) {
    const [rows] = await getPool().query(sql, params);
    return rows;
}

// tranzakció: hiba esetén rollback
async function transaction(callback) {
    const conn = await getPool().getConnection();
    try {
        await conn.beginTransaction();
        const tx = {
            query: async (sql, params = []) => {
                const [rows] = await conn.query(sql, params);
                return rows;
            }
        };
        const result = await callback(tx);
        await conn.commit();
        return result;
    } catch (err) {
        await conn.rollback();
        throw err;
    } finally {
        conn.release();
    }
}

async function ping() {
    await query('SELECT 1');
}

// pool lezárása (pl. tesztek végén)
async function close() {
    if (pool) {
        await pool.end();
        pool = null;
    }
}

// tesztekhez: másik adatbázis-implementáció
function _setImplementation(impl) {
    module.exports.query = impl.query;
    module.exports.transaction = impl.transaction;
    module.exports.ping = impl.ping || (async () => {});
    module.exports.close = impl.close || (async () => {});
}

module.exports = { query, transaction, ping, close, _setImplementation };
