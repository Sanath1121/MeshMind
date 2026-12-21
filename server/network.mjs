import os from 'node:os';

export function getNetworkEndpoints(port) {
  const interfaces = os.networkInterfaces();
  const lanIps = [];

  for (const [name, addrs] of Object.entries(interfaces)) {
    if (!addrs) continue;
    for (const addr of addrs) {
      if (addr.family === 'IPv4' && !addr.internal) {
        lanIps.push({
          interface: name,
          address: addr.address,
          url: `http://${addr.address}:${port}`,
          wsUrl: `ws://${addr.address}:${port}/ws/agent`
        });
      }
    }
  }

  // Prefer private LAN addresses (192.168.*, 10.*, 172.16-31.*) first
  lanIps.sort((a, b) => {
    const score = (ip) => {
      if (ip.startsWith('192.168.')) return 0;
      if (ip.startsWith('10.')) return 1;
      if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) return 2;
      return 3;
    };
    return score(a.address) - score(b.address);
  });

  const primary = lanIps[0]?.url || `http://127.0.0.1:${port}`;
  return {
    hostname: os.hostname(),
    platform: `${os.platform()} ${os.release()}`,
    port,
    localUrl: `http://127.0.0.1:${port}`,
    primaryLanUrl: primary,
    interfaces: lanIps
  };
}
