const test = require('node:test');
const assert = require('node:assert/strict');
const { migrate, main } = require('./migrate.cjs');

test('defaults to the supplied wallet low service alias', async () => {
    const oracledb = require('oracledb');
    const original = oracledb.getConnection;
    const keys = ['ORACLE_CONNECT_STRING', 'ORACLE_USER', 'ORACLE_PASSWORD', 'ORACLE_WALLET_PASSWORD', 'ORACLE_WALLET_DIR'];
    const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
    delete process.env.ORACLE_CONNECT_STRING;
    delete process.env.ORACLE_WALLET_DIR;
    Object.assign(process.env, { ORACLE_USER: 'dbuser', ORACLE_PASSWORD: 'dbpass', ORACLE_WALLET_PASSWORD: 'walletpass' });
    let options;
    oracledb.getConnection = async value => { options = value; throw new Error('stop'); };
    try {
        await assert.rejects(main(), /stop/);
        assert.equal(options.connectString, 'lyry0gxqh1swbcta_low');
    } finally {
        oracledb.getConnection = original;
        for (const key of keys) previous[key] === undefined ? delete process.env[key] : process.env[key] = previous[key];
    }
});

test('uses the local wallet and database credentials for a service alias', async () => {
    const oracledb = require('oracledb');
    const original = oracledb.getConnection;
    const keys = ['ORACLE_CONNECT_STRING', 'ORACLE_USER', 'ORACLE_PASSWORD', 'ORACLE_WALLET_PASSWORD', 'ORACLE_WALLET_DIR'];
    const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
    Object.assign(process.env, { ORACLE_CONNECT_STRING: 'test_low', ORACLE_USER: 'dbuser', ORACLE_PASSWORD: 'dbpass', ORACLE_WALLET_PASSWORD: 'walletpass', ORACLE_WALLET_DIR: 'wallet-dir' });
    let options;
    oracledb.getConnection = async value => { options = value; throw new Error('stop'); };
    try {
        await assert.rejects(main(), /stop/);
        assert.deepEqual(options, { connectString: 'test_low', user: 'dbuser', password: 'dbpass', configDir: 'wallet-dir', walletLocation: 'wallet-dir', walletPassword: 'walletpass' });
    } finally {
        oracledb.getConnection = original;
        for (const key of keys) previous[key] === undefined ? delete process.env[key] : process.env[key] = previous[key];
    }
});

test('explains a non-PEM Vault wallet without exposing secret contents', async () => {
    const oracledb = require('oracledb');
    const original = oracledb.getConnection;
    const previous = process.env.ORACLE_CONNECT_STRING;
    process.env.ORACLE_CONNECT_STRING = 'config-ocivault://example';
    const error = new Error('NJS-523: Failed to retrieve configuration: NJS-529: Invalid wallet content format');
    oracledb.getConnection = async () => { throw error; };
    try {
        await assert.rejects(main(), err => {
            assert.match(err.message, /PEM/);
            assert.match(err.message, /wallet_location/);
            assert.equal(err.cause, error);
            return true;
        });
    } finally {
        oracledb.getConnection = original;
        if (previous === undefined) delete process.env.ORACLE_CONNECT_STRING;
        else process.env.ORACLE_CONNECT_STRING = previous;
    }
});

test('OCI Vault authentication dependencies are available', () => {
    const OCIObjectProvider = require('oracledb/plugins/configProviders/ociobject');
    assert.doesNotThrow(() => new OCIObjectProvider().init());
});

function database() {
    const users = new Map(), categories = new Map(), reviews = new Map(), links = [];
    let nextId = 1;
    return {
        users, categories, reviews, links,
        async execute(sql, binds) {
            if (sql.startsWith('SELECT USER_ID')) return { rows: users.has(binds.name) ? [[users.get(binds.name)]] : [] };
            if (sql.startsWith('SELECT CATEGORY_ID')) return { rows: categories.has(binds.name) ? [[categories.get(binds.name)]] : [] };
            if (sql.startsWith('SELECT BOOK_REVIEW_ID')) return { rows: reviews.has(binds.slug) ? [[reviews.get(binds.slug).id]] : [] };
            if (sql.startsWith('INSERT INTO USERS')) {
                const id = nextId++; users.set(binds.name, id); return { outBinds: { id: [id] } };
            }
            if (sql.startsWith('INSERT INTO CATEGORIES')) {
                const id = nextId++; categories.set(binds.name, id); return { outBinds: { id: [id] } };
            }
            if (sql.startsWith('INSERT INTO BOOK_REVIEW (')) {
                const id = nextId++; reviews.set(binds.slug, { id, binds }); return { outBinds: { id: [id] } };
            }
            if (sql.startsWith('UPDATE BOOK_REVIEW')) {
                reviews.set(binds.slug, { id: binds.id, binds }); return {};
            }
            if (sql.startsWith('DELETE FROM BOOK_REVIEW_CATEGORY')) {
                for (let i = links.length - 1; i >= 0; i--) if (links[i].reviewId === binds.id) links.splice(i, 1);
                return {};
            }
            if (sql.startsWith('INSERT INTO BOOK_REVIEW_CATEGORY')) { links.push(binds); return {}; }
            throw new Error(`Unexpected SQL: ${sql}`);
        }
    };
}

test('imports reviews and replaces category links on rerun', async () => {
    const db = database();
    process.env.MIGRATION_ADMIN_PASSWORD = 'encoded-password';
    try {
        await migrate(db);
        const firstLinks = db.links.map(link => `${link.reviewId}:${link.categoryId}`).sort();
        assert.equal(db.users.size, 1);
        assert.equal(db.reviews.size, 10);
        assert.ok(firstLinks.length > 10);
        assert.ok(db.reviews.get('starry-night').binds.contents.val.length > 0);
        await migrate(db);
        assert.deepEqual(db.links.map(link => `${link.reviewId}:${link.categoryId}`).sort(), firstLinks);
        assert.equal(db.reviews.size, 10);
    } finally {
        delete process.env.MIGRATION_ADMIN_PASSWORD;
    }
});

test('requires a password when creating the admin', async () => {
    const db = database();
    await assert.rejects(migrate(db), /MIGRATION_ADMIN_PASSWORD/);
    assert.equal(db.users.size, 0);
});