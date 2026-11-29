# Ultron web — container image for the "website version".
#
# The image serves exactly the same shell the desktop app uses, through
# web/server.js. It forces a non-loopback bind, so ULTRON_WEB_PASSWORD is
# mandatory at runtime: without it the server refuses to start rather than
# exposing this machine's files and tools to the network.
#
#   docker build -f web/Dockerfile -t ultron-web .
#   docker run -p 4790:4790 -e ULTRON_WEB_PASSWORD='change-me' \
#     -v ultron-data:/data -v "$PWD/workspace:/workspace" ultron-web
#
# Then open http://localhost:4790/ (user: anything, password: your password).

FROM node:22-alpine

ENV NODE_ENV=production \
    HOME=/home/ultron \
    ULTRON_DATA=/data \
    ULTRON_WORKSPACE=/workspace \
    ULTRON_WEB_HOST=0.0.0.0 \
    ULTRON_WEB_PORT=4790 \
    ULTRON_WEB_ALLOW_REMOTE=1

RUN addgroup -S ultron \
 && adduser -S -G ultron -h /home/ultron ultron \
 && mkdir -p /app /data /workspace \
 && chown -R ultron:ultron /app /data /workspace

WORKDIR /app

# Only the shell and the server are needed: there are no production npm
# dependencies, so the image does not run npm at all.
COPY index.html package.json ./
COPY css ./css
COPY assets ./assets
COPY js ./js
COPY web ./web

RUN chown -R ultron:ultron /app

USER ultron
EXPOSE 4790
VOLUME ["/data"]

# Static shell is public; /api/* needs the per-run token + password.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:4790/ || exit 1

CMD ["node", "web/server.js"]