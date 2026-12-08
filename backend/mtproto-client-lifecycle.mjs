// Create and connect one MTProto client. Require destroy() because disconnect()
// does not clear every client-owned delayed lifecycle task in current teleproto.
export async function connectMtprotoClient(createClient) {
  if (typeof createClient !== "function") {
    throw new TypeError("MTProto client factory must be a function");
  }
  const client = createClient();
  if (typeof client?.destroy !== "function") {
    throw new Error("Installed teleproto client lacks destroy(); refusing unsafe lifecycle");
  }
  try {
    await client.connect();
    return client;
  } catch (connectError) {
    try {
      await client.destroy();
    } catch {
      // Preserve the original connection failure; cleanup failure is secondary.
    }
    throw connectError;
  }
}
