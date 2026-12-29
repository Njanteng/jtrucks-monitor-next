# JTrucks Monitor — image de production pour un VPS.
#
#   docker compose up -d --build        (voir docker-compose.yml)
#
# Les données (rapports, rapport journalier) sont dans les tables FormSolution.
# /data ne garde que les sauvegardes faites avant chaque réécriture d'une
# table (/data/sauvegardes) : ce dossier doit être un volume persistant.

# ---------- build ----------
FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# Pas de .env dans l'image (voir .dockerignore) : les variables sont fournies au démarrage.
RUN npm run build

# ---------- exécution ----------
FROM node:24-bookworm-slim AS run
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    DATA_DIR=/data \
    NEXT_TELEMETRY_DISABLED=1
# Serveur autonome + fichiers statiques + pages d'origine (lues à l'exécution par lib/legacy.ts)
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
COPY --from=build /app/legacy ./legacy
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "fetch('http://127.0.0.1:3000/login').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]
