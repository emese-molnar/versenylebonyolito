// SQLite a tesztekhez, a db.js interfészével
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

function mysqlSchemaToSqlite(sql) {
    const out = [];
    const statements = sql.replace(/--.*$/gm, '').split(';').map(s => s.trim()).filter(Boolean);
    for (let st of statements) {
        if (/^(DROP|CREATE) DATABASE|^USE /i.test(st)) continue;
        if (/^CREATE TABLE/i.test(st)) {
            const pk = (st.match(/PRIMARY KEY \((\w+)\)/) || [])[1];
            const lines = st.split('\n').map(l => l.trim()).filter(l => {
                if (/^(UNIQUE )?KEY /.test(l) && !/^UNIQUE KEY/.test(l)) return false;
                if (/^PRIMARY KEY \(\w+\),?$/.test(l) && /AUTO_INCREMENT/.test(st)) return false;
                return true;
            }).map(l => {
                if (pk && new RegExp(`^${pk}\\s`).test(l) && /AUTO_INCREMENT/.test(l)) return `${pk} INTEGER PRIMARY KEY AUTOINCREMENT,`;
                return l.replace(/^UNIQUE KEY \w+ /, 'UNIQUE ')
                    .replace(/ ON UPDATE CURRENT_TIMESTAMP/, '')
                    .replace(/\) ENGINE=InnoDB.*$/, ')');
            });
            st = lines.join('\n').replace(/,\s*\n\)$/, '\n)');
        }
        out.push(st);
    }
    return out.join(';\n') + ';';
}

function createSqliteDb() {
    const raw = new DatabaseSync(':memory:');
    raw.exec('PRAGMA foreign_keys = ON;');
    raw.exec(mysqlSchemaToSqlite(fs.readFileSync(path.join(__dirname, '..', 'database', 'schema.sql'), 'utf8')));

    function query(sql, params = []) {
        const flat = [];
        let i = 0;
        let text = sql.replace(/\?/g, () => {
            const p = params[i++];
            if (Array.isArray(p)) { flat.push(...p); return p.map(() => '?').join(', '); }
            flat.push(p);
            return '?';
        });
        // SQLite-ban nincs FOR UPDATE, itt elhagyjuk
        text = text.replace(/\s+FOR UPDATE\b/gi, '');
        const values = flat.map(v => v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v);
        const stmt = raw.prepare(text);
        if (/^\s*SELECT/i.test(text)) return stmt.all(...values).map(r => ({ ...r }));
        const r = stmt.run(...values);
        return { insertId: Number(r.lastInsertRowid), affectedRows: Number(r.changes) };
    }

    let depth = 0;
    return {
        raw,
        query: async (sql, params) => query(sql, params),
        transaction: async (cb) => {
            depth++;
            if (depth > 1) throw new Error('beágyazott tranzakció');
            raw.exec('BEGIN');
            try {
                const res = await cb({ query: async (s, p) => query(s, p) });
                raw.exec('COMMIT');
                return res;
            } catch (e) {
                raw.exec('ROLLBACK');
                throw e;
            } finally {
                depth--;
            }
        },
        ping: async () => {}
    };
}

module.exports = { createSqliteDb, mysqlSchemaToSqlite };
