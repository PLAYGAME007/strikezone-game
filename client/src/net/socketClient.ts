import { io, type Socket } from 'socket.io-client';
import { getStoredToken } from './apiClient';

class SocketClient {
  public socket: Socket | null = null;
  public currentPingMs = 24;
  private pingTimer: number | null = null;

  public connect(): Socket {
    if (this.socket) {
      this.socket.disconnect();
    }
    const token = getStoredToken();
    const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || '/';
    this.socket = io(SOCKET_URL, {
      auth: { token },
      transports: ['websocket', 'polling']
    });

    if (this.pingTimer !== null) clearInterval(this.pingTimer);
    this.pingTimer = window.setInterval(() => {
      if (!this.socket?.connected) return;
      const start = performance.now();
      this.socket.emit('pingCheck', Date.now(), () => {
        this.currentPingMs = Math.max(1, Math.round(performance.now() - start));
        this.socket?.emit('updatePing', this.currentPingMs);
      });
    }, 3000);

    return this.socket;
  }
}

export const socketClient = new SocketClient();
