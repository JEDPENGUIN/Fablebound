import { upgradeWebSocket } from "@netlify/server";
import { Relay } from "./relay-core.mjs";

const relay = new Relay();

export default async (req) => {
  if (req.headers.get("upgrade") === "websocket") {
    const room = new URL(req.url).searchParams.get("room") || "";
    const { socket, response } = upgradeWebSocket(req, { idleTimeout: 30 });
    const handle = relay.connect(room, {
      send: (s) => socket.send(s),
      close: (code, reason) => socket.close(code, reason),
    });
    if (handle) {
      socket.onmessage = (e) => handle.message(String(e.data));
      socket.onclose = () => handle.close();
      socket.onerror = () => handle.close();
    }
    return response;
  }
  return new Response("Fablebound relay is running.", { headers: { "content-type": "text/plain" } });
};

// Rooms live in this instance's memory, so keep a single instance.
export const config = { path: "/ws", scale: { max: 1 } };
