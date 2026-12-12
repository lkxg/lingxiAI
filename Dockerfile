FROM node:22-alpine
WORKDIR /app
COPY server.js package.json ./
COPY public ./public
ENV PORT=8000 HOST=0.0.0.0
EXPOSE 8000
USER node
CMD ["node", "server.js"]
