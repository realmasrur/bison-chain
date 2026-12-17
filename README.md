# BISON Chain
## Node (bot-hosting.net)
1. Push this folder to GitHub (include `.github`).
2. Actions > build > download `bison-chain`, unzip, upload to your deployment.
3. Start command: `chmod +x bison-chain && ./bison-chain`
4. Activate the free HTTPS subdomain and point it at the deployment's port.
Back up bison.json. Renew the free plan every 4 days.
## Web (Vercel)
1. Import the same repo and set Root Directory to `web`.
2. Add env var `NODE_URL=https://your-name.apps.bot-hosting.cloud`
3. Deploy. Redeploy if NODE_URL changes.
The browser wallet keeps its key unencrypted: testing only.
