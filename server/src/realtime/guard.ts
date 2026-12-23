import type { RealtimeSocket } from "./types.ts";

type Handler = (...args: unknown[]) => unknown;

// Socket.IO lets a handler's error reach the process, which shuts down on one (see index.ts): anyone able to make a
// handler throw could disconnect everyone. Call this before the handlers are registered.
export function guardHandlers(socket: RealtimeSocket) {
  const on = socket.on.bind(socket) as (event: string, handler: Handler) => RealtimeSocket;
  const guarded = (event: string, handler: Handler) =>
    on(event, async (...args) => {
      try {
        await handler(...args);
      } catch (error) {
        console.error(`A "${event}" event failed:`, error);
      }
    });
  socket.on = guarded as RealtimeSocket["on"];
}
