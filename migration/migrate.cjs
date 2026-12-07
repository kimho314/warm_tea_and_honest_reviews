const fs = require('fs');
const path = require('path');
const oracledb = require('oracledb');
const mammoth = require('mammoth');

const defaultWalletDir = 'E:\\oracle_cloud\\Wallet_EY17OBQHFGY5PCWN_prod';

function slugify(text) {
    return text.toString().toLowerCase().replace(/\s+/g, '-')
        .replace(/[^\u0000-\u007F]/g, c => ({'ğ':'g','ü':'u','ş':'s','ı':'i','ö':'o','ç':'c'}[c] || c))
        .replace(/[^\w\-]+/g, '').replace(/\-\-+/g, '-').trim();
}

async function migrate(connection) {
    const findId = async (sql, binds) => {
        const result = await connection.execute(sql, binds);
        return result.rows.length ? result.rows[0][0] : null;
    };
    const insertId = async (sql, binds) => {
        const result = await connection.execute(sql, {
            ...binds, id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER }
        });
        return result.outBinds.id[0];
    };

    let adminId = await findId('SELECT USER_ID FROM USERS WHERE USERNAME = :name', { name: 'admin' });
    if (adminId === null) {
        if (!process.env.MIGRATION_ADMIN_PASSWORD) {
            throw new Error('Set MIGRATION_ADMIN_PASSWORD to the password for the new admin user');
        }
        adminId = await insertId(
            `INSERT INTO USERS (USERNAME, PASSWORD, ROLE, CREATED_AT, UPDATED_AT)
             VALUES (:name, :password, 'ROLE_ADMIN', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
             RETURNING USER_ID INTO :id`,
            { name: 'admin', password: process.env.MIGRATION_ADMIN_PASSWORD }
        );
    }

    const categories = JSON.parse(fs.readFileSync(path.join(__dirname, '../public/category.json'), 'utf8'));
    const categoryMap = new Map();
    for (const name of categories) {
        let id = await findId('SELECT CATEGORY_ID FROM CATEGORIES WHERE NAME = :name', { name });
        if (id === null) {
            id = await insertId(
                `INSERT INTO CATEGORIES (NAME, CREATED_AT, UPDATED_AT)
                 VALUES (:name, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP) RETURNING CATEGORY_ID INTO :id`, { name }
            );
        }
        categoryMap.set(name, id);
    }

    const reviews = JSON.parse(fs.readFileSync(path.join(__dirname, '../public/reviews.json'), 'utf8'));
    for (const review of reviews) {
        console.log(`Processing review: ${review.title}`);
        const docxPath = path.join(__dirname, '../public/reviews', review.file);
        if (!fs.existsSync(docxPath)) throw new Error(`Docx file not found: ${docxPath}`);
        const contents = (await mammoth.convertToHtml({ path: docxPath })).value;
        const names = [...new Set((review.category || '').split(',').map(c => c.trim()).filter(Boolean))];
        for (const name of names) {
            if (!categoryMap.has(name)) throw new Error(`Unknown category: ${name}`);
        }
        const slug = review.slug || slugify(review.title);
        const values = {
            userId: adminId, title: review.title, slug,
            author: review.author || null, rating: review.rating ?? null,
            page: review.page ?? null, language: review.language || null,
            publishedAt: review.publishedAt ? new Date(review.publishedAt) : null,
            cover: review.cover || null, imageUrl: review.cover ? `/covers/${review.cover}` : null,
            contents: { val: contents, type: oracledb.CLOB },
            excerpt: { val: review.excerpt || '', type: oracledb.CLOB },
            createdAt: review.createdAt ? new Date(review.createdAt) : new Date()
        };
        let reviewId = await findId('SELECT BOOK_REVIEW_ID FROM BOOK_REVIEW WHERE SLUG = :slug', { slug });
        if (reviewId === null) {
            reviewId = await insertId(
                `INSERT INTO BOOK_REVIEW (USER_ID, TITLE, SLUG, AUTHOR, RATING, PAGE, LANGUAGE,
                    PUBLISHED_AT, COVER_IMAGE_NAME, COVER_IMAGE_URL, CONTENTS, EXCERPT, CREATED_AT, UPDATED_AT)
                 VALUES (:userId, :title, :slug, :author, :rating, :page, :language,
                    :publishedAt, :cover, :imageUrl, :contents, :excerpt, :createdAt, CURRENT_TIMESTAMP)
                 RETURNING BOOK_REVIEW_ID INTO :id`, values
            );
        } else {
            await connection.execute(
                `UPDATE BOOK_REVIEW SET USER_ID = :userId, TITLE = :title, SLUG = :slug,
                    AUTHOR = :author, RATING = :rating, PAGE = :page, LANGUAGE = :language,
                    PUBLISHED_AT = :publishedAt, COVER_IMAGE_NAME = :cover, COVER_IMAGE_URL = :imageUrl,
                    CONTENTS = :contents, EXCERPT = :excerpt, CREATED_AT = :createdAt,
                    UPDATED_AT = CURRENT_TIMESTAMP WHERE BOOK_REVIEW_ID = :id`, { ...values, id: reviewId }
            );
            await connection.execute('DELETE FROM BOOK_REVIEW_CATEGORY WHERE BOOK_REVIEW_ID = :id', { id: reviewId });
        }
        for (const name of names) {
            await connection.execute(
                `INSERT INTO BOOK_REVIEW_CATEGORY (CATEGORY_ID, BOOK_REVIEW_ID, CREATED_AT, UPDATED_AT)
                 VALUES (:categoryId, :reviewId, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
                { categoryId: categoryMap.get(name), reviewId }
            );
        }
    }
}

async function main() {
    const defaultConnectString = process.env.ORACLE_WALLET_DIR ? '' : 'ey17obqhfgy5pcwn_low';
    const connectString = (process.env.ORACLE_CONNECT_STRING || defaultConnectString).replace(/^jdbc:oracle:thin:@/, '');
    if (!connectString) throw new Error('Set ORACLE_CONNECT_STRING to a service alias from tnsnames.ora');
    let options = { connectString };
    if (connectString.startsWith('config-ocivault://')) {
        require('oracledb/plugins/configProviders/ocivault');
    } else {
        for (const key of ['ORACLE_USER', 'ORACLE_PASSWORD', 'ORACLE_WALLET_PASSWORD']) {
            if (!process.env[key]) throw new Error(`Set ${key} for the local wallet connection`);
        }
        const walletDir = process.env.ORACLE_WALLET_DIR || defaultWalletDir;
        options = { connectString, user: process.env.ORACLE_USER, password: process.env.ORACLE_PASSWORD,
            configDir: walletDir, walletLocation: walletDir, walletPassword: process.env.ORACLE_WALLET_PASSWORD };
    }
    let connection;
    try {
        connection = await oracledb.getConnection(options);
        await migrate(connection);
        await connection.commit();
        console.log('Migration completed successfully');
    } catch (err) {
        if (connection) await connection.rollback();
        if (!connection && /\bNJS-529\b/.test(err.message)) {
            throw new Error('The Vault configuration wallet_location must resolve to PEM wallet content for node-oracledb. See the Oracle migration section in README.md.', { cause: err });
        }
        throw err;
    } finally {
        if (connection) await connection.close();
    }
}

if (require.main === module) {
    main().catch(err => {
        console.error('Migration failed:', err);
        process.exitCode = 1;
    });
}

module.exports = { migrate, main };
