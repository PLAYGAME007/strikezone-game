import 'dotenv/config';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import cors from 'cors';
import express from 'express';
import { Server } from 'socket.io';
import { createApiRouter, verifyAuthToken } from './auth.js';
import { initDatabase } from './db.js';
import { MatchManager } from './matchManager.js';

async function bootstrap() {
  const { mode: dbMode } = await initDatabase();

  const app = express();
  const corsOrigin = process.env.CORS_ORIGIN || '*';
  app.use(cors({ origin: corsOrigin, credentials: true }));
  app.use(express.json({ limit: '1mb' }));

  app.use('/api', createApiRouter(dbMode));

  // Serve built frontend in production
  const clientDist = path.resolve(process.cwd(), 'dist/client');
  if (fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  const httpServer = http.createServer(app);
  const io = new Server(httpServer, {
    cors: {
      origin: corsOrigin,
      methods: ['GET', 'POST']
    },
    transports: ['websocket', 'polling']
  });

  const matchManager = new MatchManager(io);

  io.use((socket, next) => {
    const token = socket.handshake.auth?.token as string | undefined;
    const userId = verifyAuthToken(token);
    if (!userId) {
      return next(new Error('Authentication required'));
    }
    socket.data.userId = userId;
    next();
  });

  io.on('connection', (socket) => {
    const userId = socket.data.userId as string;
    matchManager.registerSocket(socket, userId);
  });

  const port = Number(process.env.PORT) || 3001;
  httpServer.listen(port, () => {
    console.log(`[STRIKEZONE] Server listening on http://localhost:${port} (db: ${dbMode})`);
  });
}

bootstrap().catch((err) => {
  console.error('[STRIKEZONE] Fatal startup error:', err);
  process.exit(1);
});
