/** Popular neighborhood hotspots per supported city for quick delivery-address selection. */

export interface CityHotspot {
  label: string;
  address: string;
}

export const CITY_HOTSPOTS: Record<string, CityHotspot[]> = {
  Bengaluru: [
    { label: "Indiranagar", address: "Indiranagar 100 Feet Road, Bengaluru" },
    { label: "Koramangala", address: "Koramangala 5th Block, Bengaluru" },
    { label: "HSR Layout", address: "HSR Layout Sector 2, Bengaluru" },
    { label: "MG Road", address: "MG Road / Church Street, Bengaluru" },
  ],
  Chennai: [
    { label: "T. Nagar", address: "T. Nagar, Chennai" },
    { label: "Adyar", address: "Adyar, Chennai" },
    { label: "Velachery", address: "Velachery, Chennai" },
    { label: "Anna Nagar", address: "Anna Nagar, Chennai" },
  ],
  Delhi: [
    { label: "Connaught Place", address: "Connaught Place, Delhi" },
    { label: "Hauz Khas", address: "Hauz Khas Village, Delhi" },
    { label: "Lajpat Nagar", address: "Lajpat Nagar, Delhi" },
    { label: "Karol Bagh", address: "Karol Bagh, Delhi" },
  ],
  Hyderabad: [
    { label: "Jubilee Hills", address: "Jubilee Hills, Hyderabad" },
    { label: "Banjara Hills", address: "Banjara Hills, Hyderabad" },
    { label: "Madhapur", address: "Madhapur (HITEC City), Hyderabad" },
    { label: "Gachibowli", address: "Gachibowli, Hyderabad" },
  ],
  Mumbai: [
    { label: "Bandra West", address: "Bandra West, Mumbai" },
    { label: "Andheri West", address: "Andheri West, Mumbai" },
    { label: "Lower Parel", address: "Lower Parel, Mumbai" },
    { label: "Powai", address: "Powai, Mumbai" },
  ],
  Pune: [
    { label: "Koregaon Park", address: "Koregaon Park, Pune" },
    { label: "FC Road", address: "FC Road / Shivajinagar, Pune" },
    { label: "Baner", address: "Baner, Pune" },
    { label: "Viman Nagar", address: "Viman Nagar, Pune" },
  ],
};

export function getCityHotspots(city: string): CityHotspot[] {
  return CITY_HOTSPOTS[city] ?? [];
}

export function getDefaultCityAddress(city: string): string {
  const hotspots = getCityHotspots(city);
  return hotspots[0]?.address ?? `${city} City Center`;
}

export function isPresetHotspotAddress(address: string, city?: string): boolean {
  const trimmed = address.trim().toLowerCase();
  if (!trimmed) return true;
  if (city) {
    if (trimmed === `${city} city center`.toLowerCase()) return true;
    return getCityHotspots(city).some((h) => h.address.toLowerCase() === trimmed);
  }
  return Object.entries(CITY_HOTSPOTS).some(
    ([knownCity, list]) =>
      trimmed === `${knownCity} city center`.toLowerCase() ||
      list.some((h) => h.address.toLowerCase() === trimmed),
  );
}
