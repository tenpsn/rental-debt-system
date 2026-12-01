# API ระบบติดตามหนี้ค่าเช่า
# ติดตั้งเฉพาะแพ็กเกจที่ใช้ตอนรันจริง และรันด้วยผู้ใช้ทั่วไป ไม่ใช่ root
FROM node:22-alpine

WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY src ./src
COPY db ./db

# โฟลเดอร์ไฟล์แนบและ log ปกติจะถูกแทนด้วย volume จากเครื่องจริง
RUN mkdir -p uploads logs && chown -R node:node /app
USER node

EXPOSE 3000
CMD ["node", "src/index.js"]
