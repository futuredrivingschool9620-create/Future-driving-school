import { API_BASE } from '../config/apiBase';
import { useEffect, useRef } from 'react';
import { getAccessToken, invalidateClientCache } from '../lib/api';

export type SSEEvent = {
  type: string;
  message?: string;
  data?: any;
};

type SSEListener = (event: SSEEvent) => void;

class SSEManager {
  private static instance: SSEManager;
  private listeners: Set<SSEListener> = new Set();
  private eventSource: EventSource | null = null;
  private reconnectTimeout: ReturnType<typeof setTimeout> | null = null;
  private disconnectTimeout: ReturnType<typeof setTimeout> | null = null;

  public static getInstance(): SSEManager {
    if (!SSEManager.instance) {
      SSEManager.instance = new SSEManager();
    }
    return SSEManager.instance;
  }

  public subscribe(listener: SSEListener): () => void {
    this.listeners.add(listener);

    // Cancel pending disconnect if a component subscribed during page navigation
    if (this.disconnectTimeout) {
      clearTimeout(this.disconnectTimeout);
      this.disconnectTimeout = null;
    }

    if (!this.eventSource && !this.reconnectTimeout) {
      this.connect();
    }

    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) {
        // Debounce disconnect by 10s so switching between pages doesn't churn connections
        this.disconnectTimeout = setTimeout(() => {
          if (this.listeners.size === 0) {
            this.disconnect();
          }
        }, 10000);
      }
    };
  }

  private connect(): void {
    const token = getAccessToken();
    if (!token) return;

    try {
      this.eventSource = new EventSource(`${API_BASE}/events?token=${token}`, {
        withCredentials: true,
      });

      this.eventSource.onmessage = (event) => {
        try {
          const parsed: SSEEvent = JSON.parse(event.data);
          this.listeners.forEach((listener) => {
              try {
                listener(parsed);
              } catch (e) {
                console.error('[SSE] Listener error:', e);
              }
            });
        } catch {
          // Ignore malformed event silently
        }
      };

      this.eventSource.onerror = () => {
        this.disconnect();
        // Controlled 15s backoff avoids rapid reconnect loop
        if (this.listeners.size > 0 && !this.reconnectTimeout) {
          this.reconnectTimeout = setTimeout(() => {
            this.reconnectTimeout = null;
            if (this.listeners.size > 0) {
              this.connect();
            }
          }, 15000);
        }
      };
    } catch {
      // SSE not supported or unavailable
    }
  }

  public disconnect(): void {
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }
    if (this.disconnectTimeout) {
      clearTimeout(this.disconnectTimeout);
      this.disconnectTimeout = null;
    }
    if (this.eventSource) {
      this.eventSource.close();
      this.eventSource = null;
    }
  }
}

// Events reach clients on the same server instance immediately. Reconcile the visible
// screen periodically as other instances and the scheduled job also write to the DB.
export function useLiveRefresh(refresh: () => void | Promise<void>) {
  const callback = useRef(refresh);
  useEffect(() => { callback.current = refresh; }, [refresh]);

  useEffect(() => {
    let active = true;
    let running = false;
    let pending = false;
    const reconcile = async () => {
      if (!active || document.hidden || !navigator.onLine) return;
      if (running) { pending = true; return; }
      running = true;
      try {
        do {
          pending = false;
          invalidateClientCache();
          await callback.current();
        } while (active && pending && !document.hidden);
      } catch (error) {
        console.warn('Live refresh temporarily unavailable', error);
      } finally {
        running = false;
      }
    };

    const unsubscribe = SSEManager.getInstance().subscribe(reconcile);
    const timer = window.setInterval(reconcile, 15_000);
    document.addEventListener('visibilitychange', reconcile);
    window.addEventListener('online', reconcile);
    return () => {
      active = false;
      unsubscribe();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', reconcile);
      window.removeEventListener('online', reconcile);
    };
  }, []);
}
