FROM node:24-bookworm-slim

WORKDIR /app

# install production dependencies
COPY package*.json ./
RUN npm install --omit=dev

# copy back-end files
COPY --chown=node:node . .

ENV NODE_ENV=production

# run as non-root user
USER node

EXPOSE 3000

# start back-end server
CMD ["npm", "start"]
