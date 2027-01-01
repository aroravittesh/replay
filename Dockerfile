# Replay: dashboard + API + worker in one image. Browsers come with the Playwright base image.
FROM mcr.microsoft.com/playwright:v1.66.1-jammy
WORKDIR /app
COPY package*.json ./
RUN npm install
COPY . .
RUN npx vite build            # builds the dashboard into web/dist
ENV REPLAY_PORT=4000
EXPOSE 4000
CMD ["npx", "tsx", "server/start.ts"]
