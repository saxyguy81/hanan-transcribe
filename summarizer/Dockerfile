FROM node:22-slim

# Install Playwright dependencies
RUN apt-get update && apt-get install -y \
    libnss3 \
    libatk-bridge2.0-0 \
    libdrm2 \
    libxcomposite1 \
    libxdamage1 \
    libxrandr2 \
    libgbm1 \
    libasound2 \
    libpangocairo-1.0-0 \
    libgtk-3-0 \
    libxshmfence1 \
    fonts-liberation \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json ./
RUN npm install
RUN npx playwright install chromium

COPY . .

# Browser data persistence
VOLUME /app/browser-data

EXPOSE 3100

ENV PORT=3100
ENV HOST=0.0.0.0
ENV BROWSER_DATA_DIR=/app/browser-data

CMD ["node", "server.js"]
