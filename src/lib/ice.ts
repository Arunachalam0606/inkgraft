/** Default is no ICE servers: direct, same-network connections only, nothing contacted. */
export const iceConfig = (acrossNetworks: boolean): RTCConfiguration => ({
  iceServers: acrossNetworks ? [{ urls: 'stun:stun.l.google.com:19302' }] : [],
});
