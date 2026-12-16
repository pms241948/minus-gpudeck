# One image for both programs: the web server (default command) and the
# process exporter (node exporter/index.js).
#
# The base is Debian on purpose. The NVIDIA container runtime mounts the host's
# nvidia-smi into the exporter, and that binary is linked against glibc, so it
# does not run on Alpine.
#
# Nothing is downloaded during the build: there are no npm dependencies, and
# the fonts are in the repository. To build where Docker Hub is not reachable,
# point NODE_IMAGE at a mirror:
#   docker build --build-arg NODE_IMAGE=registry.example.com/library/node:24-bookworm-slim .
ARG NODE_IMAGE=node:24-bookworm-slim
FROM ${NODE_IMAGE}

WORKDIR /app
COPY package.json LICENSE ./
COPY server ./server
COPY web ./web
COPY exporter ./exporter
COPY tools ./tools

# PORT is left unset: each program has its own default (server 8080, exporter 9101).
ENV NODE_ENV=production
USER node
EXPOSE 8080
CMD ["node", "server/index.js"]
