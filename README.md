# PdfTrix by ShivTrix Enterprises (GitHub + Cloudflare D1 Auth Edition)

Offline-first PDF studio (`www/`) with **Cloudflare Workers + D1** multi-tenant authentication:
- **Single Super Admin** (`/superadmin.html`) authenticated via `SUPER_ADMIN_SECRET` in Cloudflare Worker Secrets.
- **Client Accounts** (e.g., `client01`) created and managed by the Super Admin in Cloudflare D1.
- **Flexible Hosting**: Works both when hosted directly on **Cloudflare Workers** (`/api` same-origin) and when hosted on **GitHub Pages** (linked to your Cloudflare Worker URL).

## 1. Cloudflare D1 & Worker Setup
1. Create a D1 database (`pdftrix-db`) in Cloudflare and paste its `database_id` into `wrangler.toml`.
2. Initialize the tables:
   ```bash
   npx wrangler d1 execute pdftrix-db --remote --file=./schema.sql
   ```
3. Set your Super Admin secret key:
   ```bash
   npx wrangler secret put SUPER_ADMIN_SECRET
   ```
4. Deploy the Worker (or connect this GitHub repo in Cloudflare Workers):
   ```bash
   npx wrangler deploy
   ```

## 2. GitHub Pages Hosting (Optional Frontend Mirror)
1. Push this folder to the `main` branch of your GitHub repository.
2. In GitHub **Settings -> Pages**, set **Source** to **GitHub Actions**.
3. Open your GitHub Pages URL, expand **Cloudflare Worker Connection**, paste your Worker URL (`https://pdftrix.<your-subdomain>.workers.dev/api`), and save (or bake it into `DEFAULT_CF_WORKER_API` inside `www/auth.js`).

## 3. Create `client01`
1. Open `/superadmin.html` and sign in with `SUPER_ADMIN_SECRET`.
2. Create `client01` with a 6+ character password and business name.
3. Open `/index.html` and sign in as `client01`.
