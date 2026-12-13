import { startProxy } from "./proxy.js";

// UPSTREAMS: the copies, as "host:port" separated by commas, or "dns:<name>:<port>" for every address of a name.
const upstreams = (process.env.UPSTREAMS ?? "dns:server:3000").split(",").map((s) => s.trim()).filter(Boolean);
const proxy = await startProxy({ port: Number(process.env.PORT ?? 8080), upstreams });
console.log("Guandan proxy on port " + proxy.port + ", in front of " + upstreams.join(", "));

const stop = () => {
  proxy.close().then(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
