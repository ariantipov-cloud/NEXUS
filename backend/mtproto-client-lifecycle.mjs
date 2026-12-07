// Create and connect one MTProto client, cleaning up even when connect() fails.
export async function connectMtprotoClient(createClient) {
  if (typeof createClient !== "function") {
    throw new TypeError("MTProto client factory must be a function");
  }
  const client = createClient();
  try {
    await client.connect();
    return client;
  } catch (connectError) {
    try {
      if (typeof client.destroy === "function") await client.destroy();
      else await client.disconnect();
    } catch {
      // Preserve the original connection failure; cleanup failure is secondary.
    }
    throw connectError;
  }
}
