# Contêiner "backup": faz, envia, confere e restaura o backup do banco, configurado pela página Backup do painel.
# Parte da mesma imagem do banco (o pg_dump e o pg_restore na mesma versão do servidor), ganha o rclone (envio a
# B2 ou qualquer S3), o age (cifra para a chave pública do dono), o gnupg (abre os backups antigos, feitos com
# frase) e o Node do painel. Sem dependência do npm. Imagens presas pelo digest.
FROM node:24-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5 AS node

FROM postgres:17-alpine@sha256:266d3c257594e195b309ae9d1805e54c788f1d7b375f56bf6c367aac6c917e7b
# O gosu (troca de usuário na entrada do banco) não serve aqui e traz um Go antigo com falhas conhecidas.
RUN apk upgrade --no-cache && apk add --no-cache rclone age gnupg libstdc++ \
 && rm -f /usr/local/bin/gosu /usr/local/bin/docker-entrypoint.sh
COPY --from=node /usr/local/bin/node /usr/local/bin/node
# Usuário sem privilégio (uid 1000): as pastas do backup e da configuração no servidor precisam ser dele
# (o README do servidor explica).
RUN adduser -D -H -u 1000 -s /sbin/nologin backup
WORKDIR /app
COPY package.json ./
COPY src ./src
ENV NODE_ENV=production
USER backup
EXPOSE 28474
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD ["node", "-e", "fetch('http://127.0.0.1:28474/saude').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
ENTRYPOINT []
CMD ["node", "src/server.js"]
