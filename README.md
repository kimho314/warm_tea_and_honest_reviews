# Warm Tea & Honest Reviews

This project is a personal book review website that allows you to statically publish book reviews written in Microsoft Word (.docx) files. It operates entirely as a static site without a backend, providing a calm and editorial UI designed for focused reading, inspired by the "Bookish Wayfarer" design philosophy.

## Key Features

- **Static Architecture**: Based on Vue 3 and Vite, enabling static hosting on platforms like GitHub Pages or Vercel without a dedicated backend.
- **Word Document Integration**: Uses `mammoth.js` to convert `.docx` file content into HTML in real-time.
- **Editorial Typography**: A print-inspired reading environment using a combination of serif and sans-serif fonts, generous whitespace, and a clean white background.
- **New Page Additions**: Includes 'About', 'Privacy Policy', and 'Terms and Conditions' pages for a complete blog experience.
- **Simple Content Management**: Publish new reviews simply by adding metadata to the `public/reviews.json` file and placing assets in corresponding folders.
- **Responsive Layout**: Maintains optimal readability across desktop, tablet, and mobile devices.

## Tech Stack

- **Framework**: Vue 3 (Composition API)
- **Build Tool**: Vite
- **Routing**: Vue Router
- **Styling**: Tailwind CSS v4 / CSS3
- **Parsing**: mammoth.js (DOCX to HTML conversion)

## Project Structure

```text
public/
 ├─ reviews/        # Review body files (.docx)
 ├─ covers/         # Book cover images
 ├─ images/         # Site assets (Logo, Profile image)
 └─ reviews.json    # Review metadata
src/
 ├─ pages/          # Page components (Home, ReviewList, ReviewDetail, About, PrivacyPolicy, TermsAndConditions)
 ├─ router/         # Router configuration
 └─ styles/         # Global styles (main.css)
```

## Getting Started

### Prerequisites

- Node.js (Latest LTS recommended)
- npm

### Installation & Local Development

1. Install dependencies:
   ```bash
   npm install
   ```

2. Run development server:
   ```bash
   npm run dev
   ```
   Access `http://localhost:5173` in your browser.

### Build & Deployment

1. Build static files:
   ```bash
   npm run build
   ```
   The build output will be generated in the `dist/` folder.

## How to Add Reviews

1. Write your review body in Microsoft Word (`.docx`) and save it in `public/reviews/` (e.g., `my-review.docx`).
2. Save the cover image in `public/covers/`.
3. Add the review's metadata (title, author, rating, slug, etc.) to `public/reviews.json`.
4. Push your changes, and the site will be updated automatically depending on your deployment environment.

## Oracle migration

`node migration/migrate.cjs` imports the local categories, review metadata and DOCX files into the existing Oracle tables. It does not read the old MongoDB database.

By default the script uses the wallet directory `E:\oracle_cloud\Wallet_LYRY0GXQH1SWBCTA` and its `lyry0gxqh1swbcta_low` service. Set `ORACLE_CONNECT_STRING` to choose another service. If you set `ORACLE_WALLET_DIR` to another wallet, also set `ORACLE_CONNECT_STRING` to an alias from that wallet's `tnsnames.ora`. Supply the database credentials and PEM wallet password in PowerShell:

```powershell
$env:ORACLE_USER = '<database user>'
$env:ORACLE_PASSWORD = '<database password>'
$env:ORACLE_WALLET_PASSWORD = '<wallet password>'
$env:MIGRATION_ADMIN_PASSWORD = '<application-encoded password>'
node migration\migrate.cjs
Remove-Item Env:ORACLE_PASSWORD, Env:ORACLE_WALLET_PASSWORD, Env:MIGRATION_ADMIN_PASSWORD
```

The wallet password is the password used to encrypt `ewallet.pem`, not necessarily the database password. If the `admin` application user does not already exist, set `MIGRATION_ADMIN_PASSWORD` to a value encoded in the format expected by the application; the script stores it as supplied and does not hash it. The import commits only after all reviews succeed; rerunning it updates reviews by slug and replaces their category links. Alternatively, set `ORACLE_CONNECT_STRING` to a node-oracledb-compatible `config-ocivault://` URL and configure OCI authentication and access to its secrets.

### Vault wallet format (NJS-529)

The Node.js driver requires PEM wallet content in the configuration's `wallet_location`. A JDBC wallet such as `cwallet.sso`, `ewallet.p12`, or a wallet ZIP cannot be used there directly. This validation happens inside the provider, so overriding a local wallet location does not bypass an invalid Vault wallet.

1. Obtain `ewallet.pem` from your Autonomous Database wallet, or convert `ewallet.p12` to PEM following the [node-oracledb wallet instructions](https://node-oracledb.readthedocs.io/en/latest/user_guide/connection_handling.html#connecting-with-node-oracledb-thin-mode-using-mtls). Keep the private key secure.
2. Create a separate OCI Vault secret containing the **PEM text** (including its certificate and private key), not the ZIP, a binary wallet, or an extra base64 encoding of the text. Restrict access to this secret. OCI's secret-bundle transport encoding is decoded by the provider.
3. Copy the existing connection configuration into a separate Vault configuration secret for Node.js, preserving its connection descriptor and credentials. Set `wallet_location` to `{"type":"ocivault","value":"<PEM-secret-OCID>"}`. Configure `njs.walletPassword` if the PEM private key is encrypted. Grant the migration's OCI identity permission to read both secrets. Leave the JDBC configuration unchanged if it still needs its existing wallet.
4. Set `ORACLE_CONNECT_STRING` to `config-ocivault://<Node-config-secret-OCID>` and rerun the migration. Never put secret content or passwords in source control.
