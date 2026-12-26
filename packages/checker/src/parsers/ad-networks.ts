/**
 * Ad-network markers. Detection is by script host and, where distinctive, a
 * global/marker string in inline code. These are best-effort raw-HTML signals;
 * absence is never a FAIL (tags may load via JavaScript).
 */

export type AdNetwork = 'mediavine' | 'raptive' | 'ezoic' | 'journey';

type NetworkMarker = { network: AdNetwork; hosts: string[]; markers: string[] };

export const AD_NETWORK_MARKERS: NetworkMarker[] = [
  { network: 'journey', hosts: [], markers: ['journeymv', 'journey by mediavine', 'journey-mv'] },
  { network: 'mediavine', hosts: ['scripts.mediavine.com'], markers: ['mediavine'] },
  { network: 'raptive', hosts: ['ads.adthrive.com'], markers: ['adthrive', 'raptive'] },
  {
    network: 'ezoic',
    hosts: ['ezojs.com', 'ezoic.com', 'gatekeeperconsent.com'],
    markers: ['ezstandalone', 'ezoic'],
  },
];

/** Detect ad networks present in the raw HTML given all script srcs and the lowercased HTML. */
export function detectAdNetworks(scriptSrcs: string[], lowerHtml: string): AdNetwork[] {
  const found = new Set<AdNetwork>();
  const srcHosts = scriptSrcs.map((s) => s.toLowerCase());
  for (const { network, hosts, markers } of AD_NETWORK_MARKERS) {
    const hostHit = hosts.some((h) => srcHosts.some((src) => src.includes(h)));
    const markerHit = markers.some((m) => lowerHtml.includes(m));
    if (hostHit || markerHit) found.add(network);
  }
  return [...found];
}
